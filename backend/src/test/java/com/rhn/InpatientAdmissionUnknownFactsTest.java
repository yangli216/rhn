package com.rhn;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class InpatientAdmissionUnknownFactsTest extends RhnIntegrationTestSupport {
    @Autowired JdbcTemplate jdbcTemplate;

    @Test
    void core_five_admission_fields_are_required_and_optional_facts_remain_unknown() throws Exception {
        String residentId = "362387869790213";

        // 缺少 5 项核心必填字段（admissionSourceCode / admissionMethodCode / conditionCode / nursingLevelCode / paymentMethodCode）时拒绝。
        mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"residentId":"%s","admissionDepartmentId":"362387869899001","wardId":"362387869898510","bedId":"362387869898512","commandCode":"UNKNOWN-MISSING-CORE"}
                                """.formatted(residentId)))
                .andExpect(status().isBadRequest());

        // 补齐 5 项核心必填，其余非核心字段省略；且非转诊途径时忽略转诊机构；admissionTypeCode 由途径无损映射推导。
        var admission = json(mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s",
                                  "admissionDepartmentId":"362387869899001",
                                  "wardId":"362387869898510",
                                  "bedId":"362387869898512",
                                  "admissionSourceCode":"OUTPATIENT",
                                  "admissionMethodCode":"WALKING",
                                  "conditionCode":"GENERAL",
                                  "nursingLevelCode":"LEVEL_III",
                                  "paymentMethodCode":"SELF_PAY",
                                  "referralOrganizationName":"非转诊应被忽略机构",
                                  "commandCode":"UNKNOWN-ADMISSION"
                                }
                                """.formatted(residentId)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        String episodeId = admission.get("id").asString();
        String encounterId = admission.get("encounterId").asString();

        assertEquals("GENERAL", admission.get("admissionTypeCode").asString());
        assertNull(jdbcTemplate.queryForObject(
                "select NA_REFER_ORG from RHN_VIS_INP_EPISODE_DETAIL where ID_CARE_EPISODE = ?",
                String.class, Long.valueOf(episodeId)), "非转诊途径不应落库转诊机构");
        assertNull(jdbcTemplate.queryForObject(
                "select ID_PRIMARY_PRACT from RHN_VIS_CARE_EPISODE where ID_CARE_EPISODE = ?",
                Long.class, Long.valueOf(episodeId)), "未选主治医师时不应伪造登记员为主治医师");

        String[][] optionalFields = {
                {"dietCode", "CD_DIET"},
                {"referralOrganizationName", "NA_REFER_ORG"},
                {"admissionNote", "DES_ADM_NOTE"}
        };
        for (String[] field : optionalFields) {
            mockMvc.perform(get("/api/inpatient/bootstrap").with(rhnWorkContext()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.episodes[0]." + field[0]).doesNotExist());
            assertNull(jdbcTemplate.queryForObject("select " + field[1]
                    + " from RHN_VIS_INP_EPISODE_DETAIL where ID_CARE_EPISODE = ?",
                    String.class, Long.valueOf(episodeId)), field[0]);
        }

        prepareSignedDischargeRecord(residentId, encounterId, "UNKNOWN-DISCHARGE");
        recordPrimaryDischargeDiagnosis(episodeId, 0, "J18.900", "肺炎", "UNKNOWN-DISCHARGE-DIAGNOSIS");
        mockMvc.perform(post("/api/inpatient/episodes/{episodeId}/discharge", episodeId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":0,"commandCode":"UNKNOWN-DISCHARGE"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DISCHARGED"))
                .andExpect(jsonPath("$.dischargeDispositionCode").doesNotExist());
        assertNull(jdbcTemplate.queryForObject(
                "select CD_DISCH_DISPOS from RHN_VIS_INP_EPISODE_DETAIL where ID_CARE_EPISODE = ?",
                String.class, Long.valueOf(episodeId)));
    }
}
