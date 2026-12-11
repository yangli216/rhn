package com.rhn;

import com.rhn.shared.id.GlobalIds;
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
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** T01：病区/病房/床位档案维护、多对多临床科室关联、批量建床回滚、并发安全、权限隔离与位置快照不可变性。 */
@ResetDatabaseBeforeEachTestMethod
class InpatientWardBedMaintenanceTest extends RhnIntegrationTestSupport {
    private static final String CLINICAL_IM = "362387869899001";
    private static final String CLINICAL_PED = "362387869899004";
    private static final String CLINICAL_SUR = "362387869899005";
    private static final String NURSING_GENERAL = "362387869898501";
    private static final String DEMO_WARD = "362387869898510";
    private static final String DEMO_ROOM = "362387869898511";
    private static final String DEMO_BED_01 = "362387869898512";
    private static final String BED_CHARGE_ITEM = "362387869898520";
    private static final String RESIDENT = "362387869790213";

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    org.springframework.security.crypto.password.PasswordEncoder passwordEncoder;

    @Test
    void schema_governance_and_daily_bed_rate_removal_hold_on_migrated_database() throws Exception {
        // RHN_VIS_INP_BED_PROF 不再包含 PRICE_BED_DAY 列（AC 12）
        Integer priceBedDayColCount = jdbc.queryForObject("""
                select count(*) from INFORMATION_SCHEMA.COLUMNS
                where TABLE_SCHEMA = 'PUBLIC' and TABLE_NAME = 'RHN_VIS_INP_BED_PROF' and COLUMN_NAME = 'PRICE_BED_DAY'
                """, Integer.class);
        assertEquals(0, priceBedDayColCount);

        // 新建及变更表存在且中文表注释规范、列标识 token <= 7、均有中文列注释
        List<String> targetTables = List.of(
                "RHN_VIS_WARD_DEPT", "RHN_VIS_INP_ROOM_PROF", "RHN_VIS_INP_BED_PROF", "RHN_VIS_ENC_LOC_HIST");
        for (String tableName : targetTables) {
            Map<String, Object> tableInfo = jdbc.queryForMap("""
                    select table_name, remarks from information_schema.tables
                    where table_schema = current_schema() and upper(table_name) = ?
                    """, tableName);
            String remarks = String.valueOf(tableInfo.get("remarks"));
            assertTrue(remarks.contains("一行代表"), () -> "缺少行粒度注释: " + tableName + " -> " + remarks);

            List<Map<String, Object>> cols = jdbc.queryForList("""
                    select column_name, remarks from information_schema.columns
                    where table_schema = current_schema() and upper(table_name) = ?
                    """, tableName);
            assertFalse(cols.isEmpty());
            for (Map<String, Object> col : cols) {
                String colName = String.valueOf(col.get("column_name")).toUpperCase();
                String colComment = String.valueOf(col.get("remarks"));
                assertTrue(colComment.matches(".*[\\p{IsHan}].*"),
                        () -> "缺少中文列注释: " + tableName + "." + colName);
                if (!"REVISION".equals(colName)) {
                    for (String token : colName.split("_")) {
                        assertTrue(token.length() <= 7,
                                () -> "物理列名 token 超过 7 个字符: " + tableName + "." + colName);
                    }
                }
            }
        }

        // /api/inpatient/bootstrap 和 /api/inpatient/ward-beds 返回中不含 dailyBedRate 字段（AC 12）
        String bootstrapJson = mockMvc.perform(get("/api/inpatient/bootstrap").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.beds[?(@.id == '" + DEMO_BED_01 + "')].chargeCatalogItemId").value(BED_CHARGE_ITEM))
                .andExpect(jsonPath("$.beds[?(@.id == '" + DEMO_BED_01 + "')].chargeCatalogItemName").value("普通床位费"))
                .andReturn().getResponse().getContentAsString();
        assertFalse(bootstrapJson.contains("dailyBedRate"));

        String dirJson = mockMvc.perform(get("/api/inpatient/ward-beds").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertFalse(dirJson.contains("dailyBedRate"));
    }

    @Test
    void ward_room_bed_crud_batch_rollback_and_dictionary_charge_nurse_validations() throws Exception {
        Long nursePracId = createPractitioner("NURSE-ARCH-01", "张敏护师", NURSING_GENERAL, "NURSE");
        Long doctorPracId = createPractitioner("DOC-NON-NURSE", "李医生", CLINICAL_IM, "CLINICAL_DOCTOR");

        // 选项与收费目录检索仅返回已启用且有效销售价的床位费项目
        JsonNode options = json(mockMvc.perform(get("/api/inpatient/ward-beds/options").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertTrue(options.get("responsibleNurses").toString().contains(String.valueOf(nursePracId)));
        assertTrue(options.get("chargeItems").toString().contains(BED_CHARGE_ITEM));

        mockMvc.perform(get("/api/inpatient/ward-beds/charge-items").param("query", "床位").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.id == '" + BED_CHARGE_ITEM + "')].name").value("普通床位费"));

        // 新增病区并关联多临床科室（AC 4）
        JsonNode ward = postJson("/api/inpatient/ward-beds/wards", """
                {
                  "code":"WARD-SUR-NEW",
                  "name":"外科二病区",
                  "nursingDepartmentId":"%s",
                  "clinicalDepartmentIds":["%s","%s"],
                  "sortOrder":20,
                  "status":"ACTIVE"
                }
                """.formatted(NURSING_GENERAL, CLINICAL_SUR, CLINICAL_PED), rhnWorkContext(), 201);
        String wardId = ward.get("id").asString();
        assertEquals(2, ward.get("clinicalDepartments").size());

        // 新增病房与单床（AC 6）
        JsonNode room = postJson("/api/inpatient/ward-beds/rooms", """
                {
                  "wardId":"%s",
                  "roomNo":"201病房",
                  "roomType":"SINGLE",
                  "genderRestriction":"2",
                  "sortOrder":10,
                  "status":"ACTIVE"
                }
                """.formatted(wardId), rhnWorkContext(), 201);
        String roomId = room.get("id").asString();
        assertEquals("SINGLE", room.get("roomType").asString());
        assertEquals("单人", room.get("roomTypeText").asString());
        assertEquals("2", room.get("genderRestriction").asString());
        assertEquals("女", room.get("genderRestrictionText").asString());

        // 非护士责任人拒绝（AC 7）
        JsonNode invalidNurse = postJson("/api/inpatient/ward-beds/beds", """
                {
                  "roomId":"%s","bedNo":"A01","bedType":"PHYSICAL","genderRestriction":"2",
                  "chargeCatalogItemId":"%s","responsibleNurseId":"%s","nursingGroupCode":"GENERAL-A"
                }
                """.formatted(roomId, BED_CHARGE_ITEM, doctorPracId), rhnWorkContext(), 400);
        assertEquals("INPATIENT_BED_NURSE_INVALID", invalidNurse.get("code").asString());

        // 未启用/无收费资格项目拒绝（AC 7）
        Long unpricedItemId = GlobalIds.next();
        Instant now = Instant.now();
        jdbc.update("""
                insert into RHN_BD_CATALOG_ITEM
                    (ID_CATALOG_ITEM, REVISION, ID_TNT, CD_CATALOG_ITEM, NA_CATALOG_ITEM, SD_ITEM_TYPE,
                     CD_UNIT, FG_ORDRBL, FG_CHGBL, FG_STOCKED, SD_STATUS, DA_VALID_FROM,
                     DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, ID_ITEM_TYPE)
                values (?, 0, cast(? as bigint), ?, '停用床位费', 'SERVICE', '床日', false, false, false, 'INACTIVE',
                        date '2026-01-01', ?, 1, ?, 1, 362387869797002)
                """, unpricedItemId, TENANT, "BED-INACTIVE-" + unpricedItemId, now, now);
        jdbc.update("""
                insert into RHN_BD_SVC_ITEM
                    (ID_CATALOG_ITEM, ID_TNT, SD_SVC_TYPE, SD_SVC_SUBTYPE, SD_USAGE_TYPE,
                     FG_MEDICAL_TECH, FG_COMB_ITEM, FG_SINGLE_ORDER, SD_ACCTG_CAT, FG_PREG_ALERT)
                values (?, cast(? as bigint), 'GENERAL_MEDICAL', 'BED_DAY', 'INPATIENT', false, false, true, 'BED', false)
                """, unpricedItemId, TENANT);
        JsonNode inactiveItem = postJson("/api/inpatient/ward-beds/beds", """
                {
                  "roomId":"%s","bedNo":"A01","bedType":"PHYSICAL","genderRestriction":"2",
                  "chargeCatalogItemId":"%s","responsibleNurseId":"%s","nursingGroupCode":"GENERAL-A"
                }
                """.formatted(roomId, unpricedItemId, nursePracId), rhnWorkContext(), 400);
        assertEquals("INPATIENT_BED_CHARGE_ITEM_INACTIVE", inactiveItem.get("code").asString());

        // 已启用并机构采纳但缺少有效销售价格的收费项目也拒绝（AC 7）
        Long noPriceItemId = GlobalIds.next();
        jdbc.update("""
                insert into RHN_BD_CATALOG_ITEM
                    (ID_CATALOG_ITEM, REVISION, ID_TNT, CD_CATALOG_ITEM, NA_CATALOG_ITEM, SD_ITEM_TYPE,
                     CD_UNIT, FG_ORDRBL, FG_CHGBL, FG_STOCKED, SD_STATUS, DA_VALID_FROM,
                     DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, ID_ITEM_TYPE)
                values (?, 0, cast(? as bigint), ?, '无价格床位费', 'SERVICE', '床日', false, true, false, 'ACTIVE',
                        date '2026-01-01', ?, 1, ?, 1, 362387869797002)
                """, noPriceItemId, TENANT, "BED-NOPRICE-" + noPriceItemId, now, now);
        jdbc.update("""
                insert into RHN_BD_SVC_ITEM
                    (ID_CATALOG_ITEM, ID_TNT, SD_SVC_TYPE, SD_SVC_SUBTYPE, SD_USAGE_TYPE,
                     FG_MEDICAL_TECH, FG_COMB_ITEM, FG_SINGLE_ORDER, SD_ACCTG_CAT, FG_PREG_ALERT)
                values (?, cast(? as bigint), 'GENERAL_MEDICAL', 'BED_DAY', 'INPATIENT', false, false, true, 'BED', false)
                """, noPriceItemId, TENANT);
        jdbc.update("""
                insert into RHN_BD_ORG_CATALOG_ITEM
                    (ID_ORG_CATALOG_ITEM, REVISION, ID_TNT, ID_ORG, ID_CATALOG_ITEM, CD_LOCAL, NA_LOCAL,
                     FG_ORDRBL, FG_EXECBL, FG_CHGBL, FG_PURCHBL, FG_STOCKED, FG_DISPBL, FG_RETBL,
                     SD_STATUS, DA_VALID_FROM, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED)
                values (?, 0, cast(? as bigint), cast(? as bigint), ?, ?, '无价格床位费',
                        false, false, true, false, false, false, false, 'ACTIVE', date '2026-01-01', ?, 1, ?, 1)
                """, GlobalIds.next(), TENANT, ORGANIZATION, noPriceItemId, "NOPRICE-" + noPriceItemId, now, now);
        JsonNode missingPrice = postJson("/api/inpatient/ward-beds/beds", """
                {
                  "roomId":"%s","bedNo":"A01","bedType":"PHYSICAL","genderRestriction":"2",
                  "chargeCatalogItemId":"%s","responsibleNurseId":"%s","nursingGroupCode":"GENERAL-A"
                }
                """.formatted(roomId, noPriceItemId, nursePracId), rhnWorkContext(), 400);
        assertEquals("INPATIENT_BED_CHARGE_PRICE_MISSING", missingPrice.get("code").asString());

        // 正常新建床位并校验证件/护理组/字典文本
        JsonNode singleBed = postJson("/api/inpatient/ward-beds/beds", """
                {
                  "roomId":"%s","bedNo":"A01","bedType":"PHYSICAL","genderRestriction":"2",
                  "chargeCatalogItemId":"%s","responsibleNurseId":"%s","nursingGroupCode":"GENERAL-A",
                  "sortOrder":10,"status":"ACTIVE"
                }
                """.formatted(roomId, BED_CHARGE_ITEM, nursePracId), rhnWorkContext(), 201);
        String singleBedId = singleBed.get("id").asString();
        assertEquals(nursePracId.toString(), singleBed.get("responsibleNurseId").asString());
        assertEquals("张敏护师", singleBed.get("responsibleNurseName").asString());
        assertEquals("普通床位费", singleBed.get("chargeCatalogItemName").asString());

        // 批量建床 01-20（AC 6）
        JsonNode batchRoom = postJson("/api/inpatient/ward-beds/rooms", """
                {"wardId":"%s","roomNo":"202病房","roomType":"ORDINARY","genderRestriction":"ANY","sortOrder":20}
                """.formatted(wardId), rhnWorkContext(), 201);
        String batchRoomId = batchRoom.get("id").asString();
        JsonNode batchOk = postJson("/api/inpatient/ward-beds/beds/batch", """
                {
                  "roomId":"%s","prefix":"","startNo":1,"endNo":20,"padWidth":2,
                  "bedType":"PHYSICAL","genderRestriction":"ANY",
                  "chargeCatalogItemId":"%s","responsibleNurseId":"%s","nursingGroupCode":"GENERAL-A"
                }
                """.formatted(batchRoomId, BED_CHARGE_ITEM, nursePracId), rhnWorkContext(), 201);
        assertEquals(20, batchOk.get("createdCount").asInt());
        assertEquals("01", batchOk.get("beds").get(0).get("bedNo").asString());
        assertEquals("20", batchOk.get("beds").get(19).get("bedNo").asString());

        // 批量建床包含已存在床号时事务整体回滚（AC 6）
        JsonNode batchConflict = postJson("/api/inpatient/ward-beds/beds/batch", """
                {
                  "roomId":"%s","prefix":"","startNo":19,"endNo":25,"padWidth":2,
                  "bedType":"PHYSICAL","genderRestriction":"ANY",
                  "chargeCatalogItemId":"%s"
                }
                """.formatted(batchRoomId, BED_CHARGE_ITEM), rhnWorkContext(), 409);
        assertEquals("INPATIENT_BED_BATCH_CONFLICT", batchConflict.get("code").asString());
        Integer roomBedCount = jdbc.queryForObject(
                "select count(*) from RHN_VIS_SVC_LOC where ID_SVC_LOC_PARENT = ? and SD_LOC_TYPE = 'BED'",
                Integer.class, Long.valueOf(batchRoomId));
        assertEquals(20, roomBedCount);

        // 双修订号乐观锁冲突校验（AC 9）
        JsonNode staleLocUpdate = putJson("/api/inpatient/ward-beds/beds/" + singleBedId, """
                {
                  "expectedLocationRevision":99,"expectedProfileRevision":%d,
                  "roomId":"%s","bedNo":"A01","bedType":"PHYSICAL","genderRestriction":"2",
                  "chargeCatalogItemId":"%s","responsibleNurseId":"%s","nursingGroupCode":"GENERAL-A"
                }
                """.formatted(singleBed.get("profileRevision").asLong(), roomId, BED_CHARGE_ITEM, nursePracId),
                rhnWorkContext(), 409);
        assertEquals("INPATIENT_BED_REVISION_CONFLICT", staleLocUpdate.get("code").asString());

        JsonNode staleProfileUpdate = putJson("/api/inpatient/ward-beds/beds/" + singleBedId, """
                {
                  "expectedLocationRevision":%d,"expectedProfileRevision":99,
                  "roomId":"%s","bedNo":"A01","bedType":"PHYSICAL","genderRestriction":"2",
                  "chargeCatalogItemId":"%s","responsibleNurseId":"%s","nursingGroupCode":"GENERAL-A"
                }
                """.formatted(singleBed.get("locationRevision").asLong(), roomId, BED_CHARGE_ITEM, nursePracId),
                rhnWorkContext(), 409);
        assertEquals("INPATIENT_BED_REVISION_CONFLICT", staleProfileUpdate.get("code").asString());

        // COUNTER 排队科室不能作为临床关联科室或病区护理单元
        Long counterDeptId = GlobalIds.next();
        jdbc.update("""
                insert into RHN_SYS_DEPT
                    (ID_DEPT, ID_TNT, ID_ORG, CD_DEPT, NA_DEPT, SD_DEPT_TYPE, SD_DEPT_PROP, FG_VIRTUAL,
                     SN_SORT, SD_STATUS, DA_VALID_FROM, DT_CREATED, DT_UPDATED, REVISION)
                values (?, cast(? as bigint), cast(? as bigint), ?, '挂号收费窗口', '99', 'COUNTER', false,
                        99, 'ACTIVE', date '2026-01-01', ?, ?, 0)
                """, counterDeptId, TENANT, ORGANIZATION, "COUNTER-" + counterDeptId, now, now);
        JsonNode counterReject = postJson("/api/inpatient/ward-beds/wards", """
                {
                  "code":"WARD-COUNTER-ERR","name":"窗口病区","nursingDepartmentId":"%s","clinicalDepartmentIds":[]
                }
                """.formatted(counterDeptId), rhnWorkContext(), 400);
        assertEquals("INPATIENT_NURSING_UNIT_REQUIRED", counterReject.get("code").asString());
    }

    @Test
    void occupancy_protections_ward_dept_unlink_guard_and_historical_snapshot_immutability() throws Exception {
        // 入院占用 DEMO_BED_01（内科门诊 -> 综合病区 -> 101病房 -> 01床）
        JsonNode admitted = postJson("/api/inpatient/admissions", """
                {
                  "residentId":"%s","admissionDepartmentId":"%s","wardId":"%s","bedId":"%s",
                  "admissionTypeCode":"GENERAL","admissionSourceCode":"DIRECT",
                  "admissionReason":"占床保护与快照测试","admissionMethodCode":"WALKING","conditionCode":"GENERAL","nursingLevelCode":"LEVEL_III","paymentMethodCode":"SELF_PAY","commandCode":"WARD-BED-OCC-ADMIT"
                }
                """.formatted(RESIDENT, CLINICAL_IM, DEMO_WARD, DEMO_BED_01), rhnWorkContext(), 201);
        String episodeId = admitted.get("id").asString();
        String encounterId = admitted.get("encounterId").asString();

        // 从目录读取最新版本
        JsonNode demoWard = findWardInDirectory(DEMO_WARD);
        JsonNode demoRoom = demoWard.get("rooms").get(0);
        JsonNode demoBed = findBedInWard(demoWard, DEMO_BED_01);

        // AC 4: 该病区仍有内科门诊在院患者，解除内科门诊关联应拒绝
        JsonNode unlinkFail = putJson("/api/inpatient/ward-beds/wards/" + DEMO_WARD + "/departments", """
                {"expectedRevision":%d,"clinicalDepartmentIds":["%s"]}
                """.formatted(demoWard.get("revision").asLong(), CLINICAL_SUR), rhnWorkContext(), 409);
        assertEquals("INPATIENT_WARD_DEPT_HAS_INPATIENTS", unlinkFail.get("code").asString());

        // AC 8: 停用占用中的床位/病房/病区均拒绝并携带占床床号
        JsonNode disableBedFail = postJson("/api/inpatient/ward-beds/beds/" + DEMO_BED_01 + "/status", """
                {"expectedLocationRevision":%d,"expectedProfileRevision":%d,"status":"INACTIVE"}
                """.formatted(demoBed.get("locationRevision").asLong(), demoBed.get("profileRevision").asLong()),
                rhnWorkContext(), 409);
        assertEquals("INPATIENT_BED_OCCUPIED", disableBedFail.get("code").asString());
        assertTrue(disableBedFail.get("message").asString().contains("01床"));

        JsonNode disableRoomFail = postJson("/api/inpatient/ward-beds/rooms/" + DEMO_ROOM + "/status", """
                {"expectedLocationRevision":%d,"expectedProfileRevision":%d,"status":"INACTIVE"}
                """.formatted(demoRoom.get("locationRevision").asLong(), demoRoom.get("profileRevision").asLong()),
                rhnWorkContext(), 409);
        assertEquals("INPATIENT_ROOM_HAS_OCCUPIED_BEDS", disableRoomFail.get("code").asString());
        assertTrue(disableRoomFail.get("message").asString().contains("01床"));

        JsonNode disableWardFail = postJson("/api/inpatient/ward-beds/wards/" + DEMO_WARD + "/status", """
                {"expectedRevision":%d,"status":"INACTIVE"}
                """.formatted(demoWard.get("revision").asLong()), rhnWorkContext(), 409);
        assertEquals("INPATIENT_WARD_HAS_OCCUPIED_BEDS", disableWardFail.get("code").asString());
        assertTrue(disableWardFail.get("message").asString().contains("01床"));

        // 核对历史轨迹接口初始快照
        mockMvc.perform(get("/api/inpatient/episodes/{id}/location-history", episodeId).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].wardName").value("综合病区"))
                .andExpect(jsonPath("$[0].roomName").value("101病房"))
                .andExpect(jsonPath("$[0].bedNo").value("01床"));

        // 出院并清洁释放床位
        prepareSignedDischargeRecord(RESIDENT, encounterId, "SNAP-TEST");
        recordPrimaryDischargeDiagnosis(episodeId, 0, "J18.900", "肺炎", "SNAP-DIAG");
        postJson("/api/inpatient/episodes/" + episodeId + "/discharge", """
                {"expectedRevision":0,"dispositionCode":"HOME","note":"出院","commandCode":"SNAP-DISCHARGE"}
                """, rhnWorkContext(), 200);
        postJson("/api/inpatient/beds/" + DEMO_BED_01 + "/status", """
                {"expectedRevision":1,"status":"AVAILABLE","reason":"清洁完毕","commandCode":"SNAP-RELEASE"}
                """, rhnWorkContext(), 200);

        // 新建另一个病房并将 DEMO_BED_01 移动且重命名（AC 11）
        JsonNode newRoom = postJson("/api/inpatient/ward-beds/rooms", """
                {"wardId":"%s","roomNo":"102新病房","roomType":"ORDINARY","genderRestriction":"ANY","sortOrder":20}
                """.formatted(DEMO_WARD), rhnWorkContext(), 201);
        demoWard = findWardInDirectory(DEMO_WARD);
        demoBed = findBedInWard(demoWard, DEMO_BED_01);
        JsonNode movedBed = putJson("/api/inpatient/ward-beds/beds/" + DEMO_BED_01, """
                {
                  "expectedLocationRevision":%d,"expectedProfileRevision":%d,
                  "roomId":"%s","bedNo":"新01床","bedType":"PHYSICAL","genderRestriction":"ANY",
                  "chargeCatalogItemId":"%s","nursingGroupCode":"GENERAL-A","sortOrder":10,"status":"ACTIVE"
                }
                """.formatted(demoBed.get("locationRevision").asLong(), demoBed.get("profileRevision").asLong(),
                        newRoom.get("id").asString(), BED_CHARGE_ITEM), rhnWorkContext(), 200);
        assertEquals("新01床", movedBed.get("bedNo").asString());

        // AC 11：已出院周期与位置历史仍保留入院时的快照（综合病区 / 101病房 / 01床）
        mockMvc.perform(get("/api/inpatient/episodes/{id}/location-history", episodeId).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].wardName").value("综合病区"))
                .andExpect(jsonPath("$[0].roomName").value("101病房"))
                .andExpect(jsonPath("$[0].bedNo").value("01床"));
        mockMvc.perform(get("/api/inpatient/bootstrap").queryParam("status", "ALL").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.episodes[0].wardName").value("综合病区"))
                .andExpect(jsonPath("$.episodes[0].roomName").value("101病房"))
                .andExpect(jsonPath("$.episodes[0].bedNo").value("01床"));

        // 停用空闲床位后，从护士站床位板列表隐藏（未占用 INACTIVE 不出现在 bootstrap.beds）
        postJson("/api/inpatient/ward-beds/beds/" + DEMO_BED_01 + "/status", """
                {"expectedLocationRevision":%d,"expectedProfileRevision":%d,"status":"INACTIVE"}
                """.formatted(movedBed.get("locationRevision").asLong(), movedBed.get("profileRevision").asLong()),
                rhnWorkContext(), 200);
        mockMvc.perform(get("/api/inpatient/bootstrap").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.beds[?(@.id == '" + DEMO_BED_01 + "')]").isEmpty());
    }

    @Test
    void permission_boundary_and_org_isolation_enforced_strictly() throws Exception {
        Long nursePrac = createPractitioner("PERM-NURSE", "站内护士", NURSING_GENERAL, "NURSE");
        String nurseUser = createUserWithAuthorities("ward_nurse", nursePrac, NURSING_GENERAL,
                List.of("INPATIENT.ACCESS", "INPATIENT.BED_MANAGE"));

        Long archPrac = createPractitioner("PERM-ARCH", "设置维护员", CLINICAL_IM, "ADMIN");
        String archUser = createUserWithAuthorities("bed_arch", archPrac, CLINICAL_IM,
                List.of("INPATIENT.BED_ARCHIVE.MANAGE"));

        // 护士不能访问或修改设置中心床位档案接口（403）
        mockMvc.perform(get("/api/inpatient/ward-beds").with(userWorkContext(nurseUser, NURSING_GENERAL, ORGANIZATION)))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/inpatient/ward-beds/wards").with(userWorkContext(nurseUser, NURSING_GENERAL, ORGANIZATION))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"code":"W-ERR","name":"无权病区","nursingDepartmentId":"%s"}
                                """.formatted(NURSING_GENERAL)))
                .andExpect(status().isForbidden());

        // 护士仍可执行日常床位运行状态调整（/api/inpatient/beds/{id}/status）
        postJson("/api/inpatient/beds/" + DEMO_BED_01 + "/status", """
                {"expectedRevision":0,"status":"BLOCKED","reason":"消杀封床","commandCode":"NURSE-BLOCK-01"}
                """, userWorkContext(nurseUser, NURSING_GENERAL, ORGANIZATION), 200);

        // 仅有 INPATIENT.BED_ARCHIVE.MANAGE 的维护员可以维护床位档案，且无法调护士站运行态改床状态接口
        mockMvc.perform(get("/api/inpatient/ward-beds").with(userWorkContext(archUser, CLINICAL_IM, ORGANIZATION)))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/inpatient/beds/" + DEMO_BED_01 + "/status")
                        .with(userWorkContext(archUser, CLINICAL_IM, ORGANIZATION))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":1,"status":"AVAILABLE","reason":"越权","commandCode":"ARCH-BLOCK-ERR"}
                                """))
                .andExpect(status().isForbidden());

        // 跨机构隔离：未授权机构直接拒绝（403），即使在其他机构拥有维护权限也不能越权操作当前机构病区（400）
        Long otherOrgId = GlobalIds.next();
        Instant now = Instant.now();
        jdbc.update("""
                insert into RHN_SYS_ORG
                    (ID_ORG, ID_TNT, CD_ORG, NA_ORG, SD_ORG_KIND, SD_ORG_TYPE, SD_STATUS, DA_VALID_FROM, DT_CREATED, DT_UPDATED, REVISION)
                values (?, cast(? as bigint), ?, '另一家分院', 'LEGAL_ORGANIZATION', 'TOWNSHIP_HEALTH_CENTER', 'ACTIVE', date '2026-01-01', ?, ?, 0)
                """, otherOrgId, TENANT, "ORG-OTHER-" + otherOrgId, now, now);
        mockMvc.perform(post("/api/inpatient/ward-beds/wards/" + DEMO_WARD + "/status")
                        .with(userWorkContext(archUser, CLINICAL_IM, otherOrgId.toString()))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":0,"status":"INACTIVE"}
                                """))
                .andExpect(status().isForbidden());

        Long otherUserPrac = createPractitioner("OTHER-ARCH", "分院维护员", CLINICAL_IM, "ADMIN");
        String otherOrgAdmin = createUserWithAuthorities("other_arch", otherUserPrac, CLINICAL_IM,
                List.of("INPATIENT.BED_ARCHIVE.MANAGE"), otherOrgId.toString());
        mockMvc.perform(post("/api/inpatient/ward-beds/wards/" + DEMO_WARD + "/status")
                        .with(userWorkContext(otherOrgAdmin, null, otherOrgId.toString()))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":0,"status":"INACTIVE"}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INPATIENT_WARD_INVALID"));
    }

    @Test
    void concurrent_ward_disable_and_admission_serialize_safely_on_ward_root_lock() throws Exception {
        JsonNode ward = findWardInDirectory(DEMO_WARD);
        long wardRevision = ward.get("revision").asLong();

        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Callable<MvcResult> admitTask = () -> {
                ready.countDown();
                start.await();
                return mockMvc.perform(post("/api/inpatient/admissions")
                                .with(rhnWorkContext())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("""
                                        {
                                          "residentId":"%s","admissionDepartmentId":"%s","wardId":"%s","bedId":"%s",
                                          "admissionTypeCode":"GENERAL","admissionSourceCode":"DIRECT",
                                          "admissionReason":"并发入院","admissionMethodCode":"WALKING","conditionCode":"GENERAL","nursingLevelCode":"LEVEL_III","paymentMethodCode":"SELF_PAY","commandCode":"CONC-ADMIT-01"
                                        }
                                        """.formatted(RESIDENT, CLINICAL_IM, DEMO_WARD, DEMO_BED_01)))
                        .andReturn();
            };
            Callable<MvcResult> disableTask = () -> {
                ready.countDown();
                start.await();
                return mockMvc.perform(post("/api/inpatient/ward-beds/wards/" + DEMO_WARD + "/status")
                                .with(rhnWorkContext())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("""
                                        {"expectedRevision":%d,"status":"INACTIVE"}
                                        """.formatted(wardRevision)))
                        .andReturn();
            };

            Future<MvcResult> f1 = pool.submit(admitTask);
            Future<MvcResult> f2 = pool.submit(disableTask);
            ready.await();
            start.countDown();
            MvcResult admitRes = f1.get();
            MvcResult disableRes = f2.get();
            int admitStatus = admitRes.getResponse().getStatus();
            int disableStatus = disableRes.getResponse().getStatus();

            // 二者按病区根锁串行：要么先入院后停用被占床拦截（201 + 409），要么先停用后入院被病区失效拦截（400 + 200）
            assertTrue(
                    (admitStatus == 201 && disableStatus == 409)
                            || (admitStatus == 400 && disableStatus == 200),
                    "Unexpected concurrent outcomes: admit=" + admitStatus + " " + admitRes.getResponse().getContentAsString()
                            + ", disable=" + disableStatus + " " + disableRes.getResponse().getContentAsString());

            String wardStatus = jdbc.queryForObject(
                    "select SD_STATUS from RHN_VIS_SVC_LOC where ID_SVC_LOC = ?",
                    String.class, Long.valueOf(DEMO_WARD));
            Integer occupCount = jdbc.queryForObject(
                    "select count(*) from RHN_VIS_INP_BED_OCCUP where ID_BED_LOC = ?",
                    Integer.class, Long.valueOf(DEMO_BED_01));
            if (admitStatus == 201) {
                assertEquals("ACTIVE", wardStatus);
                assertEquals(1, occupCount);
            } else {
                assertEquals("INACTIVE", wardStatus);
                assertEquals(0, occupCount);
            }
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void synchronizes_default_ward_with_nursing_department_and_guards_occupied_deactivation() throws Exception {
        // 1. 在临床内科下新增护理单元，自动生成同名同编码病区并预填关联临床科室
        JsonNode createdDept = postJson("/api/platform/departments", """
                {
                  "organizationId":"%s","parentId":"%s",
                  "code":"NURS_CARD_01","name":"心内科一病区",
                  "sdDepartmentType":"CUSTOM_OTHER","sdDepartmentProperty":"NURSING",
                  "sortOrder":30,"validFrom":"2026-01-01"
                }
                """.formatted(ORGANIZATION, CLINICAL_IM), rhnWorkContext(), 201);
        String deptId = createdDept.get("id").asString();

        JsonNode dirAfterCreate = json(mockMvc.perform(get("/api/inpatient/ward-beds").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        JsonNode syncedWard = findWardByCode(dirAfterCreate, "NURS_CARD_01");
        assertEquals("心内科一病区", syncedWard.get("name").asString());
        assertEquals(deptId, syncedWard.get("nursingDepartmentId").asString());
        assertEquals("ACTIVE", syncedWard.get("status").asString());
        assertEquals(1, syncedWard.get("clinicalDepartments").size());
        assertEquals(CLINICAL_IM, syncedWard.get("clinicalDepartments").get(0).get("departmentId").asString());
        String syncedWardId = syncedWard.get("id").asString();

        // 2. 手工追加另一个关联临床科室后，修改护理单元名称：同步更新 1:1 病区名称并保留已维护临床科室
        putJson("/api/inpatient/ward-beds/wards/" + syncedWardId + "/departments", """
                {"expectedRevision":%d,"clinicalDepartmentIds":["%s","%s"]}
                """.formatted(syncedWard.get("revision").asLong(), CLINICAL_IM, CLINICAL_SUR), rhnWorkContext(), 200);

        JsonNode renamedDept = putJson("/api/platform/organization-units/" + deptId, """
                {
                  "expectedRevision":%d,"parentId":"%s",
                  "name":"心内科重症一病区","sdOrgType":"NURSING_UNIT",
                  "sdDepartmentProperty":"NURSING","sdDepartmentType":"CUSTOM_OTHER",
                  "sortOrder":35,"validFrom":"2026-01-01"
                }
                """.formatted(createdDept.get("revision").asLong(), CLINICAL_IM), rhnWorkContext(), 200);

        JsonNode wardAfterRename = findWardInDirectory(syncedWardId);
        assertEquals("心内科重症一病区", wardAfterRename.get("name").asString());
        assertEquals(2, wardAfterRename.get("clinicalDepartments").size());

        // 3. 建房建床并办理入院占床后：禁止停用护理单元、禁止将该病区换绑到其他护理单元
        JsonNode room = postJson("/api/inpatient/ward-beds/rooms", """
                {"wardId":"%s","roomNo":"CCU-101","roomType":"SINGLE","genderRestriction":"ANY","sortOrder":10}
                """.formatted(syncedWardId), rhnWorkContext(), 201);
        String roomId = room.get("id").asString();
        JsonNode bed = postJson("/api/inpatient/ward-beds/beds", """
                {
                  "roomId":"%s","bedNo":"CCU-01","bedType":"PHYSICAL","genderRestriction":"ANY",
                  "chargeCatalogItemId":"%s","sortOrder":10,"status":"ACTIVE"
                }
                """.formatted(roomId, BED_CHARGE_ITEM), rhnWorkContext(), 201);
        String bedId = bed.get("id").asString();

        postJson("/api/inpatient/admissions", """
                {
                  "residentId":"%s","admissionDepartmentId":"%s","wardId":"%s","bedId":"%s",
                  "admissionTypeCode":"GENERAL","admissionSourceCode":"DIRECT",
                  "admissionReason":"占床防呆测试","admissionMethodCode":"WALKING","conditionCode":"GENERAL","nursingLevelCode":"LEVEL_III","paymentMethodCode":"SELF_PAY","commandCode":"SYNC-ADMIT-01"
                }
                """.formatted(RESIDENT, CLINICAL_IM, syncedWardId, bedId), rhnWorkContext(), 201);

        JsonNode deactivateBlocked = postJson("/api/platform/organization-units/" + deptId + "/status", """
                {"expectedRevision":%d,"sdOrgStatus":"INACTIVE"}
                """.formatted(renamedDept.get("revision").asLong()), rhnWorkContext(), 409);
        assertEquals("INPATIENT_NURSING_DEPT_HAS_OCCUPIED_BEDS", deactivateBlocked.get("code").asString());
        assertTrue(deactivateBlocked.get("message").asString().contains("CCU-01"));

        JsonNode rebindBlocked = putJson("/api/inpatient/ward-beds/wards/" + syncedWardId, """
                {
                  "expectedRevision":%d,"code":"NURS_CARD_01","name":"心内科重症一病区",
                  "nursingDepartmentId":"%s","clinicalDepartmentIds":["%s"],"sortOrder":35,"status":"ACTIVE"
                }
                """.formatted(wardAfterRename.get("revision").asLong(), NURSING_GENERAL, CLINICAL_IM),
                rhnWorkContext(), 409);
        assertEquals("INPATIENT_WARD_HAS_OCCUPIED_BEDS", rebindBlocked.get("code").asString());

        // 4. 再建第二个空护理单元（多区场景）演示：一护多区改名不覆盖，停用统一停用；以及空病区换绑级联刷新房间与床位 ID_DEPT
        JsonNode emptyDept = postJson("/api/platform/departments", """
                {
                  "organizationId":"%s",
                  "code":"NURS_REHAB_01","name":"康复病区护理单元",
                  "sdDepartmentType":"CUSTOM_OTHER","sdDepartmentProperty":"NURSING",
                  "sortOrder":40,"validFrom":"2026-01-01"
                }
                """.formatted(ORGANIZATION), rhnWorkContext(), 201);
        String emptyDeptId = emptyDept.get("id").asString();
        JsonNode rehabDir = json(mockMvc.perform(get("/api/inpatient/ward-beds").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        JsonNode ward1 = findWardByCode(rehabDir, "NURS_REHAB_01");
        String ward1Id = ward1.get("id").asString();
        JsonNode rehabRoom = postJson("/api/inpatient/ward-beds/rooms", """
                {"wardId":"%s","roomNo":"K101","roomType":"ORDINARY","genderRestriction":"ANY","sortOrder":10}
                """.formatted(ward1Id), rhnWorkContext(), 201);
        JsonNode rehabBed = postJson("/api/inpatient/ward-beds/beds", """
                {"roomId":"%s","bedNo":"K01","bedType":"PHYSICAL","genderRestriction":"ANY","chargeCatalogItemId":"%s","sortOrder":10,"status":"ACTIVE"}
                """.formatted(rehabRoom.get("id").asString(), BED_CHARGE_ITEM), rhnWorkContext(), 201);

        // 同一护理单元再建第二个病区（N:1 一护多区）
        JsonNode ward2 = postJson("/api/inpatient/ward-beds/wards", """
                {"code":"NURS_REHAB_02","name":"康复二区（定制名称）","nursingDepartmentId":"%s","clinicalDepartmentIds":["%s"],"status":"ACTIVE"}
                """.formatted(emptyDeptId, CLINICAL_IM), rhnWorkContext(), 201);
        String ward2Id = ward2.get("id").asString();

        JsonNode updatedEmptyDept = putJson("/api/platform/organization-units/" + emptyDeptId, """
                {
                  "expectedRevision":%d,"name":"康复医学护理中心","sdOrgType":"NURSING_UNIT",
                  "sdDepartmentProperty":"NURSING","sdDepartmentType":"CUSTOM_OTHER",
                  "sortOrder":40,"validFrom":"2026-01-01"
                }
                """.formatted(emptyDept.get("revision").asLong()), rhnWorkContext(), 200);
        assertEquals("康复二区（定制名称）", findWardInDirectory(ward2Id).get("name").asString());

        // 空病区 ward1 换绑到 NURSING_GENERAL：病区及名下病房/床位 ID_DEPT 级联刷新
        JsonNode latestWard1 = findWardInDirectory(ward1Id);
        putJson("/api/inpatient/ward-beds/wards/" + ward1Id, """
                {
                  "expectedRevision":%d,"code":"NURS_REHAB_01","name":"康复病区一区",
                  "nursingDepartmentId":"%s","clinicalDepartmentIds":["%s"],"sortOrder":40,"status":"ACTIVE"
                }
                """.formatted(latestWard1.get("revision").asLong(), NURSING_GENERAL, CLINICAL_IM),
                rhnWorkContext(), 200);
        assertEquals(Long.valueOf(NURSING_GENERAL), jdbc.queryForObject(
                "select ID_DEPT from RHN_VIS_SVC_LOC where ID_SVC_LOC = ?", Long.class, Long.valueOf(rehabRoom.get("id").asString())));
        assertEquals(Long.valueOf(NURSING_GENERAL), jdbc.queryForObject(
                "select ID_DEPT from RHN_VIS_SVC_LOC where ID_SVC_LOC = ?", Long.class, Long.valueOf(rehabBed.get("id").asString())));

        // 停用空闲的 emptyDept：保留其下的 ward2 自动同步停用
        postJson("/api/platform/organization-units/" + emptyDeptId + "/status", """
                {"expectedRevision":%d,"sdOrgStatus":"INACTIVE"}
                """.formatted(updatedEmptyDept.get("revision").asLong()), rhnWorkContext(), 200);
        assertEquals("INACTIVE", findWardInDirectory(ward2Id).get("status").asString());
    }

    private static JsonNode findWardByCode(JsonNode dir, String code) {
        for (JsonNode ward : dir.get("wards")) {
            if (code.equals(ward.get("code").asString())) return ward;
        }
        throw new AssertionError("Ward not found in directory by code: " + code);
    }

    private JsonNode findWardInDirectory(String wardId) throws Exception {
        JsonNode dir = json(mockMvc.perform(get("/api/inpatient/ward-beds").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        for (JsonNode ward : dir.get("wards")) {
            if (wardId.equals(ward.get("id").asString())) return ward;
        }
        throw new AssertionError("Ward not found in directory: " + wardId);
    }

    private static JsonNode findBedInWard(JsonNode ward, String bedId) {
        for (JsonNode bed : ward.get("beds")) {
            if (bedId.equals(bed.get("id").asString())) return bed;
        }
        throw new AssertionError("Bed not found in ward: " + bedId);
    }

    private JsonNode postJson(String path, String body, RequestPostProcessor ctx, int expected) throws Exception {
        return json(mockMvc.perform(post(path).with(ctx).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().is(expected)).andReturn().getResponse().getContentAsString());
    }

    private JsonNode putJson(String path, String body, RequestPostProcessor ctx, int expected) throws Exception {
        return json(mockMvc.perform(put(path).with(ctx).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().is(expected)).andReturn().getResponse().getContentAsString());
    }

    private Long createPractitioner(String code, String fullName, String departmentId, String practiceCategory) {
        Long pracId = GlobalIds.next();
        Instant now = Instant.now();
        jdbc.update("""
                insert into RHN_SYS_PRACT
                    (ID_PRACT, ID_TNT, CD_PRACT, NA_FULL, SD_STATUS, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, REVISION)
                values (?, cast(? as bigint), ?, ?, 'ACTIVE', ?, 362387869790222, ?, 362387869790222, 0)
                """, pracId, TENANT, code + "-" + pracId, fullName, now, now);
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
        jdbc.update("""
                insert into RHN_SYS_PRACT_QUALIF
                    (ID_PRACT_QUALIF, ID_TNT, ID_PRACT, SD_PRACT_CAT, FG_RX, FG_NARC_RX, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, REVISION)
                values (?, cast(? as bigint), ?, ?, false, false, ?, 362387869790222, ?, 362387869790222, 0)
                """, GlobalIds.next(), TENANT, pracId, practiceCategory, now, now);
        return pracId;
    }

    private String createUserWithAuthorities(
            String usernamePrefix, Long practitionerId, String departmentId, List<String> authorities) {
        return createUserWithAuthorities(usernamePrefix, practitionerId, departmentId, authorities, ORGANIZATION);
    }

    private String createUserWithAuthorities(
            String usernamePrefix, Long practitionerId, String departmentId,
            List<String> authorities, String organizationId) {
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
                values (?, cast(? as bigint), ?, ?, cast(? as bigint), cast(? as bigint), ?, ?, ?)
                """, GlobalIds.next(), TENANT, userId, roleId, organizationId,
                ORGANIZATION.equals(organizationId) ? departmentId : null,
                ORGANIZATION.equals(organizationId) ? "DEPARTMENT" : "ORGANIZATION",
                now.minusSeconds(10), now);
        return username;
    }

    private RequestPostProcessor userWorkContext(String username, String departmentId, String organizationId) {
        return request -> {
            user(username).roles("CLINICIAN").postProcessRequest(request);
            MockHttpServletRequest mock = (MockHttpServletRequest) request;
            mock.addHeader("X-Tenant-Id", TENANT);
            mock.addHeader("X-Client-Session-Id", "test-session-" + username);
            mock.addHeader("X-Organization-Id", organizationId);
            if (departmentId != null) {
                mock.addHeader("X-Department-Id", departmentId);
            }
            return request;
        };
    }
}
