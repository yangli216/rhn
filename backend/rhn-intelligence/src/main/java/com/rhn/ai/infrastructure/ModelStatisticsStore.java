package com.rhn.ai.infrastructure;

import com.rhn.ai.api.ModelStatisticsContracts.*;
import com.rhn.ai.application.DecisionScene;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

@Repository
public class ModelStatisticsStore {
    public record Filter(Long tenantId, Long organizationId, Instant from, Instant to, String model, String feature) {
        private MapSqlParameterSource parameters() {
            return new MapSqlParameterSource().addValue("tenant", tenantId).addValue("organization", organizationId)
                    .addValue("fromTime", from.atOffset(ZoneOffset.UTC)).addValue("toTime", to.atOffset(ZoneOffset.UTC))
                    .addValue("model", model).addValue("feature", feature);
        }

        private String conditions(boolean unassigned) {
            String where = " where c.ID_TNT = :tenant";
            if (organizationId != null) where += " and c.ID_ORG = :organization";
            if (unassigned) where += " and c.ID_ORG is null";
            if (model != null) where += " and c.CD_MODEL = :model";
            if (feature != null) where += " and c.SD_FEATURE = :feature";
            return where;
        }
    }

    private static final String TABLE = " from RHN_AUD_AI_CALL c";
    private static final String START = "(c.DT_START >= :fromTime and c.DT_START < :toTime)";
    private static final String END = "(c.DT_END >= :fromTime and c.DT_END < :toTime)";
    private static final String USAGE = """
            count(*) CALLS, sum(NO_INPUT) INPUT_SUM, sum(NO_OUTPUT) OUTPUT_SUM, sum(NO_TOTAL) TOTAL_SUM,
            count(NO_INPUT) INPUT_N, count(NO_OUTPUT) OUTPUT_N, count(NO_TOTAL) TOTAL_N
            """;
    private static final String COMPLETED = """
            count(*) COMPLETED, count(case when SD_OUTCOME = 'SUCCESS' then 1 end) SUCCEEDED,
            count(case when SD_OUTCOME = 'FAILED' then 1 end) FAILED,
            count(case when SD_OUTCOME = 'TIMEOUT' then 1 end) TIMEOUTS,
            count(case when SD_OUTCOME = 'CANCELLED' then 1 end) CANCELLED,
            sum(NO_TOTAL) TOTAL_SUM, count(NO_TOTAL) TOTAL_N, avg(NO_LATENCY) AVG_MS,
            percentile_disc(0.95) within group (order by NO_LATENCY) P95_MS,
            count(NO_FIRST) FIRST_N, avg(NO_FIRST) FIRST_MS,
            count(case when NO_LATENCY > 0 then NO_OUTPUT end) SPEED_N,
            avg(1000.0 * NO_OUTPUT / nullif(NO_LATENCY, 0)) OUTPUT_SPEED
            """;
    private final NamedParameterJdbcTemplate jdbc;
    public ModelStatisticsStore(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    public long gapCount(Filter filter, boolean monitor) {
        String window = monitor ? "(" + START + " or " + END + ")" : START;
        // Use the same attempt identity that the writer verifies on a duplicate ID.
        return jdbc.queryForObject("select count(*) from RHN_AUD_AI_CALL_GAP c" + filter.conditions(false)
                + " and " + window + """
                 and not exists (
                     select 1 from RHN_AUD_AI_CALL fact
                     where fact.ID_CALL = c.ID_CALL and fact.ID_TNT = c.ID_TNT
                       and (fact.ID_ORG = c.ID_ORG or (fact.ID_ORG is null and c.ID_ORG is null))
                       and fact.SD_FEATURE = c.SD_FEATURE
                       and (fact.CD_PROV = c.CD_PROV or (fact.CD_PROV is null and c.CD_PROV is null))
                       and (fact.CD_MODEL = c.CD_MODEL or (fact.CD_MODEL is null and c.CD_MODEL is null))
                       and fact.DT_START = c.DT_START and fact.DT_END = c.DT_END)
                """,
                filter.parameters(), Long.class);
    }

    public ModelUsageTotals usageTotals(Filter filter, boolean unassigned) {
        return jdbc.queryForObject("select " + USAGE + TABLE + filter.conditions(unassigned) + " and " + START,
                filter.parameters(), (r, i) -> usage(r));
    }

    public List<ModelUsageBucket> usageTrend(Filter filter, boolean hourly) {
        String key = hourly ? bucket("DT_START", "YYYY-MM-DD HH24") + " || ':00'" : bucket("DT_START", "YYYY-MM-DD");
        return jdbc.query(groupedUsage(filter, key), filter.parameters(), (r, i) -> new ModelUsageBucket(r.getString(1), usage(r)));
    }

    public List<ModelUsageGroup> byModel(Filter filter) { return groups(filter, "CD_MODEL"); }
    public List<ModelUsageGroup> byFeature(Filter filter) { return groups(filter, "SD_FEATURE"); }

    private List<ModelUsageGroup> groups(Filter filter, String dimension) {
        return jdbc.query(groupedUsage(filter, dimension), filter.parameters(), (r, i) -> {
            String key = r.getString(1);
            return new ModelUsageGroup(key, "SD_FEATURE".equals(dimension) ? featureLabel(key) : key, usage(r));
        });
    }

    private static String featureLabel(String key) {
        if (key == null) return null;
        for (DecisionScene scene : DecisionScene.values()) {
            if (scene.name().equals(key)) return scene.label();
        }
        return switch (key) {
            case "SUGGESTION" -> "辅诊建议";
            case "PLAN" -> "智能方案";
            case "PLAN_QUERY" -> "方案检索";
            case "PLAN_MATCH" -> "方案匹配";
            case "CATALOG_TREATMENT" -> "诊疗项目匹配";
            case "RECORD_EXPANSION" -> "病历扩写";
            case "DIAGNOSIS_ONLY" -> "诊断建议";
            case "TREATMENT_ONLY" -> "治疗建议";
            case "SPEECH_REALTIME" -> "实时语音";
            case "SPEECH_TRANSCRIPTION" -> "语音转写";
            case "SYSTEM_ONE_DECISION" -> "SystemOne 决策";
            default -> key;
        };
    }

    private String groupedUsage(Filter filter, String dimension) {
        return "select " + dimension + ", " + USAGE + TABLE + filter.conditions(false) + " and " + START
                + " group by " + dimension + " order by 1";
    }

    private static ModelUsageTotals usage(ResultSet r) throws SQLException {
        return new ModelUsageTotals(r.getLong("CALLS"), r.getBigDecimal("INPUT_SUM"), r.getBigDecimal("OUTPUT_SUM"),
                r.getBigDecimal("TOTAL_SUM"), r.getLong("INPUT_N"), r.getLong("OUTPUT_N"), r.getLong("TOTAL_N"));
    }

    public ModelMonitorTotals monitorTotals(Filter filter, boolean unassigned) {
        String source = TABLE + filter.conditions(unassigned);
        long requests = jdbc.queryForObject("select count(*)" + source + " and " + START, filter.parameters(), Long.class);
        return jdbc.queryForObject("select " + COMPLETED + source + " and " + END, filter.parameters(),
                (r, i) -> completed(requests, r));
    }

    /** Query indexed start and completion windows separately. Only per-minute aggregates leave the database. */
    public List<ModelMonitorMinute> monitorTrend(Filter filter) {
        String source = TABLE + filter.conditions(false);
        String startMinute = bucket("DT_START", "YYYY-MM-DD HH24:MI");
        String endMinute = bucket("DT_END", "YYYY-MM-DD HH24:MI");
        Map<String, Long> requests = new TreeMap<>();
        jdbc.query("select " + startMinute + ", count(*)" + source + " and " + START + " group by " + startMinute,
                filter.parameters(), r -> { requests.put(r.getString(1), r.getLong(2)); });
        Map<String, ModelMonitorTotals> minutes = new TreeMap<>();
        jdbc.query("select " + endMinute + ", " + COMPLETED + source + " and " + END + " group by " + endMinute,
                filter.parameters(), r -> {
                    String minute = r.getString(1);
                    Long started = requests.remove(minute);
                    minutes.put(minute, completed(started == null ? 0 : started, r));
                });
        requests.forEach((minute, count) -> minutes.put(minute,
                new ModelMonitorTotals(count, 0, 0, 0, 0, 0, 0, 0, 0, null, null, null, null, null)));
        return minutes.entrySet().stream().map(entry -> new ModelMonitorMinute(entry.getKey(), entry.getValue())).toList();
    }

    private static String bucket(String column, String pattern) {
        return "to_char(c." + column + " at time zone 'Asia/Shanghai', '" + pattern + "')";
    }

    private static ModelMonitorTotals completed(long requests, ResultSet r) throws SQLException {
        return new ModelMonitorTotals(requests, r.getLong("COMPLETED"), r.getLong("SUCCEEDED"), r.getLong("FAILED"),
                r.getLong("TIMEOUTS"), r.getLong("CANCELLED"), r.getLong("TOTAL_N"), r.getLong("FIRST_N"),
                r.getLong("SPEED_N"), r.getBigDecimal("TOTAL_SUM"), optionalDouble(r, "AVG_MS"),
                r.getBigDecimal("P95_MS"), optionalDouble(r, "FIRST_MS"), optionalDouble(r, "OUTPUT_SPEED"));
    }

    private static Double optionalDouble(ResultSet r, String column) throws SQLException {
        double value = r.getDouble(column);
        return r.wasNull() ? null : value;
    }
}
