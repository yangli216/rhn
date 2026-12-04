import { StatusBadge } from '../../../shared/ui'
import type { SemanticTone } from '../../../shared/presentation'

export type VitalKpiKind = 'temp' | 'hr' | 'spo2' | 'bp'

const TONE_BADGE_MAP: Record<'lesion' | 'local' | 'calm' | 'normal', { tone: SemanticTone; label: string }> = {
  lesion: { tone: 'danger', label: '异常警示' },
  local: { tone: 'warning', label: '偏离关注' },
  calm: { tone: 'info', label: '实时正常' },
  normal: { tone: 'neutral', label: '平稳正常' },
}

function VitalVectorIcon({ kind }: { kind: VitalKpiKind }) {
  if (kind === 'temp') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M14 14.76V3.5a2 2 0 0 0-4 0v11.26a4.5 4.5 0 1 0 4 0Z" />
        <path d="M12 17a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z" />
        <path d="M12 7v7" />
      </svg>
    )
  }
  if (kind === 'hr') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
        <path d="M7 11h2l1.5-2.5 2 5L14 11h3" />
      </svg>
    )
  }
  if (kind === 'spo2') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M12 3v10" />
        <path d="M9.5 11.5C6.5 11.5 4 14 4 17.5A3.5 3.5 0 0 0 7.5 21H10v-6.5a3 3 0 0 0-0.5-3Z" />
        <path d="M14.5 11.5C17.5 11.5 20 14 20 17.5A3.5 3.5 0 0 1 16.5 21H14v-6.5a3 3 0 0 1 0.5-3Z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="4" y="6" width="16" height="12" rx="3" />
      <path d="M8 12h2l1.5-2.5 2 5 1.5-2.5H16" />
      <path d="M12 18v3M9 21h6" />
    </svg>
  )
}

export function VitalKpiTile({
  kind,
  title,
  value,
  unit,
  note,
  tone,
  badgeText,
  measured,
}: {
  kind: VitalKpiKind
  title: string
  value: string
  unit: string
  note: string
  tone: 'lesion' | 'local' | 'calm' | 'normal'
  badgeText?: string
  measured?: boolean
}) {
  const isMeasured = measured ?? value !== '—'
  const isSafe = tone === 'calm' || (tone === 'normal' && isMeasured)
  const semantic = isSafe ? { tone: 'success' as SemanticTone, label: '平稳正常' } : TONE_BADGE_MAP[tone]
  const stateClass = isSafe ? 'is-safe' : `is-${tone}`
  return (
    <article className={`voice-kpi-tile ${stateClass}`} data-testid={`voice-kpi-${kind}`}>
      <div className="voice-kpi-icon" aria-hidden="true">
        <VitalVectorIcon kind={kind} />
      </div>
      <div className="voice-kpi-info">
        <div className="voice-kpi-head">
          <span className="voice-kpi-title">{title}</span>
          <StatusBadge tone={semantic.tone}>{badgeText ?? semantic.label}</StatusBadge>
        </div>
        <div className="voice-kpi-value-row">
          <strong className="voice-kpi-value">{value}</strong>
          <span className="voice-kpi-unit">{unit}</span>
        </div>
        <div className="voice-kpi-note">{note}</div>
      </div>
    </article>
  )
}
