package com.rhn.platform.printing.application;

import com.rhn.platform.identityaccess.api.WorkContextDirectory;
import com.rhn.shared.context.ExecutionContext;
import org.springframework.stereotype.Component;

import java.util.Objects;

import static com.rhn.shared.api.BusinessErrors.forbidden;

@Component
class OrderSheetPrintScope {
    private final WorkContextDirectory workContexts;

    OrderSheetPrintScope(WorkContextDirectory workContexts) { this.workContexts = workContexts; }

    void require(ExecutionContext context, Long organizationId, Long departmentId) {
        if (departmentId == null || !Objects.equals(organizationId, context.organizationId())
                || (!context.hasAuthority("INPATIENT.ACCESS") && !context.hasAuthority("ROLE_ADMIN"))) {
            throw forbidden("PRINT_SOURCE_FORBIDDEN", "无权打印当前工作上下文之外的住院医嘱单");
        }
        workContexts.requireAuthorized(context.tenantId(), context.subjectId(), organizationId, departmentId);
    }
}
