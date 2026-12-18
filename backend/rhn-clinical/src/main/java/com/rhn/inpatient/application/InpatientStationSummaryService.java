package com.rhn.inpatient.application;

import com.rhn.billing.api.InpatientBillingDirectory;
import com.rhn.billing.api.InpatientBillingDirectory.BillingSummarySnapshot;
import com.rhn.healthcore.api.AllergyDirectory;
import com.rhn.healthcore.api.AllergyDirectory.AllergySnapshot;
import com.rhn.healthcore.api.EncounterDiagnosisDirectory;
import com.rhn.healthcore.api.EncounterDiagnosisDirectory.DiagnosisSnapshot;
import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.healthcore.api.ResidentDirectory.ResidentSnapshot;
import com.rhn.inpatient.api.InpatientNursingViews.NursingAssessment;
import com.rhn.inpatient.api.InpatientViews.EpisodeView;
import com.rhn.inpatient.api.InpatientViews.StationPatientSummaryView;
import com.rhn.inpatient.api.InpatientViews.StationSummaryListView;
import com.rhn.inpatient.domain.InpatientEpisodeDetail;
import com.rhn.inpatient.domain.InpatientNursingRecord;
import com.rhn.inpatient.domain.InpatientObservation;
import com.rhn.inpatient.domain.InpatientObservationGroup;
import com.rhn.inpatient.domain.InpatientOrderTask;
import com.rhn.inpatient.domain.InpatientOrderTaskStatus;
import com.rhn.inpatient.domain.InpatientOrderWorkflow;
import com.rhn.inpatient.infrastructure.InpatientEpisodeDetailRepository;
import com.rhn.inpatient.infrastructure.InpatientNursingRecordRepository;
import com.rhn.inpatient.infrastructure.InpatientObservationGroupRepository;
import com.rhn.inpatient.infrastructure.InpatientObservationRepository;
import com.rhn.inpatient.infrastructure.InpatientOrderTaskRepository;
import com.rhn.inpatient.infrastructure.InpatientOrderWorkflowRepository;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.platform.organization.api.StaffView;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import com.rhn.shared.text.Strings;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

@Service
public class InpatientStationSummaryService {
    private static final String DEFAULT_CURRENCY = "CNY";
    private static final String ADMISSION_DIAGNOSIS_STAGE = "ADMISSION";

    private final InpatientApplicationService inpatient;
    private final ResidentDirectory residents;
    private final EncounterDiagnosisDirectory diagnoses;
    private final AllergyDirectory allergies;
    private final InpatientBillingDirectory billing;
    private final OrganizationDirectory organizations;
    private final InpatientEpisodeDetailRepository episodeDetails;
    private final InpatientNursingRecordRepository nursingRecords;
    private final InpatientObservationGroupRepository observationGroups;
    private final InpatientObservationRepository observations;
    private final InpatientOrderWorkflowRepository workflows;
    private final InpatientOrderTaskRepository orderTasks;
    private final JsonCodec jsonCodec;
    private final ExecutionContextProvider contextProvider;

    public InpatientStationSummaryService(
            InpatientApplicationService inpatient,
            ResidentDirectory residents,
            EncounterDiagnosisDirectory diagnoses,
            AllergyDirectory allergies,
            InpatientBillingDirectory billing,
            OrganizationDirectory organizations,
            InpatientEpisodeDetailRepository episodeDetails,
            InpatientNursingRecordRepository nursingRecords,
            InpatientObservationGroupRepository observationGroups,
            InpatientObservationRepository observations,
            InpatientOrderWorkflowRepository workflows,
            InpatientOrderTaskRepository orderTasks,
            JsonCodec jsonCodec,
            ExecutionContextProvider contextProvider) {
        this.inpatient = inpatient;
        this.residents = residents;
        this.diagnoses = diagnoses;
        this.allergies = allergies;
        this.billing = billing;
        this.organizations = organizations;
        this.episodeDetails = episodeDetails;
        this.nursingRecords = nursingRecords;
        this.observationGroups = observationGroups;
        this.observations = observations;
        this.workflows = workflows;
        this.orderTasks = orderTasks;
        this.jsonCodec = jsonCodec;
        this.contextProvider = contextProvider;
    }

    @Transactional(readOnly = true)
    public StationSummaryListView summarize(String status) {
        ExecutionContext context = contextProvider.requireCurrent();
        String effectiveStatus = Strings.trimToNull(status) == null ? "ACTIVE" : status.trim();
        Instant now = Instant.now();
        List<EpisodeView> episodes = inpatient.bootstrap(effectiveStatus, null).episodes();
        if (episodes.isEmpty()) {
            return new StationSummaryListView(now, List.of());
        }

        List<Long> episodeIds = episodes.stream().map(EpisodeView::id).toList();
        List<Long> encounterIds = episodes.stream().map(EpisodeView::encounterId).distinct().toList();
        List<Long> residentIds = episodes.stream().map(EpisodeView::residentId).distinct().toList();

        Map<Long, ResidentSnapshot> residentById = residents.requireSnapshots(context.tenantId(), residentIds);
        Map<Long, InpatientEpisodeDetail> detailByEpisode = episodeDetails
                .findByTenantIdAndEpisodeIdIn(context.tenantId(), episodeIds).stream()
                .collect(Collectors.toMap(InpatientEpisodeDetail::episodeId, value -> value, (a, b) -> a));

        Set<Long> nurseIds = detailByEpisode.values().stream()
                .map(InpatientEpisodeDetail::responsibleNurseId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<Long, String> nurseNames = nurseIds.isEmpty() ? Map.of()
                : organizations.listStaff(context.tenantId()).stream()
                        .filter(staff -> nurseIds.contains(staff.id()))
                        .collect(Collectors.toMap(StaffView::id, StaffView::fullName, (a, b) -> a));

        Map<Long, List<DiagnosisSnapshot>> admissionByEncounter = diagnoses.findActiveDiagnosesByEncounters(
                context.tenantId(), encounterIds, ADMISSION_DIAGNOSIS_STAGE);
        Map<Long, List<DiagnosisSnapshot>> revisedByEncounter = diagnoses.findActiveDiagnosesByEncounters(
                context.tenantId(), encounterIds, "REVISED");
        Map<Long, List<DiagnosisSnapshot>> dischargeByEncounter = diagnoses.findActiveDiagnosesByEncounters(
                context.tenantId(), encounterIds, "DISCHARGE");
        Map<Long, List<AllergySnapshot>> allergyByResident = allergies.activeForResidents(
                context.tenantId(), residentIds);
        Map<Long, BillingSummarySnapshot> billingByEncounter = billing.summarizeAccounts(
                context.tenantId(), encounterIds, DEFAULT_CURRENCY);

        Map<Long, NursingAssessment> assessmentByEpisode = latestAssessments(context.tenantId(), episodeIds);
        Map<Long, BigDecimal> weightByEpisode = latestWeights(context.tenantId(), episodeIds);

        List<InpatientOrderWorkflow> episodeWorkflows = workflows
                .findByTenantIdAndEpisodeIdInOrderByUpdatedAtDesc(context.tenantId(), episodeIds);
        Map<Long, Integer> draftOrdersByEpisode = new HashMap<>();
        Map<Long, Integer> pendingVerificationByEpisode = new HashMap<>();
        Map<Long, Long> episodeByRequest = new HashMap<>();
        for (InpatientOrderWorkflow workflow : episodeWorkflows) {
            episodeByRequest.put(workflow.requestId(), workflow.episodeId());
            if ("DRAFT".equals(workflow.workflowStatus())) {
                draftOrdersByEpisode.merge(workflow.episodeId(), 1, Integer::sum);
            } else if ("SIGNED".equals(workflow.workflowStatus())) {
                pendingVerificationByEpisode.merge(workflow.episodeId(), 1, Integer::sum);
            }
        }

        Map<Long, Integer> pendingTasksByEpisode = new HashMap<>();
        Map<Long, Integer> overdueTasksByEpisode = new HashMap<>();
        if (!episodeByRequest.isEmpty()) {
            List<InpatientOrderTask> plannedTasks = orderTasks.findByTenantIdAndRequestIdInAndStatusOrderByScheduledAtAsc(
                    context.tenantId(), episodeByRequest.keySet(), InpatientOrderTaskStatus.PLANNED);
            for (InpatientOrderTask task : plannedTasks) {
                Long episodeId = episodeByRequest.get(task.requestId());
                if (episodeId == null) continue;
                pendingTasksByEpisode.merge(episodeId, 1, Integer::sum);
                if (task.scheduledAt() != null && task.scheduledAt().isBefore(now)) {
                    overdueTasksByEpisode.merge(episodeId, 1, Integer::sum);
                }
            }
        }

        List<StationPatientSummaryView> items = episodes.stream()
                .map(episode -> assemblePatient(
                        episode,
                        residentById.get(episode.residentId()),
                        detailByEpisode.get(episode.id()),
                        nurseNames,
                        effectiveDiagnosesForSummary(
                                dischargeByEncounter.get(episode.encounterId()),
                                revisedByEncounter.get(episode.encounterId()),
                                admissionByEncounter.get(episode.encounterId())),
                        allergyByResident.getOrDefault(episode.residentId(), List.of()),
                        billingByEncounter.getOrDefault(episode.encounterId(), BillingSummarySnapshot.empty()),
                        assessmentByEpisode.get(episode.id()),
                        weightByEpisode.get(episode.id()),
                        draftOrdersByEpisode.getOrDefault(episode.id(), 0),
                        pendingVerificationByEpisode.getOrDefault(episode.id(), 0),
                        pendingTasksByEpisode.getOrDefault(episode.id(), 0),
                        overdueTasksByEpisode.getOrDefault(episode.id(), 0)))
                .toList();

        return new StationSummaryListView(now, items);
    }

    private static List<DiagnosisSnapshot> effectiveDiagnosesForSummary(
            List<DiagnosisSnapshot> discharge,
            List<DiagnosisSnapshot> revised,
            List<DiagnosisSnapshot> admission) {
        if (discharge != null && !discharge.isEmpty()) return discharge;
        if (revised != null && !revised.isEmpty()) return revised;
        return admission == null ? List.of() : admission;
    }

    private StationPatientSummaryView assemblePatient(
            EpisodeView episode,
            ResidentSnapshot resident,
            InpatientEpisodeDetail detail,
            Map<Long, String> nurseNames,
            List<DiagnosisSnapshot> encounterDiagnoses,
            List<AllergySnapshot> residentAllergies,
            BillingSummarySnapshot billingSummary,
            NursingAssessment assessment,
            BigDecimal latestWeightKg,
            int draftOrderCount,
            int pendingVerificationOrderCount,
            int pendingTaskCount,
            int overdueTaskCount) {
        Long nurseId = detail == null ? null : detail.responsibleNurseId();
        String nurseName = nurseId == null ? null : nurseNames.get(nurseId);
        DiagnosisSnapshot primaryDiagnosis = pickPrimaryDiagnosis(encounterDiagnoses);
        AllergySummary allergy = summarizeAllergies(residentAllergies);
        String fallRisk = assessment == null ? null : Strings.trimToNull(assessment.fallRiskLevel());
        String pressureRisk = assessment == null ? null : Strings.trimToNull(assessment.pressureInjuryRiskLevel());
        List<String> riskFlags = collectRiskFlags(assessment, fallRisk, pressureRisk);

        return new StationPatientSummaryView(
                episode.id(),
                episode.encounterId(),
                episode.residentId(),
                resident == null ? null : Strings.trimToNull(resident.phone()),
                nurseId,
                nurseName,
                primaryDiagnosis == null ? null : primaryDiagnosis.code(),
                primaryDiagnosis == null ? null : primaryDiagnosis.display(),
                allergy.status(),
                allergy.substances(),
                fallRisk,
                pressureRisk,
                riskFlags,
                billingSummary.depositAmount(),
                billingSummary.totalChargeAmount(),
                billingSummary.balanceAmount(),
                billingSummary.arrears(),
                latestWeightKg,
                draftOrderCount,
                pendingVerificationOrderCount,
                pendingTaskCount,
                overdueTaskCount);
    }

    private Map<Long, NursingAssessment> latestAssessments(Long tenantId, List<Long> episodeIds) {
        List<InpatientNursingRecord> records = nursingRecords
                .findByTenantIdAndEpisodeIdInAndRecordTypeOrderByOccurredAtDescIdDesc(tenantId, episodeIds, "ASSESSMENT");
        Map<Long, NursingAssessment> result = new LinkedHashMap<>();
        for (InpatientNursingRecord record : records) {
            if (result.containsKey(record.episodeId())) continue;
            if (Strings.trimToNull(record.assessmentJson()) == null) continue;
            result.put(record.episodeId(), jsonCodec.read(record.assessmentJson(), NursingAssessment.class));
        }
        return result;
    }

    private Map<Long, BigDecimal> latestWeights(Long tenantId, List<Long> episodeIds) {
        List<InpatientObservationGroup> groups = observationGroups
                .findByTenantIdAndEpisodeIdInOrderByMeasuredAtDescIdDesc(tenantId, episodeIds);
        if (groups.isEmpty()) return Map.of();
        Map<Long, List<InpatientObservation>> byGroup = new LinkedHashMap<>();
        observations.findByTenantIdAndObservationGroupIdInOrderByObservationGroupIdAscIdAsc(
                        tenantId, groups.stream().map(InpatientObservationGroup::id).toList())
                .forEach(item -> byGroup.computeIfAbsent(item.observationGroupId(), ignored -> new ArrayList<>()).add(item));
        Map<Long, BigDecimal> result = new LinkedHashMap<>();
        for (InpatientObservationGroup group : groups) {
            if (result.containsKey(group.episodeId())) continue;
            for (InpatientObservation item : byGroup.getOrDefault(group.id(), List.of())) {
                if ("BODY_WEIGHT".equals(item.observationCode()) && item.valueNumber() != null) {
                    result.put(group.episodeId(), item.valueNumber());
                    break;
                }
            }
        }
        return result;
    }

    private static DiagnosisSnapshot pickPrimaryDiagnosis(List<DiagnosisSnapshot> list) {
        if (list == null || list.isEmpty()) return null;
        return list.stream()
                .filter(value -> "PRIMARY".equals(value.diagnosisType()))
                .findFirst()
                .orElse(list.get(0));
    }

    private static AllergySummary summarizeAllergies(List<AllergySnapshot> list) {
        if (list == null || list.isEmpty()) return new AllergySummary("UNRECORDED", List.of());
        Set<String> substances = new LinkedHashSet<>();
        boolean hasNoKnown = false;
        for (AllergySnapshot item : list) {
            if ("ALLERGY".equals(item.assertionType())) {
                String label = Strings.trimToNull(item.substanceDisplay());
                if (label != null) substances.add(label);
            } else if ("NO_KNOWN_ALLERGY".equals(item.assertionType())
                    || "NO_KNOWN_DRUG_ALLERGY".equals(item.assertionType())) {
                hasNoKnown = true;
            }
        }
        if (!substances.isEmpty()) {
            return new AllergySummary("ALLERGY", List.copyOf(substances));
        }
        return new AllergySummary(hasNoKnown ? "NO_KNOWN" : "UNRECORDED", List.of());
    }

    private static List<String> collectRiskFlags(NursingAssessment assessment, String fallRisk, String pressureRisk) {
        Set<String> flags = new LinkedHashSet<>();
        if ("HIGH".equalsIgnoreCase(fallRisk)) flags.add("跌倒高风险");
        if ("HIGH".equalsIgnoreCase(pressureRisk)) flags.add("压疮高风险");
        if (assessment != null && assessment.riskFlags() != null) {
            for (String item : assessment.riskFlags()) {
                String trimmed = Strings.trimToNull(item);
                if (trimmed != null) flags.add(trimmed);
            }
        }
        return List.copyOf(flags);
    }

    private record AllergySummary(String status, List<String> substances) {
    }
}
