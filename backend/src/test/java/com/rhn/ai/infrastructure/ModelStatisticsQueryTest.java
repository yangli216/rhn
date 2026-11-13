package com.rhn.ai.infrastructure;

import com.rhn.ai.application.ModelStatisticsAccess;
import com.rhn.ai.application.ModelStatisticsService;
import com.rhn.shared.api.BusinessException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ModelStatisticsQueryTest {
    private final Instant from = Instant.parse("2026-11-01T15:59:00Z");
    private final Instant to = from.plusSeconds(120);
    private final ModelCallStore history = mock(ModelCallStore.class);
    private ModelStatisticsService service;
    private JdbcTemplate jdbc;

    @BeforeEach void setUp() {
        var db = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=Oracle;DB_CLOSE_DELAY=-1", "sa", "");
        jdbc = new JdbcTemplate(db);
        jdbc.execute("create table RHN_SYS_TNT (ID_TNT bigint primary key)");
        jdbc.execute("create table RHN_SYS_ORG (ID_TNT bigint, ID_ORG bigint, primary key (ID_TNT, ID_ORG))");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V1_131_14__ai_model_call_history.sql")).execute(db);
        jdbc.update("insert into RHN_SYS_TNT values (1),(2)");
        jdbc.update("insert into RHN_SYS_ORG values (1,10),(1,11),(2,20)");
        var access = mock(ModelStatisticsAccess.class);
        for (String module : new String[]{"USAGE","MONITOR"}) {
            when(access.resolve(module, "TENANT", null)).thenReturn(new ModelStatisticsAccess.Scope(1L, null, true, true));
            when(access.resolve(module, "ORGANIZATION", 10L)).thenReturn(new ModelStatisticsAccess.Scope(1L, 10L, false, false));
        }
        when(history.collectionStartedAt()).thenReturn(Optional.of(from.minusSeconds(60)));
        service = new ModelStatisticsService(access, history, new ModelStatisticsStore(new NamedParameterJdbcTemplate(db)));
        fact(1,1,10L,"MAIN","A",0,2,2000,100L,10L,20L,30L,"SUCCESS");
        fact(2,1,10L,"MAIN","A",58,61,3000,null,0L,0L,null,"FAILED");
        fact(3,1,10L,"MAIN","A",119,121,2000,null,null,null,7L,"TIMEOUT");
        fact(4,1,10L,"MAIN","A",-60,0,0,null,null,100L,90L,"CANCELLED");
        fact(5,1,null,"ASR","B",21,22,1000,null,null,null,null,"SUCCESS");
        fact(6,1,11L,"MAIN","B",31,32,1000,null,2L,1L,3L,"SUCCESS");
        fact(7,2,20L,"MAIN","A",0,1,1000,null,8000L,2000L,10000L,"SUCCESS");
        // The write of #1 recovered after a gap. #8 is still missing; #9 belongs to another tenant.
        jdbc.update("insert into RHN_AUD_AI_CALL_GAP select ID_CALL,ID_TNT,ID_ORG,SD_FEATURE,CD_PROV,CD_MODEL,DT_START,DT_END from RHN_AUD_AI_CALL where ID_CALL=1");
        gap(8,1,10,11,12);
        gap(9,2,20,11,12);
        gap(10,1,10,-2,0);
    }

    @Test void usageSummariesUseIdenticalStartWindowAndDiscloseMissingSamples() {
        var response = service.usage(from,to,null,null,"TENANT",null);
        assertEquals("AVAILABLE", response.context().historyStatus());
        assertEquals(1, response.context().gapCount());
        assertEquals(5, response.summary().calls());
        assertEquals(0, BigDecimal.valueOf(12).compareTo(response.summary().inputTokens()));
        assertEquals(0, BigDecimal.valueOf(21).compareTo(response.summary().outputTokens()));
        assertEquals(0, BigDecimal.valueOf(40).compareTo(response.summary().totalTokens()));
        assertEquals(3, response.summary().inputSamples());
        assertEquals(3, response.summary().totalSamples());
        assertEquals(1, response.unassigned().calls());
        assertNull(response.unassigned().totalTokens());
        assertEquals(0, response.unassigned().totalSamples());
        assertEquals(5, response.byModel().stream().mapToLong(g -> g.totals().calls()).sum());
        assertEquals(5, response.byFeature().stream().mapToLong(g -> g.totals().calls()).sum());
        assertEquals("HOUR", response.granularity());
        assertEquals("2026-11-01 23:00", response.trend().getFirst().bucket());
        assertEquals("2026-11-02 00:00", response.trend().getLast().bucket());
        var selected = service.usage(from,to,"A","MAIN","ORGANIZATION",10L);
        assertEquals(3, selected.summary().calls());
        assertEquals(0, BigDecimal.valueOf(37).compareTo(selected.summary().totalTokens()));
        assertNull(selected.unassigned());
        assertEquals(1, selected.byModel().size());
        assertEquals(1, selected.byFeature().size());
        var zero = service.usage(from.plusSeconds(58),from.plusSeconds(59),null,null,"ORGANIZATION",10L).summary();
        assertEquals(0, BigDecimal.valueOf(0).compareTo(zero.inputTokens()));
        assertEquals(1, zero.inputSamples());
        assertNull(zero.totalTokens());
    }

    @Test void monitoringUsesSeparateClockEventsAndOnlyComputableSpeedSamples() {
        var response = service.monitor(from,to,"A","MAIN","ORGANIZATION",10L);
        var totals = response.summary();
        assertEquals(2, response.context().gapCount());
        assertEquals(3, totals.requests());
        assertEquals(3, totals.completed());
        assertEquals(1, totals.success());
        assertEquals(1, totals.failed());
        assertEquals(1, totals.cancelled());
        assertEquals(0, totals.timeouts());
        assertEquals(0, BigDecimal.valueOf(120).compareTo(totals.totalTokens()));
        assertEquals(2, totals.totalSamples());
        assertEquals(0, BigDecimal.valueOf(3000).compareTo(totals.p95LatencyMs()));
        assertEquals(5000.0 / 3, totals.averageLatencyMs(), 0.001);
        assertEquals(100.0, totals.averageFirstVisibleMs());
        assertEquals(1, totals.firstVisibleSamples());
        assertEquals(2, totals.outputSpeedSamples());
        assertEquals(5.0, totals.averageOutputTokensPerSecond());
        var minutes = response.trend();
        assertEquals(2, minutes.size());
        assertEquals("2026-11-01 23:59", minutes.getFirst().minute());
        assertEquals(0, BigDecimal.valueOf(120).compareTo(minutes.getFirst().totals().totalTokens()));
        assertEquals(2, minutes.getFirst().totals().requests());
        assertNull(minutes.getLast().totals().totalTokens());
        assertEquals(1, minutes.getLast().totals().requests());
        assertEquals(3, minutes.stream().mapToLong(m -> m.totals().completed()).sum());
        assertNull(response.unassigned());
        assertEquals(1, service.monitor(from,to,null,null,"TENANT",null).unassigned().requests());
    }

    @Test void handlesHistoryBoundariesAndLimits() {
        when(history.collectionStartedAt()).thenReturn(Optional.empty());
        assertEquals("NOT_STARTED", service.usage(from,to,null,null,"TENANT",null).context().historyStatus());
        when(history.collectionStartedAt()).thenReturn(Optional.of(to));
        assertEquals("BEFORE_COLLECTION", service.monitor(from,to,null,null,"TENANT",null).context().historyStatus());
        when(history.collectionStartedAt()).thenReturn(Optional.of(from.plusSeconds(1)));
        assertEquals("PARTIAL", service.monitor(from,to,null,null,"TENANT",null).context().historyStatus());
        var empty = service.usage(from,from.plusSeconds(31L*86400),"missing",null,"TENANT",null);
        assertEquals("DAY", empty.granularity());
        assertEquals(0, empty.summary().calls());
        assertNull(empty.summary().totalTokens());
        assertTrue(empty.trend().isEmpty());
        assertThrows(BusinessException.class, () -> service.usage(from,from.plusSeconds(31L*86400+1),null,null,"TENANT",null));
        assertThrows(BusinessException.class, () -> service.monitor(to,from,null,null,"TENANT",null));
    }

    @Test void gapsAreRecoveredOnlyByFactsForTheSameAttempt() {
        // IDs 6 and 7 exist, but their facts belong to another organization or tenant.
        gap(6, 1, 10, 31, 32);
        gap(7, 1, 10, 0, 1);
        // ID 2 belongs to this organization but has different timestamps.
        gap(2, 1, 10, 55, 56);
        assertEquals(4, service.usage(from, to, "A", "MAIN", "ORGANIZATION", 10L).context().gapCount());
        assertEquals(5, service.monitor(from, to, "A", "MAIN", "ORGANIZATION", 10L).context().gapCount());

        // A recovered unassigned call can also have no reported provider or model.
        jdbc.update("update RHN_AUD_AI_CALL set CD_PROV = null, CD_MODEL = null where ID_CALL = 5");
        jdbc.update("""
                insert into RHN_AUD_AI_CALL_GAP
                select ID_CALL,ID_TNT,ID_ORG,SD_FEATURE,CD_PROV,CD_MODEL,DT_START,DT_END
                from RHN_AUD_AI_CALL where ID_CALL = 5
                """);
        assertEquals(0, service.usage(from, to, null, "ASR", "TENANT", null).context().gapCount());
    }

    private void fact(int id, int tenant, Long org, String feature, String model, int start, int end, long latency,
            Long first, Long input, Long output, Long total, String outcome) {
        jdbc.update("insert into RHN_AUD_AI_CALL values(?,?,?,?,?,?,?,?,?,?,?,?,?,?)", id, tenant, org, feature, "test", model,
                from.plusSeconds(start).atOffset(ZoneOffset.UTC), from.plusSeconds(end).atOffset(ZoneOffset.UTC),
                latency, first, input, output, total, outcome);
    }

    private void gap(int id, int tenant, int org, int start, int end) {
        jdbc.update("insert into RHN_AUD_AI_CALL_GAP values(?,?,?,?,?,?,?,?)", id, tenant, org, "MAIN", "test", "A",
                from.plusSeconds(start).atOffset(ZoneOffset.UTC), from.plusSeconds(end).atOffset(ZoneOffset.UTC));
    }
}
