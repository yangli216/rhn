import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ClinicalScoreItem, ClinicalScoreSource } from '../../../../shared/api/clinicalAiApi'
import { formatLocaleDateTime } from '../../../../shared/format'
import {
  clinicalScoreShortNames, clinicalScoreStatuses, isSpecialPopulationItem, noAnticoagulationReasonOptions,
} from '../../../../shared/presentation/clinicalScores'
import type { RhnApi } from '../../../../shared/rhnApi'
import {
  Alert, AnchoredPanel, Button, CellStack, DataTable, FormField, IconButton, PanelHead, SegmentedControl, Select, StatusBadge, Tag, tableCellClass,
} from '../../../../shared/ui'
import { mergeScoreLine, scoreLineScaleName } from './clinicalScoreRecordLine'
import {
  isNumericScoreItem, modifiedScoreItems, useClinicalScores, type ClinicalScoreCardState, type ClinicalScoreInputs, type ClinicalScoreValue,
  type NoAnticoagulationReason,
} from './useClinicalScores'
import { clinicalScoreTriggerIndex } from './clinicalScoreTrigger'
import './clinical-scores.css'

type Choice = 'yes' | 'no' | 'pending'
const choiceItems: Array<{ value: Choice; label: string }> = [
  { value: 'yes', label: '有' }, { value: 'no', label: '无' }, { value: 'pending', label: '待确认' },
]
/** Optional special-population items are answered 有/无 only; “not mentioned” is their empty state, not pending. */
const specialChoiceItems = choiceItems.filter(choice => choice.value !== 'pending')

/**
 * Writes the merged record text through the existing AI draft adoption channel. Returns false when the
 * channel refused synchronously; `onApplied` runs only after the editor accepted the change.
 */
export type WriteClinicalScoreRecord = (auxiliaryExaminations: string, onApplied: () => void) => boolean

/**
 * Inline-workspace placement: the summary chip is portalled into the 临床提示 cell of the diagnosis row that
 * triggered the scores, and the full card floats in an anchored panel opened by that chip.
 */
export interface ClinicalScoreChipSurface {
  /** Mount points by diagnosis key (one per diagnosis row). */
  hosts: Record<string, HTMLElement | null>
  /** Diagnosis key of `inputs.diagnoses[i]`, same order and length. */
  keys: string[]
}

export interface ClinicalScoresCardProps {
  api: RhnApi
  encounterId: string
  /** Patient/encounter/session identity; late responses from another identity are discarded. */
  identity: string
  inputs: ClinicalScoreInputs
  /** Current “辅助检查结果” text of the record draft. */
  recordText: string
  disabled: boolean
  onWriteRecord: WriteClinicalScoreRecord
  /** Omit for the standalone panel mode, where the full card renders in place. */
  chipSurface?: ClinicalScoreChipSurface
  debounceMs?: number
}

function choiceOf(value: ClinicalScoreValue): Choice {
  return value === true ? 'yes' : value === false ? 'no' : 'pending'
}

function sourceText(source?: ClinicalScoreSource) {
  if (!source) return ''
  // Source type codes have no server-side name yet; the detail text already names the record section or drug.
  const date = source.occurredAt ? formatLocaleDateTime(source.occurredAt, { year: 'numeric', month: '2-digit', day: '2-digit' }) : ''
  return [source.detail, date].filter(Boolean).join(' · ')
}

function shortName(state: ClinicalScoreCardState) {
  const calculator = state.card.calculator ?? ''
  return clinicalScoreShortNames[calculator] ?? state.card.title ?? calculator
}

/** Summary text of one scale, e.g. “CHA2DS2-VA 4分 · 6项待确认”. */
function scaleSummary(state: ClinicalScoreCardState) {
  const name = shortName(state), card = state.card
  if (card.status === 'UNAVAILABLE') return `${name} 暂不可用`
  if (card.status === 'SPECIAL_POPULATION') return `${name} 特殊人群`
  const score = card.score == null ? `${name} —` : `${name} ${card.score}分`
  return card.status === 'PENDING' && card.pendingCount ? `${score} · ${card.pendingCount}项待确认` : score
}

export function clinicalScoreSummary(cards: ClinicalScoreCardState[]) {
  return cards.map(scaleSummary).join(' | ')
}

/** The chip shows the first primary scale (CHA2DS2-VA → CRB-65 → Centor); HAS-BLED only assists. */
const PRIMARY_SCALES = ['cha2ds2_va', 'crb_65', 'centor']
function primaryScale(cards: ClinicalScoreCardState[]) {
  for (const calculator of PRIMARY_SCALES) {
    const found = cards.find(state => state.card.calculator === calculator)
    if (found) return found
  }
  return cards[0]
}

/** Pending items over all scales. */
function pendingTotal(cards: ClinicalScoreCardState[]) {
  return cards.reduce((sum, state) => sum + (state.card.pendingCount
    ?? (state.card.items ?? []).filter(item => item.pending).length), 0)
}

function itemValue(state: ClinicalScoreCardState, item: ClinicalScoreItem): ClinicalScoreValue {
  const key = item.key ?? ''
  return key in state.values ? state.values[key] : (item.value ?? null)
}

/** Special-population item the record does not mention: grouped and shown as “未提及”, never as pending. */
function isUnmentioned(state: ClinicalScoreCardState, item: ClinicalScoreItem) {
  return isSpecialPopulationItem(state.card.calculator, item.key) && itemValue(state, item) == null && !item.pending
}

/** Items to check: open the item table by default only when something is still pending. */
function hasPendingItems(state: ClinicalScoreCardState) {
  return state.card.status === 'PENDING' || (state.card.items ?? []).some(item => item.pending)
}

function needsAnticoagulationReason(state: ClinicalScoreCardState) {
  return state.card.calculator === 'cha2ds2_va' && state.card.status === 'COMPLETE'
    && (state.card.score ?? 0) >= 2 && !state.card.anticoagulated
}

export function ClinicalScoresCard({ api, encounterId, identity, inputs, recordText, disabled, onWriteRecord, chipSurface, debounceMs }: ClinicalScoresCardProps) {
  const scores = useClinicalScores({ api, encounterId, identity, inputs, enabled: true, debounceMs })
  const [manual, setManual] = useState<{ identity: string; expanded: boolean } | null>(null)
  const [writeError, setWriteError] = useState<{ identity: string; message: string } | null>(null)
  // The doctor's item-table toggles per scale, kept for this encounter only.
  const [itemToggles, setItemToggles] = useState<{ identity: string; open: Record<string, boolean> }>({ identity, open: {} })
  // Once auto-expanded in this encounter, recalculation must not fold the block under the doctor.
  const [autoOpened, setAutoOpened] = useState<string | null>(null)
  // Popover mode: open state lives here, the item state in the hook, so closing the panel loses nothing.
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [chip, setChip] = useState<HTMLButtonElement | null>(null)
  const autoExpand = scores.cards.some(state => state.card.autoExpand)
  if (autoExpand && autoOpened !== identity) setAutoOpened(identity)
  if (!scores.available || !scores.cards.length) return null

  const expanded = manual?.identity === identity ? manual.expanded : autoExpand || autoOpened === identity
  const summary = clinicalScoreSummary(scores.cards)
  const toggles = itemToggles.identity === identity ? itemToggles.open : {}

  const write = (state: ClinicalScoreCardState) => {
    const line = state.card.recordLine
    const calculator = state.card.calculator ?? ''
    const scaleName = line ? scoreLineScaleName(line) : null
    if (!line || !scaleName || disabled) return
    setWriteError(null)
    const merged = mergeScoreLine(recordText, scaleName, line)
    const confirm = () => { void scores.sendFeedback(calculator, { writtenToRecord: true, writtenLine: line }) }
    // The record already holds this exact line: nothing to adopt, only the confirmation is recorded.
    if (merged === recordText) { confirm(); return }
    if (!onWriteRecord(merged, confirm)) setWriteError({ identity, message: '当前病历正在保存或已切换就诊，本次未写入，请稍后重试。' })
  }

  const body = <>
    {scores.error && <Alert placement="inline" tone="warning">{`重新评估失败：${scores.error}；以下为上次结果。`}</Alert>}
    {writeError?.identity === identity && <Alert placement="inline" tone="warning">{writeError.message}</Alert>}
    {scores.cards.map(state => {
      const calculator = state.card.calculator ?? ''
      const itemsOpen = toggles[calculator] ?? hasPendingItems(state)
      return <ScoreBlock key={`${identity}:${calculator}`} state={state} disabled={disabled} itemsOpen={itemsOpen}
        onToggleItems={() => setItemToggles({ identity, open: { ...toggles, [calculator]: !itemsOpen } })}
        onChange={(key, value) => scores.setItem(calculator, key, value)}
        onWrite={() => write(state)}
        onReason={(reason, note) => { void scores.sendFeedback(calculator, { reason, reasonNote: note }) }}
        onRetryFeedback={() => { void scores.sendFeedback(calculator) }} />
    })}
  </>
  const reassess = <Button size="sm" variant="text" busy={scores.assessing} disabled={scores.assessing}
    onClick={() => { void scores.reassess() }}>重新评估</Button>

  if (chipSurface) {
    const index = clinicalScoreTriggerIndex(inputs.diagnoses, scores.cards.map(state => state.card.calculator ?? ''))
    const host = index >= 0 ? chipSurface.hosts[chipSurface.keys[index]] : null
    if (!host) return null
    const close = () => { setPopoverOpen(false); chip?.focus() }
    const pending = pendingTotal(scores.cards)
    const label = scores.assessing ? '评分中…' : scaleSummary(primaryScale(scores.cards))
    return createPortal(<>
      <Button ref={setChip} size="sm" variant="soft" className="clinical-scores__chip"
        aria-haspopup="dialog" aria-expanded={popoverOpen} title={summary}
        aria-label={`临床评分：${summary}${pending ? `（共 ${pending} 项待确认）` : ''}，点击查看`}
        onClick={() => setPopoverOpen(value => !value)}>
        <span className="clinical-scores__chip-text">{label}</span>
        {pending > 0 && <StatusBadge tone="warning" className="clinical-scores__chip-count">{pending}</StatusBadge>}
      </Button>
      {popoverOpen && <AnchoredPanel label="临床评分" anchorRect={chip?.getBoundingClientRect() ?? null} anchorElement={chip}
        width={680} onClose={close} className="clinical-scores-popover">
        <header className="clinical-scores-popover__header">
          <strong>临床评分</strong>
          {reassess}
          <IconButton icon="close" label="关闭临床评分" onClick={close} />
        </header>
        <div className="clinical-scores__body">{body}</div>
      </AnchoredPanel>}
    </>, host)
  }

  return <section className="clinical-scores" aria-label="临床评分">
    <PanelHead level="section" title="临床评分"
      meta={<span className="clinical-scores__summary" title={summary}>{scores.assessing ? `评估中 · ${summary}` : summary}</span>}
      actions={<>
        {reassess}
        <Button size="sm" variant="text" aria-expanded={expanded}
          onClick={() => setManual({ identity, expanded: !expanded })}>{expanded ? '收起' : '展开'}</Button>
      </>} />
    {expanded && <div className="clinical-scores__body">{body}</div>}
  </section>
}

function ScoreBlock({ state, disabled, itemsOpen, onToggleItems, onChange, onWrite, onReason, onRetryFeedback }: {
  state: ClinicalScoreCardState
  disabled: boolean
  itemsOpen: boolean
  onToggleItems: () => void
  onChange: (key: string, value: ClinicalScoreValue) => void
  onWrite: () => void
  onReason: (reason: NoAnticoagulationReason | null, note?: string | null) => void
  onRetryFeedback: () => void
}) {
  const { card } = state
  const [note, setNote] = useState(state.reasonNote ?? '')
  const [specialOpen, setSpecialOpen] = useState(false)
  const status = clinicalScoreStatuses[card.status ?? ''] ?? { label: card.status ?? '—', tone: 'neutral' as const }
  const unavailable = card.status === 'UNAVAILABLE'
  const writable = (card.status === 'COMPLETE' || card.status === 'SPECIAL_POPULATION') && Boolean(card.recordLine)
  const modified = new Set(modifiedScoreItems(state))
  const progress = state.calculating ? '计算中' : state.stale ? '未更新' : ''
  // The written line no longer matches the current result: the draft holds an outdated score.
  const writtenOutdated = state.written && state.writtenLine !== undefined && card.recordLine !== state.writtenLine
  const items = card.items ?? []
  const unmentioned = items.filter(item => isUnmentioned(state, item))
  const listed = items.filter(item => !isUnmentioned(state, item))
  const tableId = useId()
  const row = (item: ClinicalScoreItem) => <ScoreItemRow key={item.key} item={item} state={state}
    modified={modified.has(item.key ?? '')} disabled={disabled} onChange={onChange} />
  const pendingLabel = card.status === 'PENDING' && card.pendingCount ? `${card.pendingCount} 项待确认` : status.label
  return <article className="clinical-scores__scale" aria-label={card.title}>
    <header className="clinical-scores__scale-head">
      <strong className="clinical-scores__scale-title">{card.title}</strong>
      <StatusBadge tone={status.tone}>{pendingLabel}</StatusBadge>
      {progress && <StatusBadge tone={state.stale ? 'warning' : 'info'}><span role="status">{progress}</span></StatusBadge>}
      <span className="clinical-scores__actions">
        {state.written && (writtenOutdated ? <Tag tone="warning">评分已变化，请重新写入</Tag> : <Tag tone="success">已写入草稿</Tag>)}
        {!unavailable && card.score != null && <strong className="clinical-scores__score">{`${card.score} 分`}</strong>}
        {!unavailable && <Button size="sm" variant="secondary" disabled={disabled || !writable || state.calculating || state.stale}
          onClick={onWrite}>写入病历</Button>}
      </span>
    </header>
    {unavailable ? !card.notes?.length && <p className="clinical-scores__conclusion">评分服务暂不可用</p>
      : card.status !== 'PENDING' && card.conclusion && <p className="clinical-scores__conclusion">{card.conclusion}</p>}
    {/* Fixed scale notes (e.g. HAS-BLED, CRB-65) are shown in every status, pending included. */}
    {card.notes?.map(item => <p key={item} className="clinical-scores__note">{item}</p>)}
    {state.feedbackError && <Alert placement="inline" tone="warning">
      {state.feedbackError}<Button size="sm" variant="text" disabled={state.feedbackBusy} onClick={onRetryFeedback}>重试</Button>
    </Alert>}
    {!unavailable && needsAnticoagulationReason(state) && <div className="clinical-scores__reason">
      <span className="clinical-scores__reason-label">未抗凝原因（可选）</span>
      <Select aria-label="未抗凝原因" value={state.reason ?? ''} options={noAnticoagulationReasonOptions} clearable
        disabled={disabled || state.feedbackBusy} placeholder="不填写不影响诊疗"
        onChange={value => onReason((value || null) as NoAnticoagulationReason | null, value === 'OTHER' ? note : null)} />
      {state.reason === 'OTHER' && <>
        <FormField label="其他原因说明">
          <input aria-label="其他原因说明" value={note} maxLength={500} disabled={disabled || state.feedbackBusy}
            onChange={event => setNote(event.target.value)} />
        </FormField>
        <Button disabled={disabled || state.feedbackBusy || note.trim() === (state.reasonNote ?? '').trim()}
          onClick={() => onReason('OTHER', note)}>保存说明</Button>
      </>}
    </div>}
    {!unavailable && !!items.length && <>
      {itemsOpen && <DataTable id={tableId} aria-label={`${card.title}条目`} className="clinical-scores__items">
        <thead><tr><th>条目</th><th className={`${tableCellClass('numeric')} clinical-scores__col-points`}>分值</th>
          <th className="clinical-scores__col-judge">判定</th></tr></thead>
        <tbody>
          {listed.map(row)}
          {!!unmentioned.length && <tr className="clinical-scores__special-group">
            <td colSpan={3}>
              <Button size="sm" variant="text" aria-expanded={specialOpen} onClick={() => setSpecialOpen(open => !open)}>
                {`特殊人群（未提及 ${unmentioned.length} 项）`}</Button>
            </td>
          </tr>}
          {specialOpen && unmentioned.map(row)}
        </tbody>
      </DataTable>}
      <div className="clinical-scores__items-toggle">
        <Button size="sm" variant="text" aria-expanded={itemsOpen} aria-controls={tableId} onClick={onToggleItems}>
          {itemsOpen ? '收起条目' : `核对条目（${items.length}）`}</Button>
      </div>
    </>}
  </article>
}

function ScoreItemRow({ item, state, modified, disabled, onChange }: {
  item: ClinicalScoreItem
  state: ClinicalScoreCardState
  modified: boolean
  disabled: boolean
  onChange: (key: string, value: ClinicalScoreValue) => void
}) {
  const key = item.key ?? ''
  const value = itemValue(state, item)
  const numeric = isNumericScoreItem(state.card.calculator ?? '', key, value ?? state.prefill[key])
  const special = isSpecialPopulationItem(state.card.calculator, key)
  const unmentioned = isUnmentioned(state, item)
  const source = unmentioned ? '未提及' : sourceText(item.source ?? state.sources[key]) || '来源：无记录'
  return <tr>
    <td>
      <CellStack primary={<span className="clinical-scores__item-label">{item.label}
        {special && value === true && <Tag tone="warning">特殊人群</Tag>}
        {item.modifiable && <Tag tone="info">可纠正</Tag>}
        {modified && <Tag tone="warning">医生修改</Tag>}
      </span>} secondary={source} />
    </td>
    <td className={tableCellClass('numeric')}>{item.points ?? 0}</td>
    <td className="clinical-scores__col-judge">
      <div className="clinical-scores__judge">
        {numeric ? <span>{value == null ? '待确认' : String(value)}</span>
          : <SegmentedControl<Choice> label={`${item.label}判定`} value={choiceOf(value)}
            items={(special ? specialChoiceItems : choiceItems).map(choice => ({ ...choice, disabled }))}
            onChange={choice => onChange(key, choice === 'yes' ? true : choice === 'no' ? false : null)} />}
      </div>
    </td>
  </tr>
}
