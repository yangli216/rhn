package com.rhn.platform.printing.application;

import com.rhn.platform.printing.api.FixedOrderSheetLayout;
import com.rhn.shared.json.JsonCodec;
import org.openpdf.text.Chunk;
import org.openpdf.text.Document;
import org.openpdf.text.Element;
import org.openpdf.text.Font;
import org.openpdf.text.Image;
import org.openpdf.text.Paragraph;
import org.openpdf.text.Phrase;
import org.openpdf.text.Rectangle;
import org.openpdf.text.pdf.Barcode128;
import org.openpdf.text.pdf.BaseFont;
import org.openpdf.text.pdf.ColumnText;
import org.openpdf.text.pdf.PdfContentByte;
import org.openpdf.text.pdf.PdfGState;
import org.openpdf.text.pdf.PdfPCell;
import org.openpdf.text.pdf.PdfPCellEvent;
import org.openpdf.text.pdf.PdfPTable;
import org.openpdf.text.pdf.PdfPageEventHelper;
import org.openpdf.text.pdf.PdfReader;
import org.openpdf.text.pdf.PdfStamper;
import org.openpdf.text.pdf.PdfWriter;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.awt.Color;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.rhn.shared.api.BusinessErrors.badRequest;

@Component
class ConfigurablePdfRenderer implements FixedOrderSheetLayout {
    static final String FLOW_SCHEMA = "RHN_PRINT_FLOW_V1";
    static final String CANVAS_SCHEMA = "RHN_PRINT_CANVAS_V1";
    static final String FLOW_V2_SCHEMA = "RHN_PRINT_FLOW_V2";
    static final String CANVAS_V2_SCHEMA = "RHN_PRINT_CANVAS_V2";
    private static final Pattern TOKEN = Pattern.compile("\\{\\{([A-Za-z0-9_.-]+)}}");
    private static final float POINTS_PER_MM = 72f / 25.4f;
    private static final Pattern BORDER_HEX = Pattern.compile("#[0-9a-fA-F]{6}");
    private static final Color BRAND = new Color(18, 92, 84);
    private static final Color BRAND_SOFT = new Color(240, 248, 246);
    private static final Color BORDER = new Color(180, 190, 190);
    private static final Color BORDER_LIGHT = new Color(216, 224, 224);
    private static final Color MUTED = new Color(85, 100, 100);
    private static final Color SOFT = new Color(244, 247, 247);
    private static final Color ZEBRA = new Color(249, 251, 251);
    private final JsonCodec jsonCodec;
    private final PrintFontLibrary fontLibrary;
    private final BaseFont cjk;
    private final ThreadLocal<String> activeFontFamily = new ThreadLocal<>();
    private final ThreadLocal<Float> activeBaseFontSize = new ThreadLocal<>();

    ConfigurablePdfRenderer(JsonCodec jsonCodec) {
        this(jsonCodec, new PrintFontLibrary());
    }

    @Autowired
    ConfigurablePdfRenderer(JsonCodec jsonCodec, PrintFontLibrary fontLibrary) {
        this.jsonCodec = jsonCodec;
        this.fontLibrary = fontLibrary;
        this.cjk = fontLibrary.regularBaseFont();
    }

    boolean supports(String layoutSchema) {
        return FLOW_SCHEMA.equals(layoutSchema) || CANVAS_SCHEMA.equals(layoutSchema)
                || FLOW_V2_SCHEMA.equals(layoutSchema) || CANVAS_V2_SCHEMA.equals(layoutSchema);
    }

    boolean isV2(String layoutSchema) {
        return FLOW_V2_SCHEMA.equals(layoutSchema) || CANVAS_V2_SCHEMA.equals(layoutSchema);
    }

    byte[] render(String layoutSchema, String configJson, Map<String, Object> snapshot) {
        return renderWithInspection(layoutSchema, configJson, snapshot).pdf();
    }

    RenderResult renderWithInspection(String layoutSchema, String configJson, Map<String, Object> snapshot) {
        Map<String, Object> config = jsonCodec.readObject(configJson);
        Map<String, Object> safeSnapshot = snapshot == null ? Map.of() : snapshot;
        List<RenderObservation> observations = new ArrayList<>();
        Map<String, Object> paper = map(config.get("paper"));
        activeFontFamily.set(text(paper.get("fontFamily")));
        if (paper.get("fontSize") != null) {
            activeBaseFontSize.set((float) decimal(paper.get("fontSize"), 9));
        } else {
            activeBaseFontSize.remove();
        }
        try {
            if (FLOW_SCHEMA.equals(layoutSchema)) {
                RenderCapture capture = renderFlowV1(config, safeSnapshot);
                return new RenderResult(capture.pdf, capture.pageCount, List.copyOf(observations));
            }
            if (CANVAS_SCHEMA.equals(layoutSchema)) {
                byte[] pdf = renderCanvasV1(config, safeSnapshot);
                return new RenderResult(pdf, 1, List.copyOf(observations));
            }
            if (FLOW_V2_SCHEMA.equals(layoutSchema)) {
                RenderCapture capture = renderFlowV2(config, safeSnapshot, observations);
                return new RenderResult(capture.pdf, capture.pageCount, List.copyOf(observations));
            }
            if (CANVAS_V2_SCHEMA.equals(layoutSchema)) {
                byte[] pdf = renderCanvasV2(config, safeSnapshot, observations, null);
                return new RenderResult(pdf, 1, List.copyOf(observations));
            }
            throw new IllegalArgumentException("Unsupported configurable layout schema: " + layoutSchema);
        } finally {
            activeFontFamily.remove();
            activeBaseFontSize.remove();
        }
    }

    // ==================== V1 COMPATIBLE RENDERING ====================

    private RenderCapture renderFlowV1(Map<String, Object> config, Map<String, Object> snapshot) {
        Map<String, Object> paper = map(config.get("paper"));
        float width = mm(decimal(paper.get("widthMm"), 210));
        float height = mm(decimal(paper.get("heightMm"), 297));
        float top = mm(decimal(paper.get("marginTopMm"), decimal(paper.get("marginMm"), 12)));
        float right = mm(decimal(paper.get("marginRightMm"), decimal(paper.get("marginMm"), 12)));
        float bottom = mm(decimal(paper.get("marginBottomMm"), decimal(paper.get("marginMm"), 12)));
        float left = mm(decimal(paper.get("marginLeftMm"), decimal(paper.get("marginMm"), 12)));
        Document document = new Document(new Rectangle(width, height), left, right, top, bottom);
        try {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            PdfWriter writer = PdfWriter.getInstance(document, output);
            document.addTitle(template(config, "title", snapshot, "临床单据"));
            document.addCreator("RHN Configurable Printing Service");
            document.open();
            Map<String, Object> header = map(config.get("header"));
            BorderSpec headerBorder = resolveBorder(header, "block");
            List<Element> heading = new ArrayList<>();
            Paragraph title = new Paragraph(template(config, "title", snapshot, "临床单据"), font(18, true, Color.BLACK));
            title.setAlignment(Element.ALIGN_CENTER);
            title.setSpacingAfter(10);
            heading.add(title);
            String subtitle = template(config, "subtitle", snapshot, "");
            if (!subtitle.isBlank()) {
                Paragraph value = new Paragraph(subtitle, font(9, false, MUTED));
                value.setAlignment(Element.ALIGN_CENTER);
                value.setSpacingAfter(8);
                heading.add(value);
            }
            if (headerBorder.hasAny()) document.add(borderedFlowBox(heading, headerBorder, 0, 0));
            else for (Element item : heading) document.add(item);
            for (Object blockValue : list(config.get("blocks"))) {
                Map<String, Object> block = map(blockValue);
                BorderSpec border = resolveBorder(block, "block");
                if (border.hasAny()) {
                    List<Element> content = new ArrayList<>();
                    renderFlowBlockV1(document, content::add, block, snapshot);
                    if (!content.isEmpty()) document.add(borderedFlowBox(content, border, 0, 6));
                } else {
                    renderFlowBlockV1(document, document::add, block, snapshot);
                }
            }
            Object rawFooter = config.get("footer");
            Map<String, Object> footerConfig = map(rawFooter);
            if (bool(rawFooter, false) || footerConfig.get("border") instanceof Map<?, ?>) {
                String defaultText = "模板受控输出  ·  " + value(snapshot, "printEvidenceText", "");
                Paragraph footer = new Paragraph(template(footerConfig, "text", snapshot, defaultText), font(7, false, MUTED));
                footer.setSpacingBefore(10);
                footer.setAlignment(Element.ALIGN_CENTER);
                BorderSpec border = resolveBorder(footerConfig, "block");
                if (border.hasAny()) document.add(borderedFlowBox(List.of(footer), border, 0, 0));
                else document.add(footer);
            }
            int pages = writer.getPageNumber();
            document.close();
            return new RenderCapture(output.toByteArray(), Math.max(1, pages));
        } catch (RuntimeException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IllegalStateException("Configurable flow PDF rendering failed", exception);
        } finally {
            if (document.isOpen()) document.close();
        }
    }

    private void renderFlowBlockV1(Document document, ElementSink sink, Map<String, Object> block,
                                   Map<String, Object> snapshot) throws Exception {
        String type = text(block.get("type"));
        if ("images".equals(type)) {
            renderImagesBlock(document, sink, block, snapshot);
            return;
        }
        if ("fieldGrid".equals(type)) {
            int columns = integer(block.get("columns"), 2);
            PdfPTable table = new PdfPTable(columns * 2);
            table.setWidthPercentage(100);
            table.setSpacingAfter(8);
            int count = 0;
            for (Object fieldValue : list(block.get("fields"))) {
                Map<String, Object> field = map(fieldValue);
                addCell(table, text(field.get("label")), true);
                addCell(table, template(field, "template", snapshot,
                        value(snapshot, text(field.get("path")), "-")), false);
                count++;
            }
            while (count++ % columns != 0) {
                addCell(table, "", true);
                addCell(table, "", false);
            }
            sink.accept(table);
            return;
        }
        if ("section".equals(type)) {
            Paragraph heading = new Paragraph(text(block.get("title")), font(10, true, Color.BLACK));
            heading.setSpacingBefore(5);
            heading.setSpacingAfter(4);
            sink.accept(heading);
            PdfPTable table = new PdfPTable(1);
            table.setWidthPercentage(100);
            PdfPCell cell = new PdfPCell(new Phrase(template(block, "template", snapshot,
                    value(snapshot, text(block.get("path")), "-")), font(9, false, Color.BLACK)));
            cell.setPadding(7);
            cell.setBorderColor(BORDER);
            table.addCell(cell);
            table.setSpacingAfter(8);
            sink.accept(table);
            return;
        }
        if ("table".equals(type)) {
            List<?> columns = list(block.get("columns"));
            float[] widths = new float[columns.size()];
            for (int index = 0; index < columns.size(); index++) {
                widths[index] = (float) decimal(map(columns.get(index)).get("width"), 1);
            }
            PdfPTable table = new PdfPTable(widths);
            table.setWidthPercentage(100);
            table.setHeaderRows(1);
            for (Object columnValue : columns) addCell(table, text(map(columnValue).get("label")), true);
            List<?> rows = list(resolve(snapshot, text(block.get("path"))));
            for (Object rowValue : rows) {
                Map<String, Object> row = map(rowValue);
                for (Object columnValue : columns) {
                    Map<String, Object> column = map(columnValue);
                    addCell(table, template(column, "template", row,
                            value(row, text(column.get("path")), "-")), false);
                }
            }
            if (rows.isEmpty()) {
                PdfPCell empty = new PdfPCell(new Phrase("暂无记录", font(9, false, MUTED)));
                empty.setColspan(Math.max(1, columns.size()));
                empty.setPadding(8);
                empty.setHorizontalAlignment(Element.ALIGN_CENTER);
                empty.setBorderColor(BORDER);
                table.addCell(empty);
            }
            table.setSpacingAfter(8);
            sink.accept(table);
            return;
        }
        if ("signature".equals(type)) {
            PdfPTable table = new PdfPTable(new float[]{1, 2, 1, 2});
            table.setWidthPercentage(100);
            addCell(table, text(block.get("leftLabel")), true);
            addCell(table, value(snapshot, text(block.get("leftPath")), ""), false);
            addCell(table, text(block.get("rightLabel")), true);
            addCell(table, value(snapshot, text(block.get("rightPath")), ""), false);
            table.setSpacingBefore(5);
            sink.accept(table);
            return;
        }
        if ("text".equals(type)) {
            String path = text(block.get("path"));
            String resolved = path.isBlank() ? text(block.get("text")) : value(snapshot, path, "");
            if ("correctionReason".equals(path) && resolved.isBlank()) return;
            String title = text(block.get("title"));
            String combined = title.isBlank() ? resolved : (title + "：" + (resolved.isBlank() ? "-" : resolved));
            Paragraph paragraph = new Paragraph(template(block, "template", snapshot, combined),
                    font((float) decimal(block.get("fontSize"), 9),
                            bool(block.get("bold"), false), Color.BLACK));
            paragraph.setSpacingAfter((float) decimal(block.get("spacingAfter"), 6));
            sink.accept(paragraph);
        }
    }

    private byte[] renderCanvasV1(Map<String, Object> config, Map<String, Object> snapshot) {
        Map<String, Object> paper = map(config.get("paper"));
        float width = mm(decimal(paper.get("widthMm"), 80));
        float height = mm(decimal(paper.get("heightMm"), 55));
        Document document = new Document(new Rectangle(width, height), 0, 0, 0, 0);
        try {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            PdfWriter writer = PdfWriter.getInstance(document, output);
            document.addCreator("RHN Configurable Printing Service");
            document.open();
            PdfContentByte canvas = writer.getDirectContent();
            for (Object elementValue : list(config.get("elements"))) {
                renderCanvasElementV1(canvas, height, map(elementValue), snapshot);
            }
            document.close();
            return output.toByteArray();
        } catch (RuntimeException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IllegalStateException("Configurable canvas PDF rendering failed", exception);
        } finally {
            if (document.isOpen()) document.close();
        }
    }

    private void renderCanvasElementV1(PdfContentByte canvas, float pageHeight, Map<String, Object> element,
                                       Map<String, Object> snapshot) throws Exception {
        String type = text(element.get("type"));
        float x = mm(decimal(element.get("xMm"), 0));
        float yTop = pageHeight - mm(decimal(element.get("yMm"), 0));
        float width = mm(decimal(element.get("widthMm"), 20));
        float height = mm(decimal(element.get("heightMm"), 6));
        float yBottom = yTop - height;
        boolean hasCustomBorder = element.get("border") instanceof Map<?, ?>;
        Rectangle bounds = new Rectangle(x, yBottom, x + width, yTop);
        BorderSpec border = hasCustomBorder ? resolveBorder(element, "line".equals(type) ? "canvasLine" : "canvas") : null;
        if ("line".equals(type)) {
            if (hasCustomBorder) {
                drawCanvasRule(canvas, bounds, border);
                return;
            }
            canvas.moveTo(x, yTop);
            canvas.lineTo(x + width, yTop - height);
            canvas.stroke();
            return;
        }
        if ("box".equals(type)) {
            if (hasCustomBorder) {
                drawBoxBorders(canvas, bounds, border);
                return;
            }
            canvas.rectangle(x, yBottom, width, height);
            canvas.stroke();
            return;
        }
        if ("barcode".equals(type)) {
            drawBarcode128(canvas, element, x, yBottom, width, height, value(snapshot, text(element.get("path")), ""));
            drawBoxBorders(canvas, bounds, border);
            return;
        }
        if (!"text".equals(type)) return;
        drawBoxBorders(canvas, bounds, border);
        if (!hasCustomBorder && bool(element.get("border"), false)) {
            canvas.setColorStroke(BORDER);
            canvas.rectangle(x, yBottom, width, height);
            canvas.stroke();
            canvas.setColorStroke(Color.BLACK);
        }
        String content = template(element, "template", snapshot, text(element.get("text")));
        float fontSize = (float) decimal(element.get("fontSize"), 9);
        int align = alignment(text(element.get("align")));
        float padding = mm(decimal(element.get("paddingMm"), 0.8));
        float padY = padding;
        float leading = fontSize * 1.2f;
        if (element.get("paddingMm") == null) {
            float availableY = height - 2 * padY;
            if (availableY < leading) {
                padY = Math.max(0f, (height - leading) / 2f);
                if (height < leading) {
                    padY = 0f;
                    leading = Math.max(fontSize, height);
                }
            }
        }
        ColumnText column = new ColumnText(canvas);
        column.setSimpleColumn(new Phrase(content, font(fontSize, bool(element.get("bold"), false), Color.BLACK)),
                x + padding, yBottom + padY, x + width - padding, yTop - padY,
                leading, align);
        column.go();
    }

    // ==================== V2 ENHANCED FLOW RENDERING ====================

    private RenderCapture renderFlowV2(Map<String, Object> config, Map<String, Object> snapshot,
                                       List<RenderObservation> observations) {
        Map<String, Object> paper = map(config.get("paper"));
        float width = mm(decimal(paper.get("widthMm"), 210));
        float height = mm(decimal(paper.get("heightMm"), 297));
        float offsetX = mm(decimal(paper.get("offsetXMm"), 0));
        float offsetY = mm(decimal(paper.get("offsetYMm"), 0));
        float top = Math.max(4f, mm(decimal(paper.get("marginTopMm"), decimal(paper.get("marginMm"), 12))) - offsetY);
        float right = Math.max(4f, mm(decimal(paper.get("marginRightMm"), decimal(paper.get("marginMm"), 12))) - offsetX);
        float bottom = Math.max(4f, mm(decimal(paper.get("marginBottomMm"), decimal(paper.get("marginMm"), 12))) + offsetY);
        float left = Math.max(4f, mm(decimal(paper.get("marginLeftMm"), decimal(paper.get("marginMm"), 12))) + offsetX);
        Map<String, Object> header = map(config.get("header"));
        Map<String, Object> footer = map(config.get("footer"));
        Map<String, Object> watermark = map(config.get("watermark"));
        boolean hasContinuationHeader = !text(header.get("continuationHeaderTemplate")).isBlank();
        float effectiveTop = hasContinuationHeader ? Math.max(top, mm(14)) : top;
        float effectiveBottom = !footer.isEmpty() ? Math.max(bottom, mm(11)) : bottom;

        Document document = new Document(new Rectangle(width, height), left, right, effectiveTop, effectiveBottom);
        try {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            PdfWriter writer = PdfWriter.getInstance(document, output);
            V2PageHelper pageHelper = new V2PageHelper(header, footer, watermark, snapshot, observations);
            writer.setPageEvent(pageHelper);
            String titleText = resolveHeaderTitle(config, header, snapshot);
            document.addTitle(titleText);
            document.addCreator("RHN Configurable Printing Service V2");
            document.open();

            String prevHeaderFont = pushFontFamily(text(header.get("fontFamily")));
            try {
                renderFlowHeaderV2(document, config, header, snapshot, observations);
            } finally {
                popFontFamily(prevHeaderFont);
            }

            for (Object blockValue : list(config.get("blocks"))) {
                Map<String, Object> block = map(blockValue);
                if (!PrintExpressionSupport.isVisible(block.get("visibleWhen"), snapshot, snapshot)) continue;
                String prevBlockFont = pushFontFamily(text(block.get("fontFamily")));
                try {
                    renderFlowBlockV2(document, block, snapshot, observations);
                } finally {
                    popFontFamily(prevBlockFont);
                }
            }

            int pages = writer.getPageNumber();
            document.close();
            int totalPages = Math.max(1, pages);
            byte[] rendered = output.toByteArray();
            if (!footer.isEmpty() && bool(footer.get("showPageNumber"), true)) {
                rendered = stampRightFooterWithPageNumbers(rendered, footer, snapshot, right, effectiveBottom);
            }
            return new RenderCapture(rendered, totalPages);
        } catch (RuntimeException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IllegalStateException("Configurable V2 flow PDF rendering failed", exception);
        } finally {
            if (document.isOpen()) document.close();
        }
    }

    private String resolveHeaderTitle(Map<String, Object> config, Map<String, Object> header, Map<String, Object> snapshot) {
        String titlePath = text(header.get("titlePath"));
        if (!titlePath.isBlank()) {
            String resolved = resolveString(snapshot, snapshot, titlePath, text(header.get("format")), "");
            if (!resolved.isBlank()) return resolved;
        }
        String headerTitle = text(header.get("title"));
        if (!headerTitle.isBlank()) return PrintExpressionSupport.renderTemplate(headerTitle, snapshot, snapshot, headerTitle);
        String rootTitle = text(config.get("title"));
        return rootTitle.isBlank() ? "临床单据" : PrintExpressionSupport.renderTemplate(rootTitle, snapshot, snapshot, "临床单据");
    }

    @FunctionalInterface
    private interface ElementSink {
        void accept(Element element) throws Exception;
    }

    private record BorderSpec(boolean top, boolean right, boolean bottom, boolean left,
                              String style, float widthPt, Color color) {
        boolean hasAny() {
            return top || right || bottom || left;
        }
    }

    private BorderSpec resolveBorder(Map<String, Object> node, String kind) {
        String defaultStyle = "SOLID";
        float defaultWidth = "header".equals(kind) ? 1.2f : 0.75f;
        Color defaultColor = switch (kind) {
            case "header" -> BRAND;
            case "footer" -> MUTED;
            case "divider" -> BORDER;
            default -> Color.BLACK;
        };

        Object rawBorder = node.get("border");
        if (rawBorder instanceof Map<?, ?>) {
            Map<String, Object> b = map(rawBorder);
            float maxWidth = "divider".equals(kind) || "canvasLine".equals(kind) ? 6f : 4f;
            float width = Math.min(maxWidth, Math.max(0.4f, (float) decimal(b.get("widthPt"), defaultWidth)));
            return new BorderSpec(
                    bool(b.get("top"), false),
                    bool(b.get("right"), false),
                    bool(b.get("bottom"), false),
                    bool(b.get("left"), false),
                    normalizeBorderStyle(text(b.get("style")), defaultStyle),
                    width,
                    resolveBorderColor(text(b.get("color")), defaultColor)
            );
        }
        if ("header".equals(kind)) {
            boolean showLegacy = bool(node.get("showDivider"), !node.isEmpty());
            float width = Math.min(4f, Math.max(0.4f, (float) decimal(node.get("dividerWidthPt"), 1.2)));
            return new BorderSpec(false, false, showLegacy, false,
                    normalizeBorderStyle(text(node.get("dividerStyle")), "SOLID"), width, BRAND);
        }
        if ("footer".equals(kind)) {
            boolean showLegacy = bool(node.get("showDivider"), false);
            float width = Math.min(4f, Math.max(0.4f, (float) decimal(node.get("dividerWidthPt"), 0.75)));
            return new BorderSpec(showLegacy, false, false, false,
                    normalizeBorderStyle(text(node.get("dividerStyle")), "SOLID"), width, MUTED);
        }
        return new BorderSpec(false, false, false, false, defaultStyle, defaultWidth, defaultColor);
    }

    private static String normalizeBorderStyle(String raw, String fallback) {
        if (raw == null || raw.isBlank()) return fallback;
        String upper = raw.trim().toUpperCase();
        if ("DASHED".equals(upper) || "DOTTED".equals(upper) || "DOUBLE".equals(upper) || "SOLID".equals(upper)) return upper;
        return fallback;
    }

    private static Color resolveBorderColor(String token, Color fallback) {
        if (token == null || token.isBlank()) return fallback;
        String color = token.trim();
        if (BORDER_HEX.matcher(color).matches()) return Color.decode(color);
        return switch (color.toUpperCase()) {
            case "INK" -> Color.BLACK;
            case "MUTED" -> BORDER;
            case "BRAND" -> BRAND;
            default -> fallback;
        };
    }

    private static void drawCanvasRule(PdfContentByte canvas, Rectangle bounds, BorderSpec border) {
        float width = bounds.getWidth();
        float height = bounds.getHeight();
        float length = (float) Math.hypot(width, height);
        drawBorderLine(canvas, bounds.getLeft(), bounds.getTop(), bounds.getRight(), bounds.getBottom(),
                -height / length, -width / length, border.style(), border.widthPt(), border.color());
    }

    private static void drawBoxBorders(PdfContentByte cb, Rectangle pos, BorderSpec border) {
        if (border == null || !border.hasAny()) return;
        float left = pos.getLeft();
        float right = pos.getRight();
        float bottom = pos.getBottom();
        float top = pos.getTop();
        if (border.top()) {
            drawBorderLine(cb, left, top, right, top, 0f, -1f, border.style(), border.widthPt(), border.color());
        }
        if (border.bottom()) {
            drawBorderLine(cb, left, bottom, right, bottom, 0f, 1f, border.style(), border.widthPt(), border.color());
        }
        if (border.left()) {
            drawBorderLine(cb, left, bottom, left, top, 1f, 0f, border.style(), border.widthPt(), border.color());
        }
        if (border.right()) {
            drawBorderLine(cb, right, bottom, right, top, -1f, 0f, border.style(), border.widthPt(), border.color());
        }
    }

    private static void drawBorderLine(PdfContentByte cb, float x1, float y1, float x2, float y2,
                                       float inwardX, float inwardY, String style, float thicknessPt, Color color) {
        String normalized = normalizeBorderStyle(style, "SOLID");
        float lineWidth = Math.max(0.4f, thicknessPt);
        cb.saveState();
        cb.setColorStroke(color);
        if ("DOUBLE".equals(normalized)) {
            float subWidth = Math.max(0.4f, lineWidth * 0.55f);
            float offset = Math.max(1.6f, subWidth * 1.7f);
            cb.setLineWidth(subWidth);
            cb.moveTo(x1, y1);
            cb.lineTo(x2, y2);
            cb.moveTo(x1 + inwardX * offset, y1 + inwardY * offset);
            cb.lineTo(x2 + inwardX * offset, y2 + inwardY * offset);
            cb.stroke();
        } else {
            cb.setLineWidth(lineWidth);
            if ("DASHED".equals(normalized)) {
                cb.setLineDash(3f, 2f, 0f);
            } else if ("DOTTED".equals(normalized)) {
                cb.setLineCap(PdfContentByte.LINE_CAP_ROUND);
                cb.setLineDash(0f, lineWidth * 2.5f, 0f);
            }
            cb.moveTo(x1, y1);
            cb.lineTo(x2, y2);
            cb.stroke();
        }
        cb.restoreState();
    }

    private void renderFlowHeaderV2(Document document, Map<String, Object> config, Map<String, Object> header,
                                    Map<String, Object> snapshot, List<RenderObservation> observations) throws Exception {
        List<Element> elements = new ArrayList<>();
        String orgPath = text(header.get("organizationPath"));
        String orgText = !orgPath.isBlank()
                ? resolveString(snapshot, snapshot, orgPath, null, text(header.get("organizationText")))
                : PrintExpressionSupport.renderTemplate(text(header.get("organizationText")), snapshot, snapshot, "");
        if (!orgText.isBlank()) {
            checkGlyphs("header.organization", orgText, observations);
            float orgFontSize = (float) decimal(header.get("orgFontSize"), 11);
            Paragraph org = new Paragraph(orgText, font(orgFontSize, true, BRAND));
            org.setAlignment(Element.ALIGN_CENTER);
            org.setSpacingAfter(2);
            elements.add(org);
        }
        String titleText = resolveHeaderTitle(config, header, snapshot);
        checkGlyphs("header.title", titleText, observations);
        float titleFontSize = (float) decimal(header.get("titleFontSize"), 16);
        Paragraph title = new Paragraph(titleText, font(titleFontSize, true, Color.BLACK));
        title.setAlignment(Element.ALIGN_CENTER);
        title.setSpacingAfter(3);
        elements.add(title);

        String subtitleRaw = text(header.get("subtitle"));
        if (subtitleRaw.isBlank()) subtitleRaw = text(config.get("subtitle"));
        String subtitle = PrintExpressionSupport.renderTemplate(subtitleRaw, snapshot, snapshot, "");
        String badge = PrintExpressionSupport.renderTemplate(text(header.get("badge")), snapshot, snapshot, "");
        if (!subtitle.isBlank() || !badge.isBlank()) {
            PdfPTable meta = new PdfPTable(new float[]{4f, 2f});
            meta.setWidthPercentage(100);
            meta.setSpacingAfter(4);
            PdfPCell leftCell = new PdfPCell(new Phrase(subtitle, font(8f, false, MUTED)));
            leftCell.setBorder(Rectangle.NO_BORDER);
            leftCell.setPadding(0);
            meta.addCell(leftCell);
            PdfPCell rightCell = new PdfPCell(new Phrase(badge.isBlank() ? "" : "【 " + badge + " 】", font(8f, true, BRAND)));
            rightCell.setBorder(Rectangle.NO_BORDER);
            rightCell.setHorizontalAlignment(Element.ALIGN_RIGHT);
            rightCell.setPadding(0);
            meta.addCell(rightCell);
            elements.add(meta);
        }

        BorderSpec border = resolveBorder(header, "header");
        if (!border.hasAny()) {
            for (Element el : elements) document.add(el);
            return;
        }
        PdfPTable headerBox = new PdfPTable(1);
        headerBox.setWidthPercentage(100);
        headerBox.setSpacingAfter(6);
        PdfPCell boxCell = new PdfPCell();
        boxCell.setBorder(Rectangle.NO_BORDER);
        boxCell.setPaddingTop(border.top() ? 4f : 0f);
        boxCell.setPaddingBottom(border.bottom() ? 5f : 2f);
        boxCell.setPaddingLeft(border.left() ? 6f : 0f);
        boxCell.setPaddingRight(border.right() ? 6f : 0f);
        for (Element el : elements) boxCell.addElement(el);
        boxCell.setCellEvent((c, position, canvases) ->
                drawBoxBorders(canvases[PdfPTable.LINECANVAS], position, border));
        headerBox.addCell(boxCell);
        document.add(headerBox);
    }

    private void renderFlowBlockV2(Document document, Map<String, Object> block, Map<String, Object> snapshot,
                                   List<RenderObservation> observations) throws Exception {
        String type = text(block.get("type"));
        BorderSpec boxBorder = resolveBorder(block, "block");
        if (!boxBorder.hasAny() || "pageBreak".equals(type) || "divider".equals(type)) {
            renderFlowBlockContentV2(document, document::add, block, snapshot, observations);
            return;
        }
        List<Element> collected = new ArrayList<>();
        renderFlowBlockContentV2(document, collected::add, block, snapshot, observations);
        if (collected.isEmpty()) return;

        float spacingBefore = (float) decimal(block.get("spacingBefore"), 0);
        float spacingAfter = (float) decimal(block.get("spacingAfter"), 6);
        addTableKeepingPageLimit(document, document::add, borderedFlowBox(collected, boxBorder, spacingBefore, spacingAfter));
    }

    private static PdfPTable borderedFlowBox(List<Element> content, BorderSpec border, float spacingBefore, float spacingAfter) {
        PdfPTable box = new PdfPTable(1);
        box.setWidthPercentage(100);
        box.setSplitLate(false);
        box.setSpacingBefore(spacingBefore);
        box.setSpacingAfter(spacingAfter);
        PdfPCell wrapper = new PdfPCell();
        wrapper.setBorder(Rectangle.NO_BORDER);
        wrapper.setPaddingTop(border.top() ? 4f : 1f);
        wrapper.setPaddingBottom(border.bottom() ? 4f : 1f);
        wrapper.setPaddingLeft(border.left() ? 6f : 0f);
        wrapper.setPaddingRight(border.right() ? 6f : 0f);
        for (Element el : content) {
            if (el instanceof PdfPTable t) {
                t.setSpacingBefore(0);
                t.setSpacingAfter(0);
            }
            wrapper.addElement(el);
        }
        wrapper.setCellEvent((c, position, canvases) ->
                drawBoxBorders(canvases[PdfPTable.LINECANVAS], position, border));
        box.addCell(wrapper);
        return box;
    }

    private void renderFlowBlockContentV2(Document document, ElementSink sink, Map<String, Object> block,
                                          Map<String, Object> snapshot, List<RenderObservation> observations) throws Exception {
        String id = text(block.get("id"));
        String type = text(block.get("type"));
        float spacingBefore = (float) decimal(block.get("spacingBefore"), 0);
        float spacingAfter = (float) decimal(block.get("spacingAfter"), 6);

        if ("pageBreak".equals(type)) {
            document.newPage();
            return;
        }
        if ("divider".equals(type)) {
            if (block.get("border") instanceof Map<?, ?>) {
                BorderSpec stroke = resolveBorder(block, "divider");
                addHorizontalRule(document, stroke.style(), stroke.widthPt(), stroke.color(), spacingBefore, spacingAfter);
            } else {
                float widthPt = Math.max(0.4f, mm(decimal(block.get("thicknessMm"), 0.3)));
                addHorizontalRule(document, text(block.get("style")), widthPt, BORDER, spacingBefore, spacingAfter);
            }
            return;
        }
        if ("images".equals(type)) {
            renderImagesBlock(document, sink, block, snapshot);
            return;
        }
        if ("qrcode".equals(type)) {
            String payload = resolveBlockText(block, snapshot, snapshot, "");
            if (payload.isBlank()) return;
            float sizePt = mm(decimal(block.get("sizeMm"), 22));
            Image qr = createQrImage(payload, sizePt);
            qr.setAlignment(alignment(text(block.get("align"))));
            if (spacingBefore > 0) qr.setSpacingBefore(spacingBefore);
            sink.accept(qr);
            String caption = text(block.get("caption"));
            if (!caption.isBlank()) {
                Paragraph cap = new Paragraph(PrintExpressionSupport.renderTemplate(caption, snapshot, snapshot, caption),
                        font(8f, false, MUTED));
                cap.setAlignment(alignment(text(block.get("align"))));
                cap.setSpacingAfter(spacingAfter);
                sink.accept(cap);
            }
            return;
        }
        if ("fieldGrid".equals(type)) {
            int columns = Math.max(1, Math.min(4, integer(block.get("columns"), 2)));
            String borderStyle = text(block.get("borderStyle"));
            float fontSize = (float) decimal(block.get("fontSize"), baseFontSize(8.5f));
            PdfPTable table = new PdfPTable(columns * 2);
            table.setWidthPercentage(100);
            table.setSpacingBefore(spacingBefore);
            table.setSpacingAfter(spacingAfter);
            if (bool(block.get("keepTogether"), true)) table.setKeepTogether(true);
            int usedCols = 0;
            for (Object fieldValue : list(block.get("fields"))) {
                Map<String, Object> field = map(fieldValue);
                if (!PrintExpressionSupport.isVisible(field.get("visibleWhen"), snapshot, snapshot)) continue;
                int span = Math.max(1, Math.min(columns, integer(field.get("span"), 1)));
                if (usedCols > 0 && usedCols + span > columns) {
                    while (usedCols++ < columns) {
                        addStyledGridCell(table, "", true, fontSize, borderStyle, false, Element.ALIGN_LEFT, 1);
                        addStyledGridCell(table, "", false, fontSize, borderStyle, false, Element.ALIGN_LEFT, 1);
                    }
                    usedCols = 0;
                }
                String label = text(field.get("label"));
                String val = resolveBlockText(field, snapshot, snapshot, "-");
                checkGlyphs(elementKey(id, text(field.get("id"))), label + val, observations);
                addStyledGridCell(table, label, true, fontSize, borderStyle, true, Element.ALIGN_LEFT, 1);
                addStyledGridCell(table, val, false, fontSize, borderStyle, bool(field.get("bold"), false),
                        alignment(text(field.get("align"))), span * 2 - 1);
                usedCols = (usedCols + span) % columns;
            }
            if (usedCols > 0) {
                while (usedCols++ < columns) {
                    addStyledGridCell(table, "", true, fontSize, borderStyle, false, Element.ALIGN_LEFT, 1);
                    addStyledGridCell(table, "", false, fontSize, borderStyle, false, Element.ALIGN_LEFT, 1);
                }
            }
            addTableKeepingPageLimit(document, sink, table);
            return;
        }
        if ("section".equals(type)) {
            String title = text(block.get("title"));
            String resolved = resolveBlockText(block, snapshot, snapshot, "");
            if (bool(block.get("hideWhenEmpty"), false) && resolved.isBlank()) return;
            String display = resolved.isBlank() ? "-" : resolved;
            checkGlyphs(id, title + display, observations);
            String style = text(block.get("style"));
            float fontSize = (float) decimal(block.get("fontSize"), baseFontSize(9f));
            if ("LABELED".equals(style)) {
                PdfPTable table = new PdfPTable(new float[]{1.35f, 7.65f});
                table.setWidthPercentage(100);
                table.setSpacingBefore(Math.max(1f, spacingBefore));
                table.setSpacingAfter(Math.max(1.5f, spacingAfter));
                String labelText = title.isBlank() ? ""
                        : (title.endsWith("：") || title.endsWith(":") ? title : title + "：");
                PdfPCell l = new PdfPCell(new Phrase(labelText, font(fontSize, true, Color.BLACK)));
                l.setBorder(Rectangle.NO_BORDER);
                l.setPaddingTop(2);
                l.setPaddingBottom(2);
                l.setPaddingLeft(0);
                l.setPaddingRight(4);
                l.setVerticalAlignment(Element.ALIGN_TOP);
                Paragraph body = new Paragraph(display, font(fontSize, false, Color.BLACK));
                body.setLeading(0, 1.3f);
                PdfPCell v = new PdfPCell(body);
                v.setBorder(Rectangle.NO_BORDER);
                v.setPaddingTop(2);
                v.setPaddingBottom(2);
                v.setPaddingLeft(0);
                v.setPaddingRight(0);
                v.setVerticalAlignment(Element.ALIGN_TOP);
                table.addCell(l);
                table.addCell(v);
                sink.accept(table);
                return;
            }
            if ("INLINE".equals(style)) {
                PdfPTable table = new PdfPTable(new float[]{1.2f, 7.8f});
                table.setWidthPercentage(100);
                table.setSpacingBefore(spacingBefore);
                table.setSpacingAfter(spacingAfter);
                PdfPCell l = new PdfPCell(new Phrase(title, font(fontSize, true, BRAND)));
                l.setBackgroundColor(SOFT);
                l.setBorderColor(BORDER);
                l.setPadding(5);
                PdfPCell v = new PdfPCell(new Phrase(display, font(fontSize, false, Color.BLACK)));
                v.setBorderColor(BORDER);
                v.setPadding(5);
                table.addCell(l);
                table.addCell(v);
                sink.accept(table);
                return;
            }
            if ("HIGHLIGHT".equals(style)) {
                PdfPTable table = new PdfPTable(new float[]{1.2f, 7.8f});
                table.setWidthPercentage(100);
                table.setSpacingBefore(spacingBefore);
                table.setSpacingAfter(spacingAfter);
                PdfPCell l = new PdfPCell(new Phrase(title, font(fontSize, true, Color.WHITE)));
                l.setBackgroundColor(BRAND);
                l.setBorderColor(BRAND);
                l.setPadding(5);
                PdfPCell v = new PdfPCell(new Phrase(display, font(fontSize + 0.5f, true, Color.BLACK)));
                v.setBorderColor(BRAND);
                v.setBackgroundColor(BRAND_SOFT);
                v.setPadding(5);
                table.addCell(l);
                table.addCell(v);
                sink.accept(table);
                return;
            }
            if (!title.isBlank()) {
                Paragraph heading = new Paragraph(title, font(fontSize + 1, true, Color.BLACK));
                heading.setSpacingBefore(Math.max(3, spacingBefore));
                heading.setSpacingAfter(3);
                sink.accept(heading);
            }
            PdfPTable table = new PdfPTable(1);
            table.setWidthPercentage(100);
            table.setSpacingAfter(spacingAfter);
            PdfPCell cell = new PdfPCell(new Phrase(display, font(fontSize, false, Color.BLACK)));
            cell.setPadding(6);
            cell.setBorderColor(BORDER);
            table.addCell(cell);
            sink.accept(table);
            return;
        }
        if ("table".equals(type)) {
            List<?> rawCols = list(block.get("columns"));
            List<Map<String, Object>> visibleCols = new ArrayList<>();
            for (Object colObj : rawCols) {
                Map<String, Object> col = map(colObj);
                if (!bool(col.get("hidden"), false)) visibleCols.add(col);
            }
            if (visibleCols.isEmpty()) {
                for (Object colObj : rawCols) visibleCols.add(map(colObj));
            }
            boolean showTitle = bool(block.get("showTitle"), true);
            String titleText = text(block.get("title"));
            boolean showHeader = bool(block.get("showHeader"), true);
            boolean showIndex = bool(block.get("showRowIndex"), false);
            String rowIndexLabel = text(block.get("rowIndexLabel")).isBlank() ? "序号" : text(block.get("rowIndexLabel"));
            String borderStyle = text(block.get("borderStyle"));
            boolean headerShade = bool(block.get("headerShade"), true);
            boolean striped = bool(block.get("striped"), false);
            String density = text(block.get("density"));
            float cellPadding = "COMPACT".equals(density) ? 2.5f : "COMFORTABLE".equals(density) ? 6.5f : 4.5f;
            float fontSize = (float) decimal(block.get("fontSize"), baseFontSize(8.5f));

            if (showTitle && !titleText.isBlank()) {
                Paragraph heading = new Paragraph(titleText, font(fontSize + 1, true, Color.BLACK));
                heading.setSpacingBefore(Math.max(2, spacingBefore));
                heading.setSpacingAfter(3);
                sink.accept(heading);
            }

            int totalCols = Math.max(1, visibleCols.size() + (showIndex ? 1 : 0));
            float[] widths = new float[totalCols];
            int wIdx = 0;
            if (showIndex) widths[wIdx++] = 0.55f;
            for (Map<String, Object> col : visibleCols) {
                widths[wIdx++] = Math.max(0.2f, (float) decimal(col.get("width"), 1));
            }
            if (visibleCols.isEmpty() && !showIndex) widths[0] = 1f;

            PdfPTable table = new PdfPTable(widths);
            table.setWidthPercentage(100);
            table.setSpacingBefore(showTitle && !titleText.isBlank() ? 0 : spacingBefore);
            table.setSpacingAfter(spacingAfter);
            if (showHeader && bool(block.get("repeatHeader"), true)) table.setHeaderRows(1);
            table.setSplitLate(false);
            table.setSplitRows(true);

            if (showHeader) {
                if (showIndex) {
                    addTableCellV2(table, rowIndexLabel, true, fontSize, borderStyle, true, Element.ALIGN_CENTER, headerShade, false, cellPadding);
                }
                for (Map<String, Object> col : visibleCols) {
                    addTableCellV2(table, text(col.get("label")), true, fontSize, borderStyle, true,
                            alignment(text(col.get("align"))), headerShade, false, cellPadding);
                }
            }

            List<?> rows = list(PrintExpressionSupport.resolvePath(snapshot, text(block.get("path"))));
            int rowNo = 1;
            for (int rIdx = 0; rIdx < rows.size(); rIdx++) {
                Map<String, Object> row = map(rows.get(rIdx));
                boolean isStripedRow = striped && (rIdx % 2 == 1);
                if (showIndex) {
                    addTableCellV2(table, Integer.toString(rowNo++), false, fontSize, borderStyle, false, Element.ALIGN_CENTER, headerShade, isStripedRow, cellPadding);
                }
                for (Map<String, Object> col : visibleCols) {
                    String val = resolveBlockText(col, row, snapshot, "-");
                    checkGlyphs(elementKey(id, text(col.get("id"))), val, observations);
                    addTableCellV2(table, val, false, fontSize, borderStyle,
                            bool(col.get("bold"), false), alignment(text(col.get("align"))), headerShade, isStripedRow, cellPadding);
                }
            }
            if (rows.isEmpty()) {
                String emptyText = text(block.get("emptyText")).isBlank() ? "暂无记录" : text(block.get("emptyText"));
                PdfPCell empty = new PdfPCell(new Phrase(emptyText, font(fontSize, false, MUTED)));
                empty.setColspan(Math.max(1, totalCols));
                empty.setPadding(8);
                empty.setHorizontalAlignment(Element.ALIGN_CENTER);
                empty.setBorderColor(BORDER);
                table.addCell(empty);
            } else if (!text(block.get("endMarkerText")).isBlank()) {
                PdfPCell end = new PdfPCell(new Phrase(text(block.get("endMarkerText")), font(fontSize - 0.5f, false, MUTED)));
                end.setColspan(Math.max(1, totalCols));
                end.setPadding(4);
                end.setHorizontalAlignment(Element.ALIGN_CENTER);
                end.setBorderColor(BORDER_LIGHT);
                if ("NONE".equals(borderStyle)) end.setBorder(Rectangle.NO_BORDER);
                table.addCell(end);
            }
            Map<String, Object> summary = map(block.get("summaryRow"));
            if (!summary.isEmpty()) {
                String label = text(summary.get("label")).isBlank() ? "合计" : text(summary.get("label"));
                String val = resolveBlockText(summary, snapshot, snapshot, "");
                PdfPCell sumCell = new PdfPCell(new Phrase(label + "：" + val, font(fontSize, true, Color.BLACK)));
                sumCell.setColspan(Math.max(1, totalCols));
                sumCell.setPadding(5);
                sumCell.setBackgroundColor(SOFT);
                sumCell.setBorderColor(BORDER);
                sumCell.setHorizontalAlignment(alignment(text(summary.get("align")).isBlank() ? "RIGHT" : text(summary.get("align"))));
                table.addCell(sumCell);
            }
            sink.accept(table);
            return;
        }
        if ("repeatGrid".equals(type)) {
            int columns = Math.max(1, Math.min(4, integer(block.get("columns"), 3)));
            boolean cellBorder = bool(block.get("cellBorder"), true);
            List<?> rows = list(PrintExpressionSupport.resolvePath(snapshot, text(block.get("path"))));
            List<?> lines = list(block.get("lines"));
            PdfPTable grid = new PdfPTable(columns);
            grid.setWidthPercentage(100);
            grid.setSpacingBefore(spacingBefore);
            grid.setSpacingAfter(spacingAfter);
            int count = 0;
            for (Object rowObj : rows) {
                Map<String, Object> row = map(rowObj);
                Paragraph p = new Paragraph();
                p.setLeading(0, 1.25f);
                boolean first = true;
                for (Object lineObj : lines) {
                    Map<String, Object> line = map(lineObj);
                    if (!PrintExpressionSupport.isVisible(line.get("visibleWhen"), row, snapshot)) continue;
                    String content = resolveBlockText(line, row, snapshot, "").trim();
                    if (content.isBlank()) continue;
                    checkGlyphs(id, content, observations);
                    if (!first) p.add(Chunk.NEWLINE);
                    first = false;
                    p.add(new Chunk(content, font((float) decimal(line.get("fontSize"), 9), bool(line.get("bold"), false), Color.BLACK)));
                }
                PdfPCell cell = new PdfPCell(p);
                cell.setPadding(5);
                cell.setBorderColor(BORDER_LIGHT);
                if (!cellBorder) cell.setBorder(Rectangle.NO_BORDER);
                grid.addCell(cell);
                count++;
            }
            while (count % columns != 0) {
                PdfPCell empty = new PdfPCell(new Phrase("", font(8, false, Color.BLACK)));
                empty.setPadding(5);
                empty.setBorderColor(BORDER_LIGHT);
                if (!cellBorder) empty.setBorder(Rectangle.NO_BORDER);
                grid.addCell(empty);
                count++;
            }
            if (!text(block.get("endMarkerText")).isBlank()) {
                PdfPCell end = new PdfPCell(new Phrase(text(block.get("endMarkerText")), font(8f, false, MUTED)));
                end.setColspan(columns);
                end.setPadding(4);
                end.setHorizontalAlignment(Element.ALIGN_CENTER);
                end.setBorderColor(BORDER_LIGHT);
                if (!cellBorder) end.setBorder(Rectangle.NO_BORDER);
                grid.addCell(end);
            }
            sink.accept(grid);
            return;
        }
        if ("signature".equals(type)) {
            List<?> items = list(block.get("items"));
            if (!items.isEmpty()) {
                int cols = Math.max(1, Math.min(4, integer(block.get("columns"), Math.min(4, items.size()))));
                PdfPTable table = new PdfPTable(cols);
                table.setWidthPercentage(100);
                table.setSpacingBefore(Math.max(4, spacingBefore));
                table.setSpacingAfter(spacingAfter);
                if (bool(block.get("keepTogether"), true)) table.setKeepTogether(true);
                float sigFontSize = (float) decimal(block.get("fontSize"), baseFontSize(9f));
                int count = 0;
                for (Object itemObj : items) {
                    Map<String, Object> item = map(itemObj);
                    String label = text(item.get("label"));
                    String val = bool(item.get("blankLine"), false) ? "____________"
                            : resolveBlockText(item, snapshot, snapshot, "____________");
                    checkGlyphs(elementKey(id, text(item.get("id"))), label + val, observations);
                    PdfPCell cell = new PdfPCell(new Phrase(label + "：" + val, font(sigFontSize, false, Color.BLACK)));
                    cell.setPadding(5);
                    cell.setBorderColor(BORDER);
                    table.addCell(cell);
                    count++;
                }
                while (count % cols != 0) {
                    PdfPCell empty = new PdfPCell(new Phrase("", font(sigFontSize, false, Color.BLACK)));
                    empty.setBorderColor(BORDER);
                    table.addCell(empty);
                    count++;
                }
                addTableKeepingPageLimit(document, sink, table);
            } else {
                PdfPTable table = new PdfPTable(new float[]{1, 2, 1, 2});
                table.setWidthPercentage(100);
                addCell(table, text(block.get("leftLabel")), true);
                addCell(table, value(snapshot, text(block.get("leftPath")), ""), false);
                addCell(table, text(block.get("rightLabel")), true);
                addCell(table, value(snapshot, text(block.get("rightPath")), ""), false);
                table.setSpacingBefore(5);
                sink.accept(table);
            }
            return;
        }
        if ("text".equals(type)) {
            String resolved = resolveBlockText(block, snapshot, snapshot, "");
            if (bool(block.get("hideWhenEmpty"), false) && resolved.isBlank()) return;
            String title = text(block.get("title"));
            String combined = title.isBlank() ? resolved : (title + "：" + (resolved.isBlank() ? "-" : resolved));
            checkGlyphs(id, combined, observations);
            Paragraph paragraph = new Paragraph(combined,
                    font((float) decimal(block.get("fontSize"), 9), bool(block.get("bold"), false), Color.BLACK));
            paragraph.setAlignment(alignment(text(block.get("align"))));
            paragraph.setSpacingBefore(spacingBefore);
            paragraph.setSpacingAfter(spacingAfter);
            sink.accept(paragraph);
        }
    }

    // ==================== V2 ENHANCED CANVAS RENDERING ====================

    private byte[] renderCanvasV2(Map<String, Object> config, Map<String, Object> snapshot,
                                  List<RenderObservation> observations, Slice slice) {
        Map<String, Object> paper = map(config.get("paper"));
        float width = mm(decimal(paper.get("widthMm"), 80));
        float height = mm(decimal(paper.get("heightMm"), 55));
        float offsetX = mm(decimal(paper.get("offsetXMm"), 0));
        float offsetY = mm(decimal(paper.get("offsetYMm"), 0));
        Document document = new Document(new Rectangle(width, height), 0, 0, 0, 0);
        try {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            PdfWriter writer = PdfWriter.getInstance(document, output);
            document.addCreator("RHN Configurable Printing Service V2");
            document.open();
            PdfContentByte canvas = writer.getDirectContent();
            writer.setPageEmpty(false);
            boolean includeForm = slice == null || slice.includeForm();
            if (includeForm) drawWatermark(canvas, document.getPageSize(), map(config.get("watermark")), snapshot);
            for (Object elementValue : list(config.get("elements"))) {
                Map<String, Object> element = map(elementValue);
                if (!includeForm && !isOrderSheetTable(element)) continue;
                if (!PrintExpressionSupport.isVisible(element.get("visibleWhen"), snapshot, snapshot)) continue;
                String prevElFont = pushFontFamily(text(element.get("fontFamily")));
                try {
                    renderCanvasElementV2(canvas, height, offsetX, offsetY, element, snapshot, observations, slice);
                } finally {
                    popFontFamily(prevElFont);
                }
            }
            document.close();
            return output.toByteArray();
        } catch (RuntimeException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IllegalStateException("Configurable V2 canvas PDF rendering failed", exception);
        } finally {
            if (document.isOpen()) document.close();
        }
    }

    private void renderCanvasElementV2(PdfContentByte canvas, float pageHeight, float offsetX, float offsetY,
                                       Map<String, Object> element, Map<String, Object> snapshot,
                                       List<RenderObservation> observations, Slice slice) throws Exception {
        String id = text(element.get("id"));
        String type = text(element.get("type"));
        float x = mm(decimal(element.get("xMm"), 0)) + offsetX;
        float yTop = pageHeight - mm(decimal(element.get("yMm"), 0)) - offsetY;
        float width = mm(decimal(element.get("widthMm"), 20));
        float height = mm(decimal(element.get("heightMm"), 6));
        float yBottom = yTop - height;

        boolean hasCustomBorder = element.get("border") instanceof Map<?, ?>;
        Rectangle bounds = new Rectangle(x, yBottom, x + width, yTop);
        BorderSpec border = hasCustomBorder ? resolveBorder(element, "line".equals(type) ? "canvasLine" : "canvas") : null;
        if ("line".equals(type)) {
            if (hasCustomBorder) {
                drawCanvasRule(canvas, bounds, border);
                return;
            }
            canvas.saveState();
            canvas.setLineWidth(Math.max(0.3f, mm(decimal(element.get("lineWidthMm"), 0.25))));
            if (bool(element.get("dashed"), false)) canvas.setLineDash(3f, 2f, 0f);
            canvas.moveTo(x, yTop);
            canvas.lineTo(x + width, yTop - height);
            canvas.stroke();
            canvas.restoreState();
            return;
        }
        if ("box".equals(type)) {
            canvas.saveState();
            canvas.setLineWidth(Math.max(0.3f, mm(decimal(element.get("lineWidthMm"), 0.25))));
            if (bool(element.get("dashed"), false)) canvas.setLineDash(3f, 2f, 0f);
            if (element.containsKey("fillGray")) {
                float gray = Math.max(0.7f, Math.min(1f, (float) decimal(element.get("fillGray"), 0.95)));
                canvas.setGrayFill(gray);
                canvas.rectangle(x, yBottom, width, height);
                if (hasCustomBorder) canvas.fill();
                else canvas.fillStroke();
            } else if (!hasCustomBorder) {
                canvas.rectangle(x, yBottom, width, height);
                canvas.stroke();
            }
            canvas.restoreState();
            drawBoxBorders(canvas, bounds, border);
            return;
        }
        if ("barcode".equals(type)) {
            String code = resolveBlockText(element, snapshot, snapshot, "");
            drawBarcode128(canvas, element, x, yBottom, width, height, code);
            drawBoxBorders(canvas, bounds, border);
            return;
        }
        if ("qrcode".equals(type)) {
            String content = resolveBlockText(element, snapshot, snapshot, "");
            if (!content.isBlank()) {
                float side = Math.min(width, height);
                Image qr = createQrImage(content, side);
                qr.setAbsolutePosition(x + (width - side) / 2f, yBottom + (height - side) / 2f);
                canvas.addImage(qr);
            }
            drawBoxBorders(canvas, bounds, border);
            return;
        }
        if ("list".equals(type) && Boolean.TRUE.equals(element.get("fixedLines"))) {
            if (slice == null || slice.includeForm()) drawBoxBorders(canvas, bounds, border);
            drawFixedPrintLines(canvas, element, snapshot, x, yTop, observations, isOrderSheetTable(element) ? slice : null);
            return;
        }
        drawBoxBorders(canvas, bounds, border);
        if ("list".equals(type)) {
            List<?> rows = list(PrintExpressionSupport.resolvePath(snapshot, text(element.get("path"))));
            int maxRows = Math.max(1, Math.min(30, integer(element.get("maxRows"), 8)));
            float rowHeight = mm(decimal(element.get("rowHeightMm"), 5));
            List<?> cols = list(element.get("columns"));
            int count = Math.min(rows.size(), maxRows);
            for (int r = 0; r < count; r++) {
                Map<String, Object> row = map(rows.get(r));
                float rowYTop = yTop - r * rowHeight;
                float rowYBottom = rowYTop - rowHeight;
                if (rowYBottom < yBottom - 0.5f) {
                    observations.add(new RenderObservation("OVERFLOW", id, "列表行超出容器高度，已截断"));
                    break;
                }
                for (Object colObj : cols) {
                    Map<String, Object> col = map(colObj);
                    float colX = x + mm(decimal(col.get("xOffsetMm"), 0));
                    float colW = mm(decimal(col.get("widthMm"), 20));
                    String val = resolveBlockText(col, row, snapshot, "");
                    checkGlyphs(elementKey(id, text(col.get("id"))), val, observations);
                    float fs = (float) decimal(col.get("fontSize"), 8);
                    drawFittedCanvasText(canvas, elementKey(id, text(col.get("id"))), val, colX, rowYBottom,
                            colX + colW, rowYTop, fs, bool(col.get("bold"), false),
                            alignment(text(col.get("align"))), 0.4f, "WRAP", observations);
                }
            }
            return;
        }
        if (!"text".equals(type)) return;

        if (!hasCustomBorder && bool(element.get("border"), false)) {
            canvas.saveState();
            canvas.setColorStroke(BORDER);
            canvas.rectangle(x, yBottom, width, height);
            canvas.stroke();
            canvas.restoreState();
        }
        String content = resolveBlockText(element, snapshot, snapshot, "");
        checkGlyphs(id, content, observations);
        float fontSize = (float) decimal(element.get("fontSize"), baseFontSize(9f));
        int align = alignment(text(element.get("align")));
        float padding = mm(decimal(element.get("paddingMm"), 0.8));
        String overflow = text(element.get("overflow")).isBlank() ? "WARN" : text(element.get("overflow"));
        drawFittedCanvasText(canvas, id, content, x + padding, yBottom, x + width - padding, yTop,
                fontSize, bool(element.get("bold"), false), align,
                element.get("paddingMm") == null ? null : padding, overflow, observations);
    }

    @Override
    public Measurement measureOrderSheet(String configJson, Map<String, Object> snapshot) {
        Map<String, Object> config = jsonCodec.readObject(configJson);
        Map<String, Object> table = orderSheetTable(config);
        Map<String, Object> paper = map(config.get("paper"));
        List<RenderObservation> observations = new ArrayList<>();
        activeFontFamily.set(text(paper.get("fontFamily")));
        activeBaseFontSize.set((float) decimal(paper.get("fontSize"), 8));
        String previousFamily = pushFontFamily(text(table.get("fontFamily")));
        try {
            List<FixedPrintRow> rows = planFixedPrintRows(table, snapshot, 0, observations);
            requirePrintableOrderSheet(observations);
            return new Measurement(fixedPageCapacity(table), rows.stream().map(FixedPrintRow::lineCount).toList());
        } finally {
            popFontFamily(previousFamily);
            activeFontFamily.remove();
            activeBaseFontSize.remove();
        }
    }

    @Override
    public byte[] renderOrderSheetPage(String configJson, Map<String, Object> snapshot, Slice slice) {
        if (slice == null || slice.sourceLine() < 0 || slice.pageLine() < 0 || slice.lineCount() < 1) {
            throw badRequest("PRINT_ORDER_SHEET_SLICE_INVALID", "医嘱单打印行位无效");
        }
        Map<String, Object> config = jsonCodec.readObject(configJson);
        orderSheetTable(config);
        Map<String, Object> paper = map(config.get("paper"));
        List<RenderObservation> observations = new ArrayList<>();
        activeFontFamily.set(text(paper.get("fontFamily")));
        activeBaseFontSize.set((float) decimal(paper.get("fontSize"), 8));
        try {
            byte[] pdf = renderCanvasV2(config, snapshot, observations, slice);
            requirePrintableOrderSheet(observations);
            return pdf;
        } finally {
            activeFontFamily.remove();
            activeBaseFontSize.remove();
        }
    }

    private Map<String, Object> orderSheetTable(Map<String, Object> config) {
        return list(config.get("elements")).stream().map(this::map).filter(this::isOrderSheetTable).findFirst()
                .orElseThrow(() -> badRequest("PRINT_ORDER_SHEET_TABLE_MISSING", "模板缺少固定医嘱明细表格"));
    }

    private boolean isOrderSheetTable(Map<String, Object> element) {
        return "list".equals(element.get("type")) && "orders".equals(element.get("path"))
                && Boolean.TRUE.equals(element.get("fixedLines"));
    }

    private void requirePrintableOrderSheet(List<RenderObservation> observations) {
        if (!observations.isEmpty()) {
            throw badRequest("PRINT_ORDER_SHEET_LAYOUT_FAILED", observations.getFirst().message());
        }
    }

    private int fixedHeaderLines(Map<String, Object> element) {
        return list(element.get("columns")).stream().map(this::map)
                .anyMatch(column -> !text(column.get("headerGroup")).isBlank()) ? 2 : 1;
    }

    private int fixedPageCapacity(Map<String, Object> element) {
        return (int) Math.floor(decimal(element.get("heightMm"), 0)
                / decimal(element.get("rowHeightMm"), 1) + 0.000001) - fixedHeaderLines(element);
    }

    private List<FixedPrintRow> planFixedPrintRows(Map<String, Object> element, Map<String, Object> snapshot,
                                                   float x, List<RenderObservation> observations) {
        String elementId = text(element.get("id"));
        int textLinesPerRow = FixedPrintLines.textLinesPerRow(element.get("textLinesPerRow"));
        List<?> rows = list(PrintExpressionSupport.resolvePath(snapshot, text(element.get("path"))));
        List<FixedPrintRow> plan = new ArrayList<>();
        int firstLine = 0;
        for (Object row : rows) {
            List<FixedPrintCell> cells = new ArrayList<>();
            int occupied = 1;
            for (Object rawColumn : list(element.get("columns"))) {
                Map<String, Object> column = map(rawColumn);
                float left = x + mm(decimal(column.get("xOffsetMm"), 0));
                float width = mm(decimal(column.get("widthMm"), 0));
                float padding = mm(0.6);
                int align = alignment(text(column.get("align")));
                Font cellFont = font((float) decimal(column.get("fontSize"), baseFontSize(8f)),
                        bool(column.get("bold"), false), Color.BLACK);
                String content = resolveBlockText(column, map(row), snapshot, "");
                String columnId = elementKey(elementId, text(column.get("id")));
                checkGlyphs(columnId, content, observations);
                List<String> lines;
                try {
                    lines = FixedPrintLines.wrap(content, cellFont, width - 2 * padding);
                } catch (IllegalArgumentException exception) {
                    observations.add(new RenderObservation("OVERFLOW", columnId, "固定表格列过窄，无法完整显示文字"));
                    return List.of();
                }
                float anchor = switch (align) {
                    case Element.ALIGN_CENTER -> left + width / 2;
                    case Element.ALIGN_RIGHT -> left + width - padding;
                    default -> left + padding;
                };
                cells.add(new FixedPrintCell(lines, cellFont, anchor, align));
                occupied = Math.max(occupied, Math.ceilDiv(lines.size(), textLinesPerRow));
            }
            plan.add(new FixedPrintRow(firstLine, occupied, cells));
            firstLine += occupied;
        }
        return plan;
    }

    private void drawFixedPrintLines(PdfContentByte canvas, Map<String, Object> element,
                                     Map<String, Object> snapshot, float x, float yTop,
                                     List<RenderObservation> observations, Slice slice) {
        float lineHeight = mm(decimal(element.get("rowHeightMm"), 0));
        int textLinesPerRow = FixedPrintLines.textLinesPerRow(element.get("textLinesPerRow"));
        int capacity = fixedPageCapacity(element);
        List<FixedPrintRow> plan = planFixedPrintRows(element, snapshot, x, observations);
        int totalLines = plan.isEmpty() ? 0 : plan.getLast().firstLine() + plan.getLast().lineCount();
        int sourceStart = slice == null ? 0 : slice.sourceLine();
        int pageStart = slice == null ? 0 : slice.pageLine();
        int count = slice == null ? totalLines : slice.lineCount();
        if (pageStart > capacity || count > capacity - pageStart || sourceStart > totalLines || count > totalLines - sourceStart) {
            observations.add(new RenderObservation("OVERFLOW", text(element.get("id")), "固定表格内容超过指定行位范围"));
            return;
        }
        int headerLines = fixedHeaderLines(element);
        if (slice == null || slice.includeForm()) {
            drawFixedPrintGrid(canvas, element, x, yTop, lineHeight, capacity + headerLines, observations);
        }
        for (FixedPrintRow row : plan) {
            for (FixedPrintCell cell : row.cells()) {
                for (int line = 0; line < cell.lines().size(); line++) {
                    int sourceLine = row.firstLine() + line / textLinesPerRow;
                    if (sourceLine < sourceStart || sourceLine >= sourceStart + count) continue;
                    int physicalLine = headerLines + pageStart + sourceLine - sourceStart;
                    int subLine = line % textLinesPerRow;
                    int linesInRow = Math.min(textLinesPerRow, cell.lines().size() - (line - subLine));
                    float lineOffset = (subLine - (linesInRow - 1) / 2f) * cell.font().getSize() * FixedPrintLines.TEXT_LEADING;
                    float baseline = yTop - (physicalLine + 0.5f) * lineHeight - cell.font().getSize() * 0.3f - lineOffset;
                    ColumnText.showTextAligned(canvas, cell.alignment(), new Phrase(cell.lines().get(line), cell.font()),
                            cell.anchor(), baseline, 0);
                }
            }
        }
    }

    private void drawFixedPrintGrid(PdfContentByte canvas, Map<String, Object> element, float x, float yTop,
                                    float lineHeight, int capacity, List<RenderObservation> observations) {
        float width = mm(decimal(element.get("widthMm"), 0));
        float bottom = yTop - capacity * lineHeight;
        boolean grouped = fixedHeaderLines(element) == 2;
        float columnTop = grouped ? yTop - lineHeight : yTop;
        List<Map<String, Object>> columns = list(element.get("columns")).stream().map(this::map).toList();
        canvas.saveState();
        canvas.setLineWidth(0.4f);
        canvas.setColorStroke(Color.BLACK);
        for (int line = 0; line <= capacity; line++) {
            float y = yTop - line * lineHeight;
            canvas.moveTo(x, y);
            canvas.lineTo(x + width, y);
        }
        canvas.moveTo(x + width, yTop);
        canvas.lineTo(x + width, bottom);
        String previousGroup = null;
        for (Map<String, Object> column : columns) {
            float left = x + mm(decimal(column.get("xOffsetMm"), 0));
            String group = text(column.get("headerGroup"));
            canvas.moveTo(left, group.equals(previousGroup) ? columnTop : yTop);
            canvas.lineTo(left, bottom);
            previousGroup = group;
        }
        canvas.stroke();
        canvas.restoreState();
        for (Object rawColumn : list(element.get("columns"))) {
            Map<String, Object> column = map(rawColumn);
            String label = text(column.get("label"));
            float left = x + mm(decimal(column.get("xOffsetMm"), 0));
            float columnWidth = mm(decimal(column.get("widthMm"), 0));
            Font headline = font((float) decimal(column.get("fontSize"), baseFontSize(8f)), true, Color.BLACK);
            String id = elementKey(text(element.get("id")), text(column.get("id")));
            checkGlyphs(id, label, observations);
            if (headline.getBaseFont().getWidthPoint(label, headline.getSize()) > columnWidth - mm(1.2)) {
                observations.add(new RenderObservation("OVERFLOW", id, "固定表格列标题超出列宽"));
                continue;
            }
            ColumnText.showTextAligned(canvas, Element.ALIGN_CENTER, new Phrase(label, headline),
                    left + columnWidth / 2, columnTop - lineHeight / 2 - headline.getSize() * 0.3f, 0);
        }
        if (grouped) {
            for (int start = 0; start < columns.size();) {
                Map<String, Object> first = columns.get(start);
                String group = text(first.get("headerGroup"));
                int end = start + 1;
                while (end < columns.size() && group.equals(text(columns.get(end).get("headerGroup")))) end++;
                Map<String, Object> last = columns.get(end - 1);
                float left = mm(decimal(first.get("xOffsetMm"), 0));
                float right = mm(decimal(last.get("xOffsetMm"), 0) + decimal(last.get("widthMm"), 0));
                Font groupFont = font(baseFontSize(8f), true, Color.BLACK);
                checkGlyphs(text(element.get("id")), group, observations);
                ColumnText.showTextAligned(canvas, Element.ALIGN_CENTER, new Phrase(group, groupFont),
                        x + (left + right) / 2, yTop - lineHeight / 2 - groupFont.getSize() * 0.3f, 0);
                start = end;
            }
        }
    }

    private record FixedPrintRow(int firstLine, int lineCount, List<FixedPrintCell> cells) {}
    private record FixedPrintCell(List<String> lines, Font font, float anchor, int alignment) {}

    private void drawFittedCanvasText(PdfContentByte canvas, String elementId, String content,
                                      float llx, float lly, float urx, float ury,
                                      float requestedFontSize, boolean bold, int align,
                                      Float explicitPadY, String overflowMode,
                                      List<RenderObservation> observations) throws Exception {
        float boxHeight = ury - lly;
        float fontSize = requestedFontSize;
        float minShrink = Math.max(5.5f, requestedFontSize * 0.68f);

        while (true) {
            float leading = fontSize * 1.18f;
            float padY = explicitPadY != null ? explicitPadY : computeAutoPadY(boxHeight, leading);
            float effectiveLeading = (explicitPadY == null && boxHeight < leading) ? Math.max(fontSize, boxHeight) : leading;
            ColumnText probe = new ColumnText(canvas);
            probe.setSimpleColumn(new Phrase(content, font(fontSize, bold, Color.BLACK)),
                    llx, lly + padY, urx, ury - padY, effectiveLeading, align);
            int status = probe.go(true);
            if ((status & ColumnText.NO_MORE_TEXT) != 0) {
                ColumnText draw = new ColumnText(canvas);
                draw.setSimpleColumn(new Phrase(content, font(fontSize, bold, Color.BLACK)),
                        llx, lly + padY, urx, ury - padY, effectiveLeading, align);
                draw.go();
                return;
            }
            if ("SHRINK".equals(overflowMode) && fontSize - 0.5f >= minShrink) {
                fontSize -= 0.5f;
                continue;
            }
            observations.add(new RenderObservation("OVERFLOW", elementId,
                    "固定区域文本溢出（字号 " + fontSize + "pt，框高 " + String.format("%.1f", boxHeight / POINTS_PER_MM) + "mm）"));
            ColumnText draw = new ColumnText(canvas);
            draw.setSimpleColumn(new Phrase(content, font(fontSize, bold, Color.BLACK)),
                    llx, lly + padY, urx, ury - padY, effectiveLeading, align);
            draw.go();
            return;
        }
    }

    private float computeAutoPadY(float height, float leading) {
        float padY = mm(0.8);
        if (height - 2 * padY < leading) {
            padY = Math.max(0f, (height - leading) / 2f);
            if (height < leading) padY = 0f;
        }
        return padY;
    }

    // ==================== SHARED RENDERING HELPERS ====================

    private void renderImagesBlock(Document document, ElementSink sink, Map<String, Object> block, Map<String, Object> snapshot) throws Exception {
        List<?> images = list(resolve(snapshot, text(block.get("path"))));
        if (images.size() > 4) throw new IllegalArgumentException("At most four report images are supported");
        String title = text(block.get("title"));
        if (!title.isBlank() && !images.isEmpty()) {
            Paragraph heading = new Paragraph(title, font(10, true, Color.BLACK));
            heading.setSpacingBefore(5);
            heading.setSpacingAfter(4);
            sink.accept(heading);
        }
        for (Object item : images) {
            Map<String, Object> source = map(item);
            String encoded = text(source.get("contentBase64"));
            if (encoded.isBlank() || encoded.length() > 14_000_000) {
                throw new IllegalArgumentException("Missing or oversized report image");
            }
            byte[] bytes = Base64.getDecoder().decode(encoded);
            String digest = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(bytes));
            if (!digest.equals(text(source.get("contentHash")))) {
                throw new IllegalArgumentException("Report image digest mismatch");
            }
            Image image = Image.getInstance(bytes);
            if (image.getWidth() * image.getHeight() > 20_000_000) {
                throw new IllegalArgumentException("Report image pixel limit exceeded");
            }
            image.scaleToFit(document.getPageSize().getWidth() - document.leftMargin() - document.rightMargin(),
                    mm(decimal(block.get("maxHeightMm"), 120)));
            image.setAlignment(Element.ALIGN_CENTER);
            sink.accept(image);
            Paragraph caption = new Paragraph(text(source.get("caption")), font(9, false, MUTED));
            caption.setAlignment(Element.ALIGN_CENTER);
            caption.setSpacingAfter(8);
            sink.accept(caption);
        }
    }

    private void drawBarcode128(PdfContentByte canvas, Map<String, Object> element,
                                float x, float yBottom, float width, float height, String code) throws Exception {
        if (code.isBlank()) return;
        Barcode128 barcode = new Barcode128();
        barcode.setCode(code);
        barcode.setBarHeight(Math.max(8, height - (bool(element.get("showText"), false) ? 8 : 0)));
        barcode.setX(0.8f);
        if (element.containsKey("moduleWidthMm")) barcode.setX(mm(decimal(element.get("moduleWidthMm"), 0.25)));
        barcode.setFont(bool(element.get("showText"), false) ? cjk : null);
        barcode.setSize(6);
        Image image = barcode.createImageWithBarcode(canvas, Color.BLACK, Color.BLACK);
        if (element.containsKey("moduleWidthMm")) {
            float quiet = mm(decimal(element.get("quietZoneMm"), 2.5));
            if (quiet < barcode.getX() * 10 || image.getWidth() + quiet * 2 > width) {
                throw new IllegalArgumentException("Barcode does not fit its configured module width and quiet zone");
            }
            image.setAbsolutePosition(x + (width - image.getWidth()) / 2, yBottom);
        } else {
            image.scaleAbsolute(width, height);
            image.setAbsolutePosition(x, yBottom);
        }
        canvas.addImage(image);
    }

    private Image createQrImage(String payload, float sizePt) throws Exception {
        QrCodeMatrix matrix = QrCodeMatrix.encode(payload);
        int modules = matrix.size();
        int quiet = 2;
        int dim = modules + quiet * 2;
        java.awt.image.BufferedImage buffered = new java.awt.image.BufferedImage(dim * 4, dim * 4, java.awt.image.BufferedImage.TYPE_BYTE_BINARY);
        java.awt.Graphics2D g = buffered.createGraphics();
        g.setColor(Color.WHITE);
        g.fillRect(0, 0, dim * 4, dim * 4);
        g.setColor(Color.BLACK);
        for (int y = 0; y < modules; y++) {
            for (int x = 0; x < modules; x++) {
                if (matrix.get(x, y)) g.fillRect((x + quiet) * 4, (y + quiet) * 4, 4, 4);
            }
        }
        g.dispose();
        Image img = Image.getInstance(buffered, null);
        img.scaleAbsolute(sizePt, sizePt);
        return img;
    }

    private void drawWatermark(PdfContentByte under, Rectangle page, Map<String, Object> watermark,
                               Map<String, Object> snapshot) {
        if (watermark.isEmpty()) return;
        if (!PrintExpressionSupport.isVisible(watermark.get("visibleWhen"), snapshot, snapshot)) return;
        String text = PrintExpressionSupport.renderTemplate(text(watermark.get("text")), snapshot, snapshot, "");
        if (text.isBlank()) return;
        float opacity = Math.max(0.04f, Math.min(0.45f, (float) decimal(watermark.get("opacity"), 0.14)));
        under.saveState();
        PdfGState gs = new PdfGState();
        gs.setFillOpacity(opacity);
        under.setGState(gs);
        float fontSize = Math.max(18f, Math.min(48f, page.getWidth() / 10f));
        ColumnText.showTextAligned(under, Element.ALIGN_CENTER,
                new Phrase(text, font(fontSize, true, MUTED)),
                page.getWidth() / 2f, page.getHeight() / 2f, 35f);
        under.restoreState();
    }

    private String resolveBlockText(Map<String, Object> node, Map<String, Object> primary,
                                    Map<String, Object> root, String fallback) {
        String tpl = text(node.get("template"));
        if (!tpl.isBlank()) return normalizeHtmlLineBreaks(PrintExpressionSupport.renderTemplate(tpl, primary, root, fallback));
        String path = text(node.get("path"));
        if (!path.isBlank()) return normalizeHtmlLineBreaks(resolveString(primary, root, path, text(node.get("format")), fallback));
        String literal = text(node.get("text"));
        return literal.isBlank() ? fallback : normalizeHtmlLineBreaks(literal);
    }

    private static String normalizeHtmlLineBreaks(String value) {
        return value == null ? null : value.replaceAll("(?i)<br\\s*/?>", "\n");
    }

    private String resolveString(Map<String, Object> primary, Map<String, Object> root,
                                 String path, String format, String fallback) {
        Object raw = PrintExpressionSupport.resolveScoped(primary, root, path);
        return PrintExpressionSupport.formatValue(raw, format, primary, root, fallback);
    }

    private void addStyledGridCell(PdfPTable table, String value, boolean label, float fontSize,
                                   String borderStyle, boolean bold, int align, int colspan) {
        PdfPCell cell = new PdfPCell(new Phrase(value == null ? "" : value,
                font(label ? Math.max(7.5f, fontSize - 0.5f) : fontSize, bold || label, label ? MUTED : Color.BLACK)));
        cell.setColspan(colspan);
        cell.setPadding(4.5f);
        cell.setHorizontalAlignment(align);
        cell.setVerticalAlignment(Element.ALIGN_MIDDLE);
        if ("NONE".equals(borderStyle)) {
            cell.setBorder(Rectangle.NO_BORDER);
        } else if ("UNDERLINE".equals(borderStyle)) {
            cell.setBorder(Rectangle.BOTTOM);
            cell.setBorderColorBottom(BORDER_LIGHT);
        } else {
            cell.setBorderColor(BORDER);
            if (label) cell.setBackgroundColor(SOFT);
        }
        table.addCell(cell);
    }

    private void addTableCellV2(PdfPTable table, String value, boolean header, float fontSize,
                                String borderStyle, boolean bold, int align) {
        addTableCellV2(table, value, header, fontSize, borderStyle, bold, align, true, false, 4.5f);
    }

    private void addTableCellV2(PdfPTable table, String value, boolean header, float fontSize,
                                String borderStyle, boolean bold, int align,
                                boolean headerShade, boolean stripedRow, float cellPadding) {
        PdfPCell cell = new PdfPCell(new Phrase(value == null ? "" : value,
                font(fontSize, bold || header, Color.BLACK)));
        cell.setPadding(cellPadding);
        cell.setHorizontalAlignment(align);
        cell.setVerticalAlignment(Element.ALIGN_MIDDLE);
        if ("NONE".equals(borderStyle)) {
            cell.setBorder(Rectangle.NO_BORDER);
        } else if ("HORIZONTAL".equals(borderStyle)) {
            cell.setBorder(header ? Rectangle.TOP | Rectangle.BOTTOM : Rectangle.BOTTOM);
            cell.setBorderColor(BORDER);
        } else {
            cell.setBorderColor(BORDER);
        }
        if (header && headerShade) {
            cell.setBackgroundColor(SOFT);
        } else if (!header && stripedRow) {
            cell.setBackgroundColor(ZEBRA);
        }
        table.addCell(cell);
    }

    private void addTableKeepingPageLimit(Document document, PdfPTable table) throws Exception {
        addTableKeepingPageLimit(document, document::add, table);
    }

    private void addTableKeepingPageLimit(Document document, ElementSink sink, PdfPTable table) throws Exception {
        float maxHeight = document.top() - document.bottom();
        table.setTotalWidth(document.right() - document.left());
        table.calculateHeights(true);
        if (table.getTotalHeight() > maxHeight) table.setKeepTogether(false);
        sink.accept(table);
    }

    private void addCell(PdfPTable table, String value, boolean label) {
        PdfPCell cell = new PdfPCell(new Phrase(value == null ? "" : value,
                font(label ? 8 : 9, label, label ? MUTED : Color.BLACK)));
        cell.setPadding(6);
        cell.setBorderColor(BORDER);
        if (label) cell.setBackgroundColor(SOFT);
        table.addCell(cell);
    }

    private String template(Map<String, Object> config, String key, Map<String, Object> data, String fallback) {
        String source = text(config.get(key));
        if (source.isBlank()) return fallback == null ? "" : fallback;
        Matcher matcher = TOKEN.matcher(source);
        StringBuffer result = new StringBuffer();
        while (matcher.find()) matcher.appendReplacement(result,
                Matcher.quoteReplacement(value(data, matcher.group(1), "")));
        matcher.appendTail(result);
        return result.toString();
    }

    private String value(Map<String, Object> data, String path, String fallback) {
        Object resolved = resolve(data, path);
        if (resolved == null) return fallback;
        String value = resolved.toString();
        return value.isBlank() ? fallback : value;
    }

    private Object resolve(Object root, String path) {
        return PrintExpressionSupport.resolvePath(root, path);
    }

    private float baseFontSize(float fallback) {
        Float base = activeBaseFontSize.get();
        return base != null && base > 0 ? base : fallback;
    }

    private String pushFontFamily(String overrideFamily) {
        String prev = activeFontFamily.get();
        if (overrideFamily != null && !overrideFamily.isBlank()) {
            activeFontFamily.set(overrideFamily);
        }
        return prev;
    }

    private void popFontFamily(String previous) {
        if (previous == null) activeFontFamily.remove();
        else activeFontFamily.set(previous);
    }

    private Font font(float size, boolean bold, Color color) {
        return fontLibrary.font(activeFontFamily.get(), size, bold, color);
    }

    private void checkGlyphs(String elementId, String content, List<RenderObservation> observations) {
        Set<String> missing = fontLibrary.findMissingGlyphs(activeFontFamily.get(), content);
        if (!missing.isEmpty()) {
            observations.add(new RenderObservation("MISSING_GLYPH", elementId,
                    "字体不支持字符：" + String.join(" ", missing)));
        }
    }

    private String elementKey(String parentId, String childId) {
        if (parentId.isBlank()) return childId;
        if (childId.isBlank()) return parentId;
        return parentId + "." + childId;
    }

    private int alignment(String align) {
        return switch (align) {
            case "CENTER" -> Element.ALIGN_CENTER;
            case "RIGHT" -> Element.ALIGN_RIGHT;
            default -> Element.ALIGN_LEFT;
        };
    }

    private float mm(double value) { return (float) value * POINTS_PER_MM; }
    private boolean bool(Object value, boolean fallback) {
        return value == null ? fallback : Boolean.parseBoolean(value.toString());
    }
    private int integer(Object value, int fallback) {
        try { return value == null ? fallback : Integer.parseInt(value.toString()); }
        catch (NumberFormatException ignored) { return fallback; }
    }
    private double decimal(Object value, double fallback) {
        try { return value == null ? fallback : new BigDecimal(value.toString()).setScale(3, RoundingMode.HALF_UP).doubleValue(); }
        catch (NumberFormatException ignored) { return fallback; }
    }
    private String text(Object value) { return value == null ? "" : value.toString(); }
    @SuppressWarnings("unchecked")
    private Map<String, Object> map(Object value) {
        if (value instanceof Map<?, ?> values) return new LinkedHashMap<>((Map<String, Object>) values);
        return Map.of();
    }
    private List<?> list(Object value) {
        return value instanceof List<?> values ? values : List.of();
    }

    private void addHorizontalRule(Document document, String style, float thicknessPt, Color color,
                                   float spacingBefore, float spacingAfter) throws Exception {
        String normalized = style == null ? "SOLID" : style.trim().toUpperCase();
        float lineWidth = Math.max(0.4f, thicknessPt);
        boolean isDouble = "DOUBLE".equals(normalized);
        float cellHeight = isDouble ? Math.max(3.6f, lineWidth * 2f + 1.8f) : Math.max(1.5f, lineWidth + 0.5f);

        PdfPTable table = new PdfPTable(1);
        table.setWidthPercentage(100);
        table.setSpacingBefore(spacingBefore);
        table.setSpacingAfter(spacingAfter);
        PdfPCell cell = new PdfPCell(new Phrase("", font(1, false, color)));
        cell.setFixedHeight(cellHeight);
        cell.setBorder(Rectangle.NO_BORDER);
        cell.setPadding(0);
        cell.setCellEvent((PdfPCellEvent) (c, position, canvases) -> {
            PdfContentByte cb = canvases[PdfPTable.LINECANVAS];
            float centerY = (position.getTop() + position.getBottom()) / 2f;
            drawBorderLine(cb, position.getLeft(), centerY, position.getRight(), centerY,
                    0f, 1f, normalized, lineWidth, color);
        });
        table.addCell(cell);
        document.add(table);
    }

    record RenderObservation(String kind, String elementId, String message) {}
    record RenderResult(byte[] pdf, int pageCount, List<RenderObservation> observations) {}
    private record RenderCapture(byte[] pdf, int pageCount) {}

    private byte[] stampRightFooterWithPageNumbers(byte[] rawPdf, Map<String, Object> footer,
                                                   Map<String, Object> snapshot, float rightMargin,
                                                   float effectiveBottom) throws Exception {
        String rightText = PrintExpressionSupport.renderTemplate(text(footer.get("rightTemplate")), snapshot, snapshot, "");
        float footerY = Math.max(10f, effectiveBottom - 16f);
        try (PdfReader reader = new PdfReader(rawPdf);
             ByteArrayOutputStream stamped = new ByteArrayOutputStream()) {
            int total = Math.max(1, reader.getNumberOfPages());
            PdfStamper stamper = new PdfStamper(reader, stamped);
            for (int pageNum = 1; pageNum <= total; pageNum++) {
                Rectangle pageSize = reader.getPageSize(pageNum);
                String text = (rightText.isBlank() ? "" : rightText + "  ") + "第 " + pageNum + " / " + total + " 页";
                ColumnText.showTextAligned(stamper.getOverContent(pageNum), Element.ALIGN_RIGHT,
                        new Phrase(text, font(7.5f, false, MUTED)),
                        pageSize.getRight() - rightMargin, footerY, 0);
            }
            stamper.close();
            return stamped.toByteArray();
        }
    }

    private final class V2PageHelper extends PdfPageEventHelper {
        private final Map<String, Object> header;
        private final Map<String, Object> footer;
        private final Map<String, Object> watermark;
        private final Map<String, Object> snapshot;
        private final List<RenderObservation> observations;

        private V2PageHelper(Map<String, Object> header, Map<String, Object> footer, Map<String, Object> watermark,
                             Map<String, Object> snapshot, List<RenderObservation> observations) {
            this.header = header;
            this.footer = footer;
            this.watermark = watermark;
            this.snapshot = snapshot;
            this.observations = observations;
        }

        @Override
        public void onEndPage(PdfWriter writer, Document document) {
            Rectangle page = document.getPageSize();
            drawWatermark(writer.getDirectContentUnder(), page, watermark, snapshot);
            PdfContentByte cb = writer.getDirectContent();

            String contTpl = text(header.get("continuationHeaderTemplate"));
            if (writer.getPageNumber() > 1 && !contTpl.isBlank()) {
                String contText = PrintExpressionSupport.renderTemplate(contTpl, snapshot, snapshot, "");
                checkGlyphs("header.continuation", contText, observations);
                ColumnText.showTextAligned(cb, Element.ALIGN_LEFT,
                        new Phrase(contText, font(8f, false, MUTED)),
                        document.left(), page.getTop() - Math.max(18f, document.topMargin() - 14f), 0);
            }

            if (!footer.isEmpty()) {
                float footerY = Math.max(10f, document.bottomMargin() - 16f);
                BorderSpec footerBorder = resolveBorder(footer, "footer");
                if (footerBorder.hasAny()) {
                    Rectangle footerRect = new Rectangle(document.left(), footerY - 3f,
                            page.getRight() - document.rightMargin(), footerY + 11f);
                    drawBoxBorders(cb, footerRect, footerBorder);
                }
                String leftText = PrintExpressionSupport.renderTemplate(text(footer.get("leftTemplate")), snapshot, snapshot, "");
                if (!leftText.isBlank()) {
                    ColumnText.showTextAligned(cb, Element.ALIGN_LEFT,
                            new Phrase(leftText, font(7.5f, false, MUTED)), document.left(), footerY, 0);
                }
                if (!bool(footer.get("showPageNumber"), true)) {
                    String rightText = PrintExpressionSupport.renderTemplate(text(footer.get("rightTemplate")), snapshot, snapshot, "");
                    if (!rightText.isBlank()) {
                        ColumnText.showTextAligned(cb, Element.ALIGN_RIGHT,
                                new Phrase(rightText, font(7.5f, false, MUTED)), page.getRight() - document.rightMargin(), footerY, 0);
                    }
                }
            }
        }
    }
}
