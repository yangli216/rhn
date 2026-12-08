package com.rhn.platform.printing.api;

import java.util.List;

/** Authoritative field descriptor exposed by business data contracts for designers, validators and AI agents. */
public record PrintFieldDefinition(
        String path,
        String label,
        String group,
        PrintFieldDataType dataType,
        boolean nullable,
        boolean requiredInTemplate,
        List<String> allowedFormats,
        String description,
        List<PrintFieldDefinition> itemFields
) {
    public PrintFieldDefinition {
        allowedFormats = allowedFormats == null ? List.of() : List.copyOf(allowedFormats);
        itemFields = itemFields == null ? List.of() : List.copyOf(itemFields);
    }

    public static PrintFieldDefinition scalar(String path, String label, String group, PrintFieldDataType dataType,
                                              boolean nullable, boolean requiredInTemplate,
                                              List<String> allowedFormats, String description) {
        return new PrintFieldDefinition(path, label, group, dataType, nullable, requiredInTemplate,
                allowedFormats, description, List.of());
    }

    public static PrintFieldDefinition list(String path, String label, String group, PrintFieldDataType dataType,
                                            boolean nullable, boolean requiredInTemplate,
                                            List<String> allowedFormats, String description,
                                            List<PrintFieldDefinition> itemFields) {
        return new PrintFieldDefinition(path, label, group, dataType, nullable, requiredInTemplate,
                allowedFormats, description, itemFields);
    }
}
