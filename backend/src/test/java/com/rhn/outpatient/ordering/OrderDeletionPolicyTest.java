package com.rhn.outpatient.ordering;

import com.rhn.outpatient.api.EncounterDirectory.EncounterSnapshot;
import com.rhn.outpatient.api.OrderFulfillmentGuard;
import com.rhn.outpatient.api.OrderFulfillmentGuard.OrderRef;
import com.rhn.outpatient.api.OrderPaymentDirectory.SettlementLock;
import com.rhn.shared.api.BusinessException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OrderDeletionPolicyTest {
    private static final OrderRef ORDER = OrderRef.medication(1L, 2L);
    private static final EncounterSnapshot ENCOUNTER = null;

    /** 药房已接收或检验检查已执行：取消签署与删除都不允许。 */
    private static final OrderFulfillmentGuard RECEIVED = new OrderFulfillmentGuard() {
        @Override public String cancelBlockedReason(OrderRef order, boolean forUpdate) { return null; }
        @Override public String withdrawBlockedReason(OrderRef order, boolean forUpdate) { return "药房已接收处方"; }
    };

    private static OrderDeletionPolicy policy(OrderReviewModePolicy.Mode mode, List<OrderFulfillmentGuard> guards,
                                              SettlementLock lock) {
        OrderReviewModePolicy modes = Mockito.mock(OrderReviewModePolicy.class);
        Mockito.when(modes.resolve(Mockito.any())).thenReturn(mode);
        return new OrderDeletionPolicy(modes, new OrderCancellationPolicy(guards, (order, forUpdate) -> lock));
    }

    @Test
    @DisplayName("草稿总可删除；已撤销不可删除")
    void draftAndCancelled() {
        var open = policy(OrderReviewModePolicy.Mode.STANDARD, List.of(), SettlementLock.NONE);
        assertThat(open.deletable(true, false, false, ORDER)).isTrue();
        assertThatCode(() -> open.requireDeletable(ENCOUNTER, true, false, ORDER)).doesNotThrowAnyException();
        assertThat(open.deletable(false, false, true, ORDER)).isFalse();
        assertThatThrownBy(() -> open.requireDeletable(ENCOUNTER, false, false, ORDER))
                .isInstanceOf(BusinessException.class)
                .extracting(error -> ((BusinessException) error).code()).isEqualTo("ORDER_DELETE_NOT_ALLOWED");
    }

    @Test
    @DisplayName("签署模式已签署医嘱不可删除，需先取消签署（AC7）")
    void signedModeRequiresWithdrawFirst() {
        var signing = policy(OrderReviewModePolicy.Mode.STANDARD, List.of(), SettlementLock.NONE);
        assertThat(signing.deletable(false, true, false, ORDER)).isFalse();
        assertThatThrownBy(() -> signing.requireDeletable(ENCOUNTER, false, true, ORDER))
                .isInstanceOf(BusinessException.class)
                .extracting(error -> ((BusinessException) error).code()).isEqualTo("ORDER_DELETE_SIGNED");
    }

    @Test
    @DisplayName("简单模式：未接收、未进结算单可删除；已接收/已执行拒绝（AC6）；进结算单保留撤销（AC5）")
    void simpleMode() {
        var open = policy(OrderReviewModePolicy.Mode.SIMPLE, List.of(), SettlementLock.NONE);
        assertThat(open.deletable(false, true, true, ORDER)).isTrue();
        assertThatCode(() -> open.requireDeletable(ENCOUNTER, false, true, ORDER)).doesNotThrowAnyException();

        var received = policy(OrderReviewModePolicy.Mode.SIMPLE, List.of(RECEIVED), SettlementLock.NONE);
        assertThat(received.deletable(false, true, true, ORDER)).isFalse();
        assertThatThrownBy(() -> received.requireDeletable(ENCOUNTER, false, true, ORDER))
                .isInstanceOf(BusinessException.class).hasMessage("药房已接收处方")
                .extracting(error -> ((BusinessException) error).code()).isEqualTo("ORDER_DELETE_BLOCKED");

        for (SettlementLock lock : List.of(SettlementLock.UNPAID, SettlementLock.LOCKED)) {
            var settled = policy(OrderReviewModePolicy.Mode.SIMPLE, List.of(), lock);
            assertThat(settled.deletable(false, true, true, ORDER)).isFalse();
            assertThatThrownBy(() -> settled.requireDeletable(ENCOUNTER, false, true, ORDER))
                    .isInstanceOf(BusinessException.class)
                    .extracting(error -> ((BusinessException) error).code())
                    .isEqualTo(lock == SettlementLock.UNPAID ? "ORDER_SETTLEMENT_UNPAID" : "ORDER_SETTLEMENT_LOCKED");
        }
    }
}
