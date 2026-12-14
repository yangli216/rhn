import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { InpatientBillingAccount, InpatientDischargeReadiness, InpatientEpisode } from '../../shared/api/inpatientApi'
import type { RhnApi } from '../../shared/rhnApi'
import { InpatientBillingPanel } from './InpatientBillingPanel'
import { DischargeDialog } from './InpatientWorkspace'
import { inpatientSystemEnumMock } from '../../test/inpatientSystemEnums'

const episode: InpatientEpisode = {
  id: 'episode-1', revision: 3, episodeNo: 'ZY20260831001', status: 'ADMITTED', residentId: 'resident-1',
  residentName: '张三', healthRecordNo: 'HR001', gender: '1', organizationId: 'org-1',
  departmentId: 'dept-1', departmentName: '综合病区', encounterId: 'encounter-1', encounterNo: 'E001',
  bedId: 'bed-1', bedNo: '01床', admittedAt: '2026-08-30T08:00:00+08:00',
}

function renderWithQuery(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}>{children}</QueryClientProvider>)
}

const blockedReadiness: InpatientDischargeReadiness = {
  episodeId: episode.id, encounterId: episode.encounterId, episodeStatus: 'ADMITTED', dischargeCompleted: false,
  ready: false, checkedAt: '2026-08-31T08:00:00+08:00', openLongTermOrderCount: 0,
  incompleteTemporaryOrderCount: 0, pendingTaskCount: 0,
  requiredDocuments: [{ documentType: 'INPATIENT_DISCHARGE_RECORD', title: '出院记录', status: 'SIGNED', satisfied: true }],
  dischargeDiagnoses: [], blockers: [{ code: 'PRIMARY_DISCHARGE_DIAGNOSIS_REQUIRED', message: '缺少主要出院诊断',
    objectType: 'ENCOUNTER_DIAGNOSIS', count: 1, objectIds: [] }],
}

describe('DischargeDialog', () => {
  it('refuses inconsistent readiness without a primary diagnosis', async () => {
    const dischargeReadiness = vi.fn().mockResolvedValue({ ...blockedReadiness, ready: true, blockers: [] })
    const api = { inpatient: { dischargeReadiness }, dictionaries: { systemEnum: inpatientSystemEnumMock() } } as unknown as RhnApi
    renderWithQuery(<DischargeDialog api={api} episode={episode} onClose={vi.fn()} onSuccess={vi.fn()} />)
    await userEvent.click(await screen.findByLabelText('出院转归'))
    await userEvent.click(screen.getByRole('option', { name: '回家' }))
    expect(await screen.findByText('请核对主要出院诊断')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认出院' })).toBeDisabled()
  })

  it('keeps local edits across rechecks and blocks discharge until the new primary is saved', async () => {
    const primary = { diagnosisStage: 'DISCHARGE', diagnosisType: 'PRIMARY', code: 'A', display: '诊断甲' }
    const secondary = { ...primary, diagnosisType: 'SECONDARY', code: 'B', display: '诊断乙' }
    const ready = { ...blockedReadiness, ready: true, dischargeDiagnoses: [primary, secondary], blockers: [] }
    const dischargeReadiness = vi.fn().mockResolvedValue(ready)
    const discharge = vi.fn()
    const api = { inpatient: { dischargeReadiness, discharge }, dictionaries: { systemEnum: inpatientSystemEnumMock() } } as unknown as RhnApi
    renderWithQuery(<DischargeDialog api={api} episode={episode} onClose={vi.fn()} onSuccess={vi.fn()} />)
    await userEvent.click(await screen.findByLabelText('出院转归'))
    await userEvent.click(screen.getByRole('option', { name: '转院' }))
    const confirm = screen.getByRole('button', { name: '确认出院' })
    await waitFor(() => expect(confirm).toBeEnabled())
    await userEvent.click(screen.getAllByRole('button', { name: '移除' })[0])
    expect(confirm).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: '设为主要' }))
    expect(confirm).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: '重新核对出院条件' }))
    expect(await screen.findByText('出院诊断尚未保存')).toBeInTheDocument()
    expect(screen.queryByText('诊断甲')).not.toBeInTheDocument()
    expect(confirm).toBeDisabled()
    expect(discharge).not.toHaveBeenCalled()
  })

  it('opens orders for a pending return and keeps a completed discharge read-only', async () => {
    const dischargeReadiness = vi.fn().mockResolvedValueOnce({ ...blockedReadiness, blockers: [
      { code: 'INPATIENT_MEDICATION_RETURN_PENDING', objectType: 'MEDICATION_REQUEST', message: '余药待退' },
    ] }).mockResolvedValue({ ...blockedReadiness, ready: true, dischargeCompleted: true, episodeStatus: 'DISCHARGED', blockers: [] })
    const api = { inpatient: { dischargeReadiness }, dictionaries: { systemEnum: inpatientSystemEnumMock() } } as unknown as RhnApi
    const onNavigate = vi.fn()
    renderWithQuery(<DischargeDialog api={api} episode={episode} onClose={vi.fn()} onSuccess={vi.fn()} onNavigate={onNavigate} />)
    await userEvent.click(await screen.findByRole('button', { name: '查看医嘱' }))
    expect(onNavigate).toHaveBeenCalledWith('ORDERS')
    await userEvent.click(screen.getByRole('button', { name: '重新核对出院条件' }))
    expect(await screen.findByText('已出院，仅供查阅')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认出院' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '保存诊断' })).toBeDisabled()
  })

  it('keeps discharge blocked until a structured primary diagnosis is saved', async () => {
    const diagnosis = { diagnosisStage: 'DISCHARGE' as const, code: 'J06.9', display: '急性上呼吸道感染',
      diagnosisType: 'PRIMARY' as const }
    const ready = { ...blockedReadiness, ready: true, dischargeDiagnoses: [diagnosis], blockers: [] }
    const dischargeReadiness = vi.fn().mockResolvedValueOnce(blockedReadiness).mockResolvedValue(ready)
    const saveDischargeDiagnoses = vi.fn().mockResolvedValue({ episodeId: episode.id,
      encounterId: episode.encounterId, diagnoses: [diagnosis] })
    const discharge = vi.fn().mockResolvedValue({ ...episode, status: 'DISCHARGED' })
    const api = { inpatient: { dischargeReadiness, saveDischargeDiagnoses, discharge }, masterData: {
      diseases: vi.fn().mockResolvedValue([{ id: 'disease-1', code: diagnosis.code, display: diagnosis.display,
        systemName: 'ICD-10', sdDiagnosisDomain: 'WESTERN_MEDICINE' }]),
    }, dictionaries: { systemEnum: inpatientSystemEnumMock() } } as unknown as RhnApi
    vi.stubGlobal('crypto', { randomUUID: () => 'command-1' })
    renderWithQuery(<DischargeDialog api={api} episode={episode} onClose={vi.fn()} onSuccess={vi.fn()} />)

    expect(await screen.findByText('缺少主要出院诊断')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认出院' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText('搜索出院诊断'), '上感')
    await userEvent.click(screen.getByRole('button', { name: '查询' }))
    await userEvent.click(await screen.findByRole('button', { name: /急性上呼吸道感染/ }))
    await userEvent.click(screen.getByRole('button', { name: '保存诊断' }))

    await waitFor(() => expect(saveDischargeDiagnoses).toHaveBeenCalledWith(episode.id, expect.objectContaining({
      expectedEpisodeRevision: episode.revision,
      diagnoses: [{ code: diagnosis.code, display: diagnosis.display, diagnosisType: 'PRIMARY',
        conceptId: 'disease-1', diagnosisDomain: 'WESTERN_MEDICINE' }],
    })))
    await screen.findByText('临床条件已满足')
    expect(screen.getByRole('button', { name: '确认出院' })).toBeDisabled()
    expect(screen.getByLabelText('出院转归')).toHaveTextContent('请选择出院转归')
    await userEvent.click(screen.getByLabelText('出院转归'))
    await userEvent.click(screen.getByRole('option', { name: '转院' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '确认出院' })).toBeEnabled())
    await userEvent.click(screen.getByRole('button', { name: '确认出院' }))
    await waitFor(() => expect(discharge).toHaveBeenCalledWith(episode.id, expect.objectContaining({
      expectedRevision: episode.revision, dispositionCode: 'TRANSFER',
    })))
  })
})

describe('InpatientBillingPanel', () => {
  const healthyAccount: InpatientBillingAccount = {
    episodeId: episode.id, encounterId: episode.encounterId, patientAccountId: 'account-1', accountStatus: 'OPEN',
    clinicalStatus: 'ADMITTED', currencyCode: 'CNY', postedChargeAmount: 0, estimatedOrderAmount: 0,
    estimatedBedAmount: 20, estimatedTotalAmount: 20, depositAmount: 100, ledgerBalance: -100,
    estimatedOutstandingAmount: 0, estimatedCreditAmount: 80, paymentDue: false, financialWarningOnly: true,
    deposits: [], costLines: [],
  }

  it('hides cached balances and payment controls while refreshing and after a price failure, and supports retry', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const billing = vi.fn().mockResolvedValue(healthyAccount)
    const api = { inpatient: { billing } } as unknown as RhnApi
    render(<QueryClientProvider client={client}><InpatientBillingPanel api={api} episode={episode} view="deposits" /></QueryClientProvider>)
    expect(await screen.findByText('余额正常')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '收取预交金' })).toBeInTheDocument()
    let reject!: (reason: Error) => void
    billing.mockImplementationOnce(() => new Promise((_resolve, rejectRead) => { reject = rejectRead }))
    act(() => { void client.invalidateQueries({ queryKey: ['inpatient-billing', episode.id] }) })
    expect(await screen.findByText('正在汇总住院费用…')).toBeInTheDocument()
    expect(screen.queryByText('余额正常')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('住院预交金汇总')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '收取预交金' })).not.toBeInTheDocument()
    await act(async () => reject(new Error('床位价格不可用')))
    expect(await screen.findByText('床位价格不可用')).toBeInTheDocument()
    expect(screen.queryByText('余额正常')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('住院预交金汇总')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重新读取住院费用' }))
    expect(await screen.findByText('余额正常')).toBeInTheDocument()
    expect(billing).toHaveBeenCalledTimes(3)
  })

  it('does not show an old daily statement as current while a refresh fails', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const statement = { episodeId: episode.id, encounterId: episode.encounterId,
      businessDate: '2026-10-03', postedAmount: 0, estimatedAmount: 20, categorySummaries: [],
      lines: [], asOf: '2026-10-03T08:00:00+08:00' }
    const dailyStatement = vi.fn().mockResolvedValue(statement)
    const api = { inpatient: { billing: vi.fn().mockResolvedValue(healthyAccount), dailyStatement } } as unknown as RhnApi
    render(<QueryClientProvider client={client}><InpatientBillingPanel api={api} episode={episode} /></QueryClientProvider>)
    expect(await screen.findByText('当日暂无费用事项')).toBeInTheDocument()
    let reject!: (reason: Error) => void
    dailyStatement.mockImplementationOnce(() => new Promise((_resolve, rejectRead) => { reject = rejectRead }))
    act(() => { void client.invalidateQueries({ queryKey: ['inpatient-daily-statement', episode.id] }) })
    expect(await screen.findByText('正在读取日清单…')).toBeInTheDocument()
    expect(screen.queryByText('当日暂无费用事项')).not.toBeInTheDocument()
    await act(async () => reject(new Error('日清单价格不可用')))
    expect(await screen.findByText('日清单价格不可用')).toBeInTheDocument()
    expect(screen.queryByText('当日暂无费用事项')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重新读取日清单' }))
    expect(await screen.findByText('当日暂无费用事项')).toBeInTheDocument()
  })

  it('links a partial return to the correct prior charge across dates, even with identical item names', async () => {
    const original = { sourceId: 'charge-2', sourceType: 'MEDICATION_DISPENSE', category: 'ORDER', posted: true,
      status: 'POSTED', itemName: '同名药品', itemCode: 'MED-001', unitCode: '粒', quantity: 2, unitPrice: 6,
      totalAmount: 12, currencyCode: 'CNY', occurredAt: '2026-10-02T15:20:00+08:00' }
    const other = { ...original, sourceId: 'charge-1', quantity: 3, totalAmount: 18, occurredAt: '2026-10-02T08:30:00+08:00' }
    const credit = { ...original, sourceId: 'credit-1', sourceType: 'MEDICATION_RETURN', quantity: -1, totalAmount: -6,
      reversesChargeItemId: original.sourceId, occurredAt: '2026-10-03T10:05:00+08:00' }
    const missing = { ...credit, sourceId: 'credit-2', reversesChargeItemId: 'missing' }
    const billing = vi.fn().mockResolvedValue({ ...healthyAccount, costLines: [other, original, credit, missing] })
    const dailyStatement = vi.fn().mockResolvedValue({ postedAmount: -12, estimatedAmount: 0,
      categorySummaries: [], lines: [credit, missing] })
    renderWithQuery(<InpatientBillingPanel api={{ inpatient: { billing, dailyStatement } } as unknown as RhnApi} episode={episode} />)
    const daily = await screen.findByRole('table', { name: '日清单明细' })
    expect(daily).toHaveTextContent(/退药冲销.*10:05.*原收费.*15:20.*12\.00/)
    expect(daily).toHaveTextContent('未找到原收费明细')
    expect(daily).not.toHaveTextContent(/08:30|charge-2/)
    await userEvent.click(screen.getByRole('button', { name: /查看费用明细/ }))
    const all = screen.getByRole('table', { name: '费用明细列表' })
    expect(within(all).getAllByText(/发药记账/)).toHaveLength(2)
    expect(all).toHaveTextContent(/原收费.*15:20.*12\.00/)
  })

  it('shows estimated costs and registers a deposit', async () => {
    const account: InpatientBillingAccount = {
      episodeId: episode.id, encounterId: episode.encounterId, patientAccountId: 'account-1', accountStatus: 'OPEN',
      clinicalStatus: 'ADMITTED', currencyCode: 'CNY', postedChargeAmount: 100, estimatedOrderAmount: 80,
      estimatedBedAmount: 20, estimatedTotalAmount: 200, depositAmount: 50, ledgerBalance: -50,
      estimatedOutstandingAmount: 150, estimatedCreditAmount: 0, paymentDue: true, financialWarningOnly: true,
      deposits: [{ paymentId: 'payment-0', paymentNo: 'IPD-0', originalAmount: 50, allocatedAmount: 0,
        refundedAmount: 0, availableAmount: 50, currencyCode: 'CNY', paymentMethodCode: 'CASH',
        paidAt: '2026-08-31T07:00:00+08:00' }],
      costLines: [],
    }
    const registerDeposit = vi.fn().mockResolvedValue({ paymentId: 'payment-1', paymentNo: 'IPD-1', amount: 100,
      currencyCode: 'CNY', paymentMethodCode: 'CASH', paidAt: '2026-08-31T08:00:00+08:00', duplicate: false,
      account: { ...account, depositAmount: 150, estimatedOutstandingAmount: 50,
        deposits: [...account.deposits, { paymentId: 'payment-1', paymentNo: 'IPD-1', originalAmount: 100,
          allocatedAmount: 0, refundedAmount: 0, availableAmount: 100, currencyCode: 'CNY',
          paymentMethodCode: 'CASH', paidAt: '2026-08-31T08:00:00+08:00' }] } })
    const postBedDays = vi.fn().mockResolvedValue({ episodeId: episode.id, encounterId: episode.encounterId,
      throughDate: '2026-08-31', createdCount: 1, existingCount: 0, postedAmount: 20,
      account: { ...account, postedChargeAmount: 120, estimatedBedAmount: 0 } })
    const api = { dictionaries: { applicable: vi.fn().mockResolvedValue([{ code: 'CASH', name: '现金',
      attributes: { TENDER_TYPE: 'CASH', PAYMENT_PRECISION: '0.01', ROUNDING_MODE: 'HALF_UP' } }]) },
    inpatient: { billing: vi.fn().mockResolvedValue(account), registerDeposit, postBedDays,
      dailyStatement: vi.fn().mockResolvedValue({ episodeId: episode.id, encounterId: episode.encounterId,
        businessDate: '2026-08-31', postedAmount: 100, estimatedAmount: 20, categorySummaries: [],
        lines: [], asOf: '2026-08-31T08:00:00+08:00' }),
    } } as unknown as RhnApi
    renderWithQuery(<InpatientBillingPanel api={api} episode={episode} />)

    expect(await screen.findByText('¥150.00')).toBeInTheDocument()
    expect(screen.getByText('IPD-0')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('预交金额'), '100')
    await userEvent.click(screen.getByRole('button', { name: '收取预交金' }))
    await waitFor(() => expect(registerDeposit).toHaveBeenCalledWith(episode.id, expect.objectContaining({
      amount: 100, currencyCode: 'CNY', paymentMethodCode: 'CASH',
    })))
    await userEvent.click(screen.getByRole('button', { name: '床日记账至今日' }))
    await waitFor(() => expect(postBedDays).toHaveBeenCalledWith(episode.id, expect.objectContaining({
      currencyCode: 'CNY',
    })))
  })

  it('shows a discharged patient surplus as an actionable refund instead of settled', async () => {
    const discharged = { ...episode, status: 'DISCHARGED' as const }
    const financialSettlement = {
      invoiceId: 'invoice-1', settlementId: 'settlement-1', revision: 1, invoiceNo: 'IP-001',
      settlementNo: 'IP-001', settlementStatus: 'SETTLED' as const,
      financialStatus: 'PENDING_REFUND' as const, financialStatusText: '待退余款', netAmount: 20, prepaymentAmount: 20,
      paidAmount: 20, outstandingAmount: 0, refundableAmount: 30, currencyCode: 'CNY',
    }
    const account: InpatientBillingAccount = {
      episodeId: discharged.id, encounterId: discharged.encounterId, patientAccountId: 'account-1',
      accountStatus: 'OPEN', clinicalStatus: 'DISCHARGED', currencyCode: 'CNY', postedChargeAmount: 20,
      estimatedOrderAmount: 0, estimatedBedAmount: 0, estimatedTotalAmount: 20, depositAmount: 30,
      ledgerBalance: -30, estimatedOutstandingAmount: 0, estimatedCreditAmount: 30, paymentDue: false,
      financialWarningOnly: true, financialSettlement,
      deposits: [{ paymentId: 'payment-1', paymentNo: 'IPD-SURPLUS', originalAmount: 50, allocatedAmount: 20,
        refundedAmount: 0, availableAmount: 30, currencyCode: 'CNY', paymentMethodCode: 'CASH',
        paidAt: '2026-08-31T08:00:00+08:00' }], costLines: [],
    }
    const refundSurplus = vi.fn().mockResolvedValue({ paymentIds: ['refund-1'], duplicate: false,
      settlement: { ...financialSettlement, financialStatus: 'SETTLED', financialStatusText: '已结清', refundableAmount: 0 },
      account: { ...account, accountStatus: 'CLOSED', depositAmount: 0, ledgerBalance: 0,
        financialSettlement: { ...financialSettlement, financialStatus: 'SETTLED', financialStatusText: '已结清',
          refundableAmount: 0 } },
    })
    const api = { inpatient: { billing: vi.fn().mockResolvedValue(account), refundSurplus,
      dailyStatement: vi.fn().mockResolvedValue({ episodeId: episode.id, encounterId: episode.encounterId,
        businessDate: '2026-08-31', postedAmount: 20, estimatedAmount: 0, categorySummaries: [],
        lines: [], asOf: '2026-08-31T08:00:00+08:00' }),
    } } as unknown as RhnApi
    vi.stubGlobal('crypto', { randomUUID: () => 'refund-command' })
    renderWithQuery(<InpatientBillingPanel api={api} episode={discharged} />)

    expect((await screen.findAllByText('待退余款')).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: /退还预交金余额/ }))
    await waitFor(() => expect(refundSurplus).toHaveBeenCalledWith(episode.id, expect.objectContaining({
      expectedRevision: 1, amount: 30, currencyCode: 'CNY', reason: expect.stringContaining('预交金余额'),
    })))
  })

  it('defaults available deposits into final settlement after discharge', async () => {
    const discharged = { ...episode, status: 'DISCHARGED' as const }
    const account: InpatientBillingAccount = {
      episodeId: discharged.id, encounterId: discharged.encounterId, patientAccountId: 'account-1',
      accountStatus: 'OPEN', clinicalStatus: 'DISCHARGED', currencyCode: 'CNY', postedChargeAmount: 80,
      estimatedOrderAmount: 0, estimatedBedAmount: 0, estimatedTotalAmount: 80, depositAmount: 50,
      ledgerBalance: 30, estimatedOutstandingAmount: 30, estimatedCreditAmount: 0, paymentDue: true,
      financialWarningOnly: true,
      deposits: [{ paymentId: 'payment-1', paymentNo: 'IPD-FINAL', originalAmount: 50, allocatedAmount: 0,
        refundedAmount: 0, availableAmount: 50, currencyCode: 'CNY', paymentMethodCode: 'CASH',
        paidAt: '2026-08-31T08:00:00+08:00' }], costLines: [],
    }
    const finalSettlement = vi.fn().mockResolvedValue({ episodeId: discharged.id,
      encounterId: discharged.encounterId, invoiceId: 'invoice-1', settlementId: 'settlement-1',
      invoiceNo: 'IP-001', settlementNo: 'IP-001', status: 'PARTIAL', netAmount: 80,
      prepaymentAmount: 50, paidAmount: 50, outstandingAmount: 30, refundableAmount: 0,
      financialStatus: 'PENDING_PAYMENT', currencyCode: 'CNY', duplicate: false, account,
    })
    const api = { inpatient: { billing: vi.fn().mockResolvedValue(account), finalSettlement,
      dailyStatement: vi.fn().mockResolvedValue({ episodeId: episode.id, encounterId: episode.encounterId,
        businessDate: '2026-08-31', postedAmount: 80, estimatedAmount: 0, categorySummaries: [],
        lines: [], asOf: '2026-08-31T08:00:00+08:00' }),
    } } as unknown as RhnApi
    vi.stubGlobal('crypto', { randomUUID: () => 'settlement-command' })
    renderWithQuery(<InpatientBillingPanel api={api} episode={discharged} />)

    expect(await screen.findByText(/可用预交金.*¥50.00.*默认优先参与本次结算/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '生成结算单并自动抵扣预交金' }))
    await waitFor(() => expect(finalSettlement).toHaveBeenCalledWith(episode.id, expect.objectContaining({
      currencyCode: 'CNY', terminalCode: 'INPATIENT-WORKSPACE',
    })))
  })
})
