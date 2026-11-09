import { formatLocaleDateTime } from '../format'
import { addDaysToDateKey, businessDayStartIso, businessToday } from '../businessTime'
export const decisionScenes = {
  ASSISTANT_RECOMMENDATIONS: '辅诊目录核查', PLAN_COMPILATION: '智能建方目录核查', OUTPATIENT_TRIAGE: '预检分诊辅助',
  CLINICAL_SCORES: '门诊临床评分',
}
export const decisionModes = { DISABLED: '关闭', SHADOW: '旁路观察', ASSIST: '人工辅助', RULE: '规则计算' }
export const decisionOutcomes = {
  MODE_DISABLED: '总开关关闭', SCENE_DISABLED: '场景未启用', CONFIGURATION_INCOMPLETE: '配置不完整',
  NOT_TRIGGERED: '尚无持久化触发记录', RECORDED: '已有运行记录', DISABLED: '未启用',
  CANDIDATE_SCOPE_INVALID: '候选范围无效', CANDIDATE_LIMIT: '候选超出上限', NO_INPUT: '资料未采集',
  SHADOW: '旁路完成', APPLIED: '匹配完成', ASSIST: '辅助完成', UNCERTAIN: '存在不确定建议',
  UNCONFIRMED_MATCH: '匹配未确定', DECISION_FAILED: '决策失败', FAILED: '决策失败', UNEXPECTED_ERROR: '异常回退',
  COMPUTED: '已计算', PARTIAL: '部分待确认', UNAVAILABLE: '服务不可用',
}
export const decisionComparisons = { COMPARABLE: '可比较', MANUAL_REVIEW: '原流程需人工核对', NOT_APPLICABLE: '本次不可比较' }
/** 规则计算（模式 RULE，如门诊临床评分）没有模型选择与基线，不比较、不进入待研判。 */
export const isRuleCalculation = (mode?: string | null) => mode === 'RULE'
export const RULE_CALCULATION_COMPARISON = '不适用（规则计算）'
export function comparisonText(run: { mode?: string | null; comparison?: string | null; equal?: boolean | null }) {
  if (isRuleCalculation(run.mode)) return RULE_CALCULATION_COMPARISON
  return run.comparison === 'COMPARABLE' ? run.equal ? '与基线一致' : '与基线不同' : labelOf(decisionComparisons, run.comparison)
}
export const decisionVerdicts = { APPROPRIATE: '建议适当', INAPPROPRIATE: '建议不适当', UNCERTAIN: '资料不足／暂无法研判' }
export const medicationEvaluationDecisions = { PASS: '未记录需处理项', WARN: '提醒核对', REQUIRE_OVERRIDE: '需填写理由', BLOCK: '阻止提交', UNAVAILABLE: '不可评价' }
export const labelOf = (labels: Record<string, string>, value?: string | null) => value ? labels[value] ?? value : '—'
export const observationTime = (value?: string | null) => value ? formatLocaleDateTime(value) : '—'
export function observationRange(days = 7) {
  const to = businessToday()
  return { from: addDaysToDateKey(to, -days + 1), to }
}
export function observationDates(from: string, to: string) {
  return { from: businessDayStartIso(from), to: businessDayStartIso(addDaysToDateKey(to, 1)) }
}
