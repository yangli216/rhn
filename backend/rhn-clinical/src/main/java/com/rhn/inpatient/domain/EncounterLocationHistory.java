package com.rhn.inpatient.domain;

import com.rhn.shared.id.GlobalIds;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;

@Entity
@Table(name = "RHN_VIS_ENC_LOC_HIST")
public class EncounterLocationHistory {
    @Id @Column(name = "ID_ENC_LOC_HIST") private Long id;
    @Column(name = "ID_TNT", nullable = false) private Long tenantId;
    @Column(name = "ID_ENC", nullable = false) private Long encounterId;
    @Column(name = "ID_SVC_LOC", nullable = false) private Long locationId;
    @Enumerated(EnumType.STRING) @Column(name = "SD_STATUS", nullable = false) private EncounterLocationHistoryStatus status;
    @Column(name = "DT_START", nullable = false) private Instant startAt;
    @Column(name = "DT_END") private Instant endAt;
    @Column(name = "DES_CHG_REASON") private String changeReason;
    @Column(name = "ID_USER_CHANGED", nullable = false) private Long changedBy;
    @Column(name = "ID_SVC_LOC_WARD") private Long wardLocationId;
    @Column(name = "NA_WARD_SNAP") private String wardNameSnapshot;
    @Column(name = "ID_SVC_LOC_ROOM") private Long roomLocationId;
    @Column(name = "NA_ROOM_SNAP") private String roomNameSnapshot;
    @Column(name = "CD_BED_SNAP") private String bedCodeSnapshot;
    @Column(name = "NA_BED_SNAP") private String bedNameSnapshot;

    protected EncounterLocationHistory() {
    }

    public EncounterLocationHistory(Long tenantId, Long encounterId, Long locationId,
                                    String reason, Long actorId) {
        this(tenantId, encounterId, locationId, reason, actorId, Instant.now());
    }

    public EncounterLocationHistory(Long tenantId, Long encounterId, Long locationId,
                                    String reason, Long actorId, Instant startedAt) {
        this(tenantId, encounterId, locationId, reason, actorId, startedAt,
                null, null, null, null, null, null);
    }

    public EncounterLocationHistory(Long tenantId, Long encounterId, Long locationId,
                                    String reason, Long actorId, Instant startedAt,
                                    Long wardLocationId, String wardNameSnapshot,
                                    Long roomLocationId, String roomNameSnapshot,
                                    String bedCodeSnapshot, String bedNameSnapshot) {
        this.id = GlobalIds.next();
        this.tenantId = tenantId;
        this.encounterId = encounterId;
        this.locationId = locationId;
        this.status = EncounterLocationHistoryStatus.ACTIVE;
        this.startAt = startedAt;
        this.changeReason = reason;
        this.changedBy = actorId;
        this.wardLocationId = wardLocationId;
        this.wardNameSnapshot = wardNameSnapshot;
        this.roomLocationId = roomLocationId;
        this.roomNameSnapshot = roomNameSnapshot;
        this.bedCodeSnapshot = bedCodeSnapshot;
        this.bedNameSnapshot = bedNameSnapshot;
    }

    public void close(String reason, Long actorId) {
        if (status != EncounterLocationHistoryStatus.ACTIVE) throw new IllegalStateException("LOCATION_ALREADY_CLOSED");
        this.status = EncounterLocationHistoryStatus.COMPLETED;
        this.endAt = Instant.now();
        this.changeReason = reason;
        this.changedBy = actorId;
    }

    public Long id() { return id; }
    public Long tenantId() { return tenantId; }
    public Long encounterId() { return encounterId; }
    public Long locationId() { return locationId; }
    public EncounterLocationHistoryStatus status() { return status; }
    public Instant startAt() { return startAt; }
    public Instant endAt() { return endAt; }
    public String changeReason() { return changeReason; }
    public Long wardLocationId() { return wardLocationId; }
    public String wardNameSnapshot() { return wardNameSnapshot; }
    public Long roomLocationId() { return roomLocationId; }
    public String roomNameSnapshot() { return roomNameSnapshot; }
    public String bedCodeSnapshot() { return bedCodeSnapshot; }
    public String bedNameSnapshot() { return bedNameSnapshot; }
}
