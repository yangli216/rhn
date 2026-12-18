import { describe, expect, it, vi } from 'vitest'
import type { InpatientOrder } from '../../shared/api/inpatientApi'
import {
  computePendingGroupMeta,
  submitPendingInpatientOrderDrafts,
  type PendingInpatientOrderDraft,
} from './inpatientOrderDraftQueue'

const baseOrder: InpatientOrder = {
  id: 'srv-1',
  revision: 0,
  orderNo: 'IO001',
  orderCategory: 'MEDICATION',
  durationType: 'LONG_TERM',
  status: 'DRAFT',
  episodeId: 'ep-1',
  episodeNo: 'ZY001',
  encounterId: 'enc-1',
  residentId: 'res-1',
  residentName: '张三',
  organizationId: 'org-1',
  departmentId: 'dept-1',
  itemCode: 'MED-1',
  itemName: '0.9%氯化钠注射液',
  authoredBy: 'doc-1',
  authoredAt: '2026-12-17T08:00:00Z',
  tasks: [],
}

describe('inpatientOrderDraftQueue', () => {
  it('computes bracket positions for local infusion groups', () => {
    const drafts: PendingInpatientOrderDraft[] = [
      {
        localId: 'g1-head',
        orderCategory: 'MEDICATION',
        durationType: 'LONG_TERM',
        priorityCode: 'ROUTINE',
        itemName: '0.9%氯化钠注射液',
        infusionGroupMode: 'NEW',
        infusionRateText: '40滴/分',
      },
      {
        localId: 'g1-tail',
        orderCategory: 'MEDICATION',
        durationType: 'LONG_TERM',
        priorityCode: 'ROUTINE',
        itemName: '头孢呋辛钠',
        infusionGroupMode: 'LOCAL',
        localInfusionGroupId: 'g1-head',
      },
    ]

    const meta = computePendingGroupMeta(drafts)
    expect(meta.get('g1-head')).toMatchObject({ bracketPosition: 'HEAD', isHead: true, groupSize: 2, rateText: '40滴/分' })
    expect(meta.get('g1-tail')).toMatchObject({ bracketPosition: 'TAIL', isHead: false, groupSize: 2 })
  })

  it('resolves local infusion group leader id before submitting child members and keeps failed drafts', async () => {
    const drafts: PendingInpatientOrderDraft[] = [
      {
        localId: 'local-leader',
        orderCategory: 'MEDICATION',
        durationType: 'LONG_TERM',
        priorityCode: 'URGENT',
        catalogItemId: 'cat-1',
        itemCode: 'NS-250',
        itemName: '0.9%氯化钠注射液',
        dosageAmount: 250,
        dosageUnit: 'ml',
        routeCode: 'IVGTT',
        frequencyCode: 'BID',
        selfProvided: false,
        firstDayTimes: 1,
        infusionGroupMode: 'NEW',
        infusionRateText: '40滴/分',
      },
      {
        localId: 'local-child',
        orderCategory: 'MEDICATION',
        durationType: 'LONG_TERM',
        priorityCode: 'URGENT',
        catalogItemId: 'cat-2',
        itemCode: 'CEF-15',
        itemName: '头孢呋辛钠',
        dosageAmount: 1.5,
        dosageUnit: 'g',
        routeCode: 'IVGTT',
        frequencyCode: 'BID',
        infusionGroupMode: 'LOCAL',
        localInfusionGroupId: 'local-leader',
      },
      {
        localId: 'local-service-fail',
        orderCategory: 'SERVICE',
        durationType: 'TEMPORARY',
        priorityCode: 'STAT',
        catalogItemId: 'svc-1',
        itemCode: 'CBC',
        itemName: '血常规',
        quantity: 2,
        infusionGroupMode: 'NONE',
      },
    ]

    const createDraft = vi.fn()
      .mockResolvedValueOnce({ ...baseOrder, id: 'server-leader-id', itemName: '0.9%氯化钠注射液' })
      .mockResolvedValueOnce({ ...baseOrder, id: 'server-child-id', itemName: '头孢呋辛钠', infusionGroupId: 'server-leader-id' })
      .mockRejectedValueOnce(new Error('项目不可开立'))

    const result = await submitPendingInpatientOrderDrafts(drafts, 'ep-1', createDraft, (err) => (err as Error).message)

    expect(createDraft).toHaveBeenNthCalledWith(1, expect.objectContaining({
      episodeId: 'ep-1',
      priorityCode: 'URGENT',
      firstDayTimes: 1,
      startInfusionGroup: true,
      infusionRateText: '40滴/分',
    }))
    expect(createDraft).toHaveBeenNthCalledWith(2, expect.objectContaining({
      episodeId: 'ep-1',
      infusionGroupId: 'server-leader-id',
      startInfusionGroup: undefined,
    }))
    expect(createDraft).toHaveBeenNthCalledWith(3, expect.objectContaining({
      episodeId: 'ep-1',
      orderCategory: 'SERVICE',
      priorityCode: 'STAT',
      quantity: 2,
    }))
    expect(result.created).toHaveLength(2)
    expect(result.remaining).toHaveLength(1)
    expect(result.remaining[0].localId).toBe('local-service-fail')
    expect(result.failures).toEqual([{ localId: 'local-service-fail', itemName: '血常规', message: '项目不可开立' }])
  })
})
