package com.rhn.inpatient.domain;

import com.rhn.shared.id.GlobalIds;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

import java.time.Instant;
import java.time.LocalDate;

@Entity
@Table(name = "RHN_VIS_INP_APPT")
public class InpatientAppointment {
    @Id
    @Column(name = "ID_INP_APPT")
    private Long id;

    @Version
    @Column(name = "REVISION", nullable = false)
    private long revision;

    @Column(name = "ID_TNT", nullable = false)
    private Long tenantId;

    @Column(name = "ID_ORG", nullable = false)
    private Long organizationId;

    @Column(name = "ID_PAT", nullable = false)
    private Long residentId;

    @Column(name = "CD_APPT_NO", nullable = false)
    private String appointmentNo;

    @Column(name = "ID_SRC_ENC", nullable = false)
    private Long sourceEncounterId;

    @Column(name = "ID_ORD_PRAC", nullable = false)
    private Long orderingPractitionerId;

    @Column(name = "ID_ORD_DEPT", nullable = false)
    private Long orderingDepartmentId;

    @Column(name = "ID_ADM_DEPT", nullable = false)
    private Long admissionDepartmentId;

    @Column(name = "ID_WARD")
    private Long wardId;

    @Column(name = "DT_EXP_ADM", nullable = false)
    private LocalDate expectedAdmissionDate;

    @Column(name = "CD_DIAG")
    private String diagnosisCode;

    @Column(name = "NA_DIAG")
    private String diagnosisDisplay;

    @Column(name = "ID_DIAG_CONCPT")
    private Long diagnosisConceptId;

    @Column(name = "CD_DIAG_DOM")
    private String diagnosisDomain;

    @Column(name = "JSON_DIAG_LIST")
    private String diagnosisListJson;

    @Column(name = "DES_ADM_RSN")
    private String admissionReason;

    @Enumerated(EnumType.STRING)
    @Column(name = "SD_STATUS", nullable = false)
    private InpatientAppointmentStatus status;

    @Column(name = "CD_ACT_LOCK")
    private String activeLockKey;

    @Column(name = "DES_CNCL_RSN")
    private String cancelReason;

    @Column(name = "ID_USER_CNCL")
    private Long cancelledByUserId;

    @Column(name = "DT_CNCL")
    private Instant cancelledAt;

    @Column(name = "ID_CARE_EPISODE")
    private Long careEpisodeId;

    @Column(name = "CD_IDEM_KEY", nullable = false)
    private String idempotencyKey;

    @Column(name = "DT_CREATED", nullable = false)
    private Instant createdAt;

    @Column(name = "ID_USER_CREATED", nullable = false)
    private Long createdBy;

    @Column(name = "DT_UPDATED", nullable = false)
    private Instant updatedAt;

    @Column(name = "ID_USER_UPDATED", nullable = false)
    private Long updatedBy;

    protected InpatientAppointment() {
    }

    public InpatientAppointment(
            Long tenantId, Long organizationId, Long residentId, String appointmentNo,
            Long sourceEncounterId, Long orderingPractitionerId, Long orderingDepartmentId,
            Long admissionDepartmentId, Long wardId, LocalDate expectedAdmissionDate,
            String diagnosisCode, String diagnosisDisplay, Long diagnosisConceptId, String diagnosisDomain,
            String diagnosisListJson, String admissionReason, String idempotencyKey, Long actorUserId) {
        this.id = GlobalIds.next();
        this.tenantId = tenantId;
        this.organizationId = organizationId;
        this.residentId = residentId;
        this.appointmentNo = appointmentNo;
        this.sourceEncounterId = sourceEncounterId;
        this.orderingPractitionerId = orderingPractitionerId;
        this.orderingDepartmentId = orderingDepartmentId;
        this.admissionDepartmentId = admissionDepartmentId;
        this.wardId = wardId;
        this.expectedAdmissionDate = expectedAdmissionDate;
        this.diagnosisCode = diagnosisCode;
        this.diagnosisDisplay = diagnosisDisplay;
        this.diagnosisConceptId = diagnosisConceptId;
        this.diagnosisDomain = diagnosisDomain;
        this.diagnosisListJson = diagnosisListJson;
        this.admissionReason = admissionReason;
        this.status = InpatientAppointmentStatus.PENDING;
        this.activeLockKey = activeLockKeyFor(tenantId, residentId);
        this.idempotencyKey = idempotencyKey;
        this.createdAt = Instant.now();
        this.createdBy = actorUserId;
        this.updatedAt = this.createdAt;
        this.updatedBy = actorUserId;
    }

    public static String activeLockKeyFor(Long tenantId, Long residentId) {
        return tenantId + ":" + residentId;
    }

    public boolean isExpiredOn(LocalDate today, int validityDays) {
        if (status != InpatientAppointmentStatus.PENDING) {
            return status == InpatientAppointmentStatus.EXPIRED;
        }
        return today.isAfter(expectedAdmissionDate.plusDays(Math.max(1, validityDays)));
    }

    public void markAdmitted(Long careEpisodeId, Long actorUserId) {
        if (status != InpatientAppointmentStatus.PENDING) {
            throw new IllegalStateException("INPATIENT_APPOINTMENT_NOT_PENDING");
        }
        this.status = InpatientAppointmentStatus.ADMITTED;
        this.careEpisodeId = careEpisodeId;
        this.activeLockKey = null;
        this.updatedAt = Instant.now();
        this.updatedBy = actorUserId;
    }

    public void cancel(String reason, Long actorUserId) {
        if (status != InpatientAppointmentStatus.PENDING) {
            throw new IllegalStateException("INPATIENT_APPOINTMENT_NOT_PENDING");
        }
        this.status = InpatientAppointmentStatus.CANCELLED;
        this.cancelReason = reason;
        this.cancelledByUserId = actorUserId;
        this.cancelledAt = Instant.now();
        this.activeLockKey = null;
        this.updatedAt = this.cancelledAt;
        this.updatedBy = actorUserId;
    }

    public void markExpired(Long actorUserId) {
        if (status != InpatientAppointmentStatus.PENDING) {
            return;
        }
        this.status = InpatientAppointmentStatus.EXPIRED;
        this.activeLockKey = null;
        this.updatedAt = Instant.now();
        this.updatedBy = actorUserId;
    }

    public Long id() { return id; }
    public long revision() { return revision; }
    public Long tenantId() { return tenantId; }
    public Long organizationId() { return organizationId; }
    public Long residentId() { return residentId; }
    public String appointmentNo() { return appointmentNo; }
    public Long sourceEncounterId() { return sourceEncounterId; }
    public Long orderingPractitionerId() { return orderingPractitionerId; }
    public Long orderingDepartmentId() { return orderingDepartmentId; }
    public Long admissionDepartmentId() { return admissionDepartmentId; }
    public Long wardId() { return wardId; }
    public LocalDate expectedAdmissionDate() { return expectedAdmissionDate; }
    public String diagnosisCode() { return diagnosisCode; }
    public String diagnosisDisplay() { return diagnosisDisplay; }
    public Long diagnosisConceptId() { return diagnosisConceptId; }
    public String diagnosisDomain() { return diagnosisDomain; }
    public String diagnosisListJson() { return diagnosisListJson; }
    public String admissionReason() { return admissionReason; }
    public InpatientAppointmentStatus status() { return status; }
    public String cancelReason() { return cancelReason; }
    public Long cancelledByUserId() { return cancelledByUserId; }
    public Instant cancelledAt() { return cancelledAt; }
    public Long careEpisodeId() { return careEpisodeId; }
    public String idempotencyKey() { return idempotencyKey; }
    public Instant createdAt() { return createdAt; }
    public Instant updatedAt() { return updatedAt; }
}
