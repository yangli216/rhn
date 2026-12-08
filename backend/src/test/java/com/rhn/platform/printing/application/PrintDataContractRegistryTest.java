package com.rhn.platform.printing.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rhn.platform.printing.api.PrintDataContract;
import com.rhn.platform.printing.api.PrintSampleScenario;
import com.rhn.platform.printing.domain.PrintDocumentDefinition;
import com.rhn.platform.printing.domain.PrintMediaProfile;
import com.rhn.shared.json.JsonCodec;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class PrintDataContractRegistryTest {
    private final JsonCodec jsonCodec = createJsonCodec();

    @Test
    void registers_all_12_standard_contracts_with_deterministic_hashes_and_valid_v2_starters() {
        var contributor = new DefaultPrintDataContractContributor();
        var registry = new PrintDataContractRegistry(List.of(contributor), jsonCodec);
        var registry2 = new PrintDataContractRegistry(List.of(contributor), jsonCodec);
        var renderer = new ConfigurablePdfRenderer(jsonCodec);
        var validator = new PrintLayoutValidator(jsonCodec, registry, renderer);

        assertEquals(12, registry.all().size());

        for (PrintDataContract contract : registry.all()) {
            PrintDataContract second = registry2.findByDocumentType(contract.documentType()).orElseThrow();
            assertEquals(contract.contractHash(), second.contractHash());
            assertEquals(64, contract.contractHash().length());
            assertFalse(contract.fields().isEmpty(), () -> contract.documentType() + " fields empty");
            assertFalse(contract.samples().isEmpty(), () -> contract.documentType() + " samples empty");
            assertNotNull(contract.starterConfig());

            @SuppressWarnings("unchecked")
            Map<String, Object> paper = (Map<String, Object>) contract.starterConfig().get("paper");
            PrintDocumentDefinition def = mock(PrintDocumentDefinition.class);
            when(def.documentType()).thenReturn(contract.documentType());
            when(def.layoutMode()).thenReturn(contract.layoutMode());

            PrintMediaProfile media = mock(PrintMediaProfile.class);
            when(media.widthMm()).thenReturn(new BigDecimal(String.valueOf(paper.get("widthMm"))));
            when(media.heightMm()).thenReturn(new BigDecimal(String.valueOf(paper.get("heightMm"))));

            String starterJson = jsonCodec.write(contract.starterConfig());
            for (PrintSampleScenario sample : contract.samples()) {
                var report = validator.inspect(contract.starterLayoutSchema(), starterJson, def, media, sample.data());
                assertTrue(report.valid(), () -> contract.documentType() + " (" + sample.key() + ") failed: " + report.issues());
                byte[] pdf = renderer.render(contract.starterLayoutSchema(), starterJson, sample.data());
                assertTrue(pdf.length > 500);
                assertEquals("%PDF-", new String(pdf, 0, 5, StandardCharsets.US_ASCII));
            }
        }
    }

    private static JsonCodec createJsonCodec() {
        tools.jackson.databind.ObjectMapper mapper = tools.jackson.databind.json.JsonMapper.builder().build();
        return new JsonCodec() {
            @Override public String write(Object value) { return mapper.writeValueAsString(value); }
            @Override public JsonNode readTree(String value) { return mapper.readTree(value); }
            @Override public <T> T read(String value, Class<T> type) { return mapper.readValue(value, type); }
            @Override @SuppressWarnings("unchecked")
            public Map<String, Object> readObject(String value) { return mapper.readValue(value, LinkedHashMap.class); }
        };
    }
}
