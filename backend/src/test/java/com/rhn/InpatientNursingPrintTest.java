package com.rhn;

import com.rhn.shared.time.BusinessTime;
import com.rhn.pharmacy.api.MedicationFulfillmentDirectory;
import com.rhn.pharmacy.api.WardDeliveryDirectory;
import org.junit.jupiter.api.Test;
import org.openpdf.text.pdf.PdfReader;
import org.openpdf.text.pdf.parser.PdfTextExtractor;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.JsonNode;

import java.time.LocalDate;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doReturn;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ResetDatabaseBeforeEachTestMethod
class InpatientNursingPrintTest extends RhnIntegrationTestSupport {
    private static final String RESIDENT = "362387869790213";
    private static final String WARD = "362387869898510";
    private static final String BED = "362387869898514";
    private static final String MEDICATION = "362387869795111";
    private static final String ROOT = "/api/inpatient/nursing-print";

    @MockitoSpyBean MedicationFulfillmentDirectory fulfillment;
    @MockitoSpyBean WardDeliveryDirectory deliveries;

    private RequestPostProcessor nursingContext() {
        return request -> {
            rhn().postProcessRequest(request);
            request.addHeader("X-Organization-Id", ORGANIZATION);
            request.addHeader("X-Department-Id", "362387869898501");
            return request;
        };
    }

    @Test
    void identity_cards_render_active_drug_allergy_and_deduplicate_generation() throws Exception {
        var episode = admit("IDENTITY");
        String path = ROOT + "/episodes/" + episode.get("id").asString();
        mockMvc.perform(get(path + "/preview?type=WRISTBAND").with(rhnWorkContext()))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("INPATIENT_IDENTIFICATION_PRINT_SCOPE_DENIED"));
        var unknown = read(path + "/preview?type=WRISTBAND");
        assertEquals("药物过敏史未记录", unknown.at("/document/fields/allergyText").asString());
        write("/api/residents/" + RESIDENT + "/allergies", """
                {"encounterId":"%s","assertionType":"ALLERGY","categoryCode":"DRUG",
                 "criticalityCode":"HIGH","reactionSeverity":"SEVERE","informationSource":"CLINICIAN",
                 "substanceCodeSystemUri":"urn:rhn:medication","substanceCode":"DRUG-AMOX","substanceDisplay":"阿莫西林"}
                """.formatted(episode.get("encounterId").asString()), 201);
        mockMvc.perform(post(path + "?type=WRISTBAND").with(nursingContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(confirmation(unknown, "ID-STALE")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("INPATIENT_IDENTIFICATION_PRINT_STALE"));
        for (String type : new String[]{"WRISTBAND", "BEDSIDE_CARD"}) {
            var preview = read(path + "/preview?type=" + type);
            assertEquals("药物过敏", preview.at("/document/fields/allergyText").asString());
            String request = confirmation(preview, "ID-PRINT-" + type);
            var print = write(path + "?type=" + type, request, 200);
            var replay = write(path + "?type=" + type, request, 200);
            assertEquals(print.get("jobId").asString(), replay.get("jobId").asString());
            assertTrue(pdfText(print).contains("药物过敏"));
            assertTrue(pdfText(print).contains(episode.get("episodeNo").asString()));
            var reprint = write("/api/platform/printing/jobs/" + print.get("jobId").asString() + "/reprints",
                    "{\"copies\":1,\"reason\":\"现场补打\"}", 200);
            assertEquals("REPRINT", reprint.get("requestType").asString());
            assertEquals(print.get("outputId").asString(), reprint.get("outputId").asString());
        }
        assertEquals(2, read(path + "/records").size());
    }

    @Test
    void ward_sheet_filters_oral_day_shift_and_generates_pdf_with_signature_column() throws Exception {
        var episode = admit("WARD");
        String episodeId = episode.get("id").asString();
        recordInpatientNoKnownDrugAllergy(RESIDENT, episode.get("encounterId").asString());
        LocalDate date = BusinessTime.today().plusDays(1);
        plan(episodeId, "ORAL", date, 8);
        plan(episodeId, "IVGTT", date, 9);
        plan(episodeId, "IM", date, 11);
        plan(episodeId, "ORAL", date, 16);
        String path = ROOT + "/wards/" + WARD;
        String selection = "?type=EXECUTION&date=" + date + "&shift=DAY&category=ORAL";
        var preview = read(path + "/preview" + selection);
        assertEquals(1, preview.at("/document/rows").size());
        assertEquals("08:00", preview.at("/document/rows/0/scheduledTime").asString());
        var print = write(path + selection, confirmation(preview, "WARD-SHEET-PRINT"), 200);
        String pdf = pdfText(print);
        assertTrue(pdf.contains("护士执行单"));
        assertTrue(pdf.contains("签名"));
        assertTrue(pdf.contains("08:00"));
        assertFalse(pdf.contains("09:00"));
        assertFalse(pdf.contains("16:00"));
        assertEquals(1, read(path + "/records").size());
        var injection = read(path + "/preview" + selection.replace("category=ORAL", "category=INJECTION"));
        assertEquals(1, injection.at("/document/rows").size());
        assertEquals("11:00", injection.at("/document/rows/0/scheduledTime").asString());
        String preparation = selection.replace("type=EXECUTION", "type=ORAL_PREPARATION");
        var preparationPreview = read(path + "/preview" + preparation);
        assertEquals(1, preparationPreview.at("/document/rows").size());
        assertTrue(pdfText(write(path + preparation, confirmation(preparationPreview, "ORAL-PREPARATION"), 200))
                .contains("口服药摆药单"));
        plan(episodeId, "ORAL", date, 10);
        mockMvc.perform(post(path + selection).with(nursingContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(confirmation(preview, "WARD-SHEET-STALE")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("INPATIENT_WARD_PRINT_STALE"));
    }

    @Test
    void infusion_occurrence_contains_only_explicit_members_and_reprints_after_all_drugs_arrive() throws Exception {
        var episode = admit("INFUSION");
        String episodeId = episode.get("id").asString();
        recordInpatientNoKnownDrugAllergy(RESIDENT, episode.get("encounterId").asString());
        String groupLead = infusionOrder(episodeId, "GROUP-LEAD", "\"startInfusionGroup\":true");
        String secondMember = infusionOrder(episodeId, "GROUP-MEMBER", "\"infusionGroupId\":\"" + groupLead + "\"");
        String otherLead = infusionOrder(episodeId, "OTHER-GROUP", "\"startInfusionGroup\":true,\"infusionRateText\":\"核对值\"");
        var scheduled = BusinessTime.today().plusDays(1).atTime(9, 0).atZone(BusinessTime.ZONE).toInstant();
        var planned = planInfusion(episodeId, groupLead, scheduled, "GROUP");
        var other = planInfusion(episodeId, otherLead, scheduled, "OTHER");
        String occurrence = planned.at("/tasks/0/infusionOccurrenceId").asString();
        String path = ROOT + "/infusions/" + occurrence;
        assertEquals(occurrence, planned.at("/tasks/0/id").asString());
        assertFalse(occurrence.equals(other.at("/tasks/0/infusionOccurrenceId").asString()));
        var blocked = read(path + "/preview?type=LABEL");
        assertEquals(2, blocked.at("/document/rows").size());
        assertFalse(blocked.at("/document/printable").asBoolean());
        mockMvc.perform(post(path + "?type=LABEL").with(nursingContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(confirmation(blocked, "INFUSION-PENDING")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("INPATIENT_INFUSION_MEDICATION_NOT_READY"));
        var card = read(path + "/preview?type=CARD");
        String cardPdf = pdfText(write(path + "?type=CARD", confirmation(card, "INFUSION-CARD"), 200));
        assertTrue(cardPdf.contains("药未到"));
        assertFalse(cardPdf.contains("滴速"));
        String otherPath = ROOT + "/infusions/" + other.at("/tasks/0/infusionOccurrenceId").asString();
        var otherCard = read(otherPath + "/preview?type=CARD");
        assertTrue(pdfText(write(otherPath + "?type=CARD", confirmation(otherCard, "OTHER-INFUSION-CARD"), 200)).contains("核对值"));
        var scan = read(path + "/scan");
        assertEquals(occurrence, scan.get("occurrenceCode").asString());
        assertEquals(2, scan.get("taskIds").size());
        assertEquals(occurrence, scan.at("/taskIds/0").asString());

        doAnswer(call -> {
            Map<Long, Long> memberRequests = call.getArgument(2);
            return memberRequests.entrySet().stream().collect(Collectors.toMap(Map.Entry::getKey,
                    value -> new MedicationFulfillmentDirectory.FulfillmentSnapshot(true,
                            value.getValue().equals(Long.valueOf(secondMember)) ? 5002L : 5001L, BigDecimal.ONE, "COMPLETED")));
        }).when(fulfillment).fulfillmentsForConsumers(eq(Long.valueOf(TENANT)), eq("INPATIENT_ORDER_TASK"), anyMap());
        var received = new WardDeliveryDirectory.DeliveryGate(true, true, 5001L, "RECEIVED", BigDecimal.ONE, "支");
        var inTransit = new WardDeliveryDirectory.DeliveryGate(true, false, 5002L, "IN_TRANSIT", BigDecimal.ZERO, "支");
        doReturn(Map.of(5001L, received, 5002L, inTransit)).when(deliveries)
                .deliveryGates(Long.valueOf(TENANT), List.of(5001L, 5002L));
        assertFalse(read(path + "/preview?type=LABEL").at("/document/printable").asBoolean());
        doReturn(Map.of(5001L, received, 5002L, received)).when(deliveries)
                .deliveryGates(Long.valueOf(TENANT), List.of(5001L, 5002L));
        var arrived = read(path + "/preview?type=LABEL");
        assertTrue(arrived.at("/document/printable").asBoolean());
        var print = write(path + "?type=LABEL", confirmation(arrived, "INFUSION-LABEL"), 200);
        var retry = write(path + "?type=LABEL", confirmation(arrived, "INFUSION-LABEL"), 200);
        assertEquals(print.get("jobId").asString(), retry.get("jobId").asString());
        String labelPdf = pdfText(print);
        assertTrue(labelPdf.contains("阿莫西林"));
        assertFalse(labelPdf.contains("滴速"));
        var reprint = write(path + "?type=LABEL", confirmation(arrived, "INFUSION-LABEL-AGAIN"), 200);
        assertEquals("REPRINT", reprint.get("requestType").asString());
        assertEquals(print.get("outputId").asString(), reprint.get("outputId").asString());
    }

    private String infusionOrder(String episode, String key, String groupJson) throws Exception {
        return write("/api/inpatient/orders", """
                {"episodeId":"%s","orderCategory":"MEDICATION","durationType":"TEMPORARY","catalogItemId":"%s",
                 "dosageAmount":0.25,"dosageUnit":"g","routeCode":"IVGTT","frequencyCode":"ONCE","commandCode":"INFUSION-ORDER-%s",%s}
                """.formatted(episode, MEDICATION, key, groupJson), 201).get("id").asString();
    }

    private JsonNode planInfusion(String episodeId, String requestId, java.time.Instant time, String key) throws Exception {
        var worklist = json(mockMvc.perform(get("/api/inpatient/orders/doctor-worklist").queryParam("episodeId", episodeId).queryParam("status", "ALL").with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        var selected = worklist.get("orders").valueStream().filter(value -> requestId.equals(value.get("id").asString())).findFirst().orElseThrow();
        var groupId = selected.get("infusionGroupId").asString();
        for (var member : worklist.get("orders")) {
            if (!groupId.equals(member.path("infusionGroupId").asString())) continue;
            String id = member.get("id").asString();
            String path = "/api/inpatient/orders/" + id;
            write(path + "/sign", "{\"expectedRevision\":0,\"allergyReviewConfirmed\":true,\"commandCode\":\"GROUP-SIGN-" + id + "\"}", 200);
            write(path + "/verify", "{\"expectedRevision\":1,\"commandCode\":\"GROUP-VERIFY-" + id + "\"}", 200);
        }
        return write("/api/inpatient/orders/" + requestId + "/plans", """
                {"expectedRevision":2,"plannedTimes":["%s"],"commandCode":"INFUSION-PLAN-%s"}
                """.formatted(time, key), 200);
    }

    private JsonNode admit(String suffix) throws Exception {
        return write("/api/inpatient/admissions", """
                {"residentId":"%s","admissionDepartmentId":"362387869899001","wardId":"%s","bedId":"%s",
                 "admissionTypeCode":"GENERAL","admissionSourceCode":"OUTPATIENT","admissionReason":"打印测试",
                 "admissionMethodCode":"WALKING","conditionCode":"GENERAL","paymentMethodCode":"SELF_PAY",
                 "nursingLevelCode":"LEVEL_I","commandCode":"PRINT-ADMISSION-%s"}
                """.formatted(RESIDENT, WARD, BED, suffix), 201);
    }

    private void plan(String episode, String route, LocalDate date, int hour) throws Exception {
        String key = route + "-" + hour;
        var order = write("/api/inpatient/orders", """
                {"episodeId":"%s","orderCategory":"MEDICATION","durationType":"TEMPORARY","catalogItemId":"%s",
                 "dosageAmount":0.25,"dosageUnit":"g","routeCode":"%s","frequencyCode":"ONCE","commandCode":"PRINT-ORDER-%s"}
                """.formatted(episode, MEDICATION, route, key), 201);
        String path = "/api/inpatient/orders/" + order.get("id").asString();
        write(path + "/sign", "{\"expectedRevision\":0,\"allergyReviewConfirmed\":true,\"commandCode\":\"PRINT-SIGN-" + key + "\"}", 200);
        write(path + "/verify", "{\"expectedRevision\":1,\"commandCode\":\"PRINT-VERIFY-" + key + "\"}", 200);
        write(path + "/plans", """
                {"expectedRevision":2,"plannedTimes":["%s"],"commandCode":"PRINT-PLAN-%s"}
                """.formatted(date.atTime(hour, 0).atZone(BusinessTime.ZONE).toInstant(), key), 200);
    }

    private String confirmation(JsonNode preview, String command) {
        return """
                {"token":"%s","templateVersionId":"%s","commandCode":"%s"}
                """.formatted(preview.at("/document/token").asString(), preview.at("/template/templateVersionId").asString(), command);
    }

    private JsonNode read(String path) throws Exception {
        return json(mockMvc.perform(get(path).with(nursingContext())).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
    }

    private JsonNode write(String path, String body, int expected) throws Exception {
        return json(mockMvc.perform(post(path).with(path.contains("/printing/") || path.startsWith(ROOT) ? nursingContext() : rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().is(expected)).andReturn().getResponse().getContentAsString());
    }

    private String pdfText(JsonNode receipt) throws Exception {
        byte[] pdf = mockMvc.perform(get(receipt.get("downloadUrl").asString()).with(nursingContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        try (PdfReader reader = new PdfReader(pdf)) {
            return new PdfTextExtractor(reader).getTextFromPage(1);
        }
    }
}
