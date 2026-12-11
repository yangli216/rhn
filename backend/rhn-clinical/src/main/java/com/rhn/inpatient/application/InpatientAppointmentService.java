package com.rhn.inpatient.application;

import com.rhn.healthcore.api.EncounterDiagnosisDirectory;
import com.rhn.healthcore.api.EncounterDiagnosisDirectory.DiagnosisSnapshot;
import com.rhn.healthcore.api.OutpatientAppointmentSourceDirectory;
import com.rhn.healthcore.api.OutpatientAppointmentSourceDirectory.OutpatientEncounterSource;
import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.healthcore.api.ResidentDirectory.ResidentSnapshot;
import com.rhn.inpatient.api.InpatientAppointmentViews.AppointmentDiagnosisView;
import com.rhn.inpatient.api.InpatientAppointmentViews.AppointmentOptionsView;
import com.rhn.inpatient.api.InpatientAppointmentViews.DepartmentOptionView;
import com.rhn.inpatient.api.InpatientAppointmentViews.InpatientAppointmentView;
import com.rhn.inpatient.api.InpatientAppointmentViews.WardOptionView;
import com.rhn.inpatient.domain.CareEpisode;
import com.rhn.inpatient.domain.InpatientAppointment;
import com.rhn.inpatient.domain.InpatientAppointmentStatus;
import com.rhn.inpatient.domain.ServiceLocation;
import com.rhn.inpatient.infrastructure.CareEpisodeRepository;
import com.rhn.inpatient.infrastructure.InpatientAppointmentRepository;
import com.rhn.inpatient.infrastructure.InpatientWardDepartmentRepository;
import com.rhn.inpatient.infrastructure.ServiceLocationRepository;
import com.rhn.platform.configuration.api.ConfigurationDirectory;
import com.rhn.platform.numbering.api.BusinessNumberGenerator;
import com.rhn.platform.organization.api.DepartmentBusinessPolicy;
import com.rhn.platform.organization.api.DepartmentView;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.platform.organization.api.StaffView;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import com.rhn.shared.text.Strings;
import com.rhn.shared.time.BusinessTime;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.forbidden;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class InpatientAppointmentService {
    public static final String VALIDITY_DAYS_PARAM_KEY = "inpatient.appointment.validity-days";
    private static final int DEFAULT_VALIDITY_DAYS = 7;

    private final ExecutionContextProvider contextProvider;
    private final ResidentDirectory residents;
    private final OrganizationDirectory organizations;
    private final ConfigurationDirectory configuration;
    private final BusinessNumberGenerator numbers;
    private final OutpatientAppointmentSourceDirectory outpatientSources;
    private final EncounterDiagnosisDirectory encounterDiagnoses;
    private final InpatientAppointmentRepository appointments;
    private final ServiceLocationRepository locations;
    private final InpatientWardDepartmentRepository wardDepartments;
    private final CareEpisodeRepository episodes;
    private final JsonCodec jsonCodec;

    public InpatientAppointmentService(
            ExecutionContextProvider contextProvider,
            ResidentDirectory residents,
            OrganizationDirectory organizations,
            ConfigurationDirectory configuration,
            BusinessNumberGenerator numbers,
            OutpatientAppointmentSourceDirectory outpatientSources,
            EncounterDiagnosisDirectory encounterDiagnoses,
            InpatientAppointmentRepository appointments,
            ServiceLocationRepository locations,
            InpatientWardDepartmentRepository wardDepartments,
            CareEpisodeRepository episodes,
            JsonCodec jsonCodec) {
        this.contextProvider = contextProvider;
        this.residents = residents;
        this.organizations = organizations;
        this.configuration = configuration;
        this.numbers = numbers;
        this.outpatientSources = outpatientSources;
        this.encounterDiagnoses = encounterDiagnoses;
        this.appointments = appointments;
        this.locations = locations;
        this.wardDepartments = wardDepartments;
        this.episodes = episodes;
        this.jsonCodec = jsonCodec;
    }

    @Transactional(readOnly = true)
    public AppointmentOptionsView options() {
        ExecutionContext context = requireAnyAuthority(
                "INPATIENT.APPOINTMENT.CREATE", "INPATIENT.APPOINTMENT.VIEW",
                "INPATIENT.ACCESS", "INPATIENT.ADMIT");
        LocalDate today = BusinessTime.today();
        int validityDays = resolveValidityDays(context.tenantId(), context.organizationId());
        List<DepartmentOptionView> departments = organizations.listDepartments(context.tenantId(), context.organizationId())
                .stream()
                .filter(dept -> "CLINICAL".equals(dept.sdDepartmentProperty()) && DepartmentBusinessPolicy.active(dept, today))
                .map(dept -> new DepartmentOptionView(dept.id(), dept.code(), dept.name()))
                .toList();
        Map<Long, List<Long>> clinicalIdsByWard = new LinkedHashMap<>();
        wardDepartments.findByTenantIdAndOrganizationId(context.tenantId(), context.organizationId())
                .forEach(link -> clinicalIdsByWard
                        .computeIfAbsent(link.wardId(), ignored -> new ArrayList<>())
                        .add(link.departmentId()));
        List<WardOptionView> wards = locations.findByTenantIdAndOrganizationIdOrderBySortOrderAscCodeAsc(
                        context.tenantId(), context.organizationId()).stream()
                .filter(loc -> "WARD".equals(loc.locationType()) && isWardEffective(loc, today) && loc.departmentId() != null)
                .map(loc -> new WardOptionView(loc.id(), loc.name(), loc.departmentId(),
                        clinicalIdsByWard.getOrDefault(loc.id(), List.of()).stream().distinct().toList()))
                .toList();
        return new AppointmentOptionsView(validityDays, departments, wards);
    }

    @Transactional
    public InpatientAppointmentView create(CreateAppointmentCommand input) {
        ExecutionContext context = requireAnyAuthority("INPATIENT.APPOINTMENT.CREATE");
        String commandCode = requireText(input.commandCode(), "INPATIENT_APPOINTMENT_COMMAND_REQUIRED", "业务请求号不能为空");
        InpatientAppointment replay = appointments.findByTenantIdAndIdempotencyKey(context.tenantId(), commandCode).orElse(null);
        if (replay != null) {
            return toView(context, replay, BusinessTime.today(),
                    resolveValidityDays(context.tenantId(), context.organizationId()));
        }

        if (input.sourceEncounterId() == null) {
            throw badRequest("INPATIENT_APPOINTMENT_ENCOUNTER_REQUIRED", "开立住院预约必须关联接诊中的门诊就诊");
        }
        OutpatientEncounterSource source = outpatientSources.requireInProgressEncounter(
                context.tenantId(), input.sourceEncounterId());
        if (!context.organizationId().equals(source.organizationId())) {
            throw forbidden("INPATIENT_APPOINTMENT_SCOPE_DENIED", "来源门诊就诊不属于当前机构");
        }
        if (input.residentId() != null && !input.residentId().equals(source.residentId())) {
            throw badRequest("INPATIENT_APPOINTMENT_RESIDENT_MISMATCH", "患者与来源门诊就诊不一致");
        }
        if (input.expectedAdmissionDate() == null) {
            throw badRequest("INPATIENT_APPOINTMENT_DATE_REQUIRED", "请选择预计入院日期");
        }
        LocalDate today = BusinessTime.today();
        if (input.expectedAdmissionDate().isBefore(today)) {
            throw badRequest("INPATIENT_APPOINTMENT_DATE_PAST", "预计入院日期不能早于今天");
        }

        DepartmentView admissionDepartment = requireClinicalDepartment(context, input.admissionDepartmentId());
        ServiceLocation ward = input.wardId() == null ? null : requireWard(context, input.wardId());
        if (ward != null && !wardDepartments.existsByTenantIdAndWardIdAndDepartmentId(
                context.tenantId(), ward.id(), admissionDepartment.id())) {
            throw badRequest("INPATIENT_WARD_DEPT_MISMATCH",
                    "拟入院病区未关联拟入院科室：" + admissionDepartment.name());
        }

        // 对居民主档加行锁，序列化同一患者的并发开立；过期预约先释放锁键。
        ResidentSnapshot resident = residents.requireSnapshotForUpdate(source.residentId());
        if (resident.deceased()) {
            throw badRequest("INPATIENT_RESIDENT_DECEASED", "已死亡居民不能开立住院预约");
        }
        Long actorUserId = requireActor(context);
        int validityDays = resolveValidityDays(context.tenantId(), context.organizationId());
        refreshExpiredAndEnsureNoActiveAppointment(context, resident.id(), today, validityDays, actorUserId);

        List<AppointmentDiagnosisView> diagnoses = resolveDiagnoses(
                context.tenantId(), source.encounterId(), input.diagnoses());
        AppointmentDiagnosisView primary = diagnoses.stream()
                .filter(d -> "PRIMARY".equals(d.diagnosisType()))
                .findFirst()
                .orElse(diagnoses.isEmpty() ? null : diagnoses.get(0));
        Long orderingPractitionerId = source.practitionerId() != null ? source.practitionerId()
                : (context.practitionerId() != null ? context.practitionerId() : actorUserId);

        InpatientAppointment created = new InpatientAppointment(
                context.tenantId(),
                context.organizationId(),
                resident.id(),
                numbers.next("inpatient-appointment"),
                source.encounterId(),
                orderingPractitionerId,
                source.departmentId(),
                admissionDepartment.id(),
                ward == null ? null : ward.id(),
                input.expectedAdmissionDate(),
                primary == null ? null : primary.code(),
                primary == null ? null : primary.display(),
                primary == null ? null : primary.conceptId(),
                primary == null ? null : primary.diagnosisDomain(),
                diagnoses.isEmpty() ? null : jsonCodec.write(diagnoses),
                Strings.trimToNull(input.admissionReason()),
                commandCode,
                actorUserId);

        try {
            InpatientAppointment saved = appointments.saveAndFlush(created);
            return toView(context, saved, today, validityDays);
        } catch (DataIntegrityViolationException exception) {
            // 极端并发兜底：触发唯一约束 UK_VIS_INP_APPT_ACT 时返回可理解的业务冲突。
            throw activeAppointmentConflict(context, resident.id());
        }
    }

    @Transactional
    public InpatientAppointmentView cancel(Long appointmentId, CancelAppointmentCommand input) {
        ExecutionContext context = requireAnyAuthority("INPATIENT.APPOINTMENT.CANCEL", "INPATIENT.ACCESS", "INPATIENT.ADMIT");
        String reason = requireText(input.reason(), "INPATIENT_APPOINTMENT_CANCEL_REASON_REQUIRED", "取消住院预约必须填写原因");
        Long actorUserId = requireActor(context);
        InpatientAppointment appointment = requireLockedAppointment(context, appointmentId);
        verifyCancelActorAuthorized(context, appointment, actorUserId);

        LocalDate today = BusinessTime.today();
        int validityDays = resolveValidityDays(context.tenantId(), context.organizationId());
        if (appointment.status() == InpatientAppointmentStatus.PENDING && appointment.isExpiredOn(today, validityDays)) {
            appointment.markExpired(actorUserId);
            appointments.saveAndFlush(appointment);
        }
        if (appointment.status() != InpatientAppointmentStatus.PENDING) {
            throw conflict("INPATIENT_APPOINTMENT_STATUS_INVALID",
                    "当前住院预约状态为“" + statusLabel(appointment.status()) + "”，不能取消");
        }
        appointment.cancel(reason, actorUserId);
        InpatientAppointment saved = appointments.saveAndFlush(appointment);
        return toView(context, saved, today, validityDays);
    }

    @Transactional(readOnly = true)
    public List<InpatientAppointmentView> list(String status, Long residentId, Long sourceEncounterId, String keyword) {
        ExecutionContext context = requireAnyAuthority(
                "INPATIENT.APPOINTMENT.VIEW", "INPATIENT.APPOINTMENT.CREATE",
                "INPATIENT.ACCESS", "INPATIENT.ADMIT");
        List<InpatientAppointment> raw;
        if (sourceEncounterId != null) {
            raw = appointments.findByTenantIdAndOrganizationIdAndSourceEncounterIdOrderByCreatedAtDescIdDesc(
                    context.tenantId(), context.organizationId(), sourceEncounterId);
        } else if (residentId != null) {
            raw = appointments.findByTenantIdAndOrganizationIdAndResidentIdOrderByCreatedAtDescIdDesc(
                    context.tenantId(), context.organizationId(), residentId);
        } else {
            raw = appointments.findByTenantIdAndOrganizationIdOrderByCreatedAtDescIdDesc(
                    context.tenantId(), context.organizationId());
        }

        String statusFilter = normalize(status);
        LocalDate today = BusinessTime.today();
        int validityDays = resolveValidityDays(context.tenantId(), context.organizationId());
        List<InpatientAppointmentView> views = toViews(context, raw, today, validityDays);
        return views.stream()
                .filter(view -> statusFilter.isEmpty() || "ALL".equals(statusFilter) || statusFilter.equals(view.status()))
                .filter(view -> matchesKeyword(view, keyword))
                .toList();
    }

    @Transactional(readOnly = true)
    public InpatientAppointmentView get(Long appointmentId) {
        ExecutionContext context = requireAnyAuthority(
                "INPATIENT.APPOINTMENT.VIEW", "INPATIENT.APPOINTMENT.CREATE",
                "INPATIENT.ACCESS", "INPATIENT.ADMIT");
        InpatientAppointment appointment = appointments.findByIdAndTenantId(appointmentId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_APPOINTMENT_NOT_FOUND", "住院预约不存在"));
        if (!context.organizationId().equals(appointment.organizationId())) {
            throw forbidden("INPATIENT_APPOINTMENT_SCOPE_DENIED", "住院预约不属于当前机构");
        }
        return toView(context, appointment, BusinessTime.today(),
                resolveValidityDays(context.tenantId(), context.organizationId()));
    }

    /** 入院登记调入专用：在入院事务内锁定并校验预约必须为当前机构同一患者且在有效期内的 PENDING 状态。 */
    InpatientAppointment lockForAdmissionImport(ExecutionContext context, Long appointmentId, Long residentId, Long actorUserId) {
        InpatientAppointment appointment = requireLockedAppointment(context, appointmentId);
        if (!residentId.equals(appointment.residentId())) {
            throw badRequest("INPATIENT_APPOINTMENT_RESIDENT_MISMATCH", "所选住院预约与当前登记居民不一致");
        }
        LocalDate today = BusinessTime.today();
        int validityDays = resolveValidityDays(context.tenantId(), context.organizationId());
        if (appointment.status() == InpatientAppointmentStatus.PENDING && appointment.isExpiredOn(today, validityDays)) {
            appointment.markExpired(actorUserId);
            appointments.saveAndFlush(appointment);
            throw conflict("INPATIENT_APPOINTMENT_EXPIRED", "该住院预约已超过有效期（已过期），不能调入入院");
        }
        if (appointment.status() == InpatientAppointmentStatus.ADMITTED) {
            throw conflict("INPATIENT_APPOINTMENT_ALREADY_ADMITTED", "该住院预约已办理入院，不能重复调入");
        }
        if (appointment.status() == InpatientAppointmentStatus.CANCELLED) {
            throw conflict("INPATIENT_APPOINTMENT_CANCELLED", "该住院预约已取消，不能调入入院");
        }
        if (appointment.status() == InpatientAppointmentStatus.EXPIRED) {
            throw conflict("INPATIENT_APPOINTMENT_EXPIRED", "该住院预约已过期，不能调入入院");
        }
        return appointment;
    }

    void completeAdmission(InpatientAppointment appointment, Long careEpisodeId, Long actorUserId) {
        appointment.markAdmitted(careEpisodeId, actorUserId);
        appointments.saveAndFlush(appointment);
    }

    /** 未走预约调入直接手工办理入院时，同一事务内仅关闭该患者在当前机构下的有效 PENDING 预约（过期则转为 EXPIRED），防止多机构误作废他院预约。 */
    void closeActiveOnManualAdmission(ExecutionContext context, Long residentId, Long actorUserId) {
        List<InpatientAppointment> pendingList = appointments.findLockedByOrganizationAndResidentAndStatus(
                context.tenantId(), context.organizationId(), residentId, InpatientAppointmentStatus.PENDING);
        if (pendingList.isEmpty()) return;
        LocalDate today = BusinessTime.today();
        for (InpatientAppointment pending : pendingList) {
            int validityDays = resolveValidityDays(context.tenantId(), pending.organizationId());
            if (pending.isExpiredOn(today, validityDays)) {
                pending.markExpired(actorUserId);
            } else {
                pending.cancel("入院登记未走预约调入直接手工办理入院，系统自动作废原预约", actorUserId);
            }
        }
        appointments.saveAllAndFlush(pendingList);
    }

    List<AppointmentDiagnosisView> extractDiagnoses(InpatientAppointment appointment) {
        if (Strings.trimToNull(appointment.diagnosisListJson()) != null) {
            JsonNode tree = jsonCodec.readTree(appointment.diagnosisListJson());
            if (tree != null && tree.isArray()) {
                List<AppointmentDiagnosisView> parsed = new ArrayList<>();
                for (JsonNode item : tree) {
                    String display = Strings.trimToNull(item.path("display").asString(null));
                    if (display == null) continue;
                    String code = Strings.trimToNull(item.path("code").asString(null));
                    String type = normalize(item.path("diagnosisType").asString("PRIMARY"));
                    if (!Set.of("PRIMARY", "SECONDARY").contains(type)) type = "SECONDARY";
                    String verification = normalize(item.path("verificationStatus").asString("CONFIRMED"));
                    if (!Set.of("CONFIRMED", "PROVISIONAL").contains(verification)) verification = "CONFIRMED";
                    Long conceptId = item.path("conceptId").isNumber() ? item.path("conceptId").asLong() : null;
                    String domain = Strings.trimToNull(item.path("diagnosisDomain").asString(null));
                    parsed.add(new AppointmentDiagnosisView(code, display, type, verification, conceptId, domain));
                }
                if (!parsed.isEmpty()) return parsed;
            }
        }
        if (Strings.trimToNull(appointment.diagnosisDisplay()) != null) {
            return List.of(new AppointmentDiagnosisView(
                    appointment.diagnosisCode(), appointment.diagnosisDisplay(),
                    "PRIMARY", "CONFIRMED", appointment.diagnosisConceptId(), appointment.diagnosisDomain()));
        }
        return List.of();
    }

    int resolveValidityDays(Long tenantId, Long organizationId) {
        var resolved = configuration.resolveCurrent(tenantId, null, organizationId, null, VALIDITY_DAYS_PARAM_KEY);
        if (resolved == null || resolved.value() == null || resolved.value().isNull()) {
            return DEFAULT_VALIDITY_DAYS;
        }
        int days = resolved.value().asInt(DEFAULT_VALIDITY_DAYS);
        return Math.max(1, days);
    }

    private void refreshExpiredAndEnsureNoActiveAppointment(
            ExecutionContext context, Long residentId, LocalDate today, int validityDays, Long actorUserId) {
        List<InpatientAppointment> existingList = appointments.findLockedByResidentAndStatus(
                context.tenantId(), residentId, InpatientAppointmentStatus.PENDING);
        for (InpatientAppointment existing : existingList) {
            int orgValidityDays = existing.organizationId().equals(context.organizationId())
                    ? validityDays
                    : resolveValidityDays(context.tenantId(), existing.organizationId());
            if (existing.isExpiredOn(today, orgValidityDays)) {
                existing.markExpired(actorUserId);
                appointments.saveAndFlush(existing);
            } else {
                throw activeAppointmentConflict(context, existing);
            }
        }
    }

    private RuntimeException activeAppointmentConflict(ExecutionContext context, Long residentId) {
        List<InpatientAppointment> existing = appointments.findLockedByResidentAndStatus(
                context.tenantId(), residentId, InpatientAppointmentStatus.PENDING);
        if (!existing.isEmpty()) {
            return activeAppointmentConflict(context, existing.get(0));
        }
        return conflict("INPATIENT_APPOINTMENT_ALREADY_EXISTS", "该患者已存在待入院住院预约，不能重复开立");
    }

    private RuntimeException activeAppointmentConflict(ExecutionContext context, InpatientAppointment existing) {
        String departmentName = resolveDepartmentName(context.tenantId(), existing.organizationId(), existing.admissionDepartmentId());
        return conflict("INPATIENT_APPOINTMENT_ALREADY_EXISTS",
                "患者已有待入院住院预约（拟入院科室：" + departmentName
                        + "，预计入院日期：" + existing.expectedAdmissionDate() + "），不能重复开立");
    }

    private void verifyCancelActorAuthorized(
            ExecutionContext context, InpatientAppointment appointment, Long actorUserId) {
        if (context.hasAuthority("ROLE_ADMIN")
                || context.hasAuthority("INPATIENT.ACCESS")
                || context.hasAuthority("INPATIENT.ADMIT")) {
            return;
        }
        Long orderingPracId = appointment.orderingPractitionerId();
        if (Objects.equals(orderingPracId, context.practitionerId())
                || Objects.equals(orderingPracId, context.subjectId())
                || Objects.equals(orderingPracId, actorUserId)) {
            return;
        }
        if (context.accessibleDepartmentIds().contains(appointment.orderingDepartmentId())) {
            return;
        }
        if (context.practitionerId() != null) {
            LocalDate today = BusinessTime.today();
            boolean sameOrderingDept = organizations.requireStaff(context.tenantId(), context.practitionerId())
                    .assignments().stream()
                    .anyMatch(assignment -> appointment.orderingDepartmentId().equals(assignment.departmentId())
                            && !"INACTIVE".equalsIgnoreCase(assignment.sdPersonnelStatus())
                            && (assignment.validFrom() == null || !today.isBefore(assignment.validFrom()))
                            && (assignment.validTo() == null || !today.isAfter(assignment.validTo())));
            if (sameOrderingDept) {
                return;
            }
        }
        throw forbidden("INPATIENT_APPOINTMENT_CANCEL_FORBIDDEN",
                "只有开单医生、开单科室医生或具备入院登记权限的人员可以取消该住院预约");
    }

    private List<AppointmentDiagnosisView> resolveDiagnoses(
            Long tenantId, Long sourceEncounterId, List<DiagnosisInputCommand> requested) {
        if (requested != null && !requested.isEmpty()) {
            List<AppointmentDiagnosisView> normalized = new ArrayList<>();
            boolean hasPrimary = false;
            for (DiagnosisInputCommand item : requested) {
                String display = Strings.trimToNull(item.display());
                if (display == null) {
                    throw badRequest("INPATIENT_APPOINTMENT_DIAGNOSIS_DISPLAY_REQUIRED", "入院诊断名称不能为空");
                }
                String code = Strings.trimToNull(item.code());
                String type = normalize(item.diagnosisType());
                if (!Set.of("PRIMARY", "SECONDARY").contains(type)) {
                    type = hasPrimary ? "SECONDARY" : "PRIMARY";
                }
                if ("PRIMARY".equals(type)) {
                    if (hasPrimary) type = "SECONDARY";
                    hasPrimary = true;
                }
                String verification = normalize(item.verificationStatus());
                if (!Set.of("CONFIRMED", "PROVISIONAL").contains(verification)) {
                    verification = "CONFIRMED";
                }
                normalized.add(new AppointmentDiagnosisView(
                        code == null ? null : code.toUpperCase(Locale.ROOT),
                        display, type, verification, item.conceptId(),
                        Strings.trimToNull(item.diagnosisDomain())));
            }
            if (!hasPrimary && !normalized.isEmpty()) {
                AppointmentDiagnosisView first = normalized.get(0);
                normalized.set(0, new AppointmentDiagnosisView(
                        first.code(), first.display(), "PRIMARY", first.verificationStatus(),
                        first.conceptId(), first.diagnosisDomain()));
            }
            return normalized;
        }
        List<DiagnosisSnapshot> encounterDiags = encounterDiagnoses.findActiveDiagnoses(
                tenantId, sourceEncounterId, "ENCOUNTER");
        return encounterDiags.stream()
                .map(diag -> new AppointmentDiagnosisView(
                        diag.code(), diag.display(), diag.diagnosisType(),
                        diag.verificationStatus(), diag.conceptId(), diag.diagnosisDomain()))
                .toList();
    }

    private InpatientAppointment requireLockedAppointment(ExecutionContext context, Long appointmentId) {
        InpatientAppointment appointment = appointments.findLocked(context.tenantId(), appointmentId)
                .orElseThrow(() -> notFound("INPATIENT_APPOINTMENT_NOT_FOUND", "住院预约不存在"));
        if (!context.organizationId().equals(appointment.organizationId())) {
            throw forbidden("INPATIENT_APPOINTMENT_SCOPE_DENIED", "住院预约不属于当前机构");
        }
        return appointment;
    }

    private DepartmentView requireClinicalDepartment(ExecutionContext context, Long departmentId) {
        if (departmentId == null) {
            throw badRequest("INPATIENT_APPOINTMENT_DEPARTMENT_REQUIRED", "请选择拟入院科室");
        }
        DepartmentView department = organizations.requireDepartment(
                context.tenantId(), context.organizationId(), departmentId);
        if (!"CLINICAL".equals(department.sdDepartmentProperty())
                || !DepartmentBusinessPolicy.active(department, BusinessTime.today())) {
            throw badRequest("INPATIENT_APPOINTMENT_DEPARTMENT_INVALID", "拟入院科室必须是本机构已启用的临床科室");
        }
        return department;
    }

    private ServiceLocation requireWard(ExecutionContext context, Long wardId) {
        ServiceLocation ward = locations.findByIdAndTenantId(wardId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_WARD_NOT_FOUND", "拟入院病区不存在"));
        if (!context.organizationId().equals(ward.organizationId())
                || !"WARD".equals(ward.locationType())
                || !isWardEffective(ward, BusinessTime.today())) {
            throw badRequest("INPATIENT_WARD_INVALID", "拟入院病区必须是本机构已启用的病区");
        }
        return ward;
    }

    private static boolean isWardEffective(ServiceLocation ward, LocalDate today) {
        return "ACTIVE".equals(ward.status())
                && (ward.validFrom() == null || !ward.validFrom().isAfter(today))
                && (ward.validTo() == null || !ward.validTo().isBefore(today));
    }

    private InpatientAppointmentView toView(
            ExecutionContext context, InpatientAppointment appointment, LocalDate today, int validityDays) {
        return toViews(context, List.of(appointment), today, validityDays).get(0);
    }

    private List<InpatientAppointmentView> toViews(
            ExecutionContext context, List<InpatientAppointment> items, LocalDate today, int validityDays) {
        if (items.isEmpty()) return List.of();
        Set<Long> residentIds = items.stream().map(InpatientAppointment::residentId).collect(Collectors.toCollection(LinkedHashSet::new));
        Map<Long, ResidentSnapshot> residentMap = residents.requireSnapshots(residentIds);
        Map<Long, String> departmentNames = organizations.listDepartments(context.tenantId(), context.organizationId())
                .stream().collect(Collectors.toMap(DepartmentView::id, DepartmentView::name, (a, b) -> a));
        Map<Long, String> staffNames = organizations.listStaff(context.tenantId())
                .stream().collect(Collectors.toMap(StaffView::id, StaffView::fullName, (a, b) -> a));
        Set<Long> wardIds = items.stream().map(InpatientAppointment::wardId).filter(Objects::nonNull)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Map<Long, ServiceLocation> wardMap = wardIds.isEmpty() ? Map.of()
                : locations.findByTenantIdAndIdIn(context.tenantId(), wardIds).stream()
                        .collect(Collectors.toMap(ServiceLocation::id, Function.identity(), (a, b) -> a));
        Set<Long> episodeIds = items.stream().map(InpatientAppointment::careEpisodeId).filter(Objects::nonNull)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Map<Long, CareEpisode> episodeMap = episodeIds.isEmpty() ? Map.of()
                : episodes.findByTenantIdAndIdIn(context.tenantId(), episodeIds).stream()
                        .collect(Collectors.toMap(CareEpisode::id, Function.identity(), (a, b) -> a));

        List<InpatientAppointmentView> result = new ArrayList<>(items.size());
        for (InpatientAppointment item : items) {
            ResidentSnapshot resident = residentMap.get(item.residentId());
            InpatientAppointmentStatus effectiveStatus =
                    item.status() == InpatientAppointmentStatus.PENDING && item.isExpiredOn(today, validityDays)
                            ? InpatientAppointmentStatus.EXPIRED
                            : item.status();
            String sourceEncounterNo = outpatientSources.findEncounter(context.tenantId(), item.sourceEncounterId())
                    .map(OutpatientEncounterSource::encounterNo)
                    .orElse(null);
            ServiceLocation ward = item.wardId() == null ? null : wardMap.get(item.wardId());
            CareEpisode episode = item.careEpisodeId() == null ? null : episodeMap.get(item.careEpisodeId());
            List<AppointmentDiagnosisView> diagnoses = extractDiagnoses(item);
            result.add(new InpatientAppointmentView(
                    item.id(),
                    item.revision(),
                    item.appointmentNo(),
                    effectiveStatus.name(),
                    item.residentId(),
                    resident == null ? null : resident.fullName(),
                    resident == null ? null : resident.healthRecordNo(),
                    resident == null ? null : resident.gender(),
                    resident == null ? null : resident.birthDate(),
                    item.organizationId(),
                    item.sourceEncounterId(),
                    sourceEncounterNo,
                    item.orderingPractitionerId(),
                    staffNames.get(item.orderingPractitionerId()),
                    item.orderingDepartmentId(),
                    departmentNames.get(item.orderingDepartmentId()),
                    item.admissionDepartmentId(),
                    departmentNames.get(item.admissionDepartmentId()),
                    item.wardId(),
                    ward == null ? null : ward.name(),
                    item.expectedAdmissionDate(),
                    item.expectedAdmissionDate().plusDays(validityDays),
                    item.diagnosisCode(),
                    item.diagnosisDisplay(),
                    item.diagnosisConceptId(),
                    item.diagnosisDomain(),
                    diagnoses,
                    item.admissionReason(),
                    item.cancelReason(),
                    item.cancelledByUserId(),
                    item.cancelledAt(),
                    item.careEpisodeId(),
                    episode == null ? null : episode.episodeNo(),
                    item.createdAt(),
                    item.updatedAt()));
        }
        return result;
    }

    private String resolveDepartmentName(Long tenantId, Long organizationId, Long departmentId) {
        try {
            return organizations.requireDepartment(tenantId, organizationId, departmentId).name();
        } catch (RuntimeException ignored) {
            return String.valueOf(departmentId);
        }
    }

    private ExecutionContext requireAnyAuthority(String... authorities) {
        ExecutionContext context = contextProvider.requireCurrent();
        if (context.organizationId() == null) {
            throw badRequest("WORK_CONTEXT_REQUIRED", "请先选择医疗机构工作上下文");
        }
        organizations.requireOrganization(context.tenantId(), context.organizationId());
        if (context.hasAuthority("ROLE_ADMIN")) return context;
        for (String authority : authorities) {
            if (context.hasAuthority(authority)) return context;
        }
        throw forbidden("INPATIENT_APPOINTMENT_ACCESS_DENIED", "当前账号无权执行该住院预约操作");
    }

    private static Long requireActor(ExecutionContext context) {
        if (context.subjectId() == null) {
            throw forbidden("ACTOR_REQUIRED", "当前操作人身份不可用");
        }
        return context.subjectId();
    }

    private static String requireText(String value, String code, String message) {
        String normalized = Strings.trimToNull(value);
        if (normalized == null) throw badRequest(code, message);
        return normalized;
    }

    private static String normalize(String value) {
        String trimmed = Strings.trimToNull(value);
        return trimmed == null ? "" : trimmed.toUpperCase(Locale.ROOT);
    }

    private static boolean matchesKeyword(InpatientAppointmentView view, String keyword) {
        String normalized = Strings.trimToNull(keyword);
        if (normalized == null) return true;
        String lowered = normalized.toLowerCase(Locale.ROOT);
        return contains(view.appointmentNo(), lowered)
                || contains(view.residentName(), lowered)
                || contains(view.healthRecordNo(), lowered)
                || contains(view.admissionDepartmentName(), lowered)
                || contains(view.wardName(), lowered)
                || contains(view.orderingPractitionerName(), lowered)
                || contains(view.diagnosisDisplay(), lowered)
                || contains(view.admissionReason(), lowered);
    }

    private static boolean contains(String field, String lowered) {
        return field != null && field.toLowerCase(Locale.ROOT).contains(lowered);
    }

    private static String statusLabel(InpatientAppointmentStatus status) {
        return switch (status) {
            case PENDING -> "待入院";
            case ADMITTED -> "已入院";
            case CANCELLED -> "已取消";
            case EXPIRED -> "已过期";
        };
    }

    public record CreateAppointmentCommand(
            Long sourceEncounterId,
            Long residentId,
            Long admissionDepartmentId,
            Long wardId,
            LocalDate expectedAdmissionDate,
            List<DiagnosisInputCommand> diagnoses,
            String admissionReason,
            String commandCode) {
    }

    public record DiagnosisInputCommand(
            String code,
            String display,
            String diagnosisType,
            String verificationStatus,
            Long conceptId,
            String diagnosisDomain) {
    }

    public record CancelAppointmentCommand(String reason) {
    }
}
