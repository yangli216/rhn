package com.rhn.pharmacy.application;

import com.rhn.pharmacy.api.WardDeliveryDirectory;
import com.rhn.pharmacy.domain.WardDelivery;
import com.rhn.pharmacy.domain.WardDeliveryLine;
import com.rhn.pharmacy.domain.WardDeliveryStatus;
import com.rhn.pharmacy.infrastructure.WardDeliveryLineRepository;
import com.rhn.pharmacy.infrastructure.WardDeliveryRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
public class JpaWardDeliveryDirectory implements WardDeliveryDirectory {
    private static final Set<WardDeliveryStatus> OPEN_STATUSES = Set.of(
            WardDeliveryStatus.PENDING_DISPATCH, WardDeliveryStatus.IN_TRANSIT, WardDeliveryStatus.DISCREPANCY);

    private final WardDeliveryRepository deliveries;
    private final WardDeliveryLineRepository lines;

    public JpaWardDeliveryDirectory(WardDeliveryRepository deliveries,
                                    WardDeliveryLineRepository lines) {
        this.deliveries = deliveries;
        this.lines = lines;
    }

    @Override
    @Transactional(readOnly = true)
    public WardDeliverySummary summarize(Long tenantId, Long organizationId,
                                         Collection<Long> encounterIds) {
        if (encounterIds == null || encounterIds.isEmpty()) return WardDeliverySummary.empty();
        Set<Long> encounterSet = Set.copyOf(encounterIds);
        List<WardDelivery> open = deliveries
                .findByTenantIdAndOrganizationIdAndStatusInOrderByCreatedAtDesc(
                        tenantId, organizationId, OPEN_STATUSES);
        if (open.isEmpty()) return WardDeliverySummary.empty();
        Map<Long, String> statusByDelivery = new HashMap<>();
        open.forEach(value -> statusByDelivery.put(value.id(), value.status().name()));
        Map<Long, MutableProgress> grouped = new LinkedHashMap<>();
        MutableProgress total = new MutableProgress();
        for (WardDeliveryLine line : lines.findByTenantIdAndDeliveryIdInOrderByDeliveryIdAscIdAsc(
                tenantId, statusByDelivery.keySet())) {
            if (!encounterSet.contains(line.encounterId())) continue;
            total.add(line.deliveryId(), statusByDelivery.get(line.deliveryId()));
            grouped.computeIfAbsent(line.encounterId(), ignored -> new MutableProgress())
                    .add(line.deliveryId(), statusByDelivery.get(line.deliveryId()));
        }
        Map<Long, WardDeliveryProgress> result = new LinkedHashMap<>();
        grouped.forEach((encounterId, value) -> result.put(encounterId, value.snapshot()));
        return new WardDeliverySummary(total.snapshot(), result);
    }

    @Override
    @Transactional(readOnly = true)
    public DeliveryGate deliveryGate(Long tenantId, Long dispenseId) {
        WardDeliveryLine line = lines.findByTenantIdAndDispenseId(tenantId, dispenseId).orElse(null);
        if (line == null) return DeliveryGate.notRequired();
        WardDelivery delivery = deliveries.findByIdAndTenantId(line.deliveryId(), tenantId).orElse(null);
        return gateFor(line, delivery);
    }

    @Override
    @Transactional(readOnly = true)
    public Map<Long, DeliveryGate> deliveryGates(Long tenantId, Collection<Long> dispenseIds) {
        Map<Long, DeliveryGate> result = new LinkedHashMap<>();
        if (tenantId == null || dispenseIds == null) return result;
        List<Long> ids = dispenseIds.stream().distinct().toList();
        if (ids.isEmpty()) return result;
        Map<Long, WardDeliveryLine> lineByDispense = new LinkedHashMap<>();
        lines.findByTenantIdAndDispenseIdIn(tenantId, ids)
                .forEach(value -> lineByDispense.putIfAbsent(value.dispenseId(), value));
        List<Long> deliveryIds = lineByDispense.values().stream().map(WardDeliveryLine::deliveryId)
                .filter(java.util.Objects::nonNull).distinct().toList();
        Map<Long, WardDelivery> deliveryById = new LinkedHashMap<>();
        if (!deliveryIds.isEmpty()) {
            deliveries.findByTenantIdAndIdIn(tenantId, deliveryIds)
                    .forEach(value -> deliveryById.putIfAbsent(value.id(), value));
        }
        for (Long dispenseId : ids) {
            WardDeliveryLine line = lineByDispense.get(dispenseId);
            result.put(dispenseId, line == null ? DeliveryGate.notRequired()
                    : gateFor(line, deliveryById.get(line.deliveryId())));
        }
        return result;
    }

    private DeliveryGate gateFor(WardDeliveryLine line, WardDelivery delivery) {
        if (delivery == null) return new DeliveryGate(true, false, line.deliveryId(), "MISSING",
                line.receivedQuantity(), line.unitCode());
        boolean ready = delivery.status() == WardDeliveryStatus.RECEIVED
                || delivery.status() == WardDeliveryStatus.RESOLVED;
        return new DeliveryGate(true, ready, delivery.id(), delivery.status().name(),
                line.receivedQuantity(), line.unitCode(), delivery.deliveryNo());
    }

    private static final class MutableProgress {
        private final Set<Long> pendingDispatch = new java.util.HashSet<>();
        private final Set<Long> inTransit = new java.util.HashSet<>();
        private final Set<Long> discrepancy = new java.util.HashSet<>();

        void add(Long deliveryId, String status) {
            if ("PENDING_DISPATCH".equals(status)) pendingDispatch.add(deliveryId);
            else if ("IN_TRANSIT".equals(status)) inTransit.add(deliveryId);
            else if ("DISCREPANCY".equals(status)) discrepancy.add(deliveryId);
        }

        WardDeliveryProgress snapshot() {
            return new WardDeliveryProgress(pendingDispatch.size(), inTransit.size(), discrepancy.size());
        }
    }
}
