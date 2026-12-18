import type {
  InpatientOrder,
  InpatientOrderCategory,
  InpatientOrderDraftInput,
  InpatientOrderDurationType,
  InpatientOrderPriorityCode,
} from '../../shared/api/inpatientApi'

export type PendingInfusionGroupMode = 'NONE' | 'NEW' | 'LOCAL' | 'EXISTING'

export interface PendingInpatientOrderDraft {
  localId: string
  orderCategory: InpatientOrderCategory
  durationType: InpatientOrderDurationType
  priorityCode: InpatientOrderPriorityCode
  catalogItemId?: string
  itemCode?: string
  itemName: string
  spec?: string
  manufacturerName?: string
  unitCode?: string
  unitPrice?: number
  dosageAmount?: number
  dosageUnit?: string
  doseUnits?: string[]
  routeCode?: string
  routeName?: string
  frequencyCode?: string
  quantity?: number
  selfProvided?: boolean
  plannedStartAt?: string
  firstDayTimes?: number
  instructions?: string
  infusionGroupMode: PendingInfusionGroupMode
  localInfusionGroupId?: string
  existingInfusionGroupId?: string
  infusionRateText?: string
  skinTestRequired?: boolean
  antimicrobialLevel?: string
}

export interface InpatientNursingPreset {
  code: string
  name: string
  durationType: InpatientOrderDurationType
  frequencyCode?: string
  instructions?: string
}

export const INPATIENT_NURSING_PRESETS: readonly InpatientNursingPreset[] = [
  { code: 'NUR-L1', name: '一级护理', durationType: 'LONG_TERM', instructions: '每小时巡视观察病情变化' },
  { code: 'NUR-L2', name: '二级护理', durationType: 'LONG_TERM', instructions: '每两小时巡视患者' },
  { code: 'NUR-SP', name: '特级护理', durationType: 'LONG_TERM', instructions: '专人严密监护生命体征' },
  { code: 'DIET-LOW-SALT', name: '低盐低脂饮食', durationType: 'LONG_TERM' },
  { code: 'DIET-LIQUID', name: '流质饮食', durationType: 'LONG_TERM' },
  { code: 'DIET-FASTING', name: '禁食', durationType: 'TEMPORARY', instructions: '禁食禁饮' },
  { code: 'MON-ECG', name: '心电监护', durationType: 'LONG_TERM', instructions: '持续监测心率、血压及血氧饱和度' },
  { code: 'MON-O2', name: '持续低流量吸氧', durationType: 'LONG_TERM', instructions: '2L/min 鼻导管吸氧' },
  { code: 'MON-BG', name: '测末梢血糖', durationType: 'LONG_TERM', frequencyCode: 'QID', instructions: '三餐前及睡前监测' },
  { code: 'MON-IO', name: '记24小时出入量', durationType: 'LONG_TERM', frequencyCode: 'QD' },
]

export function inpatientOrderPriorityLabel(code?: InpatientOrderPriorityCode): string {
  if (code === 'URGENT') return '加急'
  if (code === 'STAT') return 'ST'
  return '常规'
}

export type PendingBracketPosition = 'NONE' | 'SOLO' | 'HEAD' | 'MID' | 'TAIL'

export interface PendingGroupMeta {
  groupKey: string | null
  bracketPosition: PendingBracketPosition
  isHead: boolean
  groupSize: number
  rateText?: string
}

/** 计算本地待保存医嘱队列中输液成组的括号连接关系。 */
export function computePendingGroupMeta(drafts: PendingInpatientOrderDraft[]): Map<string, PendingGroupMeta> {
  const groupKeys = drafts.map((draft) => {
    if (draft.infusionGroupMode === 'NEW') return `local:${draft.localId}`
    if (draft.infusionGroupMode === 'LOCAL' && draft.localInfusionGroupId) return `local:${draft.localInfusionGroupId}`
    if (draft.infusionGroupMode === 'EXISTING' && draft.existingInfusionGroupId) {
      return `existing:${draft.existingInfusionGroupId}`
    }
    return null
  })

  const membersByGroup = new Map<string, number[]>()
  groupKeys.forEach((key, index) => {
    if (!key) return
    const list = membersByGroup.get(key) ?? []
    list.push(index)
    membersByGroup.set(key, list)
  })

  const result = new Map<string, PendingGroupMeta>()
  drafts.forEach((draft, index) => {
    const key = groupKeys[index]
    if (!key) {
      result.set(draft.localId, { groupKey: null, bracketPosition: 'NONE', isHead: false, groupSize: 1 })
      return
    }
    const indices = membersByGroup.get(key) ?? [index]
    const posInGroup = indices.indexOf(index)
    const size = indices.length
    let bracketPosition: PendingBracketPosition = 'SOLO'
    if (size > 1) {
      if (posInGroup === 0) bracketPosition = 'HEAD'
      else if (posInGroup === size - 1) bracketPosition = 'TAIL'
      else bracketPosition = 'MID'
    }
    const leader = drafts[indices[0]]
    result.set(draft.localId, {
      groupKey: key,
      bracketPosition,
      isHead: posInGroup === 0,
      groupSize: size,
      rateText: leader?.infusionRateText,
    })
  })
  return result
}

/** 将一条本地待保存队列项转换为服务端开立草稿入参。 */
export function toInpatientOrderDraftInput(
  draft: PendingInpatientOrderDraft,
  episodeId: string,
  resolvedInfusionGroupId?: string,
): InpatientOrderDraftInput {
  const isNewGroup = draft.infusionGroupMode === 'NEW'
  const effectiveGroupId = draft.infusionGroupMode === 'LOCAL'
    ? resolvedInfusionGroupId
    : draft.infusionGroupMode === 'EXISTING'
      ? draft.existingInfusionGroupId
      : undefined
  return {
    episodeId,
    orderCategory: draft.orderCategory,
    durationType: draft.durationType,
    priorityCode: draft.priorityCode,
    catalogItemId: draft.catalogItemId,
    itemCode: draft.itemCode,
    itemName: draft.itemName,
    dosageAmount: draft.dosageAmount,
    dosageUnit: draft.dosageUnit,
    routeCode: draft.routeCode,
    frequencyCode: draft.frequencyCode,
    quantity: draft.orderCategory === 'SERVICE' ? draft.quantity : undefined,
    selfProvided: draft.orderCategory === 'MEDICATION' ? Boolean(draft.selfProvided) : undefined,
    plannedStartAt: draft.plannedStartAt || undefined,
    firstDayTimes: draft.durationType === 'LONG_TERM' ? draft.firstDayTimes : undefined,
    instructions: draft.instructions || undefined,
    startInfusionGroup: isNewGroup || undefined,
    infusionGroupId: effectiveGroupId || undefined,
    infusionRateText: isNewGroup ? draft.infusionRateText || undefined : undefined,
    commandCode: `ORDER-CREATE-${crypto.randomUUID()}`,
  }
}

export interface BatchDraftSubmitResult {
  created: InpatientOrder[]
  remaining: PendingInpatientOrderDraft[]
  failures: Array<{ localId: string; itemName: string; message: string }>
}

export function validatePendingInpatientOrderDrafts(drafts: PendingInpatientOrderDraft[]): string | null {
  for (const draft of drafts) {
    if (!draft.itemName.trim()) {
      return '请填写医嘱内容。'
    }
    if (draft.orderCategory === 'MEDICATION') {
      if (!draft.catalogItemId) return `「${draft.itemName}」缺少可开立药品产品。`
      if (draft.dosageAmount === undefined || Number.isNaN(draft.dosageAmount) || draft.dosageAmount <= 0 || !draft.dosageUnit?.trim()) {
        return `「${draft.itemName}」请填写有效剂量和单位。`
      }
      if (!draft.routeCode?.trim()) {
        return `「${draft.itemName}」请选择给药途径。`
      }
    } else if (draft.orderCategory === 'SERVICE') {
      if (!draft.catalogItemId) return `「${draft.itemName}」缺少诊疗项目信息。`
      if (draft.quantity !== undefined && (Number.isNaN(draft.quantity) || draft.quantity <= 0)) {
        return `「${draft.itemName}」数量必须大于 0。`
      }
    }
    if (draft.durationType === 'LONG_TERM' && draft.firstDayTimes !== undefined) {
      if (!Number.isInteger(draft.firstDayTimes) || draft.firstDayTimes < 1 || draft.firstDayTimes > 24) {
        return `「${draft.itemName}」首日次数须为 1–24 之间的整数。`
      }
    }
  }
  return null
}

/**
 * 顺序提交本地待保存队列：先创建新输液组主药以拿到服务端 infusionGroupId，
 * 再提交同组子药；若某条失败则保留在 remaining 中便于医生修正后重试。
 */
export async function submitPendingInpatientOrderDrafts(
  drafts: PendingInpatientOrderDraft[],
  episodeId: string,
  createDraft: (input: InpatientOrderDraftInput) => Promise<InpatientOrder>,
  formatError: (error: unknown) => string,
): Promise<BatchDraftSubmitResult> {
  const created: InpatientOrder[] = []
  const remaining: PendingInpatientOrderDraft[] = []
  const failures: Array<{ localId: string; itemName: string; message: string }> = []
  const localGroupToServerId = new Map<string, string>()

  for (const draft of drafts) {
    let resolvedGroupId: string | undefined
    if (draft.infusionGroupMode === 'LOCAL') {
      const targetLocalId = draft.localInfusionGroupId
      resolvedGroupId = targetLocalId ? localGroupToServerId.get(targetLocalId) : undefined
      if (!resolvedGroupId) {
        remaining.push(draft)
        failures.push({
          localId: draft.localId,
          itemName: draft.itemName,
          message: '所属输液组主药尚未保存成功，无法加入同组',
        })
        continue
      }
    }
    try {
      const payload = toInpatientOrderDraftInput(draft, episodeId, resolvedGroupId)
      const saved = await createDraft(payload)
      created.push(saved)
      if (draft.infusionGroupMode === 'NEW' && saved?.id) {
        localGroupToServerId.set(draft.localId, saved.id)
      }
    } catch (error) {
      remaining.push(draft)
      failures.push({
        localId: draft.localId,
        itemName: draft.itemName,
        message: formatError(error),
      })
    }
  }

  return { created, remaining, failures }
}

/** 将勾选的已开医嘱复制为新的本地待保存队列项（保留输液成组结构，清空开始时间为立即生效）。 */
export function cloneOrdersToPendingDrafts(orders: InpatientOrder[]): PendingInpatientOrderDraft[] {
  const serverGroupToLocalLeader = new Map<string, string>()
  const result: PendingInpatientOrderDraft[] = []

  for (const order of orders) {
    const localId = `pending-${crypto.randomUUID()}`
    let infusionGroupMode: PendingInfusionGroupMode = 'NONE'
    let localInfusionGroupId: string | undefined
    let infusionRateText: string | undefined

    if (order.infusionGroupId) {
      const existingLeader = serverGroupToLocalLeader.get(order.infusionGroupId)
      if (!existingLeader) {
        infusionGroupMode = 'NEW'
        infusionRateText = order.infusionRateText
        serverGroupToLocalLeader.set(order.infusionGroupId, localId)
      } else {
        infusionGroupMode = 'LOCAL'
        localInfusionGroupId = existingLeader
      }
    }

    result.push({
      localId,
      orderCategory: order.orderCategory,
      durationType: order.durationType,
      priorityCode: order.priorityCode ?? 'ROUTINE',
      catalogItemId: order.catalogItemId,
      itemCode: order.itemCode,
      itemName: order.itemName,
      spec: order.spec,
      manufacturerName: order.manufacturerName,
      unitCode: order.unitCode,
      dosageAmount: order.dosageAmount,
      dosageUnit: order.dosageUnit,
      doseUnits: order.dosageUnit ? [order.dosageUnit] : undefined,
      routeCode: order.routeCode,
      frequencyCode: order.frequencyCode,
      quantity: order.orderCategory === 'SERVICE' ? (order.quantity ?? 1) : undefined,
      selfProvided: order.orderCategory === 'MEDICATION' ? Boolean(order.selfProvided) : undefined,
      plannedStartAt: undefined,
      firstDayTimes: order.durationType === 'LONG_TERM' ? order.firstDayTimes : undefined,
      instructions: order.instructions,
      infusionGroupMode,
      localInfusionGroupId,
      infusionRateText,
    })
  }
  return result
}

