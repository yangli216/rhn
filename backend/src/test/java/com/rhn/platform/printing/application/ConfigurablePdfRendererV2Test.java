package com.rhn.platform.printing.application;

import com.rhn.shared.json.JsonCodec;
import org.junit.jupiter.api.Test;
import org.openpdf.text.pdf.PdfReader;
import org.openpdf.text.pdf.parser.PdfTextExtractor;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ConfigurablePdfRendererV2Test {
    private final JsonCodec jsonCodec = createJsonCodec();
    private final ConfigurablePdfRenderer renderer = new ConfigurablePdfRenderer(jsonCodec);

    @Test
    void renders_flow_v2_with_repeat_grid_formatters_watermark_qrcode_and_continuation_header() throws Exception {
        String config = jsonCodec.write(Map.of(
                "paper", Map.of("widthMm", 148, "heightMm", 210, "marginTopMm", 12, "marginRightMm", 10, "marginBottomMm", 12, "marginLeftMm", 10),
                "header", Map.of("organizationText", "青禾镇中心卫生院", "title", "中药饮片处方笺", "badge", "草药方",
                        "showDivider", true, "continuationHeaderTemplate", "草药处方（续页）· {{resident.fullName}}"),
                "footer", Map.of("leftTemplate", "处方号：{{prescriptionNo}}", "rightTemplate", "金额：{{totalAmount|AMOUNT_CN}}", "showPageNumber", true),
                "watermark", Map.of("text", "样本复核", "opacity", 0.15),
                "blocks", List.of(
                        Map.of("id", "pat", "type", "fieldGrid", "columns", 2, "fields", List.of(
                                Map.of("id", "f1", "label", "姓名", "path", "resident.fullName"),
                                Map.of("id", "f2", "label", "性别", "path", "resident.gender", "format", "GENDER")
                        )),
                        Map.of("id", "herbs", "type", "repeatGrid", "path", "medications", "columns", 3,
                                "visibleWhen", Map.of("path", "categoryCode", "op", "EQ", "value", "HERBAL"),
                                "lines", List.of(Map.of("template", "{{medicationName}} {{doseValue}}{{doseUnit|UNIT_CN}}", "bold", true))),
                        Map.of("id", "qr", "type", "qrcode", "path", "prescriptionNo", "sizeMm", 18, "align", "RIGHT"),
                        Map.of("id", "pb", "type", "pageBreak"),
                        Map.of("id", "p2", "type", "text", "text", "第二页煎服说明：每日一剂，分两次温服。")
                )
        ));
        Map<String, Object> snapshot = Map.of(
                "categoryCode", "HERBAL",
                "prescriptionNo", "ZY2026120401",
                "totalAmount", "105.50",
                "resident", Map.of("fullName", "张晓宁", "gender", "2"),
                "medications", List.of(
                        Map.of("medicationName", "金银花", "doseValue", 10, "doseUnit", "g"),
                        Map.of("medicationName", "连翘", "doseValue", 10, "doseUnit", "g"),
                        Map.of("medicationName", "甘草", "doseValue", 6, "doseUnit", "g")
                )
        );

        var result = renderer.renderWithInspection(ConfigurablePdfRenderer.FLOW_V2_SCHEMA, config, snapshot);
        assertEquals(2, result.pageCount());
        assertEquals("%PDF-", new String(result.pdf(), 0, 5, StandardCharsets.US_ASCII));

        try (PdfReader reader = new PdfReader(result.pdf())) {
            assertEquals(2, reader.getNumberOfPages());
            PdfTextExtractor extractor = new PdfTextExtractor(reader);
            String page1 = extractor.getTextFromPage(1);
            String page2 = extractor.getTextFromPage(2);
            assertTrue(page1.contains("张晓宁"));
            assertTrue(page1.contains("金银花"));
            assertTrue(page1.contains("壹佰零伍元伍角"));
            assertTrue(page2.contains("草药处方（续页）"));
            assertTrue(page2.contains("第 2 / 2 页"));
        }
    }

    @Test
    void renders_canvas_v2_qrcode_list_and_detects_fixed_box_overflow() {
        String config = jsonCodec.write(Map.of(
                "paper", Map.of("widthMm", 80, "heightMm", 60),
                "elements", List.of(
                        Map.of("id", "overflow_box", "type", "text", "xMm", 2, "yMm", 2, "widthMm", 24, "heightMm", 4,
                                "text", "这是一段故意非常非常长一定会超出24毫米宽4毫米高固定区域边界的文字内容", "fontSize", 10, "overflow", "WARN"),
                        Map.of("id", "qr", "type", "qrcode", "xMm", 55, "yMm", 2, "widthMm", 16, "heightMm", 16, "path", "code"),
                        Map.of("id", "rows", "type", "list", "xMm", 2, "yMm", 20, "widthMm", 76, "heightMm", 30, "path", "items",
                                "maxRows", 4, "rowHeightMm", 6,
                                "columns", List.of(Map.of("id", "c1", "xOffsetMm", 0, "widthMm", 40, "path", "name")))
                )
        ));
        var result = renderer.renderWithInspection(ConfigurablePdfRenderer.CANVAS_V2_SCHEMA, config, Map.of(
                "code", "RHN-QR-2026",
                "items", List.of(Map.of("name", "阿莫西林"), Map.of("name", "头孢克肟"))
        ));
        assertTrue(result.pdf().length > 500);
        assertTrue(result.observations().stream().anyMatch(o -> "OVERFLOW".equals(o.kind()) && "overflow_box".equals(o.elementId())));
    }

    @Test
    void renders_table_with_hidden_title_hidden_header_hidden_column_and_summary() throws Exception {
        String config = jsonCodec.write(Map.of(
                "paper", Map.of("widthMm", 210, "heightMm", 148, "marginTopMm", 10, "marginRightMm", 10, "marginBottomMm", 10, "marginLeftMm", 10),
                "header", Map.of("title", "门诊检查单"),
                "blocks", List.of(
                        Map.ofEntries(
                                Map.entry("id", "tbl_1"),
                                Map.entry("type", "table"),
                                Map.entry("title", "被隐藏的小标题文本"),
                                Map.entry("showTitle", false),
                                Map.entry("showHeader", false),
                                Map.entry("showRowIndex", true),
                                Map.entry("headerShade", false),
                                Map.entry("striped", true),
                                Map.entry("density", "COMPACT"),
                                Map.entry("path", "items"),
                                Map.entry("endMarkerText", "——（以下空白）——"),
                                Map.entry("summaryRow", Map.of("label", "项目总计", "path", "totalText", "align", "RIGHT")),
                                Map.entry("columns", List.of(
                                        Map.of("id", "c1", "label", "隐藏列头名称", "path", "name", "width", 2),
                                        Map.of("id", "c2", "label", "不可见备注目", "path", "secretNote", "width", 1, "hidden", true)
                                ))
                        )
                )
        ));
        var result = renderer.renderWithInspection(ConfigurablePdfRenderer.FLOW_V2_SCHEMA, config, Map.of(
                "totalText", "共 2 项",
                "items", List.of(
                        Map.of("name", "胸部 CT 平扫", "secretNote", "不应打印出的隐藏列值"),
                        Map.of("name", "血常规五分类", "secretNote", "不应打印出的隐藏列值2")
                )
        ));
        try (PdfReader reader = new PdfReader(result.pdf())) {
            String text = new PdfTextExtractor(reader).getTextFromPage(1);
            assertTrue(text.contains("胸部 CT 平扫"));
            assertTrue(text.contains("以下空白"));
            assertTrue(text.contains("项目总计"));
            assertTrue(!text.contains("被隐藏的小标题文本"));
            assertTrue(!text.contains("隐藏列头名称"));
            assertTrue(!text.contains("不应打印出的隐藏列值"));
        }
    }

    @Test
    void supports_multi_font_family_and_paper_default_font_size_inheritance() throws Exception {
        PrintFontLibrary fontLibrary = new PrintFontLibrary();
        assertEquals("SONG", PrintFontLibrary.normalizeFamily("songti"));
        assertEquals("FANGSONG", PrintFontLibrary.normalizeFamily("FANG"));
        assertEquals("KAITI", PrintFontLibrary.normalizeFamily("kaiti"));
        assertEquals("NOTO_SANS_SC", PrintFontLibrary.normalizeFamily("unknown-font"));
        assertTrue(fontLibrary.font("SONG", 10f, false, java.awt.Color.BLACK) != null);
        assertTrue(fontLibrary.font("UNKNOWN", 10f, true, java.awt.Color.BLACK) != null);

        ConfigurablePdfRenderer renderer = new ConfigurablePdfRenderer(createJsonCodec(), fontLibrary);
        String config = jsonCodec.write(Map.of(
                "paper", Map.of("widthMm", 210, "heightMm", 148, "marginMm", 10, "fontFamily", "SONG", "fontSize", 10.5),
                "header", Map.of("organizationPath", "hospitalName", "title", "门诊病历", "orgFontSize", 12, "titleFontSize", 18, "fontFamily", "NOTO_SANS_SC"),
                "blocks", List.of(
                        Map.of("id", "sec_cc", "type", "section", "title", "主诉", "path", "chiefComplaint", "style", "LABELED", "fontSize", 11.5, "fontFamily", "SONG"),
                        Map.of("id", "sig_1", "type", "signature", "items", List.of(Map.of("id", "s_doc", "label", "医师", "path", "doctorName")))
                )
        ));
        var result = renderer.renderWithInspection(ConfigurablePdfRenderer.FLOW_V2_SCHEMA, config, Map.of(
                "hospitalName", "嵊州市第五人民医院",
                "chiefComplaint", "发热伴咽痛三天",
                "doctorName", "陈立明"
        ));
        try (PdfReader reader = new PdfReader(result.pdf())) {
            String text = new PdfTextExtractor(reader).getTextFromPage(1);
            assertTrue(text.contains("门诊病历"));
            assertTrue(text.contains("发热伴咽痛三天"));
            assertTrue(text.contains("陈立明"));
        }
    }

    @Test
    void supports_header_footer_and_block_dividers_configuration() throws Exception {
        ConfigurablePdfRenderer renderer = new ConfigurablePdfRenderer(createJsonCodec(), new PrintFontLibrary());
        String noDividerConfig = jsonCodec.write(Map.of(
                "paper", Map.of("widthMm", 210, "heightMm", 148, "marginMm", 10),
                "header", Map.of("organizationPath", "hospitalName", "title", "门诊病历", "showDivider", false),
                "blocks", List.of(
                        Map.of("id", "div_dashed", "type", "divider", "style", "DASHED", "thicknessMm", 0.5),
                        Map.of("id", "div_double", "type", "divider", "style", "DOUBLE", "thicknessMm", 0.6)
                ),
                "footer", Map.of("leftTemplate", "青禾卫生院", "showDivider", true, "dividerStyle", "DASHED")
        ));
        var noDividerResult = renderer.renderWithInspection(ConfigurablePdfRenderer.FLOW_V2_SCHEMA, noDividerConfig, Map.of(
                "hospitalName", "青禾卫生院"
        ));
        try (PdfReader reader = new PdfReader(noDividerResult.pdf())) {
            String text = new PdfTextExtractor(reader).getTextFromPage(1);
            assertTrue(text.contains("门诊病历"));
            assertTrue(text.contains("青禾卫生院"));
        }

        String doubleHeaderConfig = jsonCodec.write(Map.of(
                "paper", Map.of("widthMm", 210, "heightMm", 148, "marginMm", 10),
                "header", Map.of(
                        "title", "门诊病历",
                        "border", Map.of("top", true, "right", true, "bottom", true, "left", true, "style", "DOUBLE", "widthPt", 1.5, "color", "BRAND")
                ),
                "blocks", List.of(
                        Map.of(
                                "id", "fg_1",
                                "type", "fieldGrid",
                                "columns", 2,
                                "borderStyle", "NONE",
                                "border", Map.of("bottom", true, "style", "SOLID", "widthPt", 0.75, "color", "INK"),
                                "fields", List.of(Map.of("id", "f_name", "label", "姓名", "path", "patientName"))
                        ),
                        Map.of(
                                "id", "sec_1",
                                "type", "section",
                                "title", "主诉",
                                "path", "cc",
                                "style", "LABELED",
                                "border", Map.of("top", false, "right", false, "bottom", true, "left", true, "style", "DASHED", "color", "MUTED")
                        )
                ),
                "footer", Map.of(
                        "leftTemplate", "底部边框测试",
                        "border", Map.of("top", true, "style", "SOLID", "widthPt", 0.75, "color", "MUTED")
                )
        ));
        var doubleHeaderResult = renderer.renderWithInspection(ConfigurablePdfRenderer.FLOW_V2_SCHEMA, doubleHeaderConfig, Map.of(
                "patientName", "张晓宁",
                "cc", "头痛 2 天"
        ));
        try (PdfReader reader = new PdfReader(doubleHeaderResult.pdf())) {
            String text = new PdfTextExtractor(reader).getTextFromPage(1);
            assertTrue(text.contains("张晓宁"));
            assertTrue(text.contains("头痛 2 天"));
            assertTrue(text.contains("底部边框测试"));
        }
    }

    @Test
    void writes_custom_border_color_width_and_dots_to_canvas_and_flow_pdfs() throws Exception {
        Map<String, Object> stroke = Map.of("bottom", true, "style", "DOTTED", "widthPt", 1.35, "color", "#ff0000");
        String canvas = jsonCodec.write(Map.of(
                "paper", Map.of("widthMm", 80, "heightMm", 50),
                "elements", List.of(
                        Map.of("type", "box", "xMm", 5, "yMm", 5, "widthMm", 20, "heightMm", 8,
                                "fillGray", 0.95, "border", stroke),
                        Map.of("type", "line", "xMm", 5, "yMm", 17, "widthMm", 20, "heightMm", 2, "border", stroke)
                )
        ));
        String flow = jsonCodec.write(Map.of(
                "paper", Map.of("widthMm", 148, "heightMm", 210),
                "blocks", List.of(Map.of("type", "divider", "border", stroke))
        ));
        for (byte[] pdf : List.of(renderer.render(ConfigurablePdfRenderer.CANVAS_V2_SCHEMA, canvas, Map.of()),
                renderer.render(ConfigurablePdfRenderer.CANVAS_SCHEMA, canvas, Map.of()),
                renderer.render(ConfigurablePdfRenderer.FLOW_V2_SCHEMA, flow, Map.of()))) {
            try (PdfReader reader = new PdfReader(pdf)) {
                String operators = new String(reader.getPageContent(1), StandardCharsets.ISO_8859_1);
                assertTrue(operators.contains("1 0 0 RG"), operators);
                assertTrue(operators.contains("1.35 w"), operators);
                assertTrue(operators.contains("1 J"), operators);
                assertTrue(operators.contains("[0 "), operators);
            }
        }
    }

    private static JsonCodec createJsonCodec() {
        var mapper = JsonMapper.builder().build();
        return new JsonCodec() {
            @Override public String write(Object value) { return mapper.writeValueAsString(value); }
            @Override public JsonNode readTree(String value) { return mapper.readTree(value); }
            @Override public <T> T read(String value, Class<T> type) { return mapper.readValue(value, type); }
            @Override @SuppressWarnings("unchecked")
            public Map<String, Object> readObject(String value) { return mapper.readValue(value, LinkedHashMap.class); }
        };
    }
}
