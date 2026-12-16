import type { ClinicalAiDialogueSummaryResponse, ClinicalAiDraftContext, GenerateClinicalAiSuggestionInput,
  ReceptionSceneType, VoiceAnalysisTrigger } from '../../../shared/api/clinicalAiApi'
import { clinicalAiContextFingerprint, clinicalAiDraftInput } from '../ai/aiDraftAdapter'
import { positiveClinicalClauses, voiceEvidenceDraft } from './voiceReceptionEngine'
import type { VoiceDialogueTurn, VoiceReceptionState } from './voiceReceptionTypes'
import { voiceSpeakerLabel } from './VoiceTranscriptEditor'

export type VoiceHint = NonNullable<ClinicalAiDialogueSummaryResponse['changeType']>
export type AutomaticTrigger = Extract<VoiceAnalysisTrigger, 'LIVE' | 'FINALIZE' | 'MANUAL' | 'CORRECTION'>
export interface PendingAnalysis { source: AutomaticTrigger; since?: number; changed: number }
const MAX_WAIT_MS = 10_000

// A hint can merge routine updates. It cannot clear a pending correction, a local alert or a required final pass.
export function planVoiceAnalysis(pending: PendingAnalysis, turns: VoiceDialogueTurn[], analyzedCount: number,
  hints: ReadonlyMap<string, VoiceHint>, debounce: number) {
  const { source, since, changed } = pending
  const delta = turns.slice(analyzedCount)
  if (!delta.length && source !== 'CORRECTION') return null
  if (source === 'FINALIZE' || source === 'CORRECTION') {
    return { trigger: source, at: changed + Math.min(500, debounce) }
  }
  const size = delta.reduce((sum, t) => sum + t.text.length, 0)
  if (source === 'MANUAL') {
    return size >= (analyzedCount ? 6 : 4) ? { trigger: source, at: changed + Math.min(1200, debounce) } : null
  }
  const changes = delta.map(t => hints.get(t.id))
  const urgent = changes.includes('SAFETY_REVIEW') || delta.some(t =>
    t.kind !== 'QUESTION' && (/说错|更正|纠正/.test(t.text) || positiveClinicalClauses(t.text).some(clause =>
      /过敏|呼吸困难|喘不上气|胸痛|意识不清|晕厥|血氧/.test(clause))))
  if (urgent) return { trigger: 'SAFETY' as const, at: changed }
  if (analyzedCount && changes.includes('REANALYZE')) return { trigger: source, at: changed }
  if (size < (analyzedCount ? 30 : 20)) return null
  const deadline = (since ?? changed) + MAX_WAIT_MS
  if (analyzedCount && changes.every(c => c === 'NO_CHANGE' || c === 'UPDATE_FACTS')) {
    if (changes.every(c => c === 'NO_CHANGE') && delta.every(t => {
      const normalized = (s: string) => s.replace(/[\s。！!，,]/g, '')
      return /^(嗯+|您好|你好|谢谢|好的|知道了)$/.test(normalized(t.text)) ||
        turns.slice(0, analyzedCount).some(old => old.speaker === t.speaker && normalized(old.text) === normalized(t.text))
    })) return null
    if (changes.includes('UPDATE_FACTS')) return { trigger: source, at: deadline }
  }
  return { trigger: source, at: Math.min(deadline, changed + debounce) }
}

export function voiceAnalysisInput(state: VoiceReceptionState, initial: VoiceReceptionState,
  context: ClinicalAiDraftContext, scene: ReceptionSceneType,
  sceneContext: GenerateClinicalAiSuggestionInput['receptionSceneContext']): GenerateClinicalAiSuggestionInput {
  const text = state.turns.map(t => `${voiceSpeakerLabel(t.speaker)}${t.kind === 'QUESTION' ? '（提问）' : ''}：${t.text}`)
  if (state.confirmedLaterality && state.confirmedSite?.name) {
    const side = { left: '左侧', right: '右侧', bilateral: '双侧' }[state.confirmedLaterality]
    text.push(`接诊医师（核对确认）：仅${state.confirmedSite.name}患侧确认为${side}，其他部位按各自原话记录。`)
  }
  const evidence = voiceEvidenceDraft(state, initial)
  return {
    receptionScene: scene, receptionSceneContext: sceneContext,
    clientContextFingerprint: clinicalAiContextFingerprint(context),
    voiceTranscript: text.join('\n') || undefined,
    draft: { ...clinicalAiDraftInput(context), ...evidence.structuredDraft, ...evidence.vitals },
  }
}
