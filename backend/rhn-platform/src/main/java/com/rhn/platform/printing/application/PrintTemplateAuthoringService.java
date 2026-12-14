package com.rhn.platform.printing.application;

import com.rhn.platform.idempotency.IdempotencyService;
import com.rhn.platform.printing.api.PrintAuthoringDirectory;
import com.rhn.platform.printing.api.PrintCapabilityCatalog;
import com.rhn.platform.printing.api.PrintDataContract;
import com.rhn.platform.printing.api.PrintFieldDataType;
import com.rhn.platform.printing.api.PrintFieldDefinition;
import com.rhn.platform.printing.api.PrintSampleScenario;
import com.rhn.platform.printing.domain.PrintAuthoringCandidate;
import com.rhn.platform.printing.domain.PrintDocumentDefinition;
import com.rhn.platform.printing.domain.PrintMediaProfile;
import com.rhn.platform.printing.domain.PrintTemplate;
import com.rhn.platform.printing.domain.PrintTemplateDraft;
import com.rhn.platform.printing.domain.PrintTemplateDraftStatus;
import com.rhn.platform.printing.domain.PrintTemplateVersion;
import com.rhn.platform.printing.infrastructure.PrintAuthoringCandidateRepository;
import com.rhn.platform.printing.infrastructure.PrintDocumentDefinitionRepository;
import com.rhn.platform.printing.infrastructure.PrintMediaProfileRepository;
import com.rhn.platform.printing.infrastructure.PrintTemplateDraftRepository;
import com.rhn.platform.printing.infrastructure.PrintTemplateRepository;
import com.rhn.platform.printing.infrastructure.PrintTemplateVersionRepository;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.id.GlobalIds;
import com.rhn.shared.json.JsonCodec;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class PrintTemplateAuthoringService implements PrintAuthoringDirectory {
    private static final Set<PrintTemplateDraftStatus> OPEN_STATUSES = Set.of(
            PrintTemplateDraftStatus.DRAFT, PrintTemplateDraftStatus.IN_REVIEW, PrintTemplateDraftStatus.REJECTED);

    private final PrintDataContractRegistry contractRegistry;
    private final PrintDocumentDefinitionRepository definitionRepository;
    private final PrintMediaProfileRepository mediaRepository;
    private final PrintTemplateDraftRepository draftRepository;
    private final PrintTemplateRepository templateRepository;
    private final PrintTemplateVersionRepository versionRepository;
    private final PrintAuthoringCandidateRepository candidateRepository;
    private final PrintLayoutValidator validator;
    private final ConfigurablePdfRenderer configurableRenderer;
    private final IdempotencyService idempotencyService;
    private final JsonCodec jsonCodec;
    private final ExecutionContextProvider contextProvider;

    public PrintTemplateAuthoringService(PrintDataContractRegistry contractRegistry,
                                         PrintDocumentDefinitionRepository definitionRepository,
                                         PrintMediaProfileRepository mediaRepository,
                                         PrintTemplateDraftRepository draftRepository,
                                         PrintTemplateRepository templateRepository,
                                         PrintTemplateVersionRepository versionRepository,
                                         PrintAuthoringCandidateRepository candidateRepository,
                                         PrintLayoutValidator validator,
                                         ConfigurablePdfRenderer configurableRenderer,
                                         IdempotencyService idempotencyService,
                                         JsonCodec jsonCodec,
                                         ExecutionContextProvider contextProvider) {
        this.contractRegistry = contractRegistry;
        this.definitionRepository = definitionRepository;
        this.mediaRepository = mediaRepository;
        this.draftRepository = draftRepository;
        this.templateRepository = templateRepository;
        this.versionRepository = versionRepository;
        this.candidateRepository = candidateRepository;
        this.validator = validator;
        this.configurableRenderer = configurableRenderer;
        this.idempotencyService = idempotencyService;
        this.jsonCodec = jsonCodec;
        this.contextProvider = contextProvider;
    }

    @Override
    @Transactional(readOnly = true)
    public PrintAuthoringContextView context(Long documentDefinitionId, Long draftId) {
        ExecutionContext ctx = context();
        PrintDocumentDefinition definition = requireDefinition(documentDefinitionId, ctx.tenantId());
        PrintDataContract contract = requireContract(definition.documentType());
        List<PrintAuthoringMediaView> media = activeMediaProfiles(ctx.tenantId()).stream().map(this::mediaView).toList();

        Long currentDraftId = null;
        Long currentRevision = null;
        String currentHash = null;
        String currentLayoutSchema = contract.starterLayoutSchema();
        Map<String, Object> currentConfig = contract.starterConfig();

        if (draftId != null) {
            PrintTemplateDraft draft = requireDraft(draftId, ctx.tenantId());
            if (!draft.documentDefinitionId().equals(definition.id())) {
                throw conflict("PRINT_DRAFT_DEFINITION_MISMATCH", "所选草稿与单据定义不匹配");
            }
            currentDraftId = draft.id();
            currentRevision = draft.revision();
            currentLayoutSchema = draft.layoutSchema();
            currentConfig = jsonCodec.readObject(draft.configJson());
            currentHash = computeCanonicalConfigHash(currentConfig);
        }

        return new PrintAuthoringContextView(
                definition.id(),
                definition.documentName(),
                contract,
                contractRegistry.capabilityCatalog(),
                media,
                currentDraftId,
                currentRevision,
                currentHash,
                currentLayoutSchema,
                currentConfig
        );
    }

    @Override
    @Transactional(readOnly = true)
    public byte[] exportDesignKitZip(Long documentDefinitionId, Long mediaProfileId, Long draftId) {
        ExecutionContext ctx = context();
        PrintDocumentDefinition definition = requireDefinition(documentDefinitionId, ctx.tenantId());
        PrintDataContract contract = requireContract(definition.documentType());
        List<PrintMediaProfile> mediaProfiles = activeMediaProfiles(ctx.tenantId());
        PrintMediaProfile targetMedia = mediaProfileId != null
                ? requireMedia(mediaProfileId, ctx.tenantId())
                : defaultMediaFor(contract, mediaProfiles);

        String starterArtifactJson;
        Map<String, Object> baselineMeta = null;
        if (draftId != null) {
            PrintTemplateDraft draft = requireDraft(draftId, ctx.tenantId());
            if (!draft.documentDefinitionId().equals(definition.id())) {
                throw conflict("PRINT_DRAFT_DEFINITION_MISMATCH", "所选草稿与单据定义不匹配");
            }
            PrintMediaProfile draftMedia = requireMedia(draft.mediaProfileId(), ctx.tenantId());
            starterArtifactJson = buildArtifactJson(contract, draft.layoutSchema(), draft.configJson(),
                    draftMedia, draft.templateName(), draft.templateCode(), "RHN_DESIGN_KIT");
            baselineMeta = Map.of(
                    "draftRevision", draft.revision(),
                    "configHash", computeCanonicalConfigHash(jsonCodec.readObject(draft.configJson())),
                    "templateName", draft.templateName(),
                    "layoutSchema", draft.layoutSchema()
            );
        } else {
            Map<String, Object> starterConfig = adaptStarterPaper(contract.starterConfig(), targetMedia);
            starterArtifactJson = buildArtifactJson(contract, contract.starterLayoutSchema(),
                    jsonCodec.write(starterConfig), targetMedia, definition.documentName() + " 模板",
                    null, "RHN_DESIGN_KIT");
        }

        PrintCapabilityCatalog caps = contractRegistry.capabilityCatalog();
        Map<String, Object> contextJson = new LinkedHashMap<>();
        contextJson.put("artifactVersion", ARTIFACT_VERSION);
        contextJson.put("business", Map.of(
                "taskCode", contract.taskCode(),
                "documentType", contract.documentType(),
                "documentName", definition.documentName(),
                "payloadSchema", contract.payloadSchema(),
                "schemaVersion", contract.schemaVersion(),
                "layoutMode", contract.layoutMode(),
                "contractHash", contract.contractHash()
        ));
        contextJson.put("targetMedia", portableMedia(targetMedia));
        contextJson.put("availableMedia", mediaProfiles.stream().map(this::portableMedia).toList());
        contextJson.put("capabilities", caps);
        if (baselineMeta != null) contextJson.put("baseline", baselineMeta);

        try (ByteArrayOutputStream out = new ByteArrayOutputStream(); ZipOutputStream zip = new ZipOutputStream(out)) {
            writeZipEntry(zip, "README.md", designKitReadme(definition, contract, targetMedia));
            writeZipEntry(zip, "context.json", prettyJson(contextJson));
            writeZipEntry(zip, "field-catalog.json", prettyJson(Map.of(
                    "documentType", contract.documentType(),
                    "contractHash", contract.contractHash(),
                    "fields", contract.fields()
            )));
            writeZipEntry(zip, "data-contract.schema.json", prettyJson(buildDataContractJsonSchema(contract)));
            writeZipEntry(zip, "artifact.schema.json", prettyJson(buildArtifactJsonSchema()));
            writeZipEntry(zip, "layout.schema.json", prettyJson(buildLayoutJsonSchema(contract.layoutMode(), caps)));
            for (PrintSampleScenario sample : contract.samples()) {
                writeZipEntry(zip, "examples/" + sample.key().toLowerCase(Locale.ROOT) + ".json", prettyJson(sample.data()));
            }
            writeZipEntry(zip, "starter.rhn-print.json", starterArtifactJson);
            zip.finish();
            return out.toByteArray();
        } catch (Exception exception) {
            throw new IllegalStateException("导出打印模板制作资料包失败", exception);
        }
    }

    @Override
    @Transactional(readOnly = true)
    public String exportDraftArtifact(Long draftId) {
        ExecutionContext ctx = context();
        PrintTemplateDraft draft = requireDraft(draftId, ctx.tenantId());
        PrintDocumentDefinition definition = requireDefinition(draft.documentDefinitionId(), ctx.tenantId());
        PrintDataContract contract = requireContract(definition.documentType());
        PrintMediaProfile media = requireMedia(draft.mediaProfileId(), ctx.tenantId());
        ensurePortableSchema(draft.layoutSchema());
        return buildArtifactJson(contract, draft.layoutSchema(), draft.configJson(), media,
                draft.templateName(), draft.templateCode(), "RHN_DRAFT_EXPORT");
    }

    @Override
    @Transactional(readOnly = true)
    public String exportPublishedArtifact(Long templateId) {
        ExecutionContext ctx = context();
        PrintTemplate template = templateRepository.findById(templateId)
                .filter(value -> value.tenantId() == null || value.tenantId().equals(ctx.tenantId()))
                .orElseThrow(() -> notFound("PRINT_TEMPLATE_NOT_FOUND", "未找到可导出的已发布模板"));
        PrintTemplateVersion version = versionRepository.findByTemplateIdAndVersionNo(template.id(), template.currentVersion())
                .orElseThrow(() -> notFound("PRINT_TEMPLATE_VERSION_NOT_FOUND", "已发布模板版本不存在"));
        ensurePortableSchema(version.layoutSchema());
        PrintDocumentDefinition definition = requireDefinition(version.documentDefinitionId(), ctx.tenantId());
        PrintDataContract contract = requireContract(definition.documentType());
        PrintMediaProfile media = requireMedia(version.mediaProfileId(), ctx.tenantId());
        return buildArtifactJson(contract, version.layoutSchema(), version.configJson(), media,
                template.templateName(), template.templateCode(), "RHN_PUBLISHED_EXPORT");
    }

    @Override
    @Transactional(readOnly = true)
    public PrintValidationReportView validateSnapshot(Long documentDefinitionId, Long mediaProfileId,
                                                      String layoutSchema, String configJson, String sampleKey) {
        ExecutionContext ctx = context();
        PrintDocumentDefinition definition = requireDefinition(documentDefinitionId, ctx.tenantId());
        PrintMediaProfile media = requireMedia(mediaProfileId, ctx.tenantId());
        Map<String, Object> sample = resolveSampleData(definition.documentType(), sampleKey, null);
        return toReportView(validator.inspect(layoutSchema, configJson, definition, media, sample));
    }

    @Override
    @Transactional(readOnly = true)
    public PrintSnapshotPreviewResult previewSnapshot(Long documentDefinitionId, Long mediaProfileId,
                                                      String layoutSchema, String configJson,
                                                      String sampleKey, Map<String, Object> customSample) {
        ExecutionContext ctx = context();
        PrintDocumentDefinition definition = requireDefinition(documentDefinitionId, ctx.tenantId());
        PrintMediaProfile media = requireMedia(mediaProfileId, ctx.tenantId());
        String effectiveKey = (sampleKey == null || sampleKey.isBlank()) ? "DEFAULT" : sampleKey;
        Map<String, Object> sample = resolveSampleData(definition.documentType(), sampleKey, customSample);
        PrintLayoutValidator.ValidationReport report = validator.inspect(layoutSchema, configJson, definition, media, sample);
        PrintValidationReportView reportView = toReportView(report);
        if (!report.valid()) {
            String firstMsg = report.issues().stream()
                    .filter(i -> "ERROR".equals(i.severity()))
                    .map(PrintLayoutValidator.ValidationIssue::message)
                    .findFirst().orElse("模板布局校验未通过");
            throw badRequest("PRINT_SNAPSHOT_INVALID", firstMsg);
        }
        if (!configurableRenderer.supports(layoutSchema)) {
            throw badRequest("PRINT_LAYOUT_MODE_MISMATCH", "仅可配置布局协议支持即时快照预览");
        }
        ConfigurablePdfRenderer.RenderResult res = configurableRenderer.renderWithInspection(layoutSchema, configJson, sample);
        return new PrintSnapshotPreviewResult(
                Base64.getEncoder().encodeToString(res.pdf()),
                res.pageCount(),
                report.configHash(),
                effectiveKey,
                reportView
        );
    }

    @Override
    @Transactional
    public PrintAuthoringCandidateView preflightArtifact(PrintPreflightArtifactCommand command) {
        ExecutionContext ctx = context();
        if (command == null || command.documentDefinitionId() == null || command.artifactJson() == null || command.artifactJson().isBlank()) {
            throw badRequest("PRINT_ARTIFACT_INVALID", "上传的模板产物不能为空");
        }
        if (command.artifactJson().length() > 300_000) {
            throw badRequest("PRINT_ARTIFACT_TOO_LARGE", "模板产物文件大小超过 300KB 上限");
        }
        PrintDocumentDefinition definition = requireDefinition(command.documentDefinitionId(), ctx.tenantId());
        PrintDataContract contract = requireContract(definition.documentType());

        JsonNode root;
        try {
            root = jsonCodec.readStrictTree(command.artifactJson());
        } catch (RuntimeException ex) {
            throw badRequest("PRINT_ARTIFACT_JSON_INVALID", "模板产物不是有效的 JSON 对象或存在重复键");
        }
        if (root == null || !root.isObject()) {
            throw badRequest("PRINT_ARTIFACT_JSON_INVALID", "模板产物根节点必须是 JSON 对象");
        }
        Map<String, Object> artifact = jsonCodec.readObject(command.artifactJson());

        String artifactVersion = text(artifact.get("artifactVersion"));
        if (!ARTIFACT_VERSION.equals(artifactVersion)) {
            throw badRequest("PRINT_ARTIFACT_VERSION_UNSUPPORTED", "不支持的模板产物版本：" + artifactVersion);
        }
        String artifactId = text(artifact.get("artifactId"));
        if (artifactId.isBlank()) artifactId = "ARTF-" + GlobalIds.next();

        Map<String, Object> business = map(artifact.get("business"));
        String fileDocType = text(business.get("documentType"));
        String fileTaskCode = text(business.get("taskCode"));
        String filePayloadSchema = text(business.get("payloadSchema"));
        String fileContractHash = text(business.get("contractHash"));
        if (!contract.documentType().equals(fileDocType)
                || (!fileTaskCode.isBlank() && !contract.taskCode().equals(fileTaskCode))
                || (!filePayloadSchema.isBlank() && !contract.payloadSchema().equals(filePayloadSchema))) {
            throw badRequest("PRINT_ARTIFACT_BUSINESS_MISMATCH",
                    "模板产物的业务单据声明（" + fileDocType + "）与当前目标业务（" + contract.documentType() + "）不一致");
        }
        if (!contract.contractHash().equals(fileContractHash)) {
            throw badRequest("PRINT_CONTRACT_HASH_MISMATCH",
                    "模板产物的业务契约摘要已过期或不匹配，请重新导出最新制作资料后再生成");
        }

        String layoutSchema = text(artifact.get("layoutSchema"));
        if (!configurableRenderer.supports(layoutSchema)) {
            throw badRequest("PRINT_CAPABILITY_UNSUPPORTED", "不受支持的布局协议版本：" + layoutSchema);
        }
        PrintCapabilityCatalog caps = contractRegistry.capabilityCatalog();
        Map<String, Object> capsNode = map(artifact.get("capabilities"));
        for (Object reqCap : list(capsNode.get("required"))) {
            String capName = text(reqCap);
            if (!caps.flowBlockTypes().contains(capName) && !caps.canvasElementTypes().contains(capName)
                    && !caps.formatters().contains(capName)) {
                throw badRequest("PRINT_CAPABILITY_UNSUPPORTED", "系统当前不支持产物声明的布局能力：" + capName);
            }
        }

        PrintMediaProfile media = resolveTargetMedia(ctx.tenantId(), contract, command.mediaProfileId(), map(artifact.get("media")));
        Map<String, Object> layout = map(artifact.get("layout"));
        if (layout.isEmpty()) {
            throw badRequest("PRINT_ARTIFACT_INVALID", "模板产物缺少 layout 定义");
        }
        Map<String, Object> mergedConfig = new LinkedHashMap<>(layout);
        if (!mergedConfig.containsKey("paper")) {
            mergedConfig.put("paper", portablePaperFromArtifact(map(artifact.get("media")), media));
        }

        Map<String, Object> sample = resolveSampleData(contract.documentType(), command.sampleKey(), null);
        String configJson = jsonCodec.write(mergedConfig);
        PrintLayoutValidator.ValidationReport rawReport = validator.inspect(layoutSchema, configJson, definition, media, sample);
        List<PrintLayoutValidator.ValidationIssue> mergedIssues = new ArrayList<>(rawReport.issues());
        if (command.blockingNotes() != null) {
            for (String note : command.blockingNotes()) {
                if (note != null && !note.isBlank()) {
                    mergedIssues.add(new PrintLayoutValidator.ValidationIssue(
                            "WARNING", "PRINT_AI_IMAGE_UNRESOLVED_MAPPING", "", "$", note));
                }
            }
        }
        boolean finalValid = mergedIssues.stream().noneMatch(i -> "ERROR".equals(i.severity()));
        PrintLayoutValidator.ValidationReport report = new PrintLayoutValidator.ValidationReport(
                finalValid, rawReport.pageCount(), rawReport.normalizedConfigJson(), rawReport.configHash(), List.copyOf(mergedIssues));

        Map<String, Object> templateMeta = map(artifact.get("template"));
        String suggestedName = text(templateMeta.get("name"));
        if (suggestedName.isBlank()) suggestedName = definition.documentName() + " 导入模板";
        if (suggestedName.length() > 200) suggestedName = suggestedName.substring(0, 200);
        String suggestedCode = text(templateMeta.get("code"));
        if (suggestedCode.length() > 100) suggestedCode = suggestedCode.substring(0, 100);

        String sourceKind = command.sourceKind() == null
                ? PrintAuthoringSourceKind.EXTERNAL_AGENT.name()
                : command.sourceKind().name();
        String sourceTool = command.sourceTool();
        if (sourceTool == null || sourceTool.isBlank()) {
            sourceTool = text(map(artifact.get("provenance")).get("tool"));
        }

        String candidateStatus = report.valid() ? PrintAuthoringCandidateStatus.VALIDATED.name()
                : PrintAuthoringCandidateStatus.INVALID.name();

        PrintAuthoringCandidate saved = candidateRepository.saveAndFlush(new PrintAuthoringCandidate(
                ctx.tenantId(), definition.id(), media.id(), command.baselineDraftId(),
                contract.taskCode(), contract.documentType(), sourceKind, trimToNull(sourceTool, 100),
                artifactVersion, trimToMax(artifactId, 120), contract.contractHash(), report.configHash(),
                command.baselineRevision(), trimToNull(command.baselineHash(), 64),
                trimToNull(command.aiRunId(), 120), trimToNull(command.promptVersion(), 60),
                suggestedName, trimToNull(suggestedCode, 100), layoutSchema,
                command.artifactJson(), jsonCodec.write(toReportView(report)), candidateStatus, ctx.subjectId()
        ));
        return toCandidateView(saved);
    }

    @Override
    @Transactional(readOnly = true)
    public List<PrintAuthoringCandidateView> listCandidates(Long documentDefinitionId) {
        ExecutionContext ctx = context();
        List<PrintAuthoringCandidate> rows = documentDefinitionId == null
                ? candidateRepository.findTop30ByTenantIdOrderByCreatedAtDesc(ctx.tenantId())
                : candidateRepository.findTop30ByTenantIdAndDocumentDefinitionIdOrderByCreatedAtDesc(ctx.tenantId(), documentDefinitionId);
        return rows.stream().map(this::toCandidateView).toList();
    }

    @Override
    @Transactional(readOnly = true)
    public PrintAuthoringCandidateView getCandidate(Long candidateId) {
        ExecutionContext ctx = context();
        PrintAuthoringCandidate candidate = requireCandidate(candidateId, ctx.tenantId());
        return toCandidateView(candidate);
    }

    @Override
    @Transactional(readOnly = true)
    public byte[] previewCandidatePdf(Long candidateId, String sampleKey) {
        ExecutionContext ctx = context();
        PrintAuthoringCandidate candidate = requireCandidate(candidateId, ctx.tenantId());
        PrintDocumentDefinition definition = requireDefinition(candidate.documentDefinitionId(), ctx.tenantId());
        PrintMediaProfile media = requireMedia(candidate.mediaProfileId(), ctx.tenantId());
        Map<String, Object> config = extractLayoutConfigFromArtifact(candidate.artifactJson(), media);
        String configJson = jsonCodec.write(config);
        Map<String, Object> sample = resolveSampleData(definition.documentType(), sampleKey, null);
        PrintLayoutValidator.ValidationReport report = validator.inspect(candidate.layoutSchema(), configJson, definition, media, sample);
        if (!report.valid()) {
            String first = report.issues().stream().filter(i -> "ERROR".equals(i.severity()))
                    .map(PrintLayoutValidator.ValidationIssue::message).findFirst().orElse("候选模板校验未通过");
            throw badRequest("PRINT_CANDIDATE_INVALID", first);
        }
        return configurableRenderer.render(candidate.layoutSchema(), configJson, sample);
    }

    @Override
    @Transactional
    public PrintApplyCandidateResult applyCandidate(Long candidateId, PrintApplyCandidateCommand command) {
        ExecutionContext ctx = context();
        if (command == null || command.mode() == null) {
            throw badRequest("PRINT_APPLY_MODE_REQUIRED", "必须指定应用方式（新建草稿或更新当前草稿）");
        }
        String idempKey = command.idempotencyKey() == null ? null : command.idempotencyKey().trim();
        String operation = "PRINT_CANDIDATE_APPLY:" + candidateId;
        if (idempKey != null && !idempKey.isBlank()) {
            var reservation = idempotencyService.reserve(operation, idempKey, jsonCodec.write(Map.of(
                    "candidateId", candidateId, "mode", command.mode().name(),
                    "targetDraftId", command.targetDraftId() == null ? 0L : command.targetDraftId(),
                    "templateCode", command.templateCode() == null ? "" : command.templateCode()
            )));
            if (reservation.replay()) {
                PrintApplyCandidateResult replayed = jsonCodec.read(reservation.responseJson(), PrintApplyCandidateResult.class);
                return new PrintApplyCandidateResult(replayed.candidateId(), replayed.draftId(), replayed.draftRevision(),
                        replayed.templateCode(), replayed.templateName(), replayed.draftState(), true);
            }
        }

        PrintAuthoringCandidate candidate = requireCandidate(candidateId, ctx.tenantId());
        if (PrintAuthoringCandidateStatus.APPLIED.name().equals(candidate.candidateStatus())
                && candidate.appliedDraftId() != null) {
            throw conflict("PRINT_CANDIDATE_ALREADY_APPLIED", "该制作候选已应用到草稿，请勿重复提交");
        }
        if (!PrintAuthoringCandidateStatus.VALIDATED.name().equals(candidate.candidateStatus())) {
            throw badRequest("PRINT_CANDIDATE_INVALID", "仅校验通过的制作候选可以应用到草稿");
        }

        PrintDocumentDefinition definition = requireDefinition(candidate.documentDefinitionId(), ctx.tenantId());
        PrintDataContract contract = requireContract(definition.documentType());
        if (!contract.contractHash().equals(candidate.contractHash())) {
            throw conflict("PRINT_CONTRACT_HASH_MISMATCH", "业务数据契约已变更，请重新预检或生成候选");
        }
        Long targetMediaId = command.mediaProfileId() != null ? command.mediaProfileId() : candidate.mediaProfileId();
        PrintMediaProfile media = requireMedia(targetMediaId, ctx.tenantId());

        Map<String, Object> configMap = extractLayoutConfigFromArtifact(candidate.artifactJson(), media);
        String configJson = jsonCodec.write(configMap);
        PrintLayoutValidator.ValidationReport recheck = validator.inspect(
                candidate.layoutSchema(), configJson, definition, media,
                resolveSampleData(contract.documentType(), null, null));
        if (!recheck.valid()) {
            String first = recheck.issues().stream().filter(i -> "ERROR".equals(i.severity()))
                    .map(PrintLayoutValidator.ValidationIssue::message).findFirst().orElse("候选校验未通过");
            throw badRequest("PRINT_CANDIDATE_INVALID", first);
        }

        String finalName = (command.templateName() != null && !command.templateName().isBlank())
                ? command.templateName().trim() : candidate.suggestedTemplateName();
        if (finalName.length() > 200) throw badRequest("PRINT_TEMPLATE_NAME_INVALID", "模板名称不能超过 200 字");

        PrintTemplateDraft savedDraft;
        if (command.mode() == PrintApplyCandidateMode.CREATE_NEW) {
            String rawCode = (command.templateCode() != null && !command.templateCode().isBlank())
                    ? command.templateCode()
                    : (candidate.suggestedTemplateCode() != null && !candidate.suggestedTemplateCode().isBlank()
                    ? candidate.suggestedTemplateCode()
                    : "AI_" + definition.documentType() + "_" + Long.toString(GlobalIds.next()).substring(Math.max(0, Long.toString(GlobalIds.next()).length() - 6)));
            String code = normalizeCode(rawCode);
            if (draftRepository.existsByTenantIdAndTemplateCodeAndStatusIn(ctx.tenantId(), code, OPEN_STATUSES)) {
                throw conflict("PRINT_DRAFT_ALREADY_OPEN", "该模板编码已有进行中的草稿或审核单，请换用其他编码");
            }
            PrintTemplate linked = templateRepository.findByTenantIdAndTemplateCode(ctx.tenantId(), code).orElse(null);
            if (linked != null && !linked.documentType().equals(definition.documentType())) {
                throw conflict("PRINT_TEMPLATE_DOCUMENT_TYPE_LOCKED", "已发布模板不能变更所属单据类型");
            }
            PrintTemplateDraft draft = new PrintTemplateDraft(ctx.tenantId(), linked == null ? null : linked.id(),
                    definition.id(), media.id(), code, finalName, candidate.layoutSchema(), configJson, ctx.subjectId());
            savedDraft = draftRepository.saveAndFlush(draft);
        } else {
            if (command.targetDraftId() == null) {
                throw badRequest("PRINT_DRAFT_NOT_FOUND", "更新当前草稿模式必须提供目标草稿标识");
            }
            PrintTemplateDraft draft = requireDraft(command.targetDraftId(), ctx.tenantId());
            if (!draft.documentDefinitionId().equals(definition.id())) {
                throw conflict("PRINT_DRAFT_DEFINITION_MISMATCH", "目标草稿单据类型与候选不一致");
            }
            long expectedRev = command.expectedRevision() != null ? command.expectedRevision()
                    : (candidate.baselineRevision() != null ? candidate.baselineRevision() : draft.revision());
            String currentHash = computeCanonicalConfigHash(jsonCodec.readObject(draft.configJson()));
            String expectedBaseHash = command.expectedBaselineHash() != null ? command.expectedBaselineHash()
                    : candidate.baselineHash();
            if (draft.revision() != expectedRev
                    || (expectedBaseHash != null && !expectedBaseHash.isBlank() && !expectedBaseHash.equals(currentHash))) {
                candidate.markConflict(ctx.subjectId());
                candidateRepository.saveAndFlush(candidate);
                throw conflict("PRINT_BASELINE_CONFLICT", "当前草稿已被修改，请基于最新内容重新生成或选择另存为新草稿");
            }
            draft.update(definition.id(), media.id(), finalName, candidate.layoutSchema(), configJson, expectedRev, ctx.subjectId());
            savedDraft = draftRepository.saveAndFlush(draft);
        }

        candidate.markApplied(savedDraft.id(), idempKey, candidate.revision(), ctx.subjectId());
        candidateRepository.saveAndFlush(candidate);

        PrintApplyCandidateResult result = new PrintApplyCandidateResult(
                candidate.id(), savedDraft.id(), savedDraft.revision(),
                savedDraft.templateCode(), savedDraft.templateName(), savedDraft.status().name(), false
        );
        if (idempKey != null && !idempKey.isBlank()) {
            idempotencyService.complete(operation, idempKey, "PRINT_DRAFT", savedDraft.id(), 200, jsonCodec.write(result));
        }
        return result;
    }

    // ==================== HELPERS ====================

    private Map<String, Object> extractLayoutConfigFromArtifact(String artifactJson, PrintMediaProfile media) {
        Map<String, Object> artifact = jsonCodec.readObject(artifactJson);
        Map<String, Object> layout = map(artifact.get("layout"));
        if (!layout.containsKey("paper")) {
            layout.put("paper", portablePaperFromArtifact(map(artifact.get("media")), media));
        }
        return layout;
    }

    private PrintMediaProfile resolveTargetMedia(Long tenantId, PrintDataContract contract,
                                                 Long explicitMediaId, Map<String, Object> artifactMedia) {
        if (explicitMediaId != null) return requireMedia(explicitMediaId, tenantId);
        List<PrintMediaProfile> available = activeMediaProfiles(tenantId);
        double w = decimal(artifactMedia.get("widthMm"), -1);
        double h = decimal(artifactMedia.get("heightMm"), -1);
        if (w > 0) {
            for (PrintMediaProfile candidate : available) {
                boolean widthMatch = Math.abs(candidate.widthMm().doubleValue() - w) <= 0.11;
                boolean heightMatch = candidate.heightMm() == null || h <= 0
                        || Math.abs(candidate.heightMm().doubleValue() - h) <= 0.11;
                if (widthMatch && heightMatch) return candidate;
            }
        }
        return defaultMediaFor(contract, available);
    }

    private PrintMediaProfile defaultMediaFor(PrintDataContract contract, List<PrintMediaProfile> available) {
        String code = switch (contract.documentType()) {
            case "OUTPATIENT_NOTE", "OUTPATIENT_PRESCRIPTION", "INPATIENT_BEDSIDE_CARD" -> "A5_LANDSCAPE";
            case "INPATIENT_WRISTBAND" -> "WRISTBAND_ADULT_25_4X279_4";
            case "INFUSION_LABEL" -> "LABEL_70X50";
            case "INPATIENT_INFUSION_LABEL" -> "LABEL_80X60";
            case "SPECIMEN_LABEL" -> "LABEL_60X40";
            case "ORAL_MEDICATION_CARD", "OUTPATIENT_REGISTRATION_TICKET" -> "THERMAL_80_CONTINUOUS";
            case "INFUSION_PATROL_CARD", "INPATIENT_INFUSION_CARD" -> "A5_PORTRAIT";
            default -> "A4_PORTRAIT";
        };
        return available.stream().filter(m -> code.equals(m.mediaCode())).findFirst()
                .orElse(available.getFirst());
    }

    private Map<String, Object> adaptStarterPaper(Map<String, Object> starterConfig, PrintMediaProfile media) {
        Map<String, Object> copy = new LinkedHashMap<>(starterConfig);
        copy.put("paper", Map.of(
                "widthMm", media.widthMm(),
                "heightMm", media.heightMm() != null ? media.heightMm() : 140,
                "marginTopMm", media.marginTopMm(),
                "marginRightMm", media.marginRightMm(),
                "marginBottomMm", media.marginBottomMm(),
                "marginLeftMm", media.marginLeftMm()
        ));
        return copy;
    }

    private Map<String, Object> portablePaperFromArtifact(Map<String, Object> mediaNode, PrintMediaProfile media) {
        Map<String, Object> paper = new LinkedHashMap<>();
        paper.put("widthMm", media.widthMm());
        paper.put("heightMm", media.heightMm() != null ? media.heightMm()
                : decimal(mediaNode.get("heightMm"), 140));
        paper.put("marginTopMm", media.marginTopMm());
        paper.put("marginRightMm", media.marginRightMm());
        paper.put("marginBottomMm", media.marginBottomMm());
        paper.put("marginLeftMm", media.marginLeftMm());
        return paper;
    }

    private String buildArtifactJson(PrintDataContract contract, String layoutSchema, String configJson,
                                     PrintMediaProfile media, String templateName, String templateCode, String toolName) {
        Map<String, Object> config = jsonCodec.readObject(configJson);
        Map<String, Object> artifact = new LinkedHashMap<>();
        artifact.put("artifactVersion", ARTIFACT_VERSION);
        artifact.put("artifactId", "RHN-ARTF-" + GlobalIds.next());
        artifact.put("business", Map.of(
                "taskCode", contract.taskCode(),
                "documentType", contract.documentType(),
                "payloadSchema", contract.payloadSchema(),
                "schemaVersion", contract.schemaVersion(),
                "contractHash", contract.contractHash()
        ));
        Map<String, Object> templateMeta = new LinkedHashMap<>();
        templateMeta.put("name", templateName);
        if (templateCode != null && !templateCode.isBlank()) templateMeta.put("code", templateCode);
        artifact.put("template", templateMeta);
        artifact.put("layoutSchema", layoutSchema);
        artifact.put("capabilities", Map.of(
                "version", PrintDataContractRegistry.CAPABILITY_VERSION,
                "required", extractRequiredCapabilities(layoutSchema, config)
        ));
        artifact.put("media", portableMedia(media));
        artifact.put("layout", config);
        artifact.put("provenance", Map.of("kind", "SYSTEM_EXPORT", "tool", toolName));
        return prettyJson(artifact);
    }

    private List<String> extractRequiredCapabilities(String layoutSchema, Map<String, Object> config) {
        Set<String> caps = new java.util.LinkedHashSet<>();
        if (layoutSchema.contains("FLOW")) {
            for (Object b : list(config.get("blocks"))) {
                String t = text(map(b).get("type"));
                if (!t.isBlank()) caps.add(t);
            }
        } else {
            for (Object e : list(config.get("elements"))) {
                String t = text(map(e).get("type"));
                if (!t.isBlank()) caps.add(t);
            }
        }
        return List.copyOf(caps);
    }

    private Map<String, Object> portableMedia(PrintMediaProfile media) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("mediaCode", media.mediaCode());
        map.put("mediaName", media.mediaName());
        map.put("mediaKind", media.mediaKind());
        map.put("widthMm", media.widthMm());
        map.put("heightMm", media.heightMm());
        map.put("orientation", media.orientation());
        map.put("marginTopMm", media.marginTopMm());
        map.put("marginRightMm", media.marginRightMm());
        map.put("marginBottomMm", media.marginBottomMm());
        map.put("marginLeftMm", media.marginLeftMm());
        return map;
    }

    private void ensurePortableSchema(String layoutSchema) {
        if (!configurableRenderer.supports(layoutSchema)) {
            throw badRequest("PRINT_ARTIFACT_LEGACY_READONLY",
                    "旧版固定排版模板（" + layoutSchema + "）暂不支持导出为可编辑产物，请新建或使用 V2 模板");
        }
    }

    private Map<String, Object> resolveSampleData(String documentType, String sampleKey, Map<String, Object> custom) {
        if (custom != null && !custom.isEmpty()) return custom;
        PrintDataContract contract = contractRegistry.findByDocumentType(documentType).orElse(null);
        if (contract == null || contract.samples().isEmpty()) return Map.of();
        if (sampleKey != null && !sampleKey.isBlank()) {
            for (PrintSampleScenario s : contract.samples()) {
                if (s.key().equalsIgnoreCase(sampleKey.trim())) return s.data();
            }
        }
        return contract.samples().getFirst().data();
    }

    private String designKitReadme(PrintDocumentDefinition def, PrintDataContract contract, PrintMediaProfile media) {
        return """
                # RHN 打印模板制作资料包

                - **目标单据**：%s (`%s`)
                - **标准任务编码**：`%s`
                - **布局模式**：`%s`（推荐协议：`%s`）
                - **业务数据契约摘要**：`%s`
                - **建议目标纸张**：%s（%s × %s mm）

                ## 制作约束（请严格遵守）
                1. **禁止编造字段**：所有动态绑定必须严格选自 `field-catalog.json` 中的稳定路径；列表字段必须使用 `table` / `repeatGrid` / `list` 明细组件。
                2. **保留必显要素**：`requiredInTemplate: true` 的临床/安全字段必须在模板中保留展示位置。
                3. **禁止脚本与真实数据**：产物为单个 `.rhn-print.json`，严禁包含脚本、SQL、真实患者数据或环境数据库 ID。
                4. **本地预检**：可使用项目维护脚本校验产物结构与字段绑定：
                   `python3 scripts/validate-print-artifact.py --kit <本资料包目录> --artifact <生成的.rhn-print.json>`
                5. **往返导入**：将生成的 `.rhn-print.json` 上传至 RHN「系统配置 → 打印模板管理 → 导入模板」，经服务端 PDF 预览与人工确认后提交审核发布。
                """.formatted(
                def.documentName(), contract.documentType(), contract.taskCode(),
                contract.layoutMode(), contract.starterLayoutSchema(), contract.contractHash(),
                media.mediaName(), media.widthMm(), media.heightMm() == null ? "连续" : media.heightMm()
        );
    }

    private Map<String, Object> buildDataContractJsonSchema(PrintDataContract contract) {
        Map<String, Object> props = new LinkedHashMap<>();
        for (PrintFieldDefinition field : contract.fields()) {
            props.put(field.path(), Map.of(
                    "type", jsonTypeFor(field.dataType()),
                    "title", field.label(),
                    "requiredInTemplate", field.requiredInTemplate(),
                    "allowedFormats", field.allowedFormats()
            ));
        }
        return Map.of(
                "$schema", "https://json-schema.org/draft/2020-12/schema",
                "title", contract.documentType() + " Data Contract",
                "type", "object",
                "properties", props
        );
    }

    private Map<String, Object> buildArtifactJsonSchema() {
        return Map.of(
                "$schema", "https://json-schema.org/draft/2020-12/schema",
                "title", "RHN Print Template Artifact V1",
                "type", "object",
                "required", List.of("artifactVersion", "artifactId", "business", "template", "layoutSchema", "capabilities", "media", "layout"),
                "properties", Map.of(
                        "artifactVersion", Map.of("const", ARTIFACT_VERSION),
                        "artifactId", Map.of("type", "string", "minLength", 3),
                        "business", Map.of("type", "object", "required", List.of("taskCode", "documentType", "payloadSchema", "contractHash")),
                        "template", Map.of("type", "object", "required", List.of("name")),
                        "layoutSchema", Map.of("enum", contractRegistry.capabilityCatalog().supportedLayoutSchemas()),
                        "layout", Map.of("type", "object")
                )
        );
    }

    private Map<String, Object> buildLayoutJsonSchema(String layoutMode, PrintCapabilityCatalog caps) {
        return Map.of(
                "$schema", "https://json-schema.org/draft/2020-12/schema",
                "title", "RHN Print Layout Schema (" + layoutMode + ")",
                "layoutMode", layoutMode,
                "supportedBlockTypes", "FLOW".equals(layoutMode) ? caps.flowBlockTypes() : caps.canvasElementTypes(),
                "formatters", caps.formatters(),
                "conditionOperators", caps.conditionOperators(),
                "limits", caps.limits()
        );
    }

    private String jsonTypeFor(PrintFieldDataType dt) {
        return switch (dt) {
            case NUMBER, AMOUNT -> "number";
            case BOOLEAN -> "boolean";
            case LIST, IMAGE_LIST -> "array";
            case OBJECT -> "object";
            default -> "string";
        };
    }

    private List<PrintMediaProfile> activeMediaProfiles(Long tenantId) {
        List<PrintMediaProfile> list = new ArrayList<>();
        list.addAll(mediaRepository.findByTenantIdIsNullAndStatusOrderByMediaKindAscMediaNameAsc("ACTIVE"));
        list.addAll(mediaRepository.findByTenantIdAndStatusOrderByMediaKindAscMediaNameAsc(tenantId, "ACTIVE"));
        return list;
    }

    private PrintValidationReportView toReportView(PrintLayoutValidator.ValidationReport report) {
        List<PrintValidationIssueView> issues = report.issues().stream()
                .map(i -> new PrintValidationIssueView(
                        "WARNING".equals(i.severity()) ? PrintValidationSeverity.WARNING : PrintValidationSeverity.ERROR,
                        i.code(), i.elementId(), i.jsonPath(), i.message()))
                .toList();
        return new PrintValidationReportView(report.valid(), report.pageCount(),
                report.normalizedConfigJson(), report.configHash(), issues);
    }

    private PrintAuthoringCandidateView toCandidateView(PrintAuthoringCandidate c) {
        PrintValidationReportView report = jsonCodec.read(c.validationReportJson(), PrintValidationReportView.class);
        return new PrintAuthoringCandidateView(
                c.id(), c.revision(), c.documentDefinitionId(), c.mediaProfileId(),
                c.baselineDraftId(), c.appliedDraftId(), c.taskCode(), c.documentType(),
                PrintAuthoringSourceKind.valueOf(c.sourceKind()), c.sourceTool(),
                c.artifactVersion(), c.artifactId(), c.contractHash(), c.configHash(),
                c.baselineRevision(), c.baselineHash(), c.aiRunId(), c.promptVersion(),
                c.suggestedTemplateName(), c.suggestedTemplateCode(), c.layoutSchema(),
                c.artifactJson(), report, PrintAuthoringCandidateStatus.valueOf(c.candidateStatus()),
                c.createdAt(), c.updatedAt()
        );
    }

    private PrintAuthoringMediaView mediaView(PrintMediaProfile m) {
        return new PrintAuthoringMediaView(m.id(), m.mediaCode(), m.mediaName(), m.mediaKind(),
                m.widthMm(), m.heightMm(), m.orientation(), m.marginTopMm(), m.marginRightMm(),
                m.marginBottomMm(), m.marginLeftMm(), m.dpi());
    }

    private PrintDataContract requireContract(String documentType) {
        return contractRegistry.findByDocumentType(documentType)
                .orElseThrow(() -> notFound("PRINT_CONTRACT_NOT_FOUND", "当前单据尚未登记打印数据契约：" + documentType));
    }

    private PrintDocumentDefinition requireDefinition(Long id, Long tenantId) {
        return definitionRepository.findById(id)
                .filter(v -> "ACTIVE".equals(v.status()))
                .filter(v -> v.tenantId() == null || v.tenantId().equals(tenantId))
                .orElseThrow(() -> notFound("PRINT_DOCUMENT_DEFINITION_NOT_FOUND", "未找到可用的打印单据定义"));
    }

    private PrintMediaProfile requireMedia(Long id, Long tenantId) {
        return mediaRepository.findById(id)
                .filter(v -> "ACTIVE".equals(v.status()))
                .filter(v -> v.tenantId() == null || v.tenantId().equals(tenantId))
                .orElseThrow(() -> notFound("PRINT_MEDIA_PROFILE_NOT_FOUND", "未找到可用的打印介质"));
    }

    private PrintTemplateDraft requireDraft(Long id, Long tenantId) {
        return draftRepository.findByIdAndTenantId(id, tenantId)
                .orElseThrow(() -> notFound("PRINT_DRAFT_NOT_FOUND", "未找到打印模板草稿"));
    }

    private PrintAuthoringCandidate requireCandidate(Long id, Long tenantId) {
        return candidateRepository.findByIdAndTenantId(id, tenantId)
                .orElseThrow(() -> notFound("PRINT_CANDIDATE_NOT_FOUND", "未找到制作候选记录"));
    }

    private String normalizeCode(String value) {
        String code = value == null ? "" : value.trim().toUpperCase(Locale.ROOT);
        if (!code.matches("[A-Z][A-Z0-9_]{2,99}")) {
            throw badRequest("PRINT_TEMPLATE_CODE_INVALID", "模板编码须为 3 到 100 位大写字母、数字或下划线");
        }
        return code;
    }

    private String computeCanonicalConfigHash(Map<String, Object> config) {
        Object canonical = canonicalize(config);
        try {
            byte[] bytes = jsonCodec.write(canonical).getBytes(StandardCharsets.UTF_8);
            return HexFormat.of().withUpperCase().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (Exception ex) {
            throw new IllegalStateException("SHA-256 is unavailable", ex);
        }
    }

    private Object canonicalize(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> sorted = new TreeMap<>();
            map.forEach((k, v) -> sorted.put(String.valueOf(k), canonicalize(v)));
            return sorted;
        }
        if (value instanceof List<?> list) {
            return list.stream().map(this::canonicalize).toList();
        }
        return value;
    }

    private String prettyJson(Object value) {
        return jsonCodec.write(value);
    }

    private void writeZipEntry(ZipOutputStream zip, String name, String content) throws Exception {
        zip.putNextEntry(new ZipEntry(name));
        zip.write(content.getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }

    private ExecutionContext context() { return contextProvider.requireCurrent(); }
    private String text(Object v) { return v == null ? "" : v.toString(); }
    private String trimToNull(String v, int max) {
        if (v == null || v.isBlank()) return null;
        String t = v.trim();
        return t.length() > max ? t.substring(0, max) : t;
    }
    private String trimToMax(String v, int max) { return v.length() > max ? v.substring(0, max) : v; }
    private double decimal(Object value, double fallback) {
        try { return value == null ? fallback : Double.parseDouble(value.toString()); }
        catch (NumberFormatException ignored) { return fallback; }
    }
    @SuppressWarnings("unchecked")
    private Map<String, Object> map(Object value) {
        return value instanceof Map<?, ?> m ? new LinkedHashMap<>((Map<String, Object>) m) : new LinkedHashMap<>();
    }
    private List<?> list(Object value) { return value instanceof List<?> l ? l : List.of(); }
}
