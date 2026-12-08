package com.rhn.platform.printing.infrastructure;

import com.rhn.platform.printing.domain.PrintAuthoringCandidate;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface PrintAuthoringCandidateRepository extends JpaRepository<PrintAuthoringCandidate, Long> {
    Optional<PrintAuthoringCandidate> findByIdAndTenantId(Long id, Long tenantId);
    List<PrintAuthoringCandidate> findTop30ByTenantIdAndDocumentDefinitionIdOrderByCreatedAtDesc(Long tenantId, Long documentDefinitionId);
    List<PrintAuthoringCandidate> findTop30ByTenantIdOrderByCreatedAtDesc(Long tenantId);
    Optional<PrintAuthoringCandidate> findFirstByTenantIdAndConfigHashAndDocumentDefinitionIdOrderByCreatedAtDesc(
            Long tenantId, String configHash, Long documentDefinitionId);
}
