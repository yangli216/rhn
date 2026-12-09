import type { ApiClient } from './httpClient'

export type PrintPurpose = 'CLINICAL_USE' | 'PATIENT_COPY' | 'ARCHIVE_COPY'

export interface PrintReceipt {
  jobId: string
  outputId: string
  originalJobId?: string | null
  requestType: 'ORIGINAL' | 'REPRINT'
  status: 'GENERATED' | 'FAILED'
  copies: number
  taskCode: string
  implementationCode: string
  implementationScope: 'PLATFORM' | 'TENANT' | 'ORGANIZATION' | 'DEPARTMENT' | 'FROZEN'
  payloadSchema: string
  documentType: string
  templateCode: string
  templateVersion: number
  fileName: string
  contentDigestAlgorithm: string
  contentDigest: string
  requestedAt: string
  downloadUrl: string
  delivery: {
    id: string
    revision: number
    deviceId?: string | null
    deviceName: string
    channel: PrintDeliveryChannel
    status: PrintDeliveryStatus
    attemptCount: number
  }
}

/** DESKTOP_LINK：页面在 RHN Link 工作站中运行时经 `rhn.printing` 插件提交到系统打印队列。 */
export type PrintDeliveryChannel = 'BROWSER_PDF' | 'LOCAL_BRIDGE' | 'DESKTOP_LINK'
export type PrintDeliveryStatus = 'GENERATED' | 'QUEUED' | 'DISPATCHED' | 'SENT' | 'UNCERTAIN'
  | 'DEVICE_CONFIRMED' | 'FAILED' | 'CANCELLED'

export interface DesktopPrintDelivery {
  id: string
  revision: number
  channel: PrintDeliveryChannel
  status: PrintDeliveryStatus
  attemptCount: number
  errorCode?: string | null
  errorMessage?: string | null
  operationId?: string | null
  printerName?: string | null
  systemJobNo?: string | null
  sentAt?: string | null
  confirmedAt?: string | null
  batchStatus?: string | null
}

/** 工作站执行打印所需的全部参数；jobName 不含患者信息，sha256 为小写十六进制。 */
export interface DesktopPrintDispatch {
  delivery: DesktopPrintDelivery
  operationId: string
  printerName: string
  jobName: string
  copies: number
  sha256: string
  downloadUrl: string
}

export interface DesktopPrintResultReport {
  expectedRevision: number
  operationId: string
  outcome: 'SUBMITTED' | 'NOT_EXECUTED' | 'UNCERTAIN'
  systemJobNo?: string
  resultCode?: string
}

export interface PrintJobRecord {
  jobId: string
  originalJobId?: string | null
  requestType: 'ORIGINAL' | 'REPRINT'
  status: 'GENERATED' | 'FAILED'
  copies: number
  requestedAt: string
  requestedBy: string
  reprintReason?: string
}

export interface PrintRecord {
  outputId: string
  sourceType: string
  sourceId: string
  sourceVersion: number
  taskCode: string
  implementationId: string
  implementationBindingId: string
  payloadSchema: string
  documentType: string
  residentId?: string | null
  encounterId?: string | null
  organizationId: string
  departmentId: string
  purpose: PrintPurpose
  fileName: string
  mediaType: string
  contentDigestAlgorithm: string
  contentDigest: string
  generatedAt: string
  generatedBy: string
  templateCode: string
  templateName: string
  templateVersion: number
  downloadUrl: string
  jobs: PrintJobRecord[]
}

export type PrintLayoutMode = 'FLOW' | 'CANVAS'
export type PrintDraftStatus = 'DRAFT' | 'IN_REVIEW' | 'PUBLISHED' | 'REJECTED'

export interface PrintDocumentDefinition {
  id: string
  documentType: string
  documentName: string
  category: string
  layoutMode: PrintLayoutMode
  dataSchema: string
  sourceType: string
  scope: 'PLATFORM' | 'TENANT'
}

export type PrintLayoutSchema =
  | 'RHN_PRINT_FLOW_V1'
  | 'RHN_PRINT_CANVAS_V1'
  | 'RHN_PRINT_FLOW_V2'
  | 'RHN_PRINT_CANVAS_V2'
  | 'RHN_OUTPATIENT_DOCUMENT_V2'
  | 'RHN_PRINT_LAYOUT_V1'

export interface PrintMediaProfile {
  id: string
  revision?: number
  mediaCode: string
  mediaName: string
  mediaKind: 'SHEET' | 'CONTINUOUS' | 'LABEL'
  widthMm: number
  heightMm?: number | null
  orientation: 'PORTRAIT' | 'LANDSCAPE'
  marginTopMm: number
  marginRightMm: number
  marginBottomMm: number
  marginLeftMm: number
  horizontalGapMm: number
  verticalGapMm: number
  columns: number
  rows: number
  dpi: number
  sensorMode: 'NONE' | 'GAP' | 'BLACK_MARK'
  scope: 'PLATFORM' | 'TENANT'
  active?: boolean
}

export interface SavePrintMediaProfile {
  expectedRevision?: number
  mediaCode: string
  mediaName: string
  mediaKind: 'SHEET' | 'CONTINUOUS' | 'LABEL'
  widthMm: number
  heightMm?: number | null
  orientation: 'PORTRAIT' | 'LANDSCAPE'
  marginTopMm: number
  marginRightMm: number
  marginBottomMm: number
  marginLeftMm: number
  horizontalGapMm: number
  verticalGapMm: number
  columns: number
  rows: number
  dpi: number
  sensorMode: 'NONE' | 'GAP' | 'BLACK_MARK'
  active?: boolean
}

export interface PrintAdministrationCatalog {
  documentDefinitions: PrintDocumentDefinition[]
  mediaProfiles: PrintMediaProfile[]
}

export interface PrintTemplateDraft {
  id: string
  revision: number
  templateId?: string | null
  publishedVersionId?: string | null
  templateCode: string
  templateName: string
  status: PrintDraftStatus
  layoutSchema: PrintLayoutSchema
  configJson: string
  documentDefinition: PrintDocumentDefinition
  mediaProfile: PrintMediaProfile
  updatedAt: string
  updatedBy: string
}

export interface PublishedPrintTemplate {
  id: string
  templateCode: string
  templateName: string
  documentType: string
  scope: 'PLATFORM' | 'TENANT'
  currentVersion: number
  layoutSchema: string
}

export interface SavePrintDraft {
  documentDefinitionId: string
  mediaProfileId: string
  templateCode: string
  templateName: string
  layoutSchema: PrintLayoutSchema
  configJson: string
}

export type PrintFieldDataType =
  | 'STRING' | 'DATE' | 'DATETIME' | 'NUMBER' | 'AMOUNT' | 'BOOLEAN' | 'ENUM'
  | 'BARCODE' | 'QRCODE' | 'IMAGE_LIST' | 'LIST' | 'OBJECT'

export interface PrintFieldDefinition {
  path: string
  label: string
  group: string
  dataType: PrintFieldDataType
  nullable: boolean
  requiredInTemplate: boolean
  allowedFormats: string[]
  description: string
  itemFields: PrintFieldDefinition[]
}

export interface PrintSampleScenario {
  key: string
  label: string
  description: string
  data: Record<string, unknown>
}

export interface PrintDataContract {
  documentType: string
  taskCode: string
  payloadSchema: string
  schemaVersion: number
  sourceEntity: string
  layoutMode: PrintLayoutMode
  contractHash: string
  fields: PrintFieldDefinition[]
  samples: PrintSampleScenario[]
  starterLayoutSchema: PrintLayoutSchema
  starterConfig: Record<string, unknown>
}

export interface PrintCapabilityCatalog {
  version: string
  supportedLayoutSchemas: string[]
  flowBlockTypes: string[]
  canvasElementTypes: string[]
  formatters: string[]
  conditionOperators: string[]
  fonts: string[]
  limits: Record<string, number>
}

export interface PrintAuthoringMediaView {
  id: string
  mediaCode: string
  mediaName: string
  mediaKind: 'SHEET' | 'CONTINUOUS' | 'LABEL'
  widthMm: number
  heightMm?: number | null
  orientation: 'PORTRAIT' | 'LANDSCAPE'
  marginTopMm: number
  marginRightMm: number
  marginBottomMm: number
  marginLeftMm: number
  dpi: number
}

export interface PrintAuthoringContext {
  documentDefinitionId: string
  documentName: string
  contract: PrintDataContract
  capabilities: PrintCapabilityCatalog
  mediaProfiles: PrintAuthoringMediaView[]
  currentDraftId?: string | null
  currentDraftRevision?: number | null
  currentConfigHash?: string | null
  currentLayoutSchema: PrintLayoutSchema
  currentConfig: Record<string, unknown>
}

export interface PrintValidationIssue {
  severity: 'ERROR' | 'WARNING'
  code: string
  elementId: string
  jsonPath: string
  message: string
}

export interface PrintValidationReport {
  valid: boolean
  pageCount: number
  normalizedConfigJson: string
  configHash: string
  issues: PrintValidationIssue[]
}

export interface PrintSnapshotPreviewResult {
  pdfBase64: string
  pageCount: number
  configHash: string
  sampleKey: string
  report: PrintValidationReport
}

export type PrintAuthoringSourceKind =
  | 'MANUAL'
  | 'EXTERNAL_AGENT'
  | 'BUILTIN_AI_TEXT'
  | 'BUILTIN_AI_IMAGE'
  | 'BUILTIN_AI_PATCH'

export type PrintAuthoringCandidateStatus = 'VALIDATED' | 'INVALID' | 'APPLIED' | 'CONFLICT'

export interface PrintAuthoringCandidate {
  id: string
  revision: number
  documentDefinitionId: string
  mediaProfileId: string
  baselineDraftId?: string | null
  appliedDraftId?: string | null
  taskCode: string
  documentType: string
  sourceKind: PrintAuthoringSourceKind
  sourceTool?: string | null
  artifactVersion: string
  artifactId: string
  contractHash: string
  configHash: string
  baselineRevision?: number | null
  baselineHash?: string | null
  aiRunId?: string | null
  promptVersion?: string | null
  suggestedTemplateName: string
  suggestedTemplateCode?: string | null
  layoutSchema: PrintLayoutSchema
  artifactJson: string
  validationReport: PrintValidationReport
  candidateStatus: PrintAuthoringCandidateStatus
  createdAt: string
  updatedAt: string
}

export interface PrintApplyCandidateResult {
  candidateId: string
  draftId: string
  draftRevision: number
  templateCode: string
  templateName: string
  draftState: string
  replayed: boolean
}

export interface PrintAiModelStatus {
  textAvailable: boolean
  visionAvailable: boolean
  model?: string | null
  message: string
}

export interface PrintAiDiffEntry {
  kind: 'ADD' | 'UPDATE' | 'REMOVE' | 'MOVE' | 'HEADER' | 'FOOTER' | 'WATERMARK'
  elementId: string
  summary: string
}

export interface PrintAiUnresolvedMapping {
  detectedLabel: string
  suggestedPath: string
  reason: string
}

export interface PrintAiGenerationResult {
  aiRunId: string
  promptVersion: string
  candidate: PrintAuthoringCandidate
  diffs: PrintAiDiffEntry[]
  unresolvedMappings: PrintAiUnresolvedMapping[]
  selfRepaired: boolean
}

export type PrintImplementationScope = 'PLATFORM' | 'TENANT' | 'ORGANIZATION' | 'DEPARTMENT'

export interface PrintBusinessTask {
  id: string
  revision: number
  taskCode: string
  taskName: string
  category: string
  sourceType: string
  dataProviderCode: string
  payloadSchema: string
  schemaVersion: number
  allowedPurposes: PrintPurpose[]
  batchSupported: boolean
  status: 'ACTIVE' | 'INACTIVE'
}

export interface PrintImplementation {
  id: string
  revision: number
  implementationCode: string
  implementationName: string
  rendererType: 'INTERNAL_TEMPLATE' | 'EXTERNAL_REPORT' | 'LEGACY_REPORT'
  adapterCode: string
  templateId?: string | null
  templateCode?: string | null
  templateName?: string | null
  payloadSchema: string
  outputFormat: 'PDF' | 'HTML' | 'RAW'
  scope: 'PLATFORM' | 'TENANT'
  status: 'ACTIVE' | 'INACTIVE'
}

export interface PrintImplementationBinding {
  id: string
  revision: number
  taskDefinitionId: string
  purpose: PrintPurpose | '*'
  implementationId: string
  scopeType: PrintImplementationScope
  ownerName: string
  fallbackPolicy: 'FAIL_CLOSED' | 'PLATFORM_DEFAULT'
  validFrom: string
  validTo?: string | null
  status: 'ACTIVE' | 'INACTIVE'
}

export interface PrintBusinessOverview {
  tasks: PrintBusinessTask[]
  implementations: PrintImplementation[]
  bindings: PrintImplementationBinding[]
  tenantId: string
  organizationId: string
  departmentId: string
  organizationName: string
}

export interface PrintTaskResolution {
  task: PrintBusinessTask
  binding: PrintImplementationBinding
  implementation: PrintImplementation
  templateCode: string
  templateName: string
  templateVersion: number
  trace: Array<{ scopeType: PrintImplementationScope; result: string; selected: boolean; bindingId?: string | null }>
}

export interface SavePrintImplementationBinding {
  expectedRevision: number
  taskDefinitionId: string
  scopeType: Exclude<PrintImplementationScope, 'PLATFORM'>
  purpose: PrintPurpose | '*'
  implementationId: string
  fallbackPolicy: 'FAIL_CLOSED' | 'PLATFORM_DEFAULT'
}

export type ClinicalPrintDocumentType = 'ORAL_MEDICATION_CARD' | 'INFUSION_LABEL' | 'INFUSION_PATROL_CARD'
export type RoutedPrintDocumentType = ClinicalPrintDocumentType | 'OUTPATIENT_NOTE' | 'OUTPATIENT_PRESCRIPTION'
  | 'INPATIENT_LONG_TERM_ORDER_SHEET' | 'INPATIENT_TEMPORARY_ORDER_SHEET'
  | 'LABORATORY_APPLICATION' | 'EXAMINATION_APPLICATION' | 'TREATMENT_APPLICATION'
export type ClinicalPrintBatchStatus = 'BUILDING' | 'GENERATED' | 'QUEUED' | 'SENT'
  | 'DEVICE_CONFIRMED' | 'PARTIAL' | 'FAILED' | 'CANCELLED'

export interface ClinicalPrintCandidate {
  sourceId: string
  sourceVersion: number
  taskNo: string | null
  status: string
  residentId: string
  residentName: string
  healthRecordNo: string
  encounterId: string
  createdAt: string
  medicationSummary: string
  routeSummary: string
  itemCount: number
  eligible: boolean
  exclusionCode?: string | null
  exclusionReason?: string | null
  printedBefore: boolean
  itemKey: string
}

export interface ClinicalPrintDevice {
  id?: string | null
  revision: number
  deviceCode: string
  deviceName: string
  channel: PrintDeliveryChannel
  outputLanguage: 'PDF' | 'ZPL' | 'TSPL' | 'ESC_POS'
  queueName?: string | null
  defaultDevice: boolean
  lastSeenAt?: string | null
  status?: 'ACTIVE' | 'INACTIVE'
  capabilitiesJson?: string
}

export interface ClinicalPrintDeviceBinding {
  id: string
  revision: number
  documentType: RoutedPrintDocumentType
  mediaProfileId: string
  deviceId: string
  defaultDevice: boolean
  status: 'ACTIVE' | 'INACTIVE'
}

export interface ClinicalPrintDeviceManagement {
  devices: ClinicalPrintDevice[]
  bindings: ClinicalPrintDeviceBinding[]
}

export interface SaveClinicalPrintDevice {
  expectedRevision: number
  deviceCode: string
  deviceName: string
  channel: PrintDeliveryChannel
  outputLanguage: 'PDF' | 'ZPL' | 'TSPL' | 'ESC_POS'
  queueName?: string
  capabilitiesJson?: string
  status: 'ACTIVE' | 'INACTIVE'
}

export interface ClinicalPrintPreparation {
  template: { id: string; templateCode: string; templateName: string; documentType: ClinicalPrintDocumentType
    versionId: string; version: number; layoutSchema: string }
  media: { id: string; mediaCode: string; mediaName: string; mediaKind: 'SHEET' | 'CONTINUOUS' | 'LABEL'
    widthMm: number; heightMm?: number | null; columns: number; rows: number; dpi: number }
  mediaProfiles: Array<{ id: string; mediaCode: string; mediaName: string; mediaKind: 'SHEET' | 'CONTINUOUS' | 'LABEL'
    widthMm: number; heightMm?: number | null; columns: number; rows: number; dpi: number }>
  devices: ClinicalPrintDevice[]
  defaultDeviceId?: string | null
  candidates: ClinicalPrintCandidate[]
}

export interface ClinicalPrintBatch {
  id: string
  revision: number
  documentType: ClinicalPrintDocumentType
  documentName: string
  status: ClinicalPrintBatchStatus
  templateName: string
  templateVersionId: string
  mediaName: string
  mediaCode: string
  deviceId?: string | null
  deviceName: string
  businessDate: string
  layoutStrategy: 'ONE_CARD_PER_PAGE' | 'SHEET_GRID'
  startSlot: number
  selectedCount: number
  includedCount: number
  excludedCount: number
  pageCount: number
  outputId?: string | null
  jobId?: string | null
  downloadUrl?: string | null
  createdAt: string
  createdBy: string
  delivery?: { id: string; revision: number; channel: PrintDeliveryChannel; status: string
    attemptCount: number; errorCode?: string | null; errorMessage?: string | null; queuedAt?: string | null
    sentAt?: string | null; confirmedAt?: string | null } | null
  items: Array<{ id: string; sourceId: string; sourceVersion: number; residentId?: string | null
    encounterId?: string | null; status: 'INCLUDED' | 'EXCLUDED' | 'FAILED'; exclusionCode?: string | null
    exclusionReason?: string | null; pageNo?: number | null; slotNo?: number | null; reprintReason?: string | null }>
}

export interface CreateClinicalPrintBatch {
  documentType: ClinicalPrintDocumentType
  sourceIds: string[]
  mediaProfileId?: string | null
  deviceId?: string | null
  idempotencyKey: string
  layoutStrategy: 'ONE_CARD_PER_PAGE' | 'SHEET_GRID'
  startSlot?: number
  reprintReason?: string
}

export function createPrintingApi(client: ApiClient) {
  async function download(file: Pick<PrintReceipt, 'downloadUrl' | 'fileName'>) {
    const blob = await client.download(file.downloadUrl)
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = file.fileName
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
  }

  async function printPdf(downloadUrl: string) {
    const blob = await client.download(downloadUrl)
    const url = URL.createObjectURL(blob)
    const iframe = document.createElement('iframe')
    iframe.style.position = 'fixed'
    iframe.style.right = '0'
    iframe.style.bottom = '0'
    iframe.style.width = '0'
    iframe.style.height = '0'
    iframe.style.border = '0'
    iframe.src = url
    document.body.appendChild(iframe)
    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus()
        iframe.contentWindow?.print()
      } catch {
        window.open(url, '_blank')
      }
      setTimeout(() => {
        iframe.remove()
        URL.revokeObjectURL(url)
      }, 60000)
    }
  }

  return {
    templates: () => client.request<PublishedPrintTemplate[]>('/api/platform/printing/templates'),
    administrationCatalog: () => client.request<PrintAdministrationCatalog>(
      '/api/platform/printing/administration/catalog'),
    printBusinessOverview: () => client.request<PrintBusinessOverview>(
      '/api/platform/printing/administration/business'),
    previewPrintTaskResolution: (taskCode: string, purpose: PrintPurpose) => {
      const query = new URLSearchParams({ taskCode, purpose })
      return client.request<PrintTaskResolution>(`/api/platform/printing/administration/business/resolution?${query}`)
    },
    bindPrintImplementation: (value: SavePrintImplementationBinding) => client.request<PrintImplementationBinding>(
      '/api/platform/printing/administration/business/bindings', { method: 'POST', body: JSON.stringify(value) }),
    templateDrafts: () => client.request<PrintTemplateDraft[]>('/api/platform/printing/administration/drafts'),
    createTemplateDraft: (value: SavePrintDraft) => client.request<PrintTemplateDraft>(
      '/api/platform/printing/administration/drafts', { method: 'POST', body: JSON.stringify(value) }),
    updateTemplateDraft: (draftId: string, value: Omit<SavePrintDraft, 'templateCode'> & { expectedRevision: number }) =>
      client.request<PrintTemplateDraft>(`/api/platform/printing/administration/drafts/${draftId}`, {
        method: 'PUT', body: JSON.stringify(value),
      }),
    deleteTemplateDraft: (draftId: string) =>
      client.request<void>(`/api/platform/printing/administration/drafts/${draftId}`, {
        method: 'DELETE',
      }),
    transitionTemplateDraft: (draftId: string, action: 'submit' | 'reject' | 'publish', expectedRevision: number) =>
      client.request<PrintTemplateDraft>(`/api/platform/printing/administration/drafts/${draftId}/${action}`, {
        method: 'POST', body: JSON.stringify({ expectedRevision }),
      }),
    clonePublishedTemplate: (templateId: string) => client.request<PrintTemplateDraft>(
      `/api/platform/printing/administration/templates/${templateId}/drafts`, { method: 'POST' }),
    previewTemplateDraft: (draftId: string, sampleData: Record<string, unknown>) => client.download(
      `/api/platform/printing/administration/drafts/${draftId}/preview`, {
        method: 'POST', body: JSON.stringify({ sampleData }),
      }),
    previewPublishedTemplate: (templateId: string, sampleData: Record<string, unknown>) => client.download(
      `/api/platform/printing/administration/templates/${templateId}/preview`, {
        method: 'POST', body: JSON.stringify({ sampleData }),
      }),
    tenantMediaProfiles: () => client.request<PrintMediaProfile[]>(
      '/api/platform/printing/administration/media-profiles'),
    createMediaProfile: (value: SavePrintMediaProfile) => client.request<PrintMediaProfile>(
      '/api/platform/printing/administration/media-profiles', { method: 'POST', body: JSON.stringify(value) }),
    updateMediaProfile: (mediaId: string, value: SavePrintMediaProfile) => client.request<PrintMediaProfile>(
      `/api/platform/printing/administration/media-profiles/${mediaId}`, { method: 'PUT', body: JSON.stringify(value) }),
    authoringContext: (documentDefinitionId: string, draftId?: string) => {
      const query = new URLSearchParams({ documentDefinitionId })
      if (draftId) query.set('draftId', draftId)
      return client.request<PrintAuthoringContext>(`/api/platform/printing/administration/authoring/context?${query}`)
    },
    exportDesignKit: (documentDefinitionId: string, mediaProfileId?: string, draftId?: string) => {
      const query = new URLSearchParams({ documentDefinitionId })
      if (mediaProfileId) query.set('mediaProfileId', mediaProfileId)
      if (draftId) query.set('draftId', draftId)
      return client.download(`/api/platform/printing/administration/authoring/design-kit?${query}`)
    },
    exportDraftArtifact: (draftId: string) => client.download(
      `/api/platform/printing/administration/authoring/drafts/${draftId}/export`),
    exportPublishedArtifact: (templateId: string) => client.download(
      `/api/platform/printing/administration/authoring/templates/${templateId}/export`),
    validateSnapshot: (value: {
      documentDefinitionId: string
      mediaProfileId: string
      layoutSchema: string
      configJson: string
      sampleKey?: string
    }) => client.request<PrintValidationReport>('/api/platform/printing/administration/authoring/snapshots/validate', {
      method: 'POST', body: JSON.stringify(value),
    }),
    previewSnapshot: (value: {
      documentDefinitionId: string
      mediaProfileId: string
      layoutSchema: string
      configJson: string
      sampleKey?: string
      customSample?: Record<string, unknown>
    }) => client.request<PrintSnapshotPreviewResult>('/api/platform/printing/administration/authoring/snapshots/preview', {
      method: 'POST', body: JSON.stringify(value),
    }),
    preflightCandidate: (value: {
      documentDefinitionId: string
      mediaProfileId?: string
      sourceTool?: string
      baselineDraftId?: string
      baselineRevision?: number
      baselineHash?: string
      artifactJson: string
      sampleKey?: string
    }) => client.request<PrintAuthoringCandidate>('/api/platform/printing/administration/authoring/candidates/preflight', {
      method: 'POST', body: JSON.stringify(value),
    }),
    candidates: (documentDefinitionId?: string) => {
      const query = documentDefinitionId ? `?documentDefinitionId=${encodeURIComponent(documentDefinitionId)}` : ''
      return client.request<PrintAuthoringCandidate[]>(`/api/platform/printing/administration/authoring/candidates${query}`)
    },
    previewCandidatePdf: (candidateId: string, sampleKey?: string) => {
      const query = sampleKey ? `?sampleKey=${encodeURIComponent(sampleKey)}` : ''
      return client.download(`/api/platform/printing/administration/authoring/candidates/${candidateId}/preview${query}`, {
        method: 'POST',
      })
    },
    applyCandidate: (candidateId: string, value: {
      mode: 'CREATE_NEW' | 'UPDATE_CURRENT'
      targetDraftId?: string
      expectedRevision?: number
      expectedBaselineHash?: string
      templateCode?: string
      templateName?: string
      mediaProfileId?: string
      idempotencyKey?: string
    }) => client.request<PrintApplyCandidateResult>(
      `/api/platform/printing/administration/authoring/candidates/${candidateId}/apply`, {
        method: 'POST', body: JSON.stringify(value),
      }),
    aiStatus: () => client.request<PrintAiModelStatus>('/api/ai/print-templates/status'),
    aiGenerate: (value: {
      documentDefinitionId: string
      mediaProfileId?: string
      baselineDraftId?: string
      prompt: string
      sampleKey?: string
    }) => client.request<PrintAiGenerationResult>('/api/ai/print-templates/generate', {
      method: 'POST', body: JSON.stringify(value),
    }),
    aiPatch: (value: {
      documentDefinitionId: string
      draftId: string
      mediaProfileId?: string
      expectedRevision?: number
      expectedConfigHash?: string
      selectedElementId?: string
      instruction: string
      templateName?: string
      sampleKey?: string
      currentConfigJson?: string
    }) => client.request<PrintAiGenerationResult>('/api/ai/print-templates/patch', {
      method: 'POST', body: JSON.stringify(value),
    }),
    aiFromImage: (value: {
      documentDefinitionId: string
      mediaProfileId?: string
      baselineDraftId?: string
      imageMimeType: string
      imageBase64: string
      prompt?: string
      sampleKey?: string
    }) => client.request<PrintAiGenerationResult>('/api/ai/print-templates/from-image', {
      method: 'POST', body: JSON.stringify(value),
    }),
    clinicalDocument: (documentId: string, purpose: PrintPurpose = 'PATIENT_COPY', copies = 1) =>
      client.request<PrintReceipt>(`/api/clinical-documents/${documentId}/print-jobs`, {
        method: 'POST', body: JSON.stringify({ purpose, copies }),
      }),
    prescription: (encounterId: string, prescriptionId: string,
      purpose: PrintPurpose = 'PATIENT_COPY', copies = 1) =>
      client.request<PrintReceipt>(
        `/api/encounters/${encounterId}/prescriptions/${prescriptionId}/print-jobs`, {
          method: 'POST', body: JSON.stringify({ purpose, copies }),
        },
      ),
    serviceRequest: (encounterId: string, requestId: string,
      purpose: PrintPurpose = 'PATIENT_COPY', copies = 1) =>
      client.request<PrintReceipt>(
        `/api/encounters/${encounterId}/service-requests/${requestId}/print-jobs`, {
          method: 'POST', body: JSON.stringify({ purpose, copies }),
        },
      ),
    reprint: (jobId: string, copies = 1, reason?: string, idempotencyKey?: string) => client.request<PrintReceipt>(
      `/api/platform/printing/jobs/${jobId}/reprints`, {
        method: 'POST', body: JSON.stringify({ copies, reason, idempotencyKey }),
      },
    ),
    recordsByEncounter: (encounterId: string) => client.request<PrintRecord[]>(
      `/api/platform/printing/records?encounterId=${encodeURIComponent(encounterId)}`,
    ),
    recordsBySource: (encounterId: string, sourceType: string, sourceId: string) => client.request<PrintRecord[]>(
      `/api/platform/printing/records?${new URLSearchParams({ encounterId, sourceType, sourceId })}`,
    ),
    clinicalPrintCandidates: (documentType: ClinicalPrintDocumentType, keyword?: string, mediaProfileId?: string) => {
      const query = new URLSearchParams({ documentType })
      if (keyword?.trim()) query.set('keyword', keyword.trim())
      if (mediaProfileId) query.set('mediaProfileId', mediaProfileId)
      return client.request<ClinicalPrintPreparation>(`/api/platform/printing/batches/candidates?${query}`)
    },
    clinicalPrintBatches: () => client.request<ClinicalPrintBatch[]>('/api/platform/printing/batches'),
    clinicalPrintDeviceManagement: () => client.request<ClinicalPrintDeviceManagement>(
      '/api/platform/printing/device-management'),
    createClinicalPrintDevice: (value: SaveClinicalPrintDevice) => client.request<ClinicalPrintDevice>(
      '/api/platform/printing/devices', { method: 'POST', body: JSON.stringify(value) }),
    updateClinicalPrintDevice: (deviceId: string, value: SaveClinicalPrintDevice) =>
      client.request<ClinicalPrintDevice>(`/api/platform/printing/devices/${deviceId}`, {
        method: 'PUT', body: JSON.stringify(value),
      }),
    bindClinicalPrintDevice: (value: { expectedRevision: number; documentType: RoutedPrintDocumentType
      mediaProfileId: string; deviceId: string }) => client.request<ClinicalPrintDeviceBinding>(
      '/api/platform/printing/device-bindings', { method: 'POST', body: JSON.stringify(value) }),
    createClinicalPrintBatch: (value: CreateClinicalPrintBatch) => client.request<ClinicalPrintBatch>(
      '/api/platform/printing/batches', { method: 'POST', body: JSON.stringify(value) }),
    dispatchClinicalPrintBatch: (batchId: string, deviceId?: string | null) => client.request<ClinicalPrintBatch>(
      `/api/platform/printing/batches/${batchId}/dispatch`, {
        method: 'POST', body: JSON.stringify(deviceId ? { deviceId } : {}),
      }),
    clinicalPrintOutput: (downloadUrl: string) => client.download(downloadUrl),
    submitTask: (command: {
      taskCode: string
      source: { sourceType: string; sourceId: string; encounterId?: string | null }
      purpose?: PrintPurpose
      copies?: number
      idempotencyKey?: string
    }) => client.request<PrintReceipt>('/api/platform/printing/tasks', {
      method: 'POST',
      body: JSON.stringify({
        taskCode: command.taskCode,
        source: command.source,
        purpose: command.purpose ?? 'PATIENT_COPY',
        copies: command.copies ?? 1,
        idempotencyKey: command.idempotencyKey ?? `TASK-PRINT-${command.taskCode}-${command.source.sourceId}-${Date.now()}`,
      }),
    }),
    registrationTicket: (registrationId: string, encounterId?: string | null, copies = 1) =>
      client.request<PrintReceipt>('/api/platform/printing/tasks', {
        method: 'POST',
        body: JSON.stringify({
          taskCode: 'OP.REGISTRATION.TICKET.PRINT',
          source: {
            sourceType: 'PatientRegistration',
            sourceId: registrationId,
            encounterId: encounterId ?? null,
          },
          purpose: 'PATIENT_COPY',
          copies,
          idempotencyKey: `REG-PRINT-${registrationId}-${Date.now()}`,
        }),
      }),
    printPdf,
    download,
    content: (downloadUrl: string) => client.download(downloadUrl),
    desktopDispatch: (deliveryId: string, expectedRevision: number, operationId: string) =>
      client.request<DesktopPrintDispatch>(`/api/platform/printing/deliveries/${deliveryId}/desktop-dispatches`, {
        method: 'POST', body: JSON.stringify({ expectedRevision, operationId }),
      }),
    desktopResult: (deliveryId: string, report: DesktopPrintResultReport) =>
      client.request<DesktopPrintDelivery>(`/api/platform/printing/deliveries/${deliveryId}/desktop-results`, {
        method: 'POST', body: JSON.stringify(report),
      }),
    reconcileDesktopPrint: (deliveryId: string, expectedRevision: number, printed: boolean, note?: string) =>
      client.request<DesktopPrintDelivery>(`/api/platform/printing/deliveries/${deliveryId}/reconciliations`, {
        method: 'POST', body: JSON.stringify({ expectedRevision, printed, note }),
      }),
    desktopBrowserFallback: (deliveryId: string, expectedRevision: number) =>
      client.request<DesktopPrintDelivery>(`/api/platform/printing/deliveries/${deliveryId}/browser-fallbacks`, {
        method: 'POST', body: JSON.stringify({ expectedRevision }),
      }),
  }
}

export type PrintingApi = ReturnType<typeof createPrintingApi>
