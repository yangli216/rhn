package com.rhn.pharmacy.application;

import com.rhn.shared.time.BusinessTime;
import com.rhn.pharmacy.api.InventoryTraceViews.ReceiptTraceLineView;
import com.rhn.pharmacy.api.InventoryTraceViews.ReceiptTraceSummaryView;
import com.rhn.pharmacy.api.InventoryTraceViews.TraceCodeBatchScanView;
import com.rhn.pharmacy.api.InventoryTraceViews.TraceCodeLedgerRowView;
import com.rhn.pharmacy.api.InventoryTraceViews.TraceCodeMetricsView;
import com.rhn.pharmacy.api.InventoryTraceViews.TraceCodePageView;
import com.rhn.pharmacy.api.InventoryTraceViews.TraceCodeView;
import com.rhn.pharmacy.api.InventoryTraceViews.TraceDetailView;
import com.rhn.pharmacy.api.InventoryTraceViews.TraceEventView;
import com.rhn.pharmacy.domain.GoodsReceipt;
import com.rhn.pharmacy.domain.GoodsReceiptLine;
import com.rhn.pharmacy.domain.GoodsReceiptStatus;
import com.rhn.pharmacy.domain.InventoryTraceCode;
import com.rhn.pharmacy.domain.InventoryTraceCodeStatus;
import com.rhn.pharmacy.domain.InventoryTraceEvent;
import com.rhn.pharmacy.domain.StockItem;
import com.rhn.pharmacy.domain.StockLot;
import com.rhn.pharmacy.domain.StockSite;
import com.rhn.pharmacy.infrastructure.GoodsReceiptLineRepository;
import com.rhn.pharmacy.infrastructure.GoodsReceiptRepository;
import com.rhn.pharmacy.infrastructure.InventoryTraceCodeRepository;
import com.rhn.pharmacy.infrastructure.InventoryTraceEventRepository;
import com.rhn.pharmacy.infrastructure.StockItemRepository;
import com.rhn.pharmacy.infrastructure.StockLotRepository;
import com.rhn.pharmacy.infrastructure.StockSiteRepository;
import com.rhn.platform.masterdata.api.CatalogLifecycleDirectory;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.text.Strings;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class InventoryTraceApplicationService {
    /** 台账指标口径：在库/已开包、调拨在途、异常状态。 */
    private static final List<InventoryTraceCodeStatus> AVAILABLE_METRIC_STATUSES = List.of(
            InventoryTraceCodeStatus.AVAILABLE, InventoryTraceCodeStatus.OPENED, InventoryTraceCodeStatus.PARTIALLY_ISSUED);
    private static final List<InventoryTraceCodeStatus> EXCEPTION_METRIC_STATUSES = List.of(
            InventoryTraceCodeStatus.DAMAGED, InventoryTraceCodeStatus.QUARANTINED);
    private final InventoryTraceCodeRepository codeRepository;
    private final InventoryTraceEventRepository eventRepository;
    private final GoodsReceiptRepository receiptRepository;
    private final GoodsReceiptLineRepository receiptLineRepository;
    private final StockSiteRepository siteRepository;
    private final StockItemRepository itemRepository;
    private final StockLotRepository stockLotRepository;
    private final CatalogLifecycleDirectory catalogDirectory;
    private final ExecutionContextProvider contextProvider;

    public InventoryTraceApplicationService(InventoryTraceCodeRepository codeRepository,
            InventoryTraceEventRepository eventRepository, GoodsReceiptRepository receiptRepository,
            GoodsReceiptLineRepository receiptLineRepository, StockSiteRepository siteRepository,
            StockItemRepository itemRepository, StockLotRepository stockLotRepository,
            CatalogLifecycleDirectory catalogDirectory, ExecutionContextProvider contextProvider) {
        this.codeRepository = codeRepository; this.eventRepository = eventRepository;
        this.receiptRepository = receiptRepository; this.receiptLineRepository = receiptLineRepository;
        this.siteRepository = siteRepository; this.itemRepository = itemRepository;
        this.stockLotRepository = stockLotRepository;
        this.catalogDirectory = catalogDirectory; this.contextProvider = contextProvider;
    }

    @Transactional
    public ReceiptTraceSummaryView registerReceiptCodes(Long receiptId, RegisterReceiptCodesCommand input) {
        ExecutionContext context = requireContext(); GoodsReceipt receipt = lockReceipt(context, receiptId);
        if (!Set.of(GoodsReceiptStatus.ACCEPTED, GoodsReceiptStatus.PARTIALLY_ACCEPTED).contains(receipt.status())) {
            throw conflict("TRACE_RECEIPT_STATE_INVALID", "只有完成验收且尚未入库的到货单可以登记追溯码");
        }
        List<GoodsReceiptLine> receiptLines = receiptLineRepository.lockByReceipt(context.tenantId(), receiptId);
        Map<Long, GoodsReceiptLine> lineMap = new HashMap<>(); receiptLines.forEach(line -> lineMap.put(line.id(), line));
        Map<Long, StockItem> itemById = receiptItems(context, receiptLines);
        if (input.lines() == null || input.lines().isEmpty()) throw badRequest("TRACE_CODES_REQUIRED", "请登记追溯码");
        Set<Long> inputLineIds = new HashSet<>(); Set<String> requestCodes = new HashSet<>();
        List<InventoryTraceCode> staged = new ArrayList<>();
        for (RegisterReceiptLineCommand command : input.lines()) {
            if (!inputLineIds.add(command.goodsReceiptLineId())) throw badRequest("TRACE_LINE_DUPLICATE", "追溯码登记明细不能重复");
            GoodsReceiptLine line = lineMap.get(command.goodsReceiptLineId());
            if (line == null) throw badRequest("TRACE_RECEIPT_LINE_INVALID", "追溯码明细不属于当前到货单");
            StockItem item = requireSiteItem(itemById, line.stockItemId(), receipt.stockSiteId());
            if (!item.traceRequired()) throw badRequest("TRACE_ITEM_NOT_REQUIRED", "未启用追溯的经营项目无需登记追溯码");
            int expected = integerPackages(line.acceptedQuantity());
            List<String> codes = normalizeInput(command.traceCodes());
            if (codes.size() != expected) throw badRequest("TRACE_CODE_COUNT_MISMATCH",
                    "追溯码数量必须与验收合格包装数一致，明细需要 " + expected + " 个，实际 " + codes.size() + " 个");
            var catalog = catalogDirectory.resolve(context.tenantId(), item.catalogItemId(), receipt.organizationId(),
                    item.basePackageId(), "SALE", BusinessTime.today());
            for (String value : codes) {
                String normalized = normalize(value);
                if (!requestCodes.add(normalized)) throw conflict("TRACE_CODE_DUPLICATE", "本次登记存在重复追溯码：" + value);
                staged.add(new InventoryTraceCode(context.tenantId(), receipt.organizationId(), receipt.stockSiteId(),
                        item.id(), line.id(), value.trim(), normalized, catalog.item().code(), catalog.item().name(),
                        line.lotNo(), BigDecimal.ONE, catalog.itemPackage().quantityFactor(), context.subjectId()));
            }
        }
        for (GoodsReceiptLine line : receiptLines) {
            StockItem item = requireSiteItem(itemById, line.stockItemId(), receipt.stockSiteId());
            if (item.traceRequired() && line.acceptedQuantity() != null && line.acceptedQuantity().signum() > 0
                    && !inputLineIds.contains(line.id())) {
                throw badRequest("TRACE_REGISTRATION_INCOMPLETE", "必须一次登记全部需追溯的验收合格明细");
            }
        }
        Map<Long, List<InventoryTraceCode>> codesByLine = receiptCodes(context, receiptLines);
        List<InventoryTraceCode> existing = receiptLines.stream()
                .flatMap(line -> codesByLine.getOrDefault(line.id(), List.of()).stream())
                .toList();
        if (existing.stream().anyMatch(code -> code.status() != InventoryTraceCodeStatus.PENDING_RECEIPT)) {
            throw conflict("TRACE_CODES_ALREADY_POSTED", "已入库的追溯码不能覆盖登记");
        }
        codeRepository.deleteAll(existing); codeRepository.flush();
        Set<String> takenCodes = new HashSet<>();
        List<String> normalizedCodes = staged.stream().map(InventoryTraceCode::normalizedCode).toList();
        for (int from = 0; from < normalizedCodes.size(); from += 500) {
            codeRepository.findByTenantIdAndNormalizedCodeIn(context.tenantId(),
                            normalizedCodes.subList(from, Math.min(from + 500, normalizedCodes.size())))
                    .forEach(value -> takenCodes.add(value.normalizedCode()));
        }
        for (InventoryTraceCode code : staged) {
            if (takenCodes.contains(code.normalizedCode())) {
                throw conflict("TRACE_CODE_DUPLICATE", "追溯码已存在：" + code.traceCode());
            }
        }
        try { codeRepository.saveAll(staged); codeRepository.flush(); }
        catch (DataIntegrityViolationException exception) { throw conflict("TRACE_CODE_DUPLICATE", "追溯码发生并发重复，请重新核对"); }
        return receiptSummary(context, receipt, receiptLines);
    }

    @Transactional(readOnly = true)
    public ReceiptTraceSummaryView receiptSummary(Long receiptId) {
        ExecutionContext context = requireContext(); GoodsReceipt receipt = requireReceipt(context, receiptId);
        return receiptSummary(context, receipt,
                receiptLineRepository.findByTenantIdAndGoodsReceiptIdOrderBySortOrder(context.tenantId(), receiptId));
    }

    @Transactional(readOnly = true)
    public TraceCodeView scan(Long stockSiteId, String traceCode) {
        ExecutionContext context = requireContext(); requireSite(context, stockSiteId);
        String normalized = normalize(traceCode);
        InventoryTraceCode code = codeRepository.findByTenantIdAndNormalizedCode(context.tenantId(), normalized)
                .filter(value -> stockSiteId.equals(value.stockSiteId()))
                .orElseThrow(() -> notFound("TRACE_CODE_NOT_FOUND", "当前药房未找到该追溯码"));
        return view(code);
    }

    @Transactional(readOnly = true)
    public TraceCodeBatchScanView scanBatch(Long stockSiteId, List<String> traceCodes) {
        ExecutionContext context = requireContext(); requireSite(context, stockSiteId);
        Map<String, String> requested = new LinkedHashMap<>();
        for (String traceCode : traceCodes) {
            String normalized = normalize(traceCode);
            requested.putIfAbsent(normalized, traceCode.trim());
        }
        List<InventoryTraceCode> found = codeRepository.findByTenantIdAndNormalizedCodeIn(
                context.tenantId(), List.copyOf(requested.keySet()));
        Map<String, InventoryTraceCode> foundByCode = new HashMap<>();
        found.stream().filter(value -> stockSiteId.equals(value.stockSiteId()))
                .forEach(value -> foundByCode.put(value.normalizedCode(), value));
        List<TraceCodeView> codes = new ArrayList<>(); List<String> notFoundCodes = new ArrayList<>();
        requested.forEach((normalized, original) -> {
            InventoryTraceCode value = foundByCode.get(normalized);
            if (value == null) notFoundCodes.add(original); else codes.add(view(value));
        });
        return new TraceCodeBatchScanView(codes, notFoundCodes);
    }

    @Transactional(readOnly = true)
    public List<Long> issuedTraceCodeIds(ExecutionContext context, Long dispenseId) {
        return codeRepository.findByTenantIdAndCurrentDocumentTypeAndCurrentDocumentIdOrderById(
                        context.tenantId(), "MEDICATION_DISPENSE", dispenseId)
                .stream().map(InventoryTraceCode::id).sorted().toList();
    }

    public void validateReceiptPosting(ExecutionContext context, GoodsReceipt receipt, List<GoodsReceiptLine> lines) {
        Map<Long, StockItem> itemById = receiptItems(context, lines);
        Map<Long, List<InventoryTraceCode>> codesByLine = receiptCodes(context, lines);
        for (GoodsReceiptLine line : lines) {
            StockItem item = requireSiteItem(itemById, line.stockItemId(), receipt.stockSiteId());
            if (!item.traceRequired() || line.acceptedQuantity() == null || line.acceptedQuantity().signum() == 0) continue;
            int expected = integerPackages(line.acceptedQuantity());
            List<InventoryTraceCode> codes = codesByLine.getOrDefault(line.id(), List.of());
            if (codes.size() != expected
                    || codes.stream().anyMatch(code -> code.status() != InventoryTraceCodeStatus.PENDING_RECEIPT)) {
                throw conflict("TRACE_REGISTRATION_INCOMPLETE", "追溯码登记未完成，不能批量入库");
            }
        }
    }

    public void activateReceiptCodes(ExecutionContext context, GoodsReceipt receipt, List<GoodsReceiptLine> lines,
                                     Map<Long, Long> lotIds) {
        Map<Long, List<InventoryTraceCode>> codesByLine = receiptCodes(context, lines);
        for (GoodsReceiptLine line : lines) {
            for (InventoryTraceCode code : codesByLine.getOrDefault(line.id(), List.of())) {
                String from = code.status().name(); code.receive(line.destinationBinId(), lotIds.get(line.id()), receipt.id(),
                        receipt.receiptNo(), receipt.receivedAt(), context.subjectId());
                eventRepository.save(event(context, code, "RECEIVED", from, code.status().name(), null, receipt.stockSiteId(),
                        null, line.destinationBinId(), "GOODS_RECEIPT", receipt.id(), receipt.receiptNo(), null,
                        code.baseQuantity(), code.remainingBaseQuantity(), receipt.receivedAt()));
            }
        }
    }

    /** 一次装载入库单全部经营项目，按明细校验站点归属时保持原错误码与顺序。 */
    private Map<Long, StockItem> receiptItems(ExecutionContext c, List<GoodsReceiptLine> lines) {
        return itemsById(c, lines.stream().map(GoodsReceiptLine::stockItemId).toList());
    }

    private Map<Long, StockItem> itemsById(ExecutionContext c, List<Long> itemIds) {
        Map<Long, StockItem> itemById = new HashMap<>();
        List<Long> distinctIds = itemIds.stream().distinct().toList();
        for (int from = 0; from < distinctIds.size(); from += 500) {
            itemRepository.findByTenantIdAndIdIn(c.tenantId(),
                            distinctIds.subList(from, Math.min(from + 500, distinctIds.size())))
                    .forEach(value -> itemById.put(value.id(), value));
        }
        return itemById;
    }

    private StockItem requireSiteItem(Map<Long, StockItem> itemById, Long itemId, Long siteId) {
        StockItem item = itemById.get(itemId);
        if (item == null) throw notFound("STOCK_ITEM_NOT_FOUND", "未找到库房经营项目");
        if (!siteId.equals(item.stockSiteId())) {
            throw badRequest("STOCK_ITEM_SITE_MISMATCH", "经营项目不属于当前库存站点");
        }
        return item;
    }

    /** 一次装载入库单全部明细的追溯码，并按明细分组。 */
    private Map<Long, List<InventoryTraceCode>> receiptCodes(ExecutionContext c, List<GoodsReceiptLine> lines) {
        Map<Long, List<InventoryTraceCode>> codesByLine = new HashMap<>();
        List<Long> lineIds = lines.stream().map(GoodsReceiptLine::id).toList();
        for (int from = 0; from < lineIds.size(); from += 500) {
            codeRepository.findByTenantIdAndGoodsReceiptLineIdInOrderByGoodsReceiptLineIdAscIdAsc(c.tenantId(),
                            lineIds.subList(from, Math.min(from + 500, lineIds.size())))
                    .forEach(value -> codesByLine.computeIfAbsent(value.goodsReceiptLineId(),
                            ignored -> new ArrayList<>()).add(value));
        }
        return codesByLine;
    }

    /** Preserve immutable trace history while retiring references to deleted test documents. */
    public void normalizeMaintenanceReferences(ExecutionContext context, java.util.Set<Long> owned,
                                               Map<Long,Long> restoreBins, java.util.Set<Long> splitCodes,Long task) {
        if (!com.rhn.platform.maintenance.api.MaintenanceExecutionScope.currentTaskId().filter(task::equals).isPresent())
            throw conflict("MAINTENANCE_TASK_BINDING_REQUIRED", "追溯维护必须绑定真实维护任务");
        java.util.Set<Long> ids = new java.util.TreeSet<>(splitCodes); ids.addAll(restoreBins.keySet());
        for (Long id : ids) {
            InventoryTraceCode code = lockTrace(context,id);
            if (!owned.contains(code.currentDocumentId())) continue;
            String from=code.status().name(); Long bin=code.stockBinId(); BigDecimal quantity=code.remainingBaseQuantity();
            if (restoreBins.containsKey(id)) code.restoreAvailableForMaintenance(restoreBins.get(id),task,task.toString(),context.subjectId());
            else code.rebindMaintenanceReference(task,task.toString(),context.subjectId());
            codeRepository.save(code);
            eventRepository.save(event(context,code,"MAINTENANCE_RESTORE",from,code.status().name(),code.stockSiteId(),code.stockSiteId(),
                    bin,code.stockBinId(),"MAINTENANCE_TASK",task,task.toString(),"恢复经核对的测试追溯流转，原历史保留",
                    code.remainingBaseQuantity().subtract(quantity),code.remainingBaseQuantity()));
        }
    }

    public void issue(ExecutionContext context, Long siteId, String documentType, Long documentId, String documentNo,
                      List<TraceMovementLine> lines) {
        Map<Long, StockItem> itemById = itemsById(context,
                lines.stream().map(TraceMovementLine::stockItemId).toList());
        for (TraceMovementLine line : lines) {
            StockItem item = requireSiteItem(itemById, line.stockItemId(), siteId); if (!item.traceRequired()) continue;
            List<InventoryTraceCode> selected = selectExact(codeRepository.lockAvailable(context.tenantId(), siteId,
                    line.stockItemId(), line.stockLotId()), line.baseQuantity(), "TRACE_CODE_STOCK_INSUFFICIENT");
            for (InventoryTraceCode code : selected) {
                String from = code.status().name(); Long fromBin = code.stockBinId(); BigDecimal before = code.remainingBaseQuantity();
                code.issue(documentType, documentId, documentNo, context.subjectId());
                eventRepository.save(event(context, code, "ISSUED", from, code.status().name(), siteId, siteId, fromBin, null,
                        documentType, documentId, documentNo, null, before.negate(), code.remainingBaseQuantity()));
            }
        }
    }

    public void issue(ExecutionContext context, Long siteId, String documentType, Long documentId, String documentNo,
                      List<TraceMovementLine> lines, List<Long> selectedTraceCodeIds) {
        if (selectedTraceCodeIds == null || selectedTraceCodeIds.isEmpty()) {
            issue(context, siteId, documentType, documentId, documentNo, lines);
            return;
        }
        if (selectedTraceCodeIds.size() > 1000) {
            throw badRequest("TRACE_CODE_SELECTION_TOO_LARGE", "单次发药追溯码不能超过1000个");
        }

        Map<TraceMovementKey, BigDecimal> required = new HashMap<>();
        Map<Long, StockItem> itemById = itemsById(context,
                lines.stream().map(TraceMovementLine::stockItemId).toList());
        for (TraceMovementLine line : lines) {
            StockItem item = requireSiteItem(itemById, line.stockItemId(), siteId);
            if (!item.traceRequired()) continue;
            required.merge(new TraceMovementKey(line.stockBinId(), line.stockItemId(), line.stockLotId()),
                    line.baseQuantity(), BigDecimal::add);
        }
        if (required.isEmpty()) {
            throw conflict("TRACE_CODE_NOT_REQUIRED", "本次发药明细未启用追溯，不能提交追溯码");
        }

        if (selectedTraceCodeIds.stream().anyMatch(java.util.Objects::isNull)) {
            throw badRequest("TRACE_CODE_ID_REQUIRED", "追溯码标识不能为空");
        }
        List<Long> orderedIds = selectedTraceCodeIds.stream().sorted().toList();
        if (new HashSet<>(orderedIds).size() != orderedIds.size()) {
            throw conflict("TRACE_CODE_DUPLICATE", "本次发药存在重复追溯码");
        }
        List<InventoryTraceCode> selected = new ArrayList<>();
        Map<TraceMovementKey, BigDecimal> actual = new HashMap<>();
        for (Long traceCodeId : orderedIds) {
            InventoryTraceCode code = lockTrace(context, traceCodeId);
            if (!siteId.equals(code.stockSiteId())) {
                throw conflict("TRACE_CODE_SITE_MISMATCH", "追溯码不属于当前发药药房");
            }
            if (code.status() != InventoryTraceCodeStatus.AVAILABLE) {
                throw conflict("TRACE_CODE_STATUS_INVALID", "追溯码当前状态不可发药：" + code.traceCode());
            }
            TraceMovementKey key = new TraceMovementKey(code.stockBinId(), code.stockItemId(), code.stockLotId());
            if (!required.containsKey(key)) {
                throw conflict("TRACE_CODE_ALLOCATION_MISMATCH", "追溯码与本次发药的药品、批次或货位不一致：" + code.traceCode());
            }
            actual.merge(key, code.baseQuantity(), BigDecimal::add);
            selected.add(code);
        }
        if (!sameQuantities(required, actual)) {
            throw conflict("TRACE_CODE_QUANTITY_MISMATCH", "扫入追溯码数量与本次发药数量不一致");
        }
        for (InventoryTraceCode code : selected) {
            String from = code.status().name(); Long fromBin = code.stockBinId(); BigDecimal before = code.remainingBaseQuantity();
            code.issue(documentType, documentId, documentNo, context.subjectId());
            eventRepository.save(event(context, code, "ISSUED", from, code.status().name(), siteId, siteId, fromBin, null,
                    documentType, documentId, documentNo, null, before.negate(), code.remainingBaseQuantity()));
        }
    }

    public void dispatchTransfer(ExecutionContext context, Long siteId, Long transferId, String transferNo,
                                 List<TraceMovementLine> lines) {
        Map<Long, StockItem> itemById = itemsById(context,
                lines.stream().map(TraceMovementLine::stockItemId).toList());
        for (TraceMovementLine line : lines) {
            StockItem item = requireSiteItem(itemById, line.stockItemId(), siteId); if (!item.traceRequired()) continue;
            List<InventoryTraceCode> selected = selectExact(codeRepository.lockAvailable(context.tenantId(), siteId,
                    line.stockItemId(), line.stockLotId()), line.baseQuantity(), "TRACE_CODE_STOCK_INSUFFICIENT");
            for (InventoryTraceCode code : selected) {
                String from = code.status().name(); Long fromBin = code.stockBinId(); code.dispatch(transferId, transferNo, context.subjectId());
                eventRepository.save(event(context, code, "TRANSFER_OUT", from, code.status().name(), siteId, null, fromBin,
                        null, "STOCK_TRANSFER", transferId, transferNo, null, BigDecimal.ZERO,
                        code.remainingBaseQuantity()));
            }
        }
    }

    public void receiveTransfer(ExecutionContext context, Long sourceSiteId, Long destinationSiteId,
                                Long transferId, String transferNo, List<TraceTransferReceiptLine> lines) {
        Map<Long, StockItem> itemById = itemsById(context,
                lines.stream().map(TraceTransferReceiptLine::destinationStockItemId).toList());
        for (TraceTransferReceiptLine line : lines) {
            StockItem item = requireSiteItem(itemById, line.destinationStockItemId(), destinationSiteId);
            if (!item.traceRequired()) continue;
            List<InventoryTraceCode> codes = codeRepository.lockTransferCodes(context.tenantId(), transferId, line.stockLotId());
            List<InventoryTraceCode> received = selectExact(codes, line.receivedBaseQuantity(), "TRACE_TRANSFER_QUANTITY_MISMATCH");
            Set<Long> used = received.stream().map(InventoryTraceCode::id).collect(java.util.stream.Collectors.toSet());
            List<InventoryTraceCode> remaining = codes.stream().filter(code -> !used.contains(code.id())).toList();
            List<InventoryTraceCode> damaged = selectExact(remaining, line.damagedBaseQuantity(), "TRACE_TRANSFER_QUANTITY_MISMATCH");
            for (InventoryTraceCode code : received) transferReceiveEvent(context, code, sourceSiteId,
                    destinationSiteId, line.destinationBinId(), item.id(), InventoryTraceCodeStatus.AVAILABLE, transferId, transferNo);
            for (InventoryTraceCode code : damaged) transferReceiveEvent(context, code, sourceSiteId,
                    destinationSiteId, line.destinationBinId(), item.id(), InventoryTraceCodeStatus.DAMAGED, transferId, transferNo);
        }
    }

    public void returnMedication(ExecutionContext context, Long siteId, Long originalDispenseId,
                                 Long returnId, String returnNo, List<TraceReturnLine> lines) {
        returnMedication(context, siteId, originalDispenseId, returnId, returnNo, "MEDICATION_RETURN", lines);
    }
    public void returnMedication(ExecutionContext context, Long siteId, Long originalDispenseId,
                                 Long returnId, String returnNo, String documentType, List<TraceReturnLine> lines) {
        Map<Long, StockItem> itemById = itemsById(context,
                lines.stream().map(TraceReturnLine::stockItemId).toList());
        for (TraceReturnLine line : lines) {
            StockItem item = requireSiteItem(itemById, line.stockItemId(), siteId); if (!item.traceRequired()) continue;
            List<InventoryTraceCode> selected = selectExact(codeRepository.lockIssuedDispenseCodes(context.tenantId(),
                    originalDispenseId, line.stockItemId(), line.stockLotId()), line.baseQuantity(),
                    "TRACE_RETURN_QUANTITY_MISMATCH");
            for (InventoryTraceCode code : selected) {
                String from = code.status().name(); BigDecimal before = code.remainingBaseQuantity();
                code.returnFromDispense(line.stockBinId(), line.targetStatus(), documentType,
                        returnId, returnNo, context.subjectId());
                eventRepository.save(event(context, code, "MEDICATION_RETURN", from, code.status().name(), siteId, siteId,
                        null, line.stockBinId(), documentType, returnId, returnNo, null,
                        code.remainingBaseQuantity().subtract(before), code.remainingBaseQuantity()));
            }
        }
    }

    public Long openForSplit(ExecutionContext context, Long siteId, Long binId, Long itemId, Long lotId,
                             BigDecimal packageFactor, String documentType, Long documentId,
                             String documentNo, Instant occurredAt) {
        List<InventoryTraceCode> available = codeRepository.lockAvailableAtBin(
                context.tenantId(), siteId, binId, itemId, lotId);
        InventoryTraceCode code = available.stream()
                .filter(value -> value.remainingBaseQuantity().compareTo(packageFactor) == 0)
                .findFirst().orElseThrow(() -> conflict("TRACE_SEALED_PACKAGE_INSUFFICIENT",
                        "没有可与本次开包绑定的完整追溯码，请核对追溯码与包装换算"));
        String from = code.status().name();
        code.openForSplit(documentType, documentId == null ? code.id() : documentId, documentNo, context.subjectId());
        codeRepository.save(code);
        eventRepository.save(event(context, code, "SPLIT_OPEN", from, code.status().name(), siteId, siteId,
                binId, binId, documentType, documentId == null ? code.id() : documentId, documentNo,
                "追溯包装开包并绑定拆零台账", BigDecimal.ZERO, code.remainingBaseQuantity(), occurredAt));
        return code.id();
    }

    public void consumePartial(ExecutionContext context, Long traceCodeId, BigDecimal quantity,
                               Long documentId, String documentNo, Instant occurredAt) {
        InventoryTraceCode code = lockTrace(context, traceCodeId); String from = code.status().name();
        Long fromBin = code.stockBinId(); code.consumePartial(quantity, "MEDICATION_DISPENSE",
                documentId, documentNo, occurredAt, context.subjectId()); codeRepository.save(code);
        eventRepository.save(event(context, code, "PARTIAL_ISSUE", from, code.status().name(), code.stockSiteId(),
                code.stockSiteId(), fromBin, code.stockBinId(), "MEDICATION_DISPENSE", documentId, documentNo,
                "拆零发药按基本单位核销追溯码余量", quantity.negate(), code.remainingBaseQuantity(), occurredAt));
    }

    public void restorePartial(ExecutionContext context, Long traceCodeId, Long binId, BigDecimal quantity,
                               Long documentId, String documentNo, Instant occurredAt) {
        restorePartial(context, traceCodeId, binId, quantity, documentId, documentNo, occurredAt, "MEDICATION_RETURN");
    }
    public void restorePartial(ExecutionContext context, Long traceCodeId, Long binId, BigDecimal quantity,
                               Long documentId, String documentNo, Instant occurredAt, String documentType) {
        InventoryTraceCode code = lockTrace(context, traceCodeId); String from = code.status().name();
        Long fromBin = code.stockBinId(); code.restorePartial(binId, quantity, documentType,
                documentId, documentNo, context.subjectId()); codeRepository.save(code);
        eventRepository.save(event(context, code, "PARTIAL_RETURN", from, code.status().name(), code.stockSiteId(),
                code.stockSiteId(), fromBin, binId, documentType, documentId, documentNo,
                "可再销售拆零退药恢复追溯码余量", quantity, code.remainingBaseQuantity(), occurredAt));
    }

    @Transactional(readOnly = true)
    public List<TraceCodeView> search(Long siteId, String status, String query) {
        ExecutionContext context = requireContext(); requireSite(context, siteId);
        String state = Strings.trimToNull(status); InventoryTraceCodeStatus filter = null;
        if (state != null) {
            try { filter = InventoryTraceCodeStatus.valueOf(state.toUpperCase(Locale.ROOT)); }
            catch (IllegalArgumentException exception) { return List.of(); }
        }
        String term = Strings.trimToNull(query);
        return codeRepository.search(context.tenantId(), siteId, filter, term).stream().limit(500).map(this::view).toList();
    }

    /** 台账分页：筛选、排序与指标聚合都在服务端完成，前端只取当前页。 */
    @Transactional(readOnly = true)
    public TraceCodePageView page(Long siteId, String status, String query, int page, int size) {
        ExecutionContext context = requireContext(); requireSite(context, siteId);
        if (page < 0) throw badRequest("TRACE_PAGE_INVALID", "页码不能小于零");
        if (size < 1 || size > 200) throw badRequest("TRACE_PAGE_SIZE_INVALID", "每页数量必须在 1 至 200 之间");
        TraceCodeMetricsView metrics = metricsView(codeRepository.summarize(context.tenantId(), siteId,
                AVAILABLE_METRIC_STATUSES, InventoryTraceCodeStatus.IN_TRANSIT, EXCEPTION_METRIC_STATUSES));
        String state = Strings.trimToNull(status); InventoryTraceCodeStatus filter = null;
        if (state != null) {
            try { filter = InventoryTraceCodeStatus.valueOf(state.toUpperCase(Locale.ROOT)); }
            catch (IllegalArgumentException exception) {
                return new TraceCodePageView(List.of(), page, size, 0, 0, true, true, metrics);
            }
        }
        Page<InventoryTraceCode> values = codeRepository.searchPage(context.tenantId(), siteId, filter,
                Strings.trimToNull(query), PageRequest.of(page, size));
        Map<Long, LocalDate> lotExpiries = lotExpiries(context.tenantId(), values.getContent());
        List<TraceCodeLedgerRowView> rows = new ArrayList<>(values.getNumberOfElements());
        for (InventoryTraceCode value : values.getContent()) {
            rows.add(new TraceCodeLedgerRowView(view(value), lotExpiries.get(value.stockLotId())));
        }
        return new TraceCodePageView(rows, values.getNumber(), values.getSize(), values.getTotalElements(),
                values.getTotalPages(), values.isFirst(), values.isLast(), metrics);
    }

    /** 当前页涉及的批次效期一次批量读取，避免按经营项目逐个查批次。 */
    private Map<Long, LocalDate> lotExpiries(Long tenantId, List<InventoryTraceCode> values) {
        Set<Long> lotIds = new HashSet<>();
        for (InventoryTraceCode value : values) if (value.stockLotId() != null) lotIds.add(value.stockLotId());
        if (lotIds.isEmpty()) return Map.of();
        Map<Long, LocalDate> expiries = new HashMap<>();
        for (StockLot lot : stockLotRepository.findByTenantIdAndIdIn(tenantId, List.copyOf(lotIds))) {
            expiries.put(lot.id(), lot.expiryDate());
        }
        return expiries;
    }

    private TraceCodeMetricsView metricsView(InventoryTraceCodeRepository.TraceCodeSummary summary) {
        return new TraceCodeMetricsView(count(summary.getTotal()), count(summary.getAvailable()),
                count(summary.getTransit()), count(summary.getExceptions()));
    }

    private static long count(Long value) { return value == null ? 0 : value; }

    @Transactional(readOnly = true)
    public TraceDetailView detail(Long id) {
        ExecutionContext context = requireContext(); InventoryTraceCode code = codeRepository.findById(id)
                .filter(value -> value.tenantId().equals(context.tenantId()))
                .orElseThrow(() -> notFound("TRACE_CODE_NOT_FOUND", "未找到追溯码"));
        requireSite(context, code.stockSiteId());
        return new TraceDetailView(view(code), eventRepository.findByTenantIdAndTraceCodeIdOrderByOccurredAtAsc(
                context.tenantId(), code.id()).stream().map(this::eventView).toList());
    }

    private void transferReceiveEvent(ExecutionContext c, InventoryTraceCode code, Long sourceSiteId,
                                      Long destinationSiteId, Long destinationBinId, Long destinationItemId,
                                      InventoryTraceCodeStatus targetStatus, Long transferId, String transferNo) {
        String from = code.status().name(); code.transferReceive(destinationSiteId, destinationBinId, destinationItemId,
                targetStatus, transferId, transferNo, c.subjectId());
        eventRepository.save(event(c, code, targetStatus == InventoryTraceCodeStatus.DAMAGED ? "TRANSFER_DAMAGED" : "TRANSFER_IN",
                from, code.status().name(), sourceSiteId, destinationSiteId, null, destinationBinId,
                "STOCK_TRANSFER", transferId, transferNo, null, BigDecimal.ZERO, code.remainingBaseQuantity()));
    }

    private List<InventoryTraceCode> selectExact(List<InventoryTraceCode> candidates, BigDecimal required, String errorCode) {
        if (required == null || required.signum() == 0) return List.of();
        List<InventoryTraceCode> selected = new ArrayList<>(); BigDecimal total = BigDecimal.ZERO;
        for (InventoryTraceCode code : candidates) {
            if (total.compareTo(required) >= 0) break; selected.add(code); total = total.add(code.baseQuantity());
        }
        if (total.compareTo(required) != 0) throw conflict(errorCode,
                "追溯码对应数量与业务数量不一致，请核对是否整包装操作及追溯码是否完整");
        return selected;
    }

    private boolean sameQuantities(Map<TraceMovementKey, BigDecimal> required,
                                   Map<TraceMovementKey, BigDecimal> actual) {
        if (!required.keySet().equals(actual.keySet())) return false;
        return required.entrySet().stream().allMatch(entry ->
                entry.getValue().compareTo(actual.get(entry.getKey())) == 0);
    }

    private ReceiptTraceSummaryView receiptSummary(ExecutionContext c, GoodsReceipt receipt, List<GoodsReceiptLine> lines) {
        // 一次装载本单全部经营项目与各明细已登记追溯码数量，避免逐明细回查。
        Map<Long, StockItem> itemById = new HashMap<>();
        Map<Long, Integer> registeredByLine = new HashMap<>();
        List<Long> itemIds = lines.stream().map(GoodsReceiptLine::stockItemId).distinct().toList();
        for (int from = 0; from < itemIds.size(); from += 500) {
            itemRepository.findByTenantIdAndIdIn(c.tenantId(),
                            itemIds.subList(from, Math.min(from + 500, itemIds.size())))
                    .forEach(value -> itemById.put(value.id(), value));
        }
        List<Long> lineIds = lines.stream().map(GoodsReceiptLine::id).toList();
        for (int from = 0; from < lineIds.size(); from += 500) {
            codeRepository.countByGoodsReceiptLineIds(c.tenantId(),
                            lineIds.subList(from, Math.min(from + 500, lineIds.size())))
                    .forEach(value -> registeredByLine.put(value.getLineId(),
                            value.getTotal() == null ? 0 : value.getTotal().intValue()));
        }

        List<ReceiptTraceLineView> result = new ArrayList<>(); int required = 0; int registered = 0;
        for (GoodsReceiptLine line : lines) {
            StockItem item = itemById.get(line.stockItemId());
            if (item == null) throw notFound("STOCK_ITEM_NOT_FOUND", "未找到库房经营项目");
            if (!receipt.stockSiteId().equals(item.stockSiteId())) {
                throw badRequest("STOCK_ITEM_SITE_MISMATCH", "经营项目不属于当前库存站点");
            }
            int count = registeredByLine.getOrDefault(line.id(), 0);
            int expected = item.traceRequired() && line.acceptedQuantity() != null && line.acceptedQuantity().signum() > 0
                    ? integerPackages(line.acceptedQuantity()) : 0;
            required += expected; registered += count;
            result.add(new ReceiptTraceLineView(line.id(), line.stockItemId(), item.traceRequired(),
                    line.acceptedQuantity(), count, count == expected));
        }
        return new ReceiptTraceSummaryView(receipt.id(), required, registered, required == registered, result);
    }

    private InventoryTraceEvent event(ExecutionContext c, InventoryTraceCode code, String type, String from, String to,
                                      Long fromSite, Long toSite, Long fromBin, Long toBin, String documentType,
                                      Long documentId, String documentNo, String reason, BigDecimal quantityDelta,
                                      BigDecimal balanceAfter) {
        return event(c, code, type, from, to, fromSite, toSite, fromBin, toBin, documentType, documentId,
                documentNo, reason, quantityDelta, balanceAfter, java.time.Instant.now());
    }
    private InventoryTraceEvent event(ExecutionContext c, InventoryTraceCode code, String type, String from, String to,
                                      Long fromSite, Long toSite, Long fromBin, Long toBin, String documentType,
                                      Long documentId, String documentNo, String reason, BigDecimal quantityDelta,
                                      BigDecimal balanceAfter, java.time.Instant occurredAt) {
        return new InventoryTraceEvent(c.tenantId(), code.organizationId(), code.id(), type, from, to,
                fromSite, toSite, fromBin, toBin, documentType, documentId, documentNo, reason,
                quantityDelta, balanceAfter, occurredAt, c.subjectId());
    }
    private TraceCodeView view(InventoryTraceCode v) { return new TraceCodeView(v.id(), v.revision(), v.stockSiteId(),
            v.stockBinId(), v.stockItemId(), v.stockLotId(), v.goodsReceiptLineId(), v.traceCode(),
            v.productCodeSnapshot(), v.productNameSnapshot(), v.lotNoSnapshot(), v.packageQuantity(), v.baseQuantity(),
            v.remainingBaseQuantity(),
            v.status().name(), v.currentDocumentType(), v.currentDocumentId(), v.currentDocumentNo(), v.receivedAt(),
            v.issuedAt(), v.updatedAt()); }
    private TraceEventView eventView(InventoryTraceEvent v) { return new TraceEventView(v.id(), v.eventType(),
            v.fromStatus(), v.toStatus(), v.fromSiteId(), v.toSiteId(), v.fromBinId(), v.toBinId(),
            v.documentType(), v.documentId(), v.documentNo(), v.reason(), v.quantityDelta(), v.balanceAfter(),
            v.occurredAt(), v.occurredBy()); }
    private InventoryTraceCode lockTrace(ExecutionContext c, Long id) {
        return codeRepository.lockByTenantIdAndId(c.tenantId(), id)
                .orElseThrow(() -> notFound("TRACE_CODE_NOT_FOUND", "未找到追溯码"));
    }
    private GoodsReceipt lockReceipt(ExecutionContext c, Long id) { GoodsReceipt value = receiptRepository.lockByIdAndTenantId(id, c.tenantId())
            .orElseThrow(() -> notFound("GOODS_RECEIPT_NOT_FOUND", "未找到到货单")); requireSite(c, value.stockSiteId()); return value; }
    private GoodsReceipt requireReceipt(ExecutionContext c, Long id) { GoodsReceipt value = receiptRepository.findById(id)
            .filter(v -> v.tenantId().equals(c.tenantId())).orElseThrow(() -> notFound("GOODS_RECEIPT_NOT_FOUND", "未找到到货单")); requireSite(c, value.stockSiteId()); return value; }
    private StockSite requireSite(ExecutionContext c, Long id) { StockSite value = siteRepository.findByIdAndTenantId(id, c.tenantId())
            .orElseThrow(() -> notFound("STOCK_SITE_NOT_FOUND", "未找到库存站点"));
        if (!c.canAccessOrganization(value.organizationId())) throw badRequest("PHARMACY_ORGANIZATION_SCOPE_INVALID", "当前上下文不能访问该机构库存"); return value; }
    private StockItem requireItem(ExecutionContext c, Long id, Long siteId) { StockItem value = itemRepository.findByIdAndTenantId(id, c.tenantId())
            .orElseThrow(() -> notFound("STOCK_ITEM_NOT_FOUND", "未找到库房经营项目"));
        if (!siteId.equals(value.stockSiteId())) throw badRequest("STOCK_ITEM_SITE_MISMATCH", "经营项目不属于当前库存站点"); return value; }
    private int integerPackages(BigDecimal quantity) { if (quantity == null || quantity.signum() <= 0) return 0;
        try { return quantity.intValueExact(); } catch (ArithmeticException exception) {
            throw badRequest("TRACE_PACKAGE_QUANTITY_INVALID", "启用追溯的入库明细必须按完整包装验收"); } }
    private List<String> normalizeInput(List<String> values) { if (values == null) return List.of();
        return values.stream().map(Strings::trimToNull).filter(java.util.Objects::nonNull).toList(); }
    private String normalize(String value) { String result = Strings.trimToNull(value); if (result == null) throw badRequest("TRACE_CODE_EMPTY", "追溯码不能为空");
        if (result.length() > 256) throw badRequest("TRACE_CODE_TOO_LONG", "追溯码不能超过256个字符");
        return result.replaceAll("\\s+", "").toUpperCase(Locale.ROOT); }
    private ExecutionContext requireContext() { ExecutionContext c = contextProvider.requireCurrent();
        if (!c.hasWorkContext()) throw badRequest("PHARMACY_WORK_CONTEXT_REQUIRED", "库存操作必须选择工作机构和科室"); return c; }

    public record RegisterReceiptLineCommand(Long goodsReceiptLineId, List<String> traceCodes) {}
    public record RegisterReceiptCodesCommand(List<RegisterReceiptLineCommand> lines) {}
    public record TraceMovementLine(Long stockBinId, Long stockItemId, Long stockLotId, BigDecimal baseQuantity) {
        public TraceMovementLine(Long stockItemId, Long stockLotId, BigDecimal baseQuantity) {
            this(null, stockItemId, stockLotId, baseQuantity);
        }
    }
    private record TraceMovementKey(Long stockBinId, Long stockItemId, Long stockLotId) {}
    public record TraceTransferReceiptLine(Long destinationStockItemId, Long stockLotId, Long destinationBinId,
                                           BigDecimal receivedBaseQuantity, BigDecimal damagedBaseQuantity) {}
    public record TraceReturnLine(Long stockItemId, Long stockLotId, Long stockBinId,
                                  BigDecimal baseQuantity, InventoryTraceCodeStatus targetStatus) {}
}
