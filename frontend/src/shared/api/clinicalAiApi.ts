import type { RecordAnnotation } from './recordAnnotations'
import type { DiagnosisInput } from './encountersApi'
import type { ApiClient } from './httpClient'
import { consumeClinicalAiStream, type ClinicalAiStreamStage } from './clinicalAiStream'
import type { components } from './generated'

export type RecordQualityResult = components['schemas']['RecordQualityResult']
export type RecordQualityFeedback = components['schemas']['RecordQualityFeedback']
export type RecordQualityFeedbackRequest = components['schemas']['RecordQualityFeedbackRequest']
export type ClinicalScoreCode = components['schemas']['ClinicalScoreCode']
export type ClinicalScoreSections = components['schemas']['ClinicalScoreSections']
export type ClinicalScoreVitals = components['schemas']['ClinicalScoreVitals']
export type ClinicalScoreAssessRequest = components['schemas']['ClinicalScoreAssessRequest']
export type ClinicalScoreAssessResult = components['schemas']['ClinicalScoreAssessResult']
export type ClinicalScoreCard = components['schemas']['ClinicalScoreCard']
export type ClinicalScoreItem = components['schemas']['ClinicalScoreItem']
export type ClinicalScoreSource = components['schemas']['ClinicalScoreSource']
export type ClinicalScoreCalculateRequest = components['schemas']['ClinicalScoreCalculateRequest']
export type ClinicalScoreFeedbackRequest = components['schemas']['ClinicalScoreFeedbackRequest']
export type ClinicalScoreFeedback = components['schemas']['ClinicalScoreFeedback']

export type ClinicalAiMode = 'DISABLED' | 'LOCAL_ASSIST' | 'MODEL'
export type ClinicalAiConfigurationScope = 'PLATFORM' | 'TENANT'

export interface ClinicalAiConfigurationSetting {
  key: string
  group: string
  name: string
  description: string
  valueType: 'STRING' | 'NUMBER' | 'BOOLEAN'
  secret: boolean
  effectiveValue?: string | number | boolean | null
  sourceScope: 'PLATFORM' | 'TENANT' | 'DEFAULT' | 'DEPLOYMENT'
  inherited: boolean
  secretConfigured: boolean
  overridePresent: boolean
  overrideRevision?: number | null
  overrideActive: boolean
}

export interface ClinicalAiConfigurationView {
  scope: ClinicalAiConfigurationScope
  canManagePlatform: boolean
  encryptionAvailable: boolean
  encryptionKeyId: string
  runtime: {
    mode: ClinicalAiMode
    assistantReady: boolean
    modelReady: boolean
    speechReady: boolean
    knowledgeReady: boolean
    provider: string
    model?: string | null
  }
  settings: ClinicalAiConfigurationSetting[]
}

export interface ClinicalAiConfigurationUpdate {
  key: string
  value?: string | number | boolean
  secretValue?: string
  clearSecret?: boolean
  clearOverride?: boolean
  expectedRevision?: number | null
}

export interface ClinicalAiConfigurationTestInput {
  scope: ClinicalAiConfigurationScope
  target: 'MODEL' | 'SPEECH' | 'DECISION' | 'KNOWLEDGE'
  endpoint?: string
  model?: string
  secretValue?: string
  timeoutSeconds?: number
  thinkingMode?: components['schemas']['ConfigurationTestRequest']['thinkingMode']
  decisionProvider?: components['schemas']['ConfigurationTestRequest']['decisionProvider']
}

export interface ClinicalAiConfigurationTestResult {
  target: 'MODEL' | 'SPEECH' | 'DECISION' | 'KNOWLEDGE'
  success: boolean
  statusCode: number
  latencyMs: number
  message: string
  rawDetail?: string | null
}

export interface ClinicalAiCapabilities {
  mode: ClinicalAiMode
  available: boolean
  provider: string
  model?: string
  message: string
  features: string[]
}

export interface ClinicalAiRecordText {
  chiefComplaint?: string
  presentIllness?: string
  medicalHistory?: string
  personalHistory?: string
  familyHistory?: string
  maritalHistory?: string
  physicalExam?: string
  specialistExam?: string
  treatmentPlan?: string
  allergyHistory?: string
  medicationHistory?: string
  auxiliaryExaminations?: string
  healthEducation?: string
  followUp?: string
}

export interface ClinicalAiVitalSigns {
  systolic?: number
  diastolic?: number
  temperature?: number
  pulseRate?: number
  respiratoryRate?: number
  oxygenSaturation?: number
  heightCm?: number
  weightKg?: number
}

export interface ClinicalAiRecordDraft extends ClinicalAiRecordText, ClinicalAiVitalSigns { annotations?: RecordAnnotation[] }

export interface ClinicalAiDraftInput extends ClinicalAiRecordDraft {
  diagnoses: DiagnosisInput[]
}

export interface ClinicalAiDraftContext extends ClinicalAiDraftInput {
  encounterId: string
  residentId: string
  encounterStatus: string
  documentVersion: number
  documentStatus: string
  structuredContextFingerprint: string
  medicationDraftFingerprint: string
  serviceDraftFingerprint: string
  allergyContextFingerprint: string
  allergyState: 'LOADING' | 'ERROR' | 'READY'
  busy: boolean
}

export interface ClinicalAiDiagnosisCandidate extends DiagnosisInput {
  confidence: number
  rationale?: string | null
}

export interface ClinicalAiSafetyAlert {
  level: 'INFO' | 'WARNING' | 'CRITICAL'
  title: string
  detail: string
}

export interface ClinicalAiAnatomyFinding extends Pick<components['schemas']['AnatomyFinding'],
  'laterality' | 'subSite' | 'evidence' | 'kind' | 'sizeText'> {
  targetType: 'BODY' | 'DENTAL'
  targetId: string
  polarity: 'POSITIVE' | 'NEGATIVE'
  severity: 'PRIMARY' | 'SECONDARY' | 'INFO'
  label: string
  detail?: string | null
}

export interface ClinicalAiRecommendedPlan {
  templateId: string
  name: string
  description?: string
  rationale: string
}

/** AI 检查结构化意图：检查方式、超声方式、增强方式、临床部位与侧别。 */
export interface ClinicalAiExaminationIntent {
  modality?: 'US' | 'CT' | 'MR' | 'DR' | 'MG' | 'ECG' | 'ENDOSCOPY' | 'FUNCTION' | 'OTHER' | null
  technique?: 'B_MODE' | 'COLOR_DOPPLER' | null
  contrastPhase?: 'PLAIN' | 'ENHANCED' | 'PLAIN_ENHANCED' | null
  bodySites?: string[] | null
  laterality?: 'LEFT' | 'RIGHT' | 'BILATERAL' | null
}

/** 服务端在开立项目下解析的部位与收费预览；收费预览只在部位全部确定时给出，从不取自 AI。 */
export interface ClinicalAiExaminationSitePlan {
  resolution: 'MATCHED' | 'PARTIAL' | 'UNRESOLVED' | 'NOT_REQUIRED'
  bodySites: { code: string; name: string; variantId?: string | null; requestedName?: string | null; requiresReview: boolean }[]
  unresolvedSites: string[]
  note?: string | null
  chargePreview?: {
    lines: { role: string; catalogItemId: string; itemCode: string; itemName: string; quantity: number;
      unitPrice?: number | null; amount?: number | null }[]
    totalAmount?: number | null
  } | null
}

export interface ClinicalAiTreatmentRecommendation {
  type: 'MEDICATION' | 'LABORATORY' | 'EXAMINATION'
  catalogItemId: string
  medicationId?: string
  code: string
  name: string
  specification?: string
  rationale?: string | null
  /** Original AI wording retained after a clinician maps to an actual catalog item. */
  aiOriginalName?: string
  /** Brief examination purpose (LABORATORY/EXAMINATION only, ~30 chars); prefills the editable purpose. */
  purpose?: string
  /** 检查候选的部位解析与收费预览；带入医嘱时预填部位。 */
  examinationSites?: ClinicalAiExaminationSitePlan | null
  /** AI-prefilled usage draft; every field is independently optional and still needs physician review. */
  usageSuggestion?: { doseValue?: number; doseUnit?: string; routeCode?: string; frequencyCode?: string; durationDays?: number }
  /** Catalog-backed, physician-editable details; revalidated when accepting into order drafts. */
  orderDraft?: {
    packageId?: string
    doseValue?: number
    doseUnit?: string
    routeCode?: string
    frequencyCode?: string
    durationValue?: number
    quantity: number
    instruction?: string
    performerOrganizationId?: string
    performerDepartmentId?: string
  }
}

export interface ClinicalAiTreatmentMatch {
  key: string
  intent: { type: string; name: string; specification?: string; rationale?: string | null; catalogItemId?: string; medicationId?: string
    examination?: ClinicalAiExaminationIntent | null }
  status: string
  reason: string
  candidates: ClinicalAiTreatmentRecommendation[]
  decisionReview?: {
    status: 'COMPLETED' | 'DISABLED' | 'UNAVAILABLE' | 'NO_CANDIDATES'
    model?: string | null
    mode?: string | null
    confidence?: number | null
    threshold?: number | null
    /** Unique highest-probability actual candidate; choice/confidence still describe the original judgment (possibly NONE). */
    suggestedItem?: ClinicalAiTreatmentRecommendation | null
    choice?: string | null
    traceId?: string | null
    latencyMs?: number | null
    detail: string
  } | null
}

export interface ClinicalAiSuggestion {
  treatmentRecommendations?: ClinicalAiTreatmentRecommendation[]
  treatmentMatches?: ClinicalAiTreatmentMatch[]
  anatomyFindings?: ClinicalAiAnatomyFinding[]
  id: string
  parentSuggestionId?: string
  status: 'GENERATED' | 'PARTIALLY_ADOPTED' | 'ADOPTED' | 'IGNORED' | 'EXPIRED' | 'FAILED'
  contextHash: string
  clientContextFingerprint: string
  provider: string
  model?: string
  promptVersion: string
  generatedAt: string
  expiresAt: string
  summary: string
  recordDraft: ClinicalAiRecordDraft
  diagnosisCandidates: ClinicalAiDiagnosisCandidate[]
  differentialDiagnoses: ClinicalAiDiagnosisCandidate[]
  missingInformation: string[]
  safetyAlerts: ClinicalAiSafetyAlert[]
  recommendedPlans: ClinicalAiRecommendedPlan[]
  disclaimer: string
}

export type ReceptionSceneType = 'FIRST_VISIT' | 'CHRONIC_REFILL' | 'REPORT_FOLLOW_UP'

export interface ClinicalAiDialogueSummaryInputTurn {
  id: string
  speaker: 'DOCTOR' | 'PATIENT' | 'UNKNOWN'
  text: string
  timestamp?: string
}

export interface ClinicalAiDialogueSummaryRequest {
  contextTurns?: ClinicalAiDialogueSummaryInputTurn[]
  newTurns: ClinicalAiDialogueSummaryInputTurn[]
}

export interface ClinicalAiDialogueSummaryItem {
  speaker: 'DOCTOR' | 'PATIENT' | 'UNKNOWN'
  summary: string
  sourceTurnIds: string[]
  timestamp?: string
}

export interface ClinicalAiDialogueSummaryResponse {
  changeType?: components['schemas']['DialogueSummaryResponse']['changeType']
  items: ClinicalAiDialogueSummaryItem[]
  provider: string
  model?: string
}
/** RECORD_EXPANSION expands a short chief complaint into record sections only (no diagnoses or orders). */
export type ClinicalAiGenerationIntent = NonNullable<components['schemas']['ClinicalAssistantGenerateRequest']['intent']>

export interface GenerateClinicalAiSuggestionInput {
  receptionScene?: ReceptionSceneType
  receptionSceneContext?: { selectedConditions: string[]; selectedReportIds: string[] }
  clientContextFingerprint: string
  question?: string
  voiceTranscript?: string
  draft: ClinicalAiDraftInput
  parentSuggestionId?: string
  intent?: ClinicalAiGenerationIntent
}

export interface ClinicalAiTranscription {
  text: string
  provider: string
  model: string
  contentType: string
  audioBytes: number
  transcribedAt: string
}

export interface ClinicalAiKnowledgeReference {
  id: string
  title: string
  excerpt?: string
  score?: number
  sourceName: string
  sourceId?: string
  publishYear?: string
  resourcePosition?: string
}

export interface ClinicalAiKnowledgeSearch {
  query: string
  provider: string
  results: ClinicalAiKnowledgeReference[]
  retrievedAt: string
}

export type ClinicalAiPreflightStatus = 'READY' | 'WARNING' | 'BLOCKED'
export type ClinicalAiCheckStatus = 'PASS' | 'WARNING' | 'BLOCKED' | 'NOT_EVALUATED'

export interface ClinicalAiPlanPreflightCheck {
  code: string
  status: ClinicalAiCheckStatus
  message: string
}

export interface ClinicalAiMedicationPreflight {
  lineId: string
  medicationId: string
  catalogItemId?: string
  packageId?: string
  medicationCode: string
  medicationName: string
  productName?: string
  status: ClinicalAiPreflightStatus
  checks: ClinicalAiPlanPreflightCheck[]
}

export interface ClinicalAiEvaluationBoundary {
  status: 'NOT_EVALUATED'
  message: string
}

export interface ClinicalAiPlanPreflight {
  templateId: string
  templateRevision: number
  status: ClinicalAiPreflightStatus
  blockingCount: number
  warningCount: number
  medications: ClinicalAiMedicationPreflight[]
  drugInteractions: ClinicalAiEvaluationBoundary
  contraindications: ClinicalAiEvaluationBoundary
  checkedAt: string
}

export interface ClinicalAiPlanPreflightInput {
  selectedMedicationLineIds: string[]
  allergyReviewConfirmed: boolean
  allergyOverrideReason?: string
}

export type ClinicalAiSuggestionEventType =
  | 'VIEWED'
  | 'ADOPTED'
  | 'IGNORED'
  | 'FEEDBACK_POSITIVE'
  | 'FEEDBACK_NEGATIVE'

export interface RecordClinicalAiSuggestionEventInput {
  commandCode: string
  eventType: ClinicalAiSuggestionEventType
  sectionCode?: string
  contextHash: string
  detail?: string
}

export type VoiceAnalysisTrigger = 'LIVE' | 'SAFETY' | 'MANUAL' | 'CORRECTION' | 'FINALIZE' | 'WRITEBACK' | 'SCENE'
interface VoiceAnalysisTrace {
  traceId?: string
  trigger: VoiceAnalysisTrigger
}

function voiceHeaders(traceId?: string, trigger?: VoiceAnalysisTrigger | 'SUMMARY' | 'MICROPHONE' | 'REPLAY') {
  if (!traceId || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(traceId) || !trigger) return
  return { 'X-RHN-Voice-Trace': `${traceId}/${trigger}` }
}

export function createClinicalAiApi(client: ApiClient) {
  return {
    modelUsage: (params: URLSearchParams, signal?: AbortSignal) =>
      client.request<components['schemas']['ModelUsageResponse']>(`/api/ai/statistics/usage?${params}`, { signal }),
    modelMonitor: (params: URLSearchParams, signal?: AbortSignal) =>
      client.request<components['schemas']['ModelMonitorResponse']>(`/api/ai/statistics/monitor?${params}`, { signal }),
    administrationConfiguration: (scope: ClinicalAiConfigurationScope) =>
      client.request<ClinicalAiConfigurationView>(`/api/ai/administration/configuration?scope=${scope}`),
    updateAdministrationConfiguration: (scope: ClinicalAiConfigurationScope,
      settings: ClinicalAiConfigurationUpdate[], reason?: string) =>
      client.request<ClinicalAiConfigurationView>('/api/ai/administration/configuration', {
        method: 'PUT', body: JSON.stringify({ scope, settings, reason }),
      }),
    testAdministrationConfiguration: (input: ClinicalAiConfigurationTestInput) =>
      client.request<ClinicalAiConfigurationTestResult>('/api/ai/administration/configuration/test', {
        method: 'POST', body: JSON.stringify(input),
      }),
    capabilities: () => client.request<ClinicalAiCapabilities>('/api/ai/clinical-assistant/capabilities'),
    recommendPlans: (encounterId: string, input: GenerateClinicalAiSuggestionInput, signal?: AbortSignal) =>
      client.request<ClinicalAiRecommendedPlan[]>(`/api/ai/clinical-assistant/encounters/${encounterId}/plan-recommendations`, {
        method: 'POST', body: JSON.stringify(input), signal,
      }),
    generate: (encounterId: string, input: GenerateClinicalAiSuggestionInput, signal?: AbortSignal, trace?: VoiceAnalysisTrace) =>
      client.request<ClinicalAiSuggestion>(
        `/api/ai/clinical-assistant/encounters/${encounterId}/suggestions`,
        { method: 'POST', body: JSON.stringify(input), signal, headers: voiceHeaders(trace?.traceId, trace?.trigger) },
      ),
    generateStream: async (encounterId: string, input: GenerateClinicalAiSuggestionInput,
      signal: AbortSignal, onDelta: (text: string) => void, onStage?: (stage: ClinicalAiStreamStage) => void,
      trace?: VoiceAnalysisTrace) => consumeClinicalAiStream(
        await client.eventStream(`/api/ai/clinical-assistant/encounters/${encounterId}/suggestions/stream`,
          signal, undefined, { method: 'POST', body: JSON.stringify(input), headers: voiceHeaders(trace?.traceId, trace?.trigger) }), onDelta, onStage),
    startRealtimeSpeech: (encounterId: string, traceId?: string, source: 'MICROPHONE' | 'REPLAY' = 'MICROPHONE') => client.request<{ sessionId: string }>(
      `/api/ai/clinical-assistant/encounters/${encounterId}/realtime-speech`, { method: 'POST', headers: voiceHeaders(traceId, source) }),
    summarizeDialogue: (encounterId: string, input: ClinicalAiDialogueSummaryRequest, signal?: AbortSignal, traceId?: string) =>
      client.request<ClinicalAiDialogueSummaryResponse>(
        `/api/ai/clinical-assistant/encounters/${encounterId}/dialogue-summary`,
        { method: 'POST', body: JSON.stringify(input), signal, headers: voiceHeaders(traceId, 'SUMMARY') },
      ),
    realtimeSpeechAudio: (encounterId: string, sessionId: string, audio: string, finish = false) =>
      client.request<{ events: { type: string; text: string; sentenceEnd: boolean }[]; closed: boolean }>(
        `/api/ai/clinical-assistant/encounters/${encounterId}/realtime-speech/${sessionId}/audio`,
        { method: 'POST', body: JSON.stringify({ audio, finish }) }),
    cancelRealtimeSpeech: (encounterId: string, sessionId: string) => client.request<void>(
      `/api/ai/clinical-assistant/encounters/${encounterId}/realtime-speech/${sessionId}`, { method: 'DELETE' }),
    transcribe: (encounterId: string, audio: Blob) => {
      const body = new FormData()
      const extension = audio.type.includes('wav') ? 'wav' : audio.type.includes('mp4') ? 'mp4'
        : audio.type.includes('mpeg') ? 'mp3' : 'webm'
      body.append('file', audio, `clinical-dictation.${extension}`)
      return client.request<ClinicalAiTranscription>(
        `/api/ai/clinical-assistant/encounters/${encounterId}/transcriptions`,
        { method: 'POST', body },
      )
    },
    searchKnowledge: (encounterId: string, query: string) => client.request<ClinicalAiKnowledgeSearch>(
      `/api/ai/clinical-assistant/encounters/${encounterId}/knowledge-searches`,
      { method: 'POST', body: JSON.stringify({ query }) },
    ),
    getEvidenceChain: (encounterId: string, input: ClinicalAiEvidenceChainQuery) => client.request<ClinicalAiEvidenceChainResult>(
      `/api/ai/clinical-assistant/encounters/${encounterId}/evidence-chain`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
    resolveTreatments: (encounterId: string, intents: ClinicalAiTreatmentMatch['intent'][]) => client.request<ClinicalAiTreatmentMatch[]>(
      `/api/ai/clinical-assistant/encounters/${encounterId}/treatment-matches`,
      { method: 'POST', body: JSON.stringify({ intents }) },
    ),
    getWikiDoc: (query: { name?: string; id?: string; type?: string; icd10?: string }) => {
      const search = new URLSearchParams()
      if (query.name) search.set('name', query.name)
      if (query.id) search.set('id', query.id)
      if (query.type) search.set('type', query.type)
      if (query.icd10) search.set('icd10', query.icd10)
      return client.request<ClinicalAiWikiDocResult>(
        `/api/ai/clinical-assistant/wiki/doc?${search.toString()}`,
      )
    },
    preflightPlan: (encounterId: string, templateId: string, input: ClinicalAiPlanPreflightInput) =>
      client.request<ClinicalAiPlanPreflight>(
        `/api/ai/clinical-assistant/encounters/${encounterId}/plan-templates/${templateId}/preflight`,
        { method: 'POST', body: JSON.stringify(input) },
      ),
    history: (encounterId: string) => client.request<ClinicalAiSuggestion[]>(
      `/api/ai/clinical-assistant/encounters/${encounterId}/suggestions`,
    ),
    assessRecordQuality: (encounterId: string, fields: Record<string, string>) => client.request<RecordQualityResult>(
      `/api/ai/clinical-assistant/encounters/${encounterId}/record-quality`,
      { method: 'POST', body: JSON.stringify({ fields }) },
    ),
    latestRecordQuality: (encounterId: string) => client.request<RecordQualityResult | null>(
      `/api/ai/clinical-assistant/encounters/${encounterId}/record-quality`,
    ),
    recordQualityFeedback: (encounterId: string, runId: string, input: RecordQualityFeedbackRequest) => client.request<RecordQualityFeedback[]>(
      `/api/ai/clinical-assistant/encounters/${encounterId}/record-quality/${runId}/feedback`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
    assessClinicalScores: (encounterId: string, input: ClinicalScoreAssessRequest) => client.request<ClinicalScoreAssessResult>(
      `/api/ai/clinical-assistant/encounters/${encounterId}/clinical-scores`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
    calculateClinicalScore: (encounterId: string, input: ClinicalScoreCalculateRequest) => client.request<ClinicalScoreCard>(
      `/api/ai/clinical-assistant/encounters/${encounterId}/clinical-scores/calculate`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
    clinicalScoreFeedback: (encounterId: string, runId: string, input: ClinicalScoreFeedbackRequest) => client.request<ClinicalScoreFeedback>(
      `/api/ai/clinical-assistant/encounters/${encounterId}/clinical-scores/${runId}/feedback`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
    recordEvent: (suggestionId: string, input: RecordClinicalAiSuggestionEventInput) =>
      client.request<void>(`/api/ai/clinical-assistant/suggestions/${suggestionId}/events`, {
        method: 'POST', body: JSON.stringify(input),
      }),
  }
}

export interface ClinicalAiEvidenceCheckpoint {
  status: 'MET' | 'SUGGESTED'
  type: string
  label: string
  detail: string
  sourceQuote?: string
}

export interface ClinicalAiGapOrder {
  id: string
  name: string
  category: 'LABORATORY' | 'EXAMINATION'
  orderType: string
  dept: string
  spec?: string
  indication: string
  defaultChecked: boolean
}

export interface ClinicalAiGuidelineRef {
  id: string
  title: string
  chapter: string
  authority: string
  publishYear: string
  docPath: string
  keyExcerpts: string[]
}

export interface ClinicalAiEvidenceChainResult {
  success: boolean
  protocolId: string
  protocolTitle: string
  diagnosis: { code: string; name: string }
  summary: string
  checkpoints: ClinicalAiEvidenceCheckpoint[]
  gapOrders: ClinicalAiGapOrder[]
  guidelines: ClinicalAiGuidelineRef[]
}

export interface ClinicalAiEvidenceChainQuery {
  diagnosis?: string
  diagnosisCode?: string
  chiefComplaint?: string
  presentIllness?: string
  physicalExam?: string
  medicalHistory?: string
  vitals?: Record<string, unknown>
}

export interface DrugDosageFormInfo {
  formName: string
  formCode?: string
  displayName?: string
  specs: string[]
  appearance?: string
  administration?: string
  specialNotes?: string
  storage?: string
  catalogStdCodes?: string[]
}

export interface ClinicalAiWikiDocResult {
  id: string
  title: string
  type: string
  category?: string
  genericName?: string
  englishName?: string
  atcCode?: string
  approvalCategory?: string
  tradeNames?: string[]
  formsAndSpecs?: string[]
  dosageForms?: DrugDosageFormInfo[]
  activeForm?: string
  maxDailyDose?: string
  standardMaintenanceDose?: string
  keyContraindications?: string[]
  specialPopulations?: Record<string, unknown>
  storage?: string
  sources?: string[]
  tags?: string[]
  relPath?: string
  markdown?: string
  html?: string
}
