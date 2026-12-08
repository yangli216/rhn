import { useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Button } from '../../../shared/ui'
import type { PrintMediaProfile } from '../../../shared/api/printingApi'
import {
  computeMoveSnap,
  computeResizeSnap,
  extractPaperMetrics,
  roundMm,
  type AlignDirection,
  type SnapGuide,
} from './canvasAlign'
import { renderElementPreviewText, resolveTableCellSample, type LayoutConfig, type LayoutRecord } from './layoutModel'
import { decodeDragPayload, DRAG_MIME, type StudioDragPayload } from './printSamples'

type DragState =
  | {
    kind: 'move'
    pointerId: number
    startX: number
    startY: number
    movingIndices: number[]
    origins: Array<{ index: number; xMm: number; yMm: number; widthMm: number; heightMm: number }>
    clickedIndex: number
    shiftHeld: boolean
    wasAlreadySelected: boolean
    historyRecorded: boolean
    moved: boolean
  }
  | {
    kind: 'resize'
    pointerId: number
    edge: 'e' | 's' | 'se'
    index: number
    startX: number
    startY: number
    widthMm: number
    heightMm: number
    historyRecorded: boolean
  }
  | {
    kind: 'marquee'
    pointerId: number
    startMmX: number
    startMmY: number
    curMmX: number
    curMmY: number
    baseSelection: number[]
    shiftHeld: boolean
    moved: boolean
  }

export function CanvasDesigner({
  config,
  media,
  sampleData,
  selectedIndices,
  editable,
  showGrid,
  snapEnabled,
  zoom = 1,
  errorElementIds,
  onSelectIndices,
  onInteractionStart,
  onMoveBatch,
  onResize,
  onNudge,
  onDeleteSelected,
  onDuplicateSelected,
  onUndo,
  onRedo,
  onDropItem,
  onPatchElement,
  onAlign,
  onMatchFullWidth,
}: {
  config: LayoutConfig
  media?: PrintMediaProfile
  sampleData: Record<string, unknown>
  selectedIndices: number[]
  editable: boolean
  showGrid: boolean
  snapEnabled: boolean
  zoom?: number
  errorElementIds: Set<string>
  onSelectIndices: (indices: number[]) => void
  onInteractionStart: () => void
  onMoveBatch: (updates: Array<{ index: number; xMm: number; yMm: number }>) => void
  onResize: (index: number, widthMm: number, heightMm: number) => void
  onNudge: (dxMm: number, dyMm: number) => void
  onDeleteSelected: () => void
  onDuplicateSelected: () => void
  onUndo: () => void
  onRedo: () => void
  onDropItem?: (payload: StudioDragPayload, xMm: number, yMm: number) => void
  onPatchElement?: (index: number, patch: LayoutRecord) => void
  onAlign?: (direction: AlignDirection) => void
  onMatchFullWidth?: () => void
}) {
  const paper = extractPaperMetrics(config, media)
  const width = paper.widthMm
  const height = paper.heightMm
  const scale = Math.min(6, 520 / width, 620 / height) * zoom
  const elements = config.elements ?? []

  const canvasRef = useRef<HTMLDivElement | null>(null)
  const drag = useRef<DragState | null>(null)
  const [guides, setGuides] = useState<SnapGuide[]>([])
  const [marqueeRect, setMarqueeRect] = useState<{ leftMm: number; topMm: number; widthMm: number; heightMm: number } | null>(null)
  const [hudText, setHudText] = useState('')
  const [dropGhostMm, setDropGhostMm] = useState<{ xMm: number; yMm: number } | null>(null)
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [editingValue, setEditingValue] = useState('')
  const [contextMenu, setContextMenu] = useState<{ leftPx: number; topPx: number; index: number } | null>(null)

  const selectedSet = new Set(selectedIndices)

  const toCanvasMm = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return { xMm: 0, yMm: 0 }
    return {
      xMm: Math.min(width, Math.max(0, (clientX - rect.left) / scale)),
      yMm: Math.min(height, Math.max(0, (clientY - rect.top) / scale)),
    }
  }

  const startMove = (event: ReactPointerEvent<HTMLDivElement>, index: number) => {
    event.stopPropagation()
    const isToggle = event.shiftKey || event.metaKey || event.ctrlKey
    const alreadySelected = selectedSet.has(index)

    if (isToggle) {
      const next = alreadySelected
        ? selectedIndices.filter((i) => i !== index)
        : [...selectedIndices, index]
      onSelectIndices(next)
      return
    }

    const activeIndices = alreadySelected && selectedIndices.length > 0 ? selectedIndices : [index]
    if (!alreadySelected) {
      onSelectIndices([index])
    }
    if (!editable) return

    try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* synthetic event */ }
    drag.current = {
      kind: 'move',
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      movingIndices: activeIndices,
      origins: activeIndices.map((idx) => {
        const el = elements[idx] ?? {}
        return {
          index: idx,
          xMm: Number(el.xMm ?? 0),
          yMm: Number(el.yMm ?? 0),
          widthMm: Number(el.widthMm ?? 20),
          heightMm: Number(el.heightMm ?? 6),
        }
      }),
      clickedIndex: index,
      shiftHeld: event.shiftKey,
      wasAlreadySelected: alreadySelected,
      historyRecorded: false,
      moved: false,
    }
  }

  const startResize = (
    event: ReactPointerEvent<HTMLSpanElement>,
    index: number,
    edge: 'e' | 's' | 'se',
    element: LayoutRecord,
  ) => {
    event.stopPropagation()
    onSelectIndices([index])
    if (!editable) return
    try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* synthetic event */ }
    drag.current = {
      kind: 'resize',
      pointerId: event.pointerId,
      edge,
      index,
      startX: event.clientX,
      startY: event.clientY,
      widthMm: Number(element.widthMm ?? 20),
      heightMm: Number(element.heightMm ?? 6),
      historyRecorded: false,
    }
  }

  const startMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.target !== canvasRef.current) return
    const { xMm, yMm } = toCanvasMm(event.clientX, event.clientY)
    try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* synthetic event */ }
    drag.current = {
      kind: 'marquee',
      pointerId: event.pointerId,
      startMmX: xMm,
      startMmY: yMm,
      curMmX: xMm,
      curMmY: yMm,
      baseSelection: event.shiftKey ? selectedIndices : [],
      shiftHeld: event.shiftKey,
      moved: false,
    }
  }

  const pointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const active = drag.current
    if (!active) return
    event.preventDefault()
    const disableSnapForEvent = event.altKey

    if (active.kind === 'move') {
      const dxPx = event.clientX - active.startX
      const dyPx = event.clientY - active.startY
      if (!active.moved && Math.hypot(dxPx, dyPx) < 2) return
      active.moved = true

      if (!active.historyRecorded) {
        onInteractionStart()
        active.historyRecorded = true
      }

      const rawDxMm = dxPx / scale
      const rawDyMm = dyPx / scale
      const baselineElements = elements.map((el, idx) => {
        const origin = active.origins.find((o) => o.index === idx)
        return origin ? { ...el, xMm: origin.xMm, yMm: origin.yMm } : el
      })

      const snapped = computeMoveSnap(
        active.movingIndices,
        rawDxMm,
        rawDyMm,
        baselineElements,
        paper,
        { snapEnabled: snapEnabled && !disableSnapForEvent, gridStepMm: 0.5 },
      )
      setGuides(snapped.guides)

      const updates = active.origins.map((origin) => ({
        index: origin.index,
        xMm: Math.round((origin.xMm + snapped.dxMm) * 10) / 10,
        yMm: Math.round((origin.yMm + snapped.dyMm) * 10) / 10,
      }))
      onMoveBatch(updates)

      const lead = updates[0]
      if (lead) {
        setHudText(
          updates.length > 1
            ? `批量移动 (${updates.length}) · X ${lead.xMm} · Y ${lead.yMm} mm`
            : `X ${lead.xMm} · Y ${lead.yMm} mm`,
        )
      }
      return
    }

    if (active.kind === 'resize') {
      const dxMm = (event.clientX - active.startX) / scale
      const dyMm = (event.clientY - active.startY) / scale
      if (!active.historyRecorded && Math.hypot(dxMm * scale, dyMm * scale) >= 1.5) {
        onInteractionStart()
        active.historyRecorded = true
      }
      if (!active.historyRecorded) return

      const rawW = active.edge === 's' ? active.widthMm : active.widthMm + dxMm
      const rawH = active.edge === 'e' ? active.heightMm : active.heightMm + dyMm
      const snapped = computeResizeSnap(
        active.index,
        active.edge,
        rawW,
        rawH,
        elements,
        paper,
        { snapEnabled: snapEnabled && !disableSnapForEvent, gridStepMm: 0.5 },
      )
      setGuides(snapped.guides)
      onResize(active.index, snapped.widthMm, snapped.heightMm)
      setHudText(`W ${snapped.widthMm} × H ${snapped.heightMm} mm`)
      return
    }

    if (active.kind === 'marquee') {
      const { xMm, yMm } = toCanvasMm(event.clientX, event.clientY)
      active.curMmX = xMm
      active.curMmY = yMm
      const leftMm = Math.min(active.startMmX, xMm)
      const topMm = Math.min(active.startMmY, yMm)
      const widthMm = Math.abs(xMm - active.startMmX)
      const heightMm = Math.abs(yMm - active.startMmY)
      if (widthMm > 1.2 || heightMm > 1.2) {
        active.moved = true
        setMarqueeRect({ leftMm, topMm, widthMm, heightMm })
        const hits: number[] = []
        elements.forEach((el, idx) => {
          const ex = Number(el.xMm ?? 0)
          const ey = Number(el.yMm ?? 0)
          const ew = Math.max(2, Number(el.widthMm ?? 20))
          const eh = Math.max(2, Number(el.heightMm ?? 6))
          const intersects = ex <= leftMm + widthMm && ex + ew >= leftMm && ey <= topMm + heightMm && ey + eh >= topMm
          if (intersects) hits.push(idx)
        })
        const merged = active.shiftHeld
          ? Array.from(new Set([...active.baseSelection, ...hits]))
          : hits
        onSelectIndices(merged)
      }
    }
  }

  const pointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture?.(event.pointerId)
      }
    } catch { /* synthetic event */ }
    const active = drag.current
    if (active?.kind === 'move' && !active.moved && active.wasAlreadySelected && !active.shiftHeld && active.movingIndices.length > 1) {
      onSelectIndices([active.clickedIndex])
    } else if (active?.kind === 'marquee' && !active.moved && !active.shiftHeld) {
      onSelectIndices([])
    }
    drag.current = null
    setGuides([])
    setMarqueeRect(null)
    setHudText('')
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!editable) return
    const targetTag = (event.target as HTMLElement | null)?.tagName ?? ''
    if (targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT') return

    const mod = event.metaKey || event.ctrlKey
    if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      onSelectIndices(elements.map((_, i) => i))
      return
    }
    if (mod && event.key.toLowerCase() === 'd' && selectedIndices.length > 0) {
      event.preventDefault()
      onDuplicateSelected()
      return
    }
    if (mod && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) onRedo()
      else onUndo()
      return
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && selectedIndices.length > 0) {
      event.preventDefault()
      onDeleteSelected()
      return
    }
    if (selectedIndices.length > 0) {
      const step = event.shiftKey ? 2 : 0.5
      switch (event.key) {
        case 'ArrowLeft': event.preventDefault(); onNudge(-step, 0); break
        case 'ArrowRight': event.preventDefault(); onNudge(step, 0); break
        case 'ArrowUp': event.preventDefault(); onNudge(0, -step); break
        case 'ArrowDown': event.preventDefault(); onNudge(0, step); break
      }
    }
  }

  const handleCanvasDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!editable || !onDropItem) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    const { xMm, yMm } = toCanvasMm(event.clientX, event.clientY)
    setDropGhostMm({
      xMm: roundMm(Math.min(Math.max(0, width - 20), xMm), 0.5),
      yMm: roundMm(Math.min(Math.max(0, height - 6), yMm), 0.5),
    })
  }

  const handleCanvasDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDropGhostMm(null)
    if (!editable || !onDropItem) return
    const payload = decodeDragPayload(event.dataTransfer.getData(DRAG_MIME))
    if (!payload) return
    const { xMm, yMm } = toCanvasMm(event.clientX, event.clientY)
    onDropItem(payload, roundMm(xMm, 0.5), roundMm(yMm, 0.5))
  }

  const beginInlineEdit = (index: number, element: LayoutRecord) => {
    if (!editable || !onPatchElement || String(element.type ?? 'text') !== 'text') return
    setEditingIndex(index)
    setEditingValue(String(element.template ?? element.text ?? ''))
  }

  const commitInlineEdit = () => {
    if (editingIndex == null || !onPatchElement) {
      setEditingIndex(null)
      return
    }
    const target = elements[editingIndex]
    if (target) {
      onPatchElement(editingIndex, target.template != null ? { template: editingValue } : { text: editingValue })
    }
    setEditingIndex(null)
  }

  const handleElementContextMenu = (event: ReactMouseEvent<HTMLDivElement>, index: number) => {
    if (!editable) return
    event.preventDefault()
    event.stopPropagation()
    if (!selectedSet.has(index)) onSelectIndices([index])
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return
    setContextMenu({ leftPx: event.clientX - rect.left, topPx: event.clientY - rect.top, index })
  }

  const rulerTicksX: number[] = []
  for (let mm = 10; mm <= width; mm += 10) rulerTicksX.push(mm)
  const rulerTicksY: number[] = []
  for (let mm = 10; mm <= height; mm += 10) rulerTicksY.push(mm)

  const gridStyle = showGrid
    ? ({ '--print-grid-step': `${5 * scale}px` } as CSSProperties)
    : undefined

  return (
    <div className="print-canvas-wrapper" tabIndex={0} onKeyDown={handleKeyDown}>
      <div className="print-canvas-ruler-corner">mm</div>
      <div className="print-canvas-ruler-x" style={{ width: width * scale }} aria-hidden="true">
        {rulerTicksX.map((mm) => (
          <span key={mm} style={{ left: mm * scale }}>{mm}</span>
        ))}
      </div>
      <div className="print-canvas-ruler-y" style={{ height: height * scale }} aria-hidden="true">
        {rulerTicksY.map((mm) => (
          <span key={mm} style={{ top: mm * scale }}>{mm}</span>
        ))}
      </div>

      <div
        ref={canvasRef}
        className={`print-canvas ${showGrid ? 'has-grid' : ''}`}
        style={{ width: width * scale, height: height * scale, ...gridStyle }}
        onPointerDown={(e) => { setContextMenu(null); startMarquee(e) }}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerCancel={pointerUp}
        onDragOver={handleCanvasDragOver}
        onDragLeave={() => setDropGhostMm(null)}
        onDrop={handleCanvasDrop}
      >
        <div
          className="print-canvas-safe-margin"
          aria-hidden="true"
          style={{
            left: paper.marginLeftMm * scale,
            top: paper.marginTopMm * scale,
            width: Math.max(4, (width - paper.marginLeftMm - paper.marginRightMm) * scale),
            height: Math.max(4, (height - paper.marginTopMm - paper.marginBottomMm) * scale),
          }}
        />

        {elements.map((element, index) => {
          const type = String(element.type ?? 'text')
          const elId = String(element.id ?? '')
          const hasError = elId !== '' && errorElementIds.has(elId)
          const elWidth = Number(element.widthMm ?? 20)
          const elHeight = Number(element.heightMm ?? 6)
          const isSelected = selectedSet.has(index)
          const isSingleSelected = selectedIndices.length === 1 && isSelected
          const isKeyObject = isSelected && selectedIndices.length > 1 && selectedIndices[0] === index

          return (
            <div
              role="button"
              tabIndex={0}
              key={elId || index}
              data-index={index}
              className={`print-canvas-element is-${type} ${isSelected ? 'is-selected' : ''} ${isKeyObject ? 'is-key-object' : ''} ${element.border ? 'has-format-border' : ''} ${element.bold ? 'is-bold' : ''} ${hasError ? 'has-validation-error' : ''}`}
              onPointerDown={(event) => { setContextMenu(null); startMove(event, index) }}
              onPointerMove={pointerMove}
              onPointerUp={pointerUp}
              onPointerCancel={pointerUp}
              onDoubleClick={() => beginInlineEdit(index, element)}
              onContextMenu={(event) => handleElementContextMenu(event, index)}
              onKeyDown={(event) => {
                if (editingIndex === index) return
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onSelectIndices([index])
                }
              }}
              style={{
                left: Number(element.xMm ?? 0) * scale,
                top: Number(element.yMm ?? 0) * scale,
                width: Math.max(2, elWidth * scale),
                height: Math.max(2, elHeight * scale),
                '--print-el-font-size': `${Number(element.fontSize ?? 9) * 0.95}px`,
                textAlign: String(element.align ?? 'LEFT').toLowerCase() as 'left' | 'center' | 'right',
              } as CSSProperties}
            >
              {type === 'barcode' && <span className="print-barcode-demo" />}
              {type === 'qrcode' && <span className="print-qrcode-demo" />}
              {type === 'line' && <span className="print-line-demo" />}
              {type === 'box' && <span className="print-box-demo" />}
              {type === 'list' && (
                <span className="print-canvas-list-demo">
                  {(Array.isArray(element.columns) ? (element.columns as LayoutRecord[]) : [])
                    .map((col, ci) => (
                      <span key={ci}>{resolveTableCellSample(sampleData, String(element.path ?? ''), String(col.path ?? ''), col.template ? String(col.template) : undefined)}</span>
                    ))}
                </span>
              )}
              {type === 'text' && (editingIndex === index
                ? <input className="print-canvas-inline-input" aria-label="编辑画布文字" autoFocus value={editingValue} onChange={(e) => setEditingValue(e.target.value)} onBlur={commitInlineEdit} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Enter') commitInlineEdit(); if (e.key === 'Escape') setEditingIndex(null) }} />
                : renderElementPreviewText(element, sampleData))}
              {editable && isSingleSelected && (
                <>
                  <span
                    className="print-canvas-resize-handle is-e"
                    role="presentation"
                    onPointerDown={(event) => startResize(event, index, 'e', element)}
                    onPointerMove={pointerMove}
                    onPointerUp={pointerUp}
                    onPointerCancel={pointerUp}
                  />
                  <span
                    className="print-canvas-resize-handle is-s"
                    role="presentation"
                    onPointerDown={(event) => startResize(event, index, 's', element)}
                    onPointerMove={pointerMove}
                    onPointerUp={pointerUp}
                    onPointerCancel={pointerUp}
                  />
                  <span
                    className="print-canvas-resize-handle"
                    role="presentation"
                    onPointerDown={(event) => startResize(event, index, 'se', element)}
                    onPointerMove={pointerMove}
                    onPointerUp={pointerUp}
                    onPointerCancel={pointerUp}
                  />
                </>
              )}
            </div>
          )
        })}

        {guides.map((guide, i) => (
          <div
            key={`${guide.orientation}-${guide.posMm}-${i}`}
            aria-hidden="true"
            className={`print-canvas-guide is-${guide.orientation} is-${guide.kind}`}
            style={
              guide.orientation === 'vertical'
                ? { left: guide.posMm * scale, top: guide.startMm * scale, height: Math.max(4, (guide.endMm - guide.startMm) * scale) }
                : { top: guide.posMm * scale, left: guide.startMm * scale, width: Math.max(4, (guide.endMm - guide.startMm) * scale) }
            }
          />
        ))}

        {marqueeRect && (
          <div
            className="print-canvas-marquee"
            aria-hidden="true"
            style={{
              left: marqueeRect.leftMm * scale,
              top: marqueeRect.topMm * scale,
              width: marqueeRect.widthMm * scale,
              height: marqueeRect.heightMm * scale,
            }}
          />
        )}

        {dropGhostMm && (
          <div className="print-canvas-drop-ghost" aria-hidden="true" style={{ left: dropGhostMm.xMm * scale, top: dropGhostMm.yMm * scale, width: 32 * scale, height: 7 * scale }} />
        )}

        {contextMenu && editable && (
          <div className="print-canvas-context-menu" style={{ left: contextMenu.leftPx, top: contextMenu.topPx }} onPointerDown={(e) => e.stopPropagation()}>
            <Button size="sm" variant="text" onClick={() => { setContextMenu(null); onDuplicateSelected() }}>复制元素</Button>
            {onAlign && <Button size="sm" variant="text" onClick={() => { setContextMenu(null); onAlign('centerX') }}>水平居中</Button>}
            {onMatchFullWidth && <Button size="sm" variant="text" onClick={() => { setContextMenu(null); onMatchFullWidth() }}>通栏宽</Button>}
            <Button size="sm" variant="text" onClick={() => { setContextMenu(null); onDeleteSelected() }}>删除</Button>
          </div>
        )}

        {hudText && (
          <div className="print-canvas-hud" aria-live="off">{hudText}</div>
        )}
      </div>
    </div>
  )
}
