package com.rhn.inpatient.application;

import com.rhn.shared.time.BusinessTime;
import com.rhn.platform.numbering.api.BusinessNumberGenerator;
import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.healthcore.api.ResidentDirectory.ResidentSnapshot;
import com.rhn.healthcore.api.EncounterDiagnosisDirectory;
import com.rhn.healthcore.api.EncounterDiagnosisDirectory.DiagnosisInput;
import com.rhn.healthcore.api.EncounterDiagnosisDirectory.ReplaceDiagnosesCommand;
import com.rhn.inpatient.api.InpatientViews.AdmissionDepartmentOptionView;
import com.rhn.inpatient.api.InpatientViews.AdmissionOptionsView;
import com.rhn.inpatient.api.InpatientViews.AdmissionPractitionerOptionView;
import com.rhn.inpatient.api.InpatientViews.AdmissionWardOptionView;
import com.rhn.inpatient.api.InpatientViews.BedView;
import com.rhn.inpatient.api.InpatientViews.BootstrapView;
import com.rhn.inpatient.api.InpatientViews.EncounterLocationHistoryView;
import com.rhn.inpatient.api.InpatientViews.EpisodeView;
import com.rhn.inpatient.api.InpatientViews.InsuranceRegistrationView;
import com.rhn.inpatient.api.InpatientViews.DischargeReadinessView;
import com.rhn.inpatient.api.InpatientViews.DischargeDiagnosisListView;
import com.rhn.inpatient.api.InpatientViews.DischargeDiagnosisView;
import com.rhn.inpatient.api.InpatientViews.AdmissionDiagnosisListView;
import com.rhn.inpatient.api.InpatientViews.AdmissionDiagnosisView;
import com.rhn.inpatient.api.InpatientViews.RevisedDiagnosisListView;
import com.rhn.inpatient.domain.CareEpisode;
import com.rhn.inpatient.domain.CareEpisodeStatus;
import com.rhn.inpatient.domain.EncounterLocationHistory;
import com.rhn.inpatient.domain.EncounterLocationHistoryStatus;
import com.rhn.inpatient.domain.InpatientAppointment;
import com.rhn.inpatient.domain.InpatientBedOccupancy;
import com.rhn.inpatient.domain.InpatientBedProfile;
import com.rhn.inpatient.domain.InpatientEncounter;
import com.rhn.inpatient.domain.InpatientEpisodeDetail;
import com.rhn.inpatient.domain.InpatientEvent;
import com.rhn.inpatient.domain.InpatientRoomProfile;
import com.rhn.inpatient.domain.InpatientWardDepartment;
import com.rhn.inpatient.domain.ServiceLocation;
import com.rhn.inpatient.infrastructure.CareEpisodeRepository;
import com.rhn.inpatient.infrastructure.EncounterLocationHistoryRepository;
import com.rhn.inpatient.infrastructure.InpatientBedOccupancyRepository;
import com.rhn.inpatient.infrastructure.InpatientBedProfileRepository;
import com.rhn.inpatient.infrastructure.InpatientEncounterRepository;
import com.rhn.inpatient.infrastructure.InpatientEpisodeDetailRepository;
import com.rhn.inpatient.infrastructure.InpatientEventRepository;
import com.rhn.inpatient.infrastructure.InpatientRoomProfileRepository;
import com.rhn.inpatient.infrastructure.InpatientWardDepartmentRepository;
import com.rhn.inpatient.infrastructure.ServiceLocationRepository;
import com.rhn.inpatient.application.InpatientTemperatureChartService.SystemChartEventCommand;
import com.rhn.platform.masterdata.api.CatalogLifecycleDirectory;
import com.rhn.platform.masterdata.api.CatalogLifecycleDirectory.CatalogOperationalSnapshot;
import com.rhn.platform.organization.api.DepartmentBusinessPolicy;
import com.rhn.platform.organization.api.DepartmentView;
import com.rhn.platform.identityaccess.api.IdentityAccessDirectory;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.platform.organization.api.PositionStaffRef;
import com.rhn.platform.organization.api.StaffDetailView;
import com.rhn.platform.organization.api.StaffView;
import com.rhn.platform.dictionary.api.DictionaryDirectory;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.id.GlobalIds;
import com.rhn.shared.json.JsonCodec;
import com.rhn.platform.idempotency.IdempotencyService;
import com.rhn.shared.text.Strings;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.LinkedHashSet;
import java.util.function.Function;
import java.util.stream.Collectors;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.forbidden;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class InpatientApplicationService {
    private static final Set<CareEpisodeStatus> ACTIVE_EPISODE_STATUSES = Set.of(
            CareEpisodeStatus.PLANNED, CareEpisodeStatus.PENDING_BED, CareEpisodeStatus.ADMITTED,
            CareEpisodeStatus.ON_LEAVE, CareEpisodeStatus.DISCHARGE_PENDING);
    private static final Set<String> BED_OPERATIONAL_STATUSES = Set.of(
            "AVAILABLE", "CLEANING", "BLOCKED", "MAINTENANCE");
    private static final Set<String> ADMISSION_SOURCE_CODES = Set.of(
            "OUTPATIENT", "EMERGENCY", "REFERRAL", "DIRECT");
    private static final Set<String> ADMISSION_METHOD_CODES = Set.of(
            "WALKING", "WHEELCHAIR", "STRETCHER", "AMBULANCE");
    private static final Set<String> CONDITION_CODES = Set.of(
            "GENERAL", "URGENT", "CRITICAL");
    private static final Set<String> NURSING_LEVEL_CODES = Set.of(
            "SPECIAL", "LEVEL_I", "LEVEL_II", "LEVEL_III");
    private static final Set<String> PAYMENT_METHOD_CODES = Set.of(
            "SELF_PAY", "BASIC_MEDICAL_INSURANCE", "COMMERCIAL_INSURANCE", "OTHER");
    private static final LocalDate MIN_ADMISSION_DATE = LocalDate.of(2000, 1, 1);

    private final BusinessNumberGenerator numbers;
    private final ExecutionContextProvider contextProvider;
    private final ResidentDirectory residents;
    private final OrganizationDirectory organizations;
    private final IdentityAccessDirectory identities;
    private final DictionaryDirectory dictionaries;
    private final ServiceLocationRepository locations;
    private final InpatientBedProfileRepository bedProfiles;
    private final CareEpisodeRepository episodes;
    private final InpatientEpisodeDetailRepository episodeDetails;
    private final InpatientEncounterRepository encounters;
    private final InpatientBedOccupancyRepository occupancies;
    private final EncounterLocationHistoryRepository locationHistories;
    private final InpatientEventRepository events;
    private final InpatientTemperatureChartService temperatureChart;
    private final InpatientDischargeReadinessService dischargeReadiness;
    private final EncounterDiagnosisDirectory encounterDiagnoses;
    private final IdempotencyService idempotency;
    private final JsonCodec jsonCodec;
    private final InpatientInsuranceRegistrationService insuranceRegistrations;
    private final InpatientAppointmentService appointmentService;
    private final InpatientRoomProfileRepository roomProfiles;
    private final InpatientWardDepartmentRepository wardDepartments;
    private final InpatientWardBedService wardBedService;
    private final CatalogLifecycleDirectory catalog;

    public InpatientApplicationService(
            ExecutionContextProvider contextProvider,
            ResidentDirectory residents,
            OrganizationDirectory organizations,
            IdentityAccessDirectory identities,
            DictionaryDirectory dictionaries,
            ServiceLocationRepository locations,
            InpatientBedProfileRepository bedProfiles,
            CareEpisodeRepository episodes,
            InpatientEpisodeDetailRepository episodeDetails,
            InpatientEncounterRepository encounters,
            InpatientBedOccupancyRepository occupancies,
            EncounterLocationHistoryRepository locationHistories,
            InpatientEventRepository events,
            InpatientTemperatureChartService temperatureChart,
            InpatientDischargeReadinessService dischargeReadiness,
            EncounterDiagnosisDirectory encounterDiagnoses,
            IdempotencyService idempotency,
            JsonCodec jsonCodec, BusinessNumberGenerator numbers,
            InpatientInsuranceRegistrationService insuranceRegistrations,
            InpatientAppointmentService appointmentService,
            InpatientRoomProfileRepository roomProfiles,
            InpatientWardDepartmentRepository wardDepartments,
            InpatientWardBedService wardBedService,
            CatalogLifecycleDirectory catalog) {
        this.insuranceRegistrations = insuranceRegistrations;
        this.appointmentService = appointmentService;
        this.roomProfiles = roomProfiles;
        this.wardDepartments = wardDepartments;
        this.wardBedService = wardBedService;
        this.catalog = catalog;
        this.numbers = numbers;
        this.contextProvider = contextProvider;
        this.residents = residents;
        this.organizations = organizations;
        this.identities = identities;
        this.dictionaries = dictionaries;
        this.locations = locations;
        this.bedProfiles = bedProfiles;
        this.episodes = episodes;
        this.episodeDetails = episodeDetails;
        this.encounters = encounters;
        this.occupancies = occupancies;
        this.locationHistories = locationHistories;
        this.events = events;
        this.temperatureChart = temperatureChart;
        this.dischargeReadiness = dischargeReadiness;
        this.encounterDiagnoses = encounterDiagnoses;
        this.idempotency = idempotency;
        this.jsonCodec = jsonCodec;
    }

    @Transactional(readOnly = true)
    public BootstrapView bootstrap(String status, String keyword) {
        ExecutionContext context = requireContext();
        Collection<CareEpisodeStatus> statuses = "ALL".equals(normalize(status))
                ? Set.of(CareEpisodeStatus.ADMITTED, CareEpisodeStatus.DISCHARGED)
                : Set.of(CareEpisodeStatus.ADMITTED);
        List<EpisodeView> episodeViews = episodeViews(context, statuses).stream()
                .filter(value -> matches(value, keyword))
                .toList();
        return new BootstrapView(bedViews(context), episodeViews);
    }

    @Transactional(readOnly = true)
    public List<EpisodeView> activeWardEpisodes(Long wardId) {
        ExecutionContext context = requireContext();
        return episodeViews(context, Set.of(CareEpisodeStatus.ADMITTED, CareEpisodeStatus.DISCHARGE_PENDING))
                .stream().filter(episode -> wardId.equals(episode.wardId())
                        && context.departmentId().equals(episode.departmentId())).toList();
    }

    @Transactional
    public EpisodeView admit(AdmissionCommand input) {
        ExecutionContext context = requireAction("INPATIENT.ACCESS");
        String commandCode = requireCommand(input.commandCode());
        EpisodeView replay = replayEpisode(context, commandCode);
        if (replay != null) return replay;

        String admissionSourceCode = requireEnumCode(input.admissionSourceCode(), ADMISSION_SOURCE_CODES,
                "INPATIENT_ADMISSION_SOURCE_REQUIRED", "请选择有效的入院途径");
        String admissionTypeCode = deriveAdmissionTypeCode(input.admissionTypeCode(), admissionSourceCode);
        String admissionMethodCode = requireEnumCode(input.admissionMethodCode(), ADMISSION_METHOD_CODES,
                "INPATIENT_ADMISSION_METHOD_REQUIRED", "请选择有效的入院方式");
        String conditionCode = requireEnumCode(input.conditionCode(), CONDITION_CODES,
                "INPATIENT_CONDITION_REQUIRED", "请选择有效的入院病情");
        String nursingLevelCode = requireEnumCode(input.nursingLevelCode(), NURSING_LEVEL_CODES,
                "INPATIENT_NURSING_LEVEL_REQUIRED", "请选择有效的护理级别");
        String paymentMethodCode = requireEnumCode(input.paymentMethodCode(), PAYMENT_METHOD_CODES,
                "INPATIENT_PAYMENT_METHOD_REQUIRED", "请选择有效的付费方式");
        String referralOrganizationName = "REFERRAL".equals(admissionSourceCode)
                ? Strings.trimToNull(input.referralOrganizationName()) : null;
        String contactRelationship = requireContactRelationship(context, input.emergencyContactRelationship());

        ResidentSnapshot resident = residents.requireSnapshotForUpdate(input.residentId());
        if (resident.deceased()) throw badRequest("INPATIENT_RESIDENT_DECEASED", "已死亡居民不能办理入院");
        Long actorId = requireActor(context);
        InpatientAppointment importedAppointment = null;
        if (input.appointmentId() != null) {
            importedAppointment = appointmentService.lockForAdmissionImport(
                    context, input.appointmentId(), resident.id(), actorId);
        }
        if (episodes.existsByTenantIdAndResidentIdAndEpisodeTypeAndStatusIn(
                context.tenantId(), resident.id(), "INPATIENT", ACTIVE_EPISODE_STATUSES)) {
            throw conflict("INPATIENT_ALREADY_ADMITTED", "该居民已有在院记录");
        }

        DepartmentView admissionDepartment = requireAdmissionDepartment(context, input.admissionDepartmentId());
        if (input.wardId() == null) throw badRequest("INPATIENT_WARD_REQUIRED", "请选择入院病区");
        ServiceLocation ward = wardBedService.lockWard(context, input.wardId());
        if (!isLocationEffective(ward, BusinessTime.today()) || ward.departmentId() == null) {
            throw badRequest("INPATIENT_WARD_INVALID", "入院病区必须是本机构已启用的病区");
        }
        DepartmentView wardDepartment = requireNursingDepartment(context, ward.departmentId());
        requireWardDepartmentLink(context, admissionDepartment.id(), ward.id());
        Long attendingPractitionerId = requireAttendingPractitioner(context, input.primaryPractitionerId());
        // 床位可选：提供时必须可用、三级有效、与病房及床位性别限制匹配、未被占用，且属于所选病区。
        InpatientBedProfile selectedBed = null;
        ServiceLocation bedLocation = null;
        if (input.bedId() != null) {
            selectedBed = requireAvailableBed(context, input.bedId(), resident.gender());
            bedLocation = requireAssignableBedHierarchy(context, selectedBed, resident.gender());
            requireBedInWard(context, bedLocation, ward);
            if (occupancies.findByTenantIdAndBedLocationId(context.tenantId(), bedLocation.id()).isPresent()) {
                throw conflict("INPATIENT_BED_OCCUPIED", "该床位已被占用");
            }
        }
        Long bedLocationId = bedLocation == null ? null : bedLocation.id();
        Long effectiveResponsibleNurseId = input.responsibleNurseId() != null
                ? input.responsibleNurseId()
                : (selectedBed != null ? selectedBed.responsibleNurseId() : null);

        Instant admittedAt = input.admittedAt() == null ? Instant.now() : input.admittedAt();
        validateAdmissionTime(admittedAt, resident.birthDate());

        String effectiveAdmissionReason = Strings.trimToNull(input.admissionReason());
        if (effectiveAdmissionReason == null && importedAppointment != null) {
            effectiveAdmissionReason = fallbackUncodedAppointmentDiagnosisReason(importedAppointment);
        }

        // 收治/主治医师仅在显式选择时写入；严禁将窗口登记员（context.practitionerId）冒充主治医师。
        // InpatientEncounter.departmentId 保持为病区护理单元，确保病区看板、护理、医嘱与药房供药路由兼容；临床入院科室记录在 InpatientEpisodeDetail.admissionDepartmentId。
        CareEpisode episode = episodes.save(new CareEpisode(
                context.tenantId(), resident.id(), context.organizationId(), numbers.next("inpatient-episode"),
                attendingPractitionerId, actorId, admittedAt));
        InpatientEncounter encounter = encounters.save(new InpatientEncounter(
                context.tenantId(), resident.id(), numbers.next("inpatient-encounter"), context.organizationId(),
                wardDepartment.id(), episode.id(), bedLocationId, attendingPractitionerId, admittedAt));
        episodeDetails.save(new InpatientEpisodeDetail(
                episode.id(), context.tenantId(), admissionTypeCode,
                admissionSourceCode, bedLocationId == null ? ward.id() : bedLocationId,
                effectiveAdmissionReason,
                nursingLevelCode, optionalCode(input.dietCode()),
                bedLocation == null ? null : bedLocation.name(), effectiveResponsibleNurseId, admissionMethodCode,
                conditionCode, paymentMethodCode,
                referralOrganizationName, Strings.trimToNull(input.emergencyContactName()),
                contactRelationship, Strings.trimToNull(input.emergencyContactPhone()),
                Strings.trimToNull(input.admissionNote()), admissionDepartment.id(), ward.id()));
        if (bedLocation != null) {
            occupancies.save(new InpatientBedOccupancy(
                    context.tenantId(), bedLocation.id(), episode.id(), encounter.id(), resident.id(), admittedAt));
            locationHistories.save(newLocationHistory(
                    context, encounter.id(), bedLocation, "入院分床", actorId, admittedAt));
        }
        events.save(new InpatientEvent(
                context.tenantId(), episode.id(), encounter.id(), "ADMITTED", null, "ADMITTED",
                null, bedLocationId, commandCode, effectiveAdmissionReason, actorId));
        temperatureChart.appendSystemEvent(new SystemChartEventCommand(
                context.tenantId(), episode.id(), encounter.id(), "ADMISSION", episode.startAt(),
                null, bedLocationId,
                "入院", commandCode + ":CHART", actorId));
        if (input.initialDiagnoses() != null && !input.initialDiagnoses().isEmpty()) {
            List<DiagnosisInput> normalized = normalizeDiagnoses(input.initialDiagnoses(), "入院");
            encounterDiagnoses.replaceActiveDiagnoses(new ReplaceDiagnosesCommand(
                    context.tenantId(), encounter.id(), "ADMISSION", normalized,
                    attendingPractitionerId, actorId,
                    importedAppointment != null ? "由住院预约调入并确认" : "入院登记录入"));
        } else if (importedAppointment != null) {
            seedAdmissionDiagnosesFromAppointment(context, encounter.id(), importedAppointment, attendingPractitionerId, actorId);
        }
        if (importedAppointment != null) {
            appointmentService.completeAdmission(importedAppointment, episode.id(), actorId);
        } else {
            appointmentService.closeActiveOnManualAdmission(context, resident.id(), actorId);
        }
        return episodeView(context, episode);
    }

    private String fallbackUncodedAppointmentDiagnosisReason(InpatientAppointment appointment) {
        String uncoded = appointmentService.extractDiagnoses(appointment).stream()
                .filter(diag -> Strings.trimToNull(diag.code()) == null && Strings.trimToNull(diag.display()) != null)
                .map(diag -> diag.display().trim())
                .distinct()
                .collect(Collectors.joining("、"));
        if (uncoded.isEmpty()) return null;
        String text = "门诊诊断：" + uncoded;
        return text.length() > 1000 ? text.substring(0, 1000) : text;
    }

    private void seedAdmissionDiagnosesFromAppointment(
            ExecutionContext context, Long inpatientEncounterId, InpatientAppointment appointment,
            Long attendingPractitionerId, Long actorId) {
        List<DiagnosisInput> inputs = appointmentService.extractDiagnoses(appointment).stream()
                .filter(diag -> Strings.trimToNull(diag.code()) != null && Strings.trimToNull(diag.display()) != null)
                .map(diag -> new DiagnosisInput(
                        diag.code().trim().toUpperCase(Locale.ROOT),
                        diag.display().trim(),
                        diag.diagnosisType(),
                        diag.verificationStatus(),
                        diag.conceptId(),
                        diag.diagnosisDomain()))
                .toList();
        if (inputs.isEmpty()) return;
        // 去重并保证最多一条主要诊断，避免来源门诊异常数据时阻断入院主流程。
        Map<String, DiagnosisInput> deduped = new LinkedHashMap<>();
        boolean primaryAssigned = false;
        for (DiagnosisInput item : inputs) {
            if (deduped.containsKey(item.code())) continue;
            String type = "PRIMARY".equals(item.diagnosisType()) && !primaryAssigned ? "PRIMARY" : "SECONDARY";
            if ("PRIMARY".equals(type)) primaryAssigned = true;
            deduped.put(item.code(), new DiagnosisInput(
                    item.code(), item.display(), type, item.verificationStatus(),
                    item.conceptId(), item.diagnosisDomain()));
        }
        encounterDiagnoses.replaceActiveDiagnoses(new ReplaceDiagnosesCommand(
                context.tenantId(), inpatientEncounterId, "ADMISSION",
                List.copyOf(deduped.values()), attendingPractitionerId, actorId, "由住院预约调入"));
    }

    @Transactional
    public EpisodeView transfer(Long episodeId, MovementCommand input) {
        ExecutionContext context = requireAction("INPATIENT.TRANSFER");
        String commandCode = requireCommand(input.commandCode());
        EpisodeView replay = replayEpisode(context, commandCode);
        if (replay != null) return replay;

        CareEpisode episode = requireLockedEpisode(context, episodeId);
        requireAdmittedAndRevision(episode, input.expectedRevision());
        InpatientBedOccupancy current = occupancies.findByTenantIdAndEpisodeId(context.tenantId(), episode.id())
                .orElseThrow(() -> conflict("INPATIENT_BED_NOT_ASSIGNED", "患者尚未分配床位，请使用分配床位"));
        if (current.bedLocationId().equals(input.targetBedId())) {
            throw conflict("INPATIENT_BED_UNCHANGED", "患者已在目标床位");
        }
        ResidentSnapshot resident = residents.requireSnapshot(episode.residentId());
        Long sourceWardId = scalarWardIdOfBed(context.tenantId(), current.bedLocationId());
        Long targetWardId = scalarWardIdOfBed(context.tenantId(), input.targetBedId());
        List<Long> lockWardIds = new ArrayList<>(2);
        if (sourceWardId != null) lockWardIds.add(sourceWardId);
        if (targetWardId != null) lockWardIds.add(targetWardId);
        if (!lockWardIds.isEmpty()) {
            wardBedService.lockWards(context, lockWardIds);
        }
        InpatientBedProfile targetBed = requireAvailableBed(context, input.targetBedId(), resident.gender());
        ServiceLocation targetLocation = requireAssignableBedHierarchy(context, targetBed, resident.gender());
        DepartmentView targetDepartment = requireNursingDepartment(context, targetLocation.departmentId());
        if (occupancies.findByTenantIdAndBedLocationId(context.tenantId(), targetLocation.id()).isPresent()) {
            throw conflict("INPATIENT_BED_OCCUPIED", "目标床位已被占用");
        }
        InpatientEpisodeDetail transferDetail = episodeDetails
                .findByEpisodeIdAndTenantId(episode.id(), context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_DETAIL_NOT_FOUND", "住院明细不存在"));
        ServiceLocation targetWard = wardOf(context, targetLocation);
        if (targetWard != null && transferDetail.admissionDepartmentId() != null
                && !Objects.equals(sourceWardId, targetWard.id())) {
            requireWardDepartmentLink(context, transferDetail.admissionDepartmentId(), targetWard.id(),
                    "目标病区未关联当前入院科室：");
        }

        InpatientBedProfile sourceBed = bedProfiles.findLocked(context.tenantId(), current.bedLocationId())
                .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "原床位不存在"));
        ServiceLocation sourceLocation = requireBedLocation(context, current.bedLocationId());
        InpatientEncounter encounter = requireEncounter(context, episode.id());
        EncounterLocationHistory activeHistory = requireActiveLocationHistory(context, encounter.id());
        Long actorId = requireActor(context);
        String reason = defaultText(input.reason(), "转床");

        activeHistory.close(reason, actorId);
        occupancies.delete(current);
        occupancies.flush();
        sourceBed.markCleaning(actorId);
        executeEpisodeStateTransition(() -> {
            encounter.moveTo(targetDepartment.id(), targetLocation.id());
            episode.recordMovement(input.expectedRevision(), actorId);
        });
        transferDetail.moveTo(targetLocation.name());
        if (targetWard != null) transferDetail.moveToWard(targetWard.id());
        occupancies.save(new InpatientBedOccupancy(
                context.tenantId(), targetLocation.id(), episode.id(), encounter.id(), episode.residentId()));
        locationHistories.save(newLocationHistory(
                context, encounter.id(), targetLocation, reason, actorId, Instant.now()));
        events.save(new InpatientEvent(
                context.tenantId(), episode.id(), encounter.id(), "TRANSFERRED", "ADMITTED", "ADMITTED",
                current.bedLocationId(), targetLocation.id(), commandCode, reason, actorId));
        temperatureChart.appendSystemEvent(new SystemChartEventCommand(
                context.tenantId(), episode.id(), encounter.id(), "BED_TRANSFER", java.time.Instant.now(),
                sourceLocation.id(), targetLocation.id(),
                sourceLocation.name() + "→" + targetLocation.name(), commandCode + ":CHART", actorId));
        episodes.flush();
        return episodeView(context, episode);
    }

    /** 登记后补分床位：仅限在院且当前没有占床的患者，床位必须属于其入院病区。 */
    @Transactional
    public EpisodeView assignBed(Long episodeId, AssignBedCommand input) {
        ExecutionContext context = requireAction("INPATIENT.ACCESS");
        String commandCode = requireCommand(input.commandCode());
        InpatientEvent replayed = events.findByTenantIdAndCommandCode(context.tenantId(), commandCode).orElse(null);
        if (replayed != null) {
            if (!"BED_ASSIGNED".equals(replayed.eventType()) || !episodeId.equals(replayed.episodeId())) {
                throw conflict("INPATIENT_COMMAND_REUSED", "业务请求号已用于其他住院操作");
            }
            return episodeView(context, requireEpisode(context, episodeId));
        }
        if (input.targetBedId() == null) throw badRequest("INPATIENT_BED_REQUIRED", "请选择要分配的床位");

        CareEpisode episode = requireLockedEpisode(context, episodeId);
        requireAdmittedAndRevision(episode, input.expectedRevision());
        if (occupancies.findByTenantIdAndEpisodeId(context.tenantId(), episode.id()).isPresent()) {
            throw conflict("INPATIENT_BED_ALREADY_ASSIGNED", "患者已有床位，请使用转床");
        }
        InpatientEpisodeDetail detail = episodeDetails.findByEpisodeIdAndTenantId(episode.id(), context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_DETAIL_NOT_FOUND", "住院明细不存在"));
        if (detail.wardLocationId() == null) {
            throw conflict("INPATIENT_WARD_MISSING", "住院记录没有入院病区，无法分配床位");
        }
        wardBedService.lockWard(context, detail.wardLocationId());
        ServiceLocation ward = requireWard(context, detail.wardLocationId());
        ResidentSnapshot resident = residents.requireSnapshot(episode.residentId());
        InpatientBedProfile bed = requireAvailableBed(context, input.targetBedId(), resident.gender());
        ServiceLocation bedLocation = requireAssignableBedHierarchy(context, bed, resident.gender());
        requireBedInWard(context, bedLocation, ward);
        if (occupancies.findByTenantIdAndBedLocationId(context.tenantId(), bedLocation.id()).isPresent()) {
            throw conflict("INPATIENT_BED_OCCUPIED", "目标床位已被占用");
        }
        InpatientEncounter encounter = requireEncounter(context, episode.id());
        Long actorId = requireActor(context);

        executeEpisodeStateTransition(() -> {
            encounter.moveTo(encounter.departmentId(), bedLocation.id());
            episode.recordMovement(input.expectedRevision(), actorId);
        });
        detail.moveTo(bedLocation.name());
        detail.assignDefaultResponsibleNurseIfMissing(bed.responsibleNurseId());
        occupancies.save(new InpatientBedOccupancy(
                context.tenantId(), bedLocation.id(), episode.id(), encounter.id(), episode.residentId()));
        locationHistories.save(newLocationHistory(
                context, encounter.id(), bedLocation, "分配床位", actorId, Instant.now()));
        events.save(new InpatientEvent(
                context.tenantId(), episode.id(), encounter.id(), "BED_ASSIGNED", "ADMITTED", "ADMITTED",
                null, bedLocation.id(), commandCode, "分配床位", actorId));
        episodes.flush();
        return episodeView(context, episode);
    }

    @Transactional
    public EpisodeView discharge(Long episodeId, DischargeCommand input) {
        ExecutionContext context = requireAction("INPATIENT.DISCHARGE");
        String commandCode = requireCommand(input.commandCode());
        EpisodeView replay = replayEpisode(context, commandCode);
        if (replay != null) return replay;

        CareEpisode episode = requireLockedEpisode(context, episodeId);
        requireAdmittedAndRevision(episode, input.expectedRevision());
        InpatientEncounter encounter = requireEncounter(context, episode.id());
        dischargeReadiness.requireReady(dischargeReadiness.assess(
                episode, encounter, optionalCode(input.dispositionCode())));
        // 登记后尚未分床的患者可直接出院：没有占床、位置历史，也不需要释放床位。
        InpatientBedOccupancy occupancy = occupancies.findByTenantIdAndEpisodeId(context.tenantId(), episode.id())
                .orElse(null);
        InpatientBedProfile bed = null;
        ServiceLocation bedLocation = null;
        EncounterLocationHistory activeHistory = null;
        if (occupancy != null) {
            bed = bedProfiles.findLocked(context.tenantId(), occupancy.bedLocationId())
                    .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "当前床位不存在"));
            bedLocation = requireBedLocation(context, occupancy.bedLocationId());
            activeHistory = requireActiveLocationHistory(context, encounter.id());
        }
        InpatientEpisodeDetail detail = episodeDetails.findByEpisodeIdAndTenantId(episode.id(), context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_DETAIL_NOT_FOUND", "住院明细不存在"));
        Long actorId = requireActor(context);
        String reason = defaultText(input.note(), "办理出院");
        Long bedLocationId = occupancy == null ? null : occupancy.bedLocationId();

        if (occupancy != null) {
            activeHistory.close(reason, actorId);
            occupancies.delete(occupancy);
            occupancies.flush();
            bed.markCleaning(actorId);
        }
        executeEpisodeStateTransition(() -> {
            encounter.complete();
            episode.discharge(input.expectedRevision(), actorId);
        });
        detail.discharge(bedLocationId == null ? detail.wardLocationId() : bedLocationId,
                optionalCode(input.dispositionCode()), Strings.trimToNull(input.note()));
        events.save(new InpatientEvent(
                context.tenantId(), episode.id(), encounter.id(), "DISCHARGED", "ADMITTED", "DISCHARGED",
                bedLocationId, null, commandCode, reason, actorId));
        temperatureChart.appendSystemEvent(new SystemChartEventCommand(
                context.tenantId(), episode.id(), encounter.id(), "DISCHARGE", episode.endAt(),
                bedLocation == null ? null : bedLocation.id(), null,
                "出院", commandCode + ":CHART", actorId));
        episodes.flush();
        return episodeView(context, episode);
    }

    @Transactional(readOnly = true)
    public DischargeReadinessView dischargeReadiness(Long episodeId) {
        return dischargeReadiness(episodeId, null);
    }

    @Transactional(readOnly = true)
    public DischargeReadinessView dischargeReadiness(Long episodeId, String dispositionCode) {
        ExecutionContext context = requireContext();
        CareEpisode episode = requireEpisode(context, episodeId);
        String effectiveDisposition = optionalCode(dispositionCode);
        if (effectiveDisposition == null) {
            effectiveDisposition = episodeDetails.findByEpisodeIdAndTenantId(episode.id(), context.tenantId())
                    .map(InpatientEpisodeDetail::dischargeDispositionCode)
                    .orElse(null);
        }
        return dischargeReadiness.assess(episode, requireEncounter(context, episode.id()), effectiveDisposition);
    }

    @Transactional(readOnly = true)
    public AdmissionDiagnosisListView admissionDiagnoses(Long episodeId) {
        ExecutionContext context = requireContext();
        CareEpisode episode = requireEpisode(context, episodeId);
        InpatientEncounter encounter = requireEncounter(context, episode.id());
        List<EncounterDiagnosisDirectory.DiagnosisSnapshot> snapshots = encounterDiagnoses
                .findActiveDiagnoses(context.tenantId(), encounter.id(), "ADMISSION");
        Map<Long, String> userNames = diagnosisRecorderNames(context.tenantId(), snapshots);
        List<AdmissionDiagnosisView> values = snapshots.stream()
                .map(value -> admissionDiagnosisView(value, userNames))
                .toList();
        return new AdmissionDiagnosisListView(episode.id(), encounter.id(), values);
    }

    @Transactional
    public AdmissionDiagnosisListView recordAdmissionDiagnoses(
            Long episodeId, RecordAdmissionDiagnosesCommand input) {
        ExecutionContext context = requireAction("INPATIENT.ACCESS");
        String commandCode = requireCommand(input.commandCode());
        List<DiagnosisInput> normalized = normalizeDiagnoses(input.diagnoses(), "入院");
        String canonicalRequest = jsonCodec.write(Map.of(
                "episodeId", episodeId, "expectedEpisodeRevision", input.expectedEpisodeRevision(),
                "diagnoses", normalized));
        var reservation = idempotency.reserve("INPATIENT_ADMISSION_DIAGNOSES", commandCode, canonicalRequest);
        if (reservation.replay()) {
            return jsonCodec.read(reservation.responseJson(), AdmissionDiagnosisListView.class);
        }
        CareEpisode episode = requireLockedEpisode(context, episodeId);
        if (episode.status() != CareEpisodeStatus.ADMITTED) {
            throw conflict("INPATIENT_EPISODE_NOT_ADMITTED", "只有在院患者可以维护入院诊断");
        }
        if (episode.revision() != input.expectedEpisodeRevision()) {
            throw conflict("INPATIENT_REVISION_CONFLICT", "住院记录已被其他用户更新，请刷新后重试");
        }
        InpatientEncounter encounter = requireEncounter(context, episode.id());
        List<EncounterDiagnosisDirectory.DiagnosisSnapshot> snapshots = encounterDiagnoses.replaceActiveDiagnoses(
                new ReplaceDiagnosesCommand(context.tenantId(), encounter.id(), "ADMISSION", normalized,
                        context.practitionerId(), requireActor(context), "住院入院诊断更新"));
        Map<Long, String> userNames = diagnosisRecorderNames(context.tenantId(), snapshots);
        List<AdmissionDiagnosisView> values = snapshots.stream()
                .map(value -> admissionDiagnosisView(value, userNames))
                .toList();
        AdmissionDiagnosisListView response = new AdmissionDiagnosisListView(episode.id(), encounter.id(), values);
        idempotency.complete("INPATIENT_ADMISSION_DIAGNOSES", commandCode, "CareEpisode", episode.id(),
                200, jsonCodec.write(response));
        return response;
    }

    @Transactional(readOnly = true)
    public RevisedDiagnosisListView revisedDiagnoses(Long episodeId) {
        ExecutionContext context = requireContext();
        CareEpisode episode = requireEpisode(context, episodeId);
        InpatientEncounter encounter = requireEncounter(context, episode.id());
        List<EncounterDiagnosisDirectory.DiagnosisSnapshot> snapshots = encounterDiagnoses
                .findActiveDiagnoses(context.tenantId(), encounter.id(), "REVISED");
        Map<Long, String> userNames = diagnosisRecorderNames(context.tenantId(), snapshots);
        List<AdmissionDiagnosisView> values = snapshots.stream()
                .map(value -> admissionDiagnosisView(value, userNames))
                .toList();
        return new RevisedDiagnosisListView(episode.id(), encounter.id(), values);
    }

    @Transactional
    public RevisedDiagnosisListView recordRevisedDiagnoses(
            Long episodeId, RecordRevisedDiagnosesCommand input) {
        ExecutionContext context = requireAction("INPATIENT.ACCESS");
        String commandCode = requireCommand(input.commandCode());
        List<DiagnosisInput> normalized = normalizeDiagnoses(input.diagnoses(), "修正/补充");
        String canonicalRequest = jsonCodec.write(Map.of(
                "episodeId", episodeId, "expectedEpisodeRevision", input.expectedEpisodeRevision(),
                "diagnoses", normalized));
        var reservation = idempotency.reserve("INPATIENT_REVISED_DIAGNOSES", commandCode, canonicalRequest);
        if (reservation.replay()) {
            return jsonCodec.read(reservation.responseJson(), RevisedDiagnosisListView.class);
        }
        CareEpisode episode = requireLockedEpisode(context, episodeId);
        if (episode.status() != CareEpisodeStatus.ADMITTED) {
            throw conflict("INPATIENT_EPISODE_NOT_ADMITTED", "只有在院患者可以维护修正/补充诊断");
        }
        if (episode.revision() != input.expectedEpisodeRevision()) {
            throw conflict("INPATIENT_REVISION_CONFLICT", "住院记录已被其他用户更新，请刷新后重试");
        }
        InpatientEncounter encounter = requireEncounter(context, episode.id());
        List<EncounterDiagnosisDirectory.DiagnosisSnapshot> snapshots = encounterDiagnoses.replaceActiveDiagnoses(
                new ReplaceDiagnosesCommand(context.tenantId(), encounter.id(), "REVISED", normalized,
                        context.practitionerId(), requireActor(context), "住院修正/补充诊断更新"));
        Map<Long, String> userNames = diagnosisRecorderNames(context.tenantId(), snapshots);
        List<AdmissionDiagnosisView> values = snapshots.stream()
                .map(value -> admissionDiagnosisView(value, userNames))
                .toList();
        RevisedDiagnosisListView response = new RevisedDiagnosisListView(episode.id(), encounter.id(), values);
        idempotency.complete("INPATIENT_REVISED_DIAGNOSES", commandCode, "CareEpisode", episode.id(),
                200, jsonCodec.write(response));
        return response;
    }

    @Transactional(readOnly = true)
    public DischargeDiagnosisListView dischargeDiagnoses(Long episodeId) {
        ExecutionContext context = requireContext();
        CareEpisode episode = requireEpisode(context, episodeId);
        InpatientEncounter encounter = requireEncounter(context, episode.id());
        List<EncounterDiagnosisDirectory.DiagnosisSnapshot> snapshots = encounterDiagnoses
                .findActiveDiagnoses(context.tenantId(), encounter.id(), "DISCHARGE");
        Map<Long, String> userNames = diagnosisRecorderNames(context.tenantId(), snapshots);
        List<DischargeDiagnosisView> values = snapshots.stream()
                .map(value -> diagnosisView(value, userNames))
                .toList();
        return new DischargeDiagnosisListView(episode.id(), encounter.id(), values);
    }

    @Transactional
    public DischargeDiagnosisListView recordDischargeDiagnoses(
            Long episodeId, RecordDischargeDiagnosesCommand input) {
        ExecutionContext context = requireAction("INPATIENT.DISCHARGE");
        String commandCode = requireCommand(input.commandCode());
        List<DiagnosisInput> normalized = normalizeDiagnoses(input.diagnoses(), "出院");
        String canonicalRequest = jsonCodec.write(Map.of(
                "episodeId", episodeId, "expectedEpisodeRevision", input.expectedEpisodeRevision(),
                "diagnoses", normalized));
        var reservation = idempotency.reserve("INPATIENT_DISCHARGE_DIAGNOSES", commandCode, canonicalRequest);
        if (reservation.replay()) {
            return jsonCodec.read(reservation.responseJson(), DischargeDiagnosisListView.class);
        }
        CareEpisode episode = requireLockedEpisode(context, episodeId);
        if (episode.status() != CareEpisodeStatus.ADMITTED) {
            throw conflict("INPATIENT_EPISODE_NOT_ADMITTED", "只有在院患者可以维护出院诊断");
        }
        if (episode.revision() != input.expectedEpisodeRevision()) {
            throw conflict("INPATIENT_REVISION_CONFLICT", "住院记录已被其他用户更新，请刷新后重试");
        }
        InpatientEncounter encounter = requireEncounter(context, episode.id());
        List<EncounterDiagnosisDirectory.DiagnosisSnapshot> snapshots = encounterDiagnoses.replaceActiveDiagnoses(
                new ReplaceDiagnosesCommand(context.tenantId(), encounter.id(), "DISCHARGE", normalized,
                        context.practitionerId(), requireActor(context), "住院出院诊断更新"));
        Map<Long, String> userNames = diagnosisRecorderNames(context.tenantId(), snapshots);
        List<DischargeDiagnosisView> values = snapshots.stream()
                .map(value -> diagnosisView(value, userNames))
                .toList();
        DischargeDiagnosisListView response = new DischargeDiagnosisListView(episode.id(), encounter.id(), values);
        idempotency.complete("INPATIENT_DISCHARGE_DIAGNOSES", commandCode, "CareEpisode", episode.id(),
                200, jsonCodec.write(response));
        return response;
    }

    @Transactional
    public BedView changeBedStatus(Long bedId, BedStatusCommand input) {
        ExecutionContext context = requireAction("INPATIENT.BED_MANAGE");
        String commandCode = requireCommand(input.commandCode());
        if (events.findByTenantIdAndCommandCode(context.tenantId(), commandCode).isPresent()) {
            return bedViews(context).stream().filter(value -> value.id().equals(bedId)).findFirst()
                    .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "床位不存在"));
        }
        String status = normalize(input.status());
        if (!BED_OPERATIONAL_STATUSES.contains(status)) {
            throw badRequest("INPATIENT_BED_STATUS_INVALID", "床位状态不合法");
        }
        Long wardId = scalarWardIdOfBed(context.tenantId(), bedId);
        if (wardId != null) {
            wardBedService.lockWard(context, wardId);
        }
        InpatientBedProfile bed = bedProfiles.findLocked(context.tenantId(), bedId)
                .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "床位不存在"));
        ServiceLocation location = requireBedLocation(context, bedId);
        if (occupancies.findByTenantIdAndBedLocationId(context.tenantId(), bedId).isPresent()) {
            throw conflict("INPATIENT_BED_OCCUPIED", "占用中的床位不能调整运行状态");
        }
        String before = bed.operationalStatus();
        try {
            bed.changeStatus(status, input.expectedRevision(), requireActor(context));
        } catch (IllegalStateException exception) {
            throw conflict("INPATIENT_REVISION_CONFLICT", "床位已被其他人更新，请刷新后重试");
        }
        events.save(new InpatientEvent(
                context.tenantId(), null, null, "BED_STATUS_CHANGED", before, status,
                location.id(), location.id(), commandCode, Strings.trimToNull(input.reason()), requireActor(context)));
        bedProfiles.flush();
        return bedViews(context).stream().filter(value -> value.id().equals(bedId)).findFirst()
                .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "床位不存在"));
    }

    @Transactional(readOnly = true)
    public AdmissionOptionsView admissionOptions() {
        ExecutionContext context = requireContext();
        LocalDate today = BusinessTime.today();
        List<DepartmentView> allDepartments = organizations.listDepartments(context.tenantId(), context.organizationId());
        Map<Long, DepartmentView> deptById = new LinkedHashMap<>();
        for (DepartmentView dept : allDepartments) {
            deptById.putIfAbsent(dept.id(), dept);
        }
        List<DepartmentView> clinicalDepartments = allDepartments.stream()
                .filter(dept -> "CLINICAL".equals(dept.sdDepartmentProperty())
                        && DepartmentBusinessPolicy.active(dept, today))
                .sorted(Comparator.comparing(DepartmentView::code))
                .toList();
        Set<Long> activeClinicalIds = clinicalDepartments.stream()
                .map(DepartmentView::id)
                .collect(Collectors.toSet());

        List<ServiceLocation> activeWards = locations
                .findByTenantIdAndOrganizationIdOrderBySortOrderAscCodeAsc(context.tenantId(), context.organizationId())
                .stream()
                .filter(loc -> "WARD".equals(loc.locationType())
                        && isLocationEffective(loc, today)
                        && loc.departmentId() != null
                        && isActiveNursingDepartment(deptById.get(loc.departmentId())))
                .toList();
        Set<Long> activeWardIds = activeWards.stream().map(ServiceLocation::id).collect(Collectors.toSet());

        Map<Long, List<Long>> wardIdsByClinical = new LinkedHashMap<>();
        Map<Long, List<Long>> clinicalIdsByWard = new LinkedHashMap<>();
        for (InpatientWardDepartment link : wardDepartments
                .findByTenantIdAndOrganizationId(context.tenantId(), context.organizationId())) {
            if (!activeClinicalIds.contains(link.departmentId()) || !activeWardIds.contains(link.wardId())) {
                continue;
            }
            wardIdsByClinical.computeIfAbsent(link.departmentId(), ignored -> new ArrayList<>()).add(link.wardId());
            clinicalIdsByWard.computeIfAbsent(link.wardId(), ignored -> new ArrayList<>()).add(link.departmentId());
        }

        Map<Long, Integer> wardOrderById = new LinkedHashMap<>();
        for (int i = 0; i < activeWards.size(); i++) {
            wardOrderById.put(activeWards.get(i).id(), i);
        }
        List<AdmissionDepartmentOptionView> departmentOptions = clinicalDepartments.stream()
                .map(dept -> new AdmissionDepartmentOptionView(
                        dept.id(), dept.code(), dept.name(),
                        wardIdsByClinical.getOrDefault(dept.id(), List.of()).stream()
                                .distinct()
                                .sorted(Comparator.comparingInt(id -> wardOrderById.getOrDefault(id, Integer.MAX_VALUE)))
                                .toList()))
                .toList();

        List<AdmissionWardOptionView> wardOptions = activeWards.stream()
                .map(ward -> {
                    DepartmentView nursing = deptById.get(ward.departmentId());
                    return new AdmissionWardOptionView(
                            ward.id(), ward.code(), ward.name(), ward.departmentId(),
                            nursing == null ? null : nursing.name(),
                            clinicalIdsByWard.getOrDefault(ward.id(), List.of()).stream().distinct().toList(),
                            ward.sortOrder());
                })
                .toList();
        List<AdmissionPractitionerOptionView> attendingDoctors = resolveAttendingDoctorOptions(
                context, activeClinicalIds, today);
        return new AdmissionOptionsView(departmentOptions, wardOptions, attendingDoctors);
    }

    private List<AdmissionPractitionerOptionView> resolveAttendingDoctorOptions(
            ExecutionContext context, Set<Long> activeClinicalIds, LocalDate today) {
        List<PositionStaffRef> refs = organizations.activeStaffByPositionType(
                context.tenantId(), context.organizationId(), "CLINICAL", today);
        if (refs.isEmpty()) return List.of();
        Map<Long, StaffView> staffById = organizations.listStaff(context.tenantId()).stream()
                .collect(Collectors.toMap(StaffView::id, Function.identity(), (a, b) -> a));
        Map<Long, AdmissionPractitionerOptionView> options = new LinkedHashMap<>();
        for (PositionStaffRef ref : refs) {
            if (options.containsKey(ref.practitionerId())) continue;
            StaffView staff = staffById.get(ref.practitionerId());
            if (staff == null || !"ACTIVE".equals(staff.sdPersonnelStatus())) continue;
            StaffDetailView detail = organizations.requireStaff(context.tenantId(), ref.practitionerId());
            List<Long> deptIds = detail.assignments().stream()
                    .filter(a -> context.organizationId().equals(a.organizationId())
                            && "ACTIVE".equals(a.sdPersonnelStatus())
                            && (a.validFrom() == null || !a.validFrom().isAfter(today))
                            && (a.validTo() == null || !a.validTo().isBefore(today))
                            && activeClinicalIds.contains(a.departmentId()))
                    .map(a -> a.departmentId())
                    .distinct()
                    .toList();
            options.put(staff.id(), new AdmissionPractitionerOptionView(
                    staff.id(), staff.code(), staff.fullName(), deptIds));
        }
        return options.values().stream()
                .sorted(Comparator.comparing(AdmissionPractitionerOptionView::name))
                .toList();
    }

    @Transactional(readOnly = true)
    public List<EncounterLocationHistoryView> locationHistory(Long episodeId) {
        ExecutionContext context = requireContext();
        CareEpisode episode = requireEpisode(context, episodeId);
        InpatientEncounter encounter = requireEncounter(context, episode.id());
        Map<Long, ServiceLocation> locationsById = locations
                .findByTenantIdAndOrganizationIdOrderBySortOrderAscCodeAsc(context.tenantId(), context.organizationId())
                .stream()
                .collect(Collectors.toMap(ServiceLocation::id, Function.identity()));
        return locationHistories.findByTenantIdAndEncounterIdOrderByStartAtAscIdAsc(context.tenantId(), encounter.id())
                .stream()
                .map(hist -> {
                    ServiceLocation bed = locationsById.get(hist.locationId());
                    ServiceLocation room = bed != null && bed.parentId() != null ? locationsById.get(bed.parentId()) : null;
                    if (room != null && !"ROOM".equals(room.locationType())) room = null;
                    ServiceLocation ward = room != null && room.parentId() != null ? locationsById.get(room.parentId()) : null;
                    if (ward != null && !"WARD".equals(ward.locationType())) ward = null;
                    return new EncounterLocationHistoryView(
                            hist.id(), hist.locationId(),
                            hist.wardLocationId() != null ? hist.wardLocationId() : (ward == null ? null : ward.id()),
                            hist.wardNameSnapshot() != null ? hist.wardNameSnapshot() : (ward == null ? null : ward.name()),
                            hist.roomLocationId() != null ? hist.roomLocationId() : (room == null ? null : room.id()),
                            hist.roomNameSnapshot() != null ? hist.roomNameSnapshot() : (room == null ? null : room.name()),
                            hist.bedCodeSnapshot() != null ? hist.bedCodeSnapshot() : (bed == null ? null : bed.code()),
                            hist.bedNameSnapshot() != null ? hist.bedNameSnapshot() : (bed == null ? null : bed.name()),
                            hist.status().name(), hist.startAt(), hist.endAt(), hist.changeReason());
                })
                .toList();
    }

    private List<BedView> bedViews(ExecutionContext context) {
        LocalDate today = BusinessTime.today();
        List<ServiceLocation> allLocations = locations.findByTenantIdAndOrganizationIdOrderBySortOrderAscCodeAsc(
                context.tenantId(), context.organizationId());
        Map<Long, ServiceLocation> locationsById = allLocations.stream()
                .collect(Collectors.toMap(ServiceLocation::id, Function.identity()));
        List<Long> roomIds = allLocations.stream()
                .filter(loc -> "ROOM".equals(loc.locationType()))
                .map(ServiceLocation::id)
                .toList();
        Map<Long, InpatientRoomProfile> roomProfileById = roomIds.isEmpty() ? Map.of()
                : roomProfiles.findByTenantIdAndRoomLocationIdIn(context.tenantId(), roomIds).stream()
                        .collect(Collectors.toMap(InpatientRoomProfile::roomLocationId, Function.identity()));
        Map<Long, InpatientBedOccupancy> occupancyByBed = occupancies.findByTenantId(context.tenantId()).stream()
                .collect(Collectors.toMap(InpatientBedOccupancy::bedLocationId, Function.identity()));
        List<InpatientBedProfile> orgProfiles = bedProfiles.findByTenantId(context.tenantId()).stream()
                .filter(profile -> {
                    ServiceLocation location = locationsById.get(profile.bedLocationId());
                    return location != null && context.organizationId().equals(location.organizationId());
                })
                .toList();
        // 占用居民、科室名称、责任护士与收费目录价格一次批量装载，避免逐床回查。
        Map<Long, ResidentSnapshot> residentById = residents.requireSnapshots(context.tenantId(),
                occupancyByBed.values().stream().map(InpatientBedOccupancy::residentId).toList());
        Map<Long, String> departmentNames = new LinkedHashMap<>();
        for (DepartmentView value : organizations.listDepartments(context.tenantId(), context.organizationId())) {
            departmentNames.putIfAbsent(value.id(), value.name());
        }
        Set<Long> nurseIds = orgProfiles.stream()
                .map(InpatientBedProfile::responsibleNurseId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<Long, String> staffNameById = nurseIds.isEmpty() ? Map.of()
                : organizations.listStaff(context.tenantId()).stream()
                        .filter(staff -> nurseIds.contains(staff.id()))
                        .collect(Collectors.toMap(StaffView::id, StaffView::fullName, (a, b) -> a));
        Map<Long, Long> packageMap = new LinkedHashMap<>();
        for (InpatientBedProfile prof : orgProfiles) {
            if (prof.chargeCatalogItemId() != null) {
                packageMap.putIfAbsent(prof.chargeCatalogItemId(), null);
            }
        }
        Map<Long, CatalogOperationalSnapshot> pricingByItem = packageMap.isEmpty() ? Map.of()
                : catalog.resolveAll(context.tenantId(), context.organizationId(), "SALE", packageMap, today);

        return orgProfiles.stream()
                .filter(profile -> {
                    ServiceLocation bed = locationsById.get(profile.bedLocationId());
                    if (bed == null) return false;
                    if (occupancyByBed.containsKey(bed.id())) return true;
                    ServiceLocation parent = locationsById.get(bed.parentId());
                    ServiceLocation room = parent != null && "ROOM".equals(parent.locationType()) ? parent : null;
                    ServiceLocation ward = room != null ? locationsById.get(room.parentId())
                            : (parent != null && "WARD".equals(parent.locationType()) ? parent : null);
                    return isLocationEffective(bed, today)
                            && (room == null || isLocationEffective(room, today))
                            && (ward == null || isLocationEffective(ward, today));
                })
                .sorted(Comparator.comparing(profile -> {
                    ServiceLocation bed = locationsById.get(profile.bedLocationId());
                    return bed == null ? "" : String.format("%06d:%s", bed.sortOrder(), bed.code());
                }))
                .map(profile -> {
                    ServiceLocation bed = locationsById.get(profile.bedLocationId());
                    ServiceLocation parent = locationsById.get(bed.parentId());
                    boolean hasRoom = parent != null && "ROOM".equals(parent.locationType());
                    ServiceLocation room = hasRoom ? parent : null;
                    ServiceLocation ward = hasRoom ? locationsById.get(parent.parentId()) : parent;
                    InpatientRoomProfile roomProfile = room == null ? null : roomProfileById.get(room.id());
                    InpatientBedOccupancy occupancy = occupancyByBed.get(bed.id());
                    String departmentName = departmentNames.get(bed.departmentId());
                    if (departmentName == null) {
                        departmentName = organizations.requireDepartment(
                                context.tenantId(), context.organizationId(), bed.departmentId()).name();
                    }
                    ResidentSnapshot resident = occupancy == null ? null : residentById.get(occupancy.residentId());
                    if (resident == null && occupancy != null) {
                        resident = residents.requireSnapshot(occupancy.residentId());
                    }
                    String nurseName = profile.responsibleNurseId() == null
                            ? null : staffNameById.get(profile.responsibleNurseId());
                    CatalogOperationalSnapshot pricing = profile.chargeCatalogItemId() == null
                            ? null : pricingByItem.get(profile.chargeCatalogItemId());
                    String chargeName = null;
                    BigDecimal chargeUnitPrice = null;
                    String chargeCurrency = null;
                    if (pricing != null && pricing.item() != null) {
                        chargeName = pricing.adoption() != null
                                && Strings.trimToNull(pricing.adoption().localName()) != null
                                ? pricing.adoption().localName().trim()
                                : pricing.item().name();
                        if (pricing.price() != null && "ACTIVE".equals(pricing.price().sdStatus())
                                && pricing.price().price() != null && pricing.price().price().signum() >= 0) {
                            chargeUnitPrice = pricing.price().price();
                            chargeCurrency = pricing.price().currencyCode();
                        }
                    }
                    return new BedView(
                            bed.id(), profile.revision(), bed.organizationId(), bed.departmentId(), departmentName,
                            ward == null ? null : ward.id(), ward == null ? null : ward.name(),
                            room == null ? null : room.id(), room == null ? null : room.name(),
                            roomProfile == null ? null : roomProfile.roomType(),
                            roomProfile == null ? null : roomProfile.genderRestriction(),
                            bed.code(), bed.name(), profile.bedType(), profile.genderRestriction(),
                            profile.operationalStatus(), occupancy == null ? profile.operationalStatus() : "OCCUPIED",
                            profile.nursingGroupCode(),
                            profile.responsibleNurseId(), nurseName,
                            profile.chargeCatalogItemId(), chargeName, chargeUnitPrice, chargeCurrency,
                            occupancy == null ? null : occupancy.episodeId(),
                            occupancy == null ? null : occupancy.residentId(),
                            resident == null ? null : resident.fullName(),
                            resident == null ? null : resident.gender(),
                            resident == null ? null : resident.birthDate(),
                            occupancy == null ? null : occupancy.startedAt());
                })
                .toList();
    }

    private List<EpisodeView> episodeViews(ExecutionContext context, Collection<CareEpisodeStatus> statuses) {
        List<CareEpisode> values = episodes
                .findByTenantIdAndOrganizationIdAndEpisodeTypeAndStatusInOrderByStartAtDesc(
                        context.tenantId(), context.organizationId(), "INPATIENT", statuses);
        if (values.isEmpty()) return List.of();
        // 列表/看板装配一次批量装载居民、接触、住院明细、床位占用、床位位置与科室，避免逐条回查。
        List<Long> episodeIds = values.stream().map(CareEpisode::id).toList();
        Map<Long, ResidentSnapshot> residentById = residents.requireSnapshots(context.tenantId(),
                values.stream().map(CareEpisode::residentId).toList());
        Map<Long, InpatientEncounter> encounterByEpisode = new LinkedHashMap<>();
        for (InpatientEncounter value : encounters.findByTenantIdAndEpisodeIdIn(context.tenantId(), episodeIds)) {
            encounterByEpisode.putIfAbsent(value.episodeId(), value);
        }
        Map<Long, InpatientEpisodeDetail> detailByEpisode = new LinkedHashMap<>();
        for (InpatientEpisodeDetail value : episodeDetails.findByTenantIdAndEpisodeIdIn(
                context.tenantId(), episodeIds)) {
            detailByEpisode.putIfAbsent(value.episodeId(), value);
        }
        Map<Long, InpatientBedOccupancy> occupancyByEpisode = new LinkedHashMap<>();
        for (InpatientBedOccupancy value : occupancies.findByTenantIdAndEpisodeIdIn(
                context.tenantId(), episodeIds)) {
            occupancyByEpisode.putIfAbsent(value.episodeId(), value);
        }
        Map<Long, ServiceLocation> locationMap = locations
                .findByTenantIdAndOrganizationIdOrderBySortOrderAscCodeAsc(
                        context.tenantId(), context.organizationId()).stream()
                .collect(Collectors.toMap(ServiceLocation::id, Function.identity()));
        Map<Long, DepartmentView> departmentById = new LinkedHashMap<>();
        for (DepartmentView value : organizations.listDepartments(context.tenantId(), context.organizationId())) {
            departmentById.putIfAbsent(value.id(), value);
        }
        List<Long> encounterIds = encounterByEpisode.values().stream().map(InpatientEncounter::id).toList();
        Map<Long, EncounterLocationHistory> latestHistoryByEncounter = new LinkedHashMap<>();
        if (!encounterIds.isEmpty()) {
            for (EncounterLocationHistory history : locationHistories
                    .findByTenantIdAndEncounterIdInOrderByStartAtAscIdAsc(context.tenantId(), encounterIds)) {
                latestHistoryByEncounter.put(history.encounterId(), history);
            }
        }
        Map<Long, String> practitionerNameById = resolvePractitionerNames(context.tenantId(),
                values.stream().map(CareEpisode::primaryPractitionerId).filter(Objects::nonNull).collect(Collectors.toSet()));
        return values.stream().map(value -> episodeView(context, value, residentById, encounterByEpisode,
                detailByEpisode, occupancyByEpisode, latestHistoryByEncounter, locationMap, departmentById, practitionerNameById)).toList();
    }

    private EpisodeView episodeView(ExecutionContext context, CareEpisode episode) {
        Map<Long, ServiceLocation> locationMap = locations
                .findByTenantIdAndOrganizationIdOrderBySortOrderAscCodeAsc(
                        context.tenantId(), context.organizationId()).stream()
                .collect(Collectors.toMap(ServiceLocation::id, Function.identity()));
        Map<Long, String> practitionerNameById = episode.primaryPractitionerId() == null ? Map.of()
                : resolvePractitionerNames(context.tenantId(), Set.of(episode.primaryPractitionerId()));
        return episodeView(context, episode, Map.of(), Map.of(), Map.of(), Map.of(), Map.of(),
                locationMap, Map.of(), practitionerNameById);
    }

    private Map<Long, String> resolvePractitionerNames(Long tenantId, Set<Long> practitionerIds) {
        if (practitionerIds.isEmpty()) return Map.of();
        return organizations.listStaff(tenantId).stream()
                .filter(staff -> practitionerIds.contains(staff.id()))
                .collect(Collectors.toMap(StaffView::id, StaffView::fullName, (a, b) -> a));
    }

    private EpisodeView episodeView(ExecutionContext context, CareEpisode episode,
                                    Map<Long, ResidentSnapshot> residentById,
                                    Map<Long, InpatientEncounter> encounterByEpisode,
                                    Map<Long, InpatientEpisodeDetail> detailByEpisode,
                                    Map<Long, InpatientBedOccupancy> occupancyByEpisode,
                                    Map<Long, EncounterLocationHistory> latestHistoryByEncounter,
                                    Map<Long, ServiceLocation> locationMap,
                                    Map<Long, DepartmentView> departmentById,
                                    Map<Long, String> practitionerNameById) {
        ResidentSnapshot resident = residentById.get(episode.residentId());
        if (resident == null) resident = residents.requireSnapshot(episode.residentId());
        InpatientEncounter encounter = encounterByEpisode.get(episode.id());
        if (encounter == null) encounter = requireEncounter(context, episode.id());
        InpatientEpisodeDetail detail = detailByEpisode.get(episode.id());
        if (detail == null) detail = episodeDetails.findByEpisodeIdAndTenantId(episode.id(), context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_DETAIL_NOT_FOUND", "住院明细不存在"));
        InpatientBedOccupancy occupancy = occupancyByEpisode.get(episode.id());
        if (occupancy == null) occupancy = occupancies.findByTenantIdAndEpisodeId(context.tenantId(), episode.id())
                .orElse(null);
        EncounterLocationHistory latestHistory = null;
        if (occupancy == null) {
            latestHistory = latestHistoryByEncounter.get(encounter.id());
            if (latestHistory == null) {
                List<EncounterLocationHistory> histories = locationHistories
                        .findByTenantIdAndEncounterIdOrderByStartAtAscIdAsc(context.tenantId(), encounter.id());
                if (!histories.isEmpty()) latestHistory = histories.getLast();
            }
        }
        ServiceLocation bed = occupancy == null ? null : locationMap.get(occupancy.bedLocationId());
        ServiceLocation room = bed == null ? null : locationMap.get(bed.parentId());
        ServiceLocation bedWard = room != null && "ROOM".equals(room.locationType())
                ? locationMap.get(room.parentId()) : room;
        // 病区优先取入院登记时保存的病区（可在未分床时存在），其次才是床位所在病区；已出院无占床时优先取位置历史快照。
        ServiceLocation ward = detail.wardLocationId() == null ? bedWard : locationMap.get(detail.wardLocationId());
        if (ward == null) ward = bedWard;
        Long wardId = ward == null ? null : ward.id();
        String wardName = ward == null ? null : ward.name();
        Long roomId = room == null || "WARD".equals(room.locationType()) ? null : room.id();
        String roomName = room == null || "WARD".equals(room.locationType()) ? null : room.name();
        String bedNo = bed == null ? detail.bedNoSnapshot() : bed.name();
        if (occupancy == null && latestHistory != null) {
            if (latestHistory.wardLocationId() != null) wardId = latestHistory.wardLocationId();
            if (latestHistory.wardNameSnapshot() != null) wardName = latestHistory.wardNameSnapshot();
            if (latestHistory.roomLocationId() != null) roomId = latestHistory.roomLocationId();
            if (latestHistory.roomNameSnapshot() != null) roomName = latestHistory.roomNameSnapshot();
            if (latestHistory.bedNameSnapshot() != null) bedNo = latestHistory.bedNameSnapshot();
        }
        DepartmentView department = departmentOf(context, encounter.departmentId(), departmentById);
        Long admissionDepartmentId = detail.admissionDepartmentId() == null
                ? encounter.departmentId() : detail.admissionDepartmentId();
        DepartmentView admissionDepartment = departmentOf(context, admissionDepartmentId, departmentById);
        return new EpisodeView(
                episode.id(), episode.revision(), episode.episodeNo(), episode.status().name(),
                resident.id(), resident.fullName(), resident.healthRecordNo(), resident.gender(), resident.birthDate(),
                episode.organizationId(), encounter.departmentId(), department.name(),
                admissionDepartmentId, admissionDepartment.name(),
                encounter.id(), encounter.encounterNo(),
                wardId, wardName, roomId, roomName,
                bed == null ? null : bed.id(), bedNo,
                detail.admissionTypeCode(), detail.admissionSourceCode(), detail.admissionReason(),
                detail.admissionMethodCode(), detail.conditionCode(), detail.paymentMethodCode(),
                detail.referralOrganizationName(), detail.emergencyContactName(),
                detail.emergencyContactRelationship(), detail.emergencyContactPhone(), detail.admissionNote(),
                detail.nursingLevelCode(), detail.dietCode(),
                episode.primaryPractitionerId(),
                episode.primaryPractitionerId() == null ? null : practitionerNameById.get(episode.primaryPractitionerId()),
                episode.startAt(), episode.endAt(), detail.dischargeDispositionCode(), detail.dischargeNote(),
                insuranceRegistration(detail, episode.id()));
    }

    /** 非基本医保付费方式直接视为无需办理；基本医保读取已落库的登记结果（未办理时为 FAILED）。 */
    private InsuranceRegistrationView insuranceRegistration(InpatientEpisodeDetail detail, Long episodeId) {
        if (!InpatientInsuranceRegistrationService.BASIC_MEDICAL_INSURANCE.equals(detail.paymentMethodCode())) {
            return InsuranceRegistrationView.notRequired();
        }
        var view = insuranceRegistrations.view(episodeId);
        return new InsuranceRegistrationView(view.status(), view.insuranceVisitNo(), view.registeredAt(), view.message());
    }

    /** 医保住院登记所需的入院科室、病区、床位、主治医师、入院情况、主诊断与经办人上下文。 */
    @Transactional(readOnly = true)
    public InpatientInsuranceRegistrationService.InpatientRegistrationContext insuranceRegistrationContext(
            Long episodeId, boolean requireAdmitAuthority) {
        ExecutionContext context = requireAdmitAuthority ? requireAction("INPATIENT.ACCESS") : requireContext();
        CareEpisode episode = requireEpisode(context, episodeId);
        EpisodeView view = episodeView(context, episode);
        DepartmentView department = organizations.requireDepartment(
                context.tenantId(), context.organizationId(), view.admissionDepartmentId());

        // 仅当住院记录真实选定了收治/主治医师时才透传 atddr_no / dr_name，未选则留空，严禁冒充。
        String atddrNo = null;
        String drName = null;
        if (episode.primaryPractitionerId() != null) {
            StaffDetailView attending = organizations.requireStaff(context.tenantId(), episode.primaryPractitionerId());
            if (attending != null && attending.practitioner() != null) {
                atddrNo = Strings.trimToNull(attending.practitioner().code());
                drName = Strings.trimToNull(attending.practitioner().fullName());
            }
        }

        // 入院初步主诊断（含预约调入与登记时录入的结构化 ICD 诊断）
        List<EncounterDiagnosisDirectory.DiagnosisSnapshot> admissionDiags = encounterDiagnoses
                .findActiveDiagnoses(context.tenantId(), view.encounterId(), "ADMISSION");
        EncounterDiagnosisDirectory.DiagnosisSnapshot primaryDiag = admissionDiags.stream()
                .filter(d -> "PRIMARY".equals(d.diagnosisType()))
                .findFirst()
                .orElse(admissionDiags.isEmpty() ? null : admissionDiags.get(0));
        String diseCodg = primaryDiag == null ? null : Strings.trimToNull(primaryDiag.code());
        String diseName = primaryDiag == null ? null : Strings.trimToNull(primaryDiag.display());

        // 经办人传当前操作登记员编码（或登录名/用户 ID）
        String operatorId = resolveOperatorId(context);

        return new InpatientInsuranceRegistrationService.InpatientRegistrationContext(
                department.code(), view.admissionDepartmentName(), view.wardName(), view.bedNo(),
                atddrNo, drName,
                Strings.trimToNull(view.admissionReason()),
                diseCodg, diseName, operatorId);
    }

    private String resolveOperatorId(ExecutionContext context) {
        if (context.practitionerId() != null) {
            try {
                StaffDetailView staff = organizations.requireStaff(context.tenantId(), context.practitionerId());
                if (staff != null && staff.practitioner() != null && Strings.trimToNull(staff.practitioner().code()) != null) {
                    return staff.practitioner().code().trim();
                }
            } catch (RuntimeException ignored) {
                // 操作账号未绑定在职人员档案时回退至登录名或用户 ID
            }
        }
        String actor = Strings.trimToNull(context.actor());
        if (actor != null) return actor;
        return context.subjectId() == null ? null : String.valueOf(context.subjectId());
    }

    /** 读取单个住院周期视图（含医保住院登记当前状态）。 */
    @Transactional(readOnly = true)
    public EpisodeView episode(Long episodeId) {
        ExecutionContext context = requireContext();
        return episodeView(context, requireEpisode(context, episodeId));
    }

    private DepartmentView departmentOf(ExecutionContext context, Long departmentId,
                                        Map<Long, DepartmentView> departmentById) {
        DepartmentView department = departmentById.get(departmentId);
        return department != null ? department : organizations.requireDepartment(
                context.tenantId(), context.organizationId(), departmentId);
    }

    private EpisodeView replayEpisode(ExecutionContext context, String commandCode) {
        return events.findByTenantIdAndCommandCode(context.tenantId(), commandCode)
                .filter(value -> value.episodeId() != null)
                .map(value -> episodes.findByIdAndTenantId(value.episodeId(), context.tenantId())
                        .map(episode -> episodeView(context, episode))
                        .orElseThrow(() -> notFound("INPATIENT_EPISODE_NOT_FOUND", "住院记录不存在")))
                .orElse(null);
    }

    private InpatientBedProfile requireAvailableBed(ExecutionContext context, Long bedId, String residentGender) {
        InpatientBedProfile bed = bedProfiles.findLocked(context.tenantId(), bedId)
                .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "床位不存在"));
        if (!"AVAILABLE".equals(bed.operationalStatus())) {
            throw conflict("INPATIENT_BED_UNAVAILABLE", "床位当前不可分配");
        }
        if (!"ANY".equals(bed.genderRestriction()) && !bed.genderRestriction().equals(residentGender)) {
            throw conflict("INPATIENT_BED_GENDER_RESTRICTED", "床位性别限制与患者不匹配");
        }
        return bed;
    }

    /** 校验床位、所属病房、所属病区的三级启用状态、有效期、病房性别限制及所属护理单元。 */
    private ServiceLocation requireAssignableBedHierarchy(
            ExecutionContext context, InpatientBedProfile bed, String residentGender) {
        LocalDate today = BusinessTime.today();
        ServiceLocation bedLocation = locations.findByIdAndTenantId(bed.bedLocationId(), context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "床位位置不存在"));
        if (!context.organizationId().equals(bedLocation.organizationId())
                || !"BED".equals(bedLocation.locationType())) {
            throw forbidden("INPATIENT_BED_SCOPE_DENIED", "床位不属于当前机构");
        }
        if (!isLocationEffective(bedLocation, today)) {
            throw conflict("INPATIENT_BED_INACTIVE", "床位已停用或不在有效期内");
        }
        ServiceLocation parent = bedLocation.parentId() == null ? null
                : locations.findByIdAndTenantId(bedLocation.parentId(), context.tenantId()).orElse(null);
        ServiceLocation room = parent != null && "ROOM".equals(parent.locationType()) ? parent : null;
        if (room != null) {
            if (!isLocationEffective(room, today)) {
                throw conflict("INPATIENT_ROOM_INACTIVE", "所属病房已停用或不在有效期内");
            }
            InpatientRoomProfile roomProfile = roomProfiles.findById(room.id())
                    .filter(rp -> context.tenantId().equals(rp.tenantId()))
                    .orElse(null);
            if (roomProfile != null
                    && !"ANY".equals(roomProfile.genderRestriction())
                    && !roomProfile.genderRestriction().equals(residentGender)) {
                throw conflict("INPATIENT_BED_GENDER_RESTRICTED", "病房性别限制与患者不匹配");
            }
        }
        ServiceLocation ward = room != null && room.parentId() != null
                ? locations.findByIdAndTenantId(room.parentId(), context.tenantId()).orElse(null)
                : (parent != null && "WARD".equals(parent.locationType()) ? parent : null);
        if (ward == null || !"WARD".equals(ward.locationType())
                || !context.organizationId().equals(ward.organizationId())
                || !isLocationEffective(ward, today) || ward.departmentId() == null) {
            throw conflict("INPATIENT_WARD_INVALID", "所属病区已停用或不在有效期内");
        }
        requireNursingDepartment(context, ward.departmentId());
        return bedLocation;
    }

    private void requireWardDepartmentLink(ExecutionContext context, Long departmentId, Long wardId) {
        requireWardDepartmentLink(context, departmentId, wardId, "所选病区未关联入院科室：");
    }

    private void requireWardDepartmentLink(ExecutionContext context, Long departmentId, Long wardId, String messagePrefix) {
        if (!wardDepartments.existsByTenantIdAndWardIdAndDepartmentId(context.tenantId(), wardId, departmentId)) {
            DepartmentView dept = organizations.requireDepartment(context.tenantId(), context.organizationId(), departmentId);
            throw badRequest("INPATIENT_WARD_DEPT_MISMATCH", messagePrefix + dept.name());
        }
    }

    private Long requireAttendingPractitioner(ExecutionContext context, Long practitionerId) {
        if (practitionerId == null) return null;
        LocalDate today = BusinessTime.today();
        StaffDetailView staff = organizations.requireStaff(context.tenantId(), practitionerId);
        if (staff == null || staff.practitioner() == null || !"ACTIVE".equals(staff.practitioner().sdPersonnelStatus())) {
            throw badRequest("INPATIENT_ATTENDING_DOCTOR_INVALID", "所选收治/主治医师不存在或已停用");
        }
        boolean activeInOrg = staff.employments().stream().anyMatch(emp ->
                context.organizationId().equals(emp.organizationId())
                        && "ACTIVE".equals(emp.sdPersonnelStatus())
                        && (emp.hireDate() == null || !emp.hireDate().isAfter(today))
                        && (emp.leaveDate() == null || !emp.leaveDate().isBefore(today)));
        if (!activeInOrg) {
            throw badRequest("INPATIENT_ATTENDING_DOCTOR_INVALID", "所选收治/主治医师不在当前机构在职");
        }
        return staff.practitioner().id();
    }

    private static void validateAdmissionTime(Instant admittedAt, LocalDate residentBirthDate) {
        if (admittedAt.isAfter(Instant.now().plusSeconds(300))) {
            throw badRequest("INPATIENT_ADMISSION_TIME_FUTURE", "入院时间不能晚于当前时间");
        }
        LocalDate admittedDate = admittedAt.atZone(BusinessTime.ZONE).toLocalDate();
        if (residentBirthDate != null && admittedDate.isBefore(residentBirthDate)) {
            throw badRequest("INPATIENT_ADMISSION_TIME_BEFORE_BIRTH", "入院时间不能早于患者出生日期");
        }
        if (admittedDate.isBefore(MIN_ADMISSION_DATE)) {
            throw badRequest("INPATIENT_ADMISSION_TIME_TOO_EARLY", "入院时间年份异常，请核对后重新填写");
        }
    }

    private static String deriveAdmissionTypeCode(String requestedTypeCode, String admissionSourceCode) {
        String explicit = optionalCode(requestedTypeCode);
        if (explicit != null) return explicit;
        return switch (admissionSourceCode) {
            case "EMERGENCY" -> "EMERGENCY";
            case "REFERRAL" -> "TRANSFER";
            default -> "GENERAL";
        };
    }

    private static String requireEnumCode(String value, Set<String> allowed, String code, String message) {
        String normalized = optionalCode(value);
        if (normalized == null || !allowed.contains(normalized)) {
            throw badRequest(code, message);
        }
        return normalized;
    }

    private static void requireAdmittedAndRevision(CareEpisode episode, long expectedRevision) {
        if (episode.status() != CareEpisodeStatus.ADMITTED) {
            throw conflict("INPATIENT_EPISODE_NOT_ADMITTED", "患者当前非在院状态，请刷新后重试");
        }
        if (episode.revision() != expectedRevision) {
            throw conflict("INPATIENT_REVISION_CONFLICT", "住院记录已被其他用户更新，请刷新后重试");
        }
    }

    private static void executeEpisodeStateTransition(Runnable action) {
        try {
            action.run();
        } catch (IllegalStateException exception) {
            String message = exception.getMessage();
            if ("STALE_REVISION".equals(message)) {
                throw conflict("INPATIENT_REVISION_CONFLICT", "住院记录已被其他用户更新，请刷新后重试");
            }
            if ("NOT_ADMITTED".equals(message) || "NOT_IN_PROGRESS".equals(message)) {
                throw conflict("INPATIENT_EPISODE_NOT_ADMITTED", "患者当前非在院状态，请刷新后重试");
            }
            throw conflict("INPATIENT_STATE_CONFLICT", "住院记录状态已变更，请刷新后重试");
        }
    }

    private Long scalarWardIdOfBed(Long tenantId, Long bedId) {
        Long currentId = bedId;
        for (int depth = 0; depth < 3 && currentId != null; depth++) {
            List<Object[]> rows = locations.findParentAndType(currentId, tenantId);
            if (rows.isEmpty()) return null;
            Object[] row = rows.getFirst();
            Long parentId = (Long) row[0];
            String type = (String) row[1];
            if (depth > 0 && "WARD".equals(type)) return currentId;
            currentId = parentId;
        }
        return null;
    }

    private ServiceLocation requireBedLocation(ExecutionContext context, Long bedId) {
        ServiceLocation location = locations.findByIdAndTenantId(bedId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "床位位置不存在"));
        if (!context.organizationId().equals(location.organizationId()) || !"BED".equals(location.locationType())
                || !"ACTIVE".equals(location.status())) {
            throw forbidden("INPATIENT_BED_SCOPE_DENIED", "床位不属于当前机构或已停用");
        }
        return location;
    }

    private DepartmentView requireNursingDepartment(ExecutionContext context, Long departmentId) {
        DepartmentView department = organizations.requireDepartment(
                context.tenantId(), context.organizationId(), departmentId);
        if (!"NURSING".equals(department.sdDepartmentProperty()) || !"ACTIVE".equals(department.sdOrgStatus())) {
            throw badRequest("INPATIENT_NURSING_UNIT_REQUIRED", "床位必须归属已启用的护理单元");
        }
        return department;
    }

    private DepartmentView requireAdmissionDepartment(ExecutionContext context, Long departmentId) {
        if (departmentId == null) throw badRequest("INPATIENT_ADMISSION_DEPARTMENT_REQUIRED", "请选择入院科室");
        DepartmentView department = organizations.requireDepartment(
                context.tenantId(), context.organizationId(), departmentId);
        if (!"CLINICAL".equals(department.sdDepartmentProperty())
                || !DepartmentBusinessPolicy.active(department, BusinessTime.today())) {
            throw badRequest("INPATIENT_ADMISSION_DEPARTMENT_INVALID", "入院科室必须是本机构已启用的临床科室");
        }
        return department;
    }

    private ServiceLocation requireWard(ExecutionContext context, Long wardId) {
        if (wardId == null) throw badRequest("INPATIENT_WARD_REQUIRED", "请选择入院病区");
        ServiceLocation ward = locations.findByIdAndTenantId(wardId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_WARD_NOT_FOUND", "入院病区不存在"));
        if (!context.organizationId().equals(ward.organizationId()) || !"WARD".equals(ward.locationType())
                || !isLocationEffective(ward, BusinessTime.today()) || ward.departmentId() == null) {
            throw badRequest("INPATIENT_WARD_INVALID", "入院病区必须是本机构已启用的病区");
        }
        return ward;
    }

    /** 床位向上经病房（可选）到病区；找不到病区时返回 null。 */
    private ServiceLocation wardOf(ExecutionContext context, ServiceLocation bed) {
        ServiceLocation current = bed;
        for (int depth = 0; depth < 3 && current != null && current.parentId() != null; depth++) {
            current = locations.findByIdAndTenantId(current.parentId(), context.tenantId()).orElse(null);
            if (current != null && "WARD".equals(current.locationType())) return current;
        }
        return null;
    }

    private void requireBedInWard(ExecutionContext context, ServiceLocation bed, ServiceLocation ward) {
        ServiceLocation bedWard = wardOf(context, bed);
        if (bedWard == null || !bedWard.id().equals(ward.id())) {
            throw badRequest("INPATIENT_BED_WARD_MISMATCH", "所选床位不属于入院病区");
        }
    }

    private CareEpisode requireLockedEpisode(ExecutionContext context, Long episodeId) {
        CareEpisode episode = episodes.findLocked(context.tenantId(), episodeId)
                .orElseThrow(() -> notFound("INPATIENT_EPISODE_NOT_FOUND", "住院记录不存在"));
        if (!context.organizationId().equals(episode.organizationId())) {
            throw forbidden("INPATIENT_SCOPE_DENIED", "住院记录不属于当前机构");
        }
        return episode;
    }

    private CareEpisode requireEpisode(ExecutionContext context, Long episodeId) {
        CareEpisode episode = episodes.findByIdAndTenantId(episodeId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_EPISODE_NOT_FOUND", "住院记录不存在"));
        if (!context.organizationId().equals(episode.organizationId())) {
            throw forbidden("INPATIENT_SCOPE_DENIED", "住院记录不属于当前机构");
        }
        return episode;
    }

    private InpatientEncounter requireEncounter(ExecutionContext context, Long episodeId) {
        return encounters.findByTenantIdAndEpisodeId(context.tenantId(), episodeId)
                .orElseThrow(() -> notFound("INPATIENT_ENCOUNTER_NOT_FOUND", "住院接触不存在"));
    }

    private EncounterLocationHistory requireActiveLocationHistory(ExecutionContext context, Long encounterId) {
        return locationHistories.findFirstByTenantIdAndEncounterIdAndStatusOrderByStartAtDesc(
                        context.tenantId(), encounterId, EncounterLocationHistoryStatus.ACTIVE)
                .orElseThrow(() -> conflict("INPATIENT_LOCATION_HISTORY_MISSING", "当前床位历史不存在"));
    }

    private ExecutionContext requireContext() {
        ExecutionContext context = contextProvider.requireCurrent();
        if (context.organizationId() == null) {
            throw badRequest("WORK_CONTEXT_REQUIRED", "请先选择医疗机构工作上下文");
        }
        organizations.requireOrganization(context.tenantId(), context.organizationId());
        return context;
    }

    private ExecutionContext requireAction(String authority) {
        ExecutionContext context = requireContext();
        if (!context.hasAuthority(authority) && !context.hasAuthority("ROLE_ADMIN")) {
            throw forbidden("INPATIENT_ACTION_DENIED", "当前岗位无权执行该住院操作");
        }
        return context;
    }

    private static Long requireActor(ExecutionContext context) {
        if (context.subjectId() == null) throw forbidden("ACTOR_REQUIRED", "当前操作人身份不可用");
        return context.subjectId();
    }

    private static String requireCommand(String value) {
        String command = Strings.trimToNull(value);
        if (command == null) throw badRequest("INPATIENT_COMMAND_REQUIRED", "业务请求号不能为空");
        return command;
    }


    private static boolean matches(EpisodeView value, String keyword) {
        String normalized = Strings.trimToNull(keyword);
        if (normalized == null) return true;
        String lowered = normalized.toLowerCase(Locale.ROOT);
        return value.residentName().toLowerCase(Locale.ROOT).contains(lowered)
                || value.healthRecordNo().toLowerCase(Locale.ROOT).contains(lowered)
                || value.episodeNo().toLowerCase(Locale.ROOT).contains(lowered)
                || value.bedNo() != null && value.bedNo().toLowerCase(Locale.ROOT).contains(lowered);
    }

    private EncounterLocationHistory newLocationHistory(
            ExecutionContext context, Long encounterId, ServiceLocation bedLocation,
            String reason, Long actorId, Instant startedAt) {
        ServiceLocation parent = bedLocation.parentId() == null ? null
                : locations.findByIdAndTenantId(bedLocation.parentId(), context.tenantId()).orElse(null);
        ServiceLocation room = parent != null && "ROOM".equals(parent.locationType()) ? parent : null;
        ServiceLocation ward = room != null && room.parentId() != null
                ? locations.findByIdAndTenantId(room.parentId(), context.tenantId()).orElse(null)
                : (parent != null && "WARD".equals(parent.locationType()) ? parent : null);
        return new EncounterLocationHistory(
                context.tenantId(), encounterId, bedLocation.id(), reason, actorId, startedAt,
                ward == null ? null : ward.id(), ward == null ? null : ward.name(),
                room == null ? null : room.id(), room == null ? null : room.name(),
                bedLocation.code(), bedLocation.name());
    }

    private static boolean isLocationEffective(ServiceLocation loc, LocalDate today) {
        return loc != null
                && "ACTIVE".equals(loc.status())
                && (loc.validFrom() == null || !loc.validFrom().isAfter(today))
                && (loc.validTo() == null || !loc.validTo().isBefore(today));
    }

    private static boolean isActiveNursingDepartment(DepartmentView dept) {
        return dept != null
                && "NURSING".equals(dept.sdDepartmentProperty())
                && "ACTIVE".equals(dept.sdOrgStatus());
    }

    private static String normalize(String value) {
        String trimmed = Strings.trimToNull(value);
        return trimmed == null ? "" : trimmed.toUpperCase(Locale.ROOT);
    }

    private static String optionalCode(String value) {
        String normalized = normalize(value);
        return normalized.isEmpty() ? null : normalized;
    }

    private static String defaultText(String value, String fallback) {
        String normalized = Strings.trimToNull(value);
        return normalized == null ? fallback : normalized;
    }

    private static List<DiagnosisInput> normalizeDiagnoses(List<DiagnosisCommand> values, String stageName) {
        if (values == null || values.isEmpty()) {
            throw badRequest("INPATIENT_DIAGNOSIS_REQUIRED", "至少需要一条" + stageName + "诊断");
        }
        List<DiagnosisInput> normalized = values.stream().map(value -> new DiagnosisInput(
                requiredText(value.code(), "INPATIENT_DIAGNOSIS_CODE_REQUIRED", "诊断编码不能为空").toUpperCase(Locale.ROOT),
                requiredText(value.display(), "INPATIENT_DIAGNOSIS_DISPLAY_REQUIRED", "诊断名称不能为空"),
                requiredDiagnosisType(value.diagnosisType()),
                requiredVerificationStatus(value.verificationStatus()),
                value.conceptId(), value.diagnosisDomain(),
                optionalClinicalNote(value.clinicalNote()),
                optionalAdmissionCondition(value.admissionCondition()),
                optionalTreatmentOutcome(value.treatmentOutcome()))).toList();
        if (normalized.stream().filter(value -> "PRIMARY".equals(value.diagnosisType())).count() > 1) {
            throw badRequest("INPATIENT_PRIMARY_DIAGNOSIS_DUPLICATE", stageName + "诊断只能有一条主要诊断");
        }
        if (new LinkedHashSet<>(normalized.stream().map(DiagnosisInput::code).toList()).size() != normalized.size()) {
            throw badRequest("INPATIENT_DIAGNOSIS_CODE_DUPLICATE", "同一诊断编码不能重复提交");
        }
        return normalized;
    }

    private Map<Long, String> diagnosisRecorderNames(
            Long tenantId, List<EncounterDiagnosisDirectory.DiagnosisSnapshot> snapshots) {
        Map<Long, String> names = new LinkedHashMap<>();
        for (EncounterDiagnosisDirectory.DiagnosisSnapshot snapshot : snapshots) {
            Long userId = snapshot.updatedBy();
            if (userId == null || names.containsKey(userId)) continue;
            try {
                var account = identities.requireAccount(tenantId, userId);
                String name = account.practitionerId() == null
                        ? Strings.trimToNull(account.username())
                        : Strings.trimToNull(organizations.requireStaff(tenantId, account.practitionerId()).practitioner().fullName());
                if (name == null) name = Strings.trimToNull(account.username());
                if (name != null) names.put(userId, name);
            } catch (RuntimeException ignored) {
                // ignore missing or deleted user account
            }
        }
        return names;
    }

    private static DischargeDiagnosisView diagnosisView(
            EncounterDiagnosisDirectory.DiagnosisSnapshot value, Map<Long, String> userNames) {
        return new DischargeDiagnosisView(value.id(), value.diagnosisStage(), value.code(), value.display(),
                value.diagnosisType(), value.verificationStatus(), value.diagnosisStatus(), value.conceptId(),
                value.diagnosisDomain(), value.sortOrder(), value.clinicalNote(), value.admissionCondition(),
                value.treatmentOutcome(), value.recordedAt(),
                value.updatedBy() == null ? null : userNames.get(value.updatedBy()));
    }

    private static AdmissionDiagnosisView admissionDiagnosisView(
            EncounterDiagnosisDirectory.DiagnosisSnapshot value, Map<Long, String> userNames) {
        return new AdmissionDiagnosisView(value.id(), value.diagnosisStage(), value.code(), value.display(),
                value.diagnosisType(), value.verificationStatus(), value.diagnosisStatus(), value.conceptId(),
                value.diagnosisDomain(), value.sortOrder(), value.clinicalNote(), value.admissionCondition(),
                value.treatmentOutcome(), value.recordedAt(),
                value.updatedBy() == null ? null : userNames.get(value.updatedBy()));
    }

    private static String optionalClinicalNote(String value) {
        String normalized = Strings.trimToNull(value);
        if (normalized != null && normalized.length() > 500) {
            throw badRequest("INPATIENT_DIAGNOSIS_NOTE_TOO_LONG", "诊断补充说明不能超过 500 个字符");
        }
        return normalized;
    }

    private static String optionalAdmissionCondition(String value) {
        String normalized = normalize(value);
        if (normalized.isEmpty()) return null;
        if (!Set.of("1", "2", "3", "4").contains(normalized)) {
            throw badRequest("INPATIENT_ADMISSION_CONDITION_INVALID", "入院病情代码仅支持 1(有)/2(临床未确定)/3(情况不明)/4(无)");
        }
        return normalized;
    }

    private static String optionalTreatmentOutcome(String value) {
        String normalized = normalize(value);
        if (normalized.isEmpty()) return null;
        if (!Set.of("CURED", "IMPROVED", "UNHEALED", "DEAD", "OTHER").contains(normalized)) {
            throw badRequest("INPATIENT_TREATMENT_OUTCOME_INVALID", "治疗转归代码不合法");
        }
        return normalized;
    }

    private static String requiredDiagnosisType(String value) {
        String normalized = normalize(value);
        if (!Set.of("PRIMARY", "SECONDARY").contains(normalized)) {
            throw badRequest("INPATIENT_DIAGNOSIS_TYPE_INVALID", "诊断类型必须为主要诊断或次要诊断");
        }
        return normalized;
    }

    private static String requiredVerificationStatus(String value) {
        String normalized = normalize(value);
        if (!Set.of("CONFIRMED", "PROVISIONAL").contains(normalized)) {
            throw badRequest("INPATIENT_DIAGNOSIS_VERIFICATION_INVALID", "诊断确认状态不合法");
        }
        return normalized;
    }

    private static String requiredText(String value, String code, String message) {
        String normalized = Strings.trimToNull(value);
        if (normalized == null) throw badRequest(code, message);
        return normalized;
    }

    private String requireContactRelationship(ExecutionContext context, String value) {
        String normalized = Strings.trimToNull(value);
        if (normalized == null) return null;
        boolean valid = dictionaries.resolveActiveItems(context.tenantId(), "PI_RELATED_PERSON_RELATIONSHIP")
                .stream().anyMatch(item -> item.code().equals(normalized));
        if (!valid) throw badRequest("INPATIENT_CONTACT_RELATIONSHIP_INVALID", "患者关系不在基础字典中");
        return normalized;
    }

    public record AdmissionCommand(
            Long residentId, Long admissionDepartmentId, Long wardId, Long bedId, String admissionTypeCode, String admissionSourceCode,
            String admissionReason, String nursingLevelCode, String dietCode,
            Long responsibleNurseId, Long primaryPractitionerId, Instant admittedAt, String admissionMethodCode, String conditionCode,
            String paymentMethodCode, String referralOrganizationName, String emergencyContactName,
            String emergencyContactRelationship, String emergencyContactPhone, String admissionNote,
            String commandCode, Long appointmentId, List<DiagnosisCommand> initialDiagnoses) {
        public AdmissionCommand(
                Long residentId, Long admissionDepartmentId, Long wardId, Long bedId, String admissionTypeCode, String admissionSourceCode,
                String admissionReason, String nursingLevelCode, String dietCode,
                Long responsibleNurseId, Instant admittedAt, String admissionMethodCode, String conditionCode,
                String paymentMethodCode, String referralOrganizationName, String emergencyContactName,
                String emergencyContactRelationship, String emergencyContactPhone, String admissionNote,
                String commandCode) {
            this(residentId, admissionDepartmentId, wardId, bedId, admissionTypeCode, admissionSourceCode,
                    admissionReason, nursingLevelCode, dietCode, responsibleNurseId, null, admittedAt,
                    admissionMethodCode, conditionCode, paymentMethodCode, referralOrganizationName,
                    emergencyContactName, emergencyContactRelationship, emergencyContactPhone, admissionNote,
                    commandCode, null, null);
        }
    }

    public record RecordDischargeDiagnosesCommand(
            long expectedEpisodeRevision, List<DiagnosisCommand> diagnoses, String commandCode) {
    }

    public record RecordAdmissionDiagnosesCommand(
            long expectedEpisodeRevision, List<DiagnosisCommand> diagnoses, String commandCode) {
    }

    public record RecordRevisedDiagnosesCommand(
            long expectedEpisodeRevision, List<DiagnosisCommand> diagnoses, String commandCode) {
    }

    public record DiagnosisCommand(
            String code, String display, String diagnosisType, String verificationStatus, Long conceptId, String diagnosisDomain,
            String clinicalNote, String admissionCondition, String treatmentOutcome) {
        public DiagnosisCommand(
                String code, String display, String diagnosisType, String verificationStatus, Long conceptId, String diagnosisDomain) {
            this(code, display, diagnosisType, verificationStatus, conceptId, diagnosisDomain, null, null, null);
        }
    }

    public record MovementCommand(long expectedRevision, Long targetBedId, String reason, String commandCode) {
    }

    public record AssignBedCommand(long expectedRevision, Long targetBedId, String commandCode) {
    }

    public record DischargeCommand(long expectedRevision, String dispositionCode, String note, String commandCode) {
    }

    public record BedStatusCommand(long expectedRevision, String status, String reason, String commandCode) {
    }
}
