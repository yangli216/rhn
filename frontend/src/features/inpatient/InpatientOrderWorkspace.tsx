import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatTime, formatDateTimeParts } from '../../shared/format'
import type {
  InpatientEpisode,
  InpatientOrder,
  InpatientOrderCategory,
  InpatientOrderDraftInput,
  InpatientOrderDurationType,
  InpatientOrderPriorityCode,
  InpatientMedicationClosure,
  InpatientOrderTask,
} from '../../shared/api/inpatientApi'
import type { MedicationKnowledge, ServiceCatalogItem } from '../../shared/api/masterDataApi'
import type { WardDelivery, WardDeliveryLine } from '../../shared/api/pharmacyApi'
import type { AllergyIntolerance } from '../../shared/api/residentsApi'
import {
  inpatientOrderCategoryLabel,
  inpatientOrderDurationLabel,
  inpatientOrderStatusPresentation,
  inpatientOrderTaskStatusPresentation,
  inpatientTaskSkipReasonOptions,
  wardDeliveryStatusPresentation,
} from '../../shared/presentation'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { doctorOrderFilters, useDoctorOrders, type DoctorOrderFilter } from './InpatientOrderProgress'
import { useDoctorEdit } from './useDoctorStationGuard'
import { InpatientNursingPrintDialog } from './InpatientNursingPrintDialog'
import { InpatientOrderSheetPanel } from './InpatientOrderSheetPanel'
import { InpatientInlineComposerRow } from './InpatientInlineComposerRow'
import { resolveDispensableProduct } from '../outpatient/PrescriptionListEditor'
import { MedicalInsertViewerModal } from '../../shared/clinical/MedicalInsertViewerModal'
import { groupInpatientOrders, type GroupedInpatientOrder } from './inpatientOrderGroups'
import {
  cloneOrdersToPendingDrafts,
  computePendingGroupMeta,
  INPATIENT_NURSING_PRESETS,
  inpatientOrderPriorityLabel,
  submitPendingInpatientOrderDrafts,
  validatePendingInpatientOrderDrafts,
  type PendingGroupMeta,
  type PendingInpatientOrderDraft,
} from './inpatientOrderDraftQueue'
import {
  advanceOnEnter,
  focusInpatientControlAfterSelection,
  focusInpatientSmartSearch,
  inpatientOrderFieldId,
} from './inpatientOrderKeyboard'
import {
  Alert,
  Button,
  CellStack,
  ClinicalResourceSearch,
  DataTable,
  DescriptionList,
  Dialog,
  EmptyState,
  FilterToolbar,
  FormField,
  Icon,
  IconActionButton,
  Input,
  LoadingState,
  PanelHead,
  SearchField,
  SegmentedControl,
  Select,
  StatChips,
  StatusBadge,
  StatusFooterBar,
  DateTimePicker,
  Tag,
  TableShell,
  Tabs,
  ToolbarSlot,
  UnitNumberInput,
  tableCellClass,
  type ClinicalResourceOption,
} from '../../shared/ui'
import { WorkspaceColumns, WorkspacePane } from '../../shared/ui/templates/PageTemplates'
import { useSystemEnum } from '../../shared/ui/useSystemEnum'
import { WardMedicationReturnPanel } from './WardMedicationReturnPanel'
import './inpatient-orders.css'
import { formatNumber } from '../../shared/utils/precision'
import { businessWallTimeToIso, isoToBusinessWallTime } from '../../shared/businessTime'

export type InpatientOrderWorkbench = 'DOCTOR' | 'NURSE'
export type InpatientNurseArea = 'EXECUTION' | 'MEDICATION'
type TaskFilter = 'PLANNED' | 'ALL'
type BatchExecutionResult = {
  succeeded: string[]
  failed: Array<{ taskId: string; itemName: string; message: string }>
}

/** 住院医嘱面板：作为 InpatientStationTabPanel（fill）的内容，填满高度，滚动只发生在各自的 WorkspacePane / TableShell 内。 */
export function InpatientOrderWorkspace({ api, episode, fixedWorkbench, nurseArea, initialFilter, orderSheetScope }: {
  api: RhnApi
  episode: InpatientEpisode
  initialFilter?: DoctorOrderFilter
  fixedWorkbench?: InpatientOrderWorkbench
  nurseArea?: InpatientNurseArea
  orderSheetScope?: string
}) {
  const queryClient = useQueryClient()
  const [workbench, setWorkbench] = useState<InpatientOrderWorkbench>(fixedWorkbench ?? 'DOCTOR')
  const readOnly = episode.status !== 'ADMITTED'
  useEffect(() => setWorkbench(fixedWorkbench ?? 'DOCTOR'), [episode.id, fixedWorkbench])
  const ordersQuery = useDoctorOrders(api, episode.id)
  const tasksQuery = useQuery({
    queryKey: ['inpatient-order-tasks', episode.id],
    queryFn: () => api.inpatient.nurseOrderWorklist(episode.id, 'ALL'),
  })
  const wardDeliveriesQuery = useQuery({
    queryKey: ['ward-deliveries', episode.encounterId],
    queryFn: () => api.pharmacy.wardDeliveries({ encounterId: episode.encounterId, status: 'ALL' }),
  })
  const allergiesQuery = useQuery({
    queryKey: ['inpatient-allergies', episode.residentId],
    queryFn: () => api.residents.allergies(episode.residentId),
  })
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['inpatient-orders', episode.id] }),
      queryClient.invalidateQueries({ queryKey: ['inpatient-order-tasks', episode.id] }),
      queryClient.invalidateQueries({ queryKey: ['ward-deliveries', episode.encounterId] }),
    ])
  }
  const create = useMutation({ mutationFn: (input: InpatientOrderDraftInput) => api.inpatient.createOrderDraft(input), onSuccess: refresh })
  const sign = useMutation({ mutationFn: async ({ order, allergyReviewConfirmed, allergyOverrideReason }: {
    order: InpatientOrder; allergyReviewConfirmed?: boolean; allergyOverrideReason?: string
  }) => {
    if (order.orderCategory === 'MEDICATION' && allergyReviewConfirmed) {
      const activeAllergies = allergiesQuery.data ?? []
      const hasRecord = activeAllergies.some((a) =>
        (a.assertionType === 'ALLERGY' && a.categoryCode === 'DRUG')
        || a.assertionType === 'NO_KNOWN_ALLERGY' || a.assertionType === 'NO_KNOWN_DRUG_ALLERGY')
      if (!hasRecord) {
        await api.residents.recordAllergy(episode.residentId, {
          encounterId: episode.encounterId,
          assertionType: 'NO_KNOWN_DRUG_ALLERGY',
          informationSource: 'CLINICIAN',
        })
        await queryClient.invalidateQueries({ queryKey: ['inpatient-allergies', episode.residentId] })
      }
    }
    return api.inpatient.signOrder(order.id, order.revision, `ORDER-SIGN-${crypto.randomUUID()}`,
      allergyReviewConfirmed, allergyOverrideReason)
  }, onSuccess: refresh })
  const withdraw = useMutation({ mutationFn: (value: InpatientOrder) => api.inpatient.withdrawOrder(
    value.id, value.revision, `ORDER-WITHDRAW-${crypto.randomUUID()}`), onSuccess: refresh })
  const deleteDraft = useMutation({ mutationFn: (value: InpatientOrder) => api.inpatient.deleteOrderDraft(
    value.id, value.revision), onSuccess: refresh })
  const verify = useMutation({ mutationFn: (value: InpatientOrder) => api.inpatient.verifyOrder(
    value.id, value.revision, `ORDER-VERIFY-${crypto.randomUUID()}`), onSuccess: refresh })
  const plan = useMutation({ mutationFn: ({ order, times }: { order: InpatientOrder; times: string[] }) => api.inpatient.planOrder(
    order.id, order.revision, times, `ORDER-PLAN-${crypto.randomUUID()}`), onSuccess: refresh })
  const stop = useMutation({ mutationFn: ({ order, reason, stoppedAt }: { order: InpatientOrder; reason: string; stoppedAt?: string }) =>
    stoppedAt
      ? api.inpatient.stopOrder(order.id, order.revision, reason, `ORDER-STOP-${crypto.randomUUID()}`, stoppedAt)
      : api.inpatient.stopOrder(order.id, order.revision, reason, `ORDER-STOP-${crypto.randomUUID()}`), onSuccess: refresh })
  const execute = useMutation({ mutationFn: ({ task, note }: { task: InpatientOrderTask; note?: string }) => api.inpatient.executeOrderTask(
    task.id, task.revision, 'COMPLETED', note, `ORDER-TASK-EXECUTE-${crypto.randomUUID()}`), onSuccess: refresh })
  const executeMany = useMutation({
    mutationFn: async ({ tasks: selectedTasks, note }: { tasks: InpatientOrderTask[]; note?: string }) => {
      // 一次请求批量执行，服务端逐任务独立事务并回传逐项失败原因，保留部分成功语义。
      const response = await api.inpatient.executeOrderTasksBatch(
        selectedTasks.map((task) => ({ taskId: task.id, expectedRevision: task.revision })),
        'COMPLETED', note, `ORDER-TASK-BATCH-${crypto.randomUUID()}`)
      const taskById = new Map(selectedTasks.map((task) => [task.id, task]))
      const result: BatchExecutionResult = {
        succeeded: response.succeededTaskIds,
        failed: response.failures.map((failure) => ({
          taskId: failure.taskId,
          itemName: taskById.get(failure.taskId)?.itemName ?? '',
          message: failure.message,
        })),
      }
      return result
    },
    onSettled: refresh,
  })
  const skip = useMutation({ mutationFn: ({ task, reason, note }: { task: InpatientOrderTask; reason: string; note?: string }) =>
    api.inpatient.skipOrderTask(task.id, task.revision, reason, note, `ORDER-TASK-SKIP-${crypto.randomUUID()}`), onSuccess: refresh })
  const orders = ordersQuery.data?.orders ?? []
  const tasks = tasksQuery.data?.tasks ?? []
  const wardDeliveries = wardDeliveriesQuery.isSuccess ? wardDeliveriesQuery.data : undefined
  const pendingVerification = orders.filter((value) => value.status === 'SIGNED')
  const pendingTasks = tasks.filter((value) => value.status === 'PLANNED')
  const error = ordersQuery.error || tasksQuery.error || allergiesQuery.error
    || sign.error || withdraw.error || deleteDraft.error || verify.error || plan.error
    || stop.error || execute.error || skip.error
  const busy = create.isPending || sign.isPending || withdraw.isPending || deleteDraft.isPending
    || verify.isPending || plan.isPending || stop.isPending
    || execute.isPending || executeMany.isPending || skip.isPending

  const heading = fixedWorkbench === 'NURSE' && nurseArea === 'EXECUTION' ? '医嘱核对与执行'
    : fixedWorkbench === 'NURSE' && nurseArea === 'MEDICATION' ? '病区药品交接与退回' : '医嘱与执行'
  const statusBadge = readOnly ? <StatusBadge tone="neutral">出院只读</StatusBadge> : undefined

  return <div className="inpatient-orders" role="group" aria-label={heading}>
    {!fixedWorkbench && <Tabs value={workbench} onChange={setWorkbench} label="住院医嘱工作面" variant="line" items={[
      { value: 'DOCTOR', label: '医生医嘱', meta: orders.length },
      { value: 'NURSE', label: '护士执行', meta: pendingVerification.length + pendingTasks.length },
    ]} />}
    {error && <Alert>{errorMessage(error)}</Alert>}
    {wardDeliveriesQuery.isError && <Alert placement="inline">病区交接信息读取失败，请重试后再执行给药或核对药品去向。
      <Button size="sm" variant="text" busy={wardDeliveriesQuery.isFetching} onClick={() => void wardDeliveriesQuery.refetch()}>重试交接查询</Button></Alert>}
    <div className="inpatient-orders__content" role={fixedWorkbench ? undefined : 'tabpanel'}>
      {(ordersQuery.isPending || tasksQuery.isPending) ? <LoadingState label="正在加载住院医嘱…" /> : workbench === 'DOCTOR'
        ? <DoctorOrderWorkbench key={episode.id} initialFilter={initialFilter} api={api} episode={episode} orders={orders} readOnly={readOnly} busy={busy}
          embedded={fixedWorkbench === 'DOCTOR'}
          orderSheetScope={orderSheetScope ?? episode.departmentId}
          statusBadge={statusBadge}
          deliveries={wardDeliveries} allergies={allergiesQuery.data ?? []}
          allergyLoading={allergiesQuery.isPending} allergyError={allergiesQuery.error}
          onCreate={(input) => create.mutateAsync(input)}
          onSign={(order, allergyReviewConfirmed, allergyOverrideReason) =>
            sign.mutateAsync({ order, allergyReviewConfirmed, allergyOverrideReason })}
          onWithdraw={(order) => withdraw.mutateAsync(order)}
          onDeleteDraft={(order) => deleteDraft.mutateAsync(order)}
          onPlan={(order, times) => plan.mutateAsync({ order, times })}
          onStop={(order, reason, stoppedAt) => stop.mutateAsync({ order, reason, stoppedAt })} />
        : <NurseOrderWorkbench api={api} episode={episode} orders={pendingVerification} tasks={tasks}
          embedded={fixedWorkbench === 'NURSE'}
          statusBadge={statusBadge}
          deliveries={wardDeliveries} readOnly={readOnly} busy={busy} area={nurseArea ?? 'ALL'}
          onVerify={(order) => verify.mutateAsync(order)}
          onExecute={(task, note) => execute.mutateAsync({ task, note })}
          onExecuteMany={(selectedTasks, note) => executeMany.mutateAsync({ tasks: selectedTasks, note })}
          onSkip={(task, reason, note) => skip.mutateAsync({ task, reason, note })} />}
    </div>
  </div>
}

export function DoctorOrderWorkbench({ initialFilter = 'ALL', api, episode, orders, deliveries, allergies, allergyLoading, allergyError,
  readOnly, busy, embedded = false, orderSheetScope, statusBadge, onCreate, onSign, onWithdraw, onDeleteDraft, onPlan, onStop }: {
  api: RhnApi
  episode: InpatientEpisode
  orders: InpatientOrder[]
  deliveries: WardDelivery[] | undefined
  allergies: AllergyIntolerance[]
  initialFilter?: DoctorOrderFilter
  allergyLoading: boolean
  allergyError: unknown
  readOnly: boolean
  busy: boolean
  embedded?: boolean
  orderSheetScope?: string
  statusBadge?: ReactNode
  onCreate: (input: InpatientOrderDraftInput) => Promise<InpatientOrder>
  onSign: (order: InpatientOrder, allergyReviewConfirmed?: boolean,
    allergyOverrideReason?: string) => Promise<unknown>
  onWithdraw: (order: InpatientOrder) => Promise<unknown>
  onDeleteDraft: (order: InpatientOrder) => Promise<unknown>
  onPlan: (order: InpatientOrder, times: string[]) => Promise<unknown>
  onStop: (order: InpatientOrder, reason: string, stoppedAt?: string) => Promise<unknown>
}) {
  const [filter, setFilter] = useState<DoctorOrderFilter>(initialFilter)
  const [durationFilter, setDurationFilter] = useState<'ALL' | InpatientOrderDurationType>('ALL')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [quickDuration, setQuickDuration] = useState<InpatientOrderDurationType>('TEMPORARY')
  const [quickPriority, setQuickPriority] = useState<InpatientOrderPriorityCode>('ROUTINE')
  const [composerOpen, setComposerOpen] = useState(false)
  const [composerDirty, setComposerDirty] = useState(false)
  const [pendingDrafts, setPendingDrafts] = useState<PendingInpatientOrderDraft[]>([])
  const [editingPendingId, setEditingPendingId] = useState<string | null>(null)
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([])
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchSignDialogOpen, setBatchSignDialogOpen] = useState(false)
  const [batchAllergyReviewed, setBatchAllergyReviewed] = useState(false)
  const [batchAllergyOverride, setBatchAllergyOverride] = useState('')
  const [batchStopDialogOpen, setBatchStopDialogOpen] = useState(false)
  const [batchStopReason, setBatchStopReason] = useState('病情变化，停止执行')
  const [batchStopAt, setBatchStopAt] = useState('')
  const [batchDeleteDialogOpen, setBatchDeleteDialogOpen] = useState(false)
  const [savingQueue, setSavingQueue] = useState(false)
  const [queueNotice, setQueueNotice] = useState('')
  const [queueError, setQueueError] = useState('')
  const [orderSheetOpen, setOrderSheetOpen] = useState(false)
  const effectiveReadOnly = readOnly
  const [appendGroupTarget, setAppendGroupTarget] = useState<{
    groupId: string
    itemName: string
    durationType: InpatientOrderDurationType
    routeCode?: string
    frequencyCode?: string
  }>()
  const [inspectMedicationName, setInspectMedicationName] = useState<string | null>(null)
  const [batchSignNotice, setBatchSignNotice] = useState('')
  const [batchSigning, setBatchSigning] = useState(false)

  useEffect(() => {
    if (!queueNotice) return
    const timer = globalThis.setTimeout(() => setQueueNotice(''), 4500)
    return () => globalThis.clearTimeout(timer)
  }, [queueNotice])

  useEffect(() => {
    if (!batchSignNotice) return
    const timer = globalThis.setTimeout(() => setBatchSignNotice(''), 4500)
    return () => globalThis.clearTimeout(timer)
  }, [batchSignNotice])

  useEffect(() => {
    setAppendGroupTarget(undefined)
    setComposerOpen(false)
    setComposerDirty(false)
    setPendingDrafts([])
    setEditingPendingId(null)
    setSelectedOrderIds([])
    setBatchSignDialogOpen(false)
    setBatchStopDialogOpen(false)
    setBatchDeleteDialogOpen(false)
    setQueueNotice('')
    setQueueError('')
    setOrderSheetOpen(false)
  }, [episode.id, readOnly])

  useEffect(() => {
    const validIds = new Set(orders.map((order) => order.id))
    setSelectedOrderIds((prev) => {
      const next = prev.filter((id) => validIds.has(id))
      return next.length === prev.length ? prev : next
    })
  }, [orders])

  const routesQuery = useQuery({
    queryKey: ['inpatient-medication-routes'],
    queryFn: () => api.masterData.activeMedicationRoutes('INPATIENT'),
    staleTime: 5 * 60 * 1000,
    enabled: !readOnly,
  })
  const frequenciesQuery = useQuery({
    queryKey: ['inpatient-order-frequencies', episode.organizationId, episode.departmentId],
    queryFn: () => api.masterData.activeOrderFrequencies(
      episode.organizationId, episode.departmentId, 'INPATIENT', 'MEDICATION'),
    staleTime: 5 * 60 * 1000,
    enabled: !readOnly,
  })
  const routesData = routesQuery.data ?? []
  const routeOptions = useMemo(() => routesData.map((value) => ({
    value: value.code, label: value.name, secondaryText: value.code,
    searchKeywords: [value.code, value.name],
  })), [routesData])
  const frequencyOptions = useMemo(() => (frequenciesQuery.data ?? []).map((value) => ({
    value: value.code, label: value.name,
    secondaryText: `${value.code}${value.executionTimes.length ? ` · ${value.executionTimes.join('/')}` : ''}`,
    searchKeywords: [value.code, value.shortName ?? ''],
  })), [frequenciesQuery.data])

  const normalizedKeyword = searchKeyword.trim().toLowerCase()
  const matchesFilter = useCallback((order: InpatientOrder) => (filter === 'ALL' || order.status === filter)
    && (durationFilter === 'ALL' || order.durationType === durationFilter)
    && (!normalizedKeyword
      || order.itemName.toLowerCase().includes(normalizedKeyword)
      || order.itemCode.toLowerCase().includes(normalizedKeyword)
      || (order.instructions ?? '').toLowerCase().includes(normalizedKeyword)), [filter, durationFilter, normalizedKeyword])
  const hasMatches = orders.some(matchesFilter)
  const groupedOrders = useMemo(() => groupInpatientOrders(orders), [orders])
  const visibleGroupMap = useMemo(() => {
    const visible = groupedOrders.filter((entry) => matchesFilter(entry.order)).map((entry) => entry.order)
    return new Map(groupInpatientOrders(visible).map((entry) => [entry.order.id, entry]))
  }, [groupedOrders, matchesFilter])

  useEffect(() => {
    if (!appendGroupTarget) return
    const stillDraft = groupedOrders.some(
      (entry) => entry.groupId === appendGroupTarget.groupId && entry.canAppendToGroup,
    )
    if (!stillDraft) setAppendGroupTarget(undefined)
  }, [appendGroupTarget, groupedOrders])

  const pendingGroupMeta = useMemo(() => computePendingGroupMeta(pendingDrafts), [pendingDrafts])

  useDoctorEdit('待保存医嘱', pendingDrafts.length > 0 || composerDirty, busy || batchSigning || savingQueue)

  const commitComposerDraft = (draft: PendingInpatientOrderDraft) => {
    setQueueError('')
    setQueueNotice('')
    setPendingDrafts((prev) => [...prev, draft])
    setEditingPendingId(null)
    setComposerOpen(true)
  }

  const updatePendingDraft = (localId: string, patch: Partial<PendingInpatientOrderDraft>) => {
    setQueueError('')
    setPendingDrafts((prev) => prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item)))
  }

  const removePendingDraft = (localId: string) => {
    setPendingDrafts((prev) => prev
      .filter((item) => item.localId !== localId)
      .map((item) => (item.infusionGroupMode === 'LOCAL' && item.localInfusionGroupId === localId
        ? { ...item, infusionGroupMode: 'NONE', localInfusionGroupId: undefined }
        : item)))
    setEditingPendingId((curr) => (curr === localId ? null : curr))
  }

  const clearPendingDrafts = () => {
    setPendingDrafts([])
    setEditingPendingId(null)
    setQueueError('')
    setQueueNotice('')
  }

  const submitPendingQueue = async (autoSign: boolean) => {
    if (savingQueue || busy || batchSigning || pendingDrafts.length === 0) return
    const validationError = validatePendingInpatientOrderDrafts(pendingDrafts)
    if (validationError) {
      setQueueError(validationError)
      return
    }
    setSavingQueue(true)
    setQueueError('')
    setQueueNotice('')
    try {
      const result = await submitPendingInpatientOrderDrafts(
        pendingDrafts,
        episode.id,
        onCreate,
        errorMessage,
      )
      setPendingDrafts(result.remaining)
      if (result.failures.length > 0) {
        setQueueError(result.failures.map((item) => `${item.itemName}：${item.message}`).join('；'))
      }
      if (result.created.length > 0) {
        if (filter !== 'ALL' && filter !== 'DRAFT') setFilter(autoSign ? 'ALL' : 'DRAFT')
        if (!autoSign) {
          setQueueNotice(`已保存 ${result.created.length} 条医嘱草稿。`)
        } else {
          let signed = 0
          let skippedAllergy = 0
          let signFailed = 0
          for (const created of result.created) {
            const canDirectSign = created.orderCategory !== 'MEDICATION'
              || (!allergyLoading && !allergyError && drugAllergies.length === 0 && noKnownDrugAllergy)
            if (!canDirectSign) {
              skippedAllergy += 1
              continue
            }
            try {
              await onSign(created)
              signed += 1
            } catch {
              signFailed += 1
            }
          }
          const parts = [
            `已保存 ${result.created.length} 条医嘱`,
            signed > 0 ? `并签署 ${signed} 条` : '',
            skippedAllergy > 0 ? `${skippedAllergy} 条药品医嘱需过敏复核（已保留为草稿，请核对签署）` : '',
            signFailed > 0 ? `${signFailed} 条签署失败` : '',
          ].filter(Boolean)
          setQueueNotice(`${parts.join('；')}。`)
        }
      }
    } finally {
      setSavingQueue(false)
    }
  }

  const submitPendingQueueRef = useRef(submitPendingQueue)
  submitPendingQueueRef.current = submitPendingQueue

  useEffect(() => {
    if (effectiveReadOnly || orderSheetOpen || inspectMedicationName) return
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.isComposing) return
      const key = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && key === 's') {
        if (pendingDrafts.length === 0) return
        event.preventDefault()
        void submitPendingQueueRef.current(false)
        return
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key === 'Enter') {
        if (pendingDrafts.length === 0) return
        event.preventDefault()
        void submitPendingQueueRef.current(true)
        return
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        if (key === 'n') {
          event.preventDefault()
          setComposerOpen(true)
          setEditingPendingId(null)
          focusInpatientSmartSearch(true)
        } else if (key === 'l' && !appendGroupTarget) {
          event.preventDefault()
          setQuickDuration('LONG_TERM')
        } else if (key === 't' && !appendGroupTarget) {
          event.preventDefault()
          setQuickDuration('TEMPORARY')
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [appendGroupTarget, effectiveReadOnly, inspectMedicationName, orderSheetOpen, pendingDrafts.length])

  const drugAllergies = allergies.filter((value) => value.assertionType === 'ALLERGY' && value.categoryCode === 'DRUG')
  const noKnownDrugAllergy = allergies.some((value) =>
    value.assertionType === 'NO_KNOWN_ALLERGY' || value.assertionType === 'NO_KNOWN_DRUG_ALLERGY')
  const draftOrders = orders.filter((order) => order.status === 'DRAFT')
  const directlySignableDrafts = draftOrders.filter((order) => {
    if (order.orderCategory !== 'MEDICATION') return true
    return !allergyLoading && !allergyError && drugAllergies.length === 0 && noKnownDrugAllergy
  })
  const handleBatchSign = async () => {
    if (batchSigning || busy || directlySignableDrafts.length === 0) return
    setBatchSigning(true)
    setBatchSignNotice('')
    let signed = 0
    let failed = 0
    try {
      for (const order of directlySignableDrafts) {
        try {
          await onSign(order)
          signed += 1
        } catch {
          failed += 1
        }
      }
      const skipped = draftOrders.length - directlySignableDrafts.length
      const parts = [
        signed > 0 ? `已批量签署 ${signed} 条草稿医嘱` : '',
        skipped > 0 ? `跳过 ${skipped} 条需过敏复核的药品医嘱（请逐条核对签署）` : '',
        failed > 0 ? `${failed} 条签署失败` : '',
      ].filter(Boolean)
      if (parts.length > 0) setBatchSignNotice(`${parts.join('；')}。`)
    } finally {
      setBatchSigning(false)
    }
  }

  const startAppendInfusionGroup = (order: InpatientOrder) => {
    setComposerOpen(true)
    setQuickDuration(order.durationType)
    setAppendGroupTarget({
      groupId: order.infusionGroupId ?? order.id,
      itemName: order.itemName,
      durationType: order.durationType,
      routeCode: order.routeCode,
      frequencyCode: order.frequencyCode,
    })
  }

  const visibleOrders = useMemo(() => groupedOrders
    .filter((entry) => matchesFilter(entry.order))
    .map((entry) => entry.order), [groupedOrders, matchesFilter])
  const selectedIdSet = useMemo(() => new Set(selectedOrderIds), [selectedOrderIds])
  const selectedOrders = useMemo(() => orders.filter((order) => selectedIdSet.has(order.id)), [orders, selectedIdSet])
  const allVisibleSelected = visibleOrders.length > 0 && visibleOrders.every((order) => selectedIdSet.has(order.id))
  const someVisibleSelected = !allVisibleSelected && visibleOrders.some((order) => selectedIdSet.has(order.id))

  const toggleOrderSelection = (target: InpatientOrder) => {
    const linkedIds = target.infusionGroupId
      ? orders.filter((item) => item.infusionGroupId === target.infusionGroupId).map((item) => item.id)
      : [target.id]
    setSelectedOrderIds((prev) => {
      const next = new Set(prev)
      const currentlySelected = linkedIds.every((id) => next.has(id))
      for (const id of linkedIds) {
        if (currentlySelected) next.delete(id)
        else next.add(id)
      }
      return Array.from(next)
    })
  }

  const toggleSelectAllVisible = () => {
    if (visibleOrders.length === 0) return
    setSelectedOrderIds((prev) => {
      const next = new Set(prev)
      if (allVisibleSelected) {
        visibleOrders.forEach((order) => next.delete(order.id))
      } else {
        visibleOrders.forEach((order) => {
          if (order.infusionGroupId) {
            orders.filter((item) => item.infusionGroupId === order.infusionGroupId).forEach((item) => next.add(item.id))
          } else {
            next.add(order.id)
          }
        })
      }
      return Array.from(next)
    })
  }

  const selectedDrafts = selectedOrders.filter((order) => order.status === 'DRAFT')
  const selectedSigned = selectedOrders.filter((order) => order.status === 'SIGNED')
  const selectedStoppable = selectedOrders.filter((order) => order.status === 'ACTIVE'
    && (order.durationType === 'LONG_TERM' || !order.tasks.some((task) => task.status === 'EXECUTED')))
  const selectedMedDrafts = selectedDrafts.filter((order) => order.orderCategory === 'MEDICATION')
  const allergyRecorded = drugAllergies.length > 0 || noKnownDrugAllergy
  const batchSignNeedsAllergyReview = selectedMedDrafts.length > 0 && (!allergyRecorded || drugAllergies.length > 0)
  const batchMatchedAllergies = selectedMedDrafts.flatMap((order) =>
    drugAllergies.filter((allergy) => allergy.substanceCode?.toLowerCase() === order.itemCode.toLowerCase()),
  )
  const uniqueBatchMatchedAllergies = [...new Map(batchMatchedAllergies.map((item) => [item.id, item])).values()]

  const runBatchSignSelected = async (allergyConfirmed?: boolean, overrideReason?: string) => {
    if (batchBusy || busy || selectedDrafts.length === 0) return
    setBatchBusy(true)
    setQueueError('')
    let signed = 0
    let failed = 0
    try {
      for (const order of selectedDrafts) {
        try {
          const isMed = order.orderCategory === 'MEDICATION'
          await onSign(order, isMed && allergyConfirmed ? true : undefined, isMed ? overrideReason : undefined)
          signed += 1
        } catch {
          failed += 1
        }
      }
      setBatchSignDialogOpen(false)
      setBatchAllergyReviewed(false)
      setBatchAllergyOverride('')
      setSelectedOrderIds([])
      setBatchSignNotice([
        signed > 0 ? `已签署 ${signed} 条医嘱` : '',
        failed > 0 ? `${failed} 条签署失败` : '',
      ].filter(Boolean).join('；') + '。')
    } finally {
      setBatchBusy(false)
    }
  }

  const runBatchWithdraw = async () => {
    if (batchBusy || busy || selectedSigned.length === 0) return
    setBatchBusy(true)
    setQueueError('')
    let succeeded = 0
    let failed = 0
    try {
      for (const order of selectedSigned) {
        try {
          await onWithdraw(order)
          succeeded += 1
        } catch {
          failed += 1
        }
      }
      setSelectedOrderIds([])
      setBatchSignNotice([
        succeeded > 0 ? `已撤回 ${succeeded} 条医嘱至草稿` : '',
        failed > 0 ? `${failed} 条撤回失败` : '',
      ].filter(Boolean).join('；') + '。')
    } finally {
      setBatchBusy(false)
    }
  }

  const runBatchDeleteDrafts = async () => {
    if (batchBusy || busy || selectedDrafts.length === 0) return
    setBatchBusy(true)
    setQueueError('')
    let deleted = 0
    let failed = 0
    // 输液组子药先删，主药后删，避免触发主药成员保护报错
    const ordered = [...selectedDrafts].sort((a, b) => {
      const aLeader = a.infusionGroupId && a.infusionGroupId === a.id ? 1 : 0
      const bLeader = b.infusionGroupId && b.infusionGroupId === b.id ? 1 : 0
      return aLeader - bLeader
    })
    try {
      for (const order of ordered) {
        try {
          await onDeleteDraft(order)
          deleted += 1
        } catch {
          failed += 1
        }
      }
      setBatchDeleteDialogOpen(false)
      setSelectedOrderIds([])
      setBatchSignNotice([
        deleted > 0 ? `已删除 ${deleted} 条草稿医嘱` : '',
        failed > 0 ? `${failed} 条删除失败` : '',
      ].filter(Boolean).join('；') + '。')
    } finally {
      setBatchBusy(false)
    }
  }

  const runBatchStop = async () => {
    if (batchBusy || busy || selectedStoppable.length === 0 || !batchStopReason.trim()) return
    setBatchBusy(true)
    setQueueError('')
    // 同输液组只需调用一次停嘱（后端自动联动同组全部成员）
    const seenGroups = new Set<string>()
    const targets: InpatientOrder[] = []
    for (const order of selectedStoppable) {
      if (order.infusionGroupId) {
        if (seenGroups.has(order.infusionGroupId)) continue
        seenGroups.add(order.infusionGroupId)
      }
      targets.push(order)
    }
    const stoppedAtIso = batchStopAt.trim() ? businessWallTimeToIso(batchStopAt.trim()) : undefined
    let stopped = 0
    let failed = 0
    try {
      for (const order of targets) {
        try {
          await onStop(order, batchStopReason.trim(), stoppedAtIso)
          stopped += 1
        } catch {
          failed += 1
        }
      }
      setBatchStopDialogOpen(false)
      setBatchStopAt('')
      setSelectedOrderIds([])
      setBatchSignNotice([
        stopped > 0 ? `已停止 ${selectedStoppable.length} 条医嘱` : '',
        failed > 0 ? `${failed} 项停嘱失败` : '',
      ].filter(Boolean).join('；') + '。')
    } finally {
      setBatchBusy(false)
    }
  }

  const runCloneSelected = () => {
    if (selectedOrders.length === 0) return
    const cloned = cloneOrdersToPendingDrafts(selectedOrders)
    setPendingDrafts((prev) => [...prev, ...cloned])
    setSelectedOrderIds([])
    setQueueNotice(`已复制 ${cloned.length} 条医嘱到待保存列表，可微调后保存。`)
  }

  const longTermCount = orders.filter((order) => order.durationType === 'LONG_TERM').length
  const temporaryCount = orders.filter((order) => order.durationType === 'TEMPORARY').length
  const pendingVerificationCount = orders.filter((order) => order.status === 'SIGNED').length
  const activeCount = orders.filter((order) => order.status === 'ACTIVE').length
  const columnCount = effectiveReadOnly ? 6 : 8
  const showTable = !effectiveReadOnly || pendingDrafts.length > 0 || orders.length > 0

  const queueBatchActions = !effectiveReadOnly && pendingDrafts.length > 0 ? (
    <div className="inpatient-queue-batch-actions">
      <Button size="sm" variant="text" disabled={savingQueue || busy || batchSigning}
        onClick={clearPendingDrafts}>清空</Button>
      <Button size="sm" variant="secondary" busy={savingQueue} disabled={busy || batchSigning}
        onClick={() => void submitPendingQueue(false)}>保存 ({pendingDrafts.length})</Button>
      <Button size="sm" variant="primary" busy={savingQueue} disabled={busy || batchSigning}
        onClick={() => void submitPendingQueue(true)}>保存并签署 ({pendingDrafts.length})</Button>
    </div>
  ) : null

  const orderBody = <>
    {queueError && <Alert tone="error" placement="inline">{queueError}</Alert>}
    {readOnly && <Alert tone="info" placement="inline">患者已出院，医嘱和执行事实仅供查看。</Alert>}
    {(queueNotice || batchSignNotice) && (
      <div className="inpatient-order-toast" role="status" aria-live="polite">
        <Icon name="check" />
        <span>{queueNotice || batchSignNotice}</span>
        <IconActionButton icon={<Icon name="close" />} label="关闭提示"
          onClick={() => { setQueueNotice(''); setBatchSignNotice('') }} />
      </div>
    )}
    {!showTable ? <EmptyState icon="clinical" title="暂无住院医嘱" copy="本次住院没有医嘱记录。" /> :
      <div className="ui-table-launcher-anchor">
        <TableShell scrollLabel="住院医嘱列表">
        <DataTable aria-label="住院医嘱">
          <colgroup>
            {!effectiveReadOnly && <col className="inpatient-col-check" />}
            <col className="inpatient-col-type" />
            <col className="inpatient-col-item" />
            <col className="inpatient-col-usage" />
            <col className="inpatient-col-instructions" />
            <col className="inpatient-col-time" />
            <col className="inpatient-col-status" />
            {!effectiveReadOnly && <col className="inpatient-col-actions" />}
          </colgroup>
          <thead><tr className="inpatient-order-thead-row">
            {!effectiveReadOnly && (
              <th scope="col" className={tableCellClass('control')}>
                <input
                  type="checkbox"
                  aria-label="全选当前医嘱"
                  checked={allVisibleSelected}
                  ref={(node) => { if (node) node.indeterminate = someVisibleSelected }}
                  disabled={visibleOrders.length === 0 || busy || batchBusy}
                  onChange={toggleSelectAllVisible}
                />
              </th>
            )}
            <th scope="col">时效 / 紧急</th>
            <th scope="col">医嘱内容</th>
            <th scope="col">用法用量</th>
            <th scope="col">执行说明</th>
            <th scope="col">开始 / 停止</th>
            <th scope="col" className={tableCellClass('status')}>状态</th>
            {!effectiveReadOnly && <th scope="col" className={tableCellClass('actions')}>操作</th>}
          </tr></thead>
          <tbody>
            {orders.length > 0 && !hasMatches && pendingDrafts.length === 0 && <tr><td colSpan={columnCount}><EmptyState title="当前状态下没有医嘱" icon="clinical"
              action={<Button size="sm" variant="secondary" onClick={() => { setFilter('ALL'); setDurationFilter('ALL'); setSearchKeyword('') }}>查看全部医嘱</Button>} /></td></tr>}
            {groupedOrders.map((entry) => <DoctorOrderRow key={entry.order.id}
              groupEntry={visibleGroupMap.get(entry.order.id) ?? entry}
              columnCount={columnCount} visible={matchesFilter(entry.order)}
              selected={selectedIdSet.has(entry.order.id)}
              onToggleSelect={() => toggleOrderSelection(entry.order)}
              deliveries={deliveries} allergies={allergies} allergyLoading={allergyLoading} allergyError={allergyError}
              readOnly={effectiveReadOnly} busy={busy || batchSigning || batchBusy || savingQueue}
              onSign={onSign} onWithdraw={onWithdraw} onDeleteDraft={onDeleteDraft} onPlan={onPlan} onStop={onStop}
              onAppendGroup={startAppendInfusionGroup} onInspectMedication={setInspectMedicationName} />)}
            {pendingDrafts.map((draft) => (
              !effectiveReadOnly && editingPendingId === draft.localId ? (
                <EditablePendingOrderRow
                  key={draft.localId}
                  draft={draft}
                  leadingEmptyCell={!effectiveReadOnly}
                  groupMeta={pendingGroupMeta.get(draft.localId)}
                  orders={orders}
                  pendingDrafts={pendingDrafts}
                  allergies={allergies}
                  routes={routesData}
                  routeOptions={routeOptions}
                  frequencyOptions={frequencyOptions}
                  routesLoading={routesQuery.isPending}
                  frequenciesLoading={frequenciesQuery.isPending}
                  busy={busy || batchSigning || batchBusy || savingQueue}
                  onChange={(patch) => updatePendingDraft(draft.localId, patch)}
                  onFinishEdit={(focusSearch) => {
                    setEditingPendingId(null)
                    if (focusSearch) {
                      setComposerOpen(true)
                      focusInpatientSmartSearch(true)
                    }
                  }}
                  onRemove={() => removePendingDraft(draft.localId)}
                  onInspectMedication={setInspectMedicationName}
                />
              ) : (
                <ReadOnlyPendingOrderRow
                  key={draft.localId}
                  draft={draft}
                  leadingEmptyCell={!effectiveReadOnly}
                  groupMeta={pendingGroupMeta.get(draft.localId)}
                  readOnly={effectiveReadOnly}
                  busy={busy || batchSigning || batchBusy || savingQueue}
                  onEdit={() => {
                    setEditingPendingId(draft.localId)
                    focusInpatientControlAfterSelection(inpatientOrderFieldId(
                      draft.localId,
                      draft.orderCategory === 'MEDICATION' ? 'dose' : draft.orderCategory === 'SERVICE' ? 'qty' : 'name',
                    ))
                  }}
                  onRemove={() => removePendingDraft(draft.localId)}
                  onInspectMedication={setInspectMedicationName}
                />
              )
            ))}
            {!effectiveReadOnly && (composerOpen || (orders.length === 0 && pendingDrafts.length === 0)) && (
              <InpatientInlineComposerRow
                api={api}
                episode={episode}
                columnCount={columnCount}
                leadingEmptyCell={!effectiveReadOnly}
                orders={orders}
                pendingDrafts={pendingDrafts}
                allergies={allergies}
                routes={routesData}
                routeOptions={routeOptions}
                frequencyOptions={frequencyOptions}
                routesLoading={routesQuery.isPending}
                frequenciesLoading={frequenciesQuery.isPending}
                busy={busy || batchSigning || savingQueue}
                durationType={quickDuration}
                onDurationChange={setQuickDuration}
                priorityCode={quickPriority}
                onPriorityChange={setQuickPriority}
                appendGroupTarget={appendGroupTarget}
                onFinishAppendGroup={() => setAppendGroupTarget(undefined)}
                onCommitDraft={commitComposerDraft}
                onImportBundle={(drafts, notice) => {
                  setPendingDrafts((prev) => [...prev, ...drafts])
                  setQueueNotice('')
                  setBatchSignNotice(notice)
                }}
                onCancel={() => {
                  setComposerOpen(false)
                  setComposerDirty(false)
                  setAppendGroupTarget(undefined)
                }}
                onDirtyChange={setComposerDirty}
                onInspectMedication={setInspectMedicationName}
              />
            )}
          </tbody>
        </DataTable>
        </TableShell>
        {!effectiveReadOnly && !composerOpen && (orders.length > 0 || pendingDrafts.length > 0) && (
          <div
            className="ui-table-launcher is-launcher"
            onClick={() => {
              setComposerOpen(true)
              focusInpatientSmartSearch(true)
            }}
          >
            <Button
              size="sm"
              variant="text"
              className="ui-table-launcher__btn"
              onClick={(event) => {
                event.stopPropagation()
                setComposerOpen(true)
                focusInpatientSmartSearch(true)
              }}
            >
              <Icon name="add" />
              <span>添加医嘱</span>
            </Button>
          </div>
        )}
      </div>}
  </>

  const toolbarSearch = (
    <ToolbarSlot width="md">
      <SearchField size="sm" label="筛选医嘱" value={searchKeyword} onChange={setSearchKeyword} placeholder="搜索已开医嘱" />
    </ToolbarSlot>
  )
  const durationControl = (
    <SegmentedControl<'ALL' | InpatientOrderDurationType> label="医嘱时效筛选" value={durationFilter} onChange={setDurationFilter}
      items={[{ value: 'ALL', label: '全部时效' }, { value: 'LONG_TERM', label: '长期' }, { value: 'TEMPORARY', label: '临时' }]} />
  )
  const statusControl = (
    <SegmentedControl<DoctorOrderFilter> label="医嘱状态筛选" value={filter} onChange={setFilter}
      items={doctorOrderFilters(orders)} />
  )
  const orderButtons = !effectiveReadOnly && selectedOrders.length > 0 ? (
    <div className="inpatient-batch-selection-bar" role="group" aria-label="批量医嘱操作">
      <span className="inpatient-batch-selection-count">已选 {selectedOrders.length} 条</span>
      {selectedDrafts.length > 0 && (
        <Button size="sm" variant="primary" busy={batchBusy} disabled={busy || savingQueue}
          onClick={() => {
            if (batchSignNeedsAllergyReview) {
              setBatchAllergyReviewed(false)
              setBatchAllergyOverride('')
              setBatchSignDialogOpen(true)
            } else {
              void runBatchSignSelected()
            }
          }}>签署 ({selectedDrafts.length})</Button>
      )}
      {selectedSigned.length > 0 && (
        <Button size="sm" variant="secondary" busy={batchBusy} disabled={busy || savingQueue}
          onClick={() => void runBatchWithdraw()}>撤回 ({selectedSigned.length})</Button>
      )}
      {selectedDrafts.length > 0 && (
        <Button size="sm" variant="secondary" busy={batchBusy} disabled={busy || savingQueue}
          onClick={() => setBatchDeleteDialogOpen(true)}>删除 ({selectedDrafts.length})</Button>
      )}
      {selectedStoppable.length > 0 && (
        <Button size="sm" variant="danger" busy={batchBusy} disabled={busy || savingQueue}
          onClick={() => { setBatchStopAt(''); setBatchStopDialogOpen(true) }}>停嘱 ({selectedStoppable.length})</Button>
      )}
      <Button size="sm" variant="secondary" disabled={busy || batchBusy || savingQueue}
        onClick={runCloneSelected}>复制重开</Button>
      <Button size="sm" variant="text" disabled={batchBusy} onClick={() => setSelectedOrderIds([])}>取消</Button>
    </div>
  ) : <>
    {queueBatchActions}
    {!effectiveReadOnly && directlySignableDrafts.length > 0 && pendingDrafts.length === 0 && (
      <Button size="sm" variant="primary" busy={batchSigning} disabled={busy || savingQueue}
        onClick={() => void handleBatchSign()}>
        {directlySignableDrafts.length > 1 ? `批量签署 (${directlySignableDrafts.length})` : '签署草稿'}
      </Button>
    )}
    {orderSheetScope && <Button size="sm" variant="secondary" onClick={() => setOrderSheetOpen(true)}>医嘱单</Button>}
  </>

  return <>
    {embedded ? (
      <div className="inpatient-orders-embedded">
        <FilterToolbar
          label="住院医嘱筛选"
          left={<>
            <span className="inpatient-order-toolbar__heading">
              <strong className="inpatient-order-toolbar__title">患者医嘱</strong>
              <span className="inpatient-order-toolbar__meta">{orders.length} 条 · 长 {longTermCount} · 临 {temporaryCount}</span>
              {statusBadge}
            </span>
            {durationControl}
            {statusControl}
          </>}
          right={<>{toolbarSearch}{orderButtons}</>}
        />
        <div className="inpatient-orders-embedded__body">{orderBody}</div>
        <StatusFooterBar
          label="住院医嘱统计"
          items={[
            { label: '共', value: `${orders.length} 条` },
            { label: '长期', value: longTermCount, separatorBefore: true },
            { label: '临时', value: temporaryCount },
            ...(pendingDrafts.length > 0 ? [{ label: '待保存', value: pendingDrafts.length, separatorBefore: true, tone: 'info' as const }] : []),
            { label: '待签署', value: draftOrders.length, separatorBefore: pendingDrafts.length === 0, tone: draftOrders.length > 0 ? 'info' : 'default' },
            { label: '待复核', value: pendingVerificationCount, tone: pendingVerificationCount > 0 ? 'warning' : 'default' },
            { label: '执行中', value: activeCount },
          ]}
        />
      </div>
    ) : (
      <WorkspaceColumns columns="minmax(0, 1fr)" label="住院医嘱">
        <WorkspacePane label="患者医嘱" scroll="content"
          header={<PanelHead title="患者医嘱" meta={`${orders.length} 条 · 长 ${longTermCount} · 临 ${temporaryCount}`}
            actions={<div className="inpatient-panel-actions">{statusBadge}{toolbarSearch}{durationControl}{statusControl}{orderButtons}</div>} />}>
          {orderBody}
        </WorkspacePane>
      </WorkspaceColumns>
    )}
    <MedicalInsertViewerModal isOpen={Boolean(inspectMedicationName)} onClose={() => setInspectMedicationName(null)}
      target={inspectMedicationName ? { name: inspectMedicationName, type: 'medication' } : null} api={api} />
    {orderSheetOpen && orderSheetScope && (
      <Dialog title="住院医嘱单" size="xwide" onClose={() => setOrderSheetOpen(false)}>
        <InpatientOrderSheetPanel api={api} episode={episode} scope={orderSheetScope} />
      </Dialog>
    )}
    {batchSignDialogOpen && (
      <Dialog title={`批量签署确认（${selectedDrafts.length} 条）`} onClose={() => setBatchSignDialogOpen(false)}
        footer={<>
          <Button variant="secondary" disabled={batchBusy} onClick={() => setBatchSignDialogOpen(false)}>取消</Button>
          <Button variant="primary" busy={batchBusy}
            disabled={allergyLoading || Boolean(allergyError)
              || !batchAllergyReviewed
              || (uniqueBatchMatchedAllergies.length > 0 && !batchAllergyOverride.trim())}
            onClick={() => void runBatchSignSelected(true, batchAllergyOverride.trim() || undefined)}>确认批量签署</Button>
        </>}>
        <div className="inpatient-batch-dialog-form">
          <p className="inpatient-batch-dialog-hint">
            本次包含 {selectedMedDrafts.length} 条药品医嘱，请统一核对患者药物过敏信息后签署。
          </p>
          <Alert tone={uniqueBatchMatchedAllergies.length > 0 ? 'error' : 'warning'} placement="inline">
            {allergyLoading ? '正在读取患者过敏信息…'
              : allergyError ? '过敏信息读取失败，暂不能签署药品医嘱'
                : drugAllergies.length > 0
                  ? `有效药物过敏：${drugAllergies.map((value) => value.substanceDisplay || value.substanceCode || '未命名过敏原').join('、')}`
                  : '患者药物过敏状态尚未确认，确认后将同步登记「无已知药物过敏」。'}
          </Alert>
          <label className="inpatient-order-inline__confirm">
            <input type="checkbox" checked={batchAllergyReviewed}
              onChange={(event) => setBatchAllergyReviewed(event.target.checked)} />
            <span>我已核对患者药物过敏信息及本次全部用药</span>
          </label>
          {uniqueBatchMatchedAllergies.length > 0 && (
            <FormField label="继续签署理由" required>
              <Input value={batchAllergyOverride} maxLength={800} placeholder="说明临床获益、替代方案评估及监护措施"
                onChange={(event) => setBatchAllergyOverride(event.target.value)} />
            </FormField>
          )}
        </div>
      </Dialog>
    )}
    {batchStopDialogOpen && (
      <Dialog title={`批量停嘱（${selectedStoppable.length} 条）`} onClose={() => setBatchStopDialogOpen(false)}
        footer={<>
          <Button variant="secondary" disabled={batchBusy} onClick={() => setBatchStopDialogOpen(false)}>取消</Button>
          <Button variant="danger" busy={batchBusy} disabled={!batchStopReason.trim()}
            onClick={() => void runBatchStop()}>确认停嘱</Button>
        </>}>
        <div className="inpatient-batch-dialog-form">
          <p className="inpatient-batch-dialog-hint">同输液组医嘱将自动整组联动停止，并取消停嘱时间之后的未来执行计划。</p>
          <FormField label="停嘱生效时间">
            <DateTimePicker aria-label="批量停嘱生效时间" value={batchStopAt} onChange={setBatchStopAt} placeholder="留空表示立即停止" />
          </FormField>
          <FormField label="停嘱原因" required>
            <Input aria-label="批量停嘱原因" value={batchStopReason} maxLength={1000}
              onChange={(event) => setBatchStopReason(event.target.value)} />
          </FormField>
        </div>
      </Dialog>
    )}
    {batchDeleteDialogOpen && (
      <Dialog title="删除草稿医嘱" onClose={() => setBatchDeleteDialogOpen(false)}
        footer={<>
          <Button variant="secondary" disabled={batchBusy} onClick={() => setBatchDeleteDialogOpen(false)}>取消</Button>
          <Button variant="danger" busy={batchBusy} onClick={() => void runBatchDeleteDrafts()}>确认删除 ({selectedDrafts.length})</Button>
        </>}>
        <p className="inpatient-batch-dialog-hint">
          确认删除已勾选的 {selectedDrafts.length} 条未签署草稿医嘱吗？删除后无法恢复。
        </p>
      </Dialog>
    )}
  </>
}

export function OrderComposer({ api, episode, busy, orders = [], pendingDrafts = [], editingDraft = null, allergies = [],
  onCreate, onQueueDraft, onCancel, onCancelEdit,
  variant = 'standalone', columnCount = 6, appendGroupTarget, onFinishAppendGroup, onInspectMedication }: {
  api: RhnApi
  episode: InpatientEpisode
  orders?: InpatientOrder[]
  pendingDrafts?: PendingInpatientOrderDraft[]
  editingDraft?: PendingInpatientOrderDraft | null
  allergies?: AllergyIntolerance[]
  busy?: boolean
  onCreate: (input: InpatientOrderDraftInput) => Promise<unknown>
  onQueueDraft?: (draft: PendingInpatientOrderDraft) => void
  onCancel?: () => void
  onCancelEdit?: () => void
  variant?: 'standalone' | 'inline-row'
  columnCount?: number
  appendGroupTarget?: {
    groupId: string
    itemName: string
    durationType: InpatientOrderDurationType
    routeCode?: string
    frequencyCode?: string
  }
  onFinishAppendGroup?: () => void
  onInspectMedication?: (medicationName: string) => void
}) {
  const [category, setCategory] = useState<InpatientOrderCategory>('MEDICATION')
  const [durationType, setDurationType] = useState<InpatientOrderDurationType>('TEMPORARY')
  const [priorityCode, setPriorityCode] = useState<InpatientOrderPriorityCode>('ROUTINE')
  const [medication, setMedication] = useState<ClinicalResourceOption<MedicationKnowledge>>()
  const [service, setService] = useState<ClinicalResourceOption<ServiceCatalogItem>>()
  const [nursingName, setNursingName] = useState('')
  const [nursingCode, setNursingCode] = useState('NURSING')
  const [dosage, setDosage] = useState('')
  const [dosageUnit, setDosageUnit] = useState('')
  const [route, setRoute] = useState('')
  const [frequency, setFrequency] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [selfProvided, setSelfProvided] = useState(false)
  const [firstDayTimes, setFirstDayTimes] = useState('')
  const [plannedStartOpen, setPlannedStartOpen] = useState(false)
  const [plannedStartAt, setPlannedStartAt] = useState('')
  const [instructions, setInstructions] = useState('')
  const [infusionGroup, setInfusionGroup] = useState('')
  const [infusionRate, setInfusionRate] = useState('')
  const [validation, setValidation] = useState('')
  const [createdNotice, setCreatedNotice] = useState('')
  const itemCellRef = useRef<HTMLDivElement | null>(null)
  const useQueueMode = variant === 'inline-row' && Boolean(onQueueDraft)
  useDoctorEdit('新开医嘱', Boolean(medication || service || nursingName || dosage || dosageUnit || route || frequency
    || instructions || infusionGroup || infusionRate || plannedStartAt || firstDayTimes || selfProvided), false)

  useEffect(() => {
    if (!editingDraft) return
    setCategory(editingDraft.orderCategory)
    setDurationType(editingDraft.durationType)
    setPriorityCode(editingDraft.priorityCode)
    setMedication(undefined)
    setService(undefined)
    setNursingName(editingDraft.orderCategory === 'NURSING' ? editingDraft.itemName : '')
    setNursingCode(editingDraft.itemCode ?? 'NURSING')
    setDosage(editingDraft.dosageAmount !== undefined ? String(editingDraft.dosageAmount) : '')
    setDosageUnit(editingDraft.dosageUnit ?? '')
    setRoute(editingDraft.routeCode ?? '')
    setFrequency(editingDraft.frequencyCode ?? '')
    setQuantity(editingDraft.quantity !== undefined ? String(editingDraft.quantity) : '1')
    setSelfProvided(Boolean(editingDraft.selfProvided))
    setFirstDayTimes(editingDraft.firstDayTimes !== undefined ? String(editingDraft.firstDayTimes) : '')
    setPlannedStartAt(editingDraft.plannedStartAt ? isoToBusinessWallTime(editingDraft.plannedStartAt) : '')
    setPlannedStartOpen(Boolean(editingDraft.plannedStartAt))
    setInstructions(editingDraft.instructions ?? '')
    if (editingDraft.infusionGroupMode === 'NEW') {
      setInfusionGroup('NEW')
      setInfusionRate(editingDraft.infusionRateText ?? '')
    } else if (editingDraft.infusionGroupMode === 'LOCAL' && editingDraft.localInfusionGroupId) {
      setInfusionGroup(`local:${editingDraft.localInfusionGroupId}`)
      setInfusionRate('')
    } else if (editingDraft.infusionGroupMode === 'EXISTING' && editingDraft.existingInfusionGroupId) {
      setInfusionGroup(`existing:${editingDraft.existingInfusionGroupId}`)
      setInfusionRate('')
    } else {
      setInfusionGroup('')
      setInfusionRate('')
    }
    setValidation('')
    setCreatedNotice('')
  }, [editingDraft])

  useEffect(() => {
    if (!appendGroupTarget) return
    setCategory('MEDICATION')
    setDurationType(appendGroupTarget.durationType)
    setMedication(undefined)
    setService(undefined)
    setNursingName('')
    setDosage('')
    setDosageUnit('')
    setRoute(appendGroupTarget.routeCode ?? '')
    setFrequency(appendGroupTarget.frequencyCode ?? '')
    setInfusionGroup(`existing:${appendGroupTarget.groupId}`)
    setInfusionRate('')
    setValidation('')
    setCreatedNotice('')
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => itemCellRef.current?.querySelector<HTMLInputElement>('input')?.focus())
    }
  }, [appendGroupTarget])

  const routes = useQuery({
    queryKey: ['inpatient-medication-routes'],
    queryFn: () => api.masterData.activeMedicationRoutes('INPATIENT'),
    staleTime: 5 * 60 * 1000,
  })
  const frequencies = useQuery({
    queryKey: ['inpatient-order-frequencies', episode.organizationId, episode.departmentId],
    queryFn: () => api.masterData.activeOrderFrequencies(
      episode.organizationId, episode.departmentId, 'INPATIENT', 'MEDICATION'),
    staleTime: 5 * 60 * 1000,
  })
  const routeOptions = (routes.data ?? []).map((value) => ({
    value: value.code, label: value.name, secondaryText: value.code,
    searchKeywords: [value.code, value.name],
  }))
  const isInfusion = category === 'MEDICATION' && routes.data?.some((value) => value.code === route && value.executionType === 'INFUSION')
  const draftGroups = orders.filter((order) => order.id === order.infusionGroupId && order.status === 'DRAFT'
    && order.durationType === durationType && (order.frequencyCode ?? '') === frequency
    && orders.filter((member) => member.infusionGroupId === order.id).every((member) => member.status === 'DRAFT'))
  const localPendingGroups = pendingDrafts.filter((draft) =>
    draft.localId !== editingDraft?.localId
    && draft.infusionGroupMode === 'NEW'
    && draft.durationType === durationType
    && (draft.frequencyCode ?? '') === frequency)
  const validGroupValues = new Set<string>([
    '',
    'NEW',
    ...localPendingGroups.map((draft) => `local:${draft.localId}`),
    ...draftGroups.map((order) => `existing:${order.id}`),
  ])
  const chosenGroup = validGroupValues.has(infusionGroup) ? infusionGroup : ''
  const groupUnavailable = Boolean(infusionGroup && !validGroupValues.has(infusionGroup))
  const frequencyOptions = (frequencies.data ?? []).map((value) => ({
    value: value.code, label: value.name,
    secondaryText: `${value.code}${value.executionTimes.length ? ` · ${value.executionTimes.join('/')}` : ''}`,
    searchKeywords: [value.code, value.shortName ?? ''],
  }))
  // 剂量单位候选来自所选药品的主数据（默认剂量单位、制剂单位、规格单位），不手输。
  const medicationRaw = medication?.raw
  const dispensableProduct = medicationRaw ? resolveDispensableProduct(medicationRaw, episode.organizationId) : undefined
  const doseUnits = [...new Set([
    medicationRaw?.defaultDoseUnit,
    medicationRaw?.preparationUnit,
    medicationRaw?.strengthUnit,
    editingDraft?.dosageUnit,
  ].filter((value): value is string => Boolean(value)))]

  const resetComposerRow = (keepGroupFromAppend: boolean) => {
    setMedication(undefined); setService(undefined); setNursingName(''); setNursingCode('NURSING')
    setDosage(''); setDosageUnit(''); setQuantity('1'); setSelfProvided(false)
    setFirstDayTimes(''); setPlannedStartAt(''); setPlannedStartOpen(false)
    setInstructions(''); setInfusionRate(''); setPriorityCode('ROUTINE')
    if (keepGroupFromAppend && appendGroupTarget) {
      setRoute(appendGroupTarget.routeCode ?? '')
      setFrequency(appendGroupTarget.frequencyCode ?? '')
      setInfusionGroup(`existing:${appendGroupTarget.groupId}`)
    } else {
      setRoute(''); setFrequency(''); setInfusionGroup('')
    }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => itemCellRef.current?.querySelector<HTMLInputElement>('input')?.focus())
    }
  }

  const changeCategory = (value: InpatientOrderCategory) => {
    if (category === value) return
    setCategory(value); setMedication(undefined); setService(undefined); setNursingName(''); setNursingCode('NURSING')
    setValidation(''); setDosage(''); setDosageUnit(''); setRoute(''); setFrequency('')
    setQuantity('1'); setSelfProvided(false); setInfusionGroup(''); setInfusionRate('')
    if (editingDraft) onCancelEdit?.()
    if (appendGroupTarget && value !== 'MEDICATION') onFinishAppendGroup?.()
  }

  const submitDraft = async () => {
    if (busy || groupUnavailable) return
    let catalogItemId: string | undefined
    let itemCode: string | undefined
    let itemName: string | undefined
    let spec: string | undefined
    let unitCode: string | undefined
    let unitPrice: number | undefined
    let skinTestRequired: boolean | undefined
    let antimicrobialLevel: string | undefined

    if (category === 'MEDICATION') {
      if (medication?.raw) {
        const knowledge = medication.raw
        const product = resolveDispensableProduct(knowledge, episode.organizationId)
        if (!product) { setValidation('请选择已启用且可开立的药品产品。'); return }
        catalogItemId = product.product.id
        itemCode = knowledge.code
        itemName = knowledge.name
        spec = knowledge.preparationSpec
        unitCode = product.product.unitCode ?? knowledge.preparationUnit
        skinTestRequired = knowledge.skinTestRequired
        antimicrobialLevel = knowledge.sdAntimicrobialLevel
      } else if (editingDraft && editingDraft.orderCategory === 'MEDICATION' && editingDraft.catalogItemId) {
        catalogItemId = editingDraft.catalogItemId
        itemCode = editingDraft.itemCode
        itemName = editingDraft.itemName
        spec = editingDraft.spec
        unitCode = editingDraft.unitCode
        unitPrice = editingDraft.unitPrice
        skinTestRequired = editingDraft.skinTestRequired
        antimicrobialLevel = editingDraft.antimicrobialLevel
      } else {
        setValidation('请选择已启用且可开立的药品产品。')
        return
      }
      if (!dosage || Number(dosage) <= 0 || !dosageUnit.trim()) { setValidation('药品医嘱需要填写有效剂量和剂量单位。'); return }
      if (!route) { setValidation('请选择给药途径。'); return }
    } else if (category === 'SERVICE') {
      if (service?.raw) {
        catalogItemId = service.raw.id
        itemCode = service.raw.code
        itemName = service.raw.name
        unitCode = service.raw.unitCode
      } else if (editingDraft && editingDraft.orderCategory === 'SERVICE' && editingDraft.catalogItemId) {
        catalogItemId = editingDraft.catalogItemId
        itemCode = editingDraft.itemCode
        itemName = editingDraft.itemName
        unitCode = editingDraft.unitCode
      } else {
        setValidation('请选择诊疗项目。')
        return
      }
      const parsedQty = Number(quantity)
      if (!quantity || Number.isNaN(parsedQty) || parsedQty <= 0) {
        setValidation('诊疗医嘱数量必须大于 0。')
        return
      }
    } else {
      itemName = nursingName.trim()
      itemCode = nursingCode || 'NURSING'
      if (!itemName) { setValidation('请填写护理医嘱内容。'); return }
    }

    let parsedFirstDay: number | undefined
    if (durationType === 'LONG_TERM' && firstDayTimes.trim()) {
      const value = Number(firstDayTimes)
      if (!Number.isInteger(value) || value < 1 || value > 24) {
        setValidation('首日次数须为 1–24 之间的整数。')
        return
      }
      parsedFirstDay = value
    }

    const plannedStartIso = plannedStartAt.trim() ? businessWallTimeToIso(plannedStartAt.trim()) : undefined
    const parsedQuantity = category === 'SERVICE' ? Number(quantity) : undefined
    const routeName = routes.data?.find((item) => item.code === route)?.name

    setValidation('')
    if (useQueueMode && onQueueDraft) {
      const infusionGroupMode = !isInfusion || !chosenGroup
        ? 'NONE'
        : chosenGroup === 'NEW'
          ? 'NEW'
          : chosenGroup.startsWith('local:')
            ? 'LOCAL'
            : 'EXISTING'
      const localId = editingDraft?.localId ?? `pending-${crypto.randomUUID()}`
      const queuedDraft: PendingInpatientOrderDraft = {
        localId,
        orderCategory: category,
        durationType,
        priorityCode,
        catalogItemId,
        itemCode,
        itemName,
        spec,
        unitCode,
        unitPrice,
        dosageAmount: dosage ? Number(dosage) : undefined,
        dosageUnit: dosageUnit.trim() || undefined,
        routeCode: route.trim() || undefined,
        routeName,
        frequencyCode: frequency.trim() || undefined,
        quantity: parsedQuantity,
        selfProvided: category === 'MEDICATION' ? selfProvided : undefined,
        plannedStartAt: plannedStartIso,
        firstDayTimes: parsedFirstDay,
        instructions: instructions.trim() || undefined,
        infusionGroupMode,
        localInfusionGroupId: infusionGroupMode === 'LOCAL' ? chosenGroup.slice('local:'.length) : undefined,
        existingInfusionGroupId: infusionGroupMode === 'EXISTING' ? chosenGroup.slice('existing:'.length) : undefined,
        infusionRateText: infusionGroupMode === 'NEW' ? infusionRate.trim() || undefined : undefined,
        skinTestRequired,
        antimicrobialLevel,
      }
      onQueueDraft(queuedDraft)
      // 刚新建本地输液组主药时，若未处于编辑状态，自动切为下一条默认不成组并给出可继续成组提示
      resetComposerRow(Boolean(appendGroupTarget))
      setCreatedNotice(editingDraft
        ? `已更新待保存医嘱：${itemName}`
        : `已加入待保存：${itemName}，可继续录入下一条`)
      return
    }

    try {
      const existingGroupId = isInfusion && chosenGroup.startsWith('existing:')
        ? chosenGroup.slice('existing:'.length)
        : undefined
      await onCreate({
        episodeId: episode.id, orderCategory: category, durationType, priorityCode,
        catalogItemId, itemCode, itemName,
        dosageAmount: dosage ? Number(dosage) : undefined, dosageUnit: dosageUnit.trim() || undefined,
        routeCode: route.trim() || undefined, frequencyCode: frequency.trim() || undefined,
        quantity: parsedQuantity,
        selfProvided: category === 'MEDICATION' ? selfProvided : undefined,
        plannedStartAt: plannedStartIso,
        firstDayTimes: parsedFirstDay,
        instructions: instructions.trim() || undefined, commandCode: `ORDER-CREATE-${crypto.randomUUID()}`,
        startInfusionGroup: isInfusion && chosenGroup === 'NEW' || undefined,
        infusionGroupId: existingGroupId,
        infusionRateText: isInfusion && chosenGroup === 'NEW' ? infusionRate.trim() || undefined : undefined,
      })
      resetComposerRow(Boolean(appendGroupTarget))
      setCreatedNotice(appendGroupTarget
        ? `已加入输液组：${itemName}，可继续添加同组药品`
        : `已加入草稿：${itemName}，可继续录入下一条`)
    } catch { /* Mutation state renders the server error in the workspace alert. */ }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void submitDraft()
  }
  const handleEnterSubmit = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    void submitDraft()
  }
  const loadError = category === 'MEDICATION' && (routes.error || frequencies.error)
  const selectedMedicationRaw = medication?.raw
  const matchedComposerAllergies = category === 'MEDICATION' && selectedMedicationRaw
    ? allergies.filter((value) => value.assertionType === 'ALLERGY' && value.categoryCode === 'DRUG'
      && value.substanceCode?.toLowerCase() === selectedMedicationRaw.code.toLowerCase())
    : []

  const isInline = variant === 'inline-row'
  const controlSize: 'sm' | 'md' | undefined = isInline ? 'sm' : undefined

  const categorySelect = <Select size={controlSize} aria-label="医嘱类别" value={category} clearable={false} searchable={false}
    options={[
      { value: 'MEDICATION', label: '药品' },
      { value: 'SERVICE', label: '诊疗' },
      { value: 'NURSING', label: '护理' },
    ]} onChange={(value) => changeCategory(value as InpatientOrderCategory)} />

  const durationSelect = <Select size={controlSize} aria-label="医嘱时效" value={durationType} clearable={false} searchable={false}
    options={[
      { value: 'TEMPORARY', label: '临时' },
      { value: 'LONG_TERM', label: '长期' },
    ]} onChange={(value) => {
      const next = value as InpatientOrderDurationType
      setDurationType(next)
      if (next !== 'LONG_TERM') setFirstDayTimes('')
      if (appendGroupTarget && appendGroupTarget.durationType !== next) {
        onFinishAppendGroup?.()
      }
      setInfusionGroup('')
      setInfusionRate('')
    }} />

  const prioritySelect = <Select size={controlSize} aria-label="医嘱紧急程度" value={priorityCode} clearable={false} searchable={false}
    options={[
      { value: 'ROUTINE', label: '常规' },
      { value: 'URGENT', label: '加急' },
      { value: 'STAT', label: 'ST' },
    ]} onChange={(value) => setPriorityCode(value as InpatientOrderPriorityCode)} />

  const infusionGroupOptions = [
    { value: '', label: '不成组' },
    { value: 'NEW', label: '新建输液组' },
    ...localPendingGroups.map((draft) => ({ value: `local:${draft.localId}`, label: `同组(待保存) · ${draft.itemName}` })),
    ...draftGroups.map((order) => ({ value: `existing:${order.id}`, label: `加入 · ${order.itemName}` })),
  ]

  const medicationInlineMeta = category === 'MEDICATION' && selectedMedicationRaw ? (
    <div className="inpatient-composer-meta-line">
      {selectedMedicationRaw.preparationSpec && <span>规格：{selectedMedicationRaw.preparationSpec}</span>}
      {dispensableProduct?.product.unitCode && <span>单位：{dispensableProduct.product.unitCode}</span>}
      {selectedMedicationRaw.skinTestRequired && <Tag tone="warning">需皮试</Tag>}
      {selectedMedicationRaw.antimicrobial && (
        <Tag tone={selectedMedicationRaw.sdAntimicrobialLevel === 'SPECIAL' ? 'danger' : 'warning'}>
          抗菌{selectedMedicationRaw.sdAntimicrobialLevel ? `·${selectedMedicationRaw.sdAntimicrobialLevel}` : ''}
        </Tag>
      )}
    </div>
  ) : null

  const itemControl = category === 'MEDICATION'
    ? <div className="inpatient-inline-item-stack">
        <div className="inpatient-inline-item-search">
          <ClinicalResourceSearch<MedicationKnowledge> size={controlSize} api={api} resource="medication" organizationId={episode.organizationId}
            value={medication} onChange={(value) => {
              setMedication(value); const item = value?.raw; setDosage(item?.defaultDose ? String(item.defaultDose) : '')
              setDosageUnit(item?.defaultDoseUnit ?? item?.preparationUnit ?? '')
              if (appendGroupTarget) {
                setRoute(appendGroupTarget.routeCode ?? item?.defaultRoute ?? '')
                setFrequency(appendGroupTarget.frequencyCode ?? item?.defaultFrequency ?? '')
                setInfusionGroup(`existing:${appendGroupTarget.groupId}`)
              } else {
                setRoute(item?.defaultRoute ?? ''); setFrequency(item?.defaultFrequency ?? '')
                setInfusionGroup(''); setInfusionRate('')
              }
              setValidation('')
            }} aria-label="搜索住院药品"
            placeholder={editingDraft?.orderCategory === 'MEDICATION' ? editingDraft.itemName : '搜索药品'} />
          {selectedMedicationRaw && onInspectMedication && <IconActionButton icon={<Icon name="book-open" />}
            label={`查看 ${selectedMedicationRaw.name} 说明书`}
            onClick={() => onInspectMedication(selectedMedicationRaw.name)} />}
        </div>
        {medicationInlineMeta}
      </div>
    : category === 'SERVICE' ? <ClinicalResourceSearch<ServiceCatalogItem> size={controlSize} api={api} resource="service"
      organizationId={episode.organizationId} value={service} onChange={(value) => { setService(value); setValidation('') }}
      aria-label="搜索住院诊疗项目"
      placeholder={editingDraft?.orderCategory === 'SERVICE' ? editingDraft.itemName : '搜索诊疗'} />
    : <div className="inpatient-inline-item-stack">
        <Input size={controlSize}
          aria-label="护理医嘱内容" disabled={busy} value={nursingName} maxLength={300} placeholder="护理/饮食内容"
          onKeyDown={handleEnterSubmit} onChange={(event) => { setNursingName(event.target.value); setNursingCode('NURSING') }} />
        {isInline && <div className="inpatient-nursing-presets" aria-label="常用护理饮食快捷项">
          {INPATIENT_NURSING_PRESETS.slice(0, 6).map((preset) => (
            <Button key={preset.code} size="sm" variant="text"
              onClick={() => {
                setNursingName(preset.name)
                setNursingCode(preset.code)
                setDurationType(preset.durationType)
                setFrequency(preset.frequencyCode ?? '')
                if (preset.instructions && !instructions) setInstructions(preset.instructions)
                setValidation('')
              }}>{preset.name}</Button>
          ))}
        </div>}
      </div>

  const alertsBlock = <>
    {editingDraft && <div className="inpatient-grouping-banner" role="status">
      <span>正在修改待保存医嘱「{editingDraft.itemName}」</span>
      {onCancelEdit && <Button type="button" size="sm" variant="secondary" onClick={() => {
        onCancelEdit(); resetComposerRow(false)
      }}>取消修改</Button>}
    </div>}
    {appendGroupTarget && <div className="inpatient-grouping-banner" role="status">
      <span>正在向输液组「{appendGroupTarget.itemName}」追加同组药品</span>
      {onFinishAppendGroup && <Button type="button" size="sm" variant="secondary" onClick={() => {
        onFinishAppendGroup(); setInfusionGroup(''); setInfusionRate('')
      }}>结束成组</Button>}
    </div>}
    {matchedComposerAllergies.length > 0 && <Alert tone="error" placement="inline">
      过敏高危提醒：患者对「{matchedComposerAllergies.map((item) => item.substanceDisplay).join('、')}」过敏，请谨慎开立并在签署时核实覆盖原因。
    </Alert>}
    {createdNotice && <Alert tone="success" placement="inline">{createdNotice}</Alert>}
    {groupUnavailable && <Alert>所选输液组已不可加入，请重新选择输液组或明确选择不成组。</Alert>}
    {(validation || loadError) && <Alert>{validation || (routes.error ? '给药途径数据加载失败' : '频次数据加载失败')}</Alert>}
  </>

  const hasSubrowAlerts = Boolean(editingDraft || appendGroupTarget || matchedComposerAllergies.length > 0
    || createdNotice || groupUnavailable || validation || loadError)

  if (isInline) {
    return <>
      <tr className="inpatient-inline-composer-row" aria-label="新开医嘱" inert={busy || undefined}>
        <td>
          <div className="inpatient-inline-type-row">
            {categorySelect}
            {durationSelect}
            {prioritySelect}
          </div>
        </td>
        <td>
          <div ref={itemCellRef} className="inpatient-inline-item-cell">
            {itemControl}
          </div>
        </td>
        <td>
          {category === 'MEDICATION' ? (
            <div className="inpatient-inline-directions-stack">
              <div className="inpatient-inline-directions-row">
                <div className="inpatient-inline-field--dose">
                  <UnitNumberInput size="sm" aria-label="住院医嘱剂量" value={dosage} unit={dosageUnit} units={doseUnits}
                    min="0.01" step="0.01" placeholder="剂量" onValueChange={setDosage} onUnitChange={setDosageUnit} />
                </div>
                <div className="inpatient-inline-field--route">
                  <Select size="sm" aria-label="住院医嘱给药途径" value={route}
                    onChange={(value) => { setRoute(value); if (!appendGroupTarget) setInfusionGroup(''); setInfusionRate('') }}
                    showValue loading={routes.isPending} placeholder="途径" options={routeOptions} />
                </div>
                <div className="inpatient-inline-field--freq">
                  <Select size="sm" aria-label="住院医嘱频次" value={frequency}
                    onChange={(value) => { setFrequency(value); if (!appendGroupTarget) setInfusionGroup(''); setInfusionRate('') }}
                    showValue loading={frequencies.isPending} placeholder="频次" popoverMinWidth={240} options={frequencyOptions} />
                </div>
                <label className="inpatient-inline-check" title="患者自备药品">
                  <input type="checkbox" checked={selfProvided} onChange={(event) => setSelfProvided(event.target.checked)} />
                  <span>自备</span>
                </label>
                {durationType === 'LONG_TERM' && (
                  <div className="inpatient-inline-field--first-day">
                    <Input size="sm" type="number" min={1} max={24} step={1}
                      aria-label="首日次数" value={firstDayTimes} placeholder="首日"
                      onKeyDown={handleEnterSubmit} onChange={(event) => setFirstDayTimes(event.target.value)} />
                  </div>
                )}
              </div>
              {isInfusion && <div className="inpatient-inline-infusion-row">
                <div className="inpatient-inline-field--group">
                  <Select size="sm" aria-label="住院输液组" value={infusionGroup}
                    options={infusionGroupOptions}
                    onChange={(value) => { setInfusionGroup(value); setInfusionRate('') }} clearable={false} />
                </div>
                {infusionGroup === 'NEW' && <div className="inpatient-inline-field--rate">
                  <Input size="sm" aria-label="医嘱滴速" value={infusionRate} placeholder="滴速如40滴/分"
                    maxLength={80} onKeyDown={handleEnterSubmit} onChange={(event) => setInfusionRate(event.target.value)} />
                </div>}
              </div>}
            </div>
          ) : (
            <div className="inpatient-inline-nonmed-row">
              {category === 'SERVICE' && (
                <div className="inpatient-inline-field--qty">
                  <Input size="sm" type="number" min={1} step={1}
                    aria-label="诊疗医嘱数量" value={quantity} placeholder="数量"
                    onKeyDown={handleEnterSubmit} onChange={(event) => setQuantity(event.target.value)} />
                </div>
              )}
              <div className="inpatient-inline-field--freq">
                <Select size="sm" aria-label="住院医嘱频次" value={frequency}
                  onChange={setFrequency} showValue loading={frequencies.isPending}
                  placeholder="频次" popoverMinWidth={240} options={frequencyOptions} />
              </div>
              {durationType === 'LONG_TERM' && (
                <div className="inpatient-inline-field--first-day">
                  <Input size="sm" type="number" min={1} max={24} step={1}
                    aria-label="首日次数" value={firstDayTimes} placeholder="首日"
                    onKeyDown={handleEnterSubmit} onChange={(event) => setFirstDayTimes(event.target.value)} />
                </div>
              )}
            </div>
          )}
        </td>
        <td>
          <div className="inpatient-inline-instructions-stack">
            <div className="inpatient-inline-instructions-row">
              <Input size="sm" aria-label="住院医嘱执行说明" value={instructions}
                maxLength={2000} placeholder="嘱托/说明"
                onKeyDown={handleEnterSubmit} onChange={(event) => setInstructions(event.target.value)} />
              <IconActionButton icon={<Icon name="calendar" />} label="设置预约开始时间"
                onClick={() => setPlannedStartOpen((open) => !open)} />
            </div>
            {(plannedStartOpen || plannedStartAt) && (
              <DateTimePicker aria-label="预约开始时间" value={plannedStartAt}
                onChange={setPlannedStartAt} placeholder="预约开始时间" />
            )}
          </div>
        </td>
        <td className={tableCellClass('status')}>
          <StatusBadge tone="neutral">{editingDraft ? '编辑' : '新开'}</StatusBadge>
        </td>
        <td className={tableCellClass('actions')}>
          <div className="inpatient-inline-composer-actions">
            {useQueueMode ? (
              <>
                <Button size="sm" type="button" variant="primary" busy={busy} disabled={groupUnavailable}
                  onClick={() => void submitDraft()}>
                  <Icon name={editingDraft ? 'check' : 'add'} />
                  <span>{editingDraft ? '更新' : '加入'}</span>
                </Button>
                {onCancel && <IconActionButton icon={<Icon name="close" />} label="收起录入行" onClick={onCancel} />}
              </>
            ) : (
              <>
                <Button size="sm" type="button" busy={busy} disabled={groupUnavailable} onClick={() => void submitDraft()}>保存草稿</Button>
                {onCancel && <Button size="sm" type="button" variant="secondary" onClick={onCancel}>取消</Button>}
              </>
            )}
          </div>
        </td>
      </tr>
      {hasSubrowAlerts && <tr className="inpatient-inline-composer-subrow">
        <td colSpan={columnCount}>
          <div className="inpatient-inline-composer-alerts">{alertsBlock}</div>
        </td>
      </tr>}
    </>
  }

  return <form className="inpatient-order-composer" aria-label="新开医嘱" inert={busy} onSubmit={submit}>
    {alertsBlock}
    <div className="ui-query-filters">
      <FormField className="inpatient-composer-field--xs" label="医嘱类别" required>{categorySelect}</FormField>
      <FormField className="inpatient-composer-field--s" label="时效" required>{durationSelect}</FormField>
      <FormField className="inpatient-composer-field--xs" label="紧急度">{prioritySelect}</FormField>
      <FormField className="inpatient-composer-field--item" label={`${inpatientOrderCategoryLabel(category)}内容`} required>
        <div ref={itemCellRef}>{itemControl}</div>
      </FormField>
      {category === 'MEDICATION' && <>
        <FormField className="inpatient-composer-field--dose" label="剂量" required><UnitNumberInput aria-label="住院医嘱剂量"
          value={dosage} unit={dosageUnit} units={doseUnits} min="0.01" step="0.01" placeholder="剂量"
          onValueChange={setDosage} onUnitChange={setDosageUnit} /></FormField>
        <FormField className="inpatient-composer-field--s" label="给药途径" required><Select aria-label="住院医嘱给药途径" value={route}
          onChange={(value) => { setRoute(value); setInfusionGroup(''); setInfusionRate('') }} showValue loading={routes.isPending} placeholder="请选择"
          options={routeOptions} /></FormField>
        <FormField className="inpatient-composer-field--s" label="频次"><Select aria-label="住院医嘱频次" value={frequency}
          onChange={(value) => { setFrequency(value); setInfusionGroup(''); setInfusionRate('') }} showValue loading={frequencies.isPending} placeholder="请选择" popoverMinWidth={260}
          options={frequencyOptions} /></FormField>
      </>}
    </div>
    <div className="ui-query-filters">
      {isInfusion && <>
        <FormField className="inpatient-composer-field--s" label="输液组"><Select aria-label="住院输液组" value={infusionGroup}
          options={infusionGroupOptions}
          onChange={(value) => { setInfusionGroup(value); setInfusionRate('') }} clearable={false} /></FormField>
        {infusionGroup === 'NEW' && <FormField className="inpatient-composer-field--s" label="滴速"><input aria-label="医嘱滴速" value={infusionRate}
          maxLength={80} onChange={(event) => setInfusionRate(event.target.value)} /></FormField>}
      </>}
      <FormField className="inpatient-composer-field--grow" label="执行说明"><input aria-label="住院医嘱执行说明" value={instructions}
        maxLength={2000} placeholder="可选：部位、注意事项或执行要求"
        onChange={(event) => setInstructions(event.target.value)} /></FormField>
      <div className="inpatient-order-composer__actions">
        {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>取消</Button>}
        <Button type="submit" busy={busy} disabled={groupUnavailable}>保存草稿</Button>
      </div>
    </div>
  </form>
}

function EditablePendingOrderRow({
  draft,
  leadingEmptyCell = false,
  groupMeta,
  orders,
  pendingDrafts,
  allergies,
  routes,
  routeOptions,
  frequencyOptions,
  routesLoading,
  frequenciesLoading,
  busy,
  onChange,
  onFinishEdit,
  onRemove,
  onInspectMedication,
}: {
  draft: PendingInpatientOrderDraft
  leadingEmptyCell?: boolean
  groupMeta?: PendingGroupMeta
  orders: InpatientOrder[]
  pendingDrafts: PendingInpatientOrderDraft[]
  allergies: AllergyIntolerance[]
  routes: Array<{ code: string; name: string; executionType?: string }>
  routeOptions: Array<{ value: string; label: string; secondaryText?: string; searchKeywords?: string[] }>
  frequencyOptions: Array<{ value: string; label: string; secondaryText?: string; searchKeywords?: string[] }>
  routesLoading: boolean
  frequenciesLoading: boolean
  busy: boolean
  onChange: (patch: Partial<PendingInpatientOrderDraft>) => void
  onFinishEdit: (focusSearch: boolean) => void
  onRemove: () => void
  onInspectMedication?: (medicationName: string) => void
}) {
  const bracketPosition = groupMeta?.bracketPosition ?? 'NONE'
  const isInfusion = draft.orderCategory === 'MEDICATION'
    && routes.some((item) => item.code === draft.routeCode && item.executionType === 'INFUSION')

  const draftGroups = orders.filter((order) => order.id === order.infusionGroupId && order.status === 'DRAFT'
    && order.durationType === draft.durationType && (order.frequencyCode ?? '') === (draft.frequencyCode ?? '')
    && orders.filter((member) => member.infusionGroupId === order.id).every((member) => member.status === 'DRAFT'))
  const localPendingGroups = pendingDrafts.filter((item) =>
    item.localId !== draft.localId
    && item.infusionGroupMode === 'NEW'
    && item.durationType === draft.durationType
    && (item.frequencyCode ?? '') === (draft.frequencyCode ?? ''))
  const infusionGroupValue = draft.infusionGroupMode === 'NEW'
    ? 'NEW'
    : draft.infusionGroupMode === 'LOCAL' && draft.localInfusionGroupId
      ? `local:${draft.localInfusionGroupId}`
      : draft.infusionGroupMode === 'EXISTING' && draft.existingInfusionGroupId
        ? `existing:${draft.existingInfusionGroupId}`
        : ''
  const infusionGroupOptions = [
    { value: '', label: '不成组' },
    { value: 'NEW', label: '新建输液组' },
    ...localPendingGroups.map((item) => ({ value: `local:${item.localId}`, label: `同组 · ${item.itemName}` })),
    ...draftGroups.map((order) => ({ value: `existing:${order.id}`, label: `加入 · ${order.itemName}` })),
  ]

  const matchedAllergies = draft.orderCategory === 'MEDICATION' && draft.itemCode
    ? allergies.filter((value) => value.assertionType === 'ALLERGY' && value.categoryCode === 'DRUG'
      && value.substanceCode?.toLowerCase() === draft.itemCode?.toLowerCase())
    : []

  return (
    <tr className="inpatient-pending-order-row" inert={busy || undefined}>
      {leadingEmptyCell && <td />}
      <td>
        <div className="inpatient-inline-type-row">
          <Select size="sm" aria-label={`医嘱时效 ${draft.itemName}`} value={draft.durationType}
            clearable={false} searchable={false}
            options={[{ value: 'TEMPORARY', label: '临时' }, { value: 'LONG_TERM', label: '长期' }]}
            onChange={(value) => {
              const next = value as InpatientOrderDurationType
              onChange({
                durationType: next,
                firstDayTimes: next === 'LONG_TERM' ? draft.firstDayTimes : undefined,
                infusionGroupMode: 'NONE',
                localInfusionGroupId: undefined,
                existingInfusionGroupId: undefined,
                infusionRateText: undefined,
              })
            }} />
          <Select size="sm" aria-label={`医嘱紧急程度 ${draft.itemName}`} value={draft.priorityCode}
            clearable={false} searchable={false}
            options={[{ value: 'ROUTINE', label: '常规' }, { value: 'URGENT', label: '加急' }, { value: 'STAT', label: 'ST' }]}
            onChange={(value) => onChange({ priorityCode: value as InpatientOrderPriorityCode })} />
        </div>
      </td>
      <td>
        <div className="inpatient-order-item-cell">
          {bracketPosition !== 'NONE' && (
            <span className={`inpatient-group-bracket is-${bracketPosition.toLowerCase()}`}
              title={groupMeta?.isHead ? '输液组主药' : '同组输液'} aria-hidden="true" />
          )}
          <div className="inpatient-order-item-main">
            <div className="inpatient-order-item-line">
              {draft.orderCategory === 'NURSING' ? (
                <div className="inpatient-pending-nursing-input">
                  <Input id={inpatientOrderFieldId(draft.localId, 'name')} size="sm" aria-label="护理医嘱内容" value={draft.itemName} maxLength={300}
                    onKeyDown={(event) => advanceOnEnter(event, { type: 'control', id: inpatientOrderFieldId(draft.localId, 'freq') })}
                    onChange={(event) => onChange({ itemName: event.target.value })} />
                </div>
              ) : (
                <span className="inpatient-order-item-name" title={[draft.itemName, draft.spec, draft.manufacturerName].filter(Boolean).join(' · ')}>
                  {draft.itemName}
                </span>
              )}
              {(draft.spec || draft.manufacturerName) && (
                <span className="inpatient-order-spec-text" title={[draft.spec, draft.manufacturerName].filter(Boolean).join(' · ')}>
                  {[draft.spec, draft.manufacturerName].filter(Boolean).join(' · ')}
                </span>
              )}
              {draft.orderCategory === 'MEDICATION' && onInspectMedication && (
                <IconActionButton icon={<Icon name="book-open" />} label={`查看 ${draft.itemName} 说明书`}
                  onClick={() => onInspectMedication(draft.itemName)} />
              )}
              {draft.skinTestRequired && <Tag tone="warning">皮试</Tag>}
              {draft.antimicrobialLevel && (
                <Tag tone={draft.antimicrobialLevel === 'SPECIAL' ? 'danger' : 'warning'}>抗菌</Tag>
              )}
              {matchedAllergies.length > 0 && <Tag tone="danger">过敏提醒</Tag>}
            </div>
          </div>
        </div>
      </td>
      <td>
        {draft.orderCategory === 'MEDICATION' ? (
          <div className="inpatient-inline-directions-stack">
            <div className="inpatient-inline-directions-row">
              <div className="inpatient-inline-field--dose">
                <UnitNumberInput id={inpatientOrderFieldId(draft.localId, 'dose')} size="sm" aria-label={`住院医嘱剂量 ${draft.itemName}`}
                  value={draft.dosageAmount !== undefined ? String(draft.dosageAmount) : ''}
                  unit={draft.dosageUnit ?? ''}
                  units={draft.doseUnits ?? (draft.dosageUnit ? [draft.dosageUnit] : [])}
                  min="0.01" step="0.01" placeholder="剂量"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') { event.preventDefault(); focusInpatientSmartSearch(false); return }
                    advanceOnEnter(event, { type: 'control', id: inpatientOrderFieldId(draft.localId, 'route') })
                  }}
                  onValueChange={(value) => onChange({ dosageAmount: value ? Number(value) : undefined })}
                  onUnitChange={(unit) => onChange({ dosageUnit: unit })} />
              </div>
              <div className="inpatient-inline-field--route">
                <Select id={inpatientOrderFieldId(draft.localId, 'route')} size="sm" aria-label={`住院医嘱给药途径 ${draft.itemName}`} value={draft.routeCode ?? ''}
                  showValue loading={routesLoading} placeholder="途径" options={routeOptions}
                  onChange={(value) => {
                    onChange({
                      routeCode: value || undefined,
                      routeName: routes.find((item) => item.code === value)?.name,
                      infusionGroupMode: 'NONE',
                      localInfusionGroupId: undefined,
                      existingInfusionGroupId: undefined,
                      infusionRateText: undefined,
                    })
                    if (value) focusInpatientControlAfterSelection(inpatientOrderFieldId(draft.localId, 'freq'))
                  }} />
              </div>
              <div className="inpatient-inline-field--freq">
                <Select id={inpatientOrderFieldId(draft.localId, 'freq')} size="sm" aria-label={`住院医嘱频次 ${draft.itemName}`} value={draft.frequencyCode ?? ''}
                  showValue loading={frequenciesLoading} placeholder="频次" popoverMinWidth={240} options={frequencyOptions}
                  onChange={(value) => {
                    onChange({ frequencyCode: value || undefined })
                    if (value) {
                      focusInpatientControlAfterSelection(inpatientOrderFieldId(
                        draft.localId,
                        draft.durationType === 'LONG_TERM' ? 'firstDay' : 'instructions',
                      ))
                    }
                  }} />
              </div>
              <label className="inpatient-inline-check" title="患者自备药品">
                <input type="checkbox" checked={Boolean(draft.selfProvided)}
                  onChange={(event) => onChange({ selfProvided: event.target.checked })} />
                <span>自备</span>
              </label>
              {draft.durationType === 'LONG_TERM' && (
                <div className="inpatient-inline-field--first-day">
                  <Input id={inpatientOrderFieldId(draft.localId, 'firstDay')} size="sm" type="number" min={1} max={24} step={1}
                    aria-label={`首日次数 ${draft.itemName}`}
                    value={draft.firstDayTimes !== undefined ? String(draft.firstDayTimes) : ''}
                    placeholder="首日"
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') { event.preventDefault(); focusInpatientSmartSearch(false); return }
                      advanceOnEnter(event, { type: 'control', id: inpatientOrderFieldId(draft.localId, 'instructions') })
                    }}
                    onChange={(event) => onChange({ firstDayTimes: event.target.value ? Number(event.target.value) : undefined })} />
                </div>
              )}
            </div>
            {isInfusion && (
              <div className="inpatient-inline-infusion-row">
                <div className="inpatient-inline-field--group">
                  <Select size="sm" aria-label={`住院输液组 ${draft.itemName}`} value={infusionGroupValue}
                    options={infusionGroupOptions} clearable={false}
                    onChange={(value) => {
                      if (!value) {
                        onChange({ infusionGroupMode: 'NONE', localInfusionGroupId: undefined, existingInfusionGroupId: undefined, infusionRateText: undefined })
                      } else if (value === 'NEW') {
                        onChange({ infusionGroupMode: 'NEW', localInfusionGroupId: undefined, existingInfusionGroupId: undefined })
                      } else if (value.startsWith('local:')) {
                        onChange({ infusionGroupMode: 'LOCAL', localInfusionGroupId: value.slice('local:'.length), existingInfusionGroupId: undefined, infusionRateText: undefined })
                      } else if (value.startsWith('existing:')) {
                        onChange({ infusionGroupMode: 'EXISTING', existingInfusionGroupId: value.slice('existing:'.length), localInfusionGroupId: undefined, infusionRateText: undefined })
                      }
                    }} />
                </div>
                {draft.infusionGroupMode === 'NEW' && (
                  <div className="inpatient-inline-field--rate">
                    <Input size="sm" aria-label={`医嘱滴速 ${draft.itemName}`}
                      value={draft.infusionRateText ?? ''} placeholder="滴速如40滴/分" maxLength={80}
                      onChange={(event) => onChange({ infusionRateText: event.target.value || undefined })} />
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="inpatient-inline-nonmed-row">
            {draft.orderCategory === 'SERVICE' && (
              <div className="inpatient-inline-field--qty">
                <Input id={inpatientOrderFieldId(draft.localId, 'qty')} size="sm" type="number" min={1} step={1}
                  aria-label={`诊疗医嘱数量 ${draft.itemName}`}
                  value={draft.quantity !== undefined ? String(draft.quantity) : '1'}
                  placeholder="数量"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') { event.preventDefault(); focusInpatientSmartSearch(false); return }
                    advanceOnEnter(event, { type: 'control', id: inpatientOrderFieldId(draft.localId, 'freq') })
                  }}
                  onChange={(event) => onChange({ quantity: event.target.value ? Number(event.target.value) : undefined })} />
              </div>
            )}
            <div className="inpatient-inline-field--freq">
              <Select id={inpatientOrderFieldId(draft.localId, 'freq')} size="sm" aria-label={`住院医嘱频次 ${draft.itemName}`} value={draft.frequencyCode ?? ''}
                showValue loading={frequenciesLoading} placeholder="频次" popoverMinWidth={240} options={frequencyOptions}
                onChange={(value) => {
                  onChange({ frequencyCode: value || undefined })
                  if (value) {
                    focusInpatientControlAfterSelection(inpatientOrderFieldId(
                      draft.localId,
                      draft.durationType === 'LONG_TERM' ? 'firstDay' : 'instructions',
                    ))
                  }
                }} />
            </div>
            {draft.durationType === 'LONG_TERM' && (
              <div className="inpatient-inline-field--first-day">
                <Input id={inpatientOrderFieldId(draft.localId, 'firstDay')} size="sm" type="number" min={1} max={24} step={1}
                  aria-label={`首日次数 ${draft.itemName}`}
                  value={draft.firstDayTimes !== undefined ? String(draft.firstDayTimes) : ''}
                  placeholder="首日"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') { event.preventDefault(); focusInpatientSmartSearch(false); return }
                    advanceOnEnter(event, { type: 'control', id: inpatientOrderFieldId(draft.localId, 'instructions') })
                  }}
                  onChange={(event) => onChange({ firstDayTimes: event.target.value ? Number(event.target.value) : undefined })} />
              </div>
            )}
          </div>
        )}
      </td>
      <td>
        <Input id={inpatientOrderFieldId(draft.localId, 'instructions')} size="sm" aria-label={`住院医嘱执行说明 ${draft.itemName}`}
          value={draft.instructions ?? ''} maxLength={2000} placeholder="嘱托/说明"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              onFinishEdit(false)
              focusInpatientSmartSearch(false)
              return
            }
            if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !event.nativeEvent?.isComposing) {
              event.preventDefault()
              onFinishEdit(true)
            }
          }}
          onChange={(event) => onChange({ instructions: event.target.value || undefined })} />
      </td>
      <td>
        <DateTimePicker aria-label={`医嘱开始时间 ${draft.itemName}`}
          value={draft.plannedStartAt ? isoToBusinessWallTime(draft.plannedStartAt) : ''}
          placeholder="立即开始"
          onChange={(value) => onChange({ plannedStartAt: value ? businessWallTimeToIso(value) : undefined })} />
      </td>
      <td className={tableCellClass('status')}>
        <StatusBadge tone="info">编辑中</StatusBadge>
      </td>
      <td className={tableCellClass('actions')}>
        <span className="inpatient-row-actions">
          <IconActionButton icon={<Icon name="check" />} label={`完成编辑 ${draft.itemName}`} disabled={busy}
            onClick={() => onFinishEdit(false)} />
          <IconActionButton icon={<Icon name="close" />} label={`移除 ${draft.itemName}`} disabled={busy} onClick={onRemove} />
        </span>
      </td>
    </tr>
  )
}

function ReadOnlyPendingOrderRow({
  draft,
  leadingEmptyCell = false,
  groupMeta,
  readOnly,
  busy,
  onEdit,
  onRemove,
  onInspectMedication,
}: {
  draft: PendingInpatientOrderDraft
  leadingEmptyCell?: boolean
  groupMeta?: PendingGroupMeta
  readOnly: boolean
  busy: boolean
  onEdit: () => void
  onRemove: () => void
  onInspectMedication?: (medicationName: string) => void
}) {
  const bracketPosition = groupMeta?.bracketPosition ?? 'NONE'
  const directionChips = [
    draft.dosageAmount !== undefined
      ? `${draft.dosageAmount}${draft.dosageUnit ? ` ${draft.dosageUnit}` : ''}`
      : '',
    draft.routeName || draft.routeCode || '',
    draft.orderCategory === 'SERVICE' && draft.quantity && draft.quantity > 1 ? `× ${draft.quantity}` : '',
    draft.frequencyCode ?? '',
    draft.firstDayTimes ? `首日 ${draft.firstDayTimes} 次` : '',
  ].filter(Boolean)

  return (
    <tr
      className={`inpatient-pending-order-row inpatient-pending-order-row--readonly ${!readOnly ? 'is-clickable' : ''}`.trim()}
      tabIndex={!readOnly && !busy ? 0 : undefined}
      onFocus={!readOnly && !busy ? onEdit : undefined}
      onClick={!readOnly && !busy ? onEdit : undefined}
    >
      {leadingEmptyCell && <td />}
      <td>
        <span className="inpatient-order-type-inline">
          <strong>{inpatientOrderDurationLabel(draft.durationType)}</strong>
          <span className="inpatient-order-type-inline__cat">{inpatientOrderCategoryLabel(draft.orderCategory)}</span>
          {draft.priorityCode !== 'ROUTINE' && (
            <Tag tone={draft.priorityCode === 'STAT' ? 'danger' : 'warning'}>
              {inpatientOrderPriorityLabel(draft.priorityCode)}
            </Tag>
          )}
        </span>
      </td>
      <td>
        <div className="inpatient-order-item-cell">
          {bracketPosition !== 'NONE' && (
            <span className={`inpatient-group-bracket is-${bracketPosition.toLowerCase()}`}
              title={groupMeta?.isHead ? '输液组主药' : '同组输液'} aria-hidden="true" />
          )}
          <div className="inpatient-order-item-line">
            <span className="inpatient-order-item-name" title={[draft.itemName, draft.spec, draft.manufacturerName].filter(Boolean).join(' · ')}>
              {draft.itemName}
            </span>
            {(draft.spec || draft.manufacturerName) && (
              <span className="inpatient-order-spec-text" title={[draft.spec, draft.manufacturerName].filter(Boolean).join(' · ')}>
                {[draft.spec, draft.manufacturerName].filter(Boolean).join(' · ')}
              </span>
            )}
            {draft.selfProvided && <Tag tone="info">自备</Tag>}
            {draft.orderCategory === 'MEDICATION' && onInspectMedication && (
              <span onClick={(event) => event.stopPropagation()} onFocus={(event) => event.stopPropagation()}>
                <IconActionButton icon={<Icon name="book-open" />} label={`查看 ${draft.itemName} 说明书`}
                  onClick={() => onInspectMedication(draft.itemName)} />
              </span>
            )}
            {groupMeta?.isHead && groupMeta.rateText && <Tag>{groupMeta.rateText}</Tag>}
          </div>
        </div>
      </td>
      <td>
        <div className="inpatient-order-usage-cell">
          {directionChips.length > 0 ? (
            <div className="inpatient-direction-chips">
              {directionChips.map((chip, index) => <span key={`${index}-${chip}`} className="inpatient-direction-chip">{chip}</span>)}
            </div>
          ) : <span className="inpatient-direction-fallback">—</span>}
        </div>
      </td>
      <td><span className="inpatient-order-instructions" title={draft.instructions || undefined}>{draft.instructions || '—'}</span></td>
      <td>
        <span className="inpatient-order-time-inline">
          {draft.plannedStartAt ? formatTime(draft.plannedStartAt) : '立即开始'}
        </span>
      </td>
      <td className={tableCellClass('status')}>
        <StatusBadge tone="info">待保存</StatusBadge>
      </td>
      {!readOnly && (
        <td className={tableCellClass('actions')} onClick={(event) => event.stopPropagation()} onFocus={(event) => event.stopPropagation()}>
          <span className="inpatient-row-actions">
            <IconActionButton icon={<Icon name="close" />} label={`移除 ${draft.itemName}`} disabled={busy} onClick={onRemove} />
          </span>
        </td>
      )}
    </tr>
  )
}

function DoctorOrderRow({ groupEntry, visible, columnCount, selected = false, onToggleSelect, deliveries, allergies, allergyLoading, allergyError,
  readOnly, busy, onSign, onWithdraw, onDeleteDraft, onPlan, onStop, onAppendGroup, onInspectMedication }: {
  groupEntry: GroupedInpatientOrder
  visible: boolean
  columnCount: number
  selected?: boolean
  onToggleSelect?: () => void
  deliveries: WardDelivery[] | undefined
  allergies: AllergyIntolerance[]
  allergyLoading: boolean
  allergyError: unknown
  readOnly: boolean
  busy: boolean
  onSign: (order: InpatientOrder, allergyReviewConfirmed?: boolean,
    allergyOverrideReason?: string) => Promise<unknown>
  onWithdraw: (order: InpatientOrder) => Promise<unknown>
  onDeleteDraft: (order: InpatientOrder) => Promise<unknown>
  onPlan: (order: InpatientOrder, times: string[]) => Promise<unknown>
  onStop: (order: InpatientOrder, reason: string, stoppedAt?: string) => Promise<unknown>
  onAppendGroup?: (order: InpatientOrder) => void
  onInspectMedication?: (medicationName: string) => void
}) {
  const { order } = groupEntry
  const [planOpen, setPlanOpen] = useState(false)
  const [plannedAt, setPlannedAt] = useState(defaultPlannedAt())
  const [signOpen, setSignOpen] = useState(false)
  const [allergyReviewed, setAllergyReviewed] = useState(false)
  const [allergyOverrideReason, setAllergyOverrideReason] = useState('')
  const [stopOpen, setStopOpen] = useState(false)
  const [stopReason, setStopReason] = useState('病情变化，停止执行')
  const [stopAt, setStopAt] = useState('')
  const canStopOrder = order.status === 'ACTIVE'
    && (order.durationType === 'LONG_TERM' || !order.tasks.some((task) => task.status === 'EXECUTED'))
  const showSign = signOpen && order.status === 'DRAFT' && order.orderCategory === 'MEDICATION'
  const showPlan = planOpen && order.status === 'ACTIVE'
  const showStop = stopOpen && canStopOrder
  useDoctorEdit(`医嘱 ${order.orderNo} 的操作`, showSign || showPlan || showStop, false)
  // 筛选只隐藏行，保留当前患者的签署、排期和停嘱输入。
  if (!visible) return null
  const medicationClosure = order.medicationClosure ?? (deliveries && medicationClosureForOrder(order, deliveries))
  const drugAllergies = allergies.filter((value) => value.assertionType === 'ALLERGY' && value.categoryCode === 'DRUG')
  const allergyRecorded = drugAllergies.length > 0 || allergies.some((value) =>
    value.assertionType === 'NO_KNOWN_ALLERGY' || value.assertionType === 'NO_KNOWN_DRUG_ALLERGY')
  const matchedAllergies = drugAllergies.filter((value) => value.substanceCode?.toLowerCase() === order.itemCode.toLowerCase())
  const allergyReviewRequired = order.orderCategory === 'MEDICATION' && (!allergyRecorded || drugAllergies.length > 0)
  const orderStatus = inpatientOrderStatusPresentation(order.status)
  const showStoppedClosure = order.status === 'STOPPED' && Boolean(medicationClosure)
  const planned = order.tasks.filter((task) => task.status === 'PLANNED')
  const waiting = planned.filter((task) => task.pharmacyFulfillmentRequired && !task.pharmacyFulfilled).length
  const awaitingReceipt = planned.filter((task) => task.pharmacyFulfilled && task.dispenseId && deliveries?.some((delivery) =>
    delivery.status !== 'RECEIVED' && delivery.status !== 'RESOLVED'
    && delivery.lines.some((line) => line.dispenseId === task.dispenseId))).length
  const progress = [planned.length ? `待执行 ${planned.length}` : '', waiting ? `待发药 ${waiting}` : '',
    awaitingReceipt ? `待签收 ${awaitingReceipt}` : ''].filter(Boolean).join(' · ')
  const directionChips = [
    order.dosageAmount !== undefined && order.dosageAmount !== null
      ? `${order.dosageAmount}${order.dosageUnit ? ` ${order.dosageUnit}` : ''}`
      : '',
    order.routeCode ?? '',
    order.orderCategory === 'SERVICE' && order.quantity && order.quantity > 1 ? `× ${order.quantity}` : '',
    order.frequencyCode ?? '',
    order.firstDayTimes ? `首日 ${order.firstDayTimes} 次` : '',
  ].filter(Boolean)
  const rowClassName = groupEntry.bracketPosition !== 'NONE'
    ? `inpatient-order-row--grouped is-${groupEntry.bracketPosition.toLowerCase()}`
    : undefined
  const timeTooltip = [
    `开立：${formatTime(order.authoredAt)}${order.authoredByName ? `（${order.authoredByName}）` : ''}`,
    order.signedAt ? `签署：${formatTime(order.signedAt)}${order.signedByName ? `（${order.signedByName}）` : ''}` : '',
    order.stoppedAt ? `停止：${formatTime(order.stoppedAt)}${order.stoppedByName ? `（${order.stoppedByName}）` : ''}` : '',
  ].filter(Boolean).join(' · ')
  return <>
    <tr className={rowClassName}>
      {!readOnly && (
        <td className={tableCellClass('control')}>
          <input
            type="checkbox"
            aria-label={`选择医嘱 ${order.itemName}`}
            checked={selected}
            disabled={busy}
            onChange={() => onToggleSelect?.()}
          />
        </td>
      )}
      <td>
        <span className="inpatient-order-type-inline">
          <strong>{inpatientOrderDurationLabel(order.durationType)}</strong>
          <span className="inpatient-order-type-inline__cat">{inpatientOrderCategoryLabel(order.orderCategory)}</span>
          {order.priorityCode && order.priorityCode !== 'ROUTINE' && (
            <Tag tone={order.priorityCode === 'STAT' ? 'danger' : 'warning'}>
              {inpatientOrderPriorityLabel(order.priorityCode)}
            </Tag>
          )}
        </span>
      </td>
      <td>
        <div className="inpatient-order-item-cell">
          {groupEntry.bracketPosition !== 'NONE' && (
            <span className={`inpatient-group-bracket is-${groupEntry.bracketPosition.toLowerCase()}`}
              title={groupEntry.isHead ? '输液组主药' : '同组输液'} aria-hidden="true" />
          )}
          <div className="inpatient-order-item-line">
            <span className="inpatient-order-item-name" title={[order.itemName, order.spec, order.manufacturerName].filter(Boolean).join(' · ')}>
              {order.itemName}
            </span>
            {(order.spec || order.manufacturerName) && (
              <span className="inpatient-order-spec-text" title={[order.spec, order.manufacturerName].filter(Boolean).join(' · ')}>
                {[order.spec, order.manufacturerName].filter(Boolean).join(' · ')}
              </span>
            )}
            {order.selfProvided && <Tag tone="info">自备</Tag>}
            {order.orderCategory === 'MEDICATION' && onInspectMedication && (
              <IconActionButton icon={<Icon name="book-open" />} label={`查看 ${order.itemName} 说明书`}
                onClick={() => onInspectMedication(order.itemName)} />
            )}
            {groupEntry.isHead && order.infusionRateText && <Tag>{order.infusionRateText}</Tag>}
            {groupEntry.bracketPosition !== 'NONE' && (
              <span className="inpatient-order-spec-text">
                {groupEntry.isHead ? `输液组 · ${groupEntry.groupSize} 项` : '同组输液'}
              </span>
            )}
          </div>
        </div>
      </td>
      <td>
        <div className="inpatient-order-usage-cell">
          {directionChips.length > 0 ? <div className="inpatient-direction-chips">
            {directionChips.map((chip, index) => <span key={`${index}-${chip}`} className="inpatient-direction-chip">{chip}</span>)}
          </div> : <span className="inpatient-direction-fallback">{orderDirections(order)}</span>}
        </div>
      </td>
      <td><span className="inpatient-order-instructions" title={order.instructions || undefined}>{order.instructions || '—'}</span></td>
      <td>
        <span className="inpatient-order-time-inline" title={timeTooltip}>
          {formatTime(order.plannedStartAt ?? order.authoredAt)}
          {order.stoppedAt ? ` ~ ${formatTime(order.stoppedAt)}` : ''}
        </span>
      </td>
      <td className={tableCellClass('status')}>
        <div className="inpatient-order-status-cell">
          <StatusBadge tone={orderStatus.tone}>{orderStatus.label}</StatusBadge>
          {progress && <span className="inpatient-order-task-progress">{progress}</span>}
        </div>
      </td>
      {!readOnly && <td className={tableCellClass('actions')}><span className="inpatient-row-actions">
        {groupEntry.isHead && groupEntry.canAppendToGroup && onAppendGroup && <Button size="sm" variant="text"
          disabled={busy} onClick={() => onAppendGroup(order)}>+ 同组</Button>}
        {order.status === 'DRAFT' && order.orderCategory !== 'MEDICATION' && <Button size="sm" variant="text"
          onClick={() => void onSign(order).catch(() => undefined)} busy={busy}>签署</Button>}
        {order.status === 'DRAFT' && order.orderCategory === 'MEDICATION' && <Button size="sm" variant="text"
          onClick={() => setSignOpen((value) => !value)} busy={busy}>{signOpen ? '收起核对' : '核对并签署'}</Button>}
        {order.status === 'DRAFT' && <IconActionButton icon={<Icon name="close" />} label={`删除草稿 ${order.itemName}`}
          disabled={busy} onClick={() => void onDeleteDraft(order).catch(() => undefined)} />}
        {order.status === 'SIGNED' && <Button size="sm" variant="text" disabled={busy}
          onClick={() => void onWithdraw(order).catch(() => undefined)}>撤回</Button>}
        {order.status === 'ACTIVE' && <Button size="sm" variant="text" onClick={() => setPlanOpen((value) => !value)}>{order.infusionGroupId ? '整组排期' : '安排时点'}</Button>}
        {canStopOrder && <Button size="sm" variant="text"
          onClick={() => setStopOpen((value) => !value)}>停嘱</Button>}
      </span></td>}
    </tr>
    {(showSign || showPlan || showStop || showStoppedClosure) && <tr className="inpatient-order-expand">
      <td colSpan={columnCount}>
        {showSign && <form className="ui-query-filters inpatient-order-inline is-warning" onSubmit={async (event) => {
          event.preventDefault()
          if (allergyReviewRequired && !allergyReviewed) return
          if (matchedAllergies.length > 0 && !allergyOverrideReason.trim()) return
          try {
            await onSign(order, allergyReviewRequired ? true : undefined,
              allergyOverrideReason.trim() || undefined)
            setSignOpen(false)
          } catch { /* surfaced above */ }
        }}>
          <div className="inpatient-order-inline__lead"><CellStack primary={<strong>药物过敏核对</strong>}
            secondary={allergyLoading ? '正在读取患者过敏信息…'
              : allergyError ? <StatusBadge tone="danger">过敏信息读取失败，暂不能签署药品医嘱</StatusBadge>
                : drugAllergies.length > 0 ? `有效药物过敏：${drugAllergies.map((value) =>
                  value.substanceDisplay || value.substanceCode || '未命名过敏原').join('、')}`
                  : allergyRecorded ? '已记录无已知药物过敏'
                    : '患者药物过敏状态尚未确认'} /></div>
          {allergyReviewRequired && <label className="ui-query-filter--toggle inpatient-order-inline__confirm"><input type="checkbox" checked={allergyReviewed}
            onChange={(event) => setAllergyReviewed(event.target.checked)} />我已核对患者药物过敏信息及本次用药</label>}
          {matchedAllergies.length > 0 && <FormField size="sm" className="ui-query-filter--wide" label="继续签署理由" required>
            <input value={allergyOverrideReason} aria-label={`继续签署理由 ${order.itemName}`} maxLength={800}
              placeholder="说明临床获益、替代方案评估及监护措施"
              onChange={(event) => setAllergyOverrideReason(event.target.value)} required /></FormField>}
          <div className="ui-query-filters__actions"><Button type="submit" size="sm" busy={busy} disabled={allergyLoading || Boolean(allergyError)
            || (allergyReviewRequired && !allergyReviewed)
            || (matchedAllergies.length > 0 && !allergyOverrideReason.trim())}>确认签署</Button></div>
        </form>}
        {showPlan && <form className="ui-query-filters inpatient-order-inline" onSubmit={async (event) => {
          event.preventDefault(); try { await onPlan(order, [businessWallTimeToIso(plannedAt)]); setPlanOpen(false) } catch { /* surfaced above */ }
        }}>
          <FormField size="sm" label="确定执行时点" required><DateTimePicker aria-label={`确定执行时点 ${order.itemName}`} value={plannedAt}
            onChange={setPlannedAt} clearable={false} /></FormField>
          <div className="ui-query-filters__actions"><Button type="submit" size="sm" busy={busy} disabled={!plannedAt}>生成任务</Button></div>
        </form>}
        {showStop && <form className="ui-query-filters inpatient-order-inline"
          onSubmit={async (event) => { event.preventDefault(); if (!stopReason.trim()) return
            const stoppedAtIso = stopAt.trim() ? businessWallTimeToIso(stopAt.trim()) : undefined
            try { await onStop(order, stopReason.trim(), stoppedAtIso); setStopOpen(false); setStopAt('') } catch { /* surfaced above */ } }}>
          {order.orderCategory === 'MEDICATION' && !medicationClosure && <Alert placement="inline">暂无法核实药品余量，请在停嘱后核对退药明细。</Alert>}
          {medicationClosure && <MedicationClosureSummary order={order} closure={medicationClosure} prospective />}
          <FormField size="sm" label="停嘱时间"><DateTimePicker aria-label={`停嘱时间 ${order.itemName}`}
            value={stopAt} onChange={setStopAt} placeholder="立即停止" /></FormField>
          <FormField size="sm" className="ui-query-filter--wide" label="停嘱原因" required><input aria-label={`停嘱原因 ${order.itemName}`}
            value={stopReason} maxLength={1000} onChange={(event) => setStopReason(event.target.value)} required /></FormField>
          <div className="ui-query-filters__actions"><Button type="submit" size="sm" variant="danger" busy={busy}>确认停嘱</Button></div>
        </form>}
        {showStoppedClosure && medicationClosure && <MedicationClosureSummary order={order} closure={medicationClosure} />}
      </td>
    </tr>}
  </>
}

function MedicationClosureSummary({ order, closure, prospective = false }: {
  order: InpatientOrder
  closure: InpatientMedicationClosure
  prospective?: boolean
}) {
  const presentation = medicationClosurePresentation(closure, prospective)
  const quantitySummary = medicationClosureQuantitySummary(closure)
  return <section className="inpatient-medication-closure" aria-label={`药品去向 ${order.itemName}`}>
    {closure.batches?.length ? <div className="inpatient-medication-batches">
      <strong>{presentation.title}</strong>
      {closure.batches.map((batch, index) => {
        const detail = medicationClosurePresentation(batch, false)
        const label = batch.deliveryNo ? `第 ${index + 1} 批 · ${batch.deliveryNo}` : `第 ${index + 1} 批`
        return <div className="inpatient-medication-closure" key={batch.originalDispenseLineId}>
          <CellStack primary={label} secondary={medicationClosureQuantitySummary(batch)} />
          <StatusBadge tone={detail.tone}>{detail.badge}</StatusBadge>
        </div>
      })}
    </div> : <><Tag>药品去向</Tag>
    <CellStack primary={<strong>{presentation.title}</strong>} secondary={quantitySummary || presentation.description} />
    <StatusBadge tone={presentation.tone}>{presentation.badge}</StatusBadge></>}
  </section>
}

function medicationClosureForOrder(order: InpatientOrder, deliveries: WardDelivery[]) {
  if (order.orderCategory !== 'MEDICATION') return undefined
  // 任务只提供净发药快照，多批次或缺少快照时不推算可退量。
  if (order.status === 'STOPPED' || new Set(order.tasks.map((task) => task.dispenseId).filter(Boolean)).size > 1) return undefined

  const fulfillment = order.tasks.find((task) => task.dispenseId)
    ?? order.tasks.find((task) => task.pharmacyFulfillmentRequired)
  if (fulfillment?.dispenseId && fulfillment.netDispensedQuantity == null) return undefined
  const delivery = fulfillment?.dispenseId
    ? deliveries.find((value) => value.lines.some((line) => line.dispenseId === fulfillment.dispenseId)) : undefined
  const consumptions = new Map(order.tasks.flatMap((task) => task.medicationConsumptions)
    .map((value) => [value.id, value] as const))
  if ([...consumptions.values()].some((value) => value.dispenseId !== fulfillment?.dispenseId)) return undefined
  const dispensedQuantity = fulfillment?.netDispensedQuantity ?? 0
  if (dispensedQuantity <= 0 && (fulfillment?.dispenseId || consumptions.size)) return undefined
  const consumedQuantity = [...consumptions.values()].reduce((total, value) => total + value.consumedQuantity, 0)
  const returnableQuantity = Math.max(0, dispensedQuantity - consumedQuantity)
  if (dispensedQuantity <= 0) return {
    status: 'NOT_INTAKE', action: 'AUTO_CANCELLED',
    dispensedQuantity: 0, consumedQuantity: 0, returnedQuantity: 0, returnableQuantity: 0,
    unitCode: fulfillment?.unitCode ?? order.unitCode,
  } satisfies InpatientMedicationClosure
  if (returnableQuantity <= 0) return {
    status: 'STOPPED', action: 'NONE', consumedQuantity,
    returnableQuantity: 0, unitCode: fulfillment?.unitCode ?? order.unitCode,
    deliveryId: delivery?.id, deliveryStatus: delivery?.status,
  } satisfies InpatientMedicationClosure
  const action = delivery?.status === 'IN_TRANSIT' || delivery?.status === 'DISCREPANCY' ? 'WAIT_RECEIPT'
    : delivery?.status === 'RECEIVED' || delivery?.status === 'RESOLVED' ? 'WARD_RETURN' : 'PHARMACY_RETURN'
  return {
    status: 'RETURN_REQUIRED', action, consumedQuantity,
    returnableQuantity, unitCode: fulfillment?.unitCode ?? order.unitCode,
    deliveryId: delivery?.id, deliveryStatus: delivery?.status,
  } satisfies InpatientMedicationClosure
}

type MedicationBalance = InpatientMedicationClosure | NonNullable<InpatientMedicationClosure['batches']>[number]

function medicationClosurePresentation(closure: MedicationBalance, prospective: boolean) {
  const action = closure.action ?? 'NONE'
  if (action === 'MIXED') return {
    title: '药品去向需逐批核对', badge: '分批处理', tone: 'warning' as const, description: '请按各批次状态处理。',
  }
  if (action === 'RETURN_PENDING') return {
    title: '退药申请中，待完成交接', badge: '病区与药房待交接', tone: 'warning' as const, description: '请核对已有退药申请。',
  }
  if (action === 'CHECK_BALANCE') return {
    title: '发药与交接数量待核对', badge: '病区与药房待核对', tone: 'warning' as const, description: '请核对发药与实收记录。',
  }
  if (action === 'AUTO_CANCELLED' || ('status' in closure && (closure.status === 'NOT_INTAKE' || closure.status === 'CANCELLED'))) return prospective
    ? { title: '未发药，停嘱后自动取消', badge: '自动取消', tone: 'info' as const, description: '没有已发药品，无需病区处置。' }
    : { title: '未发药已自动取消', badge: '已取消', tone: 'neutral' as const, description: '没有已发药品，无需病区处置。' }
  if (action === 'PHARMACY_RETURN') return {
    title: prospective ? '已发未送，停嘱后由药房退回' : '已发未送，待药房退回',
    badge: '药房待退', tone: 'warning' as const, description: '药品仍在药房，不应再送往病区。',
  }
  if (action === 'WAIT_RECEIPT' && closure.deliveryStatus === 'DISCREPANCY') return {
    title: '病区与药房待核对交接差异', badge: '交接差异', tone: 'warning' as const,
    description: '先处理实物差异，再按病区实收余量办理退药。',
  }
  if (action === 'WAIT_RECEIPT') return {
    title: prospective ? '药品在途，停嘱后待病区签收' : '药品在途，待病区签收',
    badge: '在途待收', tone: 'warning' as const, description: '完成实物交接后再按余量退回。',
  }
  if (action === 'WARD_RETURN') return {
    title: `病区余药 ${formatClosureQuantity(closure.returnableQuantity, closure.unitCode)}，${prospective ? '停嘱后' : ''}待退`,
    badge: '病区待退', tone: 'warning' as const, description: '请由病区与药房完成余药交接。',
  }
  return {
    title: prospective ? '已发药品无剩余，停嘱后完成清算' : '药品已清算',
    badge: '已清算', tone: 'success' as const, description: '没有需要继续处置的药品余量。',
  }
}

function medicationClosureQuantitySummary(closure: MedicationBalance) {
  if (closure.dispensedQuantity === undefined && closure.returnableQuantity === undefined) return ''
  const unit = closure.unitCode ? ` ${closure.unitCode}` : ''
  const values = [
    closure.dispensedQuantity === undefined ? undefined : `已发 ${formatQuantity(closure.dispensedQuantity)}`,
    closure.consumedQuantity === undefined ? undefined : `已用 ${formatQuantity(closure.consumedQuantity)}`,
    closure.returnedQuantity === undefined ? undefined : `已退 ${formatQuantity(closure.returnedQuantity)}`,
    'pendingReturnQuantity' in closure && closure.pendingReturnQuantity != null ? `申请中 ${formatQuantity(closure.pendingReturnQuantity)}` : undefined,
    closure.returnableQuantity === undefined ? undefined : `可退 ${formatQuantity(closure.returnableQuantity)}`,
  ].filter(Boolean)
  return `${values.join(' · ')}${unit}`
}

function formatClosureQuantity(value?: number, unitCode?: string) {
  return `${formatQuantity(value ?? 0)}${unitCode ? ` ${unitCode}` : ''}`
}


export function NurseOrderWorkbench({ api, episode, orders, tasks, deliveries, readOnly, busy, embedded = false, area, statusBadge,
  onVerify, onExecute, onExecuteMany, onSkip }: {
  api: RhnApi
  episode: InpatientEpisode
  orders: InpatientOrder[]
  tasks: InpatientOrderTask[]
  deliveries: WardDelivery[] | undefined
  readOnly: boolean
  busy: boolean
  embedded?: boolean
  area: InpatientNurseArea | 'ALL'
  statusBadge?: ReactNode
  onVerify: (order: InpatientOrder) => Promise<unknown>
  onExecute: (task: InpatientOrderTask, note?: string) => Promise<unknown>
  onExecuteMany: (tasks: InpatientOrderTask[], note?: string) => Promise<BatchExecutionResult>
  onSkip: (task: InpatientOrderTask, reason: string, note?: string) => Promise<unknown>
}) {
  const [printOccurrenceId, setPrintOccurrenceId] = useState<string>()
  const [filter, setFilter] = useState<TaskFilter>(readOnly ? 'ALL' : 'PLANNED')
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(new Set())
  const [batchNote, setBatchNote] = useState('')
  const [batchFeedback, setBatchFeedback] = useState('')
  useEffect(() => setFilter(readOnly ? 'ALL' : 'PLANNED'), [readOnly])
  const visibleTasks = useMemo(() => filter === 'ALL' ? tasks : tasks.filter((task) => task.status === 'PLANNED'), [filter, tasks])
  const taskGroups = useMemo(() => groupTasksByScheduledMinute(visibleTasks), [visibleTasks])
  const deliveriesByDispense = useMemo(() => deliveries && new Map(deliveries.flatMap((delivery) =>
    delivery.lines.map((line) => [line.dispenseId, delivery] as const))), [deliveries])
  const visibleExecutableTasks = visibleTasks.filter((task) => canBatchExecute(task, deliveriesByDispense))
  const allVisibleSelected = visibleExecutableTasks.length > 0
    && visibleExecutableTasks.every((task) => selectedTaskIds.has(task.id))
  useEffect(() => {
    const executableIds = new Set(tasks.filter((task) => canBatchExecute(task, deliveriesByDispense)).map((task) => task.id))
    setSelectedTaskIds((current) => {
      const next = new Set([...current].filter((id) => executableIds.has(id)))
      return next.size === current.size ? current : next
    })
  }, [deliveriesByDispense, tasks])
  const runBatch = async () => {
    const selectedTasks = tasks.filter((task) => selectedTaskIds.has(task.id) && canBatchExecute(task, deliveriesByDispense))
    if (selectedTasks.length === 0) return
    const result = await onExecuteMany(selectedTasks, batchNote.trim() || undefined)
    setSelectedTaskIds(new Set(result.failed.map((value) => value.taskId)))
    setBatchFeedback(result.failed.length === 0
      ? `已完成 ${result.succeeded.length} 项执行。`
      : `已完成 ${result.succeeded.length} 项，${result.failed.length} 项未执行：${result.failed.map((value) => `${value.itemName}（${value.message}）`).join('；')}`)
  }
  const pendingTaskCount = tasks.filter((task) => task.status === 'PLANNED').length
  const showExecution = area === 'EXECUTION' || area === 'ALL'
  const showMedication = area === 'MEDICATION' || area === 'ALL'
  const showSelect = !readOnly
  const taskColumnCount = showSelect ? 4 : 3
  return <div className="inpatient-nurse-orders">
    {showMedication && <WorkspaceColumns columns="minmax(0, 1.25fr) minmax(0, 1fr)" label="病区药品闭环">
      {deliveries ? <WardDeliveryReceiptPanel api={api} episode={episode} deliveries={deliveries} readOnly={readOnly}
        statusBadge={showExecution ? undefined : statusBadge} /> : <EmptyState title="暂无法核对病区交接" />}
      <WardMedicationReturnPanel key={episode.encounterId} api={api} episode={episode} readOnly={readOnly} />
    </WorkspaceColumns>}
    {showExecution && <WorkspaceColumns label="医嘱核对与执行" columns="minmax(0, 1fr)"
      className={orders.length > 0 ? 'inpatient-exec-stack' : undefined}>
      {orders.length > 0 && <WorkspacePane label="待核对医嘱" scroll="content"
        header={<PanelHead title="待核对医嘱" meta={`${orders.length} 项签署医嘱`} />}>
        <TableShell scrollLabel="待核对医嘱列表">
          <DataTable aria-label="待核对医嘱">
            <thead><tr>
              <th scope="col">医嘱</th>
              <th scope="col">用法用量 / 执行说明</th>
              {!readOnly && <th scope="col" className={tableCellClass('actions')}>操作</th>}
            </tr></thead>
            <tbody>{orders.map((order) => <tr key={order.id}>
              <td><CellStack primary={order.itemName} secondary={inpatientOrderDurationLabel(order.durationType)} /></td>
              <td><CellStack primary={orderDirections(order)} secondary={order.instructions || '按医嘱执行'} /></td>
              {!readOnly && <td className={tableCellClass('actions')}>
                <Button size="sm" onClick={() => void onVerify(order).catch(() => undefined)} busy={busy}>核对通过</Button></td>}
            </tr>)}</tbody>
          </DataTable>
        </TableShell>
      </WorkspacePane>}
      <WorkspacePane embedded={embedded && orders.length === 0} label="执行任务" scroll="content" header={<>
        <PanelHead title="执行任务" meta={`${pendingTaskCount} 项待执行`}
          actions={<>{statusBadge}<SegmentedControl<TaskFilter> label="执行任务范围" value={filter} onChange={setFilter} items={[
            { value: 'PLANNED', label: '待执行' }, { value: 'ALL', label: '全部' }]} /></>} />
        {!readOnly && visibleTasks.length > 0 && <div className="ui-query-filters inpatient-task-batch-bar">
          <label className="ui-query-filter--toggle inpatient-task-batch-bar__select"><input type="checkbox" aria-label="选择当前可执行任务" checked={allVisibleSelected}
            disabled={visibleExecutableTasks.length === 0 || busy} onChange={(event) => {
              setBatchFeedback('')
              setSelectedTaskIds((current) => {
                const next = new Set(current)
                visibleExecutableTasks.forEach((task) => event.target.checked ? next.add(task.id) : next.delete(task.id))
                return next
              })
            }} />选择当前可执行 <strong>{visibleExecutableTasks.length}</strong> 项</label>
          <FormField className="inpatient-field--grow" label="批量备注"><input aria-label="批量执行备注" value={batchNote}
            maxLength={1000} placeholder="可选" onChange={(event) => setBatchNote(event.target.value)} /></FormField>
          <StatChips items={[{ label: '已选', value: `${selectedTaskIds.size} 项` }]} />
          <div className="ui-query-filters__actions"><Button disabled={selectedTaskIds.size === 0} busy={busy}
            onClick={() => void runBatch().catch(() => undefined)}>执行所选</Button></div>
        </div>}
        {batchFeedback && <Alert tone={batchFeedback.includes('未执行') ? 'warning' : 'success'}>{batchFeedback}</Alert>}
      </>}>
        {visibleTasks.length === 0 ? <EmptyState icon="clinical" title="当前没有执行任务"
          copy={orders.length ? '核对医嘱后，由医生按确定时点生成任务。' : '已核对医嘱生成任务后会显示在这里。'} /> :
          <TableShell scrollLabel="执行任务列表" resetScrollKey={filter}>
            <DataTable aria-label="执行任务">
              <thead><tr>
                {showSelect && <th scope="col" className={tableCellClass('control')}><span className="visually-hidden">选择</span></th>}
                <th scope="col">医嘱 / 用法 / 药房履约</th>
                <th scope="col" className={tableCellClass('status')}>状态</th>
                <th scope="col">执行操作 / 结果</th>
              </tr></thead>
              {taskGroups.map((group) => <tbody key={group.key} aria-label={`${group.label}执行任务`}>
                <tr className="inpatient-task-group"><td colSpan={taskColumnCount}><div className="inpatient-task-group__inner">
                  <strong>{group.label}</strong><span>{group.tasks.filter((task) => task.status === 'PLANNED').length} 项待执行 · 共 {group.tasks.length} 项</span>
                </div></td></tr>
                {group.tasks.map((task) => <NurseTaskRow key={task.id} task={task} delivery={task.dispenseId ? deliveriesByDispense?.get(task.dispenseId) : undefined}
                  deliveryUnknown={needsDeliveryLookup(task, deliveriesByDispense)}
                  selected={selectedTaskIds.has(task.id)} showSelect={showSelect}
                  readOnly={readOnly} busy={busy} onSelectedChange={(selected) => {
                    setBatchFeedback('')
                    setSelectedTaskIds((current) => { const next = new Set(current); selected ? next.add(task.id) : next.delete(task.id); return next })
                  }} onExecute={onExecute} onSkip={onSkip}
                  onPrint={task.infusionOccurrenceId && task.id === task.infusionOccurrenceId
                    ? () => setPrintOccurrenceId(task.infusionOccurrenceId) : undefined} />)}
              </tbody>)}
            </DataTable>
          </TableShell>}
      </WorkspacePane>
    </WorkspaceColumns>}
    {printOccurrenceId && <InpatientNursingPrintDialog key={printOccurrenceId} api={api}
      target={{ kind: 'infusion', occurrenceId: printOccurrenceId }} onClose={() => setPrintOccurrenceId(undefined)} />}
  </div>
}

function WardDeliveryReceiptPanel({ api, episode, deliveries, readOnly, statusBadge }: {
  api: RhnApi
  episode: InpatientEpisode
  deliveries: WardDelivery[]
  readOnly: boolean
  statusBadge?: ReactNode
}) {
  const sorted = deliveries.slice().sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  const active = sorted.filter((value) => !['RECEIVED', 'RESOLVED'].includes(value.status))
  const history = sorted.filter((value) => ['RECEIVED', 'RESOLVED'].includes(value.status))
  const awaitingReceipt = sorted.filter((value) => value.status === 'IN_TRANSIT').length
  const discrepancies = sorted.filter((value) => value.status === 'DISCREPANCY').length
  const queryClient = useQueryClient()
  const meta = [awaitingReceipt > 0 ? `${awaitingReceipt} 批待签收` : '', discrepancies > 0 ? `${discrepancies} 批有差异` : '']
    .filter(Boolean).join(' · ') || '无待签收'
  return <WorkspacePane label="病区药品交接" header={<PanelHead title="病区药品交接" meta={meta}
    actions={<>{statusBadge}<IconActionButton label="刷新" icon={<Icon name="refresh" />}
      onClick={() => void queryClient.invalidateQueries({ queryKey: ['ward-deliveries', episode.encounterId] })} /></>} />}>
    {active.length === 0 ? <EmptyState icon="pharmacy" title="暂无待处理交接" size="compact"
      copy={history.length > 0 ? '已完成批次见下方记录。' : '药房送出批次后会显示在这里。'} />
      : <div className="inpatient-ward-delivery-list">{active.map((delivery) => <WardDeliveryReceiptCard
        key={`${delivery.id}-${delivery.revision}`} api={api} episode={episode} delivery={delivery} readOnly={readOnly} />)}</div>}
    {history.length > 0 && <details className="inpatient-ward-delivery-history"><summary>已完成交接记录（{history.length}）</summary>
      <div className="inpatient-ward-delivery-list">{history.map((delivery) => <WardDeliveryReceiptCard
        key={`${delivery.id}-${delivery.revision}`} api={api} episode={episode} delivery={delivery} readOnly={readOnly} />)}</div>
    </details>}
  </WorkspacePane>
}

function WardDeliveryReceiptCard({ api, episode, delivery, readOnly }: {
  api: RhnApi
  episode: InpatientEpisode
  delivery: WardDelivery
  readOnly: boolean
}) {
  const queryClient = useQueryClient()
  const [differenceOpen, setDifferenceOpen] = useState(false)
  const [receivedQuantities, setReceivedQuantities] = useState<Record<string, string>>(() => Object.fromEntries(
    delivery.lines.map((line) => [line.id, String(line.expectedQuantity)]),
  ))
  const [discrepancyCode, setDiscrepancyCode] = useState<'SHORTAGE' | 'DAMAGED' | 'WRONG_ITEM' | 'OTHER'>('SHORTAGE')
  const discrepancyTypes = useSystemEnum(api.dictionaries, 'SUP_WARD_DELIVERY_DISCREPANCY')
  const [note, setNote] = useState('')
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['ward-deliveries', episode.encounterId] }),
      queryClient.invalidateQueries({ queryKey: ['inpatient-order-tasks', episode.id] }),
    ])
  }
  const receive = useMutation({
    mutationFn: (exact: boolean) => api.pharmacy.receiveWardDelivery(delivery.id, {
      expectedRevision: delivery.revision,
      commandCode: `WARD-RECEIVE-${delivery.id}-${exact ? 'MATCHED' : 'DIFFERENCE'}`,
      note: exact ? '病区逐项核对无误' : note.trim(),
      lines: delivery.lines.map((line) => {
        const receivedQuantity = exact ? line.expectedQuantity : Number(receivedQuantities[line.id])
        const hasPhysicalDifference = !exact && (receivedQuantity !== line.expectedQuantity || discrepancyCode !== 'SHORTAGE')
        return {
          lineId: line.id,
          receivedQuantity,
          ...(hasPhysicalDifference ? { discrepancyCode, discrepancyNote: note.trim() } : {}),
        }
      }),
    }),
    onSuccess: refresh,
  })
  const quantityValues = delivery.lines.map((line) => Number(receivedQuantities[line.id]))
  const quantitiesValid = quantityValues.every((value, index) => Number.isFinite(value)
    && value >= 0 && value <= delivery.lines[index].expectedQuantity)
  const hasDifference = quantityValues.some((value, index) => value !== delivery.lines[index].expectedQuantity)
    || discrepancyCode !== 'SHORTAGE'
  const differenceValid = quantitiesValid && hasDifference && Boolean(note.trim())
  const deliveryStatus = wardDeliveryStatusPresentation(delivery.status)
  return <article className={`inpatient-ward-delivery is-${delivery.status.toLowerCase()}`} aria-label={`交接批次 ${delivery.deliveryNo}`}>
    <header className="inpatient-ward-delivery__head">
      <CellStack primary={<strong>{delivery.deliveryNo}</strong>} secondary={`${delivery.stockSiteName} → ${delivery.nursingUnitName}`} />
      <StatusBadge tone={deliveryStatus.tone}>{deliveryStatus.label}</StatusBadge>
    </header>
    <DescriptionList variant="plain" columns={2} items={delivery.lines.map(deliveryLineItem)} />
    {delivery.status === 'PENDING_DISPATCH' && <small className="inpatient-ward-delivery__hint">药房已建批，等待确认送出。</small>}
    {delivery.status === 'IN_TRANSIT' && !readOnly && <div className="inpatient-ward-delivery__actions">
      <Button size="sm" busy={receive.isPending} onClick={() => void receive.mutateAsync(true).catch(() => undefined)}>数量无误，确认签收</Button>
      <Button size="sm" variant="secondary" disabled={receive.isPending} onClick={() => setDifferenceOpen((value) => !value)}>
        {differenceOpen ? '取消登记' : '登记差异'}</Button></div>}
    {differenceOpen && delivery.status === 'IN_TRANSIT' && !readOnly && <form className="ui-query-filters inpatient-ward-delivery__difference"
      onSubmit={(event) => { event.preventDefault(); if (differenceValid) void receive.mutateAsync(false).catch(() => undefined) }}>
      {delivery.lines.map((line) => <FormField size="sm" key={line.id} label={`${line.medicationName} 实收`}><input
        aria-label={`${line.medicationName}实收数量`} type="number" min="0" max={line.expectedQuantity} step="0.00000001"
        value={receivedQuantities[line.id]} onChange={(event) => setReceivedQuantities((current) => ({ ...current, [line.id]: event.target.value }))} /></FormField>)}
      <FormField size="sm" label="差异类型"><Select size="sm" aria-label="差异类型" value={discrepancyCode} clearable={false} searchable={false}
        options={discrepancyTypes.ready ? discrepancyTypes.options : [{ value: discrepancyCode, label: discrepancyCode }]}
        onChange={(value) => setDiscrepancyCode(value as typeof discrepancyCode)} /></FormField>
      <FormField size="sm" className="ui-query-filter--wide" label="差异说明" required><input aria-label="差异说明" value={note} maxLength={1000}
        placeholder="必填，说明实际情况" onChange={(event) => setNote(event.target.value)} /></FormField>
      <div className="ui-query-filters__actions"><Button type="submit" size="sm" variant="danger" disabled={!differenceValid} busy={receive.isPending}>确认差异签收</Button></div>
    </form>}
    {receive.error && <Alert>{errorMessage(receive.error)}</Alert>}
    {(delivery.status === 'RECEIVED' || delivery.status === 'DISCREPANCY' || delivery.status === 'RESOLVED')
      && <small className="inpatient-ward-delivery__hint">{delivery.receivedAt ? `${formatTime(delivery.receivedAt)} 签收` : ''}
        {delivery.receiptNote ? ` · ${delivery.receiptNote}` : ''}{delivery.resolutionNote ? ` · ${delivery.resolutionNote}` : ''}</small>}
  </article>
}

function deliveryLineItem(line: WardDeliveryLine) {
  return {
    label: `${line.residentName} · ${line.medicationName}`,
    value: <>{`应收 ${formatQuantity(line.expectedQuantity)} ${line.unitCode}${line.status !== 'PENDING'
      ? ` · 实收 ${formatQuantity(line.receivedQuantity)} ${line.unitCode}` : ''}`}
    {line.discrepancyNote && <small className="inpatient-ward-delivery__note">{line.discrepancyNote}</small>}</>,
  }
}

function NurseTaskRow({ task, delivery, deliveryUnknown, selected, showSelect, readOnly, busy, onSelectedChange, onExecute, onSkip, onPrint }: {
  task: InpatientOrderTask
  delivery?: WardDelivery
  deliveryUnknown: boolean
  selected: boolean
  showSelect: boolean
  readOnly: boolean
  busy: boolean
  onPrint?: () => void
  onSelectedChange: (selected: boolean) => void
  onExecute: (task: InpatientOrderTask, note?: string) => Promise<unknown>
  onSkip: (task: InpatientOrderTask, reason: string, note?: string) => Promise<unknown>
}) {
  const [note, setNote] = useState('')
  const [skipReason, setSkipReason] = useState('PATIENT_REFUSED')
  const waitingForPharmacy = task.pharmacyFulfillmentRequired && !task.pharmacyFulfilled
  const waitingForWard = Boolean(delivery && delivery.status !== 'RECEIVED' && delivery.status !== 'RESOLVED')
  const taskStatus = inpatientOrderTaskStatusPresentation(task.status)
  const usage = [inpatientOrderDurationLabel(task.durationType), inpatientOrderCategoryLabel(task.orderCategory), orderDirections(task),
    `第 ${task.occurrenceNo} 次${task.instructions ? ` · ${task.instructions}` : ''}`].join(' · ')
  return <tr aria-label={`${task.itemName} 第 ${task.occurrenceNo} 次执行任务`}>
    {showSelect && <td className={tableCellClass('control')}>{!readOnly && task.status === 'PLANNED' && !waitingForPharmacy && !deliveryUnknown && !waitingForWard
      && <input type="checkbox" aria-label={`选择执行 ${task.itemName} 第 ${task.occurrenceNo} 次`}
        checked={selected} disabled={busy} onChange={(event) => onSelectedChange(event.target.checked)} />}</td>}
    <td><div className="inpatient-task-order">
      <CellStack primary={task.itemName} secondary={usage} />
      <MedicationFulfillmentSummary task={task} delivery={delivery} />
    </div></td>
    <td className={tableCellClass('status')}><StatusBadge tone={taskStatus.tone}>{taskStatus.label}</StatusBadge></td>
    <td>{task.status === 'PLANNED' && !readOnly ? <div className="ui-query-filters inpatient-task-actions">
      <FormField size="sm" className="inpatient-field--grow" label="执行备注"><input aria-label={`执行备注 ${task.itemName}`}
        value={note} maxLength={1000} placeholder="可选" onChange={(event) => setNote(event.target.value)} /></FormField>
      <Button size="sm" disabled={waitingForPharmacy || deliveryUnknown || waitingForWard}
        title={waitingForPharmacy ? '药房完成发药后才可执行本次给药' : waitingForWard ? '病区完成药品签收后才可执行本次给药' : undefined}
        onClick={() => void onExecute(task, note.trim() || undefined).catch(() => undefined)} busy={busy}>
        {waitingForPharmacy ? '待发药' : deliveryUnknown ? '交接待核实' : waitingForWard ? '待签收' : '执行'}
      </Button>
      {onPrint && <Button size="sm" variant="secondary" onClick={onPrint} disabled={busy}>输液组打印</Button>}
      <FormField size="sm" label="跳过原因"><Select size="sm" aria-label={`跳过原因 ${task.itemName}`} value={skipReason} clearable={false} searchable={false}
        options={[...inpatientTaskSkipReasonOptions]} onChange={setSkipReason} /></FormField>
      <Button size="sm" variant="secondary" onClick={() => void onSkip(task, skipReason, note.trim() || undefined).catch(() => undefined)} busy={busy}>跳过</Button>
      {(waitingForPharmacy || waitingForWard) && <small className="inpatient-task-actions__blocked">
        {waitingForPharmacy ? '发药完成后方可执行' : '病区签收后方可执行'}；本次不执行请选择原因后跳过。</small>}
    </div> : <TaskCompletionSummary task={task} />}</td>
  </tr>
}

function MedicationFulfillmentSummary({ task, delivery }: { task: InpatientOrderTask; delivery?: WardDelivery }) {
  if (!task.pharmacyFulfillmentRequired) {
    return <CellStack primary="无需药房发药" />
  }
  const label = pharmacyFulfillmentText(task)
  const deliveryLabel = delivery ? wardDeliveryStatusPresentation(delivery.status).label : undefined
  const extras = [
    deliveryLabel && <span key="delivery">病区交接：{deliveryLabel}</span>,
    task.netDispensedQuantity !== undefined && task.netDispensedQuantity > 0
      && <span key="net">净发药量 {formatQuantity(task.netDispensedQuantity)}</span>,
    task.dispenseId && <span key="dispense" title={`关联发药记录 ${task.dispenseId}`}>发药记录 {task.dispenseId}</span>,
  ].filter(Boolean)
  return <CellStack primary={<StatusBadge tone={task.pharmacyFulfilled ? 'success' : 'warning'}>
    <span title="按整条医嘱汇总">{label}</span></StatusBadge>}
  secondary={extras.length > 0 ? extras.flatMap((item, index) => index === 0 ? [item] : [' · ', item]) : undefined} />
}

function TaskCompletionSummary({ task }: { task: InpatientOrderTask }) {
  const occurredAt = task.status === 'CANCELLED' ? task.cancelledAt : task.completedAt
  const description = task.executionNote || task.cancelReason || task.outcomeCode || '—'
  return <div className="inpatient-task-result">
    <CellStack primary={<strong>{description}</strong>} secondary={<>
      <span>{`${occurredAt ? formatTime(occurredAt) : '时间未记录'}${task.completedBy ? ` · 执行人 ${task.completedBy}` : ''}`}</span>
      {task.medicationConsumptions.length > 0 && <> · <span>{medicationConsumptionText(task)}</span></>}
    </>} />
  </div>
}

function needsDeliveryLookup(task: InpatientOrderTask, deliveriesByDispense?: Map<string, WardDelivery>) {
  return !deliveriesByDispense && Boolean(task.orderCategory === 'MEDICATION' || task.pharmacyFulfillmentRequired || task.dispenseId)
}

function canBatchExecute(task: InpatientOrderTask, deliveriesByDispense?: Map<string, WardDelivery>) {
  const delivery = task.dispenseId ? deliveriesByDispense?.get(task.dispenseId) : undefined
  const deliveryReady = !delivery || delivery.status === 'RECEIVED' || delivery.status === 'RESOLVED'
  return task.status === 'PLANNED' && !needsDeliveryLookup(task, deliveriesByDispense)
    && (!task.pharmacyFulfillmentRequired || task.pharmacyFulfilled) && deliveryReady
}

function groupTasksByScheduledMinute(tasks: InpatientOrderTask[]) {
  const groups = new Map<number, InpatientOrderTask[]>()
  tasks.slice().sort((left, right) => left.scheduledAt.localeCompare(right.scheduledAt)).forEach((task) => {
    const key = Math.floor(new Date(task.scheduledAt).getTime() / 60_000)
    groups.set(key, [...(groups.get(key) ?? []), task])
  })
  return [...groups.entries()].map(([key, values]) => ({
    key,
    label: formatDateTimeParts(new Date(key * 60_000), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }),
    tasks: values,
  }))
}

function medicationConsumptionText(task: InpatientOrderTask) {
  const consumptions = task.medicationConsumptions
  const baseUnit = consumptions[0]?.baseUnitCode ?? '单位'
  const quantity = consumptions.reduce((total, value) => total + value.consumedBaseQuantity, 0)
  return `已核销 ${formatQuantity(quantity)} ${baseUnit} · ${consumptions.length} 条发药明细`
}

function pharmacyFulfillmentText(task: InpatientOrderTask) {
  return task.pharmacyFulfilled ? '已发药' : task.pharmacyFulfillmentStatusText ?? '待发药'
}

function formatQuantity(value: number) {
  return formatNumber(value, { maximumFractionDigits: 8 })
}

function orderDirections(value: Pick<InpatientOrder, 'dosageAmount' | 'dosageUnit' | 'routeCode' | 'frequencyCode'>) {
  return [[value.dosageAmount, value.dosageUnit].filter((item) => item !== undefined && item !== '').join(' '),
    value.routeCode, value.frequencyCode].filter(Boolean).join(' · ') || '按医嘱执行'
}

function defaultPlannedAt() {
  const FIVE_MIN = 5 * 60_000
  const rounded = Math.ceil((Date.now() + 60 * 60_000) / FIVE_MIN) * FIVE_MIN
  return isoToBusinessWallTime(new Date(rounded))
}

export default InpatientOrderWorkspace
