package com.rhn.healthcore.api;

import java.util.List;

/** Public read contract for encounter-scoped structured diagnosis facts shared by all care settings. */
public interface EncounterDiagnosisDirectory {
    List<DiagnosisSnapshot> findActiveDiagnoses(Long tenantId, Long encounterId, String diagnosisStage);

    default java.util.Map<Long, List<DiagnosisSnapshot>> findActiveDiagnosesByEncounters(
            Long tenantId, java.util.Collection<Long> encounterIds, String diagnosisStage) {
        java.util.Map<Long, List<DiagnosisSnapshot>> result = new java.util.LinkedHashMap<>();
        if (encounterIds == null) return result;
        for (Long encounterId : encounterIds) {
            if (encounterId != null && !result.containsKey(encounterId)) {
                result.put(encounterId, findActiveDiagnoses(tenantId, encounterId, diagnosisStage));
            }
        }
        return result;
    }

    default List<DiagnosisSnapshot> findActivePrimaryDiagnoses(
            Long tenantId, Long encounterId, String diagnosisStage) {
        return findActiveDiagnoses(tenantId, encounterId, diagnosisStage).stream()
                .filter(value -> "PRIMARY".equals(value.diagnosisType()))
                .toList();
    }

    List<DiagnosisSnapshot> replaceActiveDiagnoses(ReplaceDiagnosesCommand command);

    record ReplaceDiagnosesCommand(
            Long tenantId, Long encounterId, String diagnosisStage, List<DiagnosisInput> diagnoses,
            Long practitionerId, Long userId, String changeReason) {
        public ReplaceDiagnosesCommand {
            diagnoses = List.copyOf(diagnoses);
        }
    }

    record DiagnosisInput(String code, String display, String diagnosisType, String verificationStatus,
                          @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL) Long conceptId,
                          @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL) String diagnosisDomain,
                          @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL) String clinicalNote,
                          @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL) String admissionCondition,
                          @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL) String treatmentOutcome) {
        public DiagnosisInput(String code, String display, String diagnosisType, String verificationStatus,
                              Long conceptId, String diagnosisDomain) {
            this(code, display, diagnosisType, verificationStatus, conceptId, diagnosisDomain, null, null, null);
        }
        public DiagnosisInput(String code, String display, String diagnosisType, String verificationStatus) {
            this(code, display, diagnosisType, verificationStatus, null, null, null, null, null);
        }
        public DiagnosisInput(String code, String display, String diagnosisType) {
            this(code, display, diagnosisType, "CONFIRMED");
        }
    }

    record DiagnosisSnapshot(
            Long id, Long encounterId, String diagnosisStage, String code, String display, String diagnosisType,
            String verificationStatus, String diagnosisStatus, Long conceptId, String diagnosisDomain,
            int sortOrder, String clinicalNote, String admissionCondition, String treatmentOutcome,
            java.time.Instant recordedAt, Long updatedBy) {
        public DiagnosisSnapshot(Long id, Long encounterId, String diagnosisStage, String code, String display,
                                 String diagnosisType, String verificationStatus, String diagnosisStatus,
                                 Long conceptId, String diagnosisDomain) {
            this(id, encounterId, diagnosisStage, code, display, diagnosisType, verificationStatus, diagnosisStatus,
                    conceptId, diagnosisDomain, 0, null, null, null, null, null);
        }
        public DiagnosisSnapshot(Long id, Long encounterId, String diagnosisStage, String code, String display,
                                 String diagnosisType, String verificationStatus, String diagnosisStatus) {
            this(id, encounterId, diagnosisStage, code, display, diagnosisType, verificationStatus, diagnosisStatus,
                    null, null, 0, null, null, null, null, null);
        }
    }
}
