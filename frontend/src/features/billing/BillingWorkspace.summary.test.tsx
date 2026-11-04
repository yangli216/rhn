import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { RhnApi } from '../../shared/rhnApi'
import { openQueuePatient } from './queueTestUtils'
import { BillingWorkspace } from './BillingWorkspace'

/** 每位患者一条自费现金结算：issueInvoice 后出现待付结算单，createPaymentOrder 后结清。 */
function mount(options: { patients?: number; payFails?: boolean; strayCharge?: boolean } = {}) {
  const patients = options.patients ?? 1
  const phase: Record<string, 0 | 1 | 2> = {}
  const ids = Array.from({ length: patients }, (_, index) => index + 1)
  const charge = (n: number) => ({
    id: `charge-${n}`, patientAccountId: `account-${n}`, residentId: `resident-${n}`, encounterId: `encounter-${n}`,
    catalogItemId: 'catalog-1', sourceType: 'REGISTRATION', sourceId: `registration-${n}`, requestCode: `REQ-${n}`,
    status: 'POSTED', quantity: 1, unitCode: '次', unitPrice: 28.6, totalAmount: 28.6, currencyCode: 'CNY',
    itemCode: 'SRV-GP', itemName: '全科门诊诊查', occurredAt: '2026-08-31T01:00:00Z',
  })
  const invoice = (n: number) => ({
    id: `invoice-${n}`, patientAccountId: `account-${n}`, invoiceNo: `INV-${n}`, invoiceType: 'STANDARD', status: 'ISSUED',
    currencyCode: 'CNY', grossAmount: 28.6, discountAmount: 0, netAmount: 28.6, paidAmount: 0, outstandingAmount: 28.6,
    issuedAt: '2026-08-31T01:01:00Z', issuedBy: 'cashier', lines: [{ id: `line-${n}`, chargeItemId: `charge-${n}`, lineNo: 1, amount: 28.6 }],
  })
  // 补充收费场景：勾选的结算范围包含另一笔费用，但已结清结算单的明细只覆盖其中一笔。
  const total = options.strayCharge ? 57.2 : 28.6
  const settlement = (n: number, settled: boolean) => ({
    id: `settlement-${n}`, revision: 0, patientAccountId: `account-${n}`, legacyInvoiceId: `invoice-${n}`,
    settlementNo: `JS-${n}`, commandCode: `INV-${n}`, settlementType: 'NORMAL', settlementScene: 'OUTPATIENT',
    terminalScene: 'CASHIER', status: settled ? 'SETTLED' : 'PAYMENT_PENDING', grossAmount: total, discountAmount: 0,
    insuranceAmount: 0, patientAmount: total, otherAmount: 0, roundingAmount: 0, netAmount: total,
    tenderedAmount: settled ? total : 0, outstandingAmount: settled ? 0 : total, currencyCode: 'CNY', createdBy: 'cashier',
    createdAt: '2026-08-31T01:01:00Z',
    lines: settled ? [{ id: `sl-${n}`, chargeItemId: `charge-${n}`, lineNo: 1, amount: 28.6 }] : [],
    tenders: settled ? [{ id: `t-${n}`, lineNo: 1, tenderType: 'CASH', tenderTypeText: '现金', amount: 28.6, currencyCode: 'CNY' }] : [],
    events: settled ? [{ id: `e-${n}`, eventType: 'SETTLED', statusTo: 'SETTLED', commandCode: 'c', occurredAt: '2026-08-31T01:02:00Z' }] : [],
  })
  const statementOf = (encounterId: string) => {
    const n = Number(encounterId.split('-')[1])
    const current = phase[encounterId] ?? 0
    const charges = options.strayCharge ? [charge(n), { ...charge(n), id: `stray-${n}`, requestCode: `REQ-S${n}` }] : [charge(n)]
    return {
      accountId: `account-${n}`, revision: current, residentId: `resident-${n}`, encounterId, organizationId: 'org-1',
      departmentId: 'dept-1', accountType: 'OUTPATIENT', currencyCode: 'CNY', status: 'OPEN', openedAt: '2026-08-31T01:00:00Z',
      chargeAmount: 28.6, invoicedAmount: current ? 28.6 : 0, uninvoicedAmount: current ? 0 : 28.6, paymentAmount: 0,
      refundAmount: 0, accountBalance: current === 2 ? 0 : 28.6, charges, ledgerEntries: [], payments: [],
      invoices: current ? [invoice(n)] : [], settlements: current ? [settlement(n, current === 2)] : [],
    }
  }
  const createPaymentOrder = vi.fn(async (settlementId: string) => {
    if (options.payFails) throw new Error('现金收款失败')
    phase[`encounter-${settlementId.split('-')[1]}`] = 2
    return { id: 'payment-order-1', status: 'SUCCEEDED' }
  })
  const api = {
    billing: {
      worklist: vi.fn().mockResolvedValue(ids.map((n) => ({ encounterId: `encounter-${n}`, residentId: `resident-${n}`,
        residentName: ['', '王建国', '李晓梅'][n], healthRecordNo: `JMD-000${n}`, gender: '1', birthDate: '1976-03-12',
        encounterNo: `MZ2026083100${n}`, accountId: `account-${n}`, status: 'PENDING_INVOICE', sourceEventCount: 1,
        chargedEventCount: 1, latestSourceNo: `REQ-${n}`, latestOccurredAt: `2026-08-31T0${n}:00:00Z`,
        chargeAmount: 28.6, accountBalance: 28.6, currencyCode: 'CNY' }))),
      statement: vi.fn(async (encounterId: string) => statementOf(encounterId)),
      settlement: vi.fn(async (settlementId: string) => settlement(Number(settlementId.split('-')[1]), true)),
      settlementReceipts: vi.fn().mockResolvedValue([]),
      settlementRecords: vi.fn().mockResolvedValue([]),
      paymentOrders: vi.fn().mockResolvedValue([]),
      issueInvoice: vi.fn(async (accountId: string) => {
        phase[`encounter-${accountId.split('-')[1]}`] = 1
        return invoice(Number(accountId.split('-')[1]))
      }),
      createPaymentOrder,
    },
    relief: { settlementRelief: vi.fn().mockResolvedValue({ applications: [], pending: [] }) },
    dictionaries: { applicable: vi.fn().mockResolvedValue([
      { code: 'CASH', name: '现金', attributes: { TENDER_TYPE: 'CASH', PAYMENT_PRECISION: '0.01', ROUNDING_MODE: 'HALF_UP' } },
    ]) },
  } as unknown as RhnApi
  const clinicalContext = { organization: { id: 'org-1', name: '机构' }, department: { id: 'dept-1', name: '全科医疗科' } } as ClinicalContext
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const view = render(<QueryClientProvider client={queryClient}>
    <MemoryRouter><BillingWorkspace api={api} clinicalContext={clinicalContext} /></MemoryRouter>
  </QueryClientProvider>)
  return { ...view, api, queryClient, createPaymentOrder }
}

/** 调入第 index 位患者，收现金 tendered 元并结算。 */
async function settleWithCash(tendered: string, index = 0, payable = '28.6') {
  await openQueuePatient(index)
  const input = await screen.findByPlaceholderText(payable)
  await waitFor(() => expect(screen.getByRole('button', { name: '结算开票 (Ctrl+Enter)' })).toBeEnabled())
  await userEvent.clear(input)
  await userEvent.type(input, tendered)
  await userEvent.click(screen.getByRole('button', { name: '结算开票 (Ctrl+Enter)' }))
}

const summaryRegion = () => screen.findByRole('region', { name: '上一位患者结算摘要' })

describe('BillingWorkspace settlement summary', () => {
  it('leaves the patient after a fully settled cash payment and shows change on the cashier panel', async () => {
    const { createPaymentOrder } = mount()
    await settleWithCash('50')

    const summary = await summaryRegion()
    await waitFor(() => expect(createPaymentOrder).toHaveBeenCalledWith('settlement-1', expect.objectContaining({
      paymentMethodCode: 'CASH', amount: 28.6 })))
    expect(within(summary).getByRole('status')).toHaveTextContent('找零')
    expect(within(summary).getByRole('status')).toHaveTextContent('¥21.40')
    expect(within(summary).getByRole('status')).toHaveTextContent('实收 ¥50.00')
    expect(await within(summary).findByText('JS-1')).toBeInTheDocument()
    expect(within(summary).getByText('王建国')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /重新选择|放弃结算并重选/ })).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText(/快速检索/)).toBeInTheDocument()
    expect(screen.queryByLabelText('结算类型')).not.toBeInTheDocument()
  })

  it('keeps the summary through queue refreshes and clears it when another patient is opened', async () => {
    const { queryClient, api } = mount({ patients: 2 })
    await settleWithCash('30')
    await summaryRegion()

    const before = vi.mocked(api.billing.worklist).mock.calls.length
    await queryClient.invalidateQueries({ queryKey: ['billing-worklist'] })
    expect(vi.mocked(api.billing.worklist).mock.calls.length).toBeGreaterThan(before)
    expect(screen.getByRole('region', { name: '上一位患者结算摘要' })).toBeInTheDocument()

    await openQueuePatient(1)
    await waitFor(() => expect(screen.queryByRole('region', { name: '上一位患者结算摘要' })).not.toBeInTheDocument())
    expect(await screen.findByLabelText('结算类型')).toBeInTheDocument()
    expect(screen.getByText('待支付金额')).toBeInTheDocument()
  })

  it('shows only the latest patient after two consecutive settlements', async () => {
    mount({ patients: 2 })
    await settleWithCash('30')
    expect(await within(await summaryRegion()).findByText('王建国')).toBeInTheDocument()
    await settleWithCash('40', 1)
    await waitFor(() => expect(within(screen.getByRole('region', { name: '上一位患者结算摘要' })).getByText('李晓梅')).toBeInTheDocument())
    const regions = screen.getAllByRole('region', { name: '上一位患者结算摘要' })
    expect(regions).toHaveLength(1)
    expect(within(regions[0]).getByRole('status')).toHaveTextContent('¥11.40')
  })

  it('does not leave the patient or show a summary when the payment fails', async () => {
    const { createPaymentOrder } = mount({ payFails: true })
    await settleWithCash('50')
    await waitFor(() => expect(createPaymentOrder).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('button', { name: '结算开票 (Ctrl+Enter)' })).toBeEnabled())
    expect(screen.queryByRole('region', { name: '上一位患者结算摘要' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('结算类型')).toBeInTheDocument()
  })

  it('stays on the patient while other charges remain unsettled', async () => {
    const { createPaymentOrder, api } = mount({ strayCharge: true })
    await settleWithCash('60', 0, '57.2')
    await waitFor(() => expect(createPaymentOrder).toHaveBeenCalled())
    // 收款后的刷新完成（初次、开票后、收款后三次读取）再断言，避免在判定执行前误通过。
    await waitFor(() => expect(vi.mocked(api.billing.statement).mock.calls.length).toBeGreaterThanOrEqual(3))
    await new Promise((resolve) => setTimeout(resolve, 50))
    await waitFor(() => expect(screen.getByRole('button', { name: /重新选择|放弃结算并重选/ })).toBeInTheDocument())
    expect(screen.queryByRole('region', { name: '上一位患者结算摘要' })).not.toBeInTheDocument()
  })
})
