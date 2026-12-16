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
vi.mock('./InpatientNursingWorkspace', () => ({ InpatientNursingWorkspace: () => <div>护理记录面板</div>,
  NURSING_RISK_FLAG_DICTIONARY: 'RISK' }))
vi.mock('./InpatientTemperatureChart', () => ({ InpatientTemperatureChartPanel: () => <div>体温单面板</div> }))
const clinicalContext = { organization: { id: 'org-1', name: '县医院' },
  department: { id: 'ward-1', name: '综合病区', sdDepartmentProperty: 'NURSING' } } as ClinicalContext

function makeEpisode(index: number, name: string, bedNo: string): InpatientEpisode {
  return {
    id: `episode-${index}`, revision: 0, episodeNo: `IP00${index}`, status: 'ADMITTED', residentId: `resident-${index}`,
    residentName: name, healthRecordNo: `HR00${index}`, gender: '1', organizationId: 'org-1',
    departmentId: 'ward-1', departmentName: '综合病区', wardId: 'ward-location-1', encounterId: `encounter-${index}`, encounterNo: `E00${index}`,
    bedId: `bed-${index}`, bedNo, admittedAt: '2026-08-31T08:00:00+08:00',
  }
}

const episodes = [makeEpisode(1, '张三', '01床'), makeEpisode(2, '李四', '02床')]
const beds = [{
  id: 'bed-1', revision: 1, organizationId: 'org-1', departmentId: 'ward-1', departmentName: '综合病区',
  wardId: 'ward-location-1', wardName: '综合病区', roomName: '101', code: 'B1', bedNo: '01床', bedType: 'PHYSICAL', genderRestriction: 'ANY',
  operationalStatus: 'AVAILABLE', displayStatus: 'OCCUPIED', episodeId: 'episode-1', residentName: '张三',
}, {
  id: 'bed-2', revision: 3, organizationId: 'org-1', departmentId: 'ward-1', departmentName: '综合病区',
  wardId: 'ward-location-1', wardName: '综合病区', roomName: '101', code: 'B2', bedNo: '03床', bedType: 'PHYSICAL', genderRestriction: 'ANY',
  operationalStatus: 'AVAILABLE', displayStatus: 'AVAILABLE',
}, {
  id: 'bed-3', revision: 5, organizationId: 'org-1', departmentId: 'ward-1', departmentName: '综合病区',
  wardId: 'ward-location-1', wardName: '综合病区', roomName: '101', code: 'B3', bedNo: '04床', bedType: 'PHYSICAL', genderRestriction: 'ANY',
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
    pharmacy: { wardMedicationReturns: vi.fn().mockResolvedValue([]) },
    dictionaries: { resolve: vi.fn().mockResolvedValue([]) },
    inpatient: {
      shiftHandoffs: vi.fn().mockResolvedValue([]),
      bootstrap: vi.fn().mockResolvedValue({ episodes, beds }),
      wardBoard: vi.fn().mockResolvedValue(board),
      changeBedStatus,
      admissionOptions: vi.fn().mockResolvedValue({ wards: [{ id: 'ward-location-1', name: '综合病区', nursingDepartmentId: 'ward-1' }] }),
      previewWardPrint: vi.fn().mockResolvedValue({ document: { token: 'preview-token', rows: [], shiftText: '白班',
        wardName: '综合病区', categoryText: '口服', unclassifiedCount: 0 },
        template: { templateVersionId: '1', templateName: '护士执行单', mediaName: 'A4' } }),
      nursingPrintRecords: vi.fn().mockResolvedValue([]),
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

  it('opens ward printing without a selected patient and prevents generating an empty sheet', async () => {
    const api = renderStation()
    await userEvent.click(await screen.findByRole('button', { name: '病区执行打印' }))
    const dialog = await screen.findByRole('dialog', { name: '病区执行打印' })
    expect(await within(dialog).findByText('当前筛选范围内无可打印任务')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '生成 PDF' })).toBeDisabled()
    expect(api.inpatient.previewWardPrint).toHaveBeenCalledWith('ward-location-1', expect.objectContaining({ category: 'ORAL' }))
  })

  it('requires a fresh preview after a refresh fails even when a printable sheet was cached', async () => {
    const api = renderStation()
    const sheet = { document: { token: 'snapshot', rows: [{ taskId: 't1', itemName: '测试药品' }] },
      template: { templateVersionId: '1', templateName: '护士执行单' } } as Awaited<ReturnType<typeof api.inpatient.previewWardPrint>>
    vi.mocked(api.inpatient.previewWardPrint).mockResolvedValueOnce(sheet)
      .mockRejectedValueOnce(new Error('预览刷新失败')).mockResolvedValueOnce(sheet)
    await userEvent.click(await screen.findByRole('button', { name: '病区执行打印' }))
    const dialog = within(await screen.findByRole('dialog', { name: '病区执行打印' }))
    expect(await dialog.findByText('测试药品')).toBeInTheDocument()
    const generate = dialog.getByRole('button', { name: '生成 PDF' })
    expect(generate).toBeEnabled()
    await userEvent.click(dialog.getByRole('button', { name: '刷新预览' }))
    await waitFor(() => expect(dialog.queryByText('测试药品')).not.toBeInTheDocument())
    expect(generate).toBeDisabled()
    await userEvent.click(dialog.getByRole('button', { name: '刷新预览' }))
    expect(await dialog.findByText('测试药品')).toBeInTheDocument()
    expect(generate).toBeEnabled()
  })

  it('shows ward-level pages without selecting a patient', async () => {
    renderStation()
    const tabs = await screen.findByRole('tablist', { name: '护士站页面' })
    expect(within(tabs).getAllByRole('tab').map((tab) => tab.querySelector('strong')?.textContent))
      .toEqual(['在院患者', '病区总览', '交接班'])
    expect(await screen.findByRole('table', { name: '在院患者' })).toBeInTheDocument()
    expect(screen.queryByText('病区床位管理')).not.toBeInTheDocument()

    await userEvent.click(sectionTab(/交接班/))
    expect(await screen.findByRole('heading', { name: '病区交接班' })).toBeInTheDocument()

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
      .toEqual(['执行任务', '药品签收与退回', '医嘱单', '护理记录', '体温单'])
    expect(await screen.findByText('订单面板 EXECUTION 李四')).toBeInTheDocument()
    // 一级页签在患者工作区下仍可见，切走再切回保留已选患者。
    await userEvent.click(sectionTab(/交接班/))
    expect(await screen.findByRole('heading', { name: '病区交接班' })).toBeInTheDocument()
    await userEvent.click(sectionTab(/在院患者/))
    expect(await screen.findByText('订单面板 EXECUTION 李四')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: '体温单' }))
    expect(screen.getByText('体温单面板')).toBeInTheDocument()
  })

  it('opens the correct patient from handoff, then refreshes tasks while preserving the draft', async () => {
    const api = renderStation()
    vi.mocked(api.inpatient.wardBoard).mockResolvedValue({ ...board, patients: board.patients.map((patient, index) =>
      ({ ...patient, awaitingReceiptCount: index, overdueTaskCount: 1 - index })) })
    await userEvent.click(await screen.findByRole('tab', { name: /交接班/ }))
    await userEvent.click(await screen.findByRole('button', { name: '新建本班交班' }))
    await userEvent.type(screen.getByLabelText('病区摘要'), '未完成摘要')
    await userEvent.click(await screen.findByRole('button', { name: '核对药品交接' }))
    expect(await screen.findByText('订单面板 MEDICATION 李四')).toBeInTheDocument()
    vi.mocked(api.inpatient.wardBoard).mockResolvedValue(board)
    await userEvent.click(screen.getByRole('button', { name: '返回交接班' }))
    expect(await screen.findByLabelText('病区摘要')).toHaveValue('未完成摘要')
    expect(await screen.findByText('当前在院患者暂无上述待办')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '核对药品交接' })).not.toBeInTheDocument()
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

  it('clears out-of-scope selected patient when switching wards, refreshes on overview tab, and shows BedBoard empty state', async () => {
    const wardBoard = vi.fn().mockResolvedValue(board)
    const api = {
      inpatient: {
        bootstrap: vi.fn().mockResolvedValue({
          beds: [],
          episodes: [
            { ...makeEpisode(1, '张三', '01床'), id: 'ep-w1', wardId: 'w-1', wardName: '综合一病区' },
            { ...makeEpisode(2, '李四', '02床'), id: 'ep-w2', wardId: 'w-2', wardName: '综合二病区', bedId: undefined, bedNo: undefined },
          ],
        }),
        wardBoard,
        admissionOptions: vi.fn().mockResolvedValue({
          clinicalDepartments: [],
          wards: [
            { id: 'w-1', code: 'W1', name: '综合一病区', nursingDepartmentId: 'ward-1', nursingDepartmentName: '综合病区', clinicalDepartmentIds: [], sortOrder: 10 },
            { id: 'w-2', code: 'W2', name: '综合二病区', nursingDepartmentId: 'ward-1', nursingDepartmentName: '综合病区', clinicalDepartmentIds: [], sortOrder: 20 },
          ],
        }),
        orders: vi.fn().mockResolvedValue([]),
        tasks: vi.fn().mockResolvedValue([]),
        executions: vi.fn().mockResolvedValue([]),
      },
    } as unknown as RhnApi
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(<QueryClientProvider client={client}><MemoryRouter>
      <InpatientNurseStation api={api} clinicalContext={{
        organization: { id: 'org-1', name: '县医院' },
        department: { id: 'ward-1', name: '综合病区', sdDepartmentProperty: 'NURSING' },
      } as ClinicalContext} />
    </MemoryRouter></QueryClientProvider>)

    await userEvent.click(await screen.findByText('张三'))
    expect(await screen.findByRole('button', { name: '转床' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('tab', { name: '病区总览' }))
    expect(await screen.findByText('当前病区暂无床位')).toBeInTheDocument()
    await waitFor(() => expect(wardBoard.mock.calls.length).toBeGreaterThanOrEqual(2))

    await userEvent.click(await screen.findByRole('combobox', { name: '切换病区' }))
    await userEvent.click(await screen.findByRole('option', { name: '综合二病区' }))
    await userEvent.click(screen.getByRole('tab', { name: /在院患者/ }))
    expect(screen.queryByRole('button', { name: '转床' })).not.toBeInTheDocument()
    expect(await screen.findByText('李四')).toBeInTheDocument()
  })

  it('shows ward footer summary bar, bed status filter, quick empty-bed assign and per-bed identity print', async () => {
    const unassignedEpisode: InpatientEpisode = {
      ...makeEpisode(3, '王五', ''),
      bedId: undefined,
      bedNo: undefined,
      nursingLevelCode: 'LEVEL_I',
      admittedAt: new Date().toISOString(),
    }
    const api = {
      pharmacy: { wardMedicationReturns: vi.fn().mockResolvedValue([]) },
      dictionaries: { resolve: vi.fn().mockResolvedValue([]) },
      inpatient: {
        shiftHandoffs: vi.fn().mockResolvedValue([]),
        bootstrap: vi.fn().mockResolvedValue({ episodes: [...episodes, unassignedEpisode], beds }),
        wardBoard: vi.fn().mockResolvedValue(board),
        changeBedStatus,
        admissionOptions: vi.fn().mockResolvedValue({ wards: [{ id: 'ward-location-1', name: '综合病区', nursingDepartmentId: 'ward-1' }] }),
        previewIdentityPrint: vi.fn().mockResolvedValue({
          document: { token: 'id-token', residentName: '张三' },
          template: { templateVersionId: 'tpl-1', templateName: '腕带' },
        }),
        nursingPrintRecords: vi.fn().mockResolvedValue([]),
        assignBed: vi.fn().mockResolvedValue({ ...unassignedEpisode, bedId: 'bed-2', bedNo: '03床' }),
      },
    } as unknown as RhnApi
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(<QueryClientProvider client={client}><MemoryRouter>
      <InpatientNurseStation api={api} clinicalContext={clinicalContext} />
    </MemoryRouter></QueryClientProvider>)

    await userEvent.click(await screen.findByRole('tab', { name: '病区总览' }))
    const footerBar = await screen.findByRole('region', { name: '病区床位与护理分级统计' })
    expect(footerBar).toHaveTextContent('在床 1')
    expect(footerBar).toHaveTextContent('空床 1')
    expect(footerBar).toHaveTextContent('未分床 1')
    expect(footerBar).toHaveTextContent('一级 1')

    await userEvent.click(screen.getByRole('radio', { name: '空床 (1)' }))
    expect(screen.getByText('03床')).toBeInTheDocument()
    expect(screen.queryByText('01床')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '分床' }))
    expect(await screen.findByRole('dialog', { name: '分配床位' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '取消' }))

    await userEvent.click(screen.getByRole('radio', { name: '全部 (3)' }))
    await userEvent.click(screen.getByRole('button', { name: '打印腕带与床头卡 01床' }))
    expect(await screen.findByRole('dialog', { name: '腕带与床头卡' })).toBeInTheDocument()
  })
})
