package com.rhn.platform.printing.application;

import com.rhn.platform.printing.api.PrintDataContract;
import com.rhn.platform.printing.api.PrintFieldDataType;
import com.rhn.platform.printing.api.PrintFieldDefinition;
import com.rhn.platform.printing.domain.PrintDocumentDefinition;
import com.rhn.platform.printing.domain.PrintMediaProfile;
import com.rhn.shared.json.JsonCodec;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

import static com.rhn.shared.api.BusinessErrors.badRequest;

@Component
class PrintLayoutValidator {
    static final String CONTROLLED_SCHEMA = "RHN_PRINT_LAYOUT_V1";
    private static final int MAX_DEPTH = 12;
    private static final int MAX_PAGES = 20;
    private static final Set<String> CANVAS_V1_TYPES = Set.of("text", "line", "box", "barcode");
    private static final Set<String> CANVAS_V2_TYPES = Set.of("text", "line", "box", "barcode", "qrcode", "list");
    private static final Set<String> FLOW_V1_TYPES = Set.of("fieldGrid", "section", "table", "signature", "text", "images");
    private static final Set<String> FLOW_V2_TYPES = Set.of("fieldGrid", "section", "table", "repeatGrid", "divider",
            "text", "signature", "images", "qrcode", "pageBreak");
    private static final Set<String> ALIGNMENTS = Set.of("", "LEFT", "CENTER", "RIGHT");
    private static final Set<String> FORMATTERS = Set.of("", "DATE", "DATETIME", "AMOUNT_2", "AMOUNT_CN",
            "GENDER", "UNIT_CN", "AGE", "JOIN_DIAGNOSES", "EMPTY_DASH", "EMPTY_UNRECORDED", "EMPTY_BLANK");
    private static final Set<String> CONDITION_OPS = Set.of("NOT_EMPTY", "EMPTY", "EQ", "NEQ", "IN");
    private static final Set<String> FLOW_TOP_KEYS = Set.of("paper", "title", "subtitle", "header", "footer", "watermark", "blocks");
    private static final Set<String> CANVAS_TOP_KEYS = Set.of("paper", "watermark", "elements");

    private final JsonCodec jsonCodec;
    private final PrintDataContractRegistry contractRegistry;
    private final ConfigurablePdfRenderer renderer;

    PrintLayoutValidator(JsonCodec jsonCodec) {
        this(jsonCodec, null, null);
    }

    @Autowired
    PrintLayoutValidator(JsonCodec jsonCodec, PrintDataContractRegistry contractRegistry,
                         ConfigurablePdfRenderer renderer) {
        this.jsonCodec = jsonCodec;
        this.contractRegistry = contractRegistry;
        this.renderer = renderer;
    }

    Map<String, Object> validate(String layoutSchema, String configJson, PrintDocumentDefinition definition,
                                 PrintMediaProfile media) {
        if (configJson == null || configJson.isBlank() || configJson.length() > 200_000) {
            throw badRequest("PRINT_LAYOUT_CONFIG_INVALID", "模板配置不能为空且不能超过 200KB");
        }
        Map<String, Object> config = parseStrict(configJson);

        if (requiresFixedOrderRows(definition) && !ConfigurablePdfRenderer.CANVAS_V2_SCHEMA.equals(layoutSchema)) {
            throw badRequest("PRINT_LAYOUT_MODE_MISMATCH", "住院医嘱单必须使用固定表格画布");
        }
        if (CONTROLLED_SCHEMA.equals(layoutSchema)) {
            rejectExecutableText(config);
            return config;
        }

        boolean v2 = ConfigurablePdfRenderer.FLOW_V2_SCHEMA.equals(layoutSchema)
                || ConfigurablePdfRenderer.CANVAS_V2_SCHEMA.equals(layoutSchema);
        boolean outpatient = OutpatientDocumentPdfRenderer.SCHEMA.equals(layoutSchema);
        boolean canvasMode = "CANVAS".equals(definition.layoutMode());
        boolean schemaMatchesMode = canvasMode
                ? (ConfigurablePdfRenderer.CANVAS_SCHEMA.equals(layoutSchema) || ConfigurablePdfRenderer.CANVAS_V2_SCHEMA.equals(layoutSchema))
                : (ConfigurablePdfRenderer.FLOW_SCHEMA.equals(layoutSchema) || ConfigurablePdfRenderer.FLOW_V2_SCHEMA.equals(layoutSchema));

        if (outpatient && !OutpatientDocumentPdfRenderer.TYPES.contains(definition.documentType())) {
            throw badRequest("PRINT_LAYOUT_MODE_MISMATCH", "门诊纸质单据模板不支持该文档类型");
        }
        if (!outpatient && !schemaMatchesMode) {
            throw badRequest("PRINT_LAYOUT_MODE_MISMATCH", "布局协议与单据定义的布局模式不一致");
        }

        Map<String, Object> paper = map(config.get("paper"));
        double width = decimal(paper.get("widthMm"), -1);
        double height = decimal(paper.get("heightMm"), -1);
        if (Math.abs(width - media.widthMm().doubleValue()) > 0.11
                || (media.heightMm() != null && Math.abs(height - media.heightMm().doubleValue()) > 0.11)) {
            throw badRequest("PRINT_LAYOUT_MEDIA_MISMATCH", "模板纸张尺寸必须与所选介质一致");
        }
        if (outpatient) {
            double margin = decimal(paper.get("marginMm"), -1);
            if (width < 140 || height < 140 || margin < 8 || margin * 2 >= Math.min(width, height)) {
                throw badRequest("PRINT_LAYOUT_MEDIA_MISMATCH", "门诊纸质单据纸张至少为 140mm，页边距至少为 8mm 且不能超出纸张");
            }
            rejectExecutableText(config);
            return config;
        }

        if (!v2) {
            if (ConfigurablePdfRenderer.CANVAS_SCHEMA.equals(layoutSchema)) validateCanvasV1(config, width, height);
            else validateFlowV1(config);
            return config;
        }

        ValidationReport report = inspectV2(layoutSchema, config, definition, media, null);
        report.issues().stream()
                .filter(issue -> "ERROR".equals(issue.severity()))
                .findFirst()
                .ifPresent(first -> {
                    throw badRequest(first.code(), first.message());
                });
        return config;
    }

    ValidationReport inspect(String layoutSchema, String configJson, PrintDocumentDefinition definition,
                             PrintMediaProfile media, Map<String, Object> sampleData) {
        if (configJson == null || configJson.isBlank() || configJson.length() > 200_000) {
            return invalidSingle("PRINT_LAYOUT_CONFIG_INVALID", "", "$", "模板配置不能为空且不能超过 200KB");
        }
        Map<String, Object> config;
        try {
            config = parseStrict(configJson);
        } catch (com.rhn.shared.api.BusinessException ex) {
            return invalidSingle(ex.code(), "", "$", ex.getMessage());
        }

        if (CONTROLLED_SCHEMA.equals(layoutSchema) || OutpatientDocumentPdfRenderer.SCHEMA.equals(layoutSchema)) {
            try {
                validate(layoutSchema, configJson, definition, media);
                String normalized = jsonCodec.write(canonicalize(config));
                return new ValidationReport(true, 1, normalized, sha256(normalized), List.of());
            } catch (com.rhn.shared.api.BusinessException ex) {
                return invalidSingle(ex.code(), "", "$", ex.getMessage());
            }
        }

        boolean v2 = ConfigurablePdfRenderer.FLOW_V2_SCHEMA.equals(layoutSchema)
                || ConfigurablePdfRenderer.CANVAS_V2_SCHEMA.equals(layoutSchema);
        if (!v2) {
            try {
                validate(layoutSchema, configJson, definition, media);
                int pages = 1;
                List<ValidationIssue> issues = new ArrayList<>();
                if (renderer != null && renderer.supports(layoutSchema)) {
                    Map<String, Object> sample = resolveSample(definition.documentType(), sampleData);
                    var res = renderer.renderWithInspection(layoutSchema, configJson, sample);
                    pages = res.pageCount();
                }
                String normalized = jsonCodec.write(canonicalize(config));
                return new ValidationReport(true, pages, normalized, sha256(normalized), List.copyOf(issues));
            } catch (com.rhn.shared.api.BusinessException ex) {
                return invalidSingle(ex.code(), "", "$", ex.getMessage());
            }
        }

        return inspectV2(layoutSchema, config, definition, media, sampleData);
    }

    private ValidationReport inspectV2(String layoutSchema, Map<String, Object> config,
                                       PrintDocumentDefinition definition, PrintMediaProfile media,
                                       Map<String, Object> sampleData) {
        List<ValidationIssue> issues = new ArrayList<>();
        boolean canvasMode = "CANVAS".equals(definition.layoutMode());
        boolean isCanvasSchema = ConfigurablePdfRenderer.CANVAS_V2_SCHEMA.equals(layoutSchema);
        if (canvasMode != isCanvasSchema) {
            issues.add(error("PRINT_LAYOUT_MODE_MISMATCH", "", "$", "布局协议与单据定义的布局模式不一致"));
        }
        if (maxDepth(config, 0) > MAX_DEPTH) {
            issues.add(error("PRINT_LAYOUT_DEPTH_EXCEEDED", "", "$", "模板配置嵌套深度超过限制（最多 12 层）"));
        }
        if (containsExecutable(config)) {
            issues.add(error("PRINT_LAYOUT_EXECUTABLE_CONTENT", "", "$", "模板不允许包含脚本、SQL 或表达式代码"));
        }

        Set<String> allowedTop = isCanvasSchema ? CANVAS_TOP_KEYS : FLOW_TOP_KEYS;
        for (String key : config.keySet()) {
            if (!allowedTop.contains(key)) {
                issues.add(error("PRINT_LAYOUT_UNKNOWN_PROPERTY", "", "$." + key, "包含未受支持的顶层配置属性：" + key));
            }
        }

        Map<String, Object> paper = map(config.get("paper"));
        double width = decimal(paper.get("widthMm"), -1);
        double height = decimal(paper.get("heightMm"), -1);
        if (Math.abs(width - media.widthMm().doubleValue()) > 0.11
                || (media.heightMm() != null && Math.abs(height - media.heightMm().doubleValue()) > 0.11)) {
            issues.add(error("PRINT_LAYOUT_MEDIA_MISMATCH", "", "$.paper", "模板纸张尺寸必须与所选介质一致"));
        }
        if (isCanvasSchema && height < 20) {
            issues.add(error("PRINT_CANVAS_HEIGHT_REQUIRED", "", "$.paper.heightMm", "画布模板必须设置有效纸张高度（至少 20mm）"));
        }
        double mLeft = decimal(paper.get("marginLeftMm"), decimal(paper.get("marginMm"), 0));
        double mRight = decimal(paper.get("marginRightMm"), decimal(paper.get("marginMm"), 0));
        double mTop = decimal(paper.get("marginTopMm"), decimal(paper.get("marginMm"), 0));
        double mBottom = decimal(paper.get("marginBottomMm"), decimal(paper.get("marginMm"), 0));
        if (mLeft < 0 || mRight < 0 || mTop < 0 || mBottom < 0 || mLeft + mRight >= width || (height > 0 && mTop + mBottom >= height)) {
            issues.add(error("PRINT_LAYOUT_MEDIA_MISMATCH", "", "$.paper", "纸张边距设置不合法或超出可打印区域"));
        }

        PrintDataContract contract = contractRegistry == null ? null
                : contractRegistry.findByDocumentType(definition.documentType()).orElse(null);
        Set<String> referencedFields = new HashSet<>();

        if (requiresFixedOrderRows(definition)) {
            if (!isCanvasSchema) {
                issues.add(error("PRINT_LAYOUT_MODE_MISMATCH", "", "$", "住院医嘱单必须使用固定表格画布"));
            }
            List<Map<String, Object>> orderLists = list(config.get("elements")).stream().map(this::map)
                    .filter(el -> "list".equals(el.get("type")) && "orders".equals(el.get("path"))).toList();
            if (orderLists.size() != 1 || !Boolean.TRUE.equals(orderLists.getFirst().get("fixedLines"))
                    || orderLists.getFirst().containsKey("visibleWhen")) {
                issues.add(error("PRINT_LAYOUT_FIXED_ROWS_INVALID", "", "$.elements", "医嘱明细必须使用唯一且始终显示的固定表格"));
            }
        }
        if (isCanvasSchema) {
            validateCanvasV2(config, width, height, contract, referencedFields, issues);
        } else {
            validateFlowV2(config, contract, referencedFields, issues);
        }

        if (contract != null) {
            Set<String> displayedFields = requiresFixedOrderRows(definition)
                    ? orderSheetDisplayedFields(config, contract) : referencedFields;
            for (PrintFieldDefinition field : contract.fields()) {
                if (field.requiredInTemplate()) {
                    if (!displayedFields.contains(field.path())) {
                        issues.add(error("PRINT_LAYOUT_REQUIRED_FIELD_MISSING", "", "$",
                                "模板缺少业务必显字段：" + field.label() + "（" + field.path() + "）"));
                    } else if (field.dataType() == PrintFieldDataType.LIST) {
                        for (PrintFieldDefinition sub : field.itemFields()) {
                            if (sub.requiredInTemplate() && !displayedFields.contains(field.path() + "[]." + sub.path())) {
                                issues.add(error("PRINT_LAYOUT_REQUIRED_FIELD_MISSING", "", "$",
                                        "明细组件缺少必显子字段：" + field.label() + "." + sub.label() + "（" + sub.path() + "）"));
                            }
                        }
                    }
                }
            }
        }

        int pageCount = 1;
        boolean hasStructuralError = issues.stream().anyMatch(i -> "ERROR".equals(i.severity()));
        if (!hasStructuralError && renderer != null && renderer.supports(layoutSchema)) {
            try {
                Map<String, Object> sample = resolveSample(definition.documentType(), sampleData);
                String rawNormalized = jsonCodec.write(config);
                ConfigurablePdfRenderer.RenderResult res = renderer.renderWithInspection(layoutSchema, rawNormalized, sample);
                pageCount = res.pageCount();
                if (pageCount > MAX_PAGES) {
                    issues.add(error("PRINT_LAYOUT_PAGE_LIMIT_EXCEEDED", "", "$",
                            "模板渲染页数（" + pageCount + "）超过最大允许页数（" + MAX_PAGES + "）"));
                }
                for (ConfigurablePdfRenderer.RenderObservation obs : res.observations()) {
                    if ("MISSING_GLYPH".equals(obs.kind())) {
                        issues.add(error("PRINT_LAYOUT_FONT_GLYPH_MISSING", obs.elementId(), "$", obs.message()));
                    } else if ("OVERFLOW".equals(obs.kind())) {
                        issues.add(error("PRINT_LAYOUT_TEXT_OVERFLOW", obs.elementId(), "$", obs.message()));
                    }
                }
            } catch (RuntimeException ex) {
                issues.add(error("PRINT_LAYOUT_RENDER_FAILED", "", "$", "服务端 PDF 试渲染失败：" + ex.getMessage()));
            }
        }

        boolean valid = issues.stream().noneMatch(i -> "ERROR".equals(i.severity()));
        String normalized = jsonCodec.write(canonicalize(config));
        return new ValidationReport(valid, pageCount, normalized, sha256(normalized), List.copyOf(issues));
    }

    private void validateCanvasV2(Map<String, Object> config, double pageWidth, double pageHeight,
                                  PrintDataContract contract, Set<String> referencedFields,
                                  List<ValidationIssue> issues) {
        if (config.containsKey("watermark")) {
            validateVisibleWhen(map(config.get("watermark")).get("visibleWhen"), null, contract,
                    referencedFields, "watermark", "$.watermark", issues);
            collectTextTokens(text(map(config.get("watermark")).get("text")), null, contract,
                    referencedFields, "watermark", "$.watermark.text", issues);
        }
        List<?> elements = list(config.get("elements"));
        if (elements.isEmpty() || elements.size() > 200) {
            issues.add(error("PRINT_CANVAS_ELEMENTS_INVALID", "", "$.elements", "画布必须包含 1 到 200 个元素"));
            return;
        }
        Set<String> ids = new HashSet<>();
        for (int i = 0; i < elements.size(); i++) {
            Map<String, Object> el = map(elements.get(i));
            String elId = text(el.get("id"));
            String jsonPath = "$.elements[" + i + "]";
            if (!elId.isBlank() && !ids.add(elId)) {
                issues.add(error("PRINT_LAYOUT_DUPLICATE_ID", elId, jsonPath, "元素 ID 重复：" + elId));
            }
            String type = text(el.get("type"));
            if (!CANVAS_V2_TYPES.contains(type)) {
                issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", elId, jsonPath, "不支持的画布元素类型：" + type));
                continue;
            }
            double x = decimal(el.get("xMm"), -1);
            double y = decimal(el.get("yMm"), -1);
            double w = decimal(el.get("widthMm"), -1);
            double h = decimal(el.get("heightMm"), -1);
            boolean invalidSize = "line".equals(type) ? w < 0 || h < 0 || (w == 0 && h == 0) : w <= 0 || h <= 0;
            if (x < 0 || y < 0 || invalidSize || x + w > pageWidth + 0.01 || y + h > pageHeight + 0.01) {
                issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", elId, jsonPath, "元素超出纸张物理边界"));
            }
            validateVisibleWhen(el.get("visibleWhen"), null, contract, referencedFields, elId, jsonPath, issues);
            if ("text".equals(type)) {
                double fs = decimal(el.get("fontSize"), 9);
                if (fs < 5 || fs > 72) issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", elId, jsonPath, "字号必须在 5 到 72 磅之间"));
                if (!ALIGNMENTS.contains(text(el.get("align")))) issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", elId, jsonPath, "对齐方式不受支持"));
                validateFieldBinding(el, null, contract, referencedFields, elId, jsonPath, false, issues);
            } else if ("barcode".equals(type)) {
                if (w < 20 || h < 8) issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", elId, jsonPath, "一维码区域至少需要 20mm x 8mm"));
                if (el.containsKey("moduleWidthMm")) {
                    double module = decimal(el.get("moduleWidthMm"), -1);
                    double quiet = decimal(el.get("quietZoneMm"), 2.5);
                    if (!Double.isFinite(module) || !Double.isFinite(quiet) || module < 0.2 || module > 0.6
                            || quiet < module * 10 || quiet * 2 >= w) {
                        issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", elId, jsonPath, "条码模块宽度或静区无效"));
                    }
                }
                validateFieldBinding(el, null, contract, referencedFields, elId, jsonPath, false, issues);
            } else if ("qrcode".equals(type)) {
                if (w < 10 || h < 10) issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", elId, jsonPath, "二维码区域至少需要 10mm x 10mm"));
                validateFieldBinding(el, null, contract, referencedFields, elId, jsonPath, false, issues);
            } else if ("list".equals(type)) {
                String listPath = text(el.get("path"));
                validateListScope(listPath, contract, referencedFields, elId, jsonPath, issues);
                if (Boolean.TRUE.equals(el.get("fixedLines"))) {
                    validateFixedRows(el, map(config.get("paper")), pageWidth, pageHeight, issues, elId, jsonPath);
                }
                for (int c = 0; c < list(el.get("columns")).size(); c++) {
                    Map<String, Object> col = map(list(el.get("columns")).get(c));
                    validateFieldBinding(col, listPath, contract, referencedFields, elId, jsonPath + ".columns[" + c + "]", false, issues);
                }
            }
        }
    }

    private boolean requiresFixedOrderRows(PrintDocumentDefinition definition) {
        return InpatientOrderPrintDataContracts.LONG_TERM.equals(definition.documentType())
                || InpatientOrderPrintDataContracts.TEMPORARY.equals(definition.documentType());
    }

    private Set<String> orderSheetDisplayedFields(Map<String, Object> config, PrintDataContract contract) {
        Set<String> fields = new HashSet<>();
        List<ValidationIssue> alreadyReported = new ArrayList<>();
        for (Object rawElement : list(config.get("elements"))) {
            Map<String, Object> element = map(rawElement);
            if (element.containsKey("visibleWhen")) continue;
            if ("text".equals(element.get("type"))) {
                collectDisplayedBinding(element, null, contract, fields, alreadyReported);
            } else if ("list".equals(element.get("type")) && "orders".equals(element.get("path"))
                    && Boolean.TRUE.equals(element.get("fixedLines"))) {
                fields.add("orders");
                for (Object column : list(element.get("columns"))) {
                    collectDisplayedBinding(map(column), "orders", contract, fields, alreadyReported);
                }
            }
        }
        return fields;
    }

    private void collectDisplayedBinding(Map<String, Object> node, String rowScope, PrintDataContract contract,
                                         Set<String> fields, List<ValidationIssue> alreadyReported) {
        String template = text(node.get("template"));
        if (!template.isBlank()) {
            collectTextTokens(template, rowScope, contract, fields, "", "", alreadyReported);
        } else if (!text(node.get("path")).isBlank()) {
            checkFieldRef(text(node.get("path")), text(node.get("format")), rowScope, contract, fields,
                    "", "", false, alreadyReported);
        }
    }

    private void validateFixedRows(Map<String, Object> element, Map<String, Object> paper,
                                   double pageWidth, double pageHeight, List<ValidationIssue> issues,
                                   String id, String jsonPath) {
        Object configuredTextLines = element.get("textLinesPerRow");
        if (element.containsKey("textLinesPerRow")
                && (!(configuredTextLines instanceof Number number) || (number.doubleValue() != 1 && number.doubleValue() != 2))) {
            issues.add(error("PRINT_LAYOUT_FIXED_ROWS_INVALID", id, jsonPath + ".textLinesPerRow", "每格文字行数须为 1 或 2"));
        }
        int textLinesPerRow = FixedPrintLines.textLinesPerRow(configuredTextLines);
        double minimumHeightInFontSizes = 1.25 + (textLinesPerRow - 1) * FixedPrintLines.TEXT_LEADING;
        double lineHeight = decimal(element.get("rowHeightMm"), 0);
        double height = decimal(element.get("heightMm"), 0);
        double width = decimal(element.get("widthMm"), 0);
        double x = decimal(element.get("xMm"), 0) + decimal(paper.get("offsetXMm"), 0);
        double y = decimal(element.get("yMm"), 0) + decimal(paper.get("offsetYMm"), 0);
        double margin = decimal(paper.get("marginMm"), 0);
        List<?> columns = list(element.get("columns"));
        if (!Double.isFinite(lineHeight) || lineHeight < 2 || lineHeight * 2 > height
                || columns.isEmpty() || columns.size() > 12
                || x < decimal(paper.get("marginLeftMm"), margin) || y < decimal(paper.get("marginTopMm"), margin)
                || x + width > pageWidth - decimal(paper.get("marginRightMm"), margin) + 0.01
                || y + height > pageHeight - decimal(paper.get("marginBottomMm"), margin) + 0.01) {
            issues.add(error("PRINT_LAYOUT_FIXED_ROWS_INVALID", id, jsonPath, "固定表格须位于打印边距内并包含有效的行距及列"));
        }
        double previousRight = 0;
        for (int index = 0; index < columns.size(); index++) {
            Map<String, Object> column = map(columns.get(index));
            double start = decimal(column.get("xOffsetMm"), 0);
            double columnWidth = decimal(column.get("widthMm"), 0);
            double font = decimal(column.get("fontSize"), decimal(paper.get("fontSize"), 8));
            if (!Double.isFinite(start) || !Double.isFinite(columnWidth) || !Double.isFinite(font)
                    || start < previousRight - 0.01 || columnWidth < 2 || start + columnWidth > width + 0.01
                    || font < 5 || font > 72 || font * minimumHeightInFontSizes > lineHeight * 72 / 25.4
                    || !ALIGNMENTS.contains(text(column.get("align")))) {
                issues.add(error("PRINT_LAYOUT_FIXED_ROWS_INVALID", id, jsonPath + ".columns[" + index + "]",
                        "固定表格列超出边界、相互重叠或字号与行距不匹配"));
            }
            previousRight = start + columnWidth;
        }
    }

    private void validateFlowV2(Map<String, Object> config, PrintDataContract contract,
                                Set<String> referencedFields, List<ValidationIssue> issues) {
        if (config.containsKey("header")) {
            Map<String, Object> hdr = map(config.get("header"));
            validateFieldBinding(Map.of("path", text(hdr.get("organizationPath"))), null, contract, referencedFields,
                    "header", "$.header.organizationPath", false, issues);
            validateFieldBinding(Map.of("path", text(hdr.get("titlePath"))), null, contract, referencedFields,
                    "header", "$.header.titlePath", false, issues);
            collectTextTokens(text(hdr.get("title")), null, contract, referencedFields, "header", "$.header.title", issues);
            collectTextTokens(text(hdr.get("subtitle")), null, contract, referencedFields, "header", "$.header.subtitle", issues);
            collectTextTokens(text(hdr.get("continuationHeaderTemplate")), null, contract, referencedFields,
                    "header", "$.header.continuationHeaderTemplate", issues);
        }
        if (config.containsKey("footer")) {
            Map<String, Object> ftr = map(config.get("footer"));
            collectTextTokens(text(ftr.get("leftTemplate")), null, contract, referencedFields, "footer", "$.footer.leftTemplate", issues);
            collectTextTokens(text(ftr.get("rightTemplate")), null, contract, referencedFields, "footer", "$.footer.rightTemplate", issues);
        }
        if (config.containsKey("watermark")) {
            Map<String, Object> wm = map(config.get("watermark"));
            validateVisibleWhen(wm.get("visibleWhen"), null, contract, referencedFields, "watermark", "$.watermark", issues);
            collectTextTokens(text(wm.get("text")), null, contract, referencedFields, "watermark", "$.watermark.text", issues);
        }

        List<?> blocks = list(config.get("blocks"));
        if (blocks.isEmpty() || blocks.size() > 100) {
            issues.add(error("PRINT_FLOW_BLOCKS_INVALID", "", "$.blocks", "流式模板必须包含 1 到 100 个内容块"));
            return;
        }
        Set<String> ids = new HashSet<>();
        for (int i = 0; i < blocks.size(); i++) {
            Map<String, Object> blk = map(blocks.get(i));
            String blkId = text(blk.get("id"));
            String jsonPath = "$.blocks[" + i + "]";
            if (!blkId.isBlank() && !ids.add(blkId)) {
                issues.add(error("PRINT_LAYOUT_DUPLICATE_ID", blkId, jsonPath, "内容块 ID 重复：" + blkId));
            }
            String type = text(blk.get("type"));
            if (!FLOW_V2_TYPES.contains(type)) {
                issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", blkId, jsonPath, "不支持的流式内容块类型：" + type));
                continue;
            }
            validateVisibleWhen(blk.get("visibleWhen"), null, contract, referencedFields, blkId, jsonPath, issues);
            switch (type) {
                case "fieldGrid" -> {
                    int cols = integer(blk.get("columns"), 2);
                    List<?> fields = list(blk.get("fields"));
                    if (cols < 1 || cols > 4 || fields.size() > 40) {
                        issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", blkId, jsonPath, "字段栅格列数(1-4)或字段数(<=40)超出限制"));
                    }
                    for (int f = 0; f < fields.size(); f++) {
                        Map<String, Object> field = map(fields.get(f));
                        validateVisibleWhen(field.get("visibleWhen"), null, contract, referencedFields, blkId, jsonPath + ".fields[" + f + "]", issues);
                        validateFieldBinding(field, null, contract, referencedFields, blkId, jsonPath + ".fields[" + f + "]", false, issues);
                    }
                }
                case "table" -> {
                    String listPath = text(blk.get("path"));
                    validateListScope(listPath, contract, referencedFields, blkId, jsonPath, issues);
                    List<?> cols = list(blk.get("columns"));
                    long visibleCount = cols.stream().filter(c -> !Boolean.TRUE.equals(map(c).get("hidden"))).count();
                    if (cols.isEmpty() || cols.size() > 12 || visibleCount < 1) {
                        issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", blkId, jsonPath, "表格至少保留 1 个可见列且总列数不超过 12"));
                    }
                    if (blk.containsKey("fontSize")) {
                        double tblFs = decimal(blk.get("fontSize"), 8.5);
                        if (!Double.isFinite(tblFs) || tblFs < 6 || tblFs > 18) {
                            issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", blkId, jsonPath, "表格字号需在 6–18pt 之间"));
                        }
                    }
                    for (int c = 0; c < cols.size(); c++) {
                        validateFieldBinding(map(cols.get(c)), listPath, contract, referencedFields, blkId, jsonPath + ".columns[" + c + "]", false, issues);
                    }
                    if (blk.containsKey("summaryRow")) {
                        validateFieldBinding(map(blk.get("summaryRow")), null, contract, referencedFields, blkId, jsonPath + ".summaryRow", false, issues);
                    }
                }
                case "repeatGrid" -> {
                    String listPath = text(blk.get("path"));
                    validateListScope(listPath, contract, referencedFields, blkId, jsonPath, issues);
                    int cols = integer(blk.get("columns"), 3);
                    if (cols < 1 || cols > 4) issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", blkId, jsonPath, "重复网格列数必须在 1 到 4 之间"));
                    List<?> lines = list(blk.get("lines"));
                    if (lines.isEmpty()) issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", blkId, jsonPath, "重复网格至少需要配置 1 行展示模板"));
                    for (int l = 0; l < lines.size(); l++) {
                        Map<String, Object> line = map(lines.get(l));
                        validateVisibleWhen(line.get("visibleWhen"), listPath, contract, referencedFields, blkId, jsonPath + ".lines[" + l + "]", issues);
                        validateFieldBinding(line, listPath, contract, referencedFields, blkId, jsonPath + ".lines[" + l + "]", false, issues);
                    }
                }
                case "section", "text", "qrcode" ->
                        validateFieldBinding(blk, null, contract, referencedFields, blkId, jsonPath, false, issues);
                case "signature" -> {
                    List<?> items = list(blk.get("items"));
                    if (!items.isEmpty()) {
                        for (int s = 0; s < items.size(); s++) {
                            validateFieldBinding(map(items.get(s)), null, contract, referencedFields, blkId, jsonPath + ".items[" + s + "]", false, issues);
                        }
                    } else {
                        validateFieldBinding(Map.of("path", text(blk.get("leftPath"))), null, contract, referencedFields, blkId, jsonPath, false, issues);
                        validateFieldBinding(Map.of("path", text(blk.get("rightPath"))), null, contract, referencedFields, blkId, jsonPath, false, issues);
                    }
                }
                case "images" -> {
                    String path = text(blk.get("path"));
                    double maxHeight = decimal(blk.get("maxHeightMm"), 120);
                    if (!path.matches("[A-Za-z][A-Za-z0-9_.-]{0,99}") || !Double.isFinite(maxHeight) || maxHeight < 20 || maxHeight > 180) {
                        issues.add(error("PRINT_LAYOUT_ELEMENT_INVALID", blkId, jsonPath, "图像块需要有效数据路径和 20–180mm 的最大高度"));
                    }
                    validateFieldBinding(Map.of("path", path), null, contract, referencedFields, blkId, jsonPath, true, issues);
                }
                default -> {}
            }
        }
    }

    private void validateListScope(String listPath, PrintDataContract contract, Set<String> referencedFields,
                                   String elementId, String jsonPath, List<ValidationIssue> issues) {
        if (listPath.isBlank()) {
            issues.add(error("PRINT_FIELD_UNKNOWN", elementId, jsonPath + ".path", "列表组件必须绑定列表字段路径"));
            return;
        }
        referencedFields.add(listPath);
        if (contract == null) return;
        PrintFieldDefinition def = findField(contract.fields(), listPath);
        if (def == null) {
            issues.add(error("PRINT_FIELD_UNKNOWN", elementId, jsonPath + ".path", "当前单据未提供列表字段：" + listPath));
        } else if (def.dataType() != PrintFieldDataType.LIST) {
            issues.add(error("PRINT_FIELD_SCOPE_INVALID", elementId, jsonPath + ".path", "字段 " + listPath + " 不是列表类型，不能用于明细组件"));
        }
    }

    private void validateFieldBinding(Map<String, Object> node, String rowScopePath, PrintDataContract contract,
                                      Set<String> referencedFields, String elementId, String jsonPath,
                                      boolean allowImageList, List<ValidationIssue> issues) {
        String format = text(node.get("format"));
        if (!FORMATTERS.contains(format)) {
            issues.add(error("PRINT_FORMATTER_UNSUPPORTED", elementId, jsonPath + ".format", "不支持的格式化器：" + format));
        }
        String path = text(node.get("path"));
        if (!path.isBlank()) {
            checkFieldRef(path, format, rowScopePath, contract, referencedFields, elementId, jsonPath + ".path", allowImageList, issues);
        }
        String tpl = text(node.get("template"));
        if (!tpl.isBlank()) {
            collectTextTokens(tpl, rowScopePath, contract, referencedFields, elementId, jsonPath + ".template", issues);
        }
    }

    private void collectTextTokens(String tpl, String rowScopePath, PrintDataContract contract,
                                   Set<String> referencedFields, String elementId, String jsonPath,
                                   List<ValidationIssue> issues) {
        for (PrintExpressionSupport.TokenRef ref : PrintExpressionSupport.extractTokens(tpl)) {
            if (ref.format() != null && !FORMATTERS.contains(ref.format())) {
                issues.add(error("PRINT_FORMATTER_UNSUPPORTED", elementId, jsonPath, "不支持的格式化器：" + ref.format()));
            }
            checkFieldRef(ref.path(), ref.format() == null ? "" : ref.format(), rowScopePath, contract,
                    referencedFields, elementId, jsonPath, false, issues);
        }
    }

    private void checkFieldRef(String path, String format, String rowScopePath, PrintDataContract contract,
                               Set<String> referencedFields, String elementId, String jsonPath,
                               boolean allowImageList, List<ValidationIssue> issues) {
        if (contract == null) {
            referencedFields.add(path);
            return;
        }
        if (rowScopePath != null) {
            PrintFieldDefinition listDef = findField(contract.fields(), rowScopePath);
            if (listDef != null) {
                PrintFieldDefinition itemDef = findField(listDef.itemFields(), path);
                if (itemDef != null) {
                    referencedFields.add(rowScopePath + "[]." + path);
                    return;
                }
            }
        }
        PrintFieldDefinition topDef = findField(contract.fields(), path);
        if (topDef == null) {
            issues.add(error("PRINT_FIELD_UNKNOWN", elementId, jsonPath, "当前业务契约未提供字段：" + path));
            return;
        }
        if (topDef.dataType() == PrintFieldDataType.LIST && !"JOIN_DIAGNOSES".equals(format)) {
            issues.add(error("PRINT_FIELD_SCOPE_INVALID", elementId, jsonPath,
                    "列表字段 " + path + " 必须绑定在表格或重复网格组件中，不能作为普通文本直接绑定"));
            return;
        }
        if (topDef.dataType() == PrintFieldDataType.IMAGE_LIST && !allowImageList) {
            issues.add(error("PRINT_FIELD_SCOPE_INVALID", elementId, jsonPath,
                    "图像列表字段 " + path + " 只能绑定在图像块（images）中"));
            return;
        }
        referencedFields.add(path);
    }

    private void validateVisibleWhen(Object condObj, String rowScopePath, PrintDataContract contract,
                                     Set<String> referencedFields, String elementId, String jsonPath,
                                     List<ValidationIssue> issues) {
        if (!(condObj instanceof Map<?, ?> cond) || cond.isEmpty()) return;
        String path = text(cond.get("path"));
        String op = text(cond.get("op"));
        if (!CONDITION_OPS.contains(op)) {
            issues.add(error("PRINT_CONDITION_INVALID", elementId, jsonPath + ".visibleWhen", "不支持的条件操作符：" + op));
        }
        if (path.isBlank()) {
            issues.add(error("PRINT_CONDITION_INVALID", elementId, jsonPath + ".visibleWhen", "显示条件缺少字段路径"));
        } else {
            checkFieldRef(path, "", rowScopePath, contract, referencedFields, elementId, jsonPath + ".visibleWhen.path", false, issues);
        }
    }

    private PrintFieldDefinition findField(List<PrintFieldDefinition> fields, String path) {
        for (PrintFieldDefinition field : fields) {
            if (field.path().equals(path)) return field;
        }
        return null;
    }

    private Map<String, Object> resolveSample(String documentType, Map<String, Object> override) {
        if (override != null && !override.isEmpty()) return override;
        if (contractRegistry == null) return Map.of();
        return contractRegistry.findByDocumentType(documentType)
                .filter(c -> !c.samples().isEmpty())
                .map(c -> c.samples().getFirst().data())
                .orElse(Map.of());
    }

    // ==================== V1 VALIDATORS (PRESERVED) ====================

    private void validateCanvasV1(Map<String, Object> config, double pageWidth, double pageHeight) {
        if (pageHeight < 20) throw badRequest("PRINT_CANVAS_HEIGHT_REQUIRED", "画布模板必须设置有效纸张高度");
        List<?> elements = list(config.get("elements"));
        if (elements.isEmpty() || elements.size() > 200) {
            throw badRequest("PRINT_CANVAS_ELEMENTS_INVALID", "画布必须包含 1 到 200 个元素");
        }
        for (int index = 0; index < elements.size(); index++) {
            Map<String, Object> element = map(elements.get(index));
            String type = text(element.get("type"));
            if (!CANVAS_V1_TYPES.contains(type)) invalid(index, "包含不支持的元素类型");
            double x = decimal(element.get("xMm"), -1);
            double y = decimal(element.get("yMm"), -1);
            double width = decimal(element.get("widthMm"), -1);
            double height = decimal(element.get("heightMm"), -1);
            boolean invalidSize = "line".equals(type)
                    ? width < 0 || height < 0 || (width == 0 && height == 0)
                    : width <= 0 || height <= 0;
            if (x < 0 || y < 0 || invalidSize || x + width > pageWidth + 0.01
                    || y + height > pageHeight + 0.01) invalid(index, "超出纸张物理边界");
            if ("text".equals(type)) {
                double fontSize = decimal(element.get("fontSize"), 9);
                if (fontSize < 5 || fontSize > 72) invalid(index, "字号必须在 5 到 72 磅之间");
                if (!ALIGNMENTS.contains(text(element.get("align")))) invalid(index, "对齐方式不受支持");
            }
            if ("barcode".equals(type) && (width < 20 || height < 8)) {
                invalid(index, "一维码区域至少需要 20mm x 8mm");
            }
            if ("barcode".equals(type) && element.containsKey("moduleWidthMm")) {
                double module = decimal(element.get("moduleWidthMm"), -1);
                double quiet = decimal(element.get("quietZoneMm"), 2.5);
                if (!Double.isFinite(module) || !Double.isFinite(quiet) || module < 0.2 || module > 0.6
                        || quiet < module * 10 || quiet * 2 >= width) invalid(index, "条码模块宽度或静区无效");
            }
            rejectExecutableText(element);
        }
    }

    private void validateFlowV1(Map<String, Object> config) {
        List<?> blocks = list(config.get("blocks"));
        if (blocks.isEmpty() || blocks.size() > 100) {
            throw badRequest("PRINT_FLOW_BLOCKS_INVALID", "流式模板必须包含 1 到 100 个内容块");
        }
        for (int index = 0; index < blocks.size(); index++) {
            Map<String, Object> block = map(blocks.get(index));
            String type = text(block.get("type"));
            if (!FLOW_V1_TYPES.contains(type)) invalid(index, "包含不支持的内容块类型");
            if ("fieldGrid".equals(type)) {
                int columns = integer(block.get("columns"), 2);
                if (columns < 1 || columns > 4 || list(block.get("fields")).size() > 40) {
                    invalid(index, "字段栅格列数或字段数超出限制");
                }
            }
            if ("table".equals(type)) {
                List<?> columns = list(block.get("columns"));
                if (columns.isEmpty() || columns.size() > 12) invalid(index, "表格列数必须在 1 到 12 之间");
            }
            if ("images".equals(type)) {
                String path = text(block.get("path"));
                double maxHeight = decimal(block.get("maxHeightMm"), 120);
                if (!path.matches("[A-Za-z][A-Za-z0-9_.-]{0,99}") || !Double.isFinite(maxHeight) || maxHeight < 20 || maxHeight > 180)
                    invalid(index, "图像块需要有效数据路径和 20–180mm 的最大高度");
            }
            rejectExecutableText(block);
        }
    }

    private Map<String, Object> parseStrict(String configJson) {
        try {
            JsonNode tree = jsonCodec.readStrictTree(configJson);
            if (tree != null && !tree.isObject()) {
                throw badRequest("PRINT_LAYOUT_JSON_INVALID", "模板配置必须是有效的 JSON 对象");
            }
            return jsonCodec.readObject(configJson);
        } catch (com.rhn.shared.api.BusinessException ex) {
            throw ex;
        } catch (RuntimeException exception) {
            throw badRequest("PRINT_LAYOUT_JSON_INVALID", "模板配置不是有效的 JSON 对象或存在重复键");
        }
    }

    private void rejectExecutableText(Map<String, Object> value) {
        if (containsExecutable(value)) {
            throw badRequest("PRINT_LAYOUT_EXECUTABLE_CONTENT", "模板不允许包含脚本、SQL 或表达式代码");
        }
    }

    private boolean containsExecutable(Object value) {
        if (value == null) return false;
        if (value instanceof Map<?, ?> map) {
            for (var entry : map.entrySet()) {
                if (containsExecutable(entry.getKey()) || containsExecutable(entry.getValue())) return true;
            }
            return false;
        }
        if (value instanceof List<?> list) {
            for (Object item : list) if (containsExecutable(item)) return true;
            return false;
        }
        String lower = value.toString().toLowerCase();
        return lower.contains("<script") || lower.contains("javascript:")
                || lower.contains("select * ") || lower.contains("${");
    }

    private int maxDepth(Object value, int depth) {
        if (depth > MAX_DEPTH) return depth;
        int max = depth;
        if (value instanceof Map<?, ?> map) {
            for (Object v : map.values()) max = Math.max(max, maxDepth(v, depth + 1));
        } else if (value instanceof List<?> list) {
            for (Object v : list) max = Math.max(max, maxDepth(v, depth + 1));
        }
        return max;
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

    private String sha256(String value) {
        try {
            return HexFormat.of().withUpperCase().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception ex) {
            throw new IllegalStateException("SHA-256 is unavailable", ex);
        }
    }

    private ValidationReport invalidSingle(String code, String elementId, String jsonPath, String message) {
        return new ValidationReport(false, 0, "{}", "", List.of(error(code, elementId, jsonPath, message)));
    }

    private ValidationIssue error(String code, String elementId, String jsonPath, String message) {
        return new ValidationIssue("ERROR", code, elementId == null ? "" : elementId, jsonPath, message);
    }

    private void invalid(int index, String message) {
        throw badRequest("PRINT_LAYOUT_ELEMENT_INVALID", "第 " + (index + 1) + " 个布局元素" + message);
    }

    private String text(Object value) { return value == null ? "" : value.toString(); }
    private int integer(Object value, int fallback) {
        try { return value == null ? fallback : Integer.parseInt(value.toString()); }
        catch (NumberFormatException ignored) { return fallback; }
    }
    private double decimal(Object value, double fallback) {
        try { return value == null ? fallback : new BigDecimal(value.toString()).doubleValue(); }
        catch (NumberFormatException ignored) { return fallback; }
    }
    private List<?> list(Object value) { return value instanceof List<?> values ? values : List.of(); }
    @SuppressWarnings("unchecked")
    private Map<String, Object> map(Object value) {
        return value instanceof Map<?, ?> values ? new LinkedHashMap<>((Map<String, Object>) values) : Map.of();
    }

    record ValidationIssue(String severity, String code, String elementId, String jsonPath, String message) {}
    record ValidationReport(boolean valid, int pageCount, String normalizedConfigJson, String configHash,
                            List<ValidationIssue> issues) {}
}
