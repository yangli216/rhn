import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import { printReceipt } from '../../shared/desktop/desktopPrintDelivery'
import type { RhnApi } from '../../shared/rhnApi'
import { InpatientOrderSheetPanel } from './InpatientOrderSheetPanel'

vi.mock('../../shared/desktop/desktopPrintDelivery', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../shared/desktop/desktopPrintDelivery')>(),
  printReceipt: vi.fn(), createOperationId: () => 'operation',
}))

const batch = { id: 'batch-1', pageNo: 2, action: 'CONTINUE', startLine: 3 }
const pending = { batches: [batch], pendingReceipt: { downloadUrl: '/mock' }, hasNewRows: true }
const uncertain = { ...pending, batches: [{ ...batch, paperResult: 'UNCERTAIN', dispatchStartedAt: '2026-08-01T01:00:00Z' }] }
function setup(status: unknown) {
  vi.mocked(printReceipt).mockReset()
  const inpatient = {
    orderSheet: vi.fn().mockResolvedValue({ orders: [] }), orderSheetPrints: vi.fn().mockResolvedValue(status),
    recordOrderSheetResult: vi.fn().mockResolvedValue({}), generateOrderSheetPrint: vi.fn().mockResolvedValue({}),
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><InpatientOrderSheetPanel api={{ inpatient } as unknown as RhnApi}
    episode={{ id: 'episode' } as InpatientEpisode} scope="ward" /></QueryClientProvider>)
  return inpatient
}

const button = (name: string) => screen.findByRole('button', { name })

describe('医嘱单纸面核对', () => {
  it('requires an explicit paper result and prevents resubmission after a failed write', async () => {
    const api = setup(pending)
    vi.mocked(printReceipt).mockResolvedValueOnce({ kind: 'browser' })
    api.recordOrderSheetResult.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('提交回写失败'))
    await button('提交打印')
    api.orderSheetPrints.mockResolvedValue(uncertain)
    await userEvent.click(await button('提交打印'))
    const save = await button('保存纸面结果')
    expect(api.recordOrderSheetResult.mock.calls.map((call) => call[3])).toEqual(['DISPATCHING', 'SUBMITTED', 'UNCERTAIN'])
    expect(screen.queryByRole('button', { name: '提交打印' })).not.toBeInTheDocument()
    expect(save).toBeDisabled()
    await userEvent.click(screen.getByRole('combobox', { name: /纸面结果/ }))
    await userEvent.click(screen.getByRole('option', { name: '完整出纸' }))
    await userEvent.click(save)
    expect(api.recordOrderSheetResult).toHaveBeenLastCalledWith('episode', 'LONG_TERM', batch.id, 'PRINTED', undefined)
    expect(printReceipt).toHaveBeenCalledTimes(1)
  })

  it('resets the paper result and note when the current batch changes', async () => {
    const api = setup(uncertain)
    const save = await button('保存纸面结果')
    await userEvent.click(screen.getByRole('combobox', { name: /纸面结果/ }))
    await userEvent.click(screen.getByRole('option', { name: '未出纸' }))
    expect(save).toBeDisabled()
    await userEvent.type(screen.getByRole('textbox', { name: /核对说明/ }), '卡纸')
    expect(save).toBeEnabled()
    api.orderSheetPrints.mockResolvedValue({ ...uncertain, batches: [{ ...uncertain.batches[0], id: 'batch-2', pageNo: 3 }] })
    await userEvent.click(await button('刷新'))
    await screen.findByText(/将第 3 页/)
    expect(screen.getByRole('textbox', { name: /核对说明/ })).toHaveValue('')
    expect(await button('保存纸面结果')).toBeDisabled()
  })

  it('does not submit a cached batch when refreshing fails', async () => {
    const api = setup(pending)
    await button('提交打印')
    api.orderSheetPrints.mockRejectedValueOnce(new Error('读取批次失败'))
    await userEvent.click(await button('刷新'))
    await screen.findByText(/读取批次失败/)
    expect(screen.queryByRole('button', { name: '提交打印' })).not.toBeInTheDocument()
    expect(await button('生成打印')).toBeDisabled()
    await userEvent.click(await button('刷新'))
    expect(await button('提交打印')).toBeEnabled()
    expect(printReceipt).not.toHaveBeenCalled()
  })

  it('blocks continuation while a partial page requires replacement', async () => {
    const api = setup({ hasNewRows: true, replacementPages: [2], batches: [{ ...batch, paperResult: 'PARTIAL' }] })
    await button('整页重打')
    expect(await button('生成打印')).toBeDisabled()
    await userEvent.click(await button('整页重打'))
    await waitFor(() => expect(api.generateOrderSheetPrint).toHaveBeenCalledWith('episode', 'LONG_TERM', 'operation', 2))
    expect(printReceipt).not.toHaveBeenCalled()
  })
})
