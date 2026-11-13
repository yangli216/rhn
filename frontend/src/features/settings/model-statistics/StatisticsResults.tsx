import { useMemo, useState } from 'react'
import type { components } from '../../../shared/api/generated'
import { businessWallTimeToIso, isoToBusinessWallTime } from '../../../shared/businessTime'
import { Button, CellStack, DataTable, MetricStrip, Panel, PanelHead, Select, tableCellClass } from '../../../shared/ui'
import { formatNumber } from '../../../shared/utils/precision'
import { StatisticsTrend } from './StatisticsTrend'
import './statistics-results.css'

type Schema = components['schemas']
type Context = Schema['ModelStatisticsContext']
type Usage = Schema['ModelUsageTotals']
type Group = Schema['ModelUsageGroup']
type Monitor = Schema['ModelMonitorTotals']
type Measure = number | null | undefined
const minuteMs = 60_000
const hourMs = 60 * minuteMs
const dayMs = 24 * hourMs

const numberText = (value: Measure) => value == null ? '未上报' : formatNumber(value, { maximumFractionDigits: 2 })
const coverage = (samples: Measure, calls: Measure) => `覆盖 ${numberText(samples)} / ${numberText(calls)} 次`
const wall = (time: number) => isoToBusinessWallTime(new Date(time)).replace('T', ' ')
const hourStart = (time: number) => Math.floor(time / hourMs) * hourMs

function reportedZero(context: Context | undefined, bucketStart: number, bucketEnd: number) {
  const start = Date.parse(context?.collectionStartedAt ?? '')
  return Number.isFinite(start) && bucketStart >= start && bucketEnd <= Date.now() && context?.gapCount === 0 ? 0 : null
}

const tokenFields = [
  ['输入', 'inputTokens', 'inputSamples'],
  ['输出', 'outputTokens', 'outputSamples'],
  ['总量', 'totalTokens', 'totalSamples'],
] as const

function UsageStrip({ title, totals }: { title: string; totals: Usage }) {
  return <MetricStrip label={title} items={[
    { label: '调用次数', value: numberText(totals.calls), note: title },
    ...tokenFields.map(([label, value, samples]) => ({
      label: `${label} Token`, value: numberText(totals[value]), note: coverage(totals[samples], totals.calls),
    })),
  ]} />
}

function UsageComparison({ title, dimension, groups }: { title: string; dimension: '模型' | '业务功能'; groups: Group[] }) {
  const sorted = [...groups].sort((a, b) => (b.totals?.totalTokens ?? -1) - (a.totals?.totalTokens ?? -1))
  const maximum = Math.max(1, sorted[0]?.totals?.totalTokens ?? 0)
  return <Panel>
    <PanelHead title={title} meta="横条按已上报总 Token 比较" />
    <DataTable aria-label={title}><thead><tr>
      <th>{dimension}</th><th className={tableCellClass('numeric')}>调用次数</th>{tokenFields.map(([label]) => <th key={label} className={tableCellClass('numeric')}>{`${label} Token`}</th>)}
    </tr></thead><tbody>{sorted.map(group => {
      const name = group.displayName ?? group.key ?? `未上报${dimension}`
      return <tr key={group.key ?? ''}><th scope="row">{name}</th>
        <td className={tableCellClass('numeric')}>{numberText(group.totals?.calls)}</td>
        {tokenFields.map(([, value, samples]) => <td key={value} className={tableCellClass('numeric')}>
          <CellStack primary={numberText(group.totals?.[value])} secondary={coverage(group.totals?.[samples], group.totals?.calls)} />
          {value === 'totalTokens' && group.totals?.totalTokens != null &&
            <meter className="model-results-meter" aria-label={`${name}总 Token`} value={group.totals.totalTokens} min={0} max={maximum} />}
        </td>)}
      </tr>
    })}</tbody></DataTable>
  </Panel>
}

function usageTimeBuckets(data: Schema['ModelUsageResponse']) {
  const hourly = data.granularity === 'HOUR'
  const read = new Map((data.trend ?? []).map(bucket => [bucket.bucket, bucket.totals]))
  const from = Date.parse(data.context?.from ?? ''), to = Date.parse(data.context?.to ?? '')
  if (!Number.isFinite(from) || !Number.isFinite(to)) return []
  const first = hourly ? hourStart(from) : Date.parse(businessWallTimeToIso(wall(from).slice(0, 10)))
  const step = hourly ? hourMs : dayMs
  const buckets = []
  for (let at = first; at < to; at += step) {
    const key = hourly ? wall(at) : wall(at).slice(0, 10)
    const totals = read.get(key)
    buckets.push({ label: key, totals, idle: totals ? null : reportedZero(data.context, Math.max(from, at), Math.min(at + step, to)) })
  }
  return buckets
}

export function UsageResult({ data }: { data: Schema['ModelUsageResponse'] }) {
  const buckets = useMemo(() => usageTimeBuckets(data), [data])
  const interval = data.granularity === 'HOUR' ? '小时' : '日'
  return <div className="model-results-stack">
    {data.summary && <UsageStrip title="所选范围" totals={data.summary} />}
    {data.context?.scope === 'TENANT' && data.unassigned && <UsageStrip title="其中未归属机构" totals={data.unassigned} />}
    <div className="model-results-pair">
      <StatisticsTrend title="调用次数趋势" series={[{ label: '请求', unit: '次' }]}
        points={buckets.map(b => ({ label: b.label, values: [b.totals?.calls ?? b.idle] }))}
        note={`按请求发起时间分${interval}统计，单位为次。`} />
      <StatisticsTrend title="Token 消耗趋势" series={tokenFields.map(([label]) => ({ label, unit: 'Token' }))}
        points={buckets.map(b => ({ label: b.label, values: tokenFields.map(([, key]) => b.totals?.[key] ?? null) }))}
        note={`按请求发起时间分${interval}汇总已上报的 Token，空白表示没有该指标的样本。`} />
    </div>
    <div className="model-results-pair">
      <UsageComparison title="各模型用量" dimension="模型" groups={data.byModel ?? []} />
      <UsageComparison title="各业务功能用量" dimension="业务功能" groups={data.byFeature ?? []} />
    </div>
  </div>
}

const resultFields = [['成功', 'success'], ['失败', 'failed'], ['超时', 'timeouts'], ['取消', 'cancelled']] as const

function MonitorStrip({ title, totals }: { title: string; totals: Monitor }) {
  return <div className="model-results-stack" role="group" aria-label={title}>
    <MetricStrip items={[
      { label: '请求数', value: numberText(totals.requests), note: title },
      { label: '已完成请求', value: numberText(totals.completed), note: resultFields.map(([label, key]) => `${label} ${numberText(totals[key])}`).join(' · ') },
      { label: '已上报总 Token', value: numberText(totals.totalTokens), note: coverage(totals.totalSamples, totals.completed) },
    ]} />
    <MetricStrip items={[
      { label: '平均可见首段（ms）', value: numberText(totals.averageFirstVisibleMs), note: coverage(totals.firstVisibleSamples, totals.completed) },
      { label: '平均有效输出（Token/秒）', value: numberText(totals.averageOutputTokensPerSecond), note: coverage(totals.outputSpeedSamples, totals.completed) },
      { label: '平均请求耗时（ms）', value: numberText(totals.averageLatencyMs), note: `${numberText(totals.completed)} 次已完成请求` },
      { label: 'P95 请求耗时（ms）', value: numberText(totals.p95LatencyMs), note: `${numberText(totals.completed)} 次已完成请求` },
    ]} />
  </div>
}

export function MonitorResult({ data }: { data: Schema['ModelMonitorResponse'] }) {
  const [chosen, setChosen] = useState<number | null>(null)
  const timeline = useMemo(() => {
    const minutes = new Map((data.trend ?? []).map(point => [point.minute, point.totals]))
    const active = new Set((data.trend ?? []).flatMap(point => point.minute ? [point.minute.slice(0, 13)] : []))
    const from = Date.parse(data.context?.from ?? ''), to = Date.parse(data.context?.to ?? '')
    const hours = []
    for (let at = hourStart(from); at < to; at += hourMs) {
      const label = wall(at)
      hours.push({ at, label, active: active.has(label.slice(0, 13)) })
    }
    return { minutes, hours, from, to }
  }, [data])
  const { minutes, hours, from, to } = timeline
  const selected = hours.find(h => h.at === chosen) ?? hours.find(h => h.active) ?? hours[0]
  const index = selected ? hours.indexOf(selected) : -1
  const nextActive = hours.find((h, i) => i > index && h.active)
  const previousActive = hours.slice(0, Math.max(0, index)).reverse().find(h => h.active)
  const points: { label: string; totals?: Monitor; idle: number | null }[] = []
  if (selected) {
    const first = Math.max(selected.at, Math.floor(from / minuteMs) * minuteMs)
    const end = Math.min(selected.at + hourMs, to)
    for (let at = first; at < end; at += minuteMs) {
      const key = wall(at)
      points.push({ label: key.slice(11), totals: minutes.get(key), idle: reportedZero(data.context, Math.max(at, from), Math.min(at + minuteMs, end)) })
    }
  }
  const seriesPoints = (keys: (keyof Monitor)[], idleCount = false) => points.map(point => ({
    label: point.label, values: keys.map(key => point.totals?.[key] ?? (idleCount && !point.totals ? point.idle : null)),
  }))
  return <div className="model-results-stack">
    {data.summary && <MonitorStrip title="所选范围" totals={data.summary} />}
    {data.context?.scope === 'TENANT' && data.unassigned && <MonitorStrip title="其中未归属机构" totals={data.unassigned} />}
    {selected && <div className="model-results-hour">
      <Select aria-label="监控图小时视窗" value={String(selected.at)} searchable
        options={hours.map(h => ({ value: String(h.at), label: `${h.label}${h.active ? ' · 有调用' : ''}` }))}
        onChange={value => setChosen(Number(value))} />
      <Button variant="secondary" disabled={index <= 0} onClick={() => setChosen(hours[index - 1].at)}>上一小时</Button>
      <Button variant="secondary" disabled={index === hours.length - 1} onClick={() => setChosen(hours[index + 1].at)}>下一小时</Button>
      <Button variant="secondary" disabled={!previousActive} onClick={() => previousActive && setChosen(previousActive.at)}>上一有调用时段</Button>
      <Button variant="secondary" disabled={!nextActive} onClick={() => nextActive && setChosen(nextActive.at)}>下一有调用时段</Button>
    </div>}
    <div className="model-results-pair">
      <StatisticsTrend title="请求频率" series={[{ label: '发起请求', unit: '次/分钟' }]} points={seriesPoints(['requests'], true)} note="按请求发起分钟计数，单位为次/分钟。" />
      <StatisticsTrend title="Token 吞吐" series={[{ label: '已上报总 Token', unit: 'Token/分钟' }]} points={seriesPoints(['totalTokens'])} note="按请求完成分钟汇总供应商上报的总 Token，单位为 Token/分钟。" />
      <StatisticsTrend title="首段响应时间" series={[{ label: '平均可见首段', unit: 'ms' }]} points={seriesPoints(['averageFirstVisibleMs'])} note="从发起至首个非空可见内容，排除仅有推理内容的片段。按完成分钟取平均，单位为毫秒。" />
      <StatisticsTrend title="有效输出速度" series={[{ label: '平均有效输出', unit: 'Token/秒' }]} points={seriesPoints(['averageOutputTokensPerSecond'])} note="单次输出 Token 除以整次请求耗时，再按完成分钟取平均，单位为 Token/秒。" />
      <StatisticsTrend title="调用耗时" series={[{ label: '平均', unit: 'ms' }, { label: 'P95', unit: 'ms' }]} points={seriesPoints(['averageLatencyMs', 'p95LatencyMs'])} note="按完成分钟统计整次请求耗时，单位为毫秒。" />
      <StatisticsTrend title="调用结果" series={resultFields.map(([label]) => ({ label, unit: '次/分钟' }))} points={seriesPoints(resultFields.map(([, key]) => key), true)} note="按完成分钟分别统计成功、失败、超时和取消，单位为次/分钟。" />
    </div>
  </div>
}
