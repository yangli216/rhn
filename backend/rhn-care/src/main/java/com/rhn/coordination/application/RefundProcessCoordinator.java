package com.rhn.coordination.application;

import com.rhn.billing.api.PaymentResultDirectory.PaymentOrderView;
import com.rhn.billing.api.RefundBillingDirectory;
import com.rhn.billing.api.RefundPreCheckViews.DirectRefundCommand;
import com.rhn.billing.api.RefundPreCheckViews.RefundPreCheckSummaryView;
import com.rhn.coordination.api.RefundCoordinationDirectory;
import org.springframework.stereotype.Service;

@Service
public class RefundProcessCoordinator implements RefundCoordinationDirectory {
    private final RefundBillingDirectory billing;
    private final RefundBillingDirectory.PreCheck checks;

    public RefundProcessCoordinator(RefundBillingDirectory billing, RefundBillingDirectory.PreCheck checks) {
        this.billing = billing;
        this.checks = checks;
    }

    @Override
    public RefundPreCheckSummaryView preCheck(Long encounterId, Long accountId) {
        return checks.preCheck(encounterId, accountId);
    }

    @Override
    public PaymentOrderView directRefund(Long paymentId, DirectRefundCommand command) {
        return billing.directRefund(paymentId, command);
    }
}
