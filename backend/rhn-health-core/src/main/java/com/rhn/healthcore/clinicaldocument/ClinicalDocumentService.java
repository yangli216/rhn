package com.rhn.healthcore.clinicaldocument;

import com.rhn.healthcore.api.ClinicalDocumentDirectory;
import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.platform.eventing.api.DomainEventPublisher;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.platform.organization.api.PractitionerQualificationDirectory;
import com.rhn.platform.cryptography.api.CryptographicEvidenceService;
import com.rhn.platform.cryptography.api.EvidenceReceipt;
import com.rhn.platform.cryptography.api.ProtectionProfile;
import com.rhn.platform.cryptography.api.ProtectionRequest;
import com.rhn.platform.tenant.TenantContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.json.JsonCodec;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.LinkedHashMap;
import java.util.Optional;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.forbidden;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class ClinicalDocumentService implements ClinicalDocumentDirectory {
    private final ClinicalDocumentRepository documentRepository;
    private final ClinicalDocumentVersionRepository versionRepository;
    private final ResidentDirectory residentDirectory;
    private final OrganizationDirectory organizationDirectory;
    private final DomainEventPublisher eventPublisher;
    private final JsonCodec jsonCodec;
    private final ExecutionContextProvider executionContextProvider;
    private final CryptographicEvidenceService cryptographicEvidenceService;
    private final ClinicalDocumentSignatureRepository signatureRepository;
    private final ClinicalDocumentTypeCatalog typeCatalog;
    private final PractitionerQualificationDirectory qualificationDirectory;

    public ClinicalDocumentService(ClinicalDocumentRepository documentRepository,
                                   ClinicalDocumentVersionRepository versionRepository,
                                   ResidentDirectory residentDirectory,
                                   OrganizationDirectory organizationDirectory,
                                   DomainEventPublisher eventPublisher,
                                   JsonCodec jsonCodec,
                                   ExecutionContextProvider executionContextProvider,
                                   CryptographicEvidenceService cryptographicEvidenceService,
                                   ClinicalDocumentSignatureRepository signatureRepository,
                                   ClinicalDocumentTypeCatalog typeCatalog,
                                   PractitionerQualificationDirectory qualificationDirectory) {
        this.documentRepository = documentRepository;
        this.versionRepository = versionRepository;
        this.residentDirectory = residentDirectory;
        this.organizationDirectory = organizationDirectory;
        this.eventPublisher = eventPublisher;
        this.jsonCodec = jsonCodec;
        this.executionContextProvider = executionContextProvider;
        this.cryptographicEvidenceService = cryptographicEvidenceService;
        this.signatureRepository = signatureRepository;
        this.typeCatalog = typeCatalog;
        this.qualificationDirectory = qualificationDirectory;
    }

    @Transactional
    public ClinicalDocumentResponse create(Long residentId, Long encounterId, Long organizationId,
                                           Long departmentId, String documentType, String instanceKey, String title,
                                           String contentSchema, JsonNode content, String changeReason) {
        Long tenantId = TenantContext.requireTenantId();
        Long canonicalResidentId = residentDirectory.resolveCanonicalResidentId(residentId);
        validateOrganization(tenantId, organizationId, departmentId);
        String effectiveInstanceKey = instanceKey;
        Optional<ClinicalDocumentTypeCatalog.ClinicalDocumentType> catalogType = typeCatalog.find(documentType);
        if (catalogType.isPresent() && !catalogType.get().multiInstance()) {
            if (encounterId != null && documentRepository.existsByTenantIdAndEncounterIdAndDocumentType(
                    tenantId, encounterId, documentType)) {
                throw conflict("DOCUMENT_SINGLE_INSTANCE_EXISTS",
                        catalogType.get().name() + "为单实例文书，当前就诊已存在，请直接查看或发起修订");
            }
            effectiveInstanceKey = "DEFAULT";
        }
        ClinicalDocument document = documentRepository.save(new ClinicalDocument(tenantId, canonicalResidentId,
                encounterId, organizationId, departmentId, documentType, effectiveInstanceKey, title, actor()));
        saveProtectedVersion(document, 1, serialize(content), contentSchema, "CREATE", changeReason);
        return toResponse(document);
    }

    @Override
    @Transactional
    public Long upsertEncounterDraft(Long residentId, Long encounterId, Long organizationId, Long departmentId,
                                     String documentType, String title, String contentSchema,
                                     Map<String, Object> content, String changeReason) {
        Long tenantId = TenantContext.requireTenantId();
        Long canonicalResidentId = residentDirectory.resolveCanonicalResidentId(residentId);
        validateOrganization(tenantId, organizationId, departmentId);
        ClinicalDocument document = documentRepository
                .findByTenantIdAndEncounterIdAndDocumentTypeAndInstanceKey(
                        tenantId, encounterId, documentType, "DEFAULT")
                .orElse(null);
        if (document == null) {
            document = documentRepository.save(new ClinicalDocument(tenantId, canonicalResidentId, encounterId,
                    organizationId, departmentId, documentType, "DEFAULT", title, actor()));
            saveProtectedVersion(document, 1, serialize(content), contentSchema, "CREATE", changeReason);
        } else {
            int nextVersion = document.addDraftVersion(document.currentVersion(), false);
            saveProtectedVersion(document, nextVersion, serialize(content), contentSchema, "UPDATE", changeReason);
        }
        return document.id();
    }

    @Transactional
    public ClinicalDocumentResponse updateDraft(Long documentId, int expectedCurrentVersion,
                                                String contentSchema, JsonNode content, String changeReason) {
        ClinicalDocument document = requireDocument(documentId);
        int nextVersion = document.addDraftVersion(expectedCurrentVersion, false);
        saveProtectedVersion(document, nextVersion, serialize(content), contentSchema, "UPDATE", changeReason);
        return toResponse(document);
    }

    @Transactional
    public ClinicalDocumentResponse amend(Long documentId, int expectedCurrentVersion,
                                          String contentSchema, JsonNode content, String changeReason) {
        ClinicalDocument document = requireDocument(documentId);
        int nextVersion = document.addDraftVersion(expectedCurrentVersion, true);
        saveProtectedVersion(document, nextVersion, serialize(content), contentSchema, "AMENDMENT", changeReason);
        return toResponse(document);
    }

    @Transactional
    public ClinicalDocumentResponse sign(Long documentId, int expectedCurrentVersion, String signatureMeaning) {
        ClinicalDocument document = requireDocument(documentId);
        ClinicalDocumentVersion version = requireVersion(document, expectedCurrentVersion);
        cryptographicEvidenceService.requireValid(version.integrityEvidenceId(), contentBytes(version.contentJson()));
        requireSignQualification(document.documentType());
        document.sign(expectedCurrentVersion);
        EvidenceReceipt signatureEvidence = cryptographicEvidenceService.protect(new ProtectionRequest(
                ProtectionProfile.CLINICAL_ACTION_ATTESTATION, "ClinicalDocumentVersion", version.id(),
                (long) version.versionNumber(), "SIGN", version.contentSchema(), contentBytes(version.contentJson()),
                Map.of("documentId", document.id().toString(),
                        "documentVersion", Integer.toString(version.versionNumber()),
                        "signatureMeaning", signatureMeaning)));
        version.sign(actor(), signatureMeaning, signatureEvidence);
        saveSignature(document, version, ClinicalDocumentSignature.AUTHOR, signatureEvidence);
        documentRepository.flush();
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("summary", "临床文档已签署：" + document.title());
        payload.put("documentTitle", document.title());
        payload.put("documentType", document.documentType());
        payload.put("documentVersion", expectedCurrentVersion);
        payload.put("actorId", executionContextProvider.requireCurrent().subjectId());
        payload.put("signatureMeaning", signatureMeaning);
        payload.put("signedAt", version.signedAt().toString());
        payload.put("signatureEvidenceId", version.signatureEvidenceId());
        boolean requiresTask = document.encounterId() != null && document.organizationId() != null && document.departmentId() != null;
        payload.put("signatureTaskRequired", requiresTask);
        if (requiresTask) {
            payload.put("residentId", document.residentId());
            payload.put("encounterId", document.encounterId());
            payload.put("departmentId", document.departmentId());
        }
        eventPublisher.publish(document.tenantId(), document.organizationId(), "CLINICAL_DOCUMENT_SIGNED", 1,
                "ClinicalDocument", document.id(), document.version(), document.residentId(), version.signedAt(), payload);
        return toResponse(document);
    }

    /**
     * A senior physician reviews the signed current version and adds their own signature to it. The meaning follows
     * the reviewer's registered title, so the client cannot claim a review level the reviewer does not hold.
     */
    @Transactional
    public ClinicalDocumentResponse countersign(Long documentId, int expectedCurrentVersion) {
        ClinicalDocument document = requireDocument(documentId);
        if (document.currentVersion() != expectedCurrentVersion) {
            throw conflict("DOCUMENT_VERSION_CONFLICT", "临床文档已被更新，请刷新后重试");
        }
        if (document.status() != ClinicalDocumentStatus.SIGNED) {
            throw conflict("DOCUMENT_NOT_COUNTERSIGNABLE", "只有已签署的文档可以审签");
        }
        ClinicalDocumentVersion version = requireVersion(document, expectedCurrentVersion);
        String actor = actor();
        if (actor.equals(version.signedBy())) {
            throw conflict("DOCUMENT_COUNTERSIGN_SELF", "书写者本人不能审签自己签署的文档");
        }
        boolean alreadySigned = signatureRepository.findByDocumentIdOrderBySignedAtAsc(document.id()).stream()
                .anyMatch(value -> value.versionNumber() == expectedCurrentVersion && value.signedBy().equals(actor));
        if (alreadySigned) {
            throw conflict("DOCUMENT_ALREADY_COUNTERSIGNED", "您已审签过该文档的当前版本");
        }
        int rank = ClinicalDocumentSignature.titleRank(currentProfessionalTitle());
        if (rank < ClinicalDocumentTypeCatalog.ReviewLevel.ATTENDING.rank()) {
            throw forbidden("DOCUMENT_COUNTERSIGN_TITLE_REQUIRED", "审签需要已登记主治医师及以上职称");
        }
        String meaning = rank >= ClinicalDocumentTypeCatalog.ReviewLevel.CHIEF.rank()
                ? ClinicalDocumentSignature.CHIEF_REVIEW : ClinicalDocumentSignature.ATTENDING_REVIEW;
        cryptographicEvidenceService.requireValid(version.integrityEvidenceId(), contentBytes(version.contentJson()));
        EvidenceReceipt evidence = cryptographicEvidenceService.protect(new ProtectionRequest(
                ProtectionProfile.CLINICAL_ACTION_ATTESTATION, "ClinicalDocumentVersion", version.id(),
                (long) version.versionNumber(), "COUNTERSIGN", version.contentSchema(),
                contentBytes(version.contentJson()),
                Map.of("documentId", document.id().toString(),
                        "documentVersion", Integer.toString(version.versionNumber()),
                        "signatureMeaning", meaning)));
        ClinicalDocumentSignature signature = saveSignature(document, version, meaning, evidence);
        eventPublisher.publish(document.tenantId(), document.organizationId(), "CLINICAL_DOCUMENT_COUNTERSIGNED", 1,
                "ClinicalDocument", document.id(), document.version(), document.residentId(), signature.signedAt(),
                Map.of("summary", "临床文档已审签：" + document.title(),
                        "documentType", document.documentType(),
                        "documentVersion", expectedCurrentVersion,
                        "signatureMeaning", meaning,
                        "signatureEvidenceId", signature.signatureEvidenceId()));
        return toResponse(document);
    }

    @Transactional(readOnly = true)
    public List<ClinicalDocumentTypeCatalog.ClinicalDocumentType> documentTypes(String careSetting) {
        return typeCatalog.byCareSetting(careSetting);
    }

    @Transactional
    public ClinicalDocumentResponse archive(Long documentId) {
        ClinicalDocument document = requireDocument(documentId);
        document.archive();
        documentRepository.flush();
        eventPublisher.publish(document.tenantId(), document.organizationId(), "CLINICAL_DOCUMENT_ARCHIVED", 1,
                "ClinicalDocument", document.id(), document.version(), document.residentId(), Instant.now(), Map.of(
                        "summary", "临床文档已归档：" + document.title(),
                        "documentType", document.documentType()));
        return toResponse(document);
    }

    @Transactional(readOnly = true)
    public ClinicalDocumentResponse get(Long documentId) {
        return toResponse(requireDocument(documentId));
    }

    @Transactional(readOnly = true)
    public ClinicalDocumentResponse.VersionContentView version(Long documentId, int versionNumber) {
        ClinicalDocumentVersion version = requireVersion(requireDocument(documentId), versionNumber);
        return new ClinicalDocumentResponse.VersionContentView(version.versionNumber(), version.changeType(),
                version.changeReason(), version.createdBy(), version.createdAt(), version.signedBy(),
                version.signedAt(), version.contentSchema(), parse(version.contentJson()));
    }

    @Transactional(readOnly = true)
    public List<ClinicalDocumentResponse> byResident(Long residentId) {
        Long tenantId = TenantContext.requireTenantId();
        Long canonicalResidentId = residentDirectory.resolveCanonicalResidentId(residentId);
        return documentRepository.findByTenantIdAndResidentIdOrderByUpdatedAtDesc(tenantId, canonicalResidentId)
                .stream().filter(this::accessible).map(this::toResponse).toList();
    }

    @Transactional(readOnly = true)
    public List<ClinicalDocumentResponse> byEncounter(Long encounterId) {
        Long tenantId = TenantContext.requireTenantId();
        return documentRepository.findByTenantIdAndEncounterIdOrderByUpdatedAtDesc(tenantId, encounterId)
                .stream().filter(this::accessible).map(this::toResponse).toList();
    }

    @Override
    @Transactional(readOnly = true)
    public void requireSignedEncounterDocument(Long encounterId, String documentType) {
        ClinicalDocument document = documentRepository.findByTenantIdAndEncounterIdAndDocumentTypeAndInstanceKey(
                        TenantContext.requireTenantId(), encounterId, documentType, "DEFAULT")
                .filter(this::accessible)
                .orElseThrow(() -> conflict("DOCUMENT_SIGNATURE_REQUIRED", "完成就诊前必须先保存并签署门诊病历"));
        if (document.status() != ClinicalDocumentStatus.SIGNED) {
            throw conflict("DOCUMENT_SIGNATURE_REQUIRED", "完成就诊前必须签署门诊病历当前版本");
        }
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<EncounterDocumentAnchor> findEncounterDocumentAnchor(Long encounterId, String documentType) {
        return documentRepository.findByTenantIdAndEncounterIdAndDocumentTypeAndInstanceKey(
                        TenantContext.requireTenantId(), encounterId, documentType, "DEFAULT")
                .filter(this::accessible)
                .map(document -> new EncounterDocumentAnchor(
                        document.id(), document.currentVersion(), document.status().name()));
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<EncounterDocumentSnapshot> findEncounterDocumentSnapshot(Long encounterId, String documentType) {
        return documentRepository.findByTenantIdAndEncounterIdAndDocumentTypeAndInstanceKey(
                        TenantContext.requireTenantId(), encounterId, documentType, "DEFAULT")
                .filter(this::accessible).map(document -> {
                    var current = versionRepository.findByDocumentIdOrderByVersionNumberDesc(document.id()).stream()
                            .filter(version -> version.versionNumber() == document.currentVersion()).findFirst()
                            .orElseThrow(() -> new IllegalStateException("Clinical document version is missing"));
                    return new EncounterDocumentSnapshot(document.id(), document.currentVersion(), document.status().name(),
                            current.createdBy(), current.createdAt(), parse(current.contentJson()));
                });
    }

    private ClinicalDocumentResponse toResponse(ClinicalDocument document) {
        List<ClinicalDocumentVersion> versions = versionRepository
                .findByDocumentIdOrderByVersionNumberDesc(document.id());
        ClinicalDocumentVersion current = versions.stream()
                .filter(version -> version.versionNumber() == document.currentVersion())
                .findFirst().orElseThrow(() -> new IllegalStateException("Clinical document version is missing"));
        List<ClinicalDocumentResponse.DocumentSignatureView> signatures = signatureViews(document, versions);
        return new ClinicalDocumentResponse(document.id(), document.residentId(), document.encounterId(),
                document.organizationId(), document.departmentId(), document.documentType(), document.instanceKey(), document.title(),
                document.status().name(), document.currentVersion(), parse(current.contentJson()),
                current.contentSchema(), document.createdBy(), document.createdAt(), document.updatedAt(),
                versions.stream().map(version -> new ClinicalDocumentResponse.VersionView(
                        version.versionNumber(), version.changeType(), version.changeReason(), version.createdBy(),
                        version.createdAt(), version.signedBy(), version.signedAt(), version.signatureMeaning(),
                        version.contentDigestAlgorithm(), version.contentDigest(), version.integrityEvidenceId(),
                        version.signatureEvidenceId()))
                        .toList(),
                signatures, reviewView(document, signatures));
    }

    /** Versions signed before signatures were recorded separately still show their author signature. */
    private List<ClinicalDocumentResponse.DocumentSignatureView> signatureViews(ClinicalDocument document,
                                                                         List<ClinicalDocumentVersion> versions) {
        List<ClinicalDocumentSignature> stored = signatureRepository.findByDocumentIdOrderBySignedAtAsc(document.id());
        List<ClinicalDocumentResponse.DocumentSignatureView> views = new java.util.ArrayList<>(stored.stream()
                .map(value -> new ClinicalDocumentResponse.DocumentSignatureView(value.versionNumber(), value.meaning(),
                        value.signedBy(), value.professionalTitle(), value.signedAt(), value.signatureEvidenceId()))
                .toList());
        for (ClinicalDocumentVersion version : versions) {
            boolean recorded = stored.stream().anyMatch(value -> value.versionNumber() == version.versionNumber()
                    && ClinicalDocumentSignature.AUTHOR.equals(value.meaning()));
            if (version.signedAt() != null && !recorded) {
                views.add(new ClinicalDocumentResponse.DocumentSignatureView(version.versionNumber(),
                        ClinicalDocumentSignature.AUTHOR, version.signedBy(), null, version.signedAt(),
                        version.signatureEvidenceId()));
            }
        }
        views.sort(java.util.Comparator.comparing(ClinicalDocumentResponse.DocumentSignatureView::signedAt));
        return views;
    }

    private ClinicalDocumentResponse.DocumentReviewView reviewView(ClinicalDocument document,
                                                           List<ClinicalDocumentResponse.DocumentSignatureView> signatures) {
        ClinicalDocumentTypeCatalog.ReviewLevel required = typeCatalog.reviewLevel(document.documentType());
        String state;
        if (required == ClinicalDocumentTypeCatalog.ReviewLevel.NONE) {
            state = "NOT_REQUIRED";
        } else if (document.status() != ClinicalDocumentStatus.SIGNED
                && document.status() != ClinicalDocumentStatus.ARCHIVED) {
            state = "AWAITING_SIGNATURE";
        } else {
            int highest = signatures.stream().filter(value -> value.version() == document.currentVersion())
                    .mapToInt(value -> ClinicalDocumentSignature.titleRank(value.sdProfessionalTitle())).max().orElse(0);
            state = highest >= required.rank() ? "SATISFIED" : "PENDING";
        }
        return new ClinicalDocumentResponse.DocumentReviewView(required.name(), state);
    }

    private ClinicalDocumentSignature saveSignature(ClinicalDocument document, ClinicalDocumentVersion version,
                                                    String meaning, EvidenceReceipt evidence) {
        return signatureRepository.save(new ClinicalDocumentSignature(document.tenantId(), document.id(),
                version.versionNumber(), meaning, actor(), executionContextProvider.requireCurrent().practitionerId(),
                currentProfessionalTitle(), evidence));
    }

    private void requireSignQualification(String documentType) {
        ClinicalDocumentTypeCatalog.ReviewLevel required = typeCatalog.minSignLevel(documentType);
        if (required == ClinicalDocumentTypeCatalog.ReviewLevel.NONE) return;
        String title = currentProfessionalTitle();
        int rank = ClinicalDocumentSignature.titleRank(title);
        if (rank >= required.rank()) return;
        String requiredLabel = required == ClinicalDocumentTypeCatalog.ReviewLevel.CHIEF
                ? "副主任医师及以上" : "主治医师及以上";
        if (title == null || title.isBlank()) {
            throw forbidden("DOCUMENT_SIGN_TITLE_REQUIRED",
                    "签署该文书需要已登记" + requiredLabel + "职称，当前账号尚未维护执业职称，请先在人员执业资质中完善");
        }
        throw forbidden("DOCUMENT_SIGN_TITLE_REQUIRED",
                "当前职称不足，签署该文书需要" + requiredLabel + "职称");
    }

    /** Null when the signer is not a registered practitioner or has no qualification on file. */
    private String currentProfessionalTitle() {
        ExecutionContext context = executionContextProvider.requireCurrent();
        if (context.practitionerId() == null) return null;
        return qualificationDirectory.qualification(context.tenantId(), context.practitionerId()).sdProfessionalTitle();
    }

    private ClinicalDocument requireDocument(Long documentId) {
        ClinicalDocument document = documentRepository.findByIdAndTenantId(documentId, TenantContext.requireTenantId())
                .orElseThrow(() -> notFound("CLINICAL_DOCUMENT_NOT_FOUND", "未找到临床文档"));
        if (!accessible(document)) throw forbidden("CLINICAL_DOCUMENT_FORBIDDEN", "无权访问当前工作上下文之外的临床文档");
        return document;
    }

    private ClinicalDocumentVersion requireVersion(ClinicalDocument document, int versionNumber) {
        return versionRepository.findByDocumentIdAndVersionNumber(document.id(), versionNumber)
                .orElseThrow(() -> notFound("CLINICAL_DOCUMENT_VERSION_NOT_FOUND", "未找到临床文档版本"));
    }

    private void validateOrganization(Long tenantId, Long organizationId, Long departmentId) {
        if (departmentId != null && organizationId == null) {
            throw badRequest("ORGANIZATION_REQUIRED", "提供部门时必须同时提供机构");
        }
        if (departmentId != null) organizationDirectory.requireDepartment(tenantId, organizationId, departmentId);
        else if (organizationId != null) organizationDirectory.requireOrganization(tenantId, organizationId);
    }

    private String serialize(Object value) {
        return jsonCodec.write(value);
    }

    private JsonNode parse(String value) {
        return jsonCodec.readTree(value);
    }

    private ClinicalDocumentVersion saveProtectedVersion(ClinicalDocument document, int versionNumber,
                                                           String contentJson, String contentSchema,
                                                           String changeType, String changeReason) {
        ClinicalDocumentVersion version = new ClinicalDocumentVersion(document.tenantId(), document.id(),
                versionNumber, contentJson, contentSchema, changeType, changeReason, actor());
        EvidenceReceipt integrityEvidence = cryptographicEvidenceService.protect(new ProtectionRequest(
                ProtectionProfile.CLINICAL_DOCUMENT_CONTENT, "ClinicalDocumentVersion", version.id(),
                (long) versionNumber, changeType, contentSchema, contentBytes(contentJson),
                Map.of("documentId", document.id().toString(),
                        "documentVersion", Integer.toString(versionNumber),
                        "documentType", document.documentType())));
        version.protect(integrityEvidence);
        ClinicalDocumentVersion saved = versionRepository.save(version);
        publishSignatureReady(document, versionNumber);
        return saved;
    }

    private void publishSignatureReady(ClinicalDocument document, int versionNumber) {
        if (document.encounterId() == null || document.organizationId() == null || document.departmentId() == null) return;
        ExecutionContext context = executionContextProvider.requireCurrent();
        eventPublisher.publish(document.tenantId(), document.organizationId(),
                "CLINICAL_DOCUMENT_READY_FOR_SIGNATURE", 1, "ClinicalDocument", document.id(),
                document.version(), null, Instant.now(), Map.of(
                        "summary", "待签署：" + document.title(),
                        "documentTitle", document.title(),
                        "documentType", document.documentType(),
                        "documentVersion", versionNumber,
                        "residentId", document.residentId(),
                        "encounterId", document.encounterId(),
                        "departmentId", document.departmentId(),
                        "actorId", context.subjectId()));
    }

    private boolean accessible(ClinicalDocument document) {
        ExecutionContext context = executionContextProvider.requireCurrent();
        if (!context.hasWorkContext() || document.organizationId() == null) return true;
        return context.canAccessOrganization(document.organizationId())
                && (document.departmentId() == null || context.canAccessDepartment(document.departmentId()));
    }

    private byte[] contentBytes(String contentJson) {
        return contentJson.getBytes(StandardCharsets.UTF_8);
    }

    private String actor() {
        return executionContextProvider.requireCurrent().actor();
    }
}
