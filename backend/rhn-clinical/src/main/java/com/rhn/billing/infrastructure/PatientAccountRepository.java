package com.rhn.billing.infrastructure;

import com.rhn.billing.domain.PatientAccount;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Collection;

public interface PatientAccountRepository extends JpaRepository<PatientAccount, Long> {
    Optional<PatientAccount> findByTenantIdAndEncounterIdAndCurrencyCode(Long tenantId, Long encounterId,
                                                                         String currencyCode);
    Optional<PatientAccount> findByIdAndTenantId(Long id, Long tenantId);
    List<PatientAccount> findTop200ByTenantIdAndOrganizationIdAndAccountTypeAndEncounterIdIsNotNullOrderByOpenedAtDesc(
            Long tenantId, Long organizationId, String accountType);
    /**
     * 已结算就诊候选账户分页：只表达 SETTLED 的数据库可判定必要条件（存在收费、无未开票收费、账本余额为 0），
     * 不判定依赖发药目录的“未匹配发药事件”，由调用方对当前页再按 worklist 口径确认。
     * keywordFiltered 为 true 时按居民或就诊 id 集合命中（均由调用方经目录反查，空集合传 -1）。
     */
    @Query(value = """
            select a from PatientAccount a
             where a.tenantId = :tenantId and a.organizationId = :organizationId
               and a.accountType = 'OUTPATIENT' and a.encounterId is not null
               and a.openedAt >= :from and a.openedAt < :to
               and (:keywordFiltered = false or a.residentId in :residentIds or a.encounterId in :encounterIds)
               and exists (select 1 from ChargeItem c where c.tenantId = a.tenantId and c.patientAccountId = a.id)
               and not exists (select 1 from ChargeItem c where c.tenantId = a.tenantId and c.patientAccountId = a.id
                               and not exists (select 1 from InvoiceLine l
                                                where l.tenantId = c.tenantId and l.chargeItemId = c.id))
               and coalesce((select sum(case when e.direction = 'DEBIT' then e.amount else -e.amount end)
                               from LedgerEntry e where e.tenantId = a.tenantId and e.patientAccountId = a.id), 0) = 0
             order by a.openedAt desc, a.id desc
            """, countQuery = """
            select count(a) from PatientAccount a
             where a.tenantId = :tenantId and a.organizationId = :organizationId
               and a.accountType = 'OUTPATIENT' and a.encounterId is not null
               and a.openedAt >= :from and a.openedAt < :to
               and (:keywordFiltered = false or a.residentId in :residentIds or a.encounterId in :encounterIds)
               and exists (select 1 from ChargeItem c where c.tenantId = a.tenantId and c.patientAccountId = a.id)
               and not exists (select 1 from ChargeItem c where c.tenantId = a.tenantId and c.patientAccountId = a.id
                               and not exists (select 1 from InvoiceLine l
                                                where l.tenantId = c.tenantId and l.chargeItemId = c.id))
               and coalesce((select sum(case when e.direction = 'DEBIT' then e.amount else -e.amount end)
                               from LedgerEntry e where e.tenantId = a.tenantId and e.patientAccountId = a.id), 0) = 0
            """)
    Page<PatientAccount> findSettledCandidatePage(
            @Param("tenantId") Long tenantId, @Param("organizationId") Long organizationId,
            @Param("from") Instant from, @Param("to") Instant to,
            @Param("keywordFiltered") boolean keywordFiltered,
            @Param("residentIds") Collection<Long> residentIds, @Param("encounterIds") Collection<Long> encounterIds,
            Pageable pageable);
    List<PatientAccount> findByTenantIdAndEncounterIdIn(Long tenantId, Collection<Long> encounterIds);
    List<PatientAccount> findByTenantIdAndIdIn(Long tenantId, Collection<Long> accountIds);

    /** 机构下在用币种（仅取去重值），避免为取币种装载全部账户。 */
    @Query("""
            select distinct a.currencyCode from PatientAccount a
             where a.tenantId = :tenantId and a.organizationId = :organizationId
            """)
    List<String> findCurrencyCodesByOrganization(@Param("tenantId") Long tenantId,
                                                 @Param("organizationId") Long organizationId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select a from PatientAccount a where a.id = :id and a.tenantId = :tenantId")
    Optional<PatientAccount> lockByIdAndTenantId(@Param("id") Long id, @Param("tenantId") Long tenantId);
}
