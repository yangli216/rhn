package com.rhn.inpatient.api;

import com.rhn.platform.dictionary.api.DictionaryBinding;
import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public final class InpatientAppointmentViews {
    private InpatientAppointmentViews() {
    }

    public record AppointmentDiagnosisView(
            @Schema(nullable = true) String code,
            String display,
            String diagnosisType,
            String verificationStatus,
            @Schema(nullable = true) Long conceptId,
            @DictionaryBinding("BD_DIAGNOSIS_DOMAIN")
            @Schema(nullable = true) String diagnosisDomain) {
    }

    public record InpatientAppointmentView(
            Long id,
            long revision,
            String appointmentNo,
            @DictionaryBinding("VIS_INPATIENT_APPOINTMENT_STATUS") String status,
            Long residentId,
            String residentName,
            String healthRecordNo,
            @DictionaryBinding("RESIDENT_GENDER") String gender,
            @Schema(nullable = true) LocalDate birthDate,
            Long organizationId,
            Long sourceEncounterId,
            @Schema(nullable = true) String sourceEncounterNo,
            Long orderingPractitionerId,
            @Schema(nullable = true) String orderingPractitionerName,
            Long orderingDepartmentId,
            @Schema(nullable = true) String orderingDepartmentName,
            Long admissionDepartmentId,
            @Schema(nullable = true) String admissionDepartmentName,
            @Schema(nullable = true) Long wardId,
            @Schema(nullable = true) String wardName,
            LocalDate expectedAdmissionDate,
            LocalDate expiresOnDate,
            @Schema(nullable = true) String diagnosisCode,
            @Schema(nullable = true) String diagnosisDisplay,
            @Schema(nullable = true) Long diagnosisConceptId,
            @DictionaryBinding("BD_DIAGNOSIS_DOMAIN")
            @Schema(nullable = true) String diagnosisDomain,
            List<AppointmentDiagnosisView> diagnoses,
            @Schema(nullable = true) String admissionReason,
            @Schema(nullable = true) String cancelReason,
            @Schema(nullable = true) Long cancelledByUserId,
            @Schema(nullable = true) Instant cancelledAt,
            @Schema(nullable = true) Long careEpisodeId,
            @Schema(nullable = true) String careEpisodeNo,
            Instant createdAt,
            Instant updatedAt) {
        public InpatientAppointmentView {
            diagnoses = diagnoses == null ? List.of() : List.copyOf(diagnoses);
        }
    }

    public record AppointmentOptionsView(
            int validityDays,
            List<DepartmentOptionView> departments,
            List<WardOptionView> wards) {
        public AppointmentOptionsView {
            departments = List.copyOf(departments);
            wards = List.copyOf(wards);
        }
    }

    public record DepartmentOptionView(Long id, String code, String name) {
    }

    public record WardOptionView(
            Long id, String name, Long departmentId, List<Long> clinicalDepartmentIds) {
        public WardOptionView {
            clinicalDepartmentIds = clinicalDepartmentIds == null ? List.of() : List.copyOf(clinicalDepartmentIds);
        }

        public WardOptionView(Long id, String name, Long departmentId) {
            this(id, name, departmentId, List.of());
        }
    }
}
