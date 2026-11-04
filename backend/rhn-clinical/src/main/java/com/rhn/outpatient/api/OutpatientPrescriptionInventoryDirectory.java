package com.rhn.outpatient.api;

import com.rhn.platform.dictionary.api.DictionaryBinding;
import com.rhn.platform.masterdata.api.MasterDataDictionaryCodes;
import com.rhn.platform.masterdata.api.MasterDataViews.MedicationProductView;

import java.math.BigDecimal;
import java.util.List;

/**
 * 门诊处方开立专属药房库存协同接口。
 * 提供就诊科室路由解析、有库存开药目录检索、处方开立前置冻结及撤销释放。
 */
public interface OutpatientPrescriptionInventoryDirectory {

    /**
     * 根据当前门诊就诊科室路由的发药药房，检索有效且有可用库存（quantityAvailable > 0）的开方药品。
     * 返回条数受界面搜索偏好限制，不可用于判断唯一候选。
     */
    List<OrderableMedicationView> findOrderableMedications(Long tenantId, Long organizationId, Long departmentId, String query);

    /**
     * 用于业务匹配的候选全集：直接名称、编码及业务字段匹配不受界面条数上限截断。
     * 路由、目录、包装校验与界面查询一致；保留不足一个库存包装的正数基本单位库存，
     * 调用方须按实际请求包装和数量核对可用量。额外拼音/模糊命中仍遵循搜索偏好。
     */
    List<OrderableMedicationView> findOrderableMedicationCandidates(Long tenantId, Long organizationId,
                                                                   Long departmentId, String query);

    /**
     * 批量关键词检索：模板/历史导入等多药品场景一次请求，复用同一次库存与目录扫描。
     * 每个关键词的结果与 {@link #findOrderableMedications} 完全一致（含界面条数上限）。
     */
    java.util.Map<String, List<OrderableMedicationView>> findOrderableMedicationsBatch(Long tenantId, Long organizationId,
                                                                                       Long departmentId,
                                                                                       java.util.List<String> queries);

    /** Exact, read-only availability at the pharmacy selected by the current outpatient routing rules. */
    MedicationAvailabilityView inspectMedicationAvailability(Long tenantId, Long organizationId, Long departmentId,
                                                              Long catalogItemId, Long packageId);

    /** Checks exactly the requested package; null explicitly means product base units, never a stock default package. */
    MedicationAvailabilityView inspectMedicationAvailabilityForExactPackage(Long tenantId, Long organizationId,
                                                                           Long departmentId, Long catalogItemId, Long packageId);

    /** Authoritative destination for split preview and ordering; never supplies an invented default pharmacy. */
    DispensingPharmacy requireDispensingPharmacy(Long tenantId, Long organizationId, Long departmentId,
                                                String medicationType, java.time.LocalDate businessDate);

    record DispensingPharmacy(Long id, String name) {}

    /** Read-only draft display; a missing/invalid route stays unknown without aborting the read transaction. */
    java.util.Optional<DispensingPharmacy> findDispensingPharmacy(Long tenantId, Long organizationId, Long departmentId,
                                                                String medicationType, java.time.LocalDate businessDate);

    /** Saved reservation destinations, including released historical reservations. Never re-routes an opened order. */
    java.util.Map<Long, DispensingPharmacy> savedDispensingPharmacies(Long tenantId, java.util.Set<Long> requestIds);

    /**
     * 门诊处方提交时，针对路由药房执行库存预留冻结。
     */
    PrescriptionFreezeResult freezePrescription(PrescriptionFreezeCommand command);

    /**
     * 门诊处方作废或撤销时，释放已冻结的库存。
     */
    void releasePrescription(PrescriptionReleaseCommand command);

    /**
     * 删除处方内单条药品时只释放该药品的冻结，同处方其他药品的冻结保持不变。无有效冻结时不做任何事。
     */
    void releasePrescriptionRequest(PrescriptionRequestReleaseCommand command);

    record PrescriptionRequestReleaseCommand(
            Long tenantId,
            Long prescriptionId,
            Long requestId,
            String reason,
            Long actorId
    ) {}

    record OrderableMedicationView(
            Long id,
            Long revision,
            Long itemTypeId,
            Long itemMasterId,
            String code,
            String name,
            String aliasName,
            @DictionaryBinding(MasterDataDictionaryCodes.MEDICATION_TYPE) String sdMedicationType,
            @DictionaryBinding(MasterDataDictionaryCodes.DOSE_FORM) String sdDoseForm,
            String preparationSpec,
            String preparationUnit,
            BigDecimal strengthValue,
            String strengthUnit,
            @DictionaryBinding(MasterDataDictionaryCodes.STORAGE_TYPE) String sdStorageType,
            boolean prescriptionDrug,
            boolean essentialDrug,
            boolean antimicrobial,
            @DictionaryBinding(MasterDataDictionaryCodes.ANTIMICROBIAL_LEVEL) String sdAntimicrobialLevel,
            boolean skinTestRequired,
            BigDecimal defaultDose,
            String defaultDoseUnit,
            String defaultRoute,
            Long defaultFrequencyId,
            String defaultFrequency,
            boolean chronicDiseaseDrug,
            boolean singleOrder,
            @DictionaryBinding(MasterDataDictionaryCodes.STATUS) String sdStatus,
            Long stockSiteId,
            String stockSiteName,
            Long stockItemId,
            BigDecimal availableBaseQuantity,
            BigDecimal availablePackageQuantity,
            String baseUnitCode,
            String packageUnitName,
            BigDecimal packageFactor,
            List<MedicationProductView> products
    ) {}

    record MedicationAvailabilityView(
            boolean routeConfigured,
            Long stockSiteId,
            String stockSiteName,
            boolean stockItemConfigured,
            Long stockItemId,
            Long effectivePackageId,
            String packageUnitCode,
            BigDecimal packageFactor,
            BigDecimal availableBaseQuantity,
            BigDecimal availablePackageQuantity
    ) {}

    record PrescriptionFreezeCommand(
            Long tenantId,
            Long organizationId,
            Long departmentId,
            Long encounterId,
            Long prescriptionId,
            List<PrescriptionItemFreezeRequest> items,
            Long actorId
    ) {}

    record PrescriptionItemFreezeRequest(
            Long requestId,
            Long catalogItemId,
            Long packageId,
            BigDecimal packageQuantity,
            String unitName,
            BigDecimal baseQuantity,
            String baseUnitCode
    ) {}

    record PrescriptionFreezeResult(
            Long prescriptionId,
            String reservationGroupCode,
            int totalItemsFrozen,
            boolean success
    ) {}

    record PrescriptionReleaseCommand(
            Long tenantId,
            Long encounterId,
            Long prescriptionId,
            String reason,
            Long actorId
    ) {}
}
