package com.rhn;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class WardMedicationReturnFlowTest extends RhnIntegrationTestSupport {
    private static final String INPATIENT_PHARMACY_DEPARTMENT = "362387869799104";
    private static final String WARD_DEPARTMENT = "362387869898501";
    private static final String INPATIENT_STOCK_SITE = "362387869799503";
    private static final String INPATIENT_STOCK_ITEM = "362387869898703";
    private static final String PHARMACIST = "362387869799301";
    private static final String PHARMACIST_ASSIGNMENT = "362387869898701";
    private static final ZoneId ORGANIZATION_ZONE = ZoneId.of("Asia/Shanghai");

    @Autowired JdbcTemplate jdbc;

    @Test
    void ward_returns_only_received_unconsumed_medication_and_replay_does_not_duplicate_ledger_or_charge()
            throws Exception {
        JsonNode admission = postJson("/api/inpatient/admissions", """
                {"residentId":"362387869790213","admissionDepartmentId":"362387869899001","wardId":"362387869898510","bedId":"362387869898514",
                 "admissionTypeCode":"GENERAL","admissionSourceCode":"DIRECT",
                 "admissionReason":"病区余药反向交接测试","admissionMethodCode":"WALKING","conditionCode":"GENERAL","nursingLevelCode":"LEVEL_III","paymentMethodCode":"SELF_PAY","commandCode":"WMR-ADMIT"}
                """, rhnWorkContext(), 201);
        String episodeId = admission.get("id").asString();
        String encounterId = admission.get("encounterId").asString();
        recordInpatientNoKnownDrugAllergy("362387869790213", encounterId);

        JsonNode order = postJson("/api/inpatient/orders", """
                {"episodeId":"%s","orderCategory":"MEDICATION","durationType":"LONG_TERM",
                 "catalogItemId":"362387869795111","dosageAmount":0.25,"dosageUnit":"g",
                 "routeCode":"ORAL","frequencyCode":"TID","instructions":"饭后口服",
                 "commandCode":"WMR-ORDER"}
                """.formatted(episodeId), rhnWorkContext(), 201);
        String requestId = order.get("id").asString();
        postJson("/api/inpatient/orders/" + requestId + "/sign",
                medicationSign(0, "WMR-SIGN"), rhnWorkContext(), 200);
        postJson("/api/inpatient/orders/" + requestId + "/verify",
                revision(1, "WMR-VERIFY"), rhnWorkContext(), 200);
        LocalDate supplyDate = LocalDate.now(ORGANIZATION_ZONE).plusDays(1);
        JsonNode plan = postJson("/api/inpatient/orders/" + requestId + "/plans", """
                {"expectedRevision":2,"plannedTimes":["%s","%s"],"commandCode":"WMR-PLAN"}
                """.formatted(atSupplyTime(supplyDate, 9), atSupplyTime(supplyDate, 13)),
                rhnWorkContext(), 200);
        String firstTaskId = plan.at("/tasks/0/id").asString();
        String secondTaskId = plan.at("/tasks/1/id").asString();

        JsonNode supplyBatch = postJson("/api/pharmacy/ward-supply-batches", """
                {"stockSiteId":"%s","nursingUnitDepartmentId":"%s","businessDate":"%s",
                 "shiftCode":"DAY","commandCode":"WMR-SUPPLY"}
                """.formatted(INPATIENT_STOCK_SITE, order.get("departmentId").asString(), supplyDate),
                pharmacyContext(), 201);
        JsonNode supplyLine = postJson("/api/pharmacy/ward-supply-lines/"
                + supplyBatch.at("/lines/0/id").asString() + "/intake", """
                {"stockItemId":"%s","description":"两剂摆药"}
                """.formatted(INPATIENT_STOCK_ITEM), pharmacyContext(), 201);
        String dispenseTaskId = supplyLine.get("dispenseTaskId").asString();
        postJson("/api/pharmacy/dispense-tasks/" + dispenseTaskId + "/reviews", """
                {"result":"PASS","pharmacistPractitionerId":"%s","reviewerAssignmentId":"%s"}
                """.formatted(PHARMACIST, PHARMACIST_ASSIGNMENT), pharmacyContext(), 200);
        postJson("/api/pharmacy/dispense-tasks/" + dispenseTaskId + "/reservations",
                "{\"expiryMinutes\":30}", pharmacyContext(), 200);
        postJson("/api/pharmacy/dispense-tasks/" + dispenseTaskId + "/picking/complete", """
                {"pickerPractitionerId":"%s","pickerAssignmentId":"%s"}
                """.formatted(PHARMACIST, PHARMACIST_ASSIGNMENT), pharmacyContext(), 200);
        JsonNode dispense = postJson("/api/pharmacy/dispense-tasks/" + dispenseTaskId + "/dispenses", """
                {"requestCode":"WMR-DISPENSE","operationQuantity":2,
                 "dispenserPractitionerId":"%s","dispenserAssignmentId":"%s","description":"送病区"}
                """.formatted(PHARMACIST, PHARMACIST_ASSIGNMENT), pharmacyContext(), 201);
        String dispenseId = dispense.get("id").asString();
        String dispenseLineId = dispense.at("/lines/0/id").asString();

        JsonNode delivery = postJson("/api/pharmacy/ward-deliveries", """
                {"deliveryNo":"WMR-DELIVERY","dispenseIds":["%s"]}
                """.formatted(dispenseId), pharmacyContext(), 201);
        String deliveryId = delivery.get("id").asString();
        String deliveryLineId = delivery.at("/lines/0/id").asString();
        String deliveryNo = delivery.get("deliveryNo").asString();
        assertEquals(true, deliveryNo.startsWith("WD"));
        postJson("/api/pharmacy/ward-deliveries/" + deliveryId + "/dispatch", """
                {"expectedRevision":0,"commandCode":"WMR-DISPATCH"}
                """, pharmacyContext(), 200);

        mockMvc.perform(get("/api/pharmacy/ward-medication-returns/returnable")
                        .with(wardContext()).queryParam("encounterId", encounterId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
        mockMvc.perform(post("/api/pharmacy/ward-medication-returns").with(wardContext())
                        .contentType(MediaType.APPLICATION_JSON).content(createBody(
                                encounterId, dispenseLineId, "WMR-CREATE-BEFORE-RECEIPT")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("WARD_MED_RETURN_DELIVERY_NOT_RECEIVED"));

        postJson("/api/pharmacy/ward-deliveries/" + deliveryId + "/receive", """
                {"expectedRevision":1,"commandCode":"WMR-FORWARD-RECEIVE",
                 "lines":[{"lineId":"%s","receivedQuantity":2}]}
                """.formatted(deliveryLineId), wardContext(), 200);
        postJson("/api/inpatient/order-tasks/" + firstTaskId + "/execute", """
                {"expectedRevision":0,"outcomeCode":"COMPLETED","commandCode":"WMR-EXECUTE-1"}
                """, rhnWorkContext(), 200);

        mockMvc.perform(get("/api/pharmacy/ward-medication-returns/returnable")
                        .with(wardContext()).queryParam("encounterId", encounterId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].issuedQuantity").value(2))
                .andExpect(jsonPath("$[0].consumedQuantity").value(1))
                .andExpect(jsonPath("$[0].returnableQuantity").value(1))
                // 发药操作没有展示编号：核对信息为病区签收的配送交接单号、发药时间和发药药房。
                .andExpect(jsonPath("$[0].deliveryNo").value(deliveryNo))
                .andExpect(jsonPath("$[0].dispensedAt").isNotEmpty())
                .andExpect(jsonPath("$[0].stockSiteName").isNotEmpty());

        mockMvc.perform(post("/api/pharmacy/ward-medication-returns").with(otherWardContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(createBody(encounterId, dispenseLineId, "WMR-CREATE-OTHER-WARD")))
                .andExpect(status().isForbidden());

        String createBody = createBody(encounterId, dispenseLineId, "WMR-CREATE");
        JsonNode request = postJson("/api/pharmacy/ward-medication-returns", createBody,
                wardContext(), 201);
        JsonNode createReplay = postJson("/api/pharmacy/ward-medication-returns", createBody,
                wardContext(), 201);
        assertEquals(request.get("id").asString(), createReplay.get("id").asString());
        String returnRequestId = request.get("id").asString();
        String returnRequestLineId = request.at("/lines/0/id").asString();
        assertEquals(deliveryNo, request.at("/lines/0/deliveryNo").asString());
        assertEquals(false, request.at("/lines/0/dispensedAt").asString().isBlank());
        assertEquals(false, request.at("/lines/0/stockSiteName").asString().isBlank());
        assertEquals(1, countId("select count(*) from RHN_SUP_WARD_MED_RETURN_REQ where ID_WARD_MED_RETURN_REQ = ?", returnRequestId));

        mockMvc.perform(get("/api/pharmacy/ward-medication-returns/returnable")
                        .with(wardContext()).queryParam("encounterId", encounterId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
        mockMvc.perform(post("/api/inpatient/order-tasks/{taskId}/execute", secondTaskId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"expectedRevision":0,"outcomeCode":"COMPLETED",
                                 "commandCode":"WMR-EXECUTE-RESERVED-RETURN"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INPATIENT_MEDICATION_DISPENSE_QUANTITY_INSUFFICIENT"));

        JsonNode stopped = postJson("/api/inpatient/orders/" + requestId + "/stop", """
                {"expectedRevision":3,"reason":"停止给药","commandCode":"WMR-STOP"}
                """, rhnWorkContext(), 200);
        assertEquals("RETURN_REQUIRED", stopped.at("/medicationClosure/status").asString());
        assertDecimal("0", stopped.at("/medicationClosure/returnableQuantity").decimalValue());
        assertEquals("RETURN_PENDING", stopped.at("/medicationClosure/action").asString());
        assertDecimal("1", stopped.at("/medicationClosure/batches/0/pendingReturnQuantity").decimalValue());
        assertEquals(deliveryNo, stopped.at("/medicationClosure/batches/0/deliveryNo").asString());

        String handoverBody = """
                {"expectedRevision":0,"commandCode":"WMR-HANDOVER","note":"护士与配送员当面交接"}
                """;
        JsonNode inTransit = postJson("/api/pharmacy/ward-medication-returns/" + returnRequestId + "/handover",
                handoverBody, wardContext(), 200);
        JsonNode handoverReplay = postJson("/api/pharmacy/ward-medication-returns/" + returnRequestId + "/handover",
                handoverBody, wardContext(), 200);
        assertEquals("IN_TRANSIT", inTransit.get("status").asString());
        assertEquals(1, handoverReplay.get("revision").asInt());
        mockMvc.perform(post("/api/pharmacy/ward-medication-returns/{id}/handover", returnRequestId)
                        .with(wardContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"expectedRevision":0,"commandCode":"WMR-HANDOVER-STALE"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("WARD_MED_RETURN_REVISION_CONFLICT"));

        String receiveBody = """
                {"expectedRevision":1,"commandCode":"WMR-PHARMACY-RECEIVE",
                 "processorPractitionerId":"%s","processorAssignmentId":"%s",
                 "note":"未用一粒验收后重新入库",
                 "lines":[{"returnRequestLineId":"%s","disposition":"RESTOCK"}]}
                """.formatted(PHARMACIST, PHARMACIST_ASSIGNMENT, returnRequestLineId);
        JsonNode received = postJson("/api/pharmacy/ward-medication-returns/" + returnRequestId + "/receive",
                receiveBody, pharmacyContext(), 200);
        int stockReturnCount = countText("select count(*) from RHN_SUP_STOCK_RETURN where CD_CMD like ?", "WARD-RETURN:%");
        int inventoryTransactionCount = countText(
                "select count(*) from RHN_SUP_INV_TXN where CD_REQ like ? or CD_REQ like 'WARD-RETURN:%'", "WMR%");
        int returnChargeCount = countId("select count(*) from RHN_BIL_CHARGE_ITEM where ID_CARE_REQ = ? "
                + "and SD_SRC_TYPE = 'MEDICATION_RETURN'", requestId);
        JsonNode receiveReplay = postJson("/api/pharmacy/ward-medication-returns/" + returnRequestId + "/receive",
                receiveBody, pharmacyContext(), 200);
        assertEquals("RECEIVED", received.get("status").asString());
        assertEquals(received.at("/lines/0/stockReturnId").asString(),
                receiveReplay.at("/lines/0/stockReturnId").asString());
        assertEquals(1, stockReturnCount);
        assertEquals(stockReturnCount,
                countText("select count(*) from RHN_SUP_STOCK_RETURN where CD_CMD like ?", "WARD-RETURN:%"));
        assertEquals(2, inventoryTransactionCount);
        assertEquals(inventoryTransactionCount,
                countText("select count(*) from RHN_SUP_INV_TXN where CD_REQ like ? or CD_REQ like 'WARD-RETURN:%'", "WMR%"));
        assertEquals(1, returnChargeCount);
        assertEquals(returnChargeCount, countId("select count(*) from RHN_BIL_CHARGE_ITEM where ID_CARE_REQ = ? "
                + "and SD_SRC_TYPE = 'MEDICATION_RETURN'", requestId));
        assertDecimal("1", jdbc.queryForObject("select QTY_ACPTD as quantity_accepted from RHN_SUP_STOCK_RETURN_LINE "
                + "where ID_STOCK_RETURN = ?", BigDecimal.class,
                received.at("/lines/0/stockReturnId").asLong()));
        assertEquals(1, countId("select count(*) from RHN_SUP_WARD_MED_RETURN_EVT where ID_WARD_MED_RETURN_REQ = ? "
                + "and SD_EVT_TYPE = 'RECEIVED'", returnRequestId));
        verifySettlement(episodeId, encounterId, requestId, dispenseId, received.at("/lines/0/returnDispenseId").asString());
    }

    private void verifySettlement(String episodeId, String encounterId, String requestId,
                                  String dispenseId, String returnDispenseId) throws Exception {
        var original = charge(requestId, "MEDICATION_DISPENSE", dispenseId);
        var reversal = charge(requestId, "MEDICATION_RETURN", returnDispenseId);
        assertEquals(original.id(), reversal.originalId());
        assertDecimal("2", original.quantity());
        assertDecimal("-1", reversal.quantity());
        assertEquals(1, original.price().signum());
        assertEquals(0, original.price().compareTo(reversal.price()));
        assertEquals(0, original.price().multiply(original.quantity()).compareTo(original.amount()));
        assertEquals(0, original.price().negate().compareTo(reversal.amount()));

        String episode = "/api/inpatient/episodes/" + episodeId;
        postJson(episode + "/billing/deposits", """
                {"paymentNo":"WMR-DEP-1","amount":10,"currencyCode":"CNY",
                 "paymentMethodCode":"CASH","description":"入院预交金"}
                """, rhnWorkContext(), 201);
        prepareSignedDischargeRecord("362387869790213", encounterId, "WMR");
        recordPrimaryDischargeDiagnosis(episodeId, 0, "J18.900", "肺炎", "WMR-DIAGNOSIS");
        postJson(episode + "/discharge", """
                {"expectedRevision":0,"dispositionCode":"HOME","commandCode":"WMR-DISCHARGE"}
                """, rhnWorkContext(), 200);
        String command = """
                {"invoiceNo":"WMR-SETTLE-1","currencyCode":"CNY","terminalCode":"WARD-CASHIER","commandCode":"WMR-FINAL"}
                """;
        String path = episode + "/billing/final-settlement";
        JsonNode settlement = postJson(path, command, rhnWorkContext(), 201);
        JsonNode replay = postJson(path, command, rhnWorkContext(), 201);
        assertEquals(true, replay.get("duplicate").asBoolean());
        assertEquals(settlement.get("settlementId"), replay.get("settlementId"));
        assertEquals(1, countId("select count(*) from RHN_BIL_STL_TENDER where ID_STL = ? "
                + "and SD_TENDER_TYPE = 'PREPAYMENT'", settlement.get("settlementId").asString()));
        BigDecimal net = original.amount().add(reversal.amount()).add(new BigDecimal("20"));
        assertEquals(0, net.compareTo(settlement.get("netAmount").decimalValue()));
        assertDecimal("10", settlement.get("prepaymentAmount").decimalValue());
        assertEquals(0, net.subtract(BigDecimal.TEN).compareTo(settlement.get("outstandingAmount").decimalValue()));
        assertDecimal("10", replay.at("/account/deposits/0/allocatedAmount").decimalValue());
        assertDecimal("0", replay.at("/account/deposits/0/availableAmount").decimalValue());
        assertEquals(0, net.compareTo(replay.at("/account/postedChargeAmount").decimalValue()));

        JsonNode daily = json(mockMvc.perform(get(episode + "/billing/daily-statement")
                        .param("businessDate", LocalDate.now(ORGANIZATION_ZONE).toString()).with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertEquals(0, net.compareTo(daily.get("postedAmount").decimalValue()));
        assertDecimal("0", daily.get("estimatedAmount").decimalValue());
        for (JsonNode lines : java.util.List.of(daily.get("lines"), replay.at("/account/costLines"))) {
            assertEquals(3, lines.size());
            assertDecimal("20", line(lines, "INPATIENT_BED_DAY").get("totalAmount").decimalValue());
            var debit = line(lines, "MEDICATION_DISPENSE");
            var credit = line(lines, "MEDICATION_RETURN");
            assertEquals(original.id(), debit.get("sourceId").asString());
            assertEquals(reversal.id(), credit.get("sourceId").asString());
            assertEquals(0, original.amount().compareTo(debit.get("totalAmount").decimalValue()));
            assertEquals(0, reversal.amount().compareTo(credit.get("totalAmount").decimalValue()));
            assertEquals(original.id(), credit.path("reversesChargeItemId").asString());
        }
    }

    private JsonNode line(JsonNode lines, String type) {
        return lines.valueStream().filter(row -> type.equals(row.get("sourceType").asString())).findFirst().orElseThrow();
    }

    private record Charge(String id, String originalId, BigDecimal quantity, BigDecimal price, BigDecimal amount) {}

    private Charge charge(String requestId, String type, String eventId) {
        return jdbc.queryForObject("""
                select ID_CHARGE_ITEM, ID_CHARGE_ITEM_RVRS, QTY_CHARGE, PRICE_UNIT, AMT_TOTAL
                from RHN_BIL_CHARGE_ITEM where ID_CARE_REQ = ? and SD_SRC_TYPE = ? and ID_SRC = ?
                """, (rs, row) -> new Charge(rs.getString(1), rs.getString(2), rs.getBigDecimal(3),
                rs.getBigDecimal(4), rs.getBigDecimal(5)), Long.valueOf(requestId), type, Long.valueOf(eventId));
    }

    private String createBody(String encounterId, String dispenseLineId, String commandCode) {
        return """
                {"encounterId":"%s","commandCode":"%s","note":"患者未使用，申请退回",
                 "lines":[{"originalDispenseLineId":"%s","quantity":1}]}
                """.formatted(encounterId, commandCode, dispenseLineId);
    }

    private RequestPostProcessor pharmacyContext() {
        return request -> {
            rhn().postProcessRequest(request);
            ((MockHttpServletRequest) request).addHeader("X-Organization-Id", ORGANIZATION);
            ((MockHttpServletRequest) request).addHeader("X-Department-Id", INPATIENT_PHARMACY_DEPARTMENT);
            return request;
        };
    }

    private RequestPostProcessor otherWardContext() {
        return request -> {
            rhn().postProcessRequest(request);
            ((MockHttpServletRequest) request).addHeader("X-Organization-Id", ORGANIZATION);
            ((MockHttpServletRequest) request).addHeader("X-Department-Id", DEPARTMENT);
            return request;
        };
    }

    private RequestPostProcessor wardContext() {
        return request -> {
            rhn().postProcessRequest(request);
            ((MockHttpServletRequest) request).addHeader("X-Organization-Id", ORGANIZATION);
            ((MockHttpServletRequest) request).addHeader("X-Department-Id", WARD_DEPARTMENT);
            return request;
        };
    }

    private JsonNode postJson(String path, String body, RequestPostProcessor context, int expectedStatus)
            throws Exception {
        String response = mockMvc.perform(post(path).with(context).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().is(expectedStatus)).andReturn().getResponse().getContentAsString();
        return json(response);
    }

    private static String revision(long value, String commandCode) {
        return "{\"expectedRevision\":" + value + ",\"commandCode\":\"" + commandCode + "\"}";
    }

    private static String medicationSign(long value, String commandCode) {
        return "{\"expectedRevision\":" + value + ",\"allergyReviewConfirmed\":true,\"commandCode\":\""
                + commandCode + "\"}";
    }

    private int countId(String sql, String value) {
        return jdbc.queryForObject(sql, Integer.class, Long.valueOf(value));
    }

    private int countText(String sql, String value) {
        return jdbc.queryForObject(sql, Integer.class, value);
    }

    private void assertDecimal(String expected, BigDecimal actual) {
        assertEquals(0, new BigDecimal(expected).compareTo(actual));
    }

    private static Instant atSupplyTime(LocalDate date, int hour) {
        return date.atTime(LocalTime.of(hour, 0)).atZone(ORGANIZATION_ZONE).toInstant();
    }
}
