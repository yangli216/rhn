import type { PrintMediaProfile } from '../../../shared/api/printingApi'
import type { LayoutConfig, LayoutRecord } from './layoutModel'

export interface PaperMetrics {
  widthMm: number
  heightMm: number
  marginLeftMm: number
  marginRightMm: number
  marginTopMm: number
  marginBottomMm: number
}

export interface SnapGuide {
  orientation: 'vertical' | 'horizontal'
  posMm: number
  startMm: number
  endMm: number
  kind: 'element' | 'paper' | 'margin'
}

export type AlignDirection = 'left' | 'centerX' | 'right' | 'top' | 'middleY' | 'bottom'
export type DistributeDirection = 'horizontal' | 'vertical'
export type SizeMatchMode = 'width' | 'height' | 'fullWidth'

export interface SnapOptions {
  snapEnabled: boolean
  gridStepMm?: number
  thresholdMm?: number
}

const EPS = 0.05

export function roundMm(value: number, step = 0.5): number {
  if (!Number.isFinite(value)) return 0
  if (step <= 0) return Math.round(value * 10) / 10
  return Math.round(value / step) * step
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(max, Math.max(min, value))
}

export function extractPaperMetrics(config: LayoutConfig, media?: PrintMediaProfile): PaperMetrics {
  const paper = config.paper ?? {}
  const widthMm = Number(paper.widthMm ?? media?.widthMm ?? 80)
  const heightMm = Number(paper.heightMm ?? media?.heightMm ?? 55)
  const fallbackMargin = paper.marginMm != null ? Number(paper.marginMm) : undefined
  return {
    widthMm,
    heightMm,
    marginLeftMm: Number(paper.marginLeftMm ?? fallbackMargin ?? media?.marginLeftMm ?? 2),
    marginRightMm: Number(paper.marginRightMm ?? fallbackMargin ?? media?.marginRightMm ?? 2),
    marginTopMm: Number(paper.marginTopMm ?? fallbackMargin ?? media?.marginTopMm ?? 2),
    marginBottomMm: Number(paper.marginBottomMm ?? fallbackMargin ?? media?.marginBottomMm ?? 2),
  }
}

function safeBounds(paper: PaperMetrics) {
  const left = clamp(paper.marginLeftMm, 0, Math.max(0, paper.widthMm - 4))
  const right = clamp(paper.widthMm - paper.marginRightMm, left + 4, paper.widthMm)
  const top = clamp(paper.marginTopMm, 0, Math.max(0, paper.heightMm - 4))
  const bottom = clamp(paper.heightMm - paper.marginBottomMm, top + 4, paper.heightMm)
  return { left, right, top, bottom }
}

function rectOf(el: LayoutRecord) {
  const x = Number(el.xMm ?? 0)
  const y = Number(el.yMm ?? 0)
  const w = Math.max(0, Number(el.widthMm ?? 20))
  const h = Math.max(0, Number(el.heightMm ?? 6))
  return { x, y, w, h, right: x + w, bottom: y + h, cx: x + w / 2, cy: y + h / 2 }
}

interface AxisTarget {
  pos: number
  kind: SnapGuide['kind']
  spanStart: number
  spanEnd: number
}

function collectVerticalTargets(
  elements: LayoutRecord[],
  excluded: Set<number>,
  paper: PaperMetrics,
): AxisTarget[] {
  const safe = safeBounds(paper)
  const targets: AxisTarget[] = [
    { pos: safe.left, kind: 'margin', spanStart: safe.top, spanEnd: safe.bottom },
    { pos: paper.widthMm / 2, kind: 'paper', spanStart: 0, spanEnd: paper.heightMm },
    { pos: safe.right, kind: 'margin', spanStart: safe.top, spanEnd: safe.bottom },
  ]
  elements.forEach((el, idx) => {
    if (excluded.has(idx)) return
    const r = rectOf(el)
    targets.push({ pos: r.x, kind: 'element', spanStart: r.y, spanEnd: r.bottom })
    targets.push({ pos: r.cx, kind: 'element', spanStart: r.y, spanEnd: r.bottom })
    targets.push({ pos: r.right, kind: 'element', spanStart: r.y, spanEnd: r.bottom })
  })
  return targets
}

function collectHorizontalTargets(
  elements: LayoutRecord[],
  excluded: Set<number>,
  paper: PaperMetrics,
): AxisTarget[] {
  const safe = safeBounds(paper)
  const targets: AxisTarget[] = [
    { pos: safe.top, kind: 'margin', spanStart: safe.left, spanEnd: safe.right },
    { pos: paper.heightMm / 2, kind: 'paper', spanStart: 0, spanEnd: paper.widthMm },
    { pos: safe.bottom, kind: 'margin', spanStart: safe.left, spanEnd: safe.right },
  ]
  elements.forEach((el, idx) => {
    if (excluded.has(idx)) return
    const r = rectOf(el)
    targets.push({ pos: r.y, kind: 'element', spanStart: r.x, spanEnd: r.right })
    targets.push({ pos: r.cy, kind: 'element', spanStart: r.x, spanEnd: r.right })
    targets.push({ pos: r.bottom, kind: 'element', spanStart: r.x, spanEnd: r.right })
  })
  return targets
}

export function computeMoveSnap(
  movingIndices: number[],
  rawDxMm: number,
  rawDyMm: number,
  elements: LayoutRecord[],
  paper: PaperMetrics,
  options: SnapOptions,
): { dxMm: number; dyMm: number; guides: SnapGuide[] } {
  const valid = movingIndices.filter((i) => i >= 0 && i < elements.length)
  if (!valid.length) return { dxMm: 0, dyMm: 0, guides: [] }

  const excluded = new Set(valid)
  const rects = valid.map((i) => rectOf(elements[i]))
  const minX = Math.min(...rects.map((r) => r.x))
  const maxX = Math.max(...rects.map((r) => r.right))
  const minY = Math.min(...rects.map((r) => r.y))
  const maxY = Math.max(...rects.map((r) => r.bottom))

  const minDx = -minX
  const maxDx = paper.widthMm - maxX
  const minDy = -minY
  const maxDy = paper.heightMm - maxY

  const gridStep = options.gridStepMm ?? 0.5
  const threshold = options.thresholdMm ?? 1.2

  let dx = clamp(rawDxMm, minDx, maxDx)
  let dy = clamp(rawDyMm, minDy, maxDy)

  const vTargets = options.snapEnabled ? collectVerticalTargets(elements, excluded, paper) : []
  const hTargets = options.snapEnabled ? collectHorizontalTargets(elements, excluded, paper) : []

  let snappedX = false
  if (options.snapEnabled) {
    const movingXAnchors = [minX + dx, (minX + maxX) / 2 + dx, maxX + dx]
    let bestDeltaX = Number.POSITIVE_INFINITY
    for (const anchor of movingXAnchors) {
      for (const target of vTargets) {
        const diff = target.pos - anchor
        if (Math.abs(diff) <= threshold && Math.abs(diff) < Math.abs(bestDeltaX)) {
          const candidateDx = dx + diff
          if (candidateDx >= minDx - EPS && candidateDx <= maxDx + EPS) {
            bestDeltaX = diff
          }
        }
      }
    }
    if (Number.isFinite(bestDeltaX)) {
      dx = clamp(dx + bestDeltaX, minDx, maxDx)
      snappedX = true
    }
  }
  if (!snappedX && gridStep > 0) {
    dx = clamp(roundMm(minX + dx, gridStep) - minX, minDx, maxDx)
  }

  let snappedY = false
  if (options.snapEnabled) {
    const movingYAnchors = [minY + dy, (minY + maxY) / 2 + dy, maxY + dy]
    let bestDeltaY = Number.POSITIVE_INFINITY
    for (const anchor of movingYAnchors) {
      for (const target of hTargets) {
        const diff = target.pos - anchor
        if (Math.abs(diff) <= threshold && Math.abs(diff) < Math.abs(bestDeltaY)) {
          const candidateDy = dy + diff
          if (candidateDy >= minDy - EPS && candidateDy <= maxDy + EPS) {
            bestDeltaY = diff
          }
        }
      }
    }
    if (Number.isFinite(bestDeltaY)) {
      dy = clamp(dy + bestDeltaY, minDy, maxDy)
      snappedY = true
    }
  }
  if (!snappedY && gridStep > 0) {
    dy = clamp(roundMm(minY + dy, gridStep) - minY, minDy, maxDy)
  }

  dx = round1(dx)
  dy = round1(dy)

  const guides: SnapGuide[] = []
  if (options.snapEnabled) {
    const finalX = [minX + dx, (minX + maxX) / 2 + dx, maxX + dx]
    const finalY = [minY + dy, (minY + maxY) / 2 + dy, maxY + dy]
    const boxTop = minY + dy
    const boxBottom = maxY + dy
    const boxLeft = minX + dx
    const boxRight = maxX + dx

    const seenV = new Set<string>()
    for (const anchor of finalX) {
      for (const target of vTargets) {
        if (Math.abs(target.pos - anchor) <= EPS) {
          const pos = round1(target.pos)
          const key = `${pos}:${target.kind}`
          if (!seenV.has(key)) {
            seenV.add(key)
            guides.push({
              orientation: 'vertical',
              posMm: pos,
              startMm: Math.min(boxTop, target.spanStart),
              endMm: Math.max(boxBottom, target.spanEnd),
              kind: target.kind,
            })
          }
        }
      }
    }

    const seenH = new Set<string>()
    for (const anchor of finalY) {
      for (const target of hTargets) {
        if (Math.abs(target.pos - anchor) <= EPS) {
          const pos = round1(target.pos)
          const key = `${pos}:${target.kind}`
          if (!seenH.has(key)) {
            seenH.add(key)
            guides.push({
              orientation: 'horizontal',
              posMm: pos,
              startMm: Math.min(boxLeft, target.spanStart),
              endMm: Math.max(boxRight, target.spanEnd),
              kind: target.kind,
            })
          }
        }
      }
    }
  }

  return { dxMm: dx, dyMm: dy, guides }
}

export function computeResizeSnap(
  index: number,
  edge: 'e' | 's' | 'se',
  rawWidthMm: number,
  rawHeightMm: number,
  elements: LayoutRecord[],
  paper: PaperMetrics,
  options: SnapOptions,
): { widthMm: number; heightMm: number; guides: SnapGuide[] } {
  const el = elements[index]
  if (!el) return { widthMm: rawWidthMm, heightMm: rawHeightMm, guides: [] }
  const type = String(el.type ?? 'text')
  const minW = type === 'line' ? 0 : 4
  const minH = type === 'line' ? 0 : 3
  const x = Number(el.xMm ?? 0)
  const y = Number(el.yMm ?? 0)
  const maxW = Math.max(minW, paper.widthMm - x)
  const maxH = Math.max(minH, paper.heightMm - y)
  const gridStep = options.gridStepMm ?? 0.5
  const threshold = options.thresholdMm ?? 1.2
  const excluded = new Set([index])

  let widthMm = clamp(rawWidthMm, minW, maxW)
  let heightMm = clamp(rawHeightMm, minH, maxH)
  const guides: SnapGuide[] = []

  if (edge === 'e' || edge === 'se') {
    const vTargets = options.snapEnabled ? collectVerticalTargets(elements, excluded, paper) : []
    let bestDiff = Number.POSITIVE_INFINITY
    let matched: AxisTarget | null = null
    if (options.snapEnabled) {
      const rightEdge = x + widthMm
      for (const target of vTargets) {
        const diff = target.pos - rightEdge
        if (Math.abs(diff) <= threshold && Math.abs(diff) < Math.abs(bestDiff)) {
          const nextW = widthMm + diff
          if (nextW >= minW - EPS && nextW <= maxW + EPS) {
            bestDiff = diff
            matched = target
          }
        }
      }
    }
    if (matched) {
      widthMm = clamp(widthMm + bestDiff, minW, maxW)
      guides.push({
        orientation: 'vertical',
        posMm: round1(matched.pos),
        startMm: Math.min(y, matched.spanStart),
        endMm: Math.max(y + heightMm, matched.spanEnd),
        kind: matched.kind,
      })
    } else if (gridStep > 0) {
      widthMm = clamp(roundMm(widthMm, gridStep), minW, maxW)
    }
  }

  if (edge === 's' || edge === 'se') {
    const hTargets = options.snapEnabled ? collectHorizontalTargets(elements, excluded, paper) : []
    let bestDiff = Number.POSITIVE_INFINITY
    let matched: AxisTarget | null = null
    if (options.snapEnabled) {
      const bottomEdge = y + heightMm
      for (const target of hTargets) {
        const diff = target.pos - bottomEdge
        if (Math.abs(diff) <= threshold && Math.abs(diff) < Math.abs(bestDiff)) {
          const nextH = heightMm + diff
          if (nextH >= minH - EPS && nextH <= maxH + EPS) {
            bestDiff = diff
            matched = target
          }
        }
      }
    }
    if (matched) {
      heightMm = clamp(heightMm + bestDiff, minH, maxH)
      guides.push({
        orientation: 'horizontal',
        posMm: round1(matched.pos),
        startMm: Math.min(x, matched.spanStart),
        endMm: Math.max(x + widthMm, matched.spanEnd),
        kind: matched.kind,
      })
    } else if (gridStep > 0) {
      heightMm = clamp(roundMm(heightMm, gridStep), minH, maxH)
    }
  }

  return { widthMm: round1(widthMm), heightMm: round1(heightMm), guides }
}

export function alignElements(
  elements: LayoutRecord[],
  indices: number[],
  direction: AlignDirection,
  paper: PaperMetrics,
): LayoutRecord[] {
  const valid = indices.filter((i) => i >= 0 && i < elements.length)
  if (!valid.length) return elements

  const safe = safeBounds(paper)
  const selectedSet = new Set(valid)
  const rects = valid.map((i) => rectOf(elements[i]))

  const refLeft = valid.length === 1 ? safe.left : Math.min(...rects.map((r) => r.x))
  const refRight = valid.length === 1 ? safe.right : Math.max(...rects.map((r) => r.right))
  const refTop = valid.length === 1 ? safe.top : Math.min(...rects.map((r) => r.y))
  const refBottom = valid.length === 1 ? safe.bottom : Math.max(...rects.map((r) => r.bottom))
  const refCenterX = (refLeft + refRight) / 2
  const refMiddleY = (refTop + refBottom) / 2

  return elements.map((el, idx) => {
    if (!selectedSet.has(idx)) return el
    const r = rectOf(el)
    let nextX = r.x
    let nextY = r.y
    switch (direction) {
      case 'left': nextX = refLeft; break
      case 'centerX': nextX = refCenterX - r.w / 2; break
      case 'right': nextX = refRight - r.w; break
      case 'top': nextY = refTop; break
      case 'middleY': nextY = refMiddleY - r.h / 2; break
      case 'bottom': nextY = refBottom - r.h; break
    }
    return {
      ...el,
      xMm: round1(clamp(nextX, 0, Math.max(0, paper.widthMm - r.w))),
      yMm: round1(clamp(nextY, 0, Math.max(0, paper.heightMm - r.h))),
    }
  })
}

export function distributeElements(
  elements: LayoutRecord[],
  indices: number[],
  direction: DistributeDirection,
): LayoutRecord[] {
  const valid = indices.filter((i) => i >= 0 && i < elements.length)
  if (valid.length < 3) return elements

  const sorted = [...valid].sort((a, b) => {
    const ra = rectOf(elements[a])
    const rb = rectOf(elements[b])
    return direction === 'horizontal' ? (ra.x - rb.x || a - b) : (ra.y - rb.y || a - b)
  })

  const rects = sorted.map((i) => rectOf(elements[i]))
  const firstStart = direction === 'horizontal' ? rects[0].x : rects[0].y
  const lastEnd = direction === 'horizontal' ? rects[rects.length - 1].right : rects[rects.length - 1].bottom
  const totalSize = rects.reduce((sum, r) => sum + (direction === 'horizontal' ? r.w : r.h), 0)
  const gap = (lastEnd - firstStart - totalSize) / (sorted.length - 1)

  const updates = new Map<number, LayoutRecord>()
  let cursor = firstStart
  sorted.forEach((idx, posIdx) => {
    const r = rects[posIdx]
    const size = direction === 'horizontal' ? r.w : r.h
    if (posIdx > 0 && posIdx < sorted.length - 1) {
      updates.set(
        idx,
        direction === 'horizontal'
          ? { ...elements[idx], xMm: round1(cursor) }
          : { ...elements[idx], yMm: round1(cursor) },
      )
    }
    cursor += size + gap
  })

  return elements.map((el, idx) => updates.get(idx) ?? el)
}

export function matchElementSize(
  elements: LayoutRecord[],
  indices: number[],
  mode: SizeMatchMode,
  paper: PaperMetrics,
): LayoutRecord[] {
  const valid = indices.filter((i) => i >= 0 && i < elements.length)
  if (!valid.length) return elements
  if ((mode === 'width' || mode === 'height') && valid.length < 2) return elements

  const selectedSet = new Set(valid)
  const safe = safeBounds(paper)
  const keyRect = rectOf(elements[valid[0]])

  return elements.map((el, idx) => {
    if (!selectedSet.has(idx)) return el
    const r = rectOf(el)
    if (mode === 'fullWidth') {
      const targetW = Math.max(4, safe.right - safe.left)
      return { ...el, xMm: round1(safe.left), widthMm: round1(targetW) }
    }
    if (mode === 'width') {
      const targetW = clamp(keyRect.w, 4, Math.max(4, paper.widthMm - r.x))
      return { ...el, widthMm: round1(targetW) }
    }
    const minH = String(el.type ?? 'text') === 'line' ? 0 : 3
    const targetH = clamp(keyRect.h, minH, Math.max(minH, paper.heightMm - r.y))
    return { ...el, heightMm: round1(targetH) }
  })
}

export function packElementsVertically(
  elements: LayoutRecord[],
  indices: number[],
  gapMm = 1.5,
  paper: PaperMetrics,
): LayoutRecord[] {
  const valid = indices.filter((i) => i >= 0 && i < elements.length)
  if (valid.length < 2) return elements

  const sorted = [...valid].sort((a, b) => rectOf(elements[a]).y - rectOf(elements[b]).y || a - b)
  const minX = Math.min(...sorted.map((i) => rectOf(elements[i]).x))
  let cursorY = rectOf(elements[sorted[0]]).y
  const updates = new Map<number, LayoutRecord>()

  sorted.forEach((idx) => {
    const el = elements[idx]
    const r = rectOf(el)
    const nextX = clamp(minX, 0, Math.max(0, paper.widthMm - r.w))
    const nextY = clamp(cursorY, 0, Math.max(0, paper.heightMm - r.h))
    updates.set(idx, { ...el, xMm: round1(nextX), yMm: round1(nextY) })
    cursorY = nextY + r.h + gapMm
  })

  return elements.map((el, idx) => updates.get(idx) ?? el)
}

export function arrangeElementsAsGrid(
  elements: LayoutRecord[],
  indices: number[],
  columns: 2 | 3,
  gapXMm = 2,
  gapYMm = 2,
  paper: PaperMetrics,
): LayoutRecord[] {
  const valid = indices.filter((i) => i >= 0 && i < elements.length)
  if (valid.length < 2) return elements

  const safe = safeBounds(paper)
  const safeWidth = Math.max(8, safe.right - safe.left)
  const colWidth = round1(Math.max(8, (safeWidth - (columns - 1) * gapXMm) / columns))

  const sorted = [...valid].sort((a, b) => {
    const ra = rectOf(elements[a])
    const rb = rectOf(elements[b])
    const rowA = Math.round(ra.y / 4)
    const rowB = Math.round(rb.y / 4)
    return rowA !== rowB ? rowA - rowB : (ra.x - rb.x || a - b)
  })

  let cursorY = clamp(Math.min(...sorted.map((i) => rectOf(elements[i]).y)), safe.top, safe.bottom)
  const updates = new Map<number, LayoutRecord>()

  for (let start = 0; start < sorted.length; start += columns) {
    const rowIndices = sorted.slice(start, start + columns)
    const maxRowHeight = Math.max(...rowIndices.map((idx) => rectOf(elements[idx]).h), 4)
    rowIndices.forEach((idx, colIdx) => {
      const el = elements[idx]
      const r = rectOf(el)
      const xMm = round1(safe.left + colIdx * (colWidth + gapXMm))
      const yMm = round1(clamp(cursorY, 0, Math.max(0, paper.heightMm - r.h)))
      const boundedWidth = round1(Math.min(colWidth, Math.max(4, paper.widthMm - xMm)))
      updates.set(idx, { ...el, xMm, yMm, widthMm: boundedWidth })
    })
    cursorY = round1(cursorY + maxRowHeight + gapYMm)
  }

  return elements.map((el, idx) => updates.get(idx) ?? el)
}
