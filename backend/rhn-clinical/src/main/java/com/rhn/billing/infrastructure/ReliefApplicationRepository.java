package com.rhn.billing.infrastructure;

import com.rhn.billing.domain.ReliefApplication;
import com.rhn.billing.domain.ReliefSponsor;
import com.rhn.billing.domain.ReliefTiming;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface ReliefApplicationRepository extends JpaRepository<ReliefApplication, Long> {
    Optional<ReliefApplication> findByTenantIdAndCommandCode(Long tenantId, String commandCode);
    List<ReliefApplication> findByTenantIdAndSettlementIdOrderByCreatedAtAscIdAsc(Long tenantId, Long settlementId);
    List<ReliefApplication> findByTenantIdAndReversesApplicationId(Long tenantId, Long reversesApplicationId);

    /**
     * 减免明细筛选条件（机构、时间段、政策、承担主体、时机，另含人工核定、仅已结算与关键字）。
     * 冲销记录的人工核定与核定依据取自被冲销的原减免；关键字为已转义的小写 like 模式，居民字段由 residentIds 反查传入。
     */
    String RECORD_FILTER = """
            a.tenantId = :tenantId and a.organizationId = :organizationId
              and a.createdAt >= :start and a.createdAt < :end
              and (:policyId is null or a.policyId = :policyId)
              and (:sponsor is null or a.sponsor = :sponsor)
              and (:timing is null or a.timing = :timing)
              and (:manualOnly = false
                   or (a.reversesApplicationId is null and a.manualReason is not null)
                   or exists (select 1 from ReliefApplication mo where mo.id = a.reversesApplicationId
                              and mo.manualReason is not null))
              and (:settledOnly = false
                   or exists (select 1 from Settlement ss where ss.id = a.settlementId
                              and ss.status = com.rhn.billing.domain.SettlementStatus.SETTLED))
              and (:keywordEmpty = true
                   or a.residentId in :residentIds
                   or exists (select 1 from Settlement ks where ks.id = a.settlementId
                              and lower(ks.settlementNo) like :pattern escape '\\')
                   or exists (select 1 from ReliefApplication ko, Settlement kos
                              where ko.id = a.reversesApplicationId and kos.id = ko.settlementId
                              and lower(kos.settlementNo) like :pattern escape '\\')
                   or exists (select 1 from ReliefPolicy kp where kp.id = a.policyId
                              and (lower(kp.name) like :pattern escape '\\' or lower(kp.code) like :pattern escape '\\'))
                   or exists (select 1 from ReliefPolicyVersion kv where kv.id = a.policyVersionId
                              and lower(kv.payerName) like :pattern escape '\\')
                   or (a.reversesApplicationId is null and lower(a.manualEvidence) like :pattern escape '\\')
                   or exists (select 1 from ReliefApplication ke where ke.id = a.reversesApplicationId
                              and lower(ke.manualEvidence) like :pattern escape '\\'))
            """;

    @Query(value = "select a from ReliefApplication a where " + RECORD_FILTER + " order by a.createdAt desc, a.id desc",
            countQuery = "select count(a) from ReliefApplication a where " + RECORD_FILTER)
    Page<ReliefApplication> searchRecordPage(
            @Param("tenantId") Long tenantId, @Param("organizationId") Long organizationId,
            @Param("start") Instant start, @Param("end") Instant end, @Param("policyId") Long policyId,
            @Param("sponsor") ReliefSponsor sponsor, @Param("timing") ReliefTiming timing,
            @Param("manualOnly") boolean manualOnly, @Param("settledOnly") boolean settledOnly,
            @Param("keywordEmpty") boolean keywordEmpty, @Param("pattern") String pattern,
            @Param("residentIds") Collection<Long> residentIds, Pageable pageable);

    /**
     * 按政策与承担方名称汇总：[政策ID, 承担方名称(空为''), 减免笔数, 冲销笔数, 减免患者数, 减免额, 冲销额(负数), 代表记录ID(最大)]。
     */
    @Query("select a.policyId, coalesce(pv.payerName, ''), "
            + "count(case when a.reversesApplicationId is null then 1 end), "
            + "count(case when a.reversesApplicationId is not null then 1 end), "
            + "count(distinct case when a.reversesApplicationId is null then a.residentId end), "
            + "sum(case when a.reversesApplicationId is null then a.reliefAmount end), "
            + "sum(case when a.reversesApplicationId is not null then a.reliefAmount end), "
            + "max(a.id) "
            + "from ReliefApplication a left join ReliefPolicyVersion pv on pv.id = a.policyVersionId "
            + "where " + RECORD_FILTER + " group by a.policyId, coalesce(pv.payerName, '')")
    List<Object[]> summarizeRecords(
            @Param("tenantId") Long tenantId, @Param("organizationId") Long organizationId,
            @Param("start") Instant start, @Param("end") Instant end, @Param("policyId") Long policyId,
            @Param("sponsor") ReliefSponsor sponsor, @Param("timing") ReliefTiming timing,
            @Param("manualOnly") boolean manualOnly, @Param("settledOnly") boolean settledOnly,
            @Param("keywordEmpty") boolean keywordEmpty, @Param("pattern") String pattern,
            @Param("residentIds") Collection<Long> residentIds);

    /** 全部命中记录的总计：[减免额, 冲销额(负数), 减免患者数]。 */
    @Query("select sum(case when a.reversesApplicationId is null then a.reliefAmount end), "
            + "sum(case when a.reversesApplicationId is not null then a.reliefAmount end), "
            + "count(distinct case when a.reversesApplicationId is null then a.residentId end) "
            + "from ReliefApplication a where " + RECORD_FILTER)
    List<Object[]> totalizeRecords(
            @Param("tenantId") Long tenantId, @Param("organizationId") Long organizationId,
            @Param("start") Instant start, @Param("end") Instant end, @Param("policyId") Long policyId,
            @Param("sponsor") ReliefSponsor sponsor, @Param("timing") ReliefTiming timing,
            @Param("manualOnly") boolean manualOnly, @Param("settledOnly") boolean settledOnly,
            @Param("keywordEmpty") boolean keywordEmpty, @Param("pattern") String pattern,
            @Param("residentIds") Collection<Long> residentIds);
}
