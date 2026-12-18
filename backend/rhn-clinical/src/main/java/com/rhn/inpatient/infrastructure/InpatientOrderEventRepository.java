package com.rhn.inpatient.infrastructure;

import com.rhn.inpatient.domain.InpatientOrderEvent;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface InpatientOrderEventRepository extends JpaRepository<InpatientOrderEvent, Long> {
    List<InpatientOrderEvent> findByTenantIdAndRequestIdInAndEventType(Long tenantId, Collection<Long> requestIds,
                                                                       String eventType);
    Optional<InpatientOrderEvent> findByTenantIdAndCommandCode(Long tenantId, String commandCode);

    void deleteByTenantIdAndRequestId(Long tenantId, Long requestId);
}
