package com.rhn.ai.api;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/** Outpatient clinical scores: prefilled by RHN, scored by the knowledge base, confirmed by the doctor. */
public final class ClinicalScoreContracts {
    private ClinicalScoreContracts() {}

    public record ClinicalScoreCode(@Size(max=64) @Schema(nullable=true) String code, @Size(max=200) @Schema(nullable=true) String name) {}

    public record ClinicalScoreSections(@Size(max=4000) @Schema(nullable=true) String chiefComplaint,
            @Size(max=4000) @Schema(nullable=true) String presentIllness,
            @Size(max=4000) @Schema(nullable=true) String medicalHistory,
            @Size(max=4000) @Schema(nullable=true) String physicalExam) {}

    public record ClinicalScoreVitals(@Schema(nullable=true) Integer systolic, @Schema(nullable=true) Integer diastolic,
            @Schema(nullable=true) Integer heartRate, @Schema(nullable=true) Integer respiratoryRate,
            @Schema(nullable=true) Double temperature) {}

    public record ClinicalScoreAssessRequest(@Size(max=30) List<@Valid @NotNull ClinicalScoreCode> diagnoses,
            @Valid @Schema(nullable=true) ClinicalScoreSections sections,
            @Valid @Schema(nullable=true) ClinicalScoreVitals vitals,
            @Size(max=100) List<@Valid @NotNull ClinicalScoreCode> currentMedications) {}

    @Schema(description="条目来源：DEMOGRAPHICS/VITALS/STRUCTURED_DIAGNOSIS/MEDICATION/RECORD_TEXT/DOCTOR")
    public record ClinicalScoreSource(String type, String detail, @Schema(nullable=true) Instant occurredAt) {}

    @Schema(description="value 为 true/false/数值；null 表示待确认")
    public record ClinicalScoreItem(String key, String label, int points,
            @Schema(nullable=true, oneOf={Boolean.class, Double.class}) Object value,
            @Schema(nullable=true) ClinicalScoreSource source, boolean pending, boolean modifiable) {}

    @Schema(description="status：COMPLETE/PENDING/UNAVAILABLE/SPECIAL_POPULATION；未完整时 conclusion 与 recordLine 为空")
    public record ClinicalScoreCard(String calculator, String title, String status, @Schema(nullable=true) Integer score,
            int pendingCount, @Schema(nullable=true) String riskLevel, @Schema(nullable=true) String conclusion,
            List<String> notes, List<ClinicalScoreItem> items, boolean anticoagulated, boolean autoExpand,
            @Schema(nullable=true) String recordLine) {}

    public record ClinicalScoreAssessResult(@Schema(nullable=true) Long runId, List<ClinicalScoreCard> scores) {}

    public record ClinicalScoreCalculateRequest(@NotBlank @Size(max=32) String calculator,
            @NotNull @Size(max=20) @Schema(description="条目键到 true/false/数值/null 的映射")
            Map<@NotBlank String, Object> items,
            @Schema(nullable=true, description="仅 CHA2DS2-VA/HAS-BLED 使用：当前或近 90 天口服抗凝") Boolean anticoagulated) {}

    public record ClinicalScoreFeedbackRequest(@NotBlank @Size(max=100) String commandId,
            @NotBlank @Size(max=32) String calculator,
            @NotNull @Size(max=20) Map<@NotBlank String, Object> finalItems,
            @Size(max=20) List<@NotBlank String> modifiedItems,
            @Schema(nullable=true) Integer finalScore,
            boolean writtenToRecord,
            @Schema(nullable=true, allowableValues={"PATIENT_REFUSED","CONTRAINDICATED","SPECIALIST_REFERRAL","OTHER"}) String noAnticoagulationReason,
            @Size(max=500) @Schema(nullable=true) String reasonNote) {}

    public record ClinicalScoreFeedback(Long id, Long runId, Long encounterId, String calculator,
            Map<String, Object> finalItems, List<String> modifiedItems, @Schema(nullable=true) Integer finalScore,
            boolean writtenToRecord, @Schema(nullable=true) String noAnticoagulationReason,
            @Schema(nullable=true) String reasonNote, String actor, @Schema(nullable=true) Long practitionerId, Instant time) {}
}
