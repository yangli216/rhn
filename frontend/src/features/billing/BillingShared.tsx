import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { BillingWorkItem, Invoice, Payment, ReceiptView } from '../../shared/api/billingApi'
import { formatTime } from '../../shared/format'
import { EmptyState, ListItemButton, Panel, PanelHead, SearchField, SelectableList, StatusBadge } from '../../shared/ui'
import { formatAmount } from '../../shared/utils/precision'
import { businessToday, isoToBusinessWallTime } from '../../shared/businessTime'

export function billingTone(status?: string) {
  if (status === 'SETTLED' || status === 'MATCHED' || status === 'CONFIRMED') return 'success' as const
  if (status === 'PENDING_REFUND' || status === 'MISMATCH' || status === 'ORPHAN_CHARGE') return 'danger' as const
  if (status === 'PENDING_PAYMENT' || status === 'PENDING_INVOICE' || status === 'UNCHARGED'
    || status === 'CALCULATED') return 'warning' as const
  return 'info' as const
}

export function money(value?: number, currency = 'CNY') {
  return formatAmount(value ?? 0, currency, { minimumFractionDigits: 2 })
}

function patientDemographics(item: BillingWorkItem) {
  const gender = item.genderText ?? ''
  const birth = item.birthDate ? new Date(`${item.birthDate}T00:00:00`) : null
  const today = new Date()
  let age = birth && !Number.isNaN(birth.getTime()) ? today.getFullYear() - birth.getFullYear() : undefined
  if (birth && age !== undefined && (today.getMonth() < birth.getMonth()
    || today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate())) age -= 1
  return [gender, age !== undefined && age >= 0 ? `${age}岁` : ''].filter(Boolean).join(' · ')
}

export function formatRegistrationTime(registeredAt?: string, referenceDate: Date = new Date()) {
  if (!registeredAt) return ''
  const d = new Date(registeredAt)
  if (Number.isNaN(d.getTime())) return ''
  const wall = isoToBusinessWallTime(d)
  const isCurrentYear = wall.slice(0, 4) === businessToday(referenceDate).slice(0, 4)
  const month = wall.slice(5, 7)
  const date = wall.slice(8, 10)
  const hours = wall.slice(11, 13)
  const minutes = wall.slice(14, 16)
  if (isCurrentYear) {
    return `${month}/${date} ${hours}:${minutes}`
  }
  const year = wall.slice(0, 4)
  return `${year}/${month}/${date} ${hours}:${minutes}`
}

export function formatBillingQueueSubtitle(item: BillingWorkItem, referenceDate: Date = new Date()) {
  const parts: string[] = []
  const demographics = patientDemographics(item)
  if (demographics) parts.push(demographics)
  if (item.departmentName) parts.push(item.departmentName)
  const time = formatRegistrationTime(item.registeredAt, referenceDate)
  if (time) parts.push(time)
  return parts.join(' · ')
}

export function BillingQueue({
  title,
  header,
  className = '',
  items,
  selectedId,
  onSelect,
  emptyTitle,
  emptyCopy,
  searchInputRef,
  keyword: controlledKeyword,
  onKeywordChange,
  showSearch = true,
  action,
  openOnDoubleClick = false,
  serverFiltered = false,
  toolbar,
  footer,
  embedded = false,
}: {
  title?: string
  header?: ReactNode
  className?: string
  items: BillingWorkItem[]
  selectedId: string
  onSelect: (encounterId: string) => void
  emptyTitle: string
  emptyCopy: string
  searchInputRef?: RefObject<HTMLInputElement | null>
  keyword?: string
  onKeywordChange?: (value: string) => void
  showSearch?: boolean
  action?: ReactNode
  /** 单击仅高亮，双击或高亮后按 Enter 才调用 onSelect 载入；方向键只移动高亮。默认保持单击即选。 */
  openOnDoubleClick?: boolean
  /** 关键字由服务端过滤：不再本地过滤，且无结果时仍保留搜索框。默认 false，保持本地过滤。 */
  serverFiltered?: boolean
  /** 标题与搜索框之间的筛选区（如日期范围）。 */
  toolbar?: ReactNode
  /** 列表下方固定区域（如分页）。 */
  footer?: ReactNode
  /** 放进 WorkspacePane 使用：不自带 Panel 外框与标题，由外层面板提供头、尾与高度；列表在内部滚动。 */
  embedded?: boolean
}) {
  const [highlightedId, setHighlightedId] = useState('')
  const [previousSelectedId, setPreviousSelectedId] = useState(selectedId)
  if (previousSelectedId !== selectedId) {
    setPreviousSelectedId(selectedId)
    setHighlightedId('')
  }
  const listRef = useRef<HTMLDivElement>(null)
  const [internalKeyword, setInternalKeyword] = useState('')
  const keyword = controlledKeyword ?? internalKeyword
  const setKeyword = onKeywordChange ?? setInternalKeyword

  const filteredItems = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    if (!q || serverFiltered) return items
    return items.filter((item) => {
      const name = (item.residentName || '').toLowerCase()
      const encNo = (item.encounterNo || '').toLowerCase()
      const healthNo = (item.healthRecordNo || '').toLowerCase()
      const resId = (item.residentId || '').toLowerCase()
      return name.includes(q) || encNo.includes(q) || healthNo.includes(q) || resId.includes(q)
    })
  }, [items, keyword, serverFiltered])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!filteredItems.length) return
    const currentIdx = filteredItems.findIndex((item) => item.encounterId === selectedId)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      const nextIdx = currentIdx < filteredItems.length - 1 ? currentIdx + 1 : 0
      onSelect(filteredItems[nextIdx].encounterId)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      const prevIdx = currentIdx > 0 ? currentIdx - 1 : filteredItems.length - 1
      onSelect(filteredItems[prevIdx].encounterId)
    } else if (e.key === 'Enter') {
      if (currentIdx >= 0) {
        onSelect(filteredItems[currentIdx].encounterId)
      } else if (filteredItems.length > 0) {
        onSelect(filteredItems[0].encounterId)
      }
    } else if (e.key === 'Escape') {
      setKeyword('')
    }
  }

  const effectiveHighlightId = openOnDoubleClick
    && filteredItems.some((item) => item.encounterId === highlightedId) ? highlightedId : ''

  const handleRowKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!openOnDoubleClick) return
    if (event.key === 'Enter') {
      event.preventDefault()
      onSelect(filteredItems[index].encounterId)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = event.key === 'ArrowDown'
        ? (index < filteredItems.length - 1 ? index + 1 : 0)
        : (index > 0 ? index - 1 : filteredItems.length - 1)
      setHighlightedId(filteredItems[next].encounterId)
      listRef.current?.querySelectorAll('button')[next]?.focus()
    }
  }

  const Frame = embedded ? 'div' : Panel
  return <Frame className={embedded ? `billing-queue-embedded ${className}`.trim() : `billing-queue ${className}`.trim()}>
    {!embedded && (header ?? (title ? <PanelHead title={title} actions={action} /> : null))}
    {toolbar}
    {showSearch && (items.length > 0 || serverFiltered) && (
      <div className="billing-queue-search">
        <SearchField inputRef={searchInputRef} label="收费队列" placeholder="搜索姓名/就诊号/档案号 (F1)"
          value={keyword} onChange={setKeyword} onKeyDown={handleKeyDown} />
      </div>
    )}
    {!items.length ? (
      <EmptyState icon="tasks" tone="neutral" title={emptyTitle} copy={emptyCopy} />
    ) : !filteredItems.length ? (
      <EmptyState icon="search" tone="neutral" title="无匹配患者" copy="未找到匹配该关键字的待收费记录。" />
    ) : (
      <>
      {openOnDoubleClick && <p className="billing-queue-hint">双击患者行调入</p>}
      <SelectableList ref={listRef} label={title || '收费队列'} className="billing-queue-list">
        {filteredItems.map((item, index) => {
          const isSelected = item.encounterId === selectedId
          const isHighlighted = openOnDoubleClick && item.encounterId === effectiveHighlightId && !isSelected
          return (
            <ListItemButton
              key={item.encounterId}
              plain
              title={item.residentName || '姓名未提供'}
              badge={<StatusBadge tone={billingTone(item.status)}>{item.statusText ?? item.status}</StatusBadge>}
              meta={formatBillingQueueSubtitle(item) || '暂无就诊信息'}
              selected={isSelected}
              highlighted={isHighlighted}
              className={isSelected ? 'is-active' : undefined}
              aria-label={`${item.residentName || '患者'}，${item.statusText ?? item.status}`}
              aria-selected={openOnDoubleClick ? item.encounterId === effectiveHighlightId : undefined}
              onSelect={() => (openOnDoubleClick ? setHighlightedId(item.encounterId) : onSelect(item.encounterId))}
              onDoubleClick={openOnDoubleClick ? () => onSelect(item.encounterId) : undefined}
              onKeyDown={(event) => handleRowKeyDown(event, index)}
            />
          )
        })}
      </SelectableList>
      </>
    )}
    {footer}
  </Frame>
}

export function waitingDuration(value?: string) {
  if (!value) return '--'
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000))
  if (!Number.isFinite(minutes)) return '--'
  if (minutes < 60) return `${minutes} 分钟`
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
}

export function BillingTimeline({ invoices, payments, receipts = [], currency, onViewReceipt }: {
  invoices: Invoice[]
  payments: Payment[]
  receipts?: ReceiptView[]
  currency: string
  onViewReceipt?: (receipt: ReceiptView) => void
}) {
  const items = [
    ...invoices.map((invoice) => ({
      id: `I-${invoice.id}`,
      at: invoice.issuedAt,
      type: invoice.invoiceType === 'CREDIT' ? '贷项凭证' : '结算凭证',
      code: invoice.invoiceNo,
      amount: invoice.netAmount,
      tone: invoice.invoiceType === 'CREDIT' ? 'warning' as const : 'info' as const,
      receipt: undefined as ReceiptView | undefined,
    })),
    ...payments.map((payment) => ({
      id: `P-${payment.id}`,
      at: payment.paidAt,
      type: payment.paymentType === 'REFUND' ? '退款冲正' : '支付完成',
      code: payment.paymentNo,
      amount: payment.paymentType === 'REFUND' ? -payment.amount : payment.amount,
      tone: payment.paymentType === 'REFUND' ? 'danger' as const : 'success' as const,
      receipt: undefined as ReceiptView | undefined,
    })),
    ...receipts.map((receipt) => ({
      id: `R-${receipt.id}`,
      at: receipt.issuedAt || receipt.createdAt,
      type: receipt.status === 'RED_FLUSHED' ? '电子票据冲红' : receipt.status === 'VOIDED' ? '电子票据作废' : '财政电子票据',
      code: receipt.fiscalNumber || receipt.receiptNo,
      amount: receipt.amount,
      tone: receipt.status === 'RED_FLUSHED' ? 'danger' as const : receipt.status === 'VOIDED' ? 'neutral' as const : 'success' as const,
      receipt,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at))

  return (
    <section className="billing-timeline">
      <header>
        <h3>结算与支付记录</h3>
        <span>{items.length} 条</span>
      </header>
      {!items.length ? (
        <p>当前账户暂无结算和支付记录。</p>
      ) : (
        <ol>
          {items.map((item) => (
            <li key={item.id} className={item.receipt ? 'is-receipt-item' : ''}>
              <span className={`billing-timeline__dot is-${item.tone}`} />
              <div>
                <strong>{item.type}</strong>
                <code>{item.code}</code>
                <small>{formatTime(item.at)}</small>
              </div>
              <div className="billing-timeline__right">
                <b>{money(item.amount, currency)}</b>
                {item.receipt && onViewReceipt && (
                  <button
                    type="button"
                    className="billing-timeline__view-btn"
                    onClick={() => onViewReceipt(item.receipt!)}
                    aria-label={`查看发票 ${item.code}`}
                  >
                    查看发票
                  </button>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
