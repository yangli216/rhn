package com.rhn.outpatient.scheduling;

import com.rhn.platform.numbering.api.BusinessNumberGenerator;
import cn.hutool.core.util.StrUtil;
import com.rhn.outpatient.scheduling.SchedulingContracts.PeriodDefault;
import com.rhn.outpatient.scheduling.SchedulingContracts.PractitionerOption;
import com.rhn.outpatient.scheduling.SchedulingContracts.QuickScheduleRequest;
import com.rhn.outpatient.scheduling.SchedulingContracts.QuickScheduleResult;
import com.rhn.outpatient.scheduling.SchedulingContracts.ScheduleView;
import com.rhn.outpatient.scheduling.SchedulingContracts.SchedulingBootstrap;
import com.rhn.outpatient.scheduling.SchedulingContracts.ChangeScheduleStatusRequest;
import com.rhn.outpatient.scheduling.SchedulingContracts.UpdateScheduleRequest;
import com.rhn.outpatient.scheduling.SchedulingContracts.ProfessionalExceptionInput;
import com.rhn.outpatient.scheduling.SchedulingContracts.ProfessionalExceptionView;
import com.rhn.outpatient.scheduling.SchedulingContracts.ProfessionalScheduleRequest;
import com.rhn.outpatient.scheduling.SchedulingContracts.ProfessionalScheduleResult;
import com.rhn.outpatient.scheduling.SchedulingContracts.ProfessionalTemplatePeriodView;
import com.rhn.outpatient.scheduling.SchedulingContracts.ProfessionalTemplateView;
import com.rhn.platform.configuration.api.ConfigurationDirectory;
import com.rhn.platform.configuration.api.ConfigurationValue;
import com.rhn.platform.masterdata.api.CatalogLifecycleDirectory;
import com.rhn.platform.masterdata.api.ServiceCatalogDirectory;
import com.rhn.platform.masterdata.api.ServiceCatalogDirectory.ServiceCatalogSnapshot;
import com.rhn.platform.organization.api.DepartmentView;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.platform.organization.api.StaffAssignmentView;
import com.rhn.platform.organization.api.StaffDetailView;
import com.rhn.platform.organization.api.StaffView;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.idempotency.CommandCodes;
import com.rhn.shared.api.BusinessException;
import com.rhn.shared.json.JsonCodec;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
class SchedulingApplicationService {
    private static final ZoneId BUSINESS_ZONE = ZoneId.of("Asia/Shanghai");
    private final BusinessNumberGenerator numbers;
    static final String MODE_KEY = "outpatient.scheduling.management-mode";
    static final String CAPACITY_KEY = "outpatient.scheduling.simple.default-capacity";
    static final String GENERATE_DAYS_KEY = "outpatient.scheduling.simple.generate-days";
    static final String MORNING_KEY = "outpatient.scheduling.simple.morning-period";
    static final String AFTERNOON_KEY = "outpatient.scheduling.simple.afternoon-period";

    private final ServiceResourceRepository resourceRepository;
    private final ScheduleTemplateRepository templateRepository;
    private final ScheduleTemplatePeriodRepository periodRepository;
    private final ScheduleExceptionRepository exceptionRepository;
    private final ScheduleGenerationRunRepository runRepository;
    private final ServiceScheduleRepository scheduleRepository;
    private final ScheduleSlotPoolRepository poolRepository;
    private final ServiceScheduleEventRepository scheduleEventRepository;
    private final SlotEventRepository slotEventRepository;
    private final OrganizationDirectory organizationDirectory;
    private final ServiceCatalogDirectory serviceCatalogDirectory;
    private final CatalogLifecycleDirectory catalogLifecycleDirectory;
    private final ConfigurationDirectory configurationDirectory;
    private final ExecutionContextProvider contextProvider;
    private final JsonCodec jsonCodec;

    SchedulingApplicationService(ServiceResourceRepository resourceRepository,
                                 ScheduleTemplateRepository templateRepository,
                                 ScheduleTemplatePeriodRepository periodRepository,
                                 ScheduleExceptionRepository exceptionRepository,
                                 ScheduleGenerationRunRepository runRepository,
                                 ServiceScheduleRepository scheduleRepository,
                                 ScheduleSlotPoolRepository poolRepository,
                                 ServiceScheduleEventRepository scheduleEventRepository,
                                 SlotEventRepository slotEventRepository,
                                 OrganizationDirectory organizationDirectory,
                                 ServiceCatalogDirectory serviceCatalogDirectory,
                                 CatalogLifecycleDirectory catalogLifecycleDirectory,
                                 ConfigurationDirectory configurationDirectory,
                                 ExecutionContextProvider contextProvider,
                                 JsonCodec jsonCodec, BusinessNumberGenerator numbers) {
        this.numbers = numbers;
        this.resourceRepository = resourceRepository;
        this.templateRepository = templateRepository;
        this.periodRepository = periodRepository;
        this.exceptionRepository = exceptionRepository;
        this.runRepository = runRepository;
        this.scheduleRepository = scheduleRepository;
        this.poolRepository = poolRepository;
        this.scheduleEventRepository = scheduleEventRepository;
        this.slotEventRepository = slotEventRepository;
        this.organizationDirectory = organizationDirectory;
        this.serviceCatalogDirectory = serviceCatalogDirectory;
        this.catalogLifecycleDirectory = catalogLifecycleDirectory;
        this.configurationDirectory = configurationDirectory;
        this.contextProvider = contextProvider;
        this.jsonCodec = jsonCodec;
    }

    @Transactional(readOnly = true)
    SchedulingBootstrap bootstrap() {
        ExecutionContext context = requireWorkContext();
        PeriodDefault morning = periodValue(context, MORNING_KEY);
        PeriodDefault afternoon = periodValue(context, AFTERNOON_KEY);
        LocalDate today = LocalDate.now(BUSINESS_ZONE);
        List<PractitionerOption> practitioners = organizationDirectory.listStaff(context.tenantId()).stream()
                .filter(value -> "ACTIVE".equals(value.sdPersonnelStatus()))
                .map(value -> optionFor(context, value, today))
                .filter(java.util.Objects::nonNull)
                .sorted(Comparator.comparing(PractitionerOption::name))
                .toList();
        return new SchedulingBootstrap(textValue(context, MODE_KEY), intValue(context, CAPACITY_KEY),
                intValue(context, GENERATE_DAYS_KEY), morning, afternoon, practitioners);
    }

    @Transactional(readOnly = true)
    List<ScheduleView> list(LocalDate dateFrom, LocalDate dateTo) {
        ExecutionContext context = requireWorkContext();
        LocalDate from = dateFrom == null ? LocalDate.now(BUSINESS_ZONE) : dateFrom;
        LocalDate to = dateTo == null ? from.plusDays(13) : dateTo;
        requireDateRange(from, to, false);
        return toViews(context.tenantId(), scheduleRepository
                .findByTenantIdAndOrganizationIdAndServiceDateBetweenOrderByStartAt(
                        context.tenantId(), context.organizationId(), from, to));
    }

    @Transactional
    QuickScheduleResult quickCreate(QuickScheduleRequest request) {
        ExecutionContext context = requireWorkContext();
        requireQuickRequest(request);
        String idempotencyCode = request.idempotencyCode().trim();
        QuickScheduleResult replayResult = replayQuickCreate(context, idempotencyCode);
        if (replayResult != null) return replayResult;

        ScheduleRegistrationScope registrationScope = registrationScope(request.registrationScope(), request.practitionerId());
        boolean practitionerScoped = registrationScope == ScheduleRegistrationScope.PRACTITIONER;
        StaffDetailView staff = practitionerScoped
                ? organizationDirectory.requireStaff(context.tenantId(), request.practitionerId()) : null;
        StaffAssignmentView assignment = practitionerScoped
                ? assignmentFor(context, staff, request.dateFrom(), request.dateTo()) : null;
        Long targetDeptId = context.departmentId();
        if (practitionerScoped && assignment != null && assignment.departmentId() != null) {
            targetDeptId = assignment.departmentId();
        } else {
            try {
                var catalogAdoption = catalogLifecycleDirectory.resolve(context.tenantId(), request.catalogItemId(),
                        context.organizationId(), null, "SALE", request.dateFrom());
                if (catalogAdoption != null && catalogAdoption.adoption() != null
                        && catalogAdoption.adoption().defaultDepartmentId() != null) {
                    targetDeptId = catalogAdoption.adoption().defaultDepartmentId();
                }
            } catch (BusinessException ignored) {
                // 目录项目未采纳或查询失败时没有默认科室，回退到就诊科室。
            }
        }
        final Long effectiveDepartmentId = targetDeptId;
        String ownerName = practitionerScoped ? staff.practitioner().fullName()
                : organizationDirectory.requireDepartment(context.tenantId(), context.organizationId(),
                        effectiveDepartmentId).name();
        ServiceCatalogSnapshot service = serviceCatalogDirectory.requireSchedulableOutpatientService(
                context.tenantId(), context.organizationId(), request.catalogItemId(), request.dateFrom());
        serviceCatalogDirectory.requireSchedulableOutpatientService(
                context.tenantId(), context.organizationId(), request.catalogItemId(), request.dateTo());
        String timezoneCode = StrUtil.blankToDefault(organizationDirectory
                .requireOrganization(context.tenantId(), context.organizationId()).timezoneCode(), "Asia/Shanghai");
        ZoneId zoneId = ZoneId.of(timezoneCode);
        String locationName = StrUtil.isBlank(request.locationName()) ? null : request.locationName().trim();

        ServiceResource resource = resourceRepository
                .findByTenantIdAndOrganizationIdAndDepartmentIdAndResourceKeyAndCatalogItemId(
                        context.tenantId(), context.organizationId(), effectiveDepartmentId,
                        resourceKey(registrationScope, effectiveDepartmentId, request.practitionerId()),
                        request.catalogItemId())
                .orElseGet(() -> new ServiceResource(context.tenantId(), context.organizationId(),
                        effectiveDepartmentId, registrationScope, request.practitionerId(),
                        assignment == null ? null : assignment.id(), request.catalogItemId(), ownerName,
                        service.code(), service.name(), context.subjectId(), numbers.next("schedule-resource")));
        resource.refresh(assignment == null ? null : assignment.id(), ownerName, service.code(), service.name(),
                context.subjectId());
        resourceRepository.saveAndFlush(resource);

        ScheduleTemplate newTemplate = new ScheduleTemplate(context.tenantId(), context.organizationId(),
                resource.id(), ownerName + "简易门诊排班", timezoneCode,
                request.dateFrom(), request.dateTo(), context.subjectId(), numbers.next("schedule-template"));
        newTemplate.clinicLevel(request.clinicLevel());
        ScheduleTemplate template = templateRepository.saveAndFlush(newTemplate);
        List<ScheduleTemplatePeriod> periods = buildPeriods(context.tenantId(), template.id(), request);
        periodRepository.saveAllAndFlush(periods);

        ScheduleGenerationRun run = runRepository.saveAndFlush(new ScheduleGenerationRun(context.tenantId(),
                template.id(), idempotencyCode, request.dateFrom(), request.dateTo(), jsonCodec.write(request),
                context.subjectId()));
        GeneratedSchedules generatedSchedules = generateQuickSchedules(context, request, periods, zoneId, resource,
                template, run, effectiveDepartmentId, practitionerScoped, ownerName, service, locationName,
                timezoneCode, assignment);
        List<ServiceSchedule> generated = generatedSchedules.generated();
        int skipped = generatedSchedules.skipped();
        scheduleRepository.saveAllAndFlush(generated);

        persistPoolsAndEvents(context.tenantId(), idempotencyCode, context.subjectId(), generated,
                generated.stream().map(value -> new ScheduleSlotPool(context.tenantId(), value.id(), request.capacity(), null))
                        .toList(),
                value -> new ServiceScheduleEvent(context.tenantId(), value.id(),
                        idempotencyCode + ":schedule:" + value.id(), context.subjectId()));
        run.complete(generated.size(), skipped);
        runRepository.save(run);
        return new QuickScheduleResult(run.id(), false, generated.size(), skipped,
                toViews(context.tenantId(), generated));
    }

    private QuickScheduleResult replayQuickCreate(ExecutionContext context, String idempotencyCode) {
        ScheduleGenerationRun replay = runRepository
                .findByTenantIdAndIdempotencyCode(context.tenantId(), idempotencyCode).orElse(null);
        if (replay == null) return null;
        List<ServiceSchedule> existing = scheduleRepository
                .findByTenantIdAndGenerationRunIdOrderByStartAt(context.tenantId(), replay.id());
        return new QuickScheduleResult(replay.id(), true, replay.generatedCount(), replay.skippedCount(),
                toViews(context.tenantId(), existing));
    }

    private GeneratedSchedules generateQuickSchedules(ExecutionContext context, QuickScheduleRequest request,
                                                      List<ScheduleTemplatePeriod> periods, ZoneId zoneId,
                                                      ServiceResource resource, ScheduleTemplate template,
                                                      ScheduleGenerationRun run, Long effectiveDepartmentId,
                                                      boolean practitionerScoped, String ownerName,
                                                      ServiceCatalogSnapshot service, String locationName,
                                                      String timezoneCode, StaffAssignmentView assignment) {
        List<ServiceSchedule> generated = new ArrayList<>();
        int skipped = 0;
        for (LocalDate date = request.dateFrom(); !date.isAfter(request.dateTo()); date = date.plusDays(1)) {
            LocalDate serviceDate = date;
            int dayOfWeek = date.getDayOfWeek().getValue();
            if (!request.weekdays().contains(dayOfWeek)) continue;
            for (ScheduleDayPart dayPart : request.dayParts()) {
                ScheduleTemplatePeriod period = periods.stream()
                        .filter(value -> value.dayOfWeek() == dayOfWeek && value.dayPart().equals(dayPart.name()))
                        .findFirst().orElseThrow();
                Instant startAt = date.atTime(toTime(period.minuteStart())).atZone(zoneId).toInstant();
                Instant endAt = date.atTime(toTime(period.minuteEnd())).atZone(zoneId).toInstant();
                boolean overlaps = practitionerScoped && (scheduleRepository.countPractitionerOverlaps(context.tenantId(),
                        request.practitionerId(), date, 0L, startAt, endAt) > 0
                        || generated.stream().anyMatch(value -> value.serviceDate().equals(serviceDate)
                        && value.practitionerId().equals(request.practitionerId())
                        && value.startAt().isBefore(endAt) && value.endAt().isAfter(startAt)));
                if (overlaps || scheduleRepository.existsByTenantIdAndResourceIdAndStartAtAndEndAt(
                        context.tenantId(), resource.id(), startAt, endAt)) {
                    skipped++;
                    continue;
                }
                ServiceSchedule schedule = new ServiceSchedule(context.tenantId(), resource.id(), template.id(), period.id(),
                        run.id(), context.organizationId(), effectiveDepartmentId, request.practitionerId(),
                        assignment == null ? null : assignment.id(), request.catalogItemId(), dayPart,
                        practitionerScoped ? ownerName : null,
                        service.code(), service.name(), locationName, timezoneCode, date, startAt, endAt,
                        request.capacity(), context.subjectId(), numbers.next("schedule"));
                schedule.clinicLevel(ScheduleClinicLevel.of(template.clinicLevel()));
                generated.add(schedule);
            }
        }
        return new GeneratedSchedules(generated, skipped);
    }

    private void persistPoolsAndEvents(Long tenantId, String idempotencyCode, Long subjectId,
                                       List<ServiceSchedule> generated, List<ScheduleSlotPool> pools,
                                       Function<ServiceSchedule, ServiceScheduleEvent> scheduleEventFactory) {
        poolRepository.saveAllAndFlush(pools);
        Map<Long, ScheduleSlotPool> poolsBySchedule = pools.stream()
                .collect(Collectors.toMap(ScheduleSlotPool::scheduleId, Function.identity()));
        scheduleEventRepository.saveAll(generated.stream().map(scheduleEventFactory).toList());
        slotEventRepository.saveAll(generated.stream().map(value -> {
            ScheduleSlotPool pool = poolsBySchedule.get(value.id());
            return new SlotEvent(tenantId, pool.id(), value.id(), pool.totalCount(),
                    idempotencyCode + ":pool:" + pool.id(), subjectId);
        }).toList());
    }

    private record GeneratedSchedules(List<ServiceSchedule> generated, int skipped) {}

    @Transactional(readOnly = true)
    List<ProfessionalTemplateView> professionalTemplates() {
        ExecutionContext context = requireWorkContext();
        List<ServiceResource> resources = resourceRepository
                .findByTenantIdAndOrganizationIdAndDepartmentId(
                        context.tenantId(), context.organizationId(), context.departmentId());
        if (resources.isEmpty()) return List.of();
        Map<Long, ServiceResource> resourceById = resources.stream()
                .collect(Collectors.toMap(ServiceResource::id, Function.identity()));
        List<ScheduleTemplate> templates = templateRepository.findByTenantIdAndResourceIdInOrderByUpdatedAtDesc(
                        context.tenantId(), resourceById.keySet()).stream()
                .filter(value -> ScheduleManagementMode.PROFESSIONAL.name().equals(value.managementMode()))
                .toList();
        // 一次批量装载本页全部模板的作息时段、例外日期与主办人名称，避免逐模板回查。
        Map<Long, List<ScheduleTemplatePeriod>> periodsByTemplate = new LinkedHashMap<>();
        for (int from = 0; from < templates.size(); from += 500) {
            for (ScheduleTemplatePeriod period : periodRepository
                    .findByTenantIdAndTemplateIdInOrderByTemplateIdAscDayOfWeekAsc(context.tenantId(),
                            templates.subList(from, Math.min(from + 500, templates.size())).stream()
                                    .map(ScheduleTemplate::id).toList())) {
                periodsByTemplate.computeIfAbsent(period.templateId(), key -> new ArrayList<>()).add(period);
            }
        }
        Map<Long, List<ScheduleException>> exceptionsByTemplate = new LinkedHashMap<>();
        for (int from = 0; from < templates.size(); from += 500) {
            for (ScheduleException exception : exceptionRepository
                    .findByTenantIdAndTemplateIdInOrderByTemplateIdAscExceptionDateAscIdAsc(context.tenantId(),
                            templates.subList(from, Math.min(from + 500, templates.size())).stream()
                                    .map(ScheduleTemplate::id).toList())) {
                exceptionsByTemplate.computeIfAbsent(exception.templateId(), key -> new ArrayList<>()).add(exception);
            }
        }
        Map<Long, String> ownerNames = new LinkedHashMap<>();
        Map<Long, String> departmentNames = new LinkedHashMap<>();
        List<ProfessionalTemplateView> result = new ArrayList<>(templates.size());
        for (ScheduleTemplate template : templates) {
            ServiceResource resource = resourceById.get(template.resourceId());
            String ownerName = ownerNames.computeIfAbsent(resource.id(), key ->
                    ScheduleRegistrationScope.PRACTITIONER.name().equals(resource.resourceType())
                            ? organizationDirectory.requireStaff(context.tenantId(), resource.practitionerId())
                                    .practitioner().fullName()
                            : departmentNames.computeIfAbsent(resource.departmentId(), departmentId ->
                                    organizationDirectory.requireDepartment(context.tenantId(),
                                            resource.organizationId(), departmentId).name()));
            result.add(templateView(template, resource, ownerName,
                    periodsByTemplate.getOrDefault(template.id(), List.of()),
                    exceptionsByTemplate.getOrDefault(template.id(), List.of())));
        }
        return result;
    }

    @Transactional
    ProfessionalScheduleResult createProfessionalTemplate(ProfessionalScheduleRequest request) {
        ExecutionContext context = requireWorkContext();
        if (!ScheduleManagementMode.PROFESSIONAL.name().equals(textValue(context, MODE_KEY))) {
            throw conflict("PROFESSIONAL_SCHEDULING_NOT_ENABLED", "当前科室尚未启用专业排班，请先在参数管理中启用");
        }
        requireProfessionalRequest(request);
        String idempotencyCode = request.idempotencyCode().trim();
        ProfessionalScheduleResult replayResult = replayProfessionalTemplate(context, idempotencyCode);
        if (replayResult != null) return replayResult;

        ScheduleRegistrationScope registrationScope = registrationScope(request.registrationScope(), request.practitionerId());
        boolean practitionerScoped = registrationScope == ScheduleRegistrationScope.PRACTITIONER;
        StaffDetailView staff = practitionerScoped
                ? organizationDirectory.requireStaff(context.tenantId(), request.practitionerId()) : null;
        StaffAssignmentView assignment = practitionerScoped
                ? assignmentFor(context, staff, request.dateFrom(), request.dateTo()) : null;
        String ownerName = practitionerScoped ? staff.practitioner().fullName()
                : organizationDirectory.requireDepartment(context.tenantId(), context.organizationId(),
                        context.departmentId()).name();
        ServiceCatalogSnapshot service = serviceCatalogDirectory.requireSchedulableOutpatientService(
                context.tenantId(), context.organizationId(), request.catalogItemId(), request.dateFrom());
        serviceCatalogDirectory.requireSchedulableOutpatientService(
                context.tenantId(), context.organizationId(), request.catalogItemId(), request.dateTo());
        String timezoneCode = StrUtil.blankToDefault(organizationDirectory
                .requireOrganization(context.tenantId(), context.organizationId()).timezoneCode(), "Asia/Shanghai");
        ZoneId zoneId = ZoneId.of(timezoneCode);
        String locationName = StrUtil.isBlank(request.locationName()) ? null : request.locationName().trim();

        ServiceResource resource = resourceRepository
                .findByTenantIdAndOrganizationIdAndDepartmentIdAndResourceKeyAndCatalogItemId(
                        context.tenantId(), context.organizationId(), context.departmentId(),
                        resourceKey(registrationScope, context.departmentId(), request.practitionerId()),
                        request.catalogItemId())
                .orElseGet(() -> new ServiceResource(context.tenantId(), context.organizationId(),
                        context.departmentId(), registrationScope, request.practitionerId(),
                        assignment == null ? null : assignment.id(), request.catalogItemId(), ownerName,
                        service.code(), service.name(), context.subjectId(), numbers.next("schedule-resource")));
        resource.refresh(assignment == null ? null : assignment.id(), ownerName, service.code(), service.name(),
                context.subjectId());
        resourceRepository.saveAndFlush(resource);

        ScheduleTemplate newTemplate = new ScheduleTemplate(context.tenantId(), context.organizationId(),
                resource.id(), request.templateName().trim(), ScheduleManagementMode.PROFESSIONAL, timezoneCode,
                request.dateFrom(), request.dateTo(), context.subjectId(), numbers.next("schedule-template"));
        newTemplate.clinicLevel(request.clinicLevel());
        ScheduleTemplate template = templateRepository.saveAndFlush(newTemplate);
        ScheduleDayPart templateDayPart = dayPart(request.startTime(), request.endTime());
        List<ScheduleTemplatePeriod> periods = request.weekdays().stream().sorted()
                .map(weekday -> new ScheduleTemplatePeriod(context.tenantId(), template.id(), weekday,
                        templateDayPart, minute(request.startTime()), minute(request.endTime()), request.capacity(),
                        request.slotMode().name(), request.slotMinutes()))
                .toList();
        periodRepository.saveAllAndFlush(periods);
        List<ScheduleException> exceptions = (request.exceptions() == null ? List.<ProfessionalExceptionInput>of()
                : request.exceptions()).stream().map(value -> new ScheduleException(
                        context.tenantId(), template.id(), value.exceptionDate(), value.exceptionType().name(),
                        value.startTime() == null ? null : minute(value.startTime()),
                        value.endTime() == null ? null : minute(value.endTime()), value.capacity(),
                        value.slotMinutes(), value.reason().trim(), context.subjectId())).toList();
        exceptionRepository.saveAllAndFlush(exceptions);

        ScheduleGenerationRun run = runRepository.saveAndFlush(new ScheduleGenerationRun(context.tenantId(),
                template.id(), idempotencyCode, request.dateFrom(), request.dateTo(), "MANUAL",
                jsonCodec.write(request), context.subjectId()));
        GeneratedSchedules generatedSchedules = generateProfessionalSchedules(context, request, periods, exceptions,
                zoneId, resource, template, run, practitionerScoped, ownerName, service, locationName, timezoneCode,
                assignment);
        List<ServiceSchedule> generated = generatedSchedules.generated();
        int skipped = generatedSchedules.skipped();
        scheduleRepository.saveAllAndFlush(generated);

        List<ScheduleSlotPool> pools = new ArrayList<>();
        for (ServiceSchedule schedule : generated) {
            pools.add(new ScheduleSlotPool(context.tenantId(), schedule.id(), schedule.totalCapacity(),
                    request.slotMode().name(), null));
        }
        persistPoolsAndEvents(context.tenantId(), idempotencyCode, context.subjectId(), generated, pools,
                value -> new ServiceScheduleEvent(context.tenantId(), value.id(), "PUBLISHED", null,
                        "PUBLISHED", idempotencyCode + ":schedule:" + value.id(), context.subjectId(),
                        "专业模板生成并发布"));
        run.complete(generated.size(), skipped);
        runRepository.save(run);
        return new ProfessionalScheduleResult(run.id(), false, generated.size(), skipped,
                toProfessionalTemplate(context.tenantId(), template, resource),
                toViews(context.tenantId(), generated));
    }

    private ProfessionalScheduleResult replayProfessionalTemplate(ExecutionContext context, String idempotencyCode) {
        ScheduleGenerationRun replay = runRepository
                .findByTenantIdAndIdempotencyCode(context.tenantId(), idempotencyCode).orElse(null);
        if (replay == null) return null;
        ScheduleTemplate template = templateRepository.findByIdAndTenantId(replay.templateId(), context.tenantId())
                .orElseThrow(() -> notFound("SCHEDULE_TEMPLATE_NOT_FOUND", "专业排班模板不存在"));
        ServiceResource resource = resourceRepository.findByIdAndTenantId(template.resourceId(), context.tenantId())
                .orElseThrow(() -> notFound("SCHEDULE_RESOURCE_NOT_FOUND", "专业排班资源不存在"));
        List<ServiceSchedule> existing = scheduleRepository
                .findByTenantIdAndGenerationRunIdOrderByStartAt(context.tenantId(), replay.id());
        return new ProfessionalScheduleResult(replay.id(), true, replay.generatedCount(), replay.skippedCount(),
                toProfessionalTemplate(context.tenantId(), template, resource),
                toViews(context.tenantId(), existing));
    }

    private GeneratedSchedules generateProfessionalSchedules(ExecutionContext context, ProfessionalScheduleRequest request,
                                                             List<ScheduleTemplatePeriod> periods,
                                                             List<ScheduleException> exceptions, ZoneId zoneId,
                                                             ServiceResource resource, ScheduleTemplate template,
                                                             ScheduleGenerationRun run, boolean practitionerScoped,
                                                             String ownerName, ServiceCatalogSnapshot service,
                                                             String locationName, String timezoneCode,
                                                             StaffAssignmentView assignment) {
        Map<Integer, ScheduleTemplatePeriod> periodByWeekday = periods.stream()
                .collect(Collectors.toMap(ScheduleTemplatePeriod::dayOfWeek, Function.identity()));
        Map<LocalDate, ScheduleException> exceptionByDate = exceptions.stream()
                .collect(Collectors.toMap(ScheduleException::exceptionDate, Function.identity()));
        ScheduleTemplatePeriod defaultPeriod = periods.getFirst();
        List<ServiceSchedule> generated = new ArrayList<>();
        int skipped = 0;
        for (LocalDate date = request.dateFrom(); !date.isAfter(request.dateTo()); date = date.plusDays(1)) {
            LocalDate serviceDate = date;
            ScheduleException exception = exceptionByDate.get(date);
            ScheduleTemplatePeriod period = periodByWeekday.get(date.getDayOfWeek().getValue());
            if (exception != null && ScheduleExceptionType.CLOSED.name().equals(exception.exceptionType())) continue;
            if (period == null && exception == null) continue;
            ScheduleTemplatePeriod sourcePeriod = period == null ? defaultPeriod : period;
            int startMinute = exception == null ? sourcePeriod.minuteStart() : exception.minuteStart();
            int endMinute = exception == null ? sourcePeriod.minuteEnd() : exception.minuteEnd();
            int capacity = exception == null ? sourcePeriod.defaultCapacity() : exception.capacity();
            int slotMinutes = exception != null && exception.slotMinutes() != null
                    ? exception.slotMinutes() : sourcePeriod.slotMinutes() == null ? 0 : sourcePeriod.slotMinutes();
            List<int[]> windows = scheduleWindows(startMinute, endMinute, request.slotMode(), slotMinutes);
            for (int[] window : windows) {
                Instant startAt = date.atTime(toTime(window[0])).atZone(zoneId).toInstant();
                Instant endAt = date.atTime(toTime(window[1])).atZone(zoneId).toInstant();
                boolean overlaps = practitionerScoped && (scheduleRepository.countPractitionerOverlaps(context.tenantId(),
                        request.practitionerId(), date, 0L, startAt, endAt) > 0
                        || generated.stream().anyMatch(value -> value.serviceDate().equals(serviceDate)
                        && value.practitionerId().equals(request.practitionerId())
                        && value.startAt().isBefore(endAt) && value.endAt().isAfter(startAt)));
                if (overlaps || scheduleRepository.existsByTenantIdAndResourceIdAndStartAtAndEndAt(
                        context.tenantId(), resource.id(), startAt, endAt)) {
                    skipped++;
                    continue;
                }
                ServiceSchedule schedule = new ServiceSchedule(context.tenantId(), resource.id(), template.id(), sourcePeriod.id(),
                        run.id(), context.organizationId(), context.departmentId(), request.practitionerId(),
                        assignment == null ? null : assignment.id(), request.catalogItemId(),
                        dayPart(toTime(window[0]), toTime(window[1])), practitionerScoped ? ownerName : null,
                        service.code(), service.name(), locationName, timezoneCode,
                        date, startAt, endAt, capacity, ScheduleManagementMode.PROFESSIONAL, "SHARED",
                        context.subjectId(), numbers.next("schedule"));
                schedule.clinicLevel(ScheduleClinicLevel.of(template.clinicLevel()));
                generated.add(schedule);
            }
        }
        return new GeneratedSchedules(generated, skipped);
    }

    @Transactional
    ScheduleView update(Long scheduleId, UpdateScheduleRequest request) {
        ExecutionContext context = requireWorkContext();
        ServiceSchedule schedule = requireScheduleForUpdate(context, scheduleId);
        String commandCode = request.commandCode().trim();
        if (scheduleEventRepository.existsByTenantIdAndScheduleIdAndCommandCodeAndEventType(
                context.tenantId(), schedule.id(), commandCode, "UPDATED")) {
            return toView(context.tenantId(), schedule);
        }
        requireCommandCodeUnused(context.tenantId(), schedule.id(), commandCode);
        requireOperable(schedule);
        if (!"PUBLISHED".equals(schedule.status()) && !"SUSPENDED".equals(schedule.status())) {
            throw conflict("SCHEDULE_NOT_EDITABLE", "当前状态的班次不能修改");
        }
        if (!request.endTime().isAfter(request.startTime())) {
            throw badRequest("SCHEDULE_TIME_INVALID", "排班结束时间必须晚于开始时间");
        }
        ZoneId zoneId = ZoneId.of(schedule.timezoneCode());
        Instant startAt = schedule.serviceDate().atTime(request.startTime()).atZone(zoneId).toInstant();
        Instant endAt = schedule.serviceDate().atTime(request.endTime()).atZone(zoneId).toInstant();
        if (ScheduleRegistrationScope.PRACTITIONER.name().equals(schedule.registrationScope())
                && scheduleRepository.countPractitionerOverlaps(context.tenantId(), schedule.practitionerId(),
                schedule.serviceDate(), schedule.id(), startAt, endAt) > 0) {
            throw conflict("SCHEDULE_PRACTITIONER_TIME_OVERLAP", "所选医生在该时间段已有其他排班");
        }
        ScheduleSlotPool pool = requirePool(context.tenantId(), schedule.id());
        boolean timeChanged = !schedule.startAt().equals(startAt) || !schedule.endAt().equals(endAt);
        if (timeChanged && pool.heldCount() + pool.occupiedCount() > 0) {
            throw conflict("SCHEDULE_TIME_CHANGE_HAS_USAGE", "班次已有暂占或挂号记录，不能直接调整出诊时间");
        }
        int previousCapacity = pool.totalCount();
        pool.changeCapacity(request.capacity());
        String locationName = StrUtil.isBlank(request.locationName()) ? null : request.locationName().trim();
        schedule.update(startAt, endAt, request.capacity(), locationName, context.subjectId());
        scheduleEventRepository.save(new ServiceScheduleEvent(context.tenantId(), schedule.id(), "UPDATED",
                schedule.status(), schedule.status(), commandCode, context.subjectId(), request.reason().trim()));
        if (previousCapacity != request.capacity()) {
            int sequence = nextSlotSequence(context.tenantId(), pool.id());
            slotEventRepository.save(new SlotEvent(context.tenantId(), pool.id(), schedule.id(), sequence,
                    request.capacity() - previousCapacity, CommandCodes.prefixed("CAPACITY-", commandCode), context.subjectId(),
                    "调整班次号源上限：" + previousCapacity + " → " + request.capacity()));
        }
        return toView(context.tenantId(), schedule);
    }

    @Transactional
    ScheduleView changeStatus(Long scheduleId, ChangeScheduleStatusRequest request) {
        ExecutionContext context = requireWorkContext();
        ServiceSchedule schedule = requireScheduleForUpdate(context, scheduleId);
        String commandCode = request.commandCode().trim();
        // 幂等回放必须区分动作：同一编码用于暂停、恢复或取消时不能当成同一次操作静默返回。
        if (scheduleEventRepository.existsByTenantIdAndScheduleIdAndCommandCodeAndEventType(
                context.tenantId(), schedule.id(), commandCode, statusEventType(request.action()))) {
            return toView(context.tenantId(), schedule);
        }
        requireCommandCodeUnused(context.tenantId(), schedule.id(), commandCode);
        requireOperable(schedule);
        ScheduleSlotPool pool = requirePool(context.tenantId(), schedule.id());
        String target;
        String eventType;
        String poolEventType;
        switch (request.action()) {
            case SUSPEND -> {
                if ("SUSPENDED".equals(schedule.status())) return toView(context.tenantId(), schedule);
                if (!"PUBLISHED".equals(schedule.status())) {
                    throw conflict("SCHEDULE_NOT_SUSPENDABLE", "只有可预约班次可以暂停");
                }
                target = "SUSPENDED";
                eventType = "SUSPENDED";
                poolEventType = "FROZEN";
                pool.freeze();
            }
            case RESUME -> {
                if ("PUBLISHED".equals(schedule.status())) return toView(context.tenantId(), schedule);
                if (!"SUSPENDED".equals(schedule.status())) {
                    throw conflict("SCHEDULE_NOT_RESUMABLE", "只有已暂停班次可以恢复");
                }
                target = "PUBLISHED";
                eventType = "PUBLISHED";
                poolEventType = "UNFROZEN";
                pool.activate();
            }
            case CANCEL -> {
                if ("CANCELLED".equals(schedule.status())) return toView(context.tenantId(), schedule);
                if (!List.of("PUBLISHED", "SUSPENDED").contains(schedule.status())) {
                    throw conflict("SCHEDULE_NOT_CANCELLABLE", "当前状态的班次不能取消");
                }
                pool.close();
                target = "CANCELLED";
                eventType = "CANCELLED";
                poolEventType = "CANCELLED";
            }
            default -> throw badRequest("SCHEDULE_ACTION_INVALID", "排班操作不正确");
        }
        String previous = schedule.changeStatus(target, context.subjectId());
        scheduleEventRepository.save(new ServiceScheduleEvent(context.tenantId(), schedule.id(), eventType,
                previous, target, commandCode, context.subjectId(), request.reason().trim()));
        slotEventRepository.save(new SlotEvent(context.tenantId(), pool.id(), schedule.id(), poolEventType,
                nextSlotSequence(context.tenantId(), pool.id()), 0, 0,
                CommandCodes.prefixed("POOL-", commandCode), context.subjectId(), request.reason().trim()));
        return toView(context.tenantId(), schedule);
    }

    /** 同一编码已被该班次的其他动作使用过时拒绝，避免动作被静默跳过。 */
    private void requireCommandCodeUnused(Long tenantId, Long scheduleId, String commandCode) {
        if (scheduleEventRepository.existsByTenantIdAndScheduleIdAndCommandCode(tenantId, scheduleId, commandCode)) {
            throw conflict("SCHEDULE_COMMAND_CODE_CONFLICT", "幂等编码已用于该班次的其他操作");
        }
    }

    private String statusEventType(ScheduleAction action) {
        return switch (action) {
            case SUSPEND -> "SUSPENDED";
            case RESUME -> "PUBLISHED";
            case CANCEL -> "CANCELLED";
        };
    }

    private ProfessionalTemplateView toProfessionalTemplate(Long tenantId, ScheduleTemplate template,
                                                            ServiceResource resource) {
        String ownerName = ScheduleRegistrationScope.PRACTITIONER.name().equals(resource.resourceType())
                ? organizationDirectory.requireStaff(tenantId, resource.practitionerId()).practitioner().fullName()
                : organizationDirectory.requireDepartment(tenantId, resource.organizationId(),
                        resource.departmentId()).name();
        return templateView(template, resource, ownerName,
                periodRepository.findByTenantIdAndTemplateIdOrderByDayOfWeek(tenantId, template.id()),
                exceptionRepository.findByTenantIdAndTemplateIdOrderByExceptionDate(tenantId, template.id()));
    }

    private ProfessionalTemplateView templateView(ScheduleTemplate template, ServiceResource resource,
                                                  String ownerName, List<ScheduleTemplatePeriod> storedPeriods,
                                                  List<ScheduleException> storedExceptions) {
        List<ProfessionalTemplatePeriodView> periods = storedPeriods.stream()
                .map(value -> new ProfessionalTemplatePeriodView(value.dayOfWeek(), toTime(value.minuteStart()),
                        toTime(value.minuteEnd()), value.defaultCapacity(), value.slotMode(), value.slotMinutes()))
                .toList();
        List<ProfessionalExceptionView> exceptions = storedExceptions.stream()
                .map(value -> new ProfessionalExceptionView(value.id(), value.exceptionDate(), value.exceptionType(),
                        value.minuteStart() == null ? null : toTime(value.minuteStart()),
                        value.minuteEnd() == null ? null : toTime(value.minuteEnd()), value.capacity(),
                        value.slotMinutes(), value.reason()))
                .toList();
        return new ProfessionalTemplateView(template.id(), template.templateCode(), template.templateName(),
                resource.resourceType(), resource.practitionerId(), ownerName, resource.catalogItemId(), resource.serviceCode(),
                resource.serviceName(), template.validFrom(), template.validTo(), template.status(),
                template.clinicLevel(), periods, exceptions);
    }

    private void requireProfessionalRequest(ProfessionalScheduleRequest request) {
        requireRegistrationScope(request.registrationScope(), request.practitionerId());
        requireDateRange(request.dateFrom(), request.dateTo(), true);
        if (!request.endTime().isAfter(request.startTime())) {
            throw badRequest("PROFESSIONAL_SCHEDULE_TIME_INVALID", "专业排班结束时间必须晚于开始时间");
        }
        requireSlotConfiguration(request.slotMode(), request.startTime(), request.endTime(), request.slotMinutes());
        List<ProfessionalExceptionInput> exceptions = request.exceptions() == null ? List.of() : request.exceptions();
        if (exceptions.stream().map(ProfessionalExceptionInput::exceptionDate).distinct().count() != exceptions.size()) {
            throw badRequest("PROFESSIONAL_EXCEPTION_DUPLICATE", "同一模板日期只能配置一条例外");
        }
        Map<LocalDate, ProfessionalExceptionInput> exceptionByDate = exceptions.stream()
                .collect(Collectors.toMap(ProfessionalExceptionInput::exceptionDate, Function.identity()));
        for (ProfessionalExceptionInput value : exceptions) {
            if (value.exceptionDate().isBefore(request.dateFrom()) || value.exceptionDate().isAfter(request.dateTo())) {
                throw badRequest("PROFESSIONAL_EXCEPTION_OUTSIDE_PERIOD", "例外日期必须位于模板有效期内");
            }
            if (value.exceptionType() == ScheduleExceptionType.CLOSED) {
                if (value.startTime() != null || value.endTime() != null || value.capacity() != null
                        || value.slotMinutes() != null) {
                    throw badRequest("PROFESSIONAL_CLOSED_EXCEPTION_INVALID", "停诊例外不需要填写时段和号源数");
                }
            } else {
                if (value.startTime() == null || value.endTime() == null || value.capacity() == null) {
                    throw badRequest("PROFESSIONAL_OVERRIDE_EXCEPTION_INCOMPLETE", "调整例外必须填写起止时间和号源数");
                }
                requireSlotConfiguration(request.slotMode(), value.startTime(), value.endTime(),
                        value.slotMinutes() == null ? request.slotMinutes() : value.slotMinutes());
            }
        }
        int estimated = 0;
        for (LocalDate date = request.dateFrom(); !date.isAfter(request.dateTo()); date = date.plusDays(1)) {
            ProfessionalExceptionInput exception = exceptionByDate.get(date);
            if (exception != null && exception.exceptionType() == ScheduleExceptionType.CLOSED) continue;
            if (!request.weekdays().contains(date.getDayOfWeek().getValue()) && exception == null) continue;
            LocalTime start = exception == null ? request.startTime() : exception.startTime();
            LocalTime end = exception == null ? request.endTime() : exception.endTime();
            Integer slotMinutes = exception != null && exception.slotMinutes() != null
                    ? exception.slotMinutes() : request.slotMinutes();
            estimated += request.slotMode() == ProfessionalSlotMode.POOL ? 1
                    : (minute(end) - minute(start)) / slotMinutes;
        }
        if (estimated > 2_000) {
            throw badRequest("PROFESSIONAL_SCHEDULE_TOO_MANY_SLOTS", "单次最多生成 2000 个分时班次，请缩短日期范围或增大时间片");
        }
    }

    private void requireSlotConfiguration(ProfessionalSlotMode mode, LocalTime start, LocalTime end,
                                          Integer slotMinutes) {
        if (!end.isAfter(start)) {
            throw badRequest("PROFESSIONAL_SCHEDULE_TIME_INVALID", "排班结束时间必须晚于开始时间");
        }
        if (mode == ProfessionalSlotMode.POOL) {
            if (slotMinutes != null) {
                throw badRequest("PROFESSIONAL_POOL_SLOT_MINUTES_INVALID", "号池模式不需要填写时间片长度");
            }
            return;
        }
        if (slotMinutes == null || slotMinutes < 5 || slotMinutes > 120) {
            throw badRequest("PROFESSIONAL_TIMED_SLOT_MINUTES_REQUIRED", "分时模式时间片长度必须在 5 至 120 分钟之间");
        }
        int duration = minute(end) - minute(start);
        if (duration % slotMinutes != 0) {
            throw badRequest("PROFESSIONAL_TIMED_SLOT_NOT_DIVISIBLE", "排班时长必须能被时间片长度整除");
        }
    }

    private List<int[]> scheduleWindows(int startMinute, int endMinute, ProfessionalSlotMode mode,
                                        int slotMinutes) {
        if (mode == ProfessionalSlotMode.POOL) return List.of(new int[]{startMinute, endMinute});
        List<int[]> result = new ArrayList<>();
        for (int start = startMinute; start < endMinute; start += slotMinutes) {
            result.add(new int[]{start, start + slotMinutes});
        }
        return result;
    }

    private static ScheduleDayPart dayPart(LocalTime start, LocalTime end) {
        if (!start.isBefore(LocalTime.NOON) && start.isBefore(LocalTime.of(18, 0))) {
            return ScheduleDayPart.AFTERNOON;
        }
        if (!start.isBefore(LocalTime.of(18, 0))) return ScheduleDayPart.EVENING;
        if (!end.isAfter(LocalTime.NOON)) return ScheduleDayPart.MORNING;
        return ScheduleDayPart.CUSTOM;
    }

    private static int minute(LocalTime value) {
        return value.toSecondOfDay() / 60;
    }

    private List<ScheduleTemplatePeriod> buildPeriods(Long tenantId, Long templateId, QuickScheduleRequest request) {
        List<ScheduleTemplatePeriod> result = new ArrayList<>();
        for (Integer weekday : request.weekdays()) {
            for (ScheduleDayPart dayPart : request.dayParts()) {
                LocalTime start = startTime(request, dayPart);
                LocalTime end = endTime(request, dayPart);
                result.add(new ScheduleTemplatePeriod(tenantId, templateId, weekday, dayPart,
                        start.toSecondOfDay() / 60, end.toSecondOfDay() / 60, request.capacity()));
            }
        }
        return result;
    }

    private void requireQuickRequest(QuickScheduleRequest request) {
        requireRegistrationScope(request.registrationScope(), request.practitionerId());
        requireDateRange(request.dateFrom(), request.dateTo(), true);
        if (!Set.of(ScheduleDayPart.MORNING, ScheduleDayPart.AFTERNOON).containsAll(request.dayParts())) {
            throw badRequest("SIMPLE_SCHEDULE_DAY_PART_INVALID", "简易排班只需选择上午或下午");
        }
        for (ScheduleDayPart dayPart : request.dayParts()) {
            LocalTime start = startTime(request, dayPart);
            LocalTime end = endTime(request, dayPart);
            if (start == null || end == null || !end.isAfter(start)) {
                throw badRequest("SIMPLE_SCHEDULE_TIME_INVALID", "排班结束时间必须晚于开始时间");
            }
        }
    }

    private void requireDateRange(LocalDate from, LocalDate to, boolean futureOnly) {
        if (to.isBefore(from)) throw badRequest("SCHEDULE_DATE_RANGE_INVALID", "排班结束日期不能早于开始日期");
        if (futureOnly && from.isBefore(LocalDate.now(BUSINESS_ZONE))) {
            throw badRequest("SCHEDULE_DATE_IN_PAST", "不能生成过去日期的排班");
        }
        if (Duration.between(from.atStartOfDay(), to.plusDays(1).atStartOfDay()).toDays() > 90) {
            throw badRequest("SCHEDULE_DATE_RANGE_TOO_LARGE", "单次最多生成或查询 90 天排班");
        }
    }

    private StaffAssignmentView assignmentFor(ExecutionContext context, StaffDetailView staff,
                                               LocalDate from, LocalDate to) {
        return staff.assignments().stream()
                .filter(value -> value.organizationId().equals(context.organizationId())
                        && value.departmentId().equals(context.departmentId())
                        && "ACTIVE".equals(value.sdPersonnelStatus())
                        && !value.validFrom().isAfter(from)
                        && (value.validTo() == null || !value.validTo().isBefore(to)))
                .sorted(Comparator.comparing(StaffAssignmentView::primaryAssignment).reversed()
                        .thenComparing(StaffAssignmentView::id))
                .findFirst()
                .orElseThrow(() -> badRequest("SCHEDULE_PRACTITIONER_NOT_ASSIGNED",
                        "所选医生在当前机构科室或排班日期内没有有效任职"));
    }

    private PractitionerOption optionFor(ExecutionContext context, StaffView staff, LocalDate date) {
        StaffDetailView detail = organizationDirectory.requireStaff(context.tenantId(), staff.id());
        try {
            StaffAssignmentView assignment = assignmentFor(context, detail, date, date);
            return new PractitionerOption(staff.id(), staff.code(), staff.fullName(), assignment.id());
        } catch (BusinessException ignored) {
            // 该医生在排班日期内无有效任职，不进入可选医生列表。
            return null;
        }
    }

    private List<ScheduleView> toViews(Long tenantId, List<ServiceSchedule> schedules) {
        if (schedules.isEmpty()) return List.of();
        List<Long> ids = schedules.stream().map(ServiceSchedule::id).toList();
        Map<Long, ScheduleSlotPool> pools = poolRepository.findByTenantIdAndScheduleIdIn(tenantId, ids).stream()
                .collect(Collectors.toMap(ScheduleSlotPool::scheduleId, Function.identity()));
        Map<FeeKey, FeeSnapshot> fees = new java.util.HashMap<>();
        Map<Long, Map<Long, String>> deptNamesByOrg = new java.util.HashMap<>();
        return schedules.stream().map(schedule -> {
            ScheduleSlotPool pool = pools.get(schedule.id());
            int available = pool.totalCount() - pool.heldCount() - pool.occupiedCount() - pool.frozenCount();
            FeeSnapshot fee = fees.computeIfAbsent(new FeeKey(schedule.organizationId(), schedule.catalogItemId(),
                    schedule.serviceDate()), key -> feeSnapshot(tenantId, key));
            Map<Long, String> orgDeptNames = deptNamesByOrg.computeIfAbsent(schedule.organizationId(),
                    orgId -> departmentNames(tenantId, orgId));
            String deptName = orgDeptNames.getOrDefault(schedule.departmentId(), schedule.serviceName());
            return new ScheduleView(schedule.id(), schedule.scheduleCode(), schedule.serviceDate(), schedule.dayPart(),
                    schedule.startAt(), schedule.endAt(), schedule.registrationScope(), schedule.practitionerId(),
                    schedule.practitionerName(), schedule.departmentId(), deptName,
                    schedule.catalogItemId(), schedule.serviceCode(), schedule.serviceName(), schedule.locationName(),
                    pool.totalCount(), pool.heldCount(), pool.occupiedCount(), pool.frozenCount(), available,
                    schedule.status(), schedule.managementMode(), schedule.bookingPolicy(), pool.slotMode(),
                    fee.amount(), fee.currencyCode(), fee.configured(), fee.priceDocumentCode(),
                    schedule.clinicLevel());
        }).toList();
    }

    private Map<Long, String> departmentNames(Long tenantId, Long organizationId) {
        try {
            return organizationDirectory.listDepartments(tenantId, organizationId).stream()
                    .collect(Collectors.toMap(DepartmentView::id, DepartmentView::name, (a, b) -> a));
        } catch (BusinessException ignored) {
            // 机构不可解析时科室名称用排班自带的服务名称兜底展示。
            return new java.util.HashMap<>();
        }
    }

    private FeeSnapshot feeSnapshot(Long tenantId, FeeKey key) {
        var resolved = catalogLifecycleDirectory.resolve(tenantId, key.catalogItemId(), key.organizationId(), null,
                "SALE", key.businessDate());
        if (!resolved.item().chargeable()) return new FeeSnapshot(BigDecimal.ZERO, "CNY", true, null);
        if (resolved.price() == null) return new FeeSnapshot(null, "CNY", false, null);
        return new FeeSnapshot(resolved.price().price(), resolved.price().currencyCode(), true,
                resolved.price().priceDocumentCode());
    }

    private void requireRegistrationScope(ScheduleRegistrationScope scope, Long practitionerId) {
        scope = registrationScope(scope, practitionerId);
        if (scope == ScheduleRegistrationScope.PRACTITIONER && practitionerId == null) {
            throw badRequest("SCHEDULE_PRACTITIONER_REQUIRED", "按医生挂号时必须选择出诊医生");
        }
        if (scope == ScheduleRegistrationScope.DEPARTMENT && practitionerId != null) {
            throw badRequest("SCHEDULE_DEPARTMENT_SCOPE_INVALID", "按科室挂号时无需指定出诊医生");
        }
    }

    private ScheduleRegistrationScope registrationScope(ScheduleRegistrationScope scope, Long practitionerId) {
        return scope == null && practitionerId != null ? ScheduleRegistrationScope.PRACTITIONER
                : scope == null ? ScheduleRegistrationScope.DEPARTMENT : scope;
    }

    private String resourceKey(ScheduleRegistrationScope scope, Long departmentId, Long practitionerId) {
        return scope == ScheduleRegistrationScope.DEPARTMENT
                ? "DEPARTMENT:" + departmentId : "PRACTITIONER:" + practitionerId;
    }

    private record FeeKey(Long organizationId, Long catalogItemId, LocalDate businessDate) {}
    private record FeeSnapshot(BigDecimal amount, String currencyCode, boolean configured,
                               String priceDocumentCode) {}

    private ScheduleView toView(Long tenantId, ServiceSchedule schedule) {
        return toViews(tenantId, List.of(schedule)).getFirst();
    }

    private ServiceSchedule requireScheduleForUpdate(ExecutionContext context, Long scheduleId) {
        ServiceSchedule schedule = scheduleRepository.findWithLockByIdAndTenantId(scheduleId, context.tenantId())
                .orElseThrow(() -> notFound("SERVICE_SCHEDULE_NOT_FOUND", "未找到所选排班"));
        if (!schedule.organizationId().equals(context.organizationId())
                || !schedule.departmentId().equals(context.departmentId())) {
            throw badRequest("SERVICE_SCHEDULE_CONTEXT_MISMATCH", "所选排班不属于当前机构科室");
        }
        return schedule;
    }

    private ScheduleSlotPool requirePool(Long tenantId, Long scheduleId) {
        return poolRepository.findByTenantIdAndScheduleId(tenantId, scheduleId)
                .orElseThrow(() -> notFound("SCHEDULE_SLOT_POOL_NOT_FOUND", "所选排班缺少号源池"));
    }

    private void requireOperable(ServiceSchedule schedule) {
        if (schedule.serviceDate().isBefore(LocalDate.now(BUSINESS_ZONE)) || !schedule.endAt().isAfter(Instant.now())) {
            throw conflict("SCHEDULE_ALREADY_ENDED", "已结束的班次不能调整");
        }
    }

    private int nextSlotSequence(Long tenantId, Long poolId) {
        return slotEventRepository.findTopByTenantIdAndPoolIdOrderBySequenceNoDesc(tenantId, poolId)
                .map(SlotEvent::sequenceNo).orElse(0) + 1;
    }

    private PeriodDefault periodValue(ExecutionContext context, String key) {
        ConfigurationValue value = value(context, key);
        return new PeriodDefault(LocalTime.parse(value.value().get("start").asString()),
                LocalTime.parse(value.value().get("end").asString()));
    }

    private int intValue(ExecutionContext context, String key) { return value(context, key).value().asInt(); }
    private String textValue(ExecutionContext context, String key) { return value(context, key).value().asString(); }

    private ConfigurationValue value(ExecutionContext context, String key) {
        return configurationDirectory.resolveCurrent(context.tenantId(), context.subjectId(),
                context.organizationId(), context.departmentId(), key);
    }

    private ExecutionContext requireWorkContext() {
        ExecutionContext context = contextProvider.requireCurrent();
        if (context.organizationId() == null || context.departmentId() == null) {
            throw badRequest("SCHEDULE_WORK_CONTEXT_REQUIRED", "请先选择当前机构和科室");
        }
        organizationDirectory.requireDepartment(context.tenantId(), context.organizationId(), context.departmentId());
        return context;
    }

    private static LocalTime startTime(QuickScheduleRequest request, ScheduleDayPart part) {
        return part == ScheduleDayPart.MORNING ? request.morningStart() : request.afternoonStart();
    }

    private static LocalTime endTime(QuickScheduleRequest request, ScheduleDayPart part) {
        return part == ScheduleDayPart.MORNING ? request.morningEnd() : request.afternoonEnd();
    }

    private static LocalTime toTime(int minuteOfDay) {
        return LocalTime.of(minuteOfDay / 60, minuteOfDay % 60);
    }
}
