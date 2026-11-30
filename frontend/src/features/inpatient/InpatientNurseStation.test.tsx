import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { InpatientBed, InpatientEpisode, InpatientWardBoard as WardBoardValue } from '../../shared/api/inpatientApi'
import type { RhnApi } from '../../shared/rhnApi'
import { InpatientNurseStation } from './InpatientNurseStation'

vi.mock('./InpatientOrderWorkspace', () => ({
  InpatientOrderWorkspace: ({ episode, nurseArea }: { episode: InpatientEpisode; nurseArea: string }) =>
    <div>订单面板 {nurseArea} {episode.residentName}</div>,
}))
vi.mock('./InpatientNursingWorkspace', () => ({ InpatientNursingWorkspace: () => <div>护理记录面板</div> }))
vi.mock('./InpatientTemperatureChart', () => ({ InpatientTemperatureChartPanel: () => <div>体温单面板</div> }))
vi.mock('./InpatientShiftHandoffWorkspace', () => ({
  InpatientShiftHandoffWorkspace: ({ episodes }: { episodes: InpatientEpisode[] }) =>
    <div>交接班面板 {episodes.length} 位</div>,
}))

const clinicalContext = { organization: { id: 'org-1', name: '县医院' },
  department: { id: 'ward-1', name: '综合病区' } } as ClinicalContext

function makeEpisode(index: number, name: string, bedNo: string): InpatientEpisode {
  return {
    id: `episode-${index}`, revision: 0, episodeNo: `IP00${index}`, status: 'ADMITTED', residentId: `resident-${index}`,
    residentName: name, healthRecordNo: `HR00${index}`, gender: '1', organizationId: 'org-1',
    departmentId: 'ward-1', departmentName: '综合病区', encounterId: `encounter-${index}`, encounterNo: `E00${index}`,
    bedId: `bed-${index}`, bedNo, admittedAt: '2026-08-31T08:00:00+08:00',
  }
}

const episodes = [makeEpisode(1, '张三', '01床'), makeEpisode(2, '李四', '02床')]
const beds = [{
  id: 'bed-1', revision: 1, organizationId: 'org-1', departmentId: 'ward-1', departmentName: '综合病区',
  wardName: '综合病区', roomName: '101', code: 'B1', bedNo: '01床', bedType: 'PHYSICAL', genderRestriction: 'ANY',
  operationalStatus: 'AVAILABLE', displayStatus: 'OCCUPIED', episodeId: 'episode-1', residentName: '张三',
}, {
  id: 'bed-2', revision: 3, organizationId: 'org-1', departmentId: 'ward-1', departmentName: '综合病区',
  wardName: '综合病区', roomName: '101', code: 'B2', bedNo: '03床', bedType: 'PHYSICAL', genderRestriction: 'ANY',
  operationalStatus: 'AVAILABLE', displayStatus: 'AVAILABLE',
}, {
  id: 'bed-3', revision: 5, organizationId: 'org-1', departmentId: 'ward-1', departmentName: '综合病区',
  wardName: '综合病区', roomName: '101', code: 'B3', bedNo: '04床', bedType: 'PHYSICAL', genderRestriction: 'ANY',
  operationalStatus: 'BLOCKED', displayStatus: 'BLOCKED',
}] as InpatientBed[]

const board: WardBoardValue = {
  generatedAt: '2026-08-31T08:00:00+08:00', from: '2026-08-31T08:00:00+08:00', to: '2026-08-31T16:00:00+08:00',
  metrics: { patientCount: 2, specialCareCount: 0, pendingVerificationCount: 0, pendingTaskCount: 3,
    overdueTaskCount: 0, awaitingReceiptPatientCount: 0, awaitingReceiptBatchCount: 0, exceptionPatientCount: 1 },
  patients: episodes.map((value, index) => ({
    episodeId: value.id, encounterId: value.encounterId, residentId: value.residentId, residentName: value.residentName,
    episodeNo: value.episodeNo, bedNo: value.bedNo, wardName: '综合病区', admittedAt: value.admittedAt,
    pendingVerificationCount: 0, pendingTaskCount: index + 1, overdueTaskCount: 0, medicationTaskCount: 0,
    serviceTaskCount: 0, nursingTaskCount: 0, pendingDispatchCount: 0, awaitingReceiptCount: 0,
    deliveryDiscrepancyCount: 0, attentionLevel: 'PENDING', handoverSummary: '本班待执行',
  })),
} as WardBoardValue

const changeBedStatus = vi.fn().mockResolvedValue({})

function renderStation() {
  const api = {
    inpatient: {
      bootstrap: vi.fn().mockResolvedValue({ episodes, beds }),
      wardBoard: vi.fn().mockResolvedValue(board),
      changeBedStatus,
    },
  } as unknown as RhnApi
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><MemoryRouter>
    <InpatientNurseStation api={api} clinicalContext={clinicalContext} />
  </MemoryRouter></QueryClientProvider>)
  return api
}

const sectionTab = (name: string | RegExp) =>
  within(screen.getByRole('tablist', { name: '护士站页面' })).getByRole('tab', { name })

describe('InpatientNurseStation', () => {
  beforeEach(() => {
    changeBedStatus.mockClear()
    vi.stubGlobal('crypto', { randomUUID: () => 'cmd-1' })
  })

  it('shows ward-level pages without selecting a patient', async () => {
    renderStation()
    const tabs = await screen.findByRole('tablist', { name: '护士站页面' })
    expect(within(tabs).getAllByRole('tab').map((tab) => tab.querySelector('strong')?.textContent))
      .toEqual(['在院患者', '病区总览', '交接班'])
    expect(await screen.findByRole('table', { name: '在院患者' })).toBeInTheDocument()
    expect(screen.queryByText('病区床位管理')).not.toBeInTheDocument()

    await userEvent.click(sectionTab(/交接班/))
    expect(await screen.findByText('交接班面板 2 位')).toBeInTheDocument()

    await userEvent.click(sectionTab('病区总览'))
    expect(await screen.findByRole('group', { name: '病区运行摘要' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /02床.*李四/ })).toBeInTheDocument()
    expect(screen.getByText('病区床位板')).toBeInTheDocument()
  })

  it('keeps ward pages out of the patient secondary tabs and opens a patient from the ward board', async () => {
    renderStation()
    await userEvent.click(await screen.findByRole('tab', { name: '病区总览' }))
    await userEvent.click(await screen.findByRole('button', { name: /02床.*李四/ }))

    const secondary = await screen.findByRole('tablist', { name: '护士站工作区' })
    expect(within(secondary).getAllByRole('tab').map((tab) => tab.querySelector('strong')?.textContent))
      .toEqual(['执行任务', '药品签收与退回', '护理记录', '体温单'])
    expect(await screen.findByText('订单面板 EXECUTION 李四')).toBeInTheDocument()
    // 一级页签在患者工作区下仍可见，切走再切回保留已选患者。
    await userEvent.click(sectionTab(/交接班/))
    expect(await screen.findByText('交接班面板 2 位')).toBeInTheDocument()
    await userEvent.click(sectionTab(/在院患者/))
    expect(await screen.findByText('订单面板 EXECUTION 李四')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: '体温单' }))
    expect(screen.getByText('体温单面板')).toBeInTheDocument()
  })

  it('opens a patient from the bed board', async () => {
    renderStation()
    await userEvent.click(await screen.findByRole('tab', { name: '病区总览' }))
    const bedBoard = (await screen.findByText('病区床位板')).closest('.inpatient-bed-board') as HTMLElement
    await userEvent.click(within(bedBoard).getByRole('button', { name: /01床.*张三/ }))
    expect(await screen.findByText('订单面板 EXECUTION 张三')).toBeInTheDocument()
  })

  it('returns focus to the active page tab after keyboard switching', async () => {
    renderStation()
    await userEvent.click(await screen.findByRole('tab', { name: /在院患者/ }))
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(sectionTab('病区总览')).toHaveFocus())
    expect(await screen.findByRole('group', { name: '病区运行摘要' })).toBeInTheDocument()
  })

  it('blocks and releases beds from the overview', async () => {
    renderStation()
    await userEvent.click(await screen.findByRole('tab', { name: '病区总览' }))
    await userEvent.click(await screen.findByRole('button', { name: '封床' }))
    await waitFor(() => expect(changeBedStatus).toHaveBeenCalledWith('bed-2', expect.objectContaining({
      expectedRevision: 3, status: 'BLOCKED', reason: '人工封床' })))
    await userEvent.click(screen.getByRole('button', { name: '恢复' }))
    await waitFor(() => expect(changeBedStatus).toHaveBeenCalledWith('bed-3', expect.objectContaining({
      expectedRevision: 5, status: 'AVAILABLE', reason: '恢复床位使用' })))
  })

  it('switches physical wards inside the station when a nursing unit manages multiple wards', async () => {
    const multiEpisodes = [
      { ...makeEpisode(1, '张三', '01床'), wardId: 'w-1', wardName: '综合一病区' },
      { ...makeEpisode(2, '李四', '02床'), wardId: 'w-2', wardName: '综合二病区' },
    ]
    const multiBeds = [
      { ...beds[0], wardId: 'w-1', wardName: '综合一病区' },
      { ...beds[1], wardId: 'w-2', wardName: '综合二病区' },
    ] as InpatientBed[]
    const api = {
      inpatient: {
        bootstrap: vi.fn().mockResolvedValue({ episodes: multiEpisodes, beds: multiBeds }),
        wardBoard: vi.fn().mockResolvedValue({
          ...board,
          patients: [
            { ...board.patients[0], wardName: '综合一病区' },
            { ...board.patients[1], wardName: '综合二病区' },
          ],
        }),
        admissionOptions: vi.fn().mockResolvedValue({
          clinicalDepartments: [],
          wards: [
            { id: 'w-1', code: 'W1', name: '综合一病区', nursingDepartmentId: 'ward-1', nursingDepartmentName: '综合病区', clinicalDepartmentIds: [], sortOrder: 10 },
            { id: 'w-2', code: 'W2', name: '综合二病区', nursingDepartmentId: 'ward-1', nursingDepartmentName: '综合病区', clinicalDepartmentIds: [], sortOrder: 20 },
          ],
        }),
        changeBedStatus,
      },
    } as unknown as RhnApi
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(<QueryClientProvider client={client}><MemoryRouter>
      <InpatientNurseStation api={api} clinicalContext={{
        organization: { id: 'org-1', name: '县医院' },
        department: { id: 'ward-1', name: '综合病区', sdDepartmentProperty: 'NURSING' },
      } as ClinicalContext} />
    </MemoryRouter></QueryClientProvider>)

    expect(await screen.findByText('张三')).toBeInTheDocument()
    expect(screen.getByText('李四')).toBeInTheDocument()

    await userEvent.click(await screen.findByRole('combobox', { name: '切换病区' }))
    await userEvent.click(await screen.findByRole('option', { name: '综合二病区' }))

    await waitFor(() => {
      expect(screen.queryByText('张三')).not.toBeInTheDocument()
      expect(screen.getByText('李四')).toBeInTheDocument()
    })
  })
})
