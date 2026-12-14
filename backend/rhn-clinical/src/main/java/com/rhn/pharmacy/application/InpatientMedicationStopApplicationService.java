package com.rhn.pharmacy.application;

import com.rhn.outpatient.api.MedicationRequestDirectory;
import com.rhn.pharmacy.api.InpatientMedicationStopDirectory;
import com.rhn.pharmacy.api.WardDeliveryDirectory;
import com.rhn.pharmacy.domain.DispenseTask;
import com.rhn.pharmacy.domain.DispenseTaskLine;
import com.rhn.pharmacy.domain.InpatientMedicationSupplyLineStatus;
import com.rhn.pharmacy.domain.InpatientMedicationSupplyTaskStatus;
import com.rhn.pharmacy.domain.InventoryBalance;
import com.rhn.pharmacy.domain.InventoryReservation;
import com.rhn.pharmacy.domain.MedicationDispenseLine;
import com.rhn.pharmacy.infrastructure.DispenseTaskLineRepository;
import com.rhn.pharmacy.infrastructure.DispenseTaskRepository;
import com.rhn.pharmacy.infrastructure.InventoryReservationRepository;
import com.rhn.pharmacy.infrastructure.MedicationDispenseConsumptionRepository;
import com.rhn.pharmacy.infrastructure.MedicationDispenseLineRepository;
import com.rhn.pharmacy.infrastructure.WardMedicationReturnLineRepository;
import com.rhn.pharmacy.infrastructure.InpatientMedicationSupplyLineRepository;
import com.rhn.pharmacy.infrastructure.InpatientMedicationSupplyTaskRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Comparator;
import java.util.List;
import java.util.Map;

import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class InpatientMedicationStopApplicationService implements InpatientMedicationStopDirectory {
    private final MedicationRequestDirectory requests;
    private final DispenseTaskLineRepository lines;
    private final DispenseTaskRepository tasks;
    private final InventoryReservationRepository reservations;
    private final InventoryAvailabilityService availability;
    private final MedicationDispenseConsumptionRepository consumptions;
    private final MedicationDispenseLineRepository dispenseLines;
    private final WardMedicationReturnLineRepository returns;
    private final WardDeliveryDirectory wardDeliveries;
    private final InpatientMedicationSupplyLineRepository supplyLines;
    private final InpatientMedicationSupplyTaskRepository supplyTasks;

    public InpatientMedicationStopApplicationService(
            MedicationRequestDirectory requests,
            DispenseTaskLineRepository lines,
            DispenseTaskRepository tasks,
            InventoryReservationRepository reservations,
            InventoryAvailabilityService availability,
            MedicationDispenseConsumptionRepository consumptions,
            MedicationDispenseLineRepository dispenseLines,
            WardMedicationReturnLineRepository returns,
            WardDeliveryDirectory wardDeliveries,
            InpatientMedicationSupplyLineRepository supplyLines,
            InpatientMedicationSupplyTaskRepository supplyTasks) {
        this.requests = requests;
        this.lines = lines;
        this.tasks = tasks;
        this.reservations = reservations;
        this.availability = availability;
        this.consumptions = consumptions;
        this.dispenseLines = dispenseLines;
        this.returns = returns;
        this.wardDeliveries = wardDeliveries;
        this.supplyLines = supplyLines;
        this.supplyTasks = supplyTasks;
    }

    @Override
    @Transactional
    public StopClosure freezeAfterOrderStop(StopCommand command) {
        cancelUnsubmittedSupply(command);
        List<DispenseTaskLine> requestLines = lines.findByTenantIdAndRequestIdOrderById(
                command.tenantId(), command.medicationRequestId());
        if (requestLines.isEmpty()) return cancelled(null, null);
        for (DispenseTaskLine line : requestLines) {
            DispenseTask task = tasks.lockByIdAndTenantId(line.taskId(), command.tenantId())
                    .orElseThrow(() -> notFound("DISPENSE_TASK_NOT_FOUND", "住院停嘱对应的药房任务不存在"));
            List<InventoryReservation> active = reservations.lockActiveByDispenseTaskLine(
                    command.tenantId(), line.id()).stream()
                    .sorted(Comparator.comparing(InventoryReservation::stockBinId)
                            .thenComparing(InventoryReservation::stockItemId)
                            .thenComparing(InventoryReservation::stockLotId))
                    .toList();
            for (InventoryReservation reservation : active) {
                InventoryBalance balance = availability.lockDimension(command.tenantId(), reservation.stockBinId(),
                                reservation.stockItemId(), reservation.stockLotId(), "AVAILABLE")
                        .orElseThrow(() -> conflict("INVENTORY_BALANCE_NOT_FOUND", "停嘱释放预留对应库存投影不存在"));
                BigDecimal releasable = reservation.releasableQuantity();
                if (releasable.signum() > 0) balance.release(releasable);
                reservation.release(command.actorId(), command.reason());
            }
            if (line.remainingQuantity().signum() > 0) {
                line.cancelRemainingForOrderStop();
                task.cancelRemainingForOrderStop();
            }
        }
        availability.flush();
        reservations.flush();
        lines.flush();
        tasks.flush();
        return stoppedClosure(command.tenantId(), requestLines);
    }

    private void cancelUnsubmittedSupply(StopCommand command) {
        var requestSupplyLines = supplyLines.findByTenantIdAndRequestIdOrderByCreatedAt(
                command.tenantId(), command.medicationRequestId());
        for (var line : requestSupplyLines) {
            if (line.status() == InpatientMedicationSupplyLineStatus.DRAFT || line.status() == InpatientMedicationSupplyLineStatus.SUBMITTED) {
                line.cancel(line.revision(), command.reason(), command.actorId());
            }
        }
        for (var task : supplyTasks.findByTenantIdAndRequestIdAndStatusOrderByScheduledAt(
                command.tenantId(), command.medicationRequestId(), InpatientMedicationSupplyTaskStatus.ACTIVE)) {
            var line = requestSupplyLines.stream().filter(value -> value.id().equals(task.supplyLineId()))
                    .findFirst().orElse(null);
            if (line != null && line.status() == InpatientMedicationSupplyLineStatus.CANCELLED) {
                task.cancel(command.reason(), command.actorId());
            }
        }
        supplyTasks.flush();
        supplyLines.flush();
    }

    @Override
    @Transactional(readOnly = true)
    public StopClosure closure(Long tenantId, Long medicationRequestId) {
        var request = requests.requireForRouting(tenantId, medicationRequestId);
        if (!"CANCELLED".equals(request.status())) return StopClosure.notStopped(request.quantityUnit());
        List<DispenseTaskLine> requestLines = lines.findByTenantIdAndRequestIdOrderById(tenantId, medicationRequestId);
        if (requestLines.isEmpty()) return cancelled(null, request.quantityUnit());
        return stoppedClosure(tenantId, requestLines);
    }

    private StopClosure stoppedClosure(Long tenantId, List<DispenseTaskLine> requestLines) {
        DispenseTaskLine first = requestLines.getFirst();
        DispenseTask firstTask = tasks.findByIdAndTenantId(first.taskId(), tenantId)
                .orElseThrow(() -> notFound("DISPENSE_TASK_NOT_FOUND", "住院停嘱对应的药房任务不存在"));
        return stoppedClosure(requestLines, firstTask, loadBatches(tenantId, requestLines));
    }

    @Override
    @Transactional(readOnly = true)
    public Map<Long, StopClosure> closures(Long tenantId, java.util.Collection<Long> medicationRequestIds) {
        Map<Long, StopClosure> result = new java.util.LinkedHashMap<>();
        if (tenantId == null || medicationRequestIds == null) return result;
        List<Long> ids = medicationRequestIds.stream().distinct().toList();
        if (ids.isEmpty()) return result;
        Map<Long, MedicationRequestDirectory.MedicationRequestSnapshot> routing =
                requests.routingSnapshots(tenantId, ids);
        if (routing == null || routing.isEmpty()) return result;
        List<Long> stoppedIds = ids.stream().filter(id -> routing.get(id) != null
                && "CANCELLED".equals(routing.get(id).status())).toList();
        Map<Long, List<DispenseTaskLine>> linesByRequest = new java.util.LinkedHashMap<>();
        if (!stoppedIds.isEmpty()) {
            lines.findByTenantIdAndRequestIdIn(tenantId, stoppedIds).stream()
                    .sorted(Comparator.comparing(DispenseTaskLine::id))
                    .forEach(line -> linesByRequest.computeIfAbsent(line.requestId(),
                            ignored -> new java.util.ArrayList<>()).add(line));
        }
        List<DispenseTaskLine> allLines = linesByRequest.values().stream().flatMap(List::stream).toList();
        List<Long> taskIds = allLines.stream().map(DispenseTaskLine::taskId).distinct().toList();
        Map<Long, DispenseTask> taskById = new java.util.LinkedHashMap<>();
        if (!taskIds.isEmpty()) {
            for (DispenseTask task : tasks.findByTenantIdAndIdIn(tenantId, taskIds)) {
                taskById.putIfAbsent(task.id(), task);
            }
        }
        var batches = loadBatches(tenantId, allLines);
        for (Long id : ids) {
            MedicationRequestDirectory.MedicationRequestSnapshot request = routing.get(id);
            if (request == null) continue;
            if (!"CANCELLED".equals(request.status())) {
                result.put(id, StopClosure.notStopped(request.quantityUnit()));
                continue;
            }
            List<DispenseTaskLine> requestLines = linesByRequest.getOrDefault(id, List.of());
            if (requestLines.isEmpty()) {
                result.put(id, cancelled(null, request.quantityUnit()));
                continue;
            }
            result.put(id, stoppedClosure(requestLines, taskById.get(requestLines.getFirst().taskId()),
                    batches));
        }
        return result;
    }

    /** 逐原发药行保留责任和数量。申请仍占用实物，直到药房接收冲销才解除出院阻断。 */
    private StopClosure stoppedClosure(List<DispenseTaskLine> requestLines, DispenseTask firstTask,
                                       Map<Long, List<BatchBalance>> balances) {
        if (firstTask == null) throw notFound("DISPENSE_TASK_NOT_FOUND", "住院停嘱对应的药房任务不存在");
        DispenseTaskLine first = requestLines.getFirst();
        BigDecimal dispensed = BigDecimal.ZERO;
        BigDecimal returned = BigDecimal.ZERO;
        BigDecimal consumed = BigDecimal.ZERO;
        BigDecimal returnable = BigDecimal.ZERO;
        var batches = new java.util.ArrayList<StopBatch>();
        var actions = new java.util.LinkedHashSet<String>();
        var gates = new java.util.LinkedHashSet<WardDeliveryDirectory.DeliveryGate>();
        for (DispenseTaskLine line : requestLines) {
            BigDecimal issued = BigDecimal.ZERO;
            for (BatchBalance balance : balances.getOrDefault(line.id(), List.of())) {
                var batch = balance.batch();
                issued = issued.add(batch.dispensedQuantity());
                returned = returned.add(batch.returnedQuantity().multiply(balance.factor()));
                consumed = consumed.add(balance.consumedBase());
                returnable = returnable.add(batch.returnableQuantity().multiply(balance.factor()));
                batches.add(batch);
                gates.add(balance.gate());
                if (!"NONE".equals(batch.action())) actions.add(batch.action());
            }
            if (issued.compareTo(line.dispensedQuantity()) != 0) actions.add("CHECK_BALANCE");
            dispensed = dispensed.add(line.dispensedQuantity().multiply(line.baseQuantityFactor()));
        }
        if (dispensed.signum() == 0 && actions.isEmpty()) return cancelled(firstTask, first.dispenseUnitCode());
        var gate = gates.size() == 1 ? gates.iterator().next() : null;
        String action = actions.isEmpty() ? "NONE" : actions.size() == 1 ? actions.iterator().next() : "MIXED";
        BigDecimal factor = first.baseQuantityFactor();
        return new StopClosure(actions.isEmpty() ? "STOPPED" : "RETURN_REQUIRED", firstTask.id(), firstTask.status().name(),
                operationQuantity(dispensed, factor), operationQuantity(consumed, factor),
                operationQuantity(returned, factor), operationQuantity(returnable, factor), first.dispenseUnitCode(),
                gate == null ? null : gate.deliveryId(), gate == null ? null : gate.status(), action, List.copyOf(batches));
    }

    private Map<Long, List<BatchBalance>> loadBatches(Long tenantId, List<DispenseTaskLine> requestLines) {
        Map<Long, List<BatchBalance>> result = new java.util.HashMap<>();
        if (requestLines.isEmpty()) return result;
        var issued = dispenseLines.findIssuedLinesByTaskLineIds(tenantId,
                requestLines.stream().map(DispenseTaskLine::id).distinct().toList());
        var ids = issued.stream().map(MedicationDispenseLine::id).toList();
        Map<Long, BigDecimal> returned = new java.util.HashMap<>();
        Map<Long, BigDecimal> consumed = new java.util.HashMap<>();
        Map<Long, BigDecimal> pending = new java.util.HashMap<>();
        Map<Long, WardDeliveryDirectory.DeliveryGate> gates = new java.util.HashMap<>();
        for (int from = 0; from < ids.size(); from += 500) {
            int to = Math.min(from + 500, ids.size());
            var chunk = ids.subList(from, to);
            dispenseLines.returnedQuantities(tenantId, chunk).forEach(row ->
                    returned.put(row.getDispenseLineId(), row.getReturnedQuantity()));
            consumptions.consumedBaseQuantitiesByDispenseLineIds(tenantId, chunk).forEach(row ->
                    consumed.put(row.getDispenseLineId(), row.getConsumedBaseQuantity()));
            returns.pendingBaseQuantities(tenantId, chunk).forEach(row ->
                    pending.put(row.getDispenseLineId(), row.getPendingBaseQuantity()));
            gates.putAll(wardDeliveries.deliveryGates(tenantId, issued.subList(from, to).stream()
                    .map(MedicationDispenseLine::medicationDispenseId).distinct().toList()));
        }
        // 与病区退药签收分配顺序一致，同一配送实收数只能分摊一次。
        Map<Long, BigDecimal> remaining = new java.util.HashMap<>();
        for (var line : issued) {
            Long id = line.medicationDispenseId();
            var gate = gates.getOrDefault(id, WardDeliveryDirectory.DeliveryGate.notRequired());
            BigDecimal left = remaining.getOrDefault(id, gate.receivedQuantity());
            BigDecimal signed = left.min(line.quantityDispensed()).max(BigDecimal.ZERO);
            remaining.put(id, left.subtract(signed));
            var value = batch(line, gate, signed, returned.getOrDefault(line.id(), BigDecimal.ZERO),
                    consumed.getOrDefault(line.id(), BigDecimal.ZERO), pending.getOrDefault(line.id(), BigDecimal.ZERO));
            result.computeIfAbsent(line.taskLineId(), ignored -> new java.util.ArrayList<>()).add(value);
        }
        return result;
    }

    private BatchBalance batch(MedicationDispenseLine line, WardDeliveryDirectory.DeliveryGate gate,
                               BigDecimal signed, BigDecimal returned, BigDecimal used, BigDecimal pending) {
        BigDecimal factor = line.baseQuantityFactor();
        BigDecimal outstanding = line.quantityDispensed().subtract(returned).multiply(factor).subtract(used);
        BigDecimal available = outstanding.subtract(pending);
        String action = "NONE";
        if (available.signum() < 0) action = "CHECK_BALANCE";
        else if (pending.signum() > 0 && available.signum() == 0) action = "RETURN_PENDING";
        else if (available.signum() > 0) {
            action = switch (gate.status()) {
                case "IN_TRANSIT", "DISCREPANCY" -> "WAIT_RECEIPT";
                case "RECEIVED", "RESOLVED" -> "WARD_RETURN";
                case "NOT_REQUIRED", "PENDING_DISPATCH" -> "PHARMACY_RETURN";
                default -> "CHECK_BALANCE";
            };
            if ("WARD_RETURN".equals(action) && signed.compareTo(line.quantityDispensed()) < 0) {
                available = signed.subtract(returned).multiply(factor).subtract(used).subtract(pending);
                action = "CHECK_BALANCE";
            } else if ("WAIT_RECEIPT".equals(action) || "CHECK_BALANCE".equals(action)) available = BigDecimal.ZERO;
        }
        var batch = new StopBatch(line.id(), gate.deliveryNo(), gate.status(), line.quantityDispensed(),
                operationQuantity(used, factor), returned, operationQuantity(pending, factor),
                available.max(BigDecimal.ZERO).divide(factor, 8, RoundingMode.DOWN).stripTrailingZeros(),
                line.dispenseUnitCode(), action);
        return new BatchBalance(batch, gate, factor, used);
    }

    private record BatchBalance(StopBatch batch, WardDeliveryDirectory.DeliveryGate gate,
                                BigDecimal factor, BigDecimal consumedBase) {}

    private StopClosure cancelled(DispenseTask task, String unitCode) {
        return new StopClosure("CANCELLED", task == null ? null : task.id(),
                task == null ? null : task.status().name(), BigDecimal.ZERO, BigDecimal.ZERO,
                BigDecimal.ZERO, BigDecimal.ZERO, unitCode, null, null, "AUTO_CANCELLED", List.of());
    }

    private BigDecimal operationQuantity(BigDecimal baseQuantity, BigDecimal factor) {
        return baseQuantity.divide(factor, 8, RoundingMode.HALF_UP).stripTrailingZeros();
    }

}
