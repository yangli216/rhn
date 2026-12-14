import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { components } from '../../../shared/api/generated'
import { MonitorResult, UsageResult } from './StatisticsResults'

type Schema = components['schemas']
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T00:00:00+08:00'))
})
afterEach(() => { cleanup(); vi.useRealTimers() })

const context = { scope: 'TENANT', from: '2026-11-01T00:00:00+08:00', to: '2026-12-01T00:00:00+08:00',
  collectionStartedAt: '2026-11-01T00:00:00+08:00', gapCount: 0, timezone: 'Asia/Shanghai', historyStatus: 'AVAILABLE', canViewTenant: true }

describe('模型统计结果', () => {
  it('keeps uncovered and reported-zero tokens distinct in the metrics and comparisons', () => {
    const totals = { calls: 3, inputSamples: 2, outputSamples: 0, totalSamples: 1, inputTokens: 0, outputTokens: null, totalTokens: 100 }
    const data: Schema['ModelUsageResponse'] = {
      context, granularity: 'DAY', summary: totals, unassigned: totals,
      trend: [{ bucket: '2026-11-03', totals }], byModel: [{ key: null, totals }], byFeature: [{ key: 'OUTPATIENT_TRIAGE', displayName: '预检分诊辅助', totals }],
    }
    const view = render(<UsageResult data={data} />)
    const strip = within(screen.getByRole('group', { name: '所选范围' }))
    expect(strip.getByText('覆盖 2 / 3 次')).toBeInTheDocument()
    expect(strip.getByText('0')).toBeInTheDocument()
    expect(strip.getByText('未上报')).toBeInTheDocument()
    expect(screen.getByRole('table', { name: '各模型用量' })).toHaveTextContent('未上报模型')
    expect(screen.getByRole('meter', { name: '预检分诊辅助总 Token' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: '其中未归属机构' })).toBeInTheDocument()
    view.rerender(<UsageResult data={{ ...data, context: { ...context, scope: 'ORGANIZATION' } }} />)
    expect(screen.queryByRole('group', { name: '其中未归属机构' })).toBeNull()
  })

  it('plots real minute spacing and jumps directly to the next populated hour in a month', () => {
    const totals = { requests: 2, completed: 2, success: 1, failed: 1, timeouts: 0, cancelled: 0, totalSamples: 1,
      firstVisibleSamples: 1, outputSpeedSamples: 1, totalTokens: 12, averageLatencyMs: 500, p95LatencyMs: 700,
      averageFirstVisibleMs: 100, averageOutputTokensPerSecond: 2 }
    const data: Schema['ModelMonitorResponse'] = { context, summary: totals,
      trend: ['2026-11-02 00:02', '2026-11-02 00:52', '2026-11-29 17:30'].map(minute => ({ minute, totals })) }
    render(<MonitorResult data={data} />)
    const chart = () => screen.getByRole('img', { name: /Token 吞吐/ })
    const markers = chart().querySelectorAll('circle')
    expect(markers).toHaveLength(2)
    expect(Number(markers[1].getAttribute('cx')) - Number(markers[0].getAttribute('cx'))).toBeGreaterThan(400)
    expect(screen.getByRole('img', { name: /请求频率/ }).querySelectorAll('circle')).toHaveLength(60)
    fireEvent.click(screen.getByRole('button', { name: '下一有调用时段' }))
    expect(chart().querySelectorAll('circle')).toHaveLength(1)
    expect(chart()).toHaveTextContent('17:30')
    fireEvent.click(screen.getByRole('button', { name: '上一有调用时段' }))
    expect(chart()).toHaveTextContent('00:52')
  })

  it('does not draw zero request counts for minutes before collection or with unresolved gaps', () => {
    const data: Schema['ModelMonitorResponse'] = {
      context: { ...context, collectionStartedAt: '2026-11-01T00:50:00+08:00' },
      trend: [], summary: undefined,
    }
    const view = render(<MonitorResult data={data} />)
    const requests = screen.getByRole('img', { name: /请求频率/ })
    expect(requests.querySelectorAll('circle')).toHaveLength(10)
    expect(requests).not.toHaveTextContent('00:05 ·')
    vi.setSystemTime(new Date('2026-11-01T00:52:20+08:00'))
    view.rerender(<MonitorResult data={{ ...data }} />)
    expect(screen.getByRole('img', { name: /请求频率/ }).querySelectorAll('circle')).toHaveLength(2)
    view.rerender(<MonitorResult data={{ ...data, context: { ...context, gapCount: 1 } }} />)
    expect(screen.queryByRole('img', { name: /请求频率/ })).toBeNull()
  })
})
