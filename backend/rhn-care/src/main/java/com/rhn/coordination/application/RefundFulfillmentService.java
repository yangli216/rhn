package com.rhn.coordination.application;

import com.rhn.billing.api.RefundBillingDirectory;
import com.rhn.billing.api.RefundBillingDirectory.RefundChargeSnapshot;
import com.rhn.billing.api.RefundDiagnosticDirectory;
import com.rhn.billing.api.RefundPreCheckViews.RefundItemPreCheckView;
import com.rhn.billing.api.RefundTreatmentDirectory;
import com.rhn.pharmacy.api.RefundPharmacyDirectory;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
public class RefundFulfillmentService implements RefundBillingDirectory.Fulfillment {
    private final RefundPharmacyDirectory pharmacy;
    private final RefundDiagnosticDirectory diagnostics;
    private final RefundTreatmentDirectory treatment;

    public RefundFulfillmentService(RefundPharmacyDirectory pharmacy, RefundDiagnosticDirectory diagnostics,
                                    RefundTreatmentDirectory treatment) {
        this.pharmacy = pharmacy;
        this.diagnostics = diagnostics;
        this.treatment = treatment;
    }

    @Override
    public void prepare(Long tenantId, List<RefundItemPreCheckView> itemsToCheck) {
        diagnostics.requireUnexecutedForRefund(tenantId, itemsToCheck.stream()
                .filter(item -> "SERVICE_REQUEST".equals(item.sourceType()) && item.sourceId() != null)
                .map(RefundItemPreCheckView::sourceId).toList());
        // 先停药房发药再放钱：最坏结果是患者有余额无药，不会既退款又发药。已发药会抛冲突并整体回滚。
        for (RefundItemPreCheckView item : itemsToCheck) {
            if ("MEDICATION_REQUEST".equals(item.sourceType()) && item.sourceId() != null) {
                pharmacy.cancelUnfulfilledForRefund(tenantId, item.sourceId());
            }
        }
    }

    @Override
    public RefundItemPreCheckView evaluate(Long tenantId, RefundChargeSnapshot charge, boolean directAllowed) {
        return switch (charge.sourceType()) {
            case "MEDICATION_REQUEST" -> evaluateMedicationRequest(tenantId, charge, charge.sourceType(), charge.sourceId(), directAllowed);
            case "SERVICE_REQUEST" -> evaluateServiceRequest(tenantId, charge, charge.sourceType(), charge.sourceId(), directAllowed);
            default -> refundItem(charge, charge.sourceType(), charge.sourceId(),
                    "OTHER", "就诊服务", true, "允许直接退款", "success", null);
        };
    }

    private RefundItemPreCheckView evaluateMedicationRequest(Long tenantId, RefundChargeSnapshot charge,
                                                            String sourceType, Long sourceId,
                                                            boolean unexecutedDirectRefundAllowed) {
        RefundPharmacyDirectory.RefundFulfillmentStatus fulfillment =
                pharmacy.statusForRequest(tenantId, sourceId);
        if (fulfillment.dispensed()) {
            return refundItem(charge, sourceType, sourceId,
                    "DISPENSED", "已发药", false,
                    "已发药 · 阻断(需药房退药)", "danger",
                    "药房已发药出库，严禁直接退款！请先指引患者前往药房办理实物退药核收。");
        }
        // 已发药阻断优先；其余仍可退的用药再叠加治疗执行（注射/输液先发药后治疗）阻断。
        RefundItemPreCheckView executed = treatmentStartedBlock(tenantId, charge, sourceType, sourceId);
        if (executed != null) return executed;
        if (fulfillment.returned()) {
            return refundItem(charge, sourceType, sourceId,
                    "RETURNED", "已退药", true,
                    "已实物退药 · 允许退款", "info", null);
        }

        if (unexecutedDirectRefundAllowed) {
            return refundItem(charge, sourceType, sourceId,
                    "UNDISPENSED", "未发药", true,
                    "未发药 · 允许直接退款", "success", null);
        }
        return refundItem(charge, sourceType, sourceId,
                "UNDISPENSED_NEED_CANCEL", "未发药(需作废)", false,
                "未发药 · 需医生先作废处方", "warning",
                "根据系统策略配置，未发药处方需先由开单医生在门诊工作站作废处方后方可退费。");
    }

    private RefundItemPreCheckView evaluateServiceRequest(Long tenantId, RefundChargeSnapshot charge,
                                                          String sourceType, Long sourceId,
                                                          boolean unexecutedDirectRefundAllowed) {
        if (diagnostics.hasReportForRequest(tenantId, sourceId)) {
            return refundItem(charge, sourceType, sourceId,
                    "REPORTED", "已出具报告", false,
                    "已出报告 · 阻断(需医技撤销)", "danger",
                    "检验检查已出具诊断报告，严禁直接退款！需由医技科室撤销执行或作废报告。");
        }
        if (diagnostics.hasExecutionForRequest(tenantId, sourceId)) {
            return refundItem(charge, sourceType, sourceId, "EXECUTED", "已采集或已执行", false,
                    "已执行 · 需医技核对", "danger", "该申请已有实际采集或执行记录，不能作为未执行医嘱直接退费。");
        }
        RefundItemPreCheckView executed = treatmentStartedBlock(tenantId, charge, sourceType, sourceId);
        if (executed != null) return executed;

        if (unexecutedDirectRefundAllowed) {
            return refundItem(charge, sourceType, sourceId,
                    "UNEXECUTED", "未出报告/未执行", true,
                    "未执行 · 允许直接退款", "success", null);
        }
        return refundItem(charge, sourceType, sourceId,
                "UNEXECUTED_NEED_CANCEL", "未执行(需作废)", false,
                "未执行 · 需医生先作废申请单", "warning",
                "根据系统策略配置，未执行检查申请单需先由开单医生作废后方可退费。");
    }

    /** 治疗执行已开始（含执行后异常、已处置）的医嘱不能在收费处直接退费，需由治疗科室处理。 */
    private RefundItemPreCheckView treatmentStartedBlock(Long tenantId, RefundChargeSnapshot charge,
                                                         String sourceType, Long sourceId) {
        if (sourceId == null || !treatment.isExecutedOrInProgress(tenantId, sourceType, sourceId)) return null;
        return refundItem(charge, sourceType, sourceId,
                "EXECUTED", "已执行", false,
                "已执行 · 阻断", "danger",
                "治疗已开始执行或已完成，严禁直接退款！需由治疗科室处理。");
    }

    private RefundItemPreCheckView refundItem(RefundChargeSnapshot charge, String sourceType, Long sourceId,
                                              String decision, String itemStatus, boolean allowed,
                                              String notice, String tone, String blockReason) {
        return new RefundItemPreCheckView(
                charge.id(), sourceType, sourceId, charge.requestCode(),
                charge.itemNameSnapshot(), charge.itemCodeSnapshot(),
                charge.quantity(), charge.unitCode(), charge.totalAmount(),
                decision, itemStatus, allowed, notice, tone, blockReason);
    }
}
