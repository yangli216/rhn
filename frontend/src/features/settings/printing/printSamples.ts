import type { PrintDocumentDefinition, PrintMediaProfile, PrintTemplateDraft } from '../../../shared/api/printingApi'
import type { FieldOption, LayoutConfig, LayoutRecord } from './layoutModel'

export const DRAG_MIME = 'application/x-rhn-print-item'

export type StudioDragPayload =
  | { kind: 'field'; field: FieldOption }
  | { kind: 'component'; componentType: string }

export function encodeDragPayload(payload: StudioDragPayload): string {
  return JSON.stringify(payload)
}

export function decodeDragPayload(raw: string): StudioDragPayload | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as StudioDragPayload
    if (parsed && (parsed.kind === 'field' || parsed.kind === 'component')) return parsed
  } catch {
    return null
  }
  return null
}

export function draftStatusMeta(status: PrintTemplateDraft['status']): { label: string; tone: 'neutral' | 'warning' | 'success' | 'danger' } {
  switch (status) {
    case 'DRAFT': return { label: '草稿', tone: 'neutral' }
    case 'IN_REVIEW': return { label: '待审核', tone: 'warning' }
    case 'PUBLISHED': return { label: '已发布', tone: 'success' }
    case 'REJECTED': return { label: '已退回', tone: 'danger' }
  }
}

export function categoryLabel(value: string): string {
  switch (value) {
    case 'CLINICAL_DOCUMENT': return '临床文书'
    case 'PRESCRIPTION': return '处方'
    case 'APPLICATION': return '申请单'
    case 'CARD': return '执行卡'
    case 'LABEL': return '标签'
    case 'LIST': return '清单'
    default: return value
  }
}

export function preferredMedia(definition: PrintDocumentDefinition, media: PrintMediaProfile[]) {
  const code = (definition.documentType === 'OUTPATIENT_NOTE' || definition.documentType === 'OUTPATIENT_PRESCRIPTION')
    ? 'A5_LANDSCAPE'
    : definition.layoutMode === 'FLOW' ? 'A4_PORTRAIT'
    : definition.documentType === 'INFUSION_LABEL' ? 'LABEL_70X50' : 'THERMAL_80_CONTINUOUS'
  return media.find((item) => item.mediaCode === code) ?? media[0]
}

export const FALLBACK_SAMPLE_DATA: Record<string, unknown> = {
  title: '门诊病历', organizationName: '仁和医院', patientName: '张晓宁', gender: '女', ageText: '46岁', bedNo: '12床',
  resident: { fullName: '张晓宁', gender: '女', birthDate: '1980-03-12', healthRecordNo: 'HR20260912001', phone: '13800000000' },
  healthRecordNo: 'HR20260912001', outpatientNo: 'MZ20260912001', encounterNo: 'JZ20260912001', departmentName: '全科门诊',
  doctorName: '陈医生', printedAtText: '2026-09-12 10:30', medicationName: '阿莫西林胶囊', specification: '0.25g×24粒',
  doseText: '0.5g', routeName: '口服', frequencyName: '每日三次', scheduledAtText: '08:00',
  instruction: '饭后服用', barcode: 'RX20260912001', infusionGroupText: '0.9%氯化钠 250ml + 注射用头孢曲松钠 2g',
  rateText: '40滴/分', safetyFlagsText: '皮试阴性', startedAtText: '2026-09-12 08:30', siteText: '左前臂',
  patrolRows: [{ timeText: '09:00', rateText: '40滴/分', observation: '无不适，穿刺处正常', operatorName: '王护士' }],
  endedAtText: '10:45', operatorName: '王护士', checkerName: '李护士', prescriptionNo: 'CF20260912001',
  requestNo: 'SQ20260912001', itemName: '血常规', quantityText: '1 项', specimenType: '静脉血', examinationType: '超声',
  serviceTypeText: '治疗', clinicalDescription: '发热伴咽痛三天', reason: '明确感染情况', businessDate: '2026-09-12',
  authoredBy: '陈医生', authoredAt: '2026-09-12 10:12', signedBy: '陈医生', signedAt: '2026-09-12 10:20',
  content: { chiefComplaint: '发热、咽痛三天', presentIllness: '三天前无明显诱因出现发热。', pastHistory: '否认重大疾病史。', allergyHistory: '青霉素过敏', physicalExam: 'T 38.2℃，咽部充血。', diagnosis: '急性上呼吸道感染', treatmentPlan: '对症治疗，复诊随访。' },
  diagnosis: '急性上呼吸道感染',
  medications: [{ medicationName: '阿莫西林胶囊', specification: '0.25g×24粒', quantity: '2', quantityUnit: '盒', doseValue: '0.5', doseUnit: 'g', routeCode: 'PO', frequencyCode: 'TID', instruction: '饭后服用' }],
  ticketNo: 'A001', registrationNo: 'GH20260912001', residentName: '张晓宁', locationName: '全科门诊1诊室',
  practitionerName: '陈医生', serviceName: '普通门诊', sdDayPartText: '当日出诊', payableAmount: '10.00',
  paymentMethodName: '自费/医保', registeredAtText: '2026-09-12 10:30', validUntilText: '当日当班有效',
}

export const FALLBACK_HERBAL_DATA: Record<string, unknown> = {
  ...FALLBACK_SAMPLE_DATA,
  title: '中药饮片处方笺', categoryCode: 'HERBAL', durationValue: 7, durationUnit: '剂',
  frequencyName: '每日一次', instruction: '水煎服，每日一剂，分早晚两次温服',
  note: '门诊草药专方：疏风宣肺，清热解表',
  diagnoses: [{ code: 'BNP010', display: '风热犯肺证', type: 'PRIMARY' }], diagnosis: '感冒（风热犯肺证）',
  medications: [
    { medicationName: '金银花', specification: '饮片', quantity: '10', quantityUnit: 'g', instruction: '后下' },
    { medicationName: '连翘', specification: '饮片', quantity: '10', quantityUnit: 'g', instruction: '' },
    { medicationName: '薄荷', specification: '饮片', quantity: '6', quantityUnit: 'g', instruction: '后下' },
  ],
}

export const FALLBACK_PATIENT_FIELDS: FieldOption[] = [
  { key: 'patientName', label: '患者姓名', group: '患者信息', sample: '张晓宁' },
  { key: 'gender', label: '性别', group: '患者信息', sample: '女', widthMm: 22 },
  { key: 'ageText', label: '年龄', group: '患者信息', sample: '46岁', widthMm: 22 },
  { key: 'bedNo', label: '床号', group: '患者信息', sample: '12床', widthMm: 24 },
  { key: 'healthRecordNo', label: '健康档案号', group: '患者信息', sample: 'HR20260912001' },
  { key: 'encounterNo', label: '就诊号', group: '患者信息', sample: 'JZ20260912001' },
  { key: 'departmentName', label: '科室', group: '患者信息', sample: '全科门诊' },
]

export function fallbackFieldsForDocument(documentType: string): FieldOption[] {
  if (documentType === 'ORAL_MEDICATION_CARD') {
    return [
      ...FALLBACK_PATIENT_FIELDS,
      { key: 'medicationName', label: '药品名称', group: '业务内容', sample: '阿莫西林胶囊' },
      { key: 'doseText', label: '单次剂量', group: '业务内容', sample: '0.5g' },
      { key: 'routeName', label: '给药途径', group: '业务内容', sample: '口服' },
      { key: 'barcode', label: '执行条码', group: '执行与追溯', sample: 'RX20260912001', type: 'barcode', widthMm: 28, heightMm: 12 },
    ]
  }
  if (documentType === 'INFUSION_LABEL') {
    return [
      ...FALLBACK_PATIENT_FIELDS,
      { key: 'infusionGroupText', label: '输液组内容', group: '业务内容', sample: '0.9%氯化钠 + 头孢曲松钠', heightMm: 12 },
      { key: 'safetyFlagsText', label: '安全提示', group: '执行与追溯', sample: '皮试阴性' },
      { key: 'barcode', label: '执行条码', group: '执行与追溯', sample: 'RX20260912001', type: 'barcode', widthMm: 28, heightMm: 12 },
    ]
  }
  if (documentType === 'OUTPATIENT_REGISTRATION_TICKET') {
    return [
      { key: 'organizationName', label: '机构名称', group: '机构信息', sample: '青禾镇中心卫生院' },
      { key: 'ticketNo', label: '候诊排队序号', group: '排队信息', sample: 'A001' },
      { key: 'registrationNo', label: '挂号单号', group: '就诊信息', sample: 'GH20260912001' },
      { key: 'residentName', label: '患者姓名', group: '患者信息', sample: '张晓宁' },
      { key: 'departmentName', label: '就诊科室', group: '就诊信息', sample: '全科医疗科' },
      { key: 'barcode', label: '挂号条码', group: '执行与追溯', sample: 'GH20260912001', type: 'barcode', widthMm: 50, heightMm: 13 },
    ]
  }
  return FALLBACK_PATIENT_FIELDS
}

const TOKEN_SCAN_RE = /\{\{([A-Za-z0-9_.-]+)(?:\|[A-Z0-9_]+)?}}/g

function addTokensFromString(text: unknown, set: Set<string>) {
  if (typeof text !== 'string' || !text) return
  TOKEN_SCAN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_SCAN_RE.exec(text)) !== null) {
    if (match[1]) set.add(match[1])
  }
}

export function collectUsedFieldPaths(config: LayoutConfig): Set<string> {
  const used = new Set<string>()
  const header = (config.header as LayoutRecord | undefined) ?? {}
  if (typeof header.organizationPath === 'string' && header.organizationPath) used.add(header.organizationPath)
  if (typeof header.titlePath === 'string' && header.titlePath) used.add(header.titlePath)
  addTokensFromString(header.title, used)
  addTokensFromString(header.subtitle, used)
  addTokensFromString(header.continuationHeaderTemplate, used)

  const footer = typeof config.footer === 'object' && config.footer != null ? (config.footer as LayoutRecord) : {}
  addTokensFromString(footer.leftTemplate, used)
  addTokensFromString(footer.rightTemplate, used)

  for (const el of config.elements ?? []) {
    if (typeof el.path === 'string' && el.path) used.add(el.path)
    addTokensFromString(el.template, used)
    if (Array.isArray(el.columns)) {
      for (const col of el.columns as LayoutRecord[]) {
        addTokensFromString(col.template, used)
      }
    }
  }

  for (const blk of config.blocks ?? []) {
    if (typeof blk.path === 'string' && blk.path) used.add(blk.path)
    addTokensFromString(blk.template, used)
    if (Array.isArray(blk.fields)) {
      for (const f of blk.fields as LayoutRecord[]) {
        if (typeof f.path === 'string' && f.path) used.add(f.path)
        addTokensFromString(f.template, used)
      }
    }
    if (Array.isArray(blk.lines)) {
      for (const ln of blk.lines as LayoutRecord[]) {
        addTokensFromString(ln.template, used)
      }
    }
    if (Array.isArray(blk.items)) {
      for (const sig of blk.items as LayoutRecord[]) {
        if (typeof sig.path === 'string' && sig.path) used.add(sig.path)
      }
    }
    if (Array.isArray(blk.columns)) {
      for (const col of blk.columns as LayoutRecord[]) {
        addTokensFromString(col.template, used)
      }
    }
  }

  return used
}
