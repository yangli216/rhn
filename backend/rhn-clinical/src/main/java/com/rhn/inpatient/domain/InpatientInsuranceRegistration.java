package com.rhn.inpatient.domain;

import com.rhn.shared.id.GlobalIds;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

import java.time.Instant;

/** 住院医保登记（2401）结果；与临床入院解耦，失败不影响入院，可重试。每个住院周期至多一行。 */
@Entity
@Table(name = "RHN_VIS_INP_INS_REG")
public class InpatientInsuranceRegistration {
    public static final String REGISTERED = "REGISTERED";
    public static final String FAILED = "FAILED";
    private static final int REASON_LIMIT = 1000;

    @Id @Column(name = "ID_INP_INS_REG") private Long id;
    @Version @Column(name = "REVISION", nullable = false) private long revision;
    @Column(name = "ID_TNT", nullable = false) private Long tenantId;
    @Column(name = "ID_ORG", nullable = false) private Long organizationId;
    @Column(name = "ID_CARE_EPISODE", nullable = false) private Long episodeId;
    @Column(name = "ID_PAT", nullable = false) private Long residentId;
    @Column(name = "ID_PAT_COVER") private Long coverageId;
    @Column(name = "CD_INS_TYPE") private String insuranceTypeCode;
    @Column(name = "CD_PSN_NO") private String personNo;
    @Column(name = "SD_STATUS", nullable = false) private String status;
    @Column(name = "CD_MDTRT") private String insuranceVisitNo;
    @Column(name = "CD_EXT_REF") private String externalRef;
    @Column(name = "CD_FAIL") private String failureCode;
    @Column(name = "DES_FAIL_REASON") private String failureReason;
    @Column(name = "QTY_ATTEMPT", nullable = false) private int attemptCount;
    @Column(name = "DT_REG") private Instant registeredAt;
    @Column(name = "DT_LAST_TRY", nullable = false) private Instant lastAttemptedAt;
    @Column(name = "CD_IDEM_KEY", nullable = false) private String idempotencyKey;
    @Column(name = "DT_CREATED", nullable = false) private Instant createdAt;
    @Column(name = "ID_USER_CREATED", nullable = false) private Long createdBy;
    @Column(name = "DT_UPDATED", nullable = false) private Instant updatedAt;
    @Column(name = "ID_USER_UPDATED", nullable = false) private Long updatedBy;

    protected InpatientInsuranceRegistration() {
    }

    public InpatientInsuranceRegistration(Long tenantId, Long organizationId, Long episodeId, Long residentId, Long actorId) {
        this.id = GlobalIds.next();
        this.tenantId = tenantId;
        this.organizationId = organizationId;
        this.episodeId = episodeId;
        this.residentId = residentId;
        this.idempotencyKey = idempotencyKey(tenantId, episodeId);
        this.status = FAILED;
        this.createdAt = Instant.now();
        this.createdBy = actorId;
        this.lastAttemptedAt = createdAt;
        this.updatedAt = createdAt;
        this.updatedBy = actorId;
    }

    public static String idempotencyKey(Long tenantId, Long episodeId) {
        return "INP-INS-REG:" + tenantId + ":" + episodeId;
    }

    public void identify(Long coverageId, String insuranceTypeCode, String personNo) {
        this.coverageId = coverageId;
        this.insuranceTypeCode = insuranceTypeCode;
        this.personNo = personNo;
    }

    public void succeed(String insuranceVisitNo, String externalRef, Long actorId, Instant at) {
        this.status = REGISTERED;
        this.insuranceVisitNo = insuranceVisitNo;
        this.externalRef = externalRef;
        this.failureCode = null;
        this.failureReason = null;
        this.registeredAt = at;
        touch(actorId, at);
    }

    public void fail(String failureCode, String reason, Long actorId, Instant at) {
        this.status = FAILED;
        this.failureCode = failureCode == null ? null : failureCode.length() > 64 ? failureCode.substring(0, 64) : failureCode;
        this.failureReason = reason == null ? null : reason.length() > REASON_LIMIT ? reason.substring(0, REASON_LIMIT) : reason;
        touch(actorId, at);
    }

    private void touch(Long actorId, Instant at) {
        this.attemptCount++;
        this.lastAttemptedAt = at;
        this.updatedAt = at;
        this.updatedBy = actorId;
    }

    public Long id() { return id; }
    public long revision() { return revision; }
    public Long tenantId() { return tenantId; }
    public Long organizationId() { return organizationId; }
    public Long episodeId() { return episodeId; }
    public Long residentId() { return residentId; }
    public Long coverageId() { return coverageId; }
    public String insuranceTypeCode() { return insuranceTypeCode; }
    public String personNo() { return personNo; }
    public String status() { return status; }
    public boolean registered() { return REGISTERED.equals(status); }
    public String insuranceVisitNo() { return insuranceVisitNo; }
    public String externalRef() { return externalRef; }
    public String failureCode() { return failureCode; }
    public String failureReason() { return failureReason; }
    public int attemptCount() { return attemptCount; }
    public Instant registeredAt() { return registeredAt; }
    public Instant lastAttemptedAt() { return lastAttemptedAt; }
}
