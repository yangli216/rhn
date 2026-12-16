import type { InpatientOrder } from '../../shared/api/inpatientApi'

export type InfusionBracketPosition = 'NONE' | 'SOLO' | 'HEAD' | 'MID' | 'TAIL'

export interface GroupedInpatientOrder {
  order: InpatientOrder
  groupId?: string
  bracketPosition: InfusionBracketPosition
  groupSize: number
  isHead: boolean
  canAppendToGroup: boolean
}

/**
 * 将住院医嘱按输液组聚类并在首条成员出现位置展开。
 * 组内优先将主药（id === infusionGroupId）排在首位，其余成员保持原顺序。
 */
export function groupInpatientOrders(orders: InpatientOrder[]): GroupedInpatientOrder[] {
  const clusters = new Map<string, InpatientOrder[]>()
  for (const order of orders) {
    const groupId = order.infusionGroupId?.trim()
    if (!groupId) continue
    const list = clusters.get(groupId) ?? []
    list.push(order)
    clusters.set(groupId, list)
  }

  const emittedGroups = new Set<string>()
  const result: GroupedInpatientOrder[] = []

  for (const order of orders) {
    const groupId = order.infusionGroupId?.trim()
    if (!groupId) {
      result.push({
        order,
        bracketPosition: 'NONE',
        groupSize: 1,
        isHead: false,
        canAppendToGroup: false,
      })
      continue
    }
    if (emittedGroups.has(groupId)) continue
    emittedGroups.add(groupId)

    const members = clusters.get(groupId) ?? [order]
    const headOrder = members.find((member) => member.id === groupId)
    const orderedMembers = headOrder
      ? [headOrder, ...members.filter((member) => member.id !== groupId)]
      : members
    const canAppendToGroup = orderedMembers.every((member) => member.status === 'DRAFT')
    const groupSize = orderedMembers.length

    orderedMembers.forEach((member, index) => {
      const bracketPosition: InfusionBracketPosition = groupSize === 1
        ? 'SOLO'
        : index === 0
          ? 'HEAD'
          : index === groupSize - 1
            ? 'TAIL'
            : 'MID'
      result.push({
        order: member,
        groupId,
        bracketPosition,
        groupSize,
        isHead: index === 0,
        canAppendToGroup,
      })
    })
  }

  return result
}
