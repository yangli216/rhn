package com.rhn.healthcore.clinicaldocument;

import com.rhn.platform.cryptography.api.EvidenceReceipt;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;

/**
 * One person's signature on one document version. The author's signature and each senior countersignature are
 * separate rows, so a version keeps the full signing chain together with the title each signer held at that time.
 */
@Entity
@Table(name = "RHN_VIS_CLIN_DOC_SIGN")
class ClinicalDocumentSignature {
    static final String AUTHOR = "AUTHOR";
    static final String ATTENDING_REVIEW = "ATTENDING_REVIEW";
    static final String CHIEF_REVIEW = "CHIEF_REVIEW";

    @Id
    @Column(name = "ID_CLIN_DOC_SIGN") private Long id;
    @Column(name = "ID_TNT", nullable = false)
    private Long tenantId;
    @Column(name = "ID_CLIN_DOC", nullable = false)
    private Long documentId;
    @Column(name = "CD_VER_NUMBER", nullable = false)
    private int versionNumber;
    @Column(name = "SD_SIGN_MEANING", nullable = false)
    private String meaning;
    @Column(name = "ID_USER_SIGNED", nullable = false)
    private String signedBy;
    @Column(name = "ID_PRACT")
    private Long practitionerId;
    @Column(name = "SD_PROF_TITLE")
    private String professionalTitle;
    @Column(name = "DT_SIGNED", nullable = false)
    private Instant signedAt;
    @Column(name = "ID_CRYPTO_EVID_SIGN", nullable = false)
    private Long signatureEvidenceId;

    protected ClinicalDocumentSignature() {
    }

    ClinicalDocumentSignature(Long tenantId, Long documentId, int versionNumber, String meaning, String signedBy,
                              Long practitionerId, String professionalTitle, EvidenceReceipt receipt) {
        if (!"ATTESTATION".equals(receipt.purpose())) {
            throw new IllegalArgumentException("Clinical document signature requires attestation evidence");
        }
        this.id = com.rhn.shared.id.GlobalIds.next();
        this.tenantId = tenantId;
        this.documentId = documentId;
        this.versionNumber = versionNumber;
        this.meaning = meaning;
        this.signedBy = signedBy;
        this.practitionerId = practitionerId;
        this.professionalTitle = professionalTitle;
        this.signedAt = receipt.signedAt();
        this.signatureEvidenceId = receipt.evidenceId();
    }

    /** Seniority of a professional title for review purposes; unknown or non-physician titles rank lowest. */
    static int titleRank(String professionalTitle) {
        if (professionalTitle == null) return 0;
        return switch (professionalTitle) {
            case "CHIEF_PHYSICIAN", "ASSOCIATE_CHIEF_PHYSICIAN" -> 3;
            case "ATTENDING_PHYSICIAN" -> 2;
            case "RESIDENT_PHYSICIAN" -> 1;
            default -> 0;
        };
    }

    int versionNumber() { return versionNumber; }
    String meaning() { return meaning; }
    String signedBy() { return signedBy; }
    String professionalTitle() { return professionalTitle; }
    Instant signedAt() { return signedAt; }
    Long signatureEvidenceId() { return signatureEvidenceId; }
    int rank() { return titleRank(professionalTitle); }
}
