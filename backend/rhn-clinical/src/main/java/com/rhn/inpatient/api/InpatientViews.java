package com.rhn.inpatient.api;

import com.rhn.platform.dictionary.api.DictionaryBinding;
import io.swagger.v3.oas.annotations.media.Schema;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public final class InpatientViews {
    private InpatientViews() {
    }

    public record BootstrapView(List<BedView> beds, List<EpisodeView> episodes) {
        public BootstrapView {
            beds = List.copyOf(beds);
            episodes = List.copyOf(episodes);
        }
    }

    public record AdmissionOptionsView(
            List<AdmissionDepartmentOptionView> clinicalDepartments,
            List<AdmissionWardOptionView> wards,
            List<AdmissionPractitionerOptionView> attendingDoctors) {
        public AdmissionOptionsView {
            clinicalDepartments = List.copyOf(clinicalDepartments);
            wards = List.copyOf(wards);
            attendingDoctors = attendingDoctors == null ? List.of() : List.copyOf(attendingDoctors);
        }
    }

    public record AdmissionPractitionerOptionView(
            Long id, String code, String name, List<Long> departmentIds) {
        public AdmissionPractitionerOptionView {
            departmentIds = departmentIds == null ? List.of() : List.copyOf(departmentIds);
        }
    }

    public record AdmissionDepartmentOptionView(
            Long id, String code, String name, List<Long> wardIds) {
        public AdmissionDepartmentOptionView {
            wardIds = wardIds == null ? List.of() : List.copyOf(wardIds);
        }
    }

    public record AdmissionWardOptionView(
            Long id, String code, String name,
            Long nursingDepartmentId, @Schema(nullable = true) String nursingDepartmentName,
            List<Long> clinicalDepartmentIds, int sortOrder) {
        public AdmissionWardOptionView {
            clinicalDepartmentIds = clinicalDepartmentIds == null ? List.of() : List.copyOf(clinicalDepartmentIds);
        }
    }

    public record EncounterLocationHistoryView(
            Long id, Long locationId,
            @Schema(nullable = true) Long wardId, @Schema(nullable = true) String wardName,
            @Schema(nullable = true) Long roomId, @Schema(nullable = true) String roomName,
            @Schema(nullable = true) String bedCode, @Schema(nullable = true) String bedNo,
            String status, Instant startAt, @Schema(nullable = true) Instant endAt,
            @Schema(nullable = true) String changeReason) {
    }

    public record WardBoardView(
            Instant generatedAt, Instant from, Instant to,
            WardMetricsView metrics, List<WardPatientView> patients) {
        public WardBoardView {
            patients = List.copyOf(patients);
        }
    }

    public record WardMetricsView(
            int patientCount, int specialCareCount, int pendingVerificationCount,
            int pendingTaskCount, int overdueTaskCount, int awaitingReceiptPatientCount,
            int awaitingReceiptBatchCount, int exceptionPatientCount) {
    }

    public record WardPatientView(
            Long episodeId, Long encounterId, Long residentId, String residentName,
            String episodeNo, String bedNo, String wardName,
            @DictionaryBinding("VIS_INPATIENT_NURSING_LEVEL") String nursingLevelCode,
            Instant admittedAt, int pendingVerificationCount,
            int pendingTaskCount, int overdueTaskCount,
            int medicationTaskCount, int serviceTaskCount, int nursingTaskCount,
            int pendingDispatchCount, int awaitingReceiptCount, int deliveryDiscrepancyCount,
            String attentionLevel, String handoverSummary) {
    }

    public record BedView(
            Long id, long revision, Long organizationId, Long departmentId, String departmentName,
            Long wardId, String wardName, Long roomId, String roomName,
            @DictionaryBinding("VIS_INPATIENT_ROOM_TYPE") @Schema(nullable = true) String roomType,
            @DictionaryBinding("VIS_INPATIENT_GENDER_RESTRICTION") @Schema(nullable = true) String roomGenderRestriction,
            String code, String bedNo,
            @DictionaryBinding("VIS_INPATIENT_BED_TYPE") String bedType,
            @DictionaryBinding("VIS_INPATIENT_GENDER_RESTRICTION") String genderRestriction,
            @DictionaryBinding("VIS_INPATIENT_BED_OPERATIONAL_STATUS") String operationalStatus,
            @DictionaryBinding("BED_DISPLAY_STATUS") String displayStatus,
            @DictionaryBinding("VIS_NURSING_GROUP") @Schema(nullable = true) String nursingGroupCode,
            @Schema(nullable = true) Long responsibleNurseId,
            @Schema(nullable = true) String responsibleNurseName,
            @Schema(nullable = true) Long chargeCatalogItemId,
            @Schema(nullable = true) String chargeCatalogItemName,
            @Schema(nullable = true) BigDecimal chargeUnitPrice,
            @Schema(nullable = true) String chargeCurrencyCode,
            Long episodeId, Long residentId, String residentName,
            @DictionaryBinding("RESIDENT_GENDER") @Schema(nullable = true) String occupantGender,
            @Schema(nullable = true) LocalDate occupantBirthDate,
            Instant occupiedAt) {
    }

    public record EpisodeView(
            Long id, long revision, String episodeNo,
            @DictionaryBinding("VIS_INPATIENT_EPISODE_STATUS") String status,
            Long residentId, String residentName, String healthRecordNo,
            @DictionaryBinding("RESIDENT_GENDER") String gender,
            LocalDate birthDate,
            Long organizationId, Long departmentId, String departmentName,
            Long admissionDepartmentId, String admissionDepartmentName,
            Long encounterId, String encounterNo,
            Long wardId, String wardName, Long roomId, String roomName, Long bedId, String bedNo,
            @DictionaryBinding("VIS_INPATIENT_ADMISSION_TYPE") String admissionTypeCode,
            @DictionaryBinding("VIS_INPATIENT_ADMISSION_SOURCE") String admissionSourceCode, String admissionReason,
            @DictionaryBinding("VIS_INPATIENT_ADMISSION_METHOD") String admissionMethodCode,
            // 取值为系统枚举 VIS_INPATIENT_CONDITION；属性名与随访候选的诊断编码 conditionCode 同名，
            // 绑定后架构门禁会把后者误判为字典字段，故不带出 Text，前端经系统枚举接口取名称。
            String conditionCode,
            @DictionaryBinding("VIS_INPATIENT_PAYMENT_METHOD") String paymentMethodCode,
            String referralOrganizationName, String emergencyContactName,
            @DictionaryBinding("PI_RELATED_PERSON_RELATIONSHIP") String emergencyContactRelationship,
            String emergencyContactPhone, String admissionNote,
            @DictionaryBinding("VIS_INPATIENT_NURSING_LEVEL") String nursingLevelCode,
            @DictionaryBinding("VIS_INPATIENT_DIET") String dietCode,
            Long primaryPractitionerId,
            @Schema(nullable = true) String primaryPractitionerName,
            Instant admittedAt, Instant dischargedAt,
            @DictionaryBinding("VIS_INPATIENT_DISCHARGE_DISPOSITION") String dischargeDispositionCode, String dischargeNote,
            InsuranceRegistrationView insuranceRegistration) {
    }

    /**
     * 医保住院登记（2401）结果。status：NOT_REQUIRED（无需办理）、REGISTERED、FAILED；
     * 其余字段仅在对应状态下有值。
     */
    public record InsuranceRegistrationView(
            String status, String insuranceVisitNo, Instant registeredAt, String message) {
        public static InsuranceRegistrationView notRequired() {
            return new InsuranceRegistrationView("NOT_REQUIRED", null, null, null);
        }
    }

    public record DischargeReadinessView(
            Long episodeId, Long encounterId, String episodeStatus, boolean dischargeCompleted,
            boolean ready, Instant checkedAt, int openLongTermOrderCount,
            int incompleteTemporaryOrderCount, int pendingTaskCount,
            List<RequiredDocumentView> requiredDocuments, List<DischargeDiagnosisView> dischargeDiagnoses,
            List<DischargeIssueView> blockers) {
        public DischargeReadinessView {
            requiredDocuments = List.copyOf(requiredDocuments);
            dischargeDiagnoses = List.copyOf(dischargeDiagnoses);
            blockers = List.copyOf(blockers);
        }
    }

    public record RequiredDocumentView(
            String documentType, String title, Long documentId, Integer currentVersion,
            String status, boolean satisfied, boolean blocking) {
        public RequiredDocumentView(String documentType, String title, Long documentId, Integer currentVersion,
                                    String status, boolean satisfied) {
            this(documentType, title, documentId, currentVersion, status, satisfied, true);
        }
    }

    public record DischargeDiagnosisView(
            Long id, String diagnosisStage, String code, String display, String diagnosisType,
            String verificationStatus, String diagnosisStatus,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) Long conceptId,
            @DictionaryBinding("BD_DIAGNOSIS_DOMAIN")
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) String diagnosisDomain,
            int sortOrder,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) String clinicalNote,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) String admissionCondition,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) String treatmentOutcome,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) Instant recordedAt,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) String recordedByName) {
        public DischargeDiagnosisView(
                Long id, String diagnosisStage, String code, String display, String diagnosisType,
                String verificationStatus, String diagnosisStatus, Long conceptId, String diagnosisDomain) {
            this(id, diagnosisStage, code, display, diagnosisType, verificationStatus, diagnosisStatus,
                    conceptId, diagnosisDomain, 0, null, null, null, null, null);
        }
    }

    public record DischargeDiagnosisListView(
            Long episodeId, Long encounterId, List<DischargeDiagnosisView> diagnoses) {
        public DischargeDiagnosisListView {
            diagnoses = List.copyOf(diagnoses);
        }
    }

    public record AdmissionDiagnosisView(
            Long id, String diagnosisStage, String code, String display, String diagnosisType,
            String verificationStatus, String diagnosisStatus,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) Long conceptId,
            @DictionaryBinding("BD_DIAGNOSIS_DOMAIN")
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) String diagnosisDomain,
            int sortOrder,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) String clinicalNote,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) String admissionCondition,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) String treatmentOutcome,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) Instant recordedAt,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true) String recordedByName) {
        public AdmissionDiagnosisView(
                Long id, String diagnosisStage, String code, String display, String diagnosisType,
                String verificationStatus, String diagnosisStatus, Long conceptId, String diagnosisDomain) {
            this(id, diagnosisStage, code, display, diagnosisType, verificationStatus, diagnosisStatus,
                    conceptId, diagnosisDomain, 0, null, null, null, null, null);
        }
    }

    public record AdmissionDiagnosisListView(
            Long episodeId, Long encounterId, List<AdmissionDiagnosisView> diagnoses) {
        public AdmissionDiagnosisListView {
            diagnoses = List.copyOf(diagnoses);
        }
    }

    public record RevisedDiagnosisListView(
            Long episodeId, Long encounterId, List<AdmissionDiagnosisView> diagnoses) {
        public RevisedDiagnosisListView {
            diagnoses = List.copyOf(diagnoses);
        }
    }

    public record DischargeIssueView(
            String code, String message, String objectType, int count, List<Long> objectIds) {
        public DischargeIssueView {
            objectIds = List.copyOf(objectIds);
        }
    }

    public record StationSummaryListView(
            Instant generatedAt, List<StationPatientSummaryView> patients) {
        public StationSummaryListView {
            patients = patients == null ? List.of() : List.copyOf(patients);
        }
    }

    public record StationPatientSummaryView(
            Long episodeId,
            Long encounterId,
            Long residentId,
            @Schema(nullable = true) String residentPhone,
            @Schema(nullable = true) Long responsibleNurseId,
            @Schema(nullable = true) String responsibleNurseName,
            @Schema(nullable = true) String primaryDiagnosisCode,
            @Schema(nullable = true) String primaryDiagnosisDisplay,
            String allergyStatus,
            List<String> allergySubstances,
            @Schema(nullable = true) String fallRiskLevel,
            @Schema(nullable = true) String pressureInjuryRiskLevel,
            List<String> riskFlags,
            BigDecimal depositAmount,
            BigDecimal totalChargeAmount,
            BigDecimal balanceAmount,
            boolean arrears,
            @Schema(nullable = true) BigDecimal latestWeightKg,
            int draftOrderCount,
            int pendingVerificationOrderCount,
            int pendingTaskCount,
            int overdueTaskCount) {
        public StationPatientSummaryView {
            allergySubstances = allergySubstances == null ? List.of() : List.copyOf(allergySubstances);
            riskFlags = riskFlags == null ? List.of() : List.copyOf(riskFlags);
        }
    }
}
