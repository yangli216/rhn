package com.rhn;

import com.rhn.shared.id.GlobalIds;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;

import java.util.stream.StreamSupport;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class EncounterQueryTest extends RhnIntegrationTestSupport {

    @Autowired
    JdbcTemplate jdbcTemplate;

    @Test
    void page_accepts_either_registration_or_reception_permission_and_rejects_unrelated_users() throws Exception {
        try {
            setPermissionActive("OUTPATIENT_RECEPTION.ACCESS", false);
            mockMvc.perform(get("/api/encounters/page").with(rhnWorkContext()))
                    .andExpect(status().isOk());

            setPermissionActive("OUTPATIENT_RECEPTION.ACCESS", true);
            setPermissionActive("OUTPATIENT_REGISTRATION.ACCESS", false);
            mockMvc.perform(get("/api/encounters/page").with(rhnWorkContext()))
                    .andExpect(status().isOk());

            setPermissionActive("OUTPATIENT_RECEPTION.ACCESS", false);
            mockMvc.perform(get("/api/encounters/page").with(rhnWorkContext()))
                    .andExpect(status().isForbidden());
        } finally {
            setPermissionActive("OUTPATIENT_REGISTRATION.ACCESS", true);
            setPermissionActive("OUTPATIENT_RECEPTION.ACCESS", true);
        }
    }

    @Test
    void page_rejects_ranges_longer_than_93_days() throws Exception {
        mockMvc.perform(get("/api/encounters/page").with(rhnWorkContext())
                        .queryParam("dateFrom", "2026-01-01").queryParam("dateTo", "2026-04-05"))
                .andExpect(status().isBadRequest())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers
                        .jsonPath("$.code").value("ENCOUNTER_QUERY_RANGE_TOO_LONG"));
        mockMvc.perform(get("/api/encounters/page").with(rhnWorkContext())
                        .queryParam("dateFrom", "2026-01-01").queryParam("dateTo", "2026-04-03"))
                .andExpect(status().isOk());
    }

    @Test
    void page_queries_encounters_with_pagination_status_and_keyword_filters() throws Exception {
        String suffix = Long.toString(GlobalIds.next()).substring(13);
        JsonNode resident = json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "fullName":"就诊查询测试%s","identifiers":[{"system":"9","value":"ENC-QUERY-%s","useType":"SECONDARY"}],
                                  "gender":"1","birthDate":"1988-08-18","phone":"13900139088"
                                }
                                """.formatted(suffix, suffix)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String residentId = resident.get("id").asString();

        JsonNode encounter = json(mockMvc.perform(post("/api/encounters").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "idempotencyCode":"ENC-PAGE-%s"
                                }
                                """.formatted(residentId, ORGANIZATION, DEPARTMENT, suffix)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String encounterId = encounter.get("id").asString();
        String encounterNo = encounter.get("encounterNo").asString();

        // 1. 基本分页查询
        JsonNode pageResp = json(mockMvc.perform(get("/api/encounters/page").with(rhnWorkContext())
                        .queryParam("page", "0")
                        .queryParam("size", "10"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());

        assertTrue(pageResp.has("content"));
        assertTrue(pageResp.has("page"));
        assertTrue(pageResp.has("size"));
        assertTrue(pageResp.has("totalElements"));
        assertTrue(pageResp.has("totalPages"));
        assertTrue(pageResp.get("totalElements").asLong() >= 1);
        assertTrue(containsEncounter(pageResp.get("content"), encounterId));
        // 无关键字分页同样需要居民快照（批量加载），姓名必须可见
        assertEquals("就诊查询测试" + suffix,
                findEncounter(pageResp.get("content"), encounterId).get("residentName").asString());

        // 2. 关键词模糊查询匹配
        JsonNode queryMatch = json(mockMvc.perform(get("/api/encounters/page").with(rhnWorkContext())
                        .queryParam("query", suffix)
                        .queryParam("page", "0")
                        .queryParam("size", "10"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertTrue(containsEncounter(queryMatch.get("content"), encounterId));
        JsonNode matchedItem = findEncounter(queryMatch.get("content"), encounterId);
        assertEquals(encounterNo, matchedItem.get("encounterNo").asString());
        assertEquals("就诊查询测试" + suffix, matchedItem.get("residentName").asString());
        assertEquals("REGISTERED", matchedItem.get("status").asString());
        assertTrue(matchedItem.has("departmentName"));

        // 3. 关键词不匹配返回空
        JsonNode queryMiss = json(mockMvc.perform(get("/api/encounters/page").with(rhnWorkContext())
                        .queryParam("query", "NON_EXISTENT_ENC_" + suffix)
                        .queryParam("page", "0")
                        .queryParam("size", "10"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertEquals(0, queryMiss.get("totalElements").asLong());
        assertFalse(containsEncounter(queryMiss.get("content"), encounterId));

        // 4. 按状态过滤：当前为 REGISTERED
        JsonNode statusRegistered = json(mockMvc.perform(get("/api/encounters/page").with(rhnWorkContext())
                        .queryParam("status", "REGISTERED")
                        .queryParam("query", suffix))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertTrue(containsEncounter(statusRegistered.get("content"), encounterId));

        JsonNode statusCompleted = json(mockMvc.perform(get("/api/encounters/page").with(rhnWorkContext())
                        .queryParam("status", "COMPLETED")
                        .queryParam("query", suffix))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertFalse(containsEncounter(statusCompleted.get("content"), encounterId));

        // 5. 接诊并记录病历后，验证主诉和状态变更
        mockMvc.perform(post("/api/encounters/{id}/start", encounterId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "commandCode":"START-ENC-PAGE-%s",
                                  "factorResults":{"NAME":true,"PHONE":true}
                                }
                                """.formatted(suffix)))
                .andExpect(status().isOk());

        mockMvc.perform(put("/api/encounters/{id}/clinical-record", encounterId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "commandCode":"REC-ENC-PAGE-%s",
                                  "chiefComplaint":"主诉咳嗽伴发热%s",
                                  "systolic":120,
                                  "diastolic":80,
                                  "diagnoses":[{"code":"J00","display":"急性上呼吸道感染","type":"PRIMARY"}]
                                }
                                """.formatted(suffix, suffix)))
                .andExpect(status().isOk());

        JsonNode inProgressQuery = json(mockMvc.perform(get("/api/encounters/page").with(rhnWorkContext())
                        .queryParam("status", "IN_PROGRESS")
                        .queryParam("query", suffix))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertTrue(containsEncounter(inProgressQuery.get("content"), encounterId));
        JsonNode inProgressItem = findEncounter(inProgressQuery.get("content"), encounterId);
        assertEquals("主诉咳嗽伴发热" + suffix, inProgressItem.get("chiefComplaint").asString());
        assertEquals("急性上呼吸道感染", inProgressItem.get("primaryDiagnosisName").asString());
        assertEquals("J00", inProgressItem.get("primaryDiagnosisCode").asString());
        assertEquals(1, inProgressItem.get("diagnosisCount").asInt());

        // 6. 验证全院 ORGANIZATION scope
        JsonNode orgQuery = json(mockMvc.perform(get("/api/encounters/page").with(rhnWorkContext())
                        .queryParam("scope", "ORGANIZATION")
                        .queryParam("query", suffix))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertTrue(containsEncounter(orgQuery.get("content"), encounterId));
    }

    @Test
    void keyword_page_is_database_paged_and_matches_resident_diagnosis_case_insensitively() throws Exception {
        String suffix = Long.toString(GlobalIds.next()).substring(13);
        String[] encounterIds = new String[2];
        for (int i = 0; i < 2; i++) {
            String residentId = json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                            .contentType(MediaType.APPLICATION_JSON).content("""
                                    {"fullName":"PGK%s患者%d","identifiers":[{"system":"9","value":"PGK-%s-%d","useType":"SECONDARY"}],
                                     "gender":"1","birthDate":"1988-08-18"}
                                    """.formatted(suffix, i, suffix, i)))
                    .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asString();
            encounterIds[i] = json(mockMvc.perform(post("/api/encounters").with(rhnWorkContext())
                            .contentType(MediaType.APPLICATION_JSON).content("""
                                    {"residentId":"%s","organizationId":"%s","departmentId":"%s","idempotencyCode":"PGK-REG-%s-%d"}
                                    """.formatted(residentId, ORGANIZATION, DEPARTMENT, suffix, i)))
                    .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asString();
        }
        // 居民姓名（小写关键字）命中两条，逐页取回并核对总数。
        String keyword = "pgk" + suffix;
        JsonNode first = keywordPage(keyword, 0, 1);
        JsonNode second = keywordPage(keyword, 1, 1);
        assertEquals(2, first.get("totalElements").asLong());
        assertEquals(2, first.get("totalPages").asInt());
        assertEquals(1, first.get("content").size());
        assertEquals(1, second.get("content").size());
        assertTrue(first.get("first").asBoolean());
        assertTrue(second.get("last").asBoolean());
        assertFalse(first.get("content").get(0).get("id").asString().equals(second.get("content").get(0).get("id").asString()));
        assertTrue(containsEncounter(first.get("content"), encounterIds[0]) || containsEncounter(second.get("content"), encounterIds[0]));
        assertEquals(0, keywordPage(keyword, 2, 1).get("content").size());
        assertEquals(2, keywordPage(keyword, 2, 1).get("totalElements").asLong());
        // SQL 通配符按字面匹配，不会命中全部记录。
        assertEquals(0, keywordPage("%" + suffix, 0, 10).get("totalElements").asLong());

        // 诊断名称命中：只有记录了该诊断的就诊被返回。
        mockMvc.perform(post("/api/encounters/{id}/start", encounterIds[1]).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"commandCode":"START-PGK-%s","factorResults":{"NAME":true,"BIRTH_DATE":true}}
                                """.formatted(suffix)))
                .andExpect(status().isOk());
        mockMvc.perform(put("/api/encounters/{id}/clinical-record", encounterIds[1]).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"commandCode":"REC-PGK-%s","chiefComplaint":"主诉","systolic":120,"diastolic":80,
                                 "diagnoses":[{"code":"J00","display":"唯一诊断Dx%s","type":"PRIMARY"}]}
                                """.formatted(suffix, suffix)))
                .andExpect(status().isOk());
        JsonNode byDiagnosis = keywordPage("唯一诊断dx" + suffix, 0, 10);
        assertEquals(1, byDiagnosis.get("totalElements").asLong());
        assertEquals(encounterIds[1], byDiagnosis.get("content").get(0).get("id").asString());
        assertEquals("唯一诊断Dx" + suffix, byDiagnosis.get("content").get(0).get("primaryDiagnosisName").asString());
    }

    private JsonNode keywordPage(String keyword, int page, int size) throws Exception {
        return json(mockMvc.perform(get("/api/encounters/page").with(rhnWorkContext())
                        .queryParam("query", keyword).queryParam("page", String.valueOf(page))
                        .queryParam("size", String.valueOf(size)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private boolean containsEncounter(JsonNode content, String encounterId) {
        return StreamSupport.stream(content.spliterator(), false)
                .anyMatch(node -> encounterId.equals(node.path("id").asString()));
    }

    private JsonNode findEncounter(JsonNode content, String encounterId) {
        return StreamSupport.stream(content.spliterator(), false)
                .filter(node -> encounterId.equals(node.path("id").asString()))
                .findFirst()
                .orElse(null);
    }

    private void setPermissionActive(String code, boolean active) {
        String validTo = active ? "null" : "current_timestamp - interval '1' day";
        jdbcTemplate.update("""
                update RHN_SYS_ROLE_PERM_ASSIGN
                   set DT_VALID_TO = %s
                 where ID_TNT = ?
                   and ID_ACC_PERM in (
                       select ID_ACC_PERM from RHN_SYS_ACC_PERM where ID_TNT = ? and CD_ACC_PERM = ?
                   )
                """.formatted(validTo), Long.valueOf(TENANT), Long.valueOf(TENANT), code);
    }
}
