package com.rhn.pharmacy.infrastructure;

import com.rhn.pharmacy.domain.PrescriptionInventoryFreeze;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface PrescriptionInventoryFreezeRepository extends JpaRepository<PrescriptionInventoryFreeze, Long> {

    List<PrescriptionInventoryFreeze> findByTenantIdAndPrescriptionIdOrderByCreatedAt(Long tenantId, Long prescriptionId);

    List<PrescriptionInventoryFreeze> findByTenantIdAndRequestIdIn(Long tenantId, java.util.Set<Long> requestIds);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            select f from PrescriptionInventoryFreeze f
            where f.tenantId = :tenantId and f.prescriptionId = :prescriptionId
              and f.status = com.rhn.pharmacy.domain.PrescriptionInventoryFreezeStatus.ACTIVE
            order by f.createdAt, f.id
            """)
    List<PrescriptionInventoryFreeze> lockActiveByPrescriptionId(
            @Param("tenantId") Long tenantId,
            @Param("prescriptionId") Long prescriptionId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            select f from PrescriptionInventoryFreeze f
            where f.tenantId = :tenantId and f.prescriptionId = :prescriptionId and f.requestId = :requestId
              and f.status = com.rhn.pharmacy.domain.PrescriptionInventoryFreezeStatus.ACTIVE
            order by f.createdAt, f.id
            """)
    List<PrescriptionInventoryFreeze> lockActiveByRequestId(
            @Param("tenantId") Long tenantId,
            @Param("prescriptionId") Long prescriptionId,
            @Param("requestId") Long requestId);
}
