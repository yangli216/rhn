package com.rhn.billing.api;

import com.rhn.billing.api.PaymentResultDirectory.PaymentOrderView;
import com.rhn.billing.api.RefundPreCheckViews.DirectRefundCommand;
import com.rhn.billing.api.RefundPreCheckViews.RefundItemPreCheckView;
import com.rhn.billing.api.RefundPreCheckViews.RefundPreCheckSummaryView;

import java.math.BigDecimal;
import java.util.List;

/** 账务持有账户锁和退款事务，协同模块在事务内校验履约状态。 */
public interface RefundBillingDirectory {
    PaymentOrderView directRefund(Long paymentId, DirectRefundCommand command);

    interface PreCheck {
        RefundPreCheckSummaryView preCheck(Long encounterId, Long accountId);
    }

    interface Fulfillment {
        RefundItemPreCheckView evaluate(Long tenantId, RefundChargeSnapshot charge, boolean directAllowed);
        void prepare(Long tenantId, List<RefundItemPreCheckView> items);
    }

    record RefundChargeSnapshot(Long id, Long encounterId, String sourceType, Long sourceId, String requestCode,
                                String itemNameSnapshot, String itemCodeSnapshot, BigDecimal quantity,
                                String unitCode, BigDecimal totalAmount) {}
}
