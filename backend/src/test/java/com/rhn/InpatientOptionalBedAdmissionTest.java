package com.rhn;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.JsonNode;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 入院登记床位可选、入院科室与病区独立，以及登记后补分床位。 */
@ResetDatabaseBeforeEachTestMethod
class InpatientOptionalBedAdmissionTest extends RhnIntegrationTestSupport {
    private static final String RESIDENT = "362387869790213";
    private static final String CLINICAL_DEPARTMENT = "362387869899001";
    private static final String NURSING_DEPARTMENT = "362387869898501";
    private static final String WARD = "362387869898510";
    private static final String ROOM = "362387869898511";
    private static final String BED_01 = "362387869898512";
    private static final String BED_02 = "362387869898513";
    private static final String OTHER_WARD = "362387869898590";

    @Autowired JdbcTemplate jdbcTemplate;

    @Test
    void admission_without_bed_creates_no_occupancy_and_keeps_every_reader_null_safe() throws Exception {
        JsonNode admission = admit("OPT-BED-NONE", CLINICAL_DEPARTMENT, WARD, null, 201);
        String episodeId = admission.get("id").asString();
        String encounterId = admission.get("encounterId").asString();

        assertEquals("ADMITTED", admission.get("status").asString());
        assertTrue(admission.get("bedId").isNull());
        assertTrue(admission.get("bedNo").isNull());
        assertTrue(admission.get("roomId").isNull());
        assertEquals(WARD, admission.get("wardId").asString());
        assertEquals("综合病区", admission.get("wardName").asString());
        assertEquals(CLINICAL_DEPARTMENT, admission.get("admissionDepartmentId").asString());
        assertEquals("内科门诊", admission.get("admissionDepartmentName").asString());
        assertEquals("NOT_REQUIRED", admission.at("/insuranceRegistration/status").asString());
        assertEquals(0, count("select count(*) from RHN_VIS_INP_BED_OCCUP where ID_CARE_EPISODE = ?", episodeId));
        assertEquals(0, count("select count(*) from RHN_VIS_ENC_LOC_HIST where ID_ENC = ?", encounterId));
        assertEquals(1, count("select count(*) from RHN_VIS_ENC where ID_ENC = ? and ID_SVC_LOC is null", encounterId));
        assertEquals(1, count("select count(*) from RHN_VIS_INP_EVT where ID_CARE_EPISODE = ? "
                + "and SD_EVT_TYPE = 'ADMITTED' and ID_SVC_LOC_TARGET is null", episodeId));

        // 重放同一业务请求号不重复建档。
        JsonNode replay = admit("OPT-BED-NONE", CLINICAL_DEPARTMENT, WARD, null, 201);
        assertEquals(episodeId, replay.get("id").asString());
        assertEquals(1, count("select count(*) from RHN_VIS_INP_EVT where ID_CARE_EPISODE = ?", episodeId));

        // 床位视图不变：全部可用，未分床患者出现在登记列表中。
        mockMvc.perform(get("/api/inpatient/bootstrap").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.beds.length()").value(4))
                .andExpect(jsonPath("$.beds[?(@.id == '" + BED_01 + "')].displayStatus").value("AVAILABLE"))
                .andExpect(jsonPath("$.episodes.length()").value(1))
                .andExpect(jsonPath("$.episodes[0].bedId").doesNotExist())
                .andExpect(jsonPath("$.episodes[0].wardName").value("综合病区"));

        // 病区患者一览按病区归属，不依赖床位。
        Instant from = Instant.now().minus(1, ChronoUnit.HOURS);
        mockMvc.perform(get("/api/inpatient/ward-board").with(wardContext())
                        .queryParam("from", from.toString()).queryParam("to", from.plus(8, ChronoUnit.HOURS).toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.metrics.patientCount").value(1))
                .andExpect(jsonPath("$.patients[0].bedNo").doesNotExist())
                .andExpect(jsonPath("$.patients[0].wardName").value("综合病区"));

        // 体温单：入院事件的位置为空，周视图可正常读取。
        mockMvc.perform(get("/api/inpatient/episodes/{id}/temperature-chart", episodeId).with(rhnWorkContext()))
                .andExpect(status().isOk());
        assertEquals(1, count("select count(*) from RHN_VIS_INP_CHART_EVT where ID_CARE_EPISODE = ? "
                + "and SD_EVT_TYPE = 'ADMISSION' and ID_SVC_LOC_TARGET is null", episodeId));

        // 床日记账：从未分床的日期不产生床位费，也不报缺少位置。
        Instant admittedAt = LocalDate.now().minusDays(2).atTime(8, 0).atZone(ZoneId.of("Asia/Shanghai")).toInstant();
        jdbcTemplate.update("update RHN_VIS_CARE_EPISODE set DT_START = ? where ID_CARE_EPISODE = ?",
                admittedAt, Long.valueOf(episodeId));
        JsonNode posting = postJson("/api/inpatient/episodes/" + episodeId + "/billing/bed-days/post", """
                {"throughDate":"%s","currencyCode":"CNY","commandCode":"OPT-BED-NONE-DAYS"}
                """.formatted(LocalDate.now()), rhnWorkContext(), 200);
        assertEquals(0, posting.get("createdCount").asInt());
        assertEquals(0, count("select count(*) from RHN_VIS_INP_BED_DAY_FACT where ID_CARE_EPISODE = ?", episodeId));
        mockMvc.perform(get("/api/inpatient/episodes/{id}/billing/daily-statement", episodeId).with(rhnWorkContext()))
                .andExpect(status().isOk());

        // 无占床直接出院：不需要释放床位。
        prepareSignedDischargeRecord(RESIDENT, encounterId, "OPT-BED-NONE");
        recordPrimaryDischargeDiagnosis(episodeId, 0, "J18.900", "肺炎", "OPT-BED-NONE-DIAGNOSIS");
        postJson("/api/inpatient/episodes/" + episodeId + "/discharge", """
                {"expectedRevision":0,"dispositionCode":"HOME","note":"未分床出院","commandCode":"OPT-BED-NONE-DISCHARGE"}
                """, rhnWorkContext(), 200);
        mockMvc.perform(get("/api/inpatient/bootstrap").with(rhnWorkContext()).queryParam("status", "ALL"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.episodes[0].status").value("DISCHARGED"))
                .andExpect(jsonPath("$.episodes[0].bedId").doesNotExist());
        assertEquals(1, count("select count(*) from RHN_VIS_INP_EVT where ID_CARE_EPISODE = ? "
                + "and SD_EVT_TYPE = 'DISCHARGED' and ID_SVC_LOC_SRC is null", episodeId));
        assertEquals(0, count("select count(*) from RHN_VIS_INP_BED_OCCUP where ID_TNT = ?", TENANT));
    }

    @Test
    void admission_with_bed_keeps_ward_and_admission_department_independent_of_the_bed() throws Exception {
        JsonNode admission = admit("OPT-BED-WITH", CLINICAL_DEPARTMENT, WARD, BED_01, 201);

        assertEquals(BED_01, admission.get("bedId").asString());
        assertEquals("01床", admission.get("bedNo").asString());
        assertEquals(ROOM, admission.get("roomId").asString());
        assertEquals(WARD, admission.get("wardId").asString());
        assertEquals(CLINICAL_DEPARTMENT, admission.get("admissionDepartmentId").asString());
        assertEquals(NURSING_DEPARTMENT, admission.get("departmentId").asString());
        assertEquals(1, count("select count(*) from RHN_VIS_INP_BED_OCCUP where ID_CARE_EPISODE = ?",
                admission.get("id").asString()));
        assertEquals(1, count("select count(*) from RHN_VIS_ENC_LOC_HIST where ID_ENC = ?",
                admission.get("encounterId").asString()));
    }

    @Test
    void invalid_department_ward_or_bed_scope_is_rejected_without_creating_records() throws Exception {
        // 入院科室必须是临床科室：护理单元不可。
        assertEquals("INPATIENT_ADMISSION_DEPARTMENT_INVALID",
                admit("OPT-BAD-DEPT", NURSING_DEPARTMENT, WARD, null, 400).get("code").asString());
        // 病区必须是 WARD 节点：病房不可。
        assertEquals("INPATIENT_WARD_INVALID",
                admit("OPT-BAD-WARD", CLINICAL_DEPARTMENT, ROOM, null, 400).get("code").asString());
        assertEquals("INPATIENT_WARD_NOT_FOUND",
                admit("OPT-NO-WARD", CLINICAL_DEPARTMENT, "999", null, 404).get("code").asString());

        // 床位不属于所选病区。
        insertOtherWard();
        assertEquals("INPATIENT_BED_WARD_MISMATCH",
                admit("OPT-BED-MISMATCH", CLINICAL_DEPARTMENT, OTHER_WARD, BED_01, 400).get("code").asString());
        assertEquals(0, count("select count(*) from RHN_VIS_CARE_EPISODE where ID_TNT = ?", TENANT));

        // 科室与病区为必填。
        mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"residentId\":\"" + RESIDENT + "\",\"commandCode\":\"OPT-MISSING\"}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void assign_bed_is_idempotent_scoped_to_the_ward_and_rejects_patients_who_already_hold_a_bed() throws Exception {
        JsonNode admission = admit("OPT-ASSIGN-ADMIT", CLINICAL_DEPARTMENT, WARD, null, 201);
        String episodeId = admission.get("id").asString();

        // 无占床者不能转床，需先分配床位。
        JsonNode transfer = postJson("/api/inpatient/episodes/" + episodeId + "/transfer", """
                {"expectedRevision":0,"targetBedId":"%s","reason":"尝试转床","commandCode":"OPT-ASSIGN-TRANSFER"}
                """.formatted(BED_01), rhnWorkContext(), 409);
        assertEquals("INPATIENT_BED_NOT_ASSIGNED", transfer.get("code").asString());
        assertTrue(transfer.get("message").asString().contains("分配床位"));

        String assignBody = """
                {"expectedRevision":0,"targetBedId":"%s","commandCode":"OPT-ASSIGN-01"}
                """.formatted(BED_01);
        JsonNode assigned = postJson("/api/inpatient/episodes/" + episodeId + "/assign-bed",
                assignBody, rhnWorkContext(), 200);
        assertEquals(BED_01, assigned.get("bedId").asString());
        assertEquals("01床", assigned.get("bedNo").asString());
        assertEquals(ROOM, assigned.get("roomId").asString());
        assertEquals(1, assigned.get("revision").asInt());
        assertEquals(1, count("select count(*) from RHN_VIS_INP_BED_OCCUP where ID_CARE_EPISODE = ?", episodeId));
        assertEquals(1, count("select count(*) from RHN_VIS_ENC_LOC_HIST where ID_ENC = ? and SD_STATUS = 'ACTIVE'",
                admission.get("encounterId").asString()));
        assertEquals(1, count("select count(*) from RHN_VIS_INP_EVT where ID_CARE_EPISODE = ? "
                + "and SD_EVT_TYPE = 'BED_ASSIGNED'", episodeId));
        mockMvc.perform(get("/api/inpatient/bootstrap").with(rhnWorkContext()))
                .andExpect(jsonPath("$.beds[?(@.id == '" + BED_01 + "')].displayStatus").value("OCCUPIED"));

        // 幂等重放：不重复占床、不重复事件，也不因版本已变化而冲突。
        JsonNode replay = postJson("/api/inpatient/episodes/" + episodeId + "/assign-bed",
                assignBody, rhnWorkContext(), 200);
        assertEquals(BED_01, replay.get("bedId").asString());
        assertEquals(1, count("select count(*) from RHN_VIS_INP_BED_OCCUP where ID_CARE_EPISODE = ?", episodeId));
        assertEquals(1, count("select count(*) from RHN_VIS_INP_EVT where ID_CARE_EPISODE = ? "
                + "and SD_EVT_TYPE = 'BED_ASSIGNED'", episodeId));

        // 已有床位者再次分配（新请求号）被拒，应使用转床。
        JsonNode again = postJson("/api/inpatient/episodes/" + episodeId + "/assign-bed", """
                {"expectedRevision":1,"targetBedId":"%s","commandCode":"OPT-ASSIGN-02"}
                """.formatted(BED_02), rhnWorkContext(), 409);
        assertEquals("INPATIENT_BED_ALREADY_ASSIGNED", again.get("code").asString());

        // 分配后转床照常工作。
        postJson("/api/inpatient/episodes/" + episodeId + "/transfer", """
                {"expectedRevision":1,"targetBedId":"%s","reason":"分床后转床","commandCode":"OPT-ASSIGN-TRANSFER-2"}
                """.formatted(BED_02), rhnWorkContext(), 200);

        // 请求号不能被其他住院操作复用。
        JsonNode reused = postJson("/api/inpatient/episodes/" + episodeId + "/assign-bed", """
                {"expectedRevision":2,"targetBedId":"%s","commandCode":"OPT-ASSIGN-ADMIT"}
                """.formatted(BED_01), rhnWorkContext(), 409);
        assertEquals("INPATIENT_COMMAND_REUSED", reused.get("code").asString());
    }

    @Test
    void assign_bed_rejects_a_bed_outside_the_admission_ward_and_a_discharged_patient() throws Exception {
        insertOtherWard();
        JsonNode admission = admit("OPT-ASSIGN-OTHER-WARD", CLINICAL_DEPARTMENT, OTHER_WARD, null, 201);
        String episodeId = admission.get("id").asString();
        assertEquals(OTHER_WARD, admission.get("wardId").asString());
        assertEquals("备用病区", admission.get("wardName").asString());

        JsonNode mismatch = postJson("/api/inpatient/episodes/" + episodeId + "/assign-bed", """
                {"expectedRevision":0,"targetBedId":"%s","commandCode":"OPT-ASSIGN-MISMATCH"}
                """.formatted(BED_01), rhnWorkContext(), 400);
        assertEquals("INPATIENT_BED_WARD_MISMATCH", mismatch.get("code").asString());
        assertEquals(0, count("select count(*) from RHN_VIS_INP_BED_OCCUP where ID_CARE_EPISODE = ?", episodeId));

        jdbcTemplate.update("update RHN_VIS_CARE_EPISODE set SD_STATUS = 'DISCHARGED' where ID_CARE_EPISODE = ?",
                Long.valueOf(episodeId));
        JsonNode discharged = postJson("/api/inpatient/episodes/" + episodeId + "/assign-bed", """
                {"expectedRevision":0,"targetBedId":"%s","commandCode":"OPT-ASSIGN-DISCHARGED"}
                """.formatted(BED_01), rhnWorkContext(), 409);
        assertEquals("INPATIENT_EPISODE_NOT_ADMITTED", discharged.get("code").asString());
    }

    /** 与综合病区同属一个护理单元科室的第二个病区，没有任何床位。 */
    private void insertOtherWard() {
        jdbcTemplate.update("""
                insert into RHN_VIS_SVC_LOC (ID_SVC_LOC, REVISION, ID_TNT, ID_ORG, ID_DEPT, ID_SVC_LOC_PARENT,
                    CD_SVC_LOC, NA_SVC_LOC, SD_LOC_TYPE, SN_SORT, SD_STATUS, DA_VALID_FROM, DT_CREATED,
                    ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED)
                values (?, 0, ?, ?, ?, null, 'WARD-SPARE', '备用病区', 'WARD', 90, 'ACTIVE', date '2026-01-01',
                    current_timestamp, 1, current_timestamp, 1)
                """, Long.valueOf(OTHER_WARD), Long.valueOf(TENANT), Long.valueOf(ORGANIZATION),
                Long.valueOf(NURSING_DEPARTMENT));
    }

    private JsonNode admit(String commandCode, String departmentId, String wardId, String bedId, int expected)
            throws Exception {
        String bed = bedId == null ? "" : "\"bedId\":\"" + bedId + "\",";
        return postJson("/api/inpatient/admissions", """
                {"residentId":"%s","admissionDepartmentId":"%s","wardId":"%s",%s
                 "admissionTypeCode":"GENERAL","admissionSourceCode":"DIRECT",
                 "admissionReason":"床位可选入院测试","commandCode":"%s"}
                """.formatted(RESIDENT, departmentId, wardId, bed, commandCode), rhnWorkContext(), expected);
    }

    private JsonNode postJson(String path, String body, RequestPostProcessor context, int expectedStatus)
            throws Exception {
        return json(mockMvc.perform(post(path).with(context).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().is(expectedStatus)).andReturn().getResponse().getContentAsString());
    }

    private RequestPostProcessor wardContext() {
        return request -> {
            rhn().postProcessRequest(request);
            ((MockHttpServletRequest) request).addHeader("X-Organization-Id", ORGANIZATION);
            ((MockHttpServletRequest) request).addHeader("X-Department-Id", NURSING_DEPARTMENT);
            return request;
        };
    }

    private int count(String sql, String id) {
        return jdbcTemplate.queryForObject(sql, Integer.class, Long.valueOf(id));
    }
}
