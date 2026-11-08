package com.rhn.pharmacy.application;

import com.rhn.shared.time.BusinessTime;
import com.rhn.platform.maintenance.api.MaintenanceWriteGuard;
import com.rhn.shared.api.BusinessException;

import com.rhn.pharmacy.api.PharmacyViews.InventoryBalanceView;
import com.rhn.pharmacy.api.PharmacyViews.InventoryBalanceSummaryView;
import com.rhn.pharmacy.api.PharmacyViews.InventoryItemSummaryView;
import com.rhn.pharmacy.api.PharmacyViews.InventoryReservationView;
import com.rhn.pharmacy.api.PharmacyViews.InventoryPageView;
import com.rhn.pharmacy.api.PharmacyViews.InventoryTransactionLineView;
import com.rhn.pharmacy.api.PharmacyViews.InventoryTransactionPageView;
import com.rhn.pharmacy.api.PharmacyViews.InventoryTransactionView;
import com.rhn.pharmacy.api.PharmacyViews.ReservationResultView;
import com.rhn.pharmacy.api.PharmacyViews.StockBinView;
import com.rhn.pharmacy.api.PharmacyViews.StockLotView;
import com.rhn.pharmacy.domain.DispenseTask;
import com.rhn.pharmacy.domain.DispenseTaskLine;
import com.rhn.pharmacy.domain.DispenseTaskStatus;
import com.rhn.pharmacy.domain.InventoryBalance;
import com.rhn.pharmacy.domain.InventoryPeriod;
import com.rhn.pharmacy.domain.InventoryPeriodStatus;
import com.rhn.pharmacy.domain.InventoryReservation;
import com.rhn.pharmacy.domain.InventoryTransaction;
import com.rhn.pharmacy.domain.InventoryTransactionLine;
import com.rhn.pharmacy.domain.StockBin;
import com.rhn.pharmacy.domain.StockItem;
import com.rhn.pharmacy.domain.StockLot;
import com.rhn.pharmacy.domain.StockSite;
import com.rhn.pharmacy.infrastructure.DispenseTaskLineRepository;
import com.rhn.pharmacy.infrastructure.DispenseTaskRepository;
import com.rhn.pharmacy.infrastructure.InventoryPeriodRepository;
import com.rhn.pharmacy.infrastructure.InventoryBalanceRepository;
import com.rhn.pharmacy.infrastructure.InventoryReservationRepository;
import com.rhn.pharmacy.infrastructure.InventoryTransactionLineRepository;
import com.rhn.pharmacy.infrastructure.InventoryTransactionRepository;
import com.rhn.pharmacy.infrastructure.StockBinRepository;
import com.rhn.pharmacy.infrastructure.StockItemRepository;
import com.rhn.pharmacy.infrastructure.StockLotRepository;
import com.rhn.pharmacy.infrastructure.StockSiteRepository;
import com.rhn.platform.eventing.api.DomainEventPublisher;
import com.rhn.platform.masterdata.api.CatalogLifecycleDirectory;
import com.rhn.platform.tenant.TenantContext;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.text.Strings;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class InventoryApplicationService implements InventoryLedgerPostingService {
    private static final Set<String> BIN_TYPES = Set.of("ZONE", "RACK", "BIN", "COUNTER", "TRANSIT");
    private static final Set<String> STOCK_STATUSES = Set.of("AVAILABLE", "PENDING", "QUARANTINE", "DAMAGED", "EXPIRED");
    private static final Set<String> QUALITY_STATUSES = Set.of("PENDING", "QUALIFIED", "QUARANTINE", "REJECTED", "RECALLED");
    private static final Comparator<ReceiveDocumentLineCommand> RECEIPT_LOCK_ORDER = Comparator
            .comparing(ReceiveDocumentLineCommand::stockBinId, Comparator.nullsFirst(Long::compareTo))
            .thenComparing(ReceiveDocumentLineCommand::stockItemId, Comparator.nullsFirst(Long::compareTo))
            .thenComparing(ReceiveDocumentLineCommand::stockLotId, Comparator.nullsFirst(Long::compareTo));
    private static final Comparator<DocumentPostingLineCommand> POSTING_LOCK_ORDER = Comparator
            .comparing(DocumentPostingLineCommand::stockBinId, Comparator.nullsFirst(Long::compareTo))
            .thenComparing(DocumentPostingLineCommand::stockItemId, Comparator.nullsFirst(Long::compareTo))
            .thenComparing(DocumentPostingLineCommand::stockLotId, Comparator.nullsFirst(Long::compareTo))
            .thenComparing(DocumentPostingLineCommand::stockStatus, Comparator.nullsFirst(String::compareTo));

    private final StockSiteRepository siteRepository;
    private final StockItemRepository itemRepository;
    private final StockBinResolver binResolver;
    private final StockBinRepository binRepository;
    private final StockLotRepository lotRepository;
    private final InventoryPeriodRepository periodRepository;
    private final InventoryTransactionRepository transactionRepository;
    private final InventoryTransactionLineRepository transactionLineRepository;
    private final InventoryAvailabilityService availabilityService;
    private final InventoryReservationRepository reservationRepository;
    private final DispenseTaskRepository taskRepository;
    private final DispenseTaskLineRepository taskLineRepository;
    private final CatalogLifecycleDirectory catalogDirectory;
    private final InventoryQuantityPolicy quantityPolicy;
    private final InventorySplitApplicationService splitService;
    private final InventoryReceiptRoundingWriter receiptRoundingWriter;
    private final DomainEventPublisher eventPublisher;
    private final ExecutionContextProvider contextProvider;
    private final MaintenanceWriteGuard maintenanceWrites;

    public InventoryApplicationService(
            StockSiteRepository siteRepository, StockItemRepository itemRepository,
            StockBinRepository binRepository, StockBinResolver binResolver, StockLotRepository lotRepository,
            InventoryPeriodRepository periodRepository, InventoryTransactionRepository transactionRepository,
            InventoryTransactionLineRepository transactionLineRepository,
            InventoryAvailabilityService availabilityService,
            InventoryReservationRepository reservationRepository,
            DispenseTaskRepository taskRepository, DispenseTaskLineRepository taskLineRepository,
            CatalogLifecycleDirectory catalogDirectory, InventoryQuantityPolicy quantityPolicy,
            InventorySplitApplicationService splitService, InventoryReceiptRoundingWriter receiptRoundingWriter,
            DomainEventPublisher eventPublisher,
            ExecutionContextProvider contextProvider, MaintenanceWriteGuard maintenanceWrites) {
        this.siteRepository = siteRepository; this.itemRepository = itemRepository;
        this.binRepository = binRepository; this.binResolver = binResolver; this.lotRepository = lotRepository;
        this.periodRepository = periodRepository; this.transactionRepository = transactionRepository;
        this.transactionLineRepository = transactionLineRepository; this.availabilityService = availabilityService;
        this.reservationRepository = reservationRepository; this.taskRepository = taskRepository;
        this.taskLineRepository = taskLineRepository; this.catalogDirectory = catalogDirectory;
        this.quantityPolicy = quantityPolicy; this.splitService = splitService;
        this.receiptRoundingWriter = receiptRoundingWriter;
        this.eventPublisher = eventPublisher; this.contextProvider = contextProvider; this.maintenanceWrites=maintenanceWrites;
    }

    @Transactional(readOnly = true)
    public List<InventoryTransactionLineView> transactionLines(Long transactionId) {
        ExecutionContext context = requireWorkContext();
        return transactionLineRepository.findByTenantIdAndInventoryTransactionIdOrderBySortOrder(
                context.tenantId(), transactionId).stream().map(this::transactionLineView).toList();
    }

    @Transactional
    public StockBinView createBin(Long siteId, CreateBinCommand input) {
        ExecutionContext context = requireWorkContext();
        StockSite site = requireSite(context, siteId); requireOrganizationAccess(context, site.organizationId());
        String code = required(input.code(), "STOCK_BIN_CODE_REQUIRED", "货位编码不能为空");
        if (StockBinResolver.DEFAULT_CODE.equalsIgnoreCase(code)) {
            throw badRequest("STOCK_BIN_CODE_RESERVED", "该货位编码由系统保留");
        }
        String name = required(input.name(), "STOCK_BIN_NAME_REQUIRED", "货位名称不能为空");
        String binType = upper(input.binType()); String stockDefault = upper(input.stockDefault());
        if (!BIN_TYPES.contains(binType)) throw badRequest("STOCK_BIN_TYPE_INVALID", "货位类型不受支持");
        if (!STOCK_STATUSES.contains(stockDefault)) throw badRequest("STOCK_BIN_DEFAULT_INVALID", "货位默认库存状态不受支持");
        if (input.sortOrder() < 0) throw badRequest("STOCK_BIN_ORDER_INVALID", "货位排序不能小于零");
        if (binRepository.findByTenantIdAndStockSiteIdAndCode(context.tenantId(), siteId, code).isPresent()) {
            throw conflict("STOCK_BIN_CODE_DUPLICATE", "当前库存站点已存在相同货位编码");
        }
        if (input.parentBinId() != null) {
            StockBin parent = requireBin(context, input.parentBinId());
            if (!siteId.equals(parent.stockSiteId())) throw badRequest("STOCK_BIN_PARENT_SITE_MISMATCH", "父货位不属于当前库存站点");
        }
        StockBin value = binRepository.saveAndFlush(new StockBin(context.tenantId(), siteId,
                input.parentBinId(), code, name, binType, stockDefault, input.receiveAllowed(),
                input.pickAllowed(), input.countAllowed(), input.sortOrder(), context.subjectId()));
        return binView(value);
    }

    @Transactional(readOnly = true)
    public List<StockBinView> bins(Long siteId) {
        ExecutionContext context = requireWorkContext(); StockSite site = requireSite(context, siteId);
        requireOrganizationAccess(context, site.organizationId());
        return binRepository.findByTenantIdAndStockSiteIdOrderBySortOrderAscCodeAsc(context.tenantId(), siteId)
                .stream().map(this::binView).toList();
    }

    @Transactional
    public StockLotView createLot(Long stockItemId, CreateLotCommand input) {
        ExecutionContext context = requireWorkContext(); StockItem item = requireItem(context, stockItemId);
        StockSite site = requireSite(context, item.stockSiteId()); requireOrganizationAccess(context, site.organizationId());
        String lotNo = required(input.lotNo(), "STOCK_LOT_NO_REQUIRED", "批号不能为空");
        String quality = upper(input.qualityStatus());
        if (!QUALITY_STATUSES.contains(quality)) throw badRequest("STOCK_LOT_QUALITY_INVALID", "批次质量状态不受支持");
        if (input.expiryDate() != null && input.productionDate() != null
                && input.expiryDate().isBefore(input.productionDate())) {
            throw badRequest("STOCK_LOT_DATE_INVALID", "批次效期不能早于生产日期");
        }
        var catalog = catalogDirectory.resolve(context.tenantId(), item.catalogItemId(), site.organizationId(),
                item.basePackageId(), "SALE", BusinessTime.today());
        if (!catalog.item().id().equals(item.catalogItemId()) || !catalog.itemPackage().id().equals(item.basePackageId())) {
            throw conflict("STOCK_LOT_CATALOG_MISMATCH", "批次产品或包装与库房经营项目不一致");
        }
        StockLot existing = lotRepository.findByTenantIdAndCatalogItemIdAndPackageIdAndLotNo(
                context.tenantId(), item.catalogItemId(), item.basePackageId(), lotNo).orElse(null);
        if (existing != null) return lotView(existing);
        StockLot value = lotRepository.saveAndFlush(new StockLot(context.tenantId(), item.catalogItemId(),
                item.basePackageId(), lotNo, input.productionDate(), input.expiryDate(),
                Strings.trimToNull(input.approvalCodeSnapshot()), Strings.trimToNull(input.manufacturerNameSnapshot()), quality,
                context.subjectId()));
        return lotView(value);
    }

    @Transactional(readOnly = true)
    public List<StockLotView> lots(Long stockItemId) {
        ExecutionContext context = requireWorkContext(); StockItem item = requireItem(context, stockItemId);
        StockSite site = requireSite(context, item.stockSiteId()); requireOrganizationAccess(context, site.organizationId());
        return lotRepository.findByTenantIdAndCatalogItemIdOrderByExpiryDateAscLotNoAsc(
                context.tenantId(), item.catalogItemId()).stream().map(this::lotView).toList();
    }

    @Transactional
    public InventoryTransactionView receive(ReceiveCommand input) {
        ExecutionContext context = requireWorkContext(); StockItem item = requireItem(context, input.stockItemId());
        if (item.traceRequired()) throw conflict("TRACE_MANUAL_RECEIPT_NOT_ALLOWED",
                "启用追溯的药品不能直接入库记账，请通过采购到货验收登记追溯码后入库");
        return receiveDocument("MANUAL_RECEIPT", input);
    }

    @Transactional
    public InventoryTransactionView receiveDocument(String sourceType, ReceiveCommand input) {
        ExecutionContext context = requireWorkContext();
        String receiptSourceType = required(sourceType, "INVENTORY_SOURCE_TYPE_REQUIRED", "入库来源类型不能为空");
        String requestCode = required(input.requestCode(), "INVENTORY_REQUEST_CODE_REQUIRED", "库存入账请求编码不能为空");
        StockItem item = requireItem(context, input.stockItemId());
        StockSite site = requireSite(context, item.stockSiteId());
        requireOrganizationAccess(context, site.organizationId());
        InventoryTransaction existing = transactionRepository.findByTenantIdAndRequestCode(
                context.tenantId(), requestCode).orElse(null);
        if (existing != null) return verifyIdempotentReceipt(existing, receiptSourceType, input);
        if (input.operationQuantity() == null || input.operationQuantity().signum() <= 0) {
            throw badRequest("INVENTORY_RECEIPT_QUANTITY_INVALID", "入库数量必须大于零");
        }
        if (input.unitCost() != null && input.unitCost().signum() < 0) {
            throw badRequest("INVENTORY_RECEIPT_COST_INVALID", "入库单位成本不能小于零");
        }
        StockBin bin = binResolver.receive(context, site.id(), input.stockBinId()); StockLot lot = requireLot(context, input.stockLotId());
        if (!bin.stockSiteId().equals(site.id()) || !bin.active() || !bin.receiveAllowed()) {
            throw conflict("STOCK_BIN_NOT_RECEIVABLE", "所选货位不属于经营项目站点或未开放收货");
        }
        if (!lot.catalogItemId().equals(item.catalogItemId()) || !lot.packageId().equals(item.basePackageId())) {
            throw badRequest("STOCK_LOT_ITEM_MISMATCH", "所选批次不属于当前库房经营项目");
        }
        Instant occurredAt = input.occurredAt() == null ? Instant.now() : input.occurredAt();
        LocalDate businessDate = occurredAt.atZone(BusinessTime.ZONE).toLocalDate();
        String stockStatus = bin.stockDefault();
        if ("AVAILABLE".equals(stockStatus) && !lot.issuable(businessDate)) {
            throw conflict("STOCK_LOT_NOT_ISSUABLE", "未合格、已过期或已关闭批次不能进入可用库存");
        }
        var catalog = catalogDirectory.resolve(context.tenantId(), item.catalogItemId(), site.organizationId(),
                item.basePackageId(), "SALE", businessDate);
        BigDecimal factor = catalog.itemPackage().quantityFactor();
        BigDecimal operationQuantity = quantityPolicy.require(context.tenantId(), catalog.itemPackage().unitCode(),
                input.operationQuantity(), "INVENTORY_RECEIPT_QUANTITY_PRECISION_INVALID", "入库数量");
        BigDecimal quantityDelta = quantityPolicy.toBase(context.tenantId(), catalog.itemPackage().unitCode(),
                operationQuantity, factor, item.baseUnitCode(),
                "INVENTORY_RECEIPT_QUANTITY_PRECISION_INVALID", "入库数量");
        InventoryPeriod period = requireOpenPeriod(context, site.id(), businessDate);
        InventoryTransaction transaction = transactionRepository.save(new InventoryTransaction(context.tenantId(),
                period.id(), null, requestCode, "RECEIPT", receiptSourceType,
                required(input.sourceCode(), "INVENTORY_SOURCE_CODE_REQUIRED", "入库来源编码不能为空"),
                occurredAt, context.subjectId(), Strings.trimToNull(input.description())));
        InventoryTransactionLine line = transactionLineRepository.save(new InventoryTransactionLine(
                context.tenantId(), transaction.id(), 1, site.id(), bin.id(), item.id(), lot.id(),
                item.basePackageId(), stockStatus, operationQuantity, catalog.itemPackage().unitCode(),
                factor, quantityDelta, input.unitCost()));
        InventoryBalance balance = availabilityService.lockDimension(context.tenantId(), bin.id(), item.id(),
                lot.id(), stockStatus).orElseGet(() -> new InventoryBalance(context.tenantId(), site.id(), bin.id(),
                item.id(), lot.id(), stockStatus, item.baseUnitCode()));
        balance.receive(quantityDelta, input.unitCost()); availabilityService.save(balance);
        try {
            transactionLineRepository.flush(); availabilityService.flush(); transactionRepository.flush();
        } catch (DataIntegrityViolationException exception) {
            throw conflict("INVENTORY_RECEIPT_CONCURRENT_CONFLICT", "库存入账发生并发冲突，请使用原请求编码重试");
        }
        eventPublisher.publish(context.tenantId(), site.organizationId(), "INVENTORY_TRANSACTION_POSTED", 1,
                "InventoryTransaction", transaction.id(), 1, null, transaction.postedAt(),
                Map.of("transactionId", transaction.id(), "transactionType", "RECEIPT",
                        "stockItemId", item.id(), "quantityDelta", quantityDelta));
        return transactionView(transaction, List.of(line));
    }

    @Transactional
    public InventoryTransactionView receiveDocument(String sourceType, ReceiveDocumentCommand input) {
        ExecutionContext context = requireWorkContext();
        String currency = required(input.currencyCode(), "INVENTORY_CURRENCY_REQUIRED", "入库金额币种不能为空").toUpperCase(java.util.Locale.ROOT);
        if (!currency.matches("[A-Z]{3}")) throw badRequest("INVENTORY_CURRENCY_INVALID", "入库金额币种格式不正确");
        String receiptSourceType = required(sourceType, "INVENTORY_SOURCE_TYPE_REQUIRED", "入库来源类型不能为空");
        String requestCode = required(input.requestCode(), "INVENTORY_REQUEST_CODE_REQUIRED", "库存入账请求编码不能为空");
        String sourceCode = required(input.sourceCode(), "INVENTORY_SOURCE_CODE_REQUIRED", "入库来源编码不能为空");
        if (input.lines() == null || input.lines().isEmpty()) {
            throw badRequest("INVENTORY_RECEIPT_LINES_REQUIRED", "批量入库至少需要一条明细");
        }
        StockSite site = requireSite(context, input.stockSiteId());
        InventoryTransaction existing = transactionRepository.findByTenantIdAndRequestCode(
                context.tenantId(), requestCode).orElse(null);
        if (existing != null) {
            if (!receiptSourceType.equals(existing.sourceType()) || !sourceCode.equals(existing.sourceCode())
                    || !site.id().equals(transactionSiteId(context, existing))) {
                throw conflict("INVENTORY_REQUEST_REUSED", "库存入账请求编码已被其他业务使用");
            }
            return transactionView(existing, transactionLineRepository
                    .findByTenantIdAndInventoryTransactionIdOrderBySortOrder(context.tenantId(), existing.id()));
        }
        Instant occurredAt = input.occurredAt() == null ? Instant.now() : input.occurredAt();
        LocalDate businessDate = occurredAt.atZone(BusinessTime.ZONE).toLocalDate();
        InventoryPeriod period = requireOpenPeriod(context, site.id(), businessDate);
        InventoryTransaction transaction = transactionRepository.save(new InventoryTransaction(context.tenantId(),
                period.id(), null, requestCode, "RECEIPT", receiptSourceType, sourceCode,
                occurredAt, context.subjectId(), Strings.trimToNull(input.description())));
        List<InventoryTransactionLine> persisted = new ArrayList<>(); int order = 0;
        List<InventoryReceiptRoundingWriter.Adjustment> roundingAdjustments = new ArrayList<>();
        List<ReceiveDocumentLineCommand> orderedLines = input.lines().stream()
                .sorted(RECEIPT_LOCK_ORDER).toList();
        for (ReceiveDocumentLineCommand command : orderedLines) {
            if (command.operationQuantity() == null || command.operationQuantity().signum() <= 0) {
                throw badRequest("INVENTORY_RECEIPT_QUANTITY_INVALID", "入库数量必须大于零");
            }
            if (command.operationUnitCost() != null && command.operationUnitCost().signum() < 0) {
                throw badRequest("INVENTORY_RECEIPT_COST_INVALID", "入库单位成本不能小于零");
            }
            if (command.operationUnitCost() != null && command.operationUnitCost().stripTrailingZeros().scale() > 6) {
                throw badRequest("INVENTORY_RECEIPT_COST_PRECISION_INVALID", "入库包装单价最多保留六位小数");
            }
            StockItem item = requireItem(context, command.stockItemId());
            if (!site.id().equals(item.stockSiteId())) throw badRequest("INVENTORY_ITEM_SITE_MISMATCH", "经营项目不属于记账站点");
            StockBin bin = requireBin(context, command.stockBinId()); StockLot lot = requireLot(context, command.stockLotId());
            if (!site.id().equals(bin.stockSiteId()) || !bin.active() || !bin.receiveAllowed()) {
                throw conflict("STOCK_BIN_NOT_RECEIVABLE", "所选货位不属于经营项目站点或未开放收货");
            }
            if (!lot.catalogItemId().equals(item.catalogItemId()) || !lot.packageId().equals(item.basePackageId())) {
                throw badRequest("STOCK_LOT_ITEM_MISMATCH", "所选批次不属于当前库房经营项目");
            }
            String stockStatus = bin.stockDefault();
            if ("AVAILABLE".equals(stockStatus) && !lot.issuable(businessDate)) {
                throw conflict("STOCK_LOT_NOT_ISSUABLE", "未合格、已过期或已关闭批次不能进入可用库存");
            }
            var catalog = catalogDirectory.resolve(context.tenantId(), item.catalogItemId(), site.organizationId(),
                    item.basePackageId(), "SALE", businessDate);
            if (catalog == null || catalog.itemPackage() == null
                    || !item.basePackageId().equals(catalog.itemPackage().id())
                    || catalog.itemPackage().quantityFactor() == null || catalog.itemPackage().quantityFactor().signum() <= 0) {
                throw conflict("INVENTORY_RECEIPT_PACKAGE_INVALID", "缺少经营包装或有效换算系数，不能计算入库成本");
            }
            BigDecimal factor = catalog.itemPackage().quantityFactor();
            BigDecimal operationQuantity = quantityPolicy.require(context.tenantId(), catalog.itemPackage().unitCode(),
                    command.operationQuantity(), "INVENTORY_RECEIPT_QUANTITY_PRECISION_INVALID", "入库数量");
            BigDecimal quantityDelta = quantityPolicy.toBase(context.tenantId(), catalog.itemPackage().unitCode(),
                    operationQuantity, factor, item.baseUnitCode(),
                    "INVENTORY_RECEIPT_QUANTITY_PRECISION_INVALID", "入库数量");
            InventoryBalance balance = availabilityService.lockDimension(context.tenantId(), bin.id(), item.id(),
                    lot.id(), stockStatus).orElseGet(() -> new InventoryBalance(context.tenantId(), site.id(), bin.id(),
                    item.id(), lot.id(), stockStatus, item.baseUnitCode()));
            BigDecimal receiptAmount = command.operationUnitCost() == null ? null
                    : operationQuantity.multiply(command.operationUnitCost()).setScale(6, RoundingMode.HALF_UP);
            BigDecimal baseUnitCost = command.operationUnitCost() == null ? null
                    : command.operationUnitCost().divide(factor, 6, RoundingMode.HALF_UP);
            BigDecimal previousValue = InventoryReceiptRoundingWriter.balanceValue(balance);
            balance.receiveValue(quantityDelta, receiptAmount); availabilityService.save(balance);
            InventoryTransactionLine line = transactionLineRepository.save(new InventoryTransactionLine(context.tenantId(),
                    transaction.id(), ++order, site.id(), bin.id(), item.id(), lot.id(), item.basePackageId(),
                    stockStatus, operationQuantity, catalog.itemPackage().unitCode(), factor,
                    quantityDelta, baseUnitCost, receiptAmount));
            persisted.add(line);
            var rounding = InventoryReceiptRoundingWriter.capture(balance, line, previousValue);
            if (rounding != null) roundingAdjustments.add(rounding);
        }
        try {
            transactionLineRepository.flush(); availabilityService.flush(); transactionRepository.flush();
            receiptRoundingWriter.write(context, transaction, currency, roundingAdjustments);
        } catch (DataIntegrityViolationException exception) {
            throw conflict("INVENTORY_RECEIPT_CONCURRENT_CONFLICT", "库存批量入账发生并发冲突，请使用原请求编码重试");
        }
        eventPublisher.publish(context.tenantId(), site.organizationId(), "INVENTORY_TRANSACTION_POSTED", 1,
                "InventoryTransaction", transaction.id(), 1, null, transaction.postedAt(),
                Map.of("transactionId", transaction.id(), "transactionType", "RECEIPT",
                        "sourceType", receiptSourceType, "lineCount", persisted.size()));
        return transactionView(transaction, persisted);
    }

    @Transactional
    public InventoryTransactionView postDocument(DocumentPostingCommand input) {
        ExecutionContext context = requireWorkContext();
        String requestCode = required(input.requestCode(), "INVENTORY_REQUEST_CODE_REQUIRED", "库存记账请求编码不能为空");
        String transactionType = upper(input.transactionType());
        if (!Set.of("ISSUE", "TRANSFER", "COUNT", "QUALITY", "DISPENSE", "RETURN").contains(transactionType)) {
            throw badRequest("INVENTORY_TRANSACTION_TYPE_INVALID", "库存业务记账类型不受支持");
        }
        String sourceType = required(input.sourceType(), "INVENTORY_SOURCE_TYPE_REQUIRED", "库存来源类型不能为空");
        String sourceCode = required(input.sourceCode(), "INVENTORY_SOURCE_CODE_REQUIRED", "库存来源编码不能为空");
        if (input.lines() == null || input.lines().isEmpty()) {
            throw badRequest("INVENTORY_POSTING_LINES_REQUIRED", "库存业务记账至少需要一条明细");
        }
        StockSite site = siteRepository.findByIdAndTenantId(input.stockSiteId(), context.tenantId())
                .orElseThrow(() -> notFound("STOCK_SITE_NOT_FOUND", "未找到库存站点"));
        requireOrganizationAccess(context, site.organizationId());
        InventoryTransaction existing = transactionRepository.findByTenantIdAndRequestCode(
                context.tenantId(), requestCode).orElse(null);
        if (existing != null) {
            if (!site.id().equals(transactionSiteId(context, existing))) {
                throw conflict("INVENTORY_REQUEST_REUSED", "库存记账请求编码已被其他业务使用");
            }
            return verifyIdempotentDocument(existing, transactionType, sourceType, sourceCode, input.lines());
        }
        Instant occurredAt = input.occurredAt() == null ? Instant.now() : input.occurredAt();
        LocalDate businessDate = occurredAt.atZone(BusinessTime.ZONE).toLocalDate();
        InventoryPeriod period = requireOpenPeriod(context, site.id(), businessDate);
        InventoryTransaction transaction = transactionRepository.save(new InventoryTransaction(context.tenantId(),
                period.id(), null, requestCode, transactionType, sourceType, sourceCode,
                occurredAt, context.subjectId(), Strings.trimToNull(input.description())));
        List<InventoryTransactionLine> persisted = new ArrayList<>(); int order = 0;
        List<DocumentPostingLineCommand> orderedLines = input.lines().stream()
                .sorted(POSTING_LOCK_ORDER).toList();
        for (DocumentPostingLineCommand command : orderedLines) {
            if (command.quantityDelta() == null || command.quantityDelta().signum() == 0) {
                throw badRequest("INVENTORY_POSTING_QUANTITY_INVALID", "库存记账数量变化不能为零");
            }
            StockItem item = requireItem(context, command.stockItemId());
            if (!site.id().equals(item.stockSiteId())) throw badRequest("INVENTORY_ITEM_SITE_MISMATCH", "经营项目不属于记账站点");
            StockBin bin = requireBin(context, command.stockBinId()); StockLot lot = requireLot(context, command.stockLotId());
            if (!site.id().equals(bin.stockSiteId())) throw badRequest("INVENTORY_BIN_SITE_MISMATCH", "库存货位不属于记账站点");
            if (!item.catalogItemId().equals(lot.catalogItemId()) || !item.basePackageId().equals(lot.packageId())) {
                throw badRequest("STOCK_LOT_ITEM_MISMATCH", "库存批次与经营项目不一致");
            }
            String stockStatus = upper(command.stockStatus());
            if (!STOCK_STATUSES.contains(stockStatus)) throw badRequest("INVENTORY_STOCK_STATUS_INVALID", "库存状态不受支持");
            BigDecimal quantityDelta = quantityPolicy.require(context.tenantId(), item.baseUnitCode(),
                    command.quantityDelta(), "INVENTORY_POSTING_QUANTITY_PRECISION_INVALID", "库存记账数量");
            InventoryBalance balance = availabilityService.lockDimension(context.tenantId(), bin.id(), item.id(),
                    lot.id(), stockStatus).orElse(null);
            if (balance == null) {
                if (quantityDelta.signum() < 0) throw conflict("INVENTORY_BALANCE_NOT_FOUND", "待出库库存维度不存在");
                balance = new InventoryBalance(context.tenantId(), site.id(), bin.id(), item.id(), lot.id(),
                        stockStatus, item.baseUnitCode());
            }
            BigDecimal effectiveUnitCost = command.unitCost() == null && quantityDelta.signum() < 0
                    && !"MAINTENANCE_TASK".equals(sourceType) ? balance.averageUnitCost() : command.unitCost();
            BigDecimal exactAmount = command.amountDelta();
            if (exactAmount != null && (!"MAINTENANCE_TASK".equals(sourceType) || effectiveUnitCost == null
                    || exactAmount.signum() != 0 && exactAmount.signum() != quantityDelta.signum()))
                throw badRequest("INVENTORY_POSTING_AMOUNT_INVALID", "明确补偿金额只允许用于同方向的维护任务记账");
            if (quantityDelta.signum() > 0) {
                if (exactAmount != null) balance.receiveValue(quantityDelta, exactAmount);
                else balance.receive(quantityDelta, effectiveUnitCost);
            }
            else {
                if (Set.of("ISSUE", "TRANSFER").contains(transactionType)) {
                    splitService.ensureSealedAvailable(context.tenantId(), bin.id(), item.id(), lot.id(),
                            balance.quantityOnHand(), quantityDelta.abs());
                }
                if (command.consumeReserved()) balance.dispenseReserved(quantityDelta.abs());
                else if ("MAINTENANCE_TASK".equals(sourceType)) {
                    BigDecimal issueValue = exactAmount != null ? exactAmount.abs()
                            : effectiveUnitCost == null ? null : effectiveUnitCost.multiply(quantityDelta.abs());
                    balance.issueValue(quantityDelta.abs(), issueValue);
                } else balance.issueAvailable(quantityDelta.abs());
            }
            availabilityService.save(balance);
            persisted.add(transactionLineRepository.save(new InventoryTransactionLine(context.tenantId(),
                    transaction.id(), ++order, site.id(), bin.id(), item.id(), lot.id(), item.basePackageId(),
                    stockStatus, quantityDelta.abs(), item.baseUnitCode(), BigDecimal.ONE,
                    quantityDelta, effectiveUnitCost, exactAmount == null && effectiveUnitCost != null
                            ? effectiveUnitCost.multiply(quantityDelta) : exactAmount)));
        }
        try {
            transactionLineRepository.flush(); availabilityService.flush(); transactionRepository.flush();
        } catch (DataIntegrityViolationException exception) {
            throw conflict("INVENTORY_POSTING_CONCURRENT_CONFLICT", "库存业务记账发生并发冲突，请使用原请求编码重试");
        }
        eventPublisher.publish(context.tenantId(), site.organizationId(), "INVENTORY_TRANSACTION_POSTED", 1,
                "InventoryTransaction", transaction.id(), 1, null, transaction.postedAt(),
                Map.of("transactionId", transaction.id(), "transactionType", transactionType,
                        "sourceType", sourceType, "lineCount", persisted.size()));
        return transactionView(transaction, persisted);
    }

    @Transactional(readOnly = true)
    public List<InventoryBalanceView> balances(Long siteId, Long stockItemId) {
        ExecutionContext context = requireWorkContext(); StockSite site = requireSite(context, siteId);
        requireOrganizationAccess(context, site.organizationId());
        List<InventoryBalance> values;
        if (stockItemId == null) {
            values = availabilityService.findBySite(context.tenantId(), siteId);
        } else {
            StockItem item = requireItem(context, stockItemId);
            if (!item.stockSiteId().equals(siteId)) {
                throw badRequest("INVENTORY_ITEM_SITE_MISMATCH", "经营项目不属于当前库存站点");
            }
            values = availabilityService.findByItem(context.tenantId(), siteId, stockItemId);
        }
        return balanceViews(context, values);
    }

    @Transactional(readOnly = true)
    public InventoryPageView<InventoryBalanceView> balancePage(Long siteId, Long stockItemId,
                                                                int page, int size) {
        ExecutionContext context = requireWorkContext(); StockSite site = requireSite(context, siteId);
        requireOrganizationAccess(context, site.organizationId()); PageRequest request = pageRequest(page, size);
        Page<InventoryBalance> values;
        if (stockItemId == null) {
            values = availabilityService.findBySite(context.tenantId(), siteId, request);
        } else {
            StockItem item = requireItem(context, stockItemId);
            if (!item.stockSiteId().equals(siteId)) {
                throw badRequest("INVENTORY_ITEM_SITE_MISMATCH", "经营项目不属于当前库存站点");
            }
            values = availabilityService.findByItem(context.tenantId(), siteId, stockItemId, request);
        }
        return pageView(values, balanceViews(context, values.getContent()));
    }

    @Transactional(readOnly = true)
    public InventoryBalanceSummaryView balanceSummary(Long siteId) {
        ExecutionContext context = requireWorkContext(); StockSite site = requireSite(context, siteId);
        requireOrganizationAccess(context, site.organizationId());
        LocalDate today = BusinessTime.today();
        Map<Long, List<String>> lotNos = availabilityService.lotNosByStockItem(context.tenantId(), siteId);
        List<InventoryItemSummaryView> items = availabilityService
                .summarizeByStockItem(context.tenantId(), siteId, today, today.plusDays(90)).stream()
                .map(value -> balanceSummaryView(value, lotNos.getOrDefault(value.getStockItemId(), List.of())))
                .toList();
        return new InventoryBalanceSummaryView(items,
                items.stream().filter(value -> value.quantityOnHand().signum() != 0).count(),
                items.stream().mapToLong(InventoryItemSummaryView::activeRows).sum(),
                items.stream().mapToLong(InventoryItemSummaryView::expiringLots).sum());
    }

    private InventoryItemSummaryView balanceSummaryView(InventoryBalanceRepository.StockItemBalanceSummary value,
                                                         List<String> lotNos) {
        long activeRows = value.getActiveRows() == null ? 0 : value.getActiveRows();
        long costedRows = value.getCostedRows() == null ? 0 : value.getCostedRows();
        BigDecimal costedQuantity = value.getCostedQuantity();
        BigDecimal averageUnitCost = activeRows > 0 && costedRows == activeRows
                && costedQuantity != null && costedQuantity.signum() != 0
                ? value.getCostedAmount().divide(costedQuantity, java.math.MathContext.DECIMAL64) : null;
        return new InventoryItemSummaryView(value.getStockItemId(),
                value.getQuantityOnHand(), value.getQuantityAvailable(), value.getQuantityReserved(),
                value.getQuantityFrozen(), activeRows,
                value.getActiveLots() == null ? 0 : value.getActiveLots(),
                value.getBinCount() == null ? 0 : value.getBinCount(),
                value.getExpiringLots() == null ? 0 : value.getExpiringLots(),
                value.getEarliestExpiry(), averageUnitCost, value.getLatestProjectedAt(), lotNos);
    }

    @Transactional(readOnly = true)
    public List<InventoryTransactionView> transactions(Long siteId, String periodCode,
                                                       Long stockItemId, boolean allPeriods) {
        ExecutionContext context = requireWorkContext(); StockSite site = requireSite(context, siteId);
        requireOrganizationAccess(context, site.organizationId());
        if (stockItemId != null) {
            StockItem item = requireItem(context, stockItemId);
            if (!item.stockSiteId().equals(siteId)) {
                throw badRequest("INVENTORY_ITEM_SITE_MISMATCH", "经营项目不属于当前库存站点");
            }
        }
        if (allPeriods) {
            if (stockItemId == null) {
                throw badRequest("INVENTORY_HISTORY_ITEM_REQUIRED", "查询全部期间流水时必须指定经营项目");
            }
            return transactionViews(context.tenantId(),
                    transactionRepository.findItemHistory(context.tenantId(), siteId, stockItemId));
        }
        String code = Strings.trimToNull(periodCode);
        if (code == null) code = YearMonth.now(BusinessTime.ZONE).toString().replace("-", "");
        InventoryPeriod period = periodRepository.findByTenantIdAndStockSiteIdAndPeriodCode(
                context.tenantId(), siteId, code).orElse(null);
        if (period == null) return List.of();
        List<InventoryTransaction> values = stockItemId == null
                ? transactionRepository.findByTenantIdAndInventoryPeriodIdOrderByPostedAtDesc(
                        context.tenantId(), period.id())
                : transactionRepository.findPeriodItemHistory(context.tenantId(), period.id(), stockItemId);
        return transactionViews(context.tenantId(), values);
    }

    @Transactional(readOnly = true)
    public InventoryTransactionPageView transactionPage(Long siteId, String periodCode,
                                                         Long stockItemId, boolean allPeriods,
                                                         String query, int page, int size) {
        ExecutionContext context = requireWorkContext(); StockSite site = requireSite(context, siteId);
        requireOrganizationAccess(context, site.organizationId()); PageRequest request = pageRequest(page, size);
        String keyword = Strings.trimToNull(query);
        if (keyword != null) keyword = keyword.toLowerCase(java.util.Locale.ROOT);
        if (stockItemId != null) {
            StockItem item = requireItem(context, stockItemId);
            if (!item.stockSiteId().equals(siteId)) {
                throw badRequest("INVENTORY_ITEM_SITE_MISMATCH", "经营项目不属于当前库存站点");
            }
        }
        Page<InventoryTransaction> values;
        if (allPeriods) {
            if (stockItemId == null) throw badRequest(
                    "INVENTORY_HISTORY_ITEM_REQUIRED", "查询全部期间流水时必须指定经营项目");
            values = keyword == null
                    ? transactionRepository.findItemHistory(context.tenantId(), siteId, stockItemId, request)
                    : transactionRepository.findItemHistoryByKeyword(
                            context.tenantId(), siteId, stockItemId, keyword, request);
        } else {
            String code = Strings.trimToNull(periodCode);
            if (code == null) code = YearMonth.now(BusinessTime.ZONE).toString().replace("-", "");
            InventoryPeriod period = periodRepository.findByTenantIdAndStockSiteIdAndPeriodCode(
                    context.tenantId(), siteId, code).orElse(null);
            if (period == null) return new InventoryTransactionPageView(
                    List.of(), page, size, 0, 0, page == 0, true, null);
            values = stockItemId == null
                    ? transactionRepository.findByTenantIdAndInventoryPeriodIdOrderByPostedAtDesc(
                            context.tenantId(), period.id(), request)
                    : transactionRepository.findPeriodItemHistory(context.tenantId(), period.id(), stockItemId, request);
        }
        BigDecimal firstEntryQuantityAfter = null;
        if (allPeriods && stockItemId != null && !values.isEmpty()) {
            InventoryTransaction firstEntry = values.getContent().getFirst();
            BigDecimal currentQuantity = availabilityService.findByItem(context.tenantId(), siteId, stockItemId)
                    .stream().map(InventoryBalance::quantityOnHand).reduce(BigDecimal.ZERO, BigDecimal::add);
            BigDecimal newerQuantityDelta = transactionRepository.sumItemQuantityDeltaPostedAfter(
                    context.tenantId(), siteId, stockItemId, firstEntry.postedAt(), firstEntry.id());
            firstEntryQuantityAfter = currentQuantity.subtract(newerQuantityDelta);
        }
        return new InventoryTransactionPageView(transactionViews(context.tenantId(), values.getContent()),
                values.getNumber(), values.getSize(), values.getTotalElements(), values.getTotalPages(),
                values.isFirst(), values.isLast(), firstEntryQuantityAfter);
    }

    @Transactional
    public ReservationResultView reserveTask(Long taskId, ReserveCommand input) {
        ExecutionContext context = requireWorkContext(); DispenseTask task = lockTask(context, taskId);
        StockSite site = requireSite(context, task.stockSiteId()); requireOrganizationAccess(context, site.organizationId());
        DispenseTaskLine line = taskLineRepository.findByTenantIdAndTaskId(context.tenantId(), task.id())
                .orElseThrow(() -> notFound("DISPENSE_TASK_LINE_NOT_FOUND", "发药任务缺少药品明细"));
        expireDueForTask(context.tenantId(), task, line, Instant.now());
        List<InventoryReservation> history = reservationRepository
                .findByTenantIdAndDispenseTaskLineIdOrderByCreatedAt(context.tenantId(), line.id());
        List<InventoryReservation> active = history.stream().filter(InventoryReservation::active).toList();
        BigDecimal required = quantityPolicy.toBase(context.tenantId(), line.dispenseUnitCode(),
                line.remainingQuantity(), line.baseQuantityFactor(), itemForPrecision(context, line).baseUnitCode(),
                "INVENTORY_RESERVATION_QUANTITY_PRECISION_INVALID", "预留数量");
        if (!active.isEmpty()) {
            if (task.status() != DispenseTaskStatus.PICKING) {
                throw conflict("INVENTORY_RESERVATION_TASK_INCONSISTENT", "任务状态与有效预留不一致，请人工核查");
            }
            return reservationResult(context, task, required, active);
        }
        if (task.status() != DispenseTaskStatus.READY_TO_PICK) {
            throw conflict("DISPENSE_TASK_RESERVATION_STATE_INVALID", "只有审方通过且待拣货的任务可以预留库存");
        }
        StockItem item = requireItem(context, line.stockItemId());
        if ("MANUAL".equals(item.issuePolicy())) {
            throw conflict("INVENTORY_MANUAL_ALLOCATION_REQUIRED", "手工出库策略必须由拣货人员指定批次，本接口不自动分配");
        }
        LocalDate businessDate = BusinessTime.today();
        List<InventoryBalance> candidates = "FEFO".equals(item.issuePolicy())
                ? availabilityService.lockIssuable(context.tenantId(), site.id(), item.id(), businessDate, "FEFO")
                : availabilityService.lockIssuable(context.tenantId(), site.id(), item.id(), businessDate, "FIFO");
        BigDecimal available = candidates.stream().map(InventoryBalance::quantityAvailable)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        if (available.compareTo(required) < 0) {
            throw conflict("INVENTORY_RESERVATION_INSUFFICIENT",
                    "可用库存不足：需要 %s %s，当前可用 %s %s".formatted(required, item.baseUnitCode(),
                            available, item.baseUnitCode()));
        }
        int expiryMinutes = input.expiryMinutes() == null ? 30 : input.expiryMinutes();
        if (expiryMinutes < 1 || expiryMinutes > 1440) {
            throw badRequest("INVENTORY_RESERVATION_EXPIRY_INVALID", "预留有效分钟数必须在 1 至 1440 之间");
        }
        String group = task.id() + "-R" + (history.stream().map(InventoryReservation::reservationGroupCode)
                .distinct().count() + 1);
        Instant expiresAt = Instant.now().plusSeconds(expiryMinutes * 60L);
        BigDecimal remaining = required; List<InventoryReservation> created = new ArrayList<>();
        for (InventoryBalance balance : candidates) {
            if (remaining.signum() == 0) break;
            BigDecimal allocation = balance.quantityAvailable().min(remaining);
            balance.reserve(allocation);
            created.add(reservationRepository.save(new InventoryReservation(context.tenantId(), site.id(),
                    balance.stockBinId(), item.id(), balance.stockLotId(), line.requestId(), line.id(), group,
                    allocation, item.baseUnitCode(), context.subjectId(), expiresAt)));
            remaining = remaining.subtract(allocation);
        }
        task.markReserved(); line.markReserved();
        availabilityService.flush(); reservationRepository.flush(); taskLineRepository.flush(); taskRepository.flush();
        eventPublisher.publish(context.tenantId(), site.organizationId(), "INVENTORY_RESERVED", 1,
                "DispenseTask", task.id(), task.revision(), task.residentId(), Instant.now(),
                Map.of("taskId", task.id(), "requestId", line.requestId(), "reservationGroup", group,
                        "requiredBaseQuantity", required, "allocationCount", created.size()));
        return reservationResult(context, task, required, created);
    }

    @Transactional
    public ReservationResultView releaseTask(Long taskId, ReleaseCommand input) {
        ExecutionContext context = requireWorkContext(); DispenseTask task = lockTask(context, taskId);
        StockSite site = requireSite(context, task.stockSiteId()); requireOrganizationAccess(context, site.organizationId());
        DispenseTaskLine line = taskLineRepository.findByTenantIdAndTaskId(context.tenantId(), task.id())
                .orElseThrow(() -> notFound("DISPENSE_TASK_LINE_NOT_FOUND", "发药任务缺少药品明细"));
        String reason = required(input.reason(), "INVENTORY_RELEASE_REASON_REQUIRED", "释放库存预留必须填写原因");
        List<InventoryReservation> active = reservationRepository.lockActiveByDispenseTaskLine(
                context.tenantId(), line.id());
        BigDecimal required = line.remainingQuantity().multiply(line.baseQuantityFactor());
        if (active.isEmpty()) {
            if (task.status() == DispenseTaskStatus.READY_TO_PICK) return reservationResult(context, task, required, List.of());
            throw conflict("INVENTORY_ACTIVE_RESERVATION_NOT_FOUND", "当前任务没有可释放的有效库存预留");
        }
        List<InventoryReservation> ordered = active.stream().sorted(Comparator
                .comparing(InventoryReservation::stockBinId)
                .thenComparing(InventoryReservation::stockItemId)
                .thenComparing(InventoryReservation::stockLotId)).toList();
        for (InventoryReservation reservation : ordered) {
            InventoryBalance balance = availabilityService.lockDimension(context.tenantId(), reservation.stockBinId(),
                    reservation.stockItemId(), reservation.stockLotId(), "AVAILABLE")
                    .orElseThrow(() -> conflict("INVENTORY_BALANCE_NOT_FOUND", "预留对应库存投影不存在"));
            BigDecimal releasable = reservation.releasableQuantity();
            balance.release(releasable); reservation.release(context.subjectId(), reason);
        }
        task.releaseReservation(); line.releaseReservation();
        availabilityService.flush(); reservationRepository.flush(); taskLineRepository.flush(); taskRepository.flush();
        eventPublisher.publish(context.tenantId(), site.organizationId(), "INVENTORY_RESERVATION_RELEASED", 1,
                "DispenseTask", task.id(), task.revision(), task.residentId(), Instant.now(),
                Map.of("taskId", task.id(), "requestId", line.requestId(), "reason", reason));
        return reservationResult(context, task, required, active);
    }

    @Scheduled(fixedDelayString = "${rhn.pharmacy.reservation-expiry-interval-ms:60000}")
    @Transactional
    public void expireDueReservations() {
        Instant now = Instant.now();
        for (InventoryReservationRepository.DueReservationKey key : reservationRepository.findDueKeys(now)) {
            MaintenanceWriteGuard.Permit permit;
            try { permit = maintenanceWrites.enter(key.getTenantId()); }
            catch (BusinessException paused) { if ("MAINTENANCE_WRITE_PAUSED".equals(paused.code())) continue; throw paused; }
            try (permit) {
            Long previousTenant = TenantContext.currentTenantId().orElse(null);
            TenantContext.set(key.getTenantId());
            try {
                DispenseTaskLine line = taskLineRepository.findById(key.getDispenseTaskLineId())
                        .filter(value -> key.getTenantId().equals(value.tenantId())).orElse(null);
                if (line == null) continue;
                DispenseTask task = taskRepository.lockByIdAndTenantId(line.taskId(), key.getTenantId()).orElse(null);
                if (task == null) continue;
                expireDueForTask(key.getTenantId(), task, line, now);
            } finally {
                if (previousTenant == null) TenantContext.clear(); else TenantContext.set(previousTenant);
            }
            }
        }
    }

    private void expireDueForTask(Long tenantId, DispenseTask task, DispenseTaskLine line, Instant now) {
        List<InventoryReservation> due = reservationRepository
                .lockDueByDispenseTaskLine(tenantId, line.id(), now);
        if (due.isEmpty()) return;
        List<InventoryReservation> ordered = due.stream().sorted(Comparator
                .comparing(InventoryReservation::stockBinId)
                .thenComparing(InventoryReservation::stockItemId)
                .thenComparing(InventoryReservation::stockLotId)).toList();
        for (InventoryReservation reservation : ordered) {
            InventoryBalance balance = availabilityService.lockDimension(tenantId, reservation.stockBinId(),
                    reservation.stockItemId(), reservation.stockLotId(), "AVAILABLE")
                    .orElseThrow(() -> conflict("INVENTORY_BALANCE_NOT_FOUND", "过期预留对应库存投影不存在"));
            BigDecimal releasable = reservation.releasableQuantity();
            balance.release(releasable); reservation.expire(now);
        }
        task.expireReservation(); line.releaseReservation();
        StockSite site = siteRepository.findByIdAndTenantId(task.stockSiteId(), tenantId)
                .orElseThrow(() -> notFound("STOCK_SITE_NOT_FOUND", "过期预留对应库存站点不存在"));
        availabilityService.flush(); reservationRepository.flush(); taskLineRepository.flush(); taskRepository.flush();
        eventPublisher.publish(tenantId, site.organizationId(), "INVENTORY_RESERVATION_EXPIRED", 1,
                "DispenseTask", task.id(), task.revision(), task.residentId(), now,
                Map.of("taskId", task.id(), "requestId", line.requestId(), "allocationCount", due.size()));
    }

    @Transactional(readOnly = true)
    public ReservationResultView reservations(Long taskId) {
        ExecutionContext context = requireWorkContext(); DispenseTask task = requireTask(context, taskId);
        DispenseTaskLine line = taskLineRepository.findByTenantIdAndTaskId(context.tenantId(), task.id())
                .orElseThrow(() -> notFound("DISPENSE_TASK_LINE_NOT_FOUND", "发药任务缺少药品明细"));
        BigDecimal required = line.remainingQuantity().multiply(line.baseQuantityFactor());
        return reservationResult(context, task, required, reservationRepository
                .findByTenantIdAndDispenseTaskLineIdOrderByCreatedAt(context.tenantId(), line.id()));
    }

    private InventoryTransactionView verifyIdempotentReceipt(InventoryTransaction existing, String sourceType,
                                                              ReceiveCommand input) {
        List<InventoryTransactionLine> lines = transactionLineRepository
                .findByTenantIdAndInventoryTransactionIdOrderBySortOrder(existing.tenantId(), existing.id());
        if (!"RECEIPT".equals(existing.transactionType()) || !sourceType.equals(existing.sourceType())
                || lines.size() != 1) {
            throw conflict("INVENTORY_REQUEST_CODE_REUSED", "库存请求编码已被其他类型事务使用");
        }
        InventoryTransactionLine line = lines.get(0);
        Long expectedBinId = input.stockBinId() == null
                ? binResolver.receive(requireWorkContext(), line.stockSiteId(), null).id()
                : input.stockBinId();
        if (!line.stockBinId().equals(expectedBinId) || !line.stockItemId().equals(input.stockItemId())
                || !line.stockLotId().equals(input.stockLotId())
                || line.operationQuantity().compareTo(input.operationQuantity()) != 0
                || !existing.sourceCode().equals(Strings.trimToNull(input.sourceCode()))) {
            throw conflict("INVENTORY_REQUEST_CODE_PAYLOAD_MISMATCH", "相同库存请求编码不能用于不同入账内容");
        }
        return transactionView(existing, lines);
    }

    private InventoryTransactionView verifyIdempotentDocument(InventoryTransaction existing, String transactionType,
                                                               String sourceType, String sourceCode,
                                                               List<DocumentPostingLineCommand> expected) {
        List<InventoryTransactionLine> lines = transactionLineRepository
                .findByTenantIdAndInventoryTransactionIdOrderBySortOrder(existing.tenantId(), existing.id());
        if (!transactionType.equals(existing.transactionType()) || !sourceType.equals(existing.sourceType())
                || !sourceCode.equals(existing.sourceCode()) || lines.size() != expected.size()) {
            throw conflict("INVENTORY_REQUEST_CODE_REUSED", "库存请求编码已被其他业务内容使用");
        }
        List<DocumentPostingLineCommand> orderedExpected = expected.stream().sorted(POSTING_LOCK_ORDER).toList();
        for (int index = 0; index < lines.size(); index++) {
            InventoryTransactionLine actual = lines.get(index); DocumentPostingLineCommand wanted = orderedExpected.get(index);
            if ("MAINTENANCE_TASK".equals(sourceType)) {
                BigDecimal expectedCost = wanted.unitCost() == null ? null : wanted.unitCost().setScale(6, RoundingMode.HALF_UP);
                BigDecimal expectedAmount = wanted.amountDelta();
                if (expectedCost == null ? actual.unitCost() != null : actual.unitCost() == null || expectedCost.compareTo(actual.unitCost()) != 0)
                    throw conflict("INVENTORY_REQUEST_CODE_PAYLOAD_MISMATCH", "相同维护库存请求不能变更成本");
                if (expectedAmount == null ? actual.amountDelta() != null : actual.amountDelta() == null || expectedAmount.compareTo(actual.amountDelta()) != 0)
                    throw conflict("INVENTORY_REQUEST_CODE_PAYLOAD_MISMATCH", "相同维护库存请求不能变更金额");
            }
            if (!actual.stockBinId().equals(wanted.stockBinId()) || !actual.stockItemId().equals(wanted.stockItemId())
                    || !actual.stockLotId().equals(wanted.stockLotId())
                    || actual.quantityDelta().compareTo(wanted.quantityDelta()) != 0
                    || !actual.stockStatus().equals(upper(wanted.stockStatus()))) {
                throw conflict("INVENTORY_REQUEST_CODE_PAYLOAD_MISMATCH", "相同库存请求编码不能用于不同记账内容");
            }
        }
        return transactionView(existing, lines);
    }

    private Long transactionSiteId(ExecutionContext context, InventoryTransaction transaction) {
        return periodRepository.findById(transaction.inventoryPeriodId())
                .filter(value -> context.tenantId().equals(value.tenantId()))
                .map(InventoryPeriod::stockSiteId).orElse(null);
    }

    private InventoryPeriod requireOpenPeriod(ExecutionContext context, Long siteId, LocalDate date) {
        YearMonth month = YearMonth.from(date); String code = month.toString().replace("-", "");
        InventoryPeriod value = periodRepository.lockForPosting(
                context.tenantId(), siteId, code).orElse(null);
        if (value == null) {
            List<InventoryPeriod> periods = periodRepository.findByTenantIdAndStockSiteIdOrderByPeriodFromDesc(
                    context.tenantId(), siteId);
            InventoryPeriod previous = periods.stream()
                    .filter(candidate -> candidate.periodTo().isBefore(month.atDay(1)))
                    .findFirst().orElse(null);
            if (periods.stream().anyMatch(candidate -> candidate.periodFrom().isAfter(month.atEndOfMonth()))) {
                throw conflict("INVENTORY_PERIOD_GAP", "业务日期所属期间缺失，请先补齐连续库存期间");
            }
            if (previous != null) {
                if (previous.status() != InventoryPeriodStatus.CLOSED) {
                    throw conflict("INVENTORY_PREVIOUS_PERIOD_NOT_CLOSED", "上一库存期间尚未月结，不能开启下一期间");
                }
                if (!previous.periodTo().plusDays(1).equals(month.atDay(1))) {
                    throw conflict("INVENTORY_PERIOD_GAP", "库存期间必须按月连续，不能跳月记账");
                }
            }
            value = periodRepository.saveAndFlush(new InventoryPeriod(context.tenantId(), siteId,
                    previous == null ? null : previous.id(), code, month.atDay(1), month.atEndOfMonth(),
                    context.subjectId()));
        }
        if (!value.accepts(date)) throw conflict("INVENTORY_PERIOD_NOT_OPEN", "业务日期所属库存期间未开放");
        return value;
    }

    private ReservationResultView reservationResult(ExecutionContext context, DispenseTask task,
                                                     BigDecimal required, List<InventoryReservation> values) {
        BigDecimal reserved = values.stream().filter(InventoryReservation::active)
                .map(InventoryReservation::releasableQuantity).reduce(BigDecimal.ZERO, BigDecimal::add);
        return new ReservationResultView(task.id(), task.taskNo(), task.status().name(), required, reserved,
                values.stream().map(value -> reservationView(context, value)).toList());
    }

    private InventoryBalanceView balanceView(ExecutionContext context, InventoryBalance value) {
        StockBin bin = requireBin(context, value.stockBinId()); StockLot lot = requireLot(context, value.stockLotId());
        return new InventoryBalanceView(value.id(), value.revision(), value.stockSiteId(), value.stockBinId(),
                bin.code(), value.stockItemId(), value.stockLotId(), lot.lotNo(), lot.expiryDate(), value.stockStatus(),
                value.baseUnitCode(), value.quantityOnHand(), value.quantityReserved(), value.quantityFrozen(),
                value.quantityAvailable(), value.averageUnitCost(), value.projectedAt());
    }

    private List<InventoryBalanceView> balanceViews(ExecutionContext context, List<InventoryBalance> values) {
        if (values.isEmpty()) return List.of();
        Map<Long, StockBin> bins = new HashMap<>();
        binRepository.findAllById(values.stream().map(InventoryBalance::stockBinId).collect(java.util.stream.Collectors.toSet()))
                .stream().filter(value -> context.tenantId().equals(value.tenantId()))
                .forEach(value -> bins.put(value.id(), value));
        Map<Long, StockLot> lots = new HashMap<>();
        lotRepository.findAllById(values.stream().map(InventoryBalance::stockLotId).collect(java.util.stream.Collectors.toSet()))
                .stream().filter(value -> context.tenantId().equals(value.tenantId()))
                .forEach(value -> lots.put(value.id(), value));
        return values.stream().map(value -> {
            StockBin bin = bins.get(value.stockBinId()); StockLot lot = lots.get(value.stockLotId());
            if (bin == null || lot == null) {
                throw conflict("INVENTORY_BALANCE_DIMENSION_MISSING", "库存余额关联的库位或批号不存在");
            }
            return new InventoryBalanceView(value.id(), value.revision(), value.stockSiteId(), value.stockBinId(),
                    bin.code(), value.stockItemId(), value.stockLotId(), lot.lotNo(), lot.expiryDate(), value.stockStatus(),
                    value.baseUnitCode(), value.quantityOnHand(), value.quantityReserved(), value.quantityFrozen(),
                    value.quantityAvailable(), value.averageUnitCost(), value.projectedAt());
        }).toList();
    }

    private InventoryReservationView reservationView(ExecutionContext context, InventoryReservation value) {
        StockBin bin = requireBin(context, value.stockBinId()); StockLot lot = requireLot(context, value.stockLotId());
        return new InventoryReservationView(value.id(), value.revision(), value.stockSiteId(), value.stockBinId(),
                bin.code(), value.stockItemId(), value.stockLotId(), lot.lotNo(), lot.expiryDate(), value.requestId(),
                value.reservationGroupCode(), value.reservationType(), value.status().name(), value.quantityReserved(),
                value.quantityConsumed(), value.baseUnitCode(), value.createdAt(), value.expiresAt(),
                value.consumedAt(), value.consumedBy(), value.releasedAt(), value.releasedBy(), value.releaseReason());
    }

    private InventoryTransactionView transactionView(InventoryTransaction value, List<InventoryTransactionLine> lines) {
        return new InventoryTransactionView(value.id(), value.inventoryPeriodId(), value.transactionNo(),
                value.requestCode(), value.transactionType(), value.sourceType(), value.sourceCode(),
                value.occurredAt(), value.postedAt(), value.postedBy(), value.description(),
                lines.stream().map(this::transactionLineView).toList());
    }

    private List<InventoryTransactionView> transactionViews(Long tenantId, List<InventoryTransaction> values) {
        if (values.isEmpty()) return List.of();
        Map<Long, List<InventoryTransactionLine>> linesByTransaction = transactionLineRepository
                .findByTenantIdAndInventoryTransactionIdInOrderByInventoryTransactionIdAscSortOrderAsc(
                        tenantId, values.stream().map(InventoryTransaction::id).toList())
                .stream().collect(java.util.stream.Collectors.groupingBy(
                        InventoryTransactionLine::inventoryTransactionId, java.util.LinkedHashMap::new,
                        java.util.stream.Collectors.toList()));
        return values.stream().map(value -> transactionView(value,
                linesByTransaction.getOrDefault(value.id(), List.of()))).toList();
    }

    private PageRequest pageRequest(int page, int size) {
        if (page < 0) throw badRequest("INVENTORY_PAGE_INVALID", "页码不能小于零");
        if (size < 1 || size > 200) throw badRequest("INVENTORY_PAGE_SIZE_INVALID", "每页数量必须在 1 至 200 之间");
        return PageRequest.of(page, size);
    }

    private <T> InventoryPageView<T> pageView(Page<?> source, List<T> content) {
        return new InventoryPageView<>(content, source.getNumber(), source.getSize(), source.getTotalElements(),
                source.getTotalPages(), source.isFirst(), source.isLast());
    }

    private InventoryTransactionLineView transactionLineView(InventoryTransactionLine value) {
        return new InventoryTransactionLineView(value.id(), value.sortOrder(), value.stockSiteId(),
                value.stockBinId(), value.stockItemId(), value.stockLotId(), value.packageId(), value.stockStatus(),
                value.operationQuantity(), value.operationUnitCode(), value.baseQuantityFactor(),
                value.quantityDelta(), value.unitCost(), value.amountDelta());
    }

    private StockBinView binView(StockBin value) {
        return new StockBinView(value.id(), value.revision(), value.stockSiteId(), value.parentBinId(),
                value.code(), value.name(), value.binType(), value.stockDefault(), value.receiveAllowed(),
                value.pickAllowed(), value.countAllowed(), value.sortOrder(), value.active());
    }

    private StockLotView lotView(StockLot value) {
        return new StockLotView(value.id(), value.revision(), value.catalogItemId(), value.packageId(),
                value.lotNo(), value.productionDate(), value.expiryDate(), value.approvalCodeSnapshot(),
                value.manufacturerNameSnapshot(), value.qualityStatus(), value.qualityAt(),
                value.qualityUserId(), value.status());
    }

    private StockSite requireSite(ExecutionContext context, Long id) {
        StockSite site = siteRepository.findByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("STOCK_SITE_NOT_FOUND", "未找到库存站点"));
        requireOrganizationAccess(context, site.organizationId());
        if (site.departmentId() != null && !site.departmentId().equals(context.departmentId())) {
            throw badRequest("PHARMACY_SITE_CONTEXT_MISMATCH", "当前工作科室与库存站点所属科室不一致");
        }
        return site;
    }

    private StockItem requireItem(ExecutionContext context, Long id) {
        return itemRepository.findByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("STOCK_ITEM_NOT_FOUND", "未找到库房经营项目"));
    }

    private StockItem itemForPrecision(ExecutionContext context, DispenseTaskLine line) {
        return requireItem(context, line.stockItemId());
    }

    private StockBin requireBin(ExecutionContext context, Long id) {
        return binRepository.findByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("STOCK_BIN_NOT_FOUND", "未找到库存货位"));
    }

    private StockLot requireLot(ExecutionContext context, Long id) {
        return lotRepository.findByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("STOCK_LOT_NOT_FOUND", "未找到库存批次"));
    }

    private DispenseTask requireTask(ExecutionContext context, Long id) {
        DispenseTask task = taskRepository.findByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("DISPENSE_TASK_NOT_FOUND", "未找到发药任务"));
        StockSite site = requireSite(context, task.stockSiteId()); requireOrganizationAccess(context, site.organizationId());
        return task;
    }

    private DispenseTask lockTask(ExecutionContext context, Long id) {
        DispenseTask task = taskRepository.lockByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("DISPENSE_TASK_NOT_FOUND", "未找到发药任务"));
        StockSite site = requireSite(context, task.stockSiteId()); requireOrganizationAccess(context, site.organizationId());
        return task;
    }

    private ExecutionContext requireWorkContext() {
        ExecutionContext context = contextProvider.requireCurrent();
        if (!context.hasWorkContext()) throw badRequest("PHARMACY_WORK_CONTEXT_REQUIRED", "库存操作必须选择工作机构和科室");
        return context;
    }

    private void requireOrganizationAccess(ExecutionContext context, Long organizationId) {
        if (!context.canAccessOrganization(organizationId)) {
            throw badRequest("PHARMACY_ORGANIZATION_SCOPE_INVALID", "当前工作上下文不能访问该机构库存");
        }
    }

    private String required(String value, String code, String message) {
        String result = Strings.trimToNull(value); if (result == null) throw badRequest(code, message); return result;
    }
    private String upper(String value) { String result = Strings.trimToNull(value); return result == null ? null : result.toUpperCase(); }

    public record CreateBinCommand(Long parentBinId, String code, String name, String binType,
                                   String stockDefault, boolean receiveAllowed, boolean pickAllowed,
                                   boolean countAllowed, int sortOrder) {}
    public record CreateLotCommand(String lotNo, LocalDate productionDate, LocalDate expiryDate,
                                   String approvalCodeSnapshot, String manufacturerNameSnapshot,
                                   String qualityStatus) {}
    public record ReceiveCommand(String requestCode, String sourceCode, Long stockItemId, Long stockBinId,
                                 Long stockLotId, BigDecimal operationQuantity, BigDecimal unitCost,
                                 Instant occurredAt, String description) {}
    /** Quantity and price are both expressed in the operating package unit. */
    public record ReceiveDocumentLineCommand(Long stockItemId, Long stockBinId, Long stockLotId,
                                             BigDecimal operationQuantity, BigDecimal operationUnitCost) {}
    public record ReceiveDocumentCommand(String requestCode, String sourceCode, Long stockSiteId,
                                         Instant occurredAt, String description, String currencyCode,
                                         List<ReceiveDocumentLineCommand> lines) {}
    public record DocumentPostingLineCommand(Long stockBinId, Long stockItemId, Long stockLotId,
                                             String stockStatus, BigDecimal quantityDelta, BigDecimal unitCost,
                                             boolean consumeReserved, BigDecimal amountDelta) {
        public DocumentPostingLineCommand(Long stockBinId, Long stockItemId, Long stockLotId, String stockStatus,
                                          BigDecimal quantityDelta, BigDecimal unitCost, boolean consumeReserved) {
            this(stockBinId, stockItemId, stockLotId, stockStatus, quantityDelta, unitCost, consumeReserved, null);
        }
    }
    public record DocumentPostingCommand(String requestCode, String transactionType, String sourceType,
                                         String sourceCode, Long stockSiteId, Instant occurredAt,
                                         String description, List<DocumentPostingLineCommand> lines) {}
    public record ReserveCommand(Integer expiryMinutes) {}
    public record ReleaseCommand(String reason) {}
}
