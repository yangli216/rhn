import type { ITemplateSchema } from '@yangl/canvas-editor'
import type { ClinicalDocumentType, ClinicalDocumentTypeField } from '../../shared/api/clinicalDocumentsApi'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import { businessToday, isoToBusinessWallTime } from '../../shared/businessTime'
import { age } from '../../shared/format'

/** Document categories in the order doctors work through an admission. */
export const inpatientDocumentCategories = [
  { value: 'ADMISSION', label: '入院' },
  { value: 'PROGRESS', label: '病程' },
  { value: 'COLLABORATION', label: '会诊与转科' },
  { value: 'DISCHARGE', label: '出院与死亡' },
] as const

const field = (id: string, label: string, type: 'text' | 'textarea' | 'date' = 'textarea',
  placeholder = `请输入${label}`, required = false, defaultValue?: string, readonly = false) => ({
  id, label, type, placeholder, required, defaultValue, readonly,
  width: type === 'textarea' ? 520 : 180,
})

/** Calendar date in the business time zone, so the record never shifts a day on a differently-zoned browser. */
function localDate(value?: string) {
  return value ? isoToBusinessWallTime(value).slice(0, 10) : businessToday()
}

function ageOf(birthDate?: string) {
  if (!birthDate) return ''
  const years = age(birthDate)
  return years >= 0 ? `${years}岁` : ''
}

function baseBlocks(episode: InpatientEpisode): ITemplateSchema['blocks'] {
  return [{
    type: 'fieldRow' as const,
    fields: [
      { ...field('patientName', '姓名', 'text', '', false, episode.residentName, true), width: 130 },
      { ...field('hospitalNo', '住院号', 'text', '', false, episode.episodeNo, true), width: 175 },
      { ...field('department', '科室', 'text', '', false, episode.departmentName, true), width: 110 },
    ],
  }, {
    type: 'fieldRow' as const,
    fields: [
      { ...field('bedNo', '床号', 'text', '', false, episode.bedNo ?? '', true), width: 70 },
      { ...field('gender', '性别', 'text', '', false,
        episode.gender === '1' ? '男' : episode.gender === '2' ? '女' : '未知', true), width: 55 },
      { ...field('age', '年龄', 'text', '', false, ageOf(episode.birthDate), true), width: 65 },
    ],
  }, {
    type: 'fieldRow' as const,
    fields: [
      { ...field('admittedAt', '入院日期', 'date', '', false, localDate(episode.admittedAt), true), width: 110 },
      { ...field('ward', '病区', 'text', '', false, episode.wardName ?? episode.departmentName, true), width: 135 },
    ],
  }]
}

function boundValue(binding: ClinicalDocumentTypeField['binding'], episode: InpatientEpisode) {
  if (binding === 'TODAY') return localDate()
  if (binding === 'ADMITTED_DATE') return localDate(episode.admittedAt)
  if (binding === 'DISCHARGED_DATE') return episode.dischargedAt ? localDate(episode.dischargedAt) : undefined
  return undefined
}

/** Builds the editor template for one server-defined document type, prefilled from the inpatient episode. */
export function createInpatientDocumentTemplate(
  type: ClinicalDocumentType,
  episode: InpatientEpisode,
  organizationName: string,
): ITemplateSchema {
  const blocks = baseBlocks(episode)
  for (const section of type.sections) {
    blocks.push({
      type: 'section' as const,
      title: section.title,
      blocks: section.fields.map((value) => {
        const bound = boundValue(value.binding, episode)
        return {
          type: 'paragraph' as const,
          segments: [{
            type: 'field' as const,
            field: field(value.id, value.label, value.type, value.placeholder || undefined, value.required,
              bound, value.readonly && bound !== undefined),
          }],
        }
      }),
    } as ITemplateSchema['blocks'][number])
  }
  return {
    version: type.templateVersion,
    id: type.templateId,
    name: type.name,
    description: `${organizationName}${type.name}`,
    layout: {
      pageSize: 'A4' as const,
      defaultFont: 'SimSun',
      defaultFontSize: 14,
      textareaWidth: 520,
      margins: [70, 88, 70, 88] as [number, number, number, number],
      pageDecorations: { variables: { hospitalName: organizationName, documentTitle: type.name } },
    },
    blocks,
  } as ITemplateSchema
}
