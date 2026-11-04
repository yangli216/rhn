import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ReceiptView, Settlement } from '../../shared/api/billingApi'
import type { RhnApi } from '../../shared/rhnApi'
import { SettlementSummaryCard, type SettlementSummary } from './SettlementSummaryCard'

const settlement = (extra: Partial<Settlement> = {}) => ({
  id: 's1', settlementNo: 'JS20261104001', currencyCode: 'CNY', netAmount: 10, insuranceAmount: 8, patientAmount: 2,
  createdAt: '2026-11-04T01:00:00Z', status: 'SETTLED',
  events: [{ id: 'e1', eventType: 'SETTLED', statusTo: 'SETTLED', commandCode: 'c', occurredAt: '2026-11-04T01:09:00Z' }],
  tenders: [{ id: 't1', lineNo: 1, tenderType: 'CASH', tenderTypeText: '现金', amount: 2, currencyCode: 'CNY' }],
  ...extra,
}) as unknown as Settlement

const summary = (extra: Partial<SettlementSummary> = {}): SettlementSummary => ({
  settlementId: 's1', residentName: '模拟患者', encounterNo: 'OP001', ...extra,
})

function mount(options: {
  settlement?: Settlement | Error; receipts?: Array<Partial<ReceiptView>> | Error; summary?: SettlementSummary
  onReceipt?: () => void; onCopy?: (no: string) => void
} = {}) {
  const read = options.settlement ?? settlement()
  const readReceipts = options.receipts ?? []
  const api = { billing: {
    settlement: vi.fn(() => read instanceof Error ? Promise.reject(read) : Promise.resolve(read)),
    settlementReceipts: vi.fn(() => readReceipts instanceof Error ? Promise.reject(readReceipts) : Promise.resolve(readReceipts)),
  } } as unknown as RhnApi
  const onReceipt = options.onReceipt ?? vi.fn()
  const onCopy = options.onCopy ?? vi.fn()
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <SettlementSummaryCard api={api} summary={options.summary ?? summary()} onReceipt={onReceipt} onCopy={onCopy} />
  </QueryClientProvider>)
  return { api, onReceipt, onCopy }
}

describe('SettlementSummaryCard', () => {
  it('shows cash change prominently with backend amounts for an insurance plus self-pay settlement', async () => {
    mount({ summary: summary({ tendered: 50, change: 48 }) })
    expect(await screen.findByText('JS20261104001')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('找零')
    expect(screen.getByRole('status')).toHaveTextContent('¥48.00')
    expect(screen.getByRole('status')).toHaveTextContent('实收 ¥50.00')
    expect(screen.getByText('医保支付').nextSibling).toHaveTextContent('¥8.00')
    expect(screen.getByText('个人支付').nextSibling).toHaveTextContent('¥2.00')
    expect(screen.getByText('应收合计').nextSibling).toHaveTextContent('¥10.00')
    expect(screen.getByText('模拟患者')).toBeInTheDocument()
    expect(screen.getByText('就诊号 OP001')).toBeInTheDocument()
  })

  it('omits tendered cash and change for non-cash or fully insured settlements', async () => {
    mount({ settlement: settlement({ patientAmount: 0, insuranceAmount: 10,
      tenders: [{ tenderType: 'INSURANCE', tenderTypeText: '医保基金', amount: 10, currencyCode: 'CNY' }] as never }) })
    expect(await screen.findByText('JS20261104001')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByText(/实收/)).not.toBeInTheDocument()
    expect(screen.getByText('支付方式').nextSibling).toHaveTextContent('医保基金 ¥10.00')
  })

  it('does not hide the card or invent amounts when the settlement cannot be read', async () => {
    const { api } = mount({ settlement: new Error('boom'), summary: summary({ tendered: 5, change: 1 }) })
    expect(await screen.findByText(/结算金额读取失败/)).toBeInTheDocument()
    expect(screen.queryByText('应收合计')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('¥1.00')
    await userEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(api.billing.settlement).toHaveBeenCalledTimes(2))
  })

  it.each([
    ['未开具', [], '电子票据未开具', '开具电子票据'],
    ['处理中', [{ status: 'REQUESTED' }], '电子票据开具处理中', '开具电子票据'],
    ['已开具', [{ status: 'ISSUED' }], '电子票据已开具', '查看电子票据'],
  ])('shows the receipt state when %s', async (_name, receipts, label, action) => {
    mount({ receipts: receipts as Array<Partial<ReceiptView>> })
    expect(await screen.findByText(label)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: action })).toBeInTheDocument()
  })

  it('reports a failed receipt query instead of claiming nothing was issued', async () => {
    mount({ receipts: new Error('down') })
    expect(await screen.findByText('票据状态查询失败')).toBeInTheDocument()
  })

  it('hands the settlement to the parent for receipts and copies the settlement number without closing', async () => {
    const onReceipt = vi.fn()
    const onCopy = vi.fn()
    mount({ onReceipt, onCopy })
    await screen.findByText('JS20261104001')
    await userEvent.click(screen.getByRole('button', { name: '开具电子票据' }))
    expect(onReceipt).toHaveBeenCalledWith(expect.objectContaining({ settlementId: 's1', residentName: '模拟患者' }))
    await userEvent.click(screen.getByRole('button', { name: '复制单号' }))
    expect(onCopy).toHaveBeenCalledWith('JS20261104001')
    expect(screen.getByText('JS20261104001')).toBeInTheDocument()
  })
})
