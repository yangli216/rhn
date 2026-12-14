import { useEffect, useState } from 'react'
import { formatDateTimeParts } from '../../shared/format'
import type { InpatientWardBoard as WardBoardValue, InpatientWardPatient } from '../../shared/api/inpatientApi'
import { dictionaryText } from '../../shared/presentation'
import { EmptyState, ListItemButton, LoadingState, MetricStrip, Panel, PanelHead, SelectableList, StatusBadge } from '../../shared/ui'
import { businessWallTimeToIso, isoToBusinessWallTime } from '../../shared/businessTime'

/** 病区运行摘要：一套指标（病区交接指标 + 床位占用），“逾期执行”“需重点交接”有数据时用警示色。 */
export function WardMetricStrip({ value, availableBeds, cleaningBeds }: {
  value?: WardBoardValue
  availableBeds: number
  cleaningBeds: number
}) {
  const metrics = value?.metrics
  return <MetricStrip label="病区运行摘要" items={[
    { label: '在院', value: metrics?.patientCount ?? 0 },
    { label: '重点护理', value: metrics?.specialCareCount ?? 0 },
    { label: '可用床位', value: availableBeds },
    { label: '待清洁', value: cleaningBeds },
    { label: '待核对医嘱', value: metrics?.pendingVerificationCount ?? 0 },
    { label: '逾期执行', value: metrics?.overdueTaskCount ?? 0, tone: metrics?.overdueTaskCount ? 'warning' : undefined },
    { label: '待签收批次', value: metrics?.awaitingReceiptBatchCount ?? 0 },
    { label: '需重点交接', value: metrics?.exceptionPatientCount ?? 0, tone: metrics?.exceptionPatientCount ? 'warning' : undefined },
  ]} />
}

/** 病区患者看板：面板头固定，患者列表在面板内滚动；点击患者进入其工作区。 */
export function InpatientWardBoard({ value, loading, selectedId, onSelect }: {
  value?: WardBoardValue
  loading: boolean
  selectedId?: string
  onSelect: (episodeId: string) => void
}) {
  if (loading) return <Panel className="inpatient-handover"><LoadingState label="正在汇总病区交接事项…" /></Panel>
  if (!value || value.patients.length === 0) {
    return <Panel className="inpatient-handover">
      <PanelHead title="病区患者一览" />
      <EmptyState icon="clinical" size="compact" title="当前没有在院患者" />
    </Panel>
  }
  return <Panel className="inpatient-handover">
    <PanelHead title="病区患者一览"
      meta={`本班 ${clock(value.from)}–${clock(value.to)} · 更新 ${clock(value.generatedAt)}`} />
    <div className="inpatient-handover__patients"><SelectableList label="病区患者一览">{value.patients.map((patient) =>
      <WardPatientRow key={patient.episodeId} value={patient} active={selectedId === patient.episodeId}
        onClick={() => onSelect(patient.episodeId)} />)}</SelectableList></div>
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
