package com.rhn.healthcore.api;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/** Optional clinical enrichment for outpatient note print snapshots without inverting module dependencies. */
public interface OutpatientNotePrintEnricher {
    Enrichment enrich(Long tenantId, Long encounterId);

    record Enrichment(
            Instant visitedAt,
            List<Map<String, Object>> medications,
            List<Map<String, Object>> services
    ) {
        public static final Enrichment EMPTY = new Enrichment(null, List.of(), List.of());

        public Enrichment {
            medications = medications == null ? List.of() : List.copyOf(medications);
            services = services == null ? List.of() : List.copyOf(services);
        }
    }
}
