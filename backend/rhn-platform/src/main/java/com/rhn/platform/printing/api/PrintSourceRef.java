package com.rhn.platform.printing.api;

import java.util.Map;

public record PrintSourceRef(String sourceType, Long sourceId, Long encounterId, Map<String, String> selection) {
    public PrintSourceRef {
        selection = selection == null ? Map.of() : Map.copyOf(selection);
    }

    public PrintSourceRef(String sourceType, Long sourceId, Long encounterId) {
        this(sourceType, sourceId, encounterId, Map.of());
    }
}
