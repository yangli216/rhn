package com.rhn.platform.printing.api;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * Public authoring boundary for design-kit export, strict artifact preflight,
 * candidate persistence, live PDF preview and AI-assisted template creation.
 */
public interface PrintAuthoringDirectory {
    String ARTIFACT_VERSION = "RHN_PRINT_ARTIFACT_V1";

    PrintAuthoringContextView context(Long documentDefinitionId, Long draftId);

    byte[] exportDesignKitZip(Long documentDefinitionId, Long mediaProfileId, Long draftId);

    String exportDraftArtifact(Long draftId);

    String exportPublishedArtifact(Long templateId);

    PrintValidationReportView validateSnapshot(Long documentDefinitionId, Long mediaProfileId,
                                               String layoutSchema, String configJson, String sampleKey);

    PrintSnapshotPreviewResult previewSnapshot(Long documentDefinitionId, Long mediaProfileId,
                                               String layoutSchema, String configJson,
                                               String sampleKey, Map<String, Object> customSample);

    PrintAuthoringCandidateView preflightArtifact(PrintPreflightArtifactCommand command);

    List<PrintAuthoringCandidateView> listCandidates(Long documentDefinitionId);

    PrintAuthoringCandidateView getCandidate(Long candidateId);

    byte[] previewCandidatePdf(Long candidateId, String sampleKey);

    PrintApplyCandidateResult applyCandidate(Long candidateId, PrintApplyCandidateCommand command);

    enum PrintAuthoringSourceKind {
        MANUAL,
        EXTERNAL_AGENT,
        BUILTIN_AI_TEXT,
        BUILTIN_AI_IMAGE,
        BUILTIN_AI_PATCH
    }

    enum PrintAuthoringCandidateStatus {
        VALIDATED,
        INVALID,
        APPLIED,
        CONFLICT
    }

    enum PrintValidationSeverity {
        ERROR,
        WARNING
    }

    enum PrintApplyCandidateMode {
        CREATE_NEW,
        UPDATE_CURRENT
    }

    record PrintValidationIssueView(
            PrintValidationSeverity severity,
            String code,
            String elementId,
            String jsonPath,
            String message
    ) {}

    record PrintValidationReportView(
            boolean valid,
            int pageCount,
            String normalizedConfigJson,
            String configHash,
            List<PrintValidationIssueView> issues
    ) {}

    record PrintAuthoringMediaView(
            Long id,
            String mediaCode,
            String mediaName,
            String mediaKind,
            BigDecimal widthMm,
            BigDecimal heightMm,
            String orientation,
            BigDecimal marginTopMm,
            BigDecimal marginRightMm,
            BigDecimal marginBottomMm,
            BigDecimal marginLeftMm,
            int dpi
    ) {}

    record PrintAuthoringContextView(
            Long documentDefinitionId,
            String documentName,
            PrintDataContract contract,
            PrintCapabilityCatalog capabilities,
            List<PrintAuthoringMediaView> mediaProfiles,
            Long currentDraftId,
            Long currentDraftRevision,
            String currentConfigHash,
            String currentLayoutSchema,
            Map<String, Object> currentConfig
    ) {}

    record PrintAuthoringCandidateView(
            Long id,
            long revision,
            Long documentDefinitionId,
            Long mediaProfileId,
            Long baselineDraftId,
            Long appliedDraftId,
            String taskCode,
            String documentType,
            PrintAuthoringSourceKind sourceKind,
            String sourceTool,
            String artifactVersion,
            String artifactId,
            String contractHash,
            String configHash,
            Long baselineRevision,
            String baselineHash,
            String aiRunId,
            String promptVersion,
            String suggestedTemplateName,
            String suggestedTemplateCode,
            String layoutSchema,
            String artifactJson,
            PrintValidationReportView validationReport,
            PrintAuthoringCandidateStatus candidateStatus,
            Instant createdAt,
            Instant updatedAt
    ) {}

    record PrintPreflightArtifactCommand(
            Long documentDefinitionId,
            Long mediaProfileId,
            PrintAuthoringSourceKind sourceKind,
            String sourceTool,
            Long baselineDraftId,
            Long baselineRevision,
            String baselineHash,
            String aiRunId,
            String promptVersion,
            String artifactJson,
            String sampleKey,
            List<String> blockingNotes
    ) {
        public PrintPreflightArtifactCommand(
                Long documentDefinitionId, Long mediaProfileId, PrintAuthoringSourceKind sourceKind,
                String sourceTool, Long baselineDraftId, Long baselineRevision, String baselineHash,
                String aiRunId, String promptVersion, String artifactJson, String sampleKey) {
            this(documentDefinitionId, mediaProfileId, sourceKind, sourceTool, baselineDraftId,
                    baselineRevision, baselineHash, aiRunId, promptVersion, artifactJson, sampleKey, List.of());
        }
    }

    record PrintApplyCandidateCommand(
            PrintApplyCandidateMode mode,
            Long targetDraftId,
            Long expectedRevision,
            String expectedBaselineHash,
            String templateCode,
            String templateName,
            Long mediaProfileId,
            String idempotencyKey
    ) {}

    record PrintApplyCandidateResult(
            Long candidateId,
            Long draftId,
            long draftRevision,
            String templateCode,
            String templateName,
            String draftState,
            boolean replayed
    ) {}

    record PrintSnapshotPreviewResult(
            String pdfBase64,
            int pageCount,
            String configHash,
            String sampleKey,
            PrintValidationReportView report
    ) {}
}
