import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import ClinicalTempChart from './temp-chart/clinicalTempChart'
import { adaptRhnTemperatureChart, RHN_TEMP_CHART_BOTTOM_FIELDS } from './temp-chart/adaptTemperatureChart'
import type {
  InpatientChartEvent,
  InpatientChartEventInput,
  InpatientChartEventType,
  InpatientEpisode,
  InpatientTemperatureChart,
  InpatientTemperatureChartDaySummary,
  InpatientTemperatureSite,
  InpatientVitalObservation,
  InpatientVitalObservationInput,
} from '../../shared/api/inpatientApi'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { VITAL_HARD_LIMITS } from '../../shared/validation/businessValidation'
import { Alert, Button, DataTable, DatePicker, EmptyState, FormField, LoadingState, Panel, PanelHead, Select, StatusBadge, TableShell, Tabs, UnitNumberInput, tableCellClass } from '../../shared/ui'
import { PaneBody } from '../../shared/ui/templates/PageTemplates'
import { inpatientClinicalFactStatusPresentation } from '../../shared/presentation'
import './inpatient-temperature-chart.css'
import { formatDateTimeParts } from '../../shared/format'
import { addDaysToDateKey, dateKeyWeekday, businessWallTimeToIso, isoToBusinessWallTime } from '../../shared/businessTime'

const DAY_MS = 86_400_000
const CHART_DAYS = 7
const OBSERVATION_HOURS = [2, 6, 10, 14, 18, 22] as const
const PAPER_WIDTH = 794
const PAPER_HEIGHT = 1123
const MIN_ZOOM = 0.65
const MAX_ZOOM = 1.25
const ZOOM_STEP = 0.1
const TEMP_MIN = 35
const TEMP_MAX = 42
const PULSE_MIN = 40
const PULSE_MAX = 180
const SVG_WIDTH = 1212
const SVG_HEIGHT = 478
const PLOT_LEFT = 96
const PLOT_RIGHT = 1146
const PLOT_TOP = 102
const PLOT_BOTTOM = 298
const DAY_WIDTH = (PLOT_RIGHT - PLOT_LEFT) / CHART_DAYS

type DrawerTab = 'VITAL' | 'EVENT' | 'FACTS'

const temperatureSiteText: Record<InpatientTemperatureSite, string> = {
  AXILLARY: '腋温', ORAL: '口温', RECTAL: '肛温', EAR: '耳温', FOREHEAD: '额温',
}

const eventTypeText: Record<InpatientChartEventType, string> = {
  ADMISSION: '入院', BED_TRANSFER: '转床', WARD_TRANSFER: '转科', LEAVE: '请假离院', RETURN: '返院',
  SURGERY: '手术', DELIVERY: '分娩', DISCHARGE: '出院', DEATH: '死亡', OTHER: '其他',
}

const manualEventTypeText: Partial<Record<InpatientChartEventType, string>> = {
  LEAVE: '请假离院', RETURN: '返院', SURGERY: '手术', DELIVERY: '分娩', DEATH: '死亡', OTHER: '其他',
}

export function InpatientTemperatureChartPanel({ api, episode, organizationName, readOnly = false }: {
  api: RhnApi
  episode: InpatientEpisode
  organizationName?: string
  readOnly?: boolean
}) {
  const queryClient = useQueryClient()
  const latestWeekStart = useMemo(() => initialChartWeek(episode), [episode])
  const [weekStart, setWeekStart] = useState(() => initialChartWeek(episode))
  useEffect(() => setWeekStart(initialChartWeek(episode)), [episode.id, episode.admittedAt, episode.dischargedAt])

  const chartQuery = useQuery({
    queryKey: ['inpatient-temperature-chart', episode.id, weekStart],
    queryFn: () => api.inpatient.temperatureChart(episode.id, weekStart),
  })
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['inpatient-temperature-chart', episode.id] })
  }
  const vitalMutation = useMutation({
    mutationFn: (input: InpatientVitalObservationInput) => api.inpatient.recordVitalObservation(episode.id, input),
    onSuccess: refresh,
  })
  const eventMutation = useMutation({
    mutationFn: (input: InpatientChartEventInput) => api.inpatient.recordChartEvent(episode.id, input),
    onSuccess: refresh,
  })
  const chart = chartQuery.data
  const ended = episode.status !== 'ADMITTED'
  const isReadOnly = Boolean(readOnly) || ended || chart?.readOnly === true
  const chartInstanceRef = useRef<ClinicalTempChart | null>(null)

  const [drawerOpen, setDrawerOpen] = useState(() => !readOnly)
  const [drawerTab, setDrawerTab] = useState<DrawerTab>(() => (ended || readOnly ? 'FACTS' : 'VITAL'))
  useEffect(() => {
    setDrawerOpen(!readOnly)
    setDrawerTab(isReadOnly ? 'FACTS' : 'VITAL')
  }, [episode.id, isReadOnly, readOnly])

  const effectiveTab: DrawerTab = readOnly ? 'FACTS' : drawerTab
  const stageRef = useRef<HTMLDivElement>(null)
  const [fitScale, setFitScale] = useState(1)
  const [zoomMode, setZoomMode] = useState<'fit' | number>('fit')

  const hasChart = Boolean(chart)
  useEffect(() => {
    const node = stageRef.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const updateScale = () => setFitScale(computeFitScale(node.clientWidth))
    updateScale()
    const observer = new ResizeObserver(updateScale)
    observer.observe(node)
    return () => observer.disconnect()
  }, [drawerOpen, hasChart])

  const activeScale = zoomMode === 'fit' ? fitScale : zoomMode
  const admissionDateKey = localDateKey(episode.admittedAt)
  const weekNumber = Math.max(1, Math.floor(dayDistance(admissionDateKey, weekStart) / CHART_DAYS) + 1)
  const totalWeeks = Math.max(weekNumber, Math.floor(dayDistance(admissionDateKey, latestWeekStart) / CHART_DAYS) + 1)

  const weeklyFacts = useMemo(() => (chart ? buildWeeklyFacts(chart, weekStart) : { obsCount: 0, eventCount: 0, items: [] }), [chart, weekStart])
  const toggleDrawerTab = (next: DrawerTab) => {
    if (drawerOpen && effectiveTab === next) setDrawerOpen(false)
    else {
      setDrawerTab(next)
      setDrawerOpen(true)
    }
  }
  const adjustZoom = (delta: number) => {
    setZoomMode((current) => {
      const base = current === 'fit' ? fitScale : current
      const next = Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, base + delta)) * 100) / 100
      return next
    })
  }

  return <Panel embedded className="inpatient-temperature-panel" aria-label="体温单">
    <PanelHead title={`第 ${weekNumber} 周体温单`}
      meta={<>
        <span>{shortDate(weekStart)}—{shortDate(addDays(weekStart, 6))}</span>
        <span> · 体征 {weeklyFacts.obsCount} 条 · 事件 {weeklyFacts.eventCount} 条</span>
        {isReadOnly && <> · <StatusBadge tone="neutral">{ended ? '出院只读' : readOnly ? '只读阅览' : '已锁定'}</StatusBadge></>}
      </>}
      actions={<div className="inpatient-temperature-head__actions">
        <Button size="sm" variant="secondary" busy={chartQuery.isFetching && !chartQuery.isPending}
          onClick={() => void chartQuery.refetch()}>刷新</Button>
        {!isReadOnly && <>
          <Button size="sm" variant={drawerOpen && effectiveTab === 'VITAL' ? 'primary' : 'secondary'}
            aria-pressed={drawerOpen && effectiveTab === 'VITAL'}
            onClick={() => toggleDrawerTab('VITAL')}>体征录入</Button>
          <Button size="sm" variant={drawerOpen && effectiveTab === 'EVENT' ? 'primary' : 'secondary'}
            aria-pressed={drawerOpen && effectiveTab === 'EVENT'}
            onClick={() => toggleDrawerTab('EVENT')}>事件补录</Button>
        </>}
        <Button size="sm" variant={drawerOpen && effectiveTab === 'FACTS' ? 'primary' : 'secondary'}
          aria-pressed={drawerOpen && effectiveTab === 'FACTS'}
          onClick={() => toggleDrawerTab('FACTS')}>本周明细</Button>
        {chart && <Button size="sm" variant="secondary" onClick={() => chartInstanceRef.current?.print()}>打印体温单</Button>}
      </div>} />
    <PaneBody label="体温单内容">
      {(chartQuery.error || vitalMutation.error || eventMutation.error) &&
        <Alert>{errorMessage(chartQuery.error || vitalMutation.error || eventMutation.error)}</Alert>}
      {chartQuery.isPending ? <LoadingState label="正在加载体温单…" /> : chart ? (
        <>
          <div className="inpatient-temperature-stage">
            <div ref={stageRef} className="inpatient-temperature-canvas-stage" aria-label="体温单纸质画布">
              <div className="inpatient-temperature-scale-box"
                style={{ width: `${Math.round(PAPER_WIDTH * activeScale)}px`, height: `${Math.round(PAPER_HEIGHT * activeScale)}px` }}>
                <div className="inpatient-temperature-scale-inner" style={{ transform: `scale(${activeScale})` }}>
                  <ClinicalTempChartCanvas chart={chart} weekStart={weekStart} episode={episode}
                    organizationName={organizationName} instanceRef={chartInstanceRef} />
                </div>
              </div>
            </div>
            {drawerOpen && <aside className="inpatient-temperature-drawer" aria-label="体温单工作栏">
              <div className="inpatient-temperature-drawer__head">
                <Tabs<DrawerTab> value={effectiveTab} onChange={setDrawerTab} label="体温单工作栏切换" variant="segmented"
                  items={[
                    ...(!isReadOnly ? [
                      { value: 'VITAL' as const, label: '体征', panelId: 'temp-drawer-vital' },
                      { value: 'EVENT' as const, label: '事件', panelId: 'temp-drawer-event' },
                    ] : []),
                    { value: 'FACTS' as const, label: '明细', meta: String(weeklyFacts.items.length), panelId: 'temp-drawer-facts' },
                  ]} />
                <Button size="sm" variant="text" onClick={() => setDrawerOpen(false)}>收起</Button>
              </div>
              <div className="inpatient-temperature-drawer__body">
                {isReadOnly && <Alert tone="info" placement="inline">
                  {readOnly && !ended ? '医生只读阅览模式，历史体温与护理事实仅供查看。' : '该住院记录已结束或体温单已锁定，历史事实仅供查看。'}
                </Alert>}
                {!isReadOnly && (effectiveTab === 'VITAL' || effectiveTab === 'EVENT') && (
                  <TemperatureChartEntry
                    weekStart={weekStart}
                    activeTab={effectiveTab}
                    busy={vitalMutation.isPending || eventMutation.isPending}
                    onRecordVital={(input) => vitalMutation.mutateAsync(input)}
                    onRecordEvent={(input) => eventMutation.mutateAsync(input)}
                  />
                )}
                {effectiveTab === 'FACTS' && <TemperatureChartFactTable facts={weeklyFacts.items} />}
              </div>
            </aside>}
          </div>
          <footer className="inpatient-temperature-statusbar" aria-label="体温单视图与周次控制">
            <div className="inpatient-temperature-statusbar__left">
              <div className="inpatient-temperature-zoom-group">
                <Button size="sm" variant="text" aria-label="缩小体温单" onClick={() => adjustZoom(-ZOOM_STEP)}>－</Button>
                <Button size="sm" variant="text" aria-label="适应画布宽度" onClick={() => setZoomMode('fit')}>
                  {zoomMode === 'fit' ? `适应 ${Math.round(activeScale * 100)}%` : `${Math.round(activeScale * 100)}%`}
                </Button>
                <Button size="sm" variant="text" aria-label="放大体温单" onClick={() => adjustZoom(ZOOM_STEP)}>＋</Button>
              </div>
              <span className="inpatient-temperature-statusbar__legend" aria-label="体温单图例">
                <span><i className="is-temperature" />体温(蓝)</span>
                <span><i className="is-pulse" />脉搏 / 37℃线(红)</span>
              </span>
            </div>
            <div className="inpatient-temperature-statusbar__right">
              <Button size="sm" variant="secondary" onClick={() => setWeekStart(addDays(weekStart, -7))}>上一周</Button>
              <span className="inpatient-temperature-statusbar__week">第 {weekNumber} / {totalWeeks} 周</span>
              <Button size="sm" variant="secondary" onClick={() => setWeekStart(addDays(weekStart, 7))}>下一周</Button>
              {weekStart !== latestWeekStart && <Button size="sm" variant="text" onClick={() => setWeekStart(latestWeekStart)}>回到本周</Button>}
            </div>
          </footer>
        </>
      ) : !chartQuery.error && <EmptyState icon="calendar" tone="neutral" title="暂无体温单" copy="选择日期后新增首条生命体征记录。" />}
    </PaneBody>
  </Panel>
}

function ClinicalTempChartCanvas({ chart, weekStart, episode, organizationName, instanceRef }: {
  chart: InpatientTemperatureChart
  weekStart: string
  episode: InpatientEpisode
  organizationName?: string
  instanceRef: { current: ClinicalTempChart | null }
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const adapted = useMemo(() => adaptRhnTemperatureChart(chart, weekStart, episode, organizationName), [chart, episode, organizationName, weekStart])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const instance = new ClinicalTempChart(host, { showWeekControls: false })
    instanceRef.current = instance
    return () => {
      instanceRef.current = null
      instance.destroy()
    }
  }, [instanceRef])

  useEffect(() => {
    instanceRef.current?.update(adapted, RHN_TEMP_CHART_BOTTOM_FIELDS)
  }, [adapted, instanceRef])

  return <div ref={hostRef} className="inpatient-temperature-canvas" aria-label="临床标准体温单" />
}

function buildWeeklyFacts(chart: InpatientTemperatureChart, weekStart: string) {
  const validObs = (chart.observations ?? []).filter((v) => v.status !== 'VOIDED' && isWithinChart(v.observedAt, weekStart))
  const validEvents = (chart.events ?? []).filter((v) => v.status !== 'VOIDED' && isWithinChart(v.occurredAt, weekStart))
  const items = [
    ...validObs.map(observationFact),
    ...validEvents.map(eventFact),
  ].sort((left, right) => right.at.localeCompare(left.at))
  return { obsCount: validObs.length, eventCount: validEvents.length, items }
}

function computeFitScale(stageWidth: number) {
  if (stageWidth <= 0) return 1
  const available = Math.max(320, stageWidth - 32)
  return Math.min(1, Math.max(MIN_ZOOM, Math.round((available / PAPER_WIDTH) * 100) / 100))
}

function TemperatureChartFactTable({ facts }: { facts: Array<{ key: string; at: string; type: string; text: string; status: InpatientVitalObservation['status'] }> }) {
  if (facts.length === 0) {
    return <EmptyState icon="calendar" tone="neutral" title="本周暂无记录" copy="可在左侧查看三测单，或切换到体征/事件页签补录数据。" />
  }
  return <TableShell scrollLabel="本周体温单明细">
    <DataTable aria-label="本周体温单明细">
      <thead><tr><th>时间</th><th>类型</th><th>内容</th><th className={tableCellClass('status')}>状态</th></tr></thead>
      <tbody>{facts.map((fact) => {
        const status = inpatientClinicalFactStatusPresentation(fact.status)
        return <tr key={fact.key}><td>{formatDateTime(fact.at)}</td><td>{fact.type}</td><td>{fact.text}</td>
          <td className={tableCellClass('status')}><StatusBadge tone={status.tone}>{status.label}</StatusBadge></td></tr>
      })}</tbody>
    </DataTable>
  </TableShell>
}

export function TemperatureChartView({ chart, weekStart }: { chart: InpatientTemperatureChart; weekStart: string }) {
  const days = useMemo(() => Array.from({ length: CHART_DAYS }, (_, index) => addDays(weekStart, index)), [weekStart])
  const observations = useMemo(() => (chart.observations ?? [])
    .filter((value) => value.status !== 'VOIDED' && isWithinChart(value.observedAt, weekStart))
    .sort((left, right) => left.observedAt.localeCompare(right.observedAt)), [chart.observations, weekStart])
  const events = useMemo(() => (chart.events ?? [])
    .filter((value) => value.status !== 'VOIDED' && isWithinChart(value.occurredAt, weekStart))
    .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt)), [chart.events, weekStart])
  const summaries = useMemo(() => mergeDailySummaries(days, chart.dailySummaries ?? [], observations),
    [days, chart.dailySummaries, observations])
  const temperaturePoints = observations.filter((value) => value.temperatureCelsius !== undefined)
  const pulsePoints = observations.filter((value) => value.pulseRate !== undefined)

  return <div className="inpatient-temperature-chart">
    <div className="inpatient-temperature-legend" aria-label="体温单图例">
      <span><i className="is-temperature" />体温</span><span><i className="is-pulse" />脉搏</span>
      <span><i className="is-cooling" />物理降温后</span><span>× 腋温　● 口温　○ 肛温　△ 耳/额温</span>
    </div>
    <div className="inpatient-temperature-svg-wrap" tabIndex={0}
      aria-label="体温单图表，可横向滚动查看完整七日数据">
      <svg viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`} role="img"
        aria-label={`${shortDate(weekStart)}至${shortDate(addDays(weekStart, 6))}体温单，含体温、脉搏、呼吸和每日生命体征`}>
        <rect className="temperature-chart-surface" x="0" y="0" width={SVG_WIDTH} height={SVG_HEIGHT} />
        <text className="temperature-chart-axis-title" x="8" y="94">体温℃</text>
        <text className="temperature-chart-axis-title" x={PLOT_RIGHT + 8} y="94">脉搏</text>
        {days.map((date, dayIndex) => <g key={date}>
          <rect className={dayIndex % 2 ? 'temperature-chart-day-alt' : 'temperature-chart-day'}
            x={PLOT_LEFT + dayIndex * DAY_WIDTH} y="0" width={DAY_WIDTH} height={SVG_HEIGHT} />
          <text className="temperature-chart-date" x={PLOT_LEFT + dayIndex * DAY_WIDTH + DAY_WIDTH / 2} y="18"
            textAnchor="middle">{date.slice(5)} {weekday(date)}</text>
          {OBSERVATION_HOURS.map((hour) => {
            const x = PLOT_LEFT + dayIndex * DAY_WIDTH + hour / 24 * DAY_WIDTH
            return <g key={hour}><line className="temperature-chart-grid-minor" x1={x} y1="26" x2={x} y2="454" />
              <text className="temperature-chart-slot" x={x} y="36" textAnchor="middle">{String(hour).padStart(2, '0')}</text></g>
          })}
          <line className="temperature-chart-grid-major" x1={PLOT_LEFT + dayIndex * DAY_WIDTH} y1="0"
            x2={PLOT_LEFT + dayIndex * DAY_WIDTH} y2="454" />
        </g>)}
        <line className="temperature-chart-grid-major" x1={PLOT_RIGHT} y1="0" x2={PLOT_RIGHT} y2="454" />
        {Array.from({ length: TEMP_MAX - TEMP_MIN + 1 }, (_, index) => TEMP_MAX - index).map((temperature) => {
          const y = temperatureY(temperature)
          const pulse = PULSE_MAX - (TEMP_MAX - temperature) * 20
          return <g key={temperature}><line className="temperature-chart-grid-horizontal" x1={PLOT_LEFT} y1={y} x2={PLOT_RIGHT} y2={y} />
            <text className="temperature-chart-axis" x={PLOT_LEFT - 8} y={y + 4} textAnchor="end">{temperature}</text>
            <text className="temperature-chart-axis is-pulse" x={PLOT_RIGHT + 8} y={y + 4}>{pulse}</text></g>
        })}
        <line className="temperature-chart-separator" x1="0" y1="315" x2={SVG_WIDTH} y2="315" />
        {summaryRows.map((row, index) => <g key={row.key}>
          <line className="temperature-chart-grid-horizontal" x1="0" y1={339 + index * 28} x2={SVG_WIDTH} y2={339 + index * 28} />
          <text className="temperature-chart-row-label" x={PLOT_LEFT - 8} y={332 + index * 28} textAnchor="end">{row.label}</text>
          {days.map((date, dayIndex) => <text key={date} className="temperature-chart-summary"
            x={PLOT_LEFT + dayIndex * DAY_WIDTH + DAY_WIDTH / 2} y={332 + index * 28} textAnchor="middle">
            {row.value(summaries.get(date))}</text>)}
        </g>)}
        {events.map((value, index) => <ChartEventMarker key={value.id} value={value} weekStart={weekStart} index={index} />)}
        <ChartPath points={temperaturePoints} weekStart={weekStart} kind="temperature" />
        <ChartPath points={pulsePoints} weekStart={weekStart} kind="pulse" />
        {observations.map((value) => <ObservationMarks key={value.id} value={value} weekStart={weekStart} />)}
      </svg>
    </div>
    <details className="inpatient-temperature-facts"><summary>查看本周记录明细（{observations.length + events.length} 条）</summary>
      {observations.length + events.length === 0 ? <p>本周暂无生命体征或事件记录。</p> : <TableShell scrollLabel="本周体温单明细">
        <DataTable><caption className="visually-hidden">本周体温单事实明细</caption>
          <thead><tr><th>时间</th><th>类别</th><th>记录</th><th className={tableCellClass('status')}>状态</th></tr></thead><tbody>
            {[...observations.map(observationFact), ...events.map(eventFact)].sort((a, b) => a.at.localeCompare(b.at)).map((fact) => {
              const status = inpatientClinicalFactStatusPresentation(fact.status)
              return <tr key={fact.key}><td>{formatDateTime(fact.at)}</td><td>{fact.type}</td><td>{fact.text}</td>
                <td className={tableCellClass('status')}><StatusBadge tone={status.tone}>{status.label}</StatusBadge></td></tr>
            })}</tbody></DataTable></TableShell>}
    </details>
  </div>
}

function ChartPath({ points, weekStart, kind }: {
  points: InpatientVitalObservation[]
  weekStart: string
  kind: 'temperature' | 'pulse'
}) {
  const segments: Array<Array<{ x: number; y: number }>> = []
  let current: Array<{ x: number; y: number }> = []
  for (const observation of points) {
    const value = kind === 'temperature' ? observation.temperatureCelsius! : observation.pulseRate!
    const inRange = kind === 'temperature'
      ? isWithinRange(value, TEMP_MIN, TEMP_MAX)
      : isWithinRange(value, PULSE_MIN, PULSE_MAX)
    if (!inRange) {
      if (current.length > 1) segments.push(current)
      current = []
      continue
    }
    current.push({
      x: factX(observation.observedAt, weekStart),
      y: kind === 'temperature' ? temperatureY(value) : pulseY(value),
    })
  }
  if (current.length > 1) segments.push(current)
  return <>{segments.map((coordinates, index) => <polyline key={index}
    className={`temperature-chart-line is-${kind}`} fill="none"
    points={coordinates.map(({ x, y }) => `${x},${y}`).join(' ')} />)}</>
}

function ObservationMarks({ value, weekStart }: { value: InpatientVitalObservation; weekStart: string }) {
  const x = factX(value.observedAt, weekStart)
  const title = observationFact(value).text
  return <g><title>{formatDateTime(value.observedAt)}　{title}</title>
    {value.temperatureCelsius != null && (isWithinRange(value.temperatureCelsius, TEMP_MIN, TEMP_MAX)
      ? <TemperatureMark x={x} y={temperatureY(value.temperatureCelsius)} site={value.temperatureSite} />
      : <OutOfRangeMark x={x} value={value.temperatureCelsius} max={TEMP_MAX}
        kind="temperature" unit="℃" />)}
    {value.pulseRate != null && (isWithinRange(value.pulseRate, PULSE_MIN, PULSE_MAX)
      ? <circle className="temperature-chart-mark is-pulse" cx={x} cy={pulseY(value.pulseRate)} r="3.6" />
      : <OutOfRangeMark x={x} value={value.pulseRate} max={PULSE_MAX}
        kind="pulse" unit="次/分" />)}
    {value.coolingTemperatureCelsius != null && <g>
      <line className="temperature-chart-cooling-link" x1={x} y1={temperatureY(value.temperatureCelsius ?? value.coolingTemperatureCelsius)}
        x2={value.coolingObservedAt ? factX(value.coolingObservedAt, weekStart) : x + 6}
        y2={temperatureY(value.coolingTemperatureCelsius)} />
      {isWithinRange(value.coolingTemperatureCelsius, TEMP_MIN, TEMP_MAX)
        ? <circle className="temperature-chart-mark is-cooling" cx={value.coolingObservedAt ? factX(value.coolingObservedAt, weekStart) : x + 6}
          cy={temperatureY(value.coolingTemperatureCelsius)} r="4" />
        : <OutOfRangeMark x={value.coolingObservedAt ? factX(value.coolingObservedAt, weekStart) : x + 6}
          value={value.coolingTemperatureCelsius} max={TEMP_MAX} kind="cooling" unit="℃" />}
    </g>}
  </g>
}

function OutOfRangeMark({ x, value, max, kind, unit }: {
  x: number
  value: number
  max: number
  kind: 'temperature' | 'pulse' | 'cooling'
  unit: string
}) {
  const high = value > max
  const y = high ? PLOT_TOP : PLOT_BOTTOM
  const direction = high ? '↑' : '↓'
  return <g className={`temperature-chart-outlier is-${kind}`} data-out-of-range={high ? 'high' : 'low'}>
    <title>{value}{unit}，超出图表{high ? '上限' : '下限'}</title>
    <path d={high ? `M ${x} ${y} l -4 7 h 8 Z` : `M ${x} ${y} l -4 -7 h 8 Z`} />
    <text x={x} y={high ? y + 17 : y - 9} textAnchor="middle">{value}{direction}</text>
  </g>
}

function TemperatureMark({ x, y, site }: { x: number; y: number; site?: InpatientTemperatureSite }) {
  if (site === 'AXILLARY') return <g className="temperature-chart-mark is-temperature"><line x1={x - 3.5} y1={y - 3.5} x2={x + 3.5} y2={y + 3.5} />
    <line x1={x + 3.5} y1={y - 3.5} x2={x - 3.5} y2={y + 3.5} /></g>
  if (site === 'RECTAL') return <circle className="temperature-chart-mark is-temperature is-hollow" cx={x} cy={y} r="4" />
  if (site === 'EAR' || site === 'FOREHEAD') return <path className="temperature-chart-mark is-temperature is-hollow"
    d={`M ${x} ${y - 4.5} L ${x + 4.5} ${y + 3.5} L ${x - 4.5} ${y + 3.5} Z`} />
  return <circle className="temperature-chart-mark is-temperature" cx={x} cy={y} r="3.6" />
}

function ChartEventMarker({ value, weekStart, index }: {
  value: InpatientChartEvent
  weekStart: string
  index: number
}) {
  const x = factX(value.occurredAt, weekStart)
  const label = value.displayText || eventTypeText[value.eventType]
  return <g><title>{formatDateTime(value.occurredAt)}　{label}</title>
    <path className="temperature-chart-event-mark" d={`M ${x} 91 l -4 -7 h 8 Z`} />
    <text className="temperature-chart-event-text" x={x + 2 + index % 2 * 5} y="80"
      transform={`rotate(-58 ${x + 2 + index % 2 * 5} 80)`}>{label}</text></g>
}

const hourOptions = OBSERVATION_HOURS.map((hour) => ({ value: String(hour), label: `${String(hour).padStart(2, '0')}:00` }))

export function TemperatureChartEntry({ weekStart, busy, activeTab = 'ALL', onRecordVital, onRecordEvent }: {
  weekStart: string
  busy?: boolean
  activeTab?: 'VITAL' | 'EVENT' | 'ALL'
  onRecordVital: (input: InpatientVitalObservationInput) => void | Promise<unknown>
  onRecordEvent: (input: InpatientChartEventInput) => void | Promise<unknown>
}) {
  const [entryError, setEntryError] = useState('')
  return <div className="inpatient-temperature-entry" aria-label="新增体温单记录">
    {entryError && <Alert>{entryError}</Alert>}
    {activeTab !== 'EVENT' && <VitalEntryForm key={`vital-${weekStart}`} weekStart={weekStart} busy={busy}
      onError={setEntryError} onRecord={onRecordVital} />}
    {activeTab !== 'VITAL' && <EventEntryForm key={`event-${weekStart}`} weekStart={weekStart} busy={busy}
      onError={setEntryError} onRecord={onRecordEvent} />}
  </div>
}

type VitalDraft = {
  date: string; hour: string; temperature: string; site: string; pulse: string; respiration: string; cooling: string
  systolic: string; diastolic: string; oxygen: string; weight: string; intake: string; output: string
}

function VitalEntryForm({ weekStart, busy, onError, onRecord }: {
  weekStart: string
  busy?: boolean
  onError: (message: string) => void
  onRecord: (input: InpatientVitalObservationInput) => void | Promise<unknown>
}) {
  const [draft, setDraft] = useState<VitalDraft>({
    date: weekStart, hour: '10', temperature: '', site: 'AXILLARY', pulse: '', respiration: '', cooling: '',
    systolic: '', diastolic: '', oxygen: '', weight: '', intake: '', output: '',
  })
  const set = (field: keyof VitalDraft) => (value: string) => setDraft((current) => ({ ...current, [field]: value }))
  const number = (field: keyof VitalDraft) => {
    const raw = draft[field].trim()
    return raw === '' ? undefined : Number(raw)
  }
  const unitField = (field: keyof VitalDraft, label: string, unit: string, limits: { minimum: number; maximum: number }, step?: string) =>
    <FormField label={label}><UnitNumberInput aria-label={`${label} ${unit}`} unit={unit} unitReadOnly
      min={limits.minimum} max={limits.maximum} step={step} placeholder="" value={draft[field]} onValueChange={set(field)} /></FormField>
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const temperature = number('temperature')
    const input: InpatientVitalObservationInput = {
      observedAt: observedAtIso(draft.date, draft.hour),
      temperatureCelsius: temperature,
      temperatureSite: temperature === undefined ? undefined : draft.site as InpatientTemperatureSite,
      coolingTemperatureCelsius: number('cooling'),
      pulseRate: number('pulse'),
      respiratoryRate: number('respiration'),
      systolicBloodPressure: number('systolic'),
      diastolicBloodPressure: number('diastolic'),
      oxygenSaturation: number('oxygen'),
      bodyWeightKg: number('weight'),
      intakeVolumeMl: number('intake'),
      outputVolumeMl: number('output'),
      commandCode: `VITAL-${crypto.randomUUID()}`,
    }
    if (!hasClinicalValue(input)) {
      onError('请至少填写一项生命体征或出入量。')
      return
    }
    if ((input.systolicBloodPressure === undefined) !== (input.diastolicBloodPressure === undefined)) {
      onError('血压需要同时填写收缩压和舒张压。')
      return
    }
    if (input.systolicBloodPressure !== undefined && input.diastolicBloodPressure !== undefined
        && input.systolicBloodPressure <= input.diastolicBloodPressure) {
      onError('收缩压必须大于舒张压。')
      return
    }
    onError('')
    try {
      await onRecord(input)
      setDraft((current) => ({
        ...current, temperature: '', pulse: '', respiration: '', cooling: '',
        systolic: '', diastolic: '', oxygen: '', weight: '', intake: '', output: '',
      }))
    } catch (error) {
      onError(errorMessage(error))
    }
  }
  return <form className="inpatient-vital-form" onSubmit={(event) => void submit(event)}>
    <div className="inpatient-temperature-group">
      <div className="inpatient-temperature-group__title">测量时间</div>
      <div className="inpatient-temperature-grid">
        <FormField label="日期"><DatePicker aria-label="日期" clearable={false} min={weekStart} max={addDays(weekStart, 6)}
          value={draft.date} onChange={set('date')} /></FormField>
        <FormField label="时点"><Select aria-label="时点" value={draft.hour} options={hourOptions} clearable={false}
          searchable={false} onChange={set('hour')} /></FormField>
      </div>
    </div>
    <div className="inpatient-temperature-group">
      <div className="inpatient-temperature-group__title">生命体征</div>
      <div className="inpatient-temperature-grid">
        {unitField('temperature', '体温', '℃', VITAL_HARD_LIMITS.temperature, '0.1')}
        <FormField label="测温方式"><Select aria-label="测温方式" value={draft.site} clearable={false} searchable={false}
          options={Object.entries(temperatureSiteText).map(([value, label]) => ({ value, label }))} onChange={set('site')} /></FormField>
        {unitField('pulse', '脉搏', '次/分', VITAL_HARD_LIMITS.pulse)}
        {unitField('respiration', '呼吸', '次/分', VITAL_HARD_LIMITS.respiratoryRate)}
        {unitField('cooling', '降温后', '℃', VITAL_HARD_LIMITS.temperature, '0.1')}
        {unitField('oxygen', 'SpO₂', '%', VITAL_HARD_LIMITS.oxygenSaturation)}
      </div>
    </div>
    <div className="inpatient-temperature-group">
      <div className="inpatient-temperature-group__title">血压与每日指标</div>
      <div className="inpatient-temperature-grid">
        <FormField label="收缩压"><UnitNumberInput aria-label="收缩压" unit="mmHg" unitReadOnly placeholder="" value={draft.systolic} onValueChange={set('systolic')}
          min={VITAL_HARD_LIMITS.systolicPressure.minimum} max={VITAL_HARD_LIMITS.systolicPressure.maximum} /></FormField>
        <FormField label="舒张压"><UnitNumberInput aria-label="舒张压" unit="mmHg" unitReadOnly placeholder="" value={draft.diastolic} onValueChange={set('diastolic')}
          min={VITAL_HARD_LIMITS.diastolicPressure.minimum} max={VITAL_HARD_LIMITS.diastolicPressure.maximum} /></FormField>
        {unitField('weight', '体重', 'kg', VITAL_HARD_LIMITS.weight, '0.1')}
        {unitField('intake', '入量', 'ml', VITAL_HARD_LIMITS.volume)}
        {unitField('output', '出量', 'ml', VITAL_HARD_LIMITS.volume)}
      </div>
    </div>
    <div className="inpatient-temperature-drawer__footer">
      <span className="inpatient-temperature-drawer__hint">已签记录不可覆盖</span>
      <Button type="submit" busy={busy}>保存体征</Button>
    </div>
  </form>
}

function EventEntryForm({ weekStart, busy, onError, onRecord }: {
  weekStart: string
  busy?: boolean
  onError: (message: string) => void
  onRecord: (input: InpatientChartEventInput) => void | Promise<unknown>
}) {
  const [date, setDate] = useState(weekStart)
  const [hour, setHour] = useState('10')
  const [eventType, setEventType] = useState('OTHER')
  const [displayText, setDisplayText] = useState('')
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const text = displayText.trim()
    if (!text) return
    onError('')
    try {
      await onRecord({
        occurredAt: observedAtIso(date, hour),
        eventType: eventType as InpatientChartEventType,
        displayText: text,
        commandCode: `CHART-EVENT-${crypto.randomUUID()}`,
      })
      setDisplayText('')
    } catch (error) {
      onError(errorMessage(error))
    }
  }
  return <form className="inpatient-chart-event-form" onSubmit={(event) => void submit(event)}>
    <div className="inpatient-temperature-group">
      <div className="inpatient-temperature-group__title">事件补录</div>
      <div className="inpatient-temperature-grid">
        <FormField label="事件日期"><DatePicker aria-label="事件日期" clearable={false} min={weekStart} max={addDays(weekStart, 6)}
          value={date} onChange={setDate} /></FormField>
        <FormField label="时点"><Select aria-label="事件时点" value={hour} options={hourOptions} clearable={false}
          searchable={false} onChange={setHour} /></FormField>
        <FormField label="事件" className="is-span-2"><Select aria-label="事件" value={eventType} clearable={false} searchable={false}
          options={Object.entries(manualEventTypeText).map(([value, label]) => ({ value, label }))} onChange={setEventType} /></FormField>
        <FormField label="显示内容" className="is-span-2"><input maxLength={30} placeholder="如：转入、手术、出院" required
          value={displayText} onChange={(event) => setDisplayText(event.target.value)} /></FormField>
      </div>
    </div>
    <div className="inpatient-temperature-drawer__footer">
      <span className="inpatient-temperature-drawer__hint">将垂直标注在对应时点</span>
      <Button type="submit" busy={busy}>记录事件</Button>
    </div>
  </form>
}

const summaryRows: Array<{
  key: string
  label: string
  value: (summary?: ChartDaySummary) => string
}> = [
  { key: 'respiration', label: '呼吸(次/分)', value: (summary) => valueText(summary?.respiratoryRate) },
  { key: 'bloodPressure', label: '血压(mmHg)', value: (summary) => summary?.bloodPressure ?? '—' },
  { key: 'oxygen', label: 'SpO₂(%)', value: (summary) => valueText(summary?.oxygenSaturation) },
  { key: 'weight', label: '体重(kg)', value: (summary) => valueText(summary?.bodyWeightKg) },
  { key: 'intake', label: '入量(ml)', value: (summary) => valueText(summary?.intakeVolumeMl) },
  { key: 'output', label: '出量(ml)', value: (summary) => valueText(summary?.outputVolumeMl) },
]

type ChartDaySummary = InpatientTemperatureChartDaySummary & { respiratoryRate?: number }

function mergeDailySummaries(days: string[], supplied: InpatientTemperatureChartDaySummary[], observations: InpatientVitalObservation[]) {
  const result = new Map<string, ChartDaySummary>()
  for (const day of days) result.set(day, { date: day })
  for (const summary of supplied) if (result.has(summary.date)) result.set(summary.date, { ...summary })
  for (const observation of observations) {
    const date = localDateKey(observation.observedAt)
    const current = result.get(date)
    if (!current) continue
    if (observation.respiratoryRate !== undefined) current.respiratoryRate = observation.respiratoryRate
    if (observation.systolicBloodPressure !== undefined && observation.diastolicBloodPressure !== undefined) {
      current.bloodPressure = `${observation.systolicBloodPressure}/${observation.diastolicBloodPressure}`
    }
    if (observation.oxygenSaturation !== undefined) current.oxygenSaturation = observation.oxygenSaturation
    if (observation.bodyWeightKg !== undefined) current.bodyWeightKg = observation.bodyWeightKg
    if (observation.intakeVolumeMl !== undefined) current.intakeVolumeMl = observation.intakeVolumeMl
    if (observation.outputVolumeMl !== undefined) current.outputVolumeMl = observation.outputVolumeMl
  }
  return result
}

function observationFact(value: InpatientVitalObservation) {
  const parts: string[] = []
  if (value.temperatureCelsius != null) parts.push(`${temperatureSiteText[value.temperatureSite ?? 'AXILLARY']} ${value.temperatureCelsius}℃`)
  if (value.coolingTemperatureCelsius != null) parts.push(`降温后 ${value.coolingTemperatureCelsius}℃`)
  if (value.pulseRate != null) parts.push(`脉搏 ${value.pulseRate}`)
  if (value.respiratoryRate != null) parts.push(`呼吸 ${value.respiratoryRate}`)
  if (value.systolicBloodPressure != null && value.diastolicBloodPressure != null) parts.push(`血压 ${value.systolicBloodPressure}/${value.diastolicBloodPressure}`)
  if (value.oxygenSaturation != null) parts.push(`SpO₂ ${value.oxygenSaturation}%`)
  if (value.bodyWeightKg != null) parts.push(`体重 ${value.bodyWeightKg}kg`)
  if (value.intakeVolumeMl != null) parts.push(`入量 ${value.intakeVolumeMl}ml`)
  if (value.outputVolumeMl != null) parts.push(`出量 ${value.outputVolumeMl}ml`)
  return { key: `observation-${value.id}`, at: value.observedAt, type: '生命体征', text: parts.join('；'), status: value.status }
}

function eventFact(value: InpatientChartEvent) {
  return { key: `event-${value.id}`, at: value.occurredAt, type: eventTypeText[value.eventType], text: value.displayText, status: value.status }
}

function temperatureY(value: number) {
  const plotted = Math.min(TEMP_MAX, Math.max(TEMP_MIN, value))
  return PLOT_BOTTOM - (plotted - TEMP_MIN) / (TEMP_MAX - TEMP_MIN) * (PLOT_BOTTOM - PLOT_TOP)
}

function pulseY(value: number) {
  const plotted = Math.min(PULSE_MAX, Math.max(PULSE_MIN, value))
  return PLOT_BOTTOM - (plotted - PULSE_MIN) / (PULSE_MAX - PULSE_MIN) * (PLOT_BOTTOM - PLOT_TOP)
}

function isWithinRange(value: number, min: number, max: number) {
  return value >= min && value <= max
}

function factX(value: string, weekStart: string) {
  const wall = isoToBusinessWallTime(value)
  const day = dayDistance(weekStart, localDateKey(value))
  const hour = Number(wall.slice(11, 13)) + Number(wall.slice(14, 16)) / 60
  return PLOT_LEFT + day * DAY_WIDTH + hour / 24 * DAY_WIDTH
}

function initialChartWeek(episode: InpatientEpisode) {
  const admission = localDateKey(episode.admittedAt)
  const end = episode.dischargedAt ? localDateKey(episode.dischargedAt) : localDateKey(new Date().toISOString())
  const elapsed = Math.max(0, dayDistance(admission, end))
  return addDays(admission, Math.floor(elapsed / CHART_DAYS) * CHART_DAYS)
}

function isWithinChart(value: string, weekStart: string) {
  const distance = dayDistance(weekStart, localDateKey(value))
  return distance >= 0 && distance < CHART_DAYS
}

function localDateKey(value: string) {
  return isoToBusinessWallTime(value).slice(0, 10)
}

function addDays(value: string, count: number) {
  return addDaysToDateKey(value, count)
}

function dayDistance(from: string, to: string) {
  const [fromYear, fromMonth, fromDay] = from.split('-').map(Number)
  const [toYear, toMonth, toDay] = to.split('-').map(Number)
  return Math.round((Date.UTC(toYear, toMonth - 1, toDay) - Date.UTC(fromYear, fromMonth - 1, fromDay)) / DAY_MS)
}

function observedAtIso(date: string, hour: string) {
  return businessWallTimeToIso(`${date}T${hour.padStart(2, '0')}:00:00`)
}

function hasClinicalValue(input: InpatientVitalObservationInput) {
  return Object.entries(input).some(([key, value]) => !['observedAt', 'commandCode', 'temperatureSite', 'coolingObservedAt'].includes(key) && value !== undefined)
}

function valueText(value?: number) {
  return value === undefined ? '—' : String(value)
}

function shortDate(value: string) {
  return `${Number(value.slice(5, 7))}月${Number(value.slice(8, 10))}日`
}

function weekday(value: string) {
  return ['日', '一', '二', '三', '四', '五', '六'][dateKeyWeekday(value)]
}

function formatDateTime(value: string) {
  return formatDateTimeParts(new Date(value), { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}

export default InpatientTemperatureChartPanel
