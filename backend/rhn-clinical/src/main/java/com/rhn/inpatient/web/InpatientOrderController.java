package com.rhn.inpatient.web;

import com.rhn.inpatient.api.InpatientOrderViews.BatchTaskExecutionView;
import com.rhn.inpatient.api.InpatientOrderViews.DoctorWorklistView;
import com.rhn.inpatient.api.InpatientOrderViews.NurseWorklistView;
import com.rhn.inpatient.api.InpatientOrderViews.OrderView;
import com.rhn.inpatient.api.InpatientOrderViews.TaskView;
import com.rhn.inpatient.api.InpatientOrderSheetView;
import com.rhn.inpatient.api.InpatientPermissions;
import com.rhn.inpatient.application.InpatientOrderApplicationService;
import com.rhn.inpatient.application.InpatientOrderSheetService;
import com.rhn.inpatient.application.InpatientOrderApplicationService.CreateOrderCommand;
import com.rhn.inpatient.application.InpatientOrderApplicationService.OrderCommand;
import com.rhn.inpatient.application.InpatientOrderApplicationService.PlanCommand;
import com.rhn.inpatient.application.InpatientOrderApplicationService.StopCommand;
import com.rhn.inpatient.application.InpatientOrderApplicationService.TaskCommand;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

@RestController
@RequestMapping("/api/inpatient")
@PreAuthorize(InpatientPermissions.ACCESS)
public class InpatientOrderController {
    private final InpatientOrderApplicationService service;

    private final InpatientOrderSheetService sheets;

    public InpatientOrderController(InpatientOrderApplicationService service, InpatientOrderSheetService sheets) {
        this.service = service;
        this.sheets = sheets;
    }

    @GetMapping("/episodes/{episodeId}/order-sheet")
    InpatientOrderSheetView orderSheet(@PathVariable Long episodeId, @RequestParam String type) {
        return sheets.read(episodeId, type);
    }

    @PostMapping("/orders")
    @ResponseStatus(HttpStatus.CREATED)
    OrderView createDraft(@Valid @RequestBody CreateOrderRequest input) {
        return service.createDraft(new CreateOrderCommand(input.episodeId(), input.orderCategory(),
                input.durationType(), input.catalogItemId(), input.itemCode(), input.itemName(),
                input.dosageAmount(), input.dosageUnit(), input.routeCode(), input.frequencyCode(),
                input.instructions(), input.commandCode(), input.startInfusionGroup(), input.infusionGroupId(),
                input.infusionRateText(), input.priorityCode(), input.selfProvided(), input.quantity(),
                input.plannedStartAt(), input.firstDayTimes()));
    }

    @PostMapping("/orders/{orderId}/sign")
    OrderView sign(@PathVariable Long orderId, @Valid @RequestBody SignRequest input) {
        return service.sign(orderId, new InpatientOrderApplicationService.SignOrderCommand(
                input.expectedRevision(), input.allergyReviewConfirmed(), input.allergyOverrideReason(),
                input.commandCode()));
    }

    @PostMapping("/orders/{orderId}/withdraw")
    OrderView withdraw(@PathVariable Long orderId, @Valid @RequestBody RevisionRequest input) {
        return service.withdraw(orderId, new OrderCommand(input.expectedRevision(), input.commandCode()));
    }

    @DeleteMapping("/orders/{orderId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteDraft(@PathVariable Long orderId, @RequestParam long expectedRevision) {
        service.deleteDraft(orderId, expectedRevision);
    }

    @PostMapping("/orders/{orderId}/verify")
    OrderView verify(@PathVariable Long orderId, @Valid @RequestBody RevisionRequest input) {
        return service.verify(orderId, new OrderCommand(input.expectedRevision(), input.commandCode()));
    }

    @PostMapping("/orders/{orderId}/plans")
    OrderView plan(@PathVariable Long orderId, @Valid @RequestBody PlanRequest input) {
        return service.plan(orderId, new PlanCommand(input.expectedRevision(), input.plannedTimes(), input.commandCode()));
    }

    @PostMapping("/orders/{orderId}/stop")
    OrderView stop(@PathVariable Long orderId, @Valid @RequestBody StopRequest input) {
        return service.stop(orderId, new StopCommand(input.expectedRevision(), input.reason(), input.commandCode(),
                input.stoppedAt()));
    }

    @PostMapping("/orders/{orderId}/verify-stop")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void verifyStop(@PathVariable Long orderId, @Valid @RequestBody RevisionRequest input) {
        service.verifyStop(orderId, new OrderCommand(input.expectedRevision(), input.commandCode()));
    }

    @PostMapping("/order-tasks/{taskId}/execute")
    TaskView execute(@PathVariable Long taskId, @Valid @RequestBody TaskRequest input) {
        return service.execute(taskId, new TaskCommand(input.expectedRevision(), input.outcomeCode(), input.note(),
                input.commandCode()));
    }

    /** 批量执行医嘱任务：一次请求处理多项，逐任务独立事务并返回逐项失败原因。 */
    @PostMapping("/order-tasks/execute-batch")
    BatchTaskExecutionView executeBatch(@Valid @RequestBody BatchTaskRequest input) {
        return service.executeBatch(new InpatientOrderApplicationService.BatchTaskCommand(
                input.items().stream().map(item -> new InpatientOrderApplicationService.BatchTaskItem(
                        item.taskId(), item.expectedRevision())).toList(),
                input.outcomeCode(), input.note(), input.batchCommandCode()));
    }

    @PostMapping("/order-tasks/{taskId}/skip")
    TaskView skip(@PathVariable Long taskId, @Valid @RequestBody TaskRequest input) {
        return service.skip(taskId, new TaskCommand(input.expectedRevision(), input.outcomeCode(), input.note(),
                input.commandCode()));
    }

    @GetMapping("/orders/doctor-worklist")
    DoctorWorklistView doctorWorklist(@RequestParam(required = false) Long episodeId,
                                      @RequestParam(required = false) String status) {
        return service.doctorWorklist(episodeId, status);
    }

    @GetMapping("/order-tasks/nurse-worklist")
    NurseWorklistView nurseWorklist(@RequestParam(required = false) Long episodeId,
                                    @RequestParam(required = false) String status,
                                    @RequestParam(required = false) Instant from,
                                    @RequestParam(required = false) Instant to) {
        return service.nurseWorklist(episodeId, status, from, to);
    }

    public record CreateOrderRequest(
            @NotNull Long episodeId,
            @NotBlank @Pattern(regexp = "MEDICATION|SERVICE|NURSING") String orderCategory,
            @NotBlank @Pattern(regexp = "LONG_TERM|TEMPORARY") String durationType,
            Long catalogItemId,
            @Size(max = 64) String itemCode,
            @Size(max = 300) String itemName,
            @DecimalMin(value = "0", inclusive = false) BigDecimal dosageAmount,
            @Size(max = 64) String dosageUnit,
            @Size(max = 64) String routeCode,
            @Size(max = 64) String frequencyCode,
            @Size(max = 2000) String instructions,
            Boolean startInfusionGroup, Long infusionGroupId, @Size(max = 80) String infusionRateText,
            @Pattern(regexp = "ROUTINE|URGENT|STAT") String priorityCode,
            Boolean selfProvided,
            @DecimalMin(value = "0", inclusive = false) BigDecimal quantity,
            Instant plannedStartAt,
            @Min(1) @Max(24) Integer firstDayTimes,
            @NotBlank @Size(max = 128) String commandCode) {
    }

    public record RevisionRequest(
            @NotNull Long expectedRevision,
            @NotBlank @Size(max = 128) String commandCode) {
    }

    public record SignRequest(
            @NotNull Long expectedRevision,
            Boolean allergyReviewConfirmed,
            @Size(max = 800) String allergyOverrideReason,
            @NotBlank @Size(max = 128) String commandCode) {
    }

    public record PlanRequest(
            @NotNull Long expectedRevision,
            @NotEmpty @Size(max = 128) List<@NotNull Instant> plannedTimes,
            @NotBlank @Size(max = 128) String commandCode) {
    }

    public record TaskRequest(
            @NotNull Long expectedRevision,
            @Size(max = 64) String outcomeCode,
            @Size(max = 1000) String note,
            @NotBlank @Size(max = 128) String commandCode) {
    }

    public record BatchTaskRequest(
            @NotEmpty @Size(max = 100) List<@NotNull @Valid BatchTaskItem> items,
            @Size(max = 64) String outcomeCode,
            @Size(max = 1000) String note,
            @NotBlank @Size(max = 128) String batchCommandCode) {
    }

    public record BatchTaskItem(@NotNull Long taskId, @NotNull Long expectedRevision) {
    }

    public record StopRequest(
            @NotNull Long expectedRevision,
            @NotBlank @Size(max = 1000) String reason,
            @NotBlank @Size(max = 128) String commandCode,
            Instant stoppedAt) {
    }
}
