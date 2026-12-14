package com.rhn.inpatient.application;

import com.rhn.inpatient.infrastructure.InpatientOrderTaskRepository;
import com.rhn.pharmacy.api.WardDeliveryDirectory;
import com.rhn.platform.masterdata.api.MedicationRouteDirectory;
import com.rhn.platform.printing.api.PrintDataProvider;
import com.rhn.platform.printing.api.PrintDataRequest;
import com.rhn.platform.printing.api.PrintDataSnapshot;
import com.rhn.platform.printing.api.PrintSourceAccess;
import com.rhn.platform.printing.api.PrintSourceRef;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import com.rhn.shared.time.BusinessTime;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.forbidden;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Component
public class InpatientInfusionPrintData implements PrintDataProvider, PrintSourceAccess {
    public static final String SOURCE = "InpatientInfusionOccurrence";
    public static final String LABEL = "IP.INFUSION.LABEL.PRINT";
    public static final String CARD = "IP.INFUSION.CARD.PRINT";
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(BusinessTime.ZONE);
    private final InpatientOrderApplicationService orders;
    private final InpatientIdentificationPrintData identification;
    private final WardDeliveryDirectory deliveries;
    private final MedicationRouteDirectory routes;
    private final InpatientOrderTaskRepository tasks;
    private final ExecutionContextProvider contexts;
    private final JsonCodec json;

    public InpatientInfusionPrintData(InpatientOrderApplicationService orders, InpatientIdentificationPrintData identification,
                                     WardDeliveryDirectory deliveries, MedicationRouteDirectory routes,
                                     InpatientOrderTaskRepository tasks, ExecutionContextProvider contexts, JsonCodec json) {
        this.orders = orders;
        this.identification = identification;
        this.deliveries = deliveries;
        this.routes = routes;
        this.tasks = tasks;
        this.contexts = contexts;
        this.json = json;
    }

    @Override
    public String providerCode() { return "INPATIENT_INFUSION"; }

    @Override
    public boolean requiresUnclippedOutput() { return true; }

    @Override
    public boolean supports(String sourceType) { return SOURCE.equals(sourceType); }

    @Transactional(readOnly = true)
    public InfusionPreview preview(Long occurrenceId, String taskCode) {
        if (!LABEL.equals(taskCode) && !CARD.equals(taskCode)) {
            throw badRequest("INPATIENT_INFUSION_PRINT_TYPE_INVALID", "输液打印类型不支持");
        }
        var occurrence = orders.infusionOccurrence(occurrenceId);
        var episode = identification.requireCurrent(occurrence.episodeId());
        var tenantId = contexts.requireCurrent().tenantId();
        var dispenseIds = occurrence.tasks().stream().map(task -> task.dispenseId()).filter(Objects::nonNull).distinct().toList();
        var gates = deliveries.deliveryGates(tenantId, dispenseIds);
        var routeTexts = routes.active(tenantId, "INPATIENT", BusinessTime.today()).stream()
                .collect(java.util.stream.Collectors.toMap(value -> value.code(), value -> value.name()));
        var rows = occurrence.tasks().stream().map(task -> {
            var gate = task.dispenseId() == null ? null : gates.get(task.dispenseId());
            boolean ready = !task.pharmacyFulfillmentRequired() || (task.pharmacyFulfilled()
                    && task.dispenseId() != null && gate != null && (!gate.deliveryRequired() || gate.ready()));
            String dose = task.dosageAmount() == null ? "" : task.dosageAmount().stripTrailingZeros().toPlainString()
                    + (task.dosageUnit() == null ? "" : " " + task.dosageUnit());
            return new InfusionPrintRow(task.id(), task.revision(), task.itemName(), dose,
                    routeTexts.getOrDefault(task.routeCode(), task.routeCode()), ready);
        }).toList();
        String planned = TIME.format(occurrence.tasks().getFirst().scheduledAt());
        boolean ready = occurrence.active() && (!LABEL.equals(taskCode) || rows.stream().allMatch(InfusionPrintRow::drugReady));
        String token = InpatientPrintVersion.digest(json.write(rows), taskCode, occurrenceId, episode.wardId(), episode.bedId(),
                episode.revision(), episode.residentName(), occurrence.rateText(), planned, ready);
        return new InfusionPreview(token, episode.id(), episode.encounterId(), episode.residentId(), episode.organizationId(),
                episode.departmentId(), episode.residentName(), episode.episodeNo(), episode.bedNo(), planned,
                occurrence.rateText(), occurrence.active(), ready, rows);
    }

    @Transactional(readOnly = true)
    public InfusionScanView scan(Long occurrenceId) {
        var occurrence = orders.infusionOccurrence(occurrenceId);
        var episode = identification.requireCurrent(occurrence.episodeId());
        return new InfusionScanView(occurrenceId.toString(), episode.episodeNo(), occurrence.tasks().stream().map(task -> task.id().toString()).toList());
    }

    // Serialize initial generation and repeat requests for a single occurrence.
    public void lockOccurrence(Long occurrenceId) {
        tasks.findLocked(contexts.requireCurrent().tenantId(), occurrenceId)
                .filter(value -> occurrenceId.equals(value.infusionOccurrenceId()))
                .orElseThrow(() -> notFound("INPATIENT_INFUSION_OCCURRENCE_NOT_FOUND", "输液执行组次不存在"));
    }

    @Override
    public PrintDataSnapshot load(PrintDataRequest request) {
        var source = request.source();
        if (!supports(source.sourceType()) || !source.selection().containsKey("token")) {
            throw badRequest("INPATIENT_INFUSION_PRINT_PREVIEW_REQUIRED", "请先从住院输液组次打开打印预览");
        }
        var preview = preview(source.sourceId(), request.taskCode());
        if (!preview.token().equals(source.selection().get("token")) || !preview.encounterId().equals(source.encounterId())) {
            throw conflict("INPATIENT_INFUSION_PRINT_STALE", "输液组次信息已变化，请重新预览");
        }
        requirePrintable(preview);
        var payload = new LinkedHashMap<String, Object>();
        payload.put("patientName", preview.patientName());
        payload.put("admissionNo", preview.admissionNo());
        payload.put("bedNo", Objects.toString(preview.bedNo(), "未分床"));
        payload.put("scheduledTime", preview.scheduledTime());
        payload.put("rateText", Objects.toString(preview.rateText(), ""));
        payload.put("occurrenceCode", source.sourceId().toString());
        if (LABEL.equals(request.taskCode())) {
            payload.put("medicationLines", preview.rows().stream()
                    .map(row -> String.join("  ", row.itemName(), row.doseText(), row.routeText()))
                    .collect(java.util.stream.Collectors.joining("\n")));
        } else {
            payload.put("medications", preview.rows().stream().map(row -> Map.of("itemName", row.itemName(),
                    "doseText", row.doseText(), "routeText", row.routeText(), "supplyText", row.drugReady() ? "" : "药未到")).toList());
        }
        return new PrintDataSnapshot(SOURCE, source.sourceId(), InpatientPrintVersion.asVersion(preview.token()),
                preview.residentId(), preview.encounterId(), preview.organizationId(), preview.departmentId(),
                (LABEL.equals(request.taskCode()) ? "输液瓶签" : "输液卡") + "-" + source.sourceId() + ".pdf", payload);
    }

    private void requirePrintable(InfusionPreview preview) {
        if (!preview.active()) throw conflict("INPATIENT_INFUSION_OCCURRENCE_INACTIVE", "输液组次已停嘱或存在非待执行成员");
        if (!preview.printable()) throw conflict("INPATIENT_INFUSION_MEDICATION_NOT_READY", "组内药未到，暂不能打印瓶签");
    }

    @Override
    public void requireAccess(PrintSourceRef source, Long organizationId, Long departmentId) {
        var occurrence = orders.infusionOccurrence(source.sourceId());
        var episode = identification.requireCurrent(occurrence.episodeId());
        if (!organizationId.equals(episode.organizationId()) || !departmentId.equals(episode.departmentId())
                || !occurrence.encounterId().equals(source.encounterId())) {
            throw forbidden("INPATIENT_INFUSION_PRINT_SCOPE_DENIED", "输液组次不属于当前病区");
        }
    }

    @Override
    public void requireReprint(String taskCode, PrintSourceRef source, long sourceVersion) {
        var preview = preview(source.sourceId(), taskCode);
        requirePrintable(preview);
        if (InpatientPrintVersion.asVersion(preview.token()) != sourceVersion) {
            throw conflict("INPATIENT_INFUSION_REPRINT_CHANGED", "当前输液组次与原打印内容不同，请重新生成");
        }
    }

    public record InfusionPreview(String token, Long episodeId, Long encounterId, Long residentId, Long organizationId,
                                  Long departmentId, String patientName, String admissionNo, String bedNo,
                                  String scheduledTime, String rateText, boolean active, boolean printable, List<InfusionPrintRow> rows) {}
    public record InfusionPrintRow(Long taskId, long taskRevision, String itemName, String doseText, String routeText, boolean drugReady) {}
    public record InfusionScanView(String occurrenceCode, String admissionNo, List<String> taskIds) {}
}
