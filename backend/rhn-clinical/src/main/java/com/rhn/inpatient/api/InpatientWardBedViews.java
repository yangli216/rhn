package com.rhn.inpatient.api;

import com.rhn.platform.dictionary.api.DictionaryBinding;
import io.swagger.v3.oas.annotations.media.Schema;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public final class InpatientWardBedViews {
    private InpatientWardBedViews() {
    }

    public record WardBedDirectoryView(List<WardArchiveView> wards) {
        public WardBedDirectoryView {
            wards = wards == null ? List.of() : List.copyOf(wards);
        }
    }

    public record WardArchiveView(
            Long id,
            long revision,
            String code,
            String name,
            @Schema(nullable = true) Long nursingDepartmentId,
            @Schema(nullable = true) String nursingDepartmentName,
            List<WardDepartmentLinkView> clinicalDepartments,
            int sortOrder,
            @DictionaryBinding("VIS_LOCATION_STATUS") String status,
            LocalDate validFrom,
            @Schema(nullable = true) LocalDate validTo,
            int roomCount,
            int totalBedCount,
            int occupiedBedCount,
            List<RoomArchiveView> rooms,
            List<BedArchiveView> beds) {
        public WardArchiveView {
            clinicalDepartments = clinicalDepartments == null ? List.of() : List.copyOf(clinicalDepartments);
            rooms = rooms == null ? List.of() : List.copyOf(rooms);
            beds = beds == null ? List.of() : List.copyOf(beds);
        }
    }

    public record WardDepartmentLinkView(
            Long departmentId,
            String departmentCode,
            String departmentName,
            long activeInpatientCount) {
    }

    public record RoomArchiveView(
            Long id,
            long locationRevision,
            long profileRevision,
            Long wardId,
            String code,
            String roomNo,
            @DictionaryBinding("VIS_INPATIENT_ROOM_TYPE") String roomType,
            @DictionaryBinding("VIS_INPATIENT_GENDER_RESTRICTION") String genderRestriction,
            int sortOrder,
            @DictionaryBinding("VIS_LOCATION_STATUS") String status,
            LocalDate validFrom,
            @Schema(nullable = true) LocalDate validTo,
            int totalBedCount,
            int occupiedBedCount) {
    }

    public record BedArchiveView(
            Long id,
            long locationRevision,
            long profileRevision,
            Long wardId,
            String wardName,
            Long roomId,
            String roomNo,
            String code,
            String bedNo,
            @DictionaryBinding("VIS_INPATIENT_BED_TYPE") String bedType,
            @DictionaryBinding("VIS_INPATIENT_GENDER_RESTRICTION") String genderRestriction,
            @DictionaryBinding("VIS_INPATIENT_BED_OPERATIONAL_STATUS") String operationalStatus,
            @DictionaryBinding("BED_DISPLAY_STATUS") String displayStatus,
            @DictionaryBinding("VIS_LOCATION_STATUS") String status,
            @DictionaryBinding("VIS_NURSING_GROUP") @Schema(nullable = true) String nursingGroupCode,
            @Schema(nullable = true) Long responsibleNurseId,
            @Schema(nullable = true) String responsibleNurseName,
            @Schema(nullable = true) Long chargeCatalogItemId,
            @Schema(nullable = true) String chargeCatalogItemName,
            @Schema(nullable = true) BigDecimal chargeUnitPrice,
            @Schema(nullable = true) String chargeCurrencyCode,
            boolean chargeItemValid,
            int sortOrder,
            LocalDate validFrom,
            @Schema(nullable = true) LocalDate validTo,
            boolean occupied,
            @Schema(nullable = true) Long episodeId,
            @Schema(nullable = true) Long residentId,
            @Schema(nullable = true) String residentName,
            @Schema(nullable = true) Instant occupiedAt) {
    }

    public record WardBedMaintenanceOptionsView(
            List<WardDepartmentOptionView> nursingDepartments,
            List<WardDepartmentOptionView> clinicalDepartments,
            List<ResponsibleNurseOptionView> responsibleNurses,
            List<BedChargeItemOptionView> chargeItems) {
        public WardBedMaintenanceOptionsView {
            nursingDepartments = nursingDepartments == null ? List.of() : List.copyOf(nursingDepartments);
            clinicalDepartments = clinicalDepartments == null ? List.of() : List.copyOf(clinicalDepartments);
            responsibleNurses = responsibleNurses == null ? List.of() : List.copyOf(responsibleNurses);
            chargeItems = chargeItems == null ? List.of() : List.copyOf(chargeItems);
        }
    }

    public record WardDepartmentOptionView(
            Long id,
            String code,
            String name) {
    }

    public record ResponsibleNurseOptionView(
            Long practitionerId,
            String name,
            @Schema(nullable = true) String positionName) {
    }

    public record BedChargeItemOptionView(
            Long id,
            String name,
            String unitCode,
            BigDecimal unitPrice,
            String currencyCode) {
    }

    public record BatchCreateBedsResultView(
            int createdCount,
            List<BedArchiveView> beds) {
        public BatchCreateBedsResultView {
            beds = beds == null ? List.of() : List.copyOf(beds);
        }
    }
}
