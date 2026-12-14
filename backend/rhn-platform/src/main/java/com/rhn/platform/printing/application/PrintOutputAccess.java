package com.rhn.platform.printing.application;

import com.rhn.platform.printing.api.PrintSourceAccess;
import com.rhn.platform.printing.api.PrintSourceRef;
import com.rhn.platform.printing.domain.PrintOutput;
import com.rhn.shared.context.ExecutionContext;
import org.springframework.stereotype.Component;

import java.util.List;

import static com.rhn.shared.api.BusinessErrors.forbidden;

@Component
class PrintOutputAccess {
    private final OrderSheetPrintScope orderSheetScope;
    private final List<PrintSourceAccess> sourcePolicies;

    PrintOutputAccess(OrderSheetPrintScope orderSheetScope, List<PrintSourceAccess> sourcePolicies) {
        this.orderSheetScope = orderSheetScope;
        this.sourcePolicies = List.copyOf(sourcePolicies);
    }

    void require(ExecutionContext context, PrintOutput output) {
        if ("INPATIENT_ORDER_SHEET".equals(output.sourceType())) {
            orderSheetScope.require(context, output.organizationId(), output.departmentId());
        } else if (!context.canAccessOrganization(output.organizationId())
                || !context.canAccessDepartment(output.departmentId())) {
            throw forbidden("PRINT_SOURCE_FORBIDDEN", "无权打印当前工作上下文之外的业务文件");
        }
        for (PrintSourceAccess policy : sourcePolicies) {
            if (policy.supports(output.sourceType())) {
                policy.requireAccess(source(output), output.organizationId(), output.departmentId());
            }
        }
    }

    boolean requiresUnclippedOutput(String type) {
        return sourcePolicies.stream().anyMatch(policy -> policy.supports(type) && policy.requiresUnclippedOutput());
    }

    void requireReprint(PrintOutput output) {
        for (PrintSourceAccess policy : sourcePolicies) {
            if (policy.supports(output.sourceType())) {
                policy.requireReprint(output.taskCode(), source(output), output.sourceVersion());
            }
        }
    }

    private PrintSourceRef source(PrintOutput output) {
        return new PrintSourceRef(output.sourceType(), output.sourceId(), output.encounterId());
    }
}
