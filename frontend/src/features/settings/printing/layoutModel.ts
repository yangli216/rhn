import type {
  PrintDocumentDefinition, PrintFieldDefinition, PrintLayoutSchema, PrintMediaProfile, SavePrintDraft,
} from '../../../shared/api/printingApi'

export type LayoutRecord = Record<string, unknown>
export type LayoutConfig = {
  paper?: LayoutRecord
  title?: string
  subtitle?: string
  footer?: boolean | LayoutRecord
  header?: LayoutRecord
  watermark?: LayoutRecord
  elements?: LayoutRecord[]
  blocks?: LayoutRecord[]
}

export type FieldOption = {
  key: string
  label: string
  group: string
  dataType?: string
  requiredInTemplate?: boolean
  allowedFormats?: string[]
  itemFields?: PrintFieldDefinition[]
  sample?: string
  type?: 'text' | 'barcode' | 'qrcode'
  widthMm?: number
  heightMm?: number
}

export const FORMATTER_OPTIONS = [
  { value: '', label: '原样输出' },
  { value: 'DATE', label: '日期 (YYYY-MM-DD)' },
  { value: 'DATETIME', label: '日期时间 (YYYY-MM-DD HH:mm)' },
  { value: 'AMOUNT_2', label: '金额 (两位小数)' },
  { value: 'AMOUNT_CN', label: '人民币大写' },
  { value: 'GENDER', label: '性别字典中文' },
  { value: 'UNIT_CN', label: '药品单位中文' },
  { value: 'AGE', label: '年龄换算' },
  { value: 'JOIN_DIAGNOSES', label: '诊断列表拼接' },
  { value: 'EMPTY_DASH', label: '空值显示 -' },
  { value: 'EMPTY_UNRECORDED', label: '空值显示 未记录' },
  { value: 'EMPTY_BLANK', label: '空值留空' },
]

export const CONDITION_OP_OPTIONS = [
  { value: '', label: '始终显示（无条件）' },
  { value: 'NOT_EMPTY', label: '字段非空时显示' },
  { value: 'EMPTY', label: '字段为空时显示' },
  { value: 'EQ', label: '字段等于指定值' },
  { value: 'NEQ', label: '字段不等于指定值' },
]

export function upgradeSchemaToV2(current: string, layoutMode: 'FLOW' | 'CANVAS'): PrintLayoutSchema {
  if (current === 'RHN_PRINT_FLOW_V2' || current === 'RHN_PRINT_CANVAS_V2') return current
  return layoutMode === 'CANVAS' ? 'RHN_PRINT_CANVAS_V2' : 'RHN_PRINT_FLOW_V2'
}

export function nextElementId(prefix: string, items: LayoutRecord[]): string {
  const existing = new Set(items.map((item) => String(item.id ?? '')))
  let index = items.length + 1
  while (existing.has(`${prefix}_${index}`)) index++
  return `${prefix}_${index}`
}

export function ensureItemIds(config: LayoutConfig, isCanvas: boolean): LayoutConfig {
  const listKey = isCanvas ? 'elements' : 'blocks'
  const items = config[listKey]
  if (!Array.isArray(items)) return config
  let changed = false
  const used = new Set<string>()
  const next = items.map((item, idx) => {
    const rawId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : ''
    let id = rawId || `${isCanvas ? 'el' : 'blk'}_${idx + 1}`
    while (used.has(id)) {
      changed = true
      id = `${id}_${idx + 1}`
    }
    used.add(id)
    if (id !== rawId) {
      changed = true
      return { ...item, id }
    }
    return item
  })
  return changed ? { ...config, [listKey]: next } : config
}

export function paperFromMedia(media: PrintMediaProfile, canvas: boolean, continuousHeight?: number): LayoutRecord {
  const fallbackHeight = continuousHeight != null && Number.isFinite(continuousHeight) && continuousHeight > 0
    ? continuousHeight : (canvas ? 55 : 140)
  return {
    widthMm: media.widthMm,
    heightMm: media.heightMm ?? fallbackHeight,
    marginTopMm: media.marginTopMm,
    marginRightMm: media.marginRightMm,
    marginBottomMm: media.marginBottomMm,
    marginLeftMm: media.marginLeftMm,
  }
}

export function buildDefaultLayout(
  definition: PrintDocumentDefinition,
  media: PrintMediaProfile,
  fields: FieldOption[],
  starter?: { layoutSchema: PrintLayoutSchema; config: LayoutRecord },
): Pick<SavePrintDraft, 'layoutSchema' | 'configJson'> {
  if (starter && starter.config && Object.keys(starter.config).length > 0) {
    const adapted: LayoutConfig = {
      ...(starter.config as LayoutConfig),
      paper: paperFromMedia(media, definition.layoutMode === 'CANVAS',
        Number((starter.config.paper as LayoutRecord | undefined)?.heightMm)),
    }
    return { layoutSchema: starter.layoutSchema, configJson: JSON.stringify(adapted) }
  }
  const config = buildFallbackConfig(definition, media, fields)
  return {
    layoutSchema: definition.layoutMode === 'CANVAS' ? 'RHN_PRINT_CANVAS_V1' : 'RHN_PRINT_FLOW_V1',
    configJson: JSON.stringify(config),
  }
}

export function buildFallbackConfig(
  definition: PrintDocumentDefinition,
  media: PrintMediaProfile,
  fields: FieldOption[],
): LayoutConfig {
  if (definition.layoutMode === 'CANVAS') {
    const width = media.widthMm
    const height = media.heightMm ?? 55
    const base = {
      paper: paperFromMedia(media, true, definition.documentType === 'OUTPATIENT_REGISTRATION_TICKET' ? 140 : 55),
    }
    if (definition.documentType === 'INFUSION_LABEL') {
      return {
        ...base,
        elements: [
          { id: 'title', type: 'text', xMm: 2, yMm: 2, widthMm: width - 4, heightMm: 6, text: definition.documentName, fontSize: 12, bold: true, align: 'CENTER' },
          { id: 'pat', type: 'text', xMm: 2, yMm: 9, widthMm: width - 28, heightMm: 6, template: '{{patientName}}  {{bedNo}}', fontSize: 10, bold: true },
          { id: 'time', type: 'text', xMm: width - 25, yMm: 9, widthMm: 23, heightMm: 6, template: '{{scheduledAtText}}', fontSize: 8, align: 'RIGHT' },
          { id: 'grp', type: 'text', xMm: 2, yMm: 16, widthMm: width - 4, heightMm: 16, template: '{{infusionGroupText}}', fontSize: 9, border: true },
          { id: 'route', type: 'text', xMm: 2, yMm: 34, widthMm: width - 31, heightMm: 6, template: '{{routeName}}  {{rateText}}', fontSize: 8 },
          { id: 'safe', type: 'text', xMm: 2, yMm: 41, widthMm: width - 31, heightMm: 5, template: '{{safetyFlagsText}}', fontSize: 8, bold: true },
          { id: 'bc', type: 'barcode', xMm: width - 28, yMm: Math.min(35, height - 14), widthMm: 26, heightMm: 12, path: 'barcode', showText: true },
        ],
      }
    }
    const textFields = fields.filter((field) => field.type !== 'barcode').slice(0, 5)
    return {
      ...base,
      elements: [
        { id: 'title', type: 'text', xMm: 2, yMm: 2, widthMm: width - 4, heightMm: 7, text: definition.documentName, fontSize: 13, bold: true, align: 'CENTER' },
        ...textFields.map((field, index) => ({
          id: `field_${index + 1}`, type: 'text', xMm: 2, yMm: 11 + index * 7,
          widthMm: width - 4, heightMm: 6, template: `${field.label}：{{${field.key}}}`, fontSize: 9,
        })),
      ],
    }
  }

  const patientFields = fields.filter((field) => field.group === '患者信息').slice(0, 6)
  const businessFields = fields.filter((field) => field.group !== '患者信息' && field.group !== '执行与追溯' && field.dataType !== 'LIST')
  const blocks: LayoutRecord[] = [
    { id: 'pat_grid', type: 'fieldGrid', columns: 2, fields: patientFields.map((field) => ({ id: `f_${field.key}`, label: field.label, path: field.key })) },
  ]
  const listField = fields.find((field) => field.dataType === 'LIST')
  if (listField && listField.itemFields?.length) {
    blocks.push({
      id: 'detail_tbl',
      type: 'table',
      path: listField.key,
      columns: listField.itemFields.slice(0, 5).map((sub, i) => ({
        id: `col_${i + 1}`, label: sub.label, path: sub.path, width: i === 0 ? 2 : 1,
      })),
    })
  }
  businessFields.slice(0, 6).forEach((field, idx) => {
    blocks.push({ id: `sec_${idx + 1}`, type: 'section', title: field.label, path: field.key })
  })
  const traceFields = fields.filter((field) => field.group === '执行与追溯')
  if (traceFields.length) {
    blocks.push({
      id: 'sign_bar', type: 'signature', leftLabel: traceFields[0].label, leftPath: traceFields[0].key,
      rightLabel: traceFields[1]?.label ?? '核对', rightPath: traceFields[1]?.key ?? '',
    })
  }
  return { paper: paperFromMedia(media, false), title: definition.documentName, blocks, footer: true }
}

export function resolveSampleValue(sampleData: Record<string, unknown>, key: string): string {
  if (!key) return ''
  const value = key.split('.').reduce<unknown>((current, part) => current && typeof current === 'object'
    ? (current as Record<string, unknown>)[part] : undefined, sampleData)
  if (Array.isArray(value)) {
    return value.map((item) => typeof item === 'object' && item != null
      ? Object.values(item as Record<string, unknown>).slice(0, 3).join(' ')
      : String(item)).join('；')
  }
  return value == null ? '' : String(value)
}

export function resolveTableCellSample(sampleData: Record<string, unknown>, tablePath: string, colPath: string, colTpl?: string): string {
  const rows = tablePath.split('.').reduce<unknown>((current, part) => current && typeof current === 'object'
    ? (current as Record<string, unknown>)[part] : undefined, sampleData)
  const first = Array.isArray(rows) && rows.length > 0 && typeof rows[0] === 'object' ? (rows[0] as Record<string, unknown>) : null
  if (colTpl) {
    return colTpl.replace(/\{\{([A-Za-z0-9_.-]+)(?:\|[A-Z0-9_]+)?}}/g, (_, k: string) => {
      if (first && k in first) return String(first[k] ?? '')
      return resolveSampleValue(sampleData, k)
    })
  }
  if (first && colPath in first) return String(first[colPath] ?? '')
  return resolveSampleValue(sampleData, colPath)
}

export function renderElementPreviewText(element: LayoutRecord, sampleData: Record<string, unknown>): string {
  const source = element.template != null ? String(element.template)
    : element.path ? `{{${String(element.path)}}}` : String(element.text ?? '')
  return source.replace(/\{\{([A-Za-z0-9_.-]+)(?:\|[A-Z0-9_]+)?}}/g, (_, key: string) => resolveSampleValue(sampleData, key))
}

export function extractTemplateField(value: string): string {
  return value.match(/\{\{([A-Za-z0-9_.-]+)(?:\|[A-Z0-9_]+)?}}/)?.[1] ?? ''
}
