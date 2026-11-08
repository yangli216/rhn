package com.rhn.pharmacy.application;

import com.rhn.shared.time.BusinessTime;
import com.rhn.platform.numbering.api.BusinessNumberGenerator;
import com.rhn.platform.numbering.api.BusinessNumberContext;
import com.rhn.pharmacy.api.InventoryOperationViews.DocumentEventView;
import com.rhn.pharmacy.api.InventoryOperationViews.GoodsReceiptLineView;
import com.rhn.pharmacy.api.InventoryOperationViews.GoodsReceiptView;
import com.rhn.pharmacy.api.InventoryOperationViews.PurchaseOrderLineView;
import com.rhn.pharmacy.api.InventoryOperationViews.PurchaseOrderView;
import com.rhn.pharmacy.api.InventoryOperationViews.SupplierSupplyItemView;
import com.rhn.pharmacy.api.InventoryOperationViews.SupplierView;
import com.rhn.pharmacy.application.InventoryApplicationService.CreateLotCommand;
import com.rhn.pharmacy.application.InventoryApplicationService.ReceiveDocumentCommand;
import com.rhn.pharmacy.application.InventoryApplicationService.ReceiveDocumentLineCommand;
import com.rhn.pharmacy.domain.GoodsReceipt;
import com.rhn.pharmacy.domain.GoodsReceiptLine;
import com.rhn.pharmacy.domain.GoodsReceiptStatus;
import com.rhn.pharmacy.domain.InventoryDocumentEvent;
import com.rhn.pharmacy.domain.PurchaseOrder;
import com.rhn.pharmacy.domain.PurchaseOrderLine;
import com.rhn.pharmacy.domain.PurchaseOrderStatus;
import com.rhn.pharmacy.domain.StockBin;
import com.rhn.pharmacy.domain.StockItem;
import com.rhn.pharmacy.domain.StockSite;
import com.rhn.pharmacy.domain.Supplier;
import com.rhn.pharmacy.domain.SupplierSupplyItem;
import com.rhn.pharmacy.infrastructure.GoodsReceiptLineRepository;
import com.rhn.pharmacy.infrastructure.GoodsReceiptRepository;
import com.rhn.pharmacy.infrastructure.InventoryDocumentEventRepository;
import com.rhn.pharmacy.infrastructure.PurchaseOrderLineRepository;
import com.rhn.pharmacy.infrastructure.PurchaseOrderRepository;
import com.rhn.pharmacy.infrastructure.StockItemRepository;
import com.rhn.pharmacy.infrastructure.StockSiteRepository;
import com.rhn.pharmacy.infrastructure.SupplierRepository;
import com.rhn.pharmacy.infrastructure.SupplierSupplyItemRepository;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.text.Strings;
import org.springframework.dao.DataIntegrityViolationException;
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
import java.util.Map;
import java.util.Set;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class InventoryOperationApplicationService {
    private static final Set<GoodsReceiptStatus> OPEN_RECEIPT_STATUSES = Set.of(
            GoodsReceiptStatus.RECEIVED, GoodsReceiptStatus.INSPECTING,
            GoodsReceiptStatus.ACCEPTED, GoodsReceiptStatus.PARTIALLY_ACCEPTED);

    private final BusinessNumberGenerator numbers;
    private final SupplierRepository supplierRepository;
    private final SupplierSupplyItemRepository supplyItemRepository;
    private final PurchaseOrderRepository orderRepository;
    private final PurchaseOrderLineRepository orderLineRepository;
    private final GoodsReceiptRepository receiptRepository;
    private final GoodsReceiptLineRepository receiptLineRepository;
    private final InventoryDocumentEventRepository eventRepository;
    private final StockSiteRepository siteRepository;
    private final StockItemRepository stockItemRepository;
    private final StockBinResolver binResolver;
    private final InventoryApplicationService inventoryService;
    private final InventoryTraceApplicationService traceService;
    private final ExecutionContextProvider contextProvider;

    public InventoryOperationApplicationService(
            SupplierRepository supplierRepository, SupplierSupplyItemRepository supplyItemRepository,
            PurchaseOrderRepository orderRepository, PurchaseOrderLineRepository orderLineRepository,
            GoodsReceiptRepository receiptRepository, GoodsReceiptLineRepository receiptLineRepository,
            InventoryDocumentEventRepository eventRepository, StockSiteRepository siteRepository,
            StockItemRepository stockItemRepository, StockBinResolver binResolver,
            InventoryApplicationService inventoryService, InventoryTraceApplicationService traceService,
            ExecutionContextProvider contextProvider, BusinessNumberGenerator numbers) {
        this.numbers = numbers;
        this.supplierRepository = supplierRepository; this.supplyItemRepository = supplyItemRepository;
        this.orderRepository = orderRepository; this.orderLineRepository = orderLineRepository;
        this.receiptRepository = receiptRepository; this.receiptLineRepository = receiptLineRepository;
        this.eventRepository = eventRepository; this.siteRepository = siteRepository;
        this.stockItemRepository = stockItemRepository; this.binResolver = binResolver;
        this.inventoryService = inventoryService; this.traceService = traceService; this.contextProvider = contextProvider;
    }

    @Transactional
    public SupplierView createSupplier(CreateSupplierCommand input) {
        ExecutionContext context = requireWorkContext();
        Long organizationId = input.organizationId() == null ? context.organizationId() : input.organizationId();
        requireOrganizationAccess(context, organizationId);
        String code = required(input.code(), "SUPPLIER_CODE_REQUIRED", "供应商编码不能为空");
        String name = required(input.name(), "SUPPLIER_NAME_REQUIRED", "供应商名称不能为空");
        LocalDate validFrom = input.validFrom() == null ? BusinessTime.today() : input.validFrom();
        if (input.validTo() != null && input.validTo().isBefore(validFrom)) {
            throw badRequest("SUPPLIER_VALIDITY_INVALID", "供应商有效期结束日期不能早于开始日期");
        }
        if (supplierRepository.findByTenantIdAndOrganizationIdAndCode(context.tenantId(), organizationId, code).isPresent()) {
            throw conflict("SUPPLIER_CODE_DUPLICATE", "当前机构已存在相同供应商编码");
        }
        Supplier value = supplierRepository.saveAndFlush(new Supplier(context.tenantId(), organizationId,
                code, name, Strings.trimToNull(input.unifiedCreditCode()), Strings.trimToNull(input.licenseNo()), input.licenseValidTo(),
                Strings.trimToNull(input.contactName()), Strings.trimToNull(input.contactPhone()), validFrom, input.validTo(), context.subjectId()));
        return supplierView(value);
    }

    @Transactional(readOnly = true)
    public List<SupplierView> suppliers(Long organizationId, String query, String status) {
        ExecutionContext context = requireWorkContext();
        Long scopedOrganization = organizationId == null ? context.organizationId() : organizationId;
        requireOrganizationAccess(context, scopedOrganization);
        return supplierRepository.findByTenantIdAndOrganizationIdOrderByName(context.tenantId(), scopedOrganization)
                .stream().filter(value -> Strings.trimToNull(status) == null || status.equals(value.status()))
                .filter(value -> matches(query, value.code(), value.name(), value.unifiedCreditCode(),
                        value.licenseNo(), value.contactName(), value.contactPhone()))
                .map(this::supplierView).toList();
    }

    @Transactional
    public SupplierView updateSupplier(Long supplierId, long expectedRevision, UpdateSupplierCommand input) {
        ExecutionContext context = requireWorkContext(); Supplier value = requireSupplier(context, supplierId);
        requireRevision(value.revision(), expectedRevision);
        validateSupplierStatus(input.status());
        String code = required(input.code(), "SUPPLIER_CODE_REQUIRED", "供应商编码不能为空");
        String name = required(input.name(), "SUPPLIER_NAME_REQUIRED", "供应商名称不能为空");
        LocalDate validFrom = input.validFrom() == null ? value.validFrom() : input.validFrom();
        if (input.validTo() != null && input.validTo().isBefore(validFrom)) {
            throw badRequest("SUPPLIER_VALIDITY_INVALID", "供应商有效期结束日期不能早于开始日期");
        }
        if (supplierRepository.existsByTenantIdAndOrganizationIdAndCodeAndIdNot(context.tenantId(),
                value.organizationId(), code, supplierId)) {
            throw conflict("SUPPLIER_CODE_DUPLICATE", "当前机构已存在相同供应商编码");
        }
        value.update(expectedRevision, context.subjectId(), code, name, Strings.trimToNull(input.unifiedCreditCode()),
                Strings.trimToNull(input.licenseNo()), input.licenseValidTo(), Strings.trimToNull(input.contactName()),
                Strings.trimToNull(input.contactPhone()), validFrom, input.validTo(), input.status());
        return supplierView(supplierRepository.saveAndFlush(value));
    }

    @Transactional
    public SupplierView changeSupplierStatus(Long supplierId, long expectedRevision, String status) {
        ExecutionContext context = requireWorkContext(); Supplier value = requireSupplier(context, supplierId);
        requireRevision(value.revision(), expectedRevision); validateSupplierStatus(status);
        value.changeStatus(expectedRevision, context.subjectId(), status);
        return supplierView(supplierRepository.saveAndFlush(value));
    }

    @Transactional
    public SupplierSupplyItemView createSupplyItem(Long supplierId, CreateSupplyItemCommand input) {
        ExecutionContext context = requireWorkContext(); Supplier supplier = requireSupplier(context, supplierId);
        LocalDate validFrom = input.validFrom() == null ? BusinessTime.today() : input.validFrom();
        validateMoney(input.agreementPrice(), "SUPPLIER_ITEM_PRICE_INVALID", "供应协议价不能小于零");
        validateTax(input.taxRate());
        if (input.validTo() != null && input.validTo().isBefore(validFrom)) {
            throw badRequest("SUPPLIER_ITEM_VALIDITY_INVALID", "供货项目有效期结束日期不能早于开始日期");
        }
        if (supplyItemRepository.findByTenantIdAndSupplierIdAndCatalogItemIdAndPackageId(context.tenantId(),
                supplier.id(), input.catalogItemId(), input.packageId()).isPresent()) {
            throw conflict("SUPPLIER_ITEM_DUPLICATE", "当前供应商已维护相同产品包装");
        }
        SupplierSupplyItem value = supplyItemRepository.saveAndFlush(new SupplierSupplyItem(context.tenantId(),
                supplier.id(), input.catalogItemId(), input.packageId(), input.agreementPrice(), input.taxRate(),
                validFrom, input.validTo(), context.subjectId()));
        return supplyItemView(value);
    }

    @Transactional(readOnly = true)
    public List<SupplierSupplyItemView> supplyItems(Long supplierId) {
        ExecutionContext context = requireWorkContext(); Supplier supplier = requireSupplier(context, supplierId);
        return supplyItemRepository.findByTenantIdAndSupplierIdOrderById(context.tenantId(), supplier.id())
                .stream().map(this::supplyItemView).toList();
    }

    @Transactional
    public PurchaseOrderView createPurchaseOrder(CreatePurchaseOrderCommand input) {
        ExecutionContext context = requireWorkContext();
        String requestCode = required(input.requestCode(), "PURCHASE_REQUEST_CODE_REQUIRED", "采购请求编码不能为空");
        StockSite site = requireSite(context, input.stockSiteId());
        PurchaseOrder existing = orderRepository.findByTenantIdAndRequestCode(context.tenantId(), requestCode).orElse(null);
        if (existing != null) {
            if (!existing.stockSiteId().equals(input.stockSiteId()) || !existing.supplierId().equals(input.supplierId())) {
                throw conflict("PURCHASE_REQUEST_CODE_REUSED", "采购请求编码已被其他采购内容使用");
            }
            return orderView(context, existing);
        }
        Supplier supplier = requireSupplier(context, input.supplierId());
        if (!site.organizationId().equals(supplier.organizationId())) {
            throw badRequest("PURCHASE_SUPPLIER_ORG_MISMATCH", "供应商与采购库房不属于同一机构");
        }
        LocalDate orderDate = input.orderDate() == null ? BusinessTime.today() : input.orderDate();
        if (!supplier.effective(orderDate)) throw conflict("SUPPLIER_NOT_EFFECTIVE", "供应商资质无效、已过期或已停用");
        if (input.expectedDate() != null && input.expectedDate().isBefore(orderDate)) {
            throw badRequest("PURCHASE_EXPECTED_DATE_INVALID", "预计到货日期不能早于采购日期");
        }
        if (input.lines() == null || input.lines().isEmpty()) throw badRequest("PURCHASE_LINES_REQUIRED", "采购单至少需要一条明细");
        if (input.lines().size() > 500) throw badRequest("PURCHASE_LINES_TOO_MANY", "单张采购单不能超过500条明细");
        String orderNo = Strings.trimToNull(input.orderNo()); if (orderNo == null) orderNo = numbers.next("stock-purchase-order", new BusinessNumberContext(context.tenantId(), site.organizationId(), null));
        PurchaseOrder value = new PurchaseOrder(context.tenantId(), site.organizationId(), site.id(), supplier.id(),
                orderNo, requestCode, orderDate, input.expectedDate(), Strings.trimToNull(input.description()), context.subjectId());
        Set<Long> itemIds = new HashSet<>(); int sortOrder = 0;
        try {
            orderRepository.save(value);
            for (PurchaseLineCommand line : input.lines()) {
                if (!itemIds.add(line.stockItemId())) throw badRequest("PURCHASE_ITEM_DUPLICATE", "采购单不能包含重复经营项目");
                StockItem item = requireStockItem(context, line.stockItemId(), site.id());
                if (!item.basePackageId().equals(line.packageId())) {
                    throw badRequest("PURCHASE_PACKAGE_MISMATCH", "采购包装与库房经营项目包装不一致");
                }
                positive(line.orderedQuantity(), "PURCHASE_QUANTITY_INVALID", "采购数量必须大于零");
                validateMoney(line.unitPrice(), "PURCHASE_PRICE_INVALID", "采购单价不能小于零"); validateTax(line.taxRate());
                SupplierSupplyItem supply = supplyItemRepository
                        .findByTenantIdAndSupplierIdAndCatalogItemIdAndPackageId(context.tenantId(), supplier.id(),
                                item.catalogItemId(), line.packageId())
                        .orElseThrow(() -> conflict("SUPPLIER_ITEM_NOT_CONFIGURED", "供应商未维护当前产品包装的供货资质"));
                if (!supply.effective(orderDate)) throw conflict("SUPPLIER_ITEM_NOT_EFFECTIVE", "供应商供货项目当前无效");
                orderLineRepository.save(new PurchaseOrderLine(context.tenantId(), value.id(), ++sortOrder,
                        item.id(), line.packageId(), line.orderedQuantity(), line.unitPrice(), line.taxRate(),
                        Strings.trimToNull(line.description())));
            }
            appendEvent(context, "PURCHASE_ORDER", value.id(), value.orderNo(), "CREATED", null,
                    value.status().name(), null, value.requestCode());
            orderLineRepository.flush(); orderRepository.flush();
        } catch (DataIntegrityViolationException exception) {
            throw conflict("PURCHASE_ORDER_CONCURRENT_CONFLICT", "采购单编号或请求编码发生并发冲突，请重试");
        }
        return orderView(context, value);
    }

    @Transactional(readOnly = true)
    public List<PurchaseOrderView> purchaseOrders(Long siteId) {
        ExecutionContext context = requireWorkContext(); StockSite site = requireSite(context, siteId);
        List<PurchaseOrder> values = orderRepository
                .findByTenantIdAndStockSiteIdOrderByCreatedAtDesc(context.tenantId(), site.id());
        Map<Long, List<PurchaseOrderLine>> linesByOrder = orderLines(context.tenantId(),
                values.stream().map(PurchaseOrder::id).toList());
        return values.stream().map(value -> orderView(value,
                linesByOrder.getOrDefault(value.id(), List.of()))).toList();
    }

    @Transactional
    public PurchaseOrderView submitPurchaseOrder(Long orderId) {
        ExecutionContext context = requireWorkContext(); PurchaseOrder value = lockOrder(context, orderId);
        if (orderLineRepository.findByTenantIdAndPurchaseOrderIdOrderBySortOrder(context.tenantId(), orderId).isEmpty()) {
            throw conflict("PURCHASE_LINES_REQUIRED", "无采购明细的采购单不能提交");
        }
        String from = value.status().name(); transition(() -> value.submit(context.subjectId()));
        appendEvent(context, "PURCHASE_ORDER", value.id(), value.orderNo(), "SUBMITTED", from,
                value.status().name(), null, value.requestCode());
        return orderView(context, value);
    }

    @Transactional
    public PurchaseOrderView approvePurchaseOrder(Long orderId, DecisionCommand input) {
        ExecutionContext context = requireWorkContext(); PurchaseOrder value = lockOrder(context, orderId);
        Supplier supplier = requireSupplier(context, value.supplierId());
        if (!supplier.effective(BusinessTime.today())) throw conflict("SUPPLIER_NOT_EFFECTIVE", "审批时供应商资质已无效");
        String from = value.status().name(); transition(() -> value.approve(context.subjectId(), Strings.trimToNull(input.reason())));
        appendEvent(context, "PURCHASE_ORDER", value.id(), value.orderNo(), "APPROVED", from,
                value.status().name(), Strings.trimToNull(input.reason()), value.requestCode());
        return orderView(context, value);
    }

    @Transactional
    public PurchaseOrderView rejectPurchaseOrder(Long orderId, DecisionCommand input) {
        ExecutionContext context = requireWorkContext(); PurchaseOrder value = lockOrder(context, orderId);
        String reason = required(input.reason(), "PURCHASE_REJECTION_REASON_REQUIRED", "驳回采购单必须填写原因");
        String from = value.status().name(); transition(() -> value.reject(context.subjectId(), reason));
        appendEvent(context, "PURCHASE_ORDER", value.id(), value.orderNo(), "REJECTED", from,
                value.status().name(), reason, value.requestCode());
        return orderView(context, value);
    }

    @Transactional
    public GoodsReceiptView createGoodsReceipt(CreateGoodsReceiptCommand input) {
        ExecutionContext context = requireWorkContext();
        String requestCode = required(input.requestCode(), "GOODS_RECEIPT_REQUEST_REQUIRED", "到货请求编码不能为空");
        GoodsReceipt existing = receiptRepository.findByTenantIdAndRequestCode(context.tenantId(), requestCode).orElse(null);
        if (existing != null) {
            if (!existing.purchaseOrderId().equals(input.purchaseOrderId())) {
                throw conflict("GOODS_RECEIPT_REQUEST_REUSED", "到货请求编码已被其他采购单使用");
            }
            requireSite(context, existing.stockSiteId());
            return receiptView(context, existing);
        }
        PurchaseOrder order = lockOrder(context, input.purchaseOrderId());
        if (!Set.of(PurchaseOrderStatus.APPROVED, PurchaseOrderStatus.PARTIALLY_RECEIVED).contains(order.status())) {
            throw conflict("PURCHASE_ORDER_NOT_RECEIVABLE", "只有审批通过且未完成的采购单可以登记到货");
        }
        Supplier supplier = requireSupplier(context, order.supplierId()); LocalDate today = BusinessTime.today();
        if (!supplier.effective(today)) throw conflict("SUPPLIER_NOT_EFFECTIVE", "到货时供应商资质已无效");
        if (input.lines() == null || input.lines().isEmpty()) throw badRequest("GOODS_RECEIPT_LINES_REQUIRED", "到货单至少需要一条明细");
        if (input.lines().size() > 500) throw badRequest("GOODS_RECEIPT_LINES_TOO_MANY", "单张到货单不能超过500条明细");
        Map<Long, PurchaseOrderLine> orderLines = new HashMap<>();
        orderLineRepository.lockByPurchaseOrder(context.tenantId(), order.id()).forEach(line -> orderLines.put(line.id(), line));
        Map<Long, BigDecimal> outstanding = outstandingReceiptQuantities(context, order.id());
        String receiptNo = Strings.trimToNull(input.receiptNo()); if (receiptNo == null) receiptNo = numbers.next("stock-goods-receipt", new BusinessNumberContext(context.tenantId(), order.organizationId(), null));
        Instant receivedAt = BusinessTime.resolveFactTime(
                input.receivedAt(), "GOODS_RECEIPT_TIME_IN_FUTURE", "收货时间");
        GoodsReceipt receipt = new GoodsReceipt(context.tenantId(), order.organizationId(), order.stockSiteId(),
                order.id(), order.supplierId(), receiptNo, requestCode, Strings.trimToNull(input.deliveryNoteNo()), receivedAt,
                Strings.trimToNull(input.description()), context.subjectId());
        Set<Long> seenOrderLines = new HashSet<>(); int sortOrder = 0;
        try {
            receiptRepository.save(receipt);
            for (GoodsReceiptLineCommand inputLine : input.lines()) {
                if (!seenOrderLines.add(inputLine.purchaseOrderLineId())) {
                    throw badRequest("GOODS_RECEIPT_LINE_DUPLICATE", "同一采购明细不能在到货单中重复登记");
                }
                PurchaseOrderLine orderLine = orderLines.get(inputLine.purchaseOrderLineId());
                if (orderLine == null) throw badRequest("PURCHASE_LINE_NOT_FOUND", "到货明细不属于当前采购单");
                positive(inputLine.deliveredQuantity(), "GOODS_RECEIPT_QUANTITY_INVALID", "到货数量必须大于零");
                BigDecimal available = orderLine.remainingQuantity().subtract(
                        outstanding.getOrDefault(orderLine.id(), BigDecimal.ZERO));
                if (inputLine.deliveredQuantity().compareTo(available) > 0) {
                    throw conflict("GOODS_RECEIPT_OVER_DELIVERY", "到货数量超过采购明细剩余可到货数量");
                }
                StockBin bin = binResolver.receive(context, order.stockSiteId(), inputLine.destinationBinId());
                if (!bin.active() || !bin.receiveAllowed()) throw conflict("STOCK_BIN_NOT_RECEIVABLE", "目标货位未开放收货");
                String lotNo = required(inputLine.lotNo(), "GOODS_RECEIPT_LOT_REQUIRED", "到货批号不能为空");
                if (inputLine.expiryDate() != null && inputLine.productionDate() != null
                        && inputLine.expiryDate().isBefore(inputLine.productionDate())) {
                    throw badRequest("GOODS_RECEIPT_DATE_INVALID", "有效期不能早于生产日期");
                }
                BigDecimal unitCost = inputLine.unitCost() == null ? orderLine.unitPrice() : inputLine.unitCost();
                validateMoney(unitCost, "GOODS_RECEIPT_COST_INVALID", "到货单位成本不能小于零");
                receiptLineRepository.save(new GoodsReceiptLine(context.tenantId(), receipt.id(), orderLine.id(),
                        ++sortOrder, orderLine.stockItemId(), orderLine.packageId(), bin.id(), lotNo,
                        inputLine.productionDate(), inputLine.expiryDate(), inputLine.deliveredQuantity(), unitCost));
            }
            appendEvent(context, "GOODS_RECEIPT", receipt.id(), receipt.receiptNo(), "RECEIVED", null,
                    receipt.status().name(), null, receipt.requestCode());
            receiptLineRepository.flush(); receiptRepository.flush();
        } catch (DataIntegrityViolationException exception) {
            throw conflict("GOODS_RECEIPT_CONCURRENT_CONFLICT", "到货单编号或请求编码发生并发冲突，请重试");
        }
        return receiptView(context, receipt);
    }

    @Transactional(readOnly = true)
    public List<GoodsReceiptView> goodsReceipts(Long siteId) {
        ExecutionContext context = requireWorkContext(); StockSite site = requireSite(context, siteId);
        List<GoodsReceipt> values = receiptRepository
                .findByTenantIdAndStockSiteIdOrderByCreatedAtDesc(context.tenantId(), site.id());
        Map<Long, List<GoodsReceiptLine>> linesByReceipt = receiptLines(context.tenantId(),
                values.stream().map(GoodsReceipt::id).toList());
        return values.stream().map(value -> receiptView(value,
                linesByReceipt.getOrDefault(value.id(), List.of()))).toList();
    }

    @Transactional
    public GoodsReceiptView inspectGoodsReceipt(Long receiptId, InspectGoodsReceiptCommand input) {
        ExecutionContext context = requireWorkContext(); GoodsReceipt receipt = lockReceipt(context, receiptId);
        if (receipt.status() != GoodsReceiptStatus.RECEIVED) throw conflict("GOODS_RECEIPT_STATE_INVALID", "只有待验收的到货单可以验收");
        List<GoodsReceiptLine> lines = receiptLineRepository.lockByReceipt(context.tenantId(), receipt.id());
        if (input.lines() == null || input.lines().size() != lines.size()) {
            throw badRequest("GOODS_RECEIPT_INSPECTION_INCOMPLETE", "必须逐条完成全部到货明细的验收判定");
        }
        Map<Long, InspectLineCommand> decisions = new HashMap<>();
        for (InspectLineCommand decision : input.lines()) {
            if (decisions.put(decision.goodsReceiptLineId(), decision) != null) {
                throw badRequest("GOODS_RECEIPT_INSPECTION_DUPLICATE", "验收明细不能重复");
            }
        }
        String from = receipt.status().name(); transition(() -> receipt.beginInspection(context.subjectId()));
        boolean anyAccepted = false; boolean anyRejected = false;
        for (GoodsReceiptLine line : lines) {
            InspectLineCommand decision = decisions.get(line.id());
            if (decision == null) throw badRequest("GOODS_RECEIPT_INSPECTION_INCOMPLETE", "存在未验收的到货明细");
            try { line.inspect(decision.acceptedQuantity(), decision.rejectedQuantity(), Strings.trimToNull(decision.rejectionReason())); }
            catch (IllegalStateException exception) { throw badRequest("GOODS_RECEIPT_INSPECTION_INVALID", exception.getMessage()); }
            anyAccepted |= decision.acceptedQuantity().signum() > 0;
            anyRejected |= decision.rejectedQuantity().signum() > 0;
        }
        boolean accepted = anyAccepted; boolean rejected = anyRejected;
        transition(() -> receipt.completeInspection(accepted, rejected, context.subjectId()));
        appendEvent(context, "GOODS_RECEIPT", receipt.id(), receipt.receiptNo(), "INSPECTED", from,
                receipt.status().name(), Strings.trimToNull(input.description()), receipt.requestCode());
        receiptLineRepository.flush(); receiptRepository.flush();
        return receiptView(context, receipt);
    }

    @Transactional
    public GoodsReceiptView postGoodsReceipt(Long receiptId) {
        ExecutionContext context = requireWorkContext(); GoodsReceipt receipt = lockReceipt(context, receiptId);
        return doPostGoodsReceipt(receipt, null, null, null, context);
    }

    private GoodsReceiptView doPostGoodsReceipt(GoodsReceipt receipt,
                                                PurchaseOrder orderOrNull,
                                                List<GoodsReceiptLine> receiptLinesOrNull,
                                                Map<Long, PurchaseOrderLine> orderLinesOrNull,
                                                ExecutionContext context) {
        if (receipt.status() == GoodsReceiptStatus.POSTED) return receiptView(context, receipt);
        if (!Set.of(GoodsReceiptStatus.ACCEPTED, GoodsReceiptStatus.PARTIALLY_ACCEPTED).contains(receipt.status())) {
            throw conflict("GOODS_RECEIPT_NOT_POSTABLE", "只有验收合格或部分合格的到货单可以批量入库");
        }
        PurchaseOrder order = orderOrNull != null ? orderOrNull : lockOrder(context, receipt.purchaseOrderId());
        Map<Long, PurchaseOrderLine> orderLines;
        if (orderLinesOrNull != null) {
            orderLines = orderLinesOrNull;
        } else {
            orderLines = new HashMap<>();
            orderLineRepository.lockByPurchaseOrder(context.tenantId(), order.id()).forEach(line -> orderLines.put(line.id(), line));
        }
        List<GoodsReceiptLine> lines = receiptLinesOrNull != null ? receiptLinesOrNull
                : receiptLineRepository.lockByReceipt(context.tenantId(), receipt.id());
        traceService.validateReceiptPosting(context, receipt, lines);
        Map<Long, Long> lotIds = new HashMap<>();
        List<ReceiveDocumentLineCommand> postingLines = new java.util.ArrayList<>();
        for (GoodsReceiptLine line : lines) {
            if (line.acceptedQuantity() == null || line.rejectedQuantity() == null
                    || line.acceptedQuantity().add(line.rejectedQuantity()).compareTo(line.deliveredQuantity()) != 0) {
                throw conflict("GOODS_RECEIPT_INSPECTION_INCOMPLETE", "到货单存在未完成验收的明细");
            }
            if (line.acceptedQuantity().signum() == 0) continue;
            var lot = inventoryService.createLot(line.stockItemId(), new CreateLotCommand(line.lotNo(),
                    line.productionDate(), line.expiryDate(), null, null, "QUALIFIED"));
            lotIds.put(line.id(), lot.id());
            postingLines.add(new ReceiveDocumentLineCommand(line.stockItemId(), line.destinationBinId(), lot.id(),
                    line.acceptedQuantity(), line.unitCost()));
        }
        if (postingLines.isEmpty()) throw conflict("GOODS_RECEIPT_NOT_POSTABLE", "到货单没有可入库的合格数量");
        // The current procurement contract and UI are denominated in CNY.
        var transaction = inventoryService.receiveDocument("GOODS_RECEIPT", new ReceiveDocumentCommand(
                receipt.requestCode() + ":POST", receipt.receiptNo(), receipt.stockSiteId(), receipt.receivedAt(),
                "采购到货验收批量入库", "CNY", postingLines));
        traceService.activateReceiptCodes(context, receipt, lines, lotIds);
        for (GoodsReceiptLine line : lines) {
            if (line.acceptedQuantity().signum() == 0) continue;
            line.markPosted(lotIds.get(line.id()), transaction.id());
            PurchaseOrderLine orderLine = orderLines.get(line.purchaseOrderLineId());
            if (orderLine == null) throw conflict("PURCHASE_LINE_NOT_FOUND", "采购明细已不存在，无法入库");
            try { orderLine.recordReceipt(line.acceptedQuantity()); }
            catch (IllegalStateException exception) { throw conflict("GOODS_RECEIPT_OVER_DELIVERY", exception.getMessage()); }
        }
        boolean complete = orderLines.values().stream().allMatch(line -> "COMPLETED".equals(line.lineStatus()));
        String receiptFrom = receipt.status().name(); String orderFrom = order.status().name();
        transition(() -> receipt.markPosted(context.subjectId()));
        transition(() -> order.updateReceiptProgress(complete, context.subjectId()));
        appendEvent(context, "GOODS_RECEIPT", receipt.id(), receipt.receiptNo(), "POSTED", receiptFrom,
                receipt.status().name(), null, receipt.requestCode());
        appendEvent(context, "PURCHASE_ORDER", order.id(), order.orderNo(), "RECEIPT_POSTED", orderFrom,
                order.status().name(), null, receipt.requestCode());
        receiptLineRepository.flush(); orderLineRepository.flush(); receiptRepository.flush(); orderRepository.flush();
        return receiptView(context, receipt);
    }

    @Transactional
    public GoodsReceiptView directGoodsReceipt(DirectGoodsReceiptCommand input) {
        ExecutionContext context = requireWorkContext();
        String requestCode = required(input.requestCode(), "GOODS_RECEIPT_REQUEST_REQUIRED", "到货请求编码不能为空");
        StockSite site = requireSite(context, input.stockSiteId());
        GoodsReceipt existing = receiptRepository.findByTenantIdAndRequestCode(context.tenantId(), requestCode).orElse(null);
        if (existing != null) {
            if (!site.id().equals(existing.stockSiteId())) {
                throw conflict("GOODS_RECEIPT_REQUEST_REUSED", "到货请求编码已被其他业务使用");
            }
            return receiptView(context, existing);
        }
        Supplier supplier = requireSupplier(context, input.supplierId());
        if (!site.organizationId().equals(supplier.organizationId())) {
            throw badRequest("PURCHASE_SUPPLIER_ORG_MISMATCH", "供应商与采购库房不属于同一机构");
        }
        LocalDate today = BusinessTime.today();
        if (!supplier.effective(today)) {
            throw conflict("SUPPLIER_NOT_EFFECTIVE", "供应商资质无效、已过期或已停用");
        }
        if (input.lines() == null || input.lines().isEmpty()) {
            throw badRequest("GOODS_RECEIPT_LINES_REQUIRED", "到货单至少需要一条明细");
        }
        if (input.lines().size() > 500) {
            throw badRequest("GOODS_RECEIPT_LINES_TOO_MANY", "单张到货单不能超过500条明细");
        }

        // 1. 确保每一项药品均有有效供货协议
        ensureSupplyAgreements(context, input, site, supplier, today);

        // 2. 自动生成采购单 PurchaseOrder 并一步批准
        AutoPurchaseOrderResult autoPurchaseOrder = createAutoPurchaseOrder(context, input, site, supplier, today, requestCode);
        PurchaseOrder po = autoPurchaseOrder.order();
        Map<Long, PurchaseOrderLine> poLinesByStockItem = autoPurchaseOrder.linesByStockItem();

        // 3. 自动生成到货验收单 GoodsReceipt
        AutoGoodsReceiptResult autoGoodsReceipt = createAutoGoodsReceipt(context, input, site, supplier, po,
                requestCode, poLinesByStockItem);
        GoodsReceipt receipt = autoGoodsReceipt.receipt();
        List<GoodsReceiptLine> receiptLines = autoGoodsReceipt.lines();

        // 4. 自动执行质量验收（全合格）
        autoInspectAllAccepted(context, receipt, receiptLines);

        // 5. 自动执行批量记账入库（更新库存、批次、采购单完成状态与流水）
        Map<Long, PurchaseOrderLine> poLinesById = new HashMap<>();
        for (PurchaseOrderLine poLine : poLinesByStockItem.values()) {
            poLinesById.put(poLine.id(), poLine);
        }
        try {
            return doPostGoodsReceipt(receipt, po, receiptLines, poLinesById, context);
        } catch (com.rhn.shared.api.BusinessException ex) {
            if ("TRACE_REGISTRATION_INCOMPLETE".equals(ex.code())) {
                return receiptView(context, receipt);
            }
            throw ex;
        }
    }

    private void ensureSupplyAgreements(ExecutionContext context, DirectGoodsReceiptCommand input, StockSite site,
                                        Supplier supplier, LocalDate today) {
        for (DirectReceiptLineCommand line : input.lines()) {
            StockItem item = requireStockItem(context, line.stockItemId(), site.id());
            var supplyOpt = supplyItemRepository.findByTenantIdAndSupplierIdAndCatalogItemIdAndPackageId(
                    context.tenantId(), supplier.id(), item.catalogItemId(), line.packageId());
            if (supplyOpt.isEmpty()) {
                createSupplyItem(supplier.id(), new CreateSupplyItemCommand(
                        item.catalogItemId(), line.packageId(), line.unitPrice(), line.taxRate(), today, null));
            }
        }
    }

    private AutoPurchaseOrderResult createAutoPurchaseOrder(ExecutionContext context, DirectGoodsReceiptCommand input,
                                                            StockSite site, Supplier supplier, LocalDate today,
                                                            String requestCode) {
        String poRequestCode = requestCode + ":PO";
        String orderNo = Strings.trimToNull(input.orderNo());
        if (orderNo == null) orderNo = numbers.next("stock-purchase-order", new BusinessNumberContext(context.tenantId(), site.organizationId(), null));
        PurchaseOrder po = orderRepository.save(new PurchaseOrder(context.tenantId(), site.organizationId(), site.id(), supplier.id(),
                orderNo, poRequestCode, today, today,
                Strings.trimToNull(input.description()) == null ? "直接采购验收入库生成" : Strings.trimToNull(input.description()), context.subjectId()));

        // 按 stockItemId 汇总采购单明细，支持单药同批或多批次到货
        Map<Long, BigDecimal> itemTotalQuantities = new LinkedHashMap<>();
        Map<Long, DirectReceiptLineCommand> itemFirstLines = new LinkedHashMap<>();
        for (DirectReceiptLineCommand line : input.lines()) {
            positive(line.quantity(), "PURCHASE_QUANTITY_INVALID", "采购数量必须大于零");
            validateMoney(line.unitPrice(), "PURCHASE_PRICE_INVALID", "采购单价不能小于零");
            validateTax(line.taxRate());
            itemTotalQuantities.merge(line.stockItemId(), line.quantity(), BigDecimal::add);
            itemFirstLines.putIfAbsent(line.stockItemId(), line);
        }

        Map<Long, PurchaseOrderLine> poLinesByStockItem = new HashMap<>();
        int poSort = 0;
        for (Map.Entry<Long, BigDecimal> entry : itemTotalQuantities.entrySet()) {
            Long stockItemId = entry.getKey();
            BigDecimal totalQty = entry.getValue();
            DirectReceiptLineCommand firstLine = itemFirstLines.get(stockItemId);
            StockItem item = requireStockItem(context, stockItemId, site.id());
            PurchaseOrderLine poLine = orderLineRepository.save(new PurchaseOrderLine(context.tenantId(), po.id(), ++poSort,
                    item.id(), firstLine.packageId(), totalQty, firstLine.unitPrice(), firstLine.taxRate(),
                    Strings.trimToNull(firstLine.description())));
            poLinesByStockItem.put(stockItemId, poLine);
        }
        po.submit(context.subjectId());
        po.approve(context.subjectId(), "直接采购入库自动批准");
        appendEvent(context, "PURCHASE_ORDER", po.id(), po.orderNo(), "CREATED", null, "DRAFT", null, po.requestCode());
        appendEvent(context, "PURCHASE_ORDER", po.id(), po.orderNo(), "SUBMITTED", "DRAFT", "SUBMITTED", null, po.requestCode());
        appendEvent(context, "PURCHASE_ORDER", po.id(), po.orderNo(), "APPROVED", "SUBMITTED", "APPROVED", "直接入库免审通过", po.requestCode());
        orderLineRepository.flush();
        orderRepository.flush();
        return new AutoPurchaseOrderResult(po, poLinesByStockItem);
    }

    private AutoGoodsReceiptResult createAutoGoodsReceipt(ExecutionContext context, DirectGoodsReceiptCommand input,
                                                          StockSite site, Supplier supplier, PurchaseOrder po,
                                                          String requestCode,
                                                          Map<Long, PurchaseOrderLine> poLinesByStockItem) {
        String receiptNo = Strings.trimToNull(input.receiptNo());
        if (receiptNo == null) receiptNo = numbers.next("stock-goods-receipt", new BusinessNumberContext(context.tenantId(), site.organizationId(), null));
        Instant receivedAt = BusinessTime.resolveFactTime(
                input.receivedAt(), "GOODS_RECEIPT_TIME_IN_FUTURE", "收货时间");
        GoodsReceipt receipt = receiptRepository.save(new GoodsReceipt(context.tenantId(), site.organizationId(), site.id(),
                po.id(), supplier.id(), receiptNo, requestCode, Strings.trimToNull(input.deliveryNoteNo()), receivedAt,
                Strings.trimToNull(input.description()), context.subjectId()));

        List<GoodsReceiptLine> receiptLines = new ArrayList<>();
        int grSort = 0;
        for (DirectReceiptLineCommand line : input.lines()) {
            PurchaseOrderLine poLine = poLinesByStockItem.get(line.stockItemId());
            StockBin bin = binResolver.receive(context, site.id(), line.destinationBinId());
            if (!bin.active() || !bin.receiveAllowed()) {
                throw conflict("STOCK_BIN_NOT_RECEIVABLE", "目标货位未开放收货");
            }
            String lotNo = required(line.lotNo(), "GOODS_RECEIPT_LOT_REQUIRED", "到货批号不能为空");
            if (line.expiryDate() != null && line.productionDate() != null
                    && line.expiryDate().isBefore(line.productionDate())) {
                throw badRequest("GOODS_RECEIPT_DATE_INVALID", "有效期不能早于生产日期");
            }
            GoodsReceiptLine grLine = receiptLineRepository.save(new GoodsReceiptLine(context.tenantId(), receipt.id(), poLine.id(),
                    ++grSort, line.stockItemId(), line.packageId(), bin.id(), lotNo,
                    line.productionDate(), line.expiryDate(), line.quantity(), line.unitPrice()));
            receiptLines.add(grLine);
        }
        appendEvent(context, "GOODS_RECEIPT", receipt.id(), receipt.receiptNo(), "RECEIVED", null,
                receipt.status().name(), null, receipt.requestCode());
        receiptLineRepository.flush();
        receiptRepository.flush();
        return new AutoGoodsReceiptResult(receipt, receiptLines);
    }

    private void autoInspectAllAccepted(ExecutionContext context, GoodsReceipt receipt,
                                        List<GoodsReceiptLine> receiptLines) {
        receipt.beginInspection(context.subjectId());
        for (GoodsReceiptLine grLine : receiptLines) {
            grLine.inspect(grLine.deliveredQuantity(), BigDecimal.ZERO, null);
        }
        receipt.completeInspection(true, false, context.subjectId());
        appendEvent(context, "GOODS_RECEIPT", receipt.id(), receipt.receiptNo(), "INSPECTED", "RECEIVED",
                receipt.status().name(), "直接入库质量验收合格", receipt.requestCode());
        receiptLineRepository.flush();
        receiptRepository.flush();
    }

    private record AutoPurchaseOrderResult(PurchaseOrder order, Map<Long, PurchaseOrderLine> linesByStockItem) {}

    private record AutoGoodsReceiptResult(GoodsReceipt receipt, List<GoodsReceiptLine> lines) {}

    @Transactional(readOnly = true)
    public List<DocumentEventView> documentEvents(String documentType, Long documentId) {
        ExecutionContext context = requireWorkContext(); String type = required(documentType,
                "DOCUMENT_TYPE_REQUIRED", "单据类型不能为空").toUpperCase();
        return eventRepository.findByTenantIdAndDocumentTypeAndDocumentIdOrderByOccurredAt(
                context.tenantId(), type, documentId).stream().map(this::eventView).toList();
    }

    private Map<Long, BigDecimal> outstandingReceiptQuantities(ExecutionContext context, Long orderId) {
        Map<Long, BigDecimal> result = new HashMap<>();
        for (GoodsReceipt receipt : receiptRepository.findByTenantIdAndPurchaseOrderIdOrderByCreatedAt(
                context.tenantId(), orderId)) {
            if (!OPEN_RECEIPT_STATUSES.contains(receipt.status())) continue;
            for (GoodsReceiptLine line : receiptLineRepository.findByTenantIdAndGoodsReceiptIdOrderBySortOrder(
                    context.tenantId(), receipt.id())) {
                result.merge(line.purchaseOrderLineId(), line.deliveredQuantity(), BigDecimal::add);
            }
        }
        return result;
    }

    private void appendEvent(ExecutionContext context, String documentType, Long documentId, String documentNo,
                             String eventType, String fromStatus, String toStatus, String reason, String correlationId) {
        eventRepository.save(new InventoryDocumentEvent(context.tenantId(), context.organizationId(), documentType,
                documentId, documentNo, eventType, fromStatus, toStatus, context.subjectId(), reason, correlationId));
    }

    private PurchaseOrder lockOrder(ExecutionContext context, Long id) {
        PurchaseOrder value = orderRepository.lockByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("PURCHASE_ORDER_NOT_FOUND", "未找到采购单"));
        requireSite(context, value.stockSiteId()); return value;
    }

    private GoodsReceipt lockReceipt(ExecutionContext context, Long id) {
        GoodsReceipt value = receiptRepository.lockByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("GOODS_RECEIPT_NOT_FOUND", "未找到到货验收单"));
        requireSite(context, value.stockSiteId()); return value;
    }

    private Supplier requireSupplier(ExecutionContext context, Long id) {
        Supplier value = supplierRepository.findByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("SUPPLIER_NOT_FOUND", "未找到供应商"));
        requireOrganizationAccess(context, value.organizationId()); return value;
    }

    private StockSite requireSite(ExecutionContext context, Long id) {
        StockSite value = siteRepository.findByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("STOCK_SITE_NOT_FOUND", "未找到库存站点"));
        requireOrganizationAccess(context, value.organizationId());
        if (value.departmentId() != null && !value.departmentId().equals(context.departmentId())) {
            throw badRequest("PHARMACY_SITE_CONTEXT_MISMATCH", "当前工作科室与库存站点所属科室不一致");
        }
        if (!value.effective(BusinessTime.today())) throw conflict("STOCK_SITE_NOT_EFFECTIVE", "库存站点当前未启用");
        return value;
    }

    private StockItem requireStockItem(ExecutionContext context, Long id, Long siteId) {
        StockItem value = stockItemRepository.findByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("STOCK_ITEM_NOT_FOUND", "未找到库房经营项目"));
        if (!siteId.equals(value.stockSiteId())) throw badRequest("STOCK_ITEM_SITE_MISMATCH", "经营项目不属于当前库房");
        if (!"ACTIVE".equals(value.status())) throw conflict("STOCK_ITEM_NOT_ACTIVE", "库房经营项目未启用");
        return value;
    }



    /** 列表装配时一次批量装载采购明细，按每批 500 个单号分片以规避 Oracle IN 上限。 */
    private Map<Long, List<PurchaseOrderLine>> orderLines(Long tenantId, List<Long> orderIds) {
        Map<Long, List<PurchaseOrderLine>> result = new HashMap<>();
        for (int from = 0; from < orderIds.size(); from += 500) {
            for (PurchaseOrderLine line : orderLineRepository
                    .findByTenantIdAndPurchaseOrderIdInOrderByPurchaseOrderIdAscSortOrderAsc(
                            tenantId, orderIds.subList(from, Math.min(from + 500, orderIds.size())))) {
                result.computeIfAbsent(line.purchaseOrderId(), key -> new ArrayList<>()).add(line);
            }
        }
        return result;
    }

    /** 列表装配时一次批量装载入库明细，按每批 500 个单号分片以规避 Oracle IN 上限。 */
    private Map<Long, List<GoodsReceiptLine>> receiptLines(Long tenantId, List<Long> receiptIds) {
        Map<Long, List<GoodsReceiptLine>> result = new HashMap<>();
        for (int from = 0; from < receiptIds.size(); from += 500) {
            for (GoodsReceiptLine line : receiptLineRepository
                    .findByTenantIdAndGoodsReceiptIdInOrderByGoodsReceiptIdAscSortOrderAsc(
                            tenantId, receiptIds.subList(from, Math.min(from + 500, receiptIds.size())))) {
                result.computeIfAbsent(line.goodsReceiptId(), key -> new ArrayList<>()).add(line);
            }
        }
        return result;
    }

    private PurchaseOrderView orderView(ExecutionContext context, PurchaseOrder value) {
        return orderView(value, orderLineRepository
                .findByTenantIdAndPurchaseOrderIdOrderBySortOrder(context.tenantId(), value.id()));
    }

    private PurchaseOrderView orderView(PurchaseOrder value, List<PurchaseOrderLine> orderLines) {
        List<PurchaseOrderLineView> lines = orderLines.stream().map(this::orderLineView).toList();
        return new PurchaseOrderView(value.id(), value.revision(), value.organizationId(), value.stockSiteId(),
                value.supplierId(), value.orderNo(), value.requestCode(), value.status().name(), value.orderDate(),
                value.expectedDate(), value.submittedAt(), value.submittedBy(), value.approvedAt(), value.approvedBy(),
                value.approvalReason(), value.description(), value.createdAt(), value.createdBy(), value.updatedAt(),
                value.updatedBy(), lines);
    }

    private PurchaseOrderLineView orderLineView(PurchaseOrderLine value) {
        return new PurchaseOrderLineView(value.id(), value.revision(), value.sortOrder(), value.stockItemId(),
                value.packageId(), value.orderedQuantity(), value.receivedQuantity(), value.remainingQuantity(),
                value.unitPrice(), value.taxRate(), value.lineStatus(), value.description());
    }

    private GoodsReceiptView receiptView(ExecutionContext context, GoodsReceipt value) {
        return receiptView(value, receiptLineRepository
                .findByTenantIdAndGoodsReceiptIdOrderBySortOrder(context.tenantId(), value.id()));
    }

    private GoodsReceiptView receiptView(GoodsReceipt value, List<GoodsReceiptLine> receiptLines) {
        List<GoodsReceiptLineView> lines = receiptLines.stream().map(this::receiptLineView).toList();
        return new GoodsReceiptView(value.id(), value.revision(), value.organizationId(), value.stockSiteId(),
                value.purchaseOrderId(), value.supplierId(), value.receiptNo(), value.requestCode(),
                value.deliveryNoteNo(), value.status().name(), value.receivedAt(), value.receivedBy(), value.inspectedAt(),
                value.inspectedBy(), value.postedAt(), value.postedBy(), value.description(), value.createdAt(),
                value.createdBy(), value.updatedAt(), value.updatedBy(), lines);
    }

    private GoodsReceiptLineView receiptLineView(GoodsReceiptLine value) {
        return new GoodsReceiptLineView(value.id(), value.revision(), value.purchaseOrderLineId(), value.sortOrder(),
                value.stockItemId(), value.packageId(), value.destinationBinId(), value.lotNo(), value.productionDate(),
                value.expiryDate(), value.deliveredQuantity(), value.acceptedQuantity(), value.rejectedQuantity(),
                value.unitCost(), value.qualityStatus(), value.rejectionReason(), value.stockLotId(),
                value.inventoryTransactionId());
    }

    private SupplierView supplierView(Supplier value) {
        return new SupplierView(value.id(), value.revision(), value.organizationId(), value.code(), value.name(),
                value.unifiedCreditCode(), value.licenseNo(), value.licenseValidTo(), value.contactName(),
                value.contactPhone(), value.status(), value.validFrom(), value.validTo());
    }

    private SupplierSupplyItemView supplyItemView(SupplierSupplyItem value) {
        return new SupplierSupplyItemView(value.id(), value.revision(), value.supplierId(), value.catalogItemId(),
                value.packageId(), value.agreementPrice(), value.taxRate(), value.purchaseEnabled(),
                value.validFrom(), value.validTo());
    }

    private DocumentEventView eventView(InventoryDocumentEvent value) {
        return new DocumentEventView(value.id(), value.documentType(), value.documentId(), value.documentNo(),
                value.eventType(), value.fromStatus(), value.toStatus(), value.reason(), value.correlationId(),
                value.occurredAt(), value.occurredBy());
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
    private void transition(Runnable action) {
        try { action.run(); } catch (IllegalStateException exception) {
            throw conflict("INVENTORY_DOCUMENT_STATE_INVALID", exception.getMessage());
        }
    }
    private void positive(BigDecimal value, String code, String message) {
        if (value == null || value.signum() <= 0) throw badRequest(code, message);
    }
    private void validateMoney(BigDecimal value, String code, String message) {
        if (value == null || value.signum() < 0) throw badRequest(code, message);
        if (value.stripTrailingZeros().scale() > 6) {
            throw badRequest("PROCUREMENT_PRICE_PRECISION_INVALID", "采购或到货单价最多保留六位小数");
        }
    }
    private void validateTax(BigDecimal value) {
        if (value != null && (value.signum() < 0 || value.compareTo(BigDecimal.ONE) > 0)) {
            throw badRequest("PURCHASE_TAX_INVALID", "税率必须在0到1之间");
        }
    }
    private void validateSupplierStatus(String status) {
        if (!Set.of("ACTIVE", "SUSPENDED", "RETIRED").contains(status)) {
            throw badRequest("SUPPLIER_STATUS_INVALID", "供应商状态不正确");
        }
    }
    private void requireRevision(long current, long expected) {
        if (current != expected) throw conflict("SUPPLIER_REVISION_STALE", "供应商已被其他用户修改，请刷新后重试");
    }
    private boolean matches(String query, String... values) {
        String normalized = Strings.trimToNull(query); if (normalized == null) return true;
        normalized = normalized.toLowerCase(java.util.Locale.ROOT);
        for (String value : values) if (value != null && value.toLowerCase(java.util.Locale.ROOT).contains(normalized)) return true;
        return false;
    }

    private String required(String value, String code, String message) {
        String result = Strings.trimToNull(value); if (result == null) throw badRequest(code, message); return result;
    }

    public record CreateSupplierCommand(Long organizationId, String code, String name, String unifiedCreditCode,
                                        String licenseNo, LocalDate licenseValidTo, String contactName,
                                        String contactPhone, LocalDate validFrom, LocalDate validTo) {}
    public record UpdateSupplierCommand(String code, String name, String unifiedCreditCode, String licenseNo,
                                        LocalDate licenseValidTo, String contactName, String contactPhone,
                                        LocalDate validFrom, LocalDate validTo, String status) {}
    public record CreateSupplyItemCommand(Long catalogItemId, Long packageId, BigDecimal agreementPrice,
                                          BigDecimal taxRate, LocalDate validFrom, LocalDate validTo) {}
    public record PurchaseLineCommand(Long stockItemId, Long packageId, BigDecimal orderedQuantity,
                                      BigDecimal unitPrice, BigDecimal taxRate, String description) {}
    public record CreatePurchaseOrderCommand(Long stockSiteId, Long supplierId, String orderNo, String requestCode,
                                             LocalDate orderDate, LocalDate expectedDate, String description,
                                             List<PurchaseLineCommand> lines) {}
    public record DecisionCommand(String reason) {}
    public record GoodsReceiptLineCommand(Long purchaseOrderLineId, Long destinationBinId, String lotNo,
                                          LocalDate productionDate, LocalDate expiryDate,
                                          BigDecimal deliveredQuantity, BigDecimal unitCost) {}
    public record CreateGoodsReceiptCommand(Long purchaseOrderId, String receiptNo, String requestCode,
                                            String deliveryNoteNo, Instant receivedAt, String description,
                                            List<GoodsReceiptLineCommand> lines) {}
    public record InspectLineCommand(Long goodsReceiptLineId, BigDecimal acceptedQuantity,
                                     BigDecimal rejectedQuantity, String rejectionReason) {}
    public record InspectGoodsReceiptCommand(String description, List<InspectLineCommand> lines) {}
    public record DirectReceiptLineCommand(Long stockItemId, Long packageId, Long destinationBinId, String lotNo,
                                           LocalDate productionDate, LocalDate expiryDate,
                                           BigDecimal quantity, BigDecimal unitPrice, BigDecimal taxRate,
                                           String description) {}
    public record DirectGoodsReceiptCommand(Long stockSiteId, Long supplierId, String orderNo, String receiptNo,
                                            String requestCode, String deliveryNoteNo, Instant receivedAt,
                                            String description, List<DirectReceiptLineCommand> lines) {}
}
