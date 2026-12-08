package com.rhn.platform.printing.application;

import com.rhn.platform.printing.api.PrintCapabilityCatalog;
import com.rhn.platform.printing.api.PrintDataContract;
import com.rhn.platform.printing.api.PrintDataContractContributor;
import com.rhn.shared.json.JsonCodec;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;

/** Authoritative registry aggregating domain print contracts and published rendering capabilities. */
@Service
public class PrintDataContractRegistry {
    public static final String CAPABILITY_VERSION = "2026.12.V2";
    private final Map<String, PrintDataContract> byDocumentType;
    private final Map<String, PrintDataContract> byTaskCode;
    private final PrintCapabilityCatalog capabilityCatalog;

    public PrintDataContractRegistry(List<PrintDataContractContributor> contributors, JsonCodec jsonCodec) {
        Map<String, PrintDataContract> docMap = new LinkedHashMap<>();
        Map<String, PrintDataContract> taskMap = new LinkedHashMap<>();
        for (PrintDataContractContributor contributor : contributors) {
            for (PrintDataContract raw : contributor.contracts()) {
                String hash = computeHash(raw, jsonCodec);
                PrintDataContract normalized = raw.withContractHash(hash);
                if (docMap.containsKey(normalized.documentType())) {
                    throw new IllegalStateException("Duplicate print data contract for documentType: " + normalized.documentType());
                }
                docMap.put(normalized.documentType(), normalized);
                taskMap.put(normalized.taskCode(), normalized);
            }
        }
        this.byDocumentType = Map.copyOf(docMap);
        this.byTaskCode = Map.copyOf(taskMap);
        this.capabilityCatalog = new PrintCapabilityCatalog(
                CAPABILITY_VERSION,
                List.of("RHN_PRINT_FLOW_V2", "RHN_PRINT_CANVAS_V2", "RHN_PRINT_FLOW_V1", "RHN_PRINT_CANVAS_V1"),
                List.of("fieldGrid", "section", "table", "repeatGrid", "divider", "text", "signature", "images", "qrcode", "pageBreak"),
                List.of("text", "line", "box", "barcode", "qrcode", "list"),
                List.of("DATE", "DATETIME", "AMOUNT_2", "AMOUNT_CN", "GENDER", "UNIT_CN", "AGE", "JOIN_DIAGNOSES",
                        "EMPTY_DASH", "EMPTY_UNRECORDED", "EMPTY_BLANK"),
                List.of("NOT_EMPTY", "EMPTY", "EQ", "NEQ", "IN"),
                List.of("NOTO_SANS_SC", "SONG", "FANGSONG", "KAITI"),
                Map.of(
                        "maxConfigBytes", 200_000,
                        "maxFlowBlocks", 100,
                        "maxCanvasElements", 200,
                        "maxTableColumns", 12,
                        "maxGridColumns", 4,
                        "maxNestingDepth", 12,
                        "maxPages", 20
                )
        );
    }

    public Optional<PrintDataContract> findByDocumentType(String documentType) {
        return Optional.ofNullable(byDocumentType.get(documentType));
    }

    public Optional<PrintDataContract> findByTaskCode(String taskCode) {
        return Optional.ofNullable(byTaskCode.get(taskCode));
    }

    public List<PrintDataContract> all() {
        return List.copyOf(byDocumentType.values());
    }

    public PrintCapabilityCatalog capabilityCatalog() {
        return capabilityCatalog;
    }

    private String computeHash(PrintDataContract contract, JsonCodec jsonCodec) {
        Map<String, Object> canonical = new TreeMap<>();
        canonical.put("documentType", contract.documentType());
        canonical.put("taskCode", contract.taskCode());
        canonical.put("payloadSchema", contract.payloadSchema());
        canonical.put("schemaVersion", contract.schemaVersion());
        canonical.put("sourceEntity", contract.sourceEntity());
        canonical.put("layoutMode", contract.layoutMode());
        List<Map<String, Object>> fields = new ArrayList<>();
        contract.fields().forEach(field -> fields.add(canonicalField(field)));
        canonical.put("fields", fields);
        try {
            byte[] bytes = jsonCodec.write(canonical).getBytes(StandardCharsets.UTF_8);
            return HexFormat.of().withUpperCase().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (Exception exception) {
            throw new IllegalStateException("Cannot compute print contract hash", exception);
        }
    }

    private Map<String, Object> canonicalField(com.rhn.platform.printing.api.PrintFieldDefinition field) {
        Map<String, Object> map = new TreeMap<>();
        map.put("path", field.path());
        map.put("label", field.label());
        map.put("group", field.group());
        map.put("dataType", field.dataType().name());
        map.put("nullable", field.nullable());
        map.put("requiredInTemplate", field.requiredInTemplate());
        map.put("allowedFormats", field.allowedFormats());
        List<Map<String, Object>> children = new ArrayList<>();
        field.itemFields().forEach(child -> children.add(canonicalField(child)));
        map.put("itemFields", children);
        return map;
    }
}
