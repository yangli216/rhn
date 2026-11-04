package com.rhn.outpatient.ordering;

import com.rhn.platform.dictionary.api.DictionaryBinding;
import com.rhn.platform.masterdata.api.MasterDataDictionaryCodes;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

record MedicationRequestResponse(
        Long id, long revision, Long residentId, Long encounterId, String requestNo, String prescriptionNo, String status,
        Long prescriptionId, Long parentRequestId, Long catalogItemId, Long medicationId, Long packageId,
        Long performerOrganizationId, Long performerDepartmentId, LocalDate businessDate,
        Instant authoredAt, Long authoredBy, String reason,
        String itemCode, String itemName, String localCode, String localName,
        Long adoptionId, Long adoptionRevision,
        Long priceId, Long priceRevision,
        @DictionaryBinding(MasterDataDictionaryCodes.PRICE_TYPE) String priceType,
        BigDecimal unitPrice,
        BigDecimal priceQuantity, BigDecimal totalAmount, String currencyCode,
        String medicationCode, String medicationName,
        @DictionaryBinding(MasterDataDictionaryCodes.MEDICATION_TYPE) String medicationType,
        String manufacturerName,
        @DictionaryBinding(MasterDataDictionaryCodes.DOSE_FORM) String doseForm,
        String preparationSpec, String preparationUnit, boolean skinTestRequired,
        boolean skinTestExempt, String skinTestExemptReason, Long exemptEvidenceEventId,
        boolean antimicrobial,
        @DictionaryBinding(MasterDataDictionaryCodes.ANTIMICROBIAL_LEVEL) String antimicrobialLevel,
        BigDecimal doseValue, String doseUnit, Long routeId, String routeCode, String routeName,
        String routeExecutionType, String frequencyCode,
        Long frequencyId, String frequencyName, JsonNode frequencyRule,
        BigDecimal durationValue, String durationUnit,
        BigDecimal quantity, String quantityUnit, BigDecimal baseQuantity, String baseUnit,
        BigDecimal packageFactor, String packageUnitName, String packageSpec,
        boolean substitutionAllowed, boolean selfProvided, String medicationInstruction,
        Long stockSiteId, String stockSiteName, String stockSiteSource,
        JsonNode medicationSnapshot, JsonNode itemAttributeSnapshot, String itemAttributeHash,
        Instant itemAttributeResolvedAt, JsonNode standardMappings,
        Instant cancelledAt, Long cancelledBy, String cancelReason,
        /** Why an ACTIVE request can no longer be cancelled (already dispensed or executed); null when it can. */
        String cancelBlockedReason,
        /** 不能直接修改的原因（已撤销、已发药或已缴费）；为空表示可以作为“修改”替换为新医嘱。 */
        String editBlockedReason,
        /** 可物理删除：未签署，或简单模式下已生效且执行模块未接收、未进结算单。为 false 时界面显示“撤销”。 */
        boolean deletable) {}
