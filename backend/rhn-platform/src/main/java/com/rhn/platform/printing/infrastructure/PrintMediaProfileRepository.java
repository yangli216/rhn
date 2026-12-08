package com.rhn.platform.printing.infrastructure;

import com.rhn.platform.printing.domain.PrintMediaProfile;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface PrintMediaProfileRepository extends JpaRepository<PrintMediaProfile, Long> {
    List<PrintMediaProfile> findByTenantIdIsNullAndStatusOrderByMediaKindAscMediaNameAsc(String status);
    List<PrintMediaProfile> findByTenantIdAndStatusOrderByMediaKindAscMediaNameAsc(Long tenantId, String status);
    List<PrintMediaProfile> findByTenantIdOrderByMediaKindAscMediaNameAsc(Long tenantId);
    Optional<PrintMediaProfile> findByTenantIdAndMediaCode(Long tenantId, String mediaCode);
}
