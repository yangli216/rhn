package com.rhn.inpatient.infrastructure;

import com.rhn.inpatient.domain.EncounterLocationHistory;
import com.rhn.inpatient.domain.EncounterLocationHistoryStatus;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface EncounterLocationHistoryRepository extends JpaRepository<EncounterLocationHistory, Long> {
    Optional<EncounterLocationHistory> findFirstByTenantIdAndEncounterIdAndStatusOrderByStartAtDesc(
            Long tenantId, Long encounterId, EncounterLocationHistoryStatus status);
    List<EncounterLocationHistory> findByTenantIdAndEncounterIdOrderByStartAtAscIdAsc(
            Long tenantId, Long encounterId);
    List<EncounterLocationHistory> findByTenantIdAndEncounterIdInOrderByStartAtAscIdAsc(
            Long tenantId, Collection<Long> encounterIds);
}
