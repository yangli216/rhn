package com.rhn.pharmacy.api;

import com.rhn.platform.dictionary.api.DictionaryBinding;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

public final class WardMedicationReturnViews {
    private WardMedicationReturnViews() {
    }

    public record ReturnableMedicationLineView(
            Long originalDispenseId, Long originalDispenseLineId, Long requestId,
            Long residentId, Long encounterId, Long stockSiteId, Long nursingUnitDepartmentId,
            String medicationName, BigDecimal issuedQuantity, BigDecimal returnedQuantity,
            BigDecimal consumedQuantity, BigDecimal pendingReturnQuantity,
            BigDecimal returnableQuantity, String unitCode, BigDecimal baseQuantityFactor,
            String baseUnitCode,
            // 发药操作没有面向用户的业务编号（见 docs/ai/business-numbering.md），核对依据为病区签收的
            // 配送交接单号、发药时间和发药药房名称。
            String deliveryNo, Instant dispensedAt, String stockSiteName) {
    }

    public record WardMedicationReturnLineView(
            Long id, Long requestId, Long originalDispenseId, Long originalDispenseLineId,
            Long dispenseTaskLineId, String medicationName, BigDecimal requestedQuantity,
            String unitCode, BigDecimal requestedBaseQuantity, String baseUnitCode,
            @DictionaryBinding("SUP_RETURN_DISPOSITION") String disposition, Long stockReturnId, Long returnDispenseId,
            String deliveryNo, Instant dispensedAt, String stockSiteName) {
    }

    public record WardMedicationReturnEventView(
            Long id, @DictionaryBinding("SUP_WARD_RETURN_EVENT_TYPE") String eventType, @DictionaryBinding("SUP_WARD_RETURN_STATUS") String fromStatus, @DictionaryBinding("SUP_WARD_RETURN_STATUS") String toStatus,
            String commandCode, Instant occurredAt, Long occurredBy, String note) {
    }

    public record WardMedicationReturnRequestView(
            Long id, long revision, String requestNo, @DictionaryBinding("SUP_WARD_RETURN_STATUS") String status,
            Long organizationId, Long stockSiteId, Long nursingUnitDepartmentId,
            Long residentId, Long encounterId, Instant requestedAt, Long requestedBy,
            String requestNote, Instant handedOverAt, Long handedOverBy, String handoverNote,
            Instant receivedAt, Long receivedBy, Long processorPractitionerId,
            Long processorAssignmentId, String receiptNote,
            List<WardMedicationReturnLineView> lines,
            List<WardMedicationReturnEventView> events) {
        public WardMedicationReturnRequestView {
            lines = List.copyOf(lines);
            events = List.copyOf(events);
        }
    }
}
