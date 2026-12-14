package com.rhn.inpatient.application;

import com.rhn.inpatient.api.InpatientOrderViews.TaskView;
import com.rhn.inpatient.api.InpatientViews.EpisodeView;
import com.rhn.inpatient.domain.ServiceLocation;
import com.rhn.inpatient.infrastructure.ServiceLocationRepository;
import com.rhn.platform.masterdata.api.MedicationRouteDirectory;
import com.rhn.platform.masterdata.api.MedicationRouteDirectory.RouteSnapshot;
import com.rhn.platform.organization.api.OrganizationDirectory;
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

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.forbidden;

@Component
public class InpatientWardPrintData implements PrintDataProvider, PrintSourceAccess {
    public static final String SOURCE = "InpatientWardExecution";
    public static final String EXECUTION = "IP.NURSE.EXECUTION_SHEET.PRINT";
    public static final String ORAL_PREPARATION = "IP.NURSE.ORAL_PREPARATION.PRINT";
    private static final Set<String> INJECTION_ROUTES = Set.of("IV", "IM", "SC", "ID");
    private final ExecutionContextProvider contexts;
    private final InpatientOrderApplicationService orders;
    private final InpatientApplicationService admissions;
    private final ServiceLocationRepository locations;
    private final MedicationRouteDirectory routes;
    private final OrganizationDirectory organizations;
    private final JsonCodec json;

    public InpatientWardPrintData(ExecutionContextProvider contexts, InpatientOrderApplicationService orders,
                                  InpatientApplicationService admissions, ServiceLocationRepository locations,
                                  MedicationRouteDirectory routes, OrganizationDirectory organizations, JsonCodec json) {
        this.contexts = contexts;
        this.orders = orders;
        this.admissions = admissions;
        this.locations = locations;
        this.routes = routes;
        this.organizations = organizations;
        this.json = json;
    }

    @Override
    public String providerCode() { return "INPATIENT_WARD_EXECUTION"; }

    @Override
    public boolean supports(String sourceType) { return SOURCE.equals(sourceType); }

    @Transactional(readOnly = true)
    public WardPrintPreview preview(Long wardId, String taskCode, LocalDate date, Shift shift, Category category) {
        title(taskCode);
        var context = contexts.requireCurrent();
        ServiceLocation ward = requireWard(wardId);
        Category selected = ORAL_PREPARATION.equals(taskCode) ? Category.ORAL : category;
        var organization = organizations.requireOrganization(context.tenantId(), context.organizationId());
        ZoneId zone = organization.timezoneCode() == null || organization.timezoneCode().isBlank()
                ? BusinessTime.ZONE : ZoneId.of(organization.timezoneCode());
        var start = date.atTime(shift.startHour, 0).atZone(zone).toInstant();
        var end = date.atStartOfDay().plusHours(shift.startHour + 8).atZone(zone).toInstant();
        Map<Long, EpisodeView> patients = admissions.activeWardEpisodes(wardId).stream()
                .collect(Collectors.toMap(EpisodeView::id, Function.identity()));
        var routeCache = new HashMap<String, Optional<RouteSnapshot>>();
        var rows = new ArrayList<WardPrintRow>();
        int excludedUnclassified = 0;
        for (TaskView task : orders.nurseWorklist(null, "PLANNED", start, end).tasks()) {
            EpisodeView episode = patients.get(task.episodeId());
            if (episode == null || !task.scheduledAt().isBefore(end)) continue;
            Category actual = classify(task, routeCache, context.tenantId(), date);
            if (actual == null) {
                excludedUnclassified++;
            } else if (actual == selected) {
                String dose = task.dosageAmount() == null ? "" : task.dosageAmount().stripTrailingZeros().toPlainString()
                        + (task.dosageUnit() == null ? "" : " " + task.dosageUnit());
                String time = DateTimeFormatter.ofPattern("HH:mm").withZone(zone).format(task.scheduledAt());
                rows.add(new WardPrintRow(task.id(), task.revision(), episode.revision(), episode.bedNo(),
                        episode.residentName(), episode.episodeNo(), task.itemName(), dose, time, ""));
            }
        }
        rows.sort(Comparator.comparing(WardPrintRow::bedNo, Comparator.nullsLast(InpatientWardBoardService::compareNatural))
                .thenComparing(WardPrintRow::scheduledTime).thenComparing(WardPrintRow::taskId));
        String token = InpatientPrintVersion.digest(json.write(rows), taskCode, wardId, ward.name(), date, shift, selected,
                excludedUnclassified);
        return new WardPrintPreview(token, ward.name(), date, shift.label, selected.label, List.copyOf(rows), excludedUnclassified);
    }

    private Category classify(TaskView task, Map<String, Optional<RouteSnapshot>> cache, Long tenantId, LocalDate date) {
        return switch (task.orderCategory()) {
            case "NURSING" -> Category.NURSING;
            case "SERVICE" -> Category.TREATMENT;
            case "MEDICATION" -> task.routeCode() == null ? null : cache.computeIfAbsent(task.routeCode(),
                    code -> routes.resolveActive(tenantId, code, "INPATIENT", date)).map(this::medicationCategory).orElse(null);
            default -> null;
        };
    }

    private Category medicationCategory(RouteSnapshot route) {
        if ("ORAL".equals(route.code())) return Category.ORAL;
        if (route.infusion()) return Category.INFUSION;
        if (INJECTION_ROUTES.contains(route.code())) return Category.INJECTION;
        return Category.TREATMENT;
    }

    @Override
    public PrintDataSnapshot load(PrintDataRequest request) {
        PrintSourceRef source = request.source();
        if (!supports(source.sourceType()) || !source.selection().containsKey("token")) {
            throw badRequest("INPATIENT_WARD_PRINT_SELECTION_REQUIRED", "请先选择病区、日期、班次和医嘱类别并预览");
        }
        var selection = source.selection();
        var preview = preview(source.sourceId(), request.taskCode(), LocalDate.parse(selection.get("date")),
                Shift.valueOf(selection.get("shift")), Category.valueOf(selection.get("category")));
        if (!preview.token().equals(selection.get("token"))) {
            throw conflict("INPATIENT_WARD_PRINT_STALE", "本班病区执行任务已变化，请重新预览");
        }
        if (preview.rows().isEmpty()) {
            throw conflict("INPATIENT_WARD_PRINT_EMPTY", "当前筛选范围内没有可打印的执行任务");
        }
        var context = contexts.requireCurrent();
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("wardName", preview.wardName());
        payload.put("businessDate", preview.businessDate().toString());
        payload.put("shiftText", preview.shiftText());
        payload.put("categoryText", preview.categoryText());
        payload.put("rows", preview.rows().stream().map(row -> Map.of(
                "taskId", row.taskId().toString(), "bedNo", row.bedNo() == null ? "未分床" : row.bedNo(),
                "patientName", row.patientName(), "admissionNo", row.admissionNo(), "itemName", row.itemName(),
                "doseText", row.doseText(), "scheduledTime", row.scheduledTime(), "signature", row.signature())).toList());
        return new PrintDataSnapshot(SOURCE, source.sourceId(), InpatientPrintVersion.asVersion(preview.token()), null,
                null, context.organizationId(), context.departmentId(), title(request.taskCode()) + "-" + preview.businessDate() + ".pdf", payload);
    }

    @Override
    public void requireAccess(PrintSourceRef source, Long organizationId, Long departmentId) {
        ServiceLocation ward = requireWard(source.sourceId());
        if (!organizationId.equals(ward.organizationId()) || !departmentId.equals(ward.departmentId())) {
            throw forbidden("INPATIENT_WARD_PRINT_SCOPE_DENIED", "原打印记录已不属于当前病区");
        }
    }

    public ServiceLocation requireWard(Long wardId) {
        var context = contexts.requireCurrent();
        if (!InpatientPrintVersion.canPrint(context)) {
            throw forbidden("INPATIENT_WARD_PRINT_SCOPE_DENIED", "无权打印当前病区的执行单");
        }
        return locations.findByIdAndTenantId(wardId, context.tenantId())
                .filter(ward -> "WARD".equals(ward.locationType()) && "ACTIVE".equals(ward.status())
                        && context.organizationId().equals(ward.organizationId())
                        && context.departmentId().equals(ward.departmentId()))
                .orElseThrow(() -> forbidden("INPATIENT_WARD_PRINT_SCOPE_DENIED", "病区不属于当前护理工作上下文"));
    }

    private String title(String taskCode) {
        return switch (taskCode) {
            case EXECUTION -> "护士执行单";
            case ORAL_PREPARATION -> "口服药摆药单";
            default -> throw badRequest("INPATIENT_WARD_PRINT_TYPE_INVALID", "病区执行打印类型不支持");
        };
    }

    public enum Shift {
        NIGHT(0, "夜班"), DAY(8, "白班"), EVENING(16, "晚班");
        private final int startHour;
        private final String label;
        Shift(int startHour, String label) { this.startHour = startHour; this.label = label; }
    }

    public enum Category {
        ORAL("口服"), INJECTION("注射"), INFUSION("输液"), TREATMENT("治疗"), NURSING("护理");
        private final String label;
        Category(String label) { this.label = label; }
    }

    public record WardPrintPreview(String token, String wardName, LocalDate businessDate, String shiftText,
                                   String categoryText, List<WardPrintRow> rows, int unclassifiedCount) {}
    public record WardPrintRow(Long taskId, long taskRevision, long episodeRevision, String bedNo, String patientName,
                               String admissionNo, String itemName, String doseText, String scheduledTime, String signature) {}
}
