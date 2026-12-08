package com.rhn.platform.printing.api;

import java.util.List;
import java.util.Map;

/** Published renderer & validator capability catalog shared across designer, importers and AI agents. */
public record PrintCapabilityCatalog(
        String version,
        List<String> supportedLayoutSchemas,
        List<String> flowBlockTypes,
        List<String> canvasElementTypes,
        List<String> formatters,
        List<String> conditionOperators,
        List<String> fonts,
        Map<String, Integer> limits
) {}
