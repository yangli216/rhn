package com.rhn.platform.printing.application;

import com.rhn.platform.printing.api.FixedOrderSheetLayout;
import com.rhn.platform.printing.api.OrderSheetPrinting;
import com.rhn.platform.printing.api.PrintContent;
import com.rhn.platform.printing.api.PrintDataProvider;
import com.rhn.platform.printing.api.PrintDataRequest;
import com.rhn.platform.printing.api.PrintDataSnapshot;
import com.rhn.platform.printing.api.PrintTaskCodes;
import com.rhn.platform.printing.api.PrintReceipt;
import com.rhn.platform.printing.api.PrintSourceRef;
import com.rhn.platform.printing.api.PrintRequest;
import com.rhn.platform.printing.api.PrintRecordView;
import com.rhn.platform.printing.api.PrintTemplateView;
import com.rhn.platform.printing.api.PrintingService;
import com.rhn.platform.printing.api.StandardPrintCommand;
import com.rhn.platform.printing.domain.PrintDelivery;
import com.rhn.platform.printing.domain.PrintDevice;
import com.rhn.platform.printing.domain.PrintDeviceBinding;
import com.rhn.platform.printing.domain.PrintJob;
import com.rhn.platform.printing.domain.PrintOutput;
import com.rhn.platform.printing.domain.PrintTemplate;
import com.rhn.platform.printing.domain.PrintTemplateVersion;
import com.rhn.platform.printing.infrastructure.PrintDeliveryRepository;
import com.rhn.platform.printing.infrastructure.PrintDeviceBindingRepository;
import com.rhn.platform.printing.infrastructure.PrintDeviceRepository;
import com.rhn.platform.printing.infrastructure.PrintJobRepository;
import com.rhn.platform.printing.infrastructure.PrintImplementationBindingRepository;
import com.rhn.platform.printing.infrastructure.PrintImplementationRepository;
import com.rhn.platform.printing.infrastructure.PrintOutputRepository;
import com.rhn.platform.printing.infrastructure.PrintMediaProfileRepository;
import com.rhn.platform.printing.infrastructure.PrintTemplateRepository;
import com.rhn.platform.printing.infrastructure.PrintTemplateVersionRepository;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import com.rhn.shared.text.Strings;
import com.rhn.platform.idempotency.IdempotencyService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.forbidden;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class PrintingApplicationService implements PrintingService, OrderSheetPrinting {
    private static final Set<String> PURPOSES = Set.of("CLINICAL_USE", "PATIENT_COPY", "ARCHIVE_COPY");
    private final PrintTemplateRepository templateRepository;
    private final PrintMediaProfileRepository mediaProfiles;
    private final PrintTemplateVersionRepository versionRepository;
    private final PrintOutputRepository outputRepository;
    private final PrintJobRepository jobRepository;
    private final PrintDeliveryRepository deliveryRepository;
    private final PrintDeviceBindingRepository bindingRepository;
    private final PrintDeviceRepository deviceRepository;
    private final ClinicalPdfRenderer renderer;
    private final OrderSheetPrintScope orderSheetScope;
    private final PrintOutputAccess outputAccess;
    private final JsonCodec jsonCodec;
    private final ExecutionContextProvider contextProvider;
    private final PrintTaskResolutionService taskResolutionService;
    private final PrintImplementationRepository implementationRepository;
    private final PrintImplementationBindingRepository implementationBindingRepository;
    private final IdempotencyService idempotencyService;
    private final Map<String, PrintDataProvider> dataProviders;
    private final com.rhn.platform.identityaccess.api.IdentityAccessDirectory identities;
    private final com.rhn.platform.organization.api.OrganizationDirectory organizations;

    public PrintingApplicationService(PrintTemplateRepository templateRepository,
                                      PrintTemplateVersionRepository versionRepository,
                                      PrintOutputRepository outputRepository,
                                      PrintJobRepository jobRepository,
                                      PrintDeliveryRepository deliveryRepository,
                                      PrintDeviceBindingRepository bindingRepository,
                                      PrintDeviceRepository deviceRepository,
                                      ClinicalPdfRenderer renderer, OrderSheetPrintScope orderSheetScope, JsonCodec jsonCodec,
                                      ExecutionContextProvider contextProvider,
                                      PrintTaskResolutionService taskResolutionService,
                                      PrintImplementationRepository implementationRepository,
                                      PrintImplementationBindingRepository implementationBindingRepository,
                                      IdempotencyService idempotencyService,
                                      List<PrintDataProvider> dataProviders, PrintOutputAccess outputAccess,
                                      PrintMediaProfileRepository mediaProfiles,
                                      com.rhn.platform.identityaccess.api.IdentityAccessDirectory identities,
                                      com.rhn.platform.organization.api.OrganizationDirectory organizations) {
        this.identities = identities; this.organizations = organizations;
        this.outputAccess = outputAccess;
        this.mediaProfiles = mediaProfiles;
        this.templateRepository = templateRepository; this.versionRepository = versionRepository;
        this.outputRepository = outputRepository; this.jobRepository = jobRepository;
        this.deliveryRepository = deliveryRepository; this.bindingRepository = bindingRepository;
        this.deviceRepository = deviceRepository; this.renderer = renderer; this.orderSheetScope = orderSheetScope;
        this.jsonCodec = jsonCodec; this.contextProvider = contextProvider;
        this.taskResolutionService = taskResolutionService;
        this.implementationRepository = implementationRepository;
        this.implementationBindingRepository = implementationBindingRepository;
        this.idempotencyService = idempotencyService;
        this.dataProviders = dataProviders.stream().collect(Collectors.toUnmodifiableMap(
                PrintDataProvider::providerCode, Function.identity()));
    }

    @Override
    @Transactional
    public PrintReceipt submitOrReprint(StandardPrintCommand command, long sourceVersion, String repeatReason) {
        validate(command);
        var reservation = idempotencyService.reserve("STANDARD_PRINT_OR_REPRINT", command.idempotencyKey(),
                jsonCodec.write(Map.of("taskCode", command.taskCode(), "sourceType", command.source().sourceType(),
                        "sourceId", command.source().sourceId(), "purpose", command.purpose(), "copies", command.copies(),
                        "selection", new java.util.TreeMap<>(command.source().selection()))));
        if (reservation.replay()) return jsonCodec.read(reservation.responseJson(), PrintReceipt.class);
        var context = requireContext();
        String templateId = command.source().selection().get("templateVersionId");
        var resolved = taskResolutionService.resolve(command.taskCode(), command.purpose(), context);
        if (!resolved.version().id().toString().equals(templateId)) {
            throw com.rhn.shared.api.BusinessErrors.conflict("PRINT_TEMPLATE_SELECTION_CHANGED", "打印模板已变化，请重新预览");
        }
        var existing = outputRepository.findFirstByTenantIdAndOrganizationIdAndDepartmentIdAndSourceTypeAndSourceIdAndSourceVersionAndTaskCodeAndTemplateVersionIdOrderByGeneratedAtDesc(
                context.tenantId(), context.organizationId(), context.departmentId(), command.source().sourceType(),
                command.source().sourceId(), sourceVersion, command.taskCode(), Long.valueOf(templateId));
        PrintReceipt receipt;
        if (existing.isPresent()) {
            var output = existing.get();
            var original = jobRepository.findByTenantIdAndOutputIdOrderByRequestedAtDesc(context.tenantId(), output.id())
                    .stream().filter(job -> "ORIGINAL".equals(job.requestType())).findFirst()
                    .orElseThrow(() -> notFound("PRINT_JOB_NOT_FOUND", "原始打印任务不存在"));
            receipt = reprint(original.id(), command.copies(), repeatReason, null);
        } else {
            receipt = submit(new StandardPrintCommand(command.taskCode(), command.source(), command.purpose(),
                    command.copies(), null));
        }
        idempotencyService.complete("STANDARD_PRINT_OR_REPRINT", command.idempotencyKey(), "PRINT_JOB", receipt.jobId(), 201,
                jsonCodec.write(receipt));
        return receipt;
    }

    @Override
    @Transactional
    public PrintReceipt submit(StandardPrintCommand command) {
        ExecutionContext context = requireContext();
        validate(command);
        PrintTaskResolutionService.ResolvedPrintTask resolved = taskResolutionService
                .resolve(command.taskCode(), command.purpose(), context);
        String expectedTemplate = command.source().selection().get("templateVersionId");
        if (expectedTemplate != null && !resolved.version().id().toString().equals(expectedTemplate)) {
            throw com.rhn.shared.api.BusinessErrors.conflict("PRINT_TEMPLATE_SELECTION_CHANGED", "打印模板已变化，请重新预览");
        }
        PrintDataProvider provider = dataProviders.get(resolved.task().dataProviderCode());
        if (provider == null) throw notFound("PRINT_DATA_PROVIDER_NOT_FOUND", "标准打印任务的数据提供器未注册");
        PrintDataSnapshot data = provider.load(new PrintDataRequest(resolved.task().taskCode(), command.source()));
        validateData(resolved, command, data);
        requireScope(context, data.organizationId(), data.departmentId());

        String key = Strings.trimToNull(command.idempotencyKey());
        String operation = "STANDARD_PRINT:" + resolved.task().taskCode();
        if (key != null) {
            Map<String, Object> arguments = Map.of("taskCode", resolved.task().taskCode(),
                    "sourceType", command.source().sourceType(), "sourceId", command.source().sourceId(),
                    "purpose", command.purpose(), "copies", command.copies());
            if (!command.source().selection().isEmpty()) {
                arguments = new LinkedHashMap<>(arguments);
                arguments.put("selection", new java.util.TreeMap<>(command.source().selection()));
            }
            var reservation = idempotencyService.reserve(operation, key, jsonCodec.write(arguments));
            if (reservation.replay()) return jsonCodec.read(reservation.responseJson(), PrintReceipt.class);
        }

        PrintReceipt receipt = generateResolved(context, resolved, data, command.purpose(), command.copies());
        if (key != null) idempotencyService.complete(operation, key, "PRINT_JOB", receipt.jobId(), 201,
                jsonCodec.write(receipt));
        return receipt;
    }

    @Override
    @Transactional
    public PrintReceipt generate(PrintRequest request) {
        ExecutionContext context = requireContext();
        validate(request);
        requireScope(context, request.organizationId(), request.departmentId());
        PrintTaskResolutionService.ResolvedPrintTask resolved = taskResolutionService
                .resolve(taskCodeForDocumentType(request.documentType()), request.purpose(), context);
        PrintDataSnapshot data = new PrintDataSnapshot(request.sourceType(), request.sourceId(), request.sourceVersion(),
                request.residentId(), request.encounterId(), request.organizationId(), request.departmentId(),
                request.suggestedFileName(), request.snapshot());
        return generateResolved(context, resolved, data, request.purpose(), request.copies());
    }

    @Override
    @Transactional(readOnly = true)
    public OrderSheetPrinting.Version selectOrderSheetVersion(String taskCode, String purpose) {
        requireOrderSheetTask(taskCode);
        var selected = taskResolutionService.resolve(taskCode, purpose, requireContext());
        var version = selected.version();
        if (!ConfigurablePdfRenderer.CANVAS_V2_SCHEMA.equals(version.layoutSchema())) {
            throw badRequest("PRINT_ORDER_SHEET_TEMPLATE_INVALID", "医嘱单须使用固定表格模板");
        }
        return new OrderSheetPrinting.Version(taskCode, version.id(), version.versionNo(), selected.binding().id(),
                selected.implementation().id(), version.configJson());
    }

    @Override
    @Transactional
    public PrintReceipt generateOrderSheetPage(OrderSheetPrinting.Version selected, PrintDataSnapshot data,
                                               String purpose, FixedOrderSheetLayout.Slice slice,
                                               Long originalJobId, String reprintReason) {
        requireOrderSheetTask(selected.taskCode());
        ExecutionContext context = requireContext();
        orderSheetScope.require(context, data.organizationId(), data.departmentId());
        var resolved = taskResolutionService.frozen(selected.taskCode(), selected.templateVersionId(),
                selected.bindingId(), selected.implementationId(), purpose);
        byte[] pdf = renderer.renderOrderSheetPage(resolved.version().configJson(), data.payload(), slice);
        return storeGenerated(context, resolved, data, purpose, 1, data.payload(), pdf, originalJobId, reprintReason);
    }

    @Override
    @Transactional(readOnly = true)
    public PrintReceipt orderSheetReceipt(Long jobId) {
        ExecutionContext context = requireContext();
        PrintJob job = jobRepository.findByIdAndTenantId(jobId, context.tenantId())
                .orElseThrow(() -> notFound("PRINT_JOB_NOT_FOUND", "打印任务不存在"));
        PrintOutput output = outputRepository.findByIdAndTenantId(job.outputId(), context.tenantId())
                .orElseThrow(() -> notFound("PRINT_OUTPUT_NOT_FOUND", "打印文件不存在"));
        requireOrderSheetTask(output.taskCode());
        requireOutputScope(context, output);
        PrintTemplate template = templateRepository.findById(output.templateId()).orElseThrow();
        PrintTemplateVersion version = versionRepository.findById(output.templateVersionId()).orElseThrow();
        var implementation = implementationRepository.findById(output.implementationId()).orElseThrow();
        var delivery = deliveryRepository.findByTenantIdAndJobId(context.tenantId(), job.id()).orElseThrow();
        return receipt(job, output, template, version, delivery, implementation.implementationCode(), "FROZEN");
    }

    private void requireOrderSheetTask(String taskCode) {
        if (!PrintTaskCodes.INPATIENT_LONG_TERM_ORDER_SHEET.equals(taskCode)
                && !PrintTaskCodes.INPATIENT_TEMPORARY_ORDER_SHEET.equals(taskCode)) {
            throw badRequest("PRINT_ORDER_SHEET_TASK_INVALID", "打印任务不是住院医嘱单");
        }
    }

    private PrintReceipt generateResolved(ExecutionContext context, PrintTaskResolutionService.ResolvedPrintTask resolved,
                                          PrintDataSnapshot data, String purpose, int copies) {
        PrintTemplate template = resolved.template();
        PrintTemplateVersion version = resolved.version();
        Map<String, Object> snapshot = new LinkedHashMap<>(data.payload());
        snapshot.put("sourceType", data.sourceType()); snapshot.put("sourceId", data.sourceId());
        snapshot.put("sourceVersion", data.sourceVersion()); snapshot.put("purposeText", purposeText(purpose));
        snapshot.put("printTaskCode", resolved.task().taskCode());
        snapshot.put("payloadSchema", resolved.task().payloadSchema());
        addSignerName(snapshot, "signedBy", context.tenantId());
        addSignerName(snapshot, "authoredBy", context.tenantId());
        byte[] pdf = outputAccess.requiresUnclippedOutput(data.sourceType())
                ? renderer.renderWithoutClipping(version.layoutSchema(), version.configJson(), snapshot)
                : renderer.render(template.documentType(), version.layoutSchema(), version.configJson(), snapshot);
        return storeGenerated(context, resolved, data, purpose, copies, snapshot, pdf, null, null);
    }

    private PrintReceipt storeGenerated(ExecutionContext context, PrintTaskResolutionService.ResolvedPrintTask resolved,
                                        PrintDataSnapshot data, String purpose, int copies, Map<String, Object> snapshot,
                                        byte[] pdf, Long originalJobId, String reprintReason) {
        PrintTemplate template = resolved.template();
        PrintTemplateVersion version = resolved.version();
        String digest = sha256(pdf);
        PrintOutput output = outputRepository.save(new PrintOutput(context.tenantId(), template, version,
                resolved.task(), resolved.implementation(), resolved.binding(), data.sourceType(), data.sourceId(),
                data.sourceVersion(), template.documentType(), data.residentId(), data.encounterId(),
                data.organizationId(), data.departmentId(), purpose, jsonCodec.write(snapshot),
                safeFileName(data.suggestedFileName()), pdf,
                "SHA-256", digest, context.subjectId()));
        PrintJob job = new PrintJob(context.tenantId(), output.id(), originalJobId,
                originalJobId == null ? "ORIGINAL" : "REPRINT", copies, context.subjectId(), context.correlationId());
        job.recordReprintReason(reprintReason);
        jobRepository.save(job);
        PrintDelivery delivery = createDelivery(context, template.documentType(), version.mediaProfileId(), job.id(),
                "INPATIENT_ORDER_SHEET".equals(data.sourceType()));
        return receipt(job, output, template, version, delivery, resolved.implementation().implementationCode(),
                resolved.binding().scopeType());
    }

    private void addSignerName(Map<String, Object> snapshot, String field, Long tenantId) {
        if (snapshot.get(field + "Name") != null || snapshot.get(field) == null) return;
        String id = snapshot.get(field).toString();
        if (!id.matches("\\d+")) return;
        try {
            var account = identities.requireAccount(tenantId, Long.valueOf(id));
            if (account.practitionerId() != null) snapshot.put(field + "Name",
                    organizations.requireStaff(tenantId, account.practitionerId()).practitioner().fullName());
        } catch (com.rhn.shared.api.BusinessException exception) {
            // Historical accounts may be unavailable; leave a signature line instead of printing an internal ID.
            if (exception.status() != org.springframework.http.HttpStatus.NOT_FOUND) throw exception;
        }
    }

    @Override
    @Transactional
    public PrintReceipt reprint(Long jobId, int copies) {
        return reprint(jobId, copies, null, null);
    }

    @Override
    @Transactional
    public PrintReceipt reprint(Long jobId, int copies, String reason, String idempotencyKey) {
        ExecutionContext context = requireContext(); requireCopies(copies);
        PrintJob original = jobRepository.findByIdAndTenantId(jobId, context.tenantId())
                .orElseThrow(() -> notFound("PRINT_JOB_NOT_FOUND", "未找到打印任务"));
        PrintOutput output = requireOutput(original.outputId(), context);
        if ("INPATIENT_ORDER_SHEET".equals(output.sourceType())) {
            throw badRequest("PRINT_ORDER_SHEET_REPRINT_IN_WORKSPACE", "请在住院医嘱单原页登记整页重打");
        }
        outputAccess.requireReprint(output);
        String explanation = Strings.trimToNull(reason);
        if (PrintTaskCodes.SPECIMEN_LABEL.equals(output.taskCode()) && explanation == null)
            throw badRequest("PRINT_REPRINT_REASON_REQUIRED", "标本标签补打必须填写原因");
        if ("DiagnosticReport".equals(output.sourceType()) || "DiagnosticSpecimen".equals(output.sourceType()))
            dataProviders.get("DIAGNOSTICS").load(new PrintDataRequest(output.taskCode(),
                    new com.rhn.platform.printing.api.PrintSourceRef(output.sourceType(), output.sourceId(), output.encounterId())));
        String key = Strings.trimToNull(idempotencyKey);
        if (key != null) {
            Map<String, Object> content = new LinkedHashMap<>();
            content.put("jobId", jobId); content.put("copies", copies); content.put("reason", explanation);
            var reservation = idempotencyService.reserve("STANDARD_REPRINT", key, jsonCodec.write(content));
            if (reservation.replay()) return jsonCodec.read(reservation.responseJson(), PrintReceipt.class);
        }
        PrintJob root = original.originalJobId() == null ? original
                : jobRepository.findByIdAndTenantId(original.originalJobId(), context.tenantId()).orElse(original);
        PrintJob job = jobRepository.save(new PrintJob(context.tenantId(), output.id(), root.id(), "REPRINT",
                copies, context.subjectId(), context.correlationId()));
        job.recordReprintReason(explanation);
        PrintTemplate template = templateRepository.findById(output.templateId()).orElseThrow();
        PrintTemplateVersion version = versionRepository.findById(output.templateVersionId()).orElseThrow();
        PrintDelivery delivery = createDelivery(context, output.documentType(), version.mediaProfileId(), job.id());
        var receipt = receipt(job, output, template, version, delivery, implementationCode(output), implementationScope(output));
        if (key != null) idempotencyService.complete("STANDARD_REPRINT", key, "PRINT_JOB", job.id(), 201, jsonCodec.write(receipt));
        return receipt;
    }

    @Override
    @Transactional(readOnly = true)
    public PrintContent output(Long outputId) {
        PrintOutput output = requireOutput(outputId, requireContext());
        byte[] content = output.content();
        if (!output.contentDigest().equals(sha256(content))) {
            throw forbidden("PRINT_OUTPUT_INTEGRITY_FAILED", "打印输出完整性校验失败，禁止下载");
        }
        return new PrintContent(output.fileName(), output.mediaType(), content);
    }

    @Override
    @Transactional(readOnly = true)
    public List<PrintRecordView> recordsByEncounter(Long encounterId) {
        ExecutionContext context = requireContext();
        if (encounterId == null) throw badRequest("PRINT_ENCOUNTER_REQUIRED", "就诊标识不能为空");
        return outputRepository.findByTenantIdAndEncounterIdOrderByGeneratedAtDesc(context.tenantId(), encounterId)
                .stream().map(output -> record(output, context)).toList();
    }

    @Override
    @Transactional(readOnly = true)
    public List<PrintRecordView> recordsBySource(Long encounterId, String sourceType, Long sourceId) {
        ExecutionContext context = requireContext();
        if (encounterId == null || sourceId == null || Strings.trimToNull(sourceType) == null)
            throw badRequest("PRINT_SOURCE_REQUIRED", "查询打印记录需要完整业务来源");
        return outputRepository.findByTenantIdAndEncounterIdOrderByGeneratedAtDesc(context.tenantId(), encounterId)
                .stream().filter(output -> sourceId.equals(output.sourceId()) && sourceType.equals(output.sourceType()))
                .filter(output -> context.canAccessOrganization(output.organizationId()) && context.canAccessDepartment(output.departmentId()))
                .map(output -> record(output, context)).toList();
    }

    @Override
    @Transactional(readOnly = true)
    public PrintSelectionTemplate selectionTemplate(String taskCode, String purpose) {
        var resolved = taskResolutionService.resolve(taskCode, purpose, requireContext());
        var mediaId = resolved.version().mediaProfileId();
        String mediaName = mediaId == null ? null : mediaProfiles.findById(mediaId)
                .map(media -> media.mediaName()).orElse(null);
        return new PrintSelectionTemplate(resolved.version().id().toString(), resolved.template().templateName(), mediaName);
    }

    @Override
    @Transactional(readOnly = true)
    public List<PrintRecordView> recordsBySource(PrintSourceRef source) {
        var context = requireContext();
        return outputRepository.findTop30ByTenantIdAndOrganizationIdAndDepartmentIdAndSourceTypeAndSourceIdOrderByGeneratedAtDesc(
                        context.tenantId(), context.organizationId(), context.departmentId(), source.sourceType(), source.sourceId())
                .stream().filter(output -> java.util.Objects.equals(source.encounterId(), output.encounterId()))
                .map(output -> record(output, context)).toList();
    }

    @Override
    @Transactional(readOnly = true)
    public List<PrintTemplateView> visibleTemplates() {
        ExecutionContext context = requireContext();
        Map<String, PrintTemplate> visible = new LinkedHashMap<>();
        templateRepository.findByTenantIdIsNullAndStatusOrderByDocumentType("ACTIVE")
                .forEach(value -> visible.put(value.documentType(), value));
        templateRepository.findByTenantIdAndStatusOrderByDocumentType(context.tenantId(), "ACTIVE")
                .forEach(value -> visible.put(value.documentType(), value));
        List<PrintTemplateView> result = new ArrayList<>();
        visible.values().forEach(template -> {
            PrintTemplateVersion version = versionRepository.findByTemplateIdAndVersionNo(template.id(), template.currentVersion())
                    .orElseThrow(() -> notFound("PRINT_TEMPLATE_VERSION_NOT_FOUND", "打印模板当前版本不存在"));
            result.add(new PrintTemplateView(template.id(), template.templateCode(), template.templateName(),
                    template.documentType(), template.tenantId() == null ? "PLATFORM" : "TENANT",
                    template.currentVersion(), version.layoutSchema()));
        });
        return List.copyOf(result);
    }

    private PrintOutput requireOutput(Long outputId, ExecutionContext context) {
        PrintOutput output = outputRepository.findByIdAndTenantId(outputId, context.tenantId())
                .orElseThrow(() -> notFound("PRINT_OUTPUT_NOT_FOUND", "未找到打印输出"));
        requireOutputScope(context, output);
        return output;
    }

    private void validate(PrintRequest request) {
        if (request.sourceType() == null || request.sourceType().isBlank() || request.sourceId() == null
                || request.sourceVersion() < 0 || request.documentType() == null || request.documentType().isBlank()) {
            throw badRequest("PRINT_SOURCE_INVALID", "打印来源、版本和文档类型不能为空");
        }
        if (!PURPOSES.contains(request.purpose())) throw badRequest("PRINT_PURPOSE_INVALID", "打印用途不受支持");
        requireCopies(request.copies());
    }

    private void validate(StandardPrintCommand command) {
        if (command == null || command.source() == null || command.source().sourceType() == null
                || command.source().sourceType().isBlank() || command.source().sourceId() == null) {
            throw badRequest("PRINT_SOURCE_INVALID", "标准打印任务的来源类型和来源标识不能为空");
        }
        requireCopies(command.copies());
        String key = Strings.trimToNull(command.idempotencyKey());
        if (key != null && key.length() > 128) throw badRequest("PRINT_IDEMPOTENCY_KEY_INVALID", "打印幂等键不能超过 128 个字符");
    }

    private void validateData(PrintTaskResolutionService.ResolvedPrintTask resolved, StandardPrintCommand command,
                              PrintDataSnapshot data) {
        if (data == null || data.sourceId() == null || data.organizationId() == null || data.departmentId() == null
                || data.sourceVersion() < 0) throw badRequest("PRINT_DATA_INVALID", "打印数据提供器返回的数据不完整");
        if (!resolved.task().sourceType().equals(data.sourceType())
                || !data.sourceType().equals(command.source().sourceType())
                || !data.sourceId().equals(command.source().sourceId())) {
            throw badRequest("PRINT_SOURCE_CONTRACT_MISMATCH", "业务来源与标准打印任务的数据契约不匹配");
        }
    }

    private void requireCopies(int copies) {
        if (copies < 1 || copies > 10) throw badRequest("PRINT_COPIES_INVALID", "打印份数必须在 1 到 10 之间");
    }

    private ExecutionContext requireContext() {
        ExecutionContext context = contextProvider.requireCurrent();
        if (context.subjectId() == null || !context.hasWorkContext()) {
            throw forbidden("PRINT_WORK_CONTEXT_REQUIRED", "打印正式业务文件前必须选择工作机构和科室");
        }
        return context;
    }

    private void requireOutputScope(ExecutionContext context, PrintOutput output) {
        outputAccess.require(context, output);
    }

    private void requireScope(ExecutionContext context, Long organizationId, Long departmentId) {
        if (organizationId == null || departmentId == null || !context.canAccessOrganization(organizationId)
                || !context.canAccessDepartment(departmentId)) {
            throw forbidden("PRINT_SOURCE_FORBIDDEN", "无权打印当前工作上下文之外的业务文件");
        }
    }

    private PrintReceipt receipt(PrintJob job, PrintOutput output, PrintTemplate template, PrintTemplateVersion version,
                                 PrintDelivery delivery, String implementationCode, String implementationScope) {
        PrintDevice device = delivery.deviceId() == null ? null : deviceRepository.findById(delivery.deviceId()).orElse(null);
        PrintReceipt.DeliveryReceipt deliveryReceipt = new PrintReceipt.DeliveryReceipt(delivery.id(), delivery.revision(),
                delivery.deviceId(), device == null ? "浏览器 PDF" : device.deviceName(), delivery.channel(),
                delivery.status().name(), delivery.attemptCount());
        return new PrintReceipt(job.id(), output.id(), job.originalJobId(), job.requestType(), job.status(), job.copies(),
                output.taskCode(), implementationCode, implementationScope, output.payloadSchema(), output.documentType(),
                template.templateCode(), version.versionNo(), output.fileName(),
                output.contentDigestAlgorithm(), output.contentDigest(), job.requestedAt(),
                "/api/platform/printing/outputs/" + output.id() + "/content", deliveryReceipt);
    }

    private PrintDelivery createDelivery(ExecutionContext context, String documentType, Long mediaProfileId, Long jobId) {
        return createDelivery(context, documentType, mediaProfileId, jobId, false);
    }

    private PrintDelivery createDelivery(ExecutionContext context, String documentType, Long mediaProfileId, Long jobId,
                                         boolean explicitDispatch) {
        PrintDevice device = mediaProfileId == null ? null : bindingRepository
                .findFirstByTenantIdAndOrganizationIdAndDepartmentIdAndDocumentTypeAndMediaProfileIdAndStatusOrderByDefaultDeviceDesc(
                        context.tenantId(), context.organizationId(), context.departmentId(), documentType,
                        mediaProfileId, "ACTIVE")
                .map(PrintDeviceBinding::deviceId)
                .flatMap(deviceRepository::findById)
                .filter(value -> "ACTIVE".equals(value.status()))
                .filter(value -> inScope(value, context))
                .filter(value -> !explicitDispatch || !"LOCAL_BRIDGE".equals(value.channel()))
                .orElse(null);
        PrintDelivery delivery = new PrintDelivery(context.tenantId(), null, jobId,
                device == null ? null : device.id(), device == null ? "BROWSER_PDF" : device.channel());
        if (device != null && ("LOCAL_BRIDGE".equals(device.channel())
                || DesktopPrintDeliveryService.CHANNEL.equals(device.channel()))) delivery.queue(0);
        else delivery.sent(0);
        return deliveryRepository.save(delivery);
    }

    private boolean inScope(PrintDevice device, ExecutionContext context) {
        return (device.organizationId() == null || context.canAccessOrganization(device.organizationId()))
                && (device.departmentId() == null || context.canAccessDepartment(device.departmentId()));
    }

    private PrintRecordView record(PrintOutput output, ExecutionContext context) {
        requireOutputScope(context, output);
        PrintTemplate template = templateRepository.findById(output.templateId())
                .orElseThrow(() -> notFound("PRINT_TEMPLATE_NOT_FOUND", "打印记录关联的模板不存在"));
        PrintTemplateVersion version = versionRepository.findById(output.templateVersionId())
                .orElseThrow(() -> notFound("PRINT_TEMPLATE_VERSION_NOT_FOUND", "打印记录关联的模板版本不存在"));
        List<PrintRecordView.JobView> jobs = jobRepository
                .findByTenantIdAndOutputIdOrderByRequestedAtDesc(context.tenantId(), output.id()).stream()
                .map(job -> new PrintRecordView.JobView(job.id(), job.originalJobId(), job.requestType(),
                        job.status(), job.copies(), job.requestedAt(), job.requestedBy(), job.reprintReason()))
                .toList();
        return new PrintRecordView(output.id(), output.sourceType(), output.sourceId(), output.sourceVersion(),
                output.taskCode(), output.implementationId(), output.implementationBindingId(), output.payloadSchema(),
                output.documentType(), output.residentId(), output.encounterId(), output.organizationId(),
                output.departmentId(), output.purpose(), output.fileName(), output.mediaType(),
                output.contentDigestAlgorithm(), output.contentDigest(), output.generatedAt(), output.generatedBy(),
                template.templateCode(), template.templateName(), version.versionNo(),
                "/api/platform/printing/outputs/" + output.id() + "/content", jobs);
    }

    private String safeFileName(String value) {
        String normalized = value == null || value.isBlank() ? "rhn-print.pdf" : value.trim();
        normalized = normalized.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "-");
        if (!normalized.toLowerCase(Locale.ROOT).endsWith(".pdf")) normalized += ".pdf";
        return normalized.length() > 300 ? normalized.substring(0, 296) + ".pdf" : normalized;
    }

    private String sha256(byte[] value) {
        try { return HexFormat.of().withUpperCase().formatHex(MessageDigest.getInstance("SHA-256").digest(value)); }
        catch (Exception exception) { throw new IllegalStateException("SHA-256 is unavailable", exception); }
    }

    private String purposeText(String purpose) { return switch (purpose) {
        case "CLINICAL_USE" -> "临床使用"; case "ARCHIVE_COPY" -> "归档副本"; default -> "患者副本";
    }; }

    private String taskCodeForDocumentType(String documentType) {
        return switch (documentType) {
            case "OUTPATIENT_NOTE" -> "OP.MEDICAL_RECORD.PRINT";
            case "OUTPATIENT_PRESCRIPTION" -> "OP.PRESCRIPTION.WESTERN.PRINT";
            case "LABORATORY_APPLICATION" -> "OP.APPLICATION.LAB.PRINT";
            case "EXAMINATION_APPLICATION" -> "OP.APPLICATION.EXAM.PRINT";
            case "TREATMENT_APPLICATION" -> "OP.APPLICATION.TREATMENT.PRINT";
            case "ORAL_MEDICATION_CARD" -> "TREATMENT.ORAL_MEDICATION_CARD.PRINT";
            case "INFUSION_LABEL" -> "TREATMENT.INFUSION_LABEL.PRINT";
            case "INFUSION_PATROL_CARD" -> "TREATMENT.INFUSION_PATROL_CARD.PRINT";
            case "OUTPATIENT_REGISTRATION_TICKET" -> "OP.REGISTRATION.TICKET.PRINT";
            default -> throw notFound("PRINT_TASK_NOT_FOUND", "当前文档类型没有标准打印任务");
        };
    }

    private String implementationCode(PrintOutput output) {
        if (output.implementationId() == null) return null;
        return implementationRepository.findById(output.implementationId())
                .map(value -> value.implementationCode()).orElse("#" + output.implementationId());
    }

    private String implementationScope(PrintOutput output) {
        if (output.implementationBindingId() == null) return null;
        return implementationBindingRepository.findById(output.implementationBindingId())
                .map(value -> value.scopeType()).orElse("FROZEN");
    }
}
