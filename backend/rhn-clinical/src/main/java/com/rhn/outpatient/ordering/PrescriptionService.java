package com.rhn.outpatient.ordering;

import com.rhn.platform.numbering.api.BusinessNumberGenerator;
import com.rhn.platform.numbering.api.BusinessNumberContext;
import com.rhn.outpatient.api.EncounterDirectory;
import com.rhn.outpatient.api.MedicationSafetyDecision;
import com.rhn.outpatient.api.PrescriptionSafetyEvaluationDirectory;
import com.rhn.platform.eventing.api.DomainEventPublisher;
import com.rhn.platform.masterdata.api.CatalogLifecycleDirectory;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.platform.tenant.TenantContext;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.text.Strings;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.notFound;

import com.rhn.outpatient.api.OutpatientPrescriptionInventoryDirectory;
import com.rhn.outpatient.api.OutpatientPrescriptionInventoryDirectory.PrescriptionFreezeCommand;
import com.rhn.outpatient.api.OutpatientPrescriptionInventoryDirectory.PrescriptionItemFreezeRequest;
import com.rhn.outpatient.api.OutpatientPrescriptionInventoryDirectory.PrescriptionReleaseCommand;

@Service
class PrescriptionService {
    private static final java.time.ZoneId BUSINESS_ZONE = java.time.ZoneId.of("Asia/Shanghai");
    private final BusinessNumberGenerator numbers;

    private final OrderDocumentInfoSupport documentInfoSupport;
    private final PrescriptionRepository repository;
    private final MedicationRequestRepository medicationRepository;
    private final MedicationRequestService medicationService;
    private final EncounterDirectory encounterDirectory;
    private final OrganizationDirectory organizationDirectory;
    private final DomainEventPublisher eventPublisher;
    private final ExecutionContextProvider contextProvider;
    private final OutpatientPrescriptionInventoryDirectory inventoryDirectory;
    private final PrescriptionInventoryFreezePolicy freezePolicy;
    private final PrescriptionSplitEngine splitEngine;
    private final PrescriptionSafetyEvaluationDirectory safetyEvaluations;
    private final com.rhn.shared.json.JsonCodec json;

    PrescriptionService(PrescriptionRepository repository, MedicationRequestRepository medicationRepository,
                        MedicationRequestService medicationService, EncounterDirectory encounterDirectory,
                        OrganizationDirectory organizationDirectory, DomainEventPublisher eventPublisher,
                        ExecutionContextProvider contextProvider,
                        OutpatientPrescriptionInventoryDirectory inventoryDirectory,
                        PrescriptionInventoryFreezePolicy freezePolicy,
                        PrescriptionSplitEngine splitEngine,
                        PrescriptionSafetyEvaluationDirectory safetyEvaluations, OrderDocumentInfoSupport documentInfoSupport,
                        com.rhn.shared.json.JsonCodec json, BusinessNumberGenerator numbers) {
        this.numbers = numbers;
        this.json = json;
        this.documentInfoSupport = documentInfoSupport;
        this.repository = repository; this.medicationRepository = medicationRepository;
        this.medicationService = medicationService; this.encounterDirectory = encounterDirectory;
        this.organizationDirectory = organizationDirectory; this.eventPublisher = eventPublisher;
        this.contextProvider = contextProvider;
        this.inventoryDirectory = inventoryDirectory;
        this.freezePolicy = freezePolicy;
        this.splitEngine = splitEngine;
        this.safetyEvaluations = safetyEvaluations;
    }

    @Transactional(readOnly = true)
    List<SplitPrescriptionPlan> previewSplit(Long encounterId, List<BatchOrderMedicationItem> items) {
        var encounter = encounterDirectory.requireActiveForOrdering(encounterId);
        return splitEngine.plan(encounter, items);
    }

    @Transactional
    List<PrescriptionResponse> batchOrder(Long encounterId, BatchOrderPrescriptionRequest request) {
        var encounter = encounterDirectory.lockActiveForOrdering(encounterId);
        ExecutionContext context = contextProvider.requireCurrent();
        Long tenantId = TenantContext.requireTenantId();
        Map<Long, CatalogLifecycleDirectory.CatalogOperationalSnapshot> preparedCatalogs =
                medicationService.prepareCatalogSnapshots(tenantId, encounter.organizationId(), request.items(),
                        LocalDate.now(BUSINESS_ZONE));
        List<SplitPrescriptionPlan> plans = splitEngine.plan(encounter, request.items(), preparedCatalogs);
        List<Prescription> createdPrescriptions = new java.util.ArrayList<>();

        for (SplitPrescriptionPlan plan : plans) {
            Long organizationId = encounter.organizationId();
            Long departmentId = encounter.departmentId();
            requireScope(context, tenantId, organizationId, departmentId);

            Prescription prescription = repository.saveAndFlush(new Prescription(
                    tenantId, encounter.residentId(), encounterId,
                    numbers.next("prescription", new BusinessNumberContext(tenantId, encounter.organizationId(), encounter.departmentId())), plan.categoryCode(), organizationId, departmentId,
                    context.subjectId(), plan.title()
            ));
            publish(prescription, "PRESCRIPTION_DRAFT_CREATED", "批量自动分方建立处方草稿",
                    Map.of("itemCount", plan.items().size(), "reasons", plan.ruleReasons()));

            Map<String, Long> groupLeaderIds = new java.util.HashMap<>();
            for (SplitPrescriptionPlan.PlannedMedicationItem plannedItem : plan.items()) {
                BatchOrderMedicationItem item = plannedItem.item();
                Long parentRequestId = null;
                if (plannedItem.groupKey() != null && !plannedItem.groupLeader()) {
                    parentRequestId = groupLeaderIds.get(plannedItem.groupKey());
                }

                CreateMedicationRequest createRequest = new CreateMedicationRequest(
                        prescription.id(),
                        item.medicationId(),
                        item.catalogItemId(),
                        item.packageId(),
                        item.doseValue(),
                        item.doseUnit(),
                        item.routeCode(),
                        item.frequencyCode(),
                        parentRequestId,
                        item.durationValue(),
                        item.durationUnit(),
                        item.quantity(),
                        item.quantityUnit(),
                        item.substitutionAllowed(),
                        item.selfProvided(),
                        item.medicationInstruction(),
                        item.allergyReviewConfirmed(),
                        item.allergyOverrideReason(),
                        item.priceType(),
                        item.pricingRequired(),
                        null,
                        organizationId,
                        departmentId,
                        item.skinTestExempt(),
                        item.skinTestExemptReason(),
                        item.exemptEvidenceEventId(),
                        item.reason() != null ? item.reason() : plan.title()
                );

                MedicationRequestResponse medResp = medicationService.create(encounter, createRequest,
                        item.catalogItemId() == null ? null : preparedCatalogs.get(item.catalogItemId()));
                if (plannedItem.groupKey() != null && plannedItem.groupLeader()) {
                    groupLeaderIds.put(plannedItem.groupKey(), medResp.id());
                }
            }

            createdPrescriptions.add(prescription);
        }
        // Build the entire batch before evaluation, including drugs split into a different document.
        List<PrescriptionResponse> responses = new java.util.ArrayList<>();
        for (Prescription prescription : createdPrescriptions) {
            if (request.autoSubmit()) {
                responses.add(submit(encounterId, prescription.id(), new PrescriptionAction(prescription.revision(), null)));
            } else {
                var evaluation = safetyEvaluations.evaluateShadow(encounterId, prescription.id());
                enforceMedicationSafetyGate(evaluation, null);
                responses.add(response(prescription, evaluation));
            }
        }
        return List.copyOf(responses);
    }

    @Transactional
    PrescriptionResponse create(Long encounterId, CreatePrescription input) {
        var encounter = encounterDirectory.requireActiveForOrdering(encounterId);
        ExecutionContext context = contextProvider.requireCurrent();
        Long tenantId = TenantContext.requireTenantId();
        Long organizationId = input.performerOrganizationId() == null
                ? encounter.organizationId() : input.performerOrganizationId();
        Long departmentId = input.performerDepartmentId() == null
                ? encounter.departmentId() : input.performerDepartmentId();
        requireScope(context, tenantId, organizationId, departmentId);
        Prescription value = repository.saveAndFlush(new Prescription(tenantId, encounter.residentId(), encounterId,
                numbers.next("prescription", new BusinessNumberContext(tenantId, encounter.organizationId(), encounter.departmentId())), Strings.trimToNull(input.categoryCode()) == null ? "OUTPATIENT" : Strings.trimToNull(input.categoryCode()),
                organizationId, departmentId, context.subjectId(), Strings.trimToNull(input.note())));
        publish(value, "PRESCRIPTION_DRAFT_CREATED", "建立处方草稿", Map.of());
        return response(value);
    }

    @Transactional
    PrescriptionResponse updateDocumentInfo(Long encounterId, Long id, UpdateOrderDocumentInfo input) {
        var encounter = encounterDirectory.requireActiveForOrdering(encounterId);
        var value = repository.findByIdAndTenantId(id, encounter.tenantId())
                .filter(item -> item.encounterId().equals(encounterId))
                .orElseThrow(() -> notFound("ORDER_DOCUMENT_NOT_FOUND", "未找到本次就诊的单据"));
        String json = documentInfoSupport.validateAndWrite(encounter.tenantId(), encounterId,
                input.documentInfo(), true);
        var previousInfo = documentInfoSupport.read(value.documentInfoJson());
        value.updateDocumentInfo(input.expectedRevision(), json);
        repository.flush();
        publish(value, "ORDER_DOCUMENT_INFO_UPDATED", "修改单据信息", Map.of("updatedBy", contextProvider.requireCurrent().subjectId(),
                "before", previousInfo, "after", documentInfoSupport.read(json)));
        return response(value);
    }

    @Transactional(readOnly = true)
    List<PrescriptionResponse> list(Long encounterId) {
        var encounter = encounterDirectory.requireAccessible(encounterId);
        var prescriptions = repository.findByTenantIdAndEncounterIdOrderByAuthoredAtDesc(encounter.tenantId(), encounterId);
        // 药品行与响应各批量取一次，避免每张处方单独查询。
        var grouped = medicationService.prescriptionRequests(encounter.tenantId(),
                prescriptions.stream().map(Prescription::id).toList());
        var all = grouped.values().stream().flatMap(List::stream).toList();
        var responses = medicationService.responses(all);
        var byPrescription = new java.util.HashMap<Long, List<MedicationRequestResponse>>();
        for (int index = 0; index < all.size(); index++) {
            byPrescription.computeIfAbsent(all.get(index).requestGroupId(), key -> new java.util.ArrayList<>())
                    .add(responses.get(index));
        }
        return prescriptions.stream()
                .map(value -> response(value, null, byPrescription.getOrDefault(value.id(), List.of()))).toList();
    }

    /** 本次就诊仍含草稿药品、可整批提交的处方草稿，用于提交命令核对医生看到的单据集合。 */
    List<Prescription> submittableDrafts(Long tenantId, Long encounterId) {
        List<Prescription> drafts = repository.findByTenantIdAndEncounterIdOrderByAuthoredAtDesc(tenantId, encounterId)
                .stream().filter(value -> value.status() == PrescriptionStatus.DRAFT).toList();
        if (drafts.isEmpty()) return List.of();
        // 一次查询取全部草稿处方的药品行，避免逐张处方回查。
        var grouped = medicationService.prescriptionRequests(tenantId,
                drafts.stream().map(Prescription::id).toList());
        return drafts.stream()
                .filter(value -> grouped.getOrDefault(value.id(), List.of()).stream()
                        .anyMatch(request -> request.status() == MedicationRequestStatus.DRAFT))
                .toList();
    }

    @Transactional
    PrescriptionResponse submit(Long encounterId, Long prescriptionId, PrescriptionAction action) {
        return submit(encounterId, prescriptionId, action, null);
    }

    /** 复用调用方已得到的合理用药评价（如一次开立预检结果）；为 null 时在此重新评价。 */
    @Transactional
    PrescriptionResponse submit(Long encounterId, Long prescriptionId, PrescriptionAction action,
                                MedicationSafetyDecision knownEvaluation) {
        var encounter = encounterDirectory.lockActiveForOrdering(encounterId);
        ExecutionContext context = contextProvider.requireCurrent();
        Prescription value = requirePrescription(encounter.tenantId(), encounterId, prescriptionId);
        List<MedicationRequest> requests = medicationService.prescriptionRequests(encounter.tenantId(), prescriptionId);
        List<MedicationRequest> drafts = requests.stream().filter(request -> request.status() == MedicationRequestStatus.DRAFT).toList();
        if (drafts.isEmpty()) throw conflict("PRESCRIPTION_EMPTY", "处方至少需要一条有效药品请求才能提交");

        MedicationSafetyDecision safetyEvaluation = knownEvaluation != null ? knownEvaluation
                : safetyEvaluations.evaluateShadow(encounterId, prescriptionId);
        enforceMedicationSafetyGate(safetyEvaluation, action);

        // 检查系统参数并执行库存冻结
        if (freezePolicy.isInventoryFreezeEnabled(context, encounter.organizationId(), encounter.departmentId())) {
            List<PrescriptionItemFreezeRequest> freezeItems = drafts.stream()
                    .filter(request -> !request.selfProvided())
                    .map(request -> new PrescriptionItemFreezeRequest(
                            request.id(), request.catalogItemId(), request.packageId(),
                            request.quantity(), request.quantityUnit(), request.baseQuantity(), request.baseUnit()))
                    .toList();
            if (!freezeItems.isEmpty()) {
                inventoryDirectory.freezePrescription(new PrescriptionFreezeCommand(
                        encounter.tenantId(),
                        encounter.organizationId(),
                        encounter.departmentId(),
                        encounterId,
                        prescriptionId,
                        freezeItems,
                        context.subjectId()
                ));
            }
        }

        drafts.forEach(request -> medicationService.activateFromPrescription(request, encounter, value));
        value.submit(action.expectedRevision(), context.subjectId());
        value.recordSafetyReview(json.write(new com.rhn.outpatient.api.PrescriptionSafetyReviewDirectory.Review(
                value.id(), value.groupNo(), value.submittedAt(), Strings.trimToNull(action.reason()), safetyEvaluation,
                requests.stream().filter(request -> request.status() != MedicationRequestStatus.CANCELLED).map(request ->
                    new com.rhn.outpatient.api.PrescriptionSafetyReviewDirectory.Medication(request.id(),
                        json.readTree(request.medicationSnapshot()).path("name").asString("药品名称未记录"))).toList())));
        medicationRepository.flush(); repository.flush();
        publish(value, "PRESCRIPTION_SUBMITTED", "提交门诊处方", Map.of(
                "medicationCount", drafts.size(),
                "safetyEvaluationId", safetyEvaluation.evaluationId() == null ? "" : safetyEvaluation.evaluationId(),
                "safetyDecision", safetyEvaluation.decision().name(),
                "safetyMode", safetyEvaluation.mode(), "safetyHandlingReason", Strings.trimToNull(action.reason()) == null ? "" : Strings.trimToNull(action.reason())));
        return response(value, safetyEvaluation);
    }

    /**
     * 取消签署：整张处方退回未签署（签署以处方为单位），释放库存冻结；每条药品须未进结算单、药房未接收，
     * 记账和执行项由撤回事件作废。之后可直接修改，再次签署时重新记账。
     */
    @Transactional
    PrescriptionResponse withdrawSignature(Long encounterId, Long prescriptionId, long expectedRevision) {
        var encounter = encounterDirectory.lockActiveForOrdering(encounterId);
        ExecutionContext context = contextProvider.requireCurrent();
        Prescription value = requirePrescription(encounter.tenantId(), encounterId, prescriptionId);
        value.withdrawSignature(expectedRevision);
        medicationService.prescriptionRequests(encounter.tenantId(), prescriptionId).stream()
                .filter(request -> request.status() == MedicationRequestStatus.ACTIVE)
                .forEach(request -> medicationService.withdrawFromPrescription(request, encounter, value));
        inventoryDirectory.releasePrescription(new PrescriptionReleaseCommand(encounter.tenantId(), encounterId,
                prescriptionId, "取消签署释放", context.subjectId()));
        medicationRepository.flush(); repository.flush();
        publish(value, "PRESCRIPTION_WITHDRAWN", "取消签署门诊处方", Map.of());
        return response(value);
    }

    @Transactional
    PrescriptionResponse cancel(Long encounterId, Long prescriptionId, PrescriptionAction action) {
        var encounter = encounterDirectory.requireAccessible(encounterId);
        ExecutionContext context = contextProvider.requireCurrent();
        String reason = Strings.trimToNull(action.reason());
        if (reason == null) throw badRequest("PRESCRIPTION_CANCEL_REASON_REQUIRED", "撤销处方必须填写原因");
        Prescription value = requirePrescription(encounter.tenantId(), encounterId, prescriptionId);
        List<MedicationRequest> requests = medicationService.prescriptionRequests(encounter.tenantId(), prescriptionId);

        // 释放可能已冻结的库存
        inventoryDirectory.releasePrescription(new PrescriptionReleaseCommand(
                encounter.tenantId(),
                encounterId,
                prescriptionId,
                reason,
                context.subjectId()
        ));

        requests.forEach(request -> medicationService.cancelFromPrescription(
                request, reason, context.subjectId(), value));
        value.cancel(action.expectedRevision(), context.subjectId(), reason);
        medicationRepository.flush(); repository.flush();
        publish(value, "PRESCRIPTION_CANCELLED", "撤销门诊处方", Map.of(
                "medicationCount", requests.size(), "reason", reason));
        return response(value);
    }

    long currentRevision(Long tenantId, Long prescriptionId) {
        return repository.findByIdAndTenantId(prescriptionId, tenantId)
                .orElseThrow(() -> notFound("PRESCRIPTION_NOT_FOUND", "未找到当前就诊的处方")).revision();
    }

    private Prescription requirePrescription(Long tenantId, Long encounterId, Long id) {
        return repository.findByIdAndTenantId(id, tenantId)
                .filter(value -> value.encounterId().equals(encounterId))
                .orElseThrow(() -> notFound("PRESCRIPTION_NOT_FOUND", "未找到当前就诊的处方"));
    }

    private PrescriptionResponse response(Prescription value) {
        return response(value, null);
    }

    private PrescriptionResponse response(Prescription value, MedicationSafetyDecision safetyEvaluation) {
        return response(value, safetyEvaluation, medicationService.responses(
                medicationService.prescriptionRequests(value.tenantId(), value.id())));
    }

    private PrescriptionResponse response(Prescription value, MedicationSafetyDecision safetyEvaluation,
                                          List<MedicationRequestResponse> requests) {
        return new PrescriptionResponse(value.id(), value.revision(), value.residentId(), value.encounterId(),
                value.groupNo(), value.categoryCode(), value.status().name(), value.performerOrganizationId(),
                value.performerDepartmentId(), value.authoredAt(), value.authoredBy(), value.submittedAt(),
                value.submittedBy(), value.cancelledAt(), value.cancelledBy(), value.cancelReason(), value.note(), requests,
                safetyEvaluation, documentInfoSupport.read(value.documentInfoJson()));
    }

    private void enforceMedicationSafetyGate(MedicationSafetyDecision evaluation, PrescriptionAction action) {
        if ("SHADOW".equalsIgnoreCase(evaluation.mode())) return;
        if (evaluation.decision() == MedicationSafetyDecision.Status.UNAVAILABLE || evaluation.evaluationId() == null) {
            throw conflict("MEDICATION_SAFETY_UNAVAILABLE", "正式合理用药规则暂无法完成评价，请核对缺失资料或联系规则管理员后重试");
        }
        if (evaluation.decision() == MedicationSafetyDecision.Status.BLOCK) {
            String findings = evaluation.findings().stream()
                    .filter(finding -> finding.decision() == MedicationSafetyDecision.Status.BLOCK)
                    .map(MedicationSafetyDecision.Finding::message).distinct()
                    .collect(java.util.stream.Collectors.joining("；"));
            throw conflict("MEDICATION_SAFETY_BLOCKED", "合理用药审查未通过，当前处方不能提交"
                    + (findings.isBlank() ? "" : "：" + findings));
        }
        if (evaluation.decision() == MedicationSafetyDecision.Status.REQUIRE_OVERRIDE
                && action != null && Strings.trimToNull(action.reason()) == null) {
            throw conflict("MEDICATION_SAFETY_OVERRIDE_REASON_REQUIRED", "合理用药审查要求填写继续开立理由");
        }
    }

    private void requireScope(ExecutionContext context, Long tenantId, Long organizationId, Long departmentId) {
        if (context.hasWorkContext() && (!context.canAccessOrganization(organizationId)
                || !context.canAccessDepartment(departmentId))) {
            throw badRequest("PRESCRIPTION_PERFORMER_CONTEXT_INVALID", "处方执行机构或科室不在当前可访问范围内");
        }
        organizationDirectory.requireDepartment(tenantId, organizationId, departmentId);
    }

    private void publish(Prescription value, String type, String summary, Map<String, Object> details) {
        Map<String, Object> payload = new LinkedHashMap<>(details);
        payload.put("prescriptionNo", value.groupNo()); payload.put("summary", summary);
        eventPublisher.publish(value.tenantId(), value.performerOrganizationId(), type, 1,
                "Prescription", value.id(), value.revision(), value.residentId(), Instant.now(), payload);
    }

}
