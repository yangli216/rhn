import { describe, expect, it } from 'vitest'
import {
  alignElements,
  arrangeElementsAsGrid,
  computeMoveSnap,
  computeResizeSnap,
  distributeElements,
  matchElementSize,
  packElementsVertically,
  type PaperMetrics,
} from './canvasAlign'

const paper: PaperMetrics = {
  widthMm: 80,
  heightMm: 60,
  marginLeftMm: 4,
  marginRightMm: 4,
  marginTopMm: 4,
  marginBottomMm: 4,
}

describe('canvasAlign', () => {
  it('snaps moving element to sibling edge and paper center with guide lines', () => {
    const elements = [
      { id: 'a', type: 'text', xMm: 10, yMm: 10, widthMm: 30, heightMm: 6 },
      { id: 'b', type: 'text', xMm: 20, yMm: 22, widthMm: 30, heightMm: 6 },
    ]
    // Drag b left by -9.4mm => raw x = 10.6mm, within 1.2mm threshold of a.xMm (10)
    const snappedToA = computeMoveSnap([1], -9.4, 0, elements, paper, { snapEnabled: true, gridStepMm: 0.5 })
    expect(snappedToA.dxMm).toBe(-10)
    expect(snappedToA.guides.some((g) => g.orientation === 'vertical' && g.posMm === 10 && g.kind === 'element')).toBe(true)

    // Drag a center (x+15) near paper center (40mm) => raw x = 25.4mm
    const snappedCenter = computeMoveSnap([0], 15.4, 0, elements, paper, { snapEnabled: true, gridStepMm: 0.5 })
    expect(snappedCenter.dxMm).toBe(15)
    expect(snappedCenter.guides.some((g) => g.orientation === 'vertical' && g.posMm === 40 && g.kind === 'paper')).toBe(true)
  })

  it('snaps resize edge to sibling right edge or safe margin', () => {
    const elements = [
      { id: 'a', type: 'text', xMm: 10, yMm: 10, widthMm: 40, heightMm: 6 },
      { id: 'b', type: 'text', xMm: 10, yMm: 20, widthMm: 25, heightMm: 6 },
    ]
    const resized = computeResizeSnap(1, 'e', 39.5, 6, elements, paper, { snapEnabled: true, gridStepMm: 0.5 })
    expect(resized.widthMm).toBe(40)
    expect(resized.guides.some((g) => g.orientation === 'vertical' && g.posMm === 50)).toBe(true)
  })

  it('aligns single element to paper safe bounds and multiple elements to selection bounds', () => {
    const single = [{ id: 'a', type: 'text', xMm: 15, yMm: 12, widthMm: 20, heightMm: 6 }]
    expect(alignElements(single, [0], 'left', paper)[0].xMm).toBe(4)
    expect(alignElements(single, [0], 'centerX', paper)[0].xMm).toBe(30)
    expect(alignElements(single, [0], 'right', paper)[0].xMm).toBe(56)

    const multi = [
      { id: 'a', type: 'text', xMm: 10, yMm: 8, widthMm: 20, heightMm: 6 },
      { id: 'b', type: 'text', xMm: 18, yMm: 20, widthMm: 32, heightMm: 8 },
    ]
    const leftAligned = alignElements(multi, [0, 1], 'left', paper)
    expect(leftAligned.map((e) => e.xMm)).toEqual([10, 10])
    const rightAligned = alignElements(multi, [0, 1], 'right', paper)
    expect(rightAligned.map((e) => e.xMm)).toEqual([30, 18])
  })

  it('distributes three or more elements evenly, matches key-object size, and packs vertically', () => {
    const row = [
      { id: 'a', type: 'text', xMm: 4, yMm: 10, widthMm: 10, heightMm: 5 },
      { id: 'b', type: 'text', xMm: 18, yMm: 10, widthMm: 10, heightMm: 8 },
      { id: 'c', type: 'text', xMm: 64, yMm: 10, widthMm: 12, heightMm: 5 },
    ]
    // Total span 4..76 = 72mm, sum widths = 32mm => gap = 40/2 = 20mm => b.x = 4 + 10 + 20 = 34
    const distributed = distributeElements(row, [0, 1, 2], 'horizontal')
    expect(distributed.map((e) => e.xMm)).toEqual([4, 34, 64])

    const matchedW = matchElementSize(row, [0, 1, 2], 'width', paper)
    expect(matchedW.map((e) => e.widthMm)).toEqual([10, 10, 10])

    const fullW = matchElementSize([row[0]], [0], 'fullWidth', paper)
    expect(fullW[0]).toMatchObject({ xMm: 4, widthMm: 72 })

    const packed = packElementsVertically(
      [
        { id: 'p1', type: 'text', xMm: 14, yMm: 30, widthMm: 20, heightMm: 6 },
        { id: 'p2', type: 'text', xMm: 8, yMm: 10, widthMm: 20, heightMm: 5 },
      ],
      [0, 1],
      2,
      paper,
    )
    expect(packed[1]).toMatchObject({ xMm: 8, yMm: 10 })
    expect(packed[0]).toMatchObject({ xMm: 8, yMm: 17 })
  })

  it('arranges scattered canvas elements into equal-width 2-column and 3-column grids', () => {
    const scattered = [
      { id: 'f1', type: 'text', xMm: 12, yMm: 10, widthMm: 20, heightMm: 6 },
      { id: 'f2', type: 'text', xMm: 45, yMm: 11, widthMm: 24, heightMm: 6 },
      { id: 'f3', type: 'text', xMm: 8, yMm: 25, widthMm: 20, heightMm: 6 },
      { id: 'f4', type: 'text', xMm: 38, yMm: 24, widthMm: 20, heightMm: 6 },
    ]
    // Safe width = 72mm, gap = 2mm => 2 columns => colWidth = (72 - 2)/2 = 35mm
    const grid2 = arrangeElementsAsGrid(scattered, [0, 1, 2, 3], 2, 2, 2, paper)
    expect(grid2[0]).toMatchObject({ xMm: 4, yMm: 10, widthMm: 35 })
    expect(grid2[1]).toMatchObject({ xMm: 41, yMm: 10, widthMm: 35 })
    expect(grid2[2]).toMatchObject({ xMm: 4, yMm: 18, widthMm: 35 })
    expect(grid2[3]).toMatchObject({ xMm: 41, yMm: 18, widthMm: 35 })

    // 3 columns => colWidth = (72 - 4)/3 = 22.7mm
    const grid3 = arrangeElementsAsGrid(scattered, [0, 1, 2], 3, 2, 2, paper)
    expect(grid3.map((el) => el.widthMm).slice(0, 3)).toEqual([22.7, 22.7, 22.7])
    expect(grid3.map((el) => el.yMm).slice(0, 3)).toEqual([10, 10, 10])
  })
})
