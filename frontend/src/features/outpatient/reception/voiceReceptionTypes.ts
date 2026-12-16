import type { ClinicalAiTreatmentRecommendation } from '../../../shared/api/clinicalAiApi'
import type { DiagnosisInput } from '../../../shared/api/encountersApi'
import type {
  BodyLayer,
  DentalDentition,
  Diagram3DFinding,
  DiagramClinicalCallout,
  DiagramFindingTone,
  DiagramLesionGlow,
} from '../../../shared/clinical/medical-diagrams'

export type ReceptionMode = 'STANDARD' | 'VOICE'

export type TwinFocusMode = 'body' | 'dental'
export type VoiceSpeaker = 'DOCTOR' | 'PATIENT' | 'UNKNOWN'
export type ConfirmedLaterality = 'left' | 'right' | 'bilateral'

export interface VoiceDialogueTurn {
  id: string
  speaker: VoiceSpeaker
  kind?: 'QUESTION'
  timestamp: string
  text: string
  tags?: string[]
}

export interface VoiceDialogueSummaryItem {
  id: string
  speaker: VoiceSpeaker
  summary: string
  sourceTurnIds: string[]
  timestamp: string
}

export interface VoiceDifferentialDiagnosis {
  id: string
  code: string
  display: string
  probability?: number
  evidence: string[]
  adopted: boolean
  selectionChanged?: boolean
  /** Preserve catalog identity for diagnoses already present in the chart. */
  sourceDiagnosis?: DiagnosisInput
}

export interface VoiceSafetyGuardrail {
  id: string
  severity: 'INFO' | 'WARNING' | 'CRITICAL'
  title: string
  detail: string
  source: 'ALLERGY' | 'VITALS' | 'AI_ALERT' | 'CLINICAL'
}

export interface VoiceFollowUpQuestion {
  id: string
  question: string
  asked: boolean
}

export interface VoiceRecommendedOrder {
  id: string
  kind: 'LABORATORY' | 'EXAMINATION' | 'MEDICATION'
  categoryLabel: string
  title: string
  /** 检查项目解析后的部位摘要（复用 examinationSiteSummary 或检查意图部位） */
  siteSummary?: string
  rationale: string
  checked: boolean
  /** 后台目录匹配到的真实推荐项目 */
  resolvedRecommendation?: ClinicalAiTreatmentRecommendation
}

export interface VoiceStructuredRecordDraft {
  chiefComplaint: string
  presentIllness: string
  medicalHistory: string
  physicalExam: string
  allergyHistory: string
  medicationHistory: string
  auxiliaryExaminations: string
  healthEducation: string
  followUp: string
}

export interface VoiceVitalState {
  temperature?: number
  pulseRate?: number
  oxygenSaturation?: number
  systolic?: number
  diastolic?: number
  temperatureNote: string
  pulseNote: string
  spo2Note: string
  bpNote: string
  temperatureBadge: string
  pulseBadge: string
  spo2Badge: string
  bpBadge: string
  temperatureTone: DiagramFindingTone
  pulseTone: DiagramFindingTone
  spo2Tone: DiagramFindingTone
  bpTone: DiagramFindingTone
}

export interface VoiceReceptionState {
  twinMode: TwinFocusMode
  recommendedBodyLayer?: BodyLayer | null
  recommendedDentition?: DentalDentition
  selectedPartId: string
  selectedToothId: string
  lesionBodyIds: string[]
  localBodyIds: string[]
  calmBodyIds: string[]
  bodyGlows: DiagramLesionGlow[]
  bodyCallouts: DiagramClinicalCallout[]
  bodyFindings3D?: Diagram3DFinding[]
  /** 保留逐条发现供医生撤销侧别确认。 */
  unconfirmedFindings3D?: Diagram3DFinding[]
  confirmedSite?: { targetId: string; subSite?: string; name: string; radiation: boolean }
  /** 医生核对的患侧仅作用于已确认的部位或放射路径。 */
  confirmedLaterality?: ConfirmedLaterality
  lesionToothIds: string[]
  localToothIds: string[]
  dentalGlows: DiagramLesionGlow[]
  dentalCallouts: DiagramClinicalCallout[]
  vitals: VoiceVitalState
  turns: VoiceDialogueTurn[]
  dialogueSummaries?: VoiceDialogueSummaryItem[]
  differentials: VoiceDifferentialDiagnosis[]
  riskLevel: 'UNASSESSED' | 'LOW' | 'MEDIUM' | 'HIGH'
  riskSummary: string
  guardrails: VoiceSafetyGuardrail[]
  followUps: VoiceFollowUpQuestion[]
  orders: VoiceRecommendedOrder[]
  structuredDraft: VoiceStructuredRecordDraft
  protectedFields: string[]
  aiStatusMessage: string
}

export interface VoiceDirectWriteBackSummary {
  appliedFieldsCount: number
  appliedDiagnosisCount: number
  resolvedOrderCount: number
  unresolvedOrderTitles: string[]
  sourceDiagnoses: DiagnosisInput[]
  existingOrderCount: number
  orderFailure?: string
  capturedTurns?: VoiceDialogueTurn[]
}
