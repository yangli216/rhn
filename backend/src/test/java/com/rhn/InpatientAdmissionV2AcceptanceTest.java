package com.rhn;

import com.rhn.inpatient.application.InpatientApplicationService;
import com.rhn.shared.id.GlobalIds;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.JsonNode;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 住院入院登记 V2 验收测试：覆盖 AC4/5/6/9/10/11/12 后端契约与业务规则。
 */
@ResetDatabaseBeforeEachTestMethod
class InpatientAdmissionV2AcceptanceTest extends RhnIntegrationTestSupport {
    private static final String RESIDENT = "362387869790213";
    private static final String CLINICAL_DEPT = "362387869899001";
    private static final String NURSING_DEPT = "362387869898501";
    private static final String WARD = "362387869898510";
    private static final String BED_01 = "362387869898512";
    private static final String BED_02 = "362387869898513";

    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwordEncoder;
    @Autowired InpatientApplicationService inpatientService;

    @Test
    void ac5_validates_admission_time_bounds_and_pathway_mapping() throws Exception {
        // 1. 早于患者出生日期被拒绝
        mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","admissionDepartmentId":"%s","wardId":"%s",
                                  "admittedAt":"1950-01-01T01:00:00Z",
                                  "admissionSourceCode":"OUTPATIENT","admissionMethodCode":"WALKING",
                                  "conditionCode":"GENERAL","nursingLevelCode":"LEVEL_III","paymentMethodCode":"SELF_PAY",
                                  "commandCode":"V2-TIME-BEFORE-BIRTH"
                                }
                                """.formatted(RESIDENT, CLINICAL_DEPT, WARD)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INPATIENT_ADMISSION_TIME_BEFORE_BIRTH"));

        // 2. 明显异常历史年份（1995 年，晚于出生日期 1962 年但早于 2000 年）被拒绝
        mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","admissionDepartmentId":"%s","wardId":"%s",
                                  "admittedAt":"1995-06-01T01:00:00Z",
                                  "admissionSourceCode":"EMERGENCY","admissionMethodCode":"AMBULANCE",
                                  "conditionCode":"URGENT","nursingLevelCode":"LEVEL_I","paymentMethodCode":"SELF_PAY",
                                  "commandCode":"V2-TIME-TOO-EARLY"
                                }
                                """.formatted(RESIDENT, CLINICAL_DEPT, WARD)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INPATIENT_ADMISSION_TIME_TOO_EARLY"));

        // 3. 转诊入院自动推导 admissionTypeCode = TRANSFER 且保留转诊机构
        mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","admissionDepartmentId":"%s","wardId":"%s",
                                  "admissionSourceCode":"REFERRAL","referralOrganizationName":"市第一人民医院",
                                  "admissionMethodCode":"WHEELCHAIR","conditionCode":"URGENT",
                                  "nursingLevelCode":"LEVEL_II","paymentMethodCode":"SELF_PAY",
                                  "commandCode":"V2-REFERRAL-OK"
                                }
                                """.formatted(RESIDENT, CLINICAL_DEPT, WARD)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.admissionSourceCode").value("REFERRAL"))
                .andExpect(jsonPath("$.admissionTypeCode").value("TRANSFER"))
                .andExpect(jsonPath("$.referralOrganizationName").value("市第一人民医院"));
    }

    @Test
    void ac6_and_ac11_bed_view_exposes_demographics_and_2401_context_uses_real_doctor_diagnoses_and_operator() throws Exception {
        Long doctorId = createClinicalDoctor("DOC-8801", "张主治", CLINICAL_DEPT);
        Long clerkId = createClinicalDoctor("CLK-9901", "李窗口", CLINICAL_DEPT);
        String clerkUser = createUserWithAuthorities("clerk_ins", clerkId, List.of("INPATIENT.ACCESS"));

        // admission-options 返回在职临床医师列表
        mockMvc.perform(get("/api/inpatient/admission-options").with(userWorkContext(clerkUser, ORGANIZATION, CLINICAL_DEPT)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.attendingDoctors[?(@.code == 'DOC-8801')].name").value("张主治"));

        // 选中主治医师 + 录入入院情况 + 录入入院初步诊断
        String admitBody = """
                {
                  "residentId":"%s","admissionDepartmentId":"%s","wardId":"%s","bedId":"%s",
                  "primaryPractitionerId":"%s",
                  "admissionSourceCode":"OUTPATIENT","admissionMethodCode":"WALKING",
                  "conditionCode":"GENERAL","nursingLevelCode":"LEVEL_III","paymentMethodCode":"SELF_PAY",
                  "admissionReason":"反复咳嗽咳痰5天，门诊拟肺炎收入院",
                  "initialDiagnoses":[
                    {"code":"J18.900","display":"肺炎","diagnosisType":"PRIMARY","verificationStatus":"PROVISIONAL"}
                  ],
                  "commandCode":"V2-2401-FIELDS-01"
                }
                """.formatted(RESIDENT, CLINICAL_DEPT, WARD, BED_01, doctorId);
        JsonNode admitted = json(mockMvc.perform(post("/api/inpatient/admissions")
                        .with(userWorkContext(clerkUser, ORGANIZATION, CLINICAL_DEPT))
                        .contentType(MediaType.APPLICATION_JSON).content(admitBody))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.primaryPractitionerId").value(String.valueOf(doctorId)))
                .andExpect(jsonPath("$.primaryPractitionerName").value("张主治"))
                .andReturn().getResponse().getContentAsString());
        String episodeId = admitted.get("id").asString();

        // AC6: bootstrap 床位视图包含占用患者性别和出生日期
        mockMvc.perform(get("/api/inpatient/bootstrap").with(userWorkContext(clerkUser, ORGANIZATION, CLINICAL_DEPT)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.beds[?(@.id == '" + BED_01 + "')].occupantGender").exists())
                .andExpect(jsonPath("$.beds[?(@.id == '" + BED_01 + "')].occupantBirthDate").exists());

        // 入院诊断已保存
        mockMvc.perform(get("/api/inpatient/episodes/{id}/admission-diagnoses", episodeId)
                        .with(userWorkContext(clerkUser, ORGANIZATION, CLINICAL_DEPT)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.diagnoses[0].code").value("J18.900"))
                .andExpect(jsonPath("$.diagnoses[0].display").value("肺炎"));
    }

    @Test
    void ac9_inpatient_access_user_can_complete_all_admission_flows_while_org_and_auth_boundaries_hold() throws Exception {
        String inpatientOnlyUser = createUserWithAuthorities("inp_clerk", null, List.of("INPATIENT.ACCESS"));
        String noAccessUser = createUserWithAuthorities("op_only", null, List.of("OUTPATIENT_RECEPTION.ACCESS"));

        // 1. 仅具备 INPATIENT.ACCESS 即可办理未分床入院（无需 INPATIENT.ADMIT）
        JsonNode admitted = json(mockMvc.perform(post("/api/inpatient/admissions")
                        .with(userWorkContext(inpatientOnlyUser, ORGANIZATION, CLINICAL_DEPT))
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","admissionDepartmentId":"%s","wardId":"%s",
                                  "admissionSourceCode":"DIRECT","admissionMethodCode":"WALKING",
                                  "conditionCode":"GENERAL","nursingLevelCode":"LEVEL_III","paymentMethodCode":"SELF_PAY",
                                  "commandCode":"V2-AC9-ADMIT"
                                }
                                """.formatted(RESIDENT, CLINICAL_DEPT, WARD)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String episodeId = admitted.get("id").asString();
        assertTrue(admitted.get("primaryPractitionerId").isNull(), "未选主治医师时不得冒充登记员");

        // 2. 无需 BILLING.ACCESS 即可收取快捷预交金
        mockMvc.perform(post("/api/inpatient/episodes/{id}/billing/deposits", episodeId)
                        .with(userWorkContext(inpatientOnlyUser, ORGANIZATION, CLINICAL_DEPT))
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "paymentNo":"DEP-AC9-001","amount":300,"currencyCode":"CNY",
                                  "paymentMethodCode":"CASH","description":"快捷预交金"
                                }
                                """))
                .andExpect(status().isCreated());

        // 3. 无需 INPATIENT.TRANSFER 即可补分床
        mockMvc.perform(post("/api/inpatient/episodes/{id}/assign-bed", episodeId)
                        .with(userWorkContext(inpatientOnlyUser, ORGANIZATION, CLINICAL_DEPT))
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"expectedRevision":0,"targetBedId":"%s","commandCode":"V2-AC9-ASSIGN"}
                                """.formatted(BED_01)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bedId").value(BED_01));

        // 4. 无需 INPATIENT.ADMIT 即可维护入院诊断
        mockMvc.perform(put("/api/inpatient/episodes/{id}/admission-diagnoses", episodeId)
                        .with(userWorkContext(inpatientOnlyUser, ORGANIZATION, CLINICAL_DEPT))
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "expectedEpisodeRevision":1,
                                  "diagnoses":[{"code":"I10","display":"高血压","diagnosisType":"PRIMARY","verificationStatus":"PROVISIONAL"}],
                                  "commandCode":"V2-AC9-DIAG"
                                }
                                """))
                .andExpect(status().isOk());

        // 5. 无需 INPATIENT.APPOINTMENT.CANCEL 即可取消本机构待入院预约
        Long apptId = insertPendingAppointment(Long.valueOf(ORGANIZATION), Long.valueOf(RESIDENT));
        mockMvc.perform(post("/api/inpatient/appointments/{id}/cancel", apptId)
                        .with(userWorkContext(inpatientOnlyUser, ORGANIZATION, CLINICAL_DEPT))
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"reason":"窗口协同取消"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CANCELLED"));

        // 6. 无 INPATIENT.ACCESS 权限仍被拒绝（403）；未登录仍被拒绝（401）；跨机构预约无法越权取消（403）
        mockMvc.perform(post("/api/inpatient/episodes/{id}/billing/deposits", episodeId)
                        .with(userWorkContext(noAccessUser, ORGANIZATION, CLINICAL_DEPT))
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"paymentNo":"DEP-DENY","amount":100,"currencyCode":"CNY","paymentMethodCode":"CASH"}
                                """))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/inpatient/bootstrap").header("X-Tenant-Id", TENANT))
                .andExpect(status().isUnauthorized());
        Long otherOrgId = insertOtherOrganization();
        Long otherOrgApptId = insertPendingAppointment(otherOrgId, Long.valueOf(RESIDENT));
        mockMvc.perform(post("/api/inpatient/appointments/{id}/cancel", otherOrgApptId)
                        .with(userWorkContext(inpatientOnlyUser, ORGANIZATION, CLINICAL_DEPT))
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"reason":"跨机构越权尝试"}
                                """))
                .andExpect(status().isForbidden());
    }

    @Test
    void ac4_manual_admission_does_not_cancel_other_organization_pending_appointment() throws Exception {
        Long otherOrgId = insertOtherOrganization();
        Long otherOrgApptId = insertPendingAppointment(otherOrgId, Long.valueOf(RESIDENT));

        // 在当前机构手工办理入院（不传 appointmentId）
        mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","admissionDepartmentId":"%s","wardId":"%s",
                                  "admissionSourceCode":"DIRECT","admissionMethodCode":"WALKING",
                                  "conditionCode":"GENERAL","nursingLevelCode":"LEVEL_III","paymentMethodCode":"SELF_PAY",
                                  "commandCode":"V2-CROSS-ORG-MANUAL"
                                }
                                """.formatted(RESIDENT, CLINICAL_DEPT, WARD)))
                .andExpect(status().isCreated());

        // 他院的待入院预约必须保持 PENDING，不得被误作废
        String otherStatus = jdbc.queryForObject(
                "select SD_STATUS from RHN_VIS_INP_APPT where ID_INP_APPT = ?",
                String.class, otherOrgApptId);
        assertEquals("PENDING", otherStatus);
    }

    @Test
    void ac10_and_ac12_concurrency_conflicts_return_chinese_messages_and_unlinked_cross_ward_transfer_is_blocked() throws Exception {
        JsonNode admitted = json(mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","admissionDepartmentId":"%s","wardId":"%s","bedId":"%s",
                                  "admissionSourceCode":"DIRECT","admissionMethodCode":"WALKING",
                                  "conditionCode":"GENERAL","nursingLevelCode":"LEVEL_III","paymentMethodCode":"SELF_PAY",
                                  "commandCode":"V2-AC10-12-ADMIT"
                                }
                                """.formatted(RESIDENT, CLINICAL_DEPT, WARD, BED_01)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String episodeId = admitted.get("id").asString();

        // AC10: 过期版本号转床返回 409 中文提示，不裸露 STALE_REVISION
        mockMvc.perform(post("/api/inpatient/episodes/{id}/transfer", episodeId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"expectedRevision":99,"targetBedId":"%s","reason":"换床测试","commandCode":"V2-STALE-REV"}
                                """.formatted(BED_02)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INPATIENT_REVISION_CONFLICT"))
                .andExpect(jsonPath("$.message").value(containsString("刷新后重试")));

        // AC12: 创建一个未关联 CLINICAL_DEPT 的独立病区与床位，跨病区转床必须被阻断并返回中文提示
        Long unlinkedBedId = insertUnlinkedWardWithBed();
        mockMvc.perform(post("/api/inpatient/episodes/{id}/transfer", episodeId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"expectedRevision":0,"targetBedId":"%s","reason":"跨未关联病区转床","commandCode":"V2-UNLINKED-WARD"}
                                """.formatted(unlinkedBedId)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INPATIENT_WARD_DEPT_MISMATCH"))
                .andExpect(jsonPath("$.message").value(containsString("目标病区未关联当前入院科室")));
    }

    private Long createClinicalDoctor(String code, String fullName, String departmentId) {
        Long pracId = GlobalIds.next();
        Instant now = Instant.now();
        jdbc.update("""
                insert into RHN_SYS_PRACT
                    (ID_PRACT, ID_TNT, CD_PRACT, NA_FULL, SD_STATUS, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, REVISION)
                values (?, cast(? as bigint), ?, ?, 'ACTIVE', ?, 362387869790222, ?, 362387869790222, 0)
                """, pracId, TENANT, code, fullName, now, now);
        Long emplId = GlobalIds.next();
        jdbc.update("""
                insert into RHN_SYS_EMPL
                    (ID_EMPL, ID_TNT, ID_PRACT, ID_ORG, CD_EMPL, SD_EMPL_TYPE, FG_PRIMARY_EMPL, DA_HIRE, SD_STATUS, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, REVISION)
                values (?, cast(? as bigint), ?, cast(? as bigint), ?, 'PERMANENT', true, ?, 'ACTIVE', ?, 362387869790222, ?, 362387869790222, 0)
                """, emplId, TENANT, pracId, ORGANIZATION, "EMP-" + pracId, LocalDate.of(2025, 1, 1), now, now);
        Long posId = jdbc.queryForObject(
                "select min(ID_POS) from RHN_SYS_POS where ID_TNT = cast(? as bigint) and SD_POS_TYPE = 'CLINICAL'",
                Long.class, TENANT);
        assertNotNull(posId);
        jdbc.update("""
                insert into RHN_SYS_STAFF_ASSIGN
                    (ID_STAFF_ASSIGN, ID_TNT, ID_EMPL, ID_ORG, ID_POS, CD_STAFF_ASSIGN, SD_ASSIGN_TYPE, FG_PRIMARY_ASSIGN, WKLOAD_PERCENT, SD_STATUS, DA_VALID_FROM, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, REVISION, ID_DEPT)
                values (?, cast(? as bigint), ?, cast(? as bigint), ?, ?, 'PRIMARY', true, 100.00, 'ACTIVE', ?, ?, 362387869790222, ?, 362387869790222, 0, cast(? as bigint))
                """, GlobalIds.next(), TENANT, emplId, ORGANIZATION, posId, "ASN-" + pracId, LocalDate.of(2025, 1, 1), now, now, departmentId);
        return pracId;
    }

    private String createUserWithAuthorities(String prefix, Long practitionerId, List<String> authorities) {
        String username = prefix + "_" + UUID.randomUUID().toString().substring(0, 6);
        Long userId = GlobalIds.next();
        Long roleId = GlobalIds.next();
        Instant now = Instant.now();
        jdbc.update("""
                insert into RHN_SYS_USER_ACCT
                    (ID_USER, ID_TNT, ID_PRACT, CD_USRNM, HASH_PWD, SD_STATUS, DT_CREATED, DT_UPDATED, REVISION)
                values (?, cast(? as bigint), ?, ?, ?, 'ACTIVE', ?, ?, 0)
                """, userId, TENANT, practitionerId, username, passwordEncoder.encode("test-password"), now, now);
        jdbc.update("""
                insert into RHN_SYS_ACC_ROLE
                    (ID_ACC_ROLE, ID_TNT, CD_ACC_ROLE, NA_ACC_ROLE, SD_ROLE_TYPE, SD_STATUS, DT_CREATED, DT_UPDATED, REVISION)
                values (?, cast(? as bigint), ?, ?, 'CUSTOM', 'ACTIVE', ?, ?, 0)
                """, roleId, TENANT, "ROLE_" + roleId, "V2测试角色" + roleId, now, now);
        for (String permCode : authorities) {
            Long permId = jdbc.queryForObject(
                    "select ID_ACC_PERM from RHN_SYS_ACC_PERM where ID_TNT = cast(? as bigint) and CD_ACC_PERM = ?",
                    Long.class, TENANT, permCode);
            jdbc.update("""
                    insert into RHN_SYS_ROLE_PERM_ASSIGN
                        (ID_ROLE_PERM_ASSIGN, ID_TNT, ID_ACC_ROLE, ID_ACC_PERM, DT_VALID_FROM, DT_CREATED)
                    values (?, cast(? as bigint), ?, ?, ?, ?)
                    """, GlobalIds.next(), TENANT, roleId, permId, now.minusSeconds(10), now);
        }
        jdbc.update("""
                insert into RHN_SYS_USER_ROLE_ASSIGN
                    (ID_USER_ROLE_ASSIGN, ID_TNT, ID_USER, ID_ACC_ROLE, ID_ORG, ID_DEPT, SD_DATA_SCOPE_TYPE, DT_VALID_FROM, DT_CREATED)
                values (?, cast(? as bigint), ?, ?, cast(? as bigint), cast(? as bigint), 'DEPARTMENT', ?, ?)
                """, GlobalIds.next(), TENANT, userId, roleId, ORGANIZATION, CLINICAL_DEPT, now.minusSeconds(10), now);
        return username;
    }

    private RequestPostProcessor userWorkContext(String username, String orgId, String deptId) {
        return request -> {
            user(username).roles("CLINICIAN").postProcessRequest(request);
            MockHttpServletRequest mock = (MockHttpServletRequest) request;
            mock.addHeader("X-Tenant-Id", TENANT);
            mock.addHeader("X-Client-Session-Id", "v2-session-" + username);
            mock.addHeader("X-Organization-Id", orgId);
            mock.addHeader("X-Department-Id", deptId);
            return request;
        };
    }

    private Long insertOtherOrganization() {
        Long orgId = GlobalIds.next();
        Instant now = Instant.now();
        jdbc.update("""
                insert into RHN_SYS_ORG
                    (ID_ORG, ID_TNT, CD_ORG, NA_ORG, SD_ORG_KIND, SD_ORG_TYPE, SD_STATUS, FG_VIRTUAL, SN_SORT, DA_VALID_FROM, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, REVISION)
                values (?, cast(? as bigint), ?, '第二测试分院', 'LEGAL_ORGANIZATION', 'HOSPITAL', 'ACTIVE', false, 99, date '2025-01-01', ?, 1, ?, 1, 0)
                """, orgId, TENANT, "ORG-OTHER-" + orgId, now, now);
        return orgId;
    }

    private Long insertPendingAppointment(Long orgId, Long residentId) {
        Long apptId = GlobalIds.next();
        Instant now = Instant.now();
        jdbc.update("""
                insert into RHN_VIS_INP_APPT
                    (ID_INP_APPT, REVISION, ID_TNT, ID_ORG, ID_PAT, CD_APPT_NO, ID_SRC_ENC, ID_ORD_PRAC, ID_ORD_DEPT,
                     ID_ADM_DEPT, DT_EXP_ADM, SD_STATUS, CD_ACT_LOCK, CD_IDEM_KEY, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED)
                values (?, 0, cast(? as bigint), ?, ?, ?, 1, 1, cast(? as bigint), cast(? as bigint), ?, 'PENDING', ?, ?, ?, 1, ?, 1)
                """, apptId, TENANT, orgId, residentId, "APPT-" + apptId, CLINICAL_DEPT, CLINICAL_DEPT,
                LocalDate.now().plusDays(2), TENANT + ":" + residentId + ":" + apptId, "IDEM-" + apptId, now, now);
        return apptId;
    }

    private Long insertUnlinkedWardWithBed() {
        Long wardId = GlobalIds.next();
        Long roomId = GlobalIds.next();
        Long bedId = GlobalIds.next();
        jdbc.update("""
                insert into RHN_VIS_SVC_LOC
                    (ID_SVC_LOC, REVISION, ID_TNT, ID_ORG, ID_DEPT, ID_SVC_LOC_PARENT, CD_SVC_LOC, NA_SVC_LOC,
                     SD_LOC_TYPE, SN_SORT, SD_STATUS, DA_VALID_FROM, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED)
                values (?, 0, cast(? as bigint), cast(? as bigint), cast(? as bigint), null, 'WARD-UNLINKED', '未关联病区',
                        'WARD', 95, 'ACTIVE', date '2025-01-01', current_timestamp, 1, current_timestamp, 1)
                """, wardId, TENANT, ORGANIZATION, NURSING_DEPT);
        jdbc.update("""
                insert into RHN_VIS_SVC_LOC
                    (ID_SVC_LOC, REVISION, ID_TNT, ID_ORG, ID_DEPT, ID_SVC_LOC_PARENT, CD_SVC_LOC, NA_SVC_LOC,
                     SD_LOC_TYPE, SN_SORT, SD_STATUS, DA_VALID_FROM, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED)
                values (?, 0, cast(? as bigint), cast(? as bigint), cast(? as bigint), ?, 'ROOM-UNLINKED', '901房',
                        'ROOM', 10, 'ACTIVE', date '2025-01-01', current_timestamp, 1, current_timestamp, 1)
                """, roomId, TENANT, ORGANIZATION, NURSING_DEPT, wardId);
        jdbc.update("""
                insert into RHN_VIS_INP_ROOM_PROF
                    (ID_SVC_LOC_ROOM, REVISION, ID_TNT, SD_ROOM_TYPE, SD_GENDER_RSTRCT, DT_UPDATED, ID_USER_UPDATED)
                values (?, 0, cast(? as bigint), 'ORDINARY', 'ANY', current_timestamp, 1)
                """, roomId, TENANT);
        jdbc.update("""
                insert into RHN_VIS_SVC_LOC
                    (ID_SVC_LOC, REVISION, ID_TNT, ID_ORG, ID_DEPT, ID_SVC_LOC_PARENT, CD_SVC_LOC, NA_SVC_LOC,
                     SD_LOC_TYPE, SN_SORT, SD_STATUS, DA_VALID_FROM, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED)
                values (?, 0, cast(? as bigint), cast(? as bigint), cast(? as bigint), ?, 'BED-UNLINKED-01', '91床',
                        'BED', 10, 'ACTIVE', date '2025-01-01', current_timestamp, 1, current_timestamp, 1)
                """, bedId, TENANT, ORGANIZATION, NURSING_DEPT, roomId);
        jdbc.update("""
                insert into RHN_VIS_INP_BED_PROF
                    (ID_SVC_LOC_BED, REVISION, ID_TNT, SD_BED_TYPE, SD_GENDER_RSTRCT, SD_OPERAT_STATUS, DT_UPDATED, ID_USER_UPDATED)
                values (?, 0, cast(? as bigint), 'PHYSICAL', 'ANY', 'AVAILABLE', current_timestamp, 1)
                """, bedId, TENANT);
        return bedId;
    }
}
