package com.rhn.platform.printing.api;

import java.util.Map;

/** Synthetic preview sample scenario without real patient PHI. */
public record PrintSampleScenario(
        String key,
        String label,
        String description,
        Map<String, Object> data
) {
    public PrintSampleScenario {
        data = data == null ? Map.of() : Map.copyOf(data);
    }
}
