import type { RhnApi } from '../../../shared/rhnApi'
import type { Encounter } from '../../../shared/model'
import { ClinicalAiTreatmentRows } from './ClinicalAiTreatmentRows'
import { CATALOG_PENDING_HINT, ClinicalAiCatalogReview } from './ClinicalAiCatalogReview'
import { MedicalInsertViewerModal } from './MedicalInsertViewerModal'
import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { ClinicalAiCapabilities, ClinicalAiDraftContext, ClinicalAiGenerationIntent, ClinicalAiRecordDraft,
  ClinicalAiSuggestion, ClinicalAiRecommendedPlan, ClinicalAiTreatmentRecommendation } from '../../../shared/api/clinicalAiApi'
import type { DiagnosisInput } from '../../../shared/api/encountersApi'
import { IconButton, Button, Icon } from '../../../shared/ui'
import type { ClinicalAiPreview } from '../../../shared/api/clinicalAiStream'
import type { ReceptionSceneAssessment } from './receptionSceneAssessment'

import { ClinicalAiCopilotHub, type ClinicalAiGeneratingTarget } from './ClinicalAiCopilotHub'
import type { ChronicRefillController } from './useChronicRefill'

export interface ClinicalAiSurfaces {
  summary: HTMLDivElement | null
  note: HTMLDivElement | null
  diagnoses: HTMLDivElement | null
  plans: HTMLDivElement | null
  detail: HTMLDivElement | null
  /** Inline slot under the chief complaint for the record-expansion shortcut. */
  chiefComplaint?: HTMLDivElement | null
  /** 临床提示 cell mount points of the diagnosis rows, by `diagnosisKey` (score chips). */
  clinicalHints?: Record<string, HTMLElement | null>
}

export type ClinicalAiSurfaceRefs = Pick<Record<keyof ClinicalAiSurfaces,
  (element: HTMLDivElement | null) => void>, 'note' | 'diagnoses' | 'plans' | 'chiefComplaint'> & {
  clinicalHint: (diagnosisKey: string, element: HTMLElement | null) => void
}

/** Optional generation mode; omitted means the full record/diagnosis/order analysis. */
export interface ClinicalAiGenerateOptions {
  intent?: ClinicalAiGenerationIntent
}

export interface InlineAiSelection {
  recordDraft?: ClinicalAiRecordDraft
  diagnoses?: DiagnosisInput[]
  incrementalRecord?: boolean
}

/** One analysis session, rendered beside the clinical objects it can help edit. */
export function ClinicalAiInlineWorkspace({ api, encounter, surfaces, context, capability, suggestion, current, busy,
  generating, generatingTarget, inputBusy, preview, diagnosisOnlyRun = false, diagnosisRunError = '', diagnosisBatchDismissed = false, treatmentBatchDismissed = false, onView, disabled, canAdopt, error, diagnosisError, treatmentError, voiceInput, interimTranscript, question, onQuestionChange, onClearVoice, onGenerate, onApply,
  onFindPlans, planInputKey, stableVoiceTranscript, onReviewRecommendedPlan, onReviewTreatment, onDiscardTreatments, onDiscardDiagnoses, existingTreatmentKeys = [], onOpenDetail, onOpenHistory, onOpenResults, onOpenEvidenceChain, sceneAssessment, sceneLoading, chronicRefill }: {
  api: RhnApi
  encounter: Encounter
  surfaces: ClinicalAiSurfaces
  context: ClinicalAiDraftContext
  capability: ClinicalAiCapabilities
  suggestion: ClinicalAiSuggestion | null
  current: boolean
  busy: boolean
  generating: boolean
  generatingTarget?: ClinicalAiGeneratingTarget
  inputBusy: boolean
  preview: ClinicalAiPreview
  /** The current suggestion came from a diagnosis-only run; its empty result must be explained, never silent. */
  diagnosisOnlyRun?: boolean
  diagnosisRunError?: string
  diagnosisBatchDismissed?: boolean
  treatmentBatchDismissed?: boolean
  onView: () => void
  disabled: boolean
  canAdopt: boolean
  error: string
  /** Inline failure of the diagnosis / order confirm button, rendered beside it. */
  diagnosisError?: string
  treatmentError?: string
  voiceInput: ReactNode
  interimTranscript?: string
  question: string
  onQuestionChange: (value: string) => void
  onClearVoice?: () => void
  onGenerate: (focus?: string, options?: ClinicalAiGenerateOptions) => Promise<string>
  onApply: (selection: InlineAiSelection) => void
  onReviewTreatment?: (items: ClinicalAiTreatmentRecommendation[]) => void
  onDiscardTreatments?: () => void
  onDiscardDiagnoses?: () => void
  existingTreatmentKeys?: string[]
  stableVoiceTranscript?: string
  planInputKey?: string
  onFindPlans?: (options?: { preview?: boolean }) => Promise<ClinicalAiRecommendedPlan[]>
  onReviewRecommendedPlan?: (plan: ClinicalAiRecommendedPlan) => void
  onOpenDetail?: () => void
  onOpenHistory?: () => void
  onOpenResults?: () => void
  onOpenEvidenceChain?: (diagnosis: { code: string; display: string }) => void
  sceneAssessment?: ReceptionSceneAssessment
  sceneLoading?: boolean
  chronicRefill?: ChronicRefillController
}) {
  const session = `${context.encounterId}:${generating ? 'generating' : suggestion?.id ?? ''}`
  const [viewingGuideline, setViewingGuideline] = useState<{ name: string; icd10?: string } | null>(null)
  const [catalogSelection, setCatalogSelection] = useState<{ session: string; keys: string[]; items: ClinicalAiTreatmentRecommendation[]; origins: Record<string, string> }>({ session: '', keys: [], items: [], origins: {} })
  const resolvedCatalog = catalogSelection.session === session ? catalogSelection
    : { keys: [] as string[], items: [] as ClinicalAiTreatmentRecommendation[], origins: {} as Record<string, string> }
  const [diagnosisSelection, setDiagnosisSelection] = useState<{ session: string; excluded: string[] }>({ session: '', excluded: [] })
  const excludedDiagnoses = diagnosisSelection.session === session ? diagnosisSelection.excluded : []
  const alreadyEntered = (code: string) => context.diagnoses.some(diagnosis =>
    diagnosis.codeSystem === 'WHO.BD.CS.ICD10' && diagnosis.diagnosisDomain === 'WESTERN_MEDICINE'
    && diagnosis.code.trim().toUpperCase() === code.trim().toUpperCase())
  const diagnosisCandidates = generating ? preview.diagnosisCandidates ?? []
    : diagnosisBatchDismissed ? [] : suggestion?.diagnosisCandidates ?? []
  const diagnoses = diagnosisCandidates.filter((item) =>
    !alreadyEntered(item.code))
  const selectedDiagnoses = diagnoses.filter((item) => !excludedDiagnoses.includes(item.code))
  const [differentialPick, setDifferentialPick] = useState<{ session: string; codes: string[] }>({ session: '', codes: [] })
  const pickedDifferentials = differentialPick.session === session ? differentialPick.codes : []
  const differentials = (suggestion?.differentialDiagnoses ?? []).filter(item => !alreadyEntered(item.code)).slice(0, 5)
  const diagnosisFeature = capability.features.includes('TERMINOLOGY_VALIDATION')
  const planFeature = capability.features.includes('PLAN_RECOMMENDATIONS')
  const streamingIntents = generating ? (preview.treatmentRecommendations ?? []) : []
  const treatmentItems = !generating && treatmentBatchDismissed ? []
    : [...(generating ? (preview.treatmentRecommendations ?? []).filter(item => !item.catalogItemId?.startsWith('intent-')) : suggestion?.treatmentRecommendations ?? []), ...resolvedCatalog.items]
  const availableTreatmentItems = planFeature
    ? [...new Map(treatmentItems.map(item => [treatmentKey(item), item])).values()]
      .filter((item) => !existingTreatmentKeys.includes(treatmentKey(item))) : []
  const pendingMatches = planFeature && !generating && !treatmentBatchDismissed ? (suggestion?.treatmentMatches ?? [])
    .filter(match => !resolvedCatalog.keys.includes(match.key)) : []
  // A confirmed catalog row takes its pending row's slot, so ticking never moves it within the list.
  const allMatches = suggestion?.treatmentMatches ?? []
  const matchedItems = suggestion?.treatmentRecommendations ?? []
  const treatmentOrder = (key: string) => {
    const pending = allMatches.findIndex(match => match.key === (resolvedCatalog.origins[key] ?? key))
    if (pending >= 0) return pending + 1
    const matched = matchedItems.findIndex(item => treatmentKey(item) === key)
    return allMatches.length + 1 + (matched >= 0 ? matched : matchedItems.length)
  }
  const portal = (node: ReactNode, target: HTMLDivElement | null, key: string) => target ? createPortal(node, target, key) : null

  return <>
    {portal(
      <ClinicalAiCopilotHub
        context={context}
        capability={capability}
        suggestion={suggestion}
        current={current}
        busy={busy}
        generating={generating}
        generatingTarget={generatingTarget}
        inputBusy={inputBusy}
        preview={preview}
        onView={onView}
        disabled={disabled}
        canAdopt={canAdopt}
        error={error}
        voiceInput={voiceInput}
        interimTranscript={interimTranscript}
        question={question}
        onQuestionChange={onQuestionChange}
        onClearVoice={onClearVoice}
        onGenerate={onGenerate}
        planInputKey={planInputKey}
        stableVoiceTranscript={stableVoiceTranscript}
        onFindPlans={onFindPlans}
        onReviewRecommendedPlan={onReviewRecommendedPlan}
        onApply={onApply}
        onOpenDetail={onOpenDetail}
        onOpenHistory={onOpenHistory}
        onOpenResults={onOpenResults}
        sceneAssessment={sceneAssessment}
        sceneLoading={sceneLoading}
        surfaces={surfaces}
        chronicRefill={chronicRefill}
      />,
      surfaces.note,
      'copilot-hub'
    )}

    {generatingTarget === 'DIAGNOSES' && diagnosisFeature && diagnoses.length === 0 && portal(
      <GeneratingRow text="AI 正在依据病历推荐诊断，完成后可逐项核对确认。" />, surfaces.diagnoses, 'diagnoses-loading')}
    {(generatingTarget === 'TREATMENTS' || (generating && streamingIntents.length > 0)) && planFeature && availableTreatmentItems.length === 0 && portal(
      <GeneratingRow text={streamingIntents.length > 0
        ? `AI 推荐意向：${streamingIntents.map(i => `${i.name}${i.specification ? ` (${i.specification})` : ''}`).join('、')} · 正在核对院内品规与库存…`
        : 'AI 正在依据病历和诊断推荐医嘱，完成后可逐项核对确认。'} />, surfaces.plans, 'treatments-loading')}

    {diagnosisFeature && diagnosisRunError && !generating && portal(
      <p className="doctor-ai-inline__stale" role="alert">AI 推荐诊断失败：{diagnosisRunError}</p>, surfaces.diagnoses, 'diagnoses-error')}

    {current && !generating && diagnosisOnlyRun && !diagnosisBatchDismissed && suggestion && diagnosisFeature && diagnoses.length === 0 && portal(
      <div className="doctor-ai-diagnosis-suggestions" aria-label="AI 诊断未给出可确认项">
        {onDiscardDiagnoses && (
          <div className="doctor-ai-order-batch">
            <span>本轮诊断推荐未给出可直接确认的主诊断。</span>
            <Button size="sm" variant="text" disabled={disabled || busy} onClick={onDiscardDiagnoses}>丢弃本轮推荐</Button>
          </div>
        )}
        <p className="doctor-ai-inline__stale" role="status">{diagnosisCandidates.length > 0 ? 'AI 推荐的诊断已全部在诊断列表中。'
          : suggestion.summary?.trim() || 'AI 未给出可确认的初步诊断，请补充病史后重试。'}</p>
        {differentials.map(item => <div className="doctor-diagnosis-row is-ai-suggestion" role="row" key={item.code}>
          <span className="doctor-diag-col-type"><label className="doctor-ai-order-select">
            <input type="checkbox" aria-label={`选择鉴别方向 ${item.display}`} checked={pickedDifferentials.includes(item.code)}
              disabled={disabled || busy || !canAdopt} onChange={() => setDifferentialPick({ session,
                codes: pickedDifferentials.includes(item.code) ? pickedDifferentials.filter(code => code !== item.code) : [...pickedDifferentials, item.code] })} />
            <span className="doctor-ai-pending-badge">鉴别方向</span></label></span>
          <span className="doctor-diag-col-main doctor-ai-diagnosis-main"><span className="doctor-diag-name-wrap">
            <strong className="doctor-diag-name">{item.display}</strong><span className="doctor-diag-code-pill">{item.code}</span></span>
            {item.rationale?.trim() && <small className="doctor-ai-diagnosis-reason">依据：{item.rationale.trim()}</small>}</span>
          <span className="doctor-diag-col-domain"><span className="doctor-diag-badge is-secondary">待医生确认</span></span>
          <span className="doctor-diag-col-management">—</span><span className="doctor-diag-col-actions" />
        </div>)}
        {differentials.length > 0 && <div className="doctor-ai-order-batch is-diagnosis" role="row"><span>鉴别方向仅供参考，勾选后可录入诊断。</span>
          <Button size="sm" disabled={disabled || busy || !canAdopt || pickedDifferentials.length === 0}
            onClick={() => onApply({ diagnoses: differentials.filter(item => pickedDifferentials.includes(item.code)).map(({ code, display, type }) => ({ code, display, type })) })}>
            <Icon name="check" />确认所选诊断（{pickedDifferentials.length}）</Button></div>}
        {(suggestion.missingInformation ?? []).length > 0 && <div className="doctor-ai-order-batch" role="group" aria-label="待补问诊">
          <span>待补问诊：{suggestion.missingInformation.slice(0, 5).join('；')}</span></div>}
        {diagnosisError && <p className="doctor-ai-inline__stale" role="alert">{diagnosisError}</p>}
      </div>, surfaces.diagnoses, 'diagnoses-empty')}

    {(current || generating) && diagnosisFeature && diagnoses.length > 0 && portal(
      <div className="doctor-ai-diagnosis-suggestions" aria-label="AI 诊断待确认">
        {!generating && onDiscardDiagnoses && (
          <div className="doctor-ai-order-batch">
            <span>本轮诊断推荐，确认所选后其余未勾选项将自动丢弃。</span>
            <Button size="sm" variant="text" disabled={disabled || busy} onClick={onDiscardDiagnoses}>丢弃本轮推荐</Button>
          </div>
        )}
        {diagnosisCandidates.map((item) => {
          const exists = alreadyEntered(item.code)
          if (exists) return null
          return <div className="doctor-diagnosis-row is-ai-suggestion" role="row" key={item.code}>
            <span className="doctor-diag-col-type"><label className="doctor-ai-order-select">
              <input type="checkbox" aria-label={`选择 ${item.display}`} checked={!excludedDiagnoses.includes(item.code)}
                disabled={disabled || busy || generating || !canAdopt} onChange={() => setDiagnosisSelection({ session,
                  excluded: excludedDiagnoses.includes(item.code) ? excludedDiagnoses.filter((code) => code !== item.code) : [...excludedDiagnoses, item.code] })} />
              <span className="doctor-ai-pending-badge">AI 建议</span></label></span>
            <span className="doctor-diag-col-main doctor-ai-diagnosis-main"><span className="doctor-diag-name-wrap">
              <strong className="doctor-diag-name">{item.display}</strong>
              <span className="doctor-diag-code-pill">{item.code}</span>
              <IconButton icon="book-open" label="指南"
                title={`在临床知识库中查阅《${item.display}》相关指南`}
                onClick={(e) => {
                  e.stopPropagation()
                  setViewingGuideline({ name: item.display, icd10: item.code })
                }}
              />
            </span><small className="doctor-ai-diagnosis-reason">
              {item.rationale?.trim() ? `依据：${item.rationale.trim()}` : '本条未提供患者事实依据，请核对后再确认。'}
            </small></span>
            <span className="doctor-diag-col-domain"><span className="doctor-diag-badge is-secondary">待医生确认</span></span>
            <span className="doctor-diag-col-management">—</span>
            <span className="doctor-diag-col-actions">
              <Button size="sm" variant="text"
                title="查看循证推导检查点清单与指南依据"
                onClick={() => onOpenEvidenceChain ? onOpenEvidenceChain({ code: item.code, display: item.display }) : onOpenDetail?.()}>
                <Icon name="info" />为什么推荐？
              </Button></span>
          </div>
        })}
        <div className="doctor-ai-order-batch is-diagnosis" role="row"><span>{generatingTarget === 'DIAGNOSES' ? '正在生成诊断建议，完成后可确认。'
          : generating ? '诊断建议已生成，正在整理医嘱，完成后可确认。' : `已选 ${selectedDiagnoses.length} 项，核对后录入诊断。`}</span>
          <Button size="sm" disabled={disabled || busy || generating || !canAdopt || selectedDiagnoses.length === 0}
            onClick={() => onApply({ diagnoses: selectedDiagnoses.map(({ code, display, type }) => ({ code, display, type })) })}>
            <Icon name="check" />确认所选诊断（{selectedDiagnoses.length}）</Button></div>
        {diagnosisError && <p className="doctor-ai-inline__stale" role="alert">{diagnosisError}</p>}
      </div>, surfaces.diagnoses, 'diagnoses')}

    {(suggestion || generating) && planFeature && portal(
      <div className="doctor-ai-treatment-flow" hidden={!(current || generating) || (!availableTreatmentItems.length && !pendingMatches.length)}>
        {!generating && onDiscardTreatments && <div className="doctor-ai-order-batch">
          <span>本轮医嘱推荐，确认所选后其余未勾选项将自动丢弃{pendingMatches.length ? `；${CATALOG_PENDING_HINT}` : ''}。</span>
          <Button size="sm" variant="text" disabled={disabled || busy} onClick={onDiscardTreatments}>丢弃本轮推荐</Button>
        </div>}
        <ClinicalAiCatalogReview key={`catalog:${session}`} matches={pendingMatches} showIntro={generating || !onDiscardTreatments} api={api} encounterId={encounter.id} organizationId={encounter.organizationId}
          disabled={disabled || busy || generating || !canAdopt || !onReviewTreatment} orderOf={treatmentOrder}
          onResolved={(keys, items) => setCatalogSelection({ session, keys: [...resolvedCatalog.keys, ...keys],
            items: [...new Map([...resolvedCatalog.items, ...items].map(item => [treatmentKey(item), item])).values()],
            origins: { ...resolvedCatalog.origins, ...Object.fromEntries(items.map(item => [treatmentKey(item), keys[0]])) } })} />
        <ClinicalAiTreatmentRows key={context.encounterId} items={availableTreatmentItems}
        api={api} encounter={encounter} disabled={disabled || busy || generating || !canAdopt || !onReviewTreatment} orderOf={treatmentOrder}
        onReview={(items) => onReviewTreatment?.(items)} />
        {treatmentError && <p className="doctor-ai-inline__stale" role="alert">{treatmentError}</p>}</div>, surfaces.plans, 'treatments')}

    <MedicalInsertViewerModal
      isOpen={Boolean(viewingGuideline)}
      onClose={() => setViewingGuideline(null)}
      target={viewingGuideline ? { name: viewingGuideline.name, icd10: viewingGuideline.icd10, type: 'guideline' } : null}
      api={api}
    />
  </>
}

/** Loading placeholder shown where the recommendation will land, so the doctor's eyes stay on that section. */
function GeneratingRow({ text }: { text: string }) {
  return <div className="doctor-ai-order-batch doctor-ai-generating-row" role="status" aria-live="polite">
    <span><span className="doctor-ai-copilot-pill__pulse" aria-hidden="true" />{text}</span>
  </div>
}

function treatmentKey(item: ClinicalAiTreatmentRecommendation) {
  return `${item.type}:${item.catalogItemId}`
}
