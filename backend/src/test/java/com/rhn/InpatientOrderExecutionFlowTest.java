package com.rhn;

import com.rhn.pharmacy.api.MedicationFulfillmentDirectory;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

import static com.rhn.shared.api.BusinessErrors.conflict;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.when;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ResetDatabaseBeforeEachTestMethod
class InpatientOrderExecutionFlowTest extends RhnIntegrationTestSupport {
    private static final String RESIDENT = "362387869790213";
    private static final String BED = "362387869898514";
    private static final String MEDICATION_PRODUCT = "362387869795111";
    private static final String SERVICE_ITEM = "362387869795101";

    @Autowired JdbcTemplate jdbcTemplate;
    @MockitoBean MedicationFulfillmentDirectory medicationFulfillment;

    @Test
    void shared_care_request_orders_cover_sign_verify_plan_execution_stop_and_historical_read() throws Exception {
        when(medicationFulfillment.fulfillmentForRequest(anyLong(), anyLong()))
                .thenReturn(MedicationFulfillmentDirectory.FulfillmentSnapshot.pending());
        when(medicationFulfillment.consume(any(MedicationFulfillmentDirectory.ConsumptionCommand.class)))
                .thenThrow(conflict("INPATIENT_MEDICATION_DISPENSE_REQUIRED",
                        "住院用药尚未形成药房发药明细，不能登记给药"));
        String episodeId = admit();

        String medicationBody = """
                {
                  "episodeId":"%s",
                  "orderCategory":"MEDICATION",
                  "durationType":"LONG_TERM",
                  "catalogItemId":"%s",
                  "dosageAmount":0.25,
                  "dosageUnit":"g",
                  "routeCode":"ORAL",
                  "frequencyCode":"TID",
                  "instructions":"口服，服药后观察",
                  "commandCode":"IP-ORDER-CREATE-MED-01"
                }
                """.formatted(episodeId, MEDICATION_PRODUCT);
        JsonNode medication = postJson("/api/inpatient/orders", medicationBody, 201);
        String medicationId = medication.get("id").asString();
        assertEquals("DRAFT", medication.get("status").asString());
        assertEquals("MEDICATION", medication.get("orderCategory").asString());
        assertEquals("阿莫西林胶囊", medication.get("itemName").asString());
        var frozen = json(jdbcTemplate.queryForObject("select MED_SNAP from RHN_EX_MED_REQ where ID_CARE_REQ = ?", String.class, medicationId));
        assertEquals("qmed-medication-semantics-v1", frozen.at("/clinicalSemantics/schemaVersion").asString());
        assertEquals("UCUM:g", frozen.at("/clinicalSemantics/dose/clinicalUnit/id").asString());
        assertEquals("TIMES_PER_DAY", frozen.at("/clinicalSemantics/frequency/interpretation/kind").asString());
        org.junit.jupiter.api.Assertions.assertNotNull(jdbcTemplate.queryForObject(
                "select FREQ_RULE_SNAP from RHN_EX_MED_REQ where ID_CARE_REQ = ?", String.class, medicationId));

        JsonNode replay = postJson("/api/inpatient/orders", medicationBody, 201);
        assertEquals(medicationId, replay.get("id").asString());
        assertEquals(1, count("select count(*) from RHN_EX_CARE_REQ where ID_CARE_REQ = ?", medicationId));
        assertEquals(1, count("select count(*) from RHN_EX_MED_REQ where ID_CARE_REQ = ?", medicationId));
        assertEquals(1, count("select count(*) from RHN_EX_INP_ORDER_WF where ID_CARE_REQ = ?", medicationId));
        assertFalse(tableExists("INPATIENT_ORDERS"));

        recordInpatientNoKnownDrugAllergy(RESIDENT, medication.get("encounterId").asString());
        postJson("/api/inpatient/orders/" + medicationId + "/sign",
                medicationSign(0, "IP-ORDER-SIGN-MED-01"), 200);
        JsonNode signedReplay = postJson("/api/inpatient/orders/" + medicationId + "/sign",
                medicationSign(0, "IP-ORDER-SIGN-MED-01"), 200);
        assertEquals(1, signedReplay.get("revision").asInt());
        postJson("/api/inpatient/orders/" + medicationId + "/verify",
                revision(1, "IP-ORDER-VERIFY-MED-01"), 200);

        Instant now = Instant.now();
        String medicationPlan = plan(2, "IP-ORDER-PLAN-MED-01",
                now.minusSeconds(120), now.minusSeconds(60), now.plusSeconds(3600));
        JsonNode plannedMedication = postJson("/api/inpatient/orders/" + medicationId + "/plans",
                medicationPlan, 200);
        assertEquals(3, plannedMedication.get("tasks").size());
        JsonNode planReplay = postJson("/api/inpatient/orders/" + medicationId + "/plans",
                medicationPlan, 200);
        assertEquals(3, planReplay.get("tasks").size());
        String executeTaskId = plannedMedication.get("tasks").get(0).get("id").asString();
        String skipTaskId = plannedMedication.get("tasks").get(1).get("id").asString();
        String returnedMedicationTaskId = plannedMedication.get("tasks").get(2).get("id").asString();

        mockMvc.perform(get("/api/inpatient/order-tasks/nurse-worklist")
                        .with(rhnWorkContext()).queryParam("episodeId", episodeId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tasks.length()").value(3))
                .andExpect(jsonPath("$.tasks[0].orderCategory").value("MEDICATION"))
                .andExpect(jsonPath("$.tasks[0].pharmacyFulfillmentRequired").value(true))
                .andExpect(jsonPath("$.tasks[0].pharmacyFulfilled").value(false))
                .andExpect(jsonPath("$.tasks[0].pharmacyFulfillmentStatus").value("NOT_INTAKE"));

        mockMvc.perform(post("/api/inpatient/order-tasks/{id}/execute", executeTaskId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"expectedRevision":0,"outcomeCode":"GIVEN","note":"患者已服药",
                                 "commandCode":"IP-TASK-EXEC-MED-BEFORE-DISPENSE"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INPATIENT_MEDICATION_DISPENSE_REQUIRED"))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("发药明细")));
        assertEquals("PLANNED", jdbcTemplate.queryForObject(
                "select SD_STATUS as status from RHN_EX_INP_ORDER_TASK where ID_INP_ORDER_TASK = ?", String.class, Long.valueOf(executeTaskId)));

        when(medicationFulfillment.fulfillmentForRequest(Long.valueOf(TENANT), Long.valueOf(medicationId)))
                .thenReturn(new MedicationFulfillmentDirectory.FulfillmentSnapshot(
                        true, 998877L, BigDecimal.ONE, "COMPLETED"));
        MedicationFulfillmentDirectory.ConsumptionAllocation consumption =
                new MedicationFulfillmentDirectory.ConsumptionAllocation(
                        998876L, 998875L, 998877L, 998878L, BigDecimal.ONE, "粒",
                        BigDecimal.ONE, "粒", "IP-TASK-EXEC-MED-01", Instant.now());
        when(medicationFulfillment.consume(argThat(value -> value != null && executeTaskId.equals(
                value.consumerId().toString()))))
                .thenReturn(new MedicationFulfillmentDirectory.ConsumptionSnapshot(
                        BigDecimal.ONE, "粒", List.of(consumption)));
        when(medicationFulfillment.consumptionsFor(Long.valueOf(TENANT), "INPATIENT_ORDER_TASK",
                Long.valueOf(executeTaskId))).thenReturn(List.of(consumption));
        mockMvc.perform(get("/api/inpatient/order-tasks/nurse-worklist")
                        .with(rhnWorkContext()).queryParam("episodeId", episodeId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tasks[0].pharmacyFulfilled").value(true))
                .andExpect(jsonPath("$.tasks[0].dispenseId").value(998877L))
                .andExpect(jsonPath("$.tasks[0].netDispensedQuantity").value(1))
                .andExpect(jsonPath("$.tasks[0].pharmacyFulfillmentStatus").value("COMPLETED"));

        postJson("/api/inpatient/order-tasks/" + executeTaskId + "/execute", """
                {"expectedRevision":0,"outcomeCode":"GIVEN","note":"患者已服药", "commandCode":"IP-TASK-EXEC-MED-01"}
                """, 200);
        JsonNode taskReplay = postJson("/api/inpatient/order-tasks/" + executeTaskId + "/execute", """
                {"expectedRevision":0,"outcomeCode":"GIVEN","note":"患者已服药", "commandCode":"IP-TASK-EXEC-MED-01"}
                """, 200);
        assertEquals("EXECUTED", taskReplay.get("status").asString());
        assertEquals(998878L, taskReplay.get("medicationConsumptions").get(0).get("dispenseLineId").asLong());
        mockMvc.perform(post("/api/inpatient/order-tasks/{id}/execute", executeTaskId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"expectedRevision":0,"commandCode":"IP-TASK-EXEC-MED-STALE"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INPATIENT_TASK_REVISION_CONFLICT"));

        when(medicationFulfillment.fulfillmentForRequest(Long.valueOf(TENANT), Long.valueOf(medicationId)))
                .thenReturn(MedicationFulfillmentDirectory.FulfillmentSnapshot.pending());
        postJson("/api/inpatient/order-tasks/" + skipTaskId + "/skip", """
                {"expectedRevision":0,"outcomeCode":"PATIENT_REFUSED","note":"患者拒绝本次给药", "commandCode":"IP-TASK-SKIP-MED-01"}
                """, 200);
        when(medicationFulfillment.fulfillmentForRequest(Long.valueOf(TENANT), Long.valueOf(medicationId)))
                .thenReturn(new MedicationFulfillmentDirectory.FulfillmentSnapshot(
                        false, 998877L, BigDecimal.ZERO, "RETURNED"));
        when(medicationFulfillment.consume(argThat(value -> value != null && returnedMedicationTaskId.equals(
                value.consumerId().toString()))))
                .thenThrow(conflict("INPATIENT_MEDICATION_DISPENSE_QUANTITY_INSUFFICIENT",
                        "住院用药可核销净发药数量不足；退药后可用 0 粒"));
        mockMvc.perform(post("/api/inpatient/order-tasks/{id}/execute", returnedMedicationTaskId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"expectedRevision":0,"outcomeCode":"GIVEN",
                                 "commandCode":"IP-TASK-EXEC-MED-AFTER-RETURN"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INPATIENT_MEDICATION_DISPENSE_QUANTITY_INSUFFICIENT"))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("退药后")));
        JsonNode stoppedMedication = postJson("/api/inpatient/orders/" + medicationId + "/stop", """
                {"expectedRevision":3,"reason":"调整治疗方案","commandCode":"IP-ORDER-STOP-MED-01"}
                """, 200);
        assertEquals("STOPPED", stoppedMedication.get("status").asString());
        assertEquals("EXECUTED", stoppedMedication.get("tasks").get(0).get("status").asString());
        assertEquals("SKIPPED", stoppedMedication.get("tasks").get(1).get("status").asString());
        assertEquals("CANCELLED", stoppedMedication.get("tasks").get(2).get("status").asString());

        String serviceId = createAndCompleteService(episodeId, now.minusSeconds(30));
        String nursingId = createAndCompleteNursing(episodeId, now.minusSeconds(20));
        assertEquals(1, count("select count(*) from RHN_EX_SVC_REQ where ID_CARE_REQ = ?", serviceId));
        assertEquals(0, count("select count(*) from RHN_EX_MED_REQ where ID_CARE_REQ = ?", serviceId));
        assertEquals("CARE_ACTIVITY", jdbcTemplate.queryForObject(
                "select SD_REQ_KIND as request_kind from RHN_EX_CARE_REQ where ID_CARE_REQ = ?", String.class, Long.valueOf(nursingId)));
        assertEquals(3, count("select count(*) from RHN_EX_CARE_REQ where ID_ENC = (select ID_ENC as encounter_id from RHN_EX_CARE_REQ where ID_CARE_REQ = ?)", medicationId));
        assertEquals(17, count("select count(*) from RHN_EX_INP_ORDER_EVT", null));

        mockMvc.perform(get("/api/inpatient/orders/doctor-worklist")
                        .with(rhnWorkContext()).queryParam("episodeId", episodeId).queryParam("status", "ALL"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.orders.length()").value(3));

        String encounterId = medication.get("encounterId").asString();
        prepareSignedDischargeRecord(RESIDENT, encounterId, "ORDER-FLOW");
        recordPrimaryDischargeDiagnosis(episodeId, 0, "J18.900", "肺炎", "ORDER-FLOW-DIAGNOSIS");
        discharge(episodeId);
        mockMvc.perform(get("/api/inpatient/orders/doctor-worklist")
                        .with(rhnWorkContext()).queryParam("episodeId", episodeId).queryParam("status", "ALL"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.orders.length()").value(3));
        mockMvc.perform(get("/api/inpatient/order-tasks/nurse-worklist")
                        .with(rhnWorkContext()).queryParam("episodeId", episodeId).queryParam("status", "ALL"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tasks.length()").value(5));
        mockMvc.perform(post("/api/inpatient/orders/{id}/plans", nursingId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(plan(4, "IP-ORDER-PLAN-AFTER-DISCHARGE", now.plusSeconds(7200))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INPATIENT_EPISODE_NOT_ADMITTED"));
    }

    @Test
    void batch_execution_completes_each_task_independently_and_reports_per_task_failures() throws Exception {
        String episodeId = admit();
        JsonNode created = postJson("/api/inpatient/orders", """
                {"episodeId":"%s","orderCategory":"SERVICE","durationType":"TEMPORARY",
                 "catalogItemId":"%s","instructions":"批量执行测试","commandCode":"IP-BATCH-CREATE-SRV"}
                """.formatted(episodeId, SERVICE_ITEM), 201);
        String orderId = created.get("id").asString();
        postJson("/api/inpatient/orders/" + orderId + "/sign", revision(0, "IP-BATCH-SIGN-SRV"), 200);
        postJson("/api/inpatient/orders/" + orderId + "/verify", revision(1, "IP-BATCH-VERIFY-SRV"), 200);
        JsonNode planned = postJson("/api/inpatient/orders/" + orderId + "/plans",
                plan(2, "IP-BATCH-PLAN-SRV", Instant.now().minusSeconds(120), Instant.now().minusSeconds(60)), 200);
        String first = planned.get("tasks").get(0).get("id").asString();
        String second = planned.get("tasks").get(1).get("id").asString();
        postJson("/api/inpatient/order-tasks/" + first + "/execute", """
                {"expectedRevision":0,"outcomeCode":"COMPLETED","commandCode":"IP-BATCH-EXEC-FIRST"}
                """, 200);

        String body = """
                {"items":[{"taskId":"%s","expectedRevision":0},{"taskId":"%s","expectedRevision":0}],
                 "outcomeCode":"COMPLETED","note":"批量执行","batchCommandCode":"IP-BATCH-EXEC"}
                """.formatted(first, second);
        JsonNode result = postJson("/api/inpatient/order-tasks/execute-batch", body, 200);
        assertEquals(1, result.get("succeededTaskIds").size());
        assertEquals(second, result.get("succeededTaskIds").get(0).asString());
        assertEquals(1, result.get("failures").size());
        assertEquals(first, result.at("/failures/0/taskId").asString());
        assertEquals("INPATIENT_TASK_REVISION_CONFLICT", result.at("/failures/0/code").asString());
        assertEquals("EXECUTED", jdbcTemplate.queryForObject(
                "select SD_STATUS as status from RHN_EX_INP_ORDER_TASK where ID_INP_ORDER_TASK = ?",
                String.class, Long.valueOf(second)));

        JsonNode replay = postJson("/api/inpatient/order-tasks/execute-batch", body, 200);
        assertEquals(1, replay.get("succeededTaskIds").size());
        assertEquals(second, replay.get("succeededTaskIds").get(0).asString());
        assertEquals(1, replay.get("failures").size());
    }

    private String createAndCompleteService(String episodeId, Instant plannedAt) throws Exception {
        JsonNode created = postJson("/api/inpatient/orders", """
                {"episodeId":"%s","orderCategory":"SERVICE","durationType":"TEMPORARY",
                 "catalogItemId":"%s","instructions":"采集静脉血完成血细胞分析", "commandCode":"IP-ORDER-CREATE-SRV-01"}
                """.formatted(episodeId, SERVICE_ITEM), 201);
        String id = created.get("id").asString();
        postJson("/api/inpatient/orders/" + id + "/sign", revision(0, "IP-ORDER-SIGN-SRV-01"), 200);
        postJson("/api/inpatient/orders/" + id + "/verify", revision(1, "IP-ORDER-VERIFY-SRV-01"), 200);
        JsonNode planned = postJson("/api/inpatient/orders/" + id + "/plans",
                plan(2, "IP-ORDER-PLAN-SRV-01", plannedAt), 200);
        String taskId = planned.get("tasks").get(0).get("id").asString();
        postJson("/api/inpatient/order-tasks/" + taskId + "/execute", """
                {"expectedRevision":0,"outcomeCode":"COMPLETED","commandCode":"IP-TASK-EXEC-SRV-01"}
                """, 200);
        assertEquals("COMPLETED", jdbcTemplate.queryForObject(
                "select SD_STATUS as status from RHN_EX_CARE_REQ where ID_CARE_REQ = ?", String.class, Long.valueOf(id)));
        return id;
    }

    @Test
    void order_sheet_continues_only_after_paper_confirmation_and_reprints_partial_pages() throws Exception {
        String episodeId = admit();
        String firstOrder = createSignedNursing(episodeId, "SHEET-A", "首条演示医嘱");
        String printPath = "/api/inpatient/episodes/" + episodeId + "/order-sheet/prints";
        String sheetPath = "/api/inpatient/episodes/" + episodeId + "/order-sheet";
        mockMvc.perform(get(sheetPath).param("type", "LONG_TERM").with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.orders[0].orderText").value("首条演示医嘱"));
        JsonNode first = sheetPost(printPath, "{\"commandCode\":\"SHEET-PAGE-ONE\"}", 200);
        assertEquals("FIRST", first.at("/batch/action").asString());
        assertEquals(0, first.at("/batch/startLine").asInt());
        assertEquals(1, first.at("/receipt/templateVersion").asInt());
        String firstBatch = first.at("/batch/id").asString();
        assertEquals(firstBatch, sheetPost(printPath, "{\"commandCode\":\"SHEET-PAGE-ONE\"}", 200).at("/batch/id").asString());
        byte[] pdf = mockMvc.perform(get(first.at("/receipt/downloadUrl").asString()).with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        try (var reader = new org.openpdf.text.pdf.PdfReader(pdf)) {
            String sheet = new org.openpdf.text.pdf.parser.PdfTextExtractor(reader).getTextFromPage(1);
            org.junit.jupiter.api.Assertions.assertTrue(sheet.contains("开始") && sheet.contains("停止") && sheet.contains("首条演示医嘱"));
        }
        createSignedNursing(episodeId, "SHEET-B", "新增演示医嘱");
        sheetPost(printPath, "{\"commandCode\":\"SHEET-PENDING\"}", 409);
        String firstResult = printPath + "/" + firstBatch + "/result";
        sheetPost(firstResult, "{\"result\":\"PRINTED\"}", 409);
        sheetPost(firstResult, "{\"result\":\"DISPATCHING\"}", 200);
        sheetPost(firstResult, "{\"result\":\"DISPATCHING\"}", 409);
        sheetPost(firstResult, "{\"result\":\"SUBMITTED\"}", 200);
        sheetPost(firstResult, "{\"result\":\"PRINTED\"}", 200);

        JsonNode continued = sheetPost(printPath, "{\"commandCode\":\"SHEET-CONTINUE\"}", 200);
        assertEquals("CONTINUE", continued.at("/batch/action").asString());
        assertEquals("同纸续打", continued.at("/batch/actionText").asString());
        assertEquals("已生成", continued.at("/batch/paperResultText").asString());
        assertEquals(1, continued.at("/batch/pageNo").asInt());
        assertEquals(first.at("/batch/nextLine").asInt(), continued.at("/batch/startLine").asInt());
        byte[] overlay = mockMvc.perform(get(continued.at("/receipt/downloadUrl").asString()).with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        try (var reader = new org.openpdf.text.pdf.PdfReader(overlay)) {
            String sheet = new org.openpdf.text.pdf.parser.PdfTextExtractor(reader).getTextFromPage(1);
            org.junit.jupiter.api.Assertions.assertTrue(sheet.contains("新增演示医嘱"));
            assertFalse(sheet.contains("首条演示医嘱"));
            assertFalse(sheet.contains("长期医嘱单"));
        }
        String continuedResult = printPath + "/" + continued.at("/batch/id").asString() + "/result";
        sheetPost(continuedResult, "{\"result\":\"DISPATCHING\"}", 200);
        sheetPost(continuedResult, "{\"result\":\"PARTIAL\",\"note\":\"卡纸\"}", 200);
        mockMvc.perform(get(printPath).param("type", "LONG_TERM").with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.replacementPages[0]").value(1));
        JsonNode replacement = sheetPost(printPath, "{\"commandCode\":\"SHEET-REPRINT\",\"reprintPage\":1}", 200);
        assertEquals("REPRINT", replacement.at("/receipt/requestType").asString());
        assertEquals(0, replacement.at("/batch/startLine").asInt());
        assertEquals(1, replacement.at("/batch/pageNo").asInt());
        String replaced = printPath + "/" + replacement.at("/batch/id").asString() + "/result";
        sheetPost(replaced, "{\"result\":\"DISPATCHING\"}", 200);
        sheetPost(replaced, "{\"result\":\"PRINTED\"}", 200);
        postJson("/api/inpatient/orders/" + firstOrder + "/verify", revision(1, "SHEET-NURSE-VERIFY"), 200);
        postJson("/api/inpatient/orders/" + firstOrder + "/stop", """
                {"expectedRevision":2,"reason":"调整护理计划","commandCode":"SHEET-STOP"}
                """, 200);
        String verifyStop = "/api/inpatient/orders/" + firstOrder + "/verify-stop";
        mockMvc.perform(post(verifyStop).with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(revision(3, "SHEET-STOP-REVIEW")))
                .andExpect(status().isForbidden());
        for (int attempt = 0; attempt < 2; attempt++) {
            mockMvc.perform(post(verifyStop).with(rhn()).header("X-Organization-Id", ORGANIZATION)
                            .header("X-Department-Id", "362387869898501").contentType(MediaType.APPLICATION_JSON)
                            .content(revision(3, "SHEET-STOP-REVIEW")))
                    .andExpect(status().isNoContent());
        }
        assertEquals(1, count("select count(*) from RHN_EX_INP_ORDER_EVT where ID_CARE_REQ = ? and SD_EVT_TYPE = 'ORDER_STOP_VERIFIED'", firstOrder));
        mockMvc.perform(get(sheetPath).param("type", "LONG_TERM").with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.orders[0].stopVerifyingNurse").isNotEmpty());
        mockMvc.perform(get(printPath).param("type", "LONG_TERM").with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.replacementPages[0]").value(1));
    }

    @Test
    void order_sheet_carries_unprinted_text_to_fresh_pages_without_losing_it() throws Exception {
        String episodeId = admit();
        String repeatedLine = "跨页医嘱文字完整保留";
        int expectedLines = 80;
        String instructions = (repeatedLine + "\n").repeat(expectedLines) + "最终文字保留";
        var input = objectMapper.createObjectNode().put("episodeId", episodeId).put("orderCategory", "NURSING")
                .put("durationType", "LONG_TERM").put("itemCode", "NUR-OBSERVE").put("itemName", "超长演示医嘱")
                .put("instructions", instructions).put("commandCode", "SHEET-LONG-CREATE");
        String order = postJson("/api/inpatient/orders", input.toString(), 201).get("id").asString();
        postJson("/api/inpatient/orders/" + order + "/sign", revision(0, "SHEET-LONG-SIGN"), 200);
        String path = "/api/inpatient/episodes/" + episodeId + "/order-sheet/prints";
        int printedLines = 0;
        for (int page = 1; page <= 2; page++) {
            JsonNode batch = sheetPost(path, "{\"commandCode\":\"SHEET-LONG-PAGE-" + page + "\"}", 200);
            assertEquals(page, batch.at("/batch/pageNo").asInt());
            assertEquals(0, batch.at("/batch/startLine").asInt());
            String result = path + "/" + batch.at("/batch/id").asString() + "/result";
            sheetPost(result, "{\"result\":\"DISPATCHING\"}", 200);
            sheetPost(result, "{\"result\":\"PRINTED\"}", 200);
            byte[] pdf = mockMvc.perform(get(batch.at("/receipt/downloadUrl").asString()).with(rhnWorkContext()))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
            try (var reader = new org.openpdf.text.pdf.PdfReader(pdf)) {
                String printed = new org.openpdf.text.pdf.parser.PdfTextExtractor(reader).getTextFromPage(1).replaceAll("\\s+", "");
                assertEquals(page == 2, printed.contains("最终文字保留"));
                printedLines += printed.split(repeatedLine, -1).length - 1;
            }
        }
        assertEquals(expectedLines, printedLines);
        mockMvc.perform(get(path).param("type", "LONG_TERM").with(rhnWorkContext())).andExpect(status().isOk())
                .andExpect(jsonPath("$.hasNewRows").value(false)).andExpect(jsonPath("$.replacementPages").isEmpty());
    }

    @Test
    void daily_order_fields_persist_across_medication_service_and_nursing_orders() throws Exception {
        String episodeId = admit();
        String plannedStart = "2026-12-18T00:00:00Z";
        JsonNode medication = postJson("/api/inpatient/orders", """
                {
                  "episodeId":"%s",
                  "orderCategory":"MEDICATION",
                  "durationType":"LONG_TERM",
                  "catalogItemId":"%s",
                  "dosageAmount":0.25,
                  "dosageUnit":"g",
                  "routeCode":"ORAL",
                  "frequencyCode":"TID",
                  "priorityCode":"URGENT",
                  "selfProvided":true,
                  "plannedStartAt":"%s",
                  "firstDayTimes":2,
                  "instructions":"自备口服，首日2次",
                  "commandCode":"IP-ORDER-DAILY-MED-01"
                }
                """.formatted(episodeId, MEDICATION_PRODUCT, plannedStart), 201);
        assertEquals("URGENT", medication.get("priorityCode").asString());
        assertEquals(true, medication.get("selfProvided").asBoolean());
        assertEquals(plannedStart, medication.get("plannedStartAt").asString());
        assertEquals(2, medication.get("firstDayTimes").asInt());

        JsonNode service = postJson("/api/inpatient/orders", """
                {
                  "episodeId":"%s",
                  "orderCategory":"SERVICE",
                  "durationType":"TEMPORARY",
                  "catalogItemId":"%s",
                  "priorityCode":"STAT",
                  "quantity":3,
                  "frequencyCode":"QD",
                  "instructions":"急查3次",
                  "commandCode":"IP-ORDER-DAILY-SVC-01"
                }
                """.formatted(episodeId, SERVICE_ITEM), 201);
        assertEquals("STAT", service.get("priorityCode").asString());
        assertEquals(0, new BigDecimal("3").compareTo(service.get("quantity").decimalValue()));
        assertEquals("QD", service.get("frequencyCode").asString());

        JsonNode nursing = postJson("/api/inpatient/orders", """
                {
                  "episodeId":"%s",
                  "orderCategory":"NURSING",
                  "durationType":"LONG_TERM",
                  "itemCode":"NUR-BG",
                  "itemName":"测末梢血糖",
                  "frequencyCode":"Q4H",
                  "firstDayTimes":3,
                  "instructions":"三餐前及睡前",
                  "commandCode":"IP-ORDER-DAILY-NUR-01"
                }
                """.formatted(episodeId), 201);
        assertEquals("ROUTINE", nursing.get("priorityCode").asString());
        assertEquals("Q4H", nursing.get("frequencyCode").asString());
        assertEquals(3, nursing.get("firstDayTimes").asInt());

        mockMvc.perform(get("/api/inpatient/orders/doctor-worklist")
                        .param("episodeId", episodeId)
                        .param("status", "ALL")
                        .with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.orders.length()").value(3));

        JsonNode invalid = postJson("/api/inpatient/orders", """
                {
                  "episodeId":"%s",
                  "orderCategory":"NURSING",
                  "durationType":"TEMPORARY",
                  "itemCode":"NUR-TMP",
                  "itemName":"临时护理",
                  "firstDayTimes":2,
                  "commandCode":"IP-ORDER-DAILY-BAD-01"
                }
                """.formatted(episodeId), 400);
        assertEquals("INPATIENT_ORDER_FIRST_DAY_TIMES_INVALID", invalid.get("code").asString());
    }

    @Test
    void order_closure_supports_withdraw_delete_draft_custom_stop_time_and_temporary_void() throws Exception {
        String episodeId = admit();
        // 1. 开立护理草稿 -> 签署 -> 撤回签署 -> 删除草稿
        JsonNode created = postJson("/api/inpatient/orders", """
                {"episodeId":"%s","orderCategory":"NURSING","durationType":"LONG_TERM",
                 "itemCode":"NUR-L1","itemName":"一级护理","commandCode":"IP-CLOSURE-CREATE-1"}
                """.formatted(episodeId), 201);
        String draftId = created.get("id").asString();
        org.junit.jupiter.api.Assertions.assertTrue(created.hasNonNull("authoredByName"));

        JsonNode signed = postJson("/api/inpatient/orders/" + draftId + "/sign", revision(0, "IP-CLOSURE-SIGN-1"), 200);
        assertEquals("SIGNED", signed.get("status").asString());
        JsonNode withdrawn = postJson("/api/inpatient/orders/" + draftId + "/withdraw", revision(1, "IP-CLOSURE-WD-1"), 200);
        assertEquals("DRAFT", withdrawn.get("status").asString());
        org.junit.jupiter.api.Assertions.assertTrue(withdrawn.get("signedAt").isNull());

        mockMvc.perform(delete("/api/inpatient/orders/" + draftId)
                        .param("expectedRevision", String.valueOf(withdrawn.get("revision").asLong()))
                        .with(rhnWorkContext()))
                .andExpect(status().isNoContent());
        mockMvc.perform(get("/api/inpatient/orders/doctor-worklist")
                        .param("episodeId", episodeId).param("status", "ALL").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.orders.length()").value(0));

        // 2. 药品草稿返回规格与厂家快照；未执行的临时医嘱可指定停嘱时间作废
        JsonNode med = postJson("/api/inpatient/orders", """
                {"episodeId":"%s","orderCategory":"MEDICATION","durationType":"TEMPORARY",
                 "catalogItemId":"%s","dosageAmount":0.25,"dosageUnit":"g","routeCode":"ORAL","frequencyCode":"TID",
                 "commandCode":"IP-CLOSURE-MED-1"}
                """.formatted(episodeId, MEDICATION_PRODUCT), 201);
        org.junit.jupiter.api.Assertions.assertFalse(med.get("spec").isNull());

        JsonNode tempNursing = postJson("/api/inpatient/orders", """
                {"episodeId":"%s","orderCategory":"NURSING","durationType":"TEMPORARY",
                 "itemCode":"NUR-TMP","itemName":"临时监测","commandCode":"IP-CLOSURE-TMP-1"}
                """.formatted(episodeId), 201);
        String tmpId = tempNursing.get("id").asString();
        postJson("/api/inpatient/orders/" + tmpId + "/sign", revision(0, "IP-CLOSURE-TMP-SIGN"), 200);
        postJson("/api/inpatient/orders/" + tmpId + "/verify", revision(1, "IP-CLOSURE-TMP-VERIFY"), 200);
        String customStop = "2026-12-18T00:00:00Z";
        JsonNode stopped = postJson("/api/inpatient/orders/" + tmpId + "/stop", """
                {"expectedRevision":2,"reason":"病情好转无需执行","stoppedAt":"%s","commandCode":"IP-CLOSURE-TMP-STOP"}
                """.formatted(customStop), 200);
        assertEquals("STOPPED", stopped.get("status").asString());
        assertEquals(customStop, stopped.get("stoppedAt").asString());
    }

    private String createSignedNursing(String episodeId, String code, String name) throws Exception {
        String orderId = postJson("/api/inpatient/orders", """
                {"episodeId":"%s","orderCategory":"NURSING","durationType":"LONG_TERM",
                 "itemCode":"NUR-OBSERVE","itemName":"%s","commandCode":"%s-CREATE"}
                """.formatted(episodeId, name, code), 201).get("id").asString();
        postJson("/api/inpatient/orders/" + orderId + "/sign", revision(0, code + "-SIGN"), 200);
        return orderId;
    }

    private JsonNode sheetPost(String path, String body, int expected) throws Exception {
        return json(mockMvc.perform(post(path).param("type", "LONG_TERM").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().is(expected))
                .andReturn().getResponse().getContentAsString());
    }

    private String createAndCompleteNursing(String episodeId, Instant plannedAt) throws Exception {
        JsonNode created = postJson("/api/inpatient/orders", """
                {"episodeId":"%s","orderCategory":"NURSING","durationType":"TEMPORARY",
                 "itemCode":"NUR-FASTING","itemName":"检查前禁食","instructions":"午夜后禁食禁饮",
                 "commandCode":"IP-ORDER-CREATE-NUR-01"}
                """.formatted(episodeId), 201);
        String id = created.get("id").asString();
        postJson("/api/inpatient/orders/" + id + "/sign", revision(0, "IP-ORDER-SIGN-NUR-01"), 200);
        postJson("/api/inpatient/orders/" + id + "/verify", revision(1, "IP-ORDER-VERIFY-NUR-01"), 200);
        JsonNode planned = postJson("/api/inpatient/orders/" + id + "/plans",
                plan(2, "IP-ORDER-PLAN-NUR-01", plannedAt), 200);
        String taskId = planned.get("tasks").get(0).get("id").asString();
        postJson("/api/inpatient/order-tasks/" + taskId + "/skip", """
                {"expectedRevision":0,"outcomeCode":"NOT_APPLICABLE","note":"检查取消",
                 "commandCode":"IP-TASK-SKIP-NUR-01"}
                """, 200);
        return id;
    }

    private String admit() throws Exception {
        JsonNode response = postJson("/api/inpatient/admissions", """
                {"residentId":"%s","admissionDepartmentId":"362387869899001","wardId":"362387869898510","bedId":"%s","admissionTypeCode":"GENERAL",
                 "admissionSourceCode":"OUTPATIENT","admissionReason":"住院医嘱流程测试",
                 "admissionMethodCode":"WALKING","conditionCode":"GENERAL","nursingLevelCode":"LEVEL_III","paymentMethodCode":"SELF_PAY","commandCode":"IP-ORDER-FLOW-ADMIT"}
                """.formatted(RESIDENT, BED), 201);
        return response.get("id").asString();
    }

    private void discharge(String episodeId) throws Exception {
        postJson("/api/inpatient/episodes/" + episodeId + "/discharge", """
                {"expectedRevision":0,"dispositionCode":"HOME","note":"测试出院",
                 "commandCode":"IP-ORDER-FLOW-DISCHARGE"}
                """, 200);
    }

    private JsonNode postJson(String path, String body, int expectedStatus) throws Exception {
        String response = mockMvc.perform(post(path).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().is(expectedStatus)).andReturn().getResponse().getContentAsString();
        return json(response);
    }

    private static String revision(long revision, String commandCode) {
        return "{\"expectedRevision\":" + revision + ",\"commandCode\":\"" + commandCode + "\"}";
    }

    private static String medicationSign(long revision, String commandCode) {
        return "{\"expectedRevision\":" + revision + ",\"allergyReviewConfirmed\":true,\"commandCode\":\""
                + commandCode + "\"}";
    }

    private static String plan(long revision, String commandCode, Instant... times) {
        String values = java.util.Arrays.stream(times).map(value -> "\"" + value + "\"")
                .collect(java.util.stream.Collectors.joining(","));
        return "{\"expectedRevision\":" + revision + ",\"plannedTimes\":[" + values
                + "],\"commandCode\":\"" + commandCode + "\"}";
    }

    private int count(String sql, String id) {
        if (id == null) return jdbcTemplate.queryForObject(sql, Integer.class);
        return jdbcTemplate.queryForObject(sql, Integer.class, Long.valueOf(id));
    }

    private boolean tableExists(String name) {
        Integer value = jdbcTemplate.queryForObject(
                "select count(*) from information_schema.tables where upper(table_name) = ?", Integer.class, name);
        return value != null && value > 0;
    }
}
