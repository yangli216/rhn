package com.rhn.inpatient.api;

public final class InpatientPermissions {
    public static final String ACCESS = "hasAnyAuthority('INPATIENT.ACCESS','ROLE_ADMIN')";
    public static final String BED_ARCHIVE_MANAGE = "hasAnyAuthority('INPATIENT.BED_ARCHIVE.MANAGE','ROLE_ADMIN')";

    private InpatientPermissions() {
    }
}
