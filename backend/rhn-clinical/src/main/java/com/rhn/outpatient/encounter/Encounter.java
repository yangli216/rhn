package com.rhn.outpatient.encounter;

import com.rhn.shared.api.BusinessException;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import org.springframework.http.HttpStatus;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

@Entity
@Table(name = "RHN_VIS_ENC")
class Encounter {
    @Id
    @Column(name = "ID_ENC") private Long id;
    @Column(name = "ID_TNT", nullable = false)
    private Long tenantId;
    @Column(name = "ID_PAT", nullable = false)
    private Long residentId;
    @Column(name = "CD_ENC_NO", nullable = false)
    private String encounterNo;
    @Column(name = "ID_ORG", nullable = false)
    private Long organizationId;
    @Column(name = "ID_DEPT", nullable = false)
    private Long departmentId;
    @Column(name = "ID_PAT_REG")
    private Long registrationId;
    @Column(name = "ID_SVC_SCHED")
    private Long scheduleId;
    @Column(name = "ID_APPT")
    private Long appointmentId;
    @Column(name = "SD_REG_SRC")
    private String registrationSource;
    @Column(name = "SD_VISIT_TYPE")
    private String visitType;
    @Column(name = "SD_ENC_CLASS", nullable = false)
    private String encounterClass;
    @Column(name = "ID_CLNCN")
    private String clinicianId;
    @Enumerated(EnumType.STRING)
    @Column(name = "SD_STATUS", nullable = false)
    private EncounterStatus status;
    @Column(name = "DES_CHIEF_CMPLNT")
    private String chiefComplaint;
    @Column(name = "SBP") private Integer systolic;
    @Column(name = "DBP") private Integer diastolic;
    @Column(name = "DT_REGD", nullable = false)
    private Instant registeredAt;
    @Column(name = "DT_STARTED")
    private Instant startedAt;
    @Column(name = "DT_CMPLD")
    private Instant completedAt;
    @Column(name = "CD_TRMN")
    private String terminationCode;
    @Column(name = "DES_TRMN_REASON")
    private String terminationReason;
    @Column(name = "DT_TRMND")
    private Instant terminatedAt;
    @Column(name = "ID_USER_TRMND")
    private Long terminatedBy;
    @Version
    @Column(name = "REVISION") private long version;

    protected Encounter() {
    }

    Encounter(Long tenantId, Long residentId, String encounterNo, Long organizationId, Long departmentId) {
        this.id = com.rhn.shared.id.GlobalIds.next();
        this.tenantId = tenantId;
        this.residentId = residentId;
        this.encounterNo = encounterNo;
        this.organizationId = organizationId;
        this.departmentId = departmentId;
        this.encounterClass = "OUTPATIENT";
        this.status = EncounterStatus.REGISTERED;
        this.registeredAt = nowMicros();
    }

    void start(String clinicianId) {
        requireStatus(EncounterStatus.REGISTERED, "只有已挂号就诊可以开始接诊");
        this.status = EncounterStatus.IN_PROGRESS;
        this.clinicianId = clinicianId;
        this.startedAt = nowMicros();
    }

    void bindRegistration(Long registrationId, Long scheduleId, Long appointmentId,
                          String registrationSource, String visitType) {
        this.registrationId = registrationId;
        this.scheduleId = scheduleId;
        this.appointmentId = appointmentId;
        this.registrationSource = registrationSource;
        this.visitType = visitType;
    }

    void recordClinicalData(String chiefComplaint, Integer systolic, Integer diastolic) {
        requireStatus(EncounterStatus.IN_PROGRESS, "只有接诊中的就诊可以记录病历");
        this.chiefComplaint = chiefComplaint;
        this.systolic = systolic;
        this.diastolic = diastolic;
    }

    void suspend() {
        requireStatus(EncounterStatus.IN_PROGRESS, "只有接诊中的就诊可以暂挂");
        this.status = EncounterStatus.SUSPENDED;
    }

    /** 医生接管他人正在接诊或暂挂的就诊；接管后就诊为接诊中，接诊医生换为接管人。 */
    void takeover(String clinicianId) {
        if (status != EncounterStatus.IN_PROGRESS && status != EncounterStatus.SUSPENDED) {
            requireStatus(EncounterStatus.IN_PROGRESS, "只有接诊中或已暂挂的就诊可以接管");
        }
        this.status = EncounterStatus.IN_PROGRESS;
        this.clinicianId = clinicianId;
    }

    void resume(String clinicianId) {
        requireStatus(EncounterStatus.SUSPENDED, "只有已暂挂的就诊可以恢复接诊");
        this.status = EncounterStatus.IN_PROGRESS;
        this.clinicianId = clinicianId;
    }

    void complete() {
        requireStatus(EncounterStatus.IN_PROGRESS, "只有接诊中的就诊可以完成");
        this.status = EncounterStatus.COMPLETED;
        // 与库内 timestamp(6) 微秒精度一致，避免 Linux 纳秒精度导致操作回执与回读时间不一致。
        this.completedAt = nowMicros();
    }

    void reopenCompleted() {
        requireStatus(EncounterStatus.COMPLETED, "只有已诊毕的就诊可以取消诊毕");
        this.status = EncounterStatus.IN_PROGRESS;
        this.completedAt = null;
    }

    void transfer() {
        requireStatus(EncounterStatus.SUSPENDED, "只有等待转科接收的就诊可以完成转科");
        this.status = EncounterStatus.TRANSFERRED;
        this.completedAt = nowMicros();
    }

    void cancelBeforeService() {
        requireStatus(EncounterStatus.REGISTERED, "只有未开始接诊的挂号可以退号");
        this.status = EncounterStatus.CANCELLED;
    }

    void terminate(String code, String reason, Long actorId) {
        if (status != EncounterStatus.IN_PROGRESS && status != EncounterStatus.SUSPENDED) {
            throw new BusinessException("ENCOUNTER_NOT_TERMINABLE", "只有接诊中或已暂挂的就诊可以终止",
                    HttpStatus.CONFLICT);
        }
        this.status = EncounterStatus.TERMINATED;
        this.terminationCode = code;
        this.terminationReason = reason;
        this.terminatedAt = nowMicros();
        this.terminatedBy = actorId;
    }

    private static Instant nowMicros() {
        return Instant.now().truncatedTo(ChronoUnit.MICROS);
    }

    private void requireStatus(EncounterStatus expected, String message) {
        if (status != expected) {
            throw new BusinessException("ENCOUNTER_STATE_INVALID", message, HttpStatus.CONFLICT);
        }
    }

    Long id() { return id; }
    Long tenantId() { return tenantId; }
    Long residentId() { return residentId; }
    String encounterNo() { return encounterNo; }
    Long organizationId() { return organizationId; }
    Long departmentId() { return departmentId; }
    Long registrationId() { return registrationId; }
    Long scheduleId() { return scheduleId; }
    Long appointmentId() { return appointmentId; }
    String registrationSource() { return registrationSource; }
    String visitType() { return visitType; }
    String encounterClass() { return encounterClass; }
    String clinicianId() { return clinicianId; }
    EncounterStatus status() { return status; }
    String chiefComplaint() { return chiefComplaint; }
    Integer systolic() { return systolic; }
    Integer diastolic() { return diastolic; }
    Instant registeredAt() { return registeredAt; }
    Instant startedAt() { return startedAt; }
    Instant completedAt() { return completedAt; }
    String terminationCode() { return terminationCode; }
    String terminationReason() { return terminationReason; }
    Instant terminatedAt() { return terminatedAt; }
    Long terminatedBy() { return terminatedBy; }
    long version() { return version; }
}
