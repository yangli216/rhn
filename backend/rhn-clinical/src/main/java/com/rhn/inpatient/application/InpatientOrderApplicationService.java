package com.rhn.inpatient.application;

import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.healthcore.api.ResidentDirectory.ResidentSnapshot;
import com.rhn.healthcore.api.AllergyDirectory;
import com.rhn.healthcore.api.AllergyDirectory.AllergySnapshot;
import com.rhn.inpatient.api.InpatientOrderViews.BatchTaskExecutionView;
import com.rhn.inpatient.api.InpatientOrderViews.TaskFailureView;
import com.rhn.inpatient.api.InpatientOrderViews.DoctorWorklistView;
import com.rhn.inpatient.api.InpatientOrderViews.NurseWorklistView;
import com.rhn.inpatient.api.InpatientOrderViews.MedicationConsumptionView;
import com.rhn.inpatient.api.InpatientOrderViews.MedicationClosureView;
import com.rhn.inpatient.api.InpatientOrderViews.MedicationStopBatchView;
import com.rhn.inpatient.api.InpatientOrderViews.OrderView;
import com.rhn.inpatient.api.InpatientOrderViews.TaskView;
import com.rhn.inpatient.domain.CareEpisode;
import com.rhn.inpatient.domain.CareEpisodeStatus;
import com.rhn.inpatient.domain.InpatientCareRequest;
import com.rhn.inpatient.domain.InpatientEncounter;
import com.rhn.inpatient.domain.InpatientEncounterStatus;
import com.rhn.inpatient.domain.InpatientOrderEvent;
import com.rhn.inpatient.domain.InpatientOrderTask;
import com.rhn.inpatient.domain.InpatientOrderTaskStatus;
import com.rhn.inpatient.domain.InpatientOrderWorkflow;
import com.rhn.inpatient.infrastructure.CareEpisodeRepository;
import com.rhn.inpatient.infrastructure.InpatientCareRequestRepository;
import com.rhn.inpatient.infrastructure.InpatientCareRequestStore;
import com.rhn.inpatient.infrastructure.InpatientCareRequestStore.CreateFact;
import com.rhn.inpatient.infrastructure.InpatientCareRequestStore.RequestDetails;
import com.rhn.inpatient.infrastructure.InpatientCareRequestStore.ServiceDetails;
import com.rhn.inpatient.infrastructure.InpatientEncounterRepository;
import com.rhn.inpatient.infrastructure.InpatientOrderEventRepository;
import com.rhn.inpatient.infrastructure.InpatientOrderTaskRepository;
import com.rhn.inpatient.infrastructure.InpatientOrderWorkflowRepository;
import com.rhn.platform.identityaccess.api.IdentityAccessDirectory;
import com.rhn.platform.identityaccess.api.WorkContextDirectory;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.pharmacy.api.MedicationFulfillmentDirectory;
import com.rhn.pharmacy.api.InpatientMedicationStopDirectory;
import com.rhn.pharmacy.api.MedicationFulfillmentDirectory.ConsumptionCommand;
import com.rhn.pharmacy.api.MedicationFulfillmentDirectory.FulfillmentSnapshot;
import com.rhn.pharmacy.api.WardDeliveryDirectory;
import com.rhn.platform.eventing.api.DomainEventPublisher;
import com.rhn.platform.masterdata.api.MedicationRouteDirectory;
import com.rhn.platform.masterdata.api.MedicationTerminologyDirectory;
import com.rhn.shared.api.BusinessException;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.text.Strings;
import com.rhn.shared.time.BusinessTime;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.forbidden;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class InpatientOrderApplicationService {
    static final String STOP_VERIFIED_EVENT = "ORDER_STOP_VERIFIED";
    private static final Set<String> ORDER_CATEGORIES = Set.of("MEDICATION", "SERVICE", "NURSING");
    private static final Set<String> DURATION_TYPES = Set.of("LONG_TERM", "TEMPORARY");
    private static final Set<String> PRIORITY_CODES = Set.of("ROUTINE", "URGENT", "STAT");
    private static final Set<String> ORDER_STATUSES = Set.of("DRAFT", "SIGNED", "ACTIVE", "COMPLETED", "STOPPED");
    private static final Set<String> TASK_STATUSES = Set.of("PLANNED", "EXECUTED", "SKIPPED", "CANCELLED");

    private final ExecutionContextProvider contextProvider;
    private final OrganizationDirectory organizations;
    private final IdentityAccessDirectory identities;
    private final WorkContextDirectory workContexts;
    private final ResidentDirectory residents;
    private final AllergyDirectory allergies;
    private final MedicationRouteDirectory medicationRoutes;
    private final MedicationTerminologyDirectory terminologyDirectory;
    private final CareEpisodeRepository episodes;
    private final InpatientEncounterRepository encounters;
    private final InpatientCareRequestRepository requests;
    private final InpatientOrderWorkflowRepository workflows;
    private final InpatientOrderTaskRepository tasks;
    private final InpatientOrderEventRepository events;
    private final InpatientCareRequestStore requestStore;
    private final MedicationFulfillmentDirectory medicationFulfillment;
    private final InpatientMedicationStopDirectory medicationStops;
    private final WardDeliveryDirectory wardDeliveries;
    private final InpatientOrderChargeService orderCharges;
    private final DomainEventPublisher domainEvents;
    private final org.springframework.transaction.support.TransactionTemplate taskTransactions;

    public InpatientOrderApplicationService(
            ExecutionContextProvider contextProvider,
            OrganizationDirectory organizations,
            IdentityAccessDirectory identities,
            WorkContextDirectory workContexts,
            ResidentDirectory residents,
            AllergyDirectory allergies, MedicationRouteDirectory medicationRoutes,
            MedicationTerminologyDirectory terminologyDirectory,
            CareEpisodeRepository episodes,
            InpatientEncounterRepository encounters,
            InpatientCareRequestRepository requests,
            InpatientOrderWorkflowRepository workflows,
            InpatientOrderTaskRepository tasks,
            InpatientOrderEventRepository events,
            InpatientCareRequestStore requestStore,
            MedicationFulfillmentDirectory medicationFulfillment,
            InpatientMedicationStopDirectory medicationStops,
            WardDeliveryDirectory wardDeliveries,
            InpatientOrderChargeService orderCharges,
            DomainEventPublisher domainEvents,
            org.springframework.transaction.PlatformTransactionManager transactionManager) {
        this.contextProvider = contextProvider;
        this.organizations = organizations;
        this.identities = identities;
        this.workContexts = workContexts;
        this.residents = residents;
        this.allergies = allergies;
        this.medicationRoutes = medicationRoutes;
        this.terminologyDirectory = terminologyDirectory;
        this.episodes = episodes;
        this.encounters = encounters;
        this.requests = requests;
        this.workflows = workflows;
        this.tasks = tasks;
        this.events = events;
        this.requestStore = requestStore;
        this.medicationFulfillment = medicationFulfillment;
        this.medicationStops = medicationStops;
        this.wardDeliveries = wardDeliveries;
        this.orderCharges = orderCharges;
        this.domainEvents = domainEvents;
        this.taskTransactions = new org.springframework.transaction.support.TransactionTemplate(transactionManager);
    }

    @Transactional
    public OrderView createDraft(CreateOrderCommand input) {
        ExecutionContext context = requireAction();
        String commandCode = requireCommand(input.commandCode());
        OrderView replay = replayOrder(context, commandCode);
        if (replay != null) return replay;
        String category = requiredEnum(input.orderCategory(), ORDER_CATEGORIES,
                "INPATIENT_ORDER_CATEGORY_INVALID", "住院医嘱类型不合法");
        String durationType = requiredEnum(input.durationType(), DURATION_TYPES,
                "INPATIENT_ORDER_DURATION_INVALID", "住院医嘱时效类型不合法");
        if (input.dosageAmount() != null && input.dosageAmount().signum() <= 0) {
            throw badRequest("INPATIENT_ORDER_DOSAGE_INVALID", "医嘱剂量必须大于0");
        }
        String priorityCode = normalizeOptional(input.priorityCode());
        if (priorityCode == null) {
            priorityCode = "ROUTINE";
        } else if (!PRIORITY_CODES.contains(priorityCode)) {
            throw badRequest("INPATIENT_ORDER_PRIORITY_INVALID", "住院医嘱紧急程度不合法");
        }
        if (input.quantity() != null && input.quantity().signum() <= 0) {
            throw badRequest("INPATIENT_ORDER_QUANTITY_INVALID", "医嘱数量必须大于0");
        }
        if (input.firstDayTimes() != null) {
            if (!"LONG_TERM".equals(durationType)) {
                throw badRequest("INPATIENT_ORDER_FIRST_DAY_TIMES_INVALID", "只有长期医嘱支持填写首日次数");
            }
            if (input.firstDayTimes() < 1 || input.firstDayTimes() > 24) {
                throw badRequest("INPATIENT_ORDER_FIRST_DAY_TIMES_INVALID", "首日次数须在1到24之间");
            }
        }
        String normalizedFrequency = normalizeOptional(input.frequencyCode());
        boolean selfProvided = "MEDICATION".equals(category) && Boolean.TRUE.equals(input.selfProvided());
        CareEpisode episode = requireAdmittedEpisode(context, input.episodeId());
        InpatientEncounter encounter = requireActiveEncounter(context, episode.id());
        requireDepartmentScope(context, encounter.departmentId());
        Long actorId = requireActor(context);
        InpatientOrderWorkflow group = draftInfusionGroup(context, input, episode.id(), category, durationType);
        Long requestId = requestStore.create(new CreateFact(context.tenantId(), episode.id(), encounter.id(),
                episode.residentId(), episode.organizationId(), encounter.departmentId(), category,
                input.catalogItemId(), input.itemCode(), input.itemName(), input.dosageAmount(),
                Strings.trimToNull(input.dosageUnit()), normalizeOptional(input.routeCode()), normalizedFrequency,
                Strings.trimToNull(input.instructions()), actorId,
                priorityCode, selfProvided, "SERVICE".equals(category) ? input.quantity() : null));
        InpatientCareRequest request = requireRequest(context, requestId);
        RequestDetails details = requestStore.details(context.tenantId(), requestId, category);
        InpatientOrderWorkflow workflow = new InpatientOrderWorkflow(
                requestId, context.tenantId(), episode.id(), durationType, context.practitionerId(),
                details.quantity(), details.quantityUnit(), details.baseQuantity(), details.baseUnit(), actorId);
        workflow.configureSchedule(input.plannedStartAt(), input.firstDayTimes(),
                details.frequencyCode() != null ? details.frequencyCode() : normalizedFrequency);
        if (group != null) workflow.assignInfusionGroup(group.requestId(), group.infusionRateText());
        if (Boolean.TRUE.equals(input.startInfusionGroup())) {
            workflow.assignInfusionGroup(requestId, Strings.trimToNull(input.infusionRateText()));
        }
        workflows.saveAndFlush(workflow);
        events.save(event(context, workflow, null, "ORDER_CREATED", null, "DRAFT", null, null,
                commandCode, null));
        return orderView(context, workflow, request);
    }

    private InpatientOrderWorkflow draftInfusionGroup(ExecutionContext context, CreateOrderCommand input,
                                                      Long episodeId, String category, String durationType) {
        boolean start = Boolean.TRUE.equals(input.startInfusionGroup());
        if (!start && input.infusionGroupId() == null && Strings.trimToNull(input.infusionRateText()) == null) return null;
        if (start && input.infusionGroupId() != null || !start && Strings.trimToNull(input.infusionRateText()) != null) {
            throw badRequest("INPATIENT_INFUSION_GROUP_SELECTION_INVALID", "请新建输液组或加入已有组，滴速由首条医嘱录入");
        }
        if (!"MEDICATION".equals(category) || input.routeCode() == null
                || !medicationRoutes.requireActive(context.tenantId(), input.routeCode(), "INPATIENT", BusinessTime.today()).infusion()) {
            throw badRequest("INPATIENT_INFUSION_GROUP_ROUTE_INVALID", "只有输液途径的药品医嘱可以成组");
        }
        if (start) return null;
        var group = requireLockedWorkflow(context, input.infusionGroupId());
        if (!episodeId.equals(group.episodeId()) || !group.requestId().equals(group.infusionGroupId())
                || !durationType.equals(group.durationType())) {
            throw badRequest("INPATIENT_INFUSION_GROUP_MISMATCH", "输液组须属于当前住院记录且组内时效一致");
        }
        var members = workflows.findByTenantIdAndInfusionGroupIdOrderByRequestId(context.tenantId(), group.requestId());
        if (members.stream().anyMatch(member -> !"DRAFT".equals(member.workflowStatus()))) {
            throw conflict("INPATIENT_INFUSION_GROUP_SEALED", "该输液组已有签署医嘱，请新建输液组");
        }
        var leader = requestStore.details(context.tenantId(), group.requestId(), "MEDICATION");
        if (!java.util.Objects.equals(normalizeOptional(input.frequencyCode()), leader.frequencyCode())) {
            throw badRequest("INPATIENT_INFUSION_GROUP_FREQUENCY_MISMATCH", "同组医嘱的给药频次必须一致");
        }
        return group;
    }

    @Transactional
    public OrderView sign(Long requestId, SignOrderCommand input) {
        ExecutionContext context = requireAction();
        String commandCode = requireCommand(input.commandCode());
        OrderView replay = replayOrder(context, commandCode);
        if (replay != null) return replay;
        var candidate = requireWorkflow(context, requestId);
        if (candidate.infusionGroupId() != null) requireLockedWorkflow(context, candidate.infusionGroupId());
        InpatientOrderWorkflow workflow = requireLockedWorkflow(context, requestId);
        InpatientCareRequest request = requireLockedRequest(context, requestId);
        AllergyReview allergyReview = requireMedicationAllergyReview(request, input);
        String before = workflow.workflowStatus();
        workflow.sign(input.expectedRevision(), requireActor(context));
        events.save(event(context, workflow, null, "ORDER_SIGNED", before, workflow.workflowStatus(), null, null,
                commandCode, allergyReview == null ? null : allergyReview.eventReason()));
        workflows.flush();
        return orderView(context, workflow, request);
    }

    @Transactional
    public OrderView withdraw(Long requestId, OrderCommand input) {
        ExecutionContext context = requireAction();
        String commandCode = requireCommand(input.commandCode());
        OrderView replay = replayOrder(context, commandCode);
        if (replay != null) return replay;
        var candidate = requireWorkflow(context, requestId);
        if (candidate.infusionGroupId() != null) requireLockedWorkflow(context, candidate.infusionGroupId());
        InpatientOrderWorkflow workflow = requireLockedWorkflow(context, requestId);
        InpatientCareRequest request = requireLockedRequest(context, requestId);
        String before = workflow.workflowStatus();
        workflow.withdraw(input.expectedRevision(), requireActor(context));
        events.save(event(context, workflow, null, "ORDER_WITHDRAWN", before, workflow.workflowStatus(),
                null, null, commandCode, null));
        workflows.flush();
        return orderView(context, workflow, request);
    }

    @Transactional
    public void deleteDraft(Long requestId, long expectedRevision) {
        ExecutionContext context = requireAction();
        var candidate = requireWorkflow(context, requestId);
        if (candidate.infusionGroupId() != null) requireLockedWorkflow(context, candidate.infusionGroupId());
        InpatientOrderWorkflow workflow = requireLockedWorkflow(context, requestId);
        requireLockedRequest(context, requestId);
        workflow.requireDeletableDraft(expectedRevision);
        if (requestId.equals(workflow.infusionGroupId())) {
            var members = workflows.findByTenantIdAndInfusionGroupIdOrderByRequestId(context.tenantId(), requestId);
            if (members.size() > 1) {
                throw conflict("INPATIENT_INFUSION_GROUP_LEADER_HAS_MEMBERS", "该输液组仍有同组子药，请先移除同组医嘱");
            }
        }
        events.deleteByTenantIdAndRequestId(context.tenantId(), requestId);
        workflows.delete(workflow);
        workflows.flush();
        requestStore.deleteDraftFacts(context.tenantId(), requestId);
    }

    @Transactional
    public OrderView verify(Long requestId, OrderCommand input) {
        ExecutionContext context = requireAction();
        String commandCode = requireCommand(input.commandCode());
        OrderView replay = replayOrder(context, commandCode);
        if (replay != null) return replay;
        InpatientOrderWorkflow workflow = requireLockedWorkflow(context, requestId);
        InpatientCareRequest request = requireLockedRequest(context, requestId);
        String before = workflow.workflowStatus();
        workflow.verify(input.expectedRevision(), requireActor(context));
        request.activate();
        events.save(event(context, workflow, null, "ORDER_VERIFIED", before, workflow.workflowStatus(), null, null,
                commandCode, null));
        workflows.flush();
        requests.flush();
        publishServiceEvent(request, "INPATIENT_SERVICE_REQUEST_ACTIVATED", "住院诊疗医嘱已激活");
        return orderView(context, workflow, request);
    }

    @Transactional
    public OrderView plan(Long requestId, PlanCommand input) {
        ExecutionContext context = requireAction();
        String commandCode = requireCommand(input.commandCode());
        OrderView replay = replayOrder(context, commandCode);
        if (replay != null) return replay;
        List<Instant> plannedTimes = requirePlannedTimes(input.plannedTimes());
        var selected = requireWorkflow(context, requestId);
        Long groupId = selected.infusionGroupId();
        if (groupId != null) requireLockedWorkflow(context, groupId);
        var members = groupId == null ? List.of(selected)
                : workflows.findByTenantIdAndInfusionGroupIdOrderByRequestId(context.tenantId(), groupId);
        var selectedRequest = requireRequest(context, requestId);
        var occurrenceIds = new LinkedHashMap<Instant, Long>();
        for (var member : members) {
            var workflow = requireLockedWorkflow(context, member.requestId());
            requireLockedRequest(context, member.requestId());
            long expected = member.requestId().equals(requestId) ? input.expectedRevision() : workflow.revision();
            workflow.recordPlan(expected, requireActor(context));
            var existing = tasks.findByTenantIdAndRequestIdOrderByOccurrenceNoAsc(context.tenantId(), member.requestId());
            int occurrence = existing.stream().mapToInt(InpatientOrderTask::occurrenceNo).max().orElse(0);
            for (Instant plannedAt : plannedTimes) {
                if (tasks.existsByTenantIdAndRequestIdAndScheduledAt(context.tenantId(), member.requestId(), plannedAt)) {
                    throw conflict("INPATIENT_TASK_TIME_DUPLICATE", "该医嘱已存在相同时间的执行计划");
                }
                var task = new InpatientOrderTask(workflow, ++occurrence, plannedAt, requireActor(context));
                if (groupId != null) {
                    task.assignInfusionOccurrence(occurrenceIds.get(plannedAt));
                    occurrenceIds.putIfAbsent(plannedAt, task.infusionOccurrenceId());
                }
                tasks.save(task);
            }
        }
        events.save(event(context, selected, null, "TASKS_PLANNED", selected.workflowStatus(),
                selected.workflowStatus(), null, "PLANNED", commandCode,
                "生成执行任务 " + plannedTimes.size() * members.size() + " 项"));
        tasks.flush();
        workflows.flush();
        return orderView(context, selected, selectedRequest);
    }

    @Transactional
    public TaskView execute(Long taskId, TaskCommand input) {
        return completeTask(taskId, input, false);
    }

    /** 批量执行医嘱任务：逐任务独立事务，单项失败不影响其余任务，保持局部成功语义。 */
    public BatchTaskExecutionView executeBatch(BatchTaskCommand input) {
        requireAction();
        String batchCommandCode = requireCommand(input.batchCommandCode());
        List<Long> succeeded = new ArrayList<>();
        List<TaskFailureView> failures = new ArrayList<>();
        for (BatchTaskItem item : input.items()) {
            String commandCode = batchCommandCode + "-" + item.taskId();
            try {
                taskTransactions.executeWithoutResult(status -> completeTask(item.taskId(),
                        new TaskCommand(item.expectedRevision(), input.outcomeCode(), input.note(), commandCode), false));
                succeeded.add(item.taskId());
            } catch (BusinessException exception) {
                failures.add(new TaskFailureView(item.taskId(), exception.code(), exception.getMessage()));
            }
        }
        return new BatchTaskExecutionView(succeeded, failures);
    }

    @Transactional
    public TaskView skip(Long taskId, TaskCommand input) {
        return completeTask(taskId, input, true);
    }

    @Transactional
    public OrderView stop(Long requestId, StopCommand input) {
        ExecutionContext context = requireAction();
        String commandCode = requireCommand(input.commandCode());
        OrderView replay = replayOrder(context, commandCode);
        if (replay != null) return replay;
        String reason = requiredText(input.reason(), "INPATIENT_STOP_REASON_REQUIRED", "停嘱原因不能为空");
        Instant effectiveStoppedAt = input.stoppedAt() != null ? input.stoppedAt() : Instant.now();
        var selected = requireWorkflow(context, requestId);
        Long groupId = selected.infusionGroupId();
        List<InpatientOrderWorkflow> targets;
        if (groupId != null) {
            requireLockedWorkflow(context, groupId);
            targets = workflows.findByTenantIdAndInfusionGroupIdOrderByRequestId(context.tenantId(), groupId).stream()
                    .filter(member -> "ACTIVE".equals(member.workflowStatus()) || member.requestId().equals(requestId))
                    .toList();
        } else {
            targets = List.of(selected);
        }
        InpatientOrderWorkflow primaryWorkflow = null;
        InpatientCareRequest primaryRequest = null;
        for (InpatientOrderWorkflow target : targets) {
            // Execution locks task -> workflow -> request -> pharmacy. Stop follows the same order.
            List<InpatientOrderTask> orderTasks = tasks.findLockedByRequest(context.tenantId(), target.requestId());
            InpatientOrderWorkflow workflow = requireLockedWorkflow(context, target.requestId());
            InpatientCareRequest request = requireLockedRequest(context, target.requestId());
            if ("TEMPORARY".equals(workflow.durationType())
                    && orderTasks.stream().anyMatch(task -> task.status() == InpatientOrderTaskStatus.EXECUTED)) {
                throw conflict("INPATIENT_ORDER_ALREADY_EXECUTED", "临时医嘱已有执行记录，不能作废停止");
            }
            long expected = target.requestId().equals(requestId) ? input.expectedRevision() : workflow.revision();
            String before = workflow.workflowStatus();
            workflow.stop(expected, requireActor(context), reason, effectiveStoppedAt);
            request.cancel(requireActor(context), reason);
            int cancelled = 0;
            for (InpatientOrderTask task : orderTasks) {
                if (task.cancelIfFuture(workflow.stoppedAt(), requireActor(context), reason)) cancelled++;
            }
            if ("MEDICATION".equals(request.orderCategory())) {
                medicationStops.freezeAfterOrderStop(new InpatientMedicationStopDirectory.StopCommand(
                        context.tenantId(), request.id(), requireActor(context), reason));
            }
            String memberCommand = target.requestId().equals(requestId)
                    ? commandCode : commandCode + "-" + target.requestId();
            events.save(event(context, workflow, null, "ORDER_STOPPED", before, workflow.workflowStatus(),
                    "PLANNED", "CANCELLED", memberCommand, reason + "；取消未来任务 " + cancelled + " 项"));
            publishServiceEvent(request, "INPATIENT_SERVICE_REQUEST_CANCELLED", "住院诊疗医嘱已停止");
            if (target.requestId().equals(requestId)) {
                primaryWorkflow = workflow;
                primaryRequest = request;
            }
        }
        tasks.flush();
        workflows.flush();
        requests.flush();
        return orderView(context, primaryWorkflow, primaryRequest);
    }

    @Transactional
    public void verifyStop(Long requestId, OrderCommand input) {
        ExecutionContext context = requireContext();
        if (!context.hasAuthority("INPATIENT.NURSING_RECORD")) {
            throw forbidden("INPATIENT_ORDER_STOP_REVIEW_FORBIDDEN", "当前岗位无权复核停嘱");
        }
        String commandCode = requireCommand(input.commandCode());
        Long episodeId = requireWorkflow(context, requestId).episodeId();
        CareEpisode episode = episodes.findLocked(context.tenantId(), episodeId)
                .orElseThrow(() -> notFound("INPATIENT_EPISODE_NOT_FOUND", "住院记录不存在"));
        if (episode.status() != CareEpisodeStatus.ADMITTED) {
            throw conflict("INPATIENT_EPISODE_NOT_ADMITTED", "患者已不在院，不能复核停嘱");
        }
        if (!context.departmentId().equals(requireEncounterSnapshot(context, episode.id()).departmentId())) {
            throw forbidden("INPATIENT_ORDER_STOP_REVIEW_SCOPE_DENIED", "请在患者所属病区执行停嘱复核");
        }
        InpatientOrderWorkflow workflow = requireLockedWorkflow(context, requestId);
        InpatientOrderEvent replay = events.findByTenantIdAndCommandCode(context.tenantId(), commandCode).orElse(null);
        if (replay != null) {
            if (STOP_VERIFIED_EVENT.equals(replay.eventType()) && requestId.equals(replay.requestId())
                    && context.subjectId().equals(replay.actorId())) return;
            throw conflict("INPATIENT_COMMAND_REUSED", "业务请求号已用于其他操作");
        }
        if (!events.findByTenantIdAndRequestIdInAndEventType(context.tenantId(), List.of(requestId), STOP_VERIFIED_EVENT).isEmpty()) {
            throw conflict("INPATIENT_ORDER_STOP_ALREADY_REVIEWED", "该医嘱已经完成停嘱复核");
        }
        workflow.verifyStop(input.expectedRevision(), requireActor(context));
        events.save(event(context, workflow, null, STOP_VERIFIED_EVENT, "STOPPED", "STOPPED", null, null, commandCode, null));
    }

    @Transactional(readOnly = true)
    public DoctorWorklistView doctorWorklist(Long episodeId, String status) {
        ExecutionContext context = requireContext();
        Long targetDepartmentId = targetDepartment(context, episodeId);
        Set<String> statuses = statusFilter(status, ORDER_STATUSES, Set.of("DRAFT", "SIGNED", "ACTIVE"),
                "INPATIENT_ORDER_STATUS_INVALID", "住院医嘱状态不合法");
        List<InpatientOrderWorkflow> candidates = workflows.findByTenantIdOrderByUpdatedAtDesc(context.tenantId())
                .stream()
                .filter(value -> episodeId == null || episodeId.equals(value.episodeId()))
                .filter(value -> statuses.contains(value.workflowStatus()))
                .toList();
        if (candidates.isEmpty()) return new DoctorWorklistView(List.of());
        // 批量装载医嘱事实、住院接触、居民快照、住院记录、任务与药品明细，避免逐医嘱重复查询。
        Set<Long> requestIds = candidates.stream().map(InpatientOrderWorkflow::requestId)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Map<Long, InpatientCareRequest> requestById = new LinkedHashMap<>();
        requests.findByTenantIdAndIdIn(context.tenantId(), requestIds)
                .forEach(value -> requestById.putIfAbsent(value.id(), value));
        Set<Long> encounterIds = requestById.values().stream().map(InpatientCareRequest::encounterId)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Map<Long, InpatientEncounter> encounterById = new LinkedHashMap<>();
        if (!encounterIds.isEmpty()) {
            encounters.findByTenantIdAndIdIn(context.tenantId(), encounterIds)
                    .forEach(value -> encounterById.putIfAbsent(value.id(), value));
        }
        Set<Long> authorizedDepartments = new LinkedHashSet<>();
        List<WorkflowAndRequest> visible = new ArrayList<>();
        for (InpatientOrderWorkflow workflow : candidates) {
            InpatientCareRequest request = requestById.get(workflow.requestId());
            if (request == null) throw notFound("INPATIENT_ORDER_NOT_FOUND", "住院医嘱事实不存在");
            InpatientEncounter encounter = requireRequestScope(context, request, encounterById, authorizedDepartments);
            if (!targetDepartmentId.equals(encounter.departmentId())) continue;
            visible.add(new WorkflowAndRequest(workflow, request));
        }
        if (visible.isEmpty()) return new DoctorWorklistView(List.of());
        Map<Long, ResidentSnapshot> snapshots = residents.requireSnapshots(context.tenantId(),
                visible.stream().map(value -> value.request().residentId())
                        .collect(Collectors.toCollection(LinkedHashSet::new)));
        Map<Long, CareEpisode> episodeById = new LinkedHashMap<>();
        episodes.findByTenantIdAndIdIn(context.tenantId(), visible.stream()
                        .map(value -> value.workflow().episodeId())
                        .collect(Collectors.toCollection(LinkedHashSet::new)))
                .forEach(value -> episodeById.putIfAbsent(value.id(), value));
        Map<Long, List<InpatientOrderTask>> tasksByRequest = new LinkedHashMap<>();
        tasks.findByTenantIdAndRequestIdInOrderByOccurrenceNoAsc(context.tenantId(),
                        visible.stream().map(value -> value.request().id())
                                .collect(Collectors.toCollection(LinkedHashSet::new)))
                .forEach(value -> tasksByRequest.computeIfAbsent(value.requestId(), ignored -> new ArrayList<>())
                        .add(value));
        TaskAssembly assembly = taskAssembly(context, visible.stream()
                .flatMap(value -> tasksByRequest.getOrDefault(value.request().id(), List.of()).stream()
                        .map(task -> new TaskContext(task, value.workflow(), value.request())))
                .toList());
        Set<Long> serviceRequestIds = visible.stream()
                .filter(value -> "SERVICE".equals(value.request().orderCategory()))
                .map(value -> value.request().id())
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Map<Long, ServiceDetails> serviceDetailsByRequest = requestStore.serviceDetailsByRequest(
                context.tenantId(), serviceRequestIds);
        Map<Long, String> operatorNames = new LinkedHashMap<>();
        List<OrderView> values = visible.stream()
                .map(value -> orderView(value.workflow(), value.request(),
                        snapshots.get(value.request().residentId()), episodeById.get(value.workflow().episodeId()),
                        tasksByRequest.getOrDefault(value.request().id(), List.of()), assembly,
                        serviceDetailsByRequest.get(value.request().id()), operatorNames))
                .toList();
        return new DoctorWorklistView(values);
    }

    @Transactional(readOnly = true)
    public NurseWorklistView nurseWorklist(Long episodeId, String status, Instant from, Instant to) {
        ExecutionContext context = requireContext();
        Long targetDepartmentId = targetDepartment(context, episodeId);
        Set<String> statuses = statusFilter(status, TASK_STATUSES, Set.of("PLANNED"),
                "INPATIENT_TASK_STATUS_INVALID", "执行任务状态不合法");
        if (from != null && to != null && to.isBefore(from)) {
            throw badRequest("INPATIENT_TASK_TIME_RANGE_INVALID", "任务查询结束时间不能早于开始时间");
        }
        List<InpatientOrderTask> candidates = tasks.findByTenantIdOrderByScheduledAtAsc(context.tenantId()).stream()
                .filter(value -> statuses.contains(value.status().name()))
                .filter(value -> from == null || !value.scheduledAt().isBefore(from))
                .filter(value -> to == null || !value.scheduledAt().isAfter(to))
                .toList();
        if (candidates.isEmpty()) return new NurseWorklistView(List.of());
        // 批量装配工作流、诊疗事实、住院接触与居民快照，避免逐任务重复查询；科室授权按科室去重校验。
        Set<Long> requestIds = candidates.stream().map(InpatientOrderTask::requestId)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Map<Long, InpatientOrderWorkflow> workflowByRequest = new LinkedHashMap<>();
        workflows.findByTenantIdAndRequestIdIn(context.tenantId(), requestIds)
                .forEach(value -> workflowByRequest.putIfAbsent(value.requestId(), value));
        Map<Long, InpatientCareRequest> requestById = new LinkedHashMap<>();
        requests.findByTenantIdAndIdIn(context.tenantId(), requestIds)
                .forEach(value -> requestById.putIfAbsent(value.id(), value));
        Set<Long> encounterIds = requestById.values().stream().map(InpatientCareRequest::encounterId)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Map<Long, InpatientEncounter> encounterById = new LinkedHashMap<>();
        if (!encounterIds.isEmpty()) {
            encounters.findByTenantIdAndIdIn(context.tenantId(), encounterIds)
                    .forEach(value -> encounterById.putIfAbsent(value.id(), value));
        }
        Set<Long> authorizedDepartments = new LinkedHashSet<>();
        List<TaskContext> visible = new ArrayList<>();
        for (InpatientOrderTask task : candidates) {
            InpatientOrderWorkflow workflow = workflowByRequest.get(task.requestId());
            if (workflow == null) throw notFound("INPATIENT_ORDER_NOT_FOUND", "住院医嘱不存在");
            InpatientCareRequest request = requestById.get(task.requestId());
            if (request == null) throw notFound("INPATIENT_ORDER_NOT_FOUND", "住院医嘱事实不存在");
            if (episodeId != null && !episodeId.equals(workflow.episodeId())) continue;
            InpatientEncounter encounter = encounterById.get(request.encounterId());
            if (encounter != null && !targetDepartmentId.equals(encounter.departmentId())) continue;
            requireRequestScope(context, request, encounterById, authorizedDepartments);
            visible.add(new TaskContext(task, workflow, request));
        }
        if (visible.isEmpty()) return new NurseWorklistView(List.of());
        Map<Long, ResidentSnapshot> snapshots = residents.requireSnapshots(context.tenantId(),
                visible.stream().map(value -> value.request().residentId())
                        .collect(Collectors.toCollection(LinkedHashSet::new)));
        TaskAssembly assembly = taskAssembly(context, visible);
        List<TaskView> values = visible.stream()
                .map(value -> taskView(value.task(), value.workflow(), value.request(),
                        snapshots.get(value.request().residentId()).fullName(), assembly))
                .toList();
        return new NurseWorklistView(values);
    }

    @Transactional(readOnly = true)
    public InfusionOccurrence infusionOccurrence(Long occurrenceId) {
        var context = requireContext();
        var occurrence = tasks.findByTenantIdAndInfusionOccurrenceIdOrderByRequestId(context.tenantId(), occurrenceId);
        if (occurrence.isEmpty() || !occurrenceId.equals(occurrence.getFirst().id())) {
            throw notFound("INPATIENT_INFUSION_OCCURRENCE_NOT_FOUND", "输液执行组次不存在");
        }
        var leader = requireWorkflow(context, occurrence.getFirst().requestId());
        var expectedMembers = workflows.findByTenantIdAndInfusionGroupIdOrderByRequestId(context.tenantId(), leader.infusionGroupId());
        List<Long> expectedIds = expectedMembers.stream().map(InpatientOrderWorkflow::requestId).toList();
        if (!expectedIds.equals(occurrence.stream().map(InpatientOrderTask::requestId).toList())) {
            throw conflict("INPATIENT_INFUSION_OCCURRENCE_INCOMPLETE", "该输液组次的执行明细不完整");
        }
        var first = requireRequest(context, leader.requestId());
        var remaining = new ArrayList<TaskContext>();
        for (int index = 0; index < occurrence.size(); index++) {
            var workflow = expectedMembers.get(index);
            var task = occurrence.get(index);
            var request = requireRequest(context, task.requestId());
            if (!first.encounterId().equals(request.encounterId()) || !task.scheduledAt().equals(occurrence.getFirst().scheduledAt())) {
                throw conflict("INPATIENT_INFUSION_OCCURRENCE_INCOMPLETE", "输液组次与原医嘱不一致");
            }
            remaining.add(new TaskContext(task, workflow, request));
        }
        var assembly = taskAssembly(context, remaining);
        String name = residents.requireSnapshot(first.residentId()).fullName();
        var values = remaining.stream().map(value -> taskView(value.task(), value.workflow(), value.request(), name, assembly)).toList();
        boolean active = remaining.stream().allMatch(value -> "ACTIVE".equals(value.workflow().workflowStatus())
                && value.task().status() == InpatientOrderTaskStatus.PLANNED);
        return new InfusionOccurrence(leader.episodeId(), first.encounterId(), leader.infusionRateText(), active, values);
    }

    public record InfusionOccurrence(Long episodeId, Long encounterId, String rateText, boolean active, List<TaskView> tasks) {}

    /** 为工作台列表一次性预取药品明细、消费者供药快照与核销记录，避免逐任务查询。 */
    private TaskAssembly taskAssembly(ExecutionContext context, List<TaskContext> items) {
        Set<Long> medicationRequestIds = items.stream()
                .filter(value -> "MEDICATION".equals(value.request().orderCategory()))
                .map(value -> value.request().id())
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Map<Long, RequestDetails> detailsByRequest = requestStore.detailsByRequest(context.tenantId(),
                medicationRequestIds);
        Map<Long, Long> requestIdByTaskId = new LinkedHashMap<>();
        for (TaskContext value : items) {
            RequestDetails details = detailsByRequest.getOrDefault(value.request().id(), RequestDetails.EMPTY);
            if (fulfillmentRequired(value.request(), details)) {
                requestIdByTaskId.put(value.task().id(), value.request().id());
            }
        }
        Map<Long, FulfillmentSnapshot> fulfillmentByTask = requestIdByTaskId.isEmpty() ? Map.of()
                : medicationFulfillment.fulfillmentsForConsumers(context.tenantId(), "INPATIENT_ORDER_TASK",
                        requestIdByTaskId);
        if (fulfillmentByTask == null) fulfillmentByTask = Map.of();
        Map<Long, List<MedicationFulfillmentDirectory.ConsumptionAllocation>> consumptionsByTask =
                medicationRequestIds.isEmpty() ? Map.of()
                        : medicationFulfillment.consumptionsForConsumers(context.tenantId(), "INPATIENT_ORDER_TASK",
                                items.stream().filter(value -> "MEDICATION".equals(value.request().orderCategory()))
                                        .map(value -> value.task().id())
                                        .collect(Collectors.toCollection(LinkedHashSet::new)));
        if (consumptionsByTask == null) consumptionsByTask = Map.of();
        return new TaskAssembly(detailsByRequest, fulfillmentByTask, consumptionsByTask);
    }

    private static boolean fulfillmentRequired(InpatientCareRequest request, RequestDetails details) {
        return "MEDICATION".equals(request.orderCategory()) && !details.selfProvided();
    }

    private TaskView completeTask(Long taskId, TaskCommand input, boolean skip) {
        ExecutionContext context = requireAction();
        String commandCode = requireCommand(input.commandCode());
        TaskView replay = replayTask(context, commandCode);
        if (replay != null) return replay;
        InpatientOrderTask task = tasks.findLocked(context.tenantId(), taskId)
                .orElseThrow(() -> notFound("INPATIENT_TASK_NOT_FOUND", "住院医嘱执行任务不存在"));
        replay = replayTask(context, commandCode);
        if (replay != null) return replay;
        InpatientOrderWorkflow workflow = requireLockedWorkflow(context, task.requestId());
        InpatientCareRequest request = requireLockedRequest(context, task.requestId());
        if (!Set.of("ACTIVE", "STOPPED").contains(workflow.workflowStatus())) {
            throw conflict("INPATIENT_ORDER_NOT_EXECUTABLE", "医嘱尚未核对或已结束，不能执行任务");
        }
        String taskBefore = task.status().name();
        String orderBefore = workflow.workflowStatus();
        if (skip) {
            String outcome = requiredText(input.outcomeCode(), "INPATIENT_SKIP_REASON_REQUIRED", "跳过原因编码不能为空");
            task.skip(input.expectedRevision(), requireActor(context), normalizeOptional(outcome), Strings.trimToNull(input.note()));
        } else {
            task.execute(input.expectedRevision(), requireActor(context), normalizeOptional(input.outcomeCode()),
                    Strings.trimToNull(input.note()));
            consumeMedication(task, workflow, request, commandCode, requireActor(context));
            orderCharges.postExecutedTask(task, request);
        }
        List<InpatientOrderTask> orderTasks = tasks.findLockedByRequest(context.tenantId(), workflow.requestId());
        boolean completed = workflow.completeTemporaryIf(
                !orderTasks.isEmpty() && orderTasks.stream().allMatch(InpatientOrderTask::terminal), requireActor(context));
        if (completed) request.complete();
        events.save(event(context, workflow, task, skip ? "TASK_SKIPPED" : "TASK_EXECUTED",
                orderBefore, workflow.workflowStatus(), taskBefore, task.status().name(), commandCode, Strings.trimToNull(input.note())));
        tasks.flush();
        workflows.flush();
        requests.flush();
        return taskView(task, workflow, request, residents.requireSnapshot(request.residentId()).fullName());
    }

    private OrderView replayOrder(ExecutionContext context, String commandCode) {
        return events.findByTenantIdAndCommandCode(context.tenantId(), commandCode)
                .map(value -> {
                    InpatientOrderWorkflow workflow = requireWorkflow(context, value.requestId());
                    return orderView(context, workflow, requireRequest(context, workflow.requestId()));
                }).orElse(null);
    }

    private TaskView replayTask(ExecutionContext context, String commandCode) {
        return events.findByTenantIdAndCommandCode(context.tenantId(), commandCode)
                .filter(value -> value.taskId() != null)
                .map(value -> {
                    InpatientOrderWorkflow workflow = requireWorkflow(context, value.requestId());
                    InpatientCareRequest request = requireRequest(context, workflow.requestId());
                    InpatientOrderTask task = tasks.findById(value.taskId())
                            .filter(candidate -> context.tenantId().equals(candidate.tenantId()))
                            .orElseThrow(() -> notFound("INPATIENT_TASK_NOT_FOUND", "住院医嘱执行任务不存在"));
                    return taskView(task, workflow, request, residents.requireSnapshot(request.residentId()).fullName());
                }).orElse(null);
    }

    private OrderView orderView(ExecutionContext context, InpatientOrderWorkflow workflow,
                                InpatientCareRequest request) {
        requireRequestScope(context, request);
        ResidentSnapshot resident = residents.requireSnapshot(request.residentId());
        CareEpisode episode = episodes.findByIdAndTenantId(workflow.episodeId(), context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_EPISODE_NOT_FOUND", "住院记录不存在"));
        List<InpatientOrderTask> orderTasks = tasks.findByTenantIdAndRequestIdOrderByOccurrenceNoAsc(
                context.tenantId(), request.id());
        TaskAssembly assembly = taskAssembly(context, orderTasks.stream()
                .map(task -> new TaskContext(task, workflow, request)).toList());
        ServiceDetails serviceDetails = "SERVICE".equals(request.orderCategory())
                ? requestStore.serviceDetailsByRequest(context.tenantId(), List.of(request.id())).get(request.id())
                : null;
        return orderView(workflow, request, resident, episode, orderTasks, assembly, serviceDetails, new LinkedHashMap<>());
    }

    /** 使用已批量装载的数据装配医嘱视图；工作台列表据此避免逐医嘱查询。 */
    private OrderView orderView(InpatientOrderWorkflow workflow, InpatientCareRequest request,
                                ResidentSnapshot resident, CareEpisode episode,
                                List<InpatientOrderTask> orderTasks, TaskAssembly assembly,
                                ServiceDetails serviceDetails, Map<Long, String> operatorNames) {
        if (episode == null) throw notFound("INPATIENT_EPISODE_NOT_FOUND", "住院记录不存在");
        RequestDetails details = assembly.detailsByRequest().get(request.id());
        if (details == null) {
            details = requestStore.details(request.tenantId(), request.id(), request.orderCategory());
        }
        String frequencyCode = details.frequencyCode() != null ? details.frequencyCode() : workflow.frequencyCode();
        BigDecimal quantity = "SERVICE".equals(request.orderCategory())
                ? (serviceDetails != null ? serviceDetails.quantity() : null)
                : details.quantity();
        List<TaskView> taskViews = orderTasks.stream()
                .map(task -> taskView(task, workflow, request, resident.fullName(), assembly))
                .toList();
        MedicationClosureView medicationClosure = medicationClosure(workflow, request);
        return new OrderView(request.id(), workflow.revision(), request.requestNo(), request.orderCategory(),
                workflow.durationType(), workflow.workflowStatus(), workflow.episodeId(), episode.episodeNo(),
                request.encounterId(), request.residentId(), resident.fullName(), request.performerOrganizationId(),
                request.performerDepartmentId(), request.catalogItemId(), details.medicationId(),
                request.itemCodeSnapshot(), request.itemNameSnapshot(), request.unitCodeSnapshot(),
                details.dosageAmount(), details.dosageUnit(), details.routeCode(), frequencyCode,
                request.reasonText(), workflow.authoredPractitionerId(), request.authoredBy(), request.authoredAt(),
                workflow.signedBy(), workflow.signedAt(), workflow.verifiedBy(), workflow.verifiedAt(),
                workflow.stoppedBy(), workflow.stoppedAt(), workflow.stopReason(), medicationClosure, taskViews,
                workflow.infusionGroupId(), workflow.infusionRateText(),
                request.priorityCode() == null ? "ROUTINE" : request.priorityCode(),
                details.selfProvided(), quantity, workflow.plannedStartAt(), workflow.firstDayTimes(),
                details.spec(), details.manufacturerName(),
                operatorName(request.tenantId(), request.authoredBy(), operatorNames),
                operatorName(request.tenantId(), workflow.signedBy(), operatorNames),
                operatorName(request.tenantId(), workflow.stoppedBy(), operatorNames));
    }

    private String operatorName(Long tenantId, Long accountId, Map<Long, String> cache) {
        if (accountId == null) return null;
        return cache.computeIfAbsent(accountId, id -> {
            try {
                var account = identities.requireAccount(tenantId, id);
                return account.practitionerId() == null ? account.username()
                        : organizations.requireStaff(tenantId, account.practitionerId()).practitioner().fullName();
            } catch (BusinessException ex) {
                if (ex.status().value() != 404) throw ex;
                return null;
            }
        });
    }

    private MedicationClosureView medicationClosure(InpatientOrderWorkflow workflow, InpatientCareRequest request) {
        if (!"MEDICATION".equals(request.orderCategory()) || !"STOPPED".equals(workflow.workflowStatus())) return null;
        var closure = medicationStops.closure(request.tenantId(), request.id());
        return new MedicationClosureView(closure.status(), closure.dispenseTaskId(), closure.pharmacyTaskStatus(),
                closure.dispensedQuantity(), closure.consumedQuantity(), closure.returnedQuantity(),
                closure.returnableQuantity(), closure.unitCode(), closure.deliveryId(), closure.deliveryStatus(),
                closure.action(), closure.batches().stream().map(batch -> new MedicationStopBatchView(
                        batch.originalDispenseLineId(), batch.deliveryNo(), batch.deliveryStatus(), batch.dispensedQuantity(),
                        batch.consumedQuantity(), batch.returnedQuantity(), batch.pendingReturnQuantity(),
                        batch.returnableQuantity(), batch.unitCode(), batch.action())).toList());
    }

    private TaskView taskView(InpatientOrderTask task, InpatientOrderWorkflow workflow,
                              InpatientCareRequest request, String residentName) {
        return taskView(task, workflow, request, residentName, TaskAssembly.EMPTY);
    }

    /** 装配执行任务视图；工作台列表通过预取结果一次取回明细、供药快照与核销记录，单任务路径回落到逐条查询。 */
    private TaskView taskView(InpatientOrderTask task, InpatientOrderWorkflow workflow,
                              InpatientCareRequest request, String residentName, TaskAssembly assembly) {
        RequestDetails details = assembly.detailsByRequest().get(request.id());
        if (details == null) {
            details = requestStore.details(request.tenantId(), request.id(), request.orderCategory());
        }
        boolean fulfillmentRequired = fulfillmentRequired(request, details);
        FulfillmentSnapshot fulfillment = fulfillmentRequired
                ? assembly.fulfillmentByTask().get(task.id())
                : new FulfillmentSnapshot(true, null, BigDecimal.ZERO, "NOT_REQUIRED");
        if (fulfillmentRequired && fulfillment == null) {
            fulfillment = medicationFulfillment.fulfillmentForConsumer(request.tenantId(), request.id(),
                    "INPATIENT_ORDER_TASK", task.id());
        }
        // Preserve compatibility for fulfillment adapters that only implement the earlier request-level contract.
        if (fulfillmentRequired && fulfillment == null) {
            fulfillment = medicationFulfillment.fulfillmentForRequest(request.tenantId(), request.id());
        }
        List<MedicationFulfillmentDirectory.ConsumptionAllocation> consumptions =
                assembly.consumptionsByTask().get(task.id());
        if (consumptions == null) {
            consumptions = medicationFulfillment.consumptionsFor(request.tenantId(), "INPATIENT_ORDER_TASK",
                    task.id());
        }
        List<MedicationConsumptionView> medicationConsumptions = consumptions.stream()
                .map(value -> new MedicationConsumptionView(value.id(), value.dispenseTaskLineId(),
                        value.dispenseId(), value.dispenseLineId(),
                        value.consumedQuantity(), value.dispenseUnitCode(), value.consumedBaseQuantity(),
                        value.baseUnitCode(), value.commandCode(), value.consumedAt()))
                .toList();
        return new TaskView(task.id(), task.revision(), request.id(), request.requestNo(), request.orderCategory(),
                workflow.durationType(), workflow.episodeId(), request.encounterId(), request.residentId(), residentName,
                request.performerOrganizationId(), request.performerDepartmentId(), request.itemCodeSnapshot(),
                request.itemNameSnapshot(), request.unitCodeSnapshot(), details.dosageAmount(), details.dosageUnit(),
                details.routeCode(), details.frequencyCode() != null ? details.frequencyCode() : workflow.frequencyCode(),
                request.reasonText(), task.occurrenceNo(),
                task.scheduledAt(), task.status().name(), task.outcomeCode(), task.executionNote(), task.completedAt(),
                task.completedBy(), task.cancelledAt(), task.cancelReason(), fulfillmentRequired,
                fulfillment.completed() || !medicationConsumptions.isEmpty(),
                fulfillment.dispenseId(), fulfillment.netDispensedQuantity(),
                fulfillment.status(), medicationConsumptions, task.infusionOccurrenceId());
    }

    private void consumeMedication(InpatientOrderTask task, InpatientOrderWorkflow workflow,
                                   InpatientCareRequest request,
                                   String commandCode, Long actorId) {
        if (!"MEDICATION".equals(request.orderCategory())) return;
        RequestDetails details = requestStore.details(request.tenantId(), request.id(), request.orderCategory());
        if (details.selfProvided()) return;
        if (workflow.medicationBaseQuantityPerOccurrence() == null || workflow.medicationBaseUnit() == null) {
            throw conflict("INPATIENT_MEDICATION_QUANTITY_SNAPSHOT_MISSING",
                    "住院药品医嘱缺少基础数量快照，不能安全核销发药明细");
        }
        var consumption = medicationFulfillment.consume(new ConsumptionCommand(request.tenantId(), request.id(),
                "INPATIENT_ORDER_TASK", task.id(), workflow.medicationBaseQuantityPerOccurrence(),
                workflow.medicationBaseUnit(),
                commandCode, actorId));
        consumption.allocations().forEach(value -> {
            var gate = wardDeliveries.deliveryGate(request.tenantId(), value.dispenseId());
            if (gate.deliveryRequired() && !gate.ready()) {
                throw conflict("INPATIENT_MEDICATION_WARD_RECEIPT_REQUIRED",
                        "药品配送尚未完成病区签收，不能执行本次给药");
            }
        });
    }

    private AllergyReview requireMedicationAllergyReview(
            InpatientCareRequest request, SignOrderCommand input) {
        if (!"MEDICATION".equals(request.orderCategory())) return null;
        List<AllergySnapshot> active = allergies.activeForResident(request.residentId());
        List<AllergySnapshot> drugAllergies = active.stream().filter(AllergySnapshot::isDrugAllergy).toList();
        boolean statusRecorded = !drugAllergies.isEmpty() || active.stream().anyMatch(value ->
                "NO_KNOWN_ALLERGY".equals(value.assertionType())
                        || "NO_KNOWN_DRUG_ALLERGY".equals(value.assertionType()));
        if (!statusRecorded) {
            throw conflict("INPATIENT_MEDICATION_ALLERGY_STATUS_UNKNOWN",
                    "患者药物过敏状态尚未确认，签署药品医嘱前必须完成核对");
        }
        if (!drugAllergies.isEmpty() && !Boolean.TRUE.equals(input.allergyReviewConfirmed())) {
            throw conflict("INPATIENT_MEDICATION_ALLERGY_REVIEW_REQUIRED",
                    "患者存在有效药物过敏记录，签署药品医嘱前必须显式确认");
        }
        RequestDetails details = requestStore.details(request.tenantId(), request.id(), request.orderCategory());
        List<AllergySnapshot> matched = drugAllergies.stream()
                .filter(value -> value.allergenId() != null && details.medicationId() != null
                        ? terminologyDirectory.medicationMatchesAllergen(
                                request.tenantId(), details.medicationId(), value.allergenId())
                        : value.substanceCode() != null && details.medicationCode() != null
                        && value.substanceCode().equalsIgnoreCase(details.medicationCode()))
                .toList();
        String overrideReason = Strings.trimToNull(input.allergyOverrideReason());
        if (!matched.isEmpty() && overrideReason == null) {
            throw conflict("INPATIENT_MEDICATION_ALLERGY_MATCH",
                    "所选药品命中患者过敏原，继续签署必须填写临床覆盖理由");
        }
        String eventReason = "过敏核对已确认；活动药物过敏 " + drugAllergies.size()
                + " 条；命中 " + matched.size() + " 条"
                + (overrideReason == null ? "" : "；覆盖理由：" + overrideReason);
        return new AllergyReview(eventReason);
    }

    private InpatientOrderEvent event(ExecutionContext context, InpatientOrderWorkflow workflow,
                                      InpatientOrderTask task, String type, String orderFrom, String orderTo,
                                      String taskFrom, String taskTo, String commandCode, String reason) {
        return new InpatientOrderEvent(context.tenantId(), workflow.requestId(), task == null ? null : task.id(),
                type, orderFrom, orderTo, taskFrom, taskTo, commandCode, reason, requireActor(context));
    }

    private void publishServiceEvent(InpatientCareRequest request, String eventType, String summary) {
        if (!"SERVICE".equals(request.orderCategory())) return;
        ServiceDetails service = requestStore.serviceDetails(request.tenantId(), request.id());
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("encounterId", request.encounterId());
        payload.put("residentId", request.residentId());
        payload.put("catalogItemId", request.catalogItemId());
        payload.put("serviceType", service.serviceType());
        payload.put("performerDepartmentId", request.performerDepartmentId());
        put(payload, "specimenType", service.specimenType());
        put(payload, "examinationType", service.examinationType());
        payload.put("authoredBy", request.authoredBy());
        payload.put("chargeQuantity", service.quantity());
        payload.put("chargeUnit", request.unitCodeSnapshot());
        payload.put("itemCode", request.itemCodeSnapshot());
        payload.put("itemName", request.itemNameSnapshot());
        put(payload, "unitPrice", request.unitPrice());
        put(payload, "totalAmount", request.totalAmount());
        put(payload, "currencyCode", request.currencyCode());
        put(payload, "requestNo", request.requestNo());
        payload.put("careSetting", "INPATIENT");
        payload.put("summary", summary);
        domainEvents.publish(request.tenantId(), request.performerOrganizationId(), eventType, 1,
                "ServiceRequest", request.id(), request.revision(), request.residentId(), Instant.now(), payload);
    }

    private static void put(Map<String, Object> payload, String key, Object value) {
        if (value != null) payload.put(key, value);
    }

    private CareEpisode requireAdmittedEpisode(ExecutionContext context, Long episodeId) {
        CareEpisode episode = episodes.findLocked(context.tenantId(), episodeId)
                .orElseThrow(() -> notFound("INPATIENT_EPISODE_NOT_FOUND", "住院记录不存在"));
        if (!context.organizationId().equals(episode.organizationId())) {
            throw forbidden("INPATIENT_ORDER_SCOPE_DENIED", "住院记录不属于当前机构");
        }
        if (episode.status() != CareEpisodeStatus.ADMITTED) {
            throw conflict("INPATIENT_EPISODE_NOT_ADMITTED", "只有在院患者可以开立住院医嘱");
        }
        return episode;
    }

    private InpatientEncounter requireActiveEncounter(ExecutionContext context, Long episodeId) {
        InpatientEncounter encounter = requireEncounterSnapshot(context, episodeId);
        if (encounter.status() != InpatientEncounterStatus.IN_PROGRESS) {
            throw conflict("INPATIENT_ENCOUNTER_NOT_ACTIVE", "住院接触已结束，不能开立医嘱");
        }
        return encounter;
    }

    private InpatientEncounter requireEncounterSnapshot(ExecutionContext context, Long episodeId) {
        InpatientEncounter encounter = encounters.findByTenantIdAndEpisodeId(context.tenantId(), episodeId)
                .orElseThrow(() -> notFound("INPATIENT_ENCOUNTER_NOT_FOUND", "住院接触不存在"));
        if (!context.organizationId().equals(encounter.organizationId())) {
            throw forbidden("INPATIENT_ORDER_SCOPE_DENIED", "住院接触不属于当前机构");
        }
        return encounter;
    }

    private InpatientOrderWorkflow requireLockedWorkflow(ExecutionContext context, Long requestId) {
        InpatientOrderWorkflow workflow = workflows.findLocked(context.tenantId(), requestId)
                .orElseThrow(() -> notFound("INPATIENT_ORDER_NOT_FOUND", "住院医嘱不存在"));
        requireMutableEpisode(context, workflow.episodeId());
        requireRequest(context, requestId);
        return workflow;
    }

    private InpatientOrderWorkflow requireWorkflow(ExecutionContext context, Long requestId) {
        InpatientOrderWorkflow workflow = workflows.findByRequestIdAndTenantId(requestId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_ORDER_NOT_FOUND", "住院医嘱不存在"));
        requireRequest(context, requestId);
        return workflow;
    }

    private InpatientCareRequest requireLockedRequest(ExecutionContext context, Long requestId) {
        InpatientCareRequest request = requests.findLocked(context.tenantId(), requestId)
                .orElseThrow(() -> notFound("INPATIENT_ORDER_NOT_FOUND", "住院医嘱事实不存在"));
        requireRequestScope(context, request);
        return request;
    }

    private InpatientCareRequest requireRequest(ExecutionContext context, Long requestId) {
        InpatientCareRequest request = requests.findByIdAndTenantId(requestId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_ORDER_NOT_FOUND", "住院医嘱事实不存在"));
        requireRequestScope(context, request);
        return request;
    }

    private void requireRequestScope(ExecutionContext context, InpatientCareRequest request) {
        if (!context.organizationId().equals(request.performerOrganizationId())) {
            throw forbidden("INPATIENT_ORDER_SCOPE_DENIED", "住院医嘱不属于当前机构");
        }
        InpatientEncounter encounter = encounters.findByIdAndTenantId(request.encounterId(), context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_ENCOUNTER_NOT_FOUND", "住院接触不存在"));
        requireDepartmentScope(context, encounter.departmentId());
    }

    /**
     * 列表装配用的范围校验：接触已批量预取，科室授权按科室去重执行，错误语义与单条校验保持一致。
     */
    private InpatientEncounter requireRequestScope(ExecutionContext context, InpatientCareRequest request,
                                                   Map<Long, InpatientEncounter> encounterById,
                                                   Set<Long> authorizedDepartments) {
        if (!context.organizationId().equals(request.performerOrganizationId())) {
            throw forbidden("INPATIENT_ORDER_SCOPE_DENIED", "住院医嘱不属于当前机构");
        }
        InpatientEncounter encounter = encounterById.get(request.encounterId());
        if (encounter == null) throw notFound("INPATIENT_ENCOUNTER_NOT_FOUND", "住院接触不存在");
        if (authorizedDepartments.add(encounter.departmentId())) {
            requireDepartmentScope(context, encounter.departmentId());
        }
        return encounter;
    }

    private Long targetDepartment(ExecutionContext context, Long episodeId) {
        if (episodeId == null) return context.departmentId();
        CareEpisode episode = episodes.findByIdAndTenantId(episodeId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_EPISODE_NOT_FOUND", "住院记录不存在"));
        if (!context.organizationId().equals(episode.organizationId())) {
            throw forbidden("INPATIENT_ORDER_SCOPE_DENIED", "住院记录不属于当前机构");
        }
        Long departmentId = requireEncounterSnapshot(context, episodeId).departmentId();
        requireDepartmentScope(context, departmentId);
        return departmentId;
    }

    private void requireMutableEpisode(ExecutionContext context, Long episodeId) {
        CareEpisode episode = episodes.findByIdAndTenantId(episodeId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_EPISODE_NOT_FOUND", "住院记录不存在"));
        if (!context.organizationId().equals(episode.organizationId())) {
            throw forbidden("INPATIENT_ORDER_SCOPE_DENIED", "住院记录不属于当前机构");
        }
        if (episode.status() != CareEpisodeStatus.ADMITTED) {
            throw conflict("INPATIENT_EPISODE_NOT_ADMITTED", "患者已不在院，不能变更住院医嘱");
        }
    }

    private void requireDepartmentScope(ExecutionContext context, Long departmentId) {
        workContexts.requireAuthorized(context.tenantId(), requireActor(context),
                context.organizationId(), departmentId);
    }

    private ExecutionContext requireAction() {
        ExecutionContext context = requireContext();
        if (!context.hasAuthority("INPATIENT.ACCESS") && !context.hasAuthority("ROLE_ADMIN")) {
            throw forbidden("INPATIENT_ORDER_ACTION_DENIED", "当前岗位无权执行住院医嘱操作");
        }
        return context;
    }

    private ExecutionContext requireContext() {
        ExecutionContext context = contextProvider.requireCurrent();
        if (context.organizationId() == null || context.departmentId() == null) {
            throw badRequest("WORK_CONTEXT_REQUIRED", "请先选择医疗机构和病区工作上下文");
        }
        organizations.requireOrganization(context.tenantId(), context.organizationId());
        organizations.requireDepartment(context.tenantId(), context.organizationId(), context.departmentId());
        return context;
    }

    private static Long requireActor(ExecutionContext context) {
        if (context.subjectId() == null) throw forbidden("ACTOR_REQUIRED", "当前操作人身份不可用");
        return context.subjectId();
    }

    private static String requireCommand(String value) {
        return requiredText(value, "INPATIENT_COMMAND_REQUIRED", "业务请求号不能为空");
    }

    private static List<Instant> requirePlannedTimes(List<Instant> values) {
        if (values == null || values.isEmpty()) {
            throw badRequest("INPATIENT_PLAN_TIME_REQUIRED", "至少需要一个确定的执行时间");
        }
        if (values.size() > 128) throw badRequest("INPATIENT_PLAN_TOO_LARGE", "单次最多生成128项执行任务");
        if (values.stream().anyMatch(value -> value == null)) {
            throw badRequest("INPATIENT_PLAN_TIME_REQUIRED", "执行时间不能为空");
        }
        LinkedHashSet<Instant> distinct = new LinkedHashSet<>(values);
        if (distinct.size() != values.size()) {
            throw conflict("INPATIENT_PLAN_TIME_DUPLICATE", "同一批执行计划不能包含重复时间");
        }
        return distinct.stream().sorted().toList();
    }

    private static Set<String> statusFilter(String value, Collection<String> allowed, Set<String> defaults,
                                            String errorCode, String errorMessage) {
        String normalized = normalizeOptional(value);
        if (normalized == null) return defaults;
        if ("ALL".equals(normalized)) return Set.copyOf(allowed);
        if (!allowed.contains(normalized)) throw badRequest(errorCode, errorMessage);
        return Set.of(normalized);
    }

    private static String requiredEnum(String value, Collection<String> allowed, String code, String message) {
        String normalized = normalizeOptional(value);
        if (normalized == null || !allowed.contains(normalized)) throw badRequest(code, message);
        return normalized;
    }

    private static String requiredText(String value, String code, String message) {
        String trimmed = Strings.trimToNull(value);
        if (trimmed == null) throw badRequest(code, message);
        return trimmed;
    }

    private static String normalizeOptional(String value) {
        String trimmed = Strings.trimToNull(value);
        return trimmed == null ? null : trimmed.toUpperCase(Locale.ROOT);
    }

    public record CreateOrderCommand(Long episodeId, String orderCategory, String durationType,
                                     Long catalogItemId, String itemCode, String itemName,
                                     BigDecimal dosageAmount, String dosageUnit, String routeCode,
                                     String frequencyCode, String instructions, String commandCode,
                                     Boolean startInfusionGroup, Long infusionGroupId, String infusionRateText,
                                     String priorityCode, Boolean selfProvided, BigDecimal quantity,
                                     Instant plannedStartAt, Integer firstDayTimes) {}
    public record OrderCommand(long expectedRevision, String commandCode) {}
    public record SignOrderCommand(long expectedRevision, Boolean allergyReviewConfirmed,
                                   String allergyOverrideReason, String commandCode) {}
    public record PlanCommand(long expectedRevision, List<Instant> plannedTimes, String commandCode) {}
    public record TaskCommand(long expectedRevision, String outcomeCode, String note, String commandCode) {}
    public record BatchTaskItem(Long taskId, long expectedRevision) {}
    public record BatchTaskCommand(List<BatchTaskItem> items, String outcomeCode, String note,
                                   String batchCommandCode) {}
    public record StopCommand(long expectedRevision, String reason, String commandCode, Instant stoppedAt) {
        public StopCommand(long expectedRevision, String reason, String commandCode) {
            this(expectedRevision, reason, commandCode, null);
        }
    }

    private record WorkflowAndRequest(InpatientOrderWorkflow workflow, InpatientCareRequest request) {}
    private record TaskContext(InpatientOrderTask task, InpatientOrderWorkflow workflow,
                               InpatientCareRequest request) {}

    /** 列表装配预取结果；未命中的键回落到逐条查询，保持单任务路径与旧适配器语义。 */
    private record TaskAssembly(Map<Long, RequestDetails> detailsByRequest,
                                Map<Long, FulfillmentSnapshot> fulfillmentByTask,
                                Map<Long, List<MedicationFulfillmentDirectory.ConsumptionAllocation>>
                                        consumptionsByTask) {
        static final TaskAssembly EMPTY = new TaskAssembly(Map.of(), Map.of(), Map.of());
    }
    private record AllergyReview(String eventReason) {}
}
