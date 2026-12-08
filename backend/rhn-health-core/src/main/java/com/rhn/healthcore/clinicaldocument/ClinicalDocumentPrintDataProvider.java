package com.rhn.healthcore.clinicaldocument;

import com.rhn.healthcore.api.OutpatientNotePrintEnricher;
import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.platform.identityaccess.api.IdentityAccessDirectory;
import com.rhn.platform.identityaccess.api.UserAccountReference;
import com.rhn.platform.organization.api.DepartmentView;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.platform.organization.api.OrganizationView;
import com.rhn.platform.printing.api.PrintDataProvider;
import com.rhn.platform.printing.api.PrintDataRequest;
import com.rhn.platform.printing.api.PrintDataSnapshot;
import com.rhn.platform.printing.api.PrintTaskCodes;
import com.rhn.platform.tenant.TenantContext;
import com.rhn.shared.json.JsonCodec;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static com.rhn.shared.api.BusinessErrors.conflict;

@Service
class ClinicalDocumentPrintDataProvider implements PrintDataProvider {
    private final ClinicalDocumentService clinicalDocumentService;
    private final ResidentDirectory residents;
    private final OrganizationDirectory organizations;
    private final IdentityAccessDirectory identityAccess;
    private final ObjectProvider<OutpatientNotePrintEnricher> printEnricher;
    private final JsonCodec jsonCodec;

    @Autowired
    ClinicalDocumentPrintDataProvider(ClinicalDocumentService clinicalDocumentService, ResidentDirectory residents,
                                      OrganizationDirectory organizations, IdentityAccessDirectory identityAccess,
                                      ObjectProvider<OutpatientNotePrintEnricher> printEnricher, JsonCodec jsonCodec) {
        this.clinicalDocumentService = clinicalDocumentService;
        this.residents = residents;
        this.organizations = organizations;
        this.identityAccess = identityAccess;
        this.printEnricher = printEnricher;
        this.jsonCodec = jsonCodec;
    }

    ClinicalDocumentPrintDataProvider(ClinicalDocumentService clinicalDocumentService, ResidentDirectory residents,
                                      OrganizationDirectory organizations, JsonCodec jsonCodec) {
        this(clinicalDocumentService, residents, organizations, null, null, jsonCodec);
    }

    @Override public String providerCode() { return "CLINICAL_DOCUMENT"; }

    @Override
    public PrintDataSnapshot load(PrintDataRequest request) {
        if (!PrintTaskCodes.OUTPATIENT_MEDICAL_RECORD.equals(request.taskCode())) {
            throw conflict("PRINT_TASK_SOURCE_MISMATCH", "临床文档数据提供器不支持当前打印任务");
        }
        ClinicalDocumentResponse document = clinicalDocumentService.get(request.source().sourceId());
        if (!"OUTPATIENT_NOTE".equals(document.documentType())) {
            throw conflict("PRINT_DOCUMENT_TYPE_UNSUPPORTED", "当前临床文档类型暂不支持打印");
        }
        if (!"SIGNED".equals(document.status())) {
            throw conflict("PRINT_SOURCE_NOT_FINAL", "只有已签署的门诊病历可以生成正式打印文件");
        }
        ClinicalDocumentResponse.VersionView version = document.history().stream()
                .filter(item -> item.version() == document.currentVersion()
                        && item.signedAt() != null && item.signatureEvidenceId() != null)
                .findFirst().orElseThrow(() -> conflict("PRINT_SOURCE_NOT_FINAL", "病历当前版本缺少签署证据"));
        Long tenantId = TenantContext.requireTenantId();
        OrganizationView organization = organizations.requireOrganization(tenantId, document.organizationId());
        DepartmentView department = organizations.requireDepartment(tenantId, document.organizationId(), document.departmentId());
        ResidentDirectory.ResidentSnapshot resident = residents.requireSnapshot(document.residentId());
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("title", document.title());
        payload.put("organizationName", organization.name());
        Map<String, Object> content = jsonCodec.readObject(jsonCodec.write(document.content()));
        enrichComputedVitals(content);
        payload.put("departmentName", department.name());
        payload.put("encounterNo", content.getOrDefault("encounterNo",
                document.encounterId() == null ? document.id().toString() : document.encounterId().toString()));
        payload.put("resident", residentMap(resident));
        payload.put("content", content);

        OutpatientNotePrintEnricher enricher = printEnricher == null ? null : printEnricher.getIfAvailable();
        OutpatientNotePrintEnricher.Enrichment enrichment = enricher != null && document.encounterId() != null
                ? enricher.enrich(tenantId, document.encounterId())
                : OutpatientNotePrintEnricher.Enrichment.EMPTY;
        payload.put("visitedAt", enrichment.visitedAt() != null ? enrichment.visitedAt() : version.signedAt());
        Map<String, Object> orders = new LinkedHashMap<>();
        orders.put("medications", enrichment.medications());
        orders.put("services", enrichment.services());
        orders.put("treatmentSummary", buildTreatmentSummary(enrichment.services(), enrichment.medications(), content));
        payload.put("orders", orders);

        payload.put("signedBy", version.signedBy());
        payload.put("signedByName", resolveSignedByName(tenantId, version.signedBy()));
        payload.put("signedAt", version.signedAt());
        payload.put("signatureMeaning", version.signatureMeaning());
        payload.put("signatureEvidenceId", version.signatureEvidenceId());
        return new PrintDataSnapshot("ClinicalDocument", document.id(), document.currentVersion(),
                document.residentId(), document.encounterId(), document.organizationId(), document.departmentId(),
                "门诊病历-" + resident.fullName() + "-V" + document.currentVersion() + ".pdf", payload);
    }

    private static String buildTreatmentSummary(List<Map<String, Object>> services,
                                                List<Map<String, Object>> medications,
                                                Map<String, Object> content) {
        List<String> lines = new ArrayList<>();
        if (services != null) {
            for (Map<String, Object> row : services) {
                String name = strVal(row.get("itemName"));
                if (name.isEmpty()) continue;
                String desc = strVal(row.get("clinicalDescription"));
                String site = strVal(row.get("bodySiteText"));
                if (!desc.isEmpty() && !"-".equals(desc)) {
                    lines.add(name + "：" + desc);
                } else if (!site.isEmpty() && !"-".equals(site)) {
                    lines.add(name + "（" + site + "）");
                } else {
                    lines.add(name);
                }
            }
        }
        if (medications != null) {
            for (Map<String, Object> row : medications) {
                String name = strVal(row.get("medicationName"));
                if (name.isEmpty()) continue;
                StringBuilder line = new StringBuilder(name);
                String spec = strVal(row.get("specification"));
                if (!spec.isEmpty()) line.append(' ').append(spec);
                String qty = strVal(row.get("quantity"));
                String qtyUnit = strVal(row.get("quantityUnit"));
                if (!qty.isEmpty()) line.append(" × ").append(qty).append(qtyUnit);
                String route = strVal(row.get("routeName"));
                if (!route.isEmpty()) line.append(' ').append(route);
                String doseVal = strVal(row.get("doseValue"));
                String doseUnit = strVal(row.get("doseUnit"));
                if (!doseVal.isEmpty()) line.append(" 每次").append(doseVal).append(doseUnit);
                String freq = strVal(row.get("frequencyName"));
                if (!freq.isEmpty()) line.append(' ').append(freq);
                lines.add(line.toString());
            }
        }
        if (!lines.isEmpty()) {
            return String.join("\n", lines);
        }
        return strVal(content.get("treatmentPlan"));
    }

    private static String strVal(Object raw) {
        return raw == null ? "" : raw.toString().trim();
    }

    @SuppressWarnings("unchecked")
    private static void enrichComputedVitals(Map<String, Object> content) {
        if (!(content.get("vitalSigns") instanceof Map<?, ?> rawVitals)) return;
        Map<String, Object> vitals = (Map<String, Object>) rawVitals;
        if (vitals.get("bmi") != null) return;
        BigDecimal heightCm = positiveDecimal(vitals.get("heightCm"));
        BigDecimal weightKg = positiveDecimal(vitals.get("weightKg"));
        if (heightCm == null || weightKg == null) return;
        BigDecimal heightM = heightCm.divide(BigDecimal.valueOf(100), 6, RoundingMode.HALF_UP);
        BigDecimal bmi = weightKg.divide(heightM.multiply(heightM), 1, RoundingMode.HALF_UP);
        vitals.put("bmi", bmi);
    }

    private static BigDecimal positiveDecimal(Object raw) {
        if (raw == null) return null;
        try {
            BigDecimal val = new BigDecimal(raw.toString().trim());
            return val.compareTo(BigDecimal.ZERO) > 0 ? val : null;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private String resolveSignedByName(Long tenantId, String signedBy) {
        if (signedBy == null || signedBy.isBlank()) return "";
        if (identityAccess == null) return signedBy;
        try {
            UserAccountReference ref = identityAccess.findActiveAccount(tenantId, signedBy.trim())
                    .map(acc -> new UserAccountReference(acc.id(), acc.tenantId(), acc.practitionerId(), acc.username(), "ACTIVE"))
                    .orElse(null);
            if (ref == null && signedBy.trim().chars().allMatch(Character::isDigit)) {
                ref = identityAccess.requireAccount(tenantId, Long.parseLong(signedBy.trim()));
            }
            if (ref != null && ref.practitionerId() != null) {
                String fullName = organizations.requireStaff(tenantId, ref.practitionerId()).practitioner().fullName();
                if (fullName != null && !fullName.isBlank()) return fullName;
            }
        } catch (RuntimeException ignored) {
            return signedBy;
        }
        return signedBy;
    }

    private Map<String, Object> residentMap(ResidentDirectory.ResidentSnapshot resident) {
        Map<String, Object> value = new LinkedHashMap<>(); value.put("id", resident.id());
        value.put("healthRecordNo", resident.healthRecordNo()); value.put("fullName", resident.fullName());
        value.put("gender", resident.gender()); value.put("birthDate", resident.birthDate()); value.put("phone", resident.phone());
        return value;
    }
}
