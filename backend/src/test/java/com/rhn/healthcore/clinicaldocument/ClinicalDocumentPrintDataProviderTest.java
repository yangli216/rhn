package com.rhn.healthcore.clinicaldocument;

import com.rhn.healthcore.api.OutpatientNotePrintEnricher;
import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.platform.identityaccess.api.AuthenticatedAccount;
import com.rhn.platform.identityaccess.api.IdentityAccessDirectory;
import com.rhn.platform.organization.api.DepartmentView;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.platform.organization.api.OrganizationView;
import com.rhn.platform.organization.api.StaffDetailView;
import com.rhn.platform.organization.api.StaffView;
import com.rhn.platform.printing.api.PrintDataRequest;
import com.rhn.platform.printing.api.PrintSourceRef;
import com.rhn.platform.printing.api.PrintTaskCodes;
import com.rhn.platform.tenant.TenantContext;
import com.rhn.shared.json.JsonCodec;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ClinicalDocumentPrintDataProviderTest {
    private static final JsonMapper MAPPER = JsonMapper.builder().build();
    private final JsonCodec jsonCodec = createJsonCodec();

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    @Test
    @SuppressWarnings("unchecked")
    void enriches_bmi_signed_by_name_visited_at_and_orders_and_falls_back_gracefully() {
        TenantContext.set(1L);
        ClinicalDocumentService docService = mock(ClinicalDocumentService.class);
        ResidentDirectory residents = mock(ResidentDirectory.class);
        OrganizationDirectory organizations = mock(OrganizationDirectory.class);
        IdentityAccessDirectory identityAccess = mock(IdentityAccessDirectory.class);
        @SuppressWarnings("unchecked")
        ObjectProvider<OutpatientNotePrintEnricher> enricherProvider = mock(ObjectProvider.class);

        Instant signedAt = Instant.parse("2026-12-04T02:20:00Z");
        Instant visitedAt = Instant.parse("2026-12-04T02:05:00Z");
        JsonNode contentNode = MAPPER.readTree(jsonCodec.write(Map.of(
                "encounterNo", "MZ202612040018",
                "chiefComplaint", "焦虑伴失眠2周",
                "treatmentPlan", "1周后复诊调药",
                "vitalSigns", Map.of("temperature", 36.6, "heightCm", 170, "weightKg", 65)
        )));
        ClinicalDocumentResponse doc = new ClinicalDocumentResponse(
                100L, 200L, 300L, 10L, 20L, "OUTPATIENT_NOTE", "KEY-1", "门诊病历",
                "SIGNED", 1, contentNode, "RHN.OUTPATIENT_NOTE.V2", "dr_chen", signedAt, signedAt,
                List.of(new ClinicalDocumentResponse.VersionView(
                        1, "INITIAL", "签署", "dr_chen", signedAt, "dr_chen", signedAt, "接诊医师签署",
                        "SHA-256", "DIGEST", 1L, 999L)),
                List.of(), null
        );
        when(docService.get(100L)).thenReturn(doc);
        OrganizationView orgView = new OrganizationView(10L, 0L, null, null, "ORG1", "仁和医院",
                "仁和", null, "ORG", "HOSP", "ACTIVE", null, false, 1, "Asia/Shanghai",
                null, null, null, null, signedAt, signedAt);
        DepartmentView deptView = new DepartmentView(20L, 0L, 10L, null, null, "DEPT1", "普通精神科",
                null, null, null, null, "DEPT", false, 1, "ACTIVE", null, null, signedAt, signedAt);
        when(organizations.requireOrganization(1L, 10L)).thenReturn(orgView);
        when(organizations.requireDepartment(1L, 10L, 20L)).thenReturn(deptView);
        when(residents.requireSnapshot(200L)).thenReturn(
                new ResidentDirectory.ResidentSnapshot(200L, "HR001", "李思源", "1", LocalDate.of(1992, 7, 8), "13800001234", false));

        when(identityAccess.findActiveAccount(1L, "dr_chen")).thenReturn(Optional.of(
                new AuthenticatedAccount(501L, 1L, 601L, "dr_chen", "hash", Set.of())));
        when(organizations.requireStaff(1L, 601L)).thenReturn(new StaffDetailView(
                new StaffView(601L, 0L, "DOC601", "陈立明", "1", "ACTIVE", signedAt, signedAt),
                List.of(), List.of()));

        OutpatientNotePrintEnricher enricher = (tId, encId) -> new OutpatientNotePrintEnricher.Enrichment(
                visitedAt,
                List.of(Map.of("medicationName", "奥氮平片", "quantity", 1, "quantityUnit", "盒")),
                List.of(Map.of("serviceTypeText", "检查", "itemName", "常规心电图", "quantityText", "1 次"))
        );
        when(enricherProvider.getIfAvailable()).thenReturn(enricher);

        ClinicalDocumentPrintDataProvider provider = new ClinicalDocumentPrintDataProvider(
                docService, residents, organizations, identityAccess, enricherProvider, jsonCodec);
        var snap = provider.load(new PrintDataRequest(
                PrintTaskCodes.OUTPATIENT_MEDICAL_RECORD, new PrintSourceRef("ClinicalDocument", 100L, 300L)));

        Map<String, Object> payload = snap.payload();
        assertEquals("陈立明", payload.get("signedByName"));
        assertEquals(visitedAt, payload.get("visitedAt"));
        Map<String, Object> loadedContent = (Map<String, Object>) payload.get("content");
        Map<String, Object> vitals = (Map<String, Object>) loadedContent.get("vitalSigns");
        assertEquals(0, new BigDecimal("22.5").compareTo(new BigDecimal(vitals.get("bmi").toString())));

        Map<String, Object> orders = (Map<String, Object>) payload.get("orders");
        assertNotNull(orders);
        assertEquals(1, ((List<?>) orders.get("medications")).size());
        assertEquals(1, ((List<?>) orders.get("services")).size());
        String summary = orders.get("treatmentSummary").toString();
        assertEquals("常规心电图\n奥氮平片 × 1盒", summary);

        // 当无 enricher 时安全降级为空列表、signedAt 与处理意见回退
        when(enricherProvider.getIfAvailable()).thenReturn(null);
        var fallbackSnap = provider.load(new PrintDataRequest(
                PrintTaskCodes.OUTPATIENT_MEDICAL_RECORD, new PrintSourceRef("ClinicalDocument", 100L, 300L)));
        assertEquals(signedAt, fallbackSnap.payload().get("visitedAt"));
        Map<String, Object> emptyOrders = (Map<String, Object>) fallbackSnap.payload().get("orders");
        assertEquals(0, ((List<?>) emptyOrders.get("medications")).size());
        assertEquals(0, ((List<?>) emptyOrders.get("services")).size());
        assertEquals("1周后复诊调药", emptyOrders.get("treatmentSummary"));
    }

    private static JsonCodec createJsonCodec() {
        return new JsonCodec() {
            @Override public String write(Object value) { return MAPPER.writeValueAsString(value); }
            @Override public JsonNode readTree(String value) { return MAPPER.readTree(value); }
            @Override public <T> T read(String value, Class<T> type) { return MAPPER.readValue(value, type); }
            @Override @SuppressWarnings("unchecked")
            public Map<String, Object> readObject(String value) { return MAPPER.readValue(value, LinkedHashMap.class); }
        };
    }
}
