package com.rhn.ai.application;

import com.rhn.platform.identityaccess.api.WorkContextDirectory;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.shared.api.BusinessException;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import org.junit.jupiter.api.Test;

import java.util.Set;

import static com.rhn.shared.api.BusinessErrors.notFound;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ModelStatisticsAccessTest {
    private final ExecutionContextProvider contexts = mock(ExecutionContextProvider.class);
    private final WorkContextDirectory grants = mock(WorkContextDirectory.class);
    private final OrganizationDirectory organizations = mock(OrganizationDirectory.class);
    private final ModelStatisticsAccess access = new ModelStatisticsAccess(contexts, grants, organizations);

    @Test
    void organizationGrantCannotReadOtherOrganizationsOrTheOtherModule() {
        context(1L, 11L, "AI_USAGE.VIEW", "AI_USAGE.TENANT_VIEW", "ROLE_AI_CONFIG_ADMIN");
        assertEquals(new ModelStatisticsAccess.Scope(1L, 11L, false, false), access.resolve("USAGE", null, null));
        assertDenied("AI_STATISTICS_ORGANIZATION_FORBIDDEN", "USAGE", "ORGANIZATION", 12L);
        assertDenied("AI_STATISTICS_TENANT_FORBIDDEN", "USAGE", "TENANT", null);
        assertDenied("AI_STATISTICS_MODULE_FORBIDDEN", "MONITOR", null, null);
        verifyNoInteractions(organizations);
    }

    @Test
    void tenantGrantIsIndependentPerModuleAndRecheckedAfterRevocation() {
        context(1L, 11L, "AI_MONITOR.VIEW", "AI_USAGE.VIEW");
        when(grants.tenantAuthoritiesFor(1L, 7L)).thenReturn(Set.of("AI_MONITOR.TENANT_VIEW"));
        assertTrue(access.resolve("MONITOR", null, null).tenantWide());
        assertEquals(new ModelStatisticsAccess.Scope(1L, 12L, false, true), access.resolve("MONITOR", "ORGANIZATION", 12L));
        verify(organizations).requireOrganization(1L, 12L);
        when(organizations.requireOrganization(1L, 21L)).thenThrow(notFound("ORGANIZATION_NOT_FOUND", "未找到机构"));
        assertDenied("ORGANIZATION_NOT_FOUND", "MONITOR", "ORGANIZATION", 21L);
        assertDenied("AI_STATISTICS_SCOPE_CONFLICT", "MONITOR", "TENANT", 12L);
        assertDenied("AI_STATISTICS_TENANT_FORBIDDEN", "USAGE", "TENANT", null);

        context(2L, 21L, "AI_MONITOR.VIEW");
        assertEquals(new ModelStatisticsAccess.Scope(2L, 21L, false, false), access.resolve("MONITOR", null, null));
        assertDenied("AI_STATISTICS_TENANT_FORBIDDEN", "MONITOR", "TENANT", null);
        context(1L, 11L, "AI_MONITOR.VIEW");
        when(grants.tenantAuthoritiesFor(1L, 7L)).thenReturn(Set.of());
        assertDenied("AI_STATISTICS_TENANT_FORBIDDEN", "MONITOR", "TENANT", null);
        context(1L, 11L);
        when(grants.tenantAuthoritiesFor(1L, 7L)).thenReturn(Set.of("AI_MONITOR.TENANT_VIEW"));
        assertDenied("AI_STATISTICS_MODULE_FORBIDDEN", "MONITOR", "TENANT", null);
    }

    @Test
    void requiresTrustedIdentityAndResolvesTenantOnlyUsersFromTenantGrants() {
        when(contexts.requireCurrent()).thenReturn(new ExecutionContext(1L, null, "system", "test", Set.of("AI_USAGE.VIEW")));
        assertDenied("AI_STATISTICS_CONTEXT_REQUIRED", "USAGE", null, null);
        context(1L, null, "AI_USAGE.TENANT_VIEW");
        when(grants.tenantAuthoritiesFor(1L, 7L)).thenReturn(Set.of("AI_USAGE.VIEW"));
        assertDenied("AI_STATISTICS_CONTEXT_REQUIRED", "USAGE", null, null);
        assertDenied("AI_STATISTICS_TENANT_FORBIDDEN", "USAGE", "TENANT", null);
        when(grants.tenantAuthoritiesFor(1L, 7L)).thenReturn(Set.of("AI_USAGE.VIEW", "AI_USAGE.TENANT_VIEW"));
        assertEquals(new ModelStatisticsAccess.Scope(1L, null, true, true), access.resolve("USAGE", null, null));
    }

    private void context(Long tenantId, Long organizationId, String... authorities) {
        when(contexts.requireCurrent()).thenReturn(new ExecutionContext(tenantId, 7L, "actor", "test",
                Set.of(authorities), organizationId, null, null, Set.of(), Set.of()));
    }

    private void assertDenied(String code, String module, String scope, Long organizationId) {
        assertEquals(code, assertThrows(BusinessException.class, () -> access.resolve(module, scope, organizationId)).code());
    }
}
