package com.rhn.inpatient.infrastructure;

import com.rhn.inpatient.domain.InpatientWardDepartment;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;

public interface InpatientWardDepartmentRepository extends JpaRepository<InpatientWardDepartment, Long> {
    List<InpatientWardDepartment> findByTenantIdAndOrganizationId(Long tenantId, Long organizationId);

    List<InpatientWardDepartment> findByTenantIdAndWardId(Long tenantId, Long wardId);

    List<InpatientWardDepartment> findByTenantIdAndOrganizationIdAndDepartmentId(
            Long tenantId, Long organizationId, Long departmentId);

    boolean existsByTenantIdAndWardIdAndDepartmentId(Long tenantId, Long wardId, Long departmentId);

    void deleteByTenantIdAndWardIdAndDepartmentIdIn(
            Long tenantId, Long wardId, Collection<Long> departmentIds);
}
