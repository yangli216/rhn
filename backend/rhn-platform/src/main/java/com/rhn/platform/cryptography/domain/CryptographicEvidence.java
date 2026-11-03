package com.rhn.platform.cryptography.domain;

import com.rhn.platform.cryptography.api.ProtectionRequest;
import com.rhn.platform.cryptography.spi.ProviderDescriptor;
import com.rhn.platform.cryptography.spi.SignatureMaterial;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.Instant;

@Entity
@Table(name = "RHN_AUD_CRYPTO_EVID")
public class CryptographicEvidence {
    @Id
    @Column(name = "ID_CRYPTO_EVID") private Long id;
    @Column(name = "ID_TNT", nullable = false)
    private Long tenantId;
    @Column(name = "SD_TARGET_TYPE", nullable = false)
    private String targetType;
    @Column(name = "ID_TARGET", nullable = false)
    private Long targetId;
    @Column(name = "CD_TARGET_VER_NO")
    private Long targetVersionNo;
    @Column(name = "CD_OPER", nullable = false)
    private String operationCode;
    @Column(name = "SD_PROT_PROF", nullable = false)
    private String protectionProfile;
    @Column(name = "SD_PROT_PURPOSE", nullable = false)
    private String protectionPurpose;
    @Column(name = "JSON_CONTENT_SCHEMA", nullable = false)
    private String contentSchema;
    @Column(name = "CONTENT_DIGEST_ALGO", nullable = false)
    private String contentDigestAlgorithm;
    @Column(name = "HASH_CONTENT", nullable = false)
    private String contentDigest;
    @Column(name = "SN_STMT_VER", nullable = false)
    private int statementVersion;
    @JdbcTypeCode(SqlTypes.LONG32VARCHAR)
    @Column(name = "JSON_STMT", nullable = false)
    private String statementJson;
    @Column(name = "STMT_DIGEST_ALGO", nullable = false)
    private String statementDigestAlgorithm;
    @Column(name = "HASH_STMT", nullable = false)
    private String statementDigest;
    @Column(name = "ID_CRYPTO_EVID_PREV")
    private Long previousEvidenceId;
    @Column(name = "CD_PRVDR", nullable = false)
    private String providerCode;
    @Column(name = "PRVDR_ASSUR", nullable = false)
    private String providerAssurance;
    @Column(name = "SD_SIGN_ALGO", nullable = false)
    private String signatureAlgorithm;
    @JdbcTypeCode(SqlTypes.LONG32VARCHAR)
    @Column(name = "SIGNTR_VALUE", nullable = false)
    private String signatureValue;
    @Column(name = "ID_KEY", nullable = false)
    private String keyId;
    @Column(name = "SD_SIGNER_TYPE", nullable = false)
    private String signerType;
    @Column(name = "ID_SIGNER_SUBJECT")
    private Long signerSubjectId;
    @Column(name = "NA_SIGNER", nullable = false)
    private String signerName;
    @JdbcTypeCode(SqlTypes.LONG32VARCHAR)
    @Column(name = "DES_VRFCTN_MATL")
    private String verificationMaterial;
    @Column(name = "CD_CERT_SERIAL")
    private String certificateSerial;
    @Column(name = "CERT_ISSUER")
    private String certificateIssuer;
    @Column(name = "DT_SIGNED", nullable = false)
    private Instant signedAt;
    @Column(name = "TS_AUTHRTY")
    private String timestampAuthority;
    @JdbcTypeCode(SqlTypes.LONG32VARCHAR)
    @Column(name = "TS_TOKEN")
    private String timestampToken;
    @Column(name = "ID_CORR", nullable = false)
    private String correlationId;
    @Column(name = "DT_RECDD", nullable = false)
    private Instant recordedAt;
    @Column(name = "SD_SIGN_CHANNEL")
    private String signatureChannel;
    @Column(name = "SD_SIGN_FMT")
    private String signatureFormat;
    @Column(name = "HASH_SIGNER_CERT")
    private String signerCertificateFingerprint;
    @Column(name = "ID_SIGN_ORDER")
    private Long signingOrderId;
    @JdbcTypeCode(SqlTypes.LONG32VARCHAR)
    @Column(name = "DES_SIGNED_ENVLP")
    private String signedEnvelope;

    protected CryptographicEvidence() {
    }

    public CryptographicEvidence(Long id, Long tenantId, ProtectionRequest request,
                                 String contentDigestAlgorithm, String contentDigest,
                                 int statementVersion, String statementJson,
                                 String statementDigestAlgorithm, String statementDigest,
                                 Long previousEvidenceId, ProviderDescriptor provider,
                                 SignatureMaterial signature, String correlationId) {
        this.id = id;
        this.tenantId = tenantId;
        this.targetType = request.targetType();
        this.targetId = request.targetId();
        this.targetVersionNo = request.targetVersion();
        this.operationCode = request.operationCode();
        this.protectionProfile = request.profile().name();
        this.protectionPurpose = request.profile().purpose().name();
        this.contentSchema = request.contentSchema();
        this.contentDigestAlgorithm = contentDigestAlgorithm;
        this.contentDigest = contentDigest;
        this.statementVersion = statementVersion;
        this.statementJson = statementJson;
        this.statementDigestAlgorithm = statementDigestAlgorithm;
        this.statementDigest = statementDigest;
        this.previousEvidenceId = previousEvidenceId;
        this.providerCode = provider.providerCode();
        this.providerAssurance = provider.assurance().name();
        this.signatureAlgorithm = signature.signatureAlgorithm();
        this.signatureValue = signature.signatureValue();
        this.keyId = signature.keyId();
        this.signerType = signature.signerType().name();
        this.signerSubjectId = signature.signerSubjectId();
        this.signerName = signature.signerName();
        this.verificationMaterial = signature.verificationMaterial();
        this.certificateSerial = signature.certificateSerial();
        this.certificateIssuer = signature.certificateIssuer();
        this.signedAt = signature.signedAt() == null ? null : signature.signedAt().truncatedTo(java.time.temporal.ChronoUnit.MICROS);
        this.timestampAuthority = signature.timestampAuthority();
        this.timestampToken = signature.timestampToken();
        this.correlationId = correlationId;
        this.recordedAt = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MICROS);
    }

    public Long id() { return id; }
    public Long tenantId() { return tenantId; }
    public String targetType() { return targetType; }
    public Long targetId() { return targetId; }
    public Long targetVersionNo() { return targetVersionNo; }
    public String operationCode() { return operationCode; }
    public String protectionProfile() { return protectionProfile; }
    public String protectionPurpose() { return protectionPurpose; }
    public String contentSchema() { return contentSchema; }
    public String contentDigestAlgorithm() { return contentDigestAlgorithm; }
    public String contentDigest() { return contentDigest; }
    public int statementVersion() { return statementVersion; }
    public String statementJson() { return statementJson; }
    public String statementDigestAlgorithm() { return statementDigestAlgorithm; }
    public String statementDigest() { return statementDigest; }
    public Long previousEvidenceId() { return previousEvidenceId; }
    public String providerCode() { return providerCode; }
    public String providerAssurance() { return providerAssurance; }
    public String signatureAlgorithm() { return signatureAlgorithm; }
    public String signatureValue() { return signatureValue; }
    public String keyId() { return keyId; }
    public String signerType() { return signerType; }
    public Long signerSubjectId() { return signerSubjectId; }
    public String signerName() { return signerName; }
    public String verificationMaterial() { return verificationMaterial; }
    public String certificateSerial() { return certificateSerial; }
    public String certificateIssuer() { return certificateIssuer; }
    public Instant signedAt() { return signedAt; }
    public String timestampAuthority() { return timestampAuthority; }
    public String timestampToken() { return timestampToken; }
    public String correlationId() { return correlationId; }
    public Instant recordedAt() { return recordedAt; }
    public String signatureChannel() { return signatureChannel; }
    public String signatureFormat() { return signatureFormat; }
    public String signerCertificateFingerprint() { return signerCertificateFingerprint; }
    public Long signingOrderId() { return signingOrderId; }
    public String signedEnvelope() { return signedEnvelope; }

    /** Records how a v2 signature was produced; only set before the evidence row is first persisted. */
    public void signatureOrigin(String channel, String format, String certificateFingerprint,
                                Long signingOrderId, String signedEnvelope) {
        if (this.signatureChannel != null) throw new IllegalStateException("Signature origin is immutable");
        this.signatureChannel = channel;
        this.signatureFormat = format;
        this.signerCertificateFingerprint = certificateFingerprint;
        this.signingOrderId = signingOrderId;
        this.signedEnvelope = signedEnvelope;
    }
}
