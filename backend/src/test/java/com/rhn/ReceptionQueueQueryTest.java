package com.rhn;

import com.rhn.shared.id.GlobalIds;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.stream.StreamSupport;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ReceptionQueueQueryTest extends RhnIntegrationTestSupport {
    private static final ZoneId BUSINESS_ZONE = ZoneId.of("Asia/Shanghai");

    @Autowired
    JdbcTemplate jdbcTemplate;

    @Test
    void queue_accepts_either_registration_or_reception_permission_and_rejects_unrelated_users() throws Exception {
        try {
            setPermissionActive("OUTPATIENT_RECEPTION.ACCESS", false);
            mockMvc.perform(get("/api/outpatient/reception/queue").with(rhnWorkContext()))
                    .andExpect(status().isOk());

            setPermissionActive("OUTPATIENT_RECEPTION.ACCESS", true);
            setPermissionActive("OUTPATIENT_REGISTRATION.ACCESS", false);
            mockMvc.perform(get("/api/outpatient/reception/queue").with(rhnWorkContext()))
                    .andExpect(status().isOk());

            setPermissionActive("OUTPATIENT_RECEPTION.ACCESS", false);
            mockMvc.perform(get("/api/outpatient/reception/queue").with(rhnWorkContext()))
                    .andExpect(status().isForbidden());
        } finally {
            setPermissionActive("OUTPATIENT_REGISTRATION.ACCESS", true);
            setPermissionActive("OUTPATIENT_RECEPTION.ACCESS", true);
        }
    }

    @Test
    void queue_uses_a_half_open_business_day_range() throws Exception {
        String suffix = Long.toString(GlobalIds.next()).substring(13);
        JsonNode resident = json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "fullName":"挂号日期边界患者%s","identifiers":[{"system":"9","value":"QUEUE-DATE-%s","useType":"SECONDARY"}],
                                  "gender":"2","birthDate":"1990-01-02","phone":"13800138086"
                                }
                                """.formatted(suffix, suffix)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        JsonNode encounter = json(mockMvc.perform(post("/api/encounters").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "idempotencyCode":"QUEUE-DATE-%s"
                                }
                                """.formatted(resident.get("id").asString(), ORGANIZATION, DEPARTMENT, suffix)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String registrationId = encounter.get("registrationId").asString();
        LocalDate queriedDate = LocalDate.now(BUSINESS_ZONE).minusDays(2);
        Instant nextDayStart = queriedDate.plusDays(1).atStartOfDay(BUSINESS_ZONE).toInstant();
        jdbcTemplate.update("update RHN_SC_PAT_REG set DT_REGD = ? where ID_PAT_REG = ?",
                nextDayStart, Long.valueOf(registrationId));

        JsonNode firstDay = queue(queriedDate);
        JsonNode nextDay = queue(queriedDate.plusDays(1));

        assertFalse(containsRegistration(firstDay, registrationId));
        assertTrue(containsRegistration(nextDay, registrationId));
    }

    @Test
    void queue_supports_personal_scope_using_the_actual_reception_clinician() throws Exception {
        String suffix = Long.toString(GlobalIds.next()).substring(13);
        JsonNode resident = json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "fullName":"本人视角患者%s","identifiers":[{"system":"9","value":"QUEUE-OWN-%s","useType":"SECONDARY"}],
                                  "gender":"2","birthDate":"1990-01-02","phone":"13800138087"
                                }
                                """.formatted(suffix, suffix)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        JsonNode encounter = json(mockMvc.perform(post("/api/encounters").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "idempotencyCode":"QUEUE-OWN-%s"
                                }
                                """.formatted(resident.get("id").asString(), ORGANIZATION, DEPARTMENT, suffix)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());

        mockMvc.perform(verifiedEncounterStart(encounter.get("id").asString()))
                .andExpect(status().isOk());

        JsonNode personal = json(mockMvc.perform(get("/api/outpatient/reception/queue")
                        .with(rhnWorkContext())
                        .queryParam("scope", "PERSONAL"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        JsonNode item = StreamSupport.stream(personal.spliterator(), false)
                .filter(value -> encounter.get("registrationId").asString().equals(value.get("registrationId").asString()))
                .findFirst().orElseThrow();

        assertEquals("doctor", item.get("clinicianId").asString());
        assertTrue(item.hasNonNull("clinicianName"));
    }

    @Test
    void queue_rejects_unknown_scope() throws Exception {
        mockMvc.perform(get("/api/outpatient/reception/queue").with(rhnWorkContext())
                        .queryParam("scope", "UNKNOWN"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void registration_history_filters_the_authenticated_operator_and_exact_business_day() throws Exception {
        String suffix = Long.toString(GlobalIds.next()).substring(13);
        JsonNode resident = json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"fullName":"本人挂号流水%s","identifiers":[{"system":"9","value":"REG-SELF-%s","useType":"SECONDARY"}],
                                 "gender":"2","birthDate":"1990-01-02","phone":"13800138086"}
                                """.formatted(suffix, suffix)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        JsonNode encounter = json(mockMvc.perform(post("/api/encounters").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"residentId":"%s","organizationId":"%s","departmentId":"%s","idempotencyCode":"REG-SELF-%s"}
                                """.formatted(resident.get("id").asString(), ORGANIZATION, DEPARTMENT, suffix)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        String registrationId = encounter.get("registrationId").asString();
        LocalDate date = LocalDate.now(BUSINESS_ZONE);
        Instant start = date.atStartOfDay(BUSINESS_ZONE).toInstant();
        Long operatorId = jdbcTemplate.queryForObject("select ID_USER_REGD from RHN_SC_PAT_REG where ID_PAT_REG = ?",
                Long.class, Long.valueOf(registrationId));
        Long otherOperatorId = GlobalIds.next();
        jdbcTemplate.update("""
                insert into RHN_SYS_USER_ACCT (ID_USER, ID_TNT, CD_USRNM, HASH_PWD, SD_STATUS, DT_CREATED, DT_UPDATED, REVISION)
                select ?, ID_TNT, ?, HASH_PWD, SD_STATUS, DT_CREATED, DT_UPDATED, 0 from RHN_SYS_USER_ACCT where ID_USER = ?
                """, otherOperatorId, "registration-other-" + suffix, operatorId);
        jdbcTemplate.update("update RHN_SC_PAT_REG set DT_REGD = ? where ID_PAT_REG = ?", start, Long.valueOf(registrationId));
        assertTrue(containsRegistration(registrationHistory(date), registrationId));
        jdbcTemplate.update("update RHN_SC_PAT_REG set ID_USER_REGD = ? where ID_PAT_REG = ?", otherOperatorId, Long.valueOf(registrationId));
        assertFalse(containsRegistration(registrationHistory(date), registrationId));
        assertTrue(containsRegistration(queue(date), registrationId)); // Clinical queue ownership is independent.
        jdbcTemplate.update("update RHN_SC_PAT_REG set ID_USER_REGD = ?, DT_REGD = ? where ID_PAT_REG = ?",
                operatorId, start.minusSeconds(1), Long.valueOf(registrationId));
        assertFalse(containsRegistration(registrationHistory(date), registrationId));
        assertTrue(containsRegistration(registrationHistory(date.minusDays(1)), registrationId));
        jdbcTemplate.update("update RHN_SC_PAT_REG set DT_REGD = ? where ID_PAT_REG = ?",
                date.plusDays(1).atStartOfDay(BUSINESS_ZONE).toInstant(), Long.valueOf(registrationId));
        assertFalse(containsRegistration(registrationHistory(date), registrationId));
        assertTrue(containsRegistration(registrationHistory(date.plusDays(1)), registrationId));
        jdbcTemplate.update("update RHN_SC_PAT_REG set DT_REGD = ? where ID_PAT_REG = ?", start, Long.valueOf(registrationId));
    }

    @Test
    void page_supports_pagination_and_filters() throws Exception {
        String suffix = Long.toString(GlobalIds.next()).substring(13);
        JsonNode resident = json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "fullName":"分页测试患者%s","identifiers":[{"system":"9","value":"QUEUE-PAGE-%s","useType":"SECONDARY"}],
                                  "gender":"2","birthDate":"1990-01-02","phone":"13800138099"
                                }
                                """.formatted(suffix, suffix)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        JsonNode encounter = json(mockMvc.perform(post("/api/encounters").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "idempotencyCode":"PAGE-TEST-%s"
                                }
                                """.formatted(resident.get("id").asString(), ORGANIZATION, DEPARTMENT, suffix)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String registrationId = encounter.get("registrationId").asString();

        // 验证基本分页返回
        JsonNode pageResp = json(mockMvc.perform(get("/api/outpatient/reception/page").with(rhnWorkContext())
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
        assertTrue(containsRegistration(pageResp.get("content"), registrationId));
        JsonNode firstItem = pageResp.get("content").get(0);
        assertTrue(firstItem.has("registeredByName"));
        assertTrue(firstItem.has("departmentName"));

        // 验证带关键词查询
        JsonNode queryMatch = json(mockMvc.perform(get("/api/outpatient/reception/page").with(rhnWorkContext())
                        .queryParam("query", suffix)
                        .queryParam("page", "0")
                        .queryParam("size", "10"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertTrue(containsRegistration(queryMatch.get("content"), registrationId));

        // 验证关键词不匹配时返回空页
        JsonNode queryMiss = json(mockMvc.perform(get("/api/outpatient/reception/page").with(rhnWorkContext())
                        .queryParam("query", "NOT_EXIST_QUERY_KEYWORD_" + suffix)
                        .queryParam("page", "0")
                        .queryParam("size", "10"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertFalse(containsRegistration(queryMiss.get("content"), registrationId));
        org.junit.jupiter.api.Assertions.assertEquals(0, queryMiss.get("totalElements").asLong());

        // 验证状态过滤
        JsonNode statusMatch = json(mockMvc.perform(get("/api/outpatient/reception/page").with(rhnWorkContext())
                        .queryParam("status", "WAITING")
                        .queryParam("query", suffix))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertTrue(containsRegistration(statusMatch.get("content"), registrationId));

        JsonNode statusMiss = json(mockMvc.perform(get("/api/outpatient/reception/page").with(rhnWorkContext())
                        .queryParam("status", "COMPLETED")
                        .queryParam("query", suffix))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertFalse(containsRegistration(statusMiss.get("content"), registrationId));
    }

    @Test
    void page_filters_in_database_with_stable_total_second_page_status_and_literal_wildcards() throws Exception {
        String token = "DBP" + Long.toString(GlobalIds.next()).substring(10);
        String[] registrationIds = new String[3];
        for (int i = 0; i < 3; i++) {
            JsonNode resident = json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                            .contentType(MediaType.APPLICATION_JSON).content("""
                                    {
                                      "fullName":"库分页%s患者%d","identifiers":[{"system":"9","value":"DBP-%s-%d","useType":"SECONDARY"}],
                                      "gender":"2","birthDate":"1990-01-02","phone":"1380013%04d"
                                    }
                                    """.formatted(token, i, token, i, 7000 + i)))
                    .andExpect(status().isCreated())
                    .andReturn().getResponse().getContentAsString());
            JsonNode encounter = json(mockMvc.perform(post("/api/encounters").with(rhnWorkContext())
                            .contentType(MediaType.APPLICATION_JSON).content("""
                                    {
                                      "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                      "idempotencyCode":"DBP-%s-%d"
                                    }
                                    """.formatted(resident.get("id").asString(), ORGANIZATION, DEPARTMENT, token, i)))
                    .andExpect(status().isCreated())
                    .andReturn().getResponse().getContentAsString());
            registrationIds[i] = encounter.get("registrationId").asString();
            jdbcTemplate.update("update RHN_SC_PAT_REG set DT_REGD = ? where ID_PAT_REG = ?",
                    Instant.now().minusSeconds(60L * (3 - i)), Long.valueOf(registrationIds[i]));
        }

        // 居民姓名关键字：总数为 3，第一页 2 条（最新在前），第二页 1 条（最早）。
        JsonNode first = registrationPage(token, null, 0, 2);
        assertEquals(3, first.get("totalElements").asLong());
        assertEquals(2, first.get("totalPages").asInt());
        assertEquals(2, first.get("content").size());
        assertEquals(registrationIds[2], first.get("content").get(0).get("registrationId").asString());
        assertEquals(registrationIds[1], first.get("content").get(1).get("registrationId").asString());
        JsonNode second = registrationPage(token, null, 1, 2);
        assertEquals(3, second.get("totalElements").asLong());
        assertEquals(1, second.get("content").size());
        assertEquals(registrationIds[0], second.get("content").get(0).get("registrationId").asString());
        assertTrue(second.get("last").asBoolean());

        // 状态：票据 WAITING 命中，挂号状态 REGISTERED 命中，CANCELLED 与 COMPLETED 不命中；大小写不敏感。
        assertEquals(3, registrationPage(token, "waiting", 0, 10).get("totalElements").asLong());
        assertEquals(3, registrationPage(token, "REGISTERED", 0, 10).get("totalElements").asLong());
        assertEquals(0, registrationPage(token, "CANCELLED", 0, 10).get("totalElements").asLong());
        assertEquals(0, registrationPage(token, "COMPLETED", 0, 10).get("totalElements").asLong());
        // 仅状态筛选也走数据库分页，且包含这些挂号。
        assertTrue(registrationPage(null, "WAITING", 0, 100).get("totalElements").asLong() >= 3);

        // 登记号与票号（大小写不敏感）命中。
        String registrationNo = jdbcTemplate.queryForObject(
                "select CD_REG_NO from RHN_SC_PAT_REG where ID_PAT_REG = ?", String.class, Long.valueOf(registrationIds[1]));
        JsonNode byNo = registrationPage(registrationNo.toLowerCase(), null, 0, 10);
        assertTrue(containsRegistration(byNo.get("content"), registrationIds[1]));

        // % 与 _ 按字面匹配，不作为通配符。
        assertEquals(0, registrationPage("%" + token, null, 0, 10).get("totalElements").asLong());
        assertEquals(0, registrationPage("库分页_" + token, null, 0, 10).get("totalElements").asLong());
    }

    private JsonNode registrationPage(String query, String status, int page, int size) throws Exception {
        var request = get("/api/outpatient/reception/page").with(rhnWorkContext())
                .queryParam("page", Integer.toString(page)).queryParam("size", Integer.toString(size));
        if (query != null) request = request.queryParam("query", query);
        if (status != null) request = request.queryParam("status", status);
        return json(mockMvc.perform(request).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    @Test
    void page_orders_by_registered_at_descending() throws Exception {
        String suffix1 = Long.toString(GlobalIds.next()).substring(13);
        JsonNode resident1 = json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "fullName":"时间排序患者A%s","identifiers":[{"system":"9","value":"SORT-A-%s","useType":"SECONDARY"}],
                                  "gender":"1","birthDate":"1992-05-01","phone":"13800138111"
                                }
                                """.formatted(suffix1, suffix1)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        JsonNode enc1 = json(mockMvc.perform(post("/api/encounters").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "idempotencyCode":"SORT-ENC-A-%s"
                                }
                                """.formatted(resident1.get("id").asString(), ORGANIZATION, DEPARTMENT, suffix1)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String regId1 = enc1.get("registrationId").asString();

        String suffix2 = Long.toString(GlobalIds.next()).substring(13);
        JsonNode resident2 = json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "fullName":"时间排序患者B%s","identifiers":[{"system":"9","value":"SORT-B-%s","useType":"SECONDARY"}],
                                  "gender":"2","birthDate":"1994-06-01","phone":"13800138222"
                                }
                                """.formatted(suffix2, suffix2)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        JsonNode enc2 = json(mockMvc.perform(post("/api/encounters").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "idempotencyCode":"SORT-ENC-B-%s"
                                }
                                """.formatted(resident2.get("id").asString(), ORGANIZATION, DEPARTMENT, suffix2)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String regId2 = enc2.get("registrationId").asString();

        Instant tenMinutesAgo = Instant.now().minusSeconds(600);
        jdbcTemplate.update("update RHN_SC_PAT_REG set DT_REGD = ? where ID_PAT_REG = ?",
                tenMinutesAgo, Long.valueOf(regId1));

        JsonNode pageResp = json(mockMvc.perform(get("/api/outpatient/reception/page").with(rhnWorkContext())
                        .queryParam("query", "时间排序患者")
                        .queryParam("page", "0")
                        .queryParam("size", "10"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());

        JsonNode content = pageResp.get("content");
        assertTrue(content.size() >= 2);
        int idx1 = -1;
        int idx2 = -1;
        for (int i = 0; i < content.size(); i++) {
            String rid = content.get(i).get("registrationId").asString();
            if (regId1.equals(rid)) idx1 = i;
            if (regId2.equals(rid)) idx2 = i;
        }
        assertTrue(idx1 >= 0 && idx2 >= 0);
        assertTrue(idx2 < idx1);
    }

    @Test
    void queue_includes_department_general_patients_in_personal_scope_when_doctor_has_no_personal_schedule() throws Exception {
        String suffix = Long.toString(GlobalIds.next()).substring(13);
        JsonNode resident = json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "fullName":"普通科室号患者%s","identifiers":[{"system":"9","value":"QUEUE-GEN-%s","useType":"SECONDARY"}],
                                  "gender":"1","birthDate":"1992-03-04","phone":"13800138077"
                                }
                                """.formatted(suffix, suffix)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        // 挂一个科室普通门诊号（无医生排班）
        JsonNode encounter = json(mockMvc.perform(post("/api/encounters").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "idempotencyCode":"GEN-QUEUE-%s"
                                }
                                """.formatted(resident.get("id").asString(), ORGANIZATION, DEPARTMENT, suffix)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String registrationId = encounter.get("registrationId").asString();

        // 当医生没有本人专属排班时，查询 PERSONAL 视角，普通号应该默认出现在待诊队列
        JsonNode personalQueue = json(mockMvc.perform(get("/api/outpatient/reception/queue")
                        .with(rhnWorkContext())
                        .queryParam("scope", "PERSONAL"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertTrue(containsRegistration(personalQueue, registrationId),
                "当医生坐诊无专属排班时，科室公共普通号默认出现在本人待诊列表中");

        // 查询 DEPARTMENT 视角，同样包含该普通号
        JsonNode deptQueue = json(mockMvc.perform(get("/api/outpatient/reception/queue")
                        .with(rhnWorkContext())
                        .queryParam("scope", "DEPARTMENT"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertTrue(containsRegistration(deptQueue, registrationId));
    }

    @Test
    void queue_visibility_uses_structured_clinic_level_for_expert_schedules() throws Exception {
        String suffix = Long.toString(GlobalIds.next()).substring(13);
        LocalDate monday = LocalDate.now().plusDays(500)
                .with(java.time.temporal.TemporalAdjusters.nextOrSame(java.time.DayOfWeek.MONDAY));

        // 无指定医生的专家号：号别为专家，排班名称不含任何专家关键字
        JsonNode expertDeptSchedule = createQuickSchedule(null, "EXPERT", monday, "EXPERT-DEPT-" + suffix);
        assertEquals("EXPERT", expertDeptSchedule.at("/schedules/0/sdClinicLevel").asString());
        assertEquals("专家号", expertDeptSchedule.at("/schedules/0/sdClinicLevelText").asString());
        // 无指定医生的普通号
        JsonNode generalDeptSchedule = createQuickSchedule(null, "GENERAL", monday.plusWeeks(1), "GENERAL-DEPT-" + suffix);
        assertEquals("GENERAL", generalDeptSchedule.at("/schedules/0/sdClinicLevel").asString());

        String expertReg = registerWithSchedule("专家科室号患者", "QX-" + suffix,
                expertDeptSchedule.at("/schedules/0/id").asString());
        String generalReg = registerWithSchedule("普通科室号患者", "QG-" + suffix,
                generalDeptSchedule.at("/schedules/0/id").asString());

        // 个人视角：无医生的专家号不出现，无医生的普通号出现
        JsonNode personal = json(mockMvc.perform(get("/api/outpatient/reception/queue").with(rhnWorkContext())
                        .queryParam("scope", "PERSONAL")).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertFalse(containsRegistration(personal, expertReg), "无医生专家号不应出现在个人视角");
        assertTrue(containsRegistration(personal, generalReg), "无医生普通号应出现在个人视角");

        // 科室视角：无医生的号（含专家号）对本科室可见，并带出号别
        JsonNode department = json(mockMvc.perform(get("/api/outpatient/reception/queue").with(rhnWorkContext())
                        .queryParam("scope", "DEPARTMENT")).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertTrue(containsRegistration(department, generalReg));
        JsonNode expertItem = StreamSupport.stream(department.spliterator(), false)
                .filter(value -> expertReg.equals(value.get("registrationId").asString())).findFirst().orElseThrow();
        assertEquals("EXPERT", expertItem.get("clinicLevel").asString());

        // 其他医生的专家号：科室视角不可见
        // 用本人专家号改挂到另一位医生名下（测试库仅一位可排班医生）
        JsonNode otherSchedule = createQuickSchedule("362387869790223", "EXPERT", monday.plusWeeks(2), "EXPERT-OTHER-" + suffix);
        String otherScheduleId = otherSchedule.at("/schedules/0/id").asString();
        Long otherPractitionerId = jdbcTemplate.queryForObject(
                "select min(ID_PRACT) from RHN_SYS_PRACT where ID_TNT = ? and ID_PRACT <> ?",
                Long.class, Long.valueOf(TENANT), 362387869790223L);
        jdbcTemplate.update("update RHN_SC_SVC_SCHED set ID_PRACT = ? where ID_SVC_SCHED = ?",
                otherPractitionerId, Long.valueOf(otherScheduleId));
        String otherReg = registerWithSchedule("他人专家号患者", "QO-" + suffix, otherScheduleId);
        JsonNode departmentAfter = json(mockMvc.perform(get("/api/outpatient/reception/queue").with(rhnWorkContext())
                        .queryParam("scope", "DEPARTMENT")).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertFalse(containsRegistration(departmentAfter, otherReg), "其他医生的专家号在科室视角不可见");
    }

    private JsonNode createQuickSchedule(String practitionerId, String clinicLevel, LocalDate monday, String code)
            throws Exception {
        return json(mockMvc.perform(post("/api/outpatient/scheduling/quick-schedules").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(quickScheduleBody(practitionerId, clinicLevel, monday, code)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
    }

    private String quickScheduleBody(String practitionerId, String clinicLevel, LocalDate monday, String code) {
        return """
                {
                  %s
                  "catalogItemId":"362387869795104",
                  "dateFrom":"%s","dateTo":"%s","weekdays":[1],"dayParts":["MORNING"],
                  "morningStart":"08:00","morningEnd":"12:00","capacity":20,
                  "clinicLevel":"%s","idempotencyCode":"%s"
                }
                """.formatted(practitionerId == null ? "\"registrationScope\":\"DEPARTMENT\","
                        : "\"practitionerId\":\"" + practitionerId + "\",", monday, monday.plusDays(6), clinicLevel, code);
    }

    private String registerWithSchedule(String namePrefix, String idValue, String scheduleId) throws Exception {
        String suffix = Long.toString(GlobalIds.next()).substring(13);
        JsonNode resident = json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "fullName":"%s%s","identifiers":[{"system":"9","value":"%s","useType":"SECONDARY"}],
                                  "gender":"1","birthDate":"1992-03-04","phone":"13800138077"
                                }
                                """.formatted(namePrefix, suffix, idValue)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        JsonNode encounter = json(mockMvc.perform(post("/api/encounters").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "idempotencyCode":"CLV-%s"
                                }
                                """.formatted(resident.get("id").asString(), ORGANIZATION, DEPARTMENT, idValue)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        String registrationId = encounter.get("registrationId").asString();
        jdbcTemplate.update("update RHN_SC_PAT_REG set ID_SVC_SCHED = ? where ID_PAT_REG = ?",
                Long.valueOf(scheduleId), Long.valueOf(registrationId));
        return registrationId;
    }

    private JsonNode queue(LocalDate date) throws Exception {
        return json(mockMvc.perform(get("/api/outpatient/reception/queue").with(rhnWorkContext())
                        .queryParam("date", date.toString()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
    }

    private JsonNode registrationHistory(LocalDate date) throws Exception {
        return json(mockMvc.perform(get("/api/outpatient/reception/queue").with(rhnWorkContext())
                        .queryParam("date", date.toString()).queryParam("scope", "REGISTERED_BY_ME"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private boolean containsRegistration(JsonNode registrations, String registrationId) {
        return StreamSupport.stream(registrations.spliterator(), false)
                .anyMatch(value -> registrationId.equals(value.get("registrationId").asString()));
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
