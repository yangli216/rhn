import type { SystemEnumDefinition } from '../shared/api/dictionaryApi'

/**
 * Sample of the inpatient and ward-delivery system enums the backend publishes (InpatientSystemEnums,
 * PharmacySystemEnums), in server order. Only dev sample pages and tests use it as a stand-in for
 * GET /api/platform/dictionaries/system-enums/{code}; screens always load the real enum.
 */
const definitions: Array<[code: string, name: string, items: Array<[code: string, name: string]>]> = [
  ['VIS_INPATIENT_ADMISSION_TYPE', '入院类型', [['GENERAL', '一般入院'], ['EMERGENCY', '急诊入院'], ['TRANSFER', '转院入院']]],
  ['VIS_INPATIENT_ADMISSION_SOURCE', '入院来源',
    [['OUTPATIENT', '门诊建议入院'], ['EMERGENCY', '急诊入院'], ['REFERRAL', '转诊入院'], ['DIRECT', '直接入院']]],
  ['VIS_INPATIENT_ADMISSION_METHOD', '入院方式',
    [['WALKING', '步行'], ['WHEELCHAIR', '轮椅'], ['STRETCHER', '平车'], ['AMBULANCE', '救护车']]],
  ['VIS_INPATIENT_CONDITION', '入院病情', [['GENERAL', '一般'], ['URGENT', '急症'], ['CRITICAL', '危重']]],
  ['VIS_INPATIENT_NURSING_LEVEL', '护理级别',
    [['LEVEL_III', '三级护理'], ['LEVEL_II', '二级护理'], ['LEVEL_I', '一级护理'], ['SPECIAL', '特级护理']]],
  ['VIS_INPATIENT_DIET', '住院饮食', [['NORMAL', '普通饮食'], ['SOFT', '软食'], ['LIQUID', '流质'], ['FASTING', '禁食']]],
  ['VIS_INPATIENT_PAYMENT_METHOD', '住院付费方式',
    [['BASIC_MEDICAL_INSURANCE', '基本医疗保险'], ['SELF_PAY', '自费'], ['COMMERCIAL_INSURANCE', '商业保险'], ['OTHER', '其他']]],
  ['VIS_INPATIENT_DISCHARGE_DISPOSITION', '离院方式', [['HOME', '回家'], ['TRANSFER', '转院'], ['DEATH', '死亡'], ['OTHER', '其他']]],
  ['SUP_WARD_DELIVERY_DISCREPANCY', '病区配送差异类型',
    [['SHORTAGE', '数量短少'], ['DAMAGED', '包装破损'], ['WRONG_ITEM', '品项不符'], ['OTHER', '其他']]],
  ['VIS_INPATIENT_ROOM_TYPE', '病房类型',
    [['ORDINARY', '普通'], ['SINGLE', '单人'], ['ISOLATION', '隔离'], ['RESCUE', '抢救']]],
  ['VIS_INPATIENT_BED_TYPE', '床位类型',
    [['PHYSICAL', '普通床位'], ['EXTRA', '加床'], ['VIRTUAL', '观察床'], ['HOME', '家庭病床']]],
  ['VIS_INPATIENT_GENDER_RESTRICTION', '性别限制',
    [['ANY', '不限'], ['1', '男'], ['2', '女']]],
  ['VIS_INPATIENT_BED_OPERATIONAL_STATUS', '床位运行状态',
    [['AVAILABLE', '可用'], ['CLEANING', '待清洁'], ['BLOCKED', '已封床'], ['MAINTENANCE', '维修中']]],
  ['VIS_LOCATION_STATUS', '位置档案状态',
    [['ACTIVE', '启用'], ['INACTIVE', '停用']]],
]

export function inpatientSystemEnumSample(code: string): SystemEnumDefinition | undefined {
  const definition = definitions.find(([definitionCode]) => definitionCode === code)
  return definition && {
    code, name: definition[1], description: definition[1],
    items: definition[2].map(([itemCode, name], index) => ({ code: itemCode, name, description: name, sortOrder: (index + 1) * 10 })),
  }
}

/** Display name of one item, for sample fixtures that mimic the server-translated `xxxText` fields. */
export function inpatientSystemEnumSampleName(code: string, itemCode?: string) {
  return inpatientSystemEnumSample(code)?.items.find((item) => item.code === itemCode)?.name
}
