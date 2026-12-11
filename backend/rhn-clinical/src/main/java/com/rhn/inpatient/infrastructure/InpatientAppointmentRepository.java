package com.rhn.inpatient.infrastructure;

import com.rhn.inpatient.domain.InpatientAppointment;
import com.rhn.inpatient.domain.InpatientAppointmentStatus;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface InpatientAppointmentRepository extends JpaRepository<InpatientAppointment, Long> {
    Optional<InpatientAppointment> findByIdAndTenantId(Long id, Long tenantId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select value from InpatientAppointment value where value.tenantId = :tenantId and value.id = :id")
    Optional<InpatientAppointment> findLocked(@Param("tenantId") Long tenantId, @Param("id") Long id);

    Optional<InpatientAppointment> findByTenantIdAndIdempotencyKey(Long tenantId, String idempotencyKey);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select value from InpatientAppointment value where value.tenantId = :tenantId and value.residentId = :residentId and value.status = :status")
    List<InpatientAppointment> findLockedByResidentAndStatus(
            @Param("tenantId") Long tenantId,
            @Param("residentId") Long residentId,
            @Param("status") InpatientAppointmentStatus status);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select value from InpatientAppointment value where value.tenantId = :tenantId and value.organizationId = :organizationId and value.residentId = :residentId and value.status = :status")
    List<InpatientAppointment> findLockedByOrganizationAndResidentAndStatus(
            @Param("tenantId") Long tenantId,
            @Param("organizationId") Long organizationId,
            @Param("residentId") Long residentId,
            @Param("status") InpatientAppointmentStatus status);

    List<InpatientAppointment> findByTenantIdAndOrganizationIdOrderByCreatedAtDescIdDesc(
            Long tenantId, Long organizationId);

    List<InpatientAppointment> findByTenantIdAndOrganizationIdAndResidentIdOrderByCreatedAtDescIdDesc(
            Long tenantId, Long organizationId, Long residentId);

    List<InpatientAppointment> findByTenantIdAndOrganizationIdAndSourceEncounterIdOrderByCreatedAtDescIdDesc(
            Long tenantId, Long organizationId, Long sourceEncounterId);
}
