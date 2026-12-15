import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { InpatientBed, InpatientEpisode } from '../../shared/api/inpatientApi'
import type { RhnApi } from '../../shared/rhnApi'
import { InpatientAdmissionQueryWorkspace } from './InpatientWorkspace'
import { inpatientSystemEnumMock } from '../../test/inpatientSystemEnums'

const bedWard1: InpatientBed = {
  id: 'bed-1', revision: 0, organizationId: 'org-1', departmentId: 'dept-1', departmentName: '内科',
  wardId: 'ward-1', wardName: '内一病区', roomId: 'room-1', roomName: '101房', code: 'B01', bedNo: '01床',
  bedType: 'PHYSICAL', genderRestriction: 'ANY', operationalStatus: 'OCCUPIED', displayStatus: 'OCCUPIED',
}
const bedWard2: InpatientBed = {
  ...bedWard1, id: 'bed-2', departmentId: 'dept-2', departmentName: '外科',
  wardId: 'ward-2', wardName: '外一病区', roomId: 'room-2', roomName: '201房', code: 'B02', bedNo: '02床',
}

const sameName1Admitted: InpatientEpisode = {
  id: 'ep-1', revision: 0, episodeNo: 'IP20261215001', status: 'ADMITTED', residentId: 'res-1',
  residentName: '张三', healthRecordNo: 'HR0001', gender: '1', genderText: '男', birthDate: '1990-01-01',
  organizationId: 'org-1', departmentId: 'dept-1', departmentName: '内科', admissionDepartmentName: '内科',
  encounterId: 'enc-1', encounterNo: 'E001', wardId: 'ward-1', wardName: '内一病区',
  roomId: 'room-1', roomName: '101房', bedId: 'bed-1', bedNo: '01床',
  admittedAt: '2026-12-15T08:00:00+08:00', paymentMethodCode: 'BASIC_MEDICAL_INSURANCE',
  insuranceRegistration: { status: 'REGISTERED', insuranceVisitNo: 'YB001' },
}

const sameName1Discharged: InpatientEpisode = {
  ...sameName1Admitted, id: 'ep-1-old', episodeNo: 'IP20261001001', status: 'DISCHARGED',
  encounterId: 'enc-1-old', encounterNo: 'E001-OLD', bedId: undefined, bedNo: undefined,
  admittedAt: '2026-10-01T08:00:00+08:00', dischargedAt: '2026-10-08T10:00:00+08:00',
  insuranceRegistration: { status: 'FAILED', message: '历史医保超时' },
}

const sameName2Unassigned: InpatientEpisode = {
  ...sameName1Admitted, id: 'ep-2', episodeNo: 'IP20261215002', residentId: 'res-2',
  healthRecordNo: 'HR0002', encounterId: 'enc-2', encounterNo: 'E002',
  wardId: 'ward-2', wardName: '外一病区', departmentId: 'dept-2', departmentName: '外科', admissionDepartmentName: '外科',
  roomId: undefined, roomName: undefined, bedId: undefined, bedNo: undefined,
  insuranceRegistration: { status: 'NOT_REQUIRED' },
}

function makeApi(episodesAll: InpatientEpisode[]) {
  const bootstrap = vi.fn().mockImplementation((status: 'ACTIVE' | 'ALL', kw?: string) => {
    const base = status === 'ALL' ? episodesAll : episodesAll.filter((e) => e.status === 'ADMITTED')
    const filtered = kw ? base.filter((e) => e.residentName.includes(kw) || e.episodeNo.includes(kw) || e.healthRecordNo.includes(kw)) : base
    return Promise.resolve({ beds: [bedWard1, bedWard2], episodes: filtered })
  })
  return {
    inpatient: {
      bootstrap,
      retryInsuranceRegistration: vi.fn().mockResolvedValue(sameName1Discharged),
    },
    dictionaries: { systemEnum: inpatientSystemEnumMock() },
  } as unknown as RhnApi
}

describe('InpatientAdmissionQueryWorkspace', () => {
  it('displays healthRecordNo for same-name / repeat admissions and keeps discharged episodes read-only for insurance retry', async () => {
    const api = makeApi([sameName1Admitted, sameName1Discharged, sameName2Unassigned])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const ctx = { organization: { id: 'org-1', name: '县医院' }, department: { id: 'dept-1', name: '内科' } } as ClinicalContext
    render(<QueryClientProvider client={client}><InpatientAdmissionQueryWorkspace api={api} clinicalContext={ctx} /></QueryClientProvider>)

    await screen.findAllByText(/IP20261215001/)
    await userEvent.click(screen.getByRole('radio', { name: '全部登记' }))
    await screen.findByText(/IP20261001001/)

    const listRegion = screen.getByLabelText('登记记录')
    expect(listRegion.textContent).toContain('HR0001')
    expect(listRegion.textContent).toContain('HR0002')

    await userEvent.click(screen.getByText(/IP20261001001/))
    expect(await screen.findByText(/历史医保住院登记（2401）未完成：历史医保超时/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '重试医保登记' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '查看医嘱单' })).toBeInTheDocument()
  })

  it('shows pending keyword prompt before submit and offers empty-state shortcuts to view discharged or reset filters', async () => {
    const api = makeApi([sameName1Admitted, sameName1Discharged])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const ctx = { organization: { id: 'org-1', name: '县医院' }, department: { id: 'dept-1', name: '内科' } } as ClinicalContext
    render(<QueryClientProvider client={client}><InpatientAdmissionQueryWorkspace api={api} clinicalContext={ctx} /></QueryClientProvider>)

    await screen.findAllByText(/IP20261215001/)
    const input = screen.getByRole('searchbox', { name: '搜索入院登记' })
    await userEvent.type(input, 'IP20261001001')
    expect(screen.getByText(/关键词已修改为“IP20261001001”/)).toBeInTheDocument()
    expect(screen.getByText(/关键词待查询/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '立即查询' }))
    expect(await screen.findByText('没有匹配的登记记录')).toBeInTheDocument()
    expect(screen.queryByText(/关键词待查询/)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '查看全部登记（含已出院）' }))
    expect((await screen.findAllByText(/IP20261001001/)).length).toBeGreaterThan(0)
  })

  it('updates chip counts with ward filter and resets filters on organization switch', async () => {
    const api = makeApi([sameName1Admitted, sameName2Unassigned])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const ctx1 = { organization: { id: 'org-1', name: '县医院' }, department: { id: 'dept-1', name: '内科' } } as ClinicalContext
    const ctx2 = { organization: { id: 'org-2', name: '分院' }, department: { id: 'dept-9', name: '分院内科' } } as ClinicalContext

    const { rerender } = render(<QueryClientProvider client={client}><InpatientAdmissionQueryWorkspace api={api} clinicalContext={ctx1} /></QueryClientProvider>)
    await screen.findAllByText(/IP20261215001/)
    expect(screen.getByRole('button', { name: '未分床 (1)' })).toBeInTheDocument()

    await userEvent.click(screen.getByLabelText('病区筛选'))
    await userEvent.click(await screen.findByRole('option', { name: '内一病区' }))
    expect(screen.getByRole('button', { name: '未分床' })).toBeInTheDocument()

    const org2Ep: InpatientEpisode = { ...sameName1Admitted, id: 'ep-org2', episodeNo: 'IP-ORG2', organizationId: 'org-2', wardId: 'ward-9', wardName: '分院病区' }
    ;(api.inpatient.bootstrap as ReturnType<typeof vi.fn>).mockResolvedValue({ beds: [], episodes: [org2Ep] })
    rerender(<QueryClientProvider client={client}><InpatientAdmissionQueryWorkspace api={api} clinicalContext={ctx2} /></QueryClientProvider>)
    expect((await screen.findAllByText(/IP-ORG2/)).length).toBeGreaterThan(0)
  })

  it('warns and avoids auto-selecting another patient when URL episodeId is missing', async () => {
    const api = makeApi([sameName1Admitted])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const ctx = { organization: { id: 'org-1', name: '县医院' }, department: { id: 'dept-1', name: '内科' } } as ClinicalContext
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/inpatient/admission-query?episodeId=ep-does-not-exist']}>
          <Routes>
            <Route path="/inpatient/admission-query" element={<InpatientAdmissionQueryWorkspace api={api} clinicalContext={ctx} />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText(/未在当前机构全部住院记录中找到目标登记/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '张三' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '清空定位' }))
    expect(await screen.findByRole('heading', { name: '张三' })).toBeInTheDocument()
  })
})
