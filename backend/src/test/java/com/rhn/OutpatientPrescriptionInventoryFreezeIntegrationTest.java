package com.rhn;

import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import tools.jackson.databind.JsonNode;

import java.time.Instant;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ResetDatabaseBeforeEachTestMethod
class OutpatientPrescriptionInventoryFreezeIntegrationTest extends RhnIntegrationTestSupport {

    @MockitoSpyBean com.rhn.platform.masterdata.api.CatalogLifecycleDirectory catalogDirectory;

    @Test
    void orderable_catalog_reports_missing_routing_instead_of_using_any_existing_pharmacy() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10).toUpperCase();
        String encounterId = createAndStartEncounter(createResident(suffix));
        createPharmacyWithStock(suffix, 2);
        jdbcTemplate.update("delete from RHN_SUP_DISP_ROUTE where ID_TNT=? and ID_ORG=?",
                Long.valueOf(TENANT), Long.valueOf(ORGANIZATION));
        mockMvc.perform(get("/api/encounters/{id}/orderable-medications", encounterId).with(rhnWorkContext()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DISPENSE_ROUTE_NOT_CONFIGURED"));
    }
    @Test
    void split_preview_and_batch_order_use_real_facts_and_reject_client_fallbacks() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10).toUpperCase();
        String residentId = createResident(suffix);
        String encounterId = createAndStartEncounter(residentId);
        recordNoKnownDrugAllergy(residentId, encounterId);
        saveClinicalRecord(encounterId);
        createPharmacyWithStock(suffix, 2);
        String input = """
                {"catalogItemId":"%s","packageId":"%s","quantity":1,"quantityUnit":"BOX",
                 "doseValue":5,"doseUnit":"mg","routeCode":"PO","frequencyCode":"QD",
                 "durationValue":7,"durationUnit":"DAY","allergyReviewConfirmed":true,
                 "stockSiteName":"默认药房","priceType":"SALE","pricingRequired":true,
                 "substitutionAllowed":false,"selfProvided":false}
                """.formatted(PRODUCT_ID, PACKAGE_ID);
        var preview = json(mockMvc.perform(post("/api/encounters/{id}/prescriptions/auto-split-preview", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("[" + input + "]"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].categoryCode").value("WESTERN"))
                .andExpect(jsonPath("$[0].routeGroupType").value("NON_INFUSION"))
                .andExpect(jsonPath("$[0].items[0].item.medicationId").value(MEDICATION_ID))
                .andExpect(jsonPath("$[0].items[0].item.routeExecutionType").value("NONE"))
                .andReturn().getResponse().getContentAsString()).get(0);
        org.junit.jupiter.api.Assertions.assertNotEquals("默认药房", preview.get("stockSiteName").asString());
        assertEquals(preview.get("stockSiteName").asString(), preview.get("items").get(0).get("item").get("stockSiteName").asString());
        String forged = input.replace("\"stockSiteName\":\"默认药房\"", "\"categoryCode\":\"HERBAL\"");
        mockMvc.perform(post("/api/encounters/{id}/prescriptions/batch-order", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"items\":[" + forged + "],\"autoSubmit\":false}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("SPLIT_CATEGORY_CHANGED"));
        mockMvc.perform(get("/api/encounters/{id}/prescriptions", encounterId).with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        // The batch endpoint independently resolves facts; it never consumes the client's fallback name.
        Mockito.clearInvocations(catalogDirectory);
        mockMvc.perform(post("/api/encounters/{id}/prescriptions/batch-order", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"items\":[" + input + "],\"autoSubmit\":false}"))
                .andExpect(status().isCreated()).andExpect(jsonPath("$[0].categoryCode").value("WESTERN"))
                .andExpect(jsonPath("$[0].medicationRequests[0].medicationId").value(MEDICATION_ID));
        // 目录快照由批量解析一次装载，分方与正式开立两处复用，不再逐项重复解析。
        Mockito.verify(catalogDirectory).resolveAll(Mockito.eq(Long.valueOf(TENANT)),
                Mockito.eq(Long.valueOf(ORGANIZATION)), Mockito.eq("SALE"),
                Mockito.argThat((java.util.Map<Long, Long> ids) -> ids.containsKey(Long.valueOf(PRODUCT_ID))),
                Mockito.any());
        Mockito.verify(catalogDirectory, Mockito.never()).resolve(Mockito.any(), Mockito.eq(Long.valueOf(PRODUCT_ID)),
                Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any());
        // Once routing disappears, neither preview nor opening may select another existing pharmacy.
        jdbcTemplate.update("delete from RHN_SUP_DISP_ROUTE where ID_TNT=? and ID_ORG=?", Long.valueOf(TENANT), Long.valueOf(ORGANIZATION));
        mockMvc.perform(post("/api/encounters/{id}/prescriptions/auto-split-preview", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("[" + input + "]"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("DISPENSE_PHARMACY_NOT_FOUND"));
        mockMvc.perform(post("/api/encounters/{id}/prescriptions/batch-order", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"items\":[" + input + "],\"autoSubmit\":false}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("DISPENSE_PHARMACY_NOT_FOUND"));
        mockMvc.perform(get("/api/encounters/{id}/prescriptions", encounterId).with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1));
    }

    @Test
    void atomic_order_save_rolls_back_all_lines_and_replays_committed_receipt_without_duplicates() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        String resident = createResident(suffix), encounter = createAndStartEncounter(resident);
        recordNoKnownDrugAllergy(resident, encounter); saveClinicalRecord(encounter); createPharmacyWithStock(suffix, 2);
        String medication = """
                {"catalogItemId":"%s","packageId":"%s","quantity":1,"quantityUnit":"BOX",
                 "doseValue":5,"doseUnit":"mg","routeCode":"PO","frequencyCode":"QD",
                 "durationValue":7,"durationUnit":"DAY","allergyReviewConfirmed":true,
                 "substitutionAllowed":false,"selfProvided":false,"priceType":"SALE","pricingRequired":true}
                """.formatted(PRODUCT_ID, PACKAGE_ID);
        for (String invalid : java.util.List.of(
                "{\"commandCode\":\"INVALID\",\"medicationItems\":[],\"serviceItems\":[]}",
                "{\"commandCode\":\"INVALID\",\"medicationItems\":[null],\"serviceItems\":[]}",
                "{\"commandCode\":\"INVALID\",\"medicationItems\":[],\"serviceItems\":[null]}")) {
            mockMvc.perform(post("/api/encounters/{id}/order-drafts", encounter).with(rhnWorkContext())
                    .contentType(MediaType.APPLICATION_JSON).content(invalid)).andExpect(status().isBadRequest());
        }
        String command = "ORDERS-" + suffix;
        String serviceId = createOrderSaveService(suffix);
        String service = "{\"catalogItemId\":\"%s\",\"quantity\":1,\"priceType\":\"SALE\",\"pricingRequired\":true}".formatted(serviceId);
        int chargesBefore = jdbcTemplate.queryForObject("select count(*) from RHN_BIL_CHARGE_ITEM where ID_ENC=?", Integer.class, Long.valueOf(encounter));
        String eventCountSql = "select count(*) from RHN_INT_OUTBOX_EVT where ID_TNT=? and SD_EVT_TYPE in ('PRESCRIPTION_DRAFT_CREATED','MEDICATION_REQUEST_DRAFTED','SERVICE_REQUEST_AUTHORED')";
        int eventsBefore = jdbcTemplate.queryForObject(eventCountSql, Integer.class, Long.valueOf(TENANT));
        String broken = "{\"commandCode\":\"%s\",\"medicationItems\":[%s],\"serviceItems\":[%s,{\"catalogItemId\":1,\"quantity\":1}]}"
                .formatted(command, medication, service);
        mockMvc.perform(post("/api/encounters/{id}/order-drafts", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content(broken)).andExpect(status().isNotFound());
        for (String path : java.util.List.of("prescriptions", "medication-requests", "service-requests")) {
            mockMvc.perform(get("/api/encounters/{id}/" + path, encounter).with(rhnWorkContext()))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        }
        assertEquals(chargesBefore, jdbcTemplate.queryForObject("select count(*) from RHN_BIL_CHARGE_ITEM where ID_ENC=?", Integer.class, Long.valueOf(encounter)));
        assertEquals(eventsBefore, jdbcTemplate.queryForObject(eventCountSql, Integer.class, Long.valueOf(TENANT)));
        String body = "{\"commandCode\":\"%s\",\"medicationItems\":[%s],\"serviceItems\":[%s]}".formatted(command, medication, service);
        String first = mockMvc.perform(post("/api/encounters/{id}/order-drafts", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.commandCode").value(command))
                .andExpect(jsonPath("$.prescriptions.length()").value(1)).andExpect(jsonPath("$.services.length()").value(1))
                .andExpect(jsonPath("$.prescriptions[0].status").value("DRAFT"))
                .andExpect(jsonPath("$.services[0].status").value("DRAFT"))
                .andExpect(jsonPath("$.services[0].documentId").isNotEmpty())
                .andExpect(jsonPath("$.services[0].documentNo").isNotEmpty())
                .andReturn().getResponse().getContentAsString();
        String replay = mockMvc.perform(post("/api/encounters/{id}/order-drafts", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertEquals(json(first), json(replay));
        // 诊疗项目保存为草稿：不记账、不发布开立事件。
        assertEquals(chargesBefore, jdbcTemplate.queryForObject("select count(*) from RHN_BIL_CHARGE_ITEM where ID_ENC=?", Integer.class, Long.valueOf(encounter)));
        assertEquals(eventsBefore + 2, jdbcTemplate.queryForObject(eventCountSql, Integer.class, Long.valueOf(TENANT)));
        mockMvc.perform(post("/api/encounters/{id}/order-drafts", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content(body.replace("\"quantity\":1", "\"quantity\":2")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_KEY_REUSED"));
        String otherEncounter = createAndStartEncounter(createResident(suffix + "9"));
        mockMvc.perform(post("/api/encounters/{id}/order-drafts", otherEncounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isConflict());
        mockMvc.perform(post("/api/encounters/{id}/order-drafts", encounter).with(rhnWorkContext())
                        .with(request -> { request.removeHeader("X-Tenant-Id"); request.addHeader("X-Tenant-Id", "1"); return request; }).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().is4xxClientError());
        for (String path : java.util.List.of("prescriptions", "medication-requests", "service-requests")) {
            mockMvc.perform(get("/api/encounters/{id}/" + path, encounter).with(rhnWorkContext()))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1));
        }
    }

    @Test
    void one_submission_command_checks_the_reviewed_draft_set_defaults_diagnosis_and_submits_all() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        String resident = createResident(suffix), encounter = createAndStartEncounter(resident);
        recordNoKnownDrugAllergy(resident, encounter); saveClinicalRecord(encounter); createPharmacyWithStock(suffix, 2);
        mockMvc.perform(get("/api/encounters/{id}/ordering-policy", encounter).with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.reviewMode").value("STANDARD"))
                .andExpect(jsonPath("$.mergeWesternAndPatent").value(false))
                .andExpect(jsonPath("$.separateInfusion").value(true))
                .andExpect(jsonPath("$.maxItemsPerPrescription").value(5));
        String medication = """
                {"catalogItemId":"%s","packageId":"%s","quantity":1,"quantityUnit":"BOX",
                 "doseValue":5,"doseUnit":"mg","routeCode":"PO","frequencyCode":"QD",
                 "durationValue":7,"durationUnit":"DAY","allergyReviewConfirmed":true,
                 "substitutionAllowed":false,"selfProvided":false,"priceType":"SALE","pricingRequired":true}
                """.formatted(PRODUCT_ID, PACKAGE_ID);
        var receipt = json(mockMvc.perform(post("/api/encounters/{id}/order-drafts", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"SUBMIT-%s\",\"medicationItems\":[%s],\"serviceItems\":[]}".formatted(suffix, medication)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        String prescriptionId = receipt.path("prescriptions").get(0).path("id").asString();
        long revision = receipt.path("prescriptions").get(0).path("revision").asLong();

        mockMvc.perform(post("/api/encounters/{id}/order-submissions", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"prescriptions\":[],\"serviceDocuments\":[]}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("ORDER_SUBMISSION_EMPTY"));
        String stale = "{\"prescriptions\":[{\"id\":\"%s\",\"expectedRevision\":%d}],\"serviceDocuments\":[]}"
                .formatted(prescriptionId, revision + 7);
        mockMvc.perform(post("/api/encounters/{id}/order-submissions", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content(stale))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PRESCRIPTION_REVISION_CONFLICT"));

        String body = "{\"prescriptions\":[{\"id\":\"%s\",\"expectedRevision\":%d}],\"serviceDocuments\":[]}"
                .formatted(prescriptionId, revision);
        var result = json(mockMvc.perform(post("/api/encounters/{id}/order-submissions", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        if ("REVIEW_REQUIRED".equals(result.path("status").asString())) {
            // 合理用药提示须带回本次审查键才会写入；未确认前处方仍是草稿。
            mockMvc.perform(get("/api/encounters/{id}/prescriptions", encounter).with(rhnWorkContext()))
                    .andExpect(jsonPath("$[0].status").value("DRAFT"));
            String acknowledged = body.replace("\"serviceDocuments\":[]",
                    "\"serviceDocuments\":[],\"acknowledgedReviewKey\":\"" + result.path("reviewKey").asString() + "\"");
            result = json(mockMvc.perform(post("/api/encounters/{id}/order-submissions", encounter).with(rhnWorkContext())
                            .contentType(MediaType.APPLICATION_JSON).content(acknowledged))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        }
        assertEquals("SUBMITTED", result.path("status").asString());
        assertEquals("ACTIVE", result.path("prescriptions").get(0).path("status").asString());
        var diagnosis = result.path("prescriptions").get(0).path("documentInfo").path("diagnoses").get(0);
        assertEquals("I10", diagnosis.path("code").asString());
        assertEquals(true, diagnosis.path("primary").asBoolean());
        // 已提交的处方不再是待开立草稿，重放同一命令不会重复提交。
        mockMvc.perform(post("/api/encounters/{id}/order-submissions", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ORDER_SUBMISSION_DRAFTS_CHANGED"));

        // 签署后未划价：整张处方取消签署退回未签署，药品原地改量，再次签署仍是同一张处方、同一条药品，收费只有一条。
        var signed = result.path("prescriptions").get(0);
        String requestId = signed.path("medicationRequests").get(0).path("id").asString();
        assertEquals(1, medicationChargeCount(requestId));
        var withdrawn = json(mockMvc.perform(post("/api/encounters/{id}/prescriptions/{prescriptionId}/withdraw-signature",
                        encounter, prescriptionId).with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedRevision\":%d}".formatted(signed.path("revision").asLong())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("DRAFT"))
                .andExpect(jsonPath("$.medicationRequests[0].status").value("DRAFT"))
                .andReturn().getResponse().getContentAsString());
        assertEquals(0, medicationChargeCount(requestId));
        String revised = medication.replace("\"quantity\":1", "\"quantity\":2");
        var revisedReceipt = json(mockMvc.perform(post("/api/encounters/{id}/order-drafts", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"REVISE-%s\",\"medicationItems\":[],\"serviceItems\":[],\"revisedOrders\":[{\"kind\":\"MEDICATION\",\"id\":\"%s\",\"expectedRevision\":%d,\"medication\":%s}]}"
                                .formatted(suffix, requestId, withdrawn.path("medicationRequests").get(0).path("revision").asLong(), revised)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertEquals(requestId, revisedReceipt.path("revisedMedications").get(0).path("id").asString());
        assertEquals(0, revisedReceipt.path("revisedMedications").get(0).path("quantity").decimalValue().compareTo(java.math.BigDecimal.TWO));
        long draftRevision = json(mockMvc.perform(get("/api/encounters/{id}/prescriptions", encounter).with(rhnWorkContext()))
                .andReturn().getResponse().getContentAsString()).get(0).path("revision").asLong();
        String resubmit = "{\"prescriptions\":[{\"id\":\"%s\",\"expectedRevision\":%d}],\"serviceDocuments\":[]}"
                .formatted(prescriptionId, draftRevision);
        var again = json(mockMvc.perform(post("/api/encounters/{id}/order-submissions", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content(resubmit))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        if ("REVIEW_REQUIRED".equals(again.path("status").asString())) {
            again = json(mockMvc.perform(post("/api/encounters/{id}/order-submissions", encounter).with(rhnWorkContext())
                            .contentType(MediaType.APPLICATION_JSON).content(resubmit.replace("\"serviceDocuments\":[]",
                                    "\"serviceDocuments\":[],\"acknowledgedReviewKey\":\"" + again.path("reviewKey").asString() + "\"")))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        }
        assertEquals("ACTIVE", again.path("prescriptions").get(0).path("status").asString());
        assertEquals(1, medicationChargeCount(requestId));
        assertEquals(0, jdbcTemplate.queryForObject("select count(*) from RHN_BIL_CHARGE_ITEM where ID_SRC = ? and SD_SRC_TYPE = 'MEDICATION_REQUEST_REVERSAL'",
                Integer.class, Long.valueOf(requestId)));

        // 已划价未付款：医嘱仍可修改，取消签署时提示先取消结算单；取消后收费回到待结算，再取消签署即删除收费。
        var statement = json(mockMvc.perform(get("/api/billing/encounters/{id}/statement", encounter).with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        String accountId = statement.path("accountId").asString();
        mockMvc.perform(post("/api/billing/accounts/{accountId}/invoices", accountId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"invoiceNo\":\"INV-CANCEL-%s\",\"terminalScene\":\"DOCTOR_STATION\"}".formatted(suffix)))
                .andExpect(status().isCreated());
        var priced = json(mockMvc.perform(get("/api/billing/encounters/{id}/statement", encounter).with(rhnWorkContext()))
                .andReturn().getResponse().getContentAsString());
        java.math.BigDecimal pricedUninvoiced = priced.path("uninvoicedAmount").decimalValue();
        JsonNode pricedSettlement = null;
        for (JsonNode value : priced.path("settlements")) {
            if ("PRICED".equals(value.path("status").asString()) && "OUTPATIENT".equals(value.path("settlementScene").asString())) {
                pricedSettlement = value;
            }
        }
        org.junit.jupiter.api.Assertions.assertNotNull(pricedSettlement);
        var activePrescription = json(mockMvc.perform(get("/api/encounters/{id}/prescriptions", encounter).with(rhnWorkContext()))
                .andReturn().getResponse().getContentAsString()).get(0);
        assertEquals(true, activePrescription.path("medicationRequests").get(0).path("editBlockedReason").isNull());
        String withdrawBody = "{\"expectedRevision\":%d}".formatted(activePrescription.path("revision").asLong());
        mockMvc.perform(post("/api/encounters/{id}/prescriptions/{prescriptionId}/withdraw-signature", encounter, prescriptionId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(withdrawBody))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ORDER_SETTLEMENT_UNPAID"));
        mockMvc.perform(post("/api/billing/settlements/{id}/cancel", pricedSettlement.path("id").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\" \"}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/billing/encounters/{id}/unpaid-settlements/cancel", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"医生修改医嘱\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].settlementId").value(pricedSettlement.path("id").asString()));
        var cancelled = json(mockMvc.perform(get("/api/billing/encounters/{id}/statement", encounter).with(rhnWorkContext()))
                .andReturn().getResponse().getContentAsString());
        assertEquals(0, cancelled.path("uninvoicedAmount").decimalValue()
                .compareTo(pricedUninvoiced.add(pricedSettlement.path("grossAmount").decimalValue())));
        for (JsonNode value : cancelled.path("settlements")) {
            org.junit.jupiter.api.Assertions.assertNotEquals(pricedSettlement.path("id").asString(), value.path("id").asString());
        }
        assertEquals(1, jdbcTemplate.queryForObject("select count(*) from RHN_INT_OUTBOX_EVT where ID_TNT=? and SD_EVT_TYPE='BILLING_SETTLEMENT_CANCELLED'",
                Integer.class, Long.valueOf(TENANT)));
        mockMvc.perform(post("/api/billing/settlements/{id}/cancel", pricedSettlement.path("id").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"重复取消\"}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(post("/api/encounters/{id}/prescriptions/{prescriptionId}/withdraw-signature", encounter, prescriptionId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(withdrawBody))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("DRAFT"));
        assertEquals(0, medicationChargeCount(requestId));
    }

    private int medicationChargeCount(String requestId) {
        return jdbcTemplate.queryForObject("select count(*) from RHN_BIL_CHARGE_ITEM where ID_SRC = ? and SD_SRC_TYPE = 'MEDICATION_REQUEST'",
                Integer.class, Long.valueOf(requestId));
    }

    @Test
    void batch_saved_services_are_drafts_grouped_by_department_and_charged_only_when_submitted() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        String resident = createResident(suffix), encounter = createAndStartEncounter(resident);
        saveClinicalRecord(encounter);
        String first = createOrderSaveService(suffix + "A"), second = createOrderSaveService(suffix + "B");
        String items = "{\"catalogItemId\":\"%s\",\"quantity\":1,\"priceType\":\"SALE\",\"pricingRequired\":true},"
                .formatted(first) + "{\"catalogItemId\":\"%s\",\"quantity\":2,\"priceType\":\"SALE\",\"pricingRequired\":true}"
                .formatted(second);
        mockMvc.perform(post("/api/encounters/{id}/service-requests/document-preview", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("[" + items + "]"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].groupingRule").value("BY_DEPT"))
                .andExpect(jsonPath("$[0].itemIndexes.length()").value(2));
        mockMvc.perform(get("/api/encounters/{id}/service-requests", encounter).with(rhnWorkContext()))
                .andExpect(jsonPath("$.length()").value(0));
        var receipt = json(mockMvc.perform(post("/api/encounters/{id}/order-drafts", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"DOC-%s\",\"medicationItems\":[],\"serviceItems\":[%s]}".formatted(suffix, items)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        var services = receipt.path("services");
        assertEquals(2, services.size());
        assertEquals(services.get(0).path("documentId").asString(), services.get(1).path("documentId").asString());
        org.junit.jupiter.api.Assertions.assertNotEquals(services.get(0).path("requestNo").asString(),
                services.get(0).path("documentNo").asString());
        // 草稿不对收费和执行科室可见；一次开立命令激活后才记账。
        for (var service : services) {
            assertEquals("DRAFT", service.path("status").asString());
            assertEquals(0, chargeCount(service.path("id").asString()));
        }
        String entries = "{\"id\":\"%s\",\"expectedRevision\":%d},{\"id\":\"%s\",\"expectedRevision\":%d}".formatted(
                services.get(0).path("id").asString(), services.get(0).path("revision").asLong(),
                services.get(1).path("id").asString(), services.get(1).path("revision").asLong());
        mockMvc.perform(post("/api/encounters/{id}/order-submissions", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prescriptions\":[],\"serviceDocuments\":[%s]}".formatted(entries.substring(0, entries.indexOf("},") + 1))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ORDER_SUBMISSION_DRAFTS_CHANGED"));
        assertEquals(0, chargeCount(services.get(0).path("id").asString()));
        mockMvc.perform(post("/api/encounters/{id}/order-submissions", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prescriptions\":[],\"serviceDocuments\":[%s]}".formatted(entries)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("SUBMITTED"))
                .andExpect(jsonPath("$.services.length()").value(2))
                .andExpect(jsonPath("$.services[0].status").value("ACTIVE"))
                .andExpect(jsonPath("$.services[1].status").value("ACTIVE"));
        for (var service : services) assertEquals(1, chargeCount(service.path("id").asString()));

        // 已签署未划价的申请：取消签署退回未签署、作废记账，原地修改后重新签署只有一条收费，不留撤销记录。
        String original = services.get(0).path("id").asString();
        mockMvc.perform(get("/api/encounters/{id}/service-requests", encounter).with(rhnWorkContext()))
                .andExpect(jsonPath("$[0].editBlockedReason").doesNotExist());
        String revision = "{\"commandCode\":\"%s\",\"medicationItems\":[],\"serviceItems\":[],\"revisedOrders\":[{\"kind\":\"SERVICE\",\"id\":\"%s\",\"expectedRevision\":%d,\"service\":{\"catalogItemId\":\"%s\",\"quantity\":3,\"clinicalDescription\":\"加做\"}}]}";
        mockMvc.perform(post("/api/encounters/{id}/order-drafts", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(revision.formatted("EDIT-STALE-" + suffix, original, 0, first)))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ORDER_REVISION_CONFLICT"));
        assertEquals(1, chargeCount(original));
        long activeRevision = json(mockMvc.perform(get("/api/encounters/{id}/service-requests", encounter).with(rhnWorkContext()))
                .andReturn().getResponse().getContentAsString()).valueStream()
                .filter(value -> value.path("id").asString().equals(original)).findFirst().orElseThrow().path("revision").asLong();
        var revised = json(mockMvc.perform(post("/api/encounters/{id}/order-drafts", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(revision.formatted("EDIT-" + suffix, original, activeRevision, first)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("revisedServices").get(0);
        assertEquals(original, revised.path("id").asString());
        assertEquals("DRAFT", revised.path("status").asString());
        assertEquals(0, revised.path("quantity").decimalValue().compareTo(java.math.BigDecimal.valueOf(3)));
        assertEquals("加做", revised.path("clinicalDescription").asString());
        assertEquals(0, chargeCount(original));
        assertEquals(0, jdbcTemplate.queryForObject("select count(*) from RHN_BIL_CHARGE_ITEM where ID_SRC = ? and SD_SRC_TYPE = 'SERVICE_REQUEST_REVERSAL'",
                Integer.class, Long.valueOf(original)));
        mockMvc.perform(post("/api/encounters/{id}/order-submissions", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prescriptions\":[],\"serviceDocuments\":[{\"id\":\"%s\",\"expectedRevision\":%d}]}"
                                .formatted(original, revised.path("revision").asLong())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.services[0].status").value("ACTIVE"));
        assertEquals(1, chargeCount(original));
        assertEquals(0, jdbcTemplate.queryForObject("select AMT_TOTAL - 3 * PRICE_UNIT from RHN_BIL_CHARGE_ITEM where ID_SRC = ? and SD_SRC_TYPE = 'SERVICE_REQUEST'",
                java.math.BigDecimal.class, Long.valueOf(original)).signum());

        // 签署模式的取消签署：单独命令退回未签署，记账作废。
        long signedRevision = json(mockMvc.perform(get("/api/encounters/{id}/service-requests", encounter).with(rhnWorkContext()))
                .andReturn().getResponse().getContentAsString()).valueStream()
                .filter(value -> value.path("id").asString().equals(original)).findFirst().orElseThrow().path("revision").asLong();
        mockMvc.perform(post("/api/encounters/{id}/service-requests/{requestId}/withdraw-signature", encounter, original)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedRevision\":%d}".formatted(signedRevision)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("DRAFT"));
        assertEquals(0, chargeCount(original));

        // 草稿撤销不冲销、不产生收费记录。
        var draft = json(mockMvc.perform(post("/api/encounters/{id}/order-drafts", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"DOC2-%s\",\"medicationItems\":[],\"serviceItems\":[{\"catalogItemId\":\"%s\",\"quantity\":1,\"priceType\":\"SALE\",\"pricingRequired\":true}]}"
                                .formatted(suffix, first)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("services").get(0);
        mockMvc.perform(post("/api/encounters/{id}/service-requests/{requestId}/cancel", encounter, draft.path("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedRevision\":%d,\"reason\":\"删除草稿\"}".formatted(draft.path("revision").asLong())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CANCELLED"));
        assertEquals(0, chargeCount(draft.path("id").asString()));

        // 单条开立接口不归单，仍按一项一单展示。
        mockMvc.perform(post("/api/encounters/{id}/service-requests", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"catalogItemId\":\"%s\",\"quantity\":1,\"priceType\":\"SALE\",\"pricingRequired\":true}".formatted(first)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.documentId").doesNotExist());
    }

    private int chargeCount(String requestId) {
        return jdbcTemplate.queryForObject("select count(*) from RHN_BIL_CHARGE_ITEM where ID_SRC = ? and SD_SRC_TYPE = 'SERVICE_REQUEST'",
                Integer.class, Long.valueOf(requestId));
    }

    private String createOrderSaveService(String suffix) throws Exception {
        String id = json(mockMvc.perform(post("/api/platform/master-data/services").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"code":"ORDER-SAVE-%s","name":"整批保存验证项目","unitCode":"次",
                                 "orderable":true,"chargeable":true,"sdStatus":"ACTIVE","validFrom":"2026-01-01",
                                 "sdServiceType":"TREATMENT","sdUsageType":"OUTPATIENT","medicalTechnology":false,
                                 "combinationItem":false,"singleOrder":true,"pregnancyAlert":false}
                                """.formatted(suffix)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asString();
        mockMvc.perform(post("/api/platform/master-data/catalog-lifecycle/catalog-items/{id}/adoptions", id)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"organizationId":"%s","localCode":"ORDER-SAVE-%s","localName":"整批保存项目",
                                 "orderable":true,"executable":true,"chargeable":true,"purchasable":false,"stocked":false,
                                 "dispensable":false,"returnable":false,"status":"ACTIVE","validFrom":"2026-01-01"}
                                """.formatted(ORGANIZATION, suffix))).andExpect(status().isCreated());
        mockMvc.perform(post("/api/platform/master-data/catalog-lifecycle/catalog-items/{id}/prices", id)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"organizationId":"%s","priceType":"SALE","price":12.50,"currencyCode":"CNY",
                                 "priceDocumentCode":"ORDER-SAVE-%s","priceReason":"验证","validFrom":"2026-01-01","status":"ACTIVE"}
                                """.formatted(ORGANIZATION, suffix))).andExpect(status().isCreated());
        return id;
    }

    private static final String MEDICATION_ID = "362387869795203";
    private static final String PRODUCT_ID = "362387869795113";
    private static final String PACKAGE_ID = "362387869795403";

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    void orderable_medications_filters_by_stock_and_prescription_freezes_and_releases_inventory() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10).toUpperCase();
        String residentId = createResident(suffix);
        String encounterId = createAndStartEncounter(residentId);
        recordNoKnownDrugAllergy(residentId, encounterId);
        saveClinicalRecord(encounterId);

        // 1. Setup pharmacy with stock and outpatient dispense route (2 boxes)
        PharmacyFixture pharmacy = createPharmacyWithStock(suffix, 2);

        // 2. Query orderable-medications for this encounter
        mockMvc.perform(get("/api/encounters/{id}/orderable-medications", encounterId)
                        .with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.id == '%s')]".formatted(MEDICATION_ID)).exists())
                .andExpect(jsonPath("$[?(@.id == '%s')].stockSiteName".formatted(MEDICATION_ID)).isNotEmpty())
                .andExpect(jsonPath("$[?(@.id == '%s')].availablePackageQuantity".formatted(MEDICATION_ID)).value(2));

        // 3. Create prescription draft
        JsonNode prescription = json(mockMvc.perform(post("/api/encounters/{encounterId}/prescriptions", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "categoryCode":"WESTERN"
                                }
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("DRAFT"))
                .andReturn().getResponse().getContentAsString());

        String prescriptionId = prescription.get("id").asString();

        // 4. Create medication request associated with prescription (1 box <= 2 available)
        JsonNode medicationRequest = json(mockMvc.perform(post(
                                "/api/encounters/{encounterId}/medication-requests", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "prescriptionId":"%s",
                                  "medicationId":"%s",
                                  "catalogItemId":"%s","packageId":"%s","quantity":1,
                                  "quantityUnit":"BOX","substitutionAllowed":false,"selfProvided":false,
                                  "doseValue":5,"doseUnit":"mg","routeCode":"PO","frequencyCode":"QD",
                                  "durationValue":14,"durationUnit":"DAY",
                                  "medicationInstruction":"口服，每日一次",
                                  "allergyReviewConfirmed":true,
                                  "priceType":"SALE","pricingRequired":true,
                                  "performerOrganizationId":"%s","performerDepartmentId":"%s",
                                  "reason":"高血压门诊治疗"
                                }
                                """.formatted(prescriptionId, MEDICATION_ID, PRODUCT_ID, PACKAGE_ID, ORGANIZATION, DEPARTMENT)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("DRAFT"))
                .andReturn().getResponse().getContentAsString());

        // 5. Submit prescription -> triggers inventory freeze (order reservation)
        String pharmacyId = medicationRequest.path("stockSiteId").asString();
        org.junit.jupiter.api.Assertions.assertFalse(pharmacyId.isBlank());
        assertEquals("ROUTING", medicationRequest.path("stockSiteSource").asString());
        mockMvc.perform(post("/api/encounters/{encounterId}/prescriptions/{id}/submit", encounterId, prescriptionId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"expectedRevision":0,"reason":"医生提交开立"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ACTIVE"))
                .andExpect(jsonPath("$.medicationRequests[0].stockSiteId").value(pharmacyId))
                .andExpect(jsonPath("$.medicationRequests[0].stockSiteSource").value("RESERVATION"));

        // Opened orders retain the reserved destination even after routing is removed.
        jdbcTemplate.update("delete from RHN_SUP_DISP_ROUTE where ID_TNT=? and ID_ORG=?",Long.valueOf(TENANT),Long.valueOf(ORGANIZATION));
        mockMvc.perform(get("/api/encounters/{id}/medication-requests",encounterId).with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].stockSiteId").value(pharmacyId))
                .andExpect(jsonPath("$[0].stockSiteName").isNotEmpty())
                .andExpect(jsonPath("$[0].stockSiteSource").value("RESERVATION"));

        // Verify active freeze in database
        int activeFreezes = jdbcTemplate.queryForObject(
                "select count(*) from RHN_SUP_RX_INV_FREEZE where ID_RX=? and SD_STATUS='ACTIVE'",
                Integer.class, Long.valueOf(prescriptionId));
        assertEquals(1, activeFreezes);

        // Missing AVAILABLE balance must roll back cancellation and retain active freeze facts.
        jdbcTemplate.update("update RHN_SUP_INV_BAL set SD_STOCK_STATUS='QUARANTINE' where ID_STOCK_ITEM=?",
                Long.valueOf(pharmacy.stockItemId()));
        mockMvc.perform(post("/api/encounters/{encounterId}/prescriptions/{id}/cancel", encounterId, prescriptionId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"expectedRevision":1,"reason":"验证余额缺失不能伪装释放成功"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PRESCRIPTION_FREEZE_BALANCE_MISSING"));
        assertEquals(1, jdbcTemplate.queryForObject(
                "select count(*) from RHN_SUP_RX_INV_FREEZE where ID_RX=? and SD_STATUS='ACTIVE'",
                Integer.class, Long.valueOf(prescriptionId)));
        jdbcTemplate.update("update RHN_SUP_INV_BAL set SD_STOCK_STATUS='AVAILABLE' where ID_STOCK_ITEM=?",
                Long.valueOf(pharmacy.stockItemId()));

        // 6. Cancel prescription -> releases frozen inventory
        mockMvc.perform(post("/api/encounters/{encounterId}/prescriptions/{id}/cancel", encounterId, prescriptionId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"expectedRevision":1,"reason":"测试取消释放库存"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CANCELLED"));

        // Verify freeze status transitioned to RELEASED
        int releasedFreezes = jdbcTemplate.queryForObject(
                "select count(*) from RHN_SUP_RX_INV_FREEZE where ID_RX=? and SD_STATUS='RELEASED'",
                Integer.class, Long.valueOf(prescriptionId));
        assertEquals(1, releasedFreezes);
    }

    @Test
    void prescription_submission_blocks_when_quantity_exceeds_available_stock() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10).toUpperCase();
        String residentId = createResident(suffix);
        String encounterId = createAndStartEncounter(residentId);
        recordNoKnownDrugAllergy(residentId, encounterId);
        saveClinicalRecord(encounterId);

        // Setup pharmacy with 1 box only
        createPharmacyWithStock(suffix, 1);

        // Create prescription draft
        JsonNode prescription = json(mockMvc.perform(post("/api/encounters/{encounterId}/prescriptions", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "categoryCode":"WESTERN"
                                }
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("DRAFT"))
                .andReturn().getResponse().getContentAsString());

        String prescriptionId = prescription.get("id").asString();

        // Request 10 boxes (exceeds available 1 box)
        mockMvc.perform(post("/api/encounters/{encounterId}/medication-requests", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "prescriptionId":"%s",
                                  "medicationId":"%s",
                                  "catalogItemId":"%s","packageId":"%s","quantity":10,
                                  "quantityUnit":"BOX","substitutionAllowed":false,"selfProvided":false,
                                  "doseValue":5,"doseUnit":"mg","routeCode":"PO","frequencyCode":"QD",
                                  "durationValue":14,"durationUnit":"DAY",
                                  "medicationInstruction":"口服，每日一次",
                                  "allergyReviewConfirmed":true,
                                  "priceType":"SALE","pricingRequired":true,
                                  "performerOrganizationId":"%s","performerDepartmentId":"%s",
                                  "reason":"高血压门诊治疗"
                                }
                                """.formatted(prescriptionId, MEDICATION_ID, PRODUCT_ID, PACKAGE_ID, ORGANIZATION, DEPARTMENT)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("DRAFT"));

        // Submit prescription -> should be blocked by insufficient inventory (409 Conflict)
        mockMvc.perform(post("/api/encounters/{encounterId}/prescriptions/{id}/submit", encounterId, prescriptionId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"expectedRevision":0,"reason":"医生提交开立"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVENTORY_INSUFFICIENT"));
    }

    private String createResident(String suffix) throws Exception {
        String digits = suffix.replaceAll("[^0-9]", "");
        if (digits.length() < 4) digits = (digits + "0000").substring(0, 4);
        String response = mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "fullName":"门诊库存测试患者",
                                  "identifiers":[{"system":"9","value":"33010219880618%s","useType":"SECONDARY"}],
                                  "gender":"1","birthDate":"1988-06-18"
                                }
                                """.formatted(digits)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return json(response).get("id").asString();
    }

    private String createAndStartEncounter(String residentId) throws Exception {
        String response = mockMvc.perform(post("/api/encounters").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s"
                                }
                                """.formatted(residentId, ORGANIZATION, DEPARTMENT)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String encounterId = json(response).get("id").asString();
        mockMvc.perform(verifiedEncounterStart(encounterId)).andExpect(status().isOk());
        return encounterId;
    }

    // ---- 需求 8：未签署 / 简单模式未结算医嘱物理删除 ----

    private static final String ORDER_REVIEW_MODE_DEFINITION = "362387869796210";

    private String medicationInput() {
        return """
                {"catalogItemId":"%s","packageId":"%s","quantity":1,"quantityUnit":"BOX",
                 "doseValue":5,"doseUnit":"mg","routeCode":"PO","frequencyCode":"QD",
                 "durationValue":7,"durationUnit":"DAY","allergyReviewConfirmed":true,
                 "substitutionAllowed":false,"selfProvided":false,"priceType":"SALE","pricingRequired":true}
                """.formatted(PRODUCT_ID, PACKAGE_ID);
    }

    private JsonNode saveDrafts(String encounter, String command, String serviceId) throws Exception {
        String services = serviceId == null ? "" :
                "{\"catalogItemId\":\"%s\",\"quantity\":1,\"priceType\":\"SALE\",\"pricingRequired\":true}".formatted(serviceId);
        return json(mockMvc.perform(post("/api/encounters/{id}/order-drafts", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"%s\",\"medicationItems\":[%s],\"serviceItems\":[%s]}"
                                .formatted(command, medicationInput(), services)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private JsonNode submitAll(String encounter, JsonNode drafts) throws Exception {
        var prescription = drafts.path("prescriptions").get(0);
        var service = drafts.path("services").get(0);
        String body = "{\"prescriptions\":[{\"id\":\"%s\",\"expectedRevision\":%d}],\"serviceDocuments\":[{\"id\":\"%s\",\"expectedRevision\":%d}]}"
                .formatted(prescription.path("id").asString(), prescription.path("revision").asLong(),
                        service.path("id").asString(), service.path("revision").asLong());
        var result = json(mockMvc.perform(post("/api/encounters/{id}/order-submissions", encounter).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        if ("REVIEW_REQUIRED".equals(result.path("status").asString())) {
            result = json(mockMvc.perform(post("/api/encounters/{id}/order-submissions", encounter).with(rhnWorkContext())
                            .contentType(MediaType.APPLICATION_JSON).content(body.replace("]}", "],\"acknowledgedReviewKey\":\""
                                    + result.path("reviewKey").asString() + "\"}")))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        }
        assertEquals("SUBMITTED", result.path("status").asString());
        return result;
    }

    private void useSimpleReviewMode() throws Exception {
        mockMvc.perform(put("/api/platform/configuration/definitions/{id}/values", ORDER_REVIEW_MODE_DEFINITION)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(java.util.Map.of(
                                "scopeType", "DEPARTMENT", "scopeId", DEPARTMENT, "organizationId", ORGANIZATION,
                                "valueMode", "OVERRIDE", "valueJson", "\"SIMPLE\"", "reason", "删除医嘱验证",
                                "requestCode", UUID.randomUUID().toString()))))
                .andExpect(status().isOk());
    }

    private JsonNode medicationRow(String encounter, String requestId) throws Exception {
        return json(mockMvc.perform(get("/api/encounters/{id}/medication-requests", encounter).with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).valueStream()
                .filter(value -> value.path("id").asString().equals(requestId)).findFirst().orElseThrow();
    }

    private JsonNode serviceRow(String encounter, String requestId) throws Exception {
        return json(mockMvc.perform(get("/api/encounters/{id}/service-requests", encounter).with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).valueStream()
                .filter(value -> value.path("id").asString().equals(requestId)).findFirst().orElseThrow();
    }

    private int rowCount(String sql, Object... args) {
        return jdbcTemplate.queryForObject(sql, Integer.class, args);
    }

    @Test
    void draft_orders_are_physically_deleted_with_empty_containers_and_a_queryable_audit_trail() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        String resident = createResident(suffix), encounter = createAndStartEncounter(resident);
        recordNoKnownDrugAllergy(resident, encounter); saveClinicalRecord(encounter); createPharmacyWithStock(suffix, 2);
        Instant before = Instant.now().minusSeconds(5);
        var drafts = saveDrafts(encounter, "DEL-DRAFT-" + suffix, createOrderSaveService(suffix));
        var prescription = drafts.path("prescriptions").get(0);
        String prescriptionId = prescription.path("id").asString(), prescriptionNo = prescription.path("prescriptionNo").asString();
        var medication = prescription.path("medicationRequests").get(0);
        String medicationId = medication.path("id").asString();
        var service = drafts.path("services").get(0);
        String serviceId = service.path("id").asString(), documentId = service.path("documentId").asString();
        assertEquals(true, medicationRow(encounter, medicationId).path("deletable").asBoolean());
        assertEquals(true, serviceRow(encounter, serviceId).path("deletable").asBoolean());

        // 旧版本删除失败，数据不变（AC10）；其他租户不能删除（AC11）。
        mockMvc.perform(delete("/api/encounters/{id}/medication-requests/{requestId}", encounter, medicationId)
                        .param("expectedRevision", String.valueOf(medication.path("revision").asLong() + 3)).with(rhnWorkContext()))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("MEDICATION_REQUEST_REVISION_CONFLICT"))
                .andExpect(jsonPath("$.message").value("医嘱已变化，请刷新后重试"));
        mockMvc.perform(delete("/api/encounters/{id}/medication-requests/{requestId}", encounter, medicationId)
                        .param("expectedRevision", String.valueOf(medication.path("revision").asLong())).with(rhn("1")))
                .andExpect(result -> org.junit.jupiter.api.Assertions.assertTrue(result.getResponse().getStatus() >= 400));
        assertEquals(1, rowCount("select count(*) from RHN_EX_CARE_REQ where ID_CARE_REQ=?", Long.valueOf(medicationId)));

        // 草稿西药：医嘱行与空处方物理删除，列表不再出现（AC1、AC4）。
        mockMvc.perform(delete("/api/encounters/{id}/medication-requests/{requestId}", encounter, medicationId)
                        .param("expectedRevision", String.valueOf(medication.path("revision").asLong())).with(rhnWorkContext()))
                .andExpect(status().isNoContent());
        assertEquals(0, rowCount("select count(*) from RHN_EX_CARE_REQ where ID_CARE_REQ=?", Long.valueOf(medicationId)));
        assertEquals(0, rowCount("select count(*) from RHN_EX_MED_REQ where ID_CARE_REQ=?", Long.valueOf(medicationId)));
        assertEquals(0, rowCount("select count(*) from RHN_EX_REQ_GRP where ID_REQ_GRP=?", Long.valueOf(prescriptionId)));
        mockMvc.perform(get("/api/encounters/{id}/medication-requests", encounter).with(rhnWorkContext()))
                .andExpect(jsonPath("$.length()").value(0));
        mockMvc.perform(get("/api/encounters/{id}/prescriptions", encounter).with(rhnWorkContext()))
                .andExpect(jsonPath("$.length()").value(0));
        mockMvc.perform(delete("/api/encounters/{id}/medication-requests/{requestId}", encounter, medicationId)
                        .param("expectedRevision", String.valueOf(medication.path("revision").asLong())).with(rhnWorkContext()))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.message").value("医嘱已变化，请刷新后重试"));

        // 草稿检验检查/治疗：申请、部位与收费明细、空申请单一并删除（AC2、AC4）。
        mockMvc.perform(delete("/api/encounters/{id}/service-requests/{requestId}", encounter, serviceId)
                        .param("expectedRevision", String.valueOf(service.path("revision").asLong())).with(rhnWorkContext()))
                .andExpect(status().isNoContent());
        assertEquals(0, rowCount("select count(*) from RHN_EX_CARE_REQ where ID_CARE_REQ=?", Long.valueOf(serviceId)));
        assertEquals(0, rowCount("select count(*) from RHN_EX_SVC_REQ_CHG where ID_CARE_REQ=?", Long.valueOf(serviceId)));
        assertEquals(0, rowCount("select count(*) from RHN_EX_SVC_DOC where ID_SVC_DOC=?", Long.valueOf(documentId)));
        mockMvc.perform(get("/api/encounters/{id}/service-requests", encounter).with(rhnWorkContext()))
                .andExpect(jsonPath("$.length()").value(0));

        // 处方号不回收（AC4）。
        String nextNo = saveDrafts(encounter, "DEL-DRAFT2-" + suffix, null)
                .path("prescriptions").get(0).path("prescriptionNo").asString();
        org.junit.jupiter.api.Assertions.assertNotEquals(prescriptionNo, nextNo);

        // 删除留痕只追加，管理员可按就诊查询，快照含类型、名称、数量、金额、原状态与操作人（AC8）。
        var events = json(mockMvc.perform(get("/api/admin/order-deletion-events").with(rhnWorkContext())
                        .param("from", before.toString()).param("encounterId", encounter))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertEquals(2, events.size());
        var medicationEvent = events.valueStream()
                .filter(value -> "MEDICATION_REQUEST_DELETED".equals(value.path("eventType").asString())).findFirst().orElseThrow();
        assertEquals(medicationId, medicationEvent.path("requestId").asString());
        assertEquals(encounter, medicationEvent.path("encounterId").asString());
        org.junit.jupiter.api.Assertions.assertFalse(medicationEvent.path("deletedBy").isNull());
        var snapshot = medicationEvent.path("snapshot");
        assertEquals("MEDICATION", snapshot.path("orderType").asString());
        assertEquals("DRAFT", snapshot.path("previousStatus").asString());
        assertEquals(prescriptionNo, snapshot.path("prescriptionNo").asString());
        org.junit.jupiter.api.Assertions.assertFalse(snapshot.path("itemName").asString().isBlank());
        assertEquals(0, snapshot.path("quantity").decimalValue().compareTo(java.math.BigDecimal.ONE));
        org.junit.jupiter.api.Assertions.assertTrue(snapshot.has("totalAmount"));
        assertEquals(false, snapshot.path("chargeWithdrawn").asBoolean());
        var serviceEvent = events.valueStream()
                .filter(value -> "SERVICE_REQUEST_DELETED".equals(value.path("eventType").asString())).findFirst().orElseThrow();
        assertEquals("TREATMENT", serviceEvent.path("snapshot").path("orderType").asString());
        assertEquals(service.path("documentNo").asString(), serviceEvent.path("snapshot").path("documentNo").asString());
        mockMvc.perform(get("/api/admin/order-deletion-events").with(rhnWorkContext())
                        .param("from", before.toString()).param("to", before.minusSeconds(1).toString()))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("ORDER_DELETION_EVENT_RANGE_INVALID"));
    }

    @Test
    void simple_mode_active_orders_are_deleted_after_voiding_unsettled_charges_tasks_and_freezes() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        String resident = createResident(suffix), encounter = createAndStartEncounter(resident);
        recordNoKnownDrugAllergy(resident, encounter); saveClinicalRecord(encounter); createPharmacyWithStock(suffix, 2);
        useSimpleReviewMode();
        mockMvc.perform(get("/api/encounters/{id}/ordering-policy", encounter).with(rhnWorkContext()))
                .andExpect(jsonPath("$.reviewMode").value("SIMPLE"));
        var submitted = submitAll(encounter, saveDrafts(encounter, "DEL-ACTIVE-" + suffix, createOrderSaveService(suffix)));
        var prescription = submitted.path("prescriptions").get(0);
        String prescriptionId = prescription.path("id").asString();
        String medicationId = prescription.path("medicationRequests").get(0).path("id").asString();
        String serviceId = submitted.path("services").get(0).path("id").asString();
        assertEquals(1, medicationChargeCount(medicationId));
        assertEquals(1, chargeCount(serviceId));
        int frozen = rowCount("select count(*) from RHN_SUP_RX_INV_FREEZE where ID_CARE_REQ=? and SD_STATUS='ACTIVE'", Long.valueOf(medicationId));
        org.junit.jupiter.api.Assertions.assertTrue(frozen > 0);
        java.math.BigDecimal frozenBefore = jdbcTemplate.queryForObject(
                "select coalesce(sum(QTY_FROZEN),0) from RHN_SUP_RX_INV_FREEZE where ID_CARE_REQ=? and SD_STATUS='ACTIVE'",
                java.math.BigDecimal.class, Long.valueOf(medicationId));

        var medication = medicationRow(encounter, medicationId);
        assertEquals("ACTIVE", medication.path("status").asString());
        assertEquals(true, medication.path("deletable").asBoolean());
        var service = serviceRow(encounter, serviceId);
        assertEquals(true, service.path("deletable").asBoolean());

        // 已生效药品：作废未结算记账、释放该药品的库存冻结，医嘱与空处方物理删除，不产生冲销（AC3、AC4）。
        mockMvc.perform(delete("/api/encounters/{id}/medication-requests/{requestId}", encounter, medicationId)
                        .param("expectedRevision", String.valueOf(medication.path("revision").asLong())).with(rhnWorkContext()))
                .andExpect(status().isNoContent());
        assertEquals(0, medicationChargeCount(medicationId));
        assertEquals(0, rowCount("select count(*) from RHN_BIL_CHARGE_ITEM where ID_SRC=? and SD_SRC_TYPE='MEDICATION_REQUEST_REVERSAL'", Long.valueOf(medicationId)));
        assertEquals(0, rowCount("select count(*) from RHN_SUP_RX_INV_FREEZE where ID_CARE_REQ=? and SD_STATUS='ACTIVE'", Long.valueOf(medicationId)));
        org.junit.jupiter.api.Assertions.assertTrue(frozenBefore.signum() > 0);
        assertEquals(0, rowCount("select count(*) from RHN_EX_CARE_REQ where ID_CARE_REQ=?", Long.valueOf(medicationId)));
        assertEquals(0, rowCount("select count(*) from RHN_EX_REQ_GRP where ID_REQ_GRP=?", Long.valueOf(prescriptionId)));

        // 已生效治疗：作废记账、移除未开始的执行项，申请物理删除（AC3）。
        mockMvc.perform(delete("/api/encounters/{id}/service-requests/{requestId}", encounter, serviceId)
                        .param("expectedRevision", String.valueOf(service.path("revision").asLong())).with(rhnWorkContext()))
                .andExpect(status().isNoContent());
        assertEquals(0, chargeCount(serviceId));
        assertEquals(0, rowCount("select count(*) from RHN_EX_TREAT_EXEC_ITEM where ID_CARE_REQ_SRC=?", Long.valueOf(serviceId)));
        assertEquals(0, rowCount("select count(*) from RHN_EX_CARE_REQ where ID_CARE_REQ=?", Long.valueOf(serviceId)));

        var events = json(mockMvc.perform(get("/api/admin/order-deletion-events").with(rhnWorkContext())
                        .param("from", Instant.now().minusSeconds(600).toString()).param("encounterId", encounter))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertEquals(2, events.size());
        events.forEach(event -> {
            assertEquals("ACTIVE", event.path("snapshot").path("previousStatus").asString());
            assertEquals(true, event.path("snapshot").path("chargeWithdrawn").asBoolean());
        });
    }

    @Test
    void signed_or_settled_orders_keep_cancel_and_reject_deletion() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        String resident = createResident(suffix), encounter = createAndStartEncounter(resident);
        recordNoKnownDrugAllergy(resident, encounter); saveClinicalRecord(encounter); createPharmacyWithStock(suffix, 2);
        var submitted = submitAll(encounter, saveDrafts(encounter, "DEL-SIGNED-" + suffix, createOrderSaveService(suffix)));
        String medicationId = submitted.path("prescriptions").get(0).path("medicationRequests").get(0).path("id").asString();

        // 签署模式：已签署医嘱不能删除，须先取消签署（AC7）。
        var signed = medicationRow(encounter, medicationId);
        assertEquals(false, signed.path("deletable").asBoolean());
        mockMvc.perform(delete("/api/encounters/{id}/medication-requests/{requestId}", encounter, medicationId)
                        .param("expectedRevision", String.valueOf(signed.path("revision").asLong())).with(rhnWorkContext()))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ORDER_DELETE_SIGNED"));
        assertEquals(1, medicationChargeCount(medicationId));

        // 简单模式但已进结算单：仍为撤销，不可删除，记账与医嘱不变（AC5）。
        useSimpleReviewMode();
        String accountId = json(mockMvc.perform(get("/api/billing/encounters/{id}/statement", encounter).with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("accountId").asString();
        mockMvc.perform(post("/api/billing/accounts/{accountId}/invoices", accountId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"invoiceNo\":\"INV-DEL-%s\",\"terminalScene\":\"DOCTOR_STATION\"}".formatted(suffix)))
                .andExpect(status().isCreated());
        var settled = medicationRow(encounter, medicationId);
        assertEquals(false, settled.path("deletable").asBoolean());
        mockMvc.perform(delete("/api/encounters/{id}/medication-requests/{requestId}", encounter, medicationId)
                        .param("expectedRevision", String.valueOf(settled.path("revision").asLong())).with(rhnWorkContext()))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ORDER_SETTLEMENT_UNPAID"));
        assertEquals(1, medicationChargeCount(medicationId));
        assertEquals(1, rowCount("select count(*) from RHN_EX_CARE_REQ where ID_CARE_REQ=?", Long.valueOf(medicationId)));
        assertEquals(0, rowCount("select count(*) from RHN_INT_OUTBOX_EVT where ID_AGG=? and SD_EVT_TYPE in ('MEDICATION_REQUEST_DELETED','MEDICATION_REQUEST_WITHDRAWN')",
                Long.valueOf(medicationId)));
    }

    private void recordNoKnownDrugAllergy(String residentId, String encounterId) throws Exception {
        mockMvc.perform(post("/api/residents/{residentId}/allergies", residentId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "encounterId":"%s",
                                  "assertionType":"NO_KNOWN_DRUG_ALLERGY",
                                  "informationSource":"PATIENT"
                                }
                                """.formatted(encounterId)))
                .andExpect(status().isCreated());
    }

    private void saveClinicalRecord(String encounterId) throws Exception {
        mockMvc.perform(put("/api/encounters/{encounterId}/clinical-record", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "chiefComplaint":"血压升高伴头晕三天","presentIllness":"无胸痛及意识障碍",
                                  "medicalHistory":"既往高血压","physicalExam":"心肺查体未见明显异常",
                                  "treatmentPlan":"口服降压药并监测血压","systolic":158,"diastolic":96,
                                  "temperature":36.5,"pulseRate":82,
                                  "diagnoses":[{"code":"I10","display":"原发性高血压","type":"PRIMARY"}]
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.diagnoses[0].code").value("I10"));
    }

    private PharmacyFixture createPharmacyWithStock(String suffix, int baseQuantity) throws Exception {
        JsonNode site = json(mockMvc.perform(post("/api/pharmacy/stock-sites").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "organizationId":"%s","departmentId":"%s",
                                  "code":"OPD-%s","name":"门诊测试药房%s",
                                  "siteType":"PHARMACY","serviceScope":"OUTPATIENT","validFrom":"2026-01-01"
                                }
                                """.formatted(ORGANIZATION, DEPARTMENT, suffix, suffix)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());

        JsonNode item = json(mockMvc.perform(post("/api/pharmacy/stock-sites/{siteId}/stock-items", site.get("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "catalogItemId":"%s","packageId":"%s","issuePolicy":"FEFO",
                                  "negativeAllowed":false,"lotRequired":true,"traceRequired":false,
                                  "splitAllowed":false,"coldChain":false,"controlled":false,"highAlert":false
                                }
                                """.formatted(PRODUCT_ID, PACKAGE_ID)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());

        JsonNode bin = json(mockMvc.perform(post("/api/pharmacy/stock-sites/{siteId}/stock-bins", site.get("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "code":"OPD-PICK-%s","name":"门诊测试发药位","binType":"COUNTER",
                                  "stockDefault":"AVAILABLE","receiveAllowed":true,"pickAllowed":true,
                                  "countAllowed":true,"sortOrder":10
                                }
                                """.formatted(suffix)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());

        JsonNode lot = json(mockMvc.perform(post("/api/pharmacy/stock-items/{stockItemId}/lots", item.get("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "lotNo":"OPD-%s","productionDate":"2026-01-01","expiryDate":"2027-12-31",
                                  "manufacturerNameSnapshot":"示例制药企业","qualityStatus":"QUALIFIED"
                                }
                                """.formatted(suffix)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());

        mockMvc.perform(post("/api/pharmacy/inventory/receipts").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "requestCode":"OPD-RCV-%s","sourceCode":"OPENING-%s",
                                  "stockItemId":"%s","stockBinId":"%s","stockLotId":"%s",
                                  "operationQuantity":%d,"unitCost":0.60,"occurredAt":"%s",
                                  "description":"测试入库"
                                }
                                """.formatted(suffix, suffix, item.get("id").asString(), bin.get("id").asString(),
                                lot.get("id").asString(), baseQuantity, Instant.now())))
                .andExpect(status().isCreated());

        mockMvc.perform(post("/api/pharmacy/dispense-routes").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "organizationId":"%s","code":"OPD-ROUTE-%s","name":"门诊发药路由%s",
                                  "careSetting":"OUTPATIENT","sourceDepartmentId":"%s",
                                  "targetStockSiteId":"%s","active":true,"validFrom":"2026-01-01"
                                }
                                """.formatted(ORGANIZATION, suffix, suffix, DEPARTMENT, site.get("id").asString())))
                .andExpect(status().isCreated());

        return new PharmacyFixture(item.get("id").asString());
    }

    private record PharmacyFixture(String stockItemId) {}
}
