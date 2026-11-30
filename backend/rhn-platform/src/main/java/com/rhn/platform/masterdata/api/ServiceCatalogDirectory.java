package com.rhn.platform.masterdata.api;

import java.time.LocalDate;

/** Minimal service item contract available to scheduling and other business modules. */
public interface ServiceCatalogDirectory {
    /** Direct catalog/institution name and code matches must not be truncated by UI result limits. */
    java.util.List<MasterDataViews.ServiceView> searchOrderableServices(String query, String serviceType,
                                                                      Long organizationId, LocalDate businessDate);

    java.util.List<MasterDataViews.ServiceView> findOrderableServicesByIds(java.util.Collection<Long> serviceIds,
                                                                        Long organizationId, LocalDate businessDate);

    ServiceCatalogSnapshot requireActiveService(Long tenantId, Long catalogItemId, LocalDate businessDate);

    /**
     * Resolves a service that can be used as the clinical subject of an
     * outpatient schedule. Diagnostic, treatment and other merely outpatient
     * applicable items are intentionally excluded.
     */
    ServiceCatalogSnapshot requireSchedulableOutpatientService(Long tenantId, Long organizationId,
                                                               Long catalogItemId, LocalDate businessDate);

    /** 查询当前机构有效且已定价的床位费收费项目候选。 */
    default java.util.List<MasterDataViews.ServiceView> searchBedChargeServices(
            String query, Long organizationId, LocalDate businessDate) {
        return java.util.List.of();
    }

    record ServiceCatalogSnapshot(Long id, String code, String name, String unitCode,
                                  String serviceType, LocalDate validFrom, LocalDate validTo) {}
}
