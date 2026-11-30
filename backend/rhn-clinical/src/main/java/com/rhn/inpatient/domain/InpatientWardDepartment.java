package com.rhn.inpatient.domain;

import com.rhn.shared.id.GlobalIds;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;

@Entity
@Table(name = "RHN_VIS_WARD_DEPT")
public class InpatientWardDepartment {
    @Id @Column(name = "ID_WARD_DEPT") private Long id;
    @Column(name = "ID_TNT", nullable = false) private Long tenantId;
    @Column(name = "ID_ORG", nullable = false) private Long organizationId;
    @Column(name = "ID_WARD", nullable = false) private Long wardId;
    @Column(name = "ID_DEPT", nullable = false) private Long departmentId;
    @Column(name = "DT_CREATED", nullable = false) private Instant createdAt;
    @Column(name = "ID_USER_CREATED", nullable = false) private Long createdBy;

    protected InpatientWardDepartment() {
    }

    public InpatientWardDepartment(Long tenantId, Long organizationId, Long wardId, Long departmentId, Long actorId) {
        this.id = GlobalIds.next();
        this.tenantId = tenantId;
        this.organizationId = organizationId;
        this.wardId = wardId;
        this.departmentId = departmentId;
        this.createdAt = Instant.now();
        this.createdBy = actorId;
    }

    public Long id() { return id; }
    public Long tenantId() { return tenantId; }
    public Long organizationId() { return organizationId; }
    public Long wardId() { return wardId; }
    public Long departmentId() { return departmentId; }
    public Instant createdAt() { return createdAt; }
}
