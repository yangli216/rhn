import { useRef, useState, type CSSProperties, type DragEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { Button } from '../../../shared/ui'
import { buildBorderProps, buildRuleProps } from './borderPreview'
import {
  clampMm,
  clearActiveStudioDrag,
  fontFamilyCss,
  isCanvasElementVisible,
  resolveBorderConfig,
  PRINT_MM_PX,
  ptToPreviewPx,
  readStudioDragFromEvent,
  resolveFormattedFieldValue,
  resolvePathValue,
  roundMm,
  snapNodePosition,
  type AlignDirection,
  type JsonRecord,
  type PaperMetrics,
  type PrintPreviewContentMode,
  type SnapGuide,
  type StudioDragPayload,
} from './studioModel'

const PX_PER_MM = PRINT_MM_PX

interface StudioCanvasPaperProps {
  legacyCanvas: boolean
  elements: JsonRecord[]
  paper: PaperMetrics
  defaultFontFamily?: string
  defaultFontSize?: number
  sampleData: JsonRecord
  contentMode: PrintPreviewContentMode
  zoom: number
  showGrid: boolean
  snapEnabled: boolean
  editable: boolean
  selectedIndices: number[]
  onSelectIndices: (indices: number[]) => void
  onSelectPage: () => void
  onMoveBatch: (updates: Array<{ index: number; xMm: number; yMm: number }>) => void
  onResizeNode: (index: number, widthMm: number, heightMm: number) => void
  onPatchNode: (index: number, patch: JsonRecord) => void
  onDropItem: (payload: StudioDragPayload, xMm: number, yMm: number) => void
  onDuplicateNode: (index: number) => void
  onShiftLayer: (index: number, delta: -1 | 1) => void
  onDeleteNode: (index: number) => void
  onAlignOne: (dir: AlignDirection) => void
}

export function StudioCanvasPaper({
  legacyCanvas,
  elements,
  paper,
  defaultFontFamily,
  defaultFontSize,
  sampleData,
  contentMode,
  zoom,
  showGrid,
  snapEnabled,
  editable,
  selectedIndices,
  onSelectIndices,
  onSelectPage,
  onMoveBatch,
  onResizeNode,
  onPatchNode,
  onDropItem,
  onDuplicateNode,
  onShiftLayer,
  onDeleteNode,
  onAlignOne,
}: StudioCanvasPaperProps) {
  const paperRef = useRef<HTMLDivElement>(null)
  const [guides, setGuides] = useState<SnapGuide[]>([])
  const [editingIdx, setEditingIdx] = useState<number | null>(null)
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; idx: number } | null>(null)

  const scalePx = PX_PER_MM * zoom
  const paperW = Math.round(paper.widthMm * PX_PER_MM)
  const paperH = Math.round(paper.heightMm * PX_PER_MM)
  const xTicks = Array.from({ length: Math.floor(paper.widthMm / 10) + 1 }, (_, i) => i * 10)
  const yTicks = Array.from({ length: Math.floor(paper.heightMm / 10) + 1 }, (_, i) => i * 10)

  const toMm = (clientX: number, clientY: number) => {
    const rect = paperRef.current?.getBoundingClientRect()
    if (!rect) return { xMm: paper.marginLeftMm, yMm: paper.marginTopMm }
    return {
      xMm: roundMm(clampMm((clientX - rect.left) / scalePx, 0, Math.max(2, paper.widthMm - 4))),
      yMm: roundMm(clampMm((clientY - rect.top) / scalePx, 0, Math.max(2, paper.heightMm - 4))),
    }
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (!editable) return
    const payload = readStudioDragFromEvent(e.dataTransfer)
    clearActiveStudioDrag()
    if (!payload) return
    const { xMm, yMm } = toMm(e.clientX, e.clientY)
    onDropItem(payload, xMm, yMm)
  }

  const startDragNodes = (e: ReactMouseEvent<HTMLDivElement>, idx: number) => {
    e.stopPropagation()
    setContextMenu(null)
    if (editingIdx === idx) return

    let activeIndices = selectedIndices
    if (e.shiftKey) {
      activeIndices = selectedIndices.includes(idx)
        ? selectedIndices.filter((i) => i !== idx)
        : [...selectedIndices, idx]
      onSelectIndices(activeIndices)
      return
    }
    if (!selectedIndices.includes(idx)) {
      activeIndices = [idx]
      onSelectIndices(activeIndices)
    }
    if (!editable) return

    const startX = e.clientX
    const startY = e.clientY
    const origins = activeIndices.map((i) => ({
      index: i,
      xMm: Number(elements[i]?.xMm ?? 0),
      yMm: Number(elements[i]?.yMm ?? 0),
    }))
    const leadOrigin = origins.find((o) => o.index === idx) ?? origins[0]

    const onMove = (ev: MouseEvent) => {
      const dxMm = (ev.clientX - startX) / scalePx
      const dyMm = (ev.clientY - startY) / scalePx
      let finalDx = dxMm
      let finalDy = dyMm
      if (snapEnabled && leadOrigin) {
        const snap = snapNodePosition(
          elements,
          activeIndices,
          leadOrigin.xMm + dxMm,
          leadOrigin.yMm + dyMm,
          paper,
        )
        finalDx = snap.xMm - leadOrigin.xMm
        finalDy = snap.yMm - leadOrigin.yMm
        setGuides(snap.guides)
      }
      onMoveBatch(origins.map((o) => ({
        index: o.index,
        xMm: roundMm(clampMm(o.xMm + finalDx, 0, Math.max(0, paper.widthMm - 4))),
        yMm: roundMm(clampMm(o.yMm + finalDy, 0, Math.max(0, paper.heightMm - 4))),
      })))
    }

    const onUp = () => {
      setGuides([])
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const startResize = (e: ReactMouseEvent<HTMLSpanElement>, idx: number) => {
    e.stopPropagation()
    if (!editable) return
    const node = elements[idx]
    if (!node) return
    const startX = e.clientX
    const startY = e.clientY
    const origW = Number(node.widthMm ?? 20)
    const origH = Number(node.heightMm ?? 7)

    const onMove = (ev: MouseEvent) => {
      const nw = roundMm(clampMm(origW + (ev.clientX - startX) / scalePx, 4, paper.widthMm))
      const nh = roundMm(clampMm(origH + (ev.clientY - startY) / scalePx, 1, paper.heightMm))
      onResizeNode(idx, nw, nh)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const startMarquee = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.target !== paperRef.current || e.button !== 0) return
    setContextMenu(null)
    onSelectPage()
    const rect = paperRef.current?.getBoundingClientRect()
    if (!rect) return
    const originX = (e.clientX - rect.left) / zoom
    const originY = (e.clientY - rect.top) / zoom

    const onMove = (ev: MouseEvent) => {
      const curX = (ev.clientX - rect.left) / zoom
      const curY = (ev.clientY - rect.top) / zoom
      const left = Math.min(originX, curX)
      const top = Math.min(originY, curY)
      const width = Math.abs(curX - originX)
      const height = Math.abs(curY - originY)
      setMarquee({ left, top, width, height })
    }

    const onUp = (ev: MouseEvent) => {
      const curX = (ev.clientX - rect.left) / zoom
      const curY = (ev.clientY - rect.top) / zoom
      const minX = Math.min(originX, curX) / PX_PER_MM
      const maxX = Math.max(originX, curX) / PX_PER_MM
      const minY = Math.min(originY, curY) / PX_PER_MM
      const maxY = Math.max(originY, curY) / PX_PER_MM
      if (maxX - minX > 2 || maxY - minY > 2) {
        const hits = elements
          .map((el, idx) => ({ el, idx }))
          .filter(({ el }) => {
            const x = Number(el.xMm ?? 0)
            const y = Number(el.yMm ?? 0)
            const w = Number(el.widthMm ?? 20)
            const h = Number(el.heightMm ?? 7)
            return x + w >= minX && x <= maxX && y + h >= minY && y <= maxY
          })
          .map((item) => item.idx)
        onSelectIndices(hits)
      }
      setMarquee(null)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div className="pstudio-zoom-frame" style={{ transform: `scale(${zoom})` }}>
      <div className="pstudio-canvas-frame">
        <div className="pstudio-ruler-corner">mm</div>
        <div className="pstudio-ruler-top" style={{ width: `${paperW}px` }}>
          {xTicks.map((mm) => (
            <span key={mm} className="pstudio-ruler-mark-x" style={{ left: `${mm * PX_PER_MM}px` }}>{mm}</span>
          ))}
        </div>
        <div className="pstudio-ruler-left" style={{ height: `${paperH}px` }}>
          {yTicks.map((mm) => (
            <span key={mm} className="pstudio-ruler-mark-y" style={{ top: `${mm * PX_PER_MM}px` }}>{mm}</span>
          ))}
        </div>

        <div
          ref={paperRef}
          className={`pstudio-canvas-paper ${showGrid ? 'is-grid' : ''}`}
          aria-label="打印标签自由画布"
          style={{
            width: `${paperW}px`,
            height: `${paperH}px`,
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDrop}
          onMouseDown={startMarquee}
        >
          <div
            className="pstudio-canvas-safe-box"
            style={{
              left: `${paper.marginLeftMm * PX_PER_MM}px`,
              top: `${paper.marginTopMm * PX_PER_MM}px`,
              width: `${Math.max(8, (paper.widthMm - paper.marginLeftMm - paper.marginRightMm) * PX_PER_MM)}px`,
              height: `${Math.max(8, (paper.heightMm - paper.marginTopMm - paper.marginBottomMm) * PX_PER_MM)}px`,
            }}
          />

          {elements.map((el, idx) => {
            const type = String(el.type ?? 'text')
            const isSelected = selectedIndices.includes(idx)
            if (!legacyCanvas && contentMode === 'SAMPLE' && !isSelected && !isCanvasElementVisible(el, sampleData)) return null
            const x = Number(el.xMm ?? 0) * PX_PER_MM
            const y = Number(el.yMm ?? 0) * PX_PER_MM
            const w = Math.max(8, Number(el.widthMm ?? 24) * PX_PER_MM)
            const h = Math.max(3, Number(el.heightMm ?? 7) * PX_PER_MM)
            const templateStr = String(el.template ?? el.text ?? '')
            const pathStr = String(el.path ?? '')
            const displayText = resolveFormattedFieldValue(el, sampleData, sampleData, contentMode, '文本')

            const fsPt = Number(el.fontSize ?? defaultFontSize ?? 9)
            const fsCls = fsPt <= 8 ? 'is-fs-sm' : fsPt <= 10 ? 'is-fs-md' : fsPt <= 13 ? 'is-fs-lg' : 'is-fs-xl'
            const nodeFont = fontFamilyCss(el.fontFamily ?? defaultFontFamily)
            const border = resolveBorderConfig(el, type === 'line' ? 'canvasLine' : 'canvas', legacyCanvas)
            const frame = buildBorderProps(border)
            const rule = buildRuleProps(border)
            const fillGray = !legacyCanvas && type === 'box' && el.fillGray != null
              ? Math.round(Math.min(1, Math.max(0.7, Number(el.fillGray) || 0.95)) * 255)
              : undefined
            return (
              <div
                key={String(el.id ?? idx)}
                className={`pstudio-canvas-node ${fsCls} ${isSelected ? 'is-selected' : ''} ${el.bold ? 'is-bold' : ''}`}
                style={{
                  left: `${x}px`,
                  top: `${y}px`,
                  width: `${w}px`,
                  height: `${h}px`,
                  '--pstudio-node-font': nodeFont,
                  '--pstudio-node-fs': `${ptToPreviewPx(fsPt)}px`,
                  backgroundColor: fillGray == null ? undefined : `rgb(${fillGray} ${fillGray} ${fillGray})`,
                  justifyContent: el.align === 'CENTER' ? 'center' : el.align === 'RIGHT' ? 'flex-end' : 'flex-start',
                } as CSSProperties}
                onMouseDown={(e) => startDragNodes(e, idx)}
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  if (editable && type === 'text') setEditingIdx(idx)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  onSelectIndices([idx])
                  setContextMenu({ x: e.clientX, y: e.clientY, idx })
                }}
              >
                {type === 'text' && editingIdx === idx ? (
                  <input
                    aria-label="编辑画布文本内容"
                    autoFocus
                    className="pstudio-canvas-inline-input"
                    value={templateStr}
                    onMouseDown={(e) => e.stopPropagation()}
                    onChange={(e) => onPatchNode(idx, { template: e.target.value })}
                    onBlur={() => setEditingIdx(null)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') setEditingIdx(null) }}
                  />
                ) : type === 'text' ? (
                  <span>{displayText}</span>
                ) : type === 'list' && el.fixedLines === true && Array.isArray(el.columns) ? (
                  <FixedTableHeadings columns={el.columns as JsonRecord[]} rowHeightMm={Number(el.rowHeightMm)} />
                ) : type === 'barcode' ? (
                  <div className="pstudio-node-barcode">
                    <div className="pstudio-node-barcode__bars" />
                    {el.showText !== false && (
                      <span>{contentMode === 'FIELD' ? `{{${pathStr}}}` : resolvePathValue(sampleData, pathStr) || pathStr}</span>
                    )}
                  </div>
                ) : type === 'qrcode' ? (
                  <div className="pstudio-node-qrcode" />
                ) : type === 'line' ? (
                  <div
                    aria-hidden="true"
                    className={`${rule.className} pstudio-canvas-rule`}
                    style={{
                      ...rule.style,
                      width: Math.hypot(w, h),
                      transform: `rotate(${Math.atan2(h, w)}rad)`,
                    }}
                  />
                ) : null}

                {frame.className && (
                  <div aria-hidden="true" className={`${frame.className} pstudio-canvas-border`} style={frame.style} />
                )}

                {editable && isSelected && selectedIndices.length === 1 && (
                  <span className="pstudio-canvas-resize-handle" onMouseDown={(e) => startResize(e, idx)} />
                )}
              </div>
            )
          })}

          {guides.map((g, i) => (
            g.axis === 'x'
              ? <div key={i} className="pstudio-snap-line-x" style={{ left: `${g.posMm * PX_PER_MM}px` }} />
              : <div key={i} className="pstudio-snap-line-y" style={{ top: `${g.posMm * PX_PER_MM}px` }} />
          ))}

          {marquee && <div className="pstudio-marquee-box" style={marquee} />}
        </div>
      </div>

      {contextMenu && editable && (
        <div
          className="pstudio-context-menu"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onClick={() => setContextMenu(null)}
        >
          <Button size="sm" variant="text" onClick={() => onDuplicateNode(contextMenu.idx)}>复制元素</Button>
          <Button size="sm" variant="text" onClick={() => onAlignOne('CENTER_X')}>相对纸张水平居中</Button>
          <Button size="sm" variant="text" onClick={() => onShiftLayer(contextMenu.idx, 1)}>上移一层</Button>
          <Button size="sm" variant="text" onClick={() => onShiftLayer(contextMenu.idx, -1)}>下移一层</Button>
          <Button size="sm" variant="text" onClick={() => onDeleteNode(contextMenu.idx)}>删除元素</Button>
        </div>
      )}
    </div>
  )
}

function FixedTableHeadings({ columns, rowHeightMm }: { columns: JsonRecord[]; rowHeightMm: number }) {
  const groups: { label: string; x: number; width: number }[] = []
  for (const column of columns) {
    const label = String(column.headerGroup ?? '')
    const x = Number(column.xOffsetMm)
    const width = Number(column.widthMm)
    const previous = groups.at(-1)
    if (previous && previous.label === label) previous.width = x + width - previous.x
    else groups.push({ label, x, width })
  }
  const grouped = groups.some((group) => group.label)
  const rowHeight = rowHeightMm * PX_PER_MM
  return <>
    {grouped && groups.map((group) => <span key={`${group.label}-${group.x}`} className="pstudio-canvas-table-heading" style={{
      left: group.x * PX_PER_MM, width: group.width * PX_PER_MM, height: rowHeight,
    }}>{group.label}</span>)}
    {columns.map((column) => <span key={String(column.id ?? column.path)} className="pstudio-canvas-table-heading" style={{
      top: grouped ? rowHeight : 0, left: Number(column.xOffsetMm) * PX_PER_MM,
      width: Number(column.widthMm) * PX_PER_MM, height: rowHeight,
    }}>{String(column.label ?? column.path)}</span>)}
  </>
}
