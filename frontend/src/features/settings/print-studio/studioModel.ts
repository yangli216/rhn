import { buildDefaultLayout, paperFromMedia } from '../printing/layoutModel'
import { fallbackFieldsForDocument } from '../printing/printSamples'
import type {
  PrintDataContract,
  PrintDocumentDefinition,
  PrintFieldDataType,
  PrintFieldDefinition,
  PrintLayoutMode,
  PrintLayoutSchema,
  PrintMediaProfile,
  RhnApi,
} from '../../../shared/api'

export type JsonRecord = Record<string, unknown>

export type PrintPreviewContentMode = 'SAMPLE' | 'FIELD'

export interface DocConfig {
  schemaVersion?: string
  paper?: JsonRecord
  header?: JsonRecord
  blocks?: JsonRecord[]
  elements?: JsonRecord[]
  footer?: JsonRecord
  watermark?: JsonRecord
  [key: string]: unknown
}

export interface StudioField {
  path: string
  label: string
  group: string
  dataType: PrintFieldDataType
  required: boolean
  itemFields: Array<{ path: string; label: string }>
}

export interface PaperMetrics {
  widthMm: number
  heightMm: number
  continuous: boolean
  marginTopMm: number
  marginRightMm: number
  marginBottomMm: number
  marginLeftMm: number
  orientation: 'PORTRAIT' | 'LANDSCAPE'
  mediaName: string
}

export type StudioSelection =
  | { kind: 'page' }
  | { kind: 'header' }
  | { kind: 'footer' }
  | { kind: 'block'; index: number; colIndex?: number; fieldIndex?: number }
  | { kind: 'nodes'; indices: number[] }

export type StudioDragPayload =
  | { kind: 'field'; field: StudioField }
  | { kind: 'widget'; widgetType: string }

export type AlignDirection = 'LEFT' | 'CENTER_X' | 'RIGHT' | 'TOP' | 'CENTER_Y' | 'BOTTOM'
export type DistributeAxis = 'H' | 'V'
export type SizeMatchMode = 'WIDTH' | 'HEIGHT' | 'FULL_WIDTH'
export type DocumentCategory = 'OUTPATIENT' | 'LAB_EXAM' | 'PHARMACY' | 'LABEL_TICKET'

export interface SnapGuide {
  axis: 'x' | 'y'
  posMm: number
}

export const STUDIO_DRAG_MIME = 'application/x-rhn-print-studio'

let activeStudioDrag: StudioDragPayload | null = null

export function setActiveStudioDrag(payload: StudioDragPayload | null): void {
  activeStudioDrag = payload
}

export function getActiveStudioDrag(): StudioDragPayload | null {
  return activeStudioDrag
}

export function clearActiveStudioDrag(): void {
  activeStudioDrag = null
}

export function encodeStudioDrag(payload: StudioDragPayload): string {
  return JSON.stringify(payload)
}

export function decodeStudioDrag(raw: string): StudioDragPayload | null {
  try {
    const parsed = JSON.parse(raw) as StudioDragPayload
    if (parsed && (parsed.kind === 'field' || parsed.kind === 'widget')) return parsed
    return null
  } catch {
    return null
  }
}

export function readStudioDragFromEvent(dataTransfer?: DataTransfer | null): StudioDragPayload | null {
  if (dataTransfer) {
    const custom = decodeStudioDrag(dataTransfer.getData(STUDIO_DRAG_MIME))
    if (custom) return custom
    const plain = decodeStudioDrag(dataTransfer.getData('text/plain'))
    if (plain) return plain
  }
  return activeStudioDrag
}

export function roundMm(value: number): number {
  return Math.round(value * 10) / 10
}

export function clampMm(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function nextId(prefix: string, items: JsonRecord[]): string {
  let n = items.length + 1
  const existing = new Set(items.map((item) => String(item.id ?? '')))
  while (existing.has(`${prefix}_${n}`)) n += 1
  return `${prefix}_${n}`
}

export function documentCategoryOf(documentType: string): DocumentCategory {
  switch (documentType) {
    case 'OUTPATIENT_PRESCRIPTION':
    case 'OUTPATIENT_NOTE':
      return 'OUTPATIENT'
    case 'EXAMINATION_APPLICATION':
    case 'LABORATORY_APPLICATION':
    case 'EXAMINATION_REPORT':
    case 'LABORATORY_REPORT':
    case 'TREATMENT_APPLICATION':
      return 'LAB_EXAM'
    case 'INFUSION_LABEL':
    case 'INFUSION_PATROL_CARD':
    case 'ORAL_MEDICATION_CARD':
      return 'PHARMACY'
    default:
      return 'LABEL_TICKET'
  }
}

export function categoryLabel(category: DocumentCategory | 'ALL'): string {
  switch (category) {
    case 'ALL':
      return '全部'
    case 'OUTPATIENT':
      return '门诊诊疗'
    case 'LAB_EXAM':
      return '检验检查'
    case 'PHARMACY':
      return '药品输液'
    case 'LABEL_TICKET':
      return '标签凭条'
  }
}

export function draftStatusMeta(status: string): {
  label: string
  tone: 'neutral' | 'warning' | 'success' | 'danger'
} {
  switch (status) {
    case 'IN_REVIEW':
      return { label: '待审核', tone: 'warning' }
    case 'PUBLISHED':
      return { label: '已发布', tone: 'success' }
    case 'REJECTED':
      return { label: '已驳回', tone: 'danger' }
    default:
      return { label: '草稿', tone: 'neutral' }
  }
}

export function blockTypeLabel(type: string): string {
  switch (type) {
    case 'fieldGrid':
      return '信息栅格'
    case 'table':
      return '明细表格'
    case 'section':
      return '文本段落'
    case 'signature':
      return '签字栏'
    case 'qrcode':
      return '二维码'
    case 'divider':
      return '分割线'
    case 'pageBreak':
      return '分页符'
    default:
      return '内容区块'
  }
}

export function canvasNodeTypeLabel(type: string): string {
  switch (type) {
    case 'list':
      return '明细表格'
    case 'text':
      return '文本字段'
    case 'barcode':
      return '一维条码'
    case 'qrcode':
      return '二维码'
    case 'line':
      return '分割线'
    case 'box':
      return '边框矩形'
    default:
      return '画布元素'
  }
}

export function normalizeGridBorderStyle(style: unknown): 'UNDERLINE' | 'DIVIDER' | 'BOX' | 'NONE' {
  const upper = String(style ?? 'UNDERLINE').trim().toUpperCase()
  if (upper === 'GRID' || upper === 'BOX') return 'BOX'
  if (upper === 'DIVIDER' || upper === 'NONE' || upper === 'UNDERLINE') return upper
  return 'UNDERLINE'
}

export function gridBorderLabel(style: string): string {
  switch (normalizeGridBorderStyle(style)) {
    case 'BOX':
      return '方框'
    case 'UNDERLINE':
      return '下划线'
    case 'DIVIDER':
      return '细分隔'
    default:
      return '无边框'
  }
}

export function fieldFormatLabel(format: string): string {
  switch (format) {
    case 'AGE':
      return '年龄 (按出生日期)'
    case 'DATE':
      return '日期 (YYYY-MM-DD)'
    case 'DATETIME':
      return '日期时间 (HH:mm)'
    case 'GENDER':
      return '性别'
    case 'AMOUNT_2':
      return '金额 (两位小数)'
    case 'AMOUNT_CN':
      return '金额 (中文大写)'
    case 'UNIT_CN':
      return '中文单位'
    case 'JOIN_DIAGNOSES':
      return '诊断拼接'
    case 'EMPTY_DASH':
      return '空值显示 —'
    case 'EMPTY_UNRECORDED':
      return '空值显示“未记录”'
    case 'EMPTY_BLANK':
      return '空值留白'
    default:
      return '原样显示'
  }
}

export function tableBorderLabel(style: string): string {
  switch (style) {
    case 'GRID':
      return '全框线'
    case 'NONE':
      return '无边框'
    default:
      return '三线表'
  }
}

export function tableDensityLabel(density: string): string {
  switch (density) {
    case 'COMPACT':
      return '紧凑'
    case 'COMFORTABLE':
      return '宽松'
    default:
      return '标准'
  }
}

export function columnFormatLabel(format: string): string {
  switch (format) {
    case 'AMOUNT_2':
      return '金额 (两位小数)'
    case 'DATE':
      return '日期'
    case 'DATETIME':
      return '日期时间'
    case 'UNIT_CN':
      return '中文单位'
    case 'EMPTY_DASH':
      return '空值显示 —'
    case 'EMPTY_BLANK':
      return '空值留白'
    default:
      return '原样显示'
  }
}

export function upgradeToV2Schema(schema: PrintLayoutSchema, mode: PrintLayoutMode): PrintLayoutSchema {
  if (mode === 'CANVAS') {
    return schema === 'RHN_PRINT_CANVAS_V1' ? 'RHN_PRINT_CANVAS_V2' : schema
  }
  return schema === 'RHN_PRINT_FLOW_V1' ? 'RHN_PRINT_FLOW_V2' : schema
}

const FLOW_ALLOWED_TOP_KEYS = ['paper', 'title', 'subtitle', 'header', 'footer', 'watermark', 'blocks'] as const
const CANVAS_ALLOWED_TOP_KEYS = ['paper', 'watermark', 'elements'] as const

export function serializeDocConfig(config: DocConfig, layoutMode?: PrintLayoutMode): string {
  const inferredMode: PrintLayoutMode = layoutMode
    ?? (Array.isArray(config.elements) && !Array.isArray(config.blocks) ? 'CANVAS' : 'FLOW')
  const allowed = inferredMode === 'CANVAS' ? CANVAS_ALLOWED_TOP_KEYS : FLOW_ALLOWED_TOP_KEYS
  const cleaned: JsonRecord = {}
  for (const key of allowed) {
    const val = config[key]
    if (val !== undefined) cleaned[key] = val
  }
  return JSON.stringify(cleaned, null, 2)
}

export function sanitizeConfigJson(rawJson: string, layoutMode: PrintLayoutMode): string {
  try {
    const parsed = JSON.parse(rawJson || '{}') as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return serializeDocConfig(parsed as DocConfig, layoutMode)
    }
    return rawJson
  } catch {
    return rawJson
  }
}

export function extractPaperMetrics(config: DocConfig, media?: PrintMediaProfile | null): PaperMetrics {
  const paper = config.paper ?? {}
  const widthMm = Math.max(30, Number(paper.widthMm ?? media?.widthMm ?? 210))
  const rawHeight = paper.heightMm ?? media?.heightMm
  const continuous = Boolean(media?.mediaKind === 'CONTINUOUS' || rawHeight == null)
  const marginTopMm = Number(paper.marginTopMm ?? media?.marginTopMm ?? (continuous ? 3 : 8))
  const marginRightMm = Number(paper.marginRightMm ?? media?.marginRightMm ?? (continuous ? 3 : 8))
  const marginBottomMm = Number(paper.marginBottomMm ?? media?.marginBottomMm ?? (continuous ? 4 : 8))
  const marginLeftMm = Number(paper.marginLeftMm ?? media?.marginLeftMm ?? (continuous ? 3 : 8))

  let heightMm = Number(rawHeight ?? 148)
  if (continuous || !Number.isFinite(heightMm) || heightMm <= 0) {
    const elements = Array.isArray(config.elements) ? config.elements : []
    const maxBottom = elements.reduce((acc, el) => {
      const bottom = Number(el.yMm ?? 0) + Number(el.heightMm ?? 6)
      return Math.max(acc, bottom)
    }, 52)
    heightMm = Math.max(65, Math.ceil(maxBottom + marginBottomMm + 4))
  }

  return {
    widthMm,
    heightMm,
    continuous,
    marginTopMm,
    marginRightMm,
    marginBottomMm,
    marginLeftMm,
    orientation: (paper.orientation as 'PORTRAIT' | 'LANDSCAPE') ?? media?.orientation ?? (widthMm > heightMm ? 'LANDSCAPE' : 'PORTRAIT'),
    mediaName: media?.mediaName ?? `${widthMm}×${continuous ? '连续' : heightMm}mm`,
  }
}

export function parseDocConfig(
  rawJson: string,
  layoutMode: PrintLayoutMode,
  media?: PrintMediaProfile | null,
): { config: DocConfig; error: string | null } {
  try {
    const parsed = JSON.parse(rawJson || '{}') as DocConfig
    const hasExplicitPaperHeight = Boolean(parsed.paper && 'heightMm' in parsed.paper)
    const widthMm = Number(parsed.paper?.widthMm ?? media?.widthMm ?? (layoutMode === 'CANVAS' ? 80 : 210))
    const heightMm = hasExplicitPaperHeight
      ? (parsed.paper?.heightMm as number | null)
      : (media ? media.heightMm : (layoutMode === 'CANVAS' ? 55 : 148))
    const config: DocConfig = {
      ...parsed,
      paper: {
        ...(parsed.paper ?? {}),
        widthMm,
        heightMm,
        marginTopMm: Number(parsed.paper?.marginTopMm ?? media?.marginTopMm ?? 8),
        marginRightMm: Number(parsed.paper?.marginRightMm ?? media?.marginRightMm ?? 8),
        marginBottomMm: Number(parsed.paper?.marginBottomMm ?? media?.marginBottomMm ?? 8),
        marginLeftMm: Number(parsed.paper?.marginLeftMm ?? media?.marginLeftMm ?? 8),
        orientation: String(parsed.paper?.orientation ?? media?.orientation ?? (widthMm > Number(heightMm ?? 148) ? 'LANDSCAPE' : 'PORTRAIT')),
      },
      ...(layoutMode === 'CANVAS'
        ? {
            elements: Array.isArray(parsed.elements) ? parsed.elements : [],
          }
        : {
            header: parsed.header ?? { title: '医疗打印单据', subtitle: '' },
            blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
            footer: parsed.footer ?? { text: '第{{pageNumber}}页 / 共{{pageCount}}页' },
          }),
    }
    delete config.schemaVersion
    return { config, error: null }
  } catch (err) {
    return {
      config: {
        paper: {
          widthMm: media?.widthMm ?? 210,
          heightMm: media?.heightMm ?? 148,
          marginTopMm: media?.marginTopMm ?? 8,
          marginRightMm: media?.marginRightMm ?? 8,
          marginBottomMm: media?.marginBottomMm ?? 8,
          marginLeftMm: media?.marginLeftMm ?? 8,
        },
        ...(layoutMode === 'CANVAS'
          ? { elements: [] }
          : { header: { title: '打印模板', subtitle: '' }, blocks: [], footer: { text: '' } }),
      },
      error: err instanceof Error ? err.message : 'JSON 解析失败',
    }
  }
}

function genderText(raw: unknown): string {
  switch (String(raw ?? '').trim()) {
    case '1':
      return '男'
    case '2':
      return '女'
    case '9':
      return '未说明'
    case '0':
      return '未知'
    default:
      return String(raw ?? '')
  }
}

function directPathLookup(data: JsonRecord, path: string): unknown {
  const parts = path.split('.')
  let current: unknown = data
  for (const part of parts) {
    if (current == null || typeof current !== 'object') return undefined
    current = (current as JsonRecord)[part]
  }
  return current
}

function fallbackAliasPaths(path: string): string[] {
  switch (path) {
    case 'patientName':
    case 'residentName':
      return ['resident.fullName', 'resident.name', 'patientName', 'residentName']
    case 'gender':
    case 'patientGender':
      return ['resident.genderLabel', 'resident.gender', 'gender', 'patientGender']
    case 'age':
    case 'ageText':
    case 'patientAge':
      return ['resident.ageText', 'resident.age', 'ageText', 'patientAge', 'age']
    case 'healthRecordNo':
      return ['resident.healthRecordNo', 'healthRecordNo']
    case 'hospitalName':
      return ['organizationName', 'hospitalName']
    default:
      return []
  }
}

function resolvePathEntry(data: JsonRecord, path: string): { value: unknown; usedPath: string } {
  if (!path) return { value: undefined, usedPath: '' }
  let current = directPathLookup(data, path)
  let usedPath = path
  if (current == null || current === '') {
    for (const candidatePath of fallbackAliasPaths(path)) {
      const hit = directPathLookup(data, candidatePath)
      if (hit != null && hit !== '') {
        current = hit
        usedPath = candidatePath
        break
      }
    }
  }
  return { value: current, usedPath }
}

export function resolveRawPathValue(data: JsonRecord, path: string): unknown {
  return resolvePathEntry(data, path).value
}

function isBlankRaw(value: unknown): boolean {
  if (value == null) return true
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object') return Object.keys(value as JsonRecord).length === 0
  return String(value).trim() === ''
}

export function isCanvasElementVisible(element: JsonRecord, sample: JsonRecord): boolean {
  const condition = element.visibleWhen as JsonRecord | undefined
  if (!condition?.path || !condition.op) return true
  const actual = resolveRawPathValue(sample, String(condition.path))
  const matches = (expected: unknown) => actual == null || expected == null
    ? actual == null && expected == null
    : String(actual).trim().toLowerCase() === String(expected).trim().toLowerCase()
  switch (condition.op) {
    case 'NOT_EMPTY': return !isBlankRaw(actual)
    case 'EMPTY': return isBlankRaw(actual)
    case 'EQ': return matches(condition.value)
    case 'NEQ': return !matches(condition.value)
    case 'IN': return Array.isArray(condition.value) && condition.value.some(matches)
    default: return true
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function toCnZoneParts(ms: number): { year: number; month: number; day: number; hour: number; minute: number } {
  const shifted = new Date(ms + 8 * 3600 * 1000)
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  }
}

function parseYmdParts(raw: unknown): { year: number; month: number; day: number } | null {
  if (raw == null) return null
  const text = String(raw).trim()
  if (!text) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [y, m, d] = text.split('-').map(Number)
    return { year: y, month: m, day: d }
  }
  if (text.includes('T')) {
    const parsedMs = Date.parse(text)
    if (Number.isFinite(parsedMs)) {
      const parts = toCnZoneParts(parsedMs)
      return { year: parts.year, month: parts.month, day: parts.day }
    }
  }
  const leadMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(text)
  if (!leadMatch) return null
  return { year: Number(leadMatch[1]), month: Number(leadMatch[2]), day: Number(leadMatch[3]) }
}

function formatDateValue(raw: unknown, withTime: boolean, fallback: string): string {
  if (isBlankRaw(raw)) return fallback
  const text = String(raw).trim()
  if (text.includes('T') || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const parsedMs = Date.parse(text)
    if (Number.isFinite(parsedMs)) {
      const p = toCnZoneParts(parsedMs)
      const dateStr = `${p.year}-${pad2(p.month)}-${pad2(p.day)}`
      return withTime ? `${dateStr} ${pad2(p.hour)}:${pad2(p.minute)}` : dateStr
    }
  }
  if (!withTime && text.length >= 10) return text.slice(0, 10)
  return text
}

function formatUnitCn(raw: unknown): string {
  if (raw == null) return ''
  const trimmed = String(raw).trim()
  if (!trimmed) return '（单位未记录）'
  if (/[\u4e00-\u9fa5]/.test(trimmed)) return trimmed
  switch (trimmed.toUpperCase()) {
    case 'BOX':
      return '盒'
    case 'BOTTLE':
      return '瓶'
    case 'BAG':
      return '袋'
    case 'VIAL':
    case 'TUBE':
    case 'AMP':
    case 'AMPOULE':
      return '支'
    case 'PIECE':
    case 'TAB':
    case 'TABLET':
      return '片'
    case 'CAP':
    case 'CAPSULE':
      return '粒'
    case 'STRIP':
      return '板'
    case 'PACK':
    case 'PKG':
      return '包'
    case 'DOSE':
      return '剂'
    case 'ITEM':
      return '项'
    case 'EA':
      return '个'
    case 'D':
    case 'DAY':
      return '天'
    case 'WK':
    case 'WEEK':
      return '周'
    case 'MO':
    case 'MONTH':
      return '月'
    case 'H':
    case 'HOUR':
      return '小时'
    default:
      return trimmed
  }
}

function toChineseCurrency(amount: number): string {
  if (!Number.isFinite(amount)) return String(amount)
  if (amount < 0) return `负${toChineseCurrency(Math.abs(amount))}`
  const roundedCents = Math.round(amount * 100)
  if (roundedCents === 0) return '零元整'
  const digits = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖']
  const intUnits = ['', '拾', '佰', '仟']
  const sectionUnits = ['', '万', '亿', '兆']
  const integerPart = Math.floor(roundedCents / 100)
  const jiao = Math.floor(roundedCents / 10) % 10
  const fen = roundedCents % 10

  let out = ''
  if (integerPart > 0) {
    const intStr = String(integerPart)
    const groups = Math.ceil(intStr.length / 4)
    let zeroPending = false
    for (let g = 0; g < groups; g += 1) {
      const start = Math.max(0, intStr.length - (groups - g) * 4)
      const end = intStr.length - (groups - g - 1) * 4
      const group = intStr.slice(start, end)
      let groupNonZero = false
      for (let i = 0; i < group.length; i += 1) {
        const digit = Number(group[i])
        const unitIdx = group.length - 1 - i
        if (digit === 0) {
          zeroPending = true
        } else {
          if (zeroPending) {
            out += '零'
            zeroPending = false
          }
          out += digits[digit] + intUnits[unitIdx]
          groupNonZero = true
        }
      }
      if (groupNonZero) {
        out += sectionUnits[groups - 1 - g] ?? ''
        zeroPending = false
      } else {
        zeroPending = true
      }
    }
    out += '元'
  }
  if (jiao === 0 && fen === 0) {
    out += '整'
  } else {
    if (integerPart > 0 && jiao === 0) out += '零'
    if (jiao > 0) out += `${digits[jiao]}角`
    if (fen > 0) out += `${digits[fen]}分`
  }
  return out
}

function formatAgeValue(birthRaw: unknown, rootData: JsonRecord): string {
  const birth = parseYmdParts(birthRaw)
  if (!birth) return '未记录'
  const refRaw = rootData.signedAt ?? rootData.authoredAt ?? rootData.issuedAt
  const ref = parseYmdParts(refRaw) ?? (() => {
    const now = toCnZoneParts(Date.now())
    return { year: now.year, month: now.month, day: now.day }
  })()

  const birthVal = birth.year * 10000 + birth.month * 100 + birth.day
  const refVal = ref.year * 10000 + ref.month * 100 + ref.day
  if (birthVal > refVal) return '未记录'

  let years = ref.year - birth.year
  let months = ref.month - birth.month
  let days = ref.day - birth.day
  if (days < 0) {
    months -= 1
    const prevMonthLastDay = new Date(Date.UTC(ref.year, ref.month - 1, 0)).getUTCDate()
    days += prevMonthLastDay
  }
  if (months < 0) {
    years -= 1
    months += 12
  }
  if (years > 0) return `${years}岁`
  if (months > 0) return `${months}个月`
  return `${days}天`
}

function formatDiagnosesValue(raw: unknown, fallback: string): string {
  if (!Array.isArray(raw) || raw.length === 0) return fallback || '未记录'
  const parts: string[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as JsonRecord
    const display = String(rec.display ?? '').trim() || '-'
    const code = String(rec.code ?? '').trim()
    parts.push(code ? `${display}（${code}）` : display)
  }
  return parts.length ? parts.join('；') : (fallback || '未记录')
}

export function formatPrintValue(
  raw: unknown,
  format: string | undefined,
  rootData: JsonRecord,
  fallback = '',
): string {
  const fmt = String(format ?? '').trim().toUpperCase()
  if (fmt) {
    switch (fmt) {
      case 'DATE':
        return formatDateValue(raw, false, fallback)
      case 'DATETIME':
        return formatDateValue(raw, true, fallback)
      case 'AMOUNT_2': {
        if (isBlankRaw(raw)) return fallback
        const num = Number(String(raw).trim())
        return Number.isFinite(num) ? num.toFixed(2) : String(raw)
      }
      case 'AMOUNT_CN': {
        if (isBlankRaw(raw)) return fallback
        const num = Number(String(raw).trim())
        return Number.isFinite(num) ? toChineseCurrency(num) : String(raw)
      }
      case 'GENDER':
        return isBlankRaw(raw) ? '未记录' : genderText(raw)
      case 'UNIT_CN':
        return raw == null ? '' : formatUnitCn(raw)
      case 'AGE':
        return formatAgeValue(raw, rootData)
      case 'JOIN_DIAGNOSES':
        return formatDiagnosesValue(raw, fallback)
      case 'EMPTY_DASH':
        return isBlankRaw(raw) ? '—' : String(raw)
      case 'EMPTY_UNRECORDED':
        return isBlankRaw(raw) ? '未记录' : String(raw)
      case 'EMPTY_BLANK':
        return isBlankRaw(raw) ? '' : String(raw)
      default:
        break
    }
  }
  if (raw == null) return fallback
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
    const str = String(raw)
    return str.trim() === '' ? fallback : str
  }
  return fallback
}

export function resolvePathValue(data: JsonRecord, path: string): string {
  const { value: current, usedPath } = resolvePathEntry(data, path)
  if (current == null) return ''
  if (typeof current === 'string' || typeof current === 'number' || typeof current === 'boolean') {
    if (usedPath === 'resident.gender' || usedPath === 'gender' || usedPath === 'patientGender') {
      return genderText(current)
    }
    return String(current)
  }
  return ''
}

export function renderPreviewText(
  template: string,
  data: JsonRecord,
  mode: PrintPreviewContentMode,
  rootData?: JsonRecord,
): string {
  if (!template) return ''
  if (mode === 'FIELD') return template
  const root = rootData ?? data
  const rendered = template.replace(/\{\{([A-Za-z0-9_.-]+)(?:\|([A-Z0-9_]+))?\}\}/g, (_, key: string, fmt?: string) => {
    const primaryHit = resolvePathEntry(data, key).value
    const raw = primaryHit !== undefined ? primaryHit : (root !== data ? resolvePathEntry(root, key).value : undefined)
    if (fmt) {
      return formatPrintValue(raw, fmt, root, '')
    }
    const val = resolvePathValue(data, key) || (root !== data ? resolvePathValue(root, key) : '')
    return val || `[${key}]`
  })
  return rendered.replace(/<br\s*\/?>/gi, '\n')
}

export function resolveFormattedFieldValue(
  node: JsonRecord,
  primary: JsonRecord,
  root: JsonRecord,
  mode: PrintPreviewContentMode,
  fallback = '—',
): string {
  const tpl = String(node.template ?? '')
  const path = String(node.path ?? '')
  const fmt = String(node.format ?? '')
  if (mode === 'FIELD') {
    if (tpl) return tpl
    if (!path) return String(node.text ?? '')
    return fmt ? `{{${path}|${fmt}}}` : `{{${path}}}`
  }
  if (tpl) {
    return renderPreviewText(tpl, primary, 'SAMPLE', root)
  }
  if (path) {
    const primaryHit = resolvePathEntry(primary, path)
    const raw = primaryHit.value !== undefined
      ? primaryHit.value
      : (root !== primary ? resolvePathEntry(root, path).value : undefined)
    if (fmt) {
      return formatPrintValue(raw, fmt, root, fallback)
    }
    const scalar = resolvePathValue(primary, path) || (root !== primary ? resolvePathValue(root, path) : '')
    return scalar || fallback
  }
  return (String(node.text ?? '').trim() || fallback).replace(/<br\s*\/?>/gi, '\n')
}

export function fallbackSampleForDocument(
  documentType: string,
  variant: 'WESTERN' | 'HERBAL' = 'WESTERN',
): JsonRecord {
  if (documentType === 'OUTPATIENT_PRESCRIPTION' && variant === 'HERBAL') {
    return {
      hospitalName: '仁和医院',
      prescriptionNo: 'RX202612040088',
      prescriptionKind: '中药饮片处方',
      patientName: '李青云',
      patientGender: '女',
      patientAge: '42岁',
      departmentName: '中医内科',
      visitNo: 'OP2026120409',
      diagnosis: '气阴两虚证',
      totalAmount: '86.40元',
      prescribedBy: '周大夫',
      pharmacistName: '林药师',
      prescribedAt: '2026-12-04 09:30',
      herbalDoseCount: '7剂 · 水煎日一剂分早晚温服',
      items: [
        { drugName: '黄芪（炙）', specification: '饮片', doseText: '15g', usageText: '先煎 / 日1剂' },
        { drugName: '麦冬', specification: '饮片', doseText: '12g', usageText: '同煎 / 日1剂' },
        { drugName: '太子参', specification: '饮片', doseText: '15g', usageText: '同煎 / 日1剂' },
      ],
    }
  }
  if (documentType === 'OUTPATIENT_PRESCRIPTION') {
    return {
      hospitalName: '仁和医院',
      prescriptionNo: 'RX202612040012',
      prescriptionKind: '普通门诊处方',
      patientName: '张晓宁',
      patientGender: '女',
      patientAge: '46岁',
      departmentName: '全科门诊',
      visitNo: 'JZ20261204001',
      diagnosis: '急性上呼吸道感染',
      totalAmount: '48.60元',
      prescribedBy: '陈医生',
      pharmacistName: '王药师',
      prescribedAt: '2026-12-04 10:12',
      items: [
        { drugName: '阿莫西林胶囊', specification: '0.25g×24粒', doseText: '0.5g', usageText: '口服 每日3次 1盒' },
        { drugName: '连花清瘟颗粒', specification: '6g×10袋', doseText: '6g', usageText: '温水冲服 每日3次 1盒' },
      ],
    }
  }
  if (documentType === 'EXAMINATION_APPLICATION' || documentType === 'EXAMINATION_REPORT') {
    return {
      hospitalName: '仁和医院',
      applicationNo: 'EX20261204006',
      reportNo: 'ER20261204006',
      patientName: '张晓宁',
      patientGender: '女',
      patientAge: '46岁',
      departmentName: '呼吸内科',
      visitNo: 'JZ20261204001',
      diagnosis: '持续性干咳待查',
      requestedBy: '刘医生',
      requestedAt: '2026-12-04 10:25',
      items: [
        { itemName: '胸部低剂量螺旋 CT 平扫', bodyPart: '胸部', notes: '排除肺部炎症' },
      ],
      findings: '双肺纹理清晰，未见明显渗出及占位性病变。',
      impression: '胸部 CT 平扫未见明显异常。',
    }
  }
  if (documentType === 'LABORATORY_APPLICATION' || documentType === 'LABORATORY_REPORT') {
    return {
      hospitalName: '仁和医院',
      applicationNo: 'LB20261204019',
      reportNo: 'LR20261204019',
      patientName: '张晓宁',
      patientGender: '女',
      patientAge: '46岁',
      departmentName: '全科门诊',
      visitNo: 'JZ20261204001',
      specimenType: '静脉全血（EDTA紫管）',
      requestedBy: '陈医生',
      requestedAt: '2026-12-04 09:50',
      items: [
        { itemName: '血常规五分类', specimenType: '全血', referenceRange: '3.5-9.5×10^9/L', resultValue: '6.2×10^9/L' },
        { itemName: '超敏 C 反应蛋白', specimenType: '血清', referenceRange: '0-5.0 mg/L', resultValue: '3.4 mg/L' },
      ],
    }
  }
  if (documentType === 'INFUSION_LABEL' || documentType === 'SPECIMEN_LABEL' || documentType === 'ORAL_MEDICATION_CARD') {
    return {
      hospitalName: '仁和医院',
      patientName: '李大为',
      patientGender: '男',
      patientAge: '58岁',
      bedNo: '内一 18床',
      groupNo: '第1组',
      barcodeNo: 'INF20261204003',
      drugName: '0.9% 氯化钠注射液 + 头孢曲松钠',
      doseText: '250ml + 2.0g',
      routeText: '静滴 qd',
      executedAt: '2026-12-04 11:00',
    }
  }
  return {
    hospitalName: '仁和医院',
    ticketNo: 'GH20261204088',
    patientName: '张晓宁',
    patientGender: '女',
    patientAge: '46岁',
    departmentName: '全科门诊',
    doctorName: '陈医生',
    queueNo: 'A016',
    visitDate: '2026-12-04 10:00',
    barcodeNo: 'GH20261204088',
    items: [
      { itemName: '普通门诊诊查费', specification: '次', doseText: '1次', usageText: '已结算' },
    ],
  }
}

export function normalizeContractFields(
  contract: PrintDataContract | null | undefined,
  documentType: string,
): StudioField[] {
  if (contract?.fields?.length) {
    return contract.fields.map((f: PrintFieldDefinition) => ({
      path: f.path,
      label: f.label,
      group: f.group || '单据字段',
      dataType: f.dataType,
      required: Boolean(f.requiredInTemplate),
      itemFields: (f.itemFields ?? []).map((sub) => ({ path: sub.path, label: sub.label })),
    }))
  }

  const base: StudioField[] = [
    { path: 'hospitalName', label: '医疗机构名称', group: '单据抬头', dataType: 'STRING', required: true, itemFields: [] },
    { path: 'patientName', label: '患者姓名', group: '患者信息', dataType: 'STRING', required: true, itemFields: [] },
    { path: 'patientGender', label: '性别', group: '患者信息', dataType: 'STRING', required: false, itemFields: [] },
    { path: 'patientAge', label: '年龄', group: '患者信息', dataType: 'STRING', required: false, itemFields: [] },
    { path: 'departmentName', label: '就诊科室', group: '诊疗信息', dataType: 'STRING', required: false, itemFields: [] },
    { path: 'visitNo', label: '门诊号', group: '诊疗信息', dataType: 'STRING', required: false, itemFields: [] },
  ]
  if (documentType === 'OUTPATIENT_PRESCRIPTION') {
    base.push(
      { path: 'prescriptionNo', label: '处方号', group: '处方信息', dataType: 'STRING', required: true, itemFields: [] },
      { path: 'diagnosis', label: '临床诊断', group: '处方信息', dataType: 'STRING', required: false, itemFields: [] },
      { path: 'prescribedBy', label: '开方医师', group: '签字信息', dataType: 'STRING', required: false, itemFields: [] },
      { path: 'pharmacistName', label: '审方药师', group: '签字信息', dataType: 'STRING', required: false, itemFields: [] },
      {
        path: 'items',
        label: '药品明细列表',
        group: '明细数据',
        dataType: 'LIST',
        required: true,
        itemFields: [
          { path: 'drugName', label: '药品名称' },
          { path: 'specification', label: '规格' },
          { path: 'doseText', label: '单次剂量' },
          { path: 'usageText', label: '用法用量' },
        ],
      },
    )
  } else if (documentType.includes('LABEL') || documentType === 'ORAL_MEDICATION_CARD') {
    base.push(
      { path: 'bedNo', label: '床号', group: '执行信息', dataType: 'STRING', required: false, itemFields: [] },
      { path: 'groupNo', label: '组号', group: '执行信息', dataType: 'STRING', required: false, itemFields: [] },
      { path: 'drugName', label: '药品/医嘱名称', group: '执行信息', dataType: 'STRING', required: true, itemFields: [] },
      { path: 'barcodeNo', label: '执行条码号', group: '条码标识', dataType: 'BARCODE', required: true, itemFields: [] },
    )
  } else {
    base.push(
      { path: 'diagnosis', label: '临床诊断', group: '诊疗信息', dataType: 'STRING', required: false, itemFields: [] },
      { path: 'requestedBy', label: '申请医师', group: '签字信息', dataType: 'STRING', required: false, itemFields: [] },
      {
        path: 'items',
        label: '项目明细列表',
        group: '明细数据',
        dataType: 'LIST',
        required: false,
        itemFields: [
          { path: 'itemName', label: '项目名称' },
          { path: 'bodyPart', label: '检查部位' },
          { path: 'notes', label: '说明' },
        ],
      },
    )
  }
  return base
}

export function collectBoundFieldPaths(config: DocConfig): Set<string> {
  const used = new Set<string>()
  const scanTemplate = (text: unknown) => {
    if (typeof text !== 'string') return
    const matches = text.matchAll(/\{\{([A-Za-z0-9_.-]+)(?:\|[A-Z0-9_]+)?\}\}/g)
    for (const m of matches) {
      if (m[1]) used.add(m[1])
    }
  }
  if (config.header) {
    scanTemplate(config.header.title)
    scanTemplate(config.header.subtitle)
  }
  if (config.footer) scanTemplate(config.footer.text)

  for (const el of config.elements ?? []) {
    if (typeof el.path === 'string' && el.path) used.add(el.path)
    scanTemplate(el.template)
    scanTemplate(el.text)
  }
  for (const blk of config.blocks ?? []) {
    if (typeof blk.path === 'string' && blk.path) used.add(blk.path)
    scanTemplate(blk.template)
    scanTemplate(blk.text)
    if (Array.isArray(blk.fields)) {
      for (const f of blk.fields as JsonRecord[]) {
        if (typeof f.path === 'string' && f.path) used.add(f.path)
        scanTemplate(f.template)
      }
    }
    if (Array.isArray(blk.columns)) {
      for (const c of blk.columns as JsonRecord[]) {
        if (typeof c.path === 'string' && c.path) used.add(c.path)
      }
    }
  }
  return used
}

export function computeFieldReadiness(fields: StudioField[], config: DocConfig): {
  requiredTotal: number
  requiredBound: number
  missingRequired: StudioField[]
  boundSet: Set<string>
} {
  const boundSet = collectBoundFieldPaths(config)
  const required = fields.filter((f) => f.required)
  const missingRequired = required.filter((f) => !boundSet.has(f.path))
  return {
    requiredTotal: required.length,
    requiredBound: required.length - missingRequired.length,
    missingRequired,
    boundSet,
  }
}

export function preferredMediaForDefinition(
  def: PrintDocumentDefinition,
  profiles: PrintMediaProfile[],
): PrintMediaProfile | undefined {
  if (!profiles.length) return undefined
  if (def.documentType.includes('LABEL') || def.documentType === 'ORAL_MEDICATION_CARD') {
    return profiles.find((m) => m.mediaKind === 'LABEL') ?? profiles[0]
  }
  if (def.documentType === 'REGISTRATION_TICKET' || def.documentType === 'OUTPATIENT_REGISTRATION_TICKET') {
    return profiles.find((m) => m.mediaKind === 'CONTINUOUS') ?? profiles[0]
  }
  const singleSheets = profiles.filter((m) => m.mediaKind === 'SHEET' && m.columns <= 1 && m.rows <= 1)
  const sheetPool = singleSheets.length ? singleSheets : profiles.filter((m) => m.mediaKind === 'SHEET')
  if (
    def.documentType === 'OUTPATIENT_NOTE'
    || def.documentType === 'EXAMINATION_REPORT'
    || def.documentType === 'LABORATORY_REPORT'
  ) {
    return sheetPool.find((m) => m.widthMm >= 200 && (m.heightMm ?? 0) >= 260) ?? sheetPool[0] ?? profiles[0]
  }
  return (
    sheetPool.find((m) => (m.heightMm ?? 0) <= 220 || m.mediaCode.toUpperCase().includes('A5'))
    ?? sheetPool[0]
    ?? profiles[0]
  )
}

export async function loadStarterLayout(api: RhnApi, definition: PrintDocumentDefinition, media: PrintMediaProfile) {
  const context = await api.printing.authoringContext?.(definition.id).catch(() => undefined)
  const layout = buildDefaultLayout(
    definition,
    media,
    fallbackFieldsForDocument(definition.documentType),
    context && { layoutSchema: context.contract.starterLayoutSchema, config: context.contract.starterConfig },
  )
  return { ...layout, configJson: sanitizeConfigJson(layout.configJson, definition.layoutMode) }
}

export function applyStudioMedia(config: DocConfig, media: PrintMediaProfile, mode: PrintLayoutMode): DocConfig {
  const paper = paperFromMedia(media, mode === 'CANVAS', Number(config.paper?.heightMm))
  return { ...config, paper: { ...config.paper, ...paper, orientation: media.orientation } }
}

export function createFlowBlock(
  widgetType: string,
  existing: JsonRecord[],
  fields: StudioField[],
): JsonRecord {
  if (widgetType === 'fieldGrid') {
    const scalarFields = fields.filter((f) => f.dataType !== 'LIST' && f.dataType !== 'IMAGE_LIST').slice(0, 4)
    return {
      id: nextId('grid', existing),
      type: 'fieldGrid',
      columns: 3,
      borderStyle: 'UNDERLINE',
      fields: scalarFields.map((f, i) => ({
        id: `cell_${i + 1}`,
        label: f.label,
        path: f.path,
        span: 1,
      })),
    }
  }
  if (widgetType === 'table') {
    const listField = fields.find((f) => f.dataType === 'LIST')
    const cols = listField?.itemFields?.length
      ? listField.itemFields.slice(0, 5)
      : [
          { path: 'itemName', label: '项目名称' },
          { path: 'specification', label: '规格' },
          { path: 'doseText', label: '用量' },
        ]
    return {
      id: nextId('tbl', existing),
      type: 'table',
      title: listField?.label ?? '项目明细',
      showTitle: true,
      showHeader: true,
      showRowIndex: false,
      rowIndexLabel: '序号',
      path: listField?.path ?? 'items',
      repeatHeader: true,
      headerShade: true,
      striped: false,
      density: 'NORMAL',
      borderStyle: 'HORIZONTAL',
      fontSize: 8.5,
      emptyText: '暂无记录',
      endMarkerText: '',
      columns: cols.map((col, idx) => ({
        id: `col_${idx + 1}`,
        label: col.label,
        path: col.path,
        width: idx === 0 ? 2.2 : 1,
        align: 'LEFT',
        bold: false,
        hidden: false,
        format: 'NONE',
      })),
    }
  }
  if (widgetType === 'signature') {
    return {
      id: nextId('sig', existing),
      type: 'signature',
      leftLabel: '医师签名：__________',
      rightLabel: '核对/药师：__________',
    }
  }
  if (widgetType === 'qrcode') {
    const codeField = fields.find((f) => f.dataType === 'QRCODE' || f.dataType === 'BARCODE')
    return {
      id: nextId('qr', existing),
      type: 'qrcode',
      title: '单据核验码',
      path: codeField?.path ?? 'visitNo',
      sizeMm: 18,
    }
  }
  if (widgetType === 'divider') {
    return { id: nextId('div', existing), type: 'divider', style: 'SOLID' }
  }
  if (widgetType === 'pageBreak') {
    return { id: nextId('brk', existing), type: 'pageBreak' }
  }
  return {
    id: nextId('sec', existing),
    type: 'section',
    title: '诊疗说明',
    template: '请持本单据按院内指引前往相应窗口/科室办理。',
    style: 'PLAIN',
  }
}

export function createCanvasNode(
  widgetType: string,
  existing: JsonRecord[],
  xMm: number,
  yMm: number,
): JsonRecord {
  if (widgetType === 'barcode') {
    return { id: nextId('bc', existing), type: 'barcode', xMm: roundMm(xMm), yMm: roundMm(yMm), widthMm: 46, heightMm: 12, path: 'barcodeNo', showText: true }
  }
  if (widgetType === 'qrcode') {
    return { id: nextId('qr', existing), type: 'qrcode', xMm: roundMm(xMm), yMm: roundMm(yMm), widthMm: 16, heightMm: 16, path: 'barcodeNo' }
  }
  if (widgetType === 'line') {
    return { id: nextId('ln', existing), type: 'line', xMm: roundMm(xMm), yMm: roundMm(yMm), widthMm: 54, heightMm: 1 }
  }
  if (widgetType === 'box') {
    return { id: nextId('bx', existing), type: 'box', xMm: roundMm(xMm), yMm: roundMm(yMm), widthMm: 36, heightMm: 14 }
  }
  return {
    id: nextId('txt', existing),
    type: 'text',
    xMm: roundMm(xMm),
    yMm: roundMm(yMm),
    widthMm: 38,
    heightMm: 7,
    template: '文本内容',
    fontSize: 9,
    bold: false,
    align: 'LEFT',
  }
}

export function snapNodePosition(
  nodes: JsonRecord[],
  draggingIndices: number[],
  proposedX: number,
  proposedY: number,
  paper: PaperMetrics,
  thresholdMm = 1.2,
): { xMm: number; yMm: number; guides: SnapGuide[] } {
  const lead = nodes[draggingIndices[0]]
  if (!lead) return { xMm: roundMm(proposedX), yMm: roundMm(proposedY), guides: [] }
  const w = Number(lead.widthMm ?? 20)
  const h = Number(lead.heightMm ?? 7)
  const dragSet = new Set(draggingIndices)

  const xTargets: number[] = [paper.marginLeftMm, paper.widthMm / 2, paper.widthMm - paper.marginRightMm]
  const yTargets: number[] = [paper.marginTopMm, paper.heightMm / 2, paper.heightMm - paper.marginBottomMm]

  nodes.forEach((node, idx) => {
    if (dragSet.has(idx)) return
    const nx = Number(node.xMm ?? 0)
    const ny = Number(node.yMm ?? 0)
    const nw = Number(node.widthMm ?? 20)
    const nh = Number(node.heightMm ?? 7)
    xTargets.push(nx, nx + nw / 2, nx + nw)
    yTargets.push(ny, ny + nh / 2, ny + nh)
  })

  let bestX = proposedX
  let bestDx = thresholdMm + 0.01
  let guideX: number | null = null
  for (const offset of [0, w / 2, w]) {
    for (const target of xTargets) {
      const diff = target - (proposedX + offset)
      if (Math.abs(diff) < bestDx) {
        bestDx = Math.abs(diff)
        bestX = proposedX + diff
        guideX = target
      }
    }
  }

  let bestY = proposedY
  let bestDy = thresholdMm + 0.01
  let guideY: number | null = null
  for (const offset of [0, h / 2, h]) {
    for (const target of yTargets) {
      const diff = target - (proposedY + offset)
      if (Math.abs(diff) < bestDy) {
        bestDy = Math.abs(diff)
        bestY = proposedY + diff
        guideY = target
      }
    }
  }

  const guides: SnapGuide[] = []
  if (guideX != null) guides.push({ axis: 'x', posMm: roundMm(guideX) })
  if (guideY != null) guides.push({ axis: 'y', posMm: roundMm(guideY) })
  return { xMm: roundMm(bestX), yMm: roundMm(bestY), guides }
}

export function alignCanvasNodes(
  nodes: JsonRecord[],
  indices: number[],
  direction: AlignDirection,
  paper: PaperMetrics,
): JsonRecord[] {
  if (!indices.length) return nodes
  const targets = indices.map((i) => nodes[i]).filter(Boolean)
  if (!targets.length) return nodes

  const usePaper = targets.length === 1
  const minX = usePaper ? paper.marginLeftMm : Math.min(...targets.map((n) => Number(n.xMm ?? 0)))
  const maxX = usePaper
    ? paper.widthMm - paper.marginRightMm
    : Math.max(...targets.map((n) => Number(n.xMm ?? 0) + Number(n.widthMm ?? 20)))
  const minY = usePaper ? paper.marginTopMm : Math.min(...targets.map((n) => Number(n.yMm ?? 0)))
  const maxY = usePaper
    ? paper.heightMm - paper.marginBottomMm
    : Math.max(...targets.map((n) => Number(n.yMm ?? 0) + Number(n.heightMm ?? 7)))

  const selected = new Set(indices)
  return nodes.map((node, idx) => {
    if (!selected.has(idx)) return node
    const w = Number(node.widthMm ?? 20)
    const h = Number(node.heightMm ?? 7)
    switch (direction) {
      case 'LEFT':
        return { ...node, xMm: roundMm(minX) }
      case 'CENTER_X':
        return { ...node, xMm: roundMm((minX + maxX) / 2 - w / 2) }
      case 'RIGHT':
        return { ...node, xMm: roundMm(maxX - w) }
      case 'TOP':
        return { ...node, yMm: roundMm(minY) }
      case 'CENTER_Y':
        return { ...node, yMm: roundMm((minY + maxY) / 2 - h / 2) }
      case 'BOTTOM':
        return { ...node, yMm: roundMm(maxY - h) }
    }
  })
}

export function distributeCanvasNodes(
  nodes: JsonRecord[],
  indices: number[],
  axis: DistributeAxis,
): JsonRecord[] {
  if (indices.length < 3) return nodes
  const sorted = [...indices].sort((a, b) => {
    const na = nodes[a]
    const nb = nodes[b]
    return axis === 'H' ? Number(na.xMm ?? 0) - Number(nb.xMm ?? 0) : Number(na.yMm ?? 0) - Number(nb.yMm ?? 0)
  })
  const first = nodes[sorted[0]]
  const last = nodes[sorted[sorted.length - 1]]
  const start = axis === 'H' ? Number(first.xMm ?? 0) : Number(first.yMm ?? 0)
  const end = axis === 'H'
    ? Number(last.xMm ?? 0) + Number(last.widthMm ?? 20)
    : Number(last.yMm ?? 0) + Number(last.heightMm ?? 7)
  const totalSize = sorted.reduce(
    (sum, i) => sum + (axis === 'H' ? Number(nodes[i].widthMm ?? 20) : Number(nodes[i].heightMm ?? 7)),
    0,
  )
  const gap = (end - start - totalSize) / (sorted.length - 1)
  const map = new Map<number, number>()
  let cursor = start
  sorted.forEach((idx) => {
    map.set(idx, roundMm(cursor))
    cursor += (axis === 'H' ? Number(nodes[idx].widthMm ?? 20) : Number(nodes[idx].heightMm ?? 7)) + gap
  })
  return nodes.map((node, idx) => {
    const pos = map.get(idx)
    if (pos == null) return node
    return axis === 'H' ? { ...node, xMm: pos } : { ...node, yMm: pos }
  })
}

export function arrangeNodesAsGrid(
  nodes: JsonRecord[],
  indices: number[],
  columns: 2 | 3,
  paper: PaperMetrics,
): JsonRecord[] {
  if (indices.length < 2) return nodes
  const sorted = [...indices].sort((a, b) => Number(nodes[a].yMm ?? 0) - Number(nodes[b].yMm ?? 0) || Number(nodes[a].xMm ?? 0) - Number(nodes[b].xMm ?? 0))
  const startY = Math.min(...sorted.map((i) => Number(nodes[i].yMm ?? paper.marginTopMm)))
  const safeWidth = Math.max(20, paper.widthMm - paper.marginLeftMm - paper.marginRightMm)
  const gapX = 2
  const gapY = 2
  const colW = roundMm((safeWidth - gapX * (columns - 1)) / columns)
  const updates = new Map<number, JsonRecord>()

  let rowY = startY
  for (let i = 0; i < sorted.length; i += columns) {
    const rowItems = sorted.slice(i, i + columns)
    const rowH = Math.max(...rowItems.map((idx) => Number(nodes[idx].heightMm ?? 7)))
    rowItems.forEach((idx, colIdx) => {
      updates.set(idx, {
        ...nodes[idx],
        xMm: roundMm(paper.marginLeftMm + colIdx * (colW + gapX)),
        yMm: roundMm(rowY),
        widthMm: colW,
      })
    })
    rowY += rowH + gapY
  }
  return nodes.map((node, idx) => updates.get(idx) ?? node)
}

export function matchNodeSize(
  nodes: JsonRecord[],
  indices: number[],
  mode: SizeMatchMode,
  paper: PaperMetrics,
): JsonRecord[] {
  if (!indices.length) return nodes
  const primary = nodes[indices[0]]
  if (!primary) return nodes
  const selected = new Set(indices)
  const safeWidth = roundMm(Math.max(12, paper.widthMm - paper.marginLeftMm - paper.marginRightMm))
  return nodes.map((node, idx) => {
    if (!selected.has(idx)) return node
    if (mode === 'FULL_WIDTH') return { ...node, xMm: roundMm(paper.marginLeftMm), widthMm: safeWidth }
    if (mode === 'WIDTH') return { ...node, widthMm: roundMm(Number(primary.widthMm ?? 24)) }
    return { ...node, heightMm: roundMm(Number(primary.heightMm ?? 7)) }
  })
}

function isLayoutConfigObject(obj: unknown): obj is JsonRecord {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false
  const rec = obj as JsonRecord
  return Array.isArray(rec.blocks) || Array.isArray(rec.elements)
}

export function extractCandidateLayoutJson(candidate: {
  artifactJson?: string | null
  validationReport?: { normalizedConfigJson?: string | null } | null
}): string | null {
  if (candidate.artifactJson && candidate.artifactJson.trim()) {
    try {
      const parsed = JSON.parse(candidate.artifactJson) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as JsonRecord
        if (record.layout && typeof record.layout === 'object' && !Array.isArray(record.layout)) {
          const layoutObj = record.layout as JsonRecord
          if (isLayoutConfigObject(layoutObj) || 'paper' in layoutObj || 'header' in layoutObj) {
            return JSON.stringify(layoutObj, null, 2)
          }
        }
        if (isLayoutConfigObject(record)) {
          return JSON.stringify(record, null, 2)
        }
      }
    } catch {
      // Fallback to normalizedConfigJson when artifactJson is malformed
    }
  }
  const normalized = candidate.validationReport?.normalizedConfigJson
  if (normalized && normalized.trim()) {
    try {
      const parsed = JSON.parse(normalized) as unknown
      if (isLayoutConfigObject(parsed)) {
        return JSON.stringify(parsed, null, 2)
      }
    } catch {
      return null
    }
  }
  return null
}

export type PrintFontFamily = 'NOTO_SANS_SC' | 'SONG' | 'FANGSONG' | 'KAITI'

export function printFontOptions(): Array<{ value: PrintFontFamily; label: string }> {
  return [
    { value: 'NOTO_SANS_SC', label: '思源黑体（默认）' },
    { value: 'SONG', label: '宋体（传统病历）' },
    { value: 'FANGSONG', label: '仿宋（公文文书）' },
    { value: 'KAITI', label: '楷体（强调标注）' },
  ]
}

export function fontFamilyCss(family: unknown): string {
  const upper = String(family ?? 'NOTO_SANS_SC').trim().toUpperCase()
  switch (upper) {
    case 'SONG':
    case 'SONGTI':
    case 'SIMSUN':
    case 'SERIF':
    case 'NOTO_SERIF_SC':
    case 'NOTOSERIFSC':
      return '"Noto Serif SC", "Songti SC", "STSong", "SimSun", serif'
    case 'FANGSONG':
    case 'FANG':
    case 'SIMFANG':
    case 'STFANGSONG':
      return '"FangSong", "STFangsong", "FangSong_GB2312", serif'
    case 'KAITI':
    case 'KAI':
    case 'SIMKAI':
    case 'STKAITI':
      return '"Kaiti SC", "STKaiti", "KaiTi", serif'
    default:
      return '"Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
  }
}

export const PRINT_MM_PX = 96 / 25.4

export function ptToPreviewPx(pt: number): number {
  const clamped = Number.isFinite(pt) && pt > 0 ? pt : 9
  return Math.round(clamped * (96 / 72) * 10) / 10
}

export const BORDER_LINE_STYLES = [
  { value: 'SOLID', label: '实线' },
  { value: 'DASHED', label: '虚线' },
  { value: 'DOTTED', label: '点线' },
  { value: 'DOUBLE', label: '双线' },
] as const
export type BorderLineStyle = typeof BORDER_LINE_STYLES[number]['value']
// Match the renderer's print colors independently of the application theme.
function rgbToHex(rgb: number): `#${string}` {
  return `#${rgb.toString(16).padStart(6, '0')}`
}

export const BORDER_PRESET_COLORS = {
  INK: rgbToHex(0x000000),
  MUTED: rgbToHex(0xb4bebe),
  BRAND: rgbToHex(0x125c54),
}
const LEGACY_FOOTER_BORDER_COLOR = rgbToHex(0x556464)
export type BorderColorToken = keyof typeof BORDER_PRESET_COLORS
export type BorderColor = BorderColorToken | `#${string}`
export const BORDER_WIDTH_MIN_PT = 0.4
export const BORDER_WIDTH_MAX_PT = 4
export const RULE_WIDTH_MAX_PT = 6

export interface StudioBorderConfig {
  top?: boolean
  right?: boolean
  bottom?: boolean
  left?: boolean
  style?: BorderLineStyle
  widthPt?: number
  color?: BorderColor
}

export type ResolvedBorderConfig = Required<StudioBorderConfig>

export function normalizeBorderHex(raw: string): `#${string}` | undefined {
  const hex = raw.trim().toLowerCase()
  return /^#[0-9a-f]{6}$/.test(hex) ? hex as `#${string}` : undefined
}

function normalizeBorderStyle(raw: unknown, fallback: BorderLineStyle = 'SOLID'): BorderLineStyle {
  const upper = String(raw ?? '').trim().toUpperCase()
  return BORDER_LINE_STYLES.find(({ value }) => value === upper)?.value ?? fallback
}

function normalizeBorderColor(raw: unknown, fallback: BorderColor): BorderColor {
  const color = String(raw ?? '').trim()
  const upper = color.toUpperCase()
  if (upper === 'INK' || upper === 'MUTED' || upper === 'BRAND') return upper
  return normalizeBorderHex(color) ?? fallback
}

export function borderColorHex(color: BorderColor): string {
  return color in BORDER_PRESET_COLORS ? BORDER_PRESET_COLORS[color as BorderColorToken] : color
}

export function normalizeBorderWidth(raw: unknown, fallback: number, max = BORDER_WIDTH_MAX_PT): number {
  const width = Number(raw ?? fallback)
  return Number.isFinite(width)
    ? Math.round(Math.min(max, Math.max(BORDER_WIDTH_MIN_PT, width)) * 1000) / 1000
    : fallback
}

export function resolveBorderConfig(
  target: JsonRecord | undefined,
  kind: 'header' | 'footer' | 'block' | 'canvas' | 'canvasLine' | 'divider',
  legacyCanvas = false,
): ResolvedBorderConfig {
  const header = kind === 'header'
  const footer = kind === 'footer'
  const canvasLine = kind === 'canvasLine'
  const divider = kind === 'divider'
  const maxWidthPt = divider || canvasLine ? RULE_WIDTH_MAX_PT : BORDER_WIDTH_MAX_PT
  const box = kind === 'canvas' && target?.type === 'box'
  const legacyTextBorder = kind === 'canvas' && target?.type === 'text' && String(target?.border) === 'true'
  const outer = box || legacyTextBorder
  const legacyCanvasWidth = legacyCanvas ? 1 : normalizeBorderWidth(Number(target?.lineWidthMm ?? 0.25) * 72 / 25.4, 0.75, maxWidthPt)
  const defaults: ResolvedBorderConfig = {
    top: outer || (footer && target?.showDivider === true),
    right: outer,
    bottom: outer || (header && target?.showDivider !== false),
    left: outer,
    style: header || footer
      ? normalizeBorderStyle(target?.dividerStyle)
      : divider
        ? normalizeBorderStyle(target?.style)
        : (box || canvasLine) && !legacyCanvas && String(target?.dashed) === 'true' ? 'DASHED' : 'SOLID',
    widthPt: header || footer
      ? normalizeBorderWidth(target?.dividerWidthPt, header ? 1.2 : 0.75)
      : divider
        ? normalizeBorderWidth(Number(target?.thicknessMm ?? 0.3) * 72 / 25.4, 0.85, maxWidthPt)
        : box || canvasLine ? legacyCanvasWidth : legacyTextBorder ? 1 : 0.75,
    color: header ? 'BRAND' : footer ? LEGACY_FOOTER_BORDER_COLOR : divider || legacyTextBorder ? 'MUTED' : 'INK',
  }
  const raw = target?.border
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults
  const border = raw as JsonRecord
  return {
    top: String(border.top) === 'true',
    right: String(border.right) === 'true',
    bottom: String(border.bottom) === 'true',
    left: String(border.left) === 'true',
    style: normalizeBorderStyle(border.style),
    widthPt: normalizeBorderWidth(border.widthPt, header ? 1.2 : 0.75, maxWidthPt),
    color: normalizeBorderColor(border.color, header ? 'BRAND' : footer ? LEGACY_FOOTER_BORDER_COLOR : divider ? 'MUTED' : 'INK'),
  }
}

export function hasAnyBorder(border: ResolvedBorderConfig): boolean {
  return border.top || border.right || border.bottom || border.left
}
