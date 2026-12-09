package com.rhn.platform.printing.application;

import com.rhn.platform.printing.api.FixedOrderSheetLayout;
import com.rhn.platform.printing.domain.PrintDocumentDefinition;
import com.rhn.platform.printing.domain.PrintMediaProfile;
import com.rhn.shared.json.JsonCodec;
import org.junit.jupiter.api.Test;
import org.openpdf.text.pdf.PdfReader;
import org.openpdf.text.pdf.parser.PdfTextExtractor;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class PrintLayoutValidatorV2Test {
    private final JsonCodec jsonCodec = createJsonCodec();
    private final PrintDataContractRegistry registry = new PrintDataContractRegistry(
            List.of(new DefaultPrintDataContractContributor(), new InpatientOrderPrintDataContracts()), jsonCodec);
    private final ConfigurablePdfRenderer renderer = new ConfigurablePdfRenderer(jsonCodec);
    private final PrintLayoutValidator validator = new PrintLayoutValidator(jsonCodec, registry, renderer);

    @Test
    void rejects_duplicate_json_keys_unknown_fields_and_missing_required_fields() {
        PrintDocumentDefinition def = mockDef("INFUSION_LABEL", "CANVAS");
        PrintMediaProfile media = mockMedia(70, 50);

        String duplicateKeys = "{\"paper\":{\"widthMm\":70,\"heightMm\":50},\"paper\":{\"widthMm\":70,\"heightMm\":50},\"elements\":[{\"id\":\"a\",\"type\":\"text\",\"xMm\":2,\"yMm\":2,\"widthMm\":40,\"heightMm\":6,\"text\":\"x\"}]}";
        var dupReport = validator.inspect(ConfigurablePdfRenderer.CANVAS_V2_SCHEMA, duplicateKeys, def, media, null);
        assertFalse(dupReport.valid());
        assertTrue(dupReport.issues().stream().anyMatch(i -> "PRINT_LAYOUT_JSON_INVALID".equals(i.code())));

        String badFieldConfig = jsonCodec.write(Map.of(
                "paper", Map.of("widthMm", 70, "heightMm", 50),
                "elements", List.of(
                        Map.of("id", "bad", "type", "text", "xMm", 2, "yMm", 2, "widthMm", 40, "heightMm", 6,
                                "template", "{{nonExistentSecretField}}")
                )
        ));
        var badReport = validator.inspect(ConfigurablePdfRenderer.CANVAS_V2_SCHEMA, badFieldConfig, def, media, null);
        assertFalse(badReport.valid());
        assertTrue(badReport.issues().stream().anyMatch(i -> "PRINT_FIELD_UNKNOWN".equals(i.code())));
        assertTrue(badReport.issues().stream().anyMatch(i -> "PRINT_LAYOUT_REQUIRED_FIELD_MISSING".equals(i.code())));
    }

    @Test
    void rejects_binding_list_field_as_scalar_in_flow_v2() {
        PrintDocumentDefinition def = mockDef("OUTPATIENT_PRESCRIPTION", "FLOW");
        PrintMediaProfile media = mockMedia(210, 148);
        String config = jsonCodec.write(Map.of(
                "paper", Map.of("widthMm", 210, "heightMm", 148),
                "blocks", List.of(
                        Map.of("id", "bad_sec", "type", "section", "title", "药品", "path", "medications")
                )
        ));
        var report = validator.inspect(ConfigurablePdfRenderer.FLOW_V2_SCHEMA, config, def, media, null);
        assertFalse(report.valid());
        assertTrue(report.issues().stream().anyMatch(i -> "PRINT_FIELD_SCOPE_INVALID".equals(i.code())));
    }

    @Test
    void previews_both_order_sheet_starters_and_preserves_wrapped_orders() throws Exception {
        for (String type : List.of(InpatientOrderPrintDataContracts.LONG_TERM, InpatientOrderPrintDataContracts.TEMPORARY)) {
            var contract = registry.findByDocumentType(type).orElseThrow();
            String config = jsonCodec.write(contract.starterConfig());
            var definition = mockDef(type, "CANVAS");
            var report = validator.inspect(contract.starterLayoutSchema(), config, definition, mockMedia(210, 297), null);
            assertTrue(report.valid(), () -> report.issues().toString());
            var result = renderer.renderWithInspection(contract.starterLayoutSchema(), config, contract.samples().getFirst().data());
            try (PdfReader reader = new PdfReader(result.pdf())) {
                assertEquals(1, reader.getNumberOfPages());
                assertEquals(210f * 72 / 25.4, reader.getPageSize(1).getWidth(), 0.1);
                assertEquals(297f * 72 / 25.4, reader.getPageSize(1).getHeight(), 0.1);
                String printed = new PdfTextExtractor(reader).getTextFromPage(1).replaceAll("\\s+", "");
                assertTrue(printed.contains("DEMO-001"));
                assertTrue(printed.contains("请核对完整显示"), printed);
                if (type.equals(InpatientOrderPrintDataContracts.TEMPORARY)) {
                    assertTrue(printed.contains("未执行：患者外出检查"), printed);
                }
            }
            assertTrue(renderer.measureOrderSheet(config, contract.samples().getFirst().data())
                    .orderLineCounts().stream().allMatch(lines -> lines == 1));
        }
    }

    @Test
    void rejects_order_sheets_without_fixed_lines_or_required_signatures() {
        var contract = registry.findByDocumentType(InpatientOrderPrintDataContracts.LONG_TERM).orElseThrow();
        String config = jsonCodec.write(contract.starterConfig());
        var definition = mockDef(contract.documentType(), "CANVAS");
        var media = mockMedia(210, 297);
        var nonFixed = validator.inspect(contract.starterLayoutSchema(),
                config.replace("\"fixedLines\":true", "\"fixedLines\":false"), definition, media, null);
        assertFalse(nonFixed.valid());
        assertTrue(nonFixed.issues().stream().anyMatch(issue -> "PRINT_LAYOUT_FIXED_ROWS_INVALID".equals(issue.code())));
        var missingSignature = validator.inspect(contract.starterLayoutSchema(),
                config.replace("\"path\":\"stopVerifyingNurse\"", "\"path\":\"verifyingNurse\""), definition, media, null);
        assertFalse(missingSignature.valid());
        assertTrue(missingSignature.issues().stream().anyMatch(issue -> "PRINT_LAYOUT_REQUIRED_FIELD_MISSING".equals(issue.code())
                && issue.message().contains("stopVerifyingNurse")));
        var shallowRow = validator.inspect(contract.starterLayoutSchema(),
                config.replace("\"rowHeightMm\":7.5", "\"rowHeightMm\":6"), definition, media, null);
        assertFalse(shallowRow.valid());
        assertTrue(shallowRow.issues().stream().anyMatch(issue -> "PRINT_LAYOUT_FIXED_ROWS_INVALID".equals(issue.code())));
    }

    @Test
    void measures_wrapped_rows_and_renders_only_selected_lines_for_same_sheet_continuation() throws Exception {
        var contract = registry.findByDocumentType(InpatientOrderPrintDataContracts.LONG_TERM).orElseThrow();
        String config = jsonCodec.write(contract.starterConfig());
        Map<String, Object> snapshot = new LinkedHashMap<>(contract.samples().getFirst().data());
        snapshot.put("orders", List.of(
                Map.of("orderText", "旧医嘱首格第一行\n旧医嘱首格第二行", "orderingDoctor", "甲医生"),
                Map.of("orderText", "新医嘱首格第一行\n新医嘱首格第二行\n新医嘱次格", "orderingDoctor", "乙医生")));
        var measurement = renderer.measureOrderSheet(config, snapshot);
        assertEquals(30, measurement.pageCapacity());
        assertEquals(List.of(1, 2), measurement.orderLineCounts());
        String legacyConfig = config.replace("\"textLinesPerRow\":2,", "").replace(",\"textLinesPerRow\":2", "")
                .replace("\"rowHeightMm\":7.5", "\"rowHeightMm\":6");
        var legacy = renderer.measureOrderSheet(legacyConfig, snapshot);
        assertEquals(38, legacy.pageCapacity());
        assertEquals(List.of(2, 3), legacy.orderLineCounts());
        byte[] overlay = renderer.renderOrderSheetPage(config, snapshot, new FixedOrderSheetLayout.Slice(1, 1, 2, false));
        try (PdfReader reader = new PdfReader(overlay)) {
            String printed = new PdfTextExtractor(reader).getTextFromPage(1);
            assertTrue(printed.contains("新医嘱首格第一行"));
            assertTrue(printed.contains("新医嘱首格第二行"));
            assertTrue(printed.contains("新医嘱次格"));
            assertTrue(printed.contains("乙医生"));
            assertFalse(printed.contains("旧医嘱"));
            assertFalse(printed.contains("长期医嘱单"));
            assertFalse(printed.contains("演示患者"));
        }
    }

    private PrintDocumentDefinition mockDef(String docType, String layoutMode) {
        PrintDocumentDefinition def = mock(PrintDocumentDefinition.class);
        when(def.documentType()).thenReturn(docType);
        when(def.layoutMode()).thenReturn(layoutMode);
        return def;
    }

    private PrintMediaProfile mockMedia(double w, double h) {
        PrintMediaProfile media = mock(PrintMediaProfile.class);
        when(media.widthMm()).thenReturn(BigDecimal.valueOf(w));
        when(media.heightMm()).thenReturn(BigDecimal.valueOf(h));
        return media;
    }

    private static JsonCodec createJsonCodec() {
        var mapper = JsonMapper.builder().build();
        var strictMapper = JsonMapper.builder()
                .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .build();
        return new JsonCodec() {
            @Override public String write(Object value) { return mapper.writeValueAsString(value); }
            @Override public JsonNode readTree(String value) { return mapper.readTree(value); }
            @Override public JsonNode readStrictTree(String value) { return strictMapper.readTree(value); }
            @Override public <T> T read(String value, Class<T> type) { return mapper.readValue(value, type); }
            @Override @SuppressWarnings("unchecked")
            public Map<String, Object> readObject(String value) { return mapper.readValue(value, LinkedHashMap.class); }
        };
    }
}
