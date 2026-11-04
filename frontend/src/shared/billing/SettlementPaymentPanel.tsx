import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { InsuranceSettlementView, PaymentOrder } from '../api/billingApi'
import { Alert, Button, FormField, Select, StatusBadge } from '../ui'
import { CashAmountInput, CashPaymentCalculator, PaymentAmountReadonlyRow } from './CashPaymentCalculator'
import { isCollectableMethod, MAX_SHORTCUTS, PaymentMethodSelector, sortPaymentMethods, type PaymentMethodOption } from './PaymentMethodSelector'
import { roundAmount } from './roundAmount'
import { formatAmount } from '../utils/precision'
import '../../styles/features/billing-settlement.css'

export interface SettlementOption {
  id: string
  code: string
  outstandingAmount: number
  currencyCode: string
  insuranceReady?: boolean
  insurancePreparationAllowed?: boolean
  insuranceAmount?: number
  personalAccountAmount?: number
  otherFundAmount?: number
}

export type { PaymentMethodOption }

export interface SettlementPaymentCommand {
  settlementId: string
  settlementModeCode?: SettlementModeCode
  paymentMethodCode: string
  amount: number
  roundingAdjustment?: number
  /** 现金收款时收银员录入的实收金额，供收费台结算后核对找零；非现金缺省。 */
  cashTendered?: number
  idempotencyKey: string
}

export type SettlementModeCode = 'SELF_PAY' | 'MEDICAL_INSURANCE'

export interface SettlementPaymentPanelProps {
  settlements: SettlementOption[]
  methods: PaymentMethodOption[]
  methodsStatus?: 'ready' | 'loading' | 'error'
  onReloadMethods?: () => void
  orders: PaymentOrder[]
  busy?: boolean
  recoveringOrderId?: string
  sceneLabel?: string
  targetLabel?: string
  actionLabel?: string
  busyLabel?: string
  showSettlementMode?: boolean
  settlementModeCode?: SettlementModeCode
  onSettlementModeChange?: (value: SettlementModeCode) => void
  onSubmit: (command: SettlementPaymentCommand) => Promise<unknown>
  onRecoverOrder?: (order: PaymentOrder) => Promise<unknown>
  /** 现金指令没有外部回执可查，未完成时只能核对实际收款后取消并重新收款。 */
  onCancelOrder?: (order: PaymentOrder) => Promise<unknown>
  /** 仅这些支付方式走 onInitiateChannelPay（如扫码）；缺省为全部非现金方式。 */
  channelPayFilter?: (method: PaymentMethodOption) => boolean
  /** 渠道不可用的支付方式编码 → 原因；选中时前置拦截，不发起收款。 */
  unavailableMethods?: Record<string, string>
  onInitiateChannelPay?: (command: { settlementId: string; paymentMethodCode: string; paymentMethodName: string; amount: number }) => void
  // 医保中台扩展能力
  insuranceIntegrated?: boolean
  insuranceClaimView?: InsuranceSettlementView | null
  onPreSettleInsurance?: (settlementId: string) => Promise<unknown>
  isPreSettlingInsurance?: boolean
  submitShortcut?: boolean
  showAmountInput?: boolean
  defaultCashToPayable?: boolean
  /** 医保预结算后预估的惠民减免（自动 + 已核定），从个人现金自付中扣减作为默认缴款金额。 */
  reliefEstimate?: number
  /** 惠民减免插槽：医保模式下位于医保预结算卡片/指引之后，自费模式下位于结算类型之后，均在支付方式之前。 */
  reliefSlot?: ReactNode
}

export function SettlementPaymentPanel({
  settlements, methods, methodsStatus = 'ready', onReloadMethods, orders, busy, recoveringOrderId,
  sceneLabel = '收款', targetLabel = '待支付结算单', actionLabel, busyLabel,
  showSettlementMode = false, settlementModeCode, onSettlementModeChange, onSubmit, onRecoverOrder, onCancelOrder,
  onInitiateChannelPay, channelPayFilter, unavailableMethods, insuranceIntegrated = false, insuranceClaimView, onPreSettleInsurance,
  isPreSettlingInsurance = false, submitShortcut = false,
  showAmountInput = true, defaultCashToPayable = false, reliefEstimate = 0, reliefSlot,
}: SettlementPaymentPanelProps) {
  const [settlementId, setSettlementId] = useState('')
  const [internalSettlementMode, setInternalSettlementMode] = useState<SettlementModeCode>('SELF_PAY')
  const [methodCode, setMethodCode] = useState('')
  const [amount, setAmount] = useState('')
  const [cashTendered, setCashTendered] = useState('')
  const cashInputRef = useRef<HTMLInputElement>(null)
  const submitButtonRef = useRef<HTMLButtonElement>(null)
  const submissionKey = useRef<string | null>(null)
  const activeSettlementMode = settlementModeCode ?? internalSettlementMode
  const monetaryMethods = useMemo(() => methods.filter(isCollectableMethod), [methods])

  useEffect(() => {
    if (!settlements.some((value) => value.id === settlementId)) setSettlementId(settlements[0]?.id ?? '')
  }, [settlementId, settlements])
  useEffect(() => {
    if (!monetaryMethods.some((value) => value.code === methodCode)) setMethodCode(monetaryMethods[0]?.code ?? '')
  }, [methodCode, monetaryMethods])

  const settlement = settlements.find((value) => value.id === settlementId)
  const selectedInsuranceClaim = insuranceClaimView?.settlementId === settlement?.id ? insuranceClaimView : null
  const selectedMethod = monetaryMethods.find((value) => value.code === methodCode)
  const insuranceMode = activeSettlementMode === 'MEDICAL_INSURANCE'
  const isInsuranceSupported = Boolean(insuranceIntegrated || onPreSettleInsurance)

  // 医保试算状态判定：已有预结算单或既有结算单已拆单，均视作已就绪
  const hasPreSettled = Boolean(
    insuranceMode && (selectedInsuranceClaim
      ? ['PRE_SETTLED', 'SETTLED'].includes(selectedInsuranceClaim.status)
      : Boolean(settlement?.insuranceReady))
  )
  const insurancePending = Boolean(insuranceMode && !hasPreSettled && !isInsuranceSupported)
  const insurancePreparationAllowed = Boolean(insurancePending && settlement?.insurancePreparationAllowed)

  // 计算医保分拆费用
  const chsGrossAmount = selectedInsuranceClaim ? selectedInsuranceClaim.grossAmount
    : ((settlement?.insuranceAmount ?? 0) + (settlement?.personalAccountAmount ?? 0) + (settlement?.outstandingAmount ?? 0) + (settlement?.otherFundAmount ?? 0))
  const chsFundAmount = selectedInsuranceClaim ? selectedInsuranceClaim.insuranceFundAmount : (settlement?.insuranceAmount ?? 0)
  const chsAcctAmount = selectedInsuranceClaim ? selectedInsuranceClaim.personalAccountAmount : (settlement?.personalAccountAmount ?? 0)
  const chsCashAmount = selectedInsuranceClaim ? selectedInsuranceClaim.patientCashAmount : (settlement?.outstandingAmount ?? NaN)

  // 待支付金额
  const appliedReliefEstimate = insuranceMode && selectedInsuranceClaim && hasPreSettled
    && Number.isFinite(reliefEstimate) && reliefEstimate > 0 ? Number(reliefEstimate.toFixed(2)) : 0
  const rawOutstanding = insuranceMode && hasPreSettled
    ? (appliedReliefEstimate > 0 ? Math.max(0, Number((chsCashAmount - appliedReliefEstimate).toFixed(2))) : chsCashAmount)
    : settlement?.outstandingAmount
  const effectiveOutstanding = typeof rawOutstanding === 'number' ? rawOutstanding : NaN

  const methodPrecision = selectedMethod?.precision
  const methodRoundingMode = selectedMethod?.roundingMode
  const isAmountLocked = Boolean(selectedMethod?.precision && selectedMethod.precision !== '0.01')
  const calculation = useMemo(() => {
    try {
      if (effectiveOutstanding === 0) return { result: { rounded: 0, adjustment: 0 }, error: null }
      return { result: roundAmount(effectiveOutstanding, methodPrecision, methodRoundingMode), error: null }
    } catch (error) {
      return { result: null, error: error instanceof Error ? error.message : '支付金额计算失败' }
    }
  }, [effectiveOutstanding, methodPrecision, methodRoundingMode])
  const autoAmount = calculation.result?.rounded
  const roundingAdjustment = calculation.result?.adjustment ?? 0

  useEffect(() => {
    setAmount(settlement && !insurancePending && autoAmount !== undefined ? String(autoAmount) : '')
  }, [insurancePending, settlement?.id, autoAmount, methodCode, methodPrecision, methodRoundingMode])

  useEffect(() => { submissionKey.current = null }, [settlementId, activeSettlementMode, methodCode, amount])
  const activeOrder = useMemo(() => orders.find((value) => value.settlementId === settlementId
    && ['CREATED', 'PENDING', 'PROCESSING', 'PARTIAL'].includes(value.status)), [orders, settlementId])
  const latestOrder = useMemo(() => orders.find((value) => value.settlementId === settlementId), [orders, settlementId])
  const numericAmount = Number(amount)
  // 医保结算单未试算前不知道个人自付金额，不展示缴款区。
  const awaitingInsurancePreSettle = Boolean(insuranceMode && isInsuranceSupported && !hasPreSettled)
  const paymentRequired = !insurancePending && !awaitingInsurancePreSettle && effectiveOutstanding > 0

  // Cash change and scan-pay handling follow the method's tender type, not its code.
  const isCashMethod = selectedMethod?.tenderType === 'CASH'
  const isScanMethod = selectedMethod?.tenderType === 'DIGITAL'
  const methodName = selectedMethod?.name ?? methodCode

  useEffect(() => {
    if (isCashMethod) {
      cashInputRef.current?.focus()
    }
  }, [isCashMethod, methodCode])

  // 收费工作台默认填入应付金额；切换对象后不能沿用上一笔手工输入的现金。
  useEffect(() => {
    setCashTendered(defaultCashToPayable && isCashMethod && methodsStatus === 'ready'
      && !insurancePending && Number.isFinite(numericAmount) && numericAmount > 0 ? String(numericAmount) : '')
  }, [defaultCashToPayable, isCashMethod, methodCode, numericAmount, settlementId, activeSettlementMode, methodsStatus, insurancePending])

  const numericTendered = Number(cashTendered)
  const isCashShort = isCashMethod && paymentRequired && (!cashTendered || !Number.isFinite(numericTendered) || numericTendered < numericAmount)

  const isChannelMethod = Boolean(paymentRequired && selectedMethod && onInitiateChannelPay && !isCashMethod
    && (!channelPayFilter || channelPayFilter(selectedMethod)))
  const isMethodUnintegrated = !onInitiateChannelPay && isScanMethod
  const unavailableReason = paymentRequired && selectedMethod ? unavailableMethods?.[selectedMethod.code] : undefined

  const maxAllowed = isAmountLocked ? (autoAmount ?? NaN) : (effectiveOutstanding + Math.max(0, roundingAdjustment))
  const isAmountInvalid = !Number.isFinite(numericAmount) || (isAmountLocked ? numericAmount !== autoAmount : (numericAmount <= 0 || numericAmount > maxAllowed))

  const disabled = !settlement
    || !Number.isFinite(effectiveOutstanding) || effectiveOutstanding < 0
    || (insurancePending && !insurancePreparationAllowed)
    || (paymentRequired && (methodsStatus !== 'ready' || !selectedMethod || !calculation.result || isAmountInvalid))
    || Boolean(activeOrder)
    || isCashShort
    || (paymentRequired && isMethodUnintegrated)
    || Boolean(unavailableReason)

  // 键盘友好：结算对象切换、医保试算完成后，焦点落到下一步该操作的控件（现金缴款框 / 主按钮），收费员不必伸手点鼠标。
  const awaitingPreSettleFocus = Boolean(settlement && insuranceMode && isInsuranceSupported && !hasPreSettled)
  const cashFieldReady = Boolean(paymentRequired && isCashMethod && numericAmount > 0)
  useEffect(() => {
    if (!settlement || busy || isPreSettlingInsurance || !submitShortcut) return
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== document.body && isEditableTarget(active)
      && !active.closest('.settlement-payment-panel')) return
    if (cashFieldReady) cashInputRef.current?.focus()
    else if (awaitingPreSettleFocus || (paymentRequired && !isCashMethod)) submitButtonRef.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settlement?.id, awaitingPreSettleFocus, cashFieldReady, hasPreSettled, busy, isPreSettlingInsurance])

  const handleCheckoutSubmit = async () => {
    if (!settlement || busy || isPreSettlingInsurance) return

    // 如果处于医保模式且尚未进行预结算试算，点击主按钮直接先执行预结算
    if (insuranceMode && isInsuranceSupported && !hasPreSettled) {
      if (onPreSettleInsurance) {
        await onPreSettleInsurance(settlement.id)
      }
      return
    }

    if (disabled) return

    if (paymentRequired && isChannelMethod && onInitiateChannelPay) {
      onInitiateChannelPay({
        settlementId: settlement.id,
        paymentMethodCode: methodCode,
        paymentMethodName: selectedMethod?.name || methodCode,
        amount: numericAmount,
      })
      return
    }

    submissionKey.current ??= `PAY-${crypto.randomUUID()}`
    try {
      await onSubmit({
        settlementId: settlement.id,
        settlementModeCode: showSettlementMode ? activeSettlementMode : undefined,
        paymentMethodCode: paymentRequired ? methodCode : '',
        amount: paymentRequired ? numericAmount : 0,
        roundingAdjustment: paymentRequired ? roundingAdjustment : 0,
        cashTendered: paymentRequired && isCashMethod && Number.isFinite(numericTendered) ? numericTendered : undefined,
        idempotencyKey: submissionKey.current,
      })
      submissionKey.current = null
    } catch {
      // Keep the key so an operator retry cannot create a second channel instruction.
    }
  }

  useEffect(() => {
    if (!submitShortcut) return
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || (!event.ctrlKey && !event.metaKey)) return
      event.preventDefault()
      void handleCheckoutSubmit()
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  })

  // 数字键 1…9（焦点不在输入控件时）或 Alt+1…Alt+9（任何位置）选择支付方式，与挂号页一致；
  // Alt 组合用 event.code，避免 macOS Option 组合改写 key。
  useEffect(() => {
    if (!submitShortcut || !paymentRequired || busy || methodsStatus !== 'ready') return
    const handleMethodShortcut = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return
      let digit: string | undefined
      if (event.altKey) digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1]
      else if (/^[1-9]$/.test(event.key) && !isEditableTarget(event.target)) digit = event.key
      if (!digit) return
      const method = sortPaymentMethods(monetaryMethods).slice(0, MAX_SHORTCUTS)[Number(digit) - 1]
      if (!method) return
      event.preventDefault()
      setMethodCode(method.code)
    }
    window.addEventListener('keydown', handleMethodShortcut)
    return () => window.removeEventListener('keydown', handleMethodShortcut)
  }, [submitShortcut, paymentRequired, busy, methodsStatus, monetaryMethods])

  return <div className="settlement-payment-panel">
    {settlement && calculation.error && (!Number.isFinite(effectiveOutstanding)
      || (methodsStatus === 'ready' && selectedMethod)) && <Alert>{calculation.error}</Alert>}
    <div className="settlement-payment-panel__grid">
      {showSettlementMode && <FormField className="settlement-payment-panel__inline-field" label="结算类型">
        <div className="payment-method-selector" role="radiogroup" aria-label="结算类型">
          {([['SELF_PAY', '自费结算'], ['MEDICAL_INSURANCE', '医保结算']] as const).map(([code, label]) =>
            <button key={code} type="button" role="radio" aria-checked={activeSettlementMode === code}
              className={`payment-method-chip ${activeSettlementMode === code ? 'is-active' : ''}`}
              onClick={() => {
                if (activeSettlementMode === code) return
                if (settlementModeCode === undefined) setInternalSettlementMode(code)
                onSettlementModeChange?.(code)
              }}>
              <span className="payment-method-chip__name">{label}</span>
            </button>)}
        </div></FormField>}
      {settlements.length > 1 && <FormField label={targetLabel}><Select value={settlementId} onChange={setSettlementId} showValue
        placeholder="暂无待支付结算单" options={settlements.map((value) => ({ value: value.id,
          label: value.code, secondaryText: money(value.outstandingAmount, value.currencyCode) }))} /></FormField>}
    </div>

    {/* 医保预结算指引卡片（尚未试算时呈现） */}
    {insuranceMode && isInsuranceSupported && !hasPreSettled && (
      <div className="settlement-payment-panel__chs-guide">
        <span className="settlement-payment-panel__guide-copy">尚未试算医保，请点击下方“执行医保预结算”，之后显示医保报销与个人自付</span>
      </div>
    )}

    {/* 医保费用卡片（试算完成后呈现） */}
    {insuranceMode && isInsuranceSupported && selectedInsuranceClaim && hasPreSettled && (
      <div className="settlement-payment-panel__chs-card">
        <div className="settlement-payment-panel__chs-header">
          <StatusBadge tone="success">{selectedInsuranceClaim.status === 'SETTLED' ? '医保结算已确认' : '医保预结算成功'}</StatusBadge>
        </div>
        <div className="settlement-payment-panel__chs-grid">
          <div className="settlement-payment-panel__chs-item">
            <span className="settlement-payment-panel__chs-item-label">医疗总额</span>
            <strong className="settlement-payment-panel__chs-item-val">{money(chsGrossAmount, settlement?.currencyCode ?? 'CNY')}</strong>
          </div>
          <div className="settlement-payment-panel__chs-item">
            <span className="settlement-payment-panel__chs-item-label">医保报销</span>
            <strong className="settlement-payment-panel__chs-item-val settlement-payment-panel__chs-item-val--fund">
              {money(chsFundAmount, settlement?.currencyCode ?? 'CNY')}
            </strong>
          </div>
          <div className="settlement-payment-panel__chs-item">
            <span className="settlement-payment-panel__chs-item-label">个人账户</span>
            <strong className="settlement-payment-panel__chs-item-val">
              {money(chsAcctAmount, settlement?.currencyCode ?? 'CNY')}
            </strong>
          </div>
          <div className="settlement-payment-panel__chs-item">
            <span className="settlement-payment-panel__chs-item-label">个人现金自付</span>
            <strong className={`settlement-payment-panel__chs-item-val ${chsCashAmount <= 0 ? 'settlement-payment-panel__chs-item-val--zero' : 'settlement-payment-panel__chs-item-val--cash'}`}>
              {money(chsCashAmount, settlement?.currencyCode ?? 'CNY')}
            </strong>
          </div>
        </div>
        {appliedReliefEstimate > 0 && <div className="settlement-payment-panel__relief-note">
          含预估减免 -{money(appliedReliefEstimate, settlement?.currencyCode ?? 'CNY')}
        </div>}
        {chsCashAmount <= 0 && (
          <div className="settlement-payment-panel__chs-zero">✓ 本次费用由医保统筹与个账全额抵扣，零现金自付</div>
        )}
      </div>
    )}
    {reliefSlot}
    {paymentRequired && <div className="settlement-payment-panel__pay-card settlement-payment-panel__grid">
      <FormField className="settlement-payment-panel__inline-field" label="支付方式"><PaymentMethodSelector
        value={methodCode} onChange={setMethodCode} methods={monetaryMethods} status={methodsStatus} onRetry={onReloadMethods} disabled={busy}
        showShortcuts={submitShortcut} /></FormField>
      {showAmountInput && (
        <FormField
          className="settlement-payment-panel__inline-field"
          label={
            <span className="settlement-payment-panel__card-title">
              <span>{insuranceMode ? '个人自付' : '本次支付金额'}</span>
              {appliedReliefEstimate > 0 && (
                <span className="settlement-payment-panel__relief-tag">
                  含预估减免 -{money(appliedReliefEstimate, settlement?.currencyCode ?? 'CNY')}
                </span>
              )}
              {roundingAdjustment !== 0 && (
                <span className={`settlement-payment-panel__rounding-tag ${roundingAdjustment > 0 ? 'is-up' : 'is-down'}`}>
                  {roundingAdjustment > 0 ? `(含货币误差 +¥${roundingAdjustment.toFixed(2)})` : `(按精度抹零 -¥${Math.abs(roundingAdjustment).toFixed(2)})`}
                </span>
              )}
            </span>
          }
        >
          <CashAmountInput
            value={amount}
            onChange={(value) => { if (!isAmountLocked && !insuranceMode) setAmount(value) }}
            precision={selectedMethod?.precision}
            readOnly={isAmountLocked || insuranceMode || !calculation.result}
          />
        </FormField>
      )}
      {isCashMethod && numericAmount > 0 && (
        <CashPaymentCalculator
          className="cash-payment-calc--embedded"
          payableAmount={numericAmount}
          tendered={cashTendered}
          onTenderedChange={setCashTendered}
          inputRef={cashInputRef}
          precision={selectedMethod?.precision}
          onEnter={() => {
            if (!disabled && !busy) void handleCheckoutSubmit()
          }}
          disabled={busy}
        />
      )}
      {!isCashMethod && Number.isFinite(numericAmount) && numericAmount > 0 && (
        <PaymentAmountReadonlyRow className="cash-payment-calc--embedded" amount={numericAmount} />
      )}
    </div>}

    {insurancePending && <div className="settlement-payment-panel__notice">
      <div className="settlement-payment-panel__notice-copy"><StatusBadge tone="danger">医保接口未对接</StatusBadge>
        <span>当前系统未对接国家/地方医保平台，无法执行医保预结算与统筹个账扣缴。如需继续结算，请切换为「自费结算」。</span></div>
    </div>}

    {unavailableReason && <div className="settlement-payment-panel__notice">
      <div className="settlement-payment-panel__notice-copy"><StatusBadge tone="danger">渠道不可用</StatusBadge>
        <span>【{methodName}】{unavailableReason}。请切换其他支付方式，或联系管理员配置支付渠道。</span></div>
    </div>}

    {paymentRequired && isMethodUnintegrated && <div className="settlement-payment-panel__notice">
      <div className="settlement-payment-panel__notice-copy"><StatusBadge tone="danger">接口未对接</StatusBadge>
        <span>【{methodName}接口未对接】当前系统未配置在线商户支付网关，无法发起在线扫码收款。请切换为现金收款或银行卡。</span></div>
    </div>}

    {/* 保留既有单测识别的医保结算文本 */}
    {insuranceMode && !selectedInsuranceClaim && settlement?.insuranceReady && <div className="settlement-payment-panel__waived">
      <strong>医保结算已完成</strong><span>医保基金 {money(settlement.insuranceAmount ?? 0, settlement.currencyCode)}
        {' · '}个人账户 {money(settlement.personalAccountAmount ?? 0, settlement.currencyCode)}
        {' · '}个人自付待收 {money(settlement.outstandingAmount, settlement.currencyCode)}</span>
    </div>}

    {settlement && !insurancePending && effectiveOutstanding === 0 && !hasPreSettled && <div className="settlement-payment-panel__waived">
      <strong>本次无需收款</strong><span>{insuranceMode ? '医保结算后无个人自付金额。' : '费用已冲抵，结算后直接完成记账。'}</span>
    </div>}

    {activeOrder && (() => {
      const cashOrder = methods.find((value) => value.code === activeOrder.paymentMethodCode)?.tenderType === 'CASH'
      return <div className="settlement-payment-panel__notice">
        <div className="settlement-payment-panel__notice-copy">
          <StatusBadge tone="warning">{activeOrder.statusText ?? activeOrder.status}</StatusBadge>
          <span>支付指令 {activeOrder.orderNo} 已预占 {money(activeOrder.requestedAmount, activeOrder.currencyCode)}，
            {cashOrder && onCancelOrder ? '现金无外部回执可查，请核对实际收款：未收款请取消指令后重新收款。' : '请先查询并恢复，不要重复收款。'}</span>
        </div>
        {cashOrder && onCancelOrder
          ? <Button size="sm" variant="secondary" busy={recoveringOrderId === activeOrder.id}
            busyLabel="正在取消" onClick={() => { void onCancelOrder(activeOrder).catch(() => undefined) }}>取消指令</Button>
          : onRecoverOrder && <Button size="sm" variant="secondary" busy={recoveringOrderId === activeOrder.id}
            busyLabel="正在查询" onClick={() => { void onRecoverOrder(activeOrder).catch(() => undefined) }}>
            {cashOrder ? '查询并恢复' : '查询支付结果'}
          </Button>}
      </div>
    })()}

    {!activeOrder && latestOrder && <div className="settlement-payment-panel__notice">
      <div className="settlement-payment-panel__notice-copy">
        <StatusBadge tone={latestOrder.status === 'SUCCEEDED' ? 'success' : latestOrder.status === 'FAILED' ? 'danger' : 'neutral'}>
          {latestOrder.statusText ?? latestOrder.status}</StatusBadge>
        <span>最近支付指令 {latestOrder.orderNo}</span>
      </div>
    </div>}

    <Button
      ref={submitButtonRef}
      disabled={insuranceMode && isInsuranceSupported && !hasPreSettled ? !settlement || isPreSettlingInsurance : disabled}
      busy={busy || isPreSettlingInsurance}
      busyLabel={isPreSettlingInsurance ? '正在试算医保...' : busyLabel}
      onClick={handleCheckoutSubmit}
    >
      {insurancePending
        ? '医保接口未对接，请改选自费'
        : isMethodUnintegrated
          ? `${methodName}未对接，请改选现金`
          : insuranceMode && isInsuranceSupported && !hasPreSettled
            ? '执行医保预结算 (试算)'
            : insuranceMode && hasPreSettled && chsCashAmount <= 0
              ? '确认医保结算并记账'
              : isChannelMethod
                ? '发起渠道收款'
                : (actionLabel ?? (isCashMethod ? `确认${sceneLabel}并记账` : `发起${sceneLabel}`))}
    </Button>
  </div>
}

function money(value: number, currency: string) {
  return formatAmount(value, currency, { minimumFractionDigits: 2 })
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || Boolean(target.closest('input, textarea, select, [role="textbox"], [role="combobox"], [role="searchbox"]'))
}
