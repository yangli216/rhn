package com.rhn;

import com.rhn.platform.identityaccess.api.WorkContextDirectory;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;


import static org.assertj.core.api.Assertions.assertThat;

class ModelStatisticsGrantTest extends RhnIntegrationTestSupport {
    @Autowired JdbcTemplate jdbc;
    @Autowired WorkContextDirectory grants;

    @Test
    @Transactional
    void migrationGrantsBothModuleViewsAndOnlyTenantAssignedAiAdministrationCanExpandScope() {
        Long tenant = Long.valueOf(TENANT);
        Long user = 362387869790222L;
        assertThat(jdbc.queryForObject("""
                select count(*) from RHN_SYS_ACC_ROLE r cross join RHN_SYS_ACC_PERM p
                 where r.ID_TNT = ? and p.ID_TNT = r.ID_TNT and p.CD_ACC_PERM in ('AI_USAGE.VIEW','AI_MONITOR.VIEW')
                   and not exists (select 1 from RHN_SYS_ROLE_PERM_ASSIGN a where a.ID_TNT = r.ID_TNT
                                       and a.ID_ACC_ROLE = r.ID_ACC_ROLE and a.ID_ACC_PERM = p.ID_ACC_PERM)
                """, Integer.class, tenant)).isZero();
        assertThat(jdbc.queryForList("""
                select distinct r.CD_ACC_ROLE from RHN_SYS_ACC_ROLE r join RHN_SYS_ROLE_PERM_ASSIGN a
                  on r.ID_TNT = a.ID_TNT and r.ID_ACC_ROLE = a.ID_ACC_ROLE
                  join RHN_SYS_ACC_PERM p on p.ID_TNT = a.ID_TNT and p.ID_ACC_PERM = a.ID_ACC_PERM
                 where p.ID_TNT = ? and p.CD_ACC_PERM in ('AI_USAGE.TENANT_VIEW','AI_MONITOR.TENANT_VIEW')
                """, String.class, tenant)).containsExactly("AI_CONFIG_ADMIN");
        assertThat(grants.tenantAuthoritiesFor(tenant, user)).contains("AI_USAGE.TENANT_VIEW", "AI_MONITOR.TENANT_VIEW");

        assertThat(jdbc.update("""
                update RHN_SYS_USER_ROLE_ASSIGN set ID_ORG = ?, SD_DATA_SCOPE_TYPE = 'ORGANIZATION'
                 where ID_TNT = ? and ID_USER = ? and ID_ACC_ROLE = (
                    select ID_ACC_ROLE from RHN_SYS_ACC_ROLE where ID_TNT = ? and CD_ACC_ROLE = 'AI_CONFIG_ADMIN')
                """, Long.valueOf(ORGANIZATION), tenant, user, tenant)).isPositive();
        assertThat(grants.authoritiesFor(tenant, user, Long.valueOf(ORGANIZATION), Long.valueOf(DEPARTMENT)))
                .contains("AI_USAGE.VIEW", "AI_USAGE.TENANT_VIEW", "AI_MONITOR.VIEW", "AI_MONITOR.TENANT_VIEW");
        assertThat(grants.tenantAuthoritiesFor(tenant, user))
                .contains("AI_USAGE.VIEW", "AI_MONITOR.VIEW")
                .doesNotContain("AI_USAGE.TENANT_VIEW", "AI_MONITOR.TENANT_VIEW");
        assertThat(grants.tenantAuthoritiesFor(tenant + 1, user)).isEmpty();
    }
}
