package com.rhn;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.JsonNode;

import com.rhn.shared.id.GlobalIds;

import java.time.Instant;
import java.time.LocalDate;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 入院登记后的医保住院登记（2401）：基本医保登记成功/失败可重试、非医保无需办理、入院幂等重放不重复登记。 */
@ResetDatabaseBeforeEachTestMethod
class InpatientInsuranceRegistrationFlowTest extends RhnIntegrationTestSupport {
    private static final String RESIDENT = "362387869790213";
    private static final String CLINICAL_DEPARTMENT = "362387869899001";
    private static final String WARD = "362387869898510";
    private static final String BED_01 = "362387869898512";

    @Autowired JdbcTemplate jdbc;

    @Test
    void basic_insurance_admission_is_registered_with_mock_visit_number() throws Exception {
        insertCoverage("PSN-OK-1001");
        JsonNode admission = admit("INS-REG-OK", "BASIC_MEDICAL_INSURANCE", BED_01, 201);

        assertEquals("REGISTERED", admission.at("/insuranceRegistration/status").asString());
        String episodeNo = admission.get("episodeNo").asString();
        assertEquals("MOCK-IPD-" + episodeNo, admission.at("/insuranceRegistration/insuranceVisitNo").asString());
        assertTrue(!admission.at("/insuranceRegistration/registeredAt").isNull());
        assertEquals("ADMITTED", admission.get("status").asString());
        assertEquals(1, attempts(admission.get("id").asString()));

        // 幂等重放：不再调用医保（登记次数不变），并返回当前医保状态。
        JsonNode replay = admit("INS-REG-OK", "BASIC_MEDICAL_INSURANCE", BED_01, 201);
        assertEquals(admission.get("id").asString(), replay.get("id").asString());
        assertEquals("REGISTERED", replay.at("/insuranceRegistration/status").asString());
        assertEquals(1, attempts(admission.get("id").asString()));
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_VIS_INP_INS_REG", Integer.class));
    }

    @Test
    void platform_rejection_keeps_admission_and_retry_can_recover() throws Exception {
        insertCoverage("PSN-BAD-0000");
        JsonNode admission = admit("INS-REG-FAIL", "BASIC_MEDICAL_INSURANCE", null, 201);
        String episodeId = admission.get("id").asString();

        assertEquals("ADMITTED", admission.get("status").asString());
        assertEquals("FAILED", admission.at("/insuranceRegistration/status").asString());
        assertTrue(admission.at("/insuranceRegistration/message").asString().contains("拒绝"));
        assertTrue(admission.at("/insuranceRegistration/insuranceVisitNo").isNull());
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_VIS_CARE_EPISODE where ID_CARE_EPISODE = ?",
                Integer.class, Long.valueOf(episodeId)));

        // 入院命令重放不会重新办理失败的登记（只能走重试接口）。
        JsonNode replay = admit("INS-REG-FAIL", "BASIC_MEDICAL_INSURANCE", null, 201);
        assertEquals("FAILED", replay.at("/insuranceRegistration/status").asString());
        assertEquals(1, attempts(episodeId));

        // 原因未消除，重试仍失败，次数递增。
        JsonNode again = retry(episodeId, 200);
        assertEquals("FAILED", again.at("/insuranceRegistration/status").asString());
        assertEquals(2, attempts(episodeId));

        // 更正人员号后重试成功。
        jdbc.update("update RHN_INS_PAT_COVER set CD_MEMBER_NO = 'PSN-OK-2002' where ID_PAT = ?", Long.valueOf(RESIDENT));
        JsonNode recovered = retry(episodeId, 200);
        assertEquals("REGISTERED", recovered.at("/insuranceRegistration/status").asString());
        assertEquals("MOCK-IPD-" + admission.get("episodeNo").asString(),
                recovered.at("/insuranceRegistration/insuranceVisitNo").asString());
        assertEquals(3, attempts(episodeId));

        // 已登记成功后再次重试不重复调用医保。
        assertEquals("REGISTERED", retry(episodeId, 200).at("/insuranceRegistration/status").asString());
        assertEquals(3, attempts(episodeId));
    }

    @Test
    void non_insurance_payment_is_not_required_and_retry_never_calls_insurance() throws Exception {
        JsonNode admission = admit("INS-REG-SELF", "SELF_PAY", null, 201);
        assertEquals("NOT_REQUIRED", admission.at("/insuranceRegistration/status").asString());
        JsonNode retried = retry(admission.get("id").asString(), 200);
        assertEquals("NOT_REQUIRED", retried.at("/insuranceRegistration/status").asString());
        assertEquals(0, jdbc.queryForObject("select count(*) from RHN_VIS_INP_INS_REG", Integer.class));
    }

    private int attempts(String episodeId) {
        return jdbc.queryForObject("select QTY_ATTEMPT from RHN_VIS_INP_INS_REG where ID_CARE_EPISODE = ?",
                Integer.class, Long.valueOf(episodeId));
    }

    private void insertCoverage(String memberNo) {
        jdbc.update("insert into RHN_INS_PAT_COVER (ID_PAT_COVER, REVISION, ID_TNT, ID_PAT, CD_COVER_TYPE, NA_PAYER, "
                        + "CD_MEMBER_NO, FG_PRIMARY_FLAG, DA_VALID_FROM, SD_STATUS, DT_CREATED, ID_USER_CREATED, DT_UPDATED, "
                        + "ID_USER_UPDATED) values (?, 0, ?, ?, '01', '测试医保基金', ?, true, ?, 'ACTIVE', ?, 'test', ?, 'test')",
                GlobalIds.next(), Long.valueOf(TENANT), Long.valueOf(RESIDENT), memberNo,
                LocalDate.now().minusDays(30), Instant.now(), Instant.now());
    }

    private JsonNode admit(String commandCode, String paymentMethod, String bedId, int expected) throws Exception {
        String bed = bedId == null ? "" : "\"bedId\":\"" + bedId + "\",";
        return postJson("/api/inpatient/admissions", """
                {"residentId":"%s","admissionDepartmentId":"%s","wardId":"%s",%s
                 "admissionTypeCode":"GENERAL","admissionSourceCode":"DIRECT","paymentMethodCode":"%s",
                 "admissionReason":"医保住院登记测试","admissionMethodCode":"WALKING","conditionCode":"GENERAL","nursingLevelCode":"LEVEL_III","commandCode":"%s"}
                """.formatted(RESIDENT, CLINICAL_DEPARTMENT, WARD, bed, paymentMethod, commandCode),
                rhnWorkContext(), expected);
    }

    private JsonNode retry(String episodeId, int expected) throws Exception {
        return postJson("/api/inpatient/episodes/" + episodeId + "/insurance-registration", null,
                rhnWorkContext(), expected);
    }

    private JsonNode postJson(String path, String body, RequestPostProcessor context, int expectedStatus)
            throws Exception {
        var request = post(path).with(context).contentType(MediaType.APPLICATION_JSON);
        if (body != null) request.content(body);
        return json(mockMvc.perform(request).andExpect(status().is(expectedStatus)).andReturn()
                .getResponse().getContentAsString());
    }
}
