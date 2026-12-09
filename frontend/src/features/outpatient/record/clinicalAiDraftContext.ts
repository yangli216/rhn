import type { ClinicalDocument } from '../../../shared/api/clinicalDocumentsApi'
import type { ClinicalAiDraftContext } from '../../../shared/api/clinicalAiApi'
import type { DiagnosisInput } from '../../../shared/api/encountersApi'
import type { AllergyIntolerance } from '../../../shared/api/residentsApi'
import type { Encounter } from '../../../shared/model'
import type { MedicationPlanDraft } from '../orders/medicationDraft'
import type { ServicePlanDraft } from '../orders/orderDraftTypes'
import { stableClinicalAiFingerprint } from '../ai/aiDraftAdapter'
import type { RecordForm } from './clinicalRecordDraft'

export interface ClinicalAiContextState {
  document?: ClinicalDocument
  documentStatus: string
  structuredFormId: string
  structuredFormVersion?: number
  structuredValues: Record<string, unknown>
  medicationDrafts: MedicationPlanDraft[]
  serviceDrafts: ServicePlanDraft[]
  allergies: AllergyIntolerance[]
  allergyState: ClinicalAiDraftContext['allergyState']
  busy: boolean
}

export function aiContextFromDraft(value: RecordForm, diagnoses: DiagnosisInput[], encounter: Encounter,
  state: ClinicalAiContextState): ClinicalAiDraftContext {
  return {
    encounterId: encounter.id, residentId: encounter.residentId,
    encounterStatus: encounter.status,
    documentVersion: state.document?.currentVersion ?? 0,
    documentStatus: state.documentStatus,
    structuredContextFingerprint: stableClinicalAiFingerprint('structured', {
      formId: state.structuredFormId, formVersion: state.structuredFormVersion ?? 0,
      values: state.structuredValues,
    }),
    medicationDraftFingerprint: stableClinicalAiFingerprint('medications', state.medicationDrafts),
    serviceDraftFingerprint: stableClinicalAiFingerprint('services', state.serviceDrafts),
    allergyContextFingerprint: stableClinicalAiFingerprint('allergies', [...state.allergies]
      .sort((left, right) => left.id.localeCompare(right.id))),
    allergyState: state.allergyState,
    busy: state.busy,
    annotations: value.annotations,
    chiefComplaint: value.chiefComplaint, presentIllness: value.presentIllness,
    medicalHistory: value.medicalHistory, personalHistory: value.personalHistory,
    familyHistory: value.familyHistory, maritalHistory: value.maritalHistory,
    physicalExam: value.physicalExam, specialistExam: value.specialistExam,
    allergyHistory: value.allergyHistory, medicationHistory: value.medicationHistory, auxiliaryExaminations: value.auxiliaryExaminations, healthEducation: value.healthEducation, followUp: value.followUp,  systolic: value.systolic, diastolic: value.diastolic,
    temperature: value.temperature, pulseRate: value.pulseRate, respiratoryRate: value.respiratoryRate,
    oxygenSaturation: value.oxygenSaturation, heightCm: value.heightCm, weightKg: value.weightKg,
    diagnoses: diagnoses.map(({ conceptId, codeSystem, diagnosisDomain, code, display, type }) => ({
      conceptId, codeSystem, diagnosisDomain, code, display, type,
    })),
  }
}
