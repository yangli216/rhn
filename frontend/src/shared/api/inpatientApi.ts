import type { components } from './generated'
import type { ApiClient } from './httpClient'
import type { PrintReceipt, PrintRecord } from './printingApi'

export type InpatientEpisodeStatus = 'ADMITTED' | 'DISCHARGED'
export type InpatientBedStatus = 'AVAILABLE' | 'OCCUPIED' | 'CLEANING' | 'BLOCKED' | 'MAINTENANCE'

export interface InpatientBed {
  id: string
  revision: number
  organizationId: string
  departmentId: string
  departmentName: string
  wardId?: string
  wardName?: string
  roomId?: string
  roomName?: string
  roomType?: 'ORDINARY' | 'SINGLE' | 'ISOLATION' | 'RESCUE'
  roomGenderRestriction?: 'ANY' | '1' | '2'
  code: string
  bedNo: string
  bedType: 'PHYSICAL' | 'EXTRA' | 'VIRTUAL' | 'HOME'
  genderRestriction: 'ANY' | '1' | '2'
  operationalStatus: Exclude<InpatientBedStatus, 'OCCUPIED'>
  displayStatus: InpatientBedStatus
  /** BED_DISPLAY_STATUS display text, translated by the server. */
  displayStatusText?: string
  nursingGroupCode?: string
  responsibleNurseId?: string
  responsibleNurseName?: string
  chargeCatalogItemId?: string
  chargeCatalogItemName?: string
  chargeUnitPrice?: number
  chargeCurrencyCode?: string
  episodeId?: string
  residentId?: string
  residentName?: string
  occupantGender?: '1' | '2' | '0' | '9'
  occupantGenderText?: string
  occupantBirthDate?: string
  occupiedAt?: string
}

export type InpatientInsuranceRegistrationStatus = 'NOT_REQUIRED' | 'REGISTERED' | 'FAILED'

/** 医保住院登记(2401)结果;仅付费方式为基本医疗保险时有意义,失败可重试。 */
export interface InpatientInsuranceRegistration {
  status: InpatientInsuranceRegistrationStatus
  insuranceVisitNo?: string
  registeredAt?: string
  message?: string
}

export interface InpatientEpisode {
  id: string
  revision: number
  episodeNo: string
  status: InpatientEpisodeStatus
  statusText?: string
  residentId: string
  residentName: string
  healthRecordNo: string
  gender: '1' | '2' | '0' | '9'
  genderText?: string
  birthDate?: string
  organizationId: string
  departmentId: string
  departmentName: string
  encounterId: string
  encounterNo: string
  wardId?: string
  wardName?: string
  roomId?: string
  roomName?: string
  /** 为空表示未分床。 */
  bedId?: string
  bedNo?: string
  /** 入院科室(临床科室),与病区独立。 */
  admissionDepartmentId?: string
  admissionDepartmentName?: string
  insuranceRegistration?: InpatientInsuranceRegistration
  admissionTypeCode?: string
  admissionTypeCodeText?: string
  admissionSourceCode?: string
  admissionSourceCodeText?: string
  admissionReason?: string
  admissionMethodCode?: 'WALKING' | 'WHEELCHAIR' | 'STRETCHER' | 'AMBULANCE'
  admissionMethodCodeText?: string
  /** 系统枚举 VIS_INPATIENT_CONDITION；响应不带文本，名称经 useSystemEnum 取得。 */
  conditionCode?: 'GENERAL' | 'URGENT' | 'CRITICAL'
  paymentMethodCode?: 'SELF_PAY' | 'BASIC_MEDICAL_INSURANCE' | 'COMMERCIAL_INSURANCE' | 'OTHER'
  paymentMethodCodeText?: string
  referralOrganizationName?: string
  emergencyContactName?: string
  emergencyContactRelationship?: string
  emergencyContactRelationshipText?: string
  emergencyContactPhone?: string
  admissionNote?: string
  nursingLevelCode?: string
  nursingLevelCodeText?: string
  dietCode?: string
  dietCodeText?: string
  primaryPractitionerId?: string
  primaryPractitionerName?: string
  admittedAt: string
  dischargedAt?: string
  dischargeDispositionCode?: string
  dischargeDispositionCodeText?: string
  dischargeNote?: string
}

export interface InpatientAdmissionDepartmentOption {
  id: string
  code: string
  name: string
  wardIds: string[]
}

export interface InpatientAdmissionWardOption {
  id: string
  code: string
  name: string
  nursingDepartmentId: string
  nursingDepartmentName?: string
  clinicalDepartmentIds: string[]
  sortOrder: number
}

export interface InpatientAdmissionPractitionerOption {
  id: string
  code: string
  name: string
  departmentIds: string[]
}

export interface InpatientAdmissionOptions {
  clinicalDepartments: InpatientAdmissionDepartmentOption[]
  wards: InpatientAdmissionWardOption[]
  attendingDoctors?: InpatientAdmissionPractitionerOption[]
}

export interface InpatientLocationHistoryItem {
  id: string
  locationId: string
  wardId?: string
  wardName?: string
  roomId?: string
  roomName?: string
  bedCode?: string
  bedNo?: string
  status: string
  startAt: string
  endAt?: string
  changeReason?: string
}

export interface WardDepartmentLink {
  departmentId: string
  departmentCode: string
  departmentName: string
  activeInpatientCount: number
}

export interface RoomArchive {
  id: string
  locationRevision: number
  profileRevision: number
  wardId: string
  code: string
  roomNo: string
  roomType: 'ORDINARY' | 'SINGLE' | 'ISOLATION' | 'RESCUE'
  roomTypeText?: string
  genderRestriction: 'ANY' | '1' | '2'
  genderRestrictionText?: string
  sortOrder: number
  status: 'ACTIVE' | 'INACTIVE'
  statusText?: string
  validFrom: string
  validTo?: string
  totalBedCount: number
  occupiedBedCount: number
}

export interface BedArchive {
  id: string
  locationRevision: number
  profileRevision: number
  wardId: string
  wardName: string
  roomId: string
  roomNo: string
  code: string
  bedNo: string
  bedType: 'PHYSICAL' | 'EXTRA' | 'VIRTUAL' | 'HOME'
  bedTypeText?: string
  genderRestriction: 'ANY' | '1' | '2'
  genderRestrictionText?: string
  operationalStatus: Exclude<InpatientBedStatus, 'OCCUPIED'>
  operationalStatusText?: string
  displayStatus: InpatientBedStatus
  displayStatusText?: string
  status: 'ACTIVE' | 'INACTIVE'
  statusText?: string
  nursingGroupCode?: string
  nursingGroupCodeText?: string
  responsibleNurseId?: string
  responsibleNurseName?: string
  chargeCatalogItemId?: string
  chargeCatalogItemName?: string
  chargeUnitPrice?: number
  chargeCurrencyCode?: string
  chargeItemValid: boolean
  sortOrder: number
  validFrom: string
  validTo?: string
  occupied: boolean
  episodeId?: string
  residentId?: string
  residentName?: string
  occupantGender?: '1' | '2' | '0' | '9'
  occupantGenderText?: string
  occupantBirthDate?: string
  occupiedAt?: string
}

export interface WardArchive {
  id: string
  revision: number
  code: string
  name: string
  nursingDepartmentId?: string
  nursingDepartmentName?: string
  clinicalDepartments: WardDepartmentLink[]
  sortOrder: number
  status: 'ACTIVE' | 'INACTIVE'
  statusText?: string
  validFrom: string
  validTo?: string
  roomCount: number
  totalBedCount: number
  occupiedBedCount: number
  rooms: RoomArchive[]
  beds: BedArchive[]
}

export interface WardBedDirectory {
  wards: WardArchive[]
}

export interface WardDepartmentOption {
  id: string
  code: string
  name: string
}

export interface ResponsibleNurseOption {
  practitionerId: string
  name: string
  positionName?: string
}

export interface BedChargeItemOption {
  id: string
  name: string
  unitCode: string
  unitPrice: number
  currencyCode: string
}

export interface WardBedMaintenanceOptions {
  nursingDepartments: WardDepartmentOption[]
  clinicalDepartments: WardDepartmentOption[]
  responsibleNurses: ResponsibleNurseOption[]
  chargeItems: BedChargeItemOption[]
}

export interface BatchCreateBedsResult {
  createdCount: number
  beds: BedArchive[]
}

export interface InpatientBootstrap {
  beds: InpatientBed[]
  episodes: InpatientEpisode[]
}

export type InpatientWardAttentionLevel = 'EXCEPTION' | 'OVERDUE' | 'AWAITING_RECEIPT' | 'HIGH_CARE' | 'PENDING' | 'STABLE'

export interface InpatientWardPatient {
  episodeId: string
  encounterId: string
  residentId: string
  residentName: string
  episodeNo: string
  bedNo?: string
  wardName?: string
  nursingLevelCode?: string
  nursingLevelCodeText?: string
  admittedAt: string
  pendingVerificationCount: number
  pendingTaskCount: number
  overdueTaskCount: number
  medicationTaskCount: number
  serviceTaskCount: number
  nursingTaskCount: number
  pendingDispatchCount: number
  awaitingReceiptCount: number
  deliveryDiscrepancyCount: number
  attentionLevel: InpatientWardAttentionLevel
  handoverSummary: string
}

export interface InpatientWardBoard {
  generatedAt: string
  from: string
  to: string
  metrics: {
    patientCount: number
    specialCareCount: number
    pendingVerificationCount: number
    pendingTaskCount: number
    overdueTaskCount: number
    awaitingReceiptPatientCount: number
    awaitingReceiptBatchCount: number
    exceptionPatientCount: number
  }
  patients: InpatientWardPatient[]
}

export type InpatientAllergySummaryStatus = 'ALLERGY' | 'NO_KNOWN' | 'UNRECORDED'

export interface InpatientStationPatientSummary {
  episodeId: string
  encounterId: string
  residentId: string
  residentPhone?: string
  responsibleNurseId?: string
  responsibleNurseName?: string
  primaryDiagnosisCode?: string
  primaryDiagnosisDisplay?: string
  allergyStatus: InpatientAllergySummaryStatus
  allergySubstances: string[]
  fallRiskLevel?: string
  pressureInjuryRiskLevel?: string
  riskFlags: string[]
  depositAmount: number
  totalChargeAmount: number
  balanceAmount: number
  arrears: boolean
  latestWeightKg?: number
  draftOrderCount: number
  pendingVerificationOrderCount: number
  pendingTaskCount: number
  overdueTaskCount: number
}

export interface InpatientStationSummaryList {
  generatedAt: string
  patients: InpatientStationPatientSummary[]
}

export type InpatientClinicalFactStatus = 'RECORDED' | 'SIGNED' | 'CORRECTED' | 'VOIDED'
export type InpatientTemperatureSite = 'AXILLARY' | 'ORAL' | 'RECTAL' | 'EAR' | 'FOREHEAD'
export type InpatientChartEventType =
  | 'ADMISSION'
  | 'BED_TRANSFER'
  | 'WARD_TRANSFER'
  | 'LEAVE'
  | 'RETURN'
  | 'SURGERY'
  | 'DELIVERY'
  | 'DISCHARGE'
  | 'DEATH'
  | 'OTHER'

/** An immutable observation returned by the inpatient clinical record service. */
export interface InpatientVitalObservation {
  id: string
  observedAt: string
  temperatureCelsius?: number
  temperatureSite?: InpatientTemperatureSite
  coolingTemperatureCelsius?: number
  coolingObservedAt?: string
  pulseRate?: number
  respiratoryRate?: number
  systolicBloodPressure?: number
  diastolicBloodPressure?: number
  oxygenSaturation?: number
  bodyWeightKg?: number
  intakeVolumeMl?: number
  outputVolumeMl?: number
  status: InpatientClinicalFactStatus
  recorderName?: string
  signedAt?: string
}

/** A timestamped clinical event drawn on the temperature chart. */
export interface InpatientChartEvent {
  id: string
  eventType: InpatientChartEventType
  occurredAt: string
  displayText: string
  status: InpatientClinicalFactStatus
  recorderName?: string
  signedAt?: string
}

export interface InpatientTemperatureChartDaySummary {
  date: string
  bloodPressure?: string
  oxygenSaturation?: number
  bodyWeightKg?: number
  intakeVolumeMl?: number
  outputVolumeMl?: number
}

export interface InpatientTemperatureChart {
  episodeId: string
  weekStart: string
  weekEnd: string
  readOnly: boolean
  observations: InpatientVitalObservation[]
  events: InpatientChartEvent[]
  dailySummaries?: InpatientTemperatureChartDaySummary[]
}

export interface InpatientVitalObservationInput {
  observedAt: string
  temperatureCelsius?: number
  temperatureSite?: InpatientTemperatureSite
  coolingTemperatureCelsius?: number
  coolingObservedAt?: string
  pulseRate?: number
  respiratoryRate?: number
  systolicBloodPressure?: number
  diastolicBloodPressure?: number
  oxygenSaturation?: number
  bodyWeightKg?: number
  intakeVolumeMl?: number
  outputVolumeMl?: number
  commandCode: string
}

export interface InpatientChartEventInput {
  eventType: InpatientChartEventType
  occurredAt: string
  displayText: string
  commandCode: string
}

export type InpatientOrderCategory = 'MEDICATION' | 'SERVICE' | 'NURSING'
export type InpatientOrderDurationType = 'LONG_TERM' | 'TEMPORARY'
export type InpatientOrderStatus = 'DRAFT' | 'SIGNED' | 'ACTIVE' | 'COMPLETED' | 'STOPPED'
export type InpatientOrderTaskStatus = 'PLANNED' | 'EXECUTED' | 'SKIPPED' | 'CANCELLED'
export type InpatientMedicationClosureStatus = 'NOT_REQUIRED' | 'NOT_INTAKE' | 'CANCELLED' | 'RETURN_REQUIRED' | 'STOPPED'
export type InpatientMedicationClosureAction = 'NONE' | 'AUTO_CANCELLED' | 'PHARMACY_RETURN' | 'WARD_RETURN' | 'WAIT_RECEIPT'
  | 'MIXED' | 'CHECK_BALANCE' | 'RETURN_PENDING'

export interface InpatientMedicationClosure {
  batches?: components['schemas']['MedicationStopBatchView'][]
  status?: InpatientMedicationClosureStatus | null
  dispenseTaskId?: string
  pharmacyTaskStatus?: string
  dispensedQuantity?: number
  consumedQuantity?: number
  returnedQuantity?: number
  returnableQuantity?: number
  unitCode?: string
  deliveryId?: string
  deliveryStatus?: string
  action?: InpatientMedicationClosureAction | null
}

export interface InpatientMedicationConsumption {
  id: string
  dispenseTaskLineId: string
  dispenseId: string
  dispenseLineId: string
  consumedQuantity: number
  dispenseUnitCode: string
  consumedBaseQuantity: number
  baseUnitCode: string
  commandCode: string
  consumedAt: string
}

export interface InpatientOrderTask {
  infusionOccurrenceId?: string
  id: string
  revision: number
  orderId: string
  orderNo: string | null
  orderCategory: InpatientOrderCategory
  durationType: InpatientOrderDurationType
  episodeId: string
  encounterId: string
  residentId: string
  residentName: string
  organizationId: string
  departmentId: string
  itemCode: string
  itemName: string
  unitCode?: string
  dosageAmount?: number
  dosageUnit?: string
  routeCode?: string
  frequencyCode?: string
  instructions?: string
  occurrenceNo: number
  scheduledAt: string
  status: InpatientOrderTaskStatus
  outcomeCode?: string
  executionNote?: string
  completedAt?: string
  completedBy?: string
  cancelledAt?: string
  cancelReason?: string
  pharmacyFulfillmentRequired: boolean
  pharmacyFulfilled: boolean
  dispenseId?: string
  netDispensedQuantity?: number
  pharmacyFulfillmentStatus?: string
  pharmacyFulfillmentStatusText?: string
  medicationConsumptions: InpatientMedicationConsumption[]
}

export type InpatientOrderPriorityCode = 'ROUTINE' | 'URGENT' | 'STAT'

export interface InpatientOrder {
  infusionGroupId?: string
  infusionRateText?: string
  priorityCode?: InpatientOrderPriorityCode
  selfProvided?: boolean
  quantity?: number
  plannedStartAt?: string
  firstDayTimes?: number
  spec?: string
  manufacturerName?: string
  authoredByName?: string
  signedByName?: string
  stoppedByName?: string
  id: string
  revision: number
  orderNo: string | null
  orderCategory: InpatientOrderCategory
  durationType: InpatientOrderDurationType
  status: InpatientOrderStatus
  episodeId: string
  episodeNo: string
  encounterId: string
  residentId: string
  residentName: string
  organizationId: string
  departmentId: string
  catalogItemId?: string
  medicationId?: string
  itemCode: string
  itemName: string
  unitCode?: string
  dosageAmount?: number
  dosageUnit?: string
  routeCode?: string
  frequencyCode?: string
  instructions?: string
  authoredPractitionerId?: string
  authoredBy: string
  authoredAt: string
  signedBy?: string
  signedAt?: string
  verifiedBy?: string
  verifiedAt?: string
  stoppedBy?: string
  stoppedAt?: string
  stopReason?: string
  medicationClosure?: InpatientMedicationClosure | null
  tasks: InpatientOrderTask[]
}

export interface InpatientDoctorOrderWorklist {
  orders: InpatientOrder[]
}

export interface InpatientNurseOrderWorklist {
  tasks: InpatientOrderTask[]
}

export interface InpatientOrderDraftInput {
  startInfusionGroup?: boolean
  infusionGroupId?: string
  infusionRateText?: string
  priorityCode?: InpatientOrderPriorityCode
  selfProvided?: boolean
  quantity?: number
  plannedStartAt?: string
  firstDayTimes?: number
  episodeId: string
  orderCategory: InpatientOrderCategory
  durationType: InpatientOrderDurationType
  catalogItemId?: string
  itemCode?: string
  itemName?: string
  dosageAmount?: number
  dosageUnit?: string
  routeCode?: string
  frequencyCode?: string
  instructions?: string
  commandCode: string
}

export interface InpatientAdmissionInput {
  residentId: string
  /** 入院科室(临床科室),必填。 */
  admissionDepartmentId: string
  /** 入院病区(护理单元),必填。 */
  wardId: string
  /** 可选;不传表示暂不分床,后续通过 assignBed 分配。 */
  bedId?: string
  /** 历史兼容字段；省略时服务端按 admissionSourceCode 自动推导。 */
  admissionTypeCode?: 'GENERAL' | 'EMERGENCY' | 'TRANSFER'
  admissionSourceCode: 'OUTPATIENT' | 'EMERGENCY' | 'REFERRAL' | 'DIRECT'
  admissionReason?: string
  nursingLevelCode: 'SPECIAL' | 'LEVEL_I' | 'LEVEL_II' | 'LEVEL_III'
  dietCode?: string
  responsibleNurseId?: string
  /** 可选收治/主治医师 ID；未选时不伪造登记员。 */
  primaryPractitionerId?: string
  admittedAt?: string
  admissionMethodCode: 'WALKING' | 'WHEELCHAIR' | 'STRETCHER' | 'AMBULANCE'
  conditionCode: 'GENERAL' | 'URGENT' | 'CRITICAL'
  paymentMethodCode: 'SELF_PAY' | 'BASIC_MEDICAL_INSURANCE' | 'COMMERCIAL_INSURANCE' | 'OTHER'
  referralOrganizationName?: string
  emergencyContactName?: string
  emergencyContactRelationship?: string
  emergencyContactPhone?: string
  admissionNote?: string
  commandCode: string
  appointmentId?: string
  /** 可选入院初步诊断（ICD）；预约调入可自动带入并支持登记员增删改。 */
  initialDiagnoses?: Array<Pick<InpatientAdmissionDiagnosis,
    'code' | 'display' | 'diagnosisType' | 'verificationStatus' | 'conceptId' | 'diagnosisDomain'>>
}

export type InpatientAppointmentStatus = 'PENDING' | 'ADMITTED' | 'CANCELLED' | 'EXPIRED'

export interface InpatientAppointmentDiagnosis {
  code?: string | null
  display: string
  diagnosisType: 'PRIMARY' | 'SECONDARY'
  verificationStatus: 'CONFIRMED' | 'PROVISIONAL'
  conceptId?: string | null
  diagnosisDomain?: string | null
  diagnosisDomainText?: string | null
}

export interface InpatientAppointment {
  id: string
  revision: number
  appointmentNo: string
  status: InpatientAppointmentStatus
  statusText?: string | null
  residentId: string
  residentName: string
  healthRecordNo: string
  gender: '1' | '2' | '0' | '9'
  genderText?: string | null
  birthDate?: string | null
  organizationId: string
  sourceEncounterId: string
  sourceEncounterNo?: string | null
  orderingPractitionerId: string
  orderingPractitionerName?: string | null
  orderingDepartmentId: string
  orderingDepartmentName?: string | null
  admissionDepartmentId: string
  admissionDepartmentName?: string | null
  wardId?: string | null
  wardName?: string | null
  expectedAdmissionDate: string
  expiresOnDate: string
  diagnosisCode?: string | null
  diagnosisDisplay?: string | null
  diagnosisConceptId?: string | null
  diagnosisDomain?: string | null
  diagnosisDomainText?: string | null
  diagnoses: InpatientAppointmentDiagnosis[]
  admissionReason?: string | null
  cancelReason?: string | null
  cancelledByUserId?: string | null
  cancelledAt?: string | null
  careEpisodeId?: string | null
  careEpisodeNo?: string | null
  createdAt: string
  updatedAt: string
}

export interface InpatientAppointmentOptions {
  validityDays: number
  departments: Array<{ id: string; code: string; name: string }>
  wards: Array<{ id: string; name: string; departmentId: string; clinicalDepartmentIds?: string[] }>
}

export interface CreateInpatientAppointmentInput {
  sourceEncounterId: string
  residentId?: string
  admissionDepartmentId: string
  wardId?: string
  expectedAdmissionDate: string
  diagnoses?: Array<{
    code?: string
    display: string
    diagnosisType?: 'PRIMARY' | 'SECONDARY'
    verificationStatus?: 'CONFIRMED' | 'PROVISIONAL'
    conceptId?: string
    diagnosisDomain?: string
  }>
  admissionReason?: string
  commandCode: string
}

export interface InpatientDischargeDocument {
  documentType: string
  title: string
  documentId?: string
  currentVersion?: number
  status?: string
  satisfied: boolean
  blocking?: boolean
}

export type InpatientAdmissionCondition = '1' | '2' | '3' | '4'
export type InpatientTreatmentOutcome = 'CURED' | 'IMPROVED' | 'UNHEALED' | 'DEAD' | 'OTHER'
export type InpatientDiagnosisStage = 'ADMISSION' | 'REVISED' | 'DISCHARGE'

export interface InpatientDischargeDiagnosis {
  conceptId?: string | null
  diagnosisDomain?: 'WESTERN_MEDICINE' | 'TCM_DISEASE' | 'TCM_SYNDROME' | null
  id?: string
  diagnosisStage: 'DISCHARGE'
  code: string
  display: string
  diagnosisType: 'PRIMARY' | 'SECONDARY'
  verificationStatus?: string
  diagnosisStatus?: string
  sortOrder?: number
  clinicalNote?: string | null
  admissionCondition?: InpatientAdmissionCondition | null
  treatmentOutcome?: InpatientTreatmentOutcome | null
  recordedAt?: string | null
  recordedByName?: string | null
}

export interface InpatientAdmissionDiagnosis {
  conceptId?: string | null
  diagnosisDomain?: 'WESTERN_MEDICINE' | 'TCM_DISEASE' | 'TCM_SYNDROME' | null
  id?: string
  diagnosisStage: 'ADMISSION' | 'REVISED'
  code: string
  display: string
  diagnosisType: 'PRIMARY' | 'SECONDARY'
  verificationStatus: 'CONFIRMED' | 'PROVISIONAL'
  diagnosisStatus?: string
  sortOrder?: number
  clinicalNote?: string | null
  admissionCondition?: InpatientAdmissionCondition | null
  treatmentOutcome?: InpatientTreatmentOutcome | null
  recordedAt?: string | null
  recordedByName?: string | null
}

export interface InpatientDischargeIssue {
  code: string
  message: string
  objectType: string
  count: number
  objectIds: string[]
}

export interface InpatientDischargeReadiness {
  episodeId: string
  encounterId: string
  episodeStatus: InpatientEpisodeStatus
  dischargeCompleted: boolean
  ready: boolean
  checkedAt: string
  openLongTermOrderCount: number
  incompleteTemporaryOrderCount: number
  pendingTaskCount: number
  requiredDocuments: InpatientDischargeDocument[]
  dischargeDiagnoses: InpatientDischargeDiagnosis[]
  blockers: InpatientDischargeIssue[]
}

export interface InpatientCostLine {
  category: string
  sourceType: string
  sourceId?: string
  reversesChargeItemId?: string | null
  itemCode: string
  itemName: string
  status: string
  statusText?: string
  quantity: number
  unitCode?: string
  unitPrice: number
  totalAmount: number
  currencyCode: string
  occurredAt: string
  posted: boolean
}

export interface InpatientBillingAccount {
  episodeId: string
  encounterId: string
  patientAccountId: string
  accountStatus: string
  clinicalStatus: InpatientEpisodeStatus
  currencyCode: string
  postedChargeAmount: number
  estimatedOrderAmount: number
  estimatedBedAmount: number
  estimatedTotalAmount: number
  depositAmount: number
  ledgerBalance: number
  estimatedOutstandingAmount: number
  estimatedCreditAmount: number
  paymentDue: boolean
  financialWarningOnly: boolean
  financialSettlement?: InpatientFinancialSettlement
  deposits: InpatientDepositRecord[]
  costLines: InpatientCostLine[]
}

export interface InpatientDepositRecord {
  paymentId: string
  paymentNo: string
  originalAmount: number
  allocatedAmount: number
  refundedAmount: number
  availableAmount: number
  currencyCode: string
  paymentMethodCode: string
  paymentMethodCodeText?: string
  paidAt: string
  externalTransactionNo?: string
  description?: string
}

export interface InpatientFinancialSettlement {
  invoiceId: string
  settlementId: string
  revision: number
  invoiceNo: string
  settlementNo: string
  settlementStatus: 'PRICED' | 'PAYMENT_PENDING' | 'PARTIAL' | 'SETTLED'
  settlementStatusText?: string
  financialStatus: 'PENDING_PAYMENT' | 'PENDING_REFUND' | 'PAYMENT_REVIEW' | 'SETTLED'
  financialStatusText?: string
  netAmount: number
  prepaymentAmount: number
  paidAmount: number
  outstandingAmount: number
  refundableAmount: number
  currencyCode: string
  finalizedAt?: string
}

export interface InpatientDeposit {
  paymentId: string
  paymentNo: string
  amount: number
  currencyCode: string
  paymentMethodCode: string
  paidAt: string
  duplicate: boolean
  account: InpatientBillingAccount
}

export interface InpatientBedDayPosting {
  episodeId: string
  encounterId: string
  throughDate: string
  createdCount: number
  existingCount: number
  postedAmount: number
  account: InpatientBillingAccount
}

export interface InpatientDailyStatement {
  episodeId: string
  encounterId: string
  businessDate: string
  postedAmount: number
  estimatedAmount: number
  categorySummaries: Array<{
    category: string; categoryName: string; postedAmount: number; estimatedAmount: number; amount: number
  }>
  lines: InpatientCostLine[]
  asOf: string
}

export interface InpatientFinalSettlement {
  episodeId: string
  encounterId: string
  invoiceId: string
  settlementId: string
  invoiceNo: string
  settlementNo: string
  status: 'PRICED' | 'PAYMENT_PENDING' | 'PARTIAL' | 'SETTLED'
  netAmount: number
  prepaymentAmount: number
  paidAmount: number
  outstandingAmount: number
  refundableAmount: number
  financialStatus: InpatientFinancialSettlement['financialStatus']
  financialStatusText?: string
  currencyCode: string
  duplicate: boolean
  account: InpatientBillingAccount
}

export interface InpatientFinancialAction {
  paymentIds: string[]
  duplicate: boolean
  settlement: InpatientFinancialSettlement
  account: InpatientBillingAccount
}

export type InpatientNursingRecordType =
  | 'ASSESSMENT' | 'ROUTINE' | 'CONDITION' | 'INTERVENTION' | 'MEDICATION' | 'SAFETY' | 'EDUCATION' | 'OTHER'

export interface InpatientNursingContent {
  focus?: string
  observation?: string
  intervention?: string
  response?: string
  education?: string
  note?: string
}

export interface InpatientNursingObservationSummary {
  temperatureCelsius?: number
  pulseRate?: number
  respiratoryRate?: number
  systolicBloodPressure?: number
  diastolicBloodPressure?: number
  oxygenSaturation?: number
  intakeVolumeMl?: number
  outputVolumeMl?: number
  painScore?: number
  consciousnessCode?: 'ALERT' | 'DROWSY' | 'STUPOR' | 'COMA' | 'OTHER'
  /** 字典 NURSING_RISK_FLAG 的编码；字典化之前的历史记录可能是自由文本原值。 */
  riskFlags: string[]
  /** 只读：与 riskFlags 同序的字典文本，查不到字典项时为原值。 */
  readonly riskFlagsText?: string[]
}

export interface InpatientNursingAssessment {
  assessmentType: 'ADMISSION' | 'REASSESSMENT'
  admissionMethod: 'WALKING' | 'WHEELCHAIR' | 'STRETCHER' | 'AMBULANCE'
  communicationStatus: 'NORMAL' | 'IMPAIRED' | 'UNABLE'
  selfCareLevel: 'INDEPENDENT' | 'PARTIAL_ASSISTANCE' | 'DEPENDENT'
  mobilityLevel: 'INDEPENDENT' | 'ASSISTED' | 'BEDBOUND'
  skinStatus: 'INTACT' | 'AT_RISK' | 'DAMAGED'
  nutritionStatus: 'NORMAL' | 'AT_RISK' | 'MALNOURISHED'
  fallRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH'
  pressureInjuryRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH'
  painScore?: number
  /** 字典 NURSING_RISK_FLAG 的编码；字典化之前的历史记录可能是自由文本原值。 */
  riskFlags: string[]
  /** 只读：与 riskFlags 同序的字典文本，查不到字典项时为原值。 */
  readonly riskFlagsText?: string[]
  conclusion?: string
  immediateActions: string[]
}

export interface InpatientNursingRecord {
  id: string
  episodeId: string
  encounterId: string
  residentId: string
  organizationId: string
  departmentId: string
  occurredAt: string
  recordType: InpatientNursingRecordType
  content: InpatientNursingContent
  observationSummary?: InpatientNursingObservationSummary
  assessment?: InpatientNursingAssessment
  recordedBySubjectId: string
  recordedByPractitionerId?: string
  recorderName: string
  recordedAt: string
  contentDigestAlgorithm: string
  contentDigest: string
  integrityEvidenceId: string
}

export interface InpatientHandoffPatient {
  id: string
  episodeId: string
  encounterId: string
  residentId: string
  residentName: string
  bedNo?: string
  situation: string
  pendingActions: string[]
  /** 字典 NURSING_RISK_FLAG 的编码；字典化之前的历史记录可能是自由文本原值。 */
  riskFlags: string[]
  /** 只读：与 riskFlags 同序的字典文本，查不到字典项时为原值。 */
  readonly riskFlagsText?: string[]
  sortOrder: number
}

export interface InpatientHandoffSignature {
  id: string
  stage: 'HANDOVER' | 'TAKEOVER'
  signatureMeaning: string
  signerSubjectId: string
  signerPractitionerId?: string
  signerName: string
  signedAt: string
  signatureEvidenceId: string
}

export interface InpatientShiftHandoff {
  id: string
  revision: number
  organizationId: string
  departmentId: string
  from: string
  to: string
  wardSummary: string
  generalItems: string[]
  status: 'DRAFT' | 'SUBMITTED' | 'ACCEPTED'
  createdBySubjectId: string
  createdByPractitionerId?: string
  creatorName: string
  createdAt: string
  updatedAt: string
  contentDigestAlgorithm: string
  contentDigest: string
  integrityEvidenceId: string
  patients: InpatientHandoffPatient[]
  signatures: InpatientHandoffSignature[]
}

export type InpatientOrderSheetType = 'LONG_TERM' | 'TEMPORARY'
export type InpatientOrderSheet = components['schemas']['InpatientOrderSheetView']
export type InpatientOrderSheetRow = components['schemas']['InpatientOrderSheetRow']
export type OrderSheetPrintStatus = components['schemas']['InpatientOrderSheetPrintStatus']
export type OrderSheetPrintBatch = components['schemas']['InpatientOrderSheetPrintBatch']
export type OrderSheetPaperResult = 'DISPATCHING' | 'SUBMITTED' | 'PRINTED' | 'NOT_PRINTED' | 'PARTIAL' | 'UNCERTAIN'

export type WardPrintSelection = {
  type: 'EXECUTION' | 'ORAL_PREPARATION'
  date: string
  shift: 'DAY' | 'EVENING' | 'NIGHT'
  category: 'ORAL' | 'INJECTION' | 'INFUSION' | 'TREATMENT' | 'NURSING'
}
export type InfusionPrintType = 'LABEL' | 'CARD'
export type IdentityPrintType = 'WRISTBAND' | 'BEDSIDE_CARD'
export type NursingPrintTemplate = { templateVersionId: string; templateName: string; mediaName?: string }
export type NursingPrintConfirmation = { token: string; templateVersionId: string; commandCode: string }

export function createInpatientApi(client: ApiClient) {
  return {
    previewIdentityPrint: (episodeId: string, type: IdentityPrintType) =>
      client.request<components['schemas']['IdentificationPrintPreview']>(`/api/inpatient/nursing-print/episodes/${episodeId}/preview?type=${type}`),
    generateIdentityPrint: (episodeId: string, type: IdentityPrintType, value: NursingPrintConfirmation) =>
      client.request<PrintReceipt>(`/api/inpatient/nursing-print/episodes/${episodeId}?type=${type}`, {
        method: 'POST', body: JSON.stringify(value),
      }),
    previewWardPrint: (wardId: string, selection: WardPrintSelection) =>
      client.request<components['schemas']['WardDocumentPreview']>(`/api/inpatient/nursing-print/wards/${wardId}/preview?${new URLSearchParams(selection)}`),
    generateWardPrint: (wardId: string, selection: WardPrintSelection, value: NursingPrintConfirmation) =>
      client.request<PrintReceipt>(`/api/inpatient/nursing-print/wards/${wardId}?${new URLSearchParams(selection)}`, {
        method: 'POST', body: JSON.stringify(value),
      }),
    previewInfusionPrint: (occurrenceId: string, type: InfusionPrintType) =>
      client.request<components['schemas']['InfusionDocumentPreview']>(`/api/inpatient/nursing-print/infusions/${occurrenceId}/preview?type=${type}`),
    generateInfusionPrint: (occurrenceId: string, type: InfusionPrintType, value: NursingPrintConfirmation) =>
      client.request<PrintReceipt>(`/api/inpatient/nursing-print/infusions/${occurrenceId}?type=${type}`, {
        method: 'POST', body: JSON.stringify(value),
      }),
    nursingPrintRecords: (scope: 'wards' | 'episodes' | 'infusions', sourceId: string) =>
      client.request<PrintRecord[]>(`/api/inpatient/nursing-print/${scope}/${sourceId}/records`),
    orderSheet: (episodeId: string, type: InpatientOrderSheetType) =>
      client.request<InpatientOrderSheet>(`/api/inpatient/episodes/${episodeId}/order-sheet?type=${type}`),
    verifyOrderStop: (orderId: string, expectedRevision: number, commandCode: string) =>
      client.request<void>(`/api/inpatient/orders/${orderId}/verify-stop`, {
        method: 'POST', body: JSON.stringify({ expectedRevision, commandCode }),
      }),
    orderSheetPrints: (episodeId: string, type: InpatientOrderSheetType) =>
      client.request<OrderSheetPrintStatus>(`/api/inpatient/episodes/${episodeId}/order-sheet/prints?type=${type}`),
    generateOrderSheetPrint: (episodeId: string, type: InpatientOrderSheetType, commandCode: string, reprintPage?: number) =>
      client.request<components['schemas']['InpatientOrderSheetPrintGeneration']>(`/api/inpatient/episodes/${episodeId}/order-sheet/prints?type=${type}`, {
        method: 'POST', body: JSON.stringify({ commandCode, reprintPage }),
      }),
    recordOrderSheetResult: (episodeId: string, type: InpatientOrderSheetType, batchId: string, result: OrderSheetPaperResult, note?: string) =>
      client.request<OrderSheetPrintBatch>(`/api/inpatient/episodes/${episodeId}/order-sheet/prints/${batchId}/result?type=${type}`, {
        method: 'POST', body: JSON.stringify({ result, note }),
      }),
    bootstrap: (status: 'ACTIVE' | 'ALL' = 'ACTIVE', keyword?: string) => {
      const query = new URLSearchParams({ status })
      if (keyword?.trim()) query.set('keyword', keyword.trim())
      return client.request<InpatientBootstrap>(`/api/inpatient/bootstrap?${query}`)
    },
    admissionOptions: () => client.request<InpatientAdmissionOptions>('/api/inpatient/admission-options'),
    locationHistory: (episodeId: string) =>
      client.request<InpatientLocationHistoryItem[]>(`/api/inpatient/episodes/${episodeId}/location-history`),
    wardBeds: {
      directory: () => client.request<WardBedDirectory>('/api/inpatient/ward-beds'),
      options: () => client.request<WardBedMaintenanceOptions>('/api/inpatient/ward-beds/options'),
      chargeItems: (query?: string) => {
        const params = new URLSearchParams()
        if (query?.trim()) params.set('query', query.trim())
        const suffix = params.toString()
        return client.request<BedChargeItemOption[]>(
          suffix ? `/api/inpatient/ward-beds/charge-items?${suffix}` : '/api/inpatient/ward-beds/charge-items',
        )
      },
      createWard: (input: {
        code: string
        name: string
        nursingDepartmentId: string
        clinicalDepartmentIds: string[]
        sortOrder?: number
        status?: 'ACTIVE' | 'INACTIVE'
        validFrom?: string
        validTo?: string
      }) => client.request<WardArchive>('/api/inpatient/ward-beds/wards', {
        method: 'POST', body: JSON.stringify(input),
      }),
      updateWard: (wardId: string, input: {
        expectedRevision: number
        code: string
        name: string
        nursingDepartmentId: string
        clinicalDepartmentIds: string[]
        sortOrder?: number
        status?: 'ACTIVE' | 'INACTIVE'
        validFrom?: string
        validTo?: string
      }) => client.request<WardArchive>(`/api/inpatient/ward-beds/wards/${wardId}`, {
        method: 'PUT', body: JSON.stringify(input),
      }),
      saveWardDepartments: (wardId: string, input: {
        expectedRevision: number
        clinicalDepartmentIds: string[]
      }) => client.request<WardArchive>(`/api/inpatient/ward-beds/wards/${wardId}/departments`, {
        method: 'PUT', body: JSON.stringify(input),
      }),
      changeWardStatus: (wardId: string, input: { expectedRevision: number; status: 'ACTIVE' | 'INACTIVE' }) =>
        client.request<WardArchive>(`/api/inpatient/ward-beds/wards/${wardId}/status`, {
          method: 'POST', body: JSON.stringify(input),
        }),
      createRoom: (input: {
        wardId: string
        roomNo: string
        roomType: RoomArchive['roomType']
        genderRestriction: RoomArchive['genderRestriction']
        sortOrder?: number
        status?: 'ACTIVE' | 'INACTIVE'
        validFrom?: string
        validTo?: string
      }) => client.request<RoomArchive>('/api/inpatient/ward-beds/rooms', {
        method: 'POST', body: JSON.stringify(input),
      }),
      updateRoom: (roomId: string, input: {
        expectedLocationRevision: number
        expectedProfileRevision: number
        wardId?: string
        roomNo: string
        roomType: RoomArchive['roomType']
        genderRestriction: RoomArchive['genderRestriction']
        sortOrder?: number
        status?: 'ACTIVE' | 'INACTIVE'
        validFrom?: string
        validTo?: string
      }) => client.request<RoomArchive>(`/api/inpatient/ward-beds/rooms/${roomId}`, {
        method: 'PUT', body: JSON.stringify(input),
      }),
      changeRoomStatus: (roomId: string, input: {
        expectedLocationRevision: number
        expectedProfileRevision: number
        status: 'ACTIVE' | 'INACTIVE'
      }) => client.request<RoomArchive>(`/api/inpatient/ward-beds/rooms/${roomId}/status`, {
        method: 'POST', body: JSON.stringify(input),
      }),
      createBed: (input: {
        roomId: string
        bedNo: string
        bedType: BedArchive['bedType']
        genderRestriction: BedArchive['genderRestriction']
        chargeCatalogItemId: string
        responsibleNurseId?: string
        nursingGroupCode?: string
        sortOrder?: number
        status?: 'ACTIVE' | 'INACTIVE'
        validFrom?: string
        validTo?: string
      }) => client.request<BedArchive>('/api/inpatient/ward-beds/beds', {
        method: 'POST', body: JSON.stringify(input),
      }),
      updateBed: (bedId: string, input: {
        expectedLocationRevision: number
        expectedProfileRevision: number
        roomId?: string
        bedNo: string
        bedType: BedArchive['bedType']
        genderRestriction: BedArchive['genderRestriction']
        chargeCatalogItemId: string
        responsibleNurseId?: string
        nursingGroupCode?: string
        sortOrder?: number
        status?: 'ACTIVE' | 'INACTIVE'
        validFrom?: string
        validTo?: string
      }) => client.request<BedArchive>(`/api/inpatient/ward-beds/beds/${bedId}`, {
        method: 'PUT', body: JSON.stringify(input),
      }),
      changeBedStatus: (bedId: string, input: {
        expectedLocationRevision: number
        expectedProfileRevision: number
        status: 'ACTIVE' | 'INACTIVE'
      }) => client.request<BedArchive>(`/api/inpatient/ward-beds/beds/${bedId}/status`, {
        method: 'POST', body: JSON.stringify(input),
      }),
      batchCreateBeds: (input: {
        roomId: string
        prefix?: string
        startNo: number
        endNo: number
        padWidth?: number
        bedType: BedArchive['bedType']
        genderRestriction: BedArchive['genderRestriction']
        chargeCatalogItemId: string
        responsibleNurseId?: string
        nursingGroupCode?: string
        validFrom?: string
        validTo?: string
      }) => client.request<BatchCreateBedsResult>('/api/inpatient/ward-beds/beds/batch', {
        method: 'POST', body: JSON.stringify(input),
      }),
    },
    wardBoard: (from: string, to: string) => {
      const query = new URLSearchParams({ from, to })
      return client.request<InpatientWardBoard>(`/api/inpatient/ward-board?${query}`)
    },
    stationSummaries: (status: 'ACTIVE' | 'ALL' = 'ACTIVE') => {
      const query = new URLSearchParams({ status })
      return client.request<InpatientStationSummaryList>(`/api/inpatient/station-summaries?${query}`)
    },
    admit: (input: InpatientAdmissionInput) => client.request<InpatientEpisode>('/api/inpatient/admissions', {
      method: 'POST', body: JSON.stringify(input),
    }),
    transfer: (episodeId: string, input: {
      expectedRevision: number
      targetBedId: string
      reason: string
      commandCode: string
    }) => client.request<InpatientEpisode>(`/api/inpatient/episodes/${episodeId}/transfer`, {
      method: 'POST', body: JSON.stringify(input),
    }),
    assignBed: (episodeId: string, input: {
      expectedRevision: number
      targetBedId: string
      commandCode: string
    }) => client.request<InpatientEpisode>(`/api/inpatient/episodes/${episodeId}/assign-bed`, {
      method: 'POST', body: JSON.stringify(input),
    }),
    retryInsuranceRegistration: (episodeId: string) => client.request<InpatientEpisode>(
      `/api/inpatient/episodes/${episodeId}/insurance-registration`, { method: 'POST' },
    ),
    discharge: (episodeId: string, input: {
      expectedRevision: number
      dispositionCode: 'HOME' | 'TRANSFER' | 'DEATH' | 'OTHER'
      note?: string
      commandCode: string
    }) => client.request<InpatientEpisode>(`/api/inpatient/episodes/${episodeId}/discharge`, {
      method: 'POST', body: JSON.stringify(input),
    }),
    dischargeReadiness: (episodeId: string, dispositionCode?: 'HOME' | 'TRANSFER' | 'DEATH' | 'OTHER') =>
      client.request<InpatientDischargeReadiness>(
        dispositionCode
          ? `/api/inpatient/episodes/${episodeId}/discharge-readiness?dispositionCode=${encodeURIComponent(dispositionCode)}`
          : `/api/inpatient/episodes/${episodeId}/discharge-readiness`,
      ),
    dischargeDiagnoses: (episodeId: string) => client.request<{
      episodeId: string
      encounterId: string
      diagnoses: InpatientDischargeDiagnosis[]
    }>(`/api/inpatient/episodes/${episodeId}/discharge-diagnoses`),
    saveDischargeDiagnoses: (episodeId: string, input: {
      expectedEpisodeRevision: number
      diagnoses: Array<Pick<InpatientDischargeDiagnosis,
        'code' | 'display' | 'diagnosisType' | 'conceptId' | 'diagnosisDomain'
        | 'clinicalNote' | 'admissionCondition' | 'treatmentOutcome'>>
      commandCode: string
    }) => client.request<{ episodeId: string; encounterId: string; diagnoses: InpatientDischargeDiagnosis[] }>(
      `/api/inpatient/episodes/${episodeId}/discharge-diagnoses`, {
        method: 'PUT', body: JSON.stringify(input),
      },
    ),
    billing: (episodeId: string, currencyCode = 'CNY') => client.request<InpatientBillingAccount>(
      `/api/inpatient/episodes/${episodeId}/billing?${new URLSearchParams({ currencyCode })}`,
    ),
    registerDeposit: (episodeId: string, input: {
      paymentNo: string
      amount: number
      currencyCode: string
      paymentMethodCode: string
      externalTransactionNo?: string
      description?: string
    }) => client.request<InpatientDeposit>(`/api/inpatient/episodes/${episodeId}/billing/deposits`, {
      method: 'POST', body: JSON.stringify(input),
    }),
    admissionDiagnoses: (episodeId: string) => client.request<{
      episodeId: string
      encounterId: string
      diagnoses: InpatientAdmissionDiagnosis[]
    }>(`/api/inpatient/episodes/${episodeId}/admission-diagnoses`),
    saveAdmissionDiagnoses: (episodeId: string, input: {
      expectedEpisodeRevision: number
      diagnoses: Array<Pick<InpatientAdmissionDiagnosis,
        'code' | 'display' | 'diagnosisType' | 'verificationStatus' | 'conceptId' | 'diagnosisDomain'
        | 'clinicalNote' | 'admissionCondition' | 'treatmentOutcome'>>
      commandCode: string
    }) => client.request<{ episodeId: string; encounterId: string; diagnoses: InpatientAdmissionDiagnosis[] }>(
      `/api/inpatient/episodes/${episodeId}/admission-diagnoses`, {
        method: 'PUT', body: JSON.stringify(input),
      },
    ),
    revisedDiagnoses: (episodeId: string) => client.request<{
      episodeId: string
      encounterId: string
      diagnoses: InpatientAdmissionDiagnosis[]
    }>(`/api/inpatient/episodes/${episodeId}/revised-diagnoses`),
    saveRevisedDiagnoses: (episodeId: string, input: {
      expectedEpisodeRevision: number
      diagnoses: Array<Pick<InpatientAdmissionDiagnosis,
        'code' | 'display' | 'diagnosisType' | 'verificationStatus' | 'conceptId' | 'diagnosisDomain'
        | 'clinicalNote' | 'admissionCondition' | 'treatmentOutcome'>>
      commandCode: string
    }) => client.request<{ episodeId: string; encounterId: string; diagnoses: InpatientAdmissionDiagnosis[] }>(
      `/api/inpatient/episodes/${episodeId}/revised-diagnoses`, {
        method: 'PUT', body: JSON.stringify(input),
      },
    ),
    postBedDays: (episodeId: string, input: {
      throughDate: string
      currencyCode: string
      commandCode: string
    }) => client.request<InpatientBedDayPosting>(`/api/inpatient/episodes/${episodeId}/billing/bed-days/post`, {
      method: 'POST', body: JSON.stringify(input),
    }),
    dailyStatement: (episodeId: string, businessDate: string, currencyCode = 'CNY') => {
      const query = new URLSearchParams({ businessDate, currencyCode })
      return client.request<InpatientDailyStatement>(
        `/api/inpatient/episodes/${episodeId}/billing/daily-statement?${query}`,
      )
    },
    finalSettlement: (episodeId: string, input: {
      invoiceNo: string
      currencyCode: string
      terminalCode?: string
      commandCode: string
    }) => client.request<InpatientFinalSettlement>(
      `/api/inpatient/episodes/${episodeId}/billing/final-settlement`, {
        method: 'POST', body: JSON.stringify(input),
      },
    ),
    collectFinalPayment: (episodeId: string, input: {
      expectedRevision: number
      commandCode: string
      paymentMethodCode: string
      amount: number
      currencyCode: string
      externalTransactionNo?: string
      description?: string
    }) => client.request<InpatientFinancialAction>(
      `/api/inpatient/episodes/${episodeId}/billing/final-settlement/payments`, {
        method: 'POST', body: JSON.stringify(input),
      },
    ),
    refundSurplus: (episodeId: string, input: {
      expectedRevision: number
      commandCode: string
      amount: number
      currencyCode: string
      externalTransactionNo?: string
      reason: string
    }) => client.request<InpatientFinancialAction>(
      `/api/inpatient/episodes/${episodeId}/billing/final-settlement/refunds`, {
        method: 'POST', body: JSON.stringify(input),
      },
    ),
    changeBedStatus: (bedId: string, input: {
      expectedRevision: number
      status: Exclude<InpatientBedStatus, 'OCCUPIED'>
      reason?: string
      commandCode: string
    }) => client.request<InpatientBed>(`/api/inpatient/beds/${bedId}/status`, {
      method: 'POST', body: JSON.stringify(input),
    }),
    temperatureChart: (episodeId: string, weekStart: string) => {
      const query = new URLSearchParams({ weekStart })
      return client.request<InpatientTemperatureChart>(
        `/api/inpatient/episodes/${episodeId}/temperature-chart?${query}`,
      )
    },
    recordVitalObservation: (episodeId: string, input: InpatientVitalObservationInput) =>
      client.request<InpatientVitalObservation>(`/api/inpatient/episodes/${episodeId}/vital-observations`, {
        method: 'POST', body: JSON.stringify(input),
      }),
    recordChartEvent: (episodeId: string, input: InpatientChartEventInput) =>
      client.request<InpatientChartEvent>(`/api/inpatient/episodes/${episodeId}/chart-events`, {
        method: 'POST', body: JSON.stringify(input),
      }),
    nursingRecords: (episodeId: string, from: string, to: string) => {
      const query = new URLSearchParams({ from, to })
      return client.request<InpatientNursingRecord[]>(
        `/api/inpatient/episodes/${episodeId}/nursing-records?${query}`,
      )
    },
    appendNursingRecord: (episodeId: string, input: {
      occurredAt: string
      recordType: InpatientNursingRecordType
      content: InpatientNursingContent
      observationSummary?: Partial<InpatientNursingObservationSummary>
      assessment?: InpatientNursingAssessment
      commandCode: string
    }) => client.request<InpatientNursingRecord>(`/api/inpatient/episodes/${episodeId}/nursing-records`, {
      method: 'POST', body: JSON.stringify(input),
    }),
    shiftHandoffs: (from: string, to: string, status?: InpatientShiftHandoff['status']) => {
      const query = new URLSearchParams({ from, to })
      if (status) query.set('status', status)
      return client.request<InpatientShiftHandoff[]>(`/api/inpatient/shift-handoffs?${query}`)
    },
    createShiftHandoff: (input: {
      from: string
      to: string
      wardSummary: string
      generalItems: string[]
      patients: Array<{
        episodeId: string
        situation: string
        pendingActions: string[]
        riskFlags: string[]
      }>
      commandCode: string
    }) => client.request<InpatientShiftHandoff>('/api/inpatient/shift-handoffs', {
      method: 'POST', body: JSON.stringify(input),
    }),
    submitShiftHandoff: (handoffId: string, commandCode: string) =>
      client.request<InpatientShiftHandoff>(`/api/inpatient/shift-handoffs/${handoffId}/submit`, {
        method: 'POST', body: JSON.stringify({ commandCode }),
      }),
    acceptShiftHandoff: (handoffId: string, commandCode: string) =>
      client.request<InpatientShiftHandoff>(`/api/inpatient/shift-handoffs/${handoffId}/accept`, {
        method: 'POST', body: JSON.stringify({ commandCode }),
      }),
    doctorOrderWorklist: (episodeId: string, status: InpatientOrderStatus | 'ALL' = 'ALL') => {
      const query = new URLSearchParams({ episodeId, status })
      return client.request<InpatientDoctorOrderWorklist>(`/api/inpatient/orders/doctor-worklist?${query}`)
    },
    nurseOrderWorklist: (episodeId: string, status: InpatientOrderTaskStatus | 'ALL' = 'ALL', from?: string, to?: string) => {
      const query = new URLSearchParams({ episodeId, status })
      if (from) query.set('from', from)
      if (to) query.set('to', to)
      return client.request<InpatientNurseOrderWorklist>(`/api/inpatient/order-tasks/nurse-worklist?${query}`)
    },
    createOrderDraft: (input: InpatientOrderDraftInput) => client.request<InpatientOrder>('/api/inpatient/orders', {
      method: 'POST', body: JSON.stringify(input),
    }),
    signOrder: (orderId: string, expectedRevision: number, commandCode: string,
      allergyReviewConfirmed?: boolean, allergyOverrideReason?: string) =>
      client.request<InpatientOrder>(`/api/inpatient/orders/${orderId}/sign`, {
        method: 'POST', body: JSON.stringify({ expectedRevision, allergyReviewConfirmed,
          allergyOverrideReason, commandCode }),
      }),
    withdrawOrder: (orderId: string, expectedRevision: number, commandCode: string) =>
      client.request<InpatientOrder>(`/api/inpatient/orders/${orderId}/withdraw`, {
        method: 'POST', body: JSON.stringify({ expectedRevision, commandCode }),
      }),
    deleteOrderDraft: (orderId: string, expectedRevision: number) =>
      client.request<void>(`/api/inpatient/orders/${orderId}?expectedRevision=${expectedRevision}`, {
        method: 'DELETE',
      }),
    verifyOrder: (orderId: string, expectedRevision: number, commandCode: string) =>
      client.request<InpatientOrder>(`/api/inpatient/orders/${orderId}/verify`, {
        method: 'POST', body: JSON.stringify({ expectedRevision, commandCode }),
      }),
    planOrder: (orderId: string, expectedRevision: number, plannedTimes: string[], commandCode: string) =>
      client.request<InpatientOrder>(`/api/inpatient/orders/${orderId}/plans`, {
        method: 'POST', body: JSON.stringify({ expectedRevision, plannedTimes, commandCode }),
      }),
    stopOrder: (orderId: string, expectedRevision: number, reason: string, commandCode: string, stoppedAt?: string) =>
      client.request<InpatientOrder>(`/api/inpatient/orders/${orderId}/stop`, {
        method: 'POST', body: JSON.stringify({ expectedRevision, reason, commandCode, stoppedAt }),
      }),
    executeOrderTask: (taskId: string, expectedRevision: number, outcomeCode: string | undefined,
      note: string | undefined, commandCode: string) => client.request<InpatientOrderTask>(
        `/api/inpatient/order-tasks/${taskId}/execute`, {
          method: 'POST', body: JSON.stringify({ expectedRevision, outcomeCode, note, commandCode }),
        }),
    /** 批量执行医嘱任务：一次请求处理多项，服务端逐任务独立事务并返回逐项失败原因。 */
    executeOrderTasksBatch: (items: { taskId: string; expectedRevision: number }[], outcomeCode: string | undefined,
      note: string | undefined, batchCommandCode: string) => client.request<{
        succeededTaskIds: string[]
        failures: { taskId: string; code: string; message: string }[]
      }>('/api/inpatient/order-tasks/execute-batch', {
        method: 'POST', body: JSON.stringify({ items, outcomeCode, note, batchCommandCode }),
      }),
    skipOrderTask: (taskId: string, expectedRevision: number, outcomeCode: string,
      note: string | undefined, commandCode: string) => client.request<InpatientOrderTask>(
        `/api/inpatient/order-tasks/${taskId}/skip`, {
          method: 'POST', body: JSON.stringify({ expectedRevision, outcomeCode, note, commandCode }),
        }),
    appointmentOptions: () => client.request<InpatientAppointmentOptions>('/api/inpatient/appointments/options'),
    appointments: (params?: {
      status?: InpatientAppointmentStatus | 'ALL'
      residentId?: string
      sourceEncounterId?: string
      keyword?: string
    }) => {
      const query = new URLSearchParams()
      if (params?.status) query.set('status', params.status)
      if (params?.residentId) query.set('residentId', params.residentId)
      if (params?.sourceEncounterId) query.set('sourceEncounterId', params.sourceEncounterId)
      if (params?.keyword?.trim()) query.set('keyword', params.keyword.trim())
      const suffix = query.toString()
      return client.request<InpatientAppointment[]>(
        suffix ? `/api/inpatient/appointments?${suffix}` : '/api/inpatient/appointments',
      )
    },
    appointment: (appointmentId: string) => client.request<InpatientAppointment>(
      `/api/inpatient/appointments/${appointmentId}`,
    ),
    createAppointment: (input: CreateInpatientAppointmentInput) => client.request<InpatientAppointment>(
      '/api/inpatient/appointments', { method: 'POST', body: JSON.stringify(input) },
    ),
    cancelAppointment: (appointmentId: string, reason: string) => client.request<InpatientAppointment>(
      `/api/inpatient/appointments/${appointmentId}/cancel`, {
        method: 'POST', body: JSON.stringify({ reason }),
      },
    ),
  }
}
