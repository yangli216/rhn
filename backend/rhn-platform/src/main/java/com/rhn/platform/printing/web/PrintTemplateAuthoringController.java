package com.rhn.platform.printing.web;

import com.rhn.platform.printing.api.PrintAuthoringDirectory;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintApplyCandidateCommand;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintApplyCandidateMode;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintApplyCandidateResult;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintAuthoringCandidateView;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintAuthoringContextView;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintAuthoringSourceKind;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintPreflightArtifactCommand;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintSnapshotPreviewResult;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintValidationReportView;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/platform/printing/administration/authoring")
@PreAuthorize("hasAnyAuthority('CONFIGURATION.ACCESS','ROLE_ADMIN')")
public class PrintTemplateAuthoringController {
    private final PrintAuthoringDirectory authoring;

    public PrintTemplateAuthoringController(PrintAuthoringDirectory authoring) {
        this.authoring = authoring;
    }

    @GetMapping("/context")
    PrintAuthoringContextView context(@RequestParam Long documentDefinitionId,
                                      @RequestParam(required = false) Long draftId) {
        return authoring.context(documentDefinitionId, draftId);
    }

    @GetMapping("/design-kit")
    ResponseEntity<byte[]> exportDesignKit(@RequestParam Long documentDefinitionId,
                                           @RequestParam(required = false) Long mediaProfileId,
                                           @RequestParam(required = false) Long draftId) {
        byte[] zip = authoring.exportDesignKitZip(documentDefinitionId, mediaProfileId, draftId);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename("rhn-print-design-kit.zip", StandardCharsets.UTF_8).build().toString())
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .contentLength(zip.length)
                .body(zip);
    }

    @GetMapping("/drafts/{draftId}/export")
    ResponseEntity<byte[]> exportDraft(@PathVariable Long draftId) {
        byte[] bytes = authoring.exportDraftArtifact(draftId).getBytes(StandardCharsets.UTF_8);
        return jsonDownload("draft-" + draftId + ".rhn-print.json", bytes);
    }

    @GetMapping("/templates/{templateId}/export")
    ResponseEntity<byte[]> exportPublished(@PathVariable Long templateId) {
        byte[] bytes = authoring.exportPublishedArtifact(templateId).getBytes(StandardCharsets.UTF_8);
        return jsonDownload("template-" + templateId + ".rhn-print.json", bytes);
    }

    @PostMapping("/snapshots/validate")
    PrintValidationReportView validateSnapshot(@Valid @RequestBody PrintSnapshotRequest request) {
        return authoring.validateSnapshot(request.documentDefinitionId(), request.mediaProfileId(),
                request.layoutSchema(), request.configJson(), request.sampleKey());
    }

    @PostMapping("/snapshots/preview")
    PrintSnapshotPreviewResult previewSnapshot(@Valid @RequestBody PrintSnapshotRequest request) {
        return authoring.previewSnapshot(request.documentDefinitionId(), request.mediaProfileId(),
                request.layoutSchema(), request.configJson(), request.sampleKey(), request.customSample());
    }

    @PostMapping("/candidates/preflight")
    PrintAuthoringCandidateView preflight(@Valid @RequestBody PrintArtifactPreflightRequest request) {
        return authoring.preflightArtifact(new PrintPreflightArtifactCommand(
                request.documentDefinitionId(),
                request.mediaProfileId(),
                PrintAuthoringSourceKind.EXTERNAL_AGENT,
                request.sourceTool(),
                request.baselineDraftId(),
                request.baselineRevision(),
                request.baselineHash(),
                null,
                null,
                request.artifactJson(),
                request.sampleKey()
        ));
    }

    @GetMapping("/candidates")
    List<PrintAuthoringCandidateView> candidates(@RequestParam(required = false) Long documentDefinitionId) {
        return authoring.listCandidates(documentDefinitionId);
    }

    @GetMapping("/candidates/{candidateId}")
    PrintAuthoringCandidateView candidate(@PathVariable Long candidateId) {
        return authoring.getCandidate(candidateId);
    }

    @PostMapping("/candidates/{candidateId}/preview")
    ResponseEntity<byte[]> previewCandidate(@PathVariable Long candidateId,
                                            @RequestParam(required = false) String sampleKey) {
        byte[] pdf = authoring.previewCandidatePdf(candidateId, sampleKey);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline()
                        .filename("candidate-preview.pdf", StandardCharsets.UTF_8).build().toString())
                .contentType(MediaType.APPLICATION_PDF)
                .contentLength(pdf.length)
                .body(pdf);
    }

    @PostMapping("/candidates/{candidateId}/apply")
    PrintApplyCandidateResult apply(@PathVariable Long candidateId,
                                    @Valid @RequestBody PrintApplyCandidateRequest request) {
        return authoring.applyCandidate(candidateId, new PrintApplyCandidateCommand(
                request.mode(),
                request.targetDraftId(),
                request.expectedRevision(),
                request.expectedBaselineHash(),
                request.templateCode(),
                request.templateName(),
                request.mediaProfileId(),
                request.idempotencyKey()
        ));
    }

    private ResponseEntity<byte[]> jsonDownload(String fileName, byte[] bytes) {
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(fileName, StandardCharsets.UTF_8).build().toString())
                .contentType(MediaType.APPLICATION_JSON)
                .contentLength(bytes.length)
                .body(bytes);
    }

    public record PrintSnapshotRequest(
            @NotNull Long documentDefinitionId,
            @NotNull Long mediaProfileId,
            @NotBlank @Size(max = 80) String layoutSchema,
            @NotBlank @Size(max = 200000) String configJson,
            @Size(max = 60) String sampleKey,
            Map<String, Object> customSample
    ) {}

    public record PrintArtifactPreflightRequest(
            @NotNull Long documentDefinitionId,
            Long mediaProfileId,
            @Size(max = 100) String sourceTool,
            Long baselineDraftId,
            Long baselineRevision,
            @Size(max = 64) String baselineHash,
            @NotBlank @Size(max = 300000) String artifactJson,
            @Size(max = 60) String sampleKey
    ) {}

    public record PrintApplyCandidateRequest(
            @NotNull PrintApplyCandidateMode mode,
            Long targetDraftId,
            Long expectedRevision,
            @Size(max = 64) String expectedBaselineHash,
            @Size(max = 100) String templateCode,
            @Size(max = 200) String templateName,
            Long mediaProfileId,
            @Size(max = 128) String idempotencyKey
    ) {}
}
