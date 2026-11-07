package com.rhn.outpatient.encounter;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.Collection;
import java.time.Instant;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

interface EncounterRepository extends JpaRepository<Encounter, Long> {
    @Query("""
            select e.id from Encounter e
             where e.tenantId = :tenantId and e.organizationId = :organizationId
               and lower(e.encounterNo) like :pattern escape '\\'
             order by e.id desc
            """)
    List<Long> findIdsByEncounterNoPattern(@Param("tenantId") Long tenantId,
                                           @Param("organizationId") Long organizationId,
                                           @Param("pattern") String pattern,
                                           org.springframework.data.domain.Pageable pageable);

    Optional<Encounter> findByIdAndTenantId(Long id, Long tenantId);
    List<Encounter> findByTenantIdAndIdIn(Long tenantId, Collection<Long> ids);
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select value from Encounter value where value.id = :id and value.tenantId = :tenantId")
    Optional<Encounter> findWithLockByIdAndTenantId(@Param("id") Long id, @Param("tenantId") Long tenantId);
    Optional<Encounter> findFirstByTenantIdAndResidentIdAndOrganizationIdAndDepartmentIdAndStatusIn(
            Long tenantId, Long residentId, Long organizationId, Long departmentId,
            Collection<EncounterStatus> statuses);
    List<Encounter> findByTenantIdAndResidentIdAndOrganizationIdAndDepartmentIdAndStatusIn(
            Long tenantId, Long residentId, Long organizationId, Long departmentId,
            Collection<EncounterStatus> statuses);
    List<Encounter> findTop20ByTenantIdAndResidentIdOrderByRegisteredAtDesc(Long tenantId, Long residentId);
    List<Encounter> findTop20ByTenantIdAndResidentIdAndOrganizationIdAndDepartmentIdOrderByRegisteredAtDesc(
            Long tenantId, Long residentId, Long organizationId, Long departmentId);
    @Query("""
            select encounter from Encounter encounter
            where encounter.tenantId = :tenantId and encounter.residentId = :residentId
              and encounter.organizationId = :organizationId and encounter.departmentId = :departmentId
              and encounter.status = :status and encounter.encounterClass = 'OUTPATIENT'
              and (:excludedEncounterId is null or encounter.id <> :excludedEncounterId)
              and (:registeredSince is null or encounter.registeredAt >= :registeredSince)
            order by encounter.registeredAt desc, encounter.id desc
            """)
    List<Encounter> findCompletedHistory(@Param("tenantId") Long tenantId, @Param("residentId") Long residentId,
            @Param("organizationId") Long organizationId, @Param("departmentId") Long departmentId,
            @Param("status") EncounterStatus status, @Param("excludedEncounterId") Long excludedEncounterId,
            @Param("registeredSince") Instant registeredSince, org.springframework.data.domain.Pageable pageable);
    List<Encounter> findByTenantIdAndOrganizationIdAndDepartmentIdAndRegisteredAtGreaterThanEqualAndRegisteredAtLessThanOrderByRegisteredAtDesc(
            Long tenantId, Long organizationId, Long departmentId, Instant fromInclusive, Instant toExclusive);
    List<Encounter> findByTenantIdAndOrganizationIdAndRegisteredAtGreaterThanEqualAndRegisteredAtLessThanOrderByRegisteredAtDesc(
            Long tenantId, Long organizationId, Instant fromInclusive, Instant toExclusive);
    org.springframework.data.domain.Page<Encounter>
            findPageByTenantIdAndOrganizationIdAndRegisteredAtGreaterThanEqualAndRegisteredAtLessThanOrderByRegisteredAtDesc(
                    Long tenantId, Long organizationId, Instant fromInclusive, Instant toExclusive,
                    org.springframework.data.domain.Pageable pageable);
    org.springframework.data.domain.Page<Encounter>
            findPageByTenantIdAndOrganizationIdAndDepartmentIdAndRegisteredAtGreaterThanEqualAndRegisteredAtLessThanOrderByRegisteredAtDesc(
                    Long tenantId, Long organizationId, Long departmentId, Instant fromInclusive, Instant toExclusive,
                    org.springframework.data.domain.Pageable pageable);
    org.springframework.data.domain.Page<Encounter>
            findPageByTenantIdAndOrganizationIdAndRegisteredAtGreaterThanEqualAndRegisteredAtLessThanAndStatusOrderByRegisteredAtDesc(
                    Long tenantId, Long organizationId, Instant fromInclusive, Instant toExclusive,
                    EncounterStatus status, org.springframework.data.domain.Pageable pageable);
    org.springframework.data.domain.Page<Encounter>
            findPageByTenantIdAndOrganizationIdAndDepartmentIdAndRegisteredAtGreaterThanEqualAndRegisteredAtLessThanAndStatusOrderByRegisteredAtDesc(
                    Long tenantId, Long organizationId, Long departmentId, Instant fromInclusive, Instant toExclusive,
                    EncounterStatus status, org.springframework.data.domain.Pageable pageable);

    /**
     * 关键字分页：与原内存匹配一致（大小写不敏感的包含匹配），覆盖就诊号、主诉、接诊医生、居民（由 residentIds 反查传入）、
     * 有效就诊诊断名称/编码，以及登记号、排班服务名与医生名（通过登记/排班实体 exists 子查询）。
     * pattern 为已转义的小写 like 模式；orgWide/anyStatus 为 true 时忽略 departmentId/status。
     */
    @Query(value = """
            select e from Encounter e
            where e.tenantId = :tenantId and e.organizationId = :organizationId
              and (:orgWide = true or e.departmentId = :departmentId)
              and e.registeredAt >= :from and e.registeredAt < :to
              and (:anyStatus = true or e.status = :status)
              and (
                   lower(e.encounterNo) like :pattern escape '\\'
                or lower(e.chiefComplaint) like :pattern escape '\\'
                or lower(e.clinicianId) like :pattern escape '\\'
                or e.residentId in :residentIds
                or exists (select 1 from EncounterDiagnosis d
                           where d.tenantId = :tenantId and d.encounterId = e.id
                             and d.diagnosisStage = 'ENCOUNTER' and d.diagnosisStatus = 'ACTIVE'
                             and (lower(d.display) like :pattern escape '\\' or lower(d.code) like :pattern escape '\\'))
                or exists (select 1 from PatientRegistration r
                           where r.tenantId = :tenantId and r.encounterId = e.id
                             and (lower(r.registrationNo) like :pattern escape '\\'
                                  or exists (select 1 from ServiceSchedule s
                                             where s.tenantId = :tenantId and s.id = r.scheduleId
                                               and (lower(s.practitionerNameSnapshot) like :pattern escape '\\'
                                                    or lower(s.serviceNameSnapshot) like :pattern escape '\\'))))
              )
            order by e.registeredAt desc, e.id desc
            """,
            countQuery = """
            select count(e) from Encounter e
            where e.tenantId = :tenantId and e.organizationId = :organizationId
              and (:orgWide = true or e.departmentId = :departmentId)
              and e.registeredAt >= :from and e.registeredAt < :to
              and (:anyStatus = true or e.status = :status)
              and (
                   lower(e.encounterNo) like :pattern escape '\\'
                or lower(e.chiefComplaint) like :pattern escape '\\'
                or lower(e.clinicianId) like :pattern escape '\\'
                or e.residentId in :residentIds
                or exists (select 1 from EncounterDiagnosis d
                           where d.tenantId = :tenantId and d.encounterId = e.id
                             and d.diagnosisStage = 'ENCOUNTER' and d.diagnosisStatus = 'ACTIVE'
                             and (lower(d.display) like :pattern escape '\\' or lower(d.code) like :pattern escape '\\'))
                or exists (select 1 from PatientRegistration r
                           where r.tenantId = :tenantId and r.encounterId = e.id
                             and (lower(r.registrationNo) like :pattern escape '\\'
                                  or exists (select 1 from ServiceSchedule s
                                             where s.tenantId = :tenantId and s.id = r.scheduleId
                                               and (lower(s.practitionerNameSnapshot) like :pattern escape '\\'
                                                    or lower(s.serviceNameSnapshot) like :pattern escape '\\'))))
              )
            """)
    org.springframework.data.domain.Page<Encounter> searchPage(
            @Param("tenantId") Long tenantId, @Param("organizationId") Long organizationId,
            @Param("orgWide") boolean orgWide, @Param("departmentId") Long departmentId,
            @Param("from") Instant from, @Param("to") Instant to,
            @Param("anyStatus") boolean anyStatus, @Param("status") EncounterStatus status,
            @Param("pattern") String pattern, @Param("residentIds") Collection<Long> residentIds,
            org.springframework.data.domain.Pageable pageable);
}
