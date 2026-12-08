package com.rhn.ai.application;

import com.rhn.platform.printing.api.PrintAuthoringDirectory;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintAuthoringCandidateStatus;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintAuthoringCandidateView;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintAuthoringContextView;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintAuthoringMediaView;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintAuthoringSourceKind;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintPreflightArtifactCommand;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintValidationIssueView;
import com.rhn.platform.printing.api.PrintDataContract;
import com.rhn.platform.printing.api.PrintFieldDefinition;
import com.rhn.shared.id.GlobalIds;
import com.rhn.shared.json.JsonCodec;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;

@Service
public class PrintTemplateAiService {
    static final String PROMPT_GEN_VERSION = "RHN-PRINT-GEN-V1";
    static final String PROMPT_PATCH_VERSION = "RHN-PRINT-PATCH-V1";
    static final String PROMPT_IMG_VERSION = "RHN-PRINT-IMG-V1";
    private static final int MAX_IMAGE_BYTES = 6 * 1024 * 1024;
    private static final Set<String> ALLOWED_IMAGE_MIME = Set.of("image/png", "image/jpeg", "image/webp");
    private static final Set<String> FLOW_TOP_KEYS = Set.of("paper", "title", "subtitle", "header", "footer", "watermark", "blocks");
    private static final Set<String> CANVAS_TOP_KEYS = Set.of("paper", "watermark", "elements");

    private final PrintAuthoringDirectory authoring;
    private final PrintTemplateAiModelGateway modelGateway;
    private final JsonCodec jsonCodec;

    public PrintTemplateAiService(PrintAuthoringDirectory authoring,
                                  PrintTemplateAiModelGateway modelGateway,
                                  JsonCodec jsonCodec) {
        this.authoring = authoring;
        this.modelGateway = modelGateway;
        this.jsonCodec = jsonCodec;
    }

    public PrintAiModelStatusView status() {
        var cap = modelGateway.capabilities();
        return new PrintAiModelStatusView(cap.textAvailable(), cap.visionAvailable(), cap.model(), cap.message());
    }

    public PrintAiGenerationResult generate(PrintAiGenerateCommand command) {
        if (command == null || command.documentDefinitionId() == null
                || command.prompt() == null || command.prompt().isBlank()) {
            throw badRequest("PRINT_AI_PROMPT_REQUIRED", "请填写打印模板制作需求");
        }
        PrintAuthoringContextView ctx = authoring.context(command.documentDefinitionId(), command.baselineDraftId());
        PrintAuthoringMediaView media = selectMedia(ctx, command.mediaProfileId());
        String aiRunId = "PAIR-" + GlobalIds.next();
        PrintDataContract contract = ctx.contract();

        String systemPrompt = """
                你是 RHN 医疗信息系统（HIS）打印模板架构师。
                你只能使用提供的字段目录（fields）与布局能力目录（capabilities）生成标准 JSON 模板配置。
                严格要求：
                1. 仅输出 JSON 对象：{"templateName": "...", "layoutSchema": "RHN_PRINT_FLOW_V2 或 RHN_PRINT_CANVAS_V2", "layout": {...}}。
                2. 所有字段 path 与 {{path}} 必须完全来自 fields；列表字段（dataType=LIST）只能用在 table / repeatGrid / list 中；所有 requiredInTemplate=true 字段必须呈现。
                3. 每个 block 或 element 必须有唯一短 id（如 pat_grid, rx_tbl）。
                4. 纸张尺寸 paper.widthMm / heightMm 必须与目标介质完全一致。
                5. 严禁包含脚本、SQL、表达式或真实患者信息。
                """;
        String userPayload = jsonCodec.write(Map.of(
                "requirement", command.prompt().trim(),
                "documentType", contract.documentType(),
                "layoutMode", contract.layoutMode(),
                "recommendedLayoutSchema", contract.starterLayoutSchema(),
                "targetMedia", media,
                "fields", contract.fields(),
                "capabilities", ctx.capabilities(),
                "starterReference", ctx.currentConfig()
        ));

        String rawModelOutput = modelGateway.completeJson(systemPrompt, userPayload, PROMPT_GEN_VERSION);
        ModelLayoutOutput parsed = parseModelLayout(rawModelOutput, contract, media);
        String artifactJson = wrapArtifact(ctx, media, parsed.templateName(), parsed.layoutSchema(),
                parsed.layout(), PrintAuthoringSourceKind.BUILTIN_AI_TEXT, status().model());

        PrintAuthoringCandidateView candidate = authoring.preflightArtifact(new PrintPreflightArtifactCommand(
                ctx.documentDefinitionId(), media.id(), PrintAuthoringSourceKind.BUILTIN_AI_TEXT,
                status().model(), command.baselineDraftId(), ctx.currentDraftRevision(),
                ctx.currentConfigHash(), aiRunId, PROMPT_GEN_VERSION, artifactJson, command.sampleKey()
        ));

        boolean selfRepaired = false;
        if (candidate.candidateStatus() == PrintAuthoringCandidateStatus.INVALID) {
            String repairPrompt = jsonCodec.write(Map.of(
                    "previousLayout", parsed.layout(),
                    "validationIssues", candidate.validationReport().issues(),
                    "instruction", "请严格修复以上校验错误并重新输出完整 JSON 对象"
            ));
            String repairedRaw = modelGateway.completeJson(systemPrompt, repairPrompt, PROMPT_GEN_VERSION);
            ModelLayoutOutput repairedParsed = parseModelLayout(repairedRaw, contract, media);
            String repairedArtifact = wrapArtifact(ctx, media, repairedParsed.templateName(), repairedParsed.layoutSchema(),
                    repairedParsed.layout(), PrintAuthoringSourceKind.BUILTIN_AI_TEXT, status().model());
            candidate = authoring.preflightArtifact(new PrintPreflightArtifactCommand(
                    ctx.documentDefinitionId(), media.id(), PrintAuthoringSourceKind.BUILTIN_AI_TEXT,
                    status().model(), command.baselineDraftId(), ctx.currentDraftRevision(),
                    ctx.currentConfigHash(), aiRunId, PROMPT_GEN_VERSION + "+REPAIR", repairedArtifact, command.sampleKey()
            ));
            selfRepaired = true;
        }

        return new PrintAiGenerationResult(aiRunId, PROMPT_GEN_VERSION, candidate, List.of(), List.of(), selfRepaired);
    }

    public PrintAiGenerationResult patch(PrintAiPatchCommand command) {
        if (command == null || command.draftId() == null || command.instruction() == null || command.instruction().isBlank()) {
            throw badRequest("PRINT_AI_PROMPT_REQUIRED", "局部修改必须提供草稿标识与修改说明");
        }
        PrintAuthoringContextView ctx = authoring.context(command.documentDefinitionId(), command.draftId());
        if (command.expectedRevision() != null && !command.expectedRevision().equals(ctx.currentDraftRevision())) {
            throw conflict("PRINT_BASELINE_CONFLICT", "草稿已被更新，请刷新当前快照后再让 AI 修改");
        }
        if (command.expectedConfigHash() != null && !command.expectedConfigHash().isBlank()
                && !command.expectedConfigHash().equals(ctx.currentConfigHash())) {
            throw conflict("PRINT_BASELINE_CONFLICT", "本地编辑快照与服务端基线不一致，请先保存或刷新后再试");
        }

        PrintAuthoringMediaView media = selectMedia(ctx, command.mediaProfileId());
        Map<String, Object> baseConfig = ctx.currentConfig();
        if (command.currentConfigJson() != null && !command.currentConfigJson().isBlank()) {
            try {
                baseConfig = jsonCodec.readObject(command.currentConfigJson());
            } catch (RuntimeException ex) {
                throw badRequest("PRINT_AI_CONFIG_INVALID", "当前画布配置 JSON 格式不合法");
            }
        }
        baseConfig = sanitizeTopLevelKeys(ctx.currentLayoutSchema(), baseConfig);

        String aiRunId = "PAIR-" + GlobalIds.next();
        String systemPrompt = """
                你是 RHN 打印模板局部精修助手。请基于当前模板 JSON 和用户指令，输出受限操作补丁（JSON）：
                {
                  "summary": "简短中文说明",
                  "operations": [
                    { "op": "UPDATE|ADD|REMOVE|MOVE|SET_HEADER|SET_FOOTER|SET_WATERMARK", "targetId": "元素或块id", "index": 0, "payload": { ... } }
                  ]
                }
                约束规则：
                1. 严格禁止修改业务契约、纸张尺寸或引用未在 fields 中存在的字段，严禁臆造 Schema 中不存在的字段名（例如禁止输出 showColumnHeader、hideTitle、hideHeader）。
                2. FLOW table 区块合法属性仅限：title、showTitle（表格标题显隐）、showHeader（表格列头显隐）、showRowIndex、rowIndexLabel、repeatHeader、headerShade、striped、borderStyle（HORIZONTAL|GRID|NONE）、density（COMPACT|NORMAL|COMFORTABLE）、fontSize、emptyText、endMarkerText、summaryRow、columns。
                3. 若用户要求“隐藏表头和列头”或“隐藏标题和表头”，必须同时设置 showTitle: false 与 showHeader: false（可搭配 repeatHeader: false），只能修改对应 table 块；当 selectedElementId 非空时，优先且仅更新该目标元素，严禁附带输出 SET_HEADER 或 SET_FOOTER。
                """;
        String userPayload = jsonCodec.write(Map.of(
                "instruction", command.instruction().trim(),
                "selectedElementId", command.selectedElementId() == null ? "" : command.selectedElementId(),
                "layoutSchema", ctx.currentLayoutSchema(),
                "currentConfig", baseConfig,
                "fields", ctx.contract().fields(),
                "capabilities", ctx.capabilities()
        ));

        String rawPatch = modelGateway.completeJson(systemPrompt, userPayload, PROMPT_PATCH_VERSION);
        PatchPlan plan = parsePatchPlan(rawPatch);
        PatchOutcome patched = applyPatchOperations(ctx.currentLayoutSchema(), baseConfig, plan.operations());

        String targetSchema = patched.upgradedSchema();
        String artifactJson = wrapArtifact(ctx, media,
                command.templateName() == null || command.templateName().isBlank()
                        ? ctx.documentName() + "（AI调整）" : command.templateName(),
                targetSchema, patched.config(), PrintAuthoringSourceKind.BUILTIN_AI_PATCH, status().model());

        PrintAuthoringCandidateView candidate = authoring.preflightArtifact(new PrintPreflightArtifactCommand(
                ctx.documentDefinitionId(), media.id(), PrintAuthoringSourceKind.BUILTIN_AI_PATCH,
                status().model(), command.draftId(), ctx.currentDraftRevision(),
                ctx.currentConfigHash(), aiRunId, PROMPT_PATCH_VERSION, artifactJson, command.sampleKey()
        ));

        return new PrintAiGenerationResult(aiRunId, PROMPT_PATCH_VERSION, candidate, patched.diffs(), List.of(), false);
    }

    public PrintAiGenerationResult generateFromImage(PrintAiImageCommand command) {
        if (command == null || command.documentDefinitionId() == null
                || command.imageBase64() == null || command.imageBase64().isBlank()) {
            throw badRequest("PRINT_AI_IMAGE_REQUIRED", "请先上传参考单据图片");
        }
        String mime = command.imageMimeType() == null ? "" : command.imageMimeType().trim().toLowerCase(Locale.ROOT);
        if (!ALLOWED_IMAGE_MIME.contains(mime)) {
            throw badRequest("PRINT_AI_IMAGE_UNSUPPORTED", "仅支持 PNG、JPG 或 WEBP 格式的参考图片");
        }
        byte[] decoded;
        try {
            decoded = Base64.getDecoder().decode(command.imageBase64().replaceAll("\\s+", ""));
        } catch (IllegalArgumentException ex) {
            throw badRequest("PRINT_AI_IMAGE_INVALID", "参考图片 Base64 编码无效");
        }
        if (decoded.length == 0 || decoded.length > MAX_IMAGE_BYTES) {
            throw badRequest("PRINT_AI_IMAGE_TOO_LARGE", "参考图片大小必须在 1B 到 6MB 之间");
        }

        PrintAuthoringContextView ctx = authoring.context(command.documentDefinitionId(), command.baselineDraftId());
        PrintAuthoringMediaView media = selectMedia(ctx, command.mediaProfileId());
        String aiRunId = "PAIR-" + GlobalIds.next();
        PrintDataContract contract = ctx.contract();

        String systemPrompt = """
                你是 RHN 医疗单据识图建模专家。请识别参考图中的静态标题/标签、信息栏、明细表、条码和签署区，严格映射为 RHN 模板 JSON：
                {
                  "templateName": "...",
                  "layoutSchema": "RHN_PRINT_FLOW_V2 或 RHN_PRINT_CANVAS_V2",
                  "layout": { ... },
                  "unresolvedMappings": [
                    { "detectedLabel": "图片中看到的标签", "suggestedPath": "", "reason": "当前业务契约未提供该字段" }
                  ]
                }
                严格规则：
                1. layout 顶层属性必须严格受限：FLOW_V2 仅允许 paper、header、blocks、footer、watermark；CANVAS_V2 仅允许 paper、watermark、elements。严禁输出 page、schemaVersion 等未受支持顶层属性。
                2. 必须覆盖 fields 中所有 required=true 的业务必显字段；即使参考图未体现某些必显字段，也必须按当前单据规范在信息栅格、正文区或签署区合理呈现，所有 {{path}} 与 path 只能使用 fields 中存在的路径。
                3. 忠实克制复刻：严格按参考图实际出现的栏目、顺序与版面密度生成，严禁把参考图中未出现的可选字段（如联系电话、用药史、辅助检查、健康宣教、随访复诊、独立生命体征全框表、多余明细大表、未出现的药师签字栏等）强行塞入模板，尽量保持与参考图一致的页数。
                4. 视觉样式精确对应：
                   - 双行抬头（医院名 + 单据名）使用 header.organizationPath + header.title；若参考图标题与下方信息之间没有横线，必须显式设置 header.border: { bottom: false }（或 showDivider: false）；任何块需要独立上/下/左/右边框时均可使用通用 border 对象（top/right/bottom/left/style/widthPt/color）；
                   - 无框多列信息栏用 fieldGrid 设 borderStyle: "NONE"（下方可配 divider 分隔线），不要擅自套 GRID 全框线；
                   - 传统纸质病历逐行栏目（主诉/现病史/既往史/过敏史/体格检查/初步诊断/处置治疗等）使用 section 设 style: "LABELED"（无边框左标签同行展示）；
                   - 样张中合并展示的复合栏目（如个人/家族/婚育史、体格检查内嵌脉搏/血压/身高/体重/BMI与专科检查）优先用单个 section 的 template 拼接，避免拆散成多块撑破页数；
                   - 样张中“处置治疗”以逐行紧凑文本展示检查项目与药品时，优先使用 section(style: "LABELED", path: "orders.treatmentSummary")，不要强行拆成两张占满页面的明细表格。
                5. 生成前必须逐项核对完整 fields 目录（尤其是生命体征 content.vitalSigns.*、专科检查、个人/家族/婚育史及 orders.* 等分组字段），凡 fields 中已存在同义字段的严禁放入 unresolvedMappings。
                6. 当样张中的单个展示项对应契约中的多个字段时（例如“血压”对应收缩压与舒张压），可使用 template 组合表达（如 {{content.vitalSigns.systolic}}/{{content.vitalSigns.diastolic}} mmHg），不要判为未提供字段。
                7. 参考图中确实在本院 fields 契约不存在的多余栏位/专有字段，不要乱绑近似字段，也不要写死示例患者/药品内容，统一记录在 unresolvedMappings 中供人工确认。
                8. 可参考 starterReference 的合法结构保持块类型与属性名完全正确。
                """;
        List<Map<String, Object>> compactFields = compactFieldCatalog(contract.fields());
        Map<String, Object> userPayload = new LinkedHashMap<>();
        userPayload.put("note", command.prompt() == null ? "" : command.prompt().trim());
        userPayload.put("documentType", contract.documentType());
        userPayload.put("layoutMode", contract.layoutMode());
        userPayload.put("recommendedLayoutSchema", contract.starterLayoutSchema());
        userPayload.put("targetMedia", media);
        userPayload.put("fields", compactFields);
        userPayload.put("capabilities", ctx.capabilities());
        userPayload.put("starterReference", ctx.currentConfig() == null ? Map.of() : ctx.currentConfig());
        String userText = jsonCodec.write(userPayload);

        String raw = modelGateway.completeVisionJson(systemPrompt, userText, mime,
                Base64.getEncoder().encodeToString(decoded), PROMPT_IMG_VERSION);
        ModelLayoutOutput parsed = parseModelLayout(raw, contract, media);
        UnresolvedReconciliation reconciled = reconcileUnresolvedMappings(parseUnresolved(raw), contract.fields());

        String artifactJson = wrapArtifact(ctx, media, parsed.templateName(), parsed.layoutSchema(),
                parsed.layout(), PrintAuthoringSourceKind.BUILTIN_AI_IMAGE, status().model());
        List<String> unresolvedNotes = reconciled.remaining().stream()
                .map(u -> "参考图区域“" + u.detectedLabel() + "”无法确定字段映射：" + u.reason())
                .toList();
        PrintAuthoringCandidateView candidate = authoring.preflightArtifact(new PrintPreflightArtifactCommand(
                ctx.documentDefinitionId(), media.id(), PrintAuthoringSourceKind.BUILTIN_AI_IMAGE,
                status().model(), command.baselineDraftId(), ctx.currentDraftRevision(),
                ctx.currentConfigHash(), aiRunId, PROMPT_IMG_VERSION, artifactJson, command.sampleKey(), unresolvedNotes
        ));

        boolean selfRepaired = false;
        List<PrintValidationIssueView> blockingIssues = candidate.candidateStatus() == PrintAuthoringCandidateStatus.INVALID
                ? candidate.validationReport().issues().stream()
                        .filter(i -> i.severity() == PrintAuthoringDirectory.PrintValidationSeverity.ERROR)
                        .toList()
                : List.of();
        if (!blockingIssues.isEmpty() || !reconciled.recoveredHints().isEmpty()) {
            Map<String, Object> repairPayload = new LinkedHashMap<>();
            repairPayload.put("previousLayout", parsed.layout());
            if (!blockingIssues.isEmpty()) {
                repairPayload.put("validationIssues", blockingIssues);
            }
            if (!reconciled.recoveredHints().isEmpty()) {
                repairPayload.put("recoveredFieldMappings", reconciled.recoveredHints());
            }
            repairPayload.put("fields", compactFields);
            repairPayload.put("starterReference", ctx.currentConfig() == null ? Map.of() : ctx.currentConfig());
            repairPayload.put("instruction", "请修复以上校验阻断错误（如有），并将 recoveredFieldMappings 中已确认存在于业务契约的字段使用对应 matchedPaths / suggestedTemplate 补绑到 layout 的合适位置，仅使用合法顶层属性与 fields 路径，重新输出完整 JSON 对象：{\"templateName\":\"...\",\"layoutSchema\":\"...\",\"layout\":{...}}");
            String repairedRaw = modelGateway.completeJson(systemPrompt, jsonCodec.write(repairPayload), PROMPT_IMG_VERSION + "+REPAIR");
            ModelLayoutOutput repairedParsed = parseModelLayout(repairedRaw, contract, media);
            String repairedArtifact = wrapArtifact(ctx, media, repairedParsed.templateName(), repairedParsed.layoutSchema(),
                    repairedParsed.layout(), PrintAuthoringSourceKind.BUILTIN_AI_IMAGE, status().model());
            candidate = authoring.preflightArtifact(new PrintPreflightArtifactCommand(
                    ctx.documentDefinitionId(), media.id(), PrintAuthoringSourceKind.BUILTIN_AI_IMAGE,
                    status().model(), command.baselineDraftId(), ctx.currentDraftRevision(),
                    ctx.currentConfigHash(), aiRunId, PROMPT_IMG_VERSION + "+REPAIR", repairedArtifact, command.sampleKey(), unresolvedNotes
            ));
            selfRepaired = true;
        }

        return new PrintAiGenerationResult(aiRunId, PROMPT_IMG_VERSION, candidate, List.of(), reconciled.remaining(), selfRepaired);
    }

    // ==================== PARSING & PATCH HELPERS ====================

    private ModelLayoutOutput parseModelLayout(String rawJson, PrintDataContract contract, PrintAuthoringMediaView media) {
        Map<String, Object> root;
        try {
            root = jsonCodec.readObject(rawJson);
        } catch (RuntimeException ex) {
            throw badRequest("PRINT_AI_OUTPUT_INVALID", "AI 返回的内容不是合法 JSON：" + ex.getMessage());
        }
        Map<String, Object> layout = root.containsKey("layout") ? map(root.get("layout")) : root;
        if (layout.isEmpty()) {
            throw badRequest("PRINT_AI_OUTPUT_INVALID", "AI 输出缺少 layout 定义");
        }
        String schema = text(root.get("layoutSchema"));
        if (schema.isBlank()) schema = contract.starterLayoutSchema();
        if (!layout.containsKey("paper") && layout.containsKey("page")) {
            layout.put("paper", layout.get("page"));
        }
        layout.remove("page");
        Map<String, Object> paper = new LinkedHashMap<>(map(layout.get("paper")));
        paper.put("widthMm", media.widthMm());
        paper.put("heightMm", media.heightMm() != null ? media.heightMm() : decimal(paper.get("heightMm"), 140));
        if (!paper.containsKey("marginTopMm")) paper.put("marginTopMm", media.marginTopMm());
        if (!paper.containsKey("marginRightMm")) paper.put("marginRightMm", media.marginRightMm());
        if (!paper.containsKey("marginBottomMm")) paper.put("marginBottomMm", media.marginBottomMm());
        if (!paper.containsKey("marginLeftMm")) paper.put("marginLeftMm", media.marginLeftMm());
        layout.put("paper", paper);
        layout = sanitizeTopLevelKeys(schema, layout);

        String name = text(root.get("templateName"));
        if (name.isBlank()) name = contract.documentType() + " AI 模板";
        return new ModelLayoutOutput(name, schema, layout);
    }

    private List<Map<String, Object>> compactFieldCatalog(List<PrintFieldDefinition> fields) {
        List<Map<String, Object>> catalog = new ArrayList<>();
        for (PrintFieldDefinition f : fields) {
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("path", f.path());
            entry.put("label", f.label());
            entry.put("group", f.group());
            if (f.requiredInTemplate()) {
                entry.put("required", true);
            }
            if (!f.allowedFormats().isEmpty()) {
                entry.put("formats", f.allowedFormats());
            }
            if (!f.itemFields().isEmpty()) {
                List<Map<String, Object>> items = new ArrayList<>();
                for (PrintFieldDefinition item : f.itemFields()) {
                    Map<String, Object> itemEntry = new LinkedHashMap<>();
                    itemEntry.put("path", item.path());
                    itemEntry.put("label", item.label());
                    if (!item.allowedFormats().isEmpty()) {
                        itemEntry.put("formats", item.allowedFormats());
                    }
                    items.add(itemEntry);
                }
                entry.put("itemFields", items);
            }
            catalog.add(entry);
        }
        return catalog;
    }

    private UnresolvedReconciliation reconcileUnresolvedMappings(List<PrintAiUnresolvedMapping> unresolved,
                                                               List<PrintFieldDefinition> fields) {
        if (unresolved.isEmpty() || fields.isEmpty()) {
            return new UnresolvedReconciliation(unresolved, List.of());
        }
        List<PrintAiUnresolvedMapping> remaining = new ArrayList<>();
        List<Map<String, Object>> recovered = new ArrayList<>();

        String sysPath = fields.stream().map(PrintFieldDefinition::path)
                .filter(p -> p.equals("systolic") || p.endsWith(".systolic")).findFirst().orElse(null);
        String diaPath = fields.stream().map(PrintFieldDefinition::path)
                .filter(p -> p.equals("diastolic") || p.endsWith(".diastolic")).findFirst().orElse(null);
        String treatmentSummaryPath = fields.stream().map(PrintFieldDefinition::path)
                .filter(p -> "orders.treatmentSummary".equals(p)).findFirst().orElse(null);

        for (PrintAiUnresolvedMapping item : unresolved) {
            String normDetected = normalizeFieldLabel(item.detectedLabel());
            if (!normDetected.isEmpty() && (normDetected.contains("处置治疗") || normDetected.contains("诊疗处置"))
                    && treatmentSummaryPath != null) {
                Map<String, Object> hint = new LinkedHashMap<>();
                hint.put("detectedLabel", item.detectedLabel());
                hint.put("matchedPaths", List.of(treatmentSummaryPath));
                hint.put("suggestedTemplate", "{{" + treatmentSummaryPath + "}}");
                recovered.add(hint);
                continue;
            }
            if (!normDetected.isEmpty() && (normDetected.contains("血压") || "bp".equals(normDetected))
                    && sysPath != null && diaPath != null) {
                Map<String, Object> hint = new LinkedHashMap<>();
                hint.put("detectedLabel", item.detectedLabel());
                hint.put("matchedPaths", List.of(sysPath, diaPath));
                hint.put("suggestedTemplate", "{{" + sysPath + "}}/{{" + diaPath + "}} mmHg");
                recovered.add(hint);
                continue;
            }

            List<String> matchedPaths = new ArrayList<>();
            if (!normDetected.isEmpty()) {
                for (PrintFieldDefinition f : fields) {
                    String normField = normalizeFieldLabel(f.label());
                    if (normField.isEmpty()) continue;
                    boolean matches = normDetected.equals(normField)
                            || (normField.length() >= 2 && normDetected.contains(normField))
                            || (normDetected.length() >= 2 && normField.contains(normDetected));
                    if (matches) {
                        matchedPaths.add(f.path());
                    }
                }
            }
            if (!matchedPaths.isEmpty()) {
                Map<String, Object> hint = new LinkedHashMap<>();
                hint.put("detectedLabel", item.detectedLabel());
                hint.put("matchedPaths", matchedPaths);
                hint.put("suggestedTemplate", "{{" + matchedPaths.getFirst() + "}}");
                recovered.add(hint);
            } else {
                remaining.add(item);
            }
        }
        return new UnresolvedReconciliation(List.copyOf(remaining), List.copyOf(recovered));
    }

    private static String normalizeFieldLabel(String raw) {
        if (raw == null || raw.isBlank()) return "";
        return raw.replaceAll("[（(][^）)]*[）)]", "")
                .replaceAll("[\\s:：/·,，.。\\-—_]+", "")
                .toLowerCase(Locale.ROOT);
    }

    private List<PrintAiUnresolvedMapping> parseUnresolved(String rawJson) {
        try {
            Map<String, Object> root = jsonCodec.readObject(rawJson);
            List<PrintAiUnresolvedMapping> list = new ArrayList<>();
            for (Object item : list(root.get("unresolvedMappings"))) {
                Map<String, Object> m = map(item);
                list.add(new PrintAiUnresolvedMapping(text(m.get("detectedLabel")),
                        text(m.get("suggestedPath")), text(m.get("reason"))));
            }
            return List.copyOf(list);
        } catch (RuntimeException ignored) {
            return List.of();
        }
    }

    private PatchPlan parsePatchPlan(String rawJson) {
        try {
            Map<String, Object> root = jsonCodec.readObject(rawJson);
            List<Map<String, Object>> ops = new ArrayList<>();
            for (Object op : list(root.get("operations"))) ops.add(map(op));
            if (ops.isEmpty()) throw badRequest("PRINT_AI_OUTPUT_INVALID", "AI 未生成任何可执行的局部修改操作");
            return new PatchPlan(text(root.get("summary")), ops);
        } catch (com.rhn.shared.api.BusinessException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            throw badRequest("PRINT_AI_OUTPUT_INVALID", "AI 局部修改补丁格式无效");
        }
    }

    private PatchOutcome applyPatchOperations(String layoutSchema, Map<String, Object> currentConfig,
                                              List<Map<String, Object>> operations) {
        Map<String, Object> next = jsonCodec.readObject(jsonCodec.write(currentConfig));
        List<PrintAiDiffEntry> diffs = new ArrayList<>();
        boolean isFlow = layoutSchema.contains("FLOW");
        String listKey = isFlow ? "blocks" : "elements";
        List<Map<String, Object>> items = new ArrayList<>();
        for (Object item : list(next.get(listKey))) items.add(map(item));

        for (Map<String, Object> opNode : operations) {
            String op = text(opNode.get("op")).toUpperCase(Locale.ROOT);
            String targetId = text(opNode.get("targetId"));
            Map<String, Object> payload = map(opNode.get("payload"));
            switch (op) {
                case "SET_HEADER" -> {
                    next.put("header", payload);
                    diffs.add(new PrintAiDiffEntry(PrintAiDiffKind.HEADER, "header", "更新页眉配置"));
                }
                case "SET_FOOTER" -> {
                    next.put("footer", payload);
                    diffs.add(new PrintAiDiffEntry(PrintAiDiffKind.FOOTER, "footer", "更新页脚配置"));
                }
                case "SET_WATERMARK" -> {
                    next.put("watermark", payload);
                    diffs.add(new PrintAiDiffEntry(PrintAiDiffKind.WATERMARK, "watermark", "更新水印配置"));
                }
                case "ADD" -> {
                    int idx = opNode.containsKey("index") ? Math.max(0, Math.min(items.size(), integer(opNode.get("index"), items.size()))) : items.size();
                    if (text(payload.get("id")).isBlank()) payload.put("id", "el_" + (items.size() + 1));
                    if (isFlow && "table".equals(text(payload.get("type")))) {
                        normalizeTablePatchPayload(payload);
                    }
                    items.add(idx, payload);
                    diffs.add(new PrintAiDiffEntry(PrintAiDiffKind.ADD, text(payload.get("id")), "新增元素 " + text(payload.get("type"))));
                }
                case "UPDATE" -> {
                    int idx = findById(items, targetId);
                    if (idx < 0) throw badRequest("PRINT_AI_PATCH_TARGET_MISSING", "未找到待修改的元素 ID：" + targetId);
                    Map<String, Object> existing = items.get(idx);
                    if (isFlow && "table".equals(text(existing.get("type")))) {
                        normalizeTablePatchPayload(payload);
                    }
                    Map<String, Object> merged = new LinkedHashMap<>(existing);
                    merged.putAll(payload);
                    merged.put("id", targetId);
                    items.set(idx, merged);
                    diffs.add(new PrintAiDiffEntry(PrintAiDiffKind.UPDATE, targetId, "修改属性 " + String.join(",", payload.keySet())));
                }
                case "REMOVE" -> {
                    int idx = findById(items, targetId);
                    if (idx < 0) throw badRequest("PRINT_AI_PATCH_TARGET_MISSING", "未找到待删除的元素 ID：" + targetId);
                    items.remove(idx);
                    diffs.add(new PrintAiDiffEntry(PrintAiDiffKind.REMOVE, targetId, "移除元素 " + targetId));
                }
                case "MOVE" -> {
                    int idx = findById(items, targetId);
                    if (idx < 0) throw badRequest("PRINT_AI_PATCH_TARGET_MISSING", "未找到待移动的元素 ID：" + targetId);
                    Map<String, Object> moved = items.remove(idx);
                    int toIdx = Math.max(0, Math.min(items.size(), integer(opNode.get("index"), idx)));
                    items.add(toIdx, moved);
                    diffs.add(new PrintAiDiffEntry(PrintAiDiffKind.MOVE, targetId, "移动至位置 " + (toIdx + 1)));
                }
                default -> throw badRequest("PRINT_AI_PATCH_UNSUPPORTED", "不支持的局部修改操作：" + op);
            }
        }
        next.put(listKey, items);
        String upgradedSchema = "RHN_PRINT_FLOW_V1".equals(layoutSchema) ? "RHN_PRINT_FLOW_V2"
                : "RHN_PRINT_CANVAS_V1".equals(layoutSchema) ? "RHN_PRINT_CANVAS_V2" : layoutSchema;
        return new PatchOutcome(upgradedSchema, sanitizeTopLevelKeys(upgradedSchema, next), List.copyOf(diffs));
    }

    private Map<String, Object> sanitizeTopLevelKeys(String layoutSchema, Map<String, Object> source) {
        Set<String> allowed = layoutSchema != null && layoutSchema.contains("CANVAS") ? CANVAS_TOP_KEYS : FLOW_TOP_KEYS;
        Map<String, Object> cleaned = new LinkedHashMap<>();
        if (source == null) return cleaned;
        source.forEach((k, v) -> {
            if (allowed.contains(k) && v != null) cleaned.put(k, v);
        });
        return cleaned;
    }

    private void normalizeTablePatchPayload(Map<String, Object> payload) {
        if (payload.containsKey("showColumnHeader")) {
            Object colHdr = payload.remove("showColumnHeader");
            if (payload.containsKey("showHeader") && !payload.containsKey("showTitle")) {
                payload.put("showTitle", payload.get("showHeader"));
            }
            payload.put("showHeader", colHdr);
        }
        if (payload.containsKey("hideTitle")) {
            Object hide = payload.remove("hideTitle");
            if (hide instanceof Boolean b && !payload.containsKey("showTitle")) payload.put("showTitle", !b);
        }
        if (payload.containsKey("hideHeader")) {
            Object hide = payload.remove("hideHeader");
            if (hide instanceof Boolean b && !payload.containsKey("showHeader")) payload.put("showHeader", !b);
        }
        if (payload.containsKey("hideColumnHeader")) {
            Object hide = payload.remove("hideColumnHeader");
            if (hide instanceof Boolean b && !payload.containsKey("showHeader")) payload.put("showHeader", !b);
        }
    }

    private int findById(List<Map<String, Object>> items, String id) {
        if (id.isBlank()) return -1;
        for (int i = 0; i < items.size(); i++) {
            if (id.equals(text(items.get(i).get("id")))) return i;
        }
        return -1;
    }

    private String wrapArtifact(PrintAuthoringContextView ctx, PrintAuthoringMediaView media, String templateName,
                                String layoutSchema, Map<String, Object> layout,
                                PrintAuthoringSourceKind kind, String modelName) {
        PrintDataContract c = ctx.contract();
        Map<String, Object> artifact = new LinkedHashMap<>();
        artifact.put("artifactVersion", PrintAuthoringDirectory.ARTIFACT_VERSION);
        artifact.put("artifactId", "RHN-AI-" + GlobalIds.next());
        artifact.put("business", Map.of(
                "taskCode", c.taskCode(),
                "documentType", c.documentType(),
                "payloadSchema", c.payloadSchema(),
                "schemaVersion", c.schemaVersion(),
                "contractHash", c.contractHash()
        ));
        artifact.put("template", Map.of("name", templateName));
        artifact.put("layoutSchema", layoutSchema);
        artifact.put("capabilities", Map.of("version", ctx.capabilities().version(), "required", List.of()));
        artifact.put("media", Map.of(
                "mediaCode", media.mediaCode(),
                "widthMm", media.widthMm(),
                "heightMm", media.heightMm() != null ? media.heightMm() : decimal(map(layout.get("paper")).get("heightMm"), 140)
        ));
        artifact.put("layout", layout);
        artifact.put("provenance", Map.of("kind", kind.name(), "tool", modelName == null ? "RHN_BUILTIN_AI" : modelName));
        return jsonCodec.write(artifact);
    }

    private PrintAuthoringMediaView selectMedia(PrintAuthoringContextView ctx, Long mediaProfileId) {
        if (mediaProfileId != null) {
            return ctx.mediaProfiles().stream()
                    .filter(m -> m.id().equals(mediaProfileId))
                    .findFirst()
                    .orElse(ctx.mediaProfiles().getFirst());
        }
        return ctx.mediaProfiles().getFirst();
    }

    private String text(Object v) { return v == null ? "" : v.toString(); }
    private int integer(Object v, int fallback) {
        try { return v == null ? fallback : Integer.parseInt(v.toString()); }
        catch (NumberFormatException ignored) { return fallback; }
    }
    private double decimal(Object v, double fallback) {
        try { return v == null ? fallback : Double.parseDouble(v.toString()); }
        catch (NumberFormatException ignored) { return fallback; }
    }
    @SuppressWarnings("unchecked")
    private Map<String, Object> map(Object v) { return v instanceof Map<?, ?> m ? new LinkedHashMap<>((Map<String, Object>) m) : new LinkedHashMap<>(); }
    private List<?> list(Object v) { return v instanceof List<?> l ? l : List.of(); }

    public enum PrintAiDiffKind { ADD, UPDATE, REMOVE, MOVE, HEADER, FOOTER, WATERMARK }
    public record PrintAiModelStatusView(boolean textAvailable, boolean visionAvailable, String model, String message) {}
    public record PrintAiDiffEntry(PrintAiDiffKind kind, String elementId, String summary) {}
    public record PrintAiUnresolvedMapping(String detectedLabel, String suggestedPath, String reason) {}
    public record PrintAiGenerationResult(String aiRunId, String promptVersion, PrintAuthoringCandidateView candidate,
                                          List<PrintAiDiffEntry> diffs, List<PrintAiUnresolvedMapping> unresolvedMappings,
                                          boolean selfRepaired) {}
    public record PrintAiGenerateCommand(Long documentDefinitionId, Long mediaProfileId, Long baselineDraftId,
                                         String prompt, String sampleKey) {}
    public record PrintAiPatchCommand(Long documentDefinitionId, Long draftId, Long mediaProfileId,
                                      Long expectedRevision, String expectedConfigHash,
                                      String selectedElementId, String instruction,
                                      String templateName, String sampleKey, String currentConfigJson) {
        public PrintAiPatchCommand(Long documentDefinitionId, Long draftId, Long mediaProfileId,
                                   Long expectedRevision, String expectedConfigHash,
                                   String selectedElementId, String instruction,
                                   String templateName, String sampleKey) {
            this(documentDefinitionId, draftId, mediaProfileId, expectedRevision, expectedConfigHash,
                    selectedElementId, instruction, templateName, sampleKey, null);
        }
    }
    public record PrintAiImageCommand(Long documentDefinitionId, Long mediaProfileId, Long baselineDraftId,
                                      String imageMimeType, String imageBase64, String prompt, String sampleKey) {}

    private record ModelLayoutOutput(String templateName, String layoutSchema, Map<String, Object> layout) {}
    private record PatchPlan(String summary, List<Map<String, Object>> operations) {}
    private record PatchOutcome(String upgradedSchema, Map<String, Object> config, List<PrintAiDiffEntry> diffs) {}
    private record UnresolvedReconciliation(List<PrintAiUnresolvedMapping> remaining, List<Map<String, Object>> recoveredHints) {}
}
