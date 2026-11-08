package com.rhn.diagnostics.application;

import com.rhn.diagnostics.api.DiagnosticReportResponse;
import com.rhn.diagnostics.api.DiagnosticImageView;
import com.rhn.diagnostics.api.DiagnosticReportDirectory;
import com.rhn.diagnostics.domain.DiagnosticReport;
import com.rhn.diagnostics.domain.DiagnosticReportResult;
import com.rhn.diagnostics.domain.Observation;
import com.rhn.diagnostics.infrastructure.DiagnosticReportRepository;
import com.rhn.diagnostics.infrastructure.DiagnosticReportResultRepository;
import com.rhn.diagnostics.infrastructure.ObservationRepository;
import com.rhn.healthcore.api.EncounterCareSettingDirectory;
import com.rhn.outpatient.api.EncounterDirectory.EncounterSnapshot;
import com.rhn.outpatient.api.ServiceRequestDirectory;
import com.rhn.outpatient.api.ServiceRequestDirectory.ServiceRequestSnapshot;
import com.rhn.platform.eventing.api.DomainEventPublisher;
import com.rhn.platform.integration.api.ExternalMessageService;
import com.rhn.platform.integration.api.ExternalMessageService.ExternalMessageReceipt;
import com.rhn.shared.time.BusinessTime;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import com.rhn.shared.text.Strings;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.forbidden;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class DiagnosticExchangeService implements DiagnosticReportDirectory {
    private static final Set<String> DIAGNOSTIC_TYPES = Set.of("LABORATORY", "EXAMINATION");
    private static final Set<String> REPORT_STATUSES = Set.of("PRELIMINARY", "FINAL", "CORRECTED", "CANCELLED");
    private static final Set<String> VALUE_TYPES = Set.of("STRING", "NUMBER", "BOOLEAN", "CODE", "DATETIME");

    private final ServiceRequestDirectory requestDirectory;
    private final EncounterCareSettingDirectory encounterCareSettings;
    private final ExternalMessageService messageService;
    private final DiagnosticReportRepository reportRepository;
    private final ObservationRepository observationRepository;
    private final DiagnosticReportResultRepository resultRepository;
    private final CriticalValueAlertService criticalValueAlerts;
    private final DiagnosticExecutionService execution;
    private final DomainEventPublisher eventPublisher;
    private final ExecutionContextProvider contextProvider;
    private final JsonCodec jsonCodec;
    private final DiagnosticInboundPolicy inboundPolicy;
    private final DiagnosticImageService images;
    private final DiagnosticReportAccess reportAccess;

    public DiagnosticExchangeService(ServiceRequestDirectory requestDirectory,
                                     EncounterCareSettingDirectory encounterCareSettings,
                                     ExternalMessageService messageService,
                                     DiagnosticReportRepository reportRepository,
                                     ObservationRepository observationRepository,
                                     DiagnosticReportResultRepository resultRepository,
                                     CriticalValueAlertService criticalValueAlerts,
                                     DiagnosticExecutionService execution,
                                     DomainEventPublisher eventPublisher,
                                     ExecutionContextProvider contextProvider, JsonCodec jsonCodec, DiagnosticInboundPolicy inboundPolicy,
                                     DiagnosticImageService images, DiagnosticReportAccess reportAccess) {
        this.requestDirectory = requestDirectory;
        this.images = images;
        this.reportAccess = reportAccess;
        this.encounterCareSettings = encounterCareSettings;
        this.messageService = messageService; this.reportRepository = reportRepository;
        this.observationRepository = observationRepository; this.resultRepository = resultRepository;
        this.criticalValueAlerts = criticalValueAlerts;
        this.execution = execution;
        this.eventPublisher = eventPublisher; this.contextProvider = contextProvider; this.jsonCodec = jsonCodec;
        this.inboundPolicy = inboundPolicy;
    }

    @Transactional
    public ExternalMessageReceipt dispatch(Long requestId, String endpointCode) {
        var request = requestDirectory.requireForDiagnosticExchange(requestId);
        requireDiagnosticType(request.serviceType());
        inboundPolicy.requireTrusted(contextProvider.requireCurrent(), request.performerOrganizationId(), request.serviceType(), endpointCode);
        execution.requireExchangeAllowed(requestId);
        if (!"ACTIVE".equals(request.status())) {
            throw conflict("DIAGNOSTIC_REQUEST_NOT_ACTIVE", "只有生效中的检查检验申请可以进入外部交换队列");
        }
        Map<String, Object> payload = requestPayload(request);
        ExternalMessageReceipt receipt = messageService.enqueueOutbound(new ExternalMessageService.OutboundMessage(
                cleanRequired(endpointCode, "INTEGRATION_ENDPOINT_REQUIRED", "接口端点编码不能为空"),
                "DIAGNOSTIC_REQUEST", request.requestNo() + "-R" + request.revision(),
                contextProvider.requireCurrent().correlationId(), request.performerOrganizationId(),
                request.performerDepartmentId(), payload, "ServiceRequest", request.id(), request.revision()));
        if (!receipt.duplicate()) publishRequestExchange(request, receipt);
        return receipt;
    }

    @Transactional
    public AcknowledgementReceipt acknowledge(AcknowledgementCommand input) {
        var request = requestDirectory.requireForDiagnosticExchange(input.requestNo());
        requireDiagnosticType(request.serviceType());
        inboundPolicy.requireTrusted(contextProvider.requireCurrent(),request.performerOrganizationId(),request.serviceType(),input.endpointCode());
        ExternalMessageReceipt inbound = messageService.receiveInbound(new ExternalMessageService.InboundMessage(
                input.endpointCode(), "DIAGNOSTIC_REQUEST_ACK", input.businessMessageId(), input.correlationId(),
                request.performerOrganizationId(), request.performerDepartmentId(), input));
        ExternalMessageReceipt outbound = messageService.acknowledgeOutbound(input.endpointCode(),
                input.outboundBusinessMessageId(), input.accepted(), input.errorCode(), input.errorMessage());
        if (!request.id().equals(outbound.relatedResourceId())) {
            throw conflict("DIAGNOSTIC_ACK_REQUEST_MISMATCH", "回执引用的外发消息不属于当前申请");
        }
        if (inbound.duplicate() && inbound.relatedResourceId() != null) return new AcknowledgementReceipt(inbound,outbound);
        inbound = messageService.markProcessed(inbound.id(), "ServiceRequest", request.id(), request.revision());
        publish(request, input.accepted() ? "DIAGNOSTIC_REQUEST_ACKNOWLEDGED" : "DIAGNOSTIC_REQUEST_REJECTED",
                input.accepted() ? "检查检验申请已被外部系统接收" : "检查检验申请被外部系统拒绝",
                Map.of("endpointCode", input.endpointCode(), "messageId", inbound.id(),
                        "externalRequestId", nullToEmpty(input.externalRequestId())));
        return new AcknowledgementReceipt(inbound, outbound);
    }

    @Transactional(readOnly = true)
    public List<ExternalMessageReceipt> outbound(String endpointCode, String status) {
        inboundPolicy.requireEndpointAccess(contextProvider.requireCurrent(), endpointCode);
        return messageService.listOutbound(endpointCode, status).stream().filter(message ->
                "DIAGNOSTIC_REQUEST".equals(message.messageType()) && "ServiceRequest".equals(message.relatedResourceType()))
                .peek(this::requireDiagnosticMessage).toList();
    }

    @Transactional
    public ExternalMessageReceipt delivery(Long messageId, boolean delivered, String errorCode, String errorMessage) {
        var message = messageService.requireMessage(messageId);
        requireDiagnosticMessage(message);
        return messageService.markDelivery(messageId, delivered, errorCode, errorMessage);
    }

    private void requireDiagnosticMessage(ExternalMessageReceipt message) {
        if (!"OUTBOUND".equals(message.direction()) || !"DIAGNOSTIC_REQUEST".equals(message.messageType())
                || !"ServiceRequest".equals(message.relatedResourceType()) || message.relatedResourceId() == null)
            throw forbidden("DIAGNOSTIC_MESSAGE_TYPE_FORBIDDEN", "此消息不属于医技申请交换");
        var request = requestDirectory.requireForDiagnosticExchange(message.relatedResourceId());
        inboundPolicy.requireTrusted(contextProvider.requireCurrent(), request.performerOrganizationId(), request.serviceType(), message.endpointCode());
    }

    @Transactional
    public DiagnosticReportResponse ingestReport(ReportCommand input) {
        return ingest(input, null);
    }

    @Transactional
    public DiagnosticReportResponse ingestLocalReport(ReportCommand input, LocalSignature signature) {
        return ingest(input, signature);
    }

    private DiagnosticReportResponse ingest(ReportCommand input, LocalSignature signature) {
        var request = requestDirectory.requireForDiagnosticExchange(input.requestNo());
        requireDiagnosticType(request.serviceType());
        if(signature==null) inboundPolicy.requireTrusted(contextProvider.requireCurrent(),request.performerOrganizationId(),request.serviceType(),input.endpointCode());
        validateReport(input, request.serviceType());
        ExternalMessageReceipt inbound = messageService.receiveInbound(new ExternalMessageService.InboundMessage(
                input.endpointCode(), "DIAGNOSTIC_REPORT", input.businessMessageId(), input.correlationId(),
                request.performerOrganizationId(), request.performerDepartmentId(),
                signature == null ? input : Map.of("report", input, "signature", signature,
                        "signerId", contextProvider.requireCurrent().subjectId())));
        if (inbound.duplicate() && inbound.relatedResourceId() != null) {
            return response(reportRepository.findByIdAndTenantId(inbound.relatedResourceId(), request.tenantId())
                    .orElseThrow(() -> notFound("DIAGNOSTIC_REPORT_NOT_FOUND", "幂等消息关联的报告不存在")));
        }

        DiagnosticReport previous = reportRepository
                .findTopByTenantIdAndEndpointCodeAndExternalReportIdOrderByReportVersionDesc(
                        request.tenantId(), input.endpointCode(), input.externalReportId()).orElse(null);
        validateVersion(input, previous, request);
        ExecutionContext context = contextProvider.requireCurrent();
        DiagnosticReport report = reportRepository.save(new DiagnosticReport(request.tenantId(), request.residentId(),
                request.encounterId(), request.id(), request.performerOrganizationId(), request.performerDepartmentId(),
                input.endpointCode(), input.externalReportId(),
                input.reportVersion(), previous == null ? null : previous.id(), reportType(input.reportType()),
                input.status(), input.reportCode(), input.reportName(), input.issuedAt(), Strings.trimToNull(input.conclusion()),
                Strings.trimToNull(input.authorCode()), Strings.trimToNull(input.authorName()), inbound.payloadDigest(), inbound.id(),
                context.subjectId()));
        if (signature != null) {
            report.recordLocalSignature(signature.findings(), signature.authorId(), context.subjectId(),
                    context.actor(), signature.correctionReason(), signature.doubleSignatureRequired());
            report.recordTemplate(signature.templateVersionId(), signature.templateSnapshot());
        }
        int order = 0; List<Observation> savedObservations = new ArrayList<>();
        for (ObservationCommand item : safe(input.observations())) {
            validateObservation(item, input.status());
            Observation observation = observationRepository.save(new Observation(request.tenantId(),
                    request.residentId(), request.encounterId(),
                    request.performerOrganizationId(), request.performerDepartmentId(),
                    item.codeSystemUri(), Strings.trimToNull(item.codeRelease()),
                    item.observationCode(), item.observationName(), observationStatus(input.status()),
                    item.valueType(), item.effectiveAt(), Strings.trimToNull(item.valueString()), item.valueNumber(),
                    item.valueBoolean(), Strings.trimToNull(item.valueCode()), item.valueDateTime(), Strings.trimToNull(item.unitCode()),
                    item.referenceRangeLow(), item.referenceRangeHigh(), Strings.trimToNull(item.interpretationCode()),
                    Strings.trimToNull(item.performerCode()), Strings.trimToNull(item.performerName())));
            observation.recordRuleEvidence(item.valueComparator(), item.ruleStatus(), item.ruleSnapshot());
            resultRepository.save(new DiagnosticReportResult(request.tenantId(), report.id(), observation.id(), ++order));
            savedObservations.add(observation);
        }
        EncounterSnapshot encounter = clinicalEncounter(request);
        criticalValueAlerts.detect(report, previous, request, encounter, savedObservations);
        messageService.markProcessed(inbound.id(), "DiagnosticReport", report.id(), report.reportVersion());
        publish(request, "DIAGNOSTIC_REPORT_RECEIVED", report.status().equals("CORRECTED")
                        ? "收到检查检验更正报告" : "收到检查检验报告",
                Map.of("reportId", report.id(), "reportType", report.reportType(), "reportStatus", report.status(),
                        "reportName", report.reportName(), "reportVersion", report.reportVersion(),
                        "endpointCode", report.endpointCode(), "encounterId", request.encounterId(),
                        "receivedBy", context.subjectId()));
        return response(report);
    }


    @Transactional(readOnly = true)
    @Override
    public List<DiagnosticReportResponse> listByEncounter(Long encounterId) {
        ExecutionContext context = contextProvider.requireCurrent();
        var encounter = encounterCareSettings.require(context.tenantId(), encounterId);
        if (context.hasWorkContext() && (!context.canAccessOrganization(encounter.organizationId())
                || !context.canAccessDepartment(encounter.departmentId()))) {
            throw forbidden("ENCOUNTER_FORBIDDEN", "无权访问当前工作上下文之外的就诊");
        }
        return reportRepository.findByTenantIdAndEncounterIdOrderByIssuedAtDescReportVersionDesc(
                context.tenantId(), encounterId).stream()
                .filter(report -> canReadClinical(context) || com.rhn.diagnostics.api.DiagnosticPermissions.canRead(context,
                        "LABORATORY".equals(report.reportType()) ? "LABORATORY" : "EXAMINATION"))
                .map(this::response).toList();
    }

    @Transactional(readOnly = true)
    public List<DiagnosticReportResponse> listByRequest(Long requestId) {
        var request = requestDirectory.requireForDiagnosticExchange(requestId);
        if (!canReadClinical(contextProvider.requireCurrent()))
            com.rhn.diagnostics.api.DiagnosticPermissions.requireRead(contextProvider.requireCurrent(), request.serviceType());
        return reportRepository.findByTenantIdAndRequestIdOrderByReportVersionDesc(request.tenantId(), requestId)
                .stream().map(this::response).toList();
    }

    @Transactional(readOnly = true)
    public DiagnosticReportResponse readReport(Long reportId) {
        return response(reportAccess.require(reportId));
    }

    private boolean canReadClinical(ExecutionContext context) {
        return context.hasAuthority("OUTPATIENT_RECEPTION.ACCESS") || context.hasAuthority("INPATIENT.ACCESS") || context.hasAuthority("ROLE_ADMIN");
    }

    private DiagnosticReportResponse response(DiagnosticReport report) {
        List<DiagnosticReportResult> links = resultRepository
                .findByTenantIdAndReportIdOrderBySortOrder(report.tenantId(), report.id());
        Map<Long, Observation> observations = observationRepository.findAllById(links.stream()
                        .map(DiagnosticReportResult::observationId).toList()).stream()
                .collect(java.util.stream.Collectors.toMap(Observation::id, value -> value));
        List<DiagnosticReportResponse.ObservationView> result = links.stream().map(link -> {
                    Observation value = observations.get(link.observationId());
                    return new DiagnosticReportResponse.ObservationView(value.id(), link.sortOrder(),
                            value.codeSystemUri(), value.codeRelease(), value.observationCode(), value.observationName(),
                            value.status(), value.valueType(), value.effectiveAt(), value.valueString(), value.valueNumber(),
                            value.valueBoolean(), value.valueCode(), value.valueDateTime(), value.unitCode(),
                            value.referenceRangeLow(), value.referenceRangeHigh(), value.interpretationCode(),
                            value.performerCode(), value.performerName(), value.valueComparator(), value.ruleStatus(), value.ruleSnapshot());
                }).toList();
        return new DiagnosticReportResponse(report.id(), report.residentId(), report.encounterId(), report.requestId(),
                report.endpointCode(), report.externalReportId(), report.reportVersion(), report.replacesReportId(),
                report.reportType(), report.status(), report.reportCode(), report.reportName(), report.issuedAt(),
                report.receivedAt(), report.conclusion(), report.authorCode(), report.authorName(),
                report.contentDigestAlgorithm(), report.contentDigest(), report.inboundMessageId(), result,
                report.findings(), report.authorId(), report.signerId(), report.signerName(),
                report.selfVerified(), report.correctionReason(), report.doubleSignatureRequired(),
                images.reportImages(report.tenantId(), report.id()), report.templateVersionId(), report.templateSnapshot());
    }

    private EncounterSnapshot clinicalEncounter(ServiceRequestSnapshot request) {
        var encounter = encounterCareSettings.require(request.tenantId(), request.encounterId());
        if (!request.residentId().equals(encounter.residentId())
                || !request.performerOrganizationId().equals(encounter.organizationId())) {
            throw conflict("DIAGNOSTIC_REQUEST_ENCOUNTER_MISMATCH", "检查检验申请与就诊上下文不一致");
        }
        return new EncounterSnapshot(encounter.encounterId(), request.tenantId(), encounter.residentId(),
                encounter.organizationId(), encounter.departmentId(), null, null, encounter.status(), 0,
                null, null);
    }

    private Map<String, Object> requestPayload(ServiceRequestDirectory.ServiceRequestSnapshot request) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("requestId", request.id()); payload.put("requestNo", request.requestNo());
        payload.put("requestRevision", request.revision()); payload.put("residentId", request.residentId());
        payload.put("encounterId", request.encounterId()); payload.put("serviceType", request.serviceType());
        payload.put("itemCode", request.itemCode()); payload.put("itemName", request.itemName());
        payload.put("localCode", request.localCode()); payload.put("localName", request.localName());
        payload.put("specimenType", request.specimenType()); payload.put("examinationType", request.examinationType());
        payload.put("quantity", request.quantity()); payload.put("unitCode", request.unitCode());
        payload.put("examinationPurpose", request.examinationPurpose());
        if (request.bodySiteText() != null) payload.put("bodySiteText", request.bodySiteText());
        payload.put("clinicalDescription", request.clinicalDescription()); payload.put("reason", request.reason());
        payload.put("performerOrganizationId", request.performerOrganizationId());
        payload.put("performerDepartmentId", request.performerDepartmentId());
        payload.put("authoredAt", request.authoredAt()); payload.put("authoredBy", request.authoredBy());
        payload.put("itemAttributeHash", request.itemAttributeHash());
        payload.put("itemAttributeSnapshot", jsonCodec.readTree(request.itemAttributeSnapshot()));
        payload.put("standardMappings", jsonCodec.readTree(request.standardMappingSnapshot()));
        return payload;
    }

    private void validateReport(ReportCommand input, String serviceType) {
        if (!REPORT_STATUSES.contains(input.status())) throw badRequest("DIAGNOSTIC_REPORT_STATUS_INVALID", "报告状态不受支持");
        String expected = reportType(serviceType);
        if (!expected.equals(reportType(input.reportType()))) {
            throw conflict("DIAGNOSTIC_REPORT_TYPE_MISMATCH", "报告类型与原检查检验申请不一致");
        }
        if (input.reportVersion() < 1) throw badRequest("DIAGNOSTIC_REPORT_VERSION_INVALID", "报告版本必须从 1 开始");
        // 外部系统上报的签发/生效时间是外部业务事实，保留其值，但不得晚于服务器当前时间 + 5 分钟。
        Instant limit = Instant.now().plus(BusinessTime.CLOCK_SKEW);
        if (input.issuedAt() != null && input.issuedAt().isAfter(limit)) {
            throw badRequest("DIAGNOSTIC_REPORT_TIME_IN_FUTURE", "报告签发时间不能晚于当前时间");
        }
        for (ObservationCommand item : safe(input.observations())) {
            if (item.effectiveAt() != null && item.effectiveAt().isAfter(limit)) {
                throw badRequest("DIAGNOSTIC_OBSERVATION_TIME_IN_FUTURE", "观察结果生效时间不能晚于当前时间");
            }
        }
        if (!"CANCELLED".equals(input.status()) && "LABORATORY".equals(expected) && safe(input.observations()).isEmpty()) {
            throw badRequest("LABORATORY_RESULTS_REQUIRED", "检验报告至少需要一项结构化观察结果");
        }
        if (!"CANCELLED".equals(input.status()) && "IMAGING".equals(expected) && Strings.trimToNull(input.conclusion()) == null) {
            throw badRequest("IMAGING_CONCLUSION_REQUIRED", "检查报告必须包含报告结论");
        }
    }

    private void validateVersion(ReportCommand input, DiagnosticReport previous, ServiceRequestSnapshot request) {
        if (previous != null && (!request.id().equals(previous.requestId())
                || !request.residentId().equals(previous.residentId()) || !request.encounterId().equals(previous.encounterId()))) {
            throw conflict("DIAGNOSTIC_REPORT_REQUEST_MISMATCH", "外部报告编号已属于其他申请，不能跨申请更正报告");
        }
        if (previous == null && input.reportVersion() != 1) {
            throw conflict("DIAGNOSTIC_REPORT_VERSION_GAP", "首个报告版本必须为 1");
        }
        if (previous != null && input.reportVersion() != previous.reportVersion() + 1) {
            throw conflict("DIAGNOSTIC_REPORT_VERSION_GAP", "更正报告必须连续替代当前最新版本");
        }
        if (previous != null && "PRELIMINARY".equals(input.status())) {
            throw conflict("DIAGNOSTIC_REPORT_REVISION_STATUS_INVALID", "后续报告版本不能再次标记为初步报告");
        }
    }

    private void validateObservation(ObservationCommand item, String reportStatus) {
        if (item.valueComparator() != null && (!java.util.Set.of("EQ", "LT", "LE", "GT", "GE").contains(item.valueComparator())
                || !"NUMBER".equals(item.valueType()))) throw badRequest("OBSERVATION_COMPARATOR_INVALID", "只有数值结果支持有效比较符");
        if (!VALUE_TYPES.contains(item.valueType())) throw badRequest("OBSERVATION_VALUE_TYPE_INVALID", "观察结果值类型不受支持");
        int values = (Strings.trimToNull(item.valueString()) == null ? 0 : 1) + (item.valueNumber() == null ? 0 : 1)
                + (item.valueBoolean() == null ? 0 : 1) + (Strings.trimToNull(item.valueCode()) == null ? 0 : 1)
                + (item.valueDateTime() == null ? 0 : 1);
        if (values != 1 || ("STRING".equals(item.valueType()) && Strings.trimToNull(item.valueString()) == null)
                || ("NUMBER".equals(item.valueType()) && item.valueNumber() == null)
                || ("BOOLEAN".equals(item.valueType()) && item.valueBoolean() == null)
                || ("CODE".equals(item.valueType()) && Strings.trimToNull(item.valueCode()) == null)
                || ("DATETIME".equals(item.valueType()) && item.valueDateTime() == null)) {
            throw badRequest("OBSERVATION_VALUE_INVALID", "观察结果必须且只能提供与值类型对应的一个值");
        }
        if (item.referenceRangeLow() != null && item.referenceRangeHigh() != null
                && item.referenceRangeLow().compareTo(item.referenceRangeHigh()) > 0) {
            throw badRequest("OBSERVATION_REFERENCE_RANGE_INVALID", "参考范围下限不能大于上限");
        }
        if ("CANCELLED".equals(reportStatus)) throw badRequest("CANCELLED_REPORT_RESULTS_INVALID", "已取消报告不能包含观察结果");
    }

    private void requireDiagnosticType(String serviceType) {
        if (!DIAGNOSTIC_TYPES.contains(serviceType)) {
            throw badRequest("DIAGNOSTIC_SERVICE_TYPE_REQUIRED", "只有检查或检验项目支持 LIS/PACS 交换");
        }
    }

    private String reportType(String value) {
        return "EXAMINATION".equals(value) ? "IMAGING" : value;
    }

    private String observationStatus(String reportStatus) {
        return switch (reportStatus) {
            case "PRELIMINARY" -> "PRELIMINARY";
            case "CORRECTED" -> "CORRECTED";
            default -> "FINAL";
        };
    }

    private void publishRequestExchange(ServiceRequestDirectory.ServiceRequestSnapshot request,
                                        ExternalMessageReceipt receipt) {
        publish(request, "DIAGNOSTIC_REQUEST_QUEUED", "检查检验申请已进入外部交换队列",
                Map.of("endpointCode", receipt.endpointCode(), "messageId", receipt.id(),
                        "serviceType", request.serviceType(), "encounterId", request.encounterId()));
    }

    private void publish(ServiceRequestDirectory.ServiceRequestSnapshot request, String type,
                         String summary, Map<String, Object> details) {
        Map<String, Object> payload = new LinkedHashMap<>(details); payload.put("summary", summary);
        payload.put("requestNo", request.requestNo()); payload.putIfAbsent("encounterId", request.encounterId());
        eventPublisher.publish(request.tenantId(), request.performerOrganizationId(), type, 1,
                "ServiceRequest", request.id(), request.revision(), request.residentId(), Instant.now(), payload);
    }

    private String cleanRequired(String value, String code, String message) {
        String result = Strings.trimToNull(value); if (result == null) throw badRequest(code, message); return result;
    }
    private String nullToEmpty(String value) { return value == null ? "" : value; }
    private <T> List<T> safe(List<T> values) { return values == null ? List.of() : values; }

    public record AcknowledgementCommand(
            String endpointCode, String businessMessageId, String correlationId,
            String outboundBusinessMessageId, String requestNo, boolean accepted,
            String externalRequestId, String errorCode, String errorMessage) {}

    public record AcknowledgementReceipt(ExternalMessageReceipt inboundMessage,
                                         ExternalMessageReceipt outboundMessage) {}

    public record ReportCommand(
            String endpointCode, String businessMessageId, String correlationId, String requestNo,
            String externalReportId, int reportVersion, String reportType, String status,
            String reportCode, String reportName, Instant issuedAt, String conclusion,
            String authorCode, String authorName, List<ObservationCommand> observations) {}

    public record ObservationCommand(
            String codeSystemUri, String codeRelease, String observationCode, String observationName,
            String valueType, Instant effectiveAt, String valueString, BigDecimal valueNumber,
            Boolean valueBoolean, String valueCode, Instant valueDateTime, String unitCode,
            BigDecimal referenceRangeLow, BigDecimal referenceRangeHigh, String interpretationCode,
            String performerCode, String performerName, String valueComparator, String ruleStatus, String ruleSnapshot) {
        public ObservationCommand(String codeSystemUri, String codeRelease, String observationCode, String observationName,
                String valueType, Instant effectiveAt, String valueString, BigDecimal valueNumber, Boolean valueBoolean,
                String valueCode, Instant valueDateTime, String unitCode, BigDecimal referenceRangeLow,
                BigDecimal referenceRangeHigh, String interpretationCode, String performerCode, String performerName) {
            this(codeSystemUri,codeRelease,observationCode,observationName,valueType,effectiveAt,valueString,valueNumber,
                valueBoolean,valueCode,valueDateTime,unitCode,referenceRangeLow,referenceRangeHigh,interpretationCode,
                performerCode,performerName,null,null,null);
        }
    }
    public record LocalSignature(String findings, Long authorId, String correctionReason,
                                 boolean doubleSignatureRequired, List<DiagnosticImageView> images,
                                 Long templateVersionId, String templateSnapshot) {
        public LocalSignature(String findings, Long authorId, String correctionReason,
                boolean doubleSignatureRequired, List<DiagnosticImageView> images) {
            this(findings,authorId,correctionReason,doubleSignatureRequired,images,null,null);
        }
    }
}
