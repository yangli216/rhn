package com.rhn.outpatient.ordering;

import com.rhn.healthcore.api.OutpatientNotePrintEnricher;
import com.rhn.outpatient.api.EncounterDirectory;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Service
class OutpatientNotePrintEnricherImpl implements OutpatientNotePrintEnricher {
    private final EncounterDirectory encounters;
    private final MedicationRequestRepository medicationRequests;
    private final ServiceRequestRepository serviceRequests;
    private final ServiceRequestSiteRepository serviceRequestSites;

    OutpatientNotePrintEnricherImpl(EncounterDirectory encounters,
                                    MedicationRequestRepository medicationRequests,
                                    ServiceRequestRepository serviceRequests,
                                    ServiceRequestSiteRepository serviceRequestSites) {
        this.encounters = encounters;
        this.medicationRequests = medicationRequests;
        this.serviceRequests = serviceRequests;
        this.serviceRequestSites = serviceRequestSites;
    }

    @Override
    public Enrichment enrich(Long tenantId, Long encounterId) {
        if (tenantId == null || encounterId == null) return Enrichment.EMPTY;
        Instant visitedAt = resolveVisitedAt(encounterId);
        List<MedicationRequest> activeMeds = medicationRequests
                .findByTenantIdAndEncounterIdOrderByAuthoredAtDesc(tenantId, encounterId).stream()
                .filter(item -> item.status() == MedicationRequestStatus.ACTIVE)
                .sorted(Comparator.comparing(MedicationRequest::authoredAt, Comparator.nullsLast(Comparator.naturalOrder()))
                        .thenComparing(MedicationRequest::id, Comparator.nullsLast(Comparator.naturalOrder())))
                .toList();
        List<Map<String, Object>> medicationRows = PrescriptionPrintDataProvider.toMedicationMaps(activeMeds);

        List<ServiceRequest> activeServices = serviceRequests
                .findByTenantIdAndEncounterIdAndStatusOrderByAuthoredAtAscIdAsc(
                        tenantId, encounterId, ServiceRequestStatus.ACTIVE);
        List<Map<String, Object>> serviceRows = activeServices.stream()
                .map(req -> toServiceRow(tenantId, req))
                .toList();
        return new Enrichment(visitedAt, medicationRows, serviceRows);
    }

    private Instant resolveVisitedAt(Long encounterId) {
        try {
            EncounterDirectory.EncounterServiceSnapshot snap = encounters.requireOrganizationAccessibleService(encounterId);
            if (snap.startedAt() != null) return snap.startedAt();
            return snap.encounter() == null ? null : snap.encounter().registeredAt();
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private Map<String, Object> toServiceRow(Long tenantId, ServiceRequest request) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("serviceTypeText", serviceTypeText(request.serviceTypeSnapshot()));
        row.put("itemName", request.itemNameSnapshot());
        String bodySite = serviceRequestSites.findByTenantIdAndRequestIdOrderByLineNoAsc(tenantId, request.id()).stream()
                .map(ServiceRequestSite::name)
                .collect(Collectors.joining("、"));
        row.put("bodySiteText", bodySite.isBlank() ? "-" : bodySite);
        String qty = request.quantity() == null
                ? ""
                : request.quantity().stripTrailingZeros().toPlainString()
                        + (request.unitCodeSnapshot() == null ? "" : " " + request.unitCodeSnapshot());
        row.put("quantityText", qty.trim());
        row.put("clinicalDescription", request.clinicalDescription() == null || request.clinicalDescription().isBlank()
                ? "-" : request.clinicalDescription());
        return row;
    }

    private static String serviceTypeText(String serviceType) {
        if (serviceType == null) return "处置";
        return switch (serviceType) {
            case "LABORATORY" -> "检验";
            case "EXAMINATION" -> "检查";
            case "TREATMENT" -> "治疗";
            default -> "处置";
        };
    }
}
