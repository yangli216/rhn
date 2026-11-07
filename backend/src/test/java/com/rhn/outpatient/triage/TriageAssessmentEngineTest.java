package com.rhn.outpatient.triage;

import com.rhn.outpatient.api.OutpatientScheduleAvailabilityDirectory;
import com.rhn.outpatient.api.OutpatientScheduleAvailabilityDirectory.DepartmentAvailability;
import com.rhn.outpatient.api.OutpatientTriageAssessmentDirectory.BaselineInput;
import com.rhn.outpatient.api.OutpatientTriageAssessmentDirectory.DepartmentRecommendation;
import com.rhn.platform.configuration.api.ConfigurationDirectory;
import com.rhn.platform.configuration.api.ConfigurationValue;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TriageAssessmentEngineTest {
    private static final JsonMapper MAPPER = JsonMapper.builder().build();
    private static final JsonCodec CODEC = mock(JsonCodec.class, invocation -> {
        if (!"readTree".equals(invocation.getMethod().getName())) throw new UnsupportedOperationException();
        return MAPPER.readTree((String) invocation.getArgument(0));
    });
    private static final ExecutionContext CONTEXT = new ExecutionContext(1L, 2L, "t", "c", Set.of(),
            10L, 20L, "ORGANIZATION", Set.of(10L), Set.of(20L));

    private final OutpatientScheduleAvailabilityDirectory schedule = mock(OutpatientScheduleAvailabilityDirectory.class);
    private final ExecutionContextProvider contexts = mock(ExecutionContextProvider.class);
    private final ConfigurationDirectory configuration = mock(ConfigurationDirectory.class);
    private final TriageAssessmentEngine engine = new TriageAssessmentEngine(schedule, contexts, configuration, CODEC);

    private static DepartmentAvailability dept(long id, String name, String specialtyCode) {
        return new DepartmentAvailability(id, name, 5, true, specialtyCode);
    }

    private static BaselineInput input(String complaint, Integer age, String gender) {
        return new BaselineInput(complaint, null, null, null, null, null, null, null, null, null, "ALERT", age, gender);
    }

    private static List<String> names(List<DepartmentRecommendation> values) {
        return values.stream().map(DepartmentRecommendation::departmentName).toList();
    }

    private List<DepartmentRecommendation> recommend(BaselineInput input, List<DepartmentAvailability> departments) {
        return engine.localRecommendations(input, departments, TriageDepartmentRouting.defaults(CODEC));
    }

    @Test
    void recommendsByStructuredSpecialtyCodeWhenNameLacksLegacyKeyword() {
        // “心内科”不含“心血管”，原关键字匹配会静默落空；按 03.04 心血管内科专业编码应命中且分值最高。
        List<DepartmentRecommendation> result = recommend(input("突发胸痛", 50, "1"), List.of(
                dept(1, "心内科", "03.04"), dept(2, "综合急救中心", "20"), dept(3, "康复理疗科", "21")));
        assertThat(names(result)).containsExactly("心内科", "综合急救中心");
        assertThat(result.get(0).score()).isEqualTo(94);
        assertThat(result.get(1).score()).isEqualTo(88);
        assertThat(result.get(0).alertNotice()).contains("胸痛");
    }

    @Test
    void parentSpecialtyCodeCoversSubSpecialties() {
        // 内科(03) 覆盖 呼吸内科专业(03.01) 等下级专业；名称无“内科”字样亦可命中。
        List<DepartmentRecommendation> result = recommend(input("咳嗽三天", 30, "1"), List.of(
                dept(1, "肺病中心", "03.01"), dept(2, "老年慢病门诊", "03.10")));
        assertThat(result).extracting(DepartmentRecommendation::departmentId).containsExactly(1L, 2L);
        assertThat(result.get(0).score()).isEqualTo(88);
        assertThat(result.get(1).score()).isEqualTo(85);
    }

    @Test
    void codeDoesNotMatchSiblingWithSamePrefixDigits() {
        // "03" 不应匹配 "030" 之类字符串前缀；也不应把 04（外科）当作内科。
        List<DepartmentRecommendation> result = recommend(input("咳嗽", 30, "1"), List.of(
                dept(1, "外科门诊", "04.01"), dept(2, "特殊门诊", "030")));
        assertThat(names(result)).containsExactly("外科门诊", "特殊门诊");
        assertThat(result).extracting(DepartmentRecommendation::score).containsOnly(70); // 未命中，走可接诊科室兜底
    }

    @Test
    void defaultConfigurationKeepsLegacyNameKeywordBehaviorForDepartmentsWithoutSpecialtyCode() {
        List<DepartmentAvailability> legacy = List.of(
                dept(1, "儿科", "CUSTOM_OTHER"), dept(2, "心血管内科", null), dept(3, "普通内科", "CUSTOM_OTHER"),
                dept(4, "急诊科", null), dept(5, "全科门诊", "CUSTOM_OTHER"), dept(6, "神经内科", null),
                dept(7, "骨科", null), dept(8, "妇产科", null), dept(9, "呼吸科", null));
        assertThat(recommend(input("胸痛", 40, "1"), legacy)).extracting(DepartmentRecommendation::departmentName,
                DepartmentRecommendation::score).containsExactly(
                tuple("心血管内科", 94), tuple("普通内科", 91), tuple("神经内科", 91),
                tuple("急诊科", 88), tuple("全科门诊", 85));
        assertThat(recommend(input("体检", 8, "1"), legacy)).extracting(DepartmentRecommendation::departmentName)
                .containsExactly("儿科");
        assertThat(recommend(input("闭经 停经", 28, "2"), legacy)).extracting(DepartmentRecommendation::departmentName)
                .containsExactly("妇产科");
        assertThat(recommend(input("摔伤骨折", 28, "1"), legacy)).extracting(DepartmentRecommendation::departmentName)
                .containsExactly("骨科", "急诊科", "全科门诊");
        assertThat(recommend(input("头痛", 28, "1"), legacy).get(0).departmentName()).isEqualTo("神经内科");
    }

    @Test
    void obstetricRuleRequiresFemaleDictionaryCode() {
        List<DepartmentAvailability> departments = List.of(dept(1, "生殖门诊", "05.05"), dept(2, "全科", "02"));
        assertThat(names(recommend(input("停经", 28, "2"), departments))).containsExactly("生殖门诊");
        assertThat(names(recommend(input("停经", 28, "1"), departments))).containsExactly("全科");
        // 性别为字典编码（RESIDENT_GENDER），不再兼容中文“女”。
        assertThat(names(recommend(input("停经", 28, "女"), departments))).containsExactly("全科");
    }

    @Test
    void fallsBackToGeneralThenTopAvailableDepartments() {
        assertThat(names(recommend(input("乏力", 30, "1"), List.of(dept(1, "家庭医学", "02"), dept(2, "眼科", "10")))))
                .containsExactly("家庭医学");
        assertThat(names(recommend(input("乏力", 30, "1"), List.of(dept(2, "眼科", "10")))))
                .containsExactly("眼科");
    }

    @Test
    void organizationConfigurationOverridesMappingAndInvalidConfigurationFallsBackToDefaults() throws IOException {
        JsonNode custom = MAPPER.readTree("""
                {"version":1,"scoreStep":5,"scoreFloor":50,"rules":[
                 {"id":"CARDIO","symptoms":["胸痛"],"score":99,"rationale":"自定义",
                  "targets":[{"code":"03.04"},{"code":"20"}]}],
                 "fallback":{"score":80,"rationale":"兜底","targets":[{"code":"02"}]},
                 "unmatched":{"score":70,"rationale":"其他","limit":3}}""");
        when(configuration.resolveCurrent(eq(1L), eq(2L), eq(10L), any(), eq(TriageDepartmentRouting.PARAMETER_KEY)))
                .thenReturn(value(custom));
        TriageDepartmentRouting routing = engine.resolveRouting(CONTEXT);
        List<DepartmentRecommendation> result = engine.localRecommendations(input("胸痛", 50, "1"),
                List.of(dept(1, "心血管内科", null), dept(2, "心脏中心", "03.04"), dept(3, "急救", "20")), routing);
        // 配置未声明名称关键字：仅按编码匹配，名称“心血管内科”但无编码的科室不再命中。
        assertThat(names(result)).containsExactly("心脏中心", "急救");
        assertThat(result.get(0).score()).isEqualTo(99);
        assertThat(result.get(1).score()).isEqualTo(94);

        when(configuration.resolveCurrent(eq(1L), eq(2L), eq(10L), any(), eq(TriageDepartmentRouting.PARAMETER_KEY)))
                .thenReturn(value(MAPPER.readTree("{\"rules\":\"bad\"}")));
        assertThat(engine.resolveRouting(CONTEXT)).isEqualTo(TriageDepartmentRouting.defaults(CODEC));
    }

    @Test
    void defaultsMatchMigrationDefaultsForBothDialects() throws IOException {
        JsonNode expected = MAPPER.readTree(getClass().getResourceAsStream("/triage/department-routing-default.json"));
        String pg = resource("db/migration/V1_131_10__triage_department_routing.sql");
        Matcher json = Pattern.compile("'(\\{\"version\":1[^']*)'").matcher(pg);
        assertThat(json.find()).isTrue();
        assertThat(MAPPER.readTree(json.group(1))).isEqualTo(expected);

        String oracle = resource("db/oracle/V1_131_10__triage_department_routing.sql");
        Matcher clob = Pattern.compile("to_clob\\('([^']*)'\\)").matcher(oracle);
        assertThat(clob.find()).isTrue(); // schema
        StringBuilder merged = new StringBuilder();
        while (clob.find()) merged.append(clob.group(1));
        assertThat(MAPPER.readTree(merged.toString())).isEqualTo(expected);
    }

    private static ConfigurationValue value(JsonNode node) {
        return new ConfigurationValue(TriageDepartmentRouting.PARAMETER_KEY, node, "JSON", "BUSINESS", true, false,
                "ORGANIZATION", 10L, null, "ORGANIZATION", 10L, null, "VALUE", false, 1L, null);
    }

    private String resource(String path) throws IOException {
        try (var in = getClass().getClassLoader().getResourceAsStream(path)) {
            assertThat(in).as(path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
