import type { ClinicalAiDraftContext, ClinicalAiSuggestion } from '../../../shared/api/clinicalAiApi'
import type { DiagnosisInput } from '../../../shared/api/encountersApi'
import type { Encounter } from '../../../shared/model'
import type { RhnApi } from '../../../shared/rhnApi'
import { clinicalAiContextFingerprint, type ClinicalAiDraftRequest } from '../ai/aiDraftAdapter'
import { canonicalizeAiDiagnoses } from '../ai/canonicalAiDiagnoses'
import type { AiOrderReviewCommand } from '../orders/orderDraftTypes'
import type { VoiceDirectWriteBackSummary, VoiceReceptionState } from './voiceReceptionTypes'

export function buildDiagnosesFromVoiceState(state: VoiceReceptionState): DiagnosisInput[] {
  const adopted = state.differentials.filter((d) => d.adopted)
  return adopted.map((item, idx) => ({
    ...item.sourceDiagnosis,
    code: item.code,
    display: item.display,
    type: idx === 0 ? 'PRIMARY' : 'SECONDARY',
  }))
}

export async function executeDirectVoiceWriteBack(params: {
  api: RhnApi
  encounter: Encounter
  state: VoiceReceptionState
  aiContext: ClinicalAiDraftContext | null
  suggestion?: ClinicalAiSuggestion | null
  applyDraft: (request: ClinicalAiDraftRequest) => void
  applyOrderReview: (command: AiOrderReviewCommand) => void
  signal?: AbortSignal
}): Promise<VoiceDirectWriteBackSummary> {
  const { api, encounter, state, aiContext, suggestion, applyDraft, applyOrderReview, signal } = params
  if (!aiContext) throw new Error('当前病历草稿尚未就绪，请稍候重试。')
  const checkedOrders = state.orders.filter((o) => o.checked)
  const resolvedItems = checkedOrders.flatMap((o) => (o.resolvedRecommendation ? [o.resolvedRecommendation] : []))
  const unresolvedOrders = checkedOrders.filter((o) => !o.resolvedRecommendation)

  const candidates = buildDiagnosesFromVoiceState(state)
  // Same directory resolution as existing AI adoption, before dispatching any editor writes.
  const diagnoses = candidates.length ? (await Promise.all(candidates.map(async candidate =>
    (await canonicalizeAiDiagnoses(api, [candidate], candidate.conceptId || candidate.codeSystem ? 'plan' : 'model'))[0]))) : []
  const unresolvedLine =
    unresolvedOrders.length > 0
      ? `\n未自动匹配目录项目（请在医嘱区搜索核对）：${unresolvedOrders.map((u) => u.title).join('、')}`
      : ''

  const recordDraft: ClinicalAiDraftRequest['recordDraft'] = {
    ...(state.structuredDraft.chiefComplaint ? { chiefComplaint: state.structuredDraft.chiefComplaint } : {}),
    ...(state.structuredDraft.presentIllness ? { presentIllness: state.structuredDraft.presentIllness } : {}),
    ...(state.structuredDraft.medicalHistory ? { medicalHistory: state.structuredDraft.medicalHistory } : {}),
    ...(state.structuredDraft.physicalExam ? { physicalExam: state.structuredDraft.physicalExam } : {}),
    ...(state.structuredDraft.allergyHistory ? { allergyHistory: state.structuredDraft.allergyHistory } : {}),
    ...(state.structuredDraft.medicationHistory ? { medicationHistory: state.structuredDraft.medicationHistory } : {}),
    ...((state.structuredDraft.auxiliaryExaminations || unresolvedLine)
      ? { auxiliaryExaminations: `${state.structuredDraft.auxiliaryExaminations}${unresolvedLine}`.trim() }
      : {}),
    ...(state.structuredDraft.healthEducation ? { healthEducation: state.structuredDraft.healthEducation } : {}),
    ...(state.structuredDraft.followUp ? { followUp: state.structuredDraft.followUp } : {}),
    ...(typeof state.vitals.temperature === 'number' ? { temperature: state.vitals.temperature } : {}),
    ...(typeof state.vitals.pulseRate === 'number' ? { pulseRate: state.vitals.pulseRate } : {}),
    ...(typeof state.vitals.oxygenSaturation === 'number' ? { oxygenSaturation: state.vitals.oxygenSaturation } : {}),
    ...(typeof state.vitals.systolic === 'number' ? { systolic: state.vitals.systolic } : {}),
    ...(typeof state.vitals.diastolic === 'number' ? { diastolic: state.vitals.diastolic } : {}),
  }

  const requestId = `voice-${globalThis.crypto.randomUUID()}`
  const contextFingerprint = clinicalAiContextFingerprint(aiContext)
  const clearRecordFields = state.protectedFields.filter((field) => {
    if (field in state.structuredDraft) {
      return state.structuredDraft[field as keyof typeof state.structuredDraft] === ''
    }
    if (field in state.vitals) {
      return state.vitals[field as 'temperature' | 'pulseRate' | 'oxygenSaturation' | 'systolic' | 'diastolic'] == null
    }
    return false
  })
  if (!Object.keys(recordDraft).length && !clearRecordFields.length && !diagnoses.length && !resolvedItems.length) {
    throw new Error('尚无可回填的病历内容，请分析对话或编辑病历草稿后重试。')
  }
  const recordReceipt = await receive<{ appliedFields: string[]; appliedDiagnosisCount: number }>((resolve, reject, receiptSignal) => applyDraft({
    requestId,
    sourceSuggestionId: suggestion?.id ?? `voice-reception-${requestId}`,
    encounterId: encounter.id,
    residentId: encounter.residentId,
    contextFingerprint,
    sourceLabel: '智能语音接诊',
    overwriteRecord: true,
    recordDraft,
    diagnoses,
    clearRecordFields,
    signal: receiptSignal,
    onReceived: resolve,
    onRejected: message => reject(new Error(message)),
  }), signal)

  let resolvedOrderCount = 0
  let existingOrderCount = 0
  let orderFailure: string | undefined
  if (resolvedItems.length > 0) {
    try {
      const receipt = await receive<{ acceptedKeys: string[]; existingKeys: string[] }>((resolve, reject, receiptSignal) => applyOrderReview({
        id: `voice-orders-${requestId}`, encounterId: encounter.id, items: resolvedItems,
        skipAutoReview: true, signal: receiptSignal,
        onReceived: resolve, onFailed: message => reject(new Error(message)),
      }), signal)
      resolvedOrderCount = receipt.acceptedKeys.length
      existingOrderCount = receipt.existingKeys.length
    } catch (error) {
      if (signal?.aborted) throw error
      orderFailure = error instanceof Error ? error.message : '医嘱草稿接收失败，请重试。'
    }
  }
  return {
    appliedFieldsCount: recordReceipt.appliedFields.length,
    appliedDiagnosisCount: recordReceipt.appliedDiagnosisCount,
    resolvedOrderCount,
    existingOrderCount,
    orderFailure,
    unresolvedOrderTitles: unresolvedOrders.map((u) => u.title),
    sourceDiagnoses: diagnoses,
    capturedTurns: state.turns,
  }
}

/** Dispatch is not acceptance. A cancelled/timed-out command may not apply later. */
function receive<T>(dispatch: (resolve: (value: T) => void, reject: (error: Error) => void, signal: AbortSignal) => void,
  signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const controller = new AbortController()
    const cleanup = () => { window.clearTimeout(timer); signal?.removeEventListener('abort', abort) }
    const fail = (error: Error) => { cleanup(); controller.abort(); reject(error) }
    const abort = () => fail(new Error('本次回填已取消，语音会话仍保留。'))
    const timer = window.setTimeout(() => fail(new Error('等待草稿接收回执超时，请重试。')), 30000)
    if (signal?.aborted) { abort(); return }
    signal?.addEventListener('abort', abort, { once: true })
    try { dispatch(value => { cleanup(); resolve(value) }, fail, controller.signal) }
    catch (error) { fail(error instanceof Error ? error : new Error('草稿回填失败。')) }
  })
}
