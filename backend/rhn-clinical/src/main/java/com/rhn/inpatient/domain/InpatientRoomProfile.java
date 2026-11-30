package com.rhn.inpatient.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

import java.time.Instant;

@Entity
@Table(name = "RHN_VIS_INP_ROOM_PROF")
public class InpatientRoomProfile {
    @Id @Column(name = "ID_SVC_LOC_ROOM") private Long roomLocationId;
    @Version @Column(name = "REVISION", nullable = false) private long revision;
    @Column(name = "ID_TNT", nullable = false) private Long tenantId;
    @Column(name = "SD_ROOM_TYPE", nullable = false) private String roomType;
    @Column(name = "SD_GENDER_RSTRCT", nullable = false) private String genderRestriction;
    @Column(name = "DT_UPDATED", nullable = false) private Instant updatedAt;
    @Column(name = "ID_USER_UPDATED", nullable = false) private Long updatedBy;

    protected InpatientRoomProfile() {
    }

    public InpatientRoomProfile(Long roomLocationId, Long tenantId, String roomType,
                                String genderRestriction, Long actorId) {
        this.roomLocationId = roomLocationId;
        this.tenantId = tenantId;
        this.roomType = roomType;
        this.genderRestriction = genderRestriction;
        this.updatedAt = Instant.now();
        this.updatedBy = actorId;
    }

    public void updateArchive(String roomType, String genderRestriction, long expectedRevision, Long actorId) {
        if (revision != expectedRevision) throw new IllegalStateException("STALE_REVISION");
        this.roomType = roomType;
        this.genderRestriction = genderRestriction;
        this.updatedAt = Instant.now();
        this.updatedBy = actorId;
    }

    public Long roomLocationId() { return roomLocationId; }
    public long revision() { return revision; }
    public Long tenantId() { return tenantId; }
    public String roomType() { return roomType; }
    public String genderRestriction() { return genderRestriction; }
    public Instant updatedAt() { return updatedAt; }
}
