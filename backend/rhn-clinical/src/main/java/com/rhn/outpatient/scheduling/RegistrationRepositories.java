package com.rhn.outpatient.scheduling;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

interface AppointmentRepository extends JpaRepository<Appointment, Long> {
    Optional<Appointment> findByIdAndTenantId(Long id, Long tenantId);
    Optional<Appointment> findByTenantIdAndIdempotencyCode(Long tenantId, String idempotencyCode);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @org.springframework.data.jpa.repository.Query(
            "select value from Appointment value where value.id = :id and value.tenantId = :tenantId")
    Optional<Appointment> findWithLockByIdAndTenantId(
            @org.springframework.data.repository.query.Param("id") Long id,
            @org.springframework.data.repository.query.Param("tenantId") Long tenantId);

    List<Appointment> findByTenantIdAndScheduleIdInAndStartAtBetweenOrderByStartAt(
            Long tenantId, Collection<Long> scheduleIds, Instant from, Instant to);
    List<Appointment> findByTenantIdAndScheduleIdInAndStatusAndStartAtBetweenOrderByStartAt(
            Long tenantId, Collection<Long> scheduleIds, AppointmentStatus status, Instant from, Instant to);

    boolean existsByTenantIdAndResidentIdAndScheduleIdAndStatusIn(
            Long tenantId, Long residentId, Long scheduleId, Collection<AppointmentStatus> statuses);
}

interface AppointmentEventRepository extends JpaRepository<AppointmentEvent, Long> {
    Optional<AppointmentEvent> findByTenantIdAndAppointmentIdAndCommandCode(
            Long tenantId, Long appointmentId, String commandCode);
}

interface PatientRegistrationRepository extends JpaRepository<PatientRegistration, Long> {
    Optional<PatientRegistration> findByIdAndTenantId(Long id, Long tenantId);
    Optional<PatientRegistration> findByTenantIdAndIdempotencyCode(Long tenantId, String idempotencyCode);
    Optional<PatientRegistration> findByTenantIdAndEncounterId(Long tenantId, Long encounterId);
    List<PatientRegistration> findByTenantIdAndEncounterIdIn(Long tenantId, Collection<Long> encounterIds);
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @org.springframework.data.jpa.repository.Query(
            "select value from PatientRegistration value where value.tenantId = :tenantId and value.encounterId = :encounterId")
    Optional<PatientRegistration> findWithLockByTenantIdAndEncounterId(
            @org.springframework.data.repository.query.Param("tenantId") Long tenantId,
            @org.springframework.data.repository.query.Param("encounterId") Long encounterId);
    boolean existsByTenantIdAndAppointmentId(Long tenantId, Long appointmentId);
    List<PatientRegistration> findByTenantIdAndOrganizationIdAndDepartmentIdAndRegisteredAtGreaterThanEqualAndRegisteredAtLessThanOrderByRegisteredAt(
            Long tenantId, Long organizationId, Long departmentId, Instant fromInclusive, Instant toExclusive);
    List<PatientRegistration> findByTenantIdAndOrganizationIdAndRegisteredAtGreaterThanEqualAndRegisteredAtLessThanOrderByRegisteredAt(
            Long tenantId, Long organizationId, Instant fromInclusive, Instant toExclusive);
    List<PatientRegistration> findByTenantIdAndOrganizationIdAndResidentIdAndRegisteredAtGreaterThanEqualAndRegisteredAtLessThanOrderByRegisteredAt(
            Long tenantId, Long organizationId, Long residentId, Instant fromInclusive, Instant toExclusive);
    List<PatientRegistration> findByTenantIdAndOrganizationIdAndRegisteredByAndRegisteredAtGreaterThanEqualAndRegisteredAtLessThanOrderByRegisteredAt(
            Long tenantId, Long organizationId, Long registeredBy, Instant fromInclusive, Instant toExclusive);
    org.springframework.data.domain.Page<PatientRegistration>
            findPageByTenantIdAndOrganizationIdAndRegisteredAtGreaterThanEqualAndRegisteredAtLessThanOrderByRegisteredAtDescIdDesc(
                    Long tenantId, Long organizationId, Instant fromInclusive, Instant toExclusive,
                    org.springframework.data.domain.Pageable pageable);
    org.springframework.data.domain.Page<PatientRegistration>
            findPageByTenantIdAndOrganizationIdAndDepartmentIdAndRegisteredAtGreaterThanEqualAndRegisteredAtLessThanOrderByRegisteredAtDescIdDesc(
                    Long tenantId, Long organizationId, Long departmentId, Instant fromInclusive, Instant toExclusive,
                    org.springframework.data.domain.Pageable pageable);

    /** 当前窗口内出现过的登记操作人 id（数量很小），用于把“登记操作人姓名”关键字换算为 id 集合。 */
    @org.springframework.data.jpa.repository.Query("""
            select distinct r.registeredBy from PatientRegistration r
            where r.tenantId = :tenantId and r.organizationId = :organizationId
              and (:orgWide = true or r.departmentId = :departmentId)
              and r.registeredAt >= :from and r.registeredAt < :to
            """)
    List<Long> findDistinctRegisteredBy(
            @org.springframework.data.repository.query.Param("tenantId") Long tenantId,
            @org.springframework.data.repository.query.Param("organizationId") Long organizationId,
            @org.springframework.data.repository.query.Param("orgWide") boolean orgWide,
            @org.springframework.data.repository.query.Param("departmentId") Long departmentId,
            @org.springframework.data.repository.query.Param("from") Instant from,
            @org.springframework.data.repository.query.Param("to") Instant to);

    /**
     * 带状态/关键字筛选的挂号分页（数据库分页）。状态 = 挂号状态或取号票据状态；关键字 = 挂号号、票号、
     * 居民（id 集合，由 ResidentDirectory 反查）、排班医生/服务/位置、科室（id 集合）、登记操作人（id 集合）。
     * 票据位于同模块 queueing 的 QueueTicket，仅以只读 exists 子查询引用（sourceType=PAT_REG）。
     */
    @org.springframework.data.jpa.repository.Query(value = """
            select r from PatientRegistration r
            where r.tenantId = :tenantId and r.organizationId = :organizationId
              and (:orgWide = true or r.departmentId = :departmentId)
              and r.registeredAt >= :from and r.registeredAt < :to
              and (:anyStatus = true or cast(r.status as string) = :status
                   or exists (select 1 from QueueTicket t
                              where t.tenantId = :tenantId and t.sourceType = 'PAT_REG' and t.sourceId = r.id
                                and cast(t.status as string) = :status))
              and (:noKeyword = true
                   or lower(r.registrationNo) like :pattern escape '\\'
                   or r.residentId in :residentIds
                   or r.departmentId in :departmentIds
                   or r.registeredBy in :operatorIds
                   or exists (select 1 from QueueTicket t
                              where t.tenantId = :tenantId and t.sourceType = 'PAT_REG' and t.sourceId = r.id
                                and lower(t.ticketCode) like :pattern escape '\\')
                   or exists (select 1 from ServiceSchedule s
                              where s.tenantId = :tenantId and s.id = r.scheduleId
                                and (lower(s.practitionerNameSnapshot) like :pattern escape '\\'
                                     or lower(s.serviceNameSnapshot) like :pattern escape '\\'
                                     or lower(s.locationName) like :pattern escape '\\')))
            order by r.registeredAt desc, r.id desc
            """, countQuery = """
            select count(r) from PatientRegistration r
            where r.tenantId = :tenantId and r.organizationId = :organizationId
              and (:orgWide = true or r.departmentId = :departmentId)
              and r.registeredAt >= :from and r.registeredAt < :to
              and (:anyStatus = true or cast(r.status as string) = :status
                   or exists (select 1 from QueueTicket t
                              where t.tenantId = :tenantId and t.sourceType = 'PAT_REG' and t.sourceId = r.id
                                and cast(t.status as string) = :status))
              and (:noKeyword = true
                   or lower(r.registrationNo) like :pattern escape '\\'
                   or r.residentId in :residentIds
                   or r.departmentId in :departmentIds
                   or r.registeredBy in :operatorIds
                   or exists (select 1 from QueueTicket t
                              where t.tenantId = :tenantId and t.sourceType = 'PAT_REG' and t.sourceId = r.id
                                and lower(t.ticketCode) like :pattern escape '\\')
                   or exists (select 1 from ServiceSchedule s
                              where s.tenantId = :tenantId and s.id = r.scheduleId
                                and (lower(s.practitionerNameSnapshot) like :pattern escape '\\'
                                     or lower(s.serviceNameSnapshot) like :pattern escape '\\'
                                     or lower(s.locationName) like :pattern escape '\\')))
            """)
    org.springframework.data.domain.Page<PatientRegistration> searchPage(
            @org.springframework.data.repository.query.Param("tenantId") Long tenantId,
            @org.springframework.data.repository.query.Param("organizationId") Long organizationId,
            @org.springframework.data.repository.query.Param("orgWide") boolean orgWide,
            @org.springframework.data.repository.query.Param("departmentId") Long departmentId,
            @org.springframework.data.repository.query.Param("from") Instant from,
            @org.springframework.data.repository.query.Param("to") Instant to,
            @org.springframework.data.repository.query.Param("anyStatus") boolean anyStatus,
            @org.springframework.data.repository.query.Param("status") String status,
            @org.springframework.data.repository.query.Param("noKeyword") boolean noKeyword,
            @org.springframework.data.repository.query.Param("pattern") String pattern,
            @org.springframework.data.repository.query.Param("residentIds") Collection<Long> residentIds,
            @org.springframework.data.repository.query.Param("departmentIds") Collection<Long> departmentIds,
            @org.springframework.data.repository.query.Param("operatorIds") Collection<Long> operatorIds,
            org.springframework.data.domain.Pageable pageable);
}
