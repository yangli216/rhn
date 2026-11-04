import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { PaymentOrder } from '../api/billingApi'
import { SettlementPaymentPanel } from './SettlementPaymentPanel'

const processingCashOrder: PaymentOrder = {
  id: 'payment-order-1',
  revision: 2,
  patientAccountId: 'account-1',
  settlementId: 'settlement-1',
  orderNo: 'PO202608300053208V32PC3',
  idempotencyKey: 'payment-command-1',
  businessScene: 'OUTPATIENT',
  paymentSceneCode: 'CASHIER',
  paymentMethodCode: 'CASH',
  paymentMethodName: '现金',
  orderType: 'SETTLEMENT_PAY',
  status: 'PROCESSING',
  statusText: '处理中',
  requestedAmount: 28.6,
  capturedAmount: 0,
  refundedAmount: 0,
  currencyCode: 'CNY',
  createdAt: '2026-08-30T05:32:08Z',
  updatedAt: '2026-08-30T05:32:08Z',
  duplicate: false,
  events: [],
}

describe('SettlementPaymentPanel payment recovery', () => {
  it('selects payment methods with plain digits (outside inputs) or Alt+digit and shows key badges', async () => {
    const methods = [
      { code: 'CASH', name: '现金', tenderType: 'CASH', sortOrder: 1, precision: '0.01', roundingMode: 'HALF_UP' },
      { code: 'BANK_CARD', name: '银行卡', tenderType: 'BANK_CARD', sortOrder: 2, precision: '0.01', roundingMode: 'HALF_UP' },
      { code: 'WECHAT', name: '微信', tenderType: 'DIGITAL', sortOrder: 3, precision: '0.01', roundingMode: 'HALF_UP' },
    ]
    render(<div><input aria-label="备注" /><SettlementPaymentPanel settlements={[{ id: 's1', code: 'S1', outstandingAmount: 20, currencyCode: 'CNY' }]}
      methods={methods} orders={[]} submitShortcut onSubmit={vi.fn()} /></div>)
    expect(screen.getByTitle('银行卡（2）')).toHaveTextContent('2')
    expect(screen.getByTitle('现金（1）')).toHaveClass('is-active')
    fireEvent.keyDown(window, { key: '3' })
    expect(screen.getByTitle('微信（3）')).toHaveClass('is-active')
    fireEvent.keyDown(screen.getByLabelText('备注'), { key: '1', bubbles: true })
    expect(screen.getByTitle('微信（3）')).toHaveClass('is-active')
    fireEvent.keyDown(screen.getByLabelText('备注'), { key: '™', code: 'Digit1', altKey: true, bubbles: true })
    expect(screen.getByTitle('现金（1）')).toHaveClass('is-active')
    fireEvent.keyDown(window, { key: '2', code: 'Digit2', altKey: true })
    expect(screen.getByTitle('银行卡（2）')).toHaveClass('is-active')
  })

  it.each([undefined, null, NaN, Infinity])('does not treat missing or invalid outstanding amount %s as a free settlement', async (outstandingAmount) => {
    const onSubmit = vi.fn()
    render(<SettlementPaymentPanel settlements={[{ id: 's1', code: 'S1', outstandingAmount: outstandingAmount as number, currencyCode: 'CNY' }]}
      methods={[{ code: 'BANK_CARD', name: '银行卡', tenderType: 'BANK_CARD', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]} submitShortcut onSubmit={onSubmit} />)
    expect(screen.getByRole('alert')).toHaveTextContent('待支付金额无效')
    expect(screen.queryByText('本次无需收款')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '发起收款' })).toBeDisabled()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it.each([
    { precision: undefined, roundingMode: undefined },
    { precision: '0.1junk', roundingMode: 'HALF_UP' },
    { precision: '0.01', roundingMode: 'UNKNOWN' },
  ])('blocks collection with invalid rounding configuration %j', async (rule) => {
    const onSubmit = vi.fn()
    render(<SettlementPaymentPanel settlements={[{ id: 's1', code: 'S1', outstandingAmount: 20, currencyCode: 'CNY' }]}
      methods={[{ code: 'BANK_CARD', name: '银行卡', tenderType: 'BANK_CARD', ...rule }]} orders={[]} submitShortcut onSubmit={onSubmit} />)
    expect(screen.getByRole('alert')).toHaveTextContent(/未配置或无效/)
    expect(screen.getByLabelText(/本次支付金额/)).toHaveValue(null)
    expect(screen.getByRole('button', { name: '发起收款' })).toBeDisabled()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('clears a calculated amount when its configuration becomes invalid and recovers after correction', async () => {
    const onSubmit = vi.fn()
    const props = { settlements: [{ id: 's1', code: 'S1', outstandingAmount: 20, currencyCode: 'CNY' }],
      orders: [], submitShortcut: true, onSubmit }
    const { rerender } = render(<SettlementPaymentPanel {...props}
      methods={[{ code: 'BANK_CARD', name: '银行卡', tenderType: 'BANK_CARD', precision: '0.01', roundingMode: 'HALF_UP' }]} />)
    expect(screen.getByLabelText(/本次支付金额/)).toHaveValue(20)
    rerender(<SettlementPaymentPanel {...props} methods={[{ code: 'BANK_CARD', name: '银行卡', tenderType: 'BANK_CARD' }]} />)
    expect(screen.getByLabelText(/本次支付金额/)).toHaveValue(null)
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(onSubmit).not.toHaveBeenCalled()
    rerender(<SettlementPaymentPanel {...props}
      methods={[{ code: 'BANK_CARD', name: '银行卡', tenderType: 'BANK_CARD', precision: '0.01', roundingMode: 'HALF_UP' }]} />)
    expect(screen.getByLabelText(/本次支付金额/)).toHaveValue(20)
    expect(screen.getByRole('button', { name: '发起收款' })).toBeEnabled()
  })

  it('defaults cashier cash to the payable amount and preserves manual edits until context changes', async () => {
    const user = userEvent.setup()
    const props = { settlements: [{ id: 's1', code: 'S1', outstandingAmount: 40, currencyCode: 'CNY' }],
      methods: [{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }], orders: [],
      defaultCashToPayable: true, onSubmit: vi.fn() }
    const { rerender } = render(<SettlementPaymentPanel {...props} />)
    const input = screen.getByPlaceholderText('40')
    expect(input).toHaveValue(40)
    expect(screen.queryByText(/缴款不足/)).not.toBeInTheDocument()
    await user.clear(input)
    expect(input).toHaveValue(null)
    expect(screen.getByRole('button', { name: '确认收款并记账' })).toBeDisabled()
    await user.type(input, '50')
    expect(input).toHaveValue(50)
    rerender(<SettlementPaymentPanel {...props} />)
    expect(input).toHaveValue(50)
    rerender(<SettlementPaymentPanel {...props} settlements={[{ id: 's2', code: 'S2', outstandingAmount: 25, currencyCode: 'CNY' }]} />)
    expect(screen.getByPlaceholderText('25')).toHaveValue(25)
  })

  it('requires explicit cash and rejects blank or short tender through the shortcut', async () => {
    const onSubmit = vi.fn()
    render(<SettlementPaymentPanel settlements={[{ id: 's1', code: 'S1', outstandingAmount: 20, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]} orders={[]} submitShortcut onSubmit={onSubmit} />)
    const input = screen.getByPlaceholderText('20')
    expect(input).toHaveValue(null)
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(onSubmit).not.toHaveBeenCalled()
    await userEvent.type(input, '5')
    expect(input).toHaveValue(5)
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(onSubmit).not.toHaveBeenCalled()
    await userEvent.clear(input)
    await userEvent.type(input, '20')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ amount: 20, paymentMethodCode: 'CASH' }))
  })

  it('blocks stale configured channels after refetch failure, including shortcut submission', async () => {
    const onSubmit = vi.fn()
    const props = { settlements: [{ id: 's1', code: 'S1', outstandingAmount: 20, currencyCode: 'CNY' }],
      methods: [{ code: 'BANK_CARD', name: '银行卡', tenderType: 'BANK_CARD', precision: '0.01', roundingMode: 'HALF_UP' }], orders: [], onSubmit, submitShortcut: true }
    const { rerender } = render(<SettlementPaymentPanel {...props} />)
    expect(screen.getByRole('button', { name: '发起收款' })).toBeEnabled()
    rerender(<SettlementPaymentPanel {...props} methodsStatus="error" />)
    expect(screen.getByRole('button', { name: '发起收款' })).toBeDisabled()
    expect(screen.getByText('支付方式加载失败')).toBeInTheDocument()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('blocks monetary payment without configured channels', async () => {
    const onSubmit = vi.fn()
    render(<SettlementPaymentPanel settlements={[{ id: 's1', code: 'S1', outstandingAmount: 20, currencyCode: 'CNY' }]}
      methods={[]} orders={[]} submitShortcut onSubmit={onSubmit} />)
    expect(screen.getByText('未配置可用支付方式')).toBeInTheDocument()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('offers cancelling an unfinished cash order because cash has no external receipt to query', async () => {
    const user = userEvent.setup()
    const onCancelOrder = vi.fn().mockResolvedValue(undefined)
    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'ORA-OPD-INV-133204', outstandingAmount: 28.6, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[processingCashOrder]} onRecoverOrder={vi.fn()} onCancelOrder={onCancelOrder} onSubmit={vi.fn()} />)
    expect(screen.queryByRole('button', { name: '查询并恢复' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '取消指令' }))
    expect(onCancelOrder).toHaveBeenCalledWith(processingCashOrder)
  })

  it('keeps duplicate collection blocked and lets the cashier recover an interrupted cash order', async () => {
    const user = userEvent.setup()
    const onRecoverOrder = vi.fn().mockResolvedValue(undefined)
    const onSubmit = vi.fn().mockResolvedValue(undefined)

    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'ORA-OPD-INV-133204', outstandingAmount: 28.6, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[processingCashOrder]}
      onRecoverOrder={onRecoverOrder}
      onSubmit={onSubmit}
    />)

    expect(screen.getByText('处理中')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认收款并记账' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '查询并恢复' }))

    expect(onRecoverOrder).toHaveBeenCalledWith(processingCashOrder)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('allows a zero balance settlement without requiring a payment method', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)

    render(<SettlementPaymentPanel
      settlements={[{ id: 'draft-settlement', code: '本次待结算费用', outstandingAmount: 0, currencyCode: 'CNY' }]}
      methods={[]}
      orders={[]}
      actionLabel="结算"
      onSubmit={onSubmit}
    />)

    expect(await screen.findByText('本次无需收款')).toBeInTheDocument()
    const button = screen.getByRole('button', { name: '结算' })
    expect(button).toBeEnabled()
    await user.click(button)
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      settlementId: 'draft-settlement', paymentMethodCode: '', amount: 0,
    }))
  })

  it('separates medical insurance settlement from the patient payment method', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)

    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 6, currencyCode: 'CNY',
        insuranceReady: true, insuranceAmount: 10, personalAccountAmount: 2 }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }, { code: 'MEDICAL_INSURANCE', name: '医保支付', tenderType: 'PERSONAL_ACCOUNT' }]}
      orders={[]}
      showSettlementMode
      actionLabel="结算"
      onSubmit={onSubmit}
    />)

    expect(screen.getByLabelText('结算类型')).toBeInTheDocument()
    expect(screen.queryByText('医保支付')).not.toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: '医保结算' }))

    expect(screen.getByLabelText('支付方式')).toBeInTheDocument()
    expect(screen.getByLabelText('个人自付')).toHaveValue(6)
    expect(screen.getByText(/医保基金.*¥10.00.*个人账户.*¥2.00.*个人自付待收.*¥6.00/)).toBeInTheDocument()
    await user.type(screen.getByPlaceholderText('6'), '6')
    await user.click(screen.getByRole('button', { name: '结算' }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      settlementId: 'settlement-1', settlementModeCode: 'MEDICAL_INSURANCE',
      paymentMethodCode: 'CASH', amount: 6,
    }))
  })

  it('calculates cash change and validates tendered amount for cash payments', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)

    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 20, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]}
      onSubmit={onSubmit}
    />)

    expect(screen.getByText('缴款金额')).toBeInTheDocument()
    expect(screen.getByText('¥0.00')).toBeInTheDocument()

    const preset50 = screen.getByRole('button', { name: '¥50' })
    await user.click(preset50)
    expect(screen.getByText('¥30.00')).toBeInTheDocument()
    expect(screen.getByText(/应找零给患者/)).toBeInTheDocument()

    const tenderInput = screen.getByPlaceholderText('20')
    await user.clear(tenderInput)
    await user.type(tenderInput, '10')
    expect(screen.getByText(/缴款不足，还差 ¥10.00/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认收款并记账' })).toBeDisabled()
  })

  it('passes the tendered cash with the command only for cash payments', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)

    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 20, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]}
      onSubmit={onSubmit}
    />)

    await user.click(screen.getByRole('button', { name: '¥50' }))
    await user.click(screen.getByRole('button', { name: '确认收款并记账' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      paymentMethodCode: 'CASH', amount: 20, cashTendered: 50 })))
  })

  it('resets cash tendered amount when switching settlement or when payable amount changes', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 100, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]}
      onSubmit={vi.fn()}
    />)

    const tenderInput = screen.getByPlaceholderText('100') as HTMLInputElement
    await user.clear(tenderInput)
    await user.type(tenderInput, '200')
    expect(tenderInput.value).toBe('200')
    expect(screen.getByText('¥100.00')).toBeInTheDocument()
    expect(screen.getByText(/应找零给患者/)).toBeInTheDocument()

    rerender(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-2', code: 'INV-2', outstandingAmount: 25, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]}
      onSubmit={vi.fn()}
    />)

    const newTenderInput = screen.getByPlaceholderText('25') as HTMLInputElement
    expect(newTenderInput.value).toBe('')
    expect(screen.getByText('¥0.00')).toBeInTheDocument()
    expect(screen.queryByText(/应找零给患者/)).not.toBeInTheDocument()
  })

  it('shows clear error notice when medical insurance interface is unintegrated and pending', async () => {
    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 15, currencyCode: 'CNY',
        insuranceReady: false }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]}
      showSettlementMode
      settlementModeCode="MEDICAL_INSURANCE"
      onSubmit={vi.fn()}
    />)

    expect(screen.getByText('医保接口未对接')).toBeInTheDocument()
    expect(screen.getByText(/当前系统未对接国家\/地方医保平台/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '医保接口未对接，请改选自费' })).toBeDisabled()
  })

  it('shows clear error notice when unintegrated payment method like WeChat or Alipay is selected', async () => {
    const user = userEvent.setup()
    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 15, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }, { code: 'WECHAT', name: '微信支付', tenderType: 'DIGITAL', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]}
      onSubmit={vi.fn()}
    />)

    await user.click(screen.getByRole('button', { name: /微信支付/ }))

    expect(screen.getByText('接口未对接')).toBeInTheDocument()
    expect(screen.getByText(/【微信支付接口未对接】当前系统未配置在线商户支付网关/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '微信支付未对接，请改选现金' })).toBeDisabled()
  })

  it('opens generic channel collection for a new bank-card method without submitting directly', async () => {
    const user = userEvent.setup()
    const onInitiateChannelPay = vi.fn()
    const onSubmit = vi.fn()
    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 38.5, currencyCode: 'CNY' }]}
      methods={[{ code: 'NEW_CARD_PROVIDER', name: '新增银行卡渠道', tenderType: 'BANK_CARD', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]} onInitiateChannelPay={onInitiateChannelPay} onSubmit={onSubmit} />)
    await user.click(screen.getByRole('button', { name: '发起渠道收款' }))
    expect(onInitiateChannelPay).toHaveBeenCalledWith(expect.objectContaining({ paymentMethodCode: 'NEW_CARD_PROVIDER' }))
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('verifies that physical cash drawer button is removed per requirements', async () => {
    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 20, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]}
      onSubmit={vi.fn()}
    />)

    expect(screen.queryByRole('button', { name: /开钱箱/ })).not.toBeInTheDocument()
  })

  it('delegates to onInitiateChannelPay when WeChat or Alipay is selected and onInitiateChannelPay is provided', async () => {
    const user = userEvent.setup()
    const onInitiateChannelPay = vi.fn()

    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 38.5, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }, { code: 'WECHAT', name: '微信支付', tenderType: 'DIGITAL', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]}
      onInitiateChannelPay={onInitiateChannelPay}
      onSubmit={vi.fn()}
    />)

    await user.click(screen.getByRole('button', { name: /微信支付/ }))

    // Notice should NOT be displayed when onInitiateChannelPay is provided
    expect(screen.queryByText('接口未对接')).not.toBeInTheDocument()
    const scanPayBtn = screen.getByRole('button', { name: '发起渠道收款' })
    expect(scanPayBtn).toBeEnabled()

    await user.click(scanPayBtn)
    expect(onInitiateChannelPay).toHaveBeenCalledWith({
      settlementId: 'settlement-1',
      paymentMethodCode: 'WECHAT',
      paymentMethodName: '微信支付',
      amount: 38.5,
    })
  })

  it('renders CHS pre-settlement guide and invokes onPreSettleInsurance when integrated', async () => {
    const user = userEvent.setup()
    const onPreSettleInsurance = vi.fn().mockResolvedValue({})

    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 50, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]}
      showSettlementMode
      settlementModeCode="MEDICAL_INSURANCE"
      insuranceIntegrated
      onPreSettleInsurance={onPreSettleInsurance}
      onSubmit={vi.fn()}
    />)

    expect(screen.getByText(/尚未试算医保/)).toBeInTheDocument()
    expect(screen.queryByText(/CHS|2206|待执行门诊医保预结算/)).not.toBeInTheDocument()
    const preSettleBtn = screen.getByRole('button', { name: /执行医保预结算/ })
    expect(preSettleBtn).toBeEnabled()

    await user.click(preSettleBtn)
    expect(onPreSettleInsurance).toHaveBeenCalledWith('settlement-1')
  })

  it('renders CHS breakdown card and allows direct settlement when cash amount is zero', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)

    const insuranceClaimView = {
      claimId: 'claim-101',
      revision: 1,
      settlementId: 'settlement-1',
      patientAccountId: 'acc-1',
      claimNo: 'CLM-101',
      settlementNo: 'SETL-101',
      status: 'PRE_SETTLED' as const,
      regionCode: '360100',
      insuranceTypeCode: '310',
      externalPreSettlementNo: 'CHS-PRE-20260904001',
      grossAmount: 120,
      insuranceFundAmount: 96,
      personalAccountAmount: 24,
      patientCashAmount: 0,
      otherFundAmount: 0,
      currencyCode: 'CNY',
    }

    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 120, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]}
      showSettlementMode
      settlementModeCode="MEDICAL_INSURANCE"
      insuranceIntegrated
      insuranceClaimView={insuranceClaimView}
      onSubmit={onSubmit}
    />)

    expect(screen.getByText('医保预结算成功')).toBeInTheDocument()
    expect(screen.queryByText(/流水号|CHS-PRE-20260904001|费用分拆透视|国家医保/)).not.toBeInTheDocument()
    for (const label of ['医疗总额', '医保报销', '个人账户', '个人现金自付']) expect(screen.getByText(label)).toBeInTheDocument()
    expect(screen.getByText('¥96.00')).toBeInTheDocument() // 统筹
    expect(screen.getByText('¥24.00')).toBeInTheDocument() // 个账
    expect(screen.getByText(/本次费用由医保统筹与个账全额抵扣，零现金自付/)).toBeInTheDocument()

    // 零自付无需支付方式，主按钮为确认医保结算并记账
    const confirmBtn = screen.getByRole('button', { name: '确认医保结算并记账' })
    expect(confirmBtn).toBeEnabled()
    await user.click(confirmBtn)
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      settlementId: 'settlement-1',
      settlementModeCode: 'MEDICAL_INSURANCE',
      amount: 0,
    }))

    expect(screen.queryByRole('button', { name: /取消试算/ })).not.toBeInTheDocument()
  })

  it('renders CHS breakdown card and supports cash checkout when cash amount > 0', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)

    const insuranceClaimView = {
      claimId: 'claim-102',
      revision: 1,
      settlementId: 'settlement-1',
      patientAccountId: 'acc-1',
      claimNo: 'CLM-102',
      settlementNo: 'SETL-102',
      status: 'PRE_SETTLED' as const,
      regionCode: '360100',
      insuranceTypeCode: '310',
      externalPreSettlementNo: 'CHS-PRE-20260904002',
      grossAmount: 150,
      insuranceFundAmount: 80,
      personalAccountAmount: 20,
      patientCashAmount: 50,
      otherFundAmount: 0,
      currencyCode: 'CNY',
    }

    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 150, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]}
      showSettlementMode
      settlementModeCode="MEDICAL_INSURANCE"
      insuranceIntegrated
      insuranceClaimView={insuranceClaimView}
      onSubmit={onSubmit}
    />)

    expect(screen.getByText('医保预结算成功')).toBeInTheDocument()
    expect(screen.queryByText(/包含其他基金/)).not.toBeInTheDocument()
    expect(screen.getByText('¥80.00')).toBeInTheDocument() // 统筹
    expect(screen.getByText('¥50.00')).toBeInTheDocument() // 自付现金

    // 自付部分支持现金收银与速算找零
    expect(screen.getByLabelText('个人自付')).toHaveValue(50)
    expect(screen.getByText('缴款金额')).toBeInTheDocument()

    const preset100 = screen.getByRole('button', { name: '¥100' })
    await user.click(preset100)
    expect(screen.getByText(/应找零给患者 ¥50.00/)).toBeInTheDocument() // 找零 50

    const submitBtn = screen.getByRole('button', { name: '确认收款并记账' })
    await user.click(submitBtn)
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      settlementId: 'settlement-1',
      settlementModeCode: 'MEDICAL_INSURANCE',
      paymentMethodCode: 'CASH',
      amount: 50,
    }))
  })

  it('按现金精度(0.1)+抹零(FLOOR)时，金额自动调整为33.60、锁定输入，并提交舍入误差-0.07', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)

    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 33.67, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金收款', tenderType: 'CASH', precision: '0.1', roundingMode: 'FLOOR' }]}
      orders={[]}
      onSubmit={onSubmit}
    />)

    const amountInput = screen.getByLabelText(/本次支付金额/)
    expect(amountInput).toHaveValue(33.60)
    expect(amountInput).toHaveAttribute('readonly')
    expect(screen.getByText(/按精度抹零 -¥0.07/)).toBeInTheDocument()

    await user.type(screen.getByPlaceholderText('33.6'), '33.6')
    const submitBtn = screen.getByRole('button', { name: '确认收款并记账' })
    await user.click(submitBtn)
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      settlementId: 'settlement-1',
      paymentMethodCode: 'CASH',
      amount: 33.60,
      roundingAdjustment: -0.07,
    }))
  })

  it('按现金精度(0.1)+四舍五入(HALF_UP)时，金额自动调整为33.70、锁定输入，并提交货币误差+0.03', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)

    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 33.67, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金收款', tenderType: 'CASH', precision: '0.1', roundingMode: 'HALF_UP' }]}
      orders={[]}
      onSubmit={onSubmit}
    />)

    const amountInput = screen.getByLabelText(/本次支付金额/)
    expect(amountInput).toHaveValue(33.70)
    expect(amountInput).toHaveAttribute('readonly')
    expect(screen.getByText(/含货币误差 \+¥0.03/)).toBeInTheDocument()

    await user.type(screen.getByPlaceholderText('33.7'), '33.7')
    const submitBtn = screen.getByRole('button', { name: '确认收款并记账' })
    await user.click(submitBtn)
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      settlementId: 'settlement-1',
      paymentMethodCode: 'CASH',
      amount: 33.70,
      roundingAdjustment: 0.03,
    }))
  })

  it('非现金方式默认分级精度(0.01)时，不锁定输入且舍入误差为0', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)

    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 33.67, currencyCode: 'CNY' }]}
      methods={[{ code: 'BANK_CARD', name: '银行卡', tenderType: 'BANK_CARD', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]}
      onSubmit={onSubmit}
    />)

    const amountInput = screen.getByLabelText(/本次支付金额/)
    expect(amountInput).toHaveValue(33.67)
    expect(amountInput).not.toHaveAttribute('readonly')

    const submitBtn = screen.getByRole('button', { name: '发起收款' })
    await user.click(submitBtn)
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      settlementId: 'settlement-1',
      paymentMethodCode: 'BANK_CARD',
      amount: 33.67,
      roundingAdjustment: 0,
    }))
  })
})


it('requires a new trial for another settlement instead of applying the previous zero-cash claim', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn()
  const onPreSettleInsurance = vi.fn().mockResolvedValue(undefined)
  render(<SettlementPaymentPanel
    settlements={[{ id: 'settlement-new', code: 'INV-NEW', outstandingAmount: 120, currencyCode: 'CNY' }]}
    methods={[]} orders={[]} showSettlementMode settlementModeCode="MEDICAL_INSURANCE"
    insuranceIntegrated onSubmit={onSubmit} onPreSettleInsurance={onPreSettleInsurance}
    insuranceClaimView={{ claimId: 'claim-old', revision: 1, settlementId: 'settlement-old',
      patientAccountId: 'account-1', claimNo: 'CLM-OLD', settlementNo: 'INV-OLD', status: 'PRE_SETTLED',
      regionCode: '360100', insuranceTypeCode: '01', externalPreSettlementNo: 'PRE-OLD', grossAmount: 120,
      insuranceFundAmount: 120, personalAccountAmount: 0, patientCashAmount: 0, otherFundAmount: 0, currencyCode: 'CNY' }} />)
  expect(screen.queryByText('医保预结算成功')).not.toBeInTheDocument()
  expect(screen.queryByText(/本次费用由医保统筹与个账全额抵扣/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /执行医保预结算/ }))
  expect(onPreSettleInsurance).toHaveBeenCalledWith('settlement-new')
  expect(onSubmit).not.toHaveBeenCalled()
})


it('does not infer a successful insurance trial from funded settlement totals alone', () => {
  render(<SettlementPaymentPanel
    settlements={[{ id: 's-1', code: 'SET-1', outstandingAmount: 10, currencyCode: 'CNY',
      insuranceReady: true, insuranceAmount: 20, personalAccountAmount: 0, otherFundAmount: 0 }]}
    methods={[]} orders={[]} showSettlementMode settlementModeCode="MEDICAL_INSURANCE"
    insuranceIntegrated onSubmit={vi.fn()} />)
  expect(screen.queryByText('医保预结算成功')).not.toBeInTheDocument()
  expect(screen.getByText(/医保基金.*¥20.00/)).toBeInTheDocument()
})

it('deducts the estimated relief from the default insurance cash amount', () => {
    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 120, currencyCode: 'CNY' }]}
      methods={[{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]}
      orders={[]} showSettlementMode settlementModeCode="MEDICAL_INSURANCE" insuranceIntegrated reliefEstimate={7.5}
      insuranceClaimView={{ claimId: 'c', revision: 1, settlementId: 'settlement-1', patientAccountId: 'acc-1', claimNo: 'C', settlementNo: 'S',
        status: 'PRE_SETTLED', regionCode: '1', insuranceTypeCode: '310', externalPreSettlementNo: 'P', grossAmount: 120,
        insuranceFundAmount: 80, personalAccountAmount: 10, patientCashAmount: 30, otherFundAmount: 0, currencyCode: 'CNY' }}
      onSubmit={vi.fn().mockResolvedValue(undefined)} />)
    expect(screen.getAllByText(/含预估减免 -¥7\.50/).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('spinbutton')[0]).toHaveValue(22.5)
    expect(screen.queryByText(/个人自付 ¥/)).not.toBeInTheDocument()
})

describe('payment info card', () => {
  const claim = { claimId: 'c', revision: 1, settlementId: 'settlement-1', patientAccountId: 'acc-1', claimNo: 'C', settlementNo: 'S',
    status: 'PRE_SETTLED' as const, regionCode: '1', insuranceTypeCode: '310', externalPreSettlementNo: 'P', grossAmount: 120,
    insuranceFundAmount: 80, personalAccountAmount: 10, patientCashAmount: 30, otherFundAmount: 0, currencyCode: 'CNY' }
  const methods = [{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' },
    { code: 'WECHAT', name: '微信支付', tenderType: 'DIGITAL', precision: '0.01', roundingMode: 'HALF_UP' }]

  it('keeps method, tendered amount and change in one card, with the simplified 支付方式 label in insurance mode', () => {
    render(<SettlementPaymentPanel settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 120, currencyCode: 'CNY' }]}
      methods={methods} orders={[]} showSettlementMode settlementModeCode="MEDICAL_INSURANCE" insuranceIntegrated
      insuranceClaimView={claim} onSubmit={vi.fn()} />)
    const card = screen.getByText('缴款金额').closest('.settlement-payment-panel__pay-card') as HTMLElement
    expect(card).not.toBeNull()
    expect(within(card).getByLabelText('支付方式')).toBeInTheDocument()
    expect(within(card).getByText('找零金额')).toBeInTheDocument()
    expect(screen.queryByText('个人自付支付方式')).not.toBeInTheDocument()
    expect(screen.queryByText(/包含其他基金/)).not.toBeInTheDocument()
  })

  it('shows a read-only payable amount without change for non-cash methods', async () => {
    const user = userEvent.setup()
    render(<SettlementPaymentPanel settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 38.5, currencyCode: 'CNY' }]}
      methods={methods} orders={[]} showAmountInput={false} onSubmit={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: /微信支付/ }))
    expect(screen.getByText('付款金额')).toBeInTheDocument()
    expect(screen.getByText('38.50')).toBeInTheDocument()
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    expect(screen.queryByText('找零金额')).not.toBeInTheDocument()
    expect(screen.queryByText('缴款金额')).not.toBeInTheDocument()
  })

  it('hides the amount rows when nothing is payable', () => {
    render(<SettlementPaymentPanel settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 0, currencyCode: 'CNY' }]}
      methods={methods} orders={[]} onSubmit={vi.fn()} />)
    expect(screen.queryByText('付款金额')).not.toBeInTheDocument()
    expect(screen.queryByText('缴款金额')).not.toBeInTheDocument()
  })
})

describe('relief slot placement', () => {
  const cash = [{ code: 'CASH', name: '现金', tenderType: 'CASH', precision: '0.01', roundingMode: 'HALF_UP' }]
  const after = (a: HTMLElement, b: HTMLElement) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

  it('renders the slot after the insurance card and before the payment method in insurance mode', () => {
    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 120, currencyCode: 'CNY' }]}
      methods={cash} orders={[]} showSettlementMode settlementModeCode="MEDICAL_INSURANCE" insuranceIntegrated
      reliefSlot={<div>减免插槽</div>}
      insuranceClaimView={{ claimId: 'c', revision: 1, settlementId: 'settlement-1', patientAccountId: 'acc-1', claimNo: 'C', settlementNo: 'S',
        status: 'PRE_SETTLED', regionCode: '1', insuranceTypeCode: '310', externalPreSettlementNo: 'P', grossAmount: 120,
        insuranceFundAmount: 80, personalAccountAmount: 10, patientCashAmount: 30, otherFundAmount: 0, currencyCode: 'CNY' }}
      onSubmit={vi.fn()} />)
    const slot = screen.getByText('减免插槽')
    expect(after(screen.getByText('医保预结算成功'), slot)).toBe(true)
    expect(after(slot, screen.getByText('支付方式'))).toBe(true)
  })

  it('renders the slot after the settlement type and before the payment method in self-pay mode', () => {
    render(<SettlementPaymentPanel
      settlements={[{ id: 'settlement-1', code: 'INV-1', outstandingAmount: 30, currencyCode: 'CNY' }]}
      methods={cash} orders={[]} showSettlementMode settlementModeCode="SELF_PAY" reliefSlot={<div>减免插槽</div>}
      onSubmit={vi.fn()} />)
    const slot = screen.getByText('减免插槽')
    expect(after(screen.getByText('结算类型'), slot)).toBe(true)
    expect(after(slot, screen.getByText('支付方式'))).toBe(true)
  })
})
