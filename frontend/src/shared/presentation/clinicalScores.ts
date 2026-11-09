import type { StatusTone } from '../ui'

/** 门诊临床评分的展示文案与语气，业务判断只看编码。 */
export const clinicalScoreStatuses: Record<string, { label: string; tone: StatusTone }> = {
  COMPLETE: { label: '已完成', tone: 'success' },
  PENDING: { label: '待确认', tone: 'warning' },
  UNAVAILABLE: { label: '服务不可用', tone: 'neutral' },
  SPECIAL_POPULATION: { label: '特殊人群', tone: 'info' },
}

/** 收起时一行摘要使用的量表简称；未登记的量表回退为卡片标题。 */
export const clinicalScoreShortNames: Record<string, string> = {
  cha2ds2_va: 'CHA2DS2-VA', has_bled: '出血风险因素', crb_65: 'CRB-65', centor: '改良 Centor',
}

/** 未抗凝原因的固定选项（契约 allowableValues）；服务端尚未提供对应名称字段。 */
export const noAnticoagulationReasonOptions = [
  { value: 'PATIENT_REFUSED', label: '患者拒绝' }, { value: 'CONTRAINDICATED', label: '存在禁忌' },
  { value: 'SPECIALIST_REFERRAL', label: '转专科评估' }, { value: 'OTHER', label: '其他' },
]
export const noAnticoagulationReasonLabel = (value?: string | null) =>
  noAnticoagulationReasonOptions.find(option => option.value === value)?.label ?? value ?? '—'

/** 可选的特殊人群条目（CHA2DS2-VA）：病历未提及时为空，不计入待确认，展示为“未提及”。 */
const specialPopulationItems: Record<string, ReadonlySet<string>> = {
  cha2ds2_va: new Set(['hcm', 'cardiac_amyloidosis', 'mechanical_valve', 'moderate_severe_mitral_stenosis']),
}
export const isSpecialPopulationItem = (calculator?: string | null, key?: string | null) =>
  Boolean(calculator && key && specialPopulationItems[calculator]?.has(key))

/** 条目值的展示文案：是/否/数值；空值对特殊人群条目为“未提及”，其他为“待确认”。 */
export function clinicalScoreValueText(calculator: string | null | undefined, key: string | null | undefined, value: unknown) {
  if (value === true) return '有'
  if (value === false) return '无'
  if (typeof value === 'number') return String(value)
  return isSpecialPopulationItem(calculator, key) ? '未提及' : '待确认'
}
