package com.rhn;

import com.rhn.shared.id.GlobalIds;
import com.rhn.shared.time.BusinessTime;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.JsonNode;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class InpatientAppointmentFlowTest extends RhnIntegrationTestSupport {
    private static final String INTERNAL_MEDICINE_DEPT = "362387869899001";
    private static final String SURGERY_DEPT = "362387869899005";
    private static final String WARD_ID = "362387869898510";
    private static final String BED_01 = "362387869898512";
    private static final String BED_02 = "362387869898513";

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    org.springframework.security.crypto.password.PasswordEncoder passwordEncoder;

    @Test
    void outpatient_appointment_concurrency_expiration_permissions_and_admission_import_lifecycle() throws Exception {
        LocalDate today = BusinessTime.today();

        // 1. 准备居民与接诊中的内科门诊就诊（含默认门诊诊断）
        String resident1 = createResident("住院预约患者甲");
        String encounter1 = registerAndStartEncounter(resident1, DEPARTMENT, rhnWorkContext());
        saveEncounterDiagnosis(encounter1, "I10", "原发性高血压");

        // 2. 跨科室开立预约（不传 diagnoses，验证自动带入门诊诊断；不传 wardId 验证病区可选；不产生押金或费用）
        String createCmd1 = "APPT-CREATE-1-" + UUID.randomUUID();
        String appt1Body = """
                {
                  "sourceEncounterId":"%s",
                  "residentId":"%s",
                  "admissionDepartmentId":"%s",
                  "expectedAdmissionDate":"%s",
                  "admissionReason":"血压持续升高，建议住院调压",
                  "commandCode":"%s"
                }
                """.formatted(encounter1, resident1, SURGERY_DEPT, today.plusDays(1), createCmd1);
        String appt1Json = mockMvc.perform(post("/api/inpatient/appointments")
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(appt1Body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("PENDING"))
                .andExpect(jsonPath("$.statusText").value("待入院"))
                .andExpect(jsonPath("$.sourceEncounterId").value(encounter1))
                .andExpect(jsonPath("$.orderingDepartmentId").value(DEPARTMENT))
                .andExpect(jsonPath("$.admissionDepartmentId").value(SURGERY_DEPT))
                .andExpect(jsonPath("$.diagnosisCode").value("I10"))
                .andExpect(jsonPath("$.diagnosisDisplay").value("原发性高血压"))
                .andExpect(jsonPath("$.diagnoses.length()").value(1))
                .andReturn().getResponse().getContentAsString();
        String appt1Id = json(appt1Json).get("id").asString();
        assertTrue(json(appt1Json).get("appointmentNo").asString().startsWith("IPA"));

        // 幂等重放返回同一预约
        mockMvc.perform(post("/api/inpatient/appointments")
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(appt1Body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(appt1Id));

        // 验证预约不产生押金或费用记录
        assertEquals(0, jdbc.queryForObject(
                "select count(*) from RHN_BIL_PAY where ID_TNT = cast(? as bigint)",
                Integer.class, TENANT));
        assertEquals(0, jdbc.queryForObject(
                "select count(*) from RHN_BIL_CHARGE_ITEM where ID_TNT = cast(? as bigint)",
                Integer.class, TENANT));

        // 3. 同一患者已有 PENDING 预约时再次开立 -> 拒绝并提示已有科室与预计入院日期
        String dupBody = """
                {
                  "sourceEncounterId":"%s",
                  "residentId":"%s",
                  "admissionDepartmentId":"%s",
                  "expectedAdmissionDate":"%s",
                  "commandCode":"APPT-DUP-%s"
                }
                """.formatted(encounter1, resident1, INTERNAL_MEDICINE_DEPT, today.plusDays(2), UUID.randomUUID());
        mockMvc.perform(post("/api/inpatient/appointments")
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(dupBody))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INPATIENT_APPOINTMENT_ALREADY_EXISTS"))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.allOf(
                        org.hamcrest.Matchers.containsString("外科"),
                        org.hamcrest.Matchers.containsString(today.plusDays(1).toString()))));

        // 4. 并发开立测试：同一患者同时发两个请求，最多只有一条成功
        String residentConcurrent = createResident("并发预约患者");
        String encounterConcurrent = registerAndStartEncounter(residentConcurrent, DEPARTMENT, rhnWorkContext());
        saveEncounterDiagnosis(encounterConcurrent, "J18.9", "肺炎");
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch ready = new CountDownLatch(2);
            CountDownLatch go = new CountDownLatch(1);
            List<Callable<Integer>> tasks = new ArrayList<>();
            for (int i = 0; i < 2; i++) {
                final int idx = i;
                tasks.add(() -> {
                    ready.countDown();
                    go.await();
                    MvcResult result = mockMvc.perform(post("/api/inpatient/appointments")
                                    .with(rhnWorkContext())
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content("""
                                            {
                                              "sourceEncounterId":"%s",
                                              "residentId":"%s",
                                              "admissionDepartmentId":"%s",
                                              "expectedAdmissionDate":"%s",
                                              "commandCode":"APPT-RACE-%d-%s"
                                            }
                                            """.formatted(encounterConcurrent, residentConcurrent,
                                            INTERNAL_MEDICINE_DEPT, today.plusDays(1), idx, UUID.randomUUID())))
                            .andReturn();
                    return result.getResponse().getStatus();
                });
            }
            List<Future<Integer>> futures = new ArrayList<>();
            for (Callable<Integer> task : tasks) futures.add(pool.submit(task));
            ready.await();
            go.countDown();
            List<Integer> statuses = new ArrayList<>();
            for (Future<Integer> f : futures) statuses.add(f.get());
            assertEquals(1, statuses.stream().filter(s -> s == 201).count(), "并发请求只能一条成功: " + statuses);
            assertEquals(1, statuses.stream().filter(s -> s == 409).count(), "另一条并发请求应返回冲突: " + statuses);
        } finally {
            pool.shutdownNow();
        }

        // 5. 权限与取消权限测试：
        // 5a. 无预约权限用户调用开立/取消返回 403
        String noPermUser = createUserWithAuthorities("noperm_user", null, DEPARTMENT, List.of("OUTPATIENT_RECEPTION.ACCESS"));
        mockMvc.perform(post("/api/inpatient/appointments")
                        .with(userWorkContext(noPermUser, DEPARTMENT))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(dupBody.replace("APPT-DUP-", "APPT-NOPERM-")))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/inpatient/appointments/{id}/cancel", appt1Id)
                        .with(userWorkContext(noPermUser, DEPARTMENT))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"无权限尝试\"}"))
                .andExpect(status().isForbidden());

        // 5b. 外科医生（有 CANCEL 权限但不属于开单科室且无 INPATIENT.ADMIT）尝试取消全科开立的预约 -> 403
        Long surgeryPracId = createPractitionerInDepartment(SURGERY_DEPT, "外科医生甲");
        String surgeryDoc = createUserWithAuthorities("surg_doc", surgeryPracId, SURGERY_DEPT,
                List.of("OUTPATIENT_RECEPTION.ACCESS", "INPATIENT.APPOINTMENT.VIEW", "INPATIENT.APPOINTMENT.CANCEL"));
        mockMvc.perform(post("/api/inpatient/appointments/{id}/cancel", appt1Id)
                        .with(userWorkContext(surgeryDoc, SURGERY_DEPT))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"非开单科室尝试取消\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("INPATIENT_APPOINTMENT_CANCEL_FORBIDDEN"));

        // 5c. 同开单科室另一医生（在 DEPARTMENT 有任职且有 CANCEL 权限）可以取消，并可重新开立
        Long sameDeptPracId = createPractitionerInDepartment(DEPARTMENT, "全科同事医生");
        String sameDeptDoc = createUserWithAuthorities("gp_colleague", sameDeptPracId, DEPARTMENT,
                List.of("OUTPATIENT_RECEPTION.ACCESS", "INPATIENT.APPOINTMENT.VIEW", "INPATIENT.APPOINTMENT.CANCEL"));
        mockMvc.perform(post("/api/inpatient/appointments/{id}/cancel", appt1Id)
                        .with(userWorkContext(sameDeptDoc, DEPARTMENT))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"患者暂缓住院\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CANCELLED"))
                .andExpect(jsonPath("$.cancelReason").value("患者暂缓住院"));

        // 已取消的预约不能再次取消（说明当前状态）
        mockMvc.perform(post("/api/inpatient/appointments/{id}/cancel", appt1Id)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"重复取消\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INPATIENT_APPOINTMENT_STATUS_INVALID"))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("已取消")));

        // 6. 重新开立（带病区与自定义诊断），并测试默认 7 天过期 vs 改为 10 天后恢复可调入
        String appt2Json = mockMvc.perform(post("/api/inpatient/appointments")
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "sourceEncounterId":"%s",
                                  "residentId":"%s",
                                  "admissionDepartmentId":"%s",
                                  "wardId":"%s",
                                  "expectedAdmissionDate":"%s",
                                  "diagnoses":[{"code":"I10","display":"原发性高血压（重度）","diagnosisType":"PRIMARY","verificationStatus":"CONFIRMED"}],
                                  "admissionReason":"急需住院调整降压方案",
                                  "commandCode":"APPT-RECREATE-%s"
                                }
                                """.formatted(encounter1, resident1, INTERNAL_MEDICINE_DEPT, WARD_ID,
                                today.plusDays(1), UUID.randomUUID())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.wardId").value(WARD_ID))
                .andReturn().getResponse().getContentAsString();
        String appt2Id = json(appt2Json).get("id").asString();

        // 模拟预计入院日期为 8 天前（默认 7 天有效期 -> 已过期）
        jdbc.update("update RHN_VIS_INP_APPT set DT_EXP_ADM = ? where ID_INP_APPT = cast(? as bigint)",
                java.sql.Date.valueOf(today.minusDays(8)), appt2Id);

        mockMvc.perform(get("/api/inpatient/appointments").param("status", "PENDING").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.id == '%s')]".formatted(appt2Id)).isEmpty());

        mockMvc.perform(get("/api/inpatient/appointments/{id}", appt2Id).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("EXPIRED"))
                .andExpect(jsonPath("$.statusText").value("已过期"));

        // 机构将有效期改为 10 天后，第 8 天的未登记预约恢复为“待入院”且可调入
        setOrganizationValidityDays(10);
        mockMvc.perform(get("/api/inpatient/appointments").param("status", "PENDING").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.id == '%s')].status".formatted(appt2Id)).value("PENDING"));

        // 改回 7 天并确认过期预约不可取消且不可调入
        setOrganizationValidityDays(7);
        mockMvc.perform(post("/api/inpatient/appointments/{id}/cancel", appt2Id)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"过期后尝试取消\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INPATIENT_APPOINTMENT_STATUS_INVALID"))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("已过期")));

        // 7. 过期释放患者唯一锁：可重新开立预约，先占用 BED_01 验证入院失败时预约保持 PENDING，再成功调入 BED_02
        String otherResident = createResident("占床测试患者");
        mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(admissionPayload(otherResident, BED_01, null, "ADMIT-OCCUPY-BED01-" + UUID.randomUUID())))
                .andExpect(status().isCreated());

        String appt3Json = mockMvc.perform(post("/api/inpatient/appointments")
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "sourceEncounterId":"%s",
                                  "residentId":"%s",
                                  "admissionDepartmentId":"%s",
                                  "wardId":"%s",
                                  "expectedAdmissionDate":"%s",
                                  "admissionReason":"复诊后再次预约住院",
                                  "commandCode":"APPT-AFTER-EXP-%s"
                                }
                                """.formatted(encounter1, resident1, INTERNAL_MEDICINE_DEPT, WARD_ID,
                                today, UUID.randomUUID())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("PENDING"))
                .andReturn().getResponse().getContentAsString();
        String appt3Id = json(appt3Json).get("id").asString();

        // 使用已被占用的 BED_01 办理入院失败 -> 事务回滚，预约仍为 PENDING
        mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(admissionPayload(resident1, BED_01, appt3Id, "ADMIT-FAIL-BED01-" + UUID.randomUUID())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INPATIENT_BED_OCCUPIED"));

        mockMvc.perform(get("/api/inpatient/appointments/{id}", appt3Id).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PENDING"));

        // 改选空床 BED_02 办理入院成功 -> 预约变为 ADMITTED 并关联住院周期，自动写入入院诊断
        String admitRes = mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(admissionPayload(resident1, BED_02, appt3Id, "ADMIT-IMPORT-OK-" + UUID.randomUUID())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.admissionSourceCode").value("OUTPATIENT"))
                .andReturn().getResponse().getContentAsString();
        String episodeId = json(admitRes).get("id").asString();

        mockMvc.perform(get("/api/inpatient/appointments/{id}", appt3Id).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ADMITTED"))
                .andExpect(jsonPath("$.careEpisodeId").value(episodeId));

        mockMvc.perform(get("/api/inpatient/episodes/{episodeId}/admission-diagnoses", episodeId).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.diagnoses[0].code").value("I10"));

        // 已入院预约不可再次调入，也不产生第二次住院
        String resident2 = createResident("防重复调入患者");
        mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(admissionPayload(resident2, null, appt3Id, "ADMIT-REIMPORT-FAIL-" + UUID.randomUUID())))
                .andExpect(status().isBadRequest()); // resident mismatch or already admitted

        // 同患者用新 commandCode 再次调入同一 appt3Id -> 拒绝
        mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(admissionPayload(resident1, null, appt3Id, "ADMIT-REIMPORT-SAME-" + UUID.randomUUID())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INPATIENT_APPOINTMENT_ALREADY_ADMITTED"));

        // 已入院预约不可取消
        mockMvc.perform(post("/api/inpatient/appointments/{id}/cancel", appt3Id)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"已入院后尝试取消\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INPATIENT_APPOINTMENT_STATUS_INVALID"))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("已入院")));

        // 8. 验证“患者已有待入院预约，但不走调入直接手工办理入院 -> 允许入院并同一事务自动作废原预约”
        String manualResident = createResident("手工入院自动作废患者");
        String manualEncounter = registerAndStartEncounter(manualResident, DEPARTMENT, rhnWorkContext());
        String manualApptJson = mockMvc.perform(post("/api/inpatient/appointments")
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "sourceEncounterId":"%s",
                                  "residentId":"%s",
                                  "admissionDepartmentId":"%s",
                                  "expectedAdmissionDate":"%s",
                                  "admissionReason":"门诊建议住院",
                                  "commandCode":"APPT-MANUAL-%s"
                                }
                                """.formatted(manualEncounter, manualResident, INTERNAL_MEDICINE_DEPT,
                                today, UUID.randomUUID())))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        String manualApptId = json(manualApptJson).get("id").asString();

        mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(admissionPayload(manualResident, null, null, "ADMIT-MANUAL-NO-APPT-" + UUID.randomUUID())))
                .andExpect(status().isCreated());

        mockMvc.perform(get("/api/inpatient/appointments/{id}", manualApptId).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CANCELLED"))
                .andExpect(jsonPath("$.cancelReason").value(org.hamcrest.Matchers.containsString("手工办理入院")));
    }

    private String createResident(String namePrefix) throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 8).toUpperCase();
        String digits = "%04d".formatted(Math.floorMod(suffix.hashCode(), 10000));
        return json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "fullName":"%s%s","identifiers":[{"system":"9","value":"33010219880505%s","useType":"SECONDARY"}],
                                  "gender":"1","birthDate":"1988-05-05","phone":"13900139000"
                                }
                                """.formatted(namePrefix, suffix, digits)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asString();
    }

    private String registerAndStartEncounter(String residentId, String departmentId, RequestPostProcessor auth) throws Exception {
        String encounterId = json(mockMvc.perform(post("/api/encounters").with(auth)
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"residentId":"%s","organizationId":"%s","departmentId":"%s","idempotencyCode":"ENC-%s"}
                                """.formatted(residentId, ORGANIZATION, departmentId, UUID.randomUUID())))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asString();
        mockMvc.perform(post("/api/encounters/{id}/start", encounterId)
                        .with(auth).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"factorResults\":{\"NAME\":true,\"TEST_IDENTIFIER\":true},\"terminalCode\":\"TEST\"}"))
                .andExpect(status().isOk());
        return encounterId;
    }

    private void saveEncounterDiagnosis(String encounterId, String code, String display) throws Exception {
        mockMvc.perform(put("/api/encounters/{id}/clinical-record", encounterId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "chiefComplaint":"反复不适3天",
                                  "diagnoses":[{"conceptId":"362387869795011","diagnosisDomain":"WESTERN_MEDICINE",
                                    "code":"%s","display":"%s","type":"PRIMARY"}]
                                }
                                """.formatted(code, display)))
                .andExpect(status().isOk());
    }

    private void setOrganizationValidityDays(int days) throws Exception {
        String defId = jdbc.queryForObject(
                "select ID_PARAM_DEF from RHN_SYS_PARAM_DEF where CD_PARAM_KEY = 'inpatient.appointment.validity-days'",
                String.class);
        JsonNode def = json(mockMvc.perform(get("/api/platform/configuration/definitions/{id}", defId).with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        Long existingValueRevision = null;
        for (JsonNode val : def.path("values")) {
            if ("ORGANIZATION".equals(val.path("sdParamScopeType").asString())
                    && ORGANIZATION.equals(val.path("scopeId").asString())) {
                existingValueRevision = val.path("revision").asLong();
                break;
            }
        }
        String revisionField = existingValueRevision == null ? "" : "\"expectedRevision\":" + existingValueRevision + ",";
        mockMvc.perform(put("/api/platform/configuration/definitions/{id}/values", defId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  %s
                                  "scopeType":"ORGANIZATION",
                                  "scopeId":"%s",
                                  "organizationId":"%s",
                                  "valueMode":"OVERRIDE",
                                  "valueJson":"%d",
                                  "reason":"测试调整住院预约有效期",
                                  "requestCode":"REQ-VAL-%s"
                                }
                                """.formatted(revisionField, ORGANIZATION, ORGANIZATION, days, UUID.randomUUID())))
                .andExpect(status().isOk());
    }

    private Long createPractitionerInDepartment(String departmentId, String fullName) {
        Long pracId = GlobalIds.next();
        Instant now = Instant.now();
        String code = "P-" + pracId;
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
                """, emplId, TENANT, pracId, ORGANIZATION, "EMP-" + pracId, LocalDate.of(2026, 1, 1), now, now);
        Long posId = jdbc.queryForObject("select min(ID_POS) from RHN_SYS_POS where ID_TNT = cast(? as bigint)", Long.class, TENANT);
        jdbc.update("""
                insert into RHN_SYS_STAFF_ASSIGN
                    (ID_STAFF_ASSIGN, ID_TNT, ID_EMPL, ID_ORG, ID_POS, CD_STAFF_ASSIGN, SD_ASSIGN_TYPE, FG_PRIMARY_ASSIGN, WKLOAD_PERCENT, SD_STATUS, DA_VALID_FROM, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, REVISION, ID_DEPT)
                values (?, cast(? as bigint), ?, cast(? as bigint), ?, ?, 'PRIMARY', true, 100.00, 'ACTIVE', ?, ?, 362387869790222, ?, 362387869790222, 0, cast(? as bigint))
                """, GlobalIds.next(), TENANT, emplId, ORGANIZATION, posId, "ASN-" + pracId, LocalDate.of(2026, 1, 1), now, now, departmentId);
        return pracId;
    }

    private String createUserWithAuthorities(String usernamePrefix, Long practitionerId, String departmentId, List<String> authorities) {
        String username = usernamePrefix + "_" + UUID.randomUUID().toString().substring(0, 6);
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
                """, roleId, TENANT, "ROLE_" + roleId, "测试角色" + roleId, now, now);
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
                """, GlobalIds.next(), TENANT, userId, roleId, ORGANIZATION, departmentId, now.minusSeconds(10), now);
        return username;
    }

    private RequestPostProcessor userWorkContext(String username, String departmentId) {
        return request -> {
            user(username).roles("CLINICIAN").postProcessRequest(request);
            MockHttpServletRequest mock = (MockHttpServletRequest) request;
            mock.addHeader("X-Tenant-Id", TENANT);
            mock.addHeader("X-Client-Session-Id", "test-session-" + username);
            mock.addHeader("X-Organization-Id", ORGANIZATION);
            mock.addHeader("X-Department-Id", departmentId);
            return request;
        };
    }

    private String admissionPayload(String residentId, String bedId, String appointmentId, String commandCode) {
        String bedField = bedId == null ? "null" : "\"" + bedId + "\"";
        String apptField = appointmentId == null ? "null" : "\"" + appointmentId + "\"";
        return """
                {
                  "residentId":"%s",
                  "admissionDepartmentId":"%s",
                  "wardId":"%s",
                  "bedId":%s,
                  "appointmentId":%s,
                  "admissionTypeCode":"GENERAL",
                  "admissionSourceCode":"OUTPATIENT",
                  "admissionReason":"需要住院治疗",
                  "admissionMethodCode":"WALKING",
                  "conditionCode":"GENERAL",
                  "paymentMethodCode":"SELF_PAY",
                  "nursingLevelCode":"LEVEL_III",
                  "dietCode":"NORMAL",
                  "commandCode":"%s"
                }
                """.formatted(residentId, INTERNAL_MEDICINE_DEPT, WARD_ID, bedField, apptField, commandCode);
    }
}
