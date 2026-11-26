package com.rhn.outpatient.encounter;

import com.rhn.healthcore.api.OutpatientAppointmentSourceDirectory;
import com.rhn.platform.identityaccess.api.IdentityAccessDirectory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.util.Optional;

import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Component
public class JpaOutpatientAppointmentSourceDirectory implements OutpatientAppointmentSourceDirectory {
    private final EncounterRepository encounters;
    private final IdentityAccessDirectory identityAccess;

    public JpaOutpatientAppointmentSourceDirectory(EncounterRepository encounters,
                                                   IdentityAccessDirectory identityAccess) {
        this.encounters = encounters;
        this.identityAccess = identityAccess;
    }

    @Override
    @Transactional(readOnly = true)
    public OutpatientEncounterSource requireInProgressEncounter(Long tenantId, Long encounterId) {
        Encounter encounter = encounters.findByIdAndTenantId(encounterId, tenantId)
                .orElseThrow(() -> notFound("ENCOUNTER_NOT_FOUND", "未找到来源门诊就诊"));
        if (!"OUTPATIENT".equals(encounter.encounterClass()) || encounter.status() != EncounterStatus.IN_PROGRESS) {
            throw conflict("INPATIENT_APPOINTMENT_ENCOUNTER_NOT_ACTIVE", "只有接诊中的门诊就诊才能开立住院预约");
        }
        return toSource(tenantId, encounter);
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<OutpatientEncounterSource> findEncounter(Long tenantId, Long encounterId) {
        if (tenantId == null || encounterId == null) return Optional.empty();
        return encounters.findByIdAndTenantId(encounterId, tenantId).map(value -> toSource(tenantId, value));
    }

    private OutpatientEncounterSource toSource(Long tenantId, Encounter encounter) {
        Long practitionerId = null;
        if (encounter.clinicianId() != null && !encounter.clinicianId().isBlank()) {
            practitionerId = identityAccess.findActiveAccount(tenantId, encounter.clinicianId())
                    .map(account -> account.practitionerId())
                    .orElse(null);
        }
        return new OutpatientEncounterSource(
                encounter.id(), encounter.residentId(), encounter.organizationId(),
                encounter.departmentId(), encounter.encounterNo(), encounter.encounterClass(),
                encounter.status().name(), encounter.clinicianId(), practitionerId);
    }
}
