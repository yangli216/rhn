package com.rhn.healthcore.clinicaldocument;

import com.rhn.shared.json.JsonCodec;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * Server-owned catalog of clinical document types: what may be written, whether several instances are allowed,
 * which review level is expected and which sections the template carries. Shipped with the application so every
 * client renders the same definitions; document types outside the catalog (for example the outpatient note) keep
 * working and simply expect no senior review.
 */
@Component
public class ClinicalDocumentTypeCatalog {
    static final String RESOURCE = "clinical-documents/document-types.json";
    private static final Set<String> FIELD_TYPES = Set.of("text", "textarea", "date");
    private static final Set<String> BINDINGS = Set.of("TODAY", "ADMITTED_DATE", "DISCHARGED_DATE");

    private final Map<String, ClinicalDocumentType> byCode;
    private final List<ClinicalDocumentType> ordered;

    public ClinicalDocumentTypeCatalog(JsonCodec jsonCodec) {
        Catalog catalog = jsonCodec.read(readResource(), Catalog.class);
        Map<String, ClinicalDocumentType> types = new LinkedHashMap<>();
        for (ClinicalDocumentType type : catalog.types()) {
            validate(type);
            if (types.put(type.code(), type) != null) {
                throw new IllegalStateException("Duplicate clinical document type: " + type.code());
            }
        }
        this.byCode = Map.copyOf(types);
        this.ordered = List.copyOf(types.values());
    }

    public List<ClinicalDocumentType> byCareSetting(String careSetting) {
        return ordered.stream().filter(type -> type.careSetting().equals(careSetting)).toList();
    }

    public Optional<ClinicalDocumentType> find(String code) {
        return Optional.ofNullable(byCode.get(code));
    }

    /** Review level expected for a document type; types outside the catalog expect none. */
    public ReviewLevel reviewLevel(String documentType) {
        return find(documentType).map(ClinicalDocumentType::reviewLevel).orElse(ReviewLevel.NONE);
    }

    /** Minimum professional title level required to sign a document type as author; defaults to NONE. */
    public ReviewLevel minSignLevel(String documentType) {
        return find(documentType).map(ClinicalDocumentType::minSignLevel).orElse(ReviewLevel.NONE);
    }

    private static void validate(ClinicalDocumentType type) {
        if (blank(type.code()) || blank(type.name()) || blank(type.careSetting()) || blank(type.category())
                || blank(type.templateId()) || blank(type.templateVersion()) || type.reviewLevel() == null
                || type.minSignLevel() == null
                || type.sections() == null || type.sections().isEmpty()) {
            throw new IllegalStateException("Incomplete clinical document type: " + type.code());
        }
        Set<String> fieldIds = new java.util.HashSet<>();
        for (ClinicalDocumentTypeSection section : type.sections()) {
            if (blank(section.title()) || section.fields() == null || section.fields().isEmpty()) {
                throw new IllegalStateException("Incomplete section in clinical document type: " + type.code());
            }
            for (ClinicalDocumentTypeField field : section.fields()) {
                if (blank(field.id()) || blank(field.label()) || !FIELD_TYPES.contains(field.type())
                        || (field.binding() != null && !BINDINGS.contains(field.binding()))
                        || !fieldIds.add(field.id())) {
                    throw new IllegalStateException(
                            "Invalid field " + field.id() + " in clinical document type: " + type.code());
                }
            }
        }
    }

    private static boolean blank(String value) {
        return value == null || value.isBlank();
    }

    private static String readResource() {
        try (var stream = new ClassPathResource(RESOURCE).getInputStream()) {
            return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException exception) {
            throw new UncheckedIOException("Clinical document type catalog is missing", exception);
        }
    }

    /** Senior review expected before a signed document counts as fully reviewed. */
    public enum ReviewLevel {
        NONE(0), ATTENDING(2), CHIEF(3);

        private final int rank;

        ReviewLevel(int rank) {
            this.rank = rank;
        }

        int rank() {
            return rank;
        }
    }

    record Catalog(String schema, List<ClinicalDocumentType> types) {}

    public record ClinicalDocumentType(String code, String name, String careSetting, String category,
                                       boolean multiInstance, ReviewLevel reviewLevel, boolean requiredForDischarge,
                                       String templateId, String templateVersion,
                                       List<ClinicalDocumentTypeSection> sections,
                                       ReviewLevel minSignLevel, Boolean selectable) {
        public ClinicalDocumentType {
            if (minSignLevel == null) minSignLevel = ReviewLevel.NONE;
            if (selectable == null) selectable = Boolean.TRUE;
        }
    }

    public record ClinicalDocumentTypeSection(String title, List<ClinicalDocumentTypeField> fields) {}

    /**
     * {@code binding} asks the client to prefill from the care context (today, admission date, discharge date);
     * {@code readonly} locks the field once a bound value exists.
     */
    public record ClinicalDocumentTypeField(String id, String label, String type, String placeholder,
                                            boolean required, String binding, boolean readonly) {}
}
