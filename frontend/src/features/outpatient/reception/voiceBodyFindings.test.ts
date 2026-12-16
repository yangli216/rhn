import { describe, expect, it } from 'vitest'
import type { ClinicalAiAnatomyFinding, ClinicalAiDraftContext, ClinicalAiSuggestion } from '../../../shared/api/clinicalAiApi'
import type { Encounter } from '../../../shared/model'
import { applyAiSuggestionToState, applyConfirmedLateralityToState, applyUtteranceToState, createInitialVoiceState } from './voiceReceptionEngine'

const encounter = { id: 'enc-1', residentId: 'res-1', diagnoses: [] } as unknown as Encounter
const initial = (chiefComplaint = '', auxiliaryExaminations = '') => createInitialVoiceState({
  encounter, allergies: [], aiContext: { chiefComplaint, auxiliaryExaminations } as ClinicalAiDraftContext,
})
const spoken = (text: string) => applyUtteranceToState({ encounter, allergies: [], current: initial(), text, speaker: 'UNKNOWN', timestampLabel: '00:01' })
const body = (targetId: string, label: string, extra: Partial<ClinicalAiAnatomyFinding> = {}): ClinicalAiAnatomyFinding => ({
  targetType: 'BODY', targetId, polarity: 'POSITIVE', severity: 'PRIMARY', label, ...extra,
})
const suggested = (anatomyFindings: ClinicalAiAnatomyFinding[], current = initial()) => applyAiSuggestionToState({
  current, allergies: [], suggestion: { anatomyFindings } as ClinicalAiSuggestion,
})

describe('per-finding anatomy and evidence', () => {
  it.each([
    ['胆囊颈部结石', 'gallbladder', 'midline', 'stone', '颈部'],
    ['胆囊底部结石', 'gallbladder', 'midline', 'stone', '底部'],
    ['胃窦部炎症', 'stomach', 'midline', 'inflammation', '胃窦部'],
    ['阑尾炎', 'intestines', 'midline', 'inflammation', '阑尾'],
    ['右肾下盏结石', 'kidneys', 'right', 'stone', '下盏'],
    ['甲状腺右叶上极结节', 'thyroid', 'right', 'nodule', '右叶上极'],
    ['右侧甲状腺结节', 'thyroid', 'right', 'nodule', undefined],
    ['甲状腺左叶结节', 'thyroid', 'left', 'nodule', '左叶'],
    ['右上腹痛', 'abdomen', 'right', 'pain', '上腹'],
    ['右下腹压痛', 'abdomen', 'right', 'pain', '下腹'],
    ['右肾盂结石', 'kidneys', 'right', 'stone', '肾盂'],
    ['右脚踝扭伤', 'lower_limbs', 'right', 'joint', '脚踝'],
    ['膝关节痛', 'lower_limbs', 'unknown', 'joint', '膝关节'],
    ['双膝痛', 'lower_limbs', 'bilateral', 'joint', '膝'],
    ['右胸痛', 'chest', 'right', 'pain', undefined],
    ['头晕', 'head', 'midline', 'region', undefined],
    ['脂肪肝', 'liver', 'midline', 'diffuse', undefined],
  ])('keeps %s scoped to the most specific supported site', (input, targetId, laterality, kind, subSite) => {
    expect(initial(input).bodyFindings3D).toMatchObject([{ targetId, laterality, kind, subSite }])
  })
  it('splits unpunctuated sides before applying scoped negative findings', () => {
    expect(spoken('左肩痛右膝痛').bodyFindings3D).toMatchObject([{ laterality: 'left' }, { laterality: 'right' }])
    expect(spoken('右膝不痛左膝痛').bodyFindings3D).toMatchObject([{ laterality: 'left' }])
    expect(spoken('左肩痛无右膝痛').bodyFindings3D).toMatchObject([{ targetId: 'upper_limbs' }])
    expect(spoken('右肺未查见结节，右膝痛已消失').bodyFindings3D).toEqual([])
    expect(suggested([body('lungs', '否认肺结节')]).bodyFindings3D).toEqual([])
    const report = initial('', '右肺上叶结节6mm左肺下叶结节8mm')
    expect(suggested([body('lungs', '肺部结节')], report).bodyFindings3D).toMatchObject([
      { title: '右肺上叶结节', sizeText: '6mm', laterality: 'right' }, { title: '左肺下叶结节', sizeText: '8mm', laterality: 'left' },
    ])
  })
  it('does not leak generated sizes through titles, details, or the next utterance', () => {
    const hint = suggested([body('lungs', '右肺上叶结节9mm', { detail: '大小约9mm', sizeText: '9mm' })])
    expect(JSON.stringify([hint.bodyCallouts, hint.bodyFindings3D])).not.toContain('9mm')
    const wrong = suggested([body('lungs', '右肺上叶结节9mm', { detail: '结节19mm', sizeText: '9mm', evidence: 'report' })])
    expect(wrong.bodyFindings3D?.[0]?.sizeText).toBeUndefined()
    const before = initial('咳嗽')
    const generated = applyAiSuggestionToState({ initial: before, current: before, allergies: [], suggestion: {
      recordDraft: { auxiliaryExaminations: 'CT显示右肺上叶结节9mm' },
    } as ClinicalAiSuggestion })
    const after = applyUtteranceToState({ current: generated, encounter, allergies: [], speaker: 'UNKNOWN', text: '下午', timestampLabel: '00:02' })
    for (const state of [generated, after]) expect(state.bodyFindings3D?.some((item) => item.targetId === 'lungs')).toBe(false)
  })
  it('separates sites and preserves the other side on correction and undo', () => {
    const raw = spoken('左肩痛伴右膝痛')
    const ai = suggested([body('upper_limbs', '左肩痛'), body('lower_limbs', '右膝痛')], raw)
    for (const current of [raw, ai]) {
      expect(current.guardrails.some((item) => item.id === 'guard-laterality-conflict')).toBe(false)
      expect(current.bodyFindings3D).toMatchObject([{ laterality: 'left', subSite: '肩' }, { laterality: 'right', subSite: '膝' }])
      const confirmed = applyConfirmedLateralityToState({ current, laterality: 'bilateral', allergies: [] })
      expect(confirmed.bodyFindings3D).toMatchObject([{ laterality: 'bilateral' }, { laterality: 'right' }])
      expect(applyConfirmedLateralityToState({ current: confirmed, laterality: undefined, allergies: [] }).bodyFindings3D).toEqual(current.bodyFindings3D)
    }
  })
  it('does not assign the opposite side or add a site for a negative, question or stable condition', () => {
    expect(spoken('左膝痛吗？否认右肩痛。高血压复诊').bodyFindings3D).toEqual([])
    expect(spoken('左膝痛，右肩不疼').bodyFindings3D).toMatchObject([{ laterality: 'left' }])
    expect(spoken('双肺呼吸音清晰').bodyFindings3D).toMatchObject([{ tone: 'calm', laterality: 'bilateral', evidence: 'exam' }])
  })
  it('keeps lobe, size and ID per lesion, limiting duplicate callouts only in 2D', () => {
    const record = initial('', '右肺上叶结节6mm，右肺下叶结节8mm，左肺下叶结节5mm')
    const ai = suggested([
      body('lungs', '上叶结节', { laterality: 'right', subSite: '上叶', kind: 'nodule', sizeText: '6mm', evidence: 'report' }),
      body('lungs', '右肺下叶结节'), body('lungs', '左肺下叶结节', { severity: 'SECONDARY' }),
    ], record)
    for (const current of [record, ai]) {
      expect(current.bodyFindings3D).toMatchObject([
        { laterality: 'right', subSite: '上叶', kind: 'nodule', sizeText: '6mm', evidence: 'report' },
        { laterality: 'right', subSite: '下叶', kind: 'nodule', sizeText: '8mm', evidence: 'report' },
        { laterality: 'left', subSite: '下叶', kind: 'nodule', sizeText: '5mm', evidence: 'report' },
      ])
      expect(new Set(current.bodyFindings3D?.map((item) => item.id)).size).toBe(3)
      expect(current.bodyCallouts).toHaveLength(1)
    }
  })
  it('accepts a validated report excerpt and keeps symptoms out of organ diagnosis', () => {
    const state = suggested([
      body('lungs', '结节', { subSite: '下叶', laterality: 'left', kind: 'nodule', evidence: 'report', sizeText: '4×6mm', detail: '左肺下叶见结节4×6mm' }),
      body('heart', '右胸痛', { evidence: 'symptom' }), body('brain', '头晕'),
    ])
    expect(state.bodyFindings3D).toMatchObject([
      { targetId: 'lungs', sizeText: '4×6mm', evidence: 'report' },
      { targetId: 'chest', laterality: 'right', evidence: 'symptom' }, { targetId: 'head', evidence: 'symptom' },
    ])
    expect(spoken('否认坐骨神经痛').bodyFindings3D).toEqual([])
  })
  it('ignores ungrounded AI dimensions and avoids promoting diagnosis candidates', () => {
    const state = suggested([body('lungs', '右肺下叶结节', { sizeText: '9mm', evidence: 'report' })], initial('咳嗽'))
    expect(state.bodyFindings3D).toMatchObject([{ laterality: 'right', subSite: '下叶', kind: 'nodule', evidence: 'suspected', sizeText: undefined }])
    const candidate = applyAiSuggestionToState({ current: initial('右上腹痛'), allergies: [], suggestion: {
      diagnosisCandidates: [{ code: 'K80.2', display: '胆囊结石', type: 'PRIMARY' }],
    } as ClinicalAiSuggestion })
    expect(candidate.bodyFindings3D?.[0]).toMatchObject({ targetId: 'gallbladder', kind: 'stone', evidence: 'suspected' })
    expect(candidate.lesionBodyIds).toEqual(['gallbladder'])
    expect(candidate.localBodyIds).toEqual(['abdomen'])
  })
})
