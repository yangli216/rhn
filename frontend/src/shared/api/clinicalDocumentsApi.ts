import type { RecordAnnotation } from './recordAnnotations'
import type { ApiClient } from './httpClient'
import type { OutpatientNoteFormSection } from './outpatientNoteFormsApi'

export interface ClinicalDocumentVersion {
  version: number
  changeType: string
  changeReason: string
  createdBy: string
  createdAt: string
  signedBy?: string | null
  signedAt?: string | null
  signatureMeaning?: string | null
  contentDigestAlgorithm?: string | null
  contentDigest?: string | null
  integrityEvidenceId?: string | null
  signatureEvidenceId?: string | null
}

/** Stored content of one historical version, used to compare an amendment with the version it replaced. */
export interface ClinicalDocumentVersionContent {
  version: number
  changeType: string
  changeReason: string
  createdBy: string
  createdAt: string
  signedBy?: string | null
  signedAt?: string | null
  contentSchema: string
  content: Record<string, unknown>
}

export interface OutpatientNoteContent {
  annotations?: RecordAnnotation[]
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
  vitalSigns?: {
    systolic?: number
    diastolic?: number
    temperature?: number
    pulseRate?: number
    respiratoryRate?: number
    heightCm?: number
    weightKg?: number
    oxygenSaturation?: number
  }
  diagnoses?: Array<{ code: string; display: string; type: string }>
  structuredForm?: {
    versionId: string
    formCode: string
    version: number
    name: string
    description?: string | null
    specialtyCode: string
    definitionSchema: 'RHN.OUTPATIENT_NOTE_FORM_DEFINITION.V1'
    sections: OutpatientNoteFormSection[]
    publishedAt: string
  }
  structuredData?: Record<string, unknown>
}

/** One signature on one version: the author's, or a senior physician's countersignature. */
export interface ClinicalDocumentSignature {
  version: number
  meaning: 'AUTHOR' | 'ATTENDING_REVIEW' | 'CHIEF_REVIEW' | (string & {})
  signedBy: string
  /** Title the signer held when signing (dictionary PRACT_PROF_TITLE) and its display text. */
  sdProfessionalTitle?: string | null
  sdProfessionalTitleText?: string | null
  signedAt: string
  signatureEvidenceId?: string | null
}

/** Senior review expected for the document type and where the current version stands. */
export interface ClinicalDocumentReview {
  requiredLevel: 'NONE' | 'ATTENDING' | 'CHIEF'
  state: 'NOT_REQUIRED' | 'AWAITING_SIGNATURE' | 'PENDING' | 'SATISFIED'
}

export interface ClinicalDocumentTypeField {
  id: string
  label: string
  type: 'text' | 'textarea' | 'date'
  placeholder?: string | null
  required: boolean
  /** Prefill from the care context; `readonly` locks the field once a bound value exists. */
  binding?: 'TODAY' | 'ADMITTED_DATE' | 'DISCHARGED_DATE' | null
  readonly: boolean
}

/** Server-owned definition of one document type and the sections its template carries. */
export interface ClinicalDocumentType {
  code: string
  name: string
  careSetting: string
  category: string
  multiInstance: boolean
  reviewLevel: ClinicalDocumentReview['requiredLevel']
  requiredForDischarge: boolean
  templateId: string
  templateVersion: string
  sections: Array<{ title: string; fields: ClinicalDocumentTypeField[] }>
  minSignLevel?: ClinicalDocumentReview['requiredLevel']
  selectable?: boolean
}

export interface ClinicalDocument {
  id: string
  residentId: string
  encounterId?: string | null
  organizationId?: string | null
  departmentId?: string | null
  documentType: string
  instanceKey: string
  title: string
  status: 'DRAFT' | 'SIGNED' | 'AMENDMENT_IN_PROGRESS' | 'ARCHIVED'
  currentVersion: number
  content: OutpatientNoteContent & Record<string, unknown>
  contentSchema: string
  createdBy: string
  createdAt: string
  updatedAt: string
  history: ClinicalDocumentVersion[]
  signatures?: ClinicalDocumentSignature[]
  review?: ClinicalDocumentReview
}

export function createClinicalDocumentsApi(client: ApiClient) {
  return {
    version: (documentId: string, version: number) => client.request<ClinicalDocumentVersionContent>(
      `/api/clinical-documents/${documentId}/versions/${version}`,
    ),
    types: (careSetting: string) => client.request<ClinicalDocumentType[]>(
      `/api/clinical-documents/types?careSetting=${encodeURIComponent(careSetting)}`,
    ),
    byEncounter: (encounterId: string) => client.request<ClinicalDocument[]>(
      `/api/clinical-documents?encounterId=${encodeURIComponent(encounterId)}`,
    ),
    create: (input: {
      residentId: string
      encounterId: string
      organizationId: string
      departmentId: string
      documentType: string
      instanceKey?: string
      title: string
      contentSchema: string
      content: Record<string, unknown>
      changeReason: string
    }) => client.request<ClinicalDocument>('/api/clinical-documents', {
      method: 'POST', body: JSON.stringify(input),
    }),
    updateDraft: (documentId: string, input: {
      expectedCurrentVersion: number
      contentSchema: string
      content: Record<string, unknown>
      changeReason: string
    }) => client.request<ClinicalDocument>(`/api/clinical-documents/${documentId}/draft`, {
      method: 'PUT', body: JSON.stringify(input),
    }),
    amend: (documentId: string, input: {
      expectedCurrentVersion: number
      contentSchema: string
      content: Record<string, unknown>
      changeReason: string
    }) => client.request<ClinicalDocument>(`/api/clinical-documents/${documentId}/amendments`, {
      method: 'POST', body: JSON.stringify(input),
    }),
    sign: (documentId: string, expectedCurrentVersion: number, signatureMeaning = 'AUTHOR') =>
      client.request<ClinicalDocument>(`/api/clinical-documents/${documentId}/sign`, {
        method: 'POST', body: JSON.stringify({ expectedCurrentVersion, signatureMeaning }),
      }),
    countersign: (documentId: string, expectedCurrentVersion: number) =>
      client.request<ClinicalDocument>(`/api/clinical-documents/${documentId}/countersign`, {
        method: 'POST', body: JSON.stringify({ expectedCurrentVersion }),
      }),
  }
}
