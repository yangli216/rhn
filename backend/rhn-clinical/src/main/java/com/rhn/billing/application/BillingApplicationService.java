package com.rhn.billing.application;

import com.rhn.platform.numbering.api.BusinessNumberGenerator;
import com.rhn.platform.numbering.api.BusinessNumberContext;
import com.rhn.billing.api.BillingViews.AccountStatementView;
import com.rhn.billing.api.BillingViews.ChargeItemView;
import com.rhn.billing.api.BillingViews.ChargeSynchronizationView;
import com.rhn.billing.api.BillingViews.BillingWorkItemView;
import com.rhn.billing.api.BillingWorkItemPageView;
import com.rhn.billing.api.BillingViews.DailyReconciliationView;
import com.rhn.billing.api.BillingViews.InvoiceLineView;
import com.rhn.billing.api.BillingViews.InvoiceView;
import com.rhn.billing.api.BillingViews.LedgerEntryView;
import com.rhn.billing.api.BillingViews.PaymentView;
import com.rhn.billing.api.BillingViews.ReconciliationLineView;
import com.rhn.billing.domain.ChargeCategory;
import com.rhn.billing.domain.ChargeItem;
import com.rhn.billing.domain.ChargeItemComponent;
import com.rhn.billing.domain.Invoice;
import com.rhn.billing.domain.InvoiceCategorySummary;
import com.rhn.billing.domain.InvoiceLine;
import com.rhn.billing.domain.LedgerEntry;
import com.rhn.billing.domain.PatientAccount;
import com.rhn.billing.domain.Payment;
import com.rhn.billing.domain.Settlement;
import com.rhn.billing.infrastructure.ChargeItemComponentRepository;
import com.rhn.billing.infrastructure.ChargeItemRepository;
import com.rhn.billing.infrastructure.ChargeItemRepository.ChargeBillingRow;
import com.rhn.billing.infrastructure.InvoiceCategorySummaryRepository;
import com.rhn.billing.infrastructure.InvoiceLineRepository;
import com.rhn.billing.infrastructure.InvoiceRepository;
import com.rhn.billing.infrastructure.LedgerEntryRepository;
import com.rhn.billing.infrastructure.PatientAccountRepository;
import com.rhn.billing.infrastructure.PaymentRepository;
import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.healthcore.api.ResidentDirectory.ResidentSnapshot;
import com.rhn.outpatient.api.EncounterDirectory;
import com.rhn.outpatient.api.EncounterDirectory.EncounterSnapshot;
import com.rhn.outpatient.api.MedicationRequestDirectory;
import com.rhn.outpatient.api.MedicationRequestDirectory.MedicationRequestSnapshot;
import com.rhn.pharmacy.api.DispenseBillingDirectory;
import com.rhn.pharmacy.api.DispenseBillingDirectory.DispenseBillingFact;
import com.rhn.platform.eventing.api.DomainEventPublisher;
import com.rhn.platform.dictionary.api.DictionaryAttributeDirectory;
import com.rhn.platform.masterdata.api.CatalogLifecycleDirectory;
import com.rhn.platform.masterdata.api.CatalogLifecycleDirectory.CatalogOperationalSnapshot;
import com.rhn.platform.masterdata.api.UnitDefinitionDirectory;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.api.BusinessException;
import com.rhn.shared.text.Strings;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.LinkedHashMap;
import java.util.Objects;
import java.util.Set;
import java.util.Locale;
import java.util.stream.Collectors;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class BillingApplicationService {
    private static final ZoneId BUSINESS_ZONE = ZoneId.of("Asia/Shanghai");
    /** 收费工作台只回看最近一段发药事实用于未形成账户的待收费项，避免全机构历史扫描。 */
    private static final int WORKLIST_PENDING_LOOKBACK_DAYS = 7;
    /** 已结算就诊关键字反查居民/就诊的命中上限，超出要求补充关键字。 */
    private static final int SETTLED_KEYWORD_LIMIT = 1000;
    /** Oracle IN 列表上限 1000，批量装载按 500 分片。 */
    private static final int IN_CHUNK = 500;
    private final BusinessNumberGenerator numbers;
    private final PatientAccountRepository accountRepository;
    private final ChargeItemRepository chargeRepository;
    private final ChargeItemComponentRepository componentRepository;
    private final InvoiceRepository invoiceRepository;
    private final InvoiceLineRepository invoiceLineRepository;
    private final InvoiceCategorySummaryRepository categoryRepository;
    private final PaymentRepository paymentRepository;
    private final LedgerEntryRepository ledgerRepository;
    private final DispenseBillingDirectory dispenseDirectory;
    private final EncounterDirectory encounterDirectory;
    private final ResidentDirectory residentDirectory;
    private final MedicationRequestDirectory medicationRequestDirectory;
    private final CatalogLifecycleDirectory catalogDirectory;
    private final DomainEventPublisher eventPublisher;
    private final DictionaryAttributeDirectory dictionaryAttributeDirectory;
    private final ExecutionContextProvider contextProvider;
    private final SettlementApplicationService settlements;
    private final ChargeCategoryResolver categoryResolver;
    private final PaymentRoundingPolicy roundingPolicy;
    private final MedicationReturnChargeService medicationReturns;
    private final UnitDefinitionDirectory unitDirectory;
    private final BillingOrderOriginResolver orderOrigins;
    private final BillingCodes codes;
    private final BillingPolicyParameters policyParameters;

    @Autowired
    public BillingApplicationService(
            PatientAccountRepository accountRepository, ChargeItemRepository chargeRepository,
            ChargeItemComponentRepository componentRepository, InvoiceRepository invoiceRepository,
            InvoiceLineRepository invoiceLineRepository, InvoiceCategorySummaryRepository categoryRepository,
            PaymentRepository paymentRepository, LedgerEntryRepository ledgerRepository,
            DispenseBillingDirectory dispenseDirectory,
            EncounterDirectory encounterDirectory, ResidentDirectory residentDirectory,
            MedicationRequestDirectory medicationRequestDirectory,
            CatalogLifecycleDirectory catalogDirectory, DomainEventPublisher eventPublisher,
            DictionaryAttributeDirectory dictionaryAttributeDirectory,
            ExecutionContextProvider contextProvider,
            SettlementApplicationService settlements,
            ChargeCategoryResolver categoryResolver, PaymentRoundingPolicy roundingPolicy,
            MedicationReturnChargeService medicationReturns, UnitDefinitionDirectory unitDirectory,
            BillingOrderOriginResolver orderOrigins, BusinessNumberGenerator numbers, BillingCodes codes,
            BillingPolicyParameters policyParameters) {
        this.numbers = numbers; this.codes = codes; this.policyParameters = policyParameters;
        this.accountRepository = accountRepository; this.chargeRepository = chargeRepository;
        this.componentRepository = componentRepository; this.invoiceRepository = invoiceRepository;
        this.invoiceLineRepository = invoiceLineRepository; this.categoryRepository = categoryRepository;
        this.paymentRepository = paymentRepository; this.ledgerRepository = ledgerRepository;
        this.dispenseDirectory = dispenseDirectory;
        this.encounterDirectory = encounterDirectory; this.residentDirectory = residentDirectory;
        this.medicationRequestDirectory = medicationRequestDirectory;
        this.catalogDirectory = catalogDirectory; this.eventPublisher = eventPublisher;
        this.dictionaryAttributeDirectory = dictionaryAttributeDirectory;
        this.contextProvider = contextProvider;
        this.settlements = settlements;
        this.categoryResolver = categoryResolver != null ? categoryResolver : new ChargeCategoryResolver(null);
        this.roundingPolicy = roundingPolicy;
        this.medicationReturns = medicationReturns;
        this.unitDirectory = unitDirectory;
        this.orderOrigins = orderOrigins;
    }

    @Transactional
    public ChargeSynchronizationView synchronizeMedicationCharges(Long encounterId, SynchronizeCommand input) {
        ExecutionContext context = requireWorkContext(); String requestCode = required(input.requestCode(),
                "BILLING_SYNCHRONIZE_REQUEST_CODE_REQUIRED", "计费同步请求编码不能为空");
        EncounterSnapshot encounter = requireEncounter(context, encounterId);
        List<DispenseBillingFact> events = dispenseDirectory.findByEncounter(context.tenantId(), encounterId);
        if (events.isEmpty()) throw conflict("BILLING_NO_DISPENSE_FACT", "当前就诊尚无可计费的实际发退药事实");

        PatientAccount account = null; String currency = null; int created = 0; int existing = 0;
        // 循环前批量预载已有收费事项与药品请求快照，避免逐条回查；本轮新建的收费事项写回 Map 保持幂等语义。
        Set<Long> dispenseIds = new HashSet<>();
        Set<Long> requestIds = new HashSet<>();
        for (DispenseBillingFact event : events) {
            if (!"MEDICATION_RETURN".equals(sourceType(event))) dispenseIds.add(event.id());
            if (event.requestId() != null) requestIds.add(event.requestId());
        }
        Map<String, ChargeItem> chargeBySource = new HashMap<>();
        loadSourceCharges(context.tenantId(), "MEDICATION_DISPENSE", dispenseIds, chargeBySource);
        Map<Long, ChargeItem> chargeByRequest = new HashMap<>();
        for (ChargeItem charge : findBySourceIds(context.tenantId(), "MEDICATION_REQUEST", requestIds)) {
            chargeByRequest.putIfAbsent(charge.sourceId(), charge);
        }
        Map<Long, MedicationRequestSnapshot> requestSnapshots = requestIds.isEmpty() ? Map.of()
                : medicationRequestDirectory.pharmacySnapshots(requestIds);
        for (DispenseBillingFact event : events) {
            String sourceType = sourceType(event);
            if ("MEDICATION_RETURN".equals(sourceType)) {
                var posting = medicationReturns.post(context.tenantId(), event.id());
                if (posting.charge() != null) {
                    account = requireAccount(context, posting.charge().patientAccountId());
                    currency = requireSameCurrency(currency, posting.charge().currencyCode());
                    if (posting.created()) created++; else existing++;
                }
                continue;
            }
            ChargeItem current = chargeBySource.get(sourceType + ":" + event.id());
            if (current == null && "MEDICATION_DISPENSE".equals(sourceType) && event.requestId() != null) {
                current = chargeByRequest.get(event.requestId());
            }
            if (current != null) {
                existing++; account = requireAccount(context, current.patientAccountId());
                currency = requireSameCurrency(currency, current.currencyCode()); continue;
            }
            ChargePricing pricing = pricing(context, event, requestSnapshots);
            currency = requireSameCurrency(currency, pricing.currencyCode());
            if (account == null) account = findOrCreateAccount(context, encounter, currency);
            if (!account.currencyCode().equals(currency)) throw conflict(
                    "BILLING_ENCOUNTER_MULTI_CURRENCY_UNSUPPORTED", "本轮门诊结算不允许同一就诊混用多个币种");

            BigDecimal quantity = event.operationQuantity();
            BigDecimal amount = pricing.amount();
            BigDecimal unitPrice = pricing.unitPrice();
            String accountingCategory = resolveMedicationCategory(pricing.requestId(), requestSnapshots);
            ChargeItem charge = chargeRepository.save(new ChargeItem(context.tenantId(),
                    encounter.organizationId(), encounter.departmentId(), account.id(),
                    encounter.residentId(), encounter.id(), pricing.requestId(), pricing.catalogItemId(),
                    sourceType, event.id(), requestCode, quantity, event.operationUnitCode(), unitPrice, amount,
                    currency, pricing.priceId(), pricing.priceRevision(), pricing.priceType(),
                    pricing.itemCode(), pricing.itemName(),
                    event.occurredAt(), context.subjectId(), null,
                    accountingCategory));
            chargeBySource.put(sourceType + ":" + event.id(), charge);
            componentRepository.save(new ChargeItemComponent(context.tenantId(), charge.id(), charge.catalogItemId(),
                    charge.itemCodeSnapshot(), charge.itemNameSnapshot(), quantity, charge.unitCode(),
                    pricing.unitFactor(), unitPrice, amount));
            if (amount.signum() != 0) {
                ledgerRepository.save(new LedgerEntry(context.tenantId(), account.id(), "CHARGE", "DEBIT",
                        amount, currency, charge.id(), null, null, null, event.occurredAt(), context.subjectId()));
            }
            created++;
        }
        PatientAccount resultAccount = account;
        if (resultAccount == null) throw conflict("BILLING_ACCOUNT_NOT_CREATED", "未能形成患者费用账户");
        eventPublisher.publish(context.tenantId(), encounter.organizationId(), "BILLING_CHARGES_SYNCHRONIZED", 1,
                "PatientAccount", resultAccount.id(), resultAccount.revision(), encounter.residentId(), Instant.now(),
                Map.of("encounterId", encounter.id(), "createdCharges", created, "existingCharges", existing));
        return new ChargeSynchronizationView(created, existing, statement(context, resultAccount));
    }

    @Transactional(readOnly = true)
    public AccountStatementView encounterStatement(Long encounterId, String currencyCode) {
        ExecutionContext context = requireWorkContext(); EncounterSnapshot encounter = requireEncounter(context, encounterId);
        String currency = Strings.trimToNull(currencyCode) == null ? "CNY" : upper(currencyCode);
        PatientAccount account = accountRepository.findByTenantIdAndEncounterIdAndCurrencyCode(
                        context.tenantId(), encounter.id(), currency)
                .orElseThrow(() -> notFound("PATIENT_ACCOUNT_NOT_FOUND", "当前就诊尚未形成患者费用账户"));
        return statement(context, account);
    }

    @Transactional(readOnly = true)
    public List<BillingWorkItemView> worklist() {
        ExecutionContext context = requireWorkContext();
        Map<Long, PatientAccount> accountByEncounter = new LinkedHashMap<>();
        for (PatientAccount account : accountRepository
                .findTop200ByTenantIdAndOrganizationIdAndAccountTypeAndEncounterIdIsNotNullOrderByOpenedAtDesc(
                        context.tenantId(), context.organizationId(), "OUTPATIENT")) {
            accountByEncounter.putIfAbsent(account.encounterId(), account);
        }
        Map<Long, List<DispenseBillingFact>> eventsByEncounter = new LinkedHashMap<>();
        if (!accountByEncounter.isEmpty()) {
            groupEvents(eventsByEncounter, dispenseDirectory.findByEncounters(context.tenantId(),
                    context.organizationId(), accountByEncounter.keySet()));
        }
        // 尚未形成费用账户的发药事实只回看有限窗口，避免工作台全机构历史扫描。
        LocalDate today = LocalDate.now(BUSINESS_ZONE);
        for (DispenseBillingFact event : dispenseDirectory.findOccurredBetween(context.tenantId(),
                context.organizationId(),
                today.minusDays(WORKLIST_PENDING_LOOKBACK_DAYS).atStartOfDay(BUSINESS_ZONE).toInstant(),
                today.plusDays(1).atStartOfDay(BUSINESS_ZONE).toInstant())) {
            if (event.encounterId() == null || accountByEncounter.containsKey(event.encounterId())) continue;
            eventsByEncounter.computeIfAbsent(event.encounterId(), ignored -> new ArrayList<>()).add(event);
        }
        return buildWorkItems(context, eventsByEncounter, accountByEncounter, true).stream()
                .sorted(Comparator.comparing(BillingWorkItemView::latestOccurredAt).reversed())
                .limit(100).toList();
    }

    /**
     * 已结算就诊分页（数据库分页）：SQL 只表达 SETTLED 的必要条件（存在收费、无未开票收费、账本余额为 0）并按
     * openedAt desc, id desc 分页；当前页再装载发药事实，经 buildWorkItems 按 worklist 同一口径确认 SETTLED
     * （含依赖发药目录的“未匹配发药事件”）。totalElements/totalPages 为 SQL 候选口径：个别账户因发药事件
     * 未匹配等内存条件被页内排除时，该页返回行数可能少于 size，总数不再扣除这些账户（精确计数需全量装载发药事实，
     * 与分页初衷相悖）。encounterId 精确查询保持原逻辑。
     */
    @Transactional(readOnly = true)
    public BillingWorkItemPageView settledEncounters(LocalDate dateFrom, LocalDate dateTo, String query,
                                                     Long encounterId, int page, int size) {
        ExecutionContext context = requireWorkContext();
        int safePage = Math.max(0, page);
        int safeSize = Math.min(100, Math.max(1, size));
        if (encounterId != null) return settledByEncounter(context, encounterId, safePage, safeSize);
        LocalDate end = dateTo == null ? LocalDate.now(BUSINESS_ZONE) : dateTo;
        LocalDate start = dateFrom == null ? end.minusDays(6) : dateFrom;
        if (start.isAfter(end)) {
            throw badRequest("BILLING_DATE_RANGE_INVALID", "开始日期不能晚于结束日期");
        }
        if (end.isAfter(start.plusDays(92))) {
            throw badRequest("BILLING_DATE_RANGE_TOO_LONG", "单次最多查询 93 天已结算就诊");
        }
        Instant from = start.atStartOfDay(BUSINESS_ZONE).toInstant();
        Instant to = end.plusDays(1).atStartOfDay(BUSINESS_ZONE).toInstant();
        String keyword = Strings.trimToNull(query);
        List<Long> residentIds = List.of(-1L);
        List<Long> keywordEncounterIds = List.of(-1L);
        if (keyword != null) {
            List<Long> residents = residentDirectory.findResidentIdsByKeyword(keyword, SETTLED_KEYWORD_LIMIT + 1);
            List<Long> encounters = encounterDirectory.findEncounterIdsByNoKeyword(keyword, SETTLED_KEYWORD_LIMIT + 1);
            if (residents.size() > SETTLED_KEYWORD_LIMIT || encounters.size() > SETTLED_KEYWORD_LIMIT) {
                throw badRequest("BILLING_SETTLED_KEYWORD_TOO_BROAD", "关键字命中过多，请补充关键字");
            }
            if (!residents.isEmpty()) residentIds = residents;
            if (!encounters.isEmpty()) keywordEncounterIds = encounters;
        }
        Page<PatientAccount> candidates = accountRepository.findSettledCandidatePage(context.tenantId(),
                context.organizationId(), from, to, keyword != null, residentIds, keywordEncounterIds,
                PageRequest.of(safePage, safeSize));
        Map<Long, PatientAccount> accountByEncounter = new LinkedHashMap<>();
        for (PatientAccount account : candidates.getContent()) accountByEncounter.putIfAbsent(account.encounterId(), account);
        List<BillingWorkItemView> items = settledItems(context, accountByEncounter);
        return new BillingWorkItemPageView(items, safePage, safeSize, candidates.getTotalElements(),
                candidates.getTotalPages(), candidates.isFirst(), candidates.isLast());
    }

    private BillingWorkItemPageView settledByEncounter(ExecutionContext context, Long encounterId,
                                                       int safePage, int safeSize) {
        Map<Long, PatientAccount> accountByEncounter = new LinkedHashMap<>();
        accountRepository.findByTenantIdAndEncounterIdIn(context.tenantId(), List.of(encounterId))
                .stream().filter(value -> Objects.equals(value.organizationId(), context.organizationId()))
                .sorted(Comparator.comparing(PatientAccount::openedAt).reversed())
                .forEach(value -> {
                    if ("OUTPATIENT".equals(value.accountType())) accountByEncounter.putIfAbsent(value.encounterId(), value);
                });
        List<BillingWorkItemView> filtered = settledItems(context, accountByEncounter);
        long totalElements = filtered.size();
        int totalPages = (int) Math.ceil((double) totalElements / safeSize);
        int fromIndex = (int) Math.min(totalElements, (long) safePage * safeSize);
        int toIndex = (int) Math.min(totalElements, (long) fromIndex + safeSize);
        return new BillingWorkItemPageView(filtered.subList(fromIndex, toIndex), safePage, safeSize,
                totalElements, totalPages, safePage == 0, safePage + 1 >= totalPages);
    }

    /** 对给定账户按 worklist 同一口径（buildWorkItems）判定，保留 SETTLED，并保持账户入参顺序。 */
    private List<BillingWorkItemView> settledItems(ExecutionContext context,
                                                   Map<Long, PatientAccount> accountByEncounter) {
        if (accountByEncounter.isEmpty()) return List.of();
        Map<Long, List<DispenseBillingFact>> eventsByEncounter = new LinkedHashMap<>();
        groupEvents(eventsByEncounter, dispenseDirectory.findByEncounters(context.tenantId(),
                context.organizationId(), accountByEncounter.keySet()));
        Map<Long, BillingWorkItemView> byEncounter = new HashMap<>();
        for (BillingWorkItemView item : buildWorkItems(context, eventsByEncounter, accountByEncounter, false)) {
            if ("SETTLED".equals(item.status())) byEncounter.put(item.encounterId(), item);
        }
        return accountByEncounter.keySet().stream().map(byEncounter::get).filter(Objects::nonNull).toList();
    }

    private static void groupEvents(Map<Long, List<DispenseBillingFact>> target, List<DispenseBillingFact> events) {
        for (DispenseBillingFact event : events) {
            if (event.encounterId() == null) continue;
            target.computeIfAbsent(event.encounterId(), ignored -> new ArrayList<>()).add(event);
        }
    }

    /**
     * 按就诊组装收费工作项并判定状态（worklist 与已结算分页共用，保证口径一致）。
     * includeChargePending 为 true 时包含只有发药事件、尚无账户的 PENDING_CHARGE 项。
     */
    private List<BillingWorkItemView> buildWorkItems(ExecutionContext context,
                                                     Map<Long, List<DispenseBillingFact>> eventsByEncounter,
                                                     Map<Long, PatientAccount> accountByEncounter,
                                                     boolean includeChargePending) {
        List<Long> accountIds = accountByEncounter.values().stream().map(PatientAccount::id).toList();
        Map<Long, List<ChargeBillingRow>> chargesByAccount = new LinkedHashMap<>();
        Set<Long> uninvoicedChargeIds = new HashSet<>();
        Map<Long, BigDecimal> balances = new LinkedHashMap<>();
        if (!accountIds.isEmpty()) {
            for (ChargeBillingRow charge : chargeRepository.findBillingRows(context.tenantId(), accountIds)) {
                chargesByAccount.computeIfAbsent(charge.getPatientAccountId(), ignored -> new ArrayList<>()).add(charge);
            }
            uninvoicedChargeIds.addAll(chargeRepository.findUninvoicedIds(context.tenantId(), accountIds));
            ledgerRepository.balances(context.tenantId(), accountIds).forEach(value ->
                    balances.put(value.getAccountId(), money(value.getBalance())));
        }

        Set<Long> encounterIds = new HashSet<>(eventsByEncounter.keySet());
        encounterIds.addAll(accountByEncounter.keySet());
        Map<Long, EncounterSnapshot> accessibleEncounters = new LinkedHashMap<>();
        for (EncounterSnapshot encounter : encounterDirectory.findOrganizationAccessible(encounterIds)) {
            accessibleEncounters.put(encounter.id(), encounter);
        }
        Map<Long, ResidentSnapshot> residents = residentDirectory.requireSnapshots(context.tenantId(),
                accessibleEncounters.values().stream().map(EncounterSnapshot::residentId).distinct().toList());
        List<BillingWorkItemView> result = new ArrayList<>();
        for (Long encounterId : encounterIds) {
            EncounterSnapshot encounter = accessibleEncounters.get(encounterId);
            if (encounter == null) continue;
            ResidentSnapshot resident = residents.get(encounter.residentId());
            if (resident == null) resident = residentDirectory.requireSnapshot(context.tenantId(), encounter.residentId());
            List<DispenseBillingFact> events = eventsByEncounter.getOrDefault(encounterId, List.of());
            PatientAccount account = accountByEncounter.get(encounterId);
            List<ChargeBillingRow> charges = account == null ? List.of()
                    : chargesByAccount.getOrDefault(account.id(), List.of());
            int unmatchedEvents = (int) events.stream().filter(event -> !hasCharge(event, charges)).count();
            if (account == null) {
                if (!includeChargePending) continue;
                DispenseBillingFact latest = events.stream().max(Comparator.comparing(DispenseBillingFact::occurredAt))
                        .orElse(null);
                if (latest != null) result.add(new BillingWorkItemView(encounterId, resident.id(),
                        resident.fullName(), resident.healthRecordNo(), resident.gender(), resident.birthDate(),
                        encounter.encounterNo(), null, null, "PENDING_CHARGE", events.size(), 0,
                        latest.dispenseNo(), latest.occurredAt(), BigDecimal.ZERO.setScale(2),
                        BigDecimal.ZERO.setScale(2), encounter.departmentName(), encounter.registeredAt()));
                continue;
            }
            if (charges.isEmpty() && events.isEmpty()) continue;
            BigDecimal balance = balances.getOrDefault(account.id(), BigDecimal.ZERO.setScale(2));
            boolean hasUninvoiced = charges.stream().anyMatch(value -> uninvoicedChargeIds.contains(value.getId()));
            String status;
            if (unmatchedEvents > 0) status = "PENDING_CHARGE";
            else if (hasUninvoiced) status = "PENDING_INVOICE";
            else if (balance.signum() > 0) status = "PENDING_PAYMENT";
            else if (balance.signum() < 0) status = "PENDING_REFUND";
            else status = "SETTLED";
            SourceMoment latest = latestSource(events, charges, account.openedAt());
            BigDecimal chargeAmount = money(charges.stream().map(ChargeBillingRow::getTotalAmount)
                    .reduce(BigDecimal.ZERO, BigDecimal::add));
            result.add(new BillingWorkItemView(encounterId, resident.id(), resident.fullName(),
                    resident.healthRecordNo(), resident.gender(), resident.birthDate(), encounter.encounterNo(),
                    account.id(), account.currencyCode(), status, charges.size() + unmatchedEvents, charges.size(),
                    latest.sourceNo(), latest.occurredAt(), chargeAmount, balance,
                    encounter.departmentName(), encounter.registeredAt()));
        }
        return result;
    }


    private boolean hasCharge(DispenseBillingFact event, List<ChargeBillingRow> charges) {
        String directType = sourceType(event);
        return charges.stream().anyMatch(charge -> directType.equals(charge.getSourceType())
                && Objects.equals(event.id(), charge.getSourceId()))
                || (!"RETURN".equals(event.dispenseType()) && event.requestId() != null
                && charges.stream().anyMatch(charge -> "MEDICATION_REQUEST".equals(charge.getSourceType())
                && Objects.equals(event.requestId(), charge.getSourceId())));
    }

    private SourceMoment latestSource(List<DispenseBillingFact> events, List<ChargeBillingRow> charges,
                                      Instant fallback) {
        DispenseBillingFact event = events.stream().max(Comparator.comparing(DispenseBillingFact::occurredAt))
                .orElse(null);
        ChargeBillingRow charge = charges.stream().max(Comparator.comparing(ChargeBillingRow::getOccurredAt))
                .orElse(null);
        if (event != null && (charge == null || !event.occurredAt().isBefore(charge.getOccurredAt()))) {
            return new SourceMoment(event.dispenseNo(), event.occurredAt());
        }
        return charge == null ? new SourceMoment("ACCOUNT", fallback)
                : new SourceMoment(charge.getRequestCode(), charge.getOccurredAt());
    }

    private record SourceMoment(String sourceNo, Instant occurredAt) {}

    @Transactional
    public InvoiceView issueInvoice(Long accountId, IssueInvoiceCommand input) {
        ExecutionContext context = requireWorkContext(); String invoiceNo = required(input.invoiceNo(),
                "INVOICE_NO_REQUIRED", "结算凭证编码不能为空");
        Invoice existing = invoiceRepository.findByTenantIdAndCommandCode(context.tenantId(), invoiceNo).orElse(null);
        if (existing != null) return verifyInvoice(context, existing, accountId);
        PatientAccount account = lockAccount(context, accountId);
        existing = invoiceRepository.findByTenantIdAndCommandCode(context.tenantId(), invoiceNo).orElse(null);
        if (existing != null) return verifyInvoice(context, existing, accountId);
        List<ChargeItem> charges = chargeRepository.findUninvoiced(context.tenantId(), account.id());
        if (charges.isEmpty()) throw conflict("INVOICE_NO_UNINVOICED_CHARGES", "当前费用账户没有待结算收费事项");
        if (input.chargeItemIds() != null && !input.chargeItemIds().isEmpty()) {
            Set<Long> selectedIds = new HashSet<>(input.chargeItemIds());
            List<ChargeItem> uninvoiced = charges;
            charges = charges.stream().filter(value -> selectedIds.contains(value.id())).toList();
            if (charges.isEmpty()) {
                throw conflict("INVOICE_NO_SELECTED_CHARGES", "所选收费事项已结算或不存在");
            }
            OrderChargeLines.requireWholeOrders(charges, uninvoiced, ChargeItem::sourceType, ChargeItem::sourceId,
                    "INVOICE_ORDER_LINES_INCOMPLETE", "同一检查申请的收费明细须一并结算");
        }
        if (charges.stream().anyMatch(value -> !account.currencyCode().equals(value.currencyCode()))) {
            throw conflict("INVOICE_CURRENCY_MISMATCH", "结算凭证内收费事项币种不一致");
        }
        BigDecimal total = money(charges.stream().map(ChargeItem::totalAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add));
        Instant issuedAt = input.issuedAt() == null ? Instant.now() : input.issuedAt();
        String displayNumber =  numbers.next("invoice", new BusinessNumberContext(context.tenantId(), account.organizationId(), account.departmentId()));
        Invoice invoice = invoiceRepository.save(new Invoice(context.tenantId(),
                account.organizationId(), account.departmentId(), account.id(), displayNumber,
                account.currencyCode(), total, issuedAt, context.subjectId(), invoiceNo));
        int lineNo = 1; List<InvoiceLine> invoiceLines = new ArrayList<>();
        for (ChargeItem charge : charges) invoiceLines.add(invoiceLineRepository.save(new InvoiceLine(
                context.tenantId(), invoice.id(), charge.id(), lineNo++, charge.totalAmount())));
        Map<ChargeCategory, BigDecimal> categoryAmounts = new LinkedHashMap<>();
        for (ChargeItem charge : charges) categoryAmounts.merge(categoryResolver.resolve(context.tenantId(), charge),
                charge.totalAmount(), BigDecimal::add);
        categoryAmounts.forEach((category, amount) -> categoryRepository.save(new InvoiceCategorySummary(
                context.tenantId(), invoice.id(), category.code(), category.name(), money(amount))));
        var settlement = settlements.createFromInvoice(context, account, invoice, charges, invoiceLines,
                input.settlementScene(), input.terminalScene(), input.terminalCode(), input.settlementMode());
        if ("INPATIENT".equalsIgnoreCase(input.settlementScene())) {
            settlements.applyInpatientPrepayments(context, settlement,
                    paymentRepository.findByTenantIdAndPatientAccountIdOrderByPaidAtAscIdAsc(
                            context.tenantId(), account.id()));
        }
        eventPublisher.publish(context.tenantId(), account.organizationId(), "BILLING_INVOICE_ISSUED", 1,
                "Invoice", invoice.id(), 1L, account.residentId(), issuedAt,
                Map.of("accountId", account.id(), "invoiceNo", displayNumber, "netAmount", total));
        return invoiceView(context, invoice);
    }

    @Transactional
    public PaymentView collectPayment(Long invoiceId, PaymentCommand input) {
        ExecutionContext context = requireWorkContext(); String paymentNo = required(input.paymentNo(),
                "PAYMENT_NO_REQUIRED", "支付编码不能为空");
        Payment existing = paymentRepository.findByTenantIdAndCommandCode(context.tenantId(), paymentNo).orElse(null);
        if (existing != null) return verifyPayment(context, existing, invoiceId, input);
        Invoice invoice = requireInvoice(context, invoiceId); PatientAccount account = lockAccount(context, invoice.patientAccountId());
        existing = paymentRepository.findByTenantIdAndCommandCode(context.tenantId(), paymentNo).orElse(null);
        if (existing != null) return verifyPayment(context, existing, invoiceId, input);
        BigDecimal amount = positiveMoney(input.amount(), "PAYMENT_AMOUNT_INVALID", "支付金额必须大于零");
        String method = upper(input.paymentMethodCode());
        String paymentScene = codes.paymentScene(context.tenantId(), input.paymentSceneCode());
        if ("MEDICAL_INSURANCE".equals(method)) {
            throw badRequest("PAYMENT_METHOD_CLASSIFICATION_INVALID",
                    "医保属于结算类型，不是患者支付方式；请在医保结算后选择个人自付支付方式");
        }
        if (!dictionaryAttributeDirectory.isApplicable(context.tenantId(), context.organizationId(), context.departmentId(),
                "PAY_METHOD", method, "AVAILABLE_SCENE", paymentScene)) {
            throw badRequest("PAYMENT_METHOD_NOT_APPLICABLE", "当前支付方式不适用于所选收费入口");
        }
        codes.requireTenderType(context.tenantId(), method);
        if (invoice.netAmount().signum() <= 0) throw conflict("PAYMENT_CREDIT_INVOICE_INVALID", "贷项结算凭证不能执行收款");
        // 先账户后结算单的加锁顺序（账户已锁）；未付金额须同时扣除支付流水与医保基金/个人账户/减免等非支付资金。
        Settlement formalSettlement = settlements.lockByInvoice(context, invoice.id());
        BigDecimal paid = money(paymentRepository.netPaidForInvoice(context.tenantId(), invoice.id()));
        BigDecimal externallyFunded = settlements.nonPaymentTendered(context, formalSettlement.id());
        if (input.roundingAdjustment() != null && input.roundingAdjustment().signum() != 0) {
            settlements.requireForPayment(context, invoice.id());
            BigDecimal adjustment = roundingPolicy.totalAdjustment(context, invoice.id(), method, paymentScene,
                    invoice.netAmount().subtract(paid).subtract(externallyFunded),
                    input.amount(), input.roundingAdjustment(), formalSettlement.roundingAmount());
            formalSettlement.applyRoundingAdjustment(adjustment);
            invoice.adjustRounding(adjustment);
        }
        BigDecimal outstanding = money(invoice.netAmount().subtract(paid).subtract(externallyFunded));
        if (amount.compareTo(outstanding) > 0) throw conflict("PAYMENT_EXCEEDS_OUTSTANDING", "支付金额超过结算凭证未付金额");
        Instant paidAt = input.paidAt() == null ? Instant.now() : input.paidAt();
        String displayNumber =  numbers.next("payment", new BusinessNumberContext(context.tenantId(), account.organizationId(), account.departmentId()));
        Payment payment = paymentRepository.save(new Payment(context.tenantId(),
                account.organizationId(), account.departmentId(), account.id(), invoice.id(),
                input.paymentOrderId(), displayNumber, "PAYMENT", method, paymentScene, amount, account.currencyCode(), paidAt,
                Strings.trimToNull(input.externalTransactionNo()), null, context.subjectId(), Strings.trimToNull(input.description()), paymentNo));
        ledgerRepository.save(new LedgerEntry(context.tenantId(), account.id(), "PAYMENT", "CREDIT", amount,
                account.currencyCode(), null, invoice.id(), payment.id(), null, paidAt, context.subjectId()));
        settlements.recordPayment(context, invoice, payment, paid.add(amount));
        eventPublisher.publish(context.tenantId(), account.organizationId(), "BILLING_PAYMENT_COMPLETED", 1,
                "Payment", payment.id(), 1L, account.residentId(), paidAt,
                Map.of("invoiceId", invoice.id(), "paymentNo", displayNumber, "amount", amount,
                        "paymentSceneCode", paymentScene));
        return paymentView(payment);
    }

    @Transactional
    public PaymentView refundPayment(Long paymentId, RefundCommand input) {
        ExecutionContext context = requireWorkContext(); String refundNo = required(input.refundNo(),
                "REFUND_NO_REQUIRED", "退款编码不能为空");
        Payment existing = paymentRepository.findByTenantIdAndCommandCode(context.tenantId(), refundNo).orElse(null);
        if (existing != null) return verifyRefund(context, existing, paymentId, input);
        Payment original = requirePayment(context, paymentId);
        if (!"PAYMENT".equals(original.paymentType())) throw conflict("REFUND_ORIGINAL_PAYMENT_INVALID", "只能对原始支付执行退款");
        PatientAccount account = lockAccount(context, original.patientAccountId());
        existing = paymentRepository.findByTenantIdAndCommandCode(context.tenantId(), refundNo).orElse(null);
        if (existing != null) return verifyRefund(context, existing, paymentId, input);
        BigDecimal amount = positiveMoney(input.amount(), "REFUND_AMOUNT_INVALID", "退款金额必须大于零");
        BigDecimal refunded = money(paymentRepository.refundedForPayment(context.tenantId(), original.id()));
        if (amount.compareTo(original.amount().subtract(refunded)) > 0) {
            throw conflict("REFUND_EXCEEDS_PAYMENT", "累计退款金额超过原支付金额");
        }
        BigDecimal accountBalance = money(ledgerRepository.balance(context.tenantId(), account.id()));
        BigDecimal refundableCredit = accountBalance.signum() < 0 ? accountBalance.abs() : BigDecimal.ZERO;
        if (amount.compareTo(refundableCredit) > 0) throw conflict(
                "REFUND_EXCEEDS_ACCOUNT_CREDIT", "退款金额超过退药等反向收费形成的可退余额");
        Instant paidAt = input.refundedAt() == null ? Instant.now() : input.refundedAt();
        String displayNumber =  numbers.next("refund", new BusinessNumberContext(context.tenantId(), account.organizationId(), account.departmentId()));
        Payment refund = paymentRepository.save(new Payment(context.tenantId(),
                account.organizationId(), account.departmentId(), account.id(), original.invoiceId(),
                input.paymentOrderId(), displayNumber, "REFUND", original.paymentMethodCode(),
                input.paymentSceneCode() == null ? original.paymentSceneCode() : codes.paymentScene(context.tenantId(), input.paymentSceneCode()),
                amount, account.currencyCode(), paidAt, Strings.trimToNull(input.externalTransactionNo()), original.id(),
                context.subjectId(), Strings.trimToNull(input.reason()), refundNo));
        Long originalLedgerId = ledgerRepository.findByTenantIdAndPaymentId(context.tenantId(), original.id())
                .map(LedgerEntry::id).orElseThrow(() -> conflict("PAYMENT_LEDGER_MISSING", "原支付缺少可冲正账务分录"));
        ledgerRepository.save(new LedgerEntry(context.tenantId(), account.id(), "PAYMENT_REFUND", "DEBIT", amount,
                account.currencyCode(), null, original.invoiceId(), refund.id(), originalLedgerId,
                paidAt, context.subjectId()));
        eventPublisher.publish(context.tenantId(), account.organizationId(), "BILLING_PAYMENT_REFUNDED", 1,
                "Payment", refund.id(), 1L, account.residentId(), paidAt,
                Map.of("originalPaymentId", original.id(), "refundNo", displayNumber, "amount", amount));
        return paymentView(refund);
    }

    @Transactional(readOnly = true)
    public DailyReconciliationView dailyReconciliation(LocalDate businessDate) {
        ExecutionContext context = requireWorkContext(); LocalDate date = businessDate == null ? LocalDate.now(BUSINESS_ZONE) : businessDate;
        Instant from = date.atStartOfDay(BUSINESS_ZONE).toInstant(); Instant to = date.plusDays(1).atStartOfDay(BUSINESS_ZONE).toInstant();
        List<DispenseBillingFact> events = dispenseDirectory.findOccurredBetween(
                context.tenantId(), context.organizationId(), from, to);
        // 当日收付与账务按机构范围与日期直接查询，避免先装载机构全部账户再传超长 IN 列表。
        List<ChargeItem> dailyCharges = chargeRepository.findDailyByOrganization(
                context.tenantId(), context.organizationId(), from, to);
        List<Payment> dailyPayments = paymentRepository.findDailyByOrganization(
                context.tenantId(), context.organizationId(), from, to);
        List<LedgerEntry> dailyLedger = ledgerRepository.findDailyByOrganization(
                context.tenantId(), context.organizationId(), from, to);
        // 批量装载当日发退药的收费事项与药品请求快照，避免逐笔回查。
        Set<Long> dispenseIds = new HashSet<>();
        Set<Long> requestIds = new HashSet<>();
        for (DispenseBillingFact event : events) {
            dispenseIds.add(event.id());
            if (event.requestId() != null) requestIds.add(event.requestId());
        }
        Map<String, ChargeItem> chargeBySource = new HashMap<>();
        loadSourceCharges(context.tenantId(), "MEDICATION_DISPENSE", dispenseIds, chargeBySource);
        loadSourceCharges(context.tenantId(), "MEDICATION_RETURN", dispenseIds, chargeBySource);
        Map<Long, ChargeItem> chargeByRequest = new HashMap<>();
        for (ChargeItem charge : findBySourceIds(context.tenantId(), "MEDICATION_REQUEST", requestIds)) {
            chargeByRequest.putIfAbsent(charge.sourceId(), charge);
        }
        Map<Long, MedicationRequestSnapshot> requestSnapshots = requestIds.isEmpty() ? Map.of()
                : medicationRequestDirectory.pharmacySnapshots(requestIds);
        List<ReconciliationLineView> lines = new ArrayList<>(); int matched = 0;
        Set<Long> matchedChargeIds = new HashSet<>();
        for (DispenseBillingFact event : events) {
            String type = sourceType(event);
            ChargeItem charge = chargeForDispenseFact(event, chargeBySource, chargeByRequest);
            if (charge != null) matchedChargeIds.add(charge.id());
            var returnPreview = "MEDICATION_RETURN".equals(type)
                    ? medicationReturns.preview(context.tenantId(), event.id()) : null;
            BigDecimal expectedQuantity = returnPreview == null ? event.operationQuantity() : returnPreview.quantity().negate();
            BigDecimal expectedAmount = returnPreview == null
                    ? pricing(context, event, requestSnapshots).amount() : returnPreview.amount().negate();
            String status; String description;
            if (charge == null) { status = "UNCHARGED"; description = "发退药事实尚未形成收费事项"; }
            else if (expectedQuantity.compareTo(charge.quantity()) != 0
                    || expectedAmount.compareTo(charge.totalAmount()) != 0) {
                status = "MISMATCH"; description = "发退药数量或金额与收费事项不一致";
            } else { status = "MATCHED"; description = "库存与收费来源逐笔一致"; matched++; }
            lines.add(new ReconciliationLineView(event.id(), type, event.dispenseNo(), event.encounterId(),
                    charge == null ? null : charge.patientAccountId(), charge == null ? null : charge.id(),
                    expectedQuantity, charge == null ? null : charge.quantity(), expectedAmount,
                    charge == null ? null : charge.totalAmount(), status, description));
        }
        for (ChargeItem charge : dailyCharges) if (isDispenseExecutionCharge(charge)
                && !matchedChargeIds.contains(charge.id())) {
            lines.add(new ReconciliationLineView(charge.sourceId(), charge.sourceType(), null, charge.encounterId(),
                    charge.patientAccountId(), charge.id(), null, charge.quantity(), null, charge.totalAmount(),
                    "ORPHAN_CHARGE", "收费事项缺少同日对应发退药事实"));
        }
        BigDecimal chargeAmount = money(dailyCharges.stream().map(ChargeItem::totalAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add));
        BigDecimal payments = money(dailyPayments.stream().filter(value -> "PAYMENT".equals(value.paymentType()))
                .map(Payment::amount).reduce(BigDecimal.ZERO, BigDecimal::add));
        BigDecimal refunds = money(dailyPayments.stream().filter(value -> "REFUND".equals(value.paymentType()))
                .map(Payment::amount).reduce(BigDecimal.ZERO, BigDecimal::add));
        BigDecimal debit = money(dailyLedger.stream().filter(value -> "DEBIT".equals(value.direction()))
                .map(LedgerEntry::amount).reduce(BigDecimal.ZERO, BigDecimal::add));
        BigDecimal credit = money(dailyLedger.stream().filter(value -> "CREDIT".equals(value.direction()))
                .map(LedgerEntry::amount).reduce(BigDecimal.ZERO, BigDecimal::add));
        String currency = accountRepository.findCurrencyCodesByOrganization(
                context.tenantId(), context.organizationId()).stream().findFirst().orElse("CNY");
        return new DailyReconciliationView(date, context.organizationId(), currency, events.size(), matched,
                lines.size() - matched, chargeAmount, payments, refunds, debit, credit,
                money(debit.subtract(credit)), lines);
    }

    /** 按来源类型批量装载收费事项，Oracle IN 上限 1000，按 500 分片。 */
    private void loadSourceCharges(Long tenantId, String sourceType, Set<Long> sourceIds,
                                   Map<String, ChargeItem> target) {
        for (ChargeItem charge : findBySourceIds(tenantId, sourceType, sourceIds)) {
            target.putIfAbsent(sourceType + ":" + charge.sourceId(), charge);
        }
    }

    private List<ChargeItem> findBySourceIds(Long tenantId, String sourceType, Set<Long> sourceIds) {
        if (sourceIds.isEmpty()) return List.of();
        List<Long> ids = new ArrayList<>(sourceIds);
        List<ChargeItem> result = new ArrayList<>();
        for (int from = 0; from < ids.size(); from += IN_CHUNK) {
            int to = Math.min(from + IN_CHUNK, ids.size());
            result.addAll(chargeRepository.findByTenantIdAndSourceTypeAndSourceIdIn(
                    tenantId, sourceType, ids.subList(from, to)));
        }
        return result;
    }

    private ChargeItem chargeForDispenseFact(DispenseBillingFact event, Map<String, ChargeItem> chargeBySource,
                                             Map<Long, ChargeItem> chargeByRequest) {
        String type = sourceType(event);
        ChargeItem charge = chargeBySource.get(type + ":" + event.id());
        if (charge != null) return charge;
        return "MEDICATION_DISPENSE".equals(type) && event.requestId() != null
                ? chargeByRequest.get(event.requestId()) : null;
    }

    private boolean isDispenseExecutionCharge(ChargeItem charge) {
        return "MEDICATION_DISPENSE".equals(charge.sourceType())
                || "MEDICATION_RETURN".equals(charge.sourceType());
    }

    private ChargePricing pricing(ExecutionContext context, DispenseBillingFact event,
                                  Map<Long, MedicationRequestSnapshot> requestSnapshots) {
        MedicationRequestSnapshot request = event.requestId() == null ? null : requestSnapshots.get(event.requestId());
        if (request == null) request = medicationRequestDirectory.requireForPharmacy(event.requestId());
        if (request.selfProvided()) throw conflict("SELF_PROVIDED_MEDICATION_NOT_CHARGEABLE", "自备药不能形成药房收费事项");
        if (request.totalAmount() != null && request.quantity() != null && request.quantity().signum() > 0
                && Objects.equals(request.catalogItemId(), event.catalogItemId())) {
            BigDecimal amount = money(request.totalAmount().multiply(event.operationQuantity())
                    .divide(request.quantity(), 12, RoundingMode.HALF_UP));
            BigDecimal rate = event.operationQuantity().signum() == 0 ? BigDecimal.ZERO
                    : money(amount.divide(event.operationQuantity(), 12, RoundingMode.HALF_UP));
            return new ChargePricing(event.requestId(), event.catalogItemId(), request.priceId(),
                    request.priceRevision(), request.priceType(), rate, amount,
                    requiredCurrency(request.currencyCode()), event.baseQuantityFactor(),
                    event.productCodeSnapshot(), event.productNameSnapshot());
        }
        CatalogOperationalSnapshot catalog = catalogDirectory.resolve(context.tenantId(), event.catalogItemId(),
                event.siteOrganizationId(), event.packageId(), "SALE",
                event.occurredAt().atZone(BUSINESS_ZONE).toLocalDate());
        if (catalog.item() == null || !catalog.item().chargeable() || catalog.adoption() == null
                || !catalog.adoption().chargeable()) throw conflict(
                "BILLING_CATALOG_ITEM_NOT_CHARGEABLE", "实际发放的药品产品未开放收费能力");
        if (catalog.price() == null) throw conflict("BILLING_PRICE_NOT_CONFIGURED", "实际发放产品缺少有效价格");
        BigDecimal rate = catalog.price().packageId() == null
                ? catalog.price().price().multiply(event.baseQuantityFactor()) : catalog.price().price();
        rate = money(rate); BigDecimal amount = money(rate.multiply(event.operationQuantity()));
        return new ChargePricing(event.requestId(), event.catalogItemId(), catalog.price().id(),
                catalog.price().revision(), catalog.price().sdPriceType(), rate, amount,
                requiredCurrency(catalog.price().currencyCode()), event.baseQuantityFactor(),
                event.productCodeSnapshot(), event.productNameSnapshot());
    }

    private AccountStatementView statement(ExecutionContext context, PatientAccount account) {
        requireAccountAccess(context, account);
        List<ChargeItem> charges = chargeRepository
                .findByTenantIdAndPatientAccountIdOrderByOccurredAtAscIdAsc(context.tenantId(), account.id());
        List<Invoice> invoices = invoiceRepository
                .findByTenantIdAndPatientAccountIdOrderByIssuedAtAscIdAsc(context.tenantId(), account.id());
        List<Payment> payments = paymentRepository
                .findByTenantIdAndPatientAccountIdOrderByPaidAtAscIdAsc(context.tenantId(), account.id());
        List<LedgerEntry> ledger = ledgerRepository
                .findByTenantIdAndPatientAccountIdOrderByOccurredAtAscIdAsc(context.tenantId(), account.id());
        BigDecimal chargeAmount = money(charges.stream().map(ChargeItem::totalAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add));
        BigDecimal invoiced = money(invoices.stream().map(Invoice::netAmount).reduce(BigDecimal.ZERO, BigDecimal::add));
        BigDecimal uninvoiced = money(chargeRepository.findUninvoiced(context.tenantId(), account.id()).stream()
                .map(ChargeItem::totalAmount).reduce(BigDecimal.ZERO, BigDecimal::add));
        BigDecimal paymentAmount = money(payments.stream().filter(value -> "PAYMENT".equals(value.paymentType()))
                .map(Payment::amount).reduce(BigDecimal.ZERO, BigDecimal::add));
        BigDecimal refundAmount = money(payments.stream().filter(value -> "REFUND".equals(value.paymentType()))
                .map(Payment::amount).reduce(BigDecimal.ZERO, BigDecimal::add));
        Map<String, String> unitNames = unitDirectory.resolveNames(context.tenantId(), charges.stream()
                .map(ChargeItem::unitCode).filter(Objects::nonNull).collect(Collectors.toSet()));
        var ordering = orderOrigins.resolve(context.tenantId(), charges);
        // 药品计费项的包装/厂商信息一次批量取回路由快照，避免逐条回查。
        List<Long> requestIds = charges.stream()
                .filter(value -> value.sourceType() != null && value.sourceType().startsWith("MEDICATION"))
                .map(value -> value.requestId() != null ? value.requestId()
                        : "MEDICATION_REQUEST".equals(value.sourceType()) ? value.sourceId() : null)
                .filter(Objects::nonNull).distinct().toList();
        Map<Long, MedicationRequestSnapshot> loadedSnapshots = requestIds.isEmpty() ? Map.of()
                : medicationRequestDirectory.routingSnapshots(context.tenantId(), requestIds);
        Map<Long, MedicationRequestSnapshot> requestSnapshots = loadedSnapshots == null ? Map.of() : loadedSnapshots;
        List<Long> invoiceIds = invoices.stream().map(Invoice::id).toList();
        // 发票段一次批量装载发票行、结算凭证金额与支付净额，避免逐发票回查。
        Map<Long, List<InvoiceLine>> linesByInvoice = new HashMap<>();
        for (int from = 0; from < invoiceIds.size(); from += 500) {
            invoiceLineRepository.findByTenantIdAndInvoiceIdInOrderByInvoiceIdAscLineNoAsc(context.tenantId(),
                            invoiceIds.subList(from, Math.min(from + 500, invoiceIds.size())))
                    .forEach(value -> linesByInvoice.computeIfAbsent(value.invoiceId(),
                            ignored -> new ArrayList<>()).add(value));
        }
        Map<Long, BigDecimal> tenderedByInvoice = settlements.invoiceTendered(context, invoiceIds);
        Map<Long, BigDecimal> netPaidByInvoice = new HashMap<>();
        if (!invoiceIds.isEmpty()) {
            paymentRepository.netPaidForInvoices(context.tenantId(), invoiceIds)
                    .forEach(value -> netPaidByInvoice.put(value.getInvoiceId(), value.getPaidAmount()));
        }
        int prescriptionValidityHours = policyParameters.prescriptionValidityHours(context,
                account.organizationId(), account.departmentId());
        return new AccountStatementView(account.id(), account.revision(), account.residentId(), account.encounterId(),
                account.organizationId(), account.departmentId(), account.accountType(), account.currencyCode(),
                account.status().name(), account.openedAt(), chargeAmount, invoiced, uninvoiced, paymentAmount, refundAmount,
                money(ledgerRepository.balance(context.tenantId(), account.id())),
                charges.stream().map(value -> chargeView(value, unitNames, ordering.get(value.id()),
                        requestSnapshots, prescriptionValidityHours)).toList(),
                invoices.stream().map(value -> {
                    BigDecimal tendered = tenderedByInvoice.get(value.id());
                    BigDecimal paid = tendered != null ? tendered
                            : money(netPaidByInvoice.getOrDefault(value.id(), BigDecimal.ZERO));
                    return invoiceView(value, linesByInvoice.getOrDefault(value.id(), List.of()), paid);
                }).toList(),
                settlements.listByAccount(context, account.id()),
                payments.stream().map(this::paymentView).toList(), ledger.stream().map(this::ledgerView).toList());
    }

    private InvoiceView invoiceView(ExecutionContext context, Invoice invoice) {
        BigDecimal tendered = settlements.tenderedForInvoice(context, invoice.id());
        BigDecimal paid = tendered == null
                ? money(paymentRepository.netPaidForInvoice(context.tenantId(), invoice.id())) : tendered;
        return invoiceView(invoice, invoiceLineRepository.findByTenantIdAndInvoiceIdOrderByLineNo(
                context.tenantId(), invoice.id()), paid);
    }

    private InvoiceView invoiceView(Invoice invoice, List<InvoiceLine> lineValues, BigDecimal paid) {
        List<InvoiceLineView> lines = lineValues.stream()
                .map(value -> new InvoiceLineView(value.id(), value.chargeItemId(), value.lineNo(), value.amount())).toList();
        return new InvoiceView(invoice.id(), invoice.patientAccountId(), invoice.invoiceNo(), invoice.commandCode(), invoice.invoiceType(),
                invoice.status(), invoice.currencyCode(), invoice.grossAmount(), invoice.discountAmount(),
                invoice.netAmount(), paid, money(invoice.netAmount().subtract(paid)), invoice.issuedAt(),
                invoice.issuedBy(), lines);
    }

    private ChargeItemView chargeView(ChargeItem value, Map<String, String> unitNames,
                                     com.rhn.billing.api.BillingViews.ChargeOrderingView ordering,
                                     Map<Long, MedicationRequestSnapshot> requestSnapshots,
                                     int prescriptionValidityHours) {
        Instant prescriptionValidUntil = value.sourceType() != null && value.sourceType().startsWith("MEDICATION")
                && value.occurredAt() != null ? value.occurredAt().plus(prescriptionValidityHours, ChronoUnit.HOURS) : null;
        String packageSpec = null;
        String manufacturerName = null;
        String unitName = value.unitCode() == null ? null
                : unitNames.get(value.unitCode().trim().toUpperCase(Locale.ROOT));
        Long reqId = value.requestId() != null ? value.requestId()
                : "MEDICATION_REQUEST".equals(value.sourceType()) ? value.sourceId() : null;
        if (value.sourceType() != null && value.sourceType().startsWith("MEDICATION") && reqId != null) {
            try {
                MedicationRequestSnapshot snap = requestSnapshots.containsKey(reqId)
                        ? requestSnapshots.get(reqId)
                        : medicationRequestDirectory.requireForRouting(value.tenantId(), reqId);
                if (snap != null) {
                    packageSpec = snap.packageSpec();
                    manufacturerName = snap.manufacturerName();
                    // 包装名称仅适用于原申请单位；实际发退药可能按基本单位计费。
                    if (value.unitCode() != null && snap.quantityUnit() != null
                            && value.unitCode().trim().equalsIgnoreCase(snap.quantityUnit().trim())
                            && Strings.trimToNull(snap.packageUnitName()) != null) {
                        unitName = snap.packageUnitName();
                    }
                }
            } catch (BusinessException exception) {
                if (exception.status() != org.springframework.http.HttpStatus.NOT_FOUND) throw exception;
                // 历史医嘱缺失时使用单位主数据；其他查询失败不能伪装成名称缺失。
            }
        }
        return new ChargeItemView(value.id(), value.patientAccountId(), value.residentId(), value.encounterId(),
                value.requestId(), value.catalogItemId(), value.sourceType(), value.sourceId(), value.requestCode(),
                value.status(), value.quantity(), value.unitCode(), value.unitPrice(), value.totalAmount(),
                value.currencyCode(), value.priceId(), value.priceRevision(), value.priceType(),
                value.itemCodeSnapshot(), value.itemNameSnapshot(), value.occurredAt(), value.enteredBy(),
                value.reversesChargeItemId(), packageSpec, manufacturerName, unitName,
                value.accountingCategory(), ordering, prescriptionValidUntil,
                prescriptionValidUntil != null && Instant.now().isAfter(prescriptionValidUntil));
    }

    private PaymentView paymentView(Payment value) {
        return new PaymentView(value.id(), value.patientAccountId(), value.invoiceId(), value.paymentOrderId(), value.paymentNo(),
                value.paymentType(), value.paymentMethodCode(), value.paymentSceneCode(), value.status(), value.amount(), value.currencyCode(),
                value.paidAt(), value.externalTransactionNo(), value.reversesPaymentId(), value.enteredBy(),
                value.description());
    }

    private LedgerEntryView ledgerView(LedgerEntry value) {
        return new LedgerEntryView(value.id(), value.patientAccountId(), value.entryType(), value.direction(),
                value.amount(), value.currencyCode(), value.chargeItemId(), value.invoiceId(), value.paymentId(),
                value.claimResponseId(), value.reversesLedgerEntryId(), value.occurredAt(), value.recordedAt(), value.recordedBy());
    }

    private InvoiceView verifyInvoice(ExecutionContext context, Invoice value, Long accountId) {
        if (!value.patientAccountId().equals(accountId)) throw conflict("INVOICE_NO_REUSED", "结算凭证编码已被其他账户使用");
        requireAccount(context, accountId); return invoiceView(context, value);
    }

    private PaymentView verifyPayment(ExecutionContext context, Payment value, Long invoiceId, PaymentCommand input) {
        requireAccount(context, value.patientAccountId());
        if (!"PAYMENT".equals(value.paymentType()) || !Objects.equals(value.invoiceId(), invoiceId)
                || value.amount().compareTo(input.amount()) != 0
                || !value.paymentMethodCode().equals(upper(input.paymentMethodCode()))
                || !Objects.equals(value.paymentOrderId(), input.paymentOrderId())
                || !Objects.equals(value.externalTransactionNo(), Strings.trimToNull(input.externalTransactionNo()))) {
            throw conflict("PAYMENT_NO_REUSED", "支付编码已被不同支付内容使用");
        }
        return paymentView(value);
    }

    private PaymentView verifyRefund(ExecutionContext context, Payment value, Long paymentId, RefundCommand input) {
        requireAccount(context, value.patientAccountId());
        if (!"REFUND".equals(value.paymentType()) || !Objects.equals(value.reversesPaymentId(), paymentId)
                || value.amount().compareTo(input.amount()) != 0
                || !Objects.equals(value.paymentOrderId(), input.paymentOrderId())
                || !Objects.equals(value.externalTransactionNo(), Strings.trimToNull(input.externalTransactionNo()))) {
            throw conflict("REFUND_NO_REUSED", "退款编码已被不同退款内容使用");
        }
        return paymentView(value);
    }

    private PatientAccount findOrCreateAccount(ExecutionContext context, EncounterSnapshot encounter, String currency) {
        return accountRepository.findByTenantIdAndEncounterIdAndCurrencyCode(context.tenantId(), encounter.id(), currency)
                .orElseGet(() -> accountRepository.save(new PatientAccount(context.tenantId(), encounter.residentId(),
                        encounter.id(), encounter.organizationId(), encounter.departmentId(), currency)));
    }

    private PatientAccount requireAccount(ExecutionContext context, Long id) {
        PatientAccount account = accountRepository.findByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("PATIENT_ACCOUNT_NOT_FOUND", "未找到患者费用账户"));
        requireAccountAccess(context, account); return account;
    }

    private PatientAccount lockAccount(ExecutionContext context, Long id) {
        PatientAccount account = accountRepository.lockByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("PATIENT_ACCOUNT_NOT_FOUND", "未找到患者费用账户"));
        requireAccountAccess(context, account); return account;
    }

    private Invoice requireInvoice(ExecutionContext context, Long id) {
        Invoice invoice = invoiceRepository.findByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("INVOICE_NOT_FOUND", "未找到结算凭证"));
        requireAccount(context, invoice.patientAccountId()); return invoice;
    }

    private Payment requirePayment(ExecutionContext context, Long id) {
        Payment payment = paymentRepository.findByIdAndTenantId(id, context.tenantId())
                .orElseThrow(() -> notFound("PAYMENT_NOT_FOUND", "未找到支付事实"));
        requireAccount(context, payment.patientAccountId()); return payment;
    }

    private EncounterSnapshot requireEncounter(ExecutionContext context, Long encounterId) {
        EncounterSnapshot encounter = encounterDirectory.requireOrganizationAccessible(encounterId);
        if (!context.tenantId().equals(encounter.tenantId()) || !context.canAccessOrganization(encounter.organizationId())) {
            throw badRequest("BILLING_ENCOUNTER_SCOPE_INVALID", "当前工作上下文不能访问该就诊费用");
        }
        return encounter;
    }

    private ExecutionContext requireWorkContext() {
        ExecutionContext context = contextProvider.requireCurrent();
        if (!context.hasWorkContext()) throw badRequest("BILLING_WORK_CONTEXT_REQUIRED", "收费操作必须选择工作机构");
        return context;
    }

    private void requireAccountAccess(ExecutionContext context, PatientAccount account) {
        if (!context.canAccessOrganization(account.organizationId())) throw badRequest(
                "BILLING_ACCOUNT_SCOPE_INVALID", "当前工作上下文不能访问该费用账户");
    }

    private String sourceType(DispenseBillingFact event) {
        return "RETURN".equals(event.dispenseType()) ? "MEDICATION_RETURN" : "MEDICATION_DISPENSE";
    }

    private String requireSameCurrency(String current, String value) {
        if (current != null && !current.equals(value)) throw conflict(
                "BILLING_ENCOUNTER_MULTI_CURRENCY_UNSUPPORTED", "本轮门诊结算不允许同一就诊混用多个币种");
        return value;
    }

    private String requiredCurrency(String value) {
        String result = upper(value); if (result == null || result.length() != 3) throw conflict(
                "BILLING_CURRENCY_INVALID", "价格快照缺少有效三位币种代码"); return result;
    }

    private BigDecimal positiveMoney(BigDecimal value, String code, String message) {
        if (value == null || value.signum() <= 0) throw badRequest(code, message); return money(value);
    }

    private BigDecimal money(BigDecimal value) { return value.setScale(6, RoundingMode.HALF_UP); }
    private String required(String value, String code, String message) {
        String result = Strings.trimToNull(value); if (result == null) throw badRequest(code, message); return result;
    }
    private String upper(String value) { String result = Strings.trimToNull(value); return result == null ? null : result.toUpperCase(); }

    private String resolveMedicationCategory(Long requestId, Map<Long, MedicationRequestSnapshot> requestSnapshots) {
        if (requestId == null) throw conflict("BILLING_MEDICATION_REQUEST_REQUIRED", "药品分类缺少原医嘱来源");
        var request = requestSnapshots.get(requestId);
        if (request == null) request = medicationRequestDirectory.requireForPharmacy(requestId);
        if (request == null) throw conflict("BILLING_MEDICATION_REQUEST_REQUIRED", "未找到原药品医嘱");
        return com.rhn.platform.masterdata.api.MedicationAccountingCategories.fromMedicationType(request.medicationType());
    }

    private record ChargePricing(Long requestId, Long catalogItemId, Long priceId, Long priceRevision,
                                 String priceType, BigDecimal unitPrice, BigDecimal amount, String currencyCode,
                                 BigDecimal unitFactor, String itemCode, String itemName) {}

    public record SynchronizeCommand(String requestCode) {}
    /** settlementMode：SELF_PAY 或 MEDICAL_INSURANCE；未声明时医保前减免只执行允许医保患者享受的政策。 */
    public record IssueInvoiceCommand(String invoiceNo, Instant issuedAt, String settlementScene,
                                      String terminalScene, String terminalCode, List<Long> chargeItemIds,
                                      String settlementMode) {
        public IssueInvoiceCommand(String invoiceNo, Instant issuedAt, String settlementScene,
                                   String terminalScene, String terminalCode, List<Long> chargeItemIds) {
            this(invoiceNo, issuedAt, settlementScene, terminalScene, terminalCode, chargeItemIds, null);
        }

        public IssueInvoiceCommand(String invoiceNo, Instant issuedAt, String settlementScene,
                                   String terminalScene, String terminalCode) {
            this(invoiceNo, issuedAt, settlementScene, terminalScene, terminalCode, null, null);
        }
    }
    public record PaymentCommand(String paymentNo, String paymentMethodCode, String paymentSceneCode, BigDecimal amount,
                                 Instant paidAt, String externalTransactionNo, String description,
                                 Long paymentOrderId, BigDecimal roundingAdjustment) {
        public PaymentCommand(String paymentNo, String paymentMethodCode, String paymentSceneCode, BigDecimal amount,
                              Instant paidAt, String externalTransactionNo, String description,
                              Long paymentOrderId) {
            this(paymentNo, paymentMethodCode, paymentSceneCode, amount, paidAt, externalTransactionNo, description, paymentOrderId, null);
        }
    }
    public record RefundCommand(String refundNo, BigDecimal amount, Instant refundedAt,
                                String externalTransactionNo, String reason, Long paymentOrderId,
                                String paymentSceneCode) {}
}
