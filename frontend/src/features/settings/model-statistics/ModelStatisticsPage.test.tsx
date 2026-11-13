import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { RhnApi } from '../../../shared/rhnApi'
import ModelStatisticsPage from './ModelStatisticsPage'

const context = {
  from: '2026-11-13T00:00:00Z', to: '2026-11-13T01:00:00Z', timezone: 'Asia/Shanghai',
  scope: 'ORGANIZATION', organizationId: '11', canViewTenant: false,
  collectionStartedAt: '2026-11-12T00:00:00Z', historyStatus: 'AVAILABLE', gapCount: 0,
}
const zero = { calls: 0, inputTokens: null, outputTokens: null, totalTokens: null, inputSamples: 0, outputSamples: 0, totalSamples: 0 }
function usage(model: string) {
  const totals = { ...zero, calls: 2, inputTokens: 12, inputSamples: 1, outputSamples: 0, totalSamples: 0 }
  return { context, granularity: 'HOUR', summary: totals, trend: [{ bucket: '2026-11-13 08:00', totals }],
    byModel: [{ key: model, totals }], byFeature: [{ key: 'SPEECH_TRANSCRIPTION', totals }] }
}
const monitor = { context, summary: {
  requests: 0, completed: 0, success: 0, failed: 0, timeouts: 0, cancelled: 0,
  totalSamples: 0, firstVisibleSamples: 0, outputSpeedSamples: 0, totalTokens: null, averageLatencyMs: null,
  p95LatencyMs: null, averageFirstVisibleMs: null, averageOutputTokensPerSecond: null,
}, trend: [] }

function calls() {
  const clinicalAi = { modelUsage: vi.fn(), modelMonitor: vi.fn() }
  return { clinicalAi, api: { clinicalAi } as unknown as RhnApi }
}

function mount(api: RhnApi, module: 'usage' | 'monitor', identity = 'tenant/userA/orgA') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = (contextKey: string) => <QueryClientProvider client={client}>
    <ModelStatisticsPage api={api} module={module} contextKey={contextKey} organizationName={contextKey.split('/')[2]} />
  </QueryClientProvider>
  const view = render(page(identity))
  return (nextIdentity: string) => view.rerender(page(nextIdentity))
}

describe('大模型统计查询', () => {
  it('加载时不显示指标或无调用提示，失败后重试同一条件并显示新数据', async () => {
    const { api, clinicalAi } = calls()
    let reject!: (reason: Error) => void
    clinicalAi.modelUsage.mockReturnValueOnce(new Promise((_resolve, rejectQuery) => { reject = rejectQuery }))
      .mockResolvedValueOnce(usage('重试后的模型'))
    mount(api, 'usage')
    expect(screen.getByRole('heading', { name: '大模型用量分析' })).toBeVisible()
    expect(screen.getByText('正在查询统计数据…')).toBeVisible()
    expect(screen.queryByText('所选条件下暂无调用记录')).not.toBeInTheDocument()
    expect(screen.queryByText('输入 Token')).not.toBeInTheDocument()
    await act(async () => reject(new Error('统计服务暂时不可用')))
    expect(await screen.findByText(/统计查询失败/)).toBeVisible()
    expect(screen.queryByText('所选条件下暂无调用记录')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect((await screen.findAllByText('重试后的模型'))[0]).toBeVisible()
    expect(clinicalAi.modelUsage.mock.calls).toHaveLength(2)
    const [before, after] = clinicalAi.modelUsage.mock.calls
    expect(after[0].toString()).toBe(before[0].toString())
    expect(clinicalAi.modelMonitor).not.toHaveBeenCalled()
  })

  it.each(['AI_STATISTICS_MODULE_FORBIDDEN', 'AI_STATISTICS_ORGANIZATION_FORBIDDEN', 'AI_STATISTICS_TENANT_FORBIDDEN'])(
    '%s 发生后移除先前成功数据，并只展示无权限状态', async code => {
      const { api, clinicalAi } = calls()
      clinicalAi.modelUsage.mockResolvedValueOnce(usage('原有模型')).mockRejectedValueOnce({ code, message: '仅供服务端诊断' })
      mount(api, 'usage')
      await screen.findAllByText('原有模型')
      fireEvent.click(screen.getByRole('button', { name: '查询' }))
      expect(await screen.findByText('无权限')).toBeVisible()
      expect(screen.queryByText('原有模型')).not.toBeInTheDocument()
      expect(screen.queryByText('仅供服务端诊断')).not.toBeInTheDocument()
      expect(screen.queryByText('所选条件下暂无调用记录')).not.toBeInTheDocument()
    },
  )

  it.each([
    ['AVAILABLE', '所选条件下暂无调用记录'],
    ['BEFORE_COLLECTION', '所选历史范围尚无可查询统计'],
    ['NOT_STARTED', '所选历史范围尚无可查询统计'],
  ])('运行监控能区分历史状态 %s', async (historyStatus, text) => {
    const { api, clinicalAi } = calls()
    clinicalAi.modelMonitor.mockResolvedValue({ ...monitor, context: { ...context, historyStatus,
      collectionStartedAt: historyStatus === 'NOT_STARTED' ? null : context.collectionStartedAt } })
    mount(api, 'monitor')
    expect(screen.getByRole('heading', { name: '大模型运行监控' })).toBeVisible()
    expect(await screen.findByText(text)).toBeVisible()
    expect(screen.queryByText(historyStatus === 'AVAILABLE' ? '所选历史范围尚无可查询统计' : '所选条件下暂无调用记录')).not.toBeInTheDocument()
    expect(clinicalAi.modelUsage).not.toHaveBeenCalled()
  })

  it.each(['tenant/userB/orgA', 'tenant/userA/orgB'])('切换到 %s 后旧请求迟到也不会在新范围展示', async identity => {
    const { api, clinicalAi } = calls()
    let resolveOld!: (response: ReturnType<typeof usage>) => void
    clinicalAi.modelUsage.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve }))
      .mockResolvedValueOnce(usage('当前范围模型'))
    const changeIdentity = mount(api, 'usage')
    await waitFor(() => expect(clinicalAi.modelUsage).toHaveBeenCalledTimes(1))
    changeIdentity(identity)
    await screen.findAllByText('当前范围模型')
    await act(async () => resolveOld(usage('旧范围模型')))
    expect(screen.queryByText('旧范围模型')).not.toBeInTheDocument()
    expect(screen.getAllByText('当前范围模型')[0]).toBeVisible()
  })
})
