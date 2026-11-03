import './MedicationSafetyFailures.css'

export interface MedicationSafetyRuleExecution {
  ruleCode: string
  ruleVersion?: number
  outcome: string
  failureCode?: string | null
}

interface FailureText { reason: string; advice: string }

const failureTexts: Record<string, FailureText> = {
  REQUIRED_INPUT_MISSING: {
    reason: '部分规则所需的处方或患者资料不全（如患者年龄、药品规格关联、疗程天数），未能完成评价',
    advice: '请核对处方及患者资料是否完整；资料补齐后重新检查，或按临床经验人工核对用药安全。',
  },
  RULE_SET_INCOMPLETE: {
    reason: '本次生效的规则集不完整，未能执行全部规则',
    advice: '请人工核对用药安全，并联系药剂科或信息科检查规则发布情况。',
  },
  RULE_VERSION_UNAVAILABLE: {
    reason: '部分规则的版本当前不可用，未能执行',
    advice: '请人工核对用药安全，并联系药剂科或信息科检查规则版本。',
  },
  RULE_EXECUTION_FAILED: {
    reason: '部分规则执行时出现系统异常，未能完成评价',
    advice: '请人工核对用药安全；若重新检查仍出现，请联系信息科。',
  },
  PRESCRIPTION_STATUS_UNSUPPORTED: {
    reason: '处方当前状态不支持合理用药评价',
    advice: '请确认处方是否处于草稿或有效状态，必要时返回修改后重新检查。',
  },
  MEDICATION_STATUS_UNSUPPORTED: {
    reason: '处方中有药品状态不支持合理用药评价',
    advice: '请核对处方中各药品的状态，必要时返回修改后重新检查。',
  },
  STANDARD_REFERENCE_MISSING: {
    reason: '处方中有药品尚未关联标准药品规格，规则无法识别该药品',
    advice: '请联系药剂科维护药品与标准规格的对应关系，期间请人工核对用药安全。',
  },
  STANDARD_REFERENCE_VERSION_MISMATCH: {
    reason: '处方中药品关联的标准规格版本与当前规则使用的版本不一致',
    advice: '请联系药剂科更新药品的标准规格关联，期间请人工核对用药安全。',
  },
  MEDICATION_SNAPSHOT_INVALID: {
    reason: '处方中有药品的资料记录异常，无法用于评价',
    advice: '请返回修改处方重新选择该药品；仍无法评价时请联系信息科。',
  },
  RULE_RUN_NOT_PERSISTED: {
    reason: '本次评价记录未能保存，无法留痕',
    advice: '请稍后重新检查；仍出现时请联系信息科，期间请人工核对用药安全。',
  },
}

const fallbackText: FailureText = {
  reason: '部分规则未能完成评价',
  advice: '请人工核对用药安全；如反复出现，请联系信息科并提供技术详情。',
}

export function describeMedicationSafetyFailure(code: string): FailureText {
  return failureTexts[code] ?? fallbackText
}

/** 评价不完整时的中文原因说明；原始代码仅折叠在“技术详情”中。 */
export function MedicationSafetyFailures({ failureCodes, ruleExecutions = [], ruleNames = {} }: {
  failureCodes: string[]
  ruleExecutions?: MedicationSafetyRuleExecution[]
  ruleNames?: Record<string, string>
}) {
  const codes = [...new Set(failureCodes)]
  if (!codes.length) return null
  return <div className="medication-safety-failures">
    <ul>
      {codes.map((code) => {
        const text = describeMedicationSafetyFailure(code)
        const rules = [...new Set(ruleExecutions.filter((item) => item.failureCode === code)
          .map((item) => ruleNames[item.ruleCode] ?? '用药规则核对'))]
        return <li key={code}>
          <p><strong>{text.reason}</strong>{rules.length > 0 && <small>（未完成：{rules.join('、')}）</small>}</p>
          <p>处理建议：{text.advice}</p>
        </li>
      })}
    </ul>
    <details>
      <summary>技术详情</summary>
      <small>{codes.join('、')}</small>
    </details>
  </div>
}
