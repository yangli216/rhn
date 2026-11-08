package com.rhn;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ResetDatabaseBeforeEachTestMethod
class ClinicalAiConfigurationTest extends RhnIntegrationTestSupport {
    @Autowired JdbcTemplate jdbc;
    @Autowired com.rhn.ai.application.ClinicalAiRuntimePolicy runtimePolicy;

    @Test
    void thinkingModeRejectsUnsupportedValues() throws Exception {
        mockMvc.perform(put("/api/ai/administration/configuration").with(rhnWorkContext())
                .contentType(MediaType.APPLICATION_JSON).content("""
                    {"scope":"TENANT","settings":[{"key":"thinking-mode","value":"AUTO"}]}
                    """))
                .andExpect(status().isBadRequest());
    }

    @Test
    void triageDecisionSceneIsDisabledByDefault() throws Exception {
        mockMvc.perform(get("/api/ai/administration/configuration").param("scope", "TENANT").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-scene-outpatient-triage-enabled')].effectiveValue").value(false));
    }

    @Test
    void decisionConfigurationIsDisabledByDefaultAndHasIndependentEncryptedKey() throws Exception {
        mockMvc.perform(get("/api/ai/administration/configuration").param("scope", "TENANT").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-mode')].effectiveValue").value("DISABLED"))
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-scene-plan-compilation-enabled')].effectiveValue").value(false))
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-api-key')].secretConfigured").value(false));
        String saved = mockMvc.perform(put("/api/ai/administration/configuration").with(rhnWorkContext())
                .contentType(MediaType.APPLICATION_JSON).content("""
                    {"scope":"TENANT","settings":[
                      {"key":"decision-mode","value":"SHADOW"},
                      {"key":"decision-api-key","secretValue":"independent-jev-key"},
                      {"key":"decision-timeout-seconds","value":5},
                      {"key":"decision-scene-plan-compilation-enabled","value":true}
                    ]}
                    """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-mode')].effectiveValue").value("SHADOW"))
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-scene-plan-compilation-enabled')].effectiveValue").value(true))
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-api-key')].secretConfigured").value(true))
                .andReturn().getResponse().getContentAsString();
        assertFalse(saved.contains("independent-jev-key"));
        org.junit.jupiter.api.Assertions.assertEquals("independent-jev-key",
                runtimePolicy.secret(Long.valueOf(TENANT), "decision-api-key", null));
        mockMvc.perform(put("/api/ai/administration/configuration").with(rhnWorkContext())
                .contentType(MediaType.APPLICATION_JSON).content("""
                    {"scope":"TENANT","settings":[{"key":"decision-mode","value":"UNSUPPORTED"}]}
                    """))
                .andExpect(status().isBadRequest());
        mockMvc.perform(put("/api/ai/administration/configuration").with(rhnWorkContext())
                .contentType(MediaType.APPLICATION_JSON).content("""
                    {"scope":"TENANT","settings":[{"key":"decision-timeout-seconds","value":999}]}
                    """))
                .andExpect(status().isBadRequest());
    }

    @Test
    void encryptsTenantSecretsAndAppliesConfigurationWithoutRestart() throws Exception {
        mockMvc.perform(get("/api/ai/administration/configuration").param("scope", "TENANT").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scope").value("TENANT"))
                .andExpect(jsonPath("$.settings[?(@.key == 'thinking-mode')].effectiveValue").value("OFF"))
                .andExpect(jsonPath("$.settings.length()").value(33))
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-scene-record-quality-enabled')].effectiveValue").value(false))
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-scene-clinical-scores-enabled')].effectiveValue").value(true))
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-scene-chronic-refill-assessment-enabled')].effectiveValue").value(true))
                .andExpect(jsonPath("$.encryptionAvailable").value(true));

        JsonNode saved = json(mockMvc.perform(put("/api/ai/administration/configuration").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "scope":"TENANT",
                                  "reason":"验证租户级 AI 动态配置",
                                  "settings":[
                                    {"key":"mode","value":"MODEL"},
                                    {"key":"model","value":"tenant-clinical-model"},
                                    {"key":"thinking-mode","value":"ON"},
                                    {"key":"endpoint","value":"https://tenant-ai.example/v1/chat/completions"},
                                    {"key":"api-key","secretValue":"tenant-secret-value"}
                                  ]
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.runtime.mode").value("MODEL"))
                .andExpect(jsonPath("$.runtime.modelReady").value(true))
                .andExpect(jsonPath("$.settings[?(@.key == 'thinking-mode')].effectiveValue").value("ON"))
                .andExpect(jsonPath("$.settings[?(@.key == 'api-key')].secretConfigured").value(true))
                .andReturn().getResponse().getContentAsString());
        assertFalse(saved.toString().contains("tenant-secret-value"));
        org.junit.jupiter.api.Assertions.assertEquals("ON", runtimePolicy.resolved(Long.valueOf(TENANT), "thinking-mode").value().asString());

        String ciphertext = jdbc.queryForObject("""
                select v.SECRET_REF from RHN_SYS_PARAM_VAL v
                join RHN_SYS_PARAM_DEF d on d.ID_PARAM_DEF = v.ID_PARAM_DEF
                where d.CD_PARAM_KEY = 'ai.clinical.api-key' and v.CD_SCOPE = ?
                """, String.class, "TENANT:" + TENANT);
        assertNotNull(ciphertext);
        assertTrue(ciphertext.startsWith("enc:v1:test-development:"));
        assertFalse(ciphertext.contains("tenant-secret-value"));

        mockMvc.perform(get("/api/platform/configuration/values/{key}", "ai.clinical.api-key").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.secretReference").doesNotExist());
        mockMvc.perform(get("/api/ai/clinical-assistant/capabilities").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("MODEL"))
                .andExpect(jsonPath("$.model").value("tenant-clinical-model"))
                .andExpect(jsonPath("$.available").value(true));
    }

    @Test
    void supportsPlatformInheritanceAndRejectsOrganizationScope() throws Exception {
        mockMvc.perform(get("/api/ai/administration/configuration")
                        .param("scope", "ORGANIZATION").with(rhnWorkContext()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("AI_CONFIGURATION_SCOPE_RESTRICTED"));

        mockMvc.perform(put("/api/ai/administration/configuration").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"scope":"PLATFORM","settings":[
                                  {"key":"model","value":"platform-clinical-model"}
                                ]}
                                """))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/ai/administration/configuration").param("scope", "TENANT").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.settings[?(@.key == 'model')].effectiveValue")
                        .value("platform-clinical-model"))
                .andExpect(jsonPath("$.settings[?(@.key == 'model')].sourceScope").value("PLATFORM"));

        Long definitionId = jdbc.queryForObject(
                "select ID_PARAM_DEF from RHN_SYS_PARAM_DEF where CD_PARAM_KEY = 'ai.clinical.model'", Long.class);
        mockMvc.perform(put("/api/platform/configuration/definitions/{id}/values", definitionId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "scopeType":"ORGANIZATION",
                                  "scopeId":"362387869790211",
                                  "valueMode":"OVERRIDE",
                                  "valueJson":"\\\"forbidden\\\"",
                                  "requestCode":"ai-org-scope-test"
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("AI_CONFIGURATION_SCOPE_RESTRICTED"));
    }

    @Test
    void selectsLingdtWithIndependentEncryptedCredentialsAndCanReturnToJev() throws Exception {
        mockMvc.perform(get("/api/ai/administration/configuration").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-provider')].effectiveValue").value("JEV"))
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-lingdt-model')].effectiveValue").value("lingdt-decision-1.0"));
        String result = mockMvc.perform(put("/api/ai/administration/configuration").with(rhnWorkContext())
                .contentType(MediaType.APPLICATION_JSON).content("""
                    {"scope":"TENANT","settings":[
                      {"key":"decision-mode","value":"SHADOW"},
                      {"key":"decision-provider","value":"LINGDT"},
                      {"key":"decision-api-key","secretValue":"keep-jev-key"},
                      {"key":"decision-lingdt-api-key","secretValue":"independent-lingdt-key"}
                    ]}
                    """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-provider')].effectiveValue").value("LINGDT"))
                .andExpect(jsonPath("$.settings[?(@.key == 'decision-lingdt-api-key')].secretConfigured").value(true))
                .andReturn().getResponse().getContentAsString();
        assertFalse(result.contains("independent-lingdt-key"));
        assertFalse(result.contains("keep-jev-key"));
        var settings = com.rhn.ai.application.DecisionModelSettings.current(runtimePolicy, Long.valueOf(TENANT));
        org.junit.jupiter.api.Assertions.assertEquals("independent-lingdt-key", settings.apiKey());
        org.junit.jupiter.api.Assertions.assertEquals("lingdt-decision-1.0", settings.model());
        String encrypted = jdbc.queryForObject("""
                select v.SECRET_REF from RHN_SYS_PARAM_VAL v
                join RHN_SYS_PARAM_DEF d on d.ID_PARAM_DEF = v.ID_PARAM_DEF
                where d.CD_PARAM_KEY = 'ai.clinical.decision-lingdt-api-key' and v.CD_SCOPE = ?
                """, String.class, "TENANT:" + TENANT);
        assertTrue(encrypted.startsWith("enc:v1:test-development:"));
        assertFalse(encrypted.contains("independent-lingdt-key"));
        mockMvc.perform(put("/api/ai/administration/configuration").with(rhnWorkContext())
                .contentType(MediaType.APPLICATION_JSON).content("""
                    {"scope":"TENANT","settings":[{"key":"decision-provider","value":"JEV","expectedRevision":0}]}
                    """))
                .andExpect(status().isOk());
        org.junit.jupiter.api.Assertions.assertEquals("keep-jev-key",
                com.rhn.ai.application.DecisionModelSettings.current(runtimePolicy, Long.valueOf(TENANT)).apiKey());
        org.junit.jupiter.api.Assertions.assertEquals("independent-lingdt-key",
                runtimePolicy.secret(Long.valueOf(TENANT), "decision-lingdt-api-key", null));
        mockMvc.perform(put("/api/ai/administration/configuration").with(rhnWorkContext())
                .contentType(MediaType.APPLICATION_JSON).content("""
                    {"scope":"TENANT","settings":[{"key":"decision-provider","value":"UNKNOWN","expectedRevision":1}]}
                    """))
                .andExpect(status().isBadRequest());
    }

    @Test
    void knowledgeConfigurationSupportsProbingAndEnabling() throws Exception {
        mockMvc.perform(post("/api/ai/administration/configuration/test").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "scope":"TENANT",
                                  "target":"KNOWLEDGE",
                                  "endpoint":"invalid-endpoint"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.target").value("KNOWLEDGE"))
                .andExpect(jsonPath("$.success").value(false));

        mockMvc.perform(put("/api/ai/administration/configuration").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"scope":"TENANT","settings":[
                                  {"key":"knowledge-enabled","value":true},
                                  {"key":"knowledge-endpoint","value":"http://127.0.0.1:8788/api/knowledge/search"},
                                  {"key":"knowledge-max-results","value":5}
                                ]}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.settings[?(@.key == 'knowledge-enabled')].effectiveValue").value(true))
                .andExpect(jsonPath("$.settings[?(@.key == 'knowledge-endpoint')].effectiveValue").value("http://127.0.0.1:8788/api/knowledge/search"))
                .andExpect(jsonPath("$.runtime.knowledgeReady").value(true));
    }
}
