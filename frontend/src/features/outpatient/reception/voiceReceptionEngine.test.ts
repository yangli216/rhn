import { describe, expect, it } from 'vitest'
import type { ClinicalAiDraftContext, ClinicalAiSuggestion } from '../../../shared/api/clinicalAiApi'
import type { Encounter } from '../../../shared/model'
import {
  applyAiSuggestionToState,
  applyUtteranceToState,
  createInitialVoiceState,
  evaluateVitalsPresentation,
  rebuildVoiceTurns,
} from './voiceReceptionEngine'

const encounter = { id: 'enc-1', residentId: 'res-1', diagnoses: [] } as unknown as Encounter
const initial = () => createInitialVoiceState({ encounter, allergies: [] })

describe('voice source correction and ownership', () => {
  it('keeps unknown dialogue separate from patient history and doctor findings', () => {
    const state = applyUtteranceToState({ encounter, allergies: [], current: initial(), text: '哪里不舒服？咳嗽两天', speaker: 'UNKNOWN', timestampLabel: '00:01' })
    expect(state.turns[0].speaker).toBe('UNKNOWN')
    expect(state.structuredDraft.presentIllness).toBe('')
    expect(state.structuredDraft.physicalExam).toBe('')
  })

  it('rebuilds corrected text and role without retaining the old symptom value', () => {
    const source = initial()
    const state = applyUtteranceToState({ encounter, allergies: [], current: source, text: '体温38.6度', speaker: 'PATIENT', timestampLabel: '00:01' })
    const turns = [{ ...state.turns[0], text: '体温37.6度', speaker: 'DOCTOR' as const }]
    const next = rebuildVoiceTurns({ encounter, allergies: [], initial: source, current: state, turns })
    expect(next.vitals.temperature).toBe(37.6)
    expect(next.structuredDraft.presentIllness).toBe('')
    expect(next.structuredDraft.physicalExam).toBe('体温37.6度')
    expect(next.turns[0].id).toBe(state.turns[0].id)
  })

  it('protects pre-existing chart text and manually edited or cleared fields during later analysis', () => {
    const state = createInitialVoiceState({ encounter, allergies: [], aiContext: { chiefComplaint: '医生原有主诉' } as ClinicalAiDraftContext })
    state.structuredDraft.presentIllness = '医生修订现病史'
    state.structuredDraft.physicalExam = ''
    state.protectedFields.push('presentIllness', 'physicalExam')
    const suggestion = { recordDraft: { chiefComplaint: 'AI 新主诉', presentIllness: 'AI 覆盖', physicalExam: 'AI 查体', medicalHistory: '可补充的既往史' } } as ClinicalAiSuggestion
    const next = applyAiSuggestionToState({ current: state, suggestion, allergies: [] })
    expect(next.structuredDraft).toMatchObject({ chiefComplaint: '医生原有主诉', presentIllness: '医生修订现病史', physicalExam: '', medicalHistory: '可补充的既往史' })
  })

  it('ignores negated allergies, screening questions, and historical fever values in frontend extraction', () => {
    let state = applyUtteranceToState({
      encounter,
      allergies: [],
      current: initial(),
      text: '有没有胸痛？无胸痛，否认青霉素过敏，昨晚在家最高烧到39.2度，今天退烧了，咳嗽两天',
      speaker: 'PATIENT',
      timestampLabel: '00:05',
    })
    expect(state.vitals.temperature).toBeUndefined()
    expect(state.structuredDraft.allergyHistory).toBe('')
    expect(state.guardrails.some((g) => g.id === 'guard-voice-allergy')).toBe(false)
    expect(state.lesionBodyIds).toEqual(['throat'])
    expect(state.localBodyIds).not.toContain('heart')

    // Positive allergy mention triggers a warning guardrail and captures only the affirmative clause.
    state = applyUtteranceToState({
      encounter,
      allergies: [],
      current: state,
      text: '对头孢过敏，无腹痛',
      speaker: 'PATIENT',
      timestampLabel: '00:12',
    })
    expect(state.structuredDraft.allergyHistory).toBe('对头孢过敏')
    expect(state.guardrails.find((g) => g.id === 'guard-voice-allergy')?.severity).toBe('WARNING')
  })

  it('produces consistent vital badges for hypothermia, bradycardia, hypotension, and isolated diastolic elevation', () => {
    const low = evaluateVitalsPresentation({ temperature: 35.1, pulseRate: 46, oxygenSaturation: 94, systolic: 85, diastolic: 55 })
    expect(low.temperatureBadge).toBe('低体温')
    expect(low.pulseBadge).toBe('显著偏缓')
    expect(low.spo2Badge).toBe('偏低')
    expect(low.bpBadge).toBe('低血压')

    const diastolicHigh = evaluateVitalsPresentation({ systolic: 130, diastolic: 95 })
    expect(diastolicHigh.bpTone).toBe('local')
    expect(diastolicHigh.bpBadge).toBe('偏高')
  })

  it('preserves doctor-pinned primary diagnosis across subsequent AI suggestions', () => {
    const base = initial()
    const first = applyAiSuggestionToState({
      current: base,
      allergies: [],
      suggestion: {
        diagnosisCandidates: [
          { code: 'J20.9', display: '急性支气管炎', type: 'PRIMARY', confidence: 0.7 },
          { code: 'J18.9', display: '社区获得性肺炎', type: 'SECONDARY', confidence: 0.3 },
        ],
      } as ClinicalAiSuggestion,
    })
    const repinned = {
      ...first,
      differentials: [
        { ...first.differentials[1], adopted: true, selectionChanged: true },
        first.differentials[0],
      ],
    }
    const second = applyAiSuggestionToState({
      current: repinned,
      allergies: [],
      suggestion: {
        diagnosisCandidates: [
          { code: 'J20.9', display: '急性支气管炎', type: 'PRIMARY', confidence: 0.75 },
          { code: 'J18.9', display: '社区获得性肺炎', type: 'SECONDARY', confidence: 0.25 },
        ],
      } as ClinicalAiSuggestion,
    })
    expect(second.differentials[0].code).toBe('J18.9')
  })

  it('drives digital twin highlights, calm negative findings, and dental mode from LLM anatomyFindings', () => {
    const base = initial()
    const bodyResult = applyAiSuggestionToState({
      current: base,
      allergies: [],
      suggestion: {
        anatomyFindings: [
          { targetType: 'BODY', targetId: 'lungs', polarity: 'POSITIVE', severity: 'PRIMARY', label: '咳嗽伴黄痰', detail: '双肺呼吸音粗' },
          { targetType: 'BODY', targetId: 'throat', polarity: 'POSITIVE', severity: 'SECONDARY', label: '咽部充血', detail: '查体咽红' },
          { targetType: 'BODY', targetId: 'heart', polarity: 'NEGATIVE', severity: 'INFO', label: '否认胸痛心悸', detail: '心音正常' },
        ],
      } as ClinicalAiSuggestion,
    })
    expect(bodyResult.lesionBodyIds).toEqual(['lungs'])
    expect(bodyResult.localBodyIds).toEqual(['throat'])
    expect(bodyResult.calmBodyIds).toEqual(['heart'])
    expect(bodyResult.bodyCallouts.map((c) => c.title)).toEqual(['咳嗽伴黄痰', '咽部充血'])

    const dentalResult = applyAiSuggestionToState({
      current: base,
      allergies: [],
      suggestion: {
        anatomyFindings: [
          { targetType: 'DENTAL', targetId: '16', polarity: 'POSITIVE', severity: 'PRIMARY', label: '咬合痛', detail: '右上第一磨牙叩痛' },
        ],
      } as ClinicalAiSuggestion,
    })
    expect(dentalResult.twinMode).toBe('dental')
    expect(dentalResult.lesionToothIds).toEqual(['16'])
    expect(dentalResult.dentalCallouts[0]?.title).toBe('#16 · 咬合痛')
  })

  it('auto-switches body layers (organs/front/back), dental dentitions, and ignores 37.6°C as dental tag', () => {
    let state = initial()
    state = applyUtteranceToState({
      encounter,
      allergies: [],
      current: state,
      text: '今天体温37.6℃，有点腰痛',
      speaker: 'PATIENT',
      timestampLabel: '00:05',
    })
    expect(state.twinMode).toBe('body')
    expect(state.recommendedBodyLayer).toBe('back')
    expect(state.lesionBodyIds).toEqual(['lower_back'])
    expect(state.turns[0].tags).not.toContain('口腔牙体')

    state = applyUtteranceToState({
      encounter,
      allergies: [],
      current: state,
      text: '右膝盖疼痛肿胀',
      speaker: 'PATIENT',
      timestampLabel: '00:10',
    })
    expect(state.twinMode).toBe('body')
    expect(state.recommendedBodyLayer).toBe('front')
    expect(state.lesionBodyIds[0]).toBe('lower_limbs')

    state = applyUtteranceToState({
      encounter,
      allergies: [],
      current: state,
      text: '乳牙55龋坏疼痛',
      speaker: 'PATIENT',
      timestampLabel: '00:18',
    })
    expect(state.twinMode).toBe('dental')
    expect(state.recommendedDentition).toBe('primary')
    expect(state.lesionToothIds).toEqual(['55'])

    state = applyUtteranceToState({
      encounter,
      allergies: [],
      current: state,
      text: '恒牙48智齿阻生也痛',
      speaker: 'PATIENT',
      timestampLabel: '00:25',
    })
    expect(state.twinMode).toBe('dental')
    expect(state.recommendedDentition).toBe('mixed')
  })

  it('filters chart-completion prompts from missingInformation and caps clinical inquiry hints at 3', () => {
    const result = applyAiSuggestionToState({
      current: initial(),
      allergies: [],
      suggestion: {
        missingInformation: [
          '补充既往史及长期用药情况',
          '补充诊疗计划和随访安排',
          '补录血压',
          '补充至少一条由医生确认的诊断',
          '咳嗽持续天数与痰色如何？',
          '有无发热、咽痛等伴随症状？',
          '起病前有无受凉史？',
          '既往有无慢性气道疾病？',
        ],
      } as ClinicalAiSuggestion,
    })
    expect(result.followUps.map((f) => f.question)).toEqual([
      '咳嗽持续天数与痰色如何？',
      '有无发热、咽痛等伴随症状？',
      '起病前有无受凉史？',
    ])
  })

  it('leaves body part and tooth unselected until symptoms are captured', () => {
    const clean = initial()
    expect(clean.selectedPartId).toBe('')
    expect(clean.selectedToothId).toBe('')

    const withCough = applyUtteranceToState({
      encounter,
      allergies: [],
      current: clean,
      text: '咳嗽两天',
      speaker: 'PATIENT',
      timestampLabel: '00:05',
    })
    expect(withCough.selectedPartId).toBe('throat')

    const withTooth = applyUtteranceToState({
      encounter,
      allergies: [],
      current: withCough,
      text: '左下46磨牙疼',
      speaker: 'PATIENT',
      timestampLabel: '00:10',
    })
    expect(withTooth.selectedToothId).toBe('46')
  })

  it('routes URI diagnoses to throat and marks clear lung auscultation as calm while pneumonia routes to lungs', () => {
    const uriResult = applyAiSuggestionToState({
      current: initial(),
      allergies: [],
      suggestion: {
        diagnosisCandidates: [
          { code: 'J06.9', display: '急性上呼吸道感染，未特指', type: 'PRIMARY', confidence: 0.7 },
        ],
        recordDraft: {
          chiefComplaint: '咳嗽3天',
          physicalExam: '体温37.6℃，双肺呼吸音清楚',
        },
      } as ClinicalAiSuggestion,
    })
    expect(uriResult.lesionBodyIds[0]).toBe('throat')
    expect(uriResult.lesionBodyIds).not.toContain('lungs')
    expect(uriResult.localBodyIds).not.toContain('lungs')
    expect(uriResult.calmBodyIds).toContain('lungs')
    expect(uriResult.bodyCallouts[0]?.targetId).toBe('throat')

    const pneumoniaResult = applyAiSuggestionToState({
      current: initial(),
      allergies: [],
      suggestion: {
        diagnosisCandidates: [
          { code: 'J18.9', display: '肺炎，未特指', type: 'PRIMARY', confidence: 0.8 },
        ],
        recordDraft: {
          chiefComplaint: '咳嗽咳痰伴发热4天',
          physicalExam: '双下肺可闻及湿啰音',
        },
      } as ClinicalAiSuggestion,
    })
    expect(pneumoniaResult.lesionBodyIds[0]).toBe('lungs')
    expect(pneumoniaResult.calmBodyIds).not.toContain('lungs')
  })

  it('detects left/right laterality conflict and maps sciatica to unilateral posterior gluteal radiation path', () => {
    let state = applyUtteranceToState({
      encounter,
      allergies: [],
      current: initial(),
      text: '右边啊，右这屁股这里，一直到腿上脚上都胀麻，就左边这半边拉着痛',
      speaker: 'UNKNOWN',
      timestampLabel: '00:52',
    })
    state = applyUtteranceToState({
      encounter,
      allergies: [],
      current: state,
      text: '这个是坐骨神经痛',
      speaker: 'UNKNOWN',
      timestampLabel: '01:02',
    })
    expect(state.guardrails.some((g) => g.id === 'guard-laterality-conflict')).toBe(true)
    expect(state.recommendedBodyLayer).toBe('back')
    expect(state.bodyFindings3D?.[0]).toMatchObject({
      targetId: 'gluteal',
      laterality: 'left',
    })
    expect(state.bodyFindings3D?.[0]?.radiationPath).toEqual(['gluteal', 'lower_limbs'])
  })
})
