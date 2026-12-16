import { describe, expect, it } from 'vitest'
import type { InpatientOrder } from '../../shared/api/inpatientApi'
import { groupInpatientOrders } from './inpatientOrderGroups'

function makeOrder(id: string, overrides: Partial<InpatientOrder> = {}): InpatientOrder {
  return {
    id,
    revision: 0,
    orderNo: `IO-${id}`,
    orderCategory: 'MEDICATION',
    durationType: 'TEMPORARY',
    status: 'DRAFT',
    episodeId: 'ep-1',
    episodeNo: 'ZY001',
    encounterId: 'enc-1',
    residentId: 'res-1',
    residentName: '张三',
    organizationId: 'org-1',
    departmentId: 'dept-1',
    itemCode: `CODE-${id}`,
    itemName: `药品-${id}`,
    authoredBy: 'doc-1',
    authoredAt: '2026-08-30T08:30:00+08:00',
    tasks: [],
    ...overrides,
  }
}

describe('groupInpatientOrders', () => {
  it('marks ungrouped orders as NONE and single-member infusion group as SOLO', () => {
    const grouped = groupInpatientOrders([
      makeOrder('o1'),
      makeOrder('o2', { infusionGroupId: 'o2' }),
    ])
    expect(grouped.map((entry) => ({
      id: entry.order.id,
      pos: entry.bracketPosition,
      size: entry.groupSize,
      isHead: entry.isHead,
      canAppend: entry.canAppendToGroup,
    }))).toEqual([
      { id: 'o1', pos: 'NONE', size: 1, isHead: false, canAppend: false },
      { id: 'o2', pos: 'SOLO', size: 1, isHead: true, canAppend: true },
    ])
  })

  it('assigns HEAD/TAIL for 2-drug groups and HEAD/MID/TAIL for 3-drug groups', () => {
    const twoDrug = groupInpatientOrders([
      makeOrder('g1-a', { infusionGroupId: 'g1-a' }),
      makeOrder('g1-b', { infusionGroupId: 'g1-a' }),
    ])
    expect(twoDrug.map((e) => [e.order.id, e.bracketPosition, e.isHead, e.groupSize])).toEqual([
      ['g1-a', 'HEAD', true, 2],
      ['g1-b', 'TAIL', false, 2],
    ])

    const threeDrug = groupInpatientOrders([
      makeOrder('g2-a', { infusionGroupId: 'g2-a' }),
      makeOrder('g2-b', { infusionGroupId: 'g2-a' }),
      makeOrder('g2-c', { infusionGroupId: 'g2-a' }),
    ])
    expect(threeDrug.map((e) => [e.order.id, e.bracketPosition, e.isHead, e.groupSize])).toEqual([
      ['g2-a', 'HEAD', true, 3],
      ['g2-b', 'MID', false, 3],
      ['g2-c', 'TAIL', false, 3],
    ])
  })

  it('clusters scattered group members at first appearance with head order first', () => {
    const grouped = groupInpatientOrders([
      makeOrder('m2', { infusionGroupId: 'm1' }),
      makeOrder('solo-mid'),
      makeOrder('m1', { infusionGroupId: 'm1' }),
      makeOrder('m3', { infusionGroupId: 'm1' }),
    ])
    expect(grouped.map((e) => [e.order.id, e.bracketPosition, e.isHead])).toEqual([
      ['m1', 'HEAD', true],
      ['m2', 'MID', false],
      ['m3', 'TAIL', false],
      ['solo-mid', 'NONE', false],
    ])
  })

  it('disallows appending when any member of the infusion group is not DRAFT', () => {
    const grouped = groupInpatientOrders([
      makeOrder('s1', { infusionGroupId: 's1', status: 'DRAFT' }),
      makeOrder('s2', { infusionGroupId: 's1', status: 'SIGNED' }),
    ])
    expect(grouped.every((e) => e.canAppendToGroup === false)).toBe(true)
  })
})
