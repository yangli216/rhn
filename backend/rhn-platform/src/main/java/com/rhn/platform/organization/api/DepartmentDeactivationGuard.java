package com.rhn.platform.organization.api;

/** Verifies business-module preconditions before a department is deactivated. */
public interface DepartmentDeactivationGuard {
    void requireDeactivationReady(Long tenantId, DepartmentView department);
}
