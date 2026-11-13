package com.rhn.ai.application;

import com.rhn.platform.identityaccess.api.WorkContextDirectory;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import org.springframework.stereotype.Component;

import java.util.Set;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.forbidden;

@Component
public class ModelStatisticsAccess {
    public record Scope(Long tenantId, Long organizationId, boolean tenantWide, boolean canViewTenant) {}

    private final ExecutionContextProvider contexts;
    private final WorkContextDirectory grants;
    private final OrganizationDirectory organizations;

    public ModelStatisticsAccess(ExecutionContextProvider contexts, WorkContextDirectory grants, OrganizationDirectory organizations) {
        this.contexts = contexts;
        this.grants = grants;
        this.organizations = organizations;
    }

    public Scope resolve(String module, String scope, Long organizationId) {
        if (module == null) throw badRequest("AI_STATISTICS_MODULE_INVALID", "统计模块无效");
        String permission = switch (module) {
            case "USAGE" -> "AI_USAGE";
            case "MONITOR" -> "AI_MONITOR";
            default -> throw badRequest("AI_STATISTICS_MODULE_INVALID", "统计模块无效");
        };
        ExecutionContext current = contexts.requireCurrent();
        if (current == null || current.tenantId() == null || current.subjectId() == null)
            throw forbidden("AI_STATISTICS_CONTEXT_REQUIRED", "统计查询需要已验证的租户和登录身份");

        Set<String> tenantGrants = grants.tenantAuthoritiesFor(current.tenantId(), current.subjectId());
        Set<String> effective = current.organizationId() == null ? tenantGrants : current.authorities();
        if (!effective.contains(permission + ".VIEW"))
            throw forbidden("AI_STATISTICS_MODULE_FORBIDDEN", "缺少当前统计模块的查看权限");
        boolean canViewTenant = tenantGrants.contains(permission + ".TENANT_VIEW");
        String selected = scope == null ? (canViewTenant && organizationId == null ? "TENANT" : "ORGANIZATION") : scope;
        return switch (selected) {
            case "TENANT" -> {
                if (!canViewTenant) throw forbidden("AI_STATISTICS_TENANT_FORBIDDEN", "无权查看全租户统计");
                if (organizationId != null) throw badRequest("AI_STATISTICS_SCOPE_CONFLICT", "全租户范围不能同时指定机构");
                yield new Scope(current.tenantId(), null, true, true);
            }
            case "ORGANIZATION" -> {
                Long organization = organizationId == null ? current.organizationId() : organizationId;
                if (organization == null) throw forbidden("AI_STATISTICS_CONTEXT_REQUIRED", "请先选择已授权的工作机构");
                if (!canViewTenant && !organization.equals(current.organizationId()))
                    throw forbidden("AI_STATISTICS_ORGANIZATION_FORBIDDEN", "仅可查看当前工作机构统计");
                if (!organization.equals(current.organizationId())) organizations.requireOrganization(current.tenantId(), organization);
                yield new Scope(current.tenantId(), organization, false, canViewTenant);
            }
            default -> throw badRequest("AI_STATISTICS_SCOPE_INVALID", "统计范围无效");
        };
    }
}
