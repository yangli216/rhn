package com.rhn.inpatient.infrastructure;

import com.rhn.inpatient.domain.ServiceLocation;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface ServiceLocationRepository extends JpaRepository<ServiceLocation, Long> {
    Optional<ServiceLocation> findByIdAndTenantId(Long id, Long tenantId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select value from ServiceLocation value where value.id = :id and value.tenantId = :tenantId")
    Optional<ServiceLocation> findLocked(@Param("id") Long id, @Param("tenantId") Long tenantId);

    List<ServiceLocation> findByTenantIdAndIdIn(Long tenantId, Collection<Long> ids);

    List<ServiceLocation> findByTenantIdAndOrganizationIdOrderBySortOrderAscCodeAsc(
            Long tenantId, Long organizationId);

    List<ServiceLocation> findByTenantIdAndOrganizationIdAndLocationTypeInOrderBySortOrderAscCodeAsc(
            Long tenantId, Long organizationId, Collection<String> locationTypes);

    List<ServiceLocation> findByTenantIdAndOrganizationIdAndDepartmentIdAndLocationTypeOrderBySortOrderAscCodeAsc(
            Long tenantId, Long organizationId, Long departmentId, String locationType);

    List<ServiceLocation> findByTenantIdAndParentIdAndLocationTypeOrderBySortOrderAscCodeAsc(
            Long tenantId, Long parentId, String locationType);

    List<ServiceLocation> findByTenantIdAndParentIdInAndLocationTypeOrderBySortOrderAscCodeAsc(
            Long tenantId, Collection<Long> parentIds, String locationType);

    @Query("select value.parentId, value.locationType from ServiceLocation value where value.id = :id and value.tenantId = :tenantId")
    List<Object[]> findParentAndType(@Param("id") Long id, @Param("tenantId") Long tenantId);

    boolean existsByTenantIdAndOrganizationIdAndCode(Long tenantId, Long organizationId, String code);

    boolean existsByTenantIdAndOrganizationIdAndCodeAndIdNot(
            Long tenantId, Long organizationId, String code, Long id);
}
