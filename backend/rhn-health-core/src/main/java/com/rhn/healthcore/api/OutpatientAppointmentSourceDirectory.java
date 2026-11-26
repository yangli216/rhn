package com.rhn.healthcore.api;

import java.util.Optional;

/** 只读门诊接诊源端口：供住院预约校验接诊上下文与自动记录开单医生/科室，避免 inpatient 直接依赖 outpatient。 */
public interface OutpatientAppointmentSourceDirectory {
    OutpatientEncounterSource requireInProgressEncounter(Long tenantId, Long encounterId);

    Optional<OutpatientEncounterSource> findEncounter(Long tenantId, Long encounterId);

    record OutpatientEncounterSource(
            Long encounterId,
            Long residentId,
            Long organizationId,
            Long departmentId,
            String encounterNo,
            String encounterClass,
            String status,
            String clinicianUsername,
            Long practitionerId) {
    }
}
