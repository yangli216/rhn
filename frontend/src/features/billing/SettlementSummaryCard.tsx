import { useQuery } from '@tanstack/react-query'
import type { ReceiptView } from '../../shared/api/billingApi'
import type { RhnApi } from '../../shared/rhnApi'
import { Alert, Button, DescriptionList, LoadingState, MetricStrip, StatusBadge } from '../../shared/ui'
import { Icon } from '../../shared/ui/Icon'
import { clockTime } from './RecentSettlements'
import { money } from './BillingShared'

/** 结算成功时由收银面板带出的信息；后端不保存实收与找零，所以只在页面内短暂保留。 */
export interface SettlementSummary {
  settlementId: string
  residentName: string
  encounterNo?: string
  /** 本次所选支付方式名称，用于后端未返回支付方式文本时兜底。 */
  methodName?: string
  /** 现金实收与找零；非现金支付或无需缴款时缺省。 */
  tendered?: number
  change?: number
}

const receiptStatus = (receipts?: ReceiptView[], failed?: boolean) => {
  if (failed) return { tone: 'warning' as const, text: '票据状态查询失败' }
  if (!receipts || receipts.length === 0) return { tone: 'info' as const, text: '电子票据未开具' }
  if (receipts.some((value) => value.status === 'ISSUED')) return { tone: 'success' as const, text: '电子票据已开具' }
  if (receipts.some((value) => value.status === 'REQUESTED')) return { tone: 'info' as const, text: '电子票据开具处理中' }
  return { tone: 'warning' as const, text: '电子票据未开具成功' }
}

/** 收银面板在“未调入患者”状态下展示最近一位患者的结算结果，供收费员边处理票据边核对找零。 */
export function SettlementSummaryCard({ api, summary, onReceipt, onCopy }: {
  api: RhnApi
  summary: SettlementSummary
  onReceipt: (summary: SettlementSummary) => void
  onCopy: (settlementNo: string) => void
}) {
  const settlement = useQuery({
    queryKey: ['billing-settlement-summary', summary.settlementId],
    queryFn: () => api.billing.settlement(summary.settlementId),
  })
  const receipts = useQuery({
    queryKey: ['billing-settlement-summary-receipts', summary.settlementId],
    queryFn: async () => {
      const values = await api.billing.settlementReceipts(summary.settlementId)
      if (!Array.isArray(values)) throw new Error('票据查询返回无效结果')
      return values
    },
  })
  const value = settlement.data
  const currency = value?.currencyCode ?? 'CNY'
  const hasCash = summary.tendered !== undefined
  const receipt = receiptStatus(receipts.data, receipts.isError)
  const settledAt = value?.events.find((event) => event.statusTo === 'SETTLED')?.occurredAt ?? value?.createdAt
  const tenders = value?.tenders.filter((tender) => tender.amount > 0) ?? []

  return <section className="billing-settlement-summary" aria-label="上一位患者结算摘要">
    <header className="billing-settlement-summary__head">
      <div>
        <strong>{summary.residentName || '姓名未提供'}</strong>
        <small>就诊号 {summary.encounterNo || '未登记'}</small>
      </div>
      <StatusBadge tone="success">结算完成</StatusBadge>
    </header>
    {hasCash && <div role="status">
      <MetricStrip label="找零核对" items={[{ label: '找零', value: money(summary.change ?? 0, currency),
        note: `实收 ${money(summary.tendered, currency)}`, tone: 'warning' }]} />
    </div>}
    {settlement.isPending ? <LoadingState label="正在读取结算结果…" />
      : settlement.isError || !value ? <Alert tone="warning" placement="inline">
        结算金额读取失败，请在下方“结算与支付记录”核对。
        <Button size="sm" variant="text" onClick={() => void settlement.refetch()}>重试</Button>
      </Alert>
      : <DescriptionList columns={2} items={[
        { label: '应收合计', value: money(value.netAmount, currency) },
        { label: '医保支付', value: money(value.insuranceAmount, currency) },
        { label: '个人支付', value: money(value.patientAmount, currency) },
        { label: '支付方式', value: tenders.length > 0
          ? tenders.map((tender) => `${tender.tenderTypeText ?? tender.tenderType} ${money(tender.amount, currency)}`).join('、')
          : summary.methodName },
        { label: '结算时间', value: clockTime(settledAt) },
        { label: '结算单号', value: <code>{value.settlementNo}</code> },
      ]} />}
    <footer className="billing-settlement-summary__foot">
      <StatusBadge tone={receipt.tone}>{receipts.isPending ? '正在查询票据…' : receipt.text}</StatusBadge>
      <div className="billing-settlement-summary__actions">
        <Button size="sm" variant="secondary" onClick={() => onReceipt(summary)}>
          <Icon name={receipt.tone === 'success' ? 'check' : 'add'} />
          {receipt.tone === 'success' ? '查看电子票据' : '开具电子票据'}
        </Button>
        <Button size="sm" variant="secondary" disabled={!value} onClick={() => value && onCopy(value.settlementNo)}>
          <Icon name="copy" />复制单号
        </Button>
      </div>
    </footer>
  </section>
}
