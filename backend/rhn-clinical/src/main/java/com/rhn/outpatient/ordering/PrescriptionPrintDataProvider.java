package com.rhn.outpatient.ordering;

import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.outpatient.api.EncounterDirectory;
import com.rhn.platform.organization.api.DepartmentView;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.platform.organization.api.OrganizationView;
import com.rhn.platform.printing.api.PrintDataProvider;
import com.rhn.platform.printing.api.PrintDataRequest;
import com.rhn.platform.printing.api.PrintDataSnapshot;
import com.rhn.platform.printing.api.PrintTaskCodes;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
class PrescriptionPrintDataProvider implements PrintDataProvider {
    private final OrderDocumentInfoSupport documentInfoSupport;
    private final PrescriptionRepository repository;
    private final MedicationRequestService medications;
    private final EncounterDirectory encounters;
    private final ResidentDirectory residents;
    private final OrganizationDirectory organizations;

    PrescriptionPrintDataProvider(PrescriptionRepository repository, MedicationRequestService medications,
                                  EncounterDirectory encounters, ResidentDirectory residents,
                                  OrganizationDirectory organizations, OrderDocumentInfoSupport documentInfoSupport) {
        this.documentInfoSupport = documentInfoSupport;
        this.repository = repository; this.medications = medications; this.encounters = encounters;
        this.residents = residents; this.organizations = organizations;
    }

    @Override public String providerCode() { return "PRESCRIPTION"; }

    @Override
    public PrintDataSnapshot load(PrintDataRequest request) {
        if (!PrintTaskCodes.OUTPATIENT_WESTERN_PRESCRIPTION.equals(request.taskCode())) {
            throw conflict("PRINT_TASK_SOURCE_MISMATCH", "处方数据提供器不支持当前打印任务");
        }
        if (request.source().encounterId() == null) {
            throw conflict("PRINT_ENCOUNTER_REQUIRED", "处方打印必须提供就诊标识");
        }
        EncounterDirectory.EncounterSnapshot encounter = encounters.requireAccessible(request.source().encounterId());
        Prescription prescription = repository.findByIdAndTenantId(request.source().sourceId(), encounter.tenantId())
                .filter(value -> value.encounterId().equals(encounter.id()))
                .orElseThrow(() -> notFound("PRESCRIPTION_NOT_FOUND", "未找到当前就诊的处方"));
        if (prescription.status() != PrescriptionStatus.ACTIVE) {
            throw conflict("PRINT_SOURCE_NOT_FINAL", "只有已提交且未撤销的处方可以生成正式打印文件");
        }
        List<MedicationRequest> items = medications.prescriptionRequests(encounter.tenantId(), prescription.id());
        if (items.isEmpty() || items.stream().anyMatch(item -> item.status() != MedicationRequestStatus.ACTIVE)) {
            throw conflict("PRINT_SOURCE_NOT_FINAL", "处方药品明细尚未全部生效，不能打印");
        }
        ResidentDirectory.ResidentSnapshot resident = residents.requireSnapshot(prescription.residentId());
        OrganizationView organization = organizations.requireOrganization(encounter.tenantId(), prescription.performerOrganizationId());
        DepartmentView department = organizations.requireDepartment(encounter.tenantId(),
                prescription.performerOrganizationId(), prescription.performerDepartmentId());
        String categoryCode = prescription.categoryCode();
        String title = "HERBAL".equalsIgnoreCase(categoryCode) ? "中药饮片处方笺"
                : "CHINESE_PATENT".equalsIgnoreCase(categoryCode) ? "中成药处方笺"
                : "门诊处方笺";
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("title", title);
        payload.put("categoryCode", categoryCode);
        payload.put("organizationName", organization.name());
        payload.put("departmentName", department.name());
        payload.put("encounterNo", encounter.encounterNo());
        payload.put("resident", residentMap(resident));
        payload.put("prescriptionNo", prescription.groupNo());
        payload.put("authoredAt", prescription.authoredAt());
        payload.put("authoredBy", prescription.authoredBy());
        payload.put("submittedAt", prescription.submittedAt());
        payload.put("submittedBy", prescription.submittedBy());
        OrderDocumentInfo docInfo = documentInfoSupport.read(prescription.documentInfoJson());
        payload.put("documentInfo", docInfo);
        payload.put("note", documentInfoSupport.appendPrescriptionSummary(prescription.note(), prescription.documentInfoJson()));

        List<Map<String, Object>> diagnosesList = new ArrayList<>();
        if (docInfo.diagnoses() != null && !docInfo.diagnoses().isEmpty()) {
            for (OrderDocumentInfo.DiagnosisLink link : docInfo.diagnoses()) {
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("code", link.code());
                item.put("display", link.display());
                item.put("primary", link.primary());
                diagnosesList.add(item);
            }
        } else {
            var pharmacySnapshot = encounters.requireForPharmacy(encounter.tenantId(), encounter.id());
            if (pharmacySnapshot.diagnoses() != null) {
                for (EncounterDirectory.DiagnosisSnapshot item : pharmacySnapshot.diagnoses()) {
                    Map<String, Object> d = new LinkedHashMap<>();
                    d.put("code", item.code());
                    d.put("display", item.display());
                    d.put("primary", "PRIMARY".equalsIgnoreCase(item.type()));
                    diagnosesList.add(d);
                }
            }
        }
        payload.put("diagnoses", diagnosesList);
        payload.put("medications", toMedicationMaps(items));
        if (!items.isEmpty() && items.stream().allMatch(item -> item.totalAmount() != null)) {
            payload.put("totalAmount", items.stream().map(MedicationRequest::totalAmount)
                    .reduce(java.math.BigDecimal.ZERO, java.math.BigDecimal::add));
        }

        String fileName = ("HERBAL".equalsIgnoreCase(categoryCode) ? "中药饮片处方-" : "门诊处方-")
                + prescription.groupNo() + ".pdf";
        return new PrintDataSnapshot("Prescription", prescription.id(), prescription.revision(),
                prescription.residentId(), prescription.encounterId(), prescription.performerOrganizationId(),
                prescription.performerDepartmentId(), fileName, payload);
    }

    static List<Map<String, Object>> toMedicationMaps(List<MedicationRequest> medications) {
        List<Map<String, Object>> result = new ArrayList<>();
        medications.forEach(item -> {
            Map<String, Object> value = new LinkedHashMap<>();
            value.put("medicationName", item.medicationNameSnapshot());
            value.put("medicationCode", item.medicationCodeSnapshot());
            value.put("productName", item.localNameSnapshot());
            value.put("specification", item.packageSpecSnapshot() == null ? item.preparationSpecSnapshot() : item.packageSpecSnapshot());
            value.put("quantity", item.quantity());
            String unit = item.packageUnitNameSnapshot();
            if (unit == null || unit.isBlank() || unit.matches("[A-Za-z_]+")) {
                unit = resolveUnitName(item.quantityUnit());
            }
            value.put("quantityUnit", unit);
            value.put("doseValue", item.doseValue());
            value.put("doseUnit", item.doseUnit());
            value.put("durationValue", item.durationValue());
            value.put("durationUnit", item.durationUnit());
            value.put("routeCode", item.routeCode());
            value.put("routeName", item.routeNameSnapshot());
            value.put("frequencyCode", item.frequencyCode());
            value.put("frequencyName", item.frequencyNameSnapshot());
            value.put("instruction", item.medicationInstruction());
            value.put("totalAmount", item.totalAmount());
            result.add(value);
        });
        return List.copyOf(result);
    }

    private static String resolveUnitName(String rawUnit) {
        if (rawUnit == null || rawUnit.isBlank()) return "单位";
        String trimmed = rawUnit.trim();
        if (trimmed.chars().anyMatch(c -> Character.UnicodeScript.of(c) == Character.UnicodeScript.HAN)) {
            return trimmed;
        }
        return switch (trimmed.toUpperCase(java.util.Locale.ROOT)) {
            case "BOX" -> "盒";
            case "BOTTLE" -> "瓶";
            case "BAG" -> "袋";
            case "VIAL", "TUBE" -> "支";
            case "AMP", "AMPOULE" -> "支";
            case "PIECE", "TAB", "TABLET" -> "片";
            case "CAP", "CAPSULE" -> "粒";
            case "STRIP" -> "板";
            case "PACK", "PKG" -> "包";
            case "DOSE" -> "剂";
            case "ITEM" -> "项";
            case "EA" -> "个";
            default -> trimmed;
        };
    }

    private Map<String, Object> residentMap(ResidentDirectory.ResidentSnapshot resident) {
        Map<String, Object> value = new LinkedHashMap<>(); value.put("id", resident.id());
        value.put("healthRecordNo", resident.healthRecordNo()); value.put("fullName", resident.fullName());
        value.put("gender", resident.gender()); value.put("birthDate", resident.birthDate()); value.put("phone", resident.phone());
        return value;
    }
}
