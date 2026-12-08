import type { PrintLayoutMode } from '../../../shared/api'

interface PaperThumbPreviewProps {
  widthMm: number
  heightMm?: number | null
  layoutMode: PrintLayoutMode
  documentType?: string
}

export function PaperThumbPreview({
  widthMm,
  heightMm,
  layoutMode,
  documentType = '',
}: PaperThumbPreviewProps) {
  const safeW = Math.max(35, widthMm || 80)
  const safeH = Math.max(30, heightMm || (layoutMode === 'CANVAS' ? 55 : 148))
  const baseHeight = 84
  const thumbW = Math.max(56, Math.min(136, Math.round((safeW / safeH) * baseHeight)))
  const isLabelLike = layoutMode === 'CANVAS' || documentType.includes('LABEL') || documentType === 'ORAL_MEDICATION_CARD'

  return (
    <div
      className="pstudio-thumb"
      style={{ width: `${thumbW}px`, height: `${baseHeight}px` }}
      aria-hidden="true"
    >
      <div className="pstudio-thumb__header" />
      <div className="pstudio-thumb__grid">
        <div className="pstudio-thumb__bar" />
        <div className="pstudio-thumb__bar" />
        <div className="pstudio-thumb__bar" />
        <div className="pstudio-thumb__bar" />
      </div>
      {isLabelLike ? (
        <div className="pstudio-thumb__barcode" />
      ) : (
        <div className="pstudio-thumb__table">
          <div className="pstudio-thumb__bar" />
          <div className="pstudio-thumb__bar" />
        </div>
      )}
    </div>
  )
}
