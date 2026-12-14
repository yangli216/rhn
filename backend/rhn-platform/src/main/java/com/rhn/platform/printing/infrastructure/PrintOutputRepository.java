package com.rhn.platform.printing.infrastructure;

import com.rhn.platform.printing.domain.PrintOutput;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;
import java.util.List;

public interface PrintOutputRepository extends JpaRepository<PrintOutput, Long> {
    List<PrintOutput> findTop30ByTenantIdAndOrganizationIdAndDepartmentIdAndSourceTypeAndSourceIdOrderByGeneratedAtDesc(
            Long tenantId, Long organizationId, Long departmentId, String sourceType, Long sourceId);
    Optional<PrintOutput> findFirstByTenantIdAndOrganizationIdAndDepartmentIdAndSourceTypeAndSourceIdAndSourceVersionAndTaskCodeAndTemplateVersionIdOrderByGeneratedAtDesc(
            Long tenantId, Long organizationId, Long departmentId, String sourceType, Long sourceId,
            long sourceVersion, String taskCode, Long templateVersionId);
    Optional<PrintOutput> findByIdAndTenantId(Long id, Long tenantId);
    List<PrintOutput> findByTenantIdAndEncounterIdOrderByGeneratedAtDesc(Long tenantId, Long encounterId);
}
