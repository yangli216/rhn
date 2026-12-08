package com.rhn.platform.printing.domain;

import com.rhn.shared.api.StaleRevisionException;
import com.rhn.shared.id.GlobalIds;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Lob;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

import java.time.Instant;

@Entity
@Table(name = "RHN_META_PRINT_CAND")
public class PrintAuthoringCandidate {
    @Id @Column(name = "ID_PRINT_CAND") private Long id;
    @Version @Column(name = "REVISION", nullable = false) private long revision;
    @Column(name = "ID_TNT", nullable = false) private Long tenantId;
    @Column(name = "ID_PRINT_DOC_DEF", nullable = false) private Long documentDefinitionId;
    @Column(name = "ID_PRINT_MEDIA", nullable = false) private Long mediaProfileId;
    @Column(name = "ID_DRAFT_BASE") private Long baselineDraftId;
    @Column(name = "ID_DRAFT_APPL") private Long appliedDraftId;
    @Column(name = "CD_TASK", nullable = false) private String taskCode;
    @Column(name = "CD_DOC_TYPE", nullable = false) private String documentType;
    @Column(name = "CD_SRC_KIND", nullable = false) private String sourceKind;
    @Column(name = "NA_SRC_TOOL") private String sourceTool;
    @Column(name = "CD_ARTF_VER", nullable = false) private String artifactVersion;
    @Column(name = "ID_ARTF", nullable = false) private String artifactId;
    @Column(name = "CD_CNTRCT_HASH", nullable = false) private String contractHash;
    @Column(name = "CD_CFG_HASH", nullable = false) private String configHash;
    @Column(name = "QTY_BASE_REV") private Long baselineRevision;
    @Column(name = "CD_BASE_HASH") private String baselineHash;
    @Column(name = "CD_IDEMP_KEY") private String idempotencyKey;
    @Column(name = "ID_AI_RUN") private String aiRunId;
    @Column(name = "CD_PROMPT_VER") private String promptVersion;
    @Column(name = "NA_TMPL_SUGG", nullable = false) private String suggestedTemplateName;
    @Column(name = "CD_TMPL_SUGG") private String suggestedTemplateCode;
    @Column(name = "JSON_LAYOUT_SCHEMA", nullable = false) private String layoutSchema;
    @Lob @Column(name = "JSON_ARTF", nullable = false) private String artifactJson;
    @Lob @Column(name = "JSON_VLDN_RPT", nullable = false) private String validationReportJson;
    @Column(name = "SD_STATUS", nullable = false) private String candidateStatus;
    @Column(name = "DT_CREATED", nullable = false) private Instant createdAt;
    @Column(name = "ID_USER_CREATED", nullable = false) private Long createdBy;
    @Column(name = "DT_UPDATED", nullable = false) private Instant updatedAt;
    @Column(name = "ID_USER_UPDATED", nullable = false) private Long updatedBy;

    protected PrintAuthoringCandidate() {}

    public PrintAuthoringCandidate(Long tenantId, Long documentDefinitionId, Long mediaProfileId,
                                   Long baselineDraftId, String taskCode, String documentType,
                                   String sourceKind, String sourceTool, String artifactVersion,
                                   String artifactId, String contractHash, String configHash,
                                   Long baselineRevision, String baselineHash, String aiRunId,
                                   String promptVersion, String suggestedTemplateName,
                                   String suggestedTemplateCode, String layoutSchema, String artifactJson,
                                   String validationReportJson, String candidateStatus, Long actorId) {
        this.id = GlobalIds.next();
        this.tenantId = tenantId;
        this.documentDefinitionId = documentDefinitionId;
        this.mediaProfileId = mediaProfileId;
        this.baselineDraftId = baselineDraftId;
        this.taskCode = taskCode;
        this.documentType = documentType;
        this.sourceKind = sourceKind;
        this.sourceTool = sourceTool;
        this.artifactVersion = artifactVersion;
        this.artifactId = artifactId;
        this.contractHash = contractHash;
        this.configHash = configHash;
        this.baselineRevision = baselineRevision;
        this.baselineHash = baselineHash;
        this.aiRunId = aiRunId;
        this.promptVersion = promptVersion;
        this.suggestedTemplateName = suggestedTemplateName;
        this.suggestedTemplateCode = suggestedTemplateCode;
        this.layoutSchema = layoutSchema;
        this.artifactJson = artifactJson;
        this.validationReportJson = validationReportJson;
        this.candidateStatus = candidateStatus;
        this.createdAt = Instant.now();
        this.createdBy = actorId;
        this.updatedAt = this.createdAt;
        this.updatedBy = actorId;
    }

    public void markApplied(Long draftId, String idempotencyKey, long expectedRevision, Long actorId) {
        if (this.revision != expectedRevision) {
            throw new StaleRevisionException(this.revision, "制作候选状态已变化，请刷新后重试");
        }
        this.appliedDraftId = draftId;
        this.idempotencyKey = idempotencyKey;
        this.candidateStatus = "APPLIED";
        this.updatedAt = Instant.now();
        this.updatedBy = actorId;
    }

    public void markConflict(Long actorId) {
        this.candidateStatus = "CONFLICT";
        this.updatedAt = Instant.now();
        this.updatedBy = actorId;
    }

    public Long id() { return id; }
    public long revision() { return revision; }
    public Long tenantId() { return tenantId; }
    public Long documentDefinitionId() { return documentDefinitionId; }
    public Long mediaProfileId() { return mediaProfileId; }
    public Long baselineDraftId() { return baselineDraftId; }
    public Long appliedDraftId() { return appliedDraftId; }
    public String taskCode() { return taskCode; }
    public String documentType() { return documentType; }
    public String sourceKind() { return sourceKind; }
    public String sourceTool() { return sourceTool; }
    public String artifactVersion() { return artifactVersion; }
    public String artifactId() { return artifactId; }
    public String contractHash() { return contractHash; }
    public String configHash() { return configHash; }
    public Long baselineRevision() { return baselineRevision; }
    public String baselineHash() { return baselineHash; }
    public String idempotencyKey() { return idempotencyKey; }
    public String aiRunId() { return aiRunId; }
    public String promptVersion() { return promptVersion; }
    public String suggestedTemplateName() { return suggestedTemplateName; }
    public String suggestedTemplateCode() { return suggestedTemplateCode; }
    public String layoutSchema() { return layoutSchema; }
    public String artifactJson() { return artifactJson; }
    public String validationReportJson() { return validationReportJson; }
    public String candidateStatus() { return candidateStatus; }
    public Instant createdAt() { return createdAt; }
    public Instant updatedAt() { return updatedAt; }
}
