package com.rhn.inpatient.infrastructure;

import com.rhn.inpatient.domain.InpatientInsuranceRegistration;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface InpatientInsuranceRegistrationRepository extends JpaRepository<InpatientInsuranceRegistration, Long> {
    Optional<InpatientInsuranceRegistration> findByTenantIdAndEpisodeId(Long tenantId, Long episodeId);
}
