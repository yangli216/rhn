import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatTime, formatDateTimeParts } from '../../shared/format'
import type {
  InpatientEpisode,
  InpatientOrder,
  InpatientOrderCategory,
  InpatientOrderDraftInput,
  InpatientOrderDurationType,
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
import { resolveDispensableProduct } from '../outpatient/PrescriptionListEditor'
import { MedicalInsertViewerModal } from '../../shared/clinical/MedicalInsertViewerModal'
import { groupInpatientOrders, type GroupedInpatientOrder } from './inpatientOrderGroups'
import {
  Alert,
  Button,
  CellStack,
  ClinicalResourceSearch,
  DataTable,
  DescriptionList,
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
export function InpatientOrderWorkspace({ api, episode, fixedWorkbench, nurseArea, initialFilter }: {
  api: RhnApi
  episode: InpatientEpisode
  initialFilter?: DoctorOrderFilter
  fixedWorkbench?: InpatientOrderWorkbench
  nurseArea?: InpatientNurseArea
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
  const verify = useMutation({ mutationFn: (value: InpatientOrder) => api.inpatient.verifyOrder(
    value.id, value.revision, `ORDER-VERIFY-${crypto.randomUUID()}`), onSuccess: refresh })
  const plan = useMutation({ mutationFn: ({ order, times }: { order: InpatientOrder; times: string[] }) => api.inpatient.planOrder(
    order.id, order.revision, times, `ORDER-PLAN-${crypto.randomUUID()}`), onSuccess: refresh })
  const stop = useMutation({ mutationFn: ({ order, reason }: { order: InpatientOrder; reason: string }) => api.inpatient.stopOrder(
    order.id, order.revision, reason, `ORDER-STOP-${crypto.randomUUID()}`), onSuccess: refresh })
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
    || create.error || sign.error || verify.error || plan.error
    || stop.error || execute.error || skip.error
  const busy = create.isPending || sign.isPending || verify.isPending || plan.isPending || stop.isPending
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
          statusBadge={statusBadge}
          deliveries={wardDeliveries} allergies={allergiesQuery.data ?? []}
          allergyLoading={allergiesQuery.isPending} allergyError={allergiesQuery.error}
          onCreate={(input) => create.mutateAsync(input)}
          onSign={(order, allergyReviewConfirmed, allergyOverrideReason) =>
            sign.mutateAsync({ order, allergyReviewConfirmed, allergyOverrideReason })}
          onPlan={(order, times) => plan.mutateAsync({ order, times })}
          onStop={(order, reason) => stop.mutateAsync({ order, reason })} />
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
  readOnly, busy, embedded = false, statusBadge, onCreate, onSign, onPlan, onStop }: {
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
  statusBadge?: ReactNode
  onCreate: (input: InpatientOrderDraftInput) => Promise<unknown>
  onSign: (order: InpatientOrder, allergyReviewConfirmed?: boolean,
    allergyOverrideReason?: string) => Promise<unknown>
  onPlan: (order: InpatientOrder, times: string[]) => Promise<unknown>
  onStop: (order: InpatientOrder, reason: string) => Promise<unknown>
}) {
  const [filter, setFilter] = useState<DoctorOrderFilter>(initialFilter)
  const [durationFilter, setDurationFilter] = useState<'ALL' | InpatientOrderDurationType>('ALL')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [composerOpen, setComposerOpen] = useState(!readOnly)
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
    setAppendGroupTarget(undefined)
  }, [episode.id])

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

  const requestLeave = useDoctorEdit('医嘱操作', false, busy || batchSigning)
  const closeComposer = () => {
    const finishClose = () => {
      setComposerOpen(false)
      setAppendGroupTarget(undefined)
    }
    if (requestLeave) requestLeave('收起开立', finishClose, '新开医嘱')
    else finishClose()
  }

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
    setAppendGroupTarget({
      groupId: order.infusionGroupId ?? order.id,
      itemName: order.itemName,
      durationType: order.durationType,
      routeCode: order.routeCode,
      frequencyCode: order.frequencyCode,
    })
  }

  const longTermCount = orders.filter((order) => order.durationType === 'LONG_TERM').length
  const temporaryCount = orders.filter((order) => order.durationType === 'TEMPORARY').length
  const pendingVerificationCount = orders.filter((order) => order.status === 'SIGNED').length
  const activeCount = orders.filter((order) => order.status === 'ACTIVE').length
  const columnCount = readOnly ? 5 : 6
  const showTable = (composerOpen && !readOnly) || orders.length > 0

  const orderBody = <>
    {batchSignNotice && <Alert tone="info" placement="inline">{batchSignNotice}</Alert>}
    {readOnly && <Alert tone="info" placement="inline">患者已出院，医嘱和执行事实仅供查看。</Alert>}
    {!showTable ? <EmptyState icon="clinical" title="暂无住院医嘱"
      copy={readOnly ? '本次住院没有医嘱记录。' : '点击上方「开立医嘱」在列表内连续录入药品、诊疗或护理医嘱。'} /> :
      <TableShell scrollLabel="住院医嘱列表">
        <DataTable aria-label="住院医嘱">
          <colgroup>
            <col className="inpatient-col-type" />
            <col className="inpatient-col-item" />
            <col className="inpatient-col-usage" />
            <col className="inpatient-col-instructions" />
            <col className="inpatient-col-status" />
            {!readOnly && <col className="inpatient-col-actions" />}
          </colgroup>
          <thead><tr className="inpatient-order-thead-row">
            <th scope="col">类别 / 时效</th>
            <th scope="col">医嘱内容</th>
            <th scope="col">用法用量</th>
            <th scope="col">执行说明</th>
            <th scope="col" className={tableCellClass('status')}>状态 / 时点</th>
            {!readOnly && <th scope="col" className={tableCellClass('actions')}>操作</th>}
          </tr></thead>
          <tbody>
            {composerOpen && !readOnly && <OrderComposer variant="inline-row" columnCount={columnCount}
              api={api} episode={episode} busy={busy || batchSigning} orders={orders} allergies={allergies}
              appendGroupTarget={appendGroupTarget} onFinishAppendGroup={() => setAppendGroupTarget(undefined)}
              onInspectMedication={setInspectMedicationName}
              onCancel={closeComposer} onCreate={async (input) => {
                await onCreate(input)
                if (filter !== 'ALL' && filter !== 'DRAFT') setFilter('DRAFT')
              }} />}
            {orders.length === 0 && <tr><td colSpan={columnCount}>
              <div className="inpatient-inline-empty-hint">暂无已开立住院医嘱，请在上方录入行检索药品、诊疗或输入护理内容后保存。</div>
            </td></tr>}
            {orders.length > 0 && !hasMatches && <tr><td colSpan={columnCount}><EmptyState title="当前状态下没有医嘱" icon="clinical"
              action={<Button size="sm" variant="secondary" onClick={() => { setFilter('ALL'); setDurationFilter('ALL'); setSearchKeyword('') }}>查看全部医嘱</Button>} /></td></tr>}
            {groupedOrders.map((entry) => <DoctorOrderRow key={entry.order.id}
              groupEntry={visibleGroupMap.get(entry.order.id) ?? entry}
              columnCount={columnCount} visible={matchesFilter(entry.order)}
              deliveries={deliveries} allergies={allergies} allergyLoading={allergyLoading} allergyError={allergyError}
              readOnly={readOnly} busy={busy || batchSigning} onSign={onSign} onPlan={onPlan} onStop={onStop}
              onAppendGroup={startAppendInfusionGroup} onInspectMedication={setInspectMedicationName} />)}
          </tbody>
        </DataTable>
      </TableShell>}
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
  const orderButtons = <>
    {!readOnly && directlySignableDrafts.length > 1 && <Button size="sm" variant="primary" busy={batchSigning}
      disabled={busy} onClick={() => void handleBatchSign()}>批量签署草稿 ({directlySignableDrafts.length})</Button>}
    {!readOnly && <Button size="sm" variant="secondary" disabled={busy || batchSigning}
      onClick={() => composerOpen ? closeComposer() : setComposerOpen(true)}>
      {composerOpen ? '收起开立' : '开立医嘱'}</Button>}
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
            { label: '待签署', value: draftOrders.length, separatorBefore: true, tone: draftOrders.length > 0 ? 'info' : 'default' },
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
  </>
}

export function OrderComposer({ api, episode, busy, orders = [], allergies = [], onCreate, onCancel,
  variant = 'standalone', columnCount = 6, appendGroupTarget, onFinishAppendGroup, onInspectMedication }: {
  api: RhnApi
  episode: InpatientEpisode
  orders?: InpatientOrder[]
  allergies?: AllergyIntolerance[]
  busy?: boolean
  onCreate: (input: InpatientOrderDraftInput) => Promise<unknown>
  onCancel?: () => void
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
  const [medication, setMedication] = useState<ClinicalResourceOption<MedicationKnowledge>>()
  const [service, setService] = useState<ClinicalResourceOption<ServiceCatalogItem>>()
  const [nursingName, setNursingName] = useState('')
  const [dosage, setDosage] = useState('')
  const [dosageUnit, setDosageUnit] = useState('')
  const [route, setRoute] = useState('')
  const [frequency, setFrequency] = useState('')
  const [instructions, setInstructions] = useState('')
  const [infusionGroup, setInfusionGroup] = useState('')
  const [infusionRate, setInfusionRate] = useState('')
  const [validation, setValidation] = useState('')
  const [createdNotice, setCreatedNotice] = useState('')
  const itemCellRef = useRef<HTMLDivElement | null>(null)
  useDoctorEdit('新开医嘱', Boolean(medication || service || nursingName || dosage || dosageUnit || route || frequency
    || instructions || infusionGroup || infusionRate), false)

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
    setInfusionGroup(appendGroupTarget.groupId)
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
    enabled: category === 'MEDICATION',
  })
  const routeOptions = (routes.data ?? []).map((value) => ({
    value: value.code, label: value.name, secondaryText: value.code,
    searchKeywords: [value.code, value.name],
  }))
  const isInfusion = category === 'MEDICATION' && routes.data?.some((value) => value.code === route && value.executionType === 'INFUSION')
  const draftGroups = orders.filter((order) => order.id === order.infusionGroupId && order.status === 'DRAFT'
    && order.durationType === durationType && (order.frequencyCode ?? '') === frequency
    && orders.filter((member) => member.infusionGroupId === order.id).every((member) => member.status === 'DRAFT'))
  const chosenGroup = draftGroups.some((order) => order.id === infusionGroup) ? infusionGroup : ''
  const groupUnavailable = Boolean(infusionGroup && infusionGroup !== 'NEW' && !chosenGroup)
  const frequencyOptions = (frequencies.data ?? []).map((value) => ({
    value: value.code, label: value.name,
    secondaryText: `${value.code}${value.executionTimes.length ? ` · ${value.executionTimes.join('/')}` : ''}`,
    searchKeywords: [value.code, value.shortName ?? ''],
  }))
  // 剂量单位候选来自所选药品的主数据（默认剂量单位、制剂单位、规格单位），不手输。
  const medicationRaw = medication?.raw
  const doseUnits = [...new Set([medicationRaw?.defaultDoseUnit, medicationRaw?.preparationUnit, medicationRaw?.strengthUnit]
    .filter((value): value is string => Boolean(value)))]
  const changeCategory = (value: InpatientOrderCategory) => {
    if (category === value) return
    setCategory(value); setMedication(undefined); setService(undefined); setNursingName(''); setValidation('')
    setDosage(''); setDosageUnit(''); setRoute(''); setFrequency(''); setInfusionGroup(''); setInfusionRate('')
    if (appendGroupTarget && value !== 'MEDICATION') onFinishAppendGroup?.()
  }
  const submitDraft = async () => {
    if (busy || groupUnavailable) return
    let catalogItemId: string | undefined
    let itemCode: string | undefined
    let itemName: string | undefined
    if (category === 'MEDICATION') {
      const knowledge = medication?.raw
      const product = knowledge && resolveDispensableProduct(knowledge, episode.organizationId)
      if (!knowledge || !product) { setValidation('请选择已启用且可开立的药品产品。'); return }
      if (!dosage || Number(dosage) <= 0 || !dosageUnit.trim()) { setValidation('药品医嘱需要填写有效剂量和剂量单位。'); return }
      if (!route) { setValidation('请选择给药途径。'); return }
      catalogItemId = product.product.id; itemCode = knowledge.code; itemName = knowledge.name
    } else if (category === 'SERVICE') {
      if (!service?.raw) { setValidation('请选择诊疗项目。'); return }
      catalogItemId = service.raw.id; itemCode = service.raw.code; itemName = service.raw.name
    } else {
      itemName = nursingName.trim()
      itemCode = 'NURSING'
      if (!itemName) { setValidation('请填写护理医嘱内容。'); return }
    }
    setValidation('')
    try {
      await onCreate({
        episodeId: episode.id, orderCategory: category, durationType, catalogItemId, itemCode, itemName,
        dosageAmount: dosage ? Number(dosage) : undefined, dosageUnit: dosageUnit.trim() || undefined,
        routeCode: route.trim() || undefined, frequencyCode: frequency.trim() || undefined,
        instructions: instructions.trim() || undefined, commandCode: `ORDER-CREATE-${crypto.randomUUID()}`,
        startInfusionGroup: isInfusion && infusionGroup === 'NEW' || undefined,
        infusionGroupId: isInfusion && chosenGroup || undefined,
        infusionRateText: isInfusion && infusionGroup === 'NEW' ? infusionRate.trim() || undefined : undefined,
      })
      // 连续录入模式：保留当前类别与时效，若处于“追加同组输液”会话则保留目标输液组与给药途径/频次。
      setMedication(undefined); setService(undefined); setNursingName('')
      setDosage(''); setDosageUnit(''); setInstructions(''); setInfusionRate('')
      if (appendGroupTarget) {
        setRoute(appendGroupTarget.routeCode ?? '')
        setFrequency(appendGroupTarget.frequencyCode ?? '')
        setInfusionGroup(appendGroupTarget.groupId)
        setCreatedNotice(`已加入输液组：${itemName}，可继续添加同组药品`)
      } else {
        setRoute(''); setFrequency(''); setInfusionGroup('')
        setCreatedNotice(`已加入草稿：${itemName}，可继续录入下一条`)
      }
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => itemCellRef.current?.querySelector<HTMLInputElement>('input')?.focus())
      }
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
      { value: 'TEMPORARY', label: '临时医嘱' },
      { value: 'LONG_TERM', label: '长期医嘱' },
    ]} onChange={(value) => {
      const next = value as InpatientOrderDurationType
      setDurationType(next)
      if (appendGroupTarget && appendGroupTarget.durationType !== next) {
        onFinishAppendGroup?.()
      }
      setInfusionGroup('')
      setInfusionRate('')
    }} />

  const itemControl = category === 'MEDICATION'
    ? <div className="inpatient-inline-item-search">
        <ClinicalResourceSearch<MedicationKnowledge> size={controlSize} api={api} resource="medication" organizationId={episode.organizationId}
          value={medication} onChange={(value) => {
            setMedication(value); const item = value?.raw; setDosage(item?.defaultDose ? String(item.defaultDose) : '')
            setDosageUnit(item?.defaultDoseUnit ?? item?.preparationUnit ?? '')
            if (appendGroupTarget) {
              setRoute(appendGroupTarget.routeCode ?? item?.defaultRoute ?? '')
              setFrequency(appendGroupTarget.frequencyCode ?? item?.defaultFrequency ?? '')
              setInfusionGroup(appendGroupTarget.groupId)
            } else {
              setRoute(item?.defaultRoute ?? ''); setFrequency(item?.defaultFrequency ?? '')
              setInfusionGroup(''); setInfusionRate('')
            }
            setValidation('')
          }} aria-label="搜索住院药品" placeholder="搜索药品" />
        {selectedMedicationRaw && onInspectMedication && <IconActionButton icon="book-open"
          label={`查看 ${selectedMedicationRaw.name} 说明书`}
          onClick={() => onInspectMedication(selectedMedicationRaw.name)} />}
      </div>
    : category === 'SERVICE' ? <ClinicalResourceSearch<ServiceCatalogItem> size={controlSize} api={api} resource="service"
      organizationId={episode.organizationId} value={service} onChange={(value) => { setService(value); setValidation('') }}
      aria-label="搜索住院诊疗项目" placeholder="搜索诊疗项目" />
    : <Input size={controlSize}
        aria-label="护理医嘱内容" disabled={busy} value={nursingName} maxLength={300} placeholder="如：一级护理、卧床休息"
        onKeyDown={handleEnterSubmit} onChange={(event) => setNursingName(event.target.value)} />

  const alertsBlock = <>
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

  const hasSubrowAlerts = Boolean(appendGroupTarget || matchedComposerAllergies.length > 0
    || createdNotice || groupUnavailable || validation || loadError)

  if (isInline) {
    return <>
      <tr className="inpatient-inline-composer-row" aria-label="新开医嘱" inert={busy || undefined}>
        <td>
          <div className="inpatient-inline-type-pair">
            {categorySelect}
            {durationSelect}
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
              <div className="inpatient-inline-directions-grid">
                <UnitNumberInput size="sm" aria-label="住院医嘱剂量" value={dosage} unit={dosageUnit} units={doseUnits}
                  min="0.01" step="0.01" placeholder="剂量" onValueChange={setDosage} onUnitChange={setDosageUnit} />
                <Select size="sm" aria-label="住院医嘱给药途径" value={route}
                  onChange={(value) => { setRoute(value); if (!appendGroupTarget) setInfusionGroup(''); setInfusionRate('') }}
                  showValue loading={routes.isPending} placeholder="途径" options={routeOptions} />
                <Select size="sm" aria-label="住院医嘱频次" value={frequency}
                  onChange={(value) => { setFrequency(value); if (!appendGroupTarget) setInfusionGroup(''); setInfusionRate('') }}
                  showValue loading={frequencies.isPending} placeholder="频次" popoverMinWidth={260} options={frequencyOptions} />
              </div>
              {isInfusion && <div className="inpatient-inline-infusion-grid">
                <Select size="sm" aria-label="住院输液组" value={infusionGroup}
                  options={[{ value: '', label: '不成组' }, { value: 'NEW', label: '新建输液组' },
                    ...draftGroups.map((order) => ({ value: order.id, label: `加入 · ${order.itemName}` }))]}
                  onChange={(value) => { setInfusionGroup(value); setInfusionRate('') }} clearable={false} />
                {infusionGroup === 'NEW' && <Input size="sm"
                  aria-label="医嘱滴速" value={infusionRate} placeholder="滴速如 40滴/分"
                  maxLength={80} onKeyDown={handleEnterSubmit} onChange={(event) => setInfusionRate(event.target.value)} />}
              </div>}
            </div>
          ) : (
            <span className="inpatient-inline-composer-hint">无需用量</span>
          )}
        </td>
        <td>
          <Input size="sm" aria-label="住院医嘱执行说明" value={instructions}
            maxLength={2000} placeholder="执行说明（可选）"
            onKeyDown={handleEnterSubmit} onChange={(event) => setInstructions(event.target.value)} />
        </td>
        <td className={tableCellClass('status')}>
          <StatusBadge tone="neutral">新开草稿</StatusBadge>
        </td>
        <td className={tableCellClass('actions')}>
          <div className="inpatient-inline-composer-actions">
            <Button size="sm" type="button" busy={busy} disabled={groupUnavailable} onClick={() => void submitDraft()}>保存草稿</Button>
            {onCancel && <Button size="sm" type="button" variant="secondary" onClick={onCancel}>取消</Button>}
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
          options={[{ value: '', label: '不成组' }, { value: 'NEW', label: '新建输液组' },
            ...draftGroups.map((order) => ({ value: order.id, label: `加入 · ${order.itemName}` }))]}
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

function DoctorOrderRow({ groupEntry, visible, columnCount, deliveries, allergies, allergyLoading, allergyError,
  readOnly, busy, onSign, onPlan, onStop, onAppendGroup, onInspectMedication }: {
  groupEntry: GroupedInpatientOrder
  visible: boolean
  columnCount: number
  deliveries: WardDelivery[] | undefined
  allergies: AllergyIntolerance[]
  allergyLoading: boolean
  allergyError: unknown
  readOnly: boolean
  busy: boolean
  onSign: (order: InpatientOrder, allergyReviewConfirmed?: boolean,
    allergyOverrideReason?: string) => Promise<unknown>
  onPlan: (order: InpatientOrder, times: string[]) => Promise<unknown>
  onStop: (order: InpatientOrder, reason: string) => Promise<unknown>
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
  const showSign = signOpen && order.status === 'DRAFT' && order.orderCategory === 'MEDICATION'
  const showPlan = planOpen && order.status === 'ACTIVE'
  const showStop = stopOpen && order.status === 'ACTIVE' && order.durationType === 'LONG_TERM'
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
    order.frequencyCode ?? '',
  ].filter(Boolean)
  const rowClassName = groupEntry.bracketPosition !== 'NONE'
    ? `inpatient-order-row--grouped is-${groupEntry.bracketPosition.toLowerCase()}`
    : undefined
  return <>
    <tr className={rowClassName}>
      <td><CellStack primary={inpatientOrderDurationLabel(order.durationType)} secondary={inpatientOrderCategoryLabel(order.orderCategory)} /></td>
      <td>
        <div className="inpatient-order-item-cell">
          {groupEntry.bracketPosition !== 'NONE' && (
            <span className={`inpatient-group-bracket is-${groupEntry.bracketPosition.toLowerCase()}`}
              title={groupEntry.isHead ? '输液组主药' : '同组输液'} aria-hidden="true" />
          )}
          <div className="inpatient-order-item-main">
            <div className="inpatient-order-item-title">
              <span title={order.itemCode}>{order.itemName}</span>
              {order.orderCategory === 'MEDICATION' && onInspectMedication && (
                <IconActionButton icon="book-open" label={`查看 ${order.itemName} 说明书`}
                  onClick={() => onInspectMedication(order.itemName)} />
              )}
              {groupEntry.isHead && order.infusionRateText && <Tag>{order.infusionRateText}</Tag>}
            </div>
            {groupEntry.bracketPosition !== 'NONE' && (
              <span className="inpatient-order-group-meta">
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
      <td><span className="inpatient-order-instructions">{order.instructions || '—'}</span></td>
      <td className={tableCellClass('status')}>
        <div className="inpatient-order-status-cell">
          <StatusBadge tone={orderStatus.tone}>{orderStatus.label}</StatusBadge>
          {order.tasks.length > 0 && <span className="inpatient-order-task-meta">已排 {order.tasks.length} 次</span>}
          {progress && <span className="inpatient-order-task-progress">{progress}</span>}
        </div>
      </td>
      {!readOnly && <td className={tableCellClass('actions')}><span className="inpatient-row-actions">
        {groupEntry.isHead && groupEntry.canAppendToGroup && onAppendGroup && <Button size="sm" variant="secondary"
          disabled={busy} onClick={() => onAppendGroup(order)}>+ 同组</Button>}
        {order.status === 'DRAFT' && order.orderCategory !== 'MEDICATION' && <Button size="sm"
          onClick={() => void onSign(order).catch(() => undefined)} busy={busy}>签署</Button>}
        {order.status === 'DRAFT' && order.orderCategory === 'MEDICATION' && <Button size="sm"
          onClick={() => setSignOpen((value) => !value)} busy={busy}>{signOpen ? '收起核对' : '核对并签署'}</Button>}
        {order.status === 'SIGNED' && <StatusBadge tone="warning">等待护士核对</StatusBadge>}
        {order.status === 'ACTIVE' && <Button size="sm" variant="secondary" onClick={() => setPlanOpen((value) => !value)}>{order.infusionGroupId ? '安排整组时点' : '安排时点'}</Button>}
        {order.status === 'ACTIVE' && order.durationType === 'LONG_TERM' && <Button size="sm" variant="text"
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
            try { await onStop(order, stopReason.trim()); setStopOpen(false) } catch { /* surfaced above */ } }}>
          {order.orderCategory === 'MEDICATION' && !medicationClosure && <Alert placement="inline">暂无法核实药品余量，请在停嘱后核对退药明细。</Alert>}
          {medicationClosure && <MedicationClosureSummary order={order} closure={medicationClosure} prospective />}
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
