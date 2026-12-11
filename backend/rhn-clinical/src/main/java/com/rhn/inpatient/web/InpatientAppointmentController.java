package com.rhn.inpatient.web;

import com.rhn.inpatient.api.InpatientAppointmentViews.AppointmentOptionsView;
import com.rhn.inpatient.api.InpatientAppointmentViews.InpatientAppointmentView;
import com.rhn.inpatient.application.InpatientAppointmentService;
import com.rhn.inpatient.application.InpatientAppointmentService.CancelAppointmentCommand;
import com.rhn.inpatient.application.InpatientAppointmentService.CreateAppointmentCommand;
import com.rhn.inpatient.application.InpatientAppointmentService.DiagnosisInputCommand;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.List;

@RestController
@RequestMapping("/api/inpatient/appointments")
public class InpatientAppointmentController {
    private final InpatientAppointmentService service;

    public InpatientAppointmentController(InpatientAppointmentService service) {
        this.service = service;
    }

    @GetMapping("/options")
    @PreAuthorize("hasAnyAuthority('INPATIENT.APPOINTMENT.CREATE','INPATIENT.APPOINTMENT.VIEW','INPATIENT.ACCESS','INPATIENT.ADMIT','ROLE_ADMIN')")
    AppointmentOptionsView options() {
        return service.options();
    }

    @GetMapping
    @PreAuthorize("hasAnyAuthority('INPATIENT.APPOINTMENT.VIEW','INPATIENT.APPOINTMENT.CREATE','INPATIENT.ACCESS','INPATIENT.ADMIT','ROLE_ADMIN')")
    List<InpatientAppointmentView> list(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) Long residentId,
            @RequestParam(required = false) Long sourceEncounterId,
            @RequestParam(required = false) String keyword) {
        return service.list(status, residentId, sourceEncounterId, keyword);
    }

    @GetMapping("/{appointmentId}")
    @PreAuthorize("hasAnyAuthority('INPATIENT.APPOINTMENT.VIEW','INPATIENT.APPOINTMENT.CREATE','INPATIENT.ACCESS','INPATIENT.ADMIT','ROLE_ADMIN')")
    InpatientAppointmentView get(@PathVariable Long appointmentId) {
        return service.get(appointmentId);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @PreAuthorize("hasAnyAuthority('INPATIENT.APPOINTMENT.CREATE','ROLE_ADMIN')")
    InpatientAppointmentView create(@Valid @RequestBody CreateAppointmentRequest input) {
        List<DiagnosisInputCommand> diagnoses = input.diagnoses() == null ? null : input.diagnoses().stream()
                .map(value -> new DiagnosisInputCommand(
                        value.code(), value.display(), value.diagnosisType(),
                        value.verificationStatus(), value.conceptId(), value.diagnosisDomain()))
                .toList();
        return service.create(new CreateAppointmentCommand(
                input.sourceEncounterId(),
                input.residentId(),
                input.admissionDepartmentId(),
                input.wardId(),
                input.expectedAdmissionDate(),
                diagnoses,
                input.admissionReason(),
                input.commandCode()));
    }

    @PostMapping("/{appointmentId}/cancel")
    @PreAuthorize("hasAnyAuthority('INPATIENT.APPOINTMENT.CANCEL','INPATIENT.ACCESS','INPATIENT.ADMIT','ROLE_ADMIN')")
    InpatientAppointmentView cancel(
            @PathVariable Long appointmentId,
            @Valid @RequestBody CancelAppointmentRequest input) {
        return service.cancel(appointmentId, new CancelAppointmentCommand(input.reason()));
    }

    public record CreateAppointmentRequest(
            @NotNull Long sourceEncounterId,
            @Schema(nullable = true) Long residentId,
            @NotNull Long admissionDepartmentId,
            @Schema(nullable = true) Long wardId,
            @NotNull LocalDate expectedAdmissionDate,
            List<@Valid AppointmentDiagnosisRequest> diagnoses,
            @Size(max = 1000) String admissionReason,
            @NotBlank @Size(max = 128) String commandCode) {
    }

    public record AppointmentDiagnosisRequest(
            @Size(max = 64) @Schema(nullable = true) String code,
            @NotBlank @Size(max = 200) String display,
            @Pattern(regexp = "PRIMARY|SECONDARY") @Schema(nullable = true) String diagnosisType,
            @Pattern(regexp = "CONFIRMED|PROVISIONAL") @Schema(nullable = true) String verificationStatus,
            @Positive @Schema(nullable = true) Long conceptId,
            @Pattern(regexp = "WESTERN_MEDICINE|TCM_DISEASE|TCM_SYNDROME")
            @Schema(nullable = true) String diagnosisDomain) {
    }

    public record CancelAppointmentRequest(
            @NotBlank @Size(max = 1000) String reason) {
    }
}
