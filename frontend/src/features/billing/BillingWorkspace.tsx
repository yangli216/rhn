import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { SettlementExceptionBanner, useSettlementExceptions } from './settlementExceptions'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { AccountStatement, InsuranceSettlementView, ReceiptView, SettlementRecord } from '../../shared/api/billingApi'
import type { RhnApi } from '../../shared/rhnApi'
import { errorMessage } from '../../shared/rhnApi'
import { useTabVisible } from '../../shared/hooks/focusLayout'
import { useBarcodeScanner } from '../../shared/hooks/useBarcodeScanner'
import { SettlementPaymentPanel, type SettlementModeCode,
  type SettlementPaymentCommand } from '../../shared/billing/SettlementPaymentPanel'
import { useCashierPaymentMethods } from '../../shared/billing/useCashierPaymentMethods'
import { CashierPanel } from '../../shared/billing/CashierPanel'
import { AggregatedPaymentModal } from '../../shared/billing/AggregatedPaymentModal'
import type { InsuranceResultTarget } from '../../shared/billing/insuranceResult'
import { InsuranceCredentialDialog } from '../../shared/billing/InsuranceCredentialDialog'
import { InsuranceMediaButtons, useInsuranceMediaReader } from '../../shared/billing/insuranceMedia'
import { insuranceFailureText as failureText, insuranceSettlementReady, isInsuranceCredentialError, isInsuranceVisitRegistrationStale, preSettleInsurance, requireClaimTarget, requireInsuranceTarget, settleInsuranceClaim } from '../../shared/billing/insuranceCheckout'
import { FiscalReceiptModal } from '../../shared/billing/FiscalReceiptModal'
import { Alert, Button, DataTable, SearchField, tableCellClass, PanelHead, EmptyState, LoadingState, PageHeader, Panel, StatusBadge, Tooltip } from '../../shared/ui'
import { Icon, type IconName } from '../../shared/ui/Icon'
import { age, formatLocaleDateTime } from '../../shared/format'
import { chargeCategoryTone } from '../../shared/presentation'
import { BillingQueue, BillingTimeline, money } from './BillingShared'
import { actionableRelief, SettlementReliefPanel, type SettlementReliefPlan } from './relief/SettlementReliefPanel'
import { cancellableSettlements, lockedSettlementHint } from './unpaidSettlements'
import { RecentSettlements, recentSettlementsQueryKey } from './RecentSettlements'
import { SettlementSummaryCard, type SettlementSummary } from './SettlementSummaryCard'
import '../../styles/features/billing-settlement.css'
import { orderChargeLineIds } from '../../shared/billing/orderChargeLines'

const settlementStatuses = new Set(['PENDING_CHARGE', 'PENDING_INVOICE', 'PENDING_PAYMENT'])
const draftSettlementId = '__CURRENT_UNINVOICED_CHARGES__'
type CheckoutStage = 'IDLE' | 'CREATING_SETTLEMENT' | 'CREATING_PAYMENT'

export interface BillingDocumentGroup {
  id: string
  docType: 'PRESCRIPTION' | 'SERVICE' | 'REGISTRATION' | 'OTHER'
  docNo: string
  occurredAt: string
  isExpired: boolean
  charges: AccountStatement['charges']
  totalAmount: number
  uninvoicedAmount: number
  invoicedCount: number
  uninvoicedCount: number
  orderingDepartmentName?: string
  orderingDoctorName?: string
  icon: IconName
}

export interface ChargeCategoryInfo {
  code: string
  name: string
  tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger'
}

export function resolveChargeCategory(charge: AccountStatement['charges'][number]): ChargeCategoryInfo {
  const code = (charge.accountingCategory || '').trim()
  if (!code || code === 'UNCLASSIFIED') {
    return { code, name: '分类未确认', tone: 'neutral' }
  }
  return {
    code,
    name: charge.accountingCategoryText?.trim() || code,
    tone: chargeCategoryTone(code),
  }
}

export function resolveChargeIcon(charge: AccountStatement['charges'][number]): IconName {
  if (charge.sourceType.startsWith('MEDICATION')) return 'pill'
  if (charge.sourceType === 'REGISTRATION') return 'user'
  switch (charge.ordering?.serviceType) {
    case 'LABORATORY': return 'flask'
    case 'EXAMINATION': case 'IMAGING': return 'scan'
    case 'TREATMENT': return 'stethoscope'
    default: return 'file-text'
  }
}

function formatUnit(unitCode?: string, unitName?: string) {
  return unitName?.trim() || unitCode || ''
}

function formatItemDisplayName(itemName: string, packageSpec?: string) {
  if (!packageSpec) return itemName
  if (itemName.includes(packageSpec)) return itemName
  const parts = itemName.split(/\s+/)
  if (parts.length > 1 && /^[\d.]+[a-zA-Z%]+$/.test(parts[parts.length - 1])) {
    const baseName = parts.slice(0, -1).join(' ')
    return `${baseName} ${packageSpec}`
  }
  return `${itemName} ${packageSpec}`
}

export function BillingWorkspace({ api, clinicalContext, authorities = [], username }: {
  api: RhnApi; clinicalContext: ClinicalContext; authorities?: string[]
  /** 当前登录工号：底部“最近结算”只显示本人办理的结算。 */
  username?: string
}) {
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const linkedEncounterId = searchParams.get('encounterId')
  const linkedResidentId = searchParams.get('residentId')
  const [encounterId, setEncounterId] = useState('')
  const [patientLookup, setPatientLookup] = useState('')
  const [settlementMode, setSettlementMode] = useState<SettlementModeCode>('SELF_PAY')
  const [insuranceClaimView, setInsuranceClaimView] = useState<InsuranceSettlementView | null>(null)
  const [isPreSettlingInsurance, setIsPreSettlingInsurance] = useState(false)
  // 医保预结算后加入的减免计划（人工核定项 + 预估金额），在医保正式结算时一并提交。
  const [reliefPlan, setReliefPlan] = useState<(SettlementReliefPlan & { settlementId: string }) | null>(null)
  const reliefPlanRef = useRef(reliefPlan)
  reliefPlanRef.current = reliefPlan
  const submittedReliefClaims = useRef(new Set<string>())
  useEffect(() => { if (!insuranceClaimView) setReliefPlan(null) }, [insuranceClaimView])
  const handleReliefPlanChange = useCallback((settlementId: string, plan: SettlementReliefPlan) => {
    setReliefPlan((current) => current && current.settlementId === settlementId && current.autoEstimate === plan.autoEstimate
      && current.manualEstimate === plan.manualEstimate && JSON.stringify(current.manual) === JSON.stringify(plan.manual)
      ? current : { ...plan, settlementId })
  }, [])
  const [checkoutStage, setCheckoutStage] = useState<CheckoutStage>('IDLE')
  const [credentialDialog, setCredentialDialog] = useState<{ settlementId: string; error?: string } | null>(null)
  useEffect(() => { setCredentialDialog(null) }, [encounterId, api])
  const [scanNotice, setScanNotice] = useState<{ tone: 'success' | 'warning' | 'info'; text: string } | null>(null)
  const [scanModalState, setScanModalState] = useState<{
    open: boolean
    settlementId: string
    settlementCode?: string
    paymentMethodCode: string
    paymentMethodName: string
    amount: number
  }>({
    open: false,
    settlementId: '',
    paymentMethodCode: '',
    paymentMethodName: '',
    amount: 0,
  })
  /** 结算全部成功后留给收费员核对找零的摘要，仅保留最近一位；调入任何患者即清除，刷新页面不保留。 */
  const [settlementSummary, setSettlementSummary] = useState<SettlementSummary | null>(null)
  /** 提交收款时记下的实收与支付方式；后端不保存实收和找零，结算成功后据此生成摘要。 */
  const pendingCapture = useRef<{ encounterId: string; settlementId?: string; methodName?: string; tendered?: number; amount: number } | null>(null)
  const patientIdentity = useRef({ residentName: '', encounterNo: undefined as string | undefined })
  const [fiscalModalOpen, setFiscalModalOpen] = useState(false)
  const [activeReceipt, setActiveReceipt] = useState<ReceiptView | null>(null)
  const insuranceSession = useRef({ api, encounterId, context: '', revision: 0 })
  const insuranceContext = JSON.stringify(clinicalContext)
  if (insuranceSession.current.api !== api || insuranceSession.current.encounterId !== encounterId
    || insuranceSession.current.context !== insuranceContext) {
    insuranceSession.current = { api, encounterId, context: insuranceContext, revision: insuranceSession.current.revision + 1 }
  }
  const renderedInsuranceSession = insuranceSession.current
  useEffect(() => () => { insuranceSession.current.revision += 1 }, [])
  const captureInsuranceSession = () => {
    const revision = renderedInsuranceSession.revision
    const isCurrent = () => insuranceSession.current === renderedInsuranceSession && insuranceSession.current.revision === revision
    return { isCurrent, check: () => {
      if (!isCurrent()) throw new Error('收银上下文已变化，医保结果未确认，请返回原患者核实申请。')
    } }
  }
  const preSettlementKeys = useRef(new WeakMap<RhnApi, Map<string, string>>())
  const searchInputRef = useRef<HTMLInputElement>(null)
  const completedPaymentMarker = useRef('')
  const worklist = useQuery({ queryKey: ['billing-worklist'], queryFn: api.billing.worklist })
  const settlementItems = useMemo(() => (worklist.data ?? []).filter((item) => settlementStatuses.has(item.status)),
    [worklist.data])
  const paymentMethods = useCashierPaymentMethods(api, clinicalContext)
  const settlementExceptions = useSettlementExceptions(api, true, `${clinicalContext.organization.id}:${clinicalContext.department.id}`)
  const navigate = useNavigate()

  const clearPatient = useCallback(() => {
    setEncounterId('')
    setPatientLookup('')
    setTimeout(() => {
      searchInputRef.current?.focus()
      searchInputRef.current?.select()
    }, 50)
  }, [])

  useEffect(() => {
    if ((!linkedEncounterId && !linkedResidentId) || !worklist.data) return
    const target = worklist.data.find((item) => linkedEncounterId
      ? item.encounterId === linkedEncounterId : item.residentId === linkedResidentId)
    if (target) setEncounterId(target.encounterId)
    const next = new URLSearchParams(searchParams)
    next.delete('encounterId'); next.delete('residentId')
    setSearchParams(next, { replace: true })
  }, [linkedEncounterId, linkedResidentId, searchParams, setSearchParams, worklist.data])
  useEffect(() => {
    setSettlementMode('SELF_PAY')
    setInsuranceClaimView(null)
    setIsPreSettlingInsurance(false)
    setCheckoutStage('IDLE')
  }, [api, encounterId, insuranceContext])
  const selected = worklist.data?.find((item) => item.encounterId === encounterId)
  const showingSettlementSummary = !selected && settlementSummary !== null
  const statement = useQuery({ queryKey: ['billing-statement', encounterId],
    queryFn: () => api.billing.statement(encounterId), enabled: Boolean(encounterId && selected?.accountId) })
  const hasInsuranceSettlement = Boolean(statement.data?.settlements.some((value) =>
    value.settlementType === 'NORMAL' && insuranceSettlementReady(value)))
  useEffect(() => {
    if (hasInsuranceSettlement) setSettlementMode('MEDICAL_INSURANCE')
  }, [encounterId, hasInsuranceSettlement])
  // 以医保身份挂号的就诊，收费时默认按医保结算；医生仍可手动改为自费。
  const registrationMode = useQuery({ queryKey: ['billing-registration-settlement-mode', encounterId],
    queryFn: async () => (await api.billing.registrationSettlementModes([encounterId]))[encounterId] ?? 'SELF_PAY',
    enabled: Boolean(encounterId) })
  useEffect(() => {
    if (registrationMode.data === 'MEDICAL_INSURANCE') setSettlementMode('MEDICAL_INSURANCE')
  }, [encounterId, registrationMode.data])
  const tabVisible = useTabVisible()
  const paymentOrders = useQuery({ queryKey: ['billing-payment-orders', statement.data?.accountId],
    queryFn: () => api.billing.paymentOrders(statement.data!.accountId), enabled: Boolean(statement.data?.accountId),
    refetchInterval: (query) => tabVisible && (query.state.data ?? []).some((value) =>
      ['CREATED', 'PENDING', 'PROCESSING', 'PARTIAL'].includes(value.status)) ? 2500 : false })
  useEffect(() => {
    const completed = [...(paymentOrders.data ?? [])]
      .filter((value) => ['SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED'].includes(value.status))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0]
    if (!completed) return
    const marker = `${completed.id}:${completed.status}:${completed.updatedAt}`
    if (completedPaymentMarker.current === marker) return
    completedPaymentMarker.current = marker
    if (completed.status === 'SUCCEEDED') setTimeout(() => { searchInputRef.current?.focus(); searchInputRef.current?.select() }, 80)
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: ['billing-worklist'] }),
      queryClient.invalidateQueries({ queryKey: ['billing-statement', encounterId] }),
    ])
  }, [encounterId, paymentOrders.data, queryClient])

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['billing-worklist'] }),
      queryClient.invalidateQueries({ queryKey: ['billing-statement', encounterId] }),
      queryClient.invalidateQueries({ queryKey: ['billing-payment-orders'] }),
      queryClient.invalidateQueries({ queryKey: ['billing-workspace-receipts', encounterId] }),
      queryClient.invalidateQueries({ queryKey: ['settlement-relief'] }),
      queryClient.invalidateQueries({ queryKey: [recentSettlementsQueryKey] }),
    ])
  }

  /** 重新选择患者前，自动撤销本就诊未付款的结算单（含医保试算）；已有收款或医保已正式结算的由后端保留。 */
  const hasDiscardableSettlement = cancellableSettlements(statement.data).length > 0
  const resetPatient = useMutation({
    mutationFn: async () => {
      if (!hasDiscardableSettlement) return []
      return api.billing.cancelUnpaidSettlements(encounterId, '收费员重新选择患者，自动取消未付款结算单')
    },
    onSuccess: (cancelled) => {
      if (cancelled.length) setScanNotice({ tone: 'info', text: `已取消 ${cancelled.length} 张未付款结算单，费用回到待结算` })
      void refresh()
      clearPatient()
    },
    onError: (failure) => setScanNotice({ tone: 'warning', text: `未能取消未付款结算单，请先处理后再重新选择：${failureText(failure, '请重试')}` }),
  })
  const handleResetPatient = useCallback(() => {
    if (!encounterId || !hasDiscardableSettlement) { clearPatient(); return }
    if (!resetPatient.isPending) resetPatient.mutate()
  }, [clearPatient, encounterId, hasDiscardableSettlement, resetPatient])

  const settlements = useMemo(() => statement.data?.settlements ?? [], [statement.data?.settlements])
  const receiptQueryKey = ['billing-workspace-receipts', encounterId, settlements.map((s) => s.id)]
  const receipts = useQuery({
    queryKey: receiptQueryKey,
    enabled: settlements.length > 0,
    queryFn: async () => {
      const entries = await Promise.all(settlements.map(async (settlement) => {
        const values = await api.billing.settlementReceipts(settlement.id)
        if (!Array.isArray(values)) throw new Error('票据查询返回无效结果')
        return [settlement.id, values] as const
      }))
      return Object.fromEntries(entries) as Record<string, ReceiptView[]>
    },
  })
  const settlementReceiptsMap = useMemo(() => receipts.isError ? {} : receipts.data ?? {}, [receipts.data, receipts.isError])

  const allCurrentReceipts = useMemo(() => {
    return Object.values(settlementReceiptsMap).flat()
  }, [settlementReceiptsMap])

  const handleOpenOrIssueReceipt = async (settlementId: string) => {
    if (!receipts.isSuccess || receipts.isFetching) {
      setScanNotice({ tone: 'warning', text: '请先成功查询已有票据，再办理开票。' })
      return
    }
    const existing = settlementReceiptsMap[settlementId]
    if (existing && existing.length > 0) {
      setActiveReceipt(existing[0])
      setFiscalModalOpen(true)
      return
    }
    try {
      setScanNotice({ tone: 'info', text: '正在向省财政电子票据平台申请开具电子票据...' })
      const issued = await api.billing.issueSettlementReceipt(settlementId, {
        idempotencyKey: `RCPT-${crypto.randomUUID()}`,
        receiptType: 'MEDICAL_E_INVOICE',
        issueChannel: 'CASHIER',
        payerName: selected?.residentName,
      })
      queryClient.setQueryData<Record<string, ReceiptView[]>>(receiptQueryKey, (prev) => ({
        ...prev,
        [settlementId]: [issued, ...(prev?.[settlementId] ?? []).filter((value) => value.id !== issued.id)],
      }))
      setActiveReceipt(issued)
      setFiscalModalOpen(true)
      setScanNotice({
        tone: issued.status === 'ISSUED' ? 'success' : issued.status === 'REQUESTED' ? 'info' : 'warning',
        text: issued.status === 'ISSUED'
          ? `财政电子票据已开具，票据号码：${issued.fiscalNumber || '未返回'}`
          : issued.errorMessage || (issued.status === 'REQUESTED' ? '票据开具处理中，尚未确认成功。' : '票据未开具成功，请核实处理结果。'),
      })
    } catch (err: unknown) {
      setScanNotice({
        tone: 'warning',
        text: failureText(err, '开具财政电子票据失败，请重试'),
      })
    }
  }

  const copySettlementNo = (settlementNo: string) => {
    void navigator.clipboard?.writeText(settlementNo).then(
      () => setScanNotice({ tone: 'success', text: `已复制结算单号 ${settlementNo}` }),
      () => setScanNotice({ tone: 'warning', text: '复制失败，请手动记录结算单号' }))
  }

  /** 底部“最近结算”的快捷操作：不依赖当前调入患者，直接按结算单查询或开具电子票据。 */
  const openRecentReceipt = async (record: Pick<SettlementRecord, 'id' | 'residentName'>) => {
    try {
      const existing = await api.billing.settlementReceipts(record.id)
      if (existing.length > 0) { setActiveReceipt(existing[0]); setFiscalModalOpen(true); return }
      setScanNotice({ tone: 'info', text: '正在向省财政电子票据平台申请开具电子票据...' })
      const issued = await api.billing.issueSettlementReceipt(record.id, {
        idempotencyKey: `RCPT-${crypto.randomUUID()}`, receiptType: 'MEDICAL_E_INVOICE', issueChannel: 'CASHIER',
        payerName: record.residentName,
      })
      setActiveReceipt(issued)
      setFiscalModalOpen(true)
      void queryClient.invalidateQueries({ queryKey: ['billing-settlement-summary-receipts', record.id] })
      setScanNotice({
        tone: issued.status === 'ISSUED' ? 'success' : issued.status === 'REQUESTED' ? 'info' : 'warning',
        text: issued.status === 'ISSUED' ? `财政电子票据已开具，票据号码：${issued.fiscalNumber || '未返回'}`
          : issued.errorMessage || (issued.status === 'REQUESTED' ? '票据开具处理中，尚未确认成功。' : '票据未开具成功，请核实处理结果。'),
      })
    } catch (failure) {
      setScanNotice({ tone: 'warning', text: failureText(failure, '电子票据查询或开具失败，请重试') })
    }
  }

  // 结算完成、患者离开待收费队列后，自动回到未调入患者的界面，直接接待下一位。
  const loadedEncounterRef = useRef('')
  /** 结算全部成功：留下摘要供核对找零，再回到未调入患者状态。 */
  const finishSettlement = useCallback((settlementId?: string) => {
    const capture = pendingCapture.current
    pendingCapture.current = null
    if (capture && settlementId) {
      setSettlementSummary({
        settlementId, ...patientIdentity.current, methodName: capture.methodName, tendered: capture.tendered,
        change: capture.tendered === undefined ? undefined : Math.max(0, Number((capture.tendered - capture.amount).toFixed(2))),
      })
    }
    setScanNotice({ tone: 'success', text: '结算已完成，请接待下一位患者' })
    clearPatient()
  }, [clearPatient])
  useEffect(() => {
    if (selected) {
      loadedEncounterRef.current = encounterId
      patientIdentity.current = { residentName: selected.residentName, encounterNo: selected.encounterNo }
      return
    }
    if (!encounterId || loadedEncounterRef.current !== encounterId || !worklist.data || worklist.isFetching) return
    loadedEncounterRef.current = ''
    const capture = pendingCapture.current
    finishSettlement(capture?.encounterId === encounterId ? capture.settlementId : undefined)
  }, [encounterId, finishSettlement, selected, worklist.data, worklist.isFetching])
  // 调入任何患者（双击、检索、扫码、读卡、链接带入）都回到待收银面板；上一位的实收记录同时作废。
  useEffect(() => {
    if (!encounterId) return
    setSettlementSummary(null)
    if (pendingCapture.current && pendingCapture.current.encounterId !== encounterId) pendingCapture.current = null
  }, [encounterId])

  const synchronize = useMutation({
    mutationFn: () => api.billing.synchronize(encounterId, `BIL-SYNC-${encounterId}-${Date.now()}`), onSuccess: refresh,
  })
  const fullySettledChargeIds = useMemo(() => {
    if (!statement.data) return new Set<string>()
    const ids = new Set<string>()

    const settledSettlements = statement.data.settlements.filter((s) =>
      s.settlementType === 'NORMAL' && s.status === 'SETTLED' && s.outstandingAmount <= 0)
    for (const s of settledSettlements) {
      for (const line of s.lines) {
        ids.add(line.chargeItemId)
      }
    }

    for (const inv of statement.data.invoices) {
      if (inv.paidAmount > 0 && inv.outstandingAmount <= 0) {
        for (const line of inv.lines) {
          ids.add(line.chargeItemId)
        }
      }
    }

    return ids
  }, [statement.data])

  const invoicedChargeIds = useMemo(() => {
    if (!statement.data) return new Set<string>()
    return new Set(statement.data.invoices.flatMap((inv) => inv.lines.map((line) => line.chargeItemId)))
  }, [statement.data])

  const activeCharges = useMemo(() => {
    if (!statement.data) return []
    return statement.data.charges.filter((c) => !fullySettledChargeIds.has(c.id))
  }, [statement.data, fullySettledChargeIds])

  const documentGroups = useMemo(() => {
    const map = new Map<string, BillingDocumentGroup>()

    for (const charge of activeCharges) {
      let docType: BillingDocumentGroup['docType'] = 'OTHER'
      let docNo = charge.requestCode || charge.sourceId || charge.id

      if (charge.sourceType.startsWith('MEDICATION')) {
        docType = 'PRESCRIPTION'
        docNo = charge.requestCode || `CF-${charge.sourceId}`
      } else if (charge.sourceType.startsWith('SERVICE')) {
        docType = 'SERVICE'
        docNo = charge.requestCode || `EX-${charge.sourceId}`
      } else if (charge.sourceType === 'DIRECT_VISIT_SERVICE') {
        docType = 'SERVICE'
      } else if (charge.sourceType === 'REGISTRATION') {
        docType = 'REGISTRATION'
        docNo = charge.requestCode || `GH-${charge.sourceId}`
      }

      const groupKey = `${docType}_${docNo}_${charge.ordering?.departmentId ?? ""}_${charge.ordering?.practitionerId ?? ""}`
      let group = map.get(groupKey)
      if (!group) {
        // 处方有效期由后端按机构参数判定，前端不再使用本机时钟。
        const isExpired = docType === 'PRESCRIPTION' && charge.prescriptionExpired === true
        group = {
          id: groupKey,
          docType,
          docNo,
          occurredAt: charge.occurredAt,
          isExpired,
          charges: [],
          totalAmount: 0,
          uninvoicedAmount: 0,
          invoicedCount: 0,
          uninvoicedCount: 0,
          orderingDepartmentName: charge.ordering?.departmentName,
          orderingDoctorName: charge.ordering?.doctorName,
          icon: resolveChargeIcon(charge),
        }
        map.set(groupKey, group)
      }

      group.charges.push(charge)
      if (group.icon !== resolveChargeIcon(charge)) group.icon = 'file-text'
      group.totalAmount += charge.totalAmount
      if (invoicedChargeIds.has(charge.id)) {
        group.invoicedCount += 1
      } else {
        group.uninvoicedCount += 1
        group.uninvoicedAmount += charge.totalAmount
      }
    }

    return Array.from(map.values())
  }, [activeCharges, invoicedChargeIds])

  const [selectedChargeIds, setSelectedChargeIds] = useState<Set<string>>(new Set())
  const [collapsedDocIds, setCollapsedDocIds] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!statement.data) {
      setSelectedChargeIds(new Set())
      return
    }
    const uninvoiced = activeCharges
      .filter((c) => !invoicedChargeIds.has(c.id))
      .map((c) => c.id)
    setSelectedChargeIds(new Set(uninvoiced))
  }, [statement.data?.accountId, statement.data?.revision, activeCharges, invoicedChargeIds])

  const toggleCharge = (id: string) => {
    // 检查申请的多行收费须整单结算：勾选或取消一行时同步同一申请的其余未结算行。
    const lineIds = orderChargeLineIds(activeCharges.filter((c) => !invoicedChargeIds.has(c.id)), id)
    setSelectedChargeIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) lineIds.forEach((lineId) => next.delete(lineId))
      else lineIds.forEach((lineId) => next.add(lineId))
      return next
    })
  }

  const toggleDocumentGroup = (group: BillingDocumentGroup) => {
    const uninvoicedInGroup = group.charges.filter((c) => !invoicedChargeIds.has(c.id)).map((c) => c.id)
    const allSelected = uninvoicedInGroup.length > 0 && uninvoicedInGroup.every((id) => selectedChargeIds.has(id))
    setSelectedChargeIds((prev) => {
      const next = new Set(prev)
      if (allSelected) {
        uninvoicedInGroup.forEach((id) => next.delete(id))
      } else {
        uninvoicedInGroup.forEach((id) => next.add(id))
      }
      return next
    })
  }

  const selectAllUninvoiced = () => {
    const uninvoiced = activeCharges.filter((c) => !invoicedChargeIds.has(c.id)).map((c) => c.id)
    setSelectedChargeIds(new Set(uninvoiced))
  }

  const invertSelection = () => {
    const uninvoiced = activeCharges.filter((c) => !invoicedChargeIds.has(c.id)).map((c) => c.id)
    setSelectedChargeIds((prev) => {
      const next = new Set<string>()
      uninvoiced.forEach((id) => {
        if (!prev.has(id)) next.add(id)
      })
      return next
    })
  }

  const toggleDocCollapse = (docId: string) => {
    setCollapsedDocIds((prev) => {
      const next = new Set(prev)
      if (next.has(docId)) next.delete(docId)
      else next.add(docId)
      return next
    })
  }

  const selectedChargesAmount = useMemo(() => {
    const total = activeCharges
      .filter((c) => selectedChargeIds.has(c.id) && !invoicedChargeIds.has(c.id))
      .reduce((sum, c) => sum + c.totalAmount, 0)
    // Match the ledger's six decimal places, so offsetting decimal amounts remain exactly zero.
    return Number(total.toFixed(6))
  }, [activeCharges, selectedChargeIds, invoicedChargeIds])

  const totalUninvoicedCount = useMemo(() => {
    return activeCharges.filter((c) => !invoicedChargeIds.has(c.id)).length
  }, [activeCharges, invoicedChargeIds])

  const canInvoice = selectedChargeIds.size > 0

  const payableSettlements = useMemo(() => statement.data?.settlements.filter((settlement) =>
    settlement.settlementType === 'NORMAL' && settlement.outstandingAmount > 0) ?? [], [statement.data])

  const settlementOptions = useMemo(() => [
    ...(canInvoice && statement.data && selectedChargesAmount >= 0 ? [{
      id: draftSettlementId,
      code: `本次勾选结算 (${selectedChargeIds.size} 项)`,
      outstandingAmount: selectedChargesAmount,
      currencyCode: statement.data.currencyCode,
      insuranceReady: false,
      insurancePreparationAllowed: true,
    }] : []),
    ...payableSettlements.map((settlement) => ({
      id: settlement.id, code: settlement.settlementNo, outstandingAmount: settlement.outstandingAmount,
      currencyCode: settlement.currencyCode,
      insuranceReady: insuranceSettlementReady(settlement), insurancePreparationAllowed: false,
      insuranceAmount: settlement.insuranceAmount,
      personalAccountAmount: settlement.tenders.filter((value) => value.tenderType === 'PERSONAL_ACCOUNT')
        .reduce((sum, value) => sum + value.amount, 0),
      otherFundAmount: settlement.otherAmount,
    })),
  ], [canInvoice, selectedChargeIds.size, selectedChargesAmount, payableSettlements, statement.data])

  const insuranceTarget = (settlementId: string, current = statement.data): InsuranceResultTarget =>
    requireInsuranceTarget(current, settlementId, { encounterId, accountId: selected?.accountId ?? '',
      organizationId: clinicalContext.organization.id, departmentId: clinicalContext.department.id })

  // 新结算单开具时已执行医保前减免，或自费患者可享受医保后减免时，暂停收款，由收费员核对或确认减免后再收。
  const reliefInterruption = async (settlementId: string, outstandingAmount: number, expectedAmount: number) => {
    if (expectedAmount - outstandingAmount > 0.005) {
      return `已执行惠民减免，应收由 ${money(expectedAmount, statement.data?.currencyCode)} 调整为 ${money(outstandingAmount, statement.data?.currencyCode)}，请核对后再收款。`
    }
    if (settlementMode !== 'SELF_PAY') return null
    // 人工核准属酌情减免，不阻断收款；只在存在可自动执行的减免时暂停。
    const available = actionableRelief(await api.relief.settlementRelief(settlementId))
      .filter((value) => value.status === 'APPLIED')
    return available.length
      ? `患者可享受惠民减免（${available.map((value) => value.policyName).join('、')}），请在“惠民减免”中确认后再收款。`
      : null
  }
  // 医保正式结算 -> 提交已核定的人工减免 -> 以结算单实际待收为准返回应收款金额。
  // 重试时医保已结算由后端幂等返回；减免已提交过的 claim 不重复提交。
  const settleInsuranceWithRelief = async (settlementId: string, amount: number, roundingAdjustment: number,
    session: ReturnType<typeof captureInsuranceSession>) => {
    if (!insuranceClaimView) throw new Error('医保结果未确认：试算申请已失效，请重新试算。')
    const claim = insuranceClaimView
    // Patient-payment rounding can update the settlement after the claim was finalized; retries verify the claim amount.
    const target = insuranceTarget(settlementId)
    requireClaimTarget(claim, target)
    const plan = reliefPlanRef.current?.settlementId === settlementId ? reliefPlanRef.current : null
    const estimate = plan ? plan.autoEstimate + plan.manualEstimate : 0
    const settledClaim = await settleInsuranceClaim(api.billing, claim, target, session.check)
    setInsuranceClaimView(settledClaim)
    const expected = Math.max(0, Number((settledClaim.patientCashAmount - estimate).toFixed(2)))
    if (!Number.isFinite(roundingAdjustment) || Math.abs(amount - roundingAdjustment - expected) > 0.005) {
      throw new Error('医保已结算，自付金额与试算不一致，请刷新结算余额后收款。')
    }
    if (plan?.manual.length && !submittedReliefClaims.current.has(claim.claimId)) {
      try {
        await api.relief.confirmSettlementRelief(settledClaim.settlementId, plan.manual)
      } catch (err: unknown) {
        throw new Error(`医保已结算，惠民减免提交失败：${errorMessage(err)}，请重试`)
      }
      submittedReliefClaims.current.add(claim.claimId)
    }
    session.check()
    const current = await api.billing.settlement(settledClaim.settlementId)
    session.check()
    const actual = current.outstandingAmount
    if (Math.abs(actual - expected) > 0.01) {
      throw new Error(`医保已结算并执行惠民减免，待收为 ${money(actual, statement.data?.currencyCode)}，与预期 ${money(expected, statement.data?.currencyCode)} 不一致，请核对后再收款。`)
    }
    const payAmount = Math.abs(actual - expected) <= 0.005 ? amount : Number((actual + roundingAdjustment).toFixed(2))
    return { settledClaim, payAmount }
  }

  const handlePreSettleInsurance = async (targetSettlementId: string, fromCredentialDialog = false) => {
    const session = captureInsuranceSession()
    let finalSettlementId = targetSettlementId
    let currentStatement = statement.data
    setIsPreSettlingInsurance(true)
    try {
      session.check()
      if (finalSettlementId === draftSettlementId) {
        setCheckoutStage('CREATING_SETTLEMENT')
        const idempotencySuffix = crypto.randomUUID()
        const invoice = await api.billing.issueInvoice(
          statement.data!.accountId,
          `INV-CHS-${idempotencySuffix}`,
          undefined,
          Array.from(selectedChargeIds),
          'CASHIER', 'CASHIER-WEB', settlementMode,
        )
        session.check()
        const updatedStatement = await api.billing.statement(encounterId)
        session.check()
        currentStatement = updatedStatement
        const createdSettlement = updatedStatement.settlements.find((value) =>
          value.legacyInvoiceId === invoice.id && value.settlementType === 'NORMAL')
        if (!createdSettlement) throw new Error('结算单已生成，但暂未读取到结算信息，请重试。')
        finalSettlementId = createdSettlement.id
      }

      session.check()
      const target = insuranceTarget(finalSettlementId, currentStatement)
      let keys = preSettlementKeys.current.get(api)
      if (!keys) { keys = new Map(); preSettlementKeys.current.set(api, keys) }
      const key = keys.get(finalSettlementId) ?? `PRE-CHS-${crypto.randomUUID()}`
      keys.set(finalSettlementId, key)
      const preResult = await preSettleInsurance(api.billing, target, key, session.check)
      setInsuranceClaimView(preResult)
      setCredentialDialog(null)
      await refresh()
      return preResult
    } catch (err: unknown) {
      if (!session.isCurrent()) return null
      if (isInsuranceCredentialError(err)) {
        // 凭证失效/未读取：弹窗读取医保凭证，验证后自动继续试算。
        // 草稿已开具结算单时先刷新账单，保证重试时能找到该结算单。
        if (finalSettlementId !== targetSettlementId) await refresh().catch(() => undefined)
        if (!session.isCurrent()) return null
        setCredentialDialog({ settlementId: finalSettlementId, error: fromCredentialDialog ? failureText(err, '') : undefined })
        setInsuranceClaimView(null)
        return null
      }
      setCredentialDialog(null)
      setScanNotice({
        tone: 'warning',
        text: failureText(err, '医保预结算失败，请重试'),
      })
      setInsuranceClaimView(null)
      return null
    } finally {
      if (session.isCurrent()) { setIsPreSettlingInsurance(false); setCheckoutStage('IDLE') }
    }
  }

  const checkout = useMutation({
    mutationFn: async (command: SettlementPaymentCommand) => {
      const session = captureInsuranceSession()
      session.check()
      let settlementId = command.settlementId
      const capture = {
        encounterId, settlementId: settlementId === draftSettlementId ? undefined : settlementId,
        methodName: paymentMethods.options.find((value) => value.code === command.paymentMethodCode)?.name,
        tendered: command.cashTendered, amount: command.amount,
      }
      pendingCapture.current = capture

      // 医保模式且已试算：先执行医保正式结算 (2207)
      if (settlementMode === 'MEDICAL_INSURANCE' && insuranceClaimView) {
        setCheckoutStage('CREATING_PAYMENT')
        if (!Number.isFinite(command.amount) || command.amount < 0) throw new Error('收款金额无效，请重新核实。')
        const { settledClaim, payAmount } = await settleInsuranceWithRelief(command.settlementId, command.amount,
          command.roundingAdjustment ?? 0, session)
        Object.assign(capture, { settlementId: settledClaim.settlementId, amount: payAmount })

        // 若有现金自付且选择了现金等方式支付：
        if (payAmount > 0 && command.paymentMethodCode) {
          return api.billing.createPaymentOrder(settledClaim.settlementId, {
            idempotencyKey: command.idempotencyKey,
            businessScene: 'OUTPATIENT',
            paymentSceneCode: 'CASHIER',
            paymentMethodCode: command.paymentMethodCode,
            amount: payAmount,
            roundingAdjustment: command.roundingAdjustment,
            terminalCode: 'CASHIER-WEB',
          })
        }
        return settledClaim
      }

      if (settlementId === draftSettlementId) {
        setCheckoutStage('CREATING_SETTLEMENT')
        const invoice = await api.billing.issueInvoice(
          statement.data!.accountId,
          `INV-${command.idempotencyKey.replace(/^PAY-/, '')}`,
          undefined,
          Array.from(selectedChargeIds),
          'CASHIER', 'CASHIER-WEB', settlementMode,
        )
        if (command.amount <= 0) return invoice
        const updatedStatement = await api.billing.statement(encounterId)
        const createdSettlement = updatedStatement.settlements.find((value) =>
          value.legacyInvoiceId === invoice.id && value.settlementType === 'NORMAL')
        if (!createdSettlement) throw new Error('结算单已生成，但暂未读取到支付信息，请刷新后继续。')
        settlementId = createdSettlement.id
        capture.settlementId = settlementId
        const interruption = await reliefInterruption(createdSettlement.id, createdSettlement.outstandingAmount,
          selectedChargesAmount)
        if (interruption) throw new Error(interruption)
      }
      if (command.amount <= 0) return api.billing.settlement(settlementId)
      setCheckoutStage('CREATING_PAYMENT')
      return api.billing.createPaymentOrder(settlementId, {
        idempotencyKey: command.idempotencyKey, businessScene: 'OUTPATIENT', paymentSceneCode: 'CASHIER',
        paymentMethodCode: command.paymentMethodCode, amount: command.amount,
        roundingAdjustment: command.roundingAdjustment, terminalCode: 'CASHIER-WEB',
      })
    },
    onError: (failure) => {
      pendingCapture.current = null
      // 医保平台已丢失本次就诊登记：清掉旧试算，再点“执行医保预结算”由后端重新登记并试算。
      if (isInsuranceVisitRegistrationStale(failure)) {
        setInsuranceClaimView(null)
        setScanNotice({ tone: 'warning', text: '医保平台上的就诊登记已失效，请重新执行医保预结算（将自动重新登记）' })
      }
    },
    onSettled: async () => {
      try { await refresh() } finally { setCheckoutStage('IDLE') }
    },
  })
  // 本次收款对应的结算单已结清，且无待付结算单、无未结清费用、无处理中的支付订单，才算全部成功。
  useEffect(() => {
    const capture = pendingCapture.current
    if (!capture || capture.encounterId !== encounterId || !statement.data || checkout.isPending) return
    const normal = statement.data.settlements.filter((value) => value.settlementType === 'NORMAL')
    const target = capture.settlementId ? normal.find((value) => value.id === capture.settlementId)
      : normal.filter((value) => value.status === 'SETTLED').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    if (!target || target.status !== 'SETTLED' || target.outstandingAmount > 0) return
    if (payableSettlements.length > 0 || activeCharges.length > 0) return
    if ((paymentOrders.data ?? []).some((value) => ['CREATED', 'PENDING', 'PROCESSING', 'PARTIAL'].includes(value.status))) return
    finishSettlement(target.id)
  }, [activeCharges, checkout.isPending, encounterId, finishSettlement, paymentOrders.data, payableSettlements, statement.data])

  const cancelPaymentOrder = useMutation({
    mutationFn: (paymentOrderId: string) => api.billing.cancelPaymentOrder(paymentOrderId),
    onSuccess: refresh,
  })
  const recoverPaymentOrder = useMutation({
    mutationFn: (paymentOrderId: string) => api.billing.queryPaymentOrder(paymentOrderId),
    onSuccess: refresh,
  })

  const handleInitiateScanPay = async (command: {
    settlementId: string
    paymentMethodCode: string
    paymentMethodName: string
    amount: number
  }) => {
    const session = captureInsuranceSession()
    let finalSettlementId = command.settlementId
    let finalSettlementCode = settlementOptions.find((s) => s.id === command.settlementId)?.code
    let scanAmount = command.amount

    if (settlementMode === 'MEDICAL_INSURANCE' && insuranceClaimView) {
      setCheckoutStage('CREATING_PAYMENT')
      try {
        session.check()
        if (!Number.isFinite(command.amount) || command.amount < 0) throw new Error('收款金额无效，请重新核实。')
        const { settledClaim, payAmount } = await settleInsuranceWithRelief(command.settlementId, command.amount, 0, session)
        finalSettlementId = settledClaim.settlementId
        scanAmount = payAmount
      } catch (err: unknown) {
        if (!session.isCurrent()) return
        await refresh().catch(() => undefined)
        setScanNotice({
          tone: 'warning',
          text: failureText(err, '医保结算失败，无法发起自付收款'),
        })
        setCheckoutStage('IDLE')
        return
      }
    } else if (finalSettlementId === draftSettlementId) {
      setCheckoutStage('CREATING_SETTLEMENT')
      try {
        const idempotencySuffix = crypto.randomUUID()
        const invoice = await api.billing.issueInvoice(
          statement.data!.accountId,
          `INV-${idempotencySuffix}`,
          undefined,
          Array.from(selectedChargeIds),
          'CASHIER', 'CASHIER-WEB', settlementMode,
        )
        session.check()
        const updatedStatement = await api.billing.statement(encounterId)
        session.check()
        const createdSettlement = updatedStatement.settlements.find((value) =>
          value.legacyInvoiceId === invoice.id && value.settlementType === 'NORMAL')
        if (!createdSettlement) throw new Error('结算单已生成，但暂未读取到支付信息，请刷新后继续。')
        finalSettlementId = createdSettlement.id
        finalSettlementCode = createdSettlement.settlementNo
        const interruption = await reliefInterruption(createdSettlement.id, createdSettlement.outstandingAmount,
          selectedChargesAmount)
        session.check()
        if (interruption) {
          await refresh()
          throw new Error(interruption)
        }
      } catch (err: unknown) {
        setScanNotice({
          tone: 'warning',
          text: failureText(err, '生成结算单失败，请重试'),
        })
        return
      } finally {
        setCheckoutStage('IDLE')
      }
    }

    if (!session.isCurrent()) return
    setCheckoutStage('IDLE')
    setScanModalState({
      open: true,
      settlementId: finalSettlementId,
      settlementCode: finalSettlementCode,
      paymentMethodCode: command.paymentMethodCode,
      paymentMethodName: command.paymentMethodName,
      amount: scanAmount,
    })
  }

  useBarcodeScanner({
    onScan: (scannedText) => {
      const code = scannedText.trim().toLowerCase()
      if (!code) return
      const target = settlementItems.find((item) => {
        const encNo = (item.encounterNo || '').toLowerCase()
        const healthNo = (item.healthRecordNo || '').toLowerCase()
        const resId = (item.residentId || '').toLowerCase()
        const encId = (item.encounterId || '').toLowerCase()
        return encNo === code || healthNo === code || resId === code || encId === code
          || (code.length >= 8 && encNo.includes(code))
      })
      if (target) {
        setEncounterId(target.encounterId)
        setScanNotice({
          tone: 'success',
          text: `已扫码定位患者：${target.residentName}（就诊号 ${target.encounterNo}）`,
        })
      } else {
        const settledMatch = (worklist.data ?? []).find((item) => {
          const encNo = (item.encounterNo || '').toLowerCase()
          const healthNo = (item.healthRecordNo || '').toLowerCase()
          return encNo === code || healthNo === code
        })
        if (settledMatch) {
          setScanNotice({
            tone: 'warning',
            text: `已识别就诊 ${settledMatch.encounterNo}（${settledMatch.residentName}），该就诊已完成结算平账。`,
          })
        } else if (/^[a-z0-9]{16,}$/i.test(scannedText.trim())) {
          // 扫码枪读到的电子医保码/卡号：打开凭证弹窗预填，由收费员确认读取后调入患者。
          insuranceReader.open('CODE', scannedText.trim())
        } else {
          setScanNotice({
            tone: 'warning',
            text: `未在待收费队列中找到条码 [${scannedText}] 对应的患者。`,
          })
        }
      }
    },
    enabled: Boolean(worklist.data && worklist.data.length > 0),
  })

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const isInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')

      if (e.key === 'F1') {
        e.preventDefault()
        handleResetPatient()
        return
      }

      if (e.key === 'F2') {
        e.preventDefault()
        if (!settlementItems.length) return
        const currentIdx = settlementItems.findIndex((item) => item.encounterId === encounterId)
        const nextIdx = currentIdx < settlementItems.length - 1 ? currentIdx + 1 : 0
        setEncounterId(settlementItems[nextIdx].encounterId)
        return
      }

      // 未载入患者时方向键只用于队列高亮（由队列自身处理），不自动载入；已被队列处理的按键也不重复切换。
      if (!isInput && !e.defaultPrevented && encounterId && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        if (!settlementItems.length) return
        e.preventDefault()
        const currentIdx = settlementItems.findIndex((item) => item.encounterId === encounterId)
        if (e.key === 'ArrowDown') {
          const nextIdx = currentIdx < settlementItems.length - 1 ? currentIdx + 1 : 0
          setEncounterId(settlementItems[nextIdx].encounterId)
        } else {
          const prevIdx = currentIdx > 0 ? currentIdx - 1 : settlementItems.length - 1
          setEncounterId(settlementItems[prevIdx].encounterId)
        }
        return
      }

    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [encounterId, handleResetPatient, settlementItems])

  // 凭证调入：按档案定位到患者后，在待收费队列中按 residentId 匹配并载入（多条取最新）。
  const handleResidentLocated = (resident: { id: string; fullName: string }) => {
    const matches = settlementItems.filter((item) => item.residentId === resident.id)
    if (!matches.length) return '该患者当前没有待收费业务'
    const latest = matches.reduce((best, item) =>
      ((item.latestOccurredAt ?? '') > (best.latestOccurredAt ?? '') ? item : best))
    setEncounterId(latest.encounterId)
    setPatientLookup('')
    setScanNotice({
      tone: 'success',
      text: `已通过医保凭证调入：${resident.fullName}${matches.length > 1 ? `（共 ${matches.length} 条待收费就诊，已载入最新一条）` : ''}`,
    })
    return undefined
  }
  // 读社保卡/医保码调入患者；主检索框或扫码枪读到未匹配的凭证码时同样打开并预填（需点读取）。
  const insuranceReader = useInsuranceMediaReader(api, ({ resident }) => handleResidentLocated(resident))

  const error = worklist.error || paymentMethods.error || statement.error || paymentOrders.error
    || synchronize.error || checkout.error || recoverPaymentOrder.error || cancelPaymentOrder.error
  const currency = statement.data?.currencyCode ?? selected?.currencyCode ?? 'CNY'
  const timelineCount = (statement.data?.invoices.length ?? 0) + (statement.data?.payments.length ?? 0)
    + allCurrentReceipts.length

  return <div className="billing-page">
    <PageHeader compact eyebrow="收费管理" title="收费结算" description="处理费用核对、结算和患者收款。" />
    {error && <Alert>{errorMessage(error)}</Alert>}
    {credentialDialog && selected && <InsuranceCredentialDialog api={api} residentId={selected.residentId} patientName={selected.residentName}
      busy={isPreSettlingInsurance} error={credentialDialog.error}
      onVerified={() => { void handlePreSettleInsurance(credentialDialog.settlementId, true) }}
      onCancel={() => {
        setCredentialDialog(null)
        setScanNotice({ tone: 'info', text: '未读取医保凭证，未执行试算' })
      }} />}
    {insuranceReader.dialog}
    <SettlementExceptionBanner items={settlementExceptions.data ?? []} onOpen={() => navigate('/billing/exceptions')} />
    {scanNotice && <Alert tone={scanNotice.tone} onDismiss={() => setScanNotice(null)}>{scanNotice.text}</Alert>}
    {worklist.isPending ? <LoadingState label="正在加载收费队列…" /> : <div className="billing-workspace-scroll">
      <div className="billing-workspace">
      <BillingQueue title={`待收费患者 (${settlementItems.length})`} items={settlementItems} selectedId={encounterId} openOnDoubleClick
        onSelect={setEncounterId}
        action={
          <Button
            variant="text"
            onClick={() => void refresh()}
            busy={worklist.isPending}
            title="刷新待收费列表"
            aria-label="刷新待收费列表"
          >
            <Icon name="refresh" />
          </Button>
        }
        emptyTitle="暂无待收费患者" emptyCopy="当前没有待计费、待结算或待收款业务。"
        keyword={patientLookup} onKeywordChange={setPatientLookup} showSearch={false} />
      <main className="billing-main-workspace">
        <section className={`billing-patient-strip ${selected ? 'has-patient' : ''}`}>
          {selected ? (
            <div className="billing-patient-identity">
              <span className={`resident-avatar billing-patient-identity__avatar ${selected.gender?.toLowerCase() || ''}`}>
                {selected.residentName?.slice(-1) || '患'}
              </span>
              <div className="billing-patient-identity__content">
                <div className="billing-patient-identity__header">
                  <strong className="billing-patient-identity__name">{selected.residentName || '姓名未提供'}</strong>
                  <span className="billing-patient-identity__tag">
                    {selected.genderText ?? '未知'}
                    {selected.birthDate ? ` · ${age(selected.birthDate)} 岁` : ''}
                  </span>
                  <span className={`billing-patient-identity__mode-badge ${settlementMode === 'MEDICAL_INSURANCE' ? 'is-insurance' : 'is-selfpay'}`}>
                    <Icon name={settlementMode === 'MEDICAL_INSURANCE' ? 'check' : 'billing'} />
                    {settlementMode === 'MEDICAL_INSURANCE' ? '医保结算' : '自费结算'}
                  </span>
                  {selected.birthDate && age(selected.birthDate) >= 65 && (
                    <span className="billing-patient-identity__senior-badge">
                      <Icon name="check" /> 65岁以上老年优待
                    </span>
                  )}
                </div>
                <div className="billing-patient-identity__meta">
                  <span><small>就诊号：</small><code>{selected.encounterNo || '未登记'}</code></span>
                  <span><small>健康档案号：</small><code>{selected.healthRecordNo || '未登记'}</code></span>
                  <span><small>当前门诊科室：</small><code>{clinicalContext.department.name}</code></span>
                </div>
              </div>
              <Button
                className="billing-patient-reset"
                size="sm"
                variant="secondary"
                disabled={checkout.isPending || isPreSettlingInsurance}
                busy={resetPatient.isPending}
                title={hasDiscardableSettlement ? '自动取消未付款结算单（含医保试算），费用回到待结算' : undefined}
                onClick={handleResetPatient}
              >
                <Icon name="refresh" />
                <span>{hasDiscardableSettlement ? '放弃结算并重选' : '重新选择'}</span>
              </Button>
            </div>
          ) : (
            <div className="billing-patient-lookup-bar">
              <div className="billing-patient-lookup__control">
                <SearchField inputRef={searchInputRef} label="患者检索" value={patientLookup}
                  placeholder="输入姓名 / 就诊卡号 / 医保码快速检索并按回车确认 (F1)"
                  onChange={setPatientLookup}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    const code = patientLookup.trim().toLowerCase()
                    const match = settlementItems.find((item) => !code || [item.residentName, item.encounterNo,
                      item.healthRecordNo, item.residentId].some((value) => value?.toLowerCase().includes(code)))
                    if (match) {
                      setEncounterId(match.encounterId)
                    } else if (/^[a-z0-9]{16,}$/i.test(patientLookup.trim())) {
                      // 队列无匹配且像扫码得到的电子医保码/卡号：打开凭证弹窗预填，由收费员确认读取。
                      insuranceReader.open('CODE', patientLookup.trim())
                    }
                  }} />
              </div>
              <InsuranceMediaButtons onRead={insuranceReader.open} />
              <div className="billing-patient-placeholder">
                <Icon name="residents" />
                <span>可双击左侧待收费队列调入患者，输入关键字回车定位，或读取社保卡 / 医保码调入</span>
              </div>
            </div>
          )}
        </section>

        <div className="billing-workbench">
      <Panel className="billing-statement">
        <PanelHead title="费用明细与单据"
          meta={statement.data && (
            documentGroups.length > 0
              ? `共 ${documentGroups.length} 张单据 · ${activeCharges.length} 项费用`
              : statement.data.charges.length > 0
                ? '全部费用已结算完毕'
                : '无费用事项'
          )}
          actions={<div className="billing-section-head__actions billing-selection-toolbar">
            {selected?.status === 'PENDING_CHARGE' && (
              <Button size="sm" onClick={() => synchronize.mutate()} busy={synchronize.isPending}>同步计费</Button>
            )}
            {statement.data && totalUninvoicedCount > 0 && (
              <div className="billing-selection-actions">
                <label className="billing-check-all-label">
                  <input
                    type="checkbox"
                    checked={selectedChargeIds.size === totalUninvoicedCount && totalUninvoicedCount > 0}
                    onChange={() => {
                      if (selectedChargeIds.size === totalUninvoicedCount) setSelectedChargeIds(new Set())
                      else selectAllUninvoiced()
                    }}
                  />
                  <span>全选待结</span>
                </label>
                <Button variant="secondary" size="sm" onClick={invertSelection}>反选</Button>
                <span className="billing-selection-summary">
                  已勾选总金额 <strong className="billing-selection-summary__amount">{money(selectedChargesAmount, currency)}</strong>
                  <span> · {selectedChargeIds.size} / {totalUninvoicedCount} 项</span>
                </span>
              </div>
            )}
          </div>} />
        {!selected ? (
          <EmptyState icon="file-text" title="请选择待收费患者" copy="在左侧待收费列表中选择患者后查看费用明细及办理结算。" />
        ) : !selected.accountId ? (
          <EmptyState icon="billing" tone="warning" title="尚未形成费用账户"
            copy="同步本次就诊的收费来源后即可结算。"
            action={<Button onClick={() => synchronize.mutate()} busy={synchronize.isPending}>生成收费事项</Button>} />
        ) : statement.isLoading ? (
          <LoadingState label="正在加载费用明细…" />
        ) : statement.error ? (
          <Alert>{errorMessage(statement.error)}</Alert>
        ) : statement.data && documentGroups.length === 0 ? (
          <>
            <EmptyState
              icon="success"
              tone="success"
              title="本次就诊费用已全部结清"
              copy="当前无未结或待缴款项目。可在下方“结算与支付记录”中查看明细、原件及开具财政电子票据。"
            />
            {timelineCount > 0 && <details className="billing-history-panel">
              <summary><span>结算与支付记录 · {timelineCount} 条</span><Icon name="chevron-down" /></summary>
              <BillingTimeline
                invoices={statement.data.invoices}
                payments={statement.data.payments}
                receipts={allCurrentReceipts}
                currency={currency}
                onViewReceipt={(receipt) => {
                  setActiveReceipt(receipt)
                  setFiscalModalOpen(true)
                }}
              />
            </details>}
          </>
        ) : statement.data ? (
          <>
            <section className="billing-table-section">
              <div className="billing-table-wrap">
                <DataTable compact className="billing-table--grouped" aria-label="费用明细与单据">
                  <thead>
                    <tr>
                      <th className={tableCellClass('control')} style={{ width: '48px' }} aria-label="选择项目"></th>
                      <th style={{ width: '110px' }}>费用归并</th>
                      <th>项目名称</th>
                      <th className={tableCellClass('numeric')} style={{ width: '90px' }}>数量</th>
                      <th className={tableCellClass('numeric')} style={{ width: '100px' }}>单价</th>
                      <th className={tableCellClass('numeric')} style={{ width: '110px' }}>金额</th>
                      <th style={{ width: '170px' }}>开单时间</th>
                      <th className={tableCellClass('status')} style={{ width: '110px' }}>结算状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {documentGroups.map((group) => {
                      const uninvoicedCharges = group.charges.filter((c) => !invoicedChargeIds.has(c.id))
                      const isCollapsed = collapsedDocIds.has(group.id)
                      const allGroupSelected = uninvoicedCharges.length > 0 && uninvoicedCharges.every((c) => selectedChargeIds.has(c.id))
                      const someGroupSelected = uninvoicedCharges.some((c) => selectedChargeIds.has(c.id)) && !allGroupSelected
                      const isPendingPayment = group.uninvoicedCount === 0

                      return (
                        <Fragment key={group.id}>
                          <tr className={`billing-doc-group-row ${isPendingPayment ? 'is-pending-payment' : ''}`}>
                            <td colSpan={8}>
                              <div className="billing-doc-group-row__content">
                                <div className="billing-doc-group-row__meta">
                                  {group.uninvoicedCount > 0 ? (
                                    <input
                                      type="checkbox"
                                      aria-label={`勾选单据 ${group.docNo}`}
                                      checked={allGroupSelected}
                                      ref={(el) => { if (el) el.indeterminate = someGroupSelected }}
                                      onChange={() => toggleDocumentGroup(group)}
                                    />
                                  ) : (
                                    <span className="billing-doc-group-row__selection-spacer" aria-hidden="true" />
                                  )}
                                  <span className={`billing-doc-type-icon billing-doc-type-icon--${group.docType.toLowerCase()}`} data-icon={group.icon}>
                                    <Icon name={group.icon} />
                                  </span>
                                  <div className="billing-doc-card__titles" aria-label="开单科室 / 开单医生">
                                    <strong title="开单科室">{group.orderingDepartmentName || '科室未记录'}</strong>
                                    <span aria-hidden="true">/</span>
                                    <span title="开单医生">{group.orderingDoctorName || '医生未记录'}</span>
                                    {group.charges.length > 1 && (
                                      <StatusBadge tone="neutral">{group.charges.length} 项明细</StatusBadge>
                                    )}
                                  </div>
                                  {group.isExpired && (
                                    <StatusBadge tone="warning">处方已过有效期</StatusBadge>
                                  )}
                                </div>
                                <div className="billing-doc-card__right">
                                  <span className="billing-doc-card__amount">
                                    小计 <strong>{money(group.totalAmount, currency)}</strong>
                                  </span>
                                  <Button variant="text"
                                    aria-expanded={!isCollapsed}
                                    onClick={() => toggleDocCollapse(group.id)}
                                    aria-label={isCollapsed ? '展开单据明细' : '折叠单据明细'}
                                  >
                                    <Icon name={isCollapsed ? 'chevron-down' : 'chevron-up'} />
                                  </Button>
                                </div>
                              </div>
                            </td>
                          </tr>

                          {!isCollapsed && group.charges.map((charge) => {
                            const isInvoiced = invoicedChargeIds.has(charge.id)
                            const isSelected = selectedChargeIds.has(charge.id)
                            const category = resolveChargeCategory(charge)

                            return (
                              <tr key={charge.id} className={`billing-item-row ${isSelected && !isInvoiced ? 'is-selected' : ''}`}>
                                <td className={tableCellClass('control')}>
                                  {!isInvoiced ? (
                                    <input
                                      type="checkbox"
                                      aria-label={`勾选项目 ${charge.itemName}`}
                                      checked={isSelected}
                                      onChange={() => toggleCharge(charge.id)}
                                    />
                                  ) : (
                                    <span aria-hidden="true">—</span>
                                  )}
                                </td>
                                <td>
                                  {category.name ? (
                                    <StatusBadge tone={category.tone || 'neutral'}>{category.name}</StatusBadge>
                                  ) : (
                                    '-'
                                  )}
                                </td>
                                <td>
                                  <div className="billing-table-item-name">
                                    <div className="billing-table-item-main">
                                      <strong className="billing-table-item-title">
                                        {formatItemDisplayName(charge.itemName, charge.packageSpec)}
                                      </strong>
                                      {charge.manufacturerName && (
                                        <div className="billing-table-item-manufacturer">
                                          {charge.manufacturerName}
                                        </div>
                                      )}
                                    </div>
                                    {charge.totalAmount < 0 && (
                                      <StatusBadge tone="warning">冲正</StatusBadge>
                                    )}
                                  </div>
                                </td>
                                <td className={tableCellClass('numeric')}>{charge.quantity} {formatUnit(charge.unitCode, charge.unitName)}</td>
                                <td className={tableCellClass('numeric')}>{money(charge.unitPrice, charge.currencyCode)}</td>
                                <td className={tableCellClass('numeric')}>
                                  {money(charge.totalAmount, charge.currencyCode)}
                                </td>
                                <td>{formatLocaleDateTime(charge.occurredAt)}</td>
                                <td className={tableCellClass('status')}>
                                  {isInvoiced ? (
                                    <StatusBadge tone="warning">待缴款</StatusBadge>
                                  ) : (
                                    <StatusBadge tone="neutral">待结算</StatusBadge>
                                  )}
                                </td>
                              </tr>
                            )
                          })}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </DataTable>
              </div>
            </section>
            {timelineCount > 0 && <details className="billing-history-panel">
              <summary><span>结算与支付记录 · {timelineCount} 条</span><Icon name="chevron-down" /></summary>
              <BillingTimeline
                invoices={statement.data.invoices}
                payments={statement.data.payments}
                receipts={allCurrentReceipts}
                currency={currency}
                onViewReceipt={(receipt) => {
                  setActiveReceipt(receipt)
                  setFiscalModalOpen(true)
                }}
              />
            </details>}
          </>
        ) : null}
      </Panel>
      <CashierPanel className="billing-payment-panel" title={showingSettlementSummary ? '上一位患者结算结果' : '收费结算'}
        amountLabel={showingSettlementSummary ? '请核对结算结果，完成找零及票据打印。' : '待支付金额'}
        amountAction={hasDiscardableSettlement && <Tooltip placement="bottom" content={<div className="billing-locked-tip">{
          lockedSettlementHint(cancellableSettlements(statement.data), currency).split('\n').map(line => <p key={line}>{line}</p>)}</div>}>
          <span className="billing-locked-badge" tabIndex={0}><Icon name="lock" />已锁定</span></Tooltip>}
        amount={showingSettlementSummary ? null : money(canInvoice ? selectedChargesAmount : statement.data?.accountBalance ?? 0, currency)}
        meta={showingSettlementSummary ? '结算成功' : selected ? (settlementMode === 'MEDICAL_INSURANCE' ? '医保实时结算' : '自费结算') : '待选择患者'}>
        {!selected ? (
          settlementSummary ? <SettlementSummaryCard api={api} summary={settlementSummary}
            onReceipt={(value) => { void openRecentReceipt({ id: value.settlementId, residentName: value.residentName }) }}
            onCopy={copySettlementNo} />
            : <EmptyState icon="card" tone="neutral" title="请先选择患者" copy="选定患者并确认费用明细后在此办理结算与支付。" />
        ) : !selected.accountId ? (
          <EmptyState icon="billing" tone="neutral" title="等待生成收费事项" copy="请先在费用明细面板中同步计费以生成费用账户。" />
        ) : (
          <>
            <div className="billing-action-form">
              <SettlementPaymentPanel key={`${encounterId}-${selected.accountId}`} settlements={settlementOptions}
                methods={paymentMethods.options}
                methodsStatus={paymentMethods.status}
                onReloadMethods={() => { void paymentMethods.refetch() }}
                orders={paymentOrders.data ?? []} busy={checkout.isPending || isPreSettlingInsurance} targetLabel="结算范围"
                showSettlementMode settlementModeCode={settlementMode} onSettlementModeChange={(mode) => {
                  setSettlementMode(mode)
                  setInsuranceClaimView(null)
                }}
                showAmountInput={false}
                defaultCashToPayable
                reliefSlot={<SettlementReliefPanel api={api} settlementMode={settlementMode}
                  rights={{ canDecide: authorities.includes('BILLING_RELIEF.DECIDE'),
                    canApprove: authorities.includes('BILLING_RELIEF.APPROVE') }} onChanged={refresh}
                  settlements={payableSettlements.map((settlement) => ({
                    id: settlement.id, settlementNo: settlement.settlementNo, currencyCode: settlement.currencyCode,
                    insuranceSettled: insuranceSettlementReady(settlement),
                    insurancePreSettled: settlementMode === 'MEDICAL_INSURANCE' && insuranceClaimView?.settlementId === settlement.id
                      && insuranceClaimView.status === 'PRE_SETTLED',
                  }))} onPlanChange={handleReliefPlanChange} />}
                actionLabel="结算开票 (Ctrl+Enter)" busyLabel={checkoutStage === 'CREATING_SETTLEMENT' ? '正在生成结算单' : isPreSettlingInsurance ? '正在试算医保' : '正在支付'}
                recoveringOrderId={recoverPaymentOrder.isPending ? recoverPaymentOrder.variables : cancelPaymentOrder.isPending ? cancelPaymentOrder.variables : undefined}
                onRecoverOrder={(order) => recoverPaymentOrder.mutateAsync(order.id)}
                onCancelOrder={(order) => cancelPaymentOrder.mutateAsync(order.id)}
                onInitiateChannelPay={handleInitiateScanPay}
                insuranceIntegrated
                insuranceClaimView={insuranceClaimView}
                reliefEstimate={reliefPlan && insuranceClaimView?.settlementId === reliefPlan.settlementId
                  ? reliefPlan.autoEstimate + reliefPlan.manualEstimate : 0}
                onPreSettleInsurance={handlePreSettleInsurance}
                isPreSettlingInsurance={isPreSettlingInsurance}
                submitShortcut
                onSubmit={(command) => checkout.mutateAsync(command)} />
            </div>
            {statement.data && statement.data.settlements.length > 0 && (
              <div className="fiscal-receipt-entry-banner">
                <div className="fiscal-receipt-entry-banner__left">
                  <Icon name="billing" className="fiscal-receipt-entry-icon" />
                  <div>
                    <strong>财政医疗收费电子票据</strong>
                    <p>查看平台返回的票据信息、校验码与原件链接</p>
                  </div>
                </div>
                <div className="fiscal-receipt-entry-banner__right">
                  {receipts.isFetching ? <LoadingState label="正在查询已有票据…" />
                    : receipts.isError ? <div>
                      <Alert tone="warning">票据查询失败，尚不能确认是否已开票，请重试查询。</Alert>
                      <Button variant="secondary" onClick={() => void receipts.refetch()}>重试票据查询</Button>
                    </div>
                    : allCurrentReceipts.length > 0 ? (
                    <Button
                      variant="primary"
                      onClick={() => {
                        setActiveReceipt(allCurrentReceipts[0])
                        setFiscalModalOpen(true)
                      }}
                    >
                      <Icon name="check" />
                      查看电子票据
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        const normalSettlement = statement.data?.settlements.find((s) => s.settlementType === 'NORMAL')
                        if (normalSettlement) {
                          handleOpenOrIssueReceipt(normalSettlement.id)
                        }
                      }}
                    >
                      <Icon name="add" />
                      开具电子票据
                    </Button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </CashierPanel>
        </div>
      </main>
      </div>
    </div>}
    <RecentSettlements api={api} clinicalContext={clinicalContext} username={username} onReceipt={(record) => { void openRecentReceipt(record) }}
      onCopy={(record) => copySettlementNo(record.settlementNo)} />
    <AggregatedPaymentModal
      contextKey={JSON.stringify(clinicalContext)}
      open={scanModalState.open}
      onClose={() => setScanModalState((prev) => ({ ...prev, open: false }))}
      paymentMethodCode={scanModalState.paymentMethodCode}
      paymentMethodName={scanModalState.paymentMethodName}
      amount={scanModalState.amount}
      currencyCode={statement.data?.currencyCode}
      settlementId={scanModalState.settlementId}
      settlementCode={scanModalState.settlementCode}
      onPaymentSuccess={async (order) => {
        pendingCapture.current = { encounterId, settlementId: scanModalState.settlementId,
          methodName: scanModalState.paymentMethodName, amount: scanModalState.amount }
        setScanModalState((prev) => ({ ...prev, open: false }))
        setScanNotice({
          tone: 'success',
          text: `${scanModalState.paymentMethodName}扣款成功（单号：${order.orderNo}），已完成实收记账！`,
        })
        await refresh()
      }}
      api={api}
    />
    <FiscalReceiptModal
      open={fiscalModalOpen}
      onClose={() => setFiscalModalOpen(false)}
      receipt={activeReceipt}
      settlement={statement.data?.settlements.find((s) => s.id === activeReceipt?.settlementId)}
      onPrint={async (receiptId) => {
        try {
          await api.billing.printReceipt(receiptId, `PRINT-${Date.now()}`)
        } catch {
          // ignore error for print logging
        }
      }}
    />
  </div>
}
