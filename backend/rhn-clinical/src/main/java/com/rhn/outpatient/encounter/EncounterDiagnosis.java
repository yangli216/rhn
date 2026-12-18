package com.rhn.outpatient.encounter;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

import java.time.Instant;

@Entity
@Table(name = "RHN_VIS_ENC_DIAG")
class EncounterDiagnosis {
    enum DiagnosisType { PRIMARY, SECONDARY }

    @Id
    @Column(name = "ID_ENC_DIAG") private Long id;
    @Version
    @Column(name = "REVISION") private long revision;
    @Column(name = "ID_TNT", nullable = false)
    private Long tenantId;
    @Column(name = "ID_PAT", nullable = false)
    private Long residentId;
    @Column(name = "ID_ORG", nullable = false)
    private Long organizationId;
    @Column(name = "ID_DEPT", nullable = false)
    private Long departmentId;
    @Column(name = "ID_ENC", nullable = false)
    private Long encounterId;
    @Column(name = "ID_CONCEPT")
    private Long conceptId;
    @Column(name = "SD_DIAG_STAGE", nullable = false)
    private String diagnosisStage;
    @Column(name = "CD_ENC_DIAG", nullable = false)
    private String code;
    @Column(name = "NA_DISPLAY", nullable = false)
    private String display;
    @Column(name = "CD_CODE_SYS_SNAP")
    private String codeSystemCodeSnapshot;
    @Column(name = "CODE_SYSTEM_VERSION_SNAP")
    private String codeSystemVersionSnapshot;
    @Column(name = "SD_DIAG_DOMAIN")
    private String diagnosisDomain;
    @Column(name = "ID_DIAG_GRP")
    private String diagnosisGroupId;
    @Column(name = "SN_SORT", nullable = false)
    private int sortOrder;
    @Column(name = "JSON_MGMT_SNAP")
    private String managementSnapshotJson;
    @Enumerated(EnumType.STRING)
    @Column(name = "SD_DIAG_TYPE", nullable = false)
    private DiagnosisType diagnosisType;
    @Column(name = "DT_RECDD", nullable = false)
    private Instant recordedAt;
    @Column(name = "CD_BIZ_VER_NO", nullable = false)
    private int businessVersionNo;
    @Column(name = "SD_VRFCTN_STATUS", nullable = false)
    private String verificationStatus;
    @Column(name = "SD_DIAG_STATUS", nullable = false)
    private String diagnosisStatus;
    @Column(name = "DES_CLIN_NOTE")
    private String clinicalNote;
    @Column(name = "SD_ADMIT_COND")
    private String admissionCondition;
    @Column(name = "SD_TREAT_OUTCOME")
    private String treatmentOutcome;
    @Column(name = "DT_UPDATED")
    private Instant updatedAt;
    @Column(name = "ID_USER_UPDATED")
    private Long updatedBy;

    protected EncounterDiagnosis() {
    }

    EncounterDiagnosis(Long tenantId, Long residentId, Long organizationId, Long departmentId,
                       Long encounterId, String diagnosisStage, Long conceptId,
                       String codeSystemCode, String codeSystemVersion, String diagnosisDomain,
                       String diagnosisGroupId, String code, String display, DiagnosisType diagnosisType,
                       String verificationStatus, String managementSnapshotJson, int sortOrder, Long updatedBy) {
        this(tenantId, residentId, organizationId, departmentId, encounterId, diagnosisStage, conceptId,
                codeSystemCode, codeSystemVersion, diagnosisDomain, diagnosisGroupId, code, display,
                diagnosisType, verificationStatus, managementSnapshotJson, sortOrder, null, null, null, updatedBy);
    }

    EncounterDiagnosis(Long tenantId, Long residentId, Long organizationId, Long departmentId,
                       Long encounterId, String diagnosisStage, Long conceptId,
                       String codeSystemCode, String codeSystemVersion, String diagnosisDomain,
                       String diagnosisGroupId, String code, String display, DiagnosisType diagnosisType,
                       String verificationStatus, String managementSnapshotJson, int sortOrder,
                       String clinicalNote, String admissionCondition, String treatmentOutcome, Long updatedBy) {
        requireOwnership(tenantId, residentId, organizationId, departmentId, encounterId);
        this.id = com.rhn.shared.id.GlobalIds.next();
        this.tenantId = tenantId;
        this.residentId = residentId;
        this.organizationId = organizationId;
        this.departmentId = departmentId;
        this.encounterId = encounterId;
        this.diagnosisStage = diagnosisStage;
        this.conceptId = conceptId;
        this.codeSystemCodeSnapshot = codeSystemCode;
        this.codeSystemVersionSnapshot = codeSystemVersion;
        this.diagnosisDomain = diagnosisDomain;
        this.diagnosisGroupId = diagnosisGroupId;
        this.sortOrder = sortOrder;
        this.code = code;
        this.display = display;
        this.managementSnapshotJson = managementSnapshotJson;
        this.diagnosisType = diagnosisType;
        this.recordedAt = Instant.now();
        this.businessVersionNo = 1;
        this.verificationStatus = verificationStatus;
        this.diagnosisStatus = "ACTIVE";
        this.clinicalNote = clinicalNote;
        this.admissionCondition = admissionCondition;
        this.treatmentOutcome = treatmentOutcome;
        this.updatedAt = recordedAt;
        this.updatedBy = updatedBy;
    }

    static void requireOwnership(Long tenantId, Long residentId, Long organizationId, Long departmentId,
                                 Long encounterId) {
        if (tenantId == null || tenantId <= 0 || residentId == null || residentId <= 0
                || organizationId == null || organizationId <= 0 || departmentId == null || departmentId <= 0
                || encounterId == null || encounterId <= 0) {
            throw new com.rhn.shared.api.BusinessException("DIAGNOSIS_OWNERSHIP_UNCONFIRMED",
                    "诊断关联就诊的患者、机构或科室信息不完整，请核实后重试", org.springframework.http.HttpStatus.CONFLICT);
        }
    }

    void revise(String display, DiagnosisType type, Long actor) {
        revise(display, type, "CONFIRMED", actor);
    }

    void revise(String display, DiagnosisType type, String verificationStatus, Long actor) {
        revise(conceptId, codeSystemCodeSnapshot, codeSystemVersionSnapshot, diagnosisDomain, diagnosisGroupId,
                display, type, verificationStatus, managementSnapshotJson, actor);
    }

    void revise(Long conceptId, String codeSystemCode, String codeSystemVersion, String diagnosisDomain,
                String diagnosisGroupId, String display, DiagnosisType type, String verificationStatus,
                String managementSnapshotJson, Long actor) {
        revise(conceptId, codeSystemCode, codeSystemVersion, diagnosisDomain, diagnosisGroupId, display,
                type, verificationStatus, managementSnapshotJson, sortOrder, actor);
    }

    void revise(Long conceptId, String codeSystemCode, String codeSystemVersion, String diagnosisDomain,
                String diagnosisGroupId, String display, DiagnosisType type, String verificationStatus,
                String managementSnapshotJson, int sortOrder, Long actor) {
        revise(conceptId, codeSystemCode, codeSystemVersion, diagnosisDomain, diagnosisGroupId, display,
                type, verificationStatus, managementSnapshotJson, sortOrder, clinicalNote, admissionCondition,
                treatmentOutcome, actor);
    }

    void revise(Long conceptId, String codeSystemCode, String codeSystemVersion, String diagnosisDomain,
                String diagnosisGroupId, String display, DiagnosisType type, String verificationStatus,
                String managementSnapshotJson, int sortOrder, String clinicalNote, String admissionCondition,
                String treatmentOutcome, Long actor) {
        this.conceptId = conceptId;
        this.codeSystemCodeSnapshot = codeSystemCode;
        this.codeSystemVersionSnapshot = codeSystemVersion;
        this.diagnosisDomain = diagnosisDomain;
        this.diagnosisGroupId = diagnosisGroupId;
        this.sortOrder = sortOrder;
        this.display = display;
        this.diagnosisType = type;
        this.verificationStatus = verificationStatus;
        this.managementSnapshotJson = managementSnapshotJson;
        this.clinicalNote = clinicalNote;
        this.admissionCondition = admissionCondition;
        this.treatmentOutcome = treatmentOutcome;
        this.diagnosisStatus = "ACTIVE";
        this.businessVersionNo++;
        this.updatedAt = Instant.now();
        this.updatedBy = actor;
    }

    void exclude(Long actor) {
        this.diagnosisStatus = "EXCLUDED";
        this.businessVersionNo++;
        this.updatedAt = Instant.now();
        this.updatedBy = actor;
    }

    Long id() { return id; }
    Long tenantId() { return tenantId; }
    Long residentId() { return residentId; }
    Long organizationId() { return organizationId; }
    Long departmentId() { return departmentId; }
    Long encounterId() { return encounterId; }
    Long conceptId() { return conceptId; }
    String diagnosisStage() { return diagnosisStage; }
    String code() { return code; }
    String display() { return display; }
    String codeSystemCodeSnapshot() { return codeSystemCodeSnapshot; }
    String codeSystemVersionSnapshot() { return codeSystemVersionSnapshot; }
    String diagnosisDomain() { return diagnosisDomain; }
    String diagnosisGroupId() { return diagnosisGroupId; }
    int sortOrder() { return sortOrder; }
    String managementSnapshotJson() { return managementSnapshotJson; }
    String terminologyKey() { return DiagnosisTerminology.identityKey(conceptId, codeSystemCodeSnapshot, diagnosisDomain, code); }
    DiagnosisType diagnosisType() { return diagnosisType; }
    int businessVersionNo() { return businessVersionNo; }
    String verificationStatus() { return verificationStatus; }
    String diagnosisStatus() { return diagnosisStatus; }
    String clinicalNote() { return clinicalNote; }
    String admissionCondition() { return admissionCondition; }
    String treatmentOutcome() { return treatmentOutcome; }
    Instant recordedAt() { return recordedAt; }
    Instant updatedAt() { return updatedAt; }
    Long updatedBy() { return updatedBy; }
}
