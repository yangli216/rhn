import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { inpatientSystemEnumSample } from './inpatientSystemEnumSamples'
import { useFontSizePreference } from '../shared/preferences/useFontSizePreference'
import type { ClinicalContext } from '../shared/clinical/workContext'
import type { InpatientBed, InpatientEpisode } from '../shared/api/inpatientApi'
import type { Resident } from '../shared/model'
import type { RhnApi } from '../shared/rhnApi'
import { InpatientAdmissionWorkspace } from '../features/inpatient/InpatientWorkspace'

// 虚构数据:入院登记页的患者检索、科室/病区/床位和医保登记结果,供截图基线使用。
const resident: Resident = {
  id: 'res-1', healthRecordNo: 'HR0001001', fullName: '张建国', maskedNationalId: '3301********1234',
  gender: '1', genderText: '男', birthDate: '1962-04-12', deceased: false, createdAt: '2026-01-05T01:00:00Z',
  status: 'ACTIVE', version: 0, identifiers: [], phone: '13800001234',
}

const bed = (id: string, wardId: string, wardName: string, roomName: string, bedNo: string): InpatientBed => ({
  id, revision: 0, organizationId: 'org-1', departmentId: 'dept-1', departmentName: '内科', wardId, wardName,
  roomId: `room-${roomName}`, roomName, code: id, bedNo, bedType: 'PHYSICAL', genderRestriction: 'ANY',
  operationalStatus: 'AVAILABLE', displayStatus: 'AVAILABLE',
})
const beds = [bed('b1', 'ward-1', '内一病区', '301', '1床'), bed('b2', 'ward-1', '内一病区', '301', '2床'),
  bed('b3', 'ward-1', '内一病区', '302', '3床'), bed('b4', 'ward-2', '内二病区', '401', '1床')]

const unit = (id: string, name: string, sdOrgType: string) => ({ id, name, sdOrgType, sdOrgStatus: 'ACTIVE', virtual: false })

const episode = (patch: Partial<InpatientEpisode> = {}): InpatientEpisode => ({
  id: 'ep-1', revision: 0, episodeNo: 'ZY20261029001', status: 'ADMITTED', residentId: resident.id, residentName: resident.fullName,
  healthRecordNo: resident.healthRecordNo, gender: '1', organizationId: 'org-1', departmentId: 'dept-1', departmentName: '内科',
  admissionDepartmentId: 'dept-1', admissionDepartmentName: '内科', encounterId: 'enc-1', encounterNo: 'E001',
  wardId: 'ward-1', wardName: '内一病区', paymentMethodCode: 'BASIC_MEDICAL_INSURANCE',
  insuranceRegistration: { status: 'FAILED', message: '医保接口连接超时' }, admittedAt: '2026-10-29T09:00:00+08:00', ...patch,
})

const resolve = <T,>(value: T) => () => Promise.resolve(value)
const api = {
  residents: { search: resolve([resident]) },
  organization: { departments: resolve([unit('dept-1', '内科', 'CLINICAL_DEPARTMENT'), unit('dept-2', '外科', 'CLINICAL_DEPARTMENT'),
    unit('ward-1', '内一病区', 'NURSING_UNIT'), unit('ward-2', '内二病区', 'NURSING_UNIT')]) },
  inpatient: { bootstrap: resolve({ beds, episodes: [] }), admit: resolve(episode()),
    retryInsuranceRegistration: resolve(episode({ insuranceRegistration: { status: 'REGISTERED', insuranceVisitNo: 'YB2026102900123' } })) },
  dictionaries: { resolve: resolve([]), applicable: resolve([{ code: 'CASH', name: '现金',
    attributes: { TENDER_TYPE: 'CASH', PAYMENT_PRECISION: '0.01', ROUNDING_MODE: 'HALF_UP' } }]),
    systemEnum: (code: string) => Promise.resolve(inpatientSystemEnumSample(code)) },
} as unknown as RhnApi

const clinicalContext = { organization: { id: 'org-1', name: '示例医院' }, department: { id: 'dept-1', name: '内科' } } as ClinicalContext

/** 入院登记演示页:页面自带 mock api,检索与表单操作由使用者(或截图脚本)在页面上完成。 */
export function InpatientAdmissionSample() {
  useFontSizePreference()
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } }))
  return <main className="waiting-sample inpatient-orders-sample">
    <QueryClientProvider client={client}>
      <InpatientAdmissionWorkspace api={api} clinicalContext={clinicalContext} onNavigate={() => undefined} />
    </QueryClientProvider>
  </main>
}
