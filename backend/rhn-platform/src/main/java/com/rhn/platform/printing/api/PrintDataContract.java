package com.rhn.platform.printing.api;

import java.util.List;
import java.util.Map;

/** Authoritative versioned print contract combining task metadata, field catalog, synthetic samples and starter layout. */
public record PrintDataContract(
        String documentType,
        String taskCode,
        String payloadSchema,
        int schemaVersion,
        String sourceEntity,
        String layoutMode,
        String contractHash,
        List<PrintFieldDefinition> fields,
        List<PrintSampleScenario> samples,
        String starterLayoutSchema,
        Map<String, Object> starterConfig
) {
    public PrintDataContract {
        fields = fields == null ? List.of() : List.copyOf(fields);
        samples = samples == null ? List.of() : List.copyOf(samples);
        starterConfig = starterConfig == null ? Map.of() : Map.copyOf(starterConfig);
    }

    public PrintDataContract withContractHash(String hash) {
        return new PrintDataContract(documentType, taskCode, payloadSchema, schemaVersion, sourceEntity, layoutMode,
                hash, fields, samples, starterLayoutSchema, starterConfig);
    }
}
