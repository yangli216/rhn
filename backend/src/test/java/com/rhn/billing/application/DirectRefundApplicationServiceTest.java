package com.rhn.billing.application;

import com.rhn.billing.api.PaymentResultDirectory.PaymentOrderView;
import com.rhn.billing.api.RefundPreCheckViews.DirectRefundCommand;
import com.rhn.billing.api.RefundPreCheckViews.RefundItemPreCheckView;
import com.rhn.billing.api.RefundPreCheckViews.RefundPaymentCandidateView;
import com.rhn.billing.api.RefundPreCheckViews.RefundPreCheckSummaryView;
import com.rhn.billing.domain.ChargeItem;
import com.rhn.billing.domain.PatientAccount;
import com.rhn.billing.domain.Payment;
import com.rhn.billing.domain.Receipt;
import com.rhn.billing.domain.Settlement;
import com.rhn.billing.infrastructure.ChargeItemComponentRepository;
import com.rhn.billing.infrastructure.ChargeItemRepository;
import com.rhn.billing.infrastructure.LedgerEntryRepository;
import com.rhn.billing.infrastructure.PatientAccountRepository;
import com.rhn.billing.infrastructure.PaymentRepository;
import com.rhn.billing.infrastructure.ReceiptRepository;
import com.rhn.billing.infrastructure.SettlementRepository;
import com.rhn.pharmacy.api.RefundPharmacyDirectory;
import com.rhn.shared.api.BusinessException;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verifyNoInteractions;
import org.mockito.ArgumentCaptor;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class DirectRefundApplicationServiceTest {
    private final SettlementReliefService relief = mock(SettlementReliefService.class);
    private final SettlementRoundingLedger rounding = mock(SettlementRoundingLedger.class);

    private PaymentRepository payments;
    private PatientAccountRepository accounts;
    private ChargeItemRepository charges;
    private ChargeItemComponentRepository components;
    private LedgerEntryRepository ledger;
    private SettlementRepository settlements;
    private ReceiptRepository receipts;
    private RefundPharmacyDirectory pharmacy;
    private PaymentOrchestrationService paymentOrchestration;
    private ReceiptApplicationService receiptService;
    private RefundPreCheckService preCheckService;
    private ExecutionContextProvider contextProvider;

    private DirectRefundApplicationService service;
    private final ExecutionContext context = new ExecutionContext(1L, 2L, "operator", "corr-1", Set.of(), 1001L, 1002L, "ORGANIZATION", Set.of(1001L), Set.of(1002L));

    @BeforeEach
    void setUp() {
        payments = mock(PaymentRepository.class);
        accounts = mock(PatientAccountRepository.class);
        charges = mock(ChargeItemRepository.class);
        components = mock(ChargeItemComponentRepository.class);
        ledger = mock(LedgerEntryRepository.class);
        settlements = mock(SettlementRepository.class);
        receipts = mock(ReceiptRepository.class);
        pharmacy = mock(RefundPharmacyDirectory.class);
        paymentOrchestration = mock(PaymentOrchestrationService.class);
        receiptService = mock(ReceiptApplicationService.class);
        preCheckService = mock(RefundPreCheckService.class);
        contextProvider = mock(ExecutionContextProvider.class);
        when(contextProvider.requireCurrent()).thenReturn(context);

        service = new DirectRefundApplicationService(
                payments, accounts, charges, components, ledger,
                settlements, receipts, new com.rhn.coordination.application.RefundFulfillmentService(pharmacy,
                        mock(com.rhn.billing.api.RefundDiagnosticDirectory.class), mock(com.rhn.billing.api.RefundTreatmentDirectory.class)),
                paymentOrchestration, receiptService, preCheckService, contextProvider,
                relief, rounding, mock(org.springframework.transaction.PlatformTransactionManager.class)
        );
        when(relief.reverseForChargeReversals(any(), any(), any(), any(), any())).thenReturn(java.math.BigDecimal.ZERO);
        when(rounding.reverseForChargeReversals(any(), any(), any())).thenReturn(java.math.BigDecimal.ZERO);
    }

    @Test
    void whenPaymentNotFound_shouldThrow() {
        when(payments.findByIdAndTenantId(999L, 1L)).thenReturn(Optional.empty());
        DirectRefundCommand command = new DirectRefundCommand(
                "IDEMP-1", new BigDecimal("10.00"), "误收退费", "CASHIER", List.of());
        assertThrows(BusinessException.class, () -> service.directRefund(999L, command));
    }

    @Test
    void whenPreCheckBlocked_shouldThrow() {
        Long paymentId = 100L;
        Payment payment = mock(Payment.class);
        when(payment.id()).thenReturn(paymentId);
        when(payment.paymentType()).thenReturn("PAYMENT");
        when(payment.patientAccountId()).thenReturn(10L);
        when(payment.amount()).thenReturn(new BigDecimal("50.00"));
        when(payments.findByIdAndTenantId(paymentId, 1L)).thenReturn(Optional.of(payment));

        PatientAccount account = mock(PatientAccount.class);
        when(account.organizationId()).thenReturn(1001L);
        when(account.id()).thenReturn(10L);
        when(account.encounterId()).thenReturn(200L);
        when(accounts.findByIdAndTenantId(10L, 1L)).thenReturn(Optional.of(account));

        RefundItemPreCheckView blockedItem = new RefundItemPreCheckView(
                501L, "MEDICATION_REQUEST", 8001L, "REQ-001",
                "阿莫西林", "MED01", new BigDecimal("2"), "盒", new BigDecimal("50.00"),
                "DISPENSED", "已发药", false, "已发药 · 阻断", "danger", "处方已发药，禁止直接退款");
        RefundPreCheckSummaryView blockedCheck = new RefundPreCheckSummaryView(
                200L, 10L, false, "BLOCKED", "处方已发药，禁止直接退款",
                new BigDecimal("50.00"), BigDecimal.ZERO, "CNY", List.of(blockedItem), List.of());
        when(preCheckService.preCheck(200L, 10L)).thenReturn(blockedCheck);

        DirectRefundCommand command = new DirectRefundCommand(
                "IDEMP-1", new BigDecimal("50.00"), "患者要求退费", "CASHIER", List.of(501L));

        assertThrows(BusinessException.class, () -> service.directRefund(paymentId, command));
    }

    @Test
    void whenDirectRefundSuccess_shouldReverseChargesAndRequestPharmacyCancellation() {
        prepareRefund();
        Long paymentId = 100L;
        DirectRefundCommand command = new DirectRefundCommand(
                "IDEMP-1", new BigDecimal("60.00"), "患者退费", "CASHIER", List.of(501L));

        PaymentOrderView result = service.directRefund(paymentId, command);

        assertNotNull(result);
        assertEquals("RPO-001", result.orderNo());
        verify(charges, times(1)).save(any(ChargeItem.class));
        verify(ledger, times(1)).save(any());
        verify(paymentOrchestration, times(1)).refund(any());
        verify(pharmacy, times(1)).cancelUnfulfilledForRefund(1L, 8001L);
        verify(receiptService, times(1)).redFlush(eq(888L), any(), eq("患者退费"), any());
    }
    @Test
    void partial_refund_does_not_red_flush_the_whole_fiscal_receipt() {
        prepareRefund();
        PaymentOrderView partialOrder = new PaymentOrderView(
                2001L, 1L, 10L, null, 100L, "RPO-PARTIAL",
                "IDEMP-PARTIAL", "OUTPATIENT", "CASHIER",
                "WECHAT", "微信支付", "REFUND", "REFUNDED",
                new BigDecimal("30.00"), new BigDecimal("30.00"), BigDecimal.ZERO,
                "CNY", "EXT-REF-P", "CORR-1", "CASHIER",
                null, Instant.now(), Instant.now(), null, null, false, List.of());
        when(paymentOrchestration.refund(any())).thenReturn(partialOrder);

        PaymentOrderView result = service.directRefund(100L, new DirectRefundCommand(
                "IDEMP-PARTIAL", new BigDecimal("30.00"), "部分退费", "CASHIER", List.of(501L)));

        assertEquals("REFUNDED", result.status());
        verifyNoInteractions(receiptService);
    }

    @Test
    void red_flush_is_limited_to_the_original_payments_settlement_with_a_key_per_receipt() {
        prepareRefund();
        Receipt second = mock(Receipt.class);
        when(second.id()).thenReturn(889L);
        when(second.status()).thenReturn("ISSUED");
        when(second.receiptType()).thenReturn("STANDARD");
        when(second.receiptAmount()).thenReturn(new BigDecimal("60.00"));
        Receipt first = receipts.findByTenantIdAndSettlementIdOrderByCreatedAtAscIdAsc(1L, 999L).get(0);
        when(receipts.findByTenantIdAndSettlementIdOrderByCreatedAtAscIdAsc(1L, 999L)).thenReturn(List.of(first, second));
        refund();
        verify(settlements, never()).findByTenantIdAndPatientAccountIdOrderByCreatedAtAscIdAsc(any(), any());
        var key1 = ArgumentCaptor.forClass(String.class);
        var key2 = ArgumentCaptor.forClass(String.class);
        verify(receiptService).redFlush(eq(888L), key1.capture(), any(), any());
        verify(receiptService).redFlush(eq(889L), key2.capture(), any(), any());
        assertNotEquals(key1.getValue(), key2.getValue());
        refund();
        verify(receiptService, times(2)).redFlush(eq(888L), eq(key1.getValue()), any(), any());
        verify(receiptService, times(2)).redFlush(eq(889L), eq(key2.getValue()), any(), any());
    }

    @Test
    void payment_without_invoice_never_falls_back_to_unrelated_account_receipts() {
        prepareRefund();
        when(payments.findByIdAndTenantId(100L, 1L).orElseThrow().invoiceId()).thenReturn(null);
        refund();
        verifyNoInteractions(receiptService);
        verify(settlements, never()).findByTenantIdAndPatientAccountIdOrderByCreatedAtAscIdAsc(any(), any());
    }

    @Test
    void rejects_foreign_organization_before_any_financial_or_pharmacy_mutation() {
        prepareRefund();
        when(accounts.findByIdAndTenantId(10L, 1L).orElseThrow().organizationId()).thenReturn(2001L);
        assertEquals("BILLING_ACCOUNT_SCOPE_INVALID", assertThrows(BusinessException.class, this::refund).code());
        verifyNoInteractions(preCheckService, pharmacy, receiptService);
        verify(paymentOrchestration, never()).refund(any());
    }

    @Test
    void failed_channel_result_returns_the_order_without_red_flush() {
        prepareRefund();
        when(paymentOrchestration.refund(any())).thenReturn(orderWithStatus("FAILED"));
        assertEquals("FAILED", refund().status());
        verifyNoInteractions(receiptService);
        verify(pharmacy, times(1)).cancelUnfulfilledForRefund(1L, 8001L);
    }

    @Test
    void replayed_idempotency_key_returns_existing_order_without_side_effects() {
        prepareRefund();
        PaymentOrderView existing = orderWithStatus("REFUNDED");
        when(paymentOrchestration.findExistingRefund(any())).thenReturn(Optional.of(existing));
        assertEquals(existing, refund());
        verifyNoInteractions(preCheckService, pharmacy, receiptService);
        verify(paymentOrchestration, never()).refund(any());
        verify(charges, never()).save(any(ChargeItem.class));
        verify(ledger, never()).save(any());
    }

    @Test
    void unknown_charge_item_id_is_rejected_before_any_mutation() {
        prepareRefund();
        var error = assertThrows(BusinessException.class, () -> service.directRefund(100L,
                new DirectRefundCommand("IDEMP-1", new BigDecimal("60.00"), "患者退费", "CASHIER", List.of(501L, 999L))));
        assertEquals("REFUND_CHARGE_ITEM_INVALID", error.code());
        verifyNoInteractions(pharmacy, receiptService);
        verify(paymentOrchestration, never()).refund(any());
        verify(charges, never()).save(any(ChargeItem.class));
    }

    @Test
    void pharmacy_failure_aborts_the_refund_before_money_moves() {
        prepareRefund();
        org.mockito.Mockito.doThrow(new BusinessException("REFUND_MEDICATION_ALREADY_DISPENSED", "已发药",
                org.springframework.http.HttpStatus.CONFLICT)).when(pharmacy).cancelUnfulfilledForRefund(1L, 8001L);
        assertEquals("REFUND_MEDICATION_ALREADY_DISPENSED", assertThrows(BusinessException.class, this::refund).code());
        verify(paymentOrchestration, never()).refund(any());
        verify(charges, never()).save(any(ChargeItem.class));
    }

    private PaymentOrderView orderWithStatus(String status) {
        return new PaymentOrderView(2001L, 1L, 10L, null, 100L, "RPO-001", "IDEMP-1", "OUTPATIENT", "CASHIER",
                "WECHAT", "微信支付", "REFUND", status, new BigDecimal("60.00"), new BigDecimal("60.00"), BigDecimal.ZERO,
                "CNY", "EXT-REF-1", "CORR-1", "CASHIER", null, Instant.now(), Instant.now(), null, null, false, List.of());
    }

    private PaymentOrderView refund() {
        return service.directRefund(100L, new DirectRefundCommand("IDEMP-1", new BigDecimal("60.00"),
                "患者退费", "CASHIER", List.of(501L)));
    }

    private void prepareRefund() {
        Long paymentId = 100L;
        Long encounterId = 200L;
        Long accountId = 10L;

        Payment payment = mock(Payment.class);
        when(payment.id()).thenReturn(paymentId);
        when(payment.paymentType()).thenReturn("PAYMENT");
        when(payment.patientAccountId()).thenReturn(accountId);
        when(payment.amount()).thenReturn(new BigDecimal("60.00"));
        when(payment.invoiceId()).thenReturn(500L);
        when(payments.findByIdAndTenantId(paymentId, 1L)).thenReturn(Optional.of(payment));

        PatientAccount account = mock(PatientAccount.class);
        when(account.organizationId()).thenReturn(1001L);
        when(account.id()).thenReturn(accountId);
        when(account.encounterId()).thenReturn(encounterId);
        when(accounts.findByIdAndTenantId(accountId, 1L)).thenReturn(Optional.of(account));

        RefundItemPreCheckView allowedItem = new RefundItemPreCheckView(
                501L, "MEDICATION_REQUEST", 8001L, "REQ-001",
                "阿莫西林", "MED01", new BigDecimal("2"), "盒", new BigDecimal("60.00"),
                "UNDISPENSED", "未发药", true, "未发药 · 允许退款", "success", null);
        RefundPaymentCandidateView candidatePayment = new RefundPaymentCandidateView(
                paymentId, "PAY-100", "WECHAT", new BigDecimal("60.00"),
                BigDecimal.ZERO, new BigDecimal("60.00"), "CNY", Instant.now());
        RefundPreCheckSummaryView preCheck = new RefundPreCheckSummaryView(
                encounterId, accountId, true, "READY", "允许退款",
                new BigDecimal("60.00"), new BigDecimal("60.00"), "CNY",
                List.of(allowedItem), List.of(candidatePayment));
        when(preCheckService.preCheck(encounterId, accountId)).thenReturn(preCheck);

        ChargeItem originalCharge = mock(ChargeItem.class);
        when(originalCharge.id()).thenReturn(501L);
        when(originalCharge.patientAccountId()).thenReturn(accountId);
        when(originalCharge.residentId()).thenReturn(300L);
        when(originalCharge.encounterId()).thenReturn(encounterId);
        when(originalCharge.catalogItemId()).thenReturn(9001L);
        when(originalCharge.sourceType()).thenReturn("MEDICATION_REQUEST");
        when(originalCharge.sourceId()).thenReturn(8001L);
        when(originalCharge.chargeLineNo()).thenReturn(1);
        when(originalCharge.requestCode()).thenReturn("REQ-001");
        when(originalCharge.quantity()).thenReturn(new BigDecimal("2"));
        when(originalCharge.unitCode()).thenReturn("盒");
        when(originalCharge.unitPrice()).thenReturn(new BigDecimal("30.00"));
        when(originalCharge.totalAmount()).thenReturn(new BigDecimal("60.00"));
        when(originalCharge.currencyCode()).thenReturn("CNY");
        when(originalCharge.itemCodeSnapshot()).thenReturn("MED01");
        when(originalCharge.itemNameSnapshot()).thenReturn("阿莫西林");
        when(charges.findByTenantIdAndPatientAccountIdOrderByOccurredAtAscIdAsc(1L, accountId))
                .thenReturn(List.of(originalCharge));
        when(charges.save(any(ChargeItem.class))).thenAnswer(invocation -> invocation.getArgument(0));

        PaymentOrderView mockRefundOrder = new PaymentOrderView(
                2001L, 1L, accountId, null, paymentId, "RPO-001",
                "IDEMP-1", "OUTPATIENT", "CASHIER",
                "WECHAT", "微信支付", "REFUND", "REFUNDED",
                new BigDecimal("60.00"), new BigDecimal("60.00"), BigDecimal.ZERO,
                "CNY", "EXT-REF-1", "CORR-1", "CASHIER",
                null, Instant.now(), Instant.now(),
                null, null, false, List.of());
        when(paymentOrchestration.refund(any())).thenReturn(mockRefundOrder);

        Settlement settlement = mock(Settlement.class);
        when(settlement.id()).thenReturn(999L);
        when(settlement.patientAccountId()).thenReturn(accountId);
        when(settlement.netAmount()).thenReturn(new BigDecimal("60.00"));
        when(settlements.findByTenantIdAndLegacyInvoiceId(1L, 500L)).thenReturn(Optional.of(settlement));
        Receipt receipt = mock(Receipt.class);
        when(receipt.id()).thenReturn(888L);
        when(receipt.receiptType()).thenReturn("STANDARD");
        when(receipt.status()).thenReturn("ISSUED");
        when(receipt.receiptAmount()).thenReturn(new BigDecimal("60.00"));
        when(receipts.findByTenantIdAndSettlementIdOrderByCreatedAtAscIdAsc(1L, 999L))
                .thenReturn(List.of(receipt));
        when(receipts.findByTenantIdAndReversesReceiptId(1L, 888L)).thenReturn(Optional.empty());

    }

}
