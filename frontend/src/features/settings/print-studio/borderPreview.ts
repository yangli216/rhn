import type { CSSProperties } from 'react'
import { borderColorHex, hasAnyBorder, ptToPreviewPx, type ResolvedBorderConfig } from './studioModel'

function borderWidthCss(border: ResolvedBorderConfig): string {
  const width = ptToPreviewPx(border.widthPt)
  return `${border.style === 'DOUBLE' ? Math.max(3, width * 2) : width}px`
}

export function buildBorderProps(border: ResolvedBorderConfig): { className: string; style?: CSSProperties } {
  if (!hasAnyBorder(border)) return { className: '' }
  const classes = [
    'pstudio-border-box',
    border.top ? 'has-bt' : '',
    border.right ? 'has-br' : '',
    border.bottom ? 'has-bb' : '',
    border.left ? 'has-bl' : '',
    `is-bstyle-${border.style.toLowerCase()}`,
    border.color.startsWith('#') ? 'is-bcolor-custom' : `is-bcolor-${border.color.toLowerCase()}`,
  ].filter(Boolean).join(' ')
  return {
    className: classes,
    style: { '--pstudio-border-w': borderWidthCss(border), borderColor: borderColorHex(border.color) } as CSSProperties,
  }
}

export function buildRuleProps(border: ResolvedBorderConfig): { className: string; style: CSSProperties } {
  return {
    className: `pstudio-flow-divider is-divider-${border.style.toLowerCase()}`,
    style: { '--pstudio-rule-w': borderWidthCss(border), borderTopColor: borderColorHex(border.color) } as CSSProperties,
  }
}
