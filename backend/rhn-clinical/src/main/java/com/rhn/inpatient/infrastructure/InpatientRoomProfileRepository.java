package com.rhn.inpatient.infrastructure;

import com.rhn.inpatient.domain.InpatientRoomProfile;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface InpatientRoomProfileRepository extends JpaRepository<InpatientRoomProfile, Long> {
    List<InpatientRoomProfile> findByTenantIdAndRoomLocationIdIn(Long tenantId, Collection<Long> roomLocationIds);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select value from InpatientRoomProfile value where value.tenantId = :tenantId and value.roomLocationId = :roomId")
    Optional<InpatientRoomProfile> findLocked(@Param("tenantId") Long tenantId, @Param("roomId") Long roomId);
}
