import { Panel, PanelHead } from '../../../shared/ui'
import { formatNumber } from '../../../shared/utils/precision'

export type TrendPoint = { label: string; values: (number | null)[] }
type Series = { label: string; unit: string }

export function StatisticsTrend({ title, series, points, note }: {
  title: string; series: Series[]; points: TrendPoint[]; note: string
}) {
  const left = 54, right = 582, top = 12, bottom = 104
  const maximum = points.reduce((max, point) => Math.max(max, ...point.values.map(v => v ?? 0)), 1)
  const x = (index: number) => points.length === 1 ? (left + right) / 2 : left + index * (right - left) / Math.max(1, points.length - 1)
  const y = (value: number) => bottom - value / maximum * (bottom - top)
  const colors = ['var(--color-brand-primary)', 'var(--color-text-secondary)', 'var(--color-warning)', 'var(--color-danger)']
  const hasValue = points.some(point => point.values.some(value => value != null))
  return <Panel>
    <PanelHead title={title} meta={series.map((s, i) => <span className="model-stats-legend" key={s.label}>
      <svg width="20" height="8" aria-hidden="true"><path d="M0 4 H20" stroke={colors[i]} strokeWidth="2" strokeDasharray={i % 2 ? '6 3' : undefined} /></svg>
      {s.label}
    </span>)} />
    <div className="model-stats-chart">
      {hasValue ? <svg viewBox="0 0 600 130" role="img" aria-label={`${title}，${series[0].unit}`}>
        <title>{title}</title>
        <path d={`M${left},${top} V${bottom} H${right}`} fill="none" stroke="currentColor" opacity=".3" />
        <g fill="currentColor" fontSize="12">
          <text x={left - 4} y={top + 6} textAnchor="end">{formatNumber(maximum, { maximumFractionDigits: 1 })}</text>
          <text x={left - 4} y={bottom} textAnchor="end">0</text>
          <text x={left} y="124">{points[0].label}</text>
          {points.length > 1 && <text x={right} y="124" textAnchor="end">{points[points.length - 1].label}</text>}
        </g>
        {series.map((s, line) => {
          let connected = false
          const path = points.map((point, i) => {
            const value = point.values[line]
            if (value == null) { connected = false; return '' }
            const command = connected ? 'L' : 'M'
            connected = true
            return `${command}${x(i)} ${y(value)}`
          }).join(' ')
          return <g key={s.label} fill={colors[line]} stroke={colors[line]}>
            <path d={path} fill="none" strokeWidth="2" strokeDasharray={line % 2 ? '6 3' : undefined} />
            {points.map((point, i) => point.values[line] != null && <circle key={point.label} cx={x(i)} cy={y(point.values[line]!)} r="2">
              <title>{`${point.label} · ${s.label} ${formatNumber(point.values[line]!, { maximumFractionDigits: 2 })} ${s.unit}`}</title>
            </circle>)}
          </g>
        })}
      </svg> : <p>所示时段无可用样本</p>}
      <small>{note}</small>
    </div>
  </Panel>
}
