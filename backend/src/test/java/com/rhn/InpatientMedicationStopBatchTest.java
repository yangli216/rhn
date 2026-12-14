package com.rhn;

import com.rhn.outpatient.api.MedicationRequestDirectory;
import com.rhn.pharmacy.api.WardDeliveryDirectory;
import com.rhn.pharmacy.application.InpatientMedicationStopApplicationService;
import com.rhn.pharmacy.domain.DispenseTask;
import com.rhn.pharmacy.domain.DispenseTaskLine;
import com.rhn.pharmacy.domain.DispenseTaskStatus;
import com.rhn.pharmacy.domain.MedicationDispenseLine;
import com.rhn.pharmacy.infrastructure.DispenseTaskLineRepository;
import com.rhn.pharmacy.infrastructure.DispenseTaskRepository;
import com.rhn.pharmacy.infrastructure.MedicationDispenseConsumptionRepository;
import com.rhn.pharmacy.infrastructure.MedicationDispenseLineRepository;
import com.rhn.pharmacy.infrastructure.WardMedicationReturnLineRepository;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class InpatientMedicationStopBatchTest {
    @Test
    void separates_transit_from_received_and_deducts_only_the_corresponding_pending_and_actual_returns() {
        var requests = mock(MedicationRequestDirectory.class);
        var lines = mock(DispenseTaskLineRepository.class);
        var tasks = mock(DispenseTaskRepository.class);
        var issues = mock(MedicationDispenseLineRepository.class);
        var returns = mock(WardMedicationReturnLineRepository.class);
        var consumptions = mock(MedicationDispenseConsumptionRepository.class);
        var deliveries = mock(WardDeliveryDirectory.class);
        var service = new InpatientMedicationStopApplicationService(requests, lines, tasks, null, null,
                consumptions, issues, returns, deliveries, null, null);
        var snapshot = mock(MedicationRequestDirectory.MedicationRequestSnapshot.class);
        when(snapshot.status()).thenReturn("CANCELLED");
        when(requests.requireForRouting(1L, 2L)).thenReturn(snapshot);
        var active = mock(MedicationRequestDirectory.MedicationRequestSnapshot.class);
        when(active.status()).thenReturn("ACTIVE");
        when(requests.routingSnapshots(1L, List.of(2L, 11L))).thenReturn(Map.of(2L, snapshot, 11L, active));
        var line = mock(DispenseTaskLine.class);
        when(line.id()).thenReturn(3L);
        when(line.requestId()).thenReturn(2L);
        when(line.taskId()).thenReturn(4L);
        when(line.dispensedQuantity()).thenReturn(BigDecimal.TEN);
        when(line.baseQuantityFactor()).thenReturn(BigDecimal.TEN);
        when(lines.findByTenantIdAndRequestIdOrderById(1L, 2L)).thenReturn(List.of(line));
        when(lines.findByTenantIdAndRequestIdIn(1L, List.of(2L))).thenReturn(List.of(line));
        var task = mock(DispenseTask.class);
        when(task.id()).thenReturn(4L);
        when(task.status()).thenReturn(DispenseTaskStatus.COMPLETED);
        when(tasks.findByIdAndTenantId(4L, 1L)).thenReturn(Optional.of(task));
        when(tasks.findByTenantIdAndIdIn(1L, List.of(4L))).thenReturn(List.of(task));
        var issued = List.of(issue(5L, 7L), issue(6L, 8L));
        when(issues.findIssuedLinesByTaskLineIds(1L, List.of(3L))).thenReturn(issued);
        var pending = mock(WardMedicationReturnLineRepository.DispenseLinePendingBaseQuantity.class);
        when(pending.getDispenseLineId()).thenReturn(6L);
        when(pending.getPendingBaseQuantity()).thenReturn(BigDecimal.TEN);
        when(returns.pendingBaseQuantities(1L, List.of(5L, 6L))).thenReturn(List.of(pending));
        var returned = mock(MedicationDispenseLineRepository.DispenseLineReturnedQuantity.class);
        when(returned.getDispenseLineId()).thenReturn(6L);
        when(returned.getReturnedQuantity()).thenReturn(BigDecimal.ONE);
        when(issues.returnedQuantities(1L, List.of(5L, 6L))).thenReturn(List.of(returned));
        when(deliveries.deliveryGates(1L, List.of(7L, 8L))).thenReturn(Map.of(
                7L, new WardDeliveryDirectory.DeliveryGate(true, false, 9L, "IN_TRANSIT", BigDecimal.ZERO, "盒", "WD1"),
                8L, new WardDeliveryDirectory.DeliveryGate(true, true, 10L, "RECEIVED", BigDecimal.valueOf(5), "盒", "WD2")));
        var result = service.closure(1L, 2L);
        var mixed = service.closures(1L, List.of(2L, 11L));
        assertEquals(result, mixed.get(2L));
        assertNull(mixed.get(11L).status());
        assertEquals(List.of(), mixed.get(11L).batches());
        assertEquals("MIXED", result.action());
        assertNull(result.deliveryId());
        assertEquals("WAIT_RECEIPT", result.batches().getFirst().action());
        assertEquals(BigDecimal.ZERO, result.batches().getFirst().returnableQuantity());
        assertEquals("WARD_RETURN", result.batches().getLast().action());
        assertEquals(BigDecimal.ONE, result.batches().getLast().pendingReturnQuantity());
        assertEquals(BigDecimal.valueOf(3), result.returnableQuantity());
    }

    private MedicationDispenseLine issue(long id, long dispenseId) {
        var issue = mock(MedicationDispenseLine.class);
        when(issue.id()).thenReturn(id);
        when(issue.taskLineId()).thenReturn(3L);
        when(issue.medicationDispenseId()).thenReturn(dispenseId);
        when(issue.quantityDispensed()).thenReturn(BigDecimal.valueOf(5));
        when(issue.baseQuantityFactor()).thenReturn(BigDecimal.TEN);
        return issue;
    }
}
