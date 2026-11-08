import type { ClinicalAiDraftContext, ClinicalScoreCode } from '../../../../shared/api/clinicalAiApi'
import type { Encounter } from '../../../../shared/model'
import { clinicalAiContextFingerprint, type ClinicalAiDraftRequest } from '../aiDraftAdapter'
import type { ClinicalScoreInputs } from './useClinicalScores'

/** Same identity anchors the AI adoption guard uses: patient, encounter and working scope. */
export function clinicalScoreIdentity(encounter: Encounter) {
  return JSON.stringify([encounter.id, encounter.residentId, encounter.organizationId, encounter.departmentId,
    encounter.clinicianId ?? null])
}

const text = (value?: string) => value?.trim() ? value : null
const vital = (value?: number) => typeof value === 'number' && Number.isFinite(value) ? value : null

/** Assessment input from the live record draft context (doctor-entered diagnoses included). */
export function clinicalScoreInputs(context: ClinicalAiDraftContext, currentMedications: ClinicalScoreCode[]): ClinicalScoreInputs {
  return {
    diagnoses: context.diagnoses.map(item => ({ code: item.code, name: item.display })),
    sections: {
      chiefComplaint: text(context.chiefComplaint), presentIllness: text(context.presentIllness),
      medicalHistory: text(context.medicalHistory), physicalExam: text(context.physicalExam),
    },
    vitals: {
      systolic: vital(context.systolic), diastolic: vital(context.diastolic), heartRate: vital(context.pulseRate),
      respiratoryRate: vital(context.respiratoryRate), temperature: vital(context.temperature),
    },
    currentMedications,
  }
}

/**
 * Builds the record-draft adoption request for the existing AI draft channel (`useClinicalAiDraft`), which
 * re-checks patient/encounter and the context fingerprint before touching the draft. The text was merged from
 * the current field value, so it replaces only that field; returns null when the context is not current.
 */
export function clinicalScoreRecordRequest(context: ClinicalAiDraftContext, encounter: Encounter,
  auxiliaryExaminations: string, onApplied: () => void): ClinicalAiDraftRequest | null {
  if (context.busy || context.encounterId !== encounter.id || context.residentId !== encounter.residentId) return null
  return {
    requestId: globalThis.crypto.randomUUID(), sourceSuggestionId: 'clinical-scores',
    encounterId: encounter.id, residentId: encounter.residentId,
    contextFingerprint: clinicalAiContextFingerprint(context), sourceLabel: '临床评分',
    recordDraft: { auxiliaryExaminations }, overwriteRecord: true, onApplied,
  }
}
