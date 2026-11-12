import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compileTemplate } from '@yangl/canvas-editor/dist/canvas-editor.es.js'
import type { ClinicalDocumentType } from '../../shared/api/clinicalDocumentsApi'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import { createInpatientDocumentTemplate, inpatientDocumentCategories } from './InpatientMedicalRecordTemplates'

/** The catalog the backend serves; every type in it must compile in the editor. */
const documentTypes = (JSON.parse(readFileSync(resolve(process.cwd(),
  '../backend/rhn-health-core/src/main/resources/clinical-documents/document-types.json'), 'utf8')) as {
  types: ClinicalDocumentType[]
}).types
const typeOf = (code: string) => documentTypes.find((item) => item.code === code)!

const episode: InpatientEpisode = {
  id: '100', revision: 0, episodeNo: 'IP202608300001', status: 'ADMITTED',
  residentId: '200', residentName: '住院模板测试居民', healthRecordNo: 'HR001', gender: '2',
  birthDate: '1988-02-03', organizationId: '300', departmentId: '400', departmentName: '综合病区',
  encounterId: '500', encounterNo: 'IPE202608300001', bedId: '600', bedNo: '01床',
  admittedAt: '2026-08-30T08:00:00+08:00',
}

describe('住院 Canvas Editor 病历模板', () => {
  it.each(documentTypes)('可编译 $name 模板并携带住院上下文', (type) => {
    const schema = createInpatientDocumentTemplate(type, episode, '基层医疗机构')
    const data = compileTemplate(schema)

    expect(schema.id).toBe(type.templateId)
    expect(schema.version).toBe(type.templateVersion)
    expect(data.main.length).toBeGreaterThan(10)
    expect(JSON.stringify(data.main)).toContain('住院模板测试居民')
    expect(JSON.stringify(data.main)).toContain('IP202608300001')
  })

  it('places every catalog type in a category the workspace shows', () => {
    const categories = inpatientDocumentCategories.map((item) => item.value as string)
    expect(documentTypes.filter((type) => !categories.includes(type.category))).toEqual([])
  })

  it('locks patient context and provides the required doctor-facing sections', () => {
    const serialized = JSON.stringify(createInpatientDocumentTemplate(
      typeOf('INPATIENT_ADMISSION_RECORD'), episode, '基层医疗机构'))

    expect(serialized).toContain('"id":"patientName"')
    expect(serialized).toContain('"readonly":true')
    expect(serialized).toContain('诊断分析与鉴别诊断')
    expect(serialized).toContain('辅助检查')
    expect(serialized).toContain('"id":"chiefComplaint"')
    expect(serialized).toContain('"required":true')
  })

  it('gives every progress-note template a recording date and clinically useful structure', () => {
    const firstSchema = JSON.stringify(createInpatientDocumentTemplate(
      typeOf('INPATIENT_FIRST_PROGRESS_NOTE'), episode, '基层医疗机构'))
    const dailySchema = JSON.stringify(createInpatientDocumentTemplate(
      typeOf('INPATIENT_DAILY_PROGRESS_NOTE'), episode, '基层医疗机构'))

    expect(firstSchema).toContain('"id":"recordedAt"')
    expect(firstSchema).toContain('诊断依据与鉴别诊断')
    expect(firstSchema).toContain('病情与风险评估')
    expect(dailySchema).toContain('"id":"recordedAt"')
    expect(dailySchema).toContain('治疗反应与医嘱调整')
    expect(dailySchema).toContain('沟通记录')
  })

  it('prefills bound dates and locks the discharge date only once the patient is discharged', () => {
    const discharge = typeOf('INPATIENT_DISCHARGE_RECORD')
    const fieldOf = (schema: unknown, id: string) => {
      const match = JSON.stringify(schema).match(new RegExp(`\\{"id":"${id}"[^}]*\\}`))
      return match ? JSON.parse(match[0]) as { defaultValue?: string; readonly: boolean } : undefined
    }
    const admitted = createInpatientDocumentTemplate(discharge, episode, '基层医疗机构')
    const discharged = createInpatientDocumentTemplate(discharge,
      { ...episode, dischargedAt: '2026-09-03T10:00:00+08:00' }, '基层医疗机构')

    expect(fieldOf(admitted, 'admissionDate')).toMatchObject({ defaultValue: '2026-08-30', readonly: true })
    expect(fieldOf(admitted, 'dischargeDate')).toMatchObject({ readonly: false })
    expect(fieldOf(admitted, 'dischargeDate')?.defaultValue).toBeUndefined()
    expect(fieldOf(discharged, 'dischargeDate')).toMatchObject({ defaultValue: '2026-09-03', readonly: true })
  })
})
