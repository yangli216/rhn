package com.rhn.platform.printing.application;

import com.rhn.platform.printing.domain.PrintDocumentDefinition;
import com.rhn.platform.printing.domain.PrintMediaProfile;
import com.rhn.shared.json.JsonCodec;
import org.junit.jupiter.api.Test;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class PrintLayoutValidatorV2Test {
    private final JsonCodec jsonCodec = createJsonCodec();
    private final PrintDataContractRegistry registry = new PrintDataContractRegistry(
            List.of(new DefaultPrintDataContractContributor()), jsonCodec);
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
