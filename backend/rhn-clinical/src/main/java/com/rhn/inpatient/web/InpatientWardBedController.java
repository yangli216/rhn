package com.rhn.inpatient.web;

import com.rhn.inpatient.api.InpatientPermissions;
import com.rhn.inpatient.api.InpatientWardBedViews.BatchCreateBedsResultView;
import com.rhn.inpatient.api.InpatientWardBedViews.BedArchiveView;
import com.rhn.inpatient.api.InpatientWardBedViews.BedChargeItemOptionView;
import com.rhn.inpatient.api.InpatientWardBedViews.RoomArchiveView;
import com.rhn.inpatient.api.InpatientWardBedViews.WardArchiveView;
import com.rhn.inpatient.api.InpatientWardBedViews.WardBedDirectoryView;
import com.rhn.inpatient.api.InpatientWardBedViews.WardBedMaintenanceOptionsView;
import com.rhn.inpatient.application.InpatientWardBedService;
import com.rhn.inpatient.application.InpatientWardBedService.BatchCreateBedsCommand;
import com.rhn.inpatient.application.InpatientWardBedService.CreateBedCommand;
import com.rhn.inpatient.application.InpatientWardBedService.CreateRoomCommand;
import com.rhn.inpatient.application.InpatientWardBedService.SaveWardCommand;
import com.rhn.inpatient.application.InpatientWardBedService.UpdateBedCommand;
import com.rhn.inpatient.application.InpatientWardBedService.UpdateRoomCommand;
import com.rhn.inpatient.application.InpatientWardBedService.UpdateWardCommand;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.List;

/** 设置中心「病区床位维护」专用接口，独立使用 INPATIENT.BED_ARCHIVE.MANAGE 权限。 */
@RestController
@RequestMapping("/api/inpatient/ward-beds")
@PreAuthorize(InpatientPermissions.BED_ARCHIVE_MANAGE)
public class InpatientWardBedController {
    private final InpatientWardBedService service;

    public InpatientWardBedController(InpatientWardBedService service) {
        this.service = service;
    }

    @GetMapping
    WardBedDirectoryView directory() {
        return service.directory();
    }

    @GetMapping("/options")
    WardBedMaintenanceOptionsView options() {
        return service.options();
    }

    @GetMapping("/charge-items")
    List<BedChargeItemOptionView> searchChargeItems(@RequestParam(required = false) String query) {
        return service.searchChargeItems(query);
    }

    @PostMapping("/wards")
    @ResponseStatus(HttpStatus.CREATED)
    WardArchiveView createWard(@Valid @RequestBody CreateWardRequest input) {
        return service.createWard(new SaveWardCommand(
                input.code(), input.name(), input.nursingDepartmentId(), input.clinicalDepartmentIds(),
                input.sortOrder(), input.status(), input.validFrom(), input.validTo()));
    }

    @PutMapping("/wards/{wardId}")
    WardArchiveView updateWard(@PathVariable Long wardId, @Valid @RequestBody UpdateWardRequest input) {
        return service.updateWard(wardId, new UpdateWardCommand(
                input.expectedRevision(), input.code(), input.name(), input.nursingDepartmentId(),
                input.clinicalDepartmentIds(), input.sortOrder(), input.status(),
                input.validFrom(), input.validTo()));
    }

    @PutMapping("/wards/{wardId}/departments")
    WardArchiveView saveWardDepartments(
            @PathVariable Long wardId, @Valid @RequestBody SaveWardDepartmentsRequest input) {
        return service.saveWardDepartments(wardId, input.expectedRevision(), input.clinicalDepartmentIds());
    }

    @PostMapping("/wards/{wardId}/status")
    WardArchiveView changeWardStatus(
            @PathVariable Long wardId, @Valid @RequestBody WardArchiveStatusRequest input) {
        return service.changeWardStatus(wardId, input.expectedRevision(), input.status());
    }

    @PostMapping("/rooms")
    @ResponseStatus(HttpStatus.CREATED)
    RoomArchiveView createRoom(@Valid @RequestBody CreateRoomRequest input) {
        return service.createRoom(new CreateRoomCommand(
                input.wardId(), input.roomNo(), input.roomType(), input.genderRestriction(),
                input.sortOrder(), input.status(), input.validFrom(), input.validTo()));
    }

    @PutMapping("/rooms/{roomId}")
    RoomArchiveView updateRoom(@PathVariable Long roomId, @Valid @RequestBody UpdateRoomRequest input) {
        return service.updateRoom(roomId, new UpdateRoomCommand(
                input.expectedLocationRevision(), input.expectedProfileRevision(),
                input.wardId(), input.roomNo(), input.roomType(), input.genderRestriction(),
                input.sortOrder(), input.status(), input.validFrom(), input.validTo()));
    }

    @PostMapping("/rooms/{roomId}/status")
    RoomArchiveView changeRoomStatus(
            @PathVariable Long roomId, @Valid @RequestBody RoomArchiveStatusRequest input) {
        return service.changeRoomStatus(
                roomId, input.expectedLocationRevision(), input.expectedProfileRevision(), input.status());
    }

    @PostMapping("/beds")
    @ResponseStatus(HttpStatus.CREATED)
    BedArchiveView createBed(@Valid @RequestBody CreateBedRequest input) {
        return service.createBed(new CreateBedCommand(
                input.roomId(), input.bedNo(), input.bedType(), input.genderRestriction(),
                input.chargeCatalogItemId(), input.responsibleNurseId(), input.nursingGroupCode(),
                input.sortOrder(), input.status(), input.validFrom(), input.validTo()));
    }

    @PutMapping("/beds/{bedId}")
    BedArchiveView updateBed(@PathVariable Long bedId, @Valid @RequestBody UpdateBedRequest input) {
        return service.updateBed(bedId, new UpdateBedCommand(
                input.expectedLocationRevision(), input.expectedProfileRevision(),
                input.roomId(), input.bedNo(), input.bedType(), input.genderRestriction(),
                input.chargeCatalogItemId(), input.responsibleNurseId(), input.nursingGroupCode(),
                input.sortOrder(), input.status(), input.validFrom(), input.validTo()));
    }

    @PostMapping("/beds/{bedId}/status")
    BedArchiveView changeBedArchiveStatus(
            @PathVariable Long bedId, @Valid @RequestBody BedArchiveStatusRequest input) {
        return service.changeBedArchiveStatus(
                bedId, input.expectedLocationRevision(), input.expectedProfileRevision(), input.status());
    }

    @PostMapping("/beds/batch")
    @ResponseStatus(HttpStatus.CREATED)
    BatchCreateBedsResultView batchCreateBeds(@Valid @RequestBody BatchCreateBedsRequest input) {
        return service.batchCreateBeds(new BatchCreateBedsCommand(
                input.roomId(), input.prefix(), input.startNo(), input.endNo(), input.padWidth(),
                input.bedType(), input.genderRestriction(), input.chargeCatalogItemId(),
                input.responsibleNurseId(), input.nursingGroupCode(), input.validFrom(), input.validTo()));
    }

    public record CreateWardRequest(
            @NotBlank @Size(max = 64) String code,
            @NotBlank @Size(max = 200) String name,
            @NotNull Long nursingDepartmentId,
            List<Long> clinicalDepartmentIds,
            @Min(0) Integer sortOrder,
            @Pattern(regexp = "ACTIVE|INACTIVE") @Schema(nullable = true) String status,
            @Schema(nullable = true) LocalDate validFrom,
            @Schema(nullable = true) LocalDate validTo) {
    }

    public record UpdateWardRequest(
            @NotNull Long expectedRevision,
            @NotBlank @Size(max = 64) String code,
            @NotBlank @Size(max = 200) String name,
            @NotNull Long nursingDepartmentId,
            List<Long> clinicalDepartmentIds,
            @Min(0) Integer sortOrder,
            @Pattern(regexp = "ACTIVE|INACTIVE") @Schema(nullable = true) String status,
            @Schema(nullable = true) LocalDate validFrom,
            @Schema(nullable = true) LocalDate validTo) {
    }

    public record SaveWardDepartmentsRequest(
            @NotNull Long expectedRevision,
            @NotNull List<Long> clinicalDepartmentIds) {
    }

    public record WardArchiveStatusRequest(
            @NotNull Long expectedRevision,
            @NotBlank @Pattern(regexp = "ACTIVE|INACTIVE") String status) {
    }

    public record CreateRoomRequest(
            @NotNull Long wardId,
            @NotBlank @Size(max = 200) String roomNo,
            @NotBlank @Pattern(regexp = "ORDINARY|SINGLE|ISOLATION|RESCUE") String roomType,
            @NotBlank @Pattern(regexp = "ANY|1|2") String genderRestriction,
            @Min(0) Integer sortOrder,
            @Pattern(regexp = "ACTIVE|INACTIVE") @Schema(nullable = true) String status,
            @Schema(nullable = true) LocalDate validFrom,
            @Schema(nullable = true) LocalDate validTo) {
    }

    public record UpdateRoomRequest(
            @NotNull Long expectedLocationRevision,
            @NotNull Long expectedProfileRevision,
            @Schema(nullable = true) Long wardId,
            @NotBlank @Size(max = 200) String roomNo,
            @NotBlank @Pattern(regexp = "ORDINARY|SINGLE|ISOLATION|RESCUE") String roomType,
            @NotBlank @Pattern(regexp = "ANY|1|2") String genderRestriction,
            @Min(0) Integer sortOrder,
            @Pattern(regexp = "ACTIVE|INACTIVE") @Schema(nullable = true) String status,
            @Schema(nullable = true) LocalDate validFrom,
            @Schema(nullable = true) LocalDate validTo) {
    }

    public record RoomArchiveStatusRequest(
            @NotNull Long expectedLocationRevision,
            @NotNull Long expectedProfileRevision,
            @NotBlank @Pattern(regexp = "ACTIVE|INACTIVE") String status) {
    }

    public record CreateBedRequest(
            @NotNull Long roomId,
            @NotBlank @Size(max = 200) String bedNo,
            @NotBlank @Pattern(regexp = "PHYSICAL|EXTRA|VIRTUAL|HOME") String bedType,
            @NotBlank @Pattern(regexp = "ANY|1|2") String genderRestriction,
            @NotNull Long chargeCatalogItemId,
            @Schema(nullable = true) Long responsibleNurseId,
            @Size(max = 64) @Schema(nullable = true) String nursingGroupCode,
            @Min(0) Integer sortOrder,
            @Pattern(regexp = "ACTIVE|INACTIVE") @Schema(nullable = true) String status,
            @Schema(nullable = true) LocalDate validFrom,
            @Schema(nullable = true) LocalDate validTo) {
    }

    public record UpdateBedRequest(
            @NotNull Long expectedLocationRevision,
            @NotNull Long expectedProfileRevision,
            @Schema(nullable = true) Long roomId,
            @NotBlank @Size(max = 200) String bedNo,
            @NotBlank @Pattern(regexp = "PHYSICAL|EXTRA|VIRTUAL|HOME") String bedType,
            @NotBlank @Pattern(regexp = "ANY|1|2") String genderRestriction,
            @NotNull Long chargeCatalogItemId,
            @Schema(nullable = true) Long responsibleNurseId,
            @Size(max = 64) @Schema(nullable = true) String nursingGroupCode,
            @Min(0) Integer sortOrder,
            @Pattern(regexp = "ACTIVE|INACTIVE") @Schema(nullable = true) String status,
            @Schema(nullable = true) LocalDate validFrom,
            @Schema(nullable = true) LocalDate validTo) {
    }

    public record BedArchiveStatusRequest(
            @NotNull Long expectedLocationRevision,
            @NotNull Long expectedProfileRevision,
            @NotBlank @Pattern(regexp = "ACTIVE|INACTIVE") String status) {
    }

    public record BatchCreateBedsRequest(
            @NotNull Long roomId,
            @Size(max = 32) @Schema(nullable = true) String prefix,
            @NotNull @Min(1) Integer startNo,
            @NotNull @Min(1) Integer endNo,
            @Min(1) @Max(6) @Schema(nullable = true) Integer padWidth,
            @NotBlank @Pattern(regexp = "PHYSICAL|EXTRA|VIRTUAL|HOME") String bedType,
            @NotBlank @Pattern(regexp = "ANY|1|2") String genderRestriction,
            @NotNull Long chargeCatalogItemId,
            @Schema(nullable = true) Long responsibleNurseId,
            @Size(max = 64) @Schema(nullable = true) String nursingGroupCode,
            @Schema(nullable = true) LocalDate validFrom,
            @Schema(nullable = true) LocalDate validTo) {
    }
}
