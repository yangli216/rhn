import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { InpatientAppointment, InpatientEpisode, InpatientStationPatientSummary } from '../../shared/api/inpatientApi'
import { businessToday, isoToBusinessWallTime } from '../../shared/businessTime'
import { genderLabel } from '../../shared/format'
import { dictionaryText } from '../../shared/presentation'
import { formatAge } from '../../shared/utils/displayFormat'
import { formatAmount } from '../../shared/utils/precision'
import {
  Button, CellStack, DataTable, EmptyState, LoadingState, Panel, PanelHead, StatusBadge, TableShell, Tag, tableCellClass,
} from '../../shared/ui'
import { PaneBody } from '../../shared/ui/templates/PageTemplates'
import type { RhnApi } from '../../shared/rhnApi'
import type { DoctorOrderFilter } from './InpatientOrderProgress'
import {
  ConditionBadge, bedLabel, demographics, formatDate, inpatientDay, isCondition,
} from './InpatientStationShared'
import './inpatient-doctor.css'

type WorkbenchMetricKey = 'TODAY_ADMIT' | 'PENDING_APPOINTMENTS' | 'DRAFT_ORDERS' | 'ARREARS' | 'HIGH_RISK' | 'ALL_ACTIVE'

export function InpatientDoctorWorkbench({
  api,
  clinicalContext,
  episodes,
  summariesByEpisode,
  loading,
  onOpenEpisode,
}: {
  api: RhnApi
  clinicalContext: ClinicalContext
  episodes: InpatientEpisode[]
  summariesByEpisode: Map<string, InpatientStationPatientSummary>
  loading: boolean
  onOpenEpisode: (episodeId: string, targetArea?: 'OVERVIEW' | 'ORDERS', orderFilter?: DoctorOrderFilter) => void
}) {
  const [activeMetric, setActiveMetric] = useState<WorkbenchMetricKey>('TODAY_ADMIT')
  const today = businessToday()

  const appointmentsQuery = useQuery({
    queryKey: ['inpatient-doctor-pending-appointments', clinicalContext.organization.id],
    queryFn: async () => {
      try {
        return await api.inpatient.appointments({ status: 'PENDING' })
      } catch {
        return [] as InpatientAppointment[]
      }
    },
    enabled: typeof api.inpatient?.appointments === 'function',
    staleTime: 30_000,
  })
  const pendingAppointments = appointmentsQuery.data ?? []

  const buckets = useMemo(() => {
    const todayAdmit: InpatientEpisode[] = []
    const draftOrders: InpatientEpisode[] = []
    const arrears: InpatientEpisode[] = []
    const highRisk: InpatientEpisode[] = []

    for (const ep of episodes) {
      const summary = summariesByEpisode.get(ep.id)
      if (isoToBusinessWallTime(ep.admittedAt).slice(0, 10) === today) {
        todayAdmit.push(ep)
      }
      if ((summary?.draftOrderCount ?? 0) > 0) {
        draftOrders.push(ep)
      }
      if (summary?.arrears) {
        arrears.push(ep)
      }
      if (isCondition(ep, 'CRITICAL') || isCondition(ep, 'URGENT') || (summary?.riskFlags.length ?? 0) > 0) {
        highRisk.push(ep)
      }
    }
    return { todayAdmit, draftOrders, arrears, highRisk, all: episodes }
  }, [episodes, summariesByEpisode, today])

  const cards: Array<{
    key: WorkbenchMetricKey
    label: string
    count: number
    tone: 'neutral' | 'info' | 'warning' | 'danger'
    hint: string
  }> = [
    { key: 'TODAY_ADMIT', label: '今日入院', count: buckets.todayAdmit.length, tone: 'info', hint: '当日新收治在院患者' },
    { key: 'PENDING_APPOINTMENTS', label: '待入院预约', count: pendingAppointments.length, tone: 'neutral', hint: '门诊已开立住院预约单' },
    { key: 'DRAFT_ORDERS', label: '待签署草稿', count: buckets.draftOrders.length, tone: buckets.draftOrders.length ? 'warning' : 'neutral', hint: '有未签署医嘱草稿' },
    { key: 'ARREARS', label: '欠费预警', count: buckets.arrears.length, tone: buckets.arrears.length ? 'danger' : 'neutral', hint: '预交金余额不足提醒' },
    { key: 'HIGH_RISK', label: '危重与高风险', count: buckets.highRisk.length, tone: buckets.highRisk.length ? 'warning' : 'neutral', hint: '急危重及跌倒/压疮高风险' },
    { key: 'ALL_ACTIVE', label: '全部在院', count: buckets.all.length, tone: 'neutral', hint: '当前范围内全部在院患者' },
  ]

  const currentList = activeMetric === 'TODAY_ADMIT' ? buckets.todayAdmit
    : activeMetric === 'DRAFT_ORDERS' ? buckets.draftOrders
    : activeMetric === 'ARREARS' ? buckets.arrears
    : activeMetric === 'HIGH_RISK' ? buckets.highRisk
    : buckets.all

  const activeTitle = cards.find((item) => item.key === activeMetric)?.label ?? '患者明细'

  return <div className="inpatient-doctor-workbench" aria-label="医生站今日工作台">
    <div className="inpatient-doctor-workbench__cards" aria-label="工作台待办概览">
      {cards.map((card) => {
        const selected = activeMetric === card.key
        return <Button
          key={card.key}
          type="button"
          variant={selected ? 'soft' : 'secondary'}
          aria-pressed={selected}
          onClick={() => setActiveMetric(card.key)}
        >
          <span className={`inpatient-doctor-stat tone-${card.tone}`}>
            <span className="inpatient-doctor-stat__label">{card.label}</span>
            <strong className="inpatient-doctor-stat__value">{card.count}</strong>
            <small className="inpatient-doctor-stat__hint">{card.hint}</small>
          </span>
        </Button>
      })}
    </div>
    <Panel className="inpatient-station-panel" aria-label={`${activeTitle}明细`}>
      <PanelHead
        title={activeTitle}
        meta={`${activeMetric === 'PENDING_APPOINTMENTS' ? pendingAppointments.length : currentList.length} 条`}
        actions={activeMetric === 'PENDING_APPOINTMENTS' && (
          <Button size="sm" variant="secondary" busy={appointmentsQuery.isFetching && !appointmentsQuery.isPending}
            onClick={() => void appointmentsQuery.refetch()}>刷新</Button>
        )}
      />
      <PaneBody label={`${activeTitle}列表`}>
        {activeMetric === 'PENDING_APPOINTMENTS' ? (
          appointmentsQuery.isPending ? <LoadingState label="正在读取待入院预约…" />
            : pendingAppointments.length === 0 ? (
              <EmptyState icon="calendar" title="当前没有待入院预约" copy="门诊开立住院证后将同步列在此处。" />
            ) : (
              <TableShell scrollLabel="待入院预约明细">
                <DataTable aria-label="待入院预约明细">
                  <thead>
                    <tr>
                      <th scope="col">预约单号</th>
                      <th scope="col">患者</th>
                      <th scope="col">预入院科室 / 病区</th>
                      <th scope="col">预计入院日期</th>
                      <th scope="col">拟入院诊断</th>
                      <th scope="col">开单医师</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pendingAppointments.map((item) => (
                      <tr key={item.id}>
                        <td><Tag mono>{item.appointmentNo}</Tag></td>
                        <td><CellStack primary={item.residentName} secondary={`${genderLabel(item.gender)} · ${item.birthDate ? formatAge(item.birthDate) : '年龄未知'}`} /></td>
                        <td>{[item.admissionDepartmentName, item.wardName].filter(Boolean).join(' · ') || '—'}</td>
                        <td>{item.expectedAdmissionDate}</td>
                        <td>{item.diagnosisDisplay || '未填'}</td>
                        <td>{item.orderingPractitionerName || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              </TableShell>
            )
        ) : loading ? <LoadingState label="正在加载工作台数据…" /> : currentList.length === 0 ? (
          <EmptyState icon="clinical" title={`暂无「${activeTitle}」患者`} copy="可点击上方其他统计卡片查看对应队列。" />
        ) : (
          <TableShell scrollLabel={`${activeTitle}明细`}>
            <DataTable aria-label={`${activeTitle}明细`}>
              <thead>
                <tr>
                  <th scope="col">床号</th>
                  <th scope="col">患者</th>
                  <th scope="col">住院号</th>
                  <th scope="col">主诊断</th>
                  <th scope="col">主管医生</th>
                  <th scope="col">入院 / 天数</th>
                  <th scope="col">风险与财务提醒</th>
                  <th scope="col" className={tableCellClass('actions')}>操作</th>
                </tr>
              </thead>
              <tbody>
                {currentList.map((episode) => {
                  const summary = summariesByEpisode.get(episode.id)
                  const openTarget = activeMetric === 'DRAFT_ORDERS'
                    ? () => onOpenEpisode(episode.id, 'ORDERS', 'DRAFT')
                    : () => onOpenEpisode(episode.id, 'ORDERS')
                  return <tr key={episode.id} className="inpatient-pool-row" onClick={openTarget}>
                    <td><strong>{bedLabel(episode.bedNo)}</strong></td>
                    <td><CellStack primary={episode.residentName} secondary={demographics(episode)} /></td>
                    <td><Tag mono>{episode.episodeNo}</Tag></td>
                    <td>{summary?.primaryDiagnosisDisplay || '待登记'}</td>
                    <td>{episode.primaryPractitionerName || '未分配'}</td>
                    <td><CellStack primary={formatDate(episode.admittedAt)} secondary={`第${inpatientDay(episode.admittedAt)}天`} /></td>
                    <td>
                      <span className="inpatient-pool-badges">
                        <ConditionBadge episode={episode} />
                        {summary && summary.draftOrderCount > 0 && <StatusBadge tone="info">草稿 {summary.draftOrderCount}</StatusBadge>}
                        {summary?.arrears && <StatusBadge tone="danger">欠费 {formatAmount(summary.balanceAmount, 'CNY')}</StatusBadge>}
                        {!summary?.arrears && summary?.riskFlags.slice(0, 1).map((flag) => (
                          <StatusBadge key={flag} tone="warning">{flag}</StatusBadge>
                        ))}
                        {dictionaryText(episode.nursingLevelCodeText, episode.nursingLevelCode, '') && (
                          <StatusBadge tone="neutral">{dictionaryText(episode.nursingLevelCodeText, episode.nursingLevelCode)}</StatusBadge>
                        )}
                      </span>
                    </td>
                    <td className={tableCellClass('actions')}>
                      <Button size="sm" variant="text" onClick={(event) => { event.stopPropagation(); openTarget() }}>
                        {activeMetric === 'DRAFT_ORDERS' ? '去签署' : '进入诊疗'}
                      </Button>
                    </td>
                  </tr>
                })}
              </tbody>
            </DataTable>
          </TableShell>
        )}
      </PaneBody>
    </Panel>
  </div>
}
