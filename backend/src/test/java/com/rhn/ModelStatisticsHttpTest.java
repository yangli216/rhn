package com.rhn;

import com.rhn.shared.id.GlobalIds;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.Instant;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ResetDatabaseBeforeEachTestMethod
class ModelStatisticsHttpTest extends RhnIntegrationTestSupport {
    @Autowired JdbcTemplate jdbc;

    @Test void authorizedEndpointsSerializeNumbersAndMissingValuesUsingTheCurrentWorkContext() throws Exception {
        Instant start = Instant.now();
        jdbc.update("""
                insert into RHN_AUD_AI_CALL
                  (ID_CALL,ID_TNT,ID_ORG,SD_FEATURE,CD_MODEL,DT_START,DT_END,NO_LATENCY,NO_OUTPUT,SD_OUTCOME)
                  values (?,?,?,'HTTP_FIXTURE','fixture-model',?,?,0,0,'SUCCESS')
                """, GlobalIds.next(), Long.valueOf(TENANT), Long.valueOf(ORGANIZATION),
                start.atOffset(ZoneOffset.UTC), start.atOffset(ZoneOffset.UTC));
        var usage = json(mockMvc.perform(query("usage", start).param("scope","ORGANIZATION"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(usage.at("/context/organizationId").isString()).isTrue();
        assertThat(usage.at("/context/organizationId").asString()).isEqualTo(ORGANIZATION);
        assertThat(usage.at("/summary/calls").isNumber()).isTrue();
        assertThat(usage.at("/summary/calls").asLong()).isEqualTo(1);
        assertThat(usage.at("/summary/outputTokens").isNumber()).isTrue();
        assertThat(usage.at("/summary/outputTokens").asLong()).isZero();
        assertThat(usage.at("/summary/inputTokens").isNull()).isTrue();
        assertThat(usage.at("/summary/totalTokens").isNull()).isTrue();
        var monitoring = json(mockMvc.perform(query("monitor", start).param("scope","ORGANIZATION"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(monitoring.at("/summary/p95LatencyMs").isNumber()).isTrue();
        assertThat(monitoring.at("/summary/p95LatencyMs").asLong()).isZero();
        assertThat(monitoring.at("/summary/averageOutputTokensPerSecond").isNull()).isTrue();
    }

    @Test void organizationAndModuleAuthorizationAreEnforcedByTheHttpEndpoint() throws Exception {
        Instant start = Instant.now();
        // Scope this fixture doctor's AI admin assignment to the current institution.
        int scoped = jdbc.update("""
                update RHN_SYS_USER_ROLE_ASSIGN set ID_ORG=?, SD_DATA_SCOPE_TYPE='ORGANIZATION'
                 where ID_TNT=? and ID_USER=362387869790222 and ID_ACC_ROLE in
                   (select ID_ACC_ROLE from RHN_SYS_ACC_ROLE where ID_TNT=? and CD_ACC_ROLE='AI_CONFIG_ADMIN')
                """, Long.valueOf(ORGANIZATION), Long.valueOf(TENANT), Long.valueOf(TENANT));
        assertThat(scoped).isPositive();
        mockMvc.perform(query("usage", start).param("scope","TENANT")).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("AI_STATISTICS_TENANT_FORBIDDEN"));
        mockMvc.perform(query("monitor", start).param("organizationId","999999999")).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("AI_STATISTICS_ORGANIZATION_FORBIDDEN"));
        // Remove monitor-only grants from the isolated seed. Usage remains independently authorized.
        int removed = jdbc.update("""
                delete from RHN_SYS_ROLE_PERM_ASSIGN where ID_TNT=? and ID_ACC_PERM in
                    (select ID_ACC_PERM from RHN_SYS_ACC_PERM where ID_TNT=? and CD_ACC_PERM='AI_MONITOR.VIEW')
                """, Long.valueOf(TENANT), Long.valueOf(TENANT));
        assertThat(removed).isPositive();
        mockMvc.perform(query("usage", start)).andExpect(status().isOk());
        mockMvc.perform(query("monitor", start)).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("AI_STATISTICS_MODULE_FORBIDDEN"))
                .andExpect(jsonPath("$.summary").doesNotExist());
    }

    private MockHttpServletRequestBuilder query(String module, Instant start) {
        return get("/api/ai/statistics/" + module).with(rhnWorkContext()).param("feature", "HTTP_FIXTURE")
                .param("from", start.minusSeconds(30).toString()).param("to", start.plusSeconds(30).toString());
    }
}
