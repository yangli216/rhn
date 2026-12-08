import type { CSSProperties } from 'react'
import {
  IconBorderBottom,
  IconBorderLeft,
  IconBorderNone,
  IconBorderOuter,
  IconBorderRight,
  IconBorderTop,
  IconChevronRight,
} from '@tabler/icons-react'
import { FormField, IconActionButton } from '../../../shared/ui'
import {
  BORDER_LINE_STYLES,
  BORDER_WIDTH_MAX_PT,
  BORDER_WIDTH_MIN_PT,
  RULE_WIDTH_MAX_PT,
  borderColorHex,
  hasAnyBorder,
  normalizeBorderHex,
  normalizeBorderWidth,
  type BorderColorToken,
  type BorderLineStyle,
  type ResolvedBorderConfig,
  type StudioBorderConfig,
} from './studioModel'

interface BorderInspectorSectionProps {
  border: ResolvedBorderConfig
  editable: boolean
  line?: boolean
  title?: string
  onChange: (next: StudioBorderConfig) => void
}

const BORDER_COLOR_ITEMS: Array<{ value: BorderColorToken; label: string }> = [
  { value: 'INK', label: '深黑' },
  { value: 'MUTED', label: '浅灰' },
  { value: 'BRAND', label: '品牌色' },
]

const BORDER_WEIGHT_ITEMS = [0.5, 0.75, 1.2, 2]

function summarizeBorder(border: ResolvedBorderConfig): string {
  if (!hasAnyBorder(border)) return '无边框'
  if (border.top && border.right && border.bottom && border.left) {
    return '外侧'
  }
  const activeSides: string[] = []
  if (border.top) activeSides.push('上')
  if (border.bottom) activeSides.push('下')
  if (border.left) activeSides.push('左')
  if (border.right) activeSides.push('右')
  return activeSides.join('/')
}

function renderLineStyleGlyph(style: BorderLineStyle) {
  switch (style) {
    case 'DOTTED':
    case 'DASHED':
      return (
        <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
          <line x1="2" y1="7" x2="18" y2="7" stroke="currentColor" strokeWidth="1.8" strokeDasharray={style === 'DOTTED' ? '0 3.5' : '3 2.5'} strokeLinecap="round" />
        </svg>
      )
    case 'DOUBLE':
      return (
        <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
          <line x1="2" y1="5" x2="18" y2="5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          <line x1="2" y1="9" x2="18" y2="9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      )
    default:
      return (
        <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
          <line x1="2" y1="7" x2="18" y2="7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      )
  }
}

export function BorderInspectorSection({
  border,
  editable,
  line = false,
  title = line ? '线条' : '边框',
  onChange,
}: BorderInspectorSectionProps) {
  const anyActive = hasAnyBorder(border)
  const allActive = border.top && border.right && border.bottom && border.left

  const patchBorder = (patch: Partial<ResolvedBorderConfig>) => {
    onChange(line ? { style: border.style, widthPt: border.widthPt, color: border.color, ...patch } : { ...border, ...patch })
  }
  const colorHex = borderColorHex(border.color)
  const maxWidthPt = line ? RULE_WIDTH_MAX_PT : BORDER_WIDTH_MAX_PT
  const settingsLabel = line ? '线条设置' : '边框设置'
  const styleLabel = BORDER_LINE_STYLES.find(({ value }) => value === border.style)?.label

  return (
    <div className="pstudio-prop-section" role="region" aria-label={settingsLabel}>
      {!line && (
        <>
          <div className="pstudio-border-head">
            <p className="pstudio-prop-section__title">{title}</p>
            <span className="pstudio-border-meta">{summarizeBorder(border)}</span>
          </div>
          <div className="pstudio-border-bar" role="group" aria-label="边框位置选择">
            <div className={`pstudio-border-cell ${!anyActive ? 'is-active' : ''}`}>
              <IconActionButton
                label="无框线"
                icon={<IconBorderNone size={18} />}
                aria-pressed={!anyActive}
                disabled={!editable}
                onClick={() => patchBorder({ top: false, right: false, bottom: false, left: false })}
              />
            </div>
            <div className={`pstudio-border-cell ${border.top ? 'is-active' : ''}`}>
              <IconActionButton
                label="上框线"
                icon={<IconBorderTop size={18} />}
                aria-pressed={border.top}
                disabled={!editable}
                onClick={() => patchBorder({ top: !border.top })}
              />
            </div>
            <div className={`pstudio-border-cell ${border.bottom ? 'is-active' : ''}`}>
              <IconActionButton
                label="下框线"
                icon={<IconBorderBottom size={18} />}
                aria-pressed={border.bottom}
                disabled={!editable}
                onClick={() => patchBorder({ bottom: !border.bottom })}
              />
            </div>
            <div className={`pstudio-border-cell ${border.left ? 'is-active' : ''}`}>
              <IconActionButton
                label="左框线"
                icon={<IconBorderLeft size={18} />}
                aria-pressed={border.left}
                disabled={!editable}
                onClick={() => patchBorder({ left: !border.left })}
              />
            </div>
            <div className={`pstudio-border-cell ${border.right ? 'is-active' : ''}`}>
              <IconActionButton
                label="右框线"
                icon={<IconBorderRight size={18} />}
                aria-pressed={border.right}
                disabled={!editable}
                onClick={() => patchBorder({ right: !border.right })}
              />
            </div>
            <div className={`pstudio-border-cell ${allActive ? 'is-active' : ''}`}>
              <IconActionButton
                label="外侧框线"
                icon={<IconBorderOuter size={18} />}
                aria-pressed={allActive}
                disabled={!editable}
                onClick={() => patchBorder({ top: true, right: true, bottom: true, left: true })}
              />
            </div>
          </div>
        </>
      )}

      <details className="pstudio-collapse-section pstudio-border-style">
        <summary className="pstudio-collapse-section__head">
          <span>线条样式</span>
          <span className="pstudio-border-style__value">
            <span className="pstudio-border-swatch" style={{ '--pstudio-swatch-color': colorHex } as CSSProperties} aria-hidden="true" />
            <span>{`${styleLabel} · ${border.widthPt} pt`}</span>
            <IconChevronRight className="pstudio-border-style__chevron" size={14} aria-hidden="true" />
          </span>
        </summary>
        <div className="pstudio-collapse-section__body pstudio-border-style__body">
          <span className="pstudio-prop-section__title">线型</span>
          <div className="pstudio-border-options" role="group" aria-label="线型">
            {BORDER_LINE_STYLES.map((item) => (
              <div key={item.value} className={`pstudio-border-cell ${border.style === item.value ? 'is-active' : ''}`}>
                <IconActionButton
                  label={item.label}
                  icon={renderLineStyleGlyph(item.value)}
                  aria-pressed={border.style === item.value}
                  disabled={!editable}
                  onClick={() => patchBorder({ style: item.value })}
                />
              </div>
            ))}
          </div>
          <span className="pstudio-prop-section__title">颜色</span>
          <div className="pstudio-border-inline-row" role="group" aria-label="线条颜色">
            <div className="pstudio-border-options">
              <div className="pstudio-border-options" role="group" aria-label="预设颜色">
                {BORDER_COLOR_ITEMS.map((item) => (
                  <div key={item.value} className={`pstudio-border-cell ${border.color === item.value ? 'is-active' : ''}`}>
                    <IconActionButton
                      label={item.label}
                      icon={<span className="pstudio-border-swatch" style={{ '--pstudio-swatch-color': borderColorHex(item.value) } as CSSProperties} aria-hidden="true" />}
                      aria-pressed={border.color === item.value}
                      disabled={!editable}
                      onClick={() => patchBorder({ color: item.value })}
                    />
                  </div>
                ))}
              </div>
              <FormField size="sm" className="pstudio-border-inline-field pstudio-border-picker" label={<span className="visually-hidden">自定义颜色</span>}>
                <input
                  type="color"
                  title="自定义颜色"
                  disabled={!editable}
                  value={colorHex}
                  onChange={(event) => {
                    const color = normalizeBorderHex(event.target.value)
                    if (color && color !== colorHex) patchBorder({ color })
                  }}
                />
              </FormField>
            </div>
            <FormField size="sm" className="pstudio-border-inline-field" label={<span className="visually-hidden">颜色 HEX</span>}>
              <input
                key={colorHex}
                title="颜色 HEX"
                disabled={!editable}
                defaultValue={colorHex.toUpperCase()}
                maxLength={7}
                onBlur={(event) => {
                  const color = normalizeBorderHex(event.target.value)
                  if (color && color !== colorHex) patchBorder({ color })
                  event.target.value = (color ?? colorHex).toUpperCase()
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
              />
            </FormField>
          </div>
          <span className="pstudio-prop-section__title">线宽</span>
          <div className="pstudio-border-inline-row" role="group" aria-label="线宽设置">
            <div className="pstudio-border-options" role="group" aria-label="常用线宽">
              {BORDER_WEIGHT_ITEMS.map((widthPt) => {
                const active = border.widthPt === widthPt
                return (
                  <div key={widthPt} className={`pstudio-border-cell ${active ? 'is-active' : ''}`}>
                    <IconActionButton
                      label={`粗细 ${widthPt}pt`}
                      icon={<span className="pstudio-border-weight__num">{widthPt}</span>}
                      aria-pressed={active}
                      disabled={!editable}
                      onClick={() => patchBorder({ widthPt })}
                    />
                  </div>
                )
              })}
            </div>
            <FormField size="sm" className="pstudio-border-inline-field" label={<span className="visually-hidden">线宽 (pt)</span>}>
              <input
                key={border.widthPt}
                title="线宽 (pt)"
                type="number"
                min={BORDER_WIDTH_MIN_PT}
                max={maxWidthPt}
                step="any"
                disabled={!editable}
                defaultValue={border.widthPt}
                onBlur={(event) => {
                  const widthPt = normalizeBorderWidth(event.target.valueAsNumber, border.widthPt, maxWidthPt)
                  if (widthPt !== border.widthPt) patchBorder({ widthPt })
                  event.target.value = String(widthPt)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
              />
            </FormField>
          </div>
        </div>
      </details>
    </div>
  )
}
