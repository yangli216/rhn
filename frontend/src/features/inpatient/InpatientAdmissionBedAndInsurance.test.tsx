import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { InpatientBed, InpatientEpisode } from '../../shared/api/inpatientApi'
import type { Resident } from '../../shared/model'
import type { RhnApi } from '../../shared/rhnApi'
import { AssignBedDialog, BedBoard, EpisodeDetail, InpatientAdmissionQueryWorkspace, InpatientAdmissionWorkspace } from './InpatientWorkspace'
import { inpatientSystemEnumMock } from '../../test/inpatientSystemEnums'

const resident: Resident = {
  id: 'resident-1', healthRecordNo: 'HR0001', fullName: '张三', maskedNationalId: '3301********1234',
  gender: '1', birthDate: '1990-01-01', deceased: false, createdAt: '2026-08-29T01:00:00Z',
  status: 'ACTIVE', version: 0, identifiers: [], phone: '13900000001',
}
const bed = (id: string, wardId: string, wardName: string, bedNo: string): InpatientBed => ({
  id, revision: 0, organizationId: 'org-1', departmentId: 'dept-1', departmentName: '内科',
  wardId, wardName, roomId: 'room-1', roomName: '一病室', code: id, bedNo, bedType: 'PHYSICAL',
  genderRestriction: 'ANY', operationalStatus: 'AVAILABLE', displayStatus: 'AVAILABLE',
})
const beds = [bed('bed-1', 'ward-1', '内一病区', '01床'), bed('bed-2', 'ward-2', '内二病区', '08床')]
const unit = (id: string, name: string, sdOrgType: string, sdOrgStatus = 'ACTIVE') =>
  ({ id, name, sdOrgType, sdOrgStatus, virtual: false })
const episode = (patch: Partial<InpatientEpisode> = {}): InpatientEpisode => ({
  id: 'episode-1', revision: 3, episodeNo: 'IP20261029001', status: 'ADMITTED', residentId: resident.id,
  residentName: resident.fullName, healthRecordNo: resident.healthRecordNo, gender: '1', organizationId: 'org-1',
  departmentId: 'dept-1', departmentName: '内科', admissionDepartmentId: 'dept-1', admissionDepartmentName: '内科',
  encounterId: 'enc-1', encounterNo: 'E1', wardId: 'ward-1', wardName: '内一病区', paymentMethodCode: 'BASIC_MEDICAL_INSURANCE',
  admittedAt: '2026-10-29T08:00:00+08:00', ...patch,
})
const clinicalContext = { organization: { id: 'org-1', name: '县医院' }, department: { id: 'dept-1', name: '内科' } } as ClinicalContext

function renderPage(inpatient: Record<string, unknown>, client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })) {
  const api = { inpatient: { bootstrap: vi.fn().mockResolvedValue({ beds, episodes: [] }), ...inpatient },
    residents: { search: vi.fn().mockResolvedValue([resident]) },
    organization: { departments: vi.fn().mockResolvedValue([
      unit('dept-1', '内科', 'CLINICAL_DEPARTMENT'), unit('dept-x', '停用科室', 'CLINICAL_DEPARTMENT', 'INACTIVE'),
      unit('ward-1', '内一病区', 'NURSING_UNIT'), unit('ward-2', '内二病区', 'NURSING_UNIT')]) },
    dictionaries: { resolve: vi.fn().mockResolvedValue([]), applicable: vi.fn().mockResolvedValue([]),
      systemEnum: inpatientSystemEnumMock() },
  } as unknown as RhnApi
  vi.stubGlobal('crypto', { randomUUID: () => 'command-1' })
  render(<QueryClientProvider client={client}><InpatientAdmissionWorkspace api={api} clinicalContext={clinicalContext} /></QueryClientProvider>)
  return api
}

async function pick(label: string, option: string | RegExp) {
  await userEvent.click(screen.getByLabelText(label))
  await userEvent.click(screen.getByRole('option', { name: option }))
}

async function fillRequired(payment: string) {
  await userEvent.type(await screen.findByLabelText('患者姓名、证件或卡号'), '330102199001011234')
  await userEvent.click(screen.getByRole('button', { name: '查询' }))
  await screen.findByRole('button', { name: '重新选择' })
  await pick('入院途径', '直接入院')
  await pick('护理级别', '二级护理')
  await pick('付费方式', payment)
}

describe('入院登记:床位可选与医保登记', () => {
  it('keeps input Enter local, focuses missing fields and submits only from the confirmation button', async () => {
    const admit = vi.fn(() => new Promise<InpatientEpisode>(() => {}))
    renderPage({ admit })
    const submit = await screen.findByRole('button', { name: '确认入院登记' })
    await userEvent.click(submit)
    const search = screen.getByLabelText('患者姓名、证件或卡号')
    expect(search).toHaveFocus()
    await userEvent.type(search, '330102199001011234{Enter}')
    await screen.findByRole('button', { name: '重新选择' })
    await pick('入院科室', '内科')
    await pick('入院病区', '内一病区')
    await userEvent.click(screen.getByLabelText('快捷预交金'))
    await userEvent.keyboard('{Enter}')
    const name = screen.getByLabelText('联系人姓名')
    await userEvent.click(name)
    await userEvent.keyboard('{Enter}家属')
    await userEvent.click(submit)
    expect(screen.getByLabelText('与患者关系')).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: '请填写联系电话' }))
    expect(screen.getByLabelText('联系电话')).toHaveFocus()
    await userEvent.clear(name)
    expect(screen.queryByText(/请补齐以下/)).not.toBeInTheDocument()
    expect(screen.queryByText('请填写联系电话')).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('登记备注'), '一{Enter}二')
    expect(screen.getByLabelText('登记备注')).toHaveValue('一\n二')
    expect(admit).not.toHaveBeenCalled()
    submit.focus()
    await userEvent.keyboard('{Enter}{Enter}')
    await waitFor(() => expect(admit).toHaveBeenCalledTimes(1))
    expect(submit).toBeDisabled()
  })

  it('resets edited forms only after confirmation and allows quick reselection without edits', async () => {
    renderPage({})
    await userEvent.type(await screen.findByLabelText('患者姓名、证件或卡号'), '330102199001011234{Enter}')
    await userEvent.click(await screen.findByRole('button', { name: '重新选择' }))
    expect(screen.getByLabelText('患者姓名、证件或卡号')).toHaveFocus()
    await userEvent.type(screen.getByLabelText('登记备注'), '备注')
    await userEvent.click(screen.getByRole('button', { name: '重置表单' }))
    await userEvent.click(screen.getByRole('button', { name: '确认重置' }))
    expect(screen.getByLabelText('登记备注')).toHaveValue('')
    expect(screen.getByLabelText('患者姓名、证件或卡号')).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: '重置表单' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('requires department and ward, lists only the ward beds and clears the bed when the ward changes', async () => {
    const admit = vi.fn().mockResolvedValue(episode({ bedId: 'bed-1', bedNo: '01床', roomName: '一病室' }))
    renderPage({ admit })
    await fillRequired('自费')
    expect(screen.getByLabelText('床位')).toBeDisabled()
    // 未选科室与病区时不静默禁用，点击提交给出明确缺失项提示（AC5）
    await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))
    expect(screen.getByLabelText('入院科室')).toHaveFocus()
    expect(screen.getByRole('button', { name: '请选择入院科室' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '请选择入院病区' }))
    expect(screen.getByLabelText('入院病区')).toHaveFocus()
    expect(admit).not.toHaveBeenCalled()
    await userEvent.click(screen.getByLabelText('入院科室'))
    expect(screen.queryByRole('option', { name: '停用科室' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('option', { name: '内科' }))
    expect(screen.queryByRole('button', { name: '请选择入院科室' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '请选择入院病区' })).toBeInTheDocument()
    await pick('入院病区', '内一病区')
    expect(screen.queryByText(/请补齐以下/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认入院登记' })).toBeEnabled()
    expect(screen.getByText(/暂不分床，待后续分配/)).toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('床位'))
    expect(screen.getByRole('option', { name: '暂不分床' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /08床/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('option', { name: /01床/ }))
    expect(screen.getByText(/内科 · 内一病区 · 占用 一病室 01床 · 自费/)).toBeInTheDocument()
    await pick('入院病区', '内二病区')
    expect(screen.getByLabelText('床位')).toHaveTextContent('暂不分床')
    await pick('入院病区', '内一病区')
    await pick('床位', /01床/)
    await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))
    await waitFor(() => expect(admit).toHaveBeenCalledWith(expect.objectContaining({
      admissionDepartmentId: 'dept-1', wardId: 'ward-1', bedId: 'bed-1' })))
  })

  it('admits without a bed and shows insurance failure with a retry that refreshes the result', async () => {
    const admit = vi.fn().mockResolvedValue(episode({ insuranceRegistration: { status: 'FAILED', message: '医保接口超时' } }))
    const retryInsuranceRegistration = vi.fn().mockResolvedValue(episode({
      insuranceRegistration: { status: 'REGISTERED', insuranceVisitNo: 'YB123456', registeredAt: '2026-10-29T08:05:00+08:00' } }))
    renderPage({ admit, retryInsuranceRegistration })
    await fillRequired('基本医疗保险')
    await pick('入院科室', '内科')
    await pick('入院病区', '内一病区')
    await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))
    await waitFor(() => expect(admit).toHaveBeenCalledWith(expect.not.objectContaining({ bedId: expect.any(String) })))
    expect(await screen.findByText(/未分床，待分配/)).toBeInTheDocument()
    expect(screen.getByText(/医保住院登记失败：医保接口超时/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重试医保登记' }))
    expect(await screen.findByText('YB123456')).toBeInTheDocument()
    expect(retryInsuranceRegistration).toHaveBeenCalledWith('episode-1')
    expect(screen.queryByRole('button', { name: '重试医保登记' })).not.toBeInTheDocument()
  })

  it('does not block registration when no bed is available', async () => {
    renderPage({ bootstrap: vi.fn().mockResolvedValue({ beds: [], episodes: [] }) })
    await fillRequired('自费')
    await pick('入院科室', '内科')
    await pick('入院病区', '内一病区')
    expect(screen.getByText('所选病区暂无可用床位，可先登记并暂不分床。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认入院登记' })).toBeEnabled()
  })
})

describe('未分床患者', () => {
  it('shows the unassigned state and offers bed assignment only for admitted patients without a bed', async () => {
    const onAssignBed = vi.fn()
    const client = new QueryClient()
    const { rerender } = render(<QueryClientProvider client={client}><EpisodeDetail value={episode()} onAssignBed={onAssignBed} /></QueryClientProvider>)
    expect(screen.getAllByText(/未分床/).length).toBeGreaterThan(0)
    expect(screen.getByText('入院科室')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '分配床位' }))
    expect(onAssignBed).toHaveBeenCalled()
    rerender(<QueryClientProvider client={client}><EpisodeDetail value={episode({ bedId: 'bed-1', bedNo: '01床' })} onAssignBed={onAssignBed} /></QueryClientProvider>)
    expect(screen.queryByRole('button', { name: '分配床位' })).not.toBeInTheDocument()
  })

  it('assigns a bed from the admission ward', async () => {
    const assignBed = vi.fn().mockResolvedValue(episode({ bedId: 'bed-1' }))
    const onSuccess = vi.fn()
    const api = { inpatient: { assignBed } } as unknown as RhnApi
    vi.stubGlobal('crypto', { randomUUID: () => 'command-1' })
    render(<QueryClientProvider client={new QueryClient()}><AssignBedDialog api={api} episode={episode()} beds={beds}
      onClose={vi.fn()} onSuccess={onSuccess} /></QueryClientProvider>)
    expect(screen.getByRole('button', { name: '确认分配' })).toBeDisabled()
    await pick('目标床位', /01床/)
    expect(screen.queryByRole('option', { name: /08床/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '确认分配' }))
    await waitFor(() => expect(assignBed).toHaveBeenCalledWith('episode-1',
      { expectedRevision: 3, targetBedId: 'bed-1', commandCode: 'ASSIGN-BED-command-1' }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
  })

  it('syncs updated revision after conflict, clears stale error on re-select, and detects if patient was already assigned', async () => {
    const bed2 = { ...beds[0], id: 'bed-2', code: 'B02', bedNo: '02床' }
    const assignBed = vi.fn()
      .mockRejectedValueOnce({ code: 'INPATIENT_REVISION_CONFLICT', message: '住院记录版本已变化' })
      .mockResolvedValueOnce(episode({ revision: 5, bedId: 'bed-2', bedNo: '02床' }))
    const bootstrap = vi.fn().mockResolvedValue({
      beds: [{ ...beds[0], displayStatus: 'OCCUPIED', operationalStatus: 'OCCUPIED' }, bed2],
      episodes: [episode({ revision: 4 })],
    })
    const onSuccess = vi.fn()
    const api = { inpatient: { assignBed, bootstrap } } as unknown as RhnApi
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(<QueryClientProvider client={client}><AssignBedDialog api={api} episode={episode()} beds={[beds[0], bed2]}
      onClose={vi.fn()} onSuccess={onSuccess} /></QueryClientProvider>)

    await pick('目标床位', /01床/)
    await userEvent.click(screen.getByRole('button', { name: '确认分配' }))
    expect(await screen.findByText(/已自动刷新最新床位列表/)).toBeInTheDocument()

    await pick('目标床位', /02床/)
    expect(screen.queryByText('住院记录版本已变化')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '确认分配' }))
    await waitFor(() => expect(assignBed).toHaveBeenCalledTimes(2))
    expect(assignBed.mock.calls[1][1].expectedRevision).toBe(4)

    // Already assigned concurrently by another nurse
    const assignBed2 = vi.fn().mockRejectedValueOnce({ code: 'INPATIENT_BED_ALREADY_ASSIGNED', message: '患者已有床位' })
    const bootstrap2 = vi.fn().mockResolvedValue({
      beds: [bed2],
      episodes: [episode({ revision: 4, roomName: '101房', bedId: 'bed-1', bedNo: '01床' })],
    })
    const onClose = vi.fn()
    render(<QueryClientProvider client={client}><AssignBedDialog api={{ inpatient: { assignBed: assignBed2, bootstrap: bootstrap2 } } as unknown as RhnApi}
      episode={episode()} beds={[beds[0], bed2]} onClose={onClose} onSuccess={vi.fn()} /></QueryClientProvider>)
    const selects = screen.getAllByLabelText('目标床位')
    await userEvent.click(selects[selects.length - 1])
    await userEvent.click(await screen.findByRole('option', { name: /01床/ }))
    const submitBtns = screen.getAllByRole('button', { name: '确认分配' })
    await userEvent.click(submitBtns[submitBtns.length - 1])
    expect(await screen.findByText(/该患者已分配床位（101房 01床）/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '关闭并刷新' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('shows load error with retry instead of no-bed warning, locks controls while pending, and explains gender-restricted beds', async () => {
    const bootstrap = vi.fn().mockRejectedValueOnce(new Error('网络断开'))
      .mockResolvedValueOnce({ beds: [{ ...beds[0], genderRestriction: '2' }], episodes: [episode()] })
    const api = { inpatient: { bootstrap, assignBed: vi.fn() } } as unknown as RhnApi
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { unmount } = render(<QueryClientProvider client={client}><AssignBedDialog api={api} episode={episode()}
      onClose={vi.fn()} onSuccess={vi.fn()} /></QueryClientProvider>)

    expect(await screen.findByText(/床位信息加载失败：网络断开/)).toBeInTheDocument()
    expect(screen.queryByText(/入院病区暂无可用床位/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重试加载床位' }))
    expect(await screen.findByText(/尚有 1 张空床受性别限制不可分配/)).toBeInTheDocument()
    expect(screen.getByText(new RegExp(episode().episodeNo))).toBeInTheDocument()
    unmount()

    let resolveAssign!: (value: InpatientEpisode) => void
    const assignBed = vi.fn().mockImplementation(() => new Promise<InpatientEpisode>((r) => { resolveAssign = r }))
    render(<QueryClientProvider client={client}><AssignBedDialog api={{ inpatient: { assignBed } } as unknown as RhnApi}
      episode={episode()} beds={[beds[0]]} onClose={vi.fn()} onSuccess={vi.fn()} /></QueryClientProvider>)
    await pick('目标床位', /01床/)
    await userEvent.click(screen.getByRole('button', { name: '确认分配' }))
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '可视化选床' })).toBeDisabled()
    resolveAssign(episode({ bedId: 'bed-1', bedNo: '01床' }))
  })
})

describe('病区科室双向联动与房床性别限制', () => {
  it('supports N:M bidirectional filtering, clears incompatible selections, and filters female-room beds for male residents', async () => {
    const admissionOptions = vi.fn().mockResolvedValue({
      clinicalDepartments: [
        { id: 'dept-im', code: 'IM', name: '内科', wardIds: ['ward-a', 'ward-general'] },
        { id: 'dept-sur', code: 'SUR', name: '外科', wardIds: ['ward-general'] },
      ],
      wards: [
        {
          id: 'ward-a', code: 'W-A', name: '内一病区',
          nursingDepartmentId: 'nd-a', nursingDepartmentName: '内一护理单元',
          clinicalDepartmentIds: ['dept-im'], sortOrder: 10,
        },
        {
          id: 'ward-general', code: 'W-GEN', name: '综合病区',
          nursingDepartmentId: 'nd-gen', nursingDepartmentName: '综合护理单元',
          clinicalDepartmentIds: ['dept-im', 'dept-sur'], sortOrder: 20,
        },
      ],
    })
    const testBeds: InpatientBed[] = [
      {
        ...bed('bed-any', 'ward-a', '内一病区', '01床'),
        roomId: 'room-m', roomName: '101房', roomGenderRestriction: 'ANY',
        chargeCatalogItemName: '普通床位费', chargeUnitPrice: 20,
      },
      {
        ...bed('bed-female-room', 'ward-a', '内一病区', '02床'),
        roomId: 'room-f', roomName: '102女病房', roomGenderRestriction: '2', genderRestriction: 'ANY',
        chargeCatalogItemName: '特需床位费', chargeUnitPrice: 80,
      },
      {
        ...bed('bed-gen', 'ward-general', '综合病区', '03床'),
        roomId: 'room-g', roomName: '201房', roomGenderRestriction: 'ANY',
      },
    ]
    const admit = vi.fn().mockResolvedValue(episode({ bedId: 'bed-any', bedNo: '01床' }))
    renderPage({ bootstrap: vi.fn().mockResolvedValue({ beds: testBeds, episodes: [] }), admissionOptions, admit })
    await fillRequired('自费')

    // 选择外科 -> 仅关联唯一病区“综合病区”时自动带出（AC5），且下拉不含内一病区
    await pick('入院科室', '外科')
    expect(screen.getByLabelText('入院病区')).toHaveTextContent('综合病区')
    await userEvent.click(screen.getByLabelText('入院病区'))
    expect(screen.getByRole('option', { name: '综合病区' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: '内一病区' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('option', { name: '综合病区' }))
    await pick('床位', /03床/)

    // 清空入院科室后，先选内一病区 -> 科室只列出内科，且清除此前已选床位
    await userEvent.click(screen.getByLabelText('入院科室'))
    await userEvent.click(screen.getByRole('button', { name: '清空选择' }))
    // 清空科室后重新从全院病区中选择内一病区（之前选的综合病区被切换为内一病区）
    await pick('入院病区', '内一病区')
    expect(screen.getByLabelText('床位')).toHaveTextContent('暂不分床')
    await userEvent.click(screen.getByLabelText('入院科室'))
    expect(screen.getByRole('option', { name: '内科' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: '外科' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('option', { name: '内科' }))

    // 男性患者不得看见女性限制病房的床位（02床，即使床位本身 genderRestriction='ANY'）
    await userEvent.click(screen.getByLabelText('床位'))
    expect(screen.getByRole('option', { name: /01床/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /02床/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('option', { name: /01床/ }))

    // 病区床位看板直接展示新增空床与中文床位费名称，不出现英文编码
    const board = render(<BedBoard beds={testBeds} onSelectEpisode={vi.fn()} />)
    expect(board.getByText('普通床位费 ¥20.00/日')).toBeInTheDocument()
    expect(board.getByText('02床')).toBeInTheDocument()
  })
})

it.each(['成功', '失败'])('继续登记后上一位的医保重试%s不替换当前输入', async (result) => {
  const admit = vi.fn().mockResolvedValue(episode({ insuranceRegistration: { status: 'FAILED', message: '医保超时' } }))
  let finish!: (value: InpatientEpisode) => void
  const response = new Promise<InpatientEpisode>((resolve) => { finish = resolve })
  renderPage({ admit, retryInsuranceRegistration: () => response })
  await fillRequired('基本医疗保险')
  await pick('入院科室', '内科')
  await pick('入院病区', '内一病区')
  await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))
  await userEvent.click(await screen.findByRole('button', { name: '重试医保登记' }))
  await userEvent.click(screen.getByRole('button', { name: '继续登记' }))
  const input = await screen.findByLabelText('患者姓名、证件或卡号')
  await userEvent.type(input, '下一位')
  await act(async () => {
    finish(episode({ insuranceRegistration: result === '成功'
      ? { status: 'REGISTERED', insuranceVisitNo: 'YB77' } : { status: 'FAILED', message: '未完成登记' } }))
    await response
  })
  expect(input).toHaveFocus()
  expect(input).toHaveValue('下一位')
  expect(admit).toHaveBeenCalledTimes(1)
})

it('结果页发起的重试在登记查询中共享锁定与回执', async () => {
  const client = new QueryClient()
  const failed = episode({ insuranceRegistration: { status: 'FAILED', message: '医保超时' } })
  let finish!: (value: InpatientEpisode) => void
  const retry = vi.fn(() => new Promise<InpatientEpisode>((resolve) => { finish = resolve }))
  let admitted = false
  const api = renderPage({
    bootstrap: async () => ({ beds, episodes: admitted ? [failed] : [] }),
    admit: async () => {
      admitted = true
      return failed
    },
    retryInsuranceRegistration: retry,
  }, client)
  await fillRequired('基本医疗保险')
  await pick('入院科室', '内科')
  await pick('入院病区', '内一病区')
  await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))
  await userEvent.click(await screen.findByRole('button', { name: '重试医保登记' }))
  await userEvent.click(screen.getByRole('button', { name: '继续登记' }))
  render(<QueryClientProvider client={client}>
    <InpatientAdmissionQueryWorkspace api={api} clinicalContext={clinicalContext} />
  </QueryClientProvider>)
  expect(await screen.findByRole('button', { name: /医保登记中/ })).toBeDisabled()
  finish(episode({ insuranceRegistration: { status: 'REGISTERED', insuranceVisitNo: 'YB77' } }))
  await screen.findByText(/医保住院号 YB77/)
  expect(retry).toHaveBeenCalledTimes(1)
})
