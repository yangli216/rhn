import type { ReactNode } from 'react'
import { Tooltip } from '../../shared/ui'
import './inpatient-bed-card.css'

export type ClinicalBedCardTone =
  | 'default'
  | 'critical'
  | 'urgent'
  | 'available'
  | 'cleaning'
  | 'blocked'
  | 'maintenance'

export type ClinicalBedCardAvatar = 'male' | 'female' | 'neutral' | 'empty'

export type ClinicalCardBadgeTone = 'brand' | 'info' | 'warning' | 'danger' | 'violet' | 'success' | 'neutral'

export interface ClinicalBedCardField {
  label: string
  value: ReactNode
  extra?: ReactNode
  title?: string
}

/** 根据性别编码或中文文本映射卡片头像样式。 */
export function patientAvatarKind(gender?: string, genderText?: string): ClinicalBedCardAvatar {
  const code = (gender ?? '').trim().toUpperCase()
  const text = (genderText ?? '').trim()
  if (code === '1' || code === 'M' || code === 'MALE' || text === '男') return 'male'
  if (code === '2' || code === 'F' || code === 'FEMALE' || text === '女') return 'female'
  return 'neutral'
}

/** 将护理级别编码与文本映射为紧凑圆形徽标配置。 */
export function nursingLevelBadge(code?: string, text?: string): {
  symbol: string
  tone: ClinicalCardBadgeTone
  label: string
} {
  switch (code) {
    case 'SPECIAL':
      return { symbol: '特', tone: 'danger', label: text || '特级护理' }
    case 'LEVEL_I':
      return { symbol: 'V¹', tone: 'danger', label: text || '一级护理' }
    case 'LEVEL_II':
      return { symbol: 'V²', tone: 'warning', label: text || '二级护理' }
    case 'LEVEL_III':
      return { symbol: 'V³', tone: 'brand', label: text || '三级护理' }
    default:
      return { symbol: '护', tone: 'neutral', label: text || '常规护理' }
  }
}

/** 医护床位卡底部圆形语义徽标，悬停/聚焦以 Tooltip 展示完整说明。 */
export function ClinicalCardBadge({
  symbol,
  label,
  tone = 'info',
}: {
  symbol: ReactNode
  label: string
  tone?: ClinicalCardBadgeTone
}) {
  return (
    <Tooltip content={label} placement="bottom">
      <span
        className={`inpatient-card-badge is-${tone}`}
        aria-label={label}
        tabIndex={0}
      >
        {symbol}
      </span>
    </Tooltip>
  )
}

/** 医护共用高密度床位卡网格：单卡定宽 14–15.5rem（224–248px），兼顾单屏多床位容量与宽屏防拉伸。 */
export function ClinicalBedCardGrid({ label, children, className = '' }: {
  label?: string
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={`inpatient-bed-cards-grid ${className}`.trim()}
      role={label ? 'region' : undefined}
      aria-label={label}
    >
      {children}
    </div>
  )
}

/**
 * 医护共用高密度床位卡：右上角斜切状态色带 + 头像/身份/床号头行 + 两端对齐摘要 + 圆形语义徽标与快捷操作。
 */
export function ClinicalBedCard({
  bedNo,
  bedMeta,
  title,
  subtitle,
  subtitleTitle,
  avatar = 'neutral',
  tone = 'default',
  extra = false,
  active = false,
  fields,
  badges,
  actions,
  onClick,
  className = '',
}: {
  bedNo: string
  bedMeta?: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  subtitleTitle?: string
  avatar?: ClinicalBedCardAvatar
  tone?: ClinicalBedCardTone
  extra?: boolean
  active?: boolean
  fields: ClinicalBedCardField[]
  badges?: ReactNode
  actions?: ReactNode
  onClick?: () => void
  className?: string
}) {
  const classes = [
    'inpatient-clinical-card',
    `is-${tone}`,
    extra ? 'is-extra' : '',
    active ? 'is-active' : '',
    onClick ? 'is-clickable' : '',
    className,
  ].filter(Boolean).join(' ')

  const resolvedSubtitleTitle = subtitleTitle ?? (typeof subtitle === 'string' ? subtitle : undefined)

  return (
    <article className={classes} onClick={onClick}>
      <header className="inpatient-clinical-card__head">
        <span className={`inpatient-clinical-card__avatar is-${avatar}`} aria-hidden="true">
          <AvatarGlyph kind={avatar} />
        </span>
        <div className="inpatient-clinical-card__identity">
          <strong className="inpatient-clinical-card__name" title={typeof title === 'string' ? title : undefined}>{title}</strong>
          {subtitle && (
            <span className="inpatient-clinical-card__sub" title={resolvedSubtitleTitle}>{subtitle}</span>
          )}
        </div>
        <div className="inpatient-clinical-card__aside">
          <strong className="inpatient-clinical-card__bed-no">{bedNo}</strong>
          {bedMeta && <span className="inpatient-clinical-card__bed-meta">{bedMeta}</span>}
        </div>
      </header>
      <dl className="inpatient-clinical-card__fields">
        {fields.map((field) => (
          <div className="inpatient-clinical-card__field" key={field.label}>
            <dt>{field.label}</dt>
            <dd className={field.extra ? '' : 'is-full'} title={field.title}>{field.value}</dd>
            {field.extra && <span className="inpatient-clinical-card__field-extra">{field.extra}</span>}
          </div>
        ))}
      </dl>
      {(badges || actions) && (
        <footer className="inpatient-clinical-card__foot">
          <div className="inpatient-clinical-card__badges">{badges}</div>
          {actions && <div className="inpatient-clinical-card__actions">{actions}</div>}
        </footer>
      )}
    </article>
  )
}

function AvatarGlyph({ kind }: { kind: ClinicalBedCardAvatar }) {
  if (kind === 'empty') {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 7v10M3 12h18v5M7 10h4a2 2 0 0 1 2 2H7z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" fill="currentColor">
      <circle cx="12" cy="8.5" r="4" />
      <path d="M5 19.5c0-3.3 3.1-5.5 7-5.5s7 2.2 7 5.5v.5H5v-.5z" />
    </svg>
  )
}
