import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { formatDateTimeParts } from '../../shared/format'
import type {
  InpatientBed,
  InpatientEpisode,
  InpatientWardBoard as WardBoardValue,
  InpatientWardPatient,
} from '../../shared/api/inpatientApi'
import { dictionaryText } from '../../shared/presentation'
import { errorMessage } from '../../shared/rhnApi'
import {
  Alert, Button, EmptyState, ListItemButton, LoadingState, MetricStrip, Panel, PanelHead,
  SegmentedControl, SelectableList, StatusBadge, StatusFooterBar,
} from '../../shared/ui'
import { businessToday, businessWallTimeToIso, isoToBusinessWallTime } from '../../shared/businessTime'

/** 病区运行摘要：一套指标（病区交接指标 + 床位占用），“未分床”“逾期执行”“需重点交接”有数据时用警示色。 */
export function WardMetricStrip({ value, availableBeds, cleaningBeds, unassignedPatients }: {
  value?: WardBoardValue
  availableBeds: number
  cleaningBeds: number
  unassignedPatients?: number
}) {
  const metrics = value?.metrics
  const unassignedCount = unassignedPatients ?? (value?.patients.filter((p) => !p.bedNo).length ?? 0)
  return <MetricStrip label="病区运行摘要" items={[
    { label: '在院', value: metrics?.patientCount ?? 0 },
    { label: '未分床', value: unassignedCount, tone: unassignedCount ? 'warning' : undefined },
    { label: '重点护理', value: metrics?.specialCareCount ?? 0 },
    { label: '可用床位', value: availableBeds },
    { label: '待清洁', value: cleaningBeds },
    { label: '待核对医嘱', value: metrics?.pendingVerificationCount ?? 0 },
    { label: '逾期执行', value: metrics?.overdueTaskCount ?? 0, tone: metrics?.overdueTaskCount ? 'warning' : undefined },
    { label: '待签收批次', value: metrics?.awaitingReceiptBatchCount ?? 0 },
    { label: '需重点交接', value: metrics?.exceptionPatientCount ?? 0, tone: metrics?.exceptionPatientCount ? 'warning' : undefined },
  ]} />
}

type WardPatientFilter = 'ALL' | 'UNASSIGNED' | 'ACTIONABLE' | 'HIGH_CARE'

function isActionablePatient(patient: InpatientWardPatient) {
  return patient.attentionLevel === 'EXCEPTION'
    || patient.attentionLevel === 'OVERDUE'
    || patient.attentionLevel === 'AWAITING_RECEIPT'
    || patient.pendingVerificationCount > 0
    || patient.pendingTaskCount > 0
}

function isHighCarePatient(patient: InpatientWardPatient) {
  return ['SPECIAL', 'LEVEL_I'].includes(patient.nursingLevelCode ?? '') || patient.attentionLevel === 'HIGH_CARE'
}

/** 病区患者看板：面板头固定，患者列表在面板内滚动；点击患者进入其工作区。 */
export function InpatientWardBoard({ value, loading, error, refreshing = false, selectedId, onSelect, onRefresh }: {
  value?: WardBoardValue
  loading: boolean
  error?: unknown
  refreshing?: boolean
  selectedId?: string
  onSelect: (episodeId: string, target?: 'EXECUTION' | 'MEDICATION') => void
  onRefresh?: () => void
}) {
  const [filter, setFilter] = useState<WardPatientFilter>('ALL')
  const patients = useMemo(() => value?.patients ?? [], [value?.patients])
  const unassignedCount = useMemo(() => patients.filter((p) => !p.bedNo).length, [patients])
  const actionableCount = useMemo(() => patients.filter(isActionablePatient).length, [patients])
  const highCareCount = useMemo(() => patients.filter(isHighCarePatient).length, [patients])
  const visiblePatients = useMemo(() => {
    if (filter === 'UNASSIGNED') return patients.filter((p) => !p.bedNo)
    if (filter === 'ACTIONABLE') return patients.filter(isActionablePatient)
    if (filter === 'HIGH_CARE') return patients.filter(isHighCarePatient)
    return patients
  }, [filter, patients])

  const refreshAction = onRefresh
    ? <Button type="button" size="sm" variant="secondary" busy={refreshing} onClick={onRefresh}>刷新</Button>
    : undefined

  if (loading) return <Panel className="inpatient-handover"><LoadingState label="正在汇总病区交接事项…" /></Panel>
  if (error) {
    return <Panel className="inpatient-handover">
      <PanelHead title="病区患者一览" actions={refreshAction} />
      <Alert tone="warning" placement="inline">
        <div className="inpatient-alert-row">
          <span>病区患者一览加载失败：{errorMessage(error)}</span>
          {onRefresh && <Button type="button" size="sm" variant="secondary" busy={refreshing} onClick={onRefresh}>重试</Button>}
        </div>
      </Alert>
    </Panel>
  }
  if (!value || patients.length === 0) {
    return <Panel className="inpatient-handover">
      <PanelHead title="病区患者一览" actions={refreshAction} />
      <EmptyState icon="clinical" size="compact" title="当前没有在院患者" />
    </Panel>
  }
  return <Panel className="inpatient-handover">
    <PanelHead title="病区患者一览"
      meta={`本班 ${clock(value.from)}–${clock(value.to)} · 更新 ${clock(value.generatedAt)}`}
      actions={refreshAction} />
    <div className="inpatient-handover__filters">
      <SegmentedControl label="病区患者筛选" value={filter} onChange={(next) => setFilter(next as WardPatientFilter)} items={[
        { value: 'ALL', label: `全部 (${patients.length})` },
        { value: 'UNASSIGNED', label: unassignedCount > 0 ? `未分床 (${unassignedCount})` : '未分床' },
        { value: 'ACTIONABLE', label: actionableCount > 0 ? `待处理 (${actionableCount})` : '待处理' },
        { value: 'HIGH_CARE', label: highCareCount > 0 ? `重点护理 (${highCareCount})` : '重点护理' },
      ]} />
    </div>
    {visiblePatients.length === 0 ? (
      <EmptyState icon="clinical" size="compact" title="当前筛选下暂无患者"
        action={<Button type="button" size="sm" variant="secondary" onClick={() => setFilter('ALL')}>查看全部患者</Button>} />
    ) : (
      <div className="inpatient-handover__patients"><SelectableList label="病区患者一览">{visiblePatients.map((patient) =>
        <WardPatientRow key={patient.episodeId} value={patient} active={selectedId === patient.episodeId}
          onClick={() => patient.attentionLevel === 'AWAITING_RECEIPT'
            ? onSelect(patient.episodeId, 'MEDICATION')
            : onSelect(patient.episodeId)} />)}</SelectableList></div>
    )}
  </Panel>
}

/** 仅时分（业务时区、24 小时制），如 16:00。 */
function clock(value: string) {
  return formatDateTimeParts(value, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}

export function currentWardShiftWindow(reference = new Date()) {
  const wall = isoToBusinessWallTime(reference)
  const shiftStartHour = Math.floor(Number(wall.slice(11, 13)) / 8) * 8
  const from = new Date(businessWallTimeToIso(`${wall.slice(0, 10)}T${String(shiftStartHour).padStart(2, '0')}:00:00`))
  const to = new Date(from.getTime() + 8 * 3_600_000)
  return { from: from.toISOString(), to: to.toISOString() }
}

/** 在换班边界切换查询窗口，后台挂起后回到页面立即校正。 */
export function useWardShiftWindow() {
  const [shift, setShift] = useState(() => currentWardShiftWindow())
  useEffect(() => {
    let timer: number
    const sync = () => {
      window.clearTimeout(timer)
      const next = currentWardShiftWindow()
      setShift((current) => current.from === next.from ? current : next)
      timer = window.setTimeout(sync, Math.max(1, Date.parse(next.to) - Date.now()))
    }
    sync()
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])
  return shift
}

function WardPatientRow({ value, active, onClick }: {
  value: InpatientWardPatient
  active: boolean
  onClick: () => void
}) {
  const labels: Record<InpatientWardPatient['attentionLevel'], string> = {
    EXCEPTION: '交接异常', OVERDUE: '执行逾期', AWAITING_RECEIPT: '待签收', HIGH_CARE: '重点护理',
    PENDING: '有待办', STABLE: '暂无待办预警',
  }
  const tones: Record<InpatientWardPatient['attentionLevel'], 'danger' | 'warning' | 'info' | 'neutral' | 'success'> = {
    EXCEPTION: 'danger', OVERDUE: 'warning', AWAITING_RECEIPT: 'info', HIGH_CARE: 'warning',
    PENDING: 'neutral', STABLE: 'neutral',
  }
  const counts = [
    value.pendingVerificationCount > 0 && `核对 ${value.pendingVerificationCount}`,
    value.medicationTaskCount > 0 && `药 ${value.medicationTaskCount}`,
    value.serviceTaskCount > 0 && `诊疗 ${value.serviceTaskCount}`,
    value.nursingTaskCount > 0 && `护理 ${value.nursingTaskCount}`,
  ].filter(Boolean).join(' · ')
  return <ListItemButton selected={active} onSelect={onClick}
    title={`${value.bedNo ?? '未分床'} ${value.residentName}`}
    badge={<StatusBadge tone={tones[value.attentionLevel]}>{labels[value.attentionLevel]}</StatusBadge>}
    meta={`${dictionaryText(value.nursingLevelCodeText, value.nursingLevelCode, '护理级别未登记')} · ${value.handoverSummary}`}
    aside={counts || undefined} />
}

/** 病区总览底部实时统计条：显示在床/空床/待清洁/封床/未分床、护理分级计数及今日入院人数。 */
export function WardFooterSummaryBar({ beds, episodes, board, actions }: {
  beds: InpatientBed[]
  episodes: InpatientEpisode[]
  board?: WardBoardValue
  actions?: ReactNode
}) {
  const occupiedCount = beds.filter((b) => b.displayStatus === 'OCCUPIED').length
  const availableCount = beds.filter((b) => b.displayStatus === 'AVAILABLE').length
  const cleaningCount = beds.filter((b) => b.displayStatus === 'CLEANING').length
  const blockedCount = beds.filter((b) => b.displayStatus === 'BLOCKED').length
  const unassignedCount = episodes.filter((ep) => !ep.bedId).length

  const boardLevelByEpisode = useMemo(() => new Map(
    (board?.patients ?? []).map((p) => [p.episodeId, p.nursingLevelCode] as const),
  ), [board])

  let special = 0
  let level1 = 0
  let level2 = 0
  let level3 = 0
  let todayAdmitted = 0
  const todayKey = businessToday()

  for (const ep of episodes) {
    const level = ep.nursingLevelCode || boardLevelByEpisode.get(ep.id) || ''
    if (level === 'SPECIAL') special += 1
    else if (level === 'LEVEL_I') level1 += 1
    else if (level === 'LEVEL_II') level2 += 1
    else if (level === 'LEVEL_III') level3 += 1

    if (ep.admittedAt && isoToBusinessWallTime(ep.admittedAt).slice(0, 10) === todayKey) {
      todayAdmitted += 1
    }
  }

  return (
    <StatusFooterBar
      label="病区床位与护理分级统计"
      items={[
        { label: '在床', value: occupiedCount },
        { label: '空床', value: availableCount },
        { label: '待清洁', value: cleaningCount, tone: cleaningCount > 0 ? 'warning' : 'default' },
        { label: '封床', value: blockedCount },
        { label: '未分床', value: unassignedCount, tone: unassignedCount > 0 ? 'warning' : 'default' },
        { label: '特级', value: special, separatorBefore: true },
        { label: '一级', value: level1 },
        { label: '二级', value: level2 },
        { label: '三级', value: level3 },
        { label: '今日入院', value: todayAdmitted, separatorBefore: true, tone: todayAdmitted > 0 ? 'info' : 'default' },
      ]}
      actions={actions}
    />
  )
}
