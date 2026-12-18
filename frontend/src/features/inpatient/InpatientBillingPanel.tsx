import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type {
  InpatientBillingAccount,
  InpatientCostLine,
  InpatientDailyStatement,
  InpatientEpisode,
} from '../../shared/api/inpatientApi'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { useCashierPaymentMethods } from '../../shared/billing/useCashierPaymentMethods'
import {
  Alert, Button, CellStack, DataTable, DatePicker, EmptyState, FormField, LoadingState, MetricStrip, PanelHead, Select,
  StatChips, StatusBadge, TableShell, UnitNumberInput, tableCellClass,
} from '../../shared/ui'
import { WorkspaceColumns, WorkspacePane } from '../../shared/ui/templates/PageTemplates'
import { inpatientBillingStatusPresentation } from '../../shared/presentation'
import { formatAmount, formatNumber } from '../../shared/utils/precision'
import { formatDateKey } from '../../shared/utils/dateRange'
import { formatDateTimeParts } from '../../shared/format'
import { BUSINESS_TIME_ZONE } from '../../shared/businessTime'

export function InpatientBillingPanel({ api, clinicalContext, episode, view = 'full', readOnly = false }: {
  api: RhnApi
  clinicalContext?: ClinicalContext
  episode: InpatientEpisode
  view?: 'full' | 'deposits'
  readOnly?: boolean
}) {
  if (readOnly) {
    return <ReadOnlyBillingPanel api={api} episode={episode} view={view} />
  }
  return <InteractiveBillingPanel api={api} clinicalContext={clinicalContext} episode={episode} view={view} />
}

function ReadOnlyBillingPanel({ api, episode, view }: {
  api: RhnApi
  episode: InpatientEpisode
  view: 'full' | 'deposits'
}) {
  const [businessDate, setBusinessDate] = useState(today())
  const [costLinesOpen, setCostLinesOpen] = useState(false)
  const billing = useQuery({
    queryKey: ['inpatient-billing', episode.id],
    queryFn: () => api.inpatient.billing(episode.id),
  })
  const dailyStatement = useQuery({
    queryKey: ['inpatient-daily-statement', episode.id, businessDate],
    queryFn: () => api.inpatient.dailyStatement(episode.id, businessDate),
    enabled: view === 'full',
  })
  const account = billing.isFetching || billing.isError ? undefined : billing.data
  const settlement = account?.financialSettlement
  const statusBadge = account && inpatientBillingStatusPresentation(settlement, account.paymentDue)
  const title = view === 'deposits' ? '预交金账户' : '费用账卡'

  return <BillingShellFrame title={title} billing={billing} account={account}
    actions={<><StatusBadge tone="neutral">只读查看</StatusBadge>
      {statusBadge && <StatusBadge tone={statusBadge.tone}>{statusBadge.label}</StatusBadge>}</>}>
    {account && <>
      <BillingAccountMetrics account={account} view={view} />
      <DepositsHistorySection account={account} />
      {view === 'deposits' && settlement && <Alert tone="info" placement="inline">结算单 {settlement.settlementNo} 已自动使用预交金
        {' '}{money(settlement.prepaymentAmount, settlement.currencyCode)}。</Alert>}
      {view === 'full' && <>
        <DailyStatementSection account={account} dailyStatement={dailyStatement}
          businessDate={businessDate} onDateChange={setBusinessDate} />
        <CostLinesSection account={account} open={costLinesOpen} onToggle={() => setCostLinesOpen((v) => !v)} />
      </>}
    </>}
  </BillingShellFrame>
}

function InteractiveBillingPanel({ api, clinicalContext, episode, view = 'full' }: {
  api: RhnApi
  clinicalContext?: ClinicalContext
  episode: InpatientEpisode
  view?: 'full' | 'deposits'
}) {
  const queryClient = useQueryClient()
  const [amount, setAmount] = useState('')
  const [chosenPaymentMethod, setPaymentMethodCode] = useState('')
  const paymentMethods = useCashierPaymentMethods(api, clinicalContext)
  const paymentMethodOptions = paymentMethods.options.map((item) => ({ value: item.code, label: item.name }))
  const paymentMethodCode = chosenPaymentMethod || paymentMethodOptions[0]?.value || ''
  const [businessDate, setBusinessDate] = useState(today())
  const [costLinesOpen, setCostLinesOpen] = useState(false)
  const billing = useQuery({
    queryKey: ['inpatient-billing', episode.id],
    queryFn: () => api.inpatient.billing(episode.id),
  })
  const deposit = useMutation({
    mutationFn: () => api.inpatient.registerDeposit(episode.id, {
      paymentNo: `IPD-${episode.id}-${Date.now()}`,
      amount: Number(amount),
      currencyCode: billing.data?.currencyCode ?? 'CNY',
      paymentMethodCode,
      description: `${episode.residentName}住院预交金`,
    }),
    onSuccess: async (value) => {
      setAmount('')
      queryClient.setQueryData(['inpatient-billing', episode.id], value.account)
      await queryClient.invalidateQueries({ queryKey: ['inpatient-billing', episode.id] })
    },
  })
  const dailyStatement = useQuery({
    queryKey: ['inpatient-daily-statement', episode.id, businessDate],
    queryFn: () => api.inpatient.dailyStatement(episode.id, businessDate),
    enabled: view === 'full',
  })
  const postBedDays = useMutation({
    mutationFn: () => api.inpatient.postBedDays(episode.id, {
      throughDate: today(), currencyCode: billing.data?.currencyCode ?? 'CNY',
      commandCode: `IP-BED-${crypto.randomUUID()}`,
    }),
    onSuccess: async (value) => {
      queryClient.setQueryData(['inpatient-billing', episode.id], value.account)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['inpatient-billing', episode.id] }),
        queryClient.invalidateQueries({ queryKey: ['inpatient-daily-statement', episode.id] }),
      ])
    },
  })
  const finalSettlement = useMutation({
    mutationFn: () => api.inpatient.finalSettlement(episode.id, {
      invoiceNo: `IP-${episode.episodeNo}-${Date.now()}`,
      currencyCode: billing.data?.currencyCode ?? 'CNY',
      terminalCode: 'INPATIENT-WORKSPACE', commandCode: `IP-SETTLE-${crypto.randomUUID()}`,
    }),
    onSuccess: async (value) => {
      queryClient.setQueryData(['inpatient-billing', episode.id], value.account)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['inpatient-billing', episode.id] }),
        queryClient.invalidateQueries({ queryKey: ['inpatient-daily-statement', episode.id] }),
      ])
    },
  })
  const collectFinalPayment = useMutation({
    mutationFn: () => {
      const settlement = billing.data?.financialSettlement
      if (!settlement) throw new Error('请先生成住院结算单')
      return api.inpatient.collectFinalPayment(episode.id, {
        expectedRevision: settlement.revision, commandCode: `IP-PAY-${crypto.randomUUID()}`,
        paymentMethodCode, amount: settlement.outstandingAmount,
        currencyCode: settlement.currencyCode, description: `${episode.residentName}住院结算补缴`,
      })
    },
    onSuccess: async (value) => {
      queryClient.setQueryData(['inpatient-billing', episode.id], value.account)
      await queryClient.invalidateQueries({ queryKey: ['inpatient-billing', episode.id] })
    },
  })
  const refundSurplus = useMutation({
    mutationFn: () => {
      const settlement = billing.data?.financialSettlement
      if (!settlement) throw new Error('请先生成住院结算单')
      return api.inpatient.refundSurplus(episode.id, {
        expectedRevision: settlement.revision, commandCode: `IP-REF-${crypto.randomUUID()}`,
        amount: settlement.refundableAmount, currencyCode: settlement.currencyCode,
        reason: `${episode.residentName}住院结算退还预交金余额`,
      })
    },
    onSuccess: async (value) => {
      queryClient.setQueryData(['inpatient-billing', episode.id], value.account)
      await queryClient.invalidateQueries({ queryKey: ['inpatient-billing', episode.id] })
    },
  })
  const account = billing.isFetching || billing.isError ? undefined : billing.data
  const settlement = account?.financialSettlement
  const validAmount = Number.isFinite(Number(amount)) && Number(amount) > 0 && Boolean(paymentMethodCode)

  const statusBadge = account && inpatientBillingStatusPresentation(settlement, account.paymentDue)
  const title = view === 'deposits' ? '预交金账户' : '费用与结算'

  return <BillingShellFrame title={title} billing={billing} account={account}
    actions={statusBadge && <StatusBadge tone={statusBadge.tone}>{statusBadge.label}</StatusBadge>}>
    {account && <>
      <BillingAccountMetrics account={account} view={view} />
      {episode.status === 'ADMITTED' && <form className="ui-query-filters" onSubmit={(event) => {
        event.preventDefault(); if (validAmount) deposit.mutate()
      }}>
        <FormField label="预交金额"><UnitNumberInput value={amount} unit="元" unitReadOnly min={0} step="0.01"
          placeholder="0.00" onValueChange={setAmount} /></FormField>
        <FormField label="支付方式"><Select value={paymentMethodCode} options={paymentMethodOptions}
          searchable={false} clearable={false} onChange={setPaymentMethodCode} /></FormField>
        <div className="ui-query-filters__actions">
          <Button type="submit" variant="secondary" busy={deposit.isPending} disabled={!validAmount}>收取预交金</Button>
        </div>
      </form>}
      {deposit.error && <Alert>{errorMessage(deposit.error)}</Alert>}
      <DepositsHistorySection account={account} />
      {view === 'deposits' && settlement && <Alert tone="info" placement="inline">结算单 {settlement.settlementNo} 已自动使用预交金
        {' '}{money(settlement.prepaymentAmount, settlement.currencyCode)}。</Alert>}
      {view === 'full' && <>
      {episode.status === 'ADMITTED' && <section aria-label="床日记账">
        <PanelHead level="section" title="床日记账" meta="入院日计费，出院日不重复；同日入出院计 1 个床日"
          actions={<Button size="sm" variant="secondary" busy={postBedDays.isPending}
            onClick={() => postBedDays.mutate()}>床日记账至今日</Button>} />
      </section>}
      {episode.status === 'DISCHARGED' && !settlement && <section aria-label="出院结算">
        <PanelHead level="section" title="出院结算"
          meta={`可用预交金 ${money(account.depositAmount, account.currencyCode)} 将默认优先参与本次结算。`}
          actions={<Button size="sm" busy={finalSettlement.isPending}
            onClick={() => finalSettlement.mutate()}>生成结算单并自动抵扣预交金</Button>} />
      </section>}
      {postBedDays.data && <Alert tone="success">床日记账完成：新增 {postBedDays.data.createdCount} 天，
        已存在 {postBedDays.data.existingCount} 天。</Alert>}
      {postBedDays.error && <Alert>{errorMessage(postBedDays.error)}</Alert>}
      {finalSettlement.data && <Alert tone="success">结算单 {finalSettlement.data.settlementNo} 已生成，预交金抵扣
        {' '}{money(finalSettlement.data.prepaymentAmount, finalSettlement.data.currencyCode)}，
        尚待支付 {money(finalSettlement.data.outstandingAmount, finalSettlement.data.currencyCode)}。</Alert>}
      {finalSettlement.error && <Alert>{errorMessage(finalSettlement.error)}</Alert>}
      {episode.status === 'DISCHARGED' && settlement && <section aria-label="出院费用结算处理">
        <PanelHead level="section" title="出院结算" meta={`结算单 ${settlement.settlementNo}`}
          actions={<>
            {settlement.financialStatus === 'PENDING_PAYMENT' && <Button size="sm"
              busy={collectFinalPayment.isPending} onClick={() => collectFinalPayment.mutate()}>
              补缴 {money(settlement.outstandingAmount, settlement.currencyCode)}</Button>}
            {settlement.financialStatus === 'PENDING_REFUND' && <Button size="sm" variant="secondary"
              busy={refundSurplus.isPending} onClick={() => refundSurplus.mutate()}>
              退还预交金余额 {money(settlement.refundableAmount, settlement.currencyCode)}</Button>}
          </>} />
        {settlement.financialStatus === 'PENDING_PAYMENT' && <div className="ui-query-filters">
          <FormField label="补缴方式"><Select value={paymentMethodCode} options={paymentMethodOptions}
            searchable={false} clearable={false} onChange={setPaymentMethodCode} /></FormField>
        </div>}
        {settlement.financialStatus === 'SETTLED' && <EmptyState size="inline" icon="success"
          title="费用、支付及预交金余额均已核对完成。" />}
      </section>}
      {collectFinalPayment.data && <Alert tone="success">补缴已落账，当前状态：
        {collectFinalPayment.data.settlement.financialStatusText ?? collectFinalPayment.data.settlement.financialStatus}。</Alert>}
      {refundSurplus.data && <Alert tone="success">预交金余额已退还，当前状态：
        {refundSurplus.data.settlement.financialStatusText ?? refundSurplus.data.settlement.financialStatus}。</Alert>}
      {collectFinalPayment.error && <Alert>{errorMessage(collectFinalPayment.error)}</Alert>}
      {refundSurplus.error && <Alert>{errorMessage(refundSurplus.error)}</Alert>}
      <DailyStatementSection account={account} dailyStatement={dailyStatement}
        businessDate={businessDate} onDateChange={setBusinessDate} />
      <CostLinesSection account={account} open={costLinesOpen} onToggle={() => setCostLinesOpen((value) => !value)} />
      </>}
    </>}
  </BillingShellFrame>
}

function BillingShellFrame({ title, actions, billing, account, children }: {
  title: string
  actions?: ReactNode
  billing: UseQueryResult<InpatientBillingAccount>
  account?: InpatientBillingAccount
  children: ReactNode
}) {
  return <WorkspaceColumns flush columns="minmax(0, 1fr)">
    <WorkspacePane embedded label={title} header={<PanelHead title={title} actions={actions} />}>
      {billing.isPending || billing.isFetching ? <LoadingState label="正在汇总住院费用…" /> : billing.error ? <>
        <Alert>{errorMessage(billing.error)}</Alert>
        <Button variant="secondary" onClick={() => void billing.refetch()}>重新读取住院费用</Button>
      </> : account && children}
    </WorkspacePane>
  </WorkspaceColumns>
}

function BillingAccountMetrics({ account, view }: { account: InpatientBillingAccount; view: 'full' | 'deposits' }) {
  return <MetricStrip label={view === 'deposits' ? '住院预交金汇总' : '住院费用汇总'} items={[
    ...(view === 'full' ? [
      { label: '已记账费用', value: money(account.postedChargeAmount, account.currencyCode) },
      { label: '预计医嘱', value: money(account.estimatedOrderAmount, account.currencyCode) },
      { label: '未记账床位', value: money(account.estimatedBedAmount, account.currencyCode) },
    ] : []),
    { label: '可用预交金', value: money(account.depositAmount, account.currencyCode) },
    { label: '预计费用合计', value: money(account.estimatedTotalAmount, account.currencyCode) },
    { label: '预计待结', value: money(account.estimatedOutstandingAmount, account.currencyCode),
      tone: account.paymentDue ? 'warning' : undefined },
  ]} />
}

function DepositsHistorySection({ account }: { account: InpatientBillingAccount }) {
  return <section aria-label="预交金记录">
    <PanelHead level="section" title="预交金记录"
      meta={`共 ${account.deposits?.length ?? 0} 笔 · 结算时按缴纳时间顺序抵扣`} />
    {!account.deposits?.length ? <EmptyState size="compact" title="暂无预交金记录" />
      : <TableShell scrollLabel="预交金记录明细">
        <DataTable aria-label="预交金记录明细">
          <thead><tr><th>缴纳时间 / 凭证号</th><th>支付方式</th>
            <th className={tableCellClass('numeric')}>原金额</th><th className={tableCellClass('numeric')}>已抵扣</th>
            <th className={tableCellClass('numeric')}>已退款</th><th className={tableCellClass('numeric')}>可用余额</th></tr></thead>
          <tbody>{account.deposits.map((item) => <tr key={item.paymentId}>
            <td><CellStack primary={dateTime(item.paidAt)} secondary={item.paymentNo} mono /></td>
            <td>{item.paymentMethodCodeText ?? item.paymentMethodCode}</td>
            <td className={tableCellClass('numeric')}>{money(item.originalAmount, item.currencyCode)}</td>
            <td className={tableCellClass('numeric')}>{money(item.allocatedAmount, item.currencyCode)}</td>
            <td className={tableCellClass('numeric')}>{money(item.refundedAmount, item.currencyCode)}</td>
            <td className={tableCellClass('numeric')}>{money(item.availableAmount, item.currencyCode)}</td>
          </tr>)}</tbody>
        </DataTable>
      </TableShell>}
  </section>
}

function DailyStatementSection({ account, dailyStatement, businessDate, onDateChange }: {
  account: InpatientBillingAccount
  dailyStatement: UseQueryResult<InpatientDailyStatement>
  businessDate: string
  onDateChange: (value: string) => void
}) {
  return <section aria-label="患者日清单">
    <PanelHead level="section" title="患者日清单"
      actions={<div className="inpatient-billing-date"><DatePicker aria-label="日清单日期" value={businessDate} max={today()}
        onChange={(value) => { if (value) onDateChange(value) }} /></div>} />
    {dailyStatement.isPending || dailyStatement.isFetching ? <LoadingState label="正在读取日清单…" />
      : dailyStatement.error ? <><Alert>{errorMessage(dailyStatement.error)}</Alert>
        <Button variant="secondary" onClick={() => void dailyStatement.refetch()}>重新读取日清单</Button></>
        : dailyStatement.data && <>
          <StatChips items={[
            { label: '已记账', value: money(dailyStatement.data.postedAmount, account.currencyCode) },
            { label: '预计', value: money(dailyStatement.data.estimatedAmount, account.currencyCode) },
            ...dailyStatement.data.categorySummaries.map((item) => ({
              label: item.categoryName, value: money(item.amount, account.currencyCode) })),
          ]} />
          {dailyStatement.data.lines.length === 0 ? <EmptyState size="compact" title="当日暂无费用事项" />
            : <CostLineTable label="日清单明细" lines={dailyStatement.data.lines} accountLines={account.costLines} />}
        </>}
  </section>
}

function CostLinesSection({ account, open, onToggle }: {
  account: InpatientBillingAccount
  open: boolean
  onToggle: () => void
}) {
  if (account.costLines.length === 0) return null
  return <section aria-label="费用明细">
    <PanelHead level="section" title="费用明细" meta={`${account.costLines.length} 项`}
      actions={<Button size="sm" variant="text" onClick={onToggle}>
        {open ? '收起费用明细' : `查看费用明细（${account.costLines.length} 项）`}</Button>} />
    {open && <CostLineTable label="费用明细列表" lines={account.costLines} accountLines={account.costLines} />}
  </section>
}

function CostLineTable({ label, lines, accountLines }: {
  label: string
  lines: InpatientCostLine[]
  accountLines: InpatientCostLine[]
}) {
  const posted = new Map(accountLines.filter((line) => line.posted && line.sourceId).map((line) => [line.sourceId, line]))
  return <TableShell scrollLabel={label}>
    <DataTable aria-label={label}>
      <thead><tr><th>项目</th><th>费用来源与时间</th><th className={tableCellClass('numeric')}>数量</th>
        <th className={tableCellClass('numeric')}>金额</th></tr></thead>
      <tbody>{lines.map((line, index) => {
        const original = line.reversesChargeItemId ? posted.get(line.reversesChargeItemId) : undefined
        const reversal = line.sourceType === 'MEDICATION_RETURN' || Boolean(line.reversesChargeItemId)
        const detail = original ? `原收费 ${dateTime(original.occurredAt)} · ${money(original.totalAmount, original.currencyCode)}`
          : reversal ? '未找到原收费明细' : undefined
        return <tr key={`${line.sourceType}-${line.sourceId ?? index}`}>
          <td><CellStack primary={line.itemName} secondary={line.category === 'BED' ? undefined : line.itemCode} /></td>
          <td><CellStack primary={`${costSource(line)} · ${dateTime(line.occurredAt)}`} secondary={detail} /></td>
          <td className={tableCellClass('numeric')}>{formatNumber(line.quantity, { maximumFractionDigits: 8 })} {line.unitCode ?? ''}</td>
          <td className={tableCellClass('numeric')}>{money(line.totalAmount, line.currencyCode)}</td>
        </tr>
      })}</tbody>
    </DataTable>
  </TableShell>
}

function costSource(line: InpatientCostLine) {
  if (line.sourceType === 'MEDICATION_RETURN') return '退药冲销'
  if (line.sourceType === 'MEDICATION_DISPENSE') return '发药记账'
  if (line.reversesChargeItemId) return '费用冲销'
  return line.statusText ?? (line.posted ? '已记账' : '预计')
}

function money(value: number, currency: string) {
  return formatAmount(value, currency, { minimumFractionDigits: 2 })
}

function dateTime(value: string) {
  return formatDateTimeParts(new Date(value), {
    timeZone: BUSINESS_TIME_ZONE, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

function today() {
  return formatDateKey(new Date(), BUSINESS_TIME_ZONE)
}
