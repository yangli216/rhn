package com.rhn.healthcore.clinicaldocument;

import com.rhn.platform.dictionary.api.DictionaryBinding;
import tools.jackson.databind.JsonNode;

import java.time.Instant;
import java.util.List;

public record ClinicalDocumentResponse(
        Long id,
        Long residentId,
        Long encounterId,
        Long organizationId,
        Long departmentId,
        String documentType,
        String instanceKey,
        String title,
        String status,
        int currentVersion,
        JsonNode content,
        String contentSchema,
        String createdBy,
        Instant createdAt,
        Instant updatedAt,
        List<VersionView> history,
        List<DocumentSignatureView> signatures,
        DocumentReviewView review
) {
    /** One signature on one version: the author's, or a senior physician's countersignature. */
    public record DocumentSignatureView(int version, String meaning, String signedBy,
                                        @DictionaryBinding("PRACT_PROF_TITLE") String sdProfessionalTitle,
                                Instant signedAt, Long signatureEvidenceId) {}

    /**
     * Senior review expected for this document type and where the current version stands:
     * NOT_REQUIRED, AWAITING_SIGNATURE, PENDING or SATISFIED.
     */
    public record DocumentReviewView(String requiredLevel, String state) {}

    public record VersionView(int version, String changeType, String changeReason,
                              String createdBy, Instant createdAt,
                              String signedBy, Instant signedAt, String signatureMeaning,
                              String contentDigestAlgorithm, String contentDigest,
                              Long integrityEvidenceId, Long signatureEvidenceId) {}

    /** The stored content of one historical version, used to compare an amendment with the version it replaced. */
    public record VersionContentView(int version, String changeType, String changeReason, String createdBy,
                                     Instant createdAt, String signedBy, Instant signedAt,
                                     String contentSchema, JsonNode content) {}
}
