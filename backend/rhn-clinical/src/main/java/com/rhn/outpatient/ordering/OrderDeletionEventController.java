package com.rhn.outpatient.ordering;

import com.rhn.platform.eventing.api.DomainEventEnvelope;
import com.rhn.platform.eventing.api.DomainEventHistory;
import com.rhn.platform.tenant.TenantContext;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;

import static com.rhn.shared.api.BusinessErrors.badRequest;

/**
 * 门诊医嘱删除留痕的只读查询，仅系统管理（与编号、打印等管理端接口同一权限）可用。
 * 留痕来自只追加的业务事件表，本接口不提供修改或删除。
 */
@RestController
@RequestMapping("/api/admin/order-deletion-events")
@PreAuthorize("hasAnyAuthority('CONFIGURATION.ACCESS','ROLE_ADMIN')")
class OrderDeletionEventController {
    static final List<String> EVENT_TYPES = List.of("MEDICATION_REQUEST_DELETED", "SERVICE_REQUEST_DELETED");
    private static final Duration MAX_RANGE = Duration.ofDays(92);
    private static final int MAX_LIMIT = 500;
    private final DomainEventHistory history;

    OrderDeletionEventController(DomainEventHistory history) {
        this.history = history;
    }

    /**
     * @param from 起始时间（含），必填
     * @param to   截止时间（不含），缺省为当前时间；跨度不超过 92 天
     */
    @GetMapping
    List<OrderDeletionEventView> list(@RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant from,
                                      @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant to,
                                      @RequestParam(required = false) Long encounterId,
                                      @RequestParam(required = false) Long actorId,
                                      @RequestParam(defaultValue = "200") int limit) {
        Instant end = to == null ? Instant.now() : to;
        if (!from.isBefore(end) || Duration.between(from, end).compareTo(MAX_RANGE) > 0) {
            throw badRequest("ORDER_DELETION_EVENT_RANGE_INVALID", "查询时间范围无效，跨度须大于 0 且不超过 92 天");
        }
        if (limit < 1 || limit > MAX_LIMIT) {
            throw badRequest("ORDER_DELETION_EVENT_LIMIT_INVALID", "单次查询条数须在 1 至 500 之间");
        }
        // 就诊与操作人在载荷中，先按时间与类型取一页再过滤；按就诊查询时放宽到上限，避免被其他就诊挤出。
        int fetch = encounterId == null && actorId == null ? limit : MAX_LIMIT;
        return history.find(TenantContext.requireTenantId(), EVENT_TYPES, from, end, fetch).stream()
                .map(OrderDeletionEventView::of)
                .filter(view -> encounterId == null || Objects.equals(encounterId, view.encounterId()))
                .filter(view -> actorId == null || Objects.equals(actorId, view.deletedBy()))
                .limit(limit)
                .toList();
    }

    record OrderDeletionEventView(Long eventId, String eventType, Long requestId, Instant occurredAt,
                                  Long deletedBy, Long encounterId, Long residentId, Map<String, Object> snapshot) {
        static OrderDeletionEventView of(DomainEventEnvelope event) {
            Map<String, Object> payload = event.payload();
            return new OrderDeletionEventView(event.eventId(), event.eventType(), event.aggregateId(), event.occurredAt(),
                    longValue(payload.get("deletedBy")), longValue(payload.get("encounterId")),
                    longValue(payload.get("residentId")), payload);
        }

        private static Long longValue(Object value) {
            if (value instanceof Number number) return number.longValue();
            if (value instanceof String text && !text.isBlank()) return Long.valueOf(text);
            return null;
        }
    }
}
