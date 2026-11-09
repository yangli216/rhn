import type { ClinicalScoreCode } from '../../../../shared/api/clinicalAiApi'

/** Mirrors backend `ClinicalScoreRules.triggers` code/name rules (age gates are already reflected by the returned cards). */
const UNCONFIRMED = ['待查', '?', '？', '疑似']

function inRange(code: string, letter: string, from: number, to: number) {
  if (code.length < 3 || !code.startsWith(letter) || !/\d/.test(code[1]) || !/\d/.test(code[2])) return false
  const value = Number(code.slice(1, 3))
  return value >= from && value <= to
}

export function diagnosisTriggersScore(calculator: string, diagnosis: ClinicalScoreCode) {
  const code = (diagnosis.code ?? '').trim().toUpperCase(), name = diagnosis.name ?? ''
  switch (calculator) {
    case 'cha2ds2_va': case 'has_bled': return code.startsWith('I48') && !UNCONFIRMED.some(word => name.includes(word))
    case 'crb_65': return inRange(code, 'J', 12, 18) && !name.includes('医院获得性') && !name.includes('吸入性')
    case 'centor': return code.startsWith('J02') || code.startsWith('J03')
    default: return false
  }
}

/**
 * Index of the diagnosis that triggered the shown scores: the first one matching any shown calculator,
 * otherwise the primary diagnosis (first in the list). -1 when there are no diagnoses.
 */
export function clinicalScoreTriggerIndex(diagnoses: ClinicalScoreCode[], calculators: string[]) {
  const matched = diagnoses.findIndex(item => calculators.some(calculator => diagnosisTriggersScore(calculator, item)))
  return matched >= 0 ? matched : diagnoses.length ? 0 : -1
}
