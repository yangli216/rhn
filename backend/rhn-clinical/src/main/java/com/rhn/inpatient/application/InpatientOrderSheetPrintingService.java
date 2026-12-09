package com.rhn.inpatient.application;

import com.rhn.inpatient.api.InpatientOrderSheetView;
import com.rhn.inpatient.domain.InpatientOrderSheetPrint;
import com.rhn.inpatient.infrastructure.CareEpisodeRepository;
import com.rhn.inpatient.infrastructure.InpatientEncounterRepository;
import com.rhn.inpatient.infrastructure.InpatientOrderSheetPrintRepository;
import com.rhn.platform.printing.api.FixedOrderSheetLayout;
import com.rhn.platform.printing.api.OrderSheetPrinting;
import com.rhn.platform.printing.api.PrintDataSnapshot;
import com.rhn.platform.printing.api.PrintReceipt;
import com.rhn.platform.printing.api.PrintTaskCodes;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import com.rhn.shared.text.Strings;
import com.rhn.shared.time.BusinessTime;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class InpatientOrderSheetPrintingService {
    private static final DateTimeFormatter CLOCK = DateTimeFormatter.ofPattern("HH:mm").withZone(BusinessTime.ZONE);
    private final InpatientOrderSheetService sheets;
    private final ExecutionContextProvider contexts;
    private final CareEpisodeRepository episodes;
    private final InpatientEncounterRepository encounters;
    private final InpatientOrderSheetPrintRepository history;
    private final OrderSheetPrinting printing;
    private final FixedOrderSheetLayout layout;
    private final JsonCodec json;

    public InpatientOrderSheetPrintingService(InpatientOrderSheetService sheets, ExecutionContextProvider contexts,
                                              CareEpisodeRepository episodes, InpatientEncounterRepository encounters,
                                              InpatientOrderSheetPrintRepository history,
                                              OrderSheetPrinting printing, FixedOrderSheetLayout layout, JsonCodec json) {
        this.sheets = sheets;
        this.contexts = contexts;
        this.episodes = episodes;
        this.encounters = encounters;
        this.history = history;
        this.printing = printing;
        this.layout = layout;
        this.json = json;
    }

    @Transactional(readOnly = true)
    public InpatientOrderSheetPrintStatus status(Long episodeId, String type) {
        InpatientOrderSheetView sheet = sheets.read(episodeId, type);
        List<InpatientOrderSheetPrint> batches = batches(contexts.requireCurrent(), episodeId, type);
        InpatientOrderSheetPrint pending = pending(batches);
        Map<Integer, InpatientOrderSheetPrint> confirmed = confirmedPages(batches);
        Map<String, OrderLine> printedRows = printedRows(confirmed);
        return new InpatientOrderSheetPrintStatus(batches.reversed().stream().map(this::view).toList(),
                pending == null ? null : printing.orderSheetReceipt(pending.jobId()),
                replacementPages(confirmed, batches, currentRows(sheet)),
                sheet.orders().stream().anyMatch(row -> unfinished(printedRows.get(row.rowKey()))));
    }

    @Transactional
    public InpatientOrderSheetPrintGeneration generate(Long episodeId, String type, String command, Integer reprintPage) {
        InpatientOrderSheetView sheet = sheets.read(episodeId, type);
        ExecutionContext context = contexts.requireCurrent();
        var episode = episodes.findLocked(context.tenantId(), episodeId)
                .orElseThrow(() -> notFound("INPATIENT_EPISODE_NOT_FOUND", "住院记录不存在"));
        List<InpatientOrderSheetPrint> batches = batches(context, episodeId, type);
        for (InpatientOrderSheetPrint batch : batches) {
            if (command.equals(batch.commandCode())) {
                boolean intentMatches = reprintPage == null ? !"REPRINT".equals(batch.action())
                        : reprintPage == batch.pageNo() && "REPRINT".equals(batch.action());
                if (!intentMatches || !context.subjectId().equals(batch.createdBy())) {
                    throw conflict("INPATIENT_SHEET_COMMAND_REUSED", "打印请求号已用于其他操作");
                }
                return generation(batch);
            }
        }
        if (pending(batches) != null) throw conflict("INPATIENT_SHEET_PAPER_PENDING", "请先核对上一批纸面结果");
        Map<Integer, InpatientOrderSheetPrint> confirmed = confirmedPages(batches);
        Map<String, OrderLine> current = currentRows(sheet);
        String purpose = sheet.readOnly() ? "ARCHIVE_COPY" : "CLINICAL_USE";
        Placement placement;
        if (reprintPage != null) {
            placement = reprint(reprintPage, batches, confirmed, current);
        } else {
            if (!replacementPages(confirmed, batches, current).isEmpty()) {
                throw conflict("INPATIENT_SHEET_REPRINT_REQUIRED", "有旧页需要整页更换，请先处理后续打");
            }
            placement = append(sheet, purpose, confirmed, current);
        }
        var encounter = encounters.findByTenantIdAndEpisodeId(context.tenantId(), episodeId)
                .orElseThrow(() -> notFound("INPATIENT_ENCOUNTER_NOT_FOUND", "住院接触不存在"));
        var scoped = new PrintDataSnapshot("INPATIENT_ORDER_SHEET", episodeId, batches.size() + 1L,
                episode.residentId(), encounter.id(), episode.organizationId(), encounter.departmentId(),
                "inpatient-order-sheet-" + placement.pageNo() + ".pdf", payload(placement.page()));
        PrintReceipt receipt = printing.generateOrderSheetPage(placement.version(), scoped, purpose,
                new FixedOrderSheetLayout.Slice(placement.start(), placement.start(), placement.end() - placement.start(),
                        placement.start() == 0), placement.originalJobId(), placement.reason());
        InpatientOrderSheetPrint batch = history.save(new InpatientOrderSheetPrint(context.tenantId(), episodeId, type,
                placement.pageNo(), placement.start(), placement.end(), placement.action(), command, receipt.jobId(),
                json.write(placement.version()), json.write(placement.page()), context.subjectId()));
        return new InpatientOrderSheetPrintGeneration(view(batch), receipt);
    }

    @Transactional
    public InpatientOrderSheetPrintBatch markOrConfirm(Long episodeId, String type, Long batchId, String result, String reason) {
        sheets.read(episodeId, type);
        ExecutionContext context = contexts.requireCurrent();
        episodes.findLocked(context.tenantId(), episodeId)
                .orElseThrow(() -> notFound("INPATIENT_EPISODE_NOT_FOUND", "住院记录不存在"));
        InpatientOrderSheetPrint batch = batches(context, episodeId, type).stream().filter(value -> batchId.equals(value.id()))
                .findFirst().orElseThrow(() -> notFound("INPATIENT_SHEET_BATCH_NOT_FOUND", "打印批次不存在"));
        if (!batch.awaitingPaperResult()) {
            if (Objects.equals(result, batch.paperResult())) return view(batch);
            throw conflict("INPATIENT_SHEET_PAPER_SETTLED", "纸面结果已经登记");
        }
        if ("DISPATCHING".equals(result)) {
            if (batch.dispatchStartedAt() != null || batch.paperResult() != null) {
                throw conflict("INPATIENT_SHEET_ALREADY_DISPATCHING", "打印已发起，请先核对本次纸面结果");
            }
            batch.startDispatch();
            return view(batch);
        }
        if ("SUBMITTED".equals(result)) {
            if (batch.dispatchStartedAt() == null) {
                throw conflict("INPATIENT_SHEET_DISPATCH_REQUIRED", "请先发起打印提交");
            }
            batch.markSubmitted();
            return view(batch);
        }
        if (!Set.of("PRINTED", "NOT_PRINTED", "PARTIAL", "UNCERTAIN").contains(result)) {
            throw badRequest("INPATIENT_SHEET_PAPER_RESULT_INVALID", "纸面结果无效");
        }
        String note = Strings.trimToNull(reason);
        if (!"PRINTED".equals(result) && note == null) {
            throw badRequest("INPATIENT_SHEET_PAPER_NOTE_REQUIRED", "请填写实际纸面情况");
        }
        if (("PRINTED".equals(result) || "PARTIAL".equals(result)) && batch.dispatchStartedAt() == null) {
            throw conflict("INPATIENT_SHEET_NOT_SUBMITTED", "请先提交打印，再核对纸面结果");
        }
        batch.recordResult(result, note, context.subjectId());
        return view(batch);
    }

    private Placement append(InpatientOrderSheetView sheet, String purpose, Map<Integer, InpatientOrderSheetPrint> confirmed,
                             Map<String, OrderLine> current) {
        Map<String, OrderLine> printed = printedRows(confirmed);
        List<OrderLine> additions = current.values().stream().filter(row -> unfinished(printed.get(row.rowKey())))
                .map(row -> resume(row, printed.get(row.rowKey()))).toList();
        if (additions.isEmpty()) throw conflict("INPATIENT_SHEET_NO_NEW_ROWS", "当前没有可打印的新增医嘱");
        int lastPage = confirmed.keySet().stream().max(Integer::compareTo).orElse(0);
        InpatientOrderSheetPrint latest = confirmed.get(lastPage);
        if (latest != null) {
            var locked = version(latest);
            Page previous = page(latest);
            Placement overlay = fit(lastPage, locked, previous.header(), previous.orders(), additions, latest.nextLine());
            if (overlay != null) return overlay;
        }
        var selected = printing.selectOrderSheetVersion(taskCode(sheet.sheetType()), purpose);
        int pageNo = lastPage + 1;
        Map<String, Object> header = header(sheet, pageNo);
        Placement fresh = fit(pageNo, selected, header, List.of(), additions, 0);
        if (fresh != null) return fresh;
        OrderLine fragment = splitOverlongOrder(additions.getFirst(), selected, header);
        return fit(pageNo, selected, header, List.of(), List.of(fragment), 0);
    }

    private Map<String, OrderLine> printedRows(Map<Integer, InpatientOrderSheetPrint> confirmed) {
        Map<String, OrderLine> printed = new LinkedHashMap<>();
        confirmed.entrySet().stream().sorted(Map.Entry.comparingByKey()).forEach(entry ->
                page(entry.getValue()).orders().forEach(order -> printed.put(order.rowKey(), order)));
        return printed;
    }

    private static boolean unfinished(OrderLine printed) {
        return printed == null || printed.remaining() != null;
    }

    private static OrderLine resume(OrderLine order, OrderLine printed) {
        return printed == null ? order : new OrderLine(order.rowKey(), printed.remaining(), order.fields(), null, true);
    }

    /** Carries the unprinted text forward as text, so a new page can reflow it with its current template. */
    private OrderLine splitOverlongOrder(OrderLine order, OrderSheetPrinting.Version version, Map<String, Object> header) {
        List<String> splittable = List.of("orderText", "executionResult");
        Map<String, Object> prefix = new LinkedHashMap<>(order.fields());
        splittable.forEach(prefix::remove);
        Map<String, Object> remaining = new LinkedHashMap<>();
        for (String field : splittable) {
            if (!(order.fields().get(field) instanceof String text)) continue;
            int codePoints = text.codePointCount(0, text.length());
            int low = 0;
            int high = codePoints;
            while (low < high) {
                int middle = (low + high + 1) / 2;
                prefix.put(field, text.substring(0, text.offsetByCodePoints(0, middle)));
                if (fitsPage(version, header, order.rowKey(), prefix)) low = middle;
                else high = middle - 1;
            }
            int cut = text.offsetByCodePoints(0, low);
            if (cut > 0) prefix.put(field, text.substring(0, cut));
            else prefix.remove(field);
            if (cut < text.length()) remaining.put(field, text.substring(cut));
        }
        if (remaining.isEmpty() || splittable.stream().noneMatch(prefix::containsKey)
                || !fitsPage(version, header, order.rowKey(), prefix)) {
            throw conflict("INPATIENT_SHEET_ROW_EXCEEDS_PAGE", "模板无法容纳医嘱单的固定字段，请核对模板列宽及可用行位");
        }
        return new OrderLine(order.rowKey(), prefix, order.original(), remaining, order.continued());
    }

    private boolean fitsPage(OrderSheetPrinting.Version version, Map<String, Object> header, String key, Map<String, Object> fields) {
        var draft = new OrderLine(key, fields, null, null, false);
        var measured = layout.measureOrderSheet(version.configJson(), payload(new Page(header, List.of(draft))));
        return measured.orderLineCounts().getFirst() <= measured.pageCapacity();
    }

    private Placement fit(int pageNo, OrderSheetPrinting.Version version, Map<String, Object> header, List<OrderLine> oldRows,
                          List<OrderLine> additions, int alreadyPrinted) {
        List<OrderLine> combined = new ArrayList<>(oldRows);
        combined.addAll(additions);
        var measurement = layout.measureOrderSheet(version.configJson(), payload(new Page(header, combined)));
        int next = alreadyPrinted;
        int endIndex = oldRows.size();
        for (int index = endIndex; index < combined.size(); index++) {
            int lines = measurement.orderLineCounts().get(index);
            if (next + lines > measurement.pageCapacity()) break;
            next += lines;
            endIndex++;
        }
        if (endIndex == oldRows.size()) return null;
        return new Placement(pageNo, alreadyPrinted, next, alreadyPrinted == 0 ? "FIRST" : "CONTINUE",
                version, new Page(header, List.copyOf(combined.subList(0, endIndex))), null, null);
    }

    private Placement reprint(int pageNo, List<InpatientOrderSheetPrint> batches,
                              Map<Integer, InpatientOrderSheetPrint> confirmed, Map<String, OrderLine> current) {
        InpatientOrderSheetPrint previous = latestPartials(batches).getOrDefault(pageNo, confirmed.get(pageNo));
        if (previous == null) throw notFound("INPATIENT_SHEET_PAGE_NOT_FOUND", "医嘱单页不存在");
        Page old = page(previous);
        List<OrderLine> rows = old.orders().stream().map(row -> refreshPrintFacts(row, current.get(row.rowKey()))).toList();
        Page updated = new Page(old.header(), rows);
        var locked = version(previous);
        var measured = layout.measureOrderSheet(locked.configJson(), payload(updated));
        int end = measured.orderLineCounts().stream().mapToInt(Integer::intValue).sum();
        if (end > measured.pageCapacity()) {
            throw conflict("INPATIENT_SHEET_REPRINT_EXCEEDS_PAGE", "完整内容超出锁定的纸面版式，请由病案人员核对处理");
        }
        return new Placement(pageNo, 0, end, "REPRINT", locked, updated, previous.jobId(),
                "PARTIAL".equals(previous.paperResult()) ? "部分出纸，整页补打" : "医嘱单整页重打");
    }

    private OrderLine refreshPrintFacts(OrderLine fragment, OrderLine current) {
        if (current == null || fragment.original().equals(current.fields())) return fragment;
        if (fragment.sourceFields() == null) return current;
        Map<String, Object> updated = new LinkedHashMap<>(fragment.fields());
        for (String key : current.fields().keySet()) {
            Object previous = fragment.original().get(key);
            Object value = current.fields().get(key);
            if (Objects.equals(previous, value) || fragment.continued()) continue;
            if (fragment.remaining() != null && fragment.remaining().containsKey(key)) {
                throw conflict("INPATIENT_SHEET_REPRINT_FRAGMENT_CHANGED", "跨页医嘱的文字已变化，请由病案人员核对原页和续页");
            }
            updated.put(key, value);
        }
        return new OrderLine(fragment.rowKey(), updated, current.fields(), fragment.remaining(), fragment.continued());
    }

    private List<Integer> replacementPages(Map<Integer, InpatientOrderSheetPrint> confirmed,
                                           List<InpatientOrderSheetPrint> batches, Map<String, OrderLine> current) {
        Set<Integer> partial = latestPartials(batches).keySet();
        return java.util.stream.Stream.concat(partial.stream(), confirmed.entrySet().stream()
                        .filter(entry -> page(entry.getValue()).orders().stream().anyMatch(order ->
                                current.containsKey(order.rowKey()) && !current.get(order.rowKey()).fields().equals(order.original())))
                        .map(Map.Entry::getKey)).distinct().sorted().toList();
    }

    private Map<Integer, InpatientOrderSheetPrint> latestPartials(List<InpatientOrderSheetPrint> batches) {
        Map<Integer, InpatientOrderSheetPrint> byPage = new LinkedHashMap<>();
        for (InpatientOrderSheetPrint batch : batches) {
            if ("PARTIAL".equals(batch.paperResult())) byPage.put(batch.pageNo(), batch);
            if ("PRINTED".equals(batch.paperResult())) byPage.remove(batch.pageNo());
        }
        return byPage;
    }

    private Map<Integer, InpatientOrderSheetPrint> confirmedPages(List<InpatientOrderSheetPrint> batches) {
        Map<Integer, InpatientOrderSheetPrint> confirmed = new LinkedHashMap<>();
        for (InpatientOrderSheetPrint batch : batches) {
            if ("PRINTED".equals(batch.paperResult())) confirmed.put(batch.pageNo(), batch);
        }
        return confirmed;
    }

    private InpatientOrderSheetPrint pending(List<InpatientOrderSheetPrint> batches) {
        return batches.stream().filter(InpatientOrderSheetPrint::awaitingPaperResult).findFirst().orElse(null);
    }

    private List<InpatientOrderSheetPrint> batches(ExecutionContext context, Long episodeId, String type) {
        return history.findByTenantIdAndEpisodeIdAndSheetTypeOrderByIdAsc(context.tenantId(), episodeId, type);
    }

    private InpatientOrderSheetPrintGeneration generation(InpatientOrderSheetPrint batch) { return new InpatientOrderSheetPrintGeneration(view(batch), printing.orderSheetReceipt(batch.jobId())); }
    private Page page(InpatientOrderSheetPrint batch) { return json.read(batch.pageJson(), Page.class); }
    private OrderSheetPrinting.Version version(InpatientOrderSheetPrint batch) { return json.read(batch.templateJson(), OrderSheetPrinting.Version.class); }

    private InpatientOrderSheetPrintBatch view(InpatientOrderSheetPrint batch) {
        String actionText = switch (batch.action()) {
            case "FIRST" -> "新页";
            case "CONTINUE" -> "同纸续打";
            case "REPRINT" -> "整页重打";
            default -> "—";
        };
        String paperResultText = switch (batch.paperResult()) {
            case "PRINTED" -> "已确认出纸";
            case "NOT_PRINTED" -> "未出纸";
            case "PARTIAL" -> "部分出纸，已登记作废";
            case "UNCERTAIN" -> "结果待核对";
            case null, default -> batch.submittedAt() != null ? "待纸面确认"
                    : batch.dispatchStartedAt() != null ? "待核对提交结果" : "已生成";
        };
        return new InpatientOrderSheetPrintBatch(batch.id(), batch.pageNo(), batch.action(), actionText,
                batch.startLine(), batch.nextLine(), version(batch).versionNo(), batch.paperResult(), paperResultText,
                batch.createdAt(), batch.dispatchStartedAt(), batch.submittedAt(), batch.confirmedBy(), batch.confirmedAt(), batch.resultNote());
    }

    private Map<String, OrderLine> currentRows(InpatientOrderSheetView sheet) {
        return sheet.orders().stream().map(row -> new OrderLine(row.rowKey(), fields(row), null, null, false))
                .collect(Collectors.toMap(OrderLine::rowKey, Function.identity(), (left, right) -> left, LinkedHashMap::new));
    }

    private Map<String, Object> fields(InpatientOrderSheetView.InpatientOrderSheetRow row) {
        Map<String, Object> result = new LinkedHashMap<>();
        put(result, "orderText", row.orderText());
        put(result, "orderingDoctor", row.orderingDoctor());
        putTime(result, "startedAt", "startTime", row.startedAt());
        put(result, "verifyingNurse", row.verifyingNurse());
        putTime(result, "stoppedAt", "stopTime", row.stoppedAt());
        put(result, "stoppingDoctor", row.stoppingDoctor());
        put(result, "stopVerifyingNurse", row.stopVerifyingNurse());
        putTime(result, "orderedAt", "orderTime", row.orderedAt());
        putTime(result, "executedAt", "executionTime", row.executedAt());
        put(result, "executingNurse", row.executingNurse());
        put(result, "executionResult", row.executionResult());
        return result;
    }

    private static void putTime(Map<String, Object> fields, String date, String time, Instant value) {
        if (value != null) {
            fields.put(date, value.toString());
            fields.put(time, CLOCK.format(value));
        }
    }

    private Map<String, Object> header(InpatientOrderSheetView sheet, int page) {
        Map<String, Object> header = new LinkedHashMap<>();
        put(header, "organizationName", sheet.organizationName());
        put(header, "departmentName", sheet.departmentName());
        put(header, "wardName", sheet.wardName());
        put(header, "bedNo", sheet.bedNo());
        put(header, "patientName", sheet.patientName());
        put(header, "admissionNo", sheet.admissionNo());
        put(header, "genderText", sheet.genderText());
        put(header, "ageText", sheet.ageText());
        header.put("pageNumber", page);
        return header;
    }

    private static void put(Map<String, Object> fields, String key, String value) { if (value != null) fields.put(key, value); }

    private static Map<String, Object> payload(Page page) {
        Map<String, Object> payload = new LinkedHashMap<>(page.header());
        payload.put("orders", page.orders().stream().map(OrderLine::fields).toList());
        return payload;
    }

    private static String taskCode(String type) {
        return InpatientOrderSheetService.LONG_TERM.equals(type) ? PrintTaskCodes.INPATIENT_LONG_TERM_ORDER_SHEET
                : PrintTaskCodes.INPATIENT_TEMPORARY_ORDER_SHEET;
    }

    public record InpatientOrderSheetPrintBatch(Long id, int pageNo, String action, String actionText, int startLine, int nextLine, int templateVersion,
                        String paperResult, String paperResultText, Instant generatedAt, Instant dispatchStartedAt, Instant submittedAt,
                        Long confirmedBy, Instant confirmedAt, String resultNote) {}
    public record InpatientOrderSheetPrintStatus(List<InpatientOrderSheetPrintBatch> batches, PrintReceipt pendingReceipt, List<Integer> replacementPages, boolean hasNewRows) {}
    public record InpatientOrderSheetPrintGeneration(InpatientOrderSheetPrintBatch batch, PrintReceipt receipt) {}
    public record Page(Map<String, Object> header, List<OrderLine> orders) {}
    public record OrderLine(String rowKey, Map<String, Object> fields, Map<String, Object> sourceFields,
                            Map<String, Object> remaining, boolean continued) {
        Map<String, Object> original() { return sourceFields == null ? fields : sourceFields; }
    }
    private record Placement(int pageNo, int start, int end, String action, OrderSheetPrinting.Version version,
                             Page page, Long originalJobId, String reason) {}
}
