import { describe, expect, it } from 'vitest'
import { clinicalScoreTriggerIndex, diagnosisTriggersScore } from './clinicalScoreTrigger'

describe('clinicalScoreTrigger', () => {
  it('follows the backend trigger rules', () => {
    expect(diagnosisTriggersScore('cha2ds2_va', { code: 'I48.0', name: '阵发性心房颤动' })).toBe(true)
    expect(diagnosisTriggersScore('has_bled', { code: 'i48.1', name: '持续性心房颤动' })).toBe(true)
    expect(diagnosisTriggersScore('cha2ds2_va', { code: 'I48.0', name: '心房颤动待查' })).toBe(false)
    expect(diagnosisTriggersScore('crb_65', { code: 'J18.9', name: '肺炎' })).toBe(true)
    expect(diagnosisTriggersScore('crb_65', { code: 'J12', name: '病毒性肺炎' })).toBe(true)
    expect(diagnosisTriggersScore('crb_65', { code: 'J19', name: '肺炎' })).toBe(false)
    expect(diagnosisTriggersScore('crb_65', { code: 'J18.9', name: '吸入性肺炎' })).toBe(false)
    expect(diagnosisTriggersScore('centor', { code: 'J02.9', name: '急性咽炎' })).toBe(true)
    expect(diagnosisTriggersScore('centor', { code: 'J03.9', name: '急性扁桃体炎' })).toBe(true)
    expect(diagnosisTriggersScore('centor', { code: 'J04', name: '喉炎' })).toBe(false)
  })
  it('picks the first matching diagnosis, else the primary one', () => {
    const list = [{ code: 'I10', name: '高血压' }, { code: 'I48.0', name: '房颤' }, { code: 'I48.1', name: '房颤' }]
    expect(clinicalScoreTriggerIndex(list, ['cha2ds2_va', 'has_bled'])).toBe(1)
    expect(clinicalScoreTriggerIndex(list, ['crb_65'])).toBe(0)
    expect(clinicalScoreTriggerIndex([], ['crb_65'])).toBe(-1)
  })
})
