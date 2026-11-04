package com.rhn.outpatient.ordering;

import com.rhn.outpatient.api.EncounterDirectory.EncounterSnapshot;
import com.rhn.outpatient.api.OrderFulfillmentGuard.OrderRef;
import org.springframework.stereotype.Component;

import static com.rhn.shared.api.BusinessErrors.conflict;

/**
 * 门诊医嘱物理删除的唯一判定：未签署（草稿）医嘱可删；已生效医嘱仅在简单模式下、
 * 执行模块未接收且未进结算单时可删。其余医嘱保留“撤销”，留下已撤销记录由收费处冲销退费。
 */
@Component
class OrderDeletionPolicy {
    static final String DELETE_BLOCKED = "ORDER_DELETE_BLOCKED";
    static final String DELETE_SIGNED = "ORDER_DELETE_SIGNED";
    static final String DELETE_NOT_ALLOWED = "ORDER_DELETE_NOT_ALLOWED";

    private final OrderReviewModePolicy reviewModes;
    private final OrderCancellationPolicy cancellation;

    OrderDeletionPolicy(OrderReviewModePolicy reviewModes, OrderCancellationPolicy cancellation) {
        this.reviewModes = reviewModes;
        this.cancellation = cancellation;
    }

    boolean simpleMode(EncounterSnapshot encounter) {
        return reviewModes.resolve(encounter) == OrderReviewModePolicy.Mode.SIMPLE;
    }

    /** 只读展示：前端据此决定显示“删除”还是“撤销”。 */
    boolean deletable(boolean draft, boolean active, boolean simpleMode, OrderRef issued) {
        if (draft) return true;
        return active && simpleMode && cancellation.deleteBlockedReason(issued) == null;
    }

    /** 加锁校验：已生效医嘱锁定执行与收费记录后再判断，失败时不产生任何下游副作用。 */
    void requireDeletable(EncounterSnapshot encounter, boolean draft, boolean active, OrderRef issued) {
        if (draft) return;
        if (!active) throw conflict(DELETE_NOT_ALLOWED, "只有未签署或已生效的医嘱可以删除");
        if (!simpleMode(encounter)) {
            throw conflict(DELETE_SIGNED, "已签署的医嘱不能直接删除，请先取消签署");
        }
        cancellation.requireWithdrawable(issued, DELETE_BLOCKED);
    }
}
