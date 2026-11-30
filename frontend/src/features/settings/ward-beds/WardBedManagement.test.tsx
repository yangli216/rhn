import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { WardArchive, WardBedDirectory, WardBedMaintenanceOptions } from '../../../shared/api/inpatientApi'
import type { RhnApi } from '../../../shared/rhnApi'
import { inpatientSystemEnumMock } from '../../../test/inpatientSystemEnums'
import { WardBedManagement } from './WardBedManagement'

const baseOptions: WardBedMaintenanceOptions = {
  nursingDepartments: [{ id: 'nd-1', code: 'WARD-NURS', name: '综合护理单元' }],
  clinicalDepartments: [
    { id: 'dept-im', code: 'IM', name: '内科门诊' },
    { id: 'dept-sur', code: 'SUR', name: '外科门诊' },
    { id: 'dept-ped', code: 'PED', name: '儿科门诊' },
  ],
  responsibleNurses: [
    { practitionerId: 'nurse-1', name: '张敏', positionName: '主管护师' },
  ],
  chargeItems: [
    { id: 'ci-1', name: '普通床位费', unitCode: '床日', unitPrice: 20, currencyCode: 'CNY' },
    { id: 'ci-2', name: '单间床位费', unitCode: '床日', unitPrice: 80, currencyCode: 'CNY' },
  ],
}

const sampleWard: WardArchive = {
  id: 'ward-1',
  revision: 0,
  code: 'WARD-GENERAL',
  name: '综合病区',
  nursingDepartmentId: 'nd-1',
  nursingDepartmentName: '综合护理单元',
  clinicalDepartments: [
    { departmentId: 'dept-im', departmentCode: 'IM', departmentName: '内科门诊', activeInpatientCount: 2 },
    { departmentId: 'dept-sur', departmentCode: 'SUR', departmentName: '外科门诊', activeInpatientCount: 0 },
  ],
  sortOrder: 10,
  status: 'ACTIVE',
  validFrom: '2026-01-01',
  roomCount: 1,
  totalBedCount: 2,
  occupiedBedCount: 1,
  rooms: [
    {
      id: 'room-1',
      locationRevision: 0,
      profileRevision: 0,
      wardId: 'ward-1',
      code: 'ROOM-101',
      roomNo: '101病房',
      roomType: 'ORDINARY',
      roomTypeText: '普通',
      genderRestriction: 'ANY',
      genderRestrictionText: '不限',
      sortOrder: 10,
      status: 'ACTIVE',
      validFrom: '2026-01-01',
      totalBedCount: 2,
      occupiedBedCount: 1,
    },
  ],
  beds: [
    {
      id: 'bed-1',
      locationRevision: 1,
      profileRevision: 2,
      wardId: 'ward-1',
      wardName: '综合病区',
      roomId: 'room-1',
      roomNo: '101病房',
      code: 'WARD-GENERAL-R01-B01',
      bedNo: '01床',
      bedType: 'PHYSICAL',
      bedTypeText: '普通床位',
      genderRestriction: 'ANY',
      genderRestrictionText: '不限',
      operationalStatus: 'AVAILABLE',
      displayStatus: 'OCCUPIED',
      displayStatusText: '在床',
      status: 'ACTIVE',
      nursingGroupCode: 'GENERAL-A',
      nursingGroupCodeText: '综合护理A组',
      responsibleNurseId: 'nurse-1',
      responsibleNurseName: '张敏',
      chargeCatalogItemId: 'ci-1',
      chargeCatalogItemName: '普通床位费',
      chargeUnitPrice: 20,
      chargeCurrencyCode: 'CNY',
      chargeItemValid: true,
      sortOrder: 10,
      validFrom: '2026-01-01',
      occupied: true,
      episodeId: 'ep-1',
      residentId: 'res-1',
      residentName: '李患者',
    },
    {
      id: 'bed-2',
      locationRevision: 0,
      profileRevision: 0,
      wardId: 'ward-1',
      wardName: '综合病区',
      roomId: 'room-1',
      roomNo: '101病房',
      code: 'WARD-GENERAL-R01-B02',
      bedNo: '加1床',
      bedType: 'EXTRA',
      bedTypeText: '加床',
      genderRestriction: 'ANY',
      genderRestrictionText: '不限',
      operationalStatus: 'AVAILABLE',
      displayStatus: 'AVAILABLE',
      displayStatusText: '空闲',
      status: 'ACTIVE',
      chargeCatalogItemId: 'ci-1',
      chargeCatalogItemName: '普通床位费',
      chargeUnitPrice: 20,
      chargeCurrencyCode: 'CNY',
      chargeItemValid: true,
      sortOrder: 20,
      validFrom: '2026-01-01',
      occupied: false,
    },
  ],
}

function renderWardBeds(
  wardBedsOverrides: Partial<Record<keyof RhnApi['inpatient']['wardBeds'], ReturnType<typeof vi.fn>>> = {},
  props: { organizationId?: string; canManage?: boolean } = {},
) {
  const directoryData: WardBedDirectory = { wards: [sampleWard] }
  const wardBeds = {
    directory: vi.fn().mockResolvedValue(directoryData),
    options: vi.fn().mockResolvedValue(baseOptions),
    chargeItems: vi.fn().mockResolvedValue(baseOptions.chargeItems),
    createWard: vi.fn(),
    updateWard: vi.fn(),
    saveWardDepartments: vi.fn(),
    changeWardStatus: vi.fn(),
    createRoom: vi.fn(),
    updateRoom: vi.fn(),
    changeRoomStatus: vi.fn(),
    createBed: vi.fn(),
    updateBed: vi.fn(),
    changeBedStatus: vi.fn(),
    batchCreateBeds: vi.fn(),
    ...wardBedsOverrides,
  }
  const api = {
    inpatient: { wardBeds },
    dictionaries: {
      systemEnum: inpatientSystemEnumMock(),
      resolve: vi.fn().mockResolvedValue([{ code: 'GENERAL-A', name: '综合护理A组' }]),
      applicable: vi.fn().mockResolvedValue([{ code: 'GENERAL-A', name: '综合护理A组' }]),
    },
  } as unknown as RhnApi

  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <WardBedManagement
        api={api}
        organizationId={props.organizationId ?? 'org-1'}
        canManage={props.canManage ?? true}
      />
    </QueryClientProvider>,
  )
  return { ...view, api, wardBeds, client }
}

describe('设置中心：病区床位维护', () => {
  it('renders loading, empty, error+retry, no-results, and permission-denied states cleanly', async () => {
    // 1. 无权限态
    renderWardBeds({}, { canManage: false })
    expect(screen.getByText('无权访问病区床位维护')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新增病区' })).not.toBeInTheDocument()

    // 2. 加载失败 + 重试恢复空状态
    const directory = vi.fn()
      .mockRejectedValueOnce({ code: 'HTTP_500', message: '目录服务暂不可用' })
      .mockResolvedValueOnce({ wards: [] })
    const failedView = renderWardBeds({ directory })
    expect((await screen.findAllByText(/目录服务暂不可用/)).length).toBeGreaterThan(0)
    await userEvent.click(failedView.getAllByRole('button', { name: '重新加载' })[0])
    expect((await screen.findAllByText('暂无病区档案')).length).toBeGreaterThan(0)

    // 3. 搜索无结果态
    const normalView = renderWardBeds()
    expect(await normalView.findByText('01床')).toBeInTheDocument()
    await userEvent.type(normalView.getByLabelText('搜索床号或责任护士'), '不存在的床号')
    expect(await normalView.findByText('未找到匹配的床位')).toBeInTheDocument()
  })

  it('displays bed fee items without English codes or dailyBedRate and supports extra-bed removal', async () => {
    const changeBedStatus = vi.fn().mockResolvedValue({ ...sampleWard.beds[1], status: 'INACTIVE' })
    renderWardBeds({ changeBedStatus })

    expect(await screen.findByText('01床')).toBeInTheDocument()
    expect(screen.getAllByText('普通床位费').length).toBeGreaterThan(0)
    expect(screen.getAllByText('¥20.00/床日').length).toBeGreaterThan(0)
    expect(screen.queryByText(/BED-DAY/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/日费率/)).not.toBeInTheDocument()

    // 临时加床行显示“撤除”并触发停用
    await userEvent.click(screen.getByRole('button', { name: '撤除' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('撤除临时加床')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: '确认撤除' }))
    await waitFor(() =>
      expect(changeBedStatus).toHaveBeenCalledWith('bed-2', {
        expectedLocationRevision: 0,
        expectedProfileRevision: 0,
        status: 'INACTIVE',
      }),
    )
  })

  it('supports batch creation preview/submission and preserves draft on batch conflict', async () => {
    const batchCreateBeds = vi.fn()
      .mockRejectedValueOnce({ code: 'INPATIENT_BED_BATCH_CONFLICT', message: '保存失败，本批床位均未创建。床号冲突：19、20' })
      .mockResolvedValueOnce({ createdCount: 20, beds: [] })
    renderWardBeds({ batchCreateBeds })

    await screen.findByText('01床')
    await userEvent.click(screen.getByRole('button', { name: '批量建床' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/预计生成 20 张床位（范围：01 ~ 20）/)).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: '生成 20 张床位' }))
    expect(await within(dialog).findByText(/床号冲突：19、20/)).toBeInTheDocument()
    // 失败后保留原编号输入
    expect(within(dialog).getByLabelText('起始编号')).toHaveValue(1)
    expect(within(dialog).getByLabelText('结束编号')).toHaveValue(20)

    await userEvent.click(within(dialog).getByRole('button', { name: '生成 20 张床位' }))
    await waitFor(() =>
      expect(batchCreateBeds).toHaveBeenLastCalledWith(expect.objectContaining({
        roomId: 'room-1',
        startNo: 1,
        endNo: 20,
        padWidth: 2,
        chargeCatalogItemId: 'ci-1',
      })),
    )
  })

  it('handles occupied/unlink rejections, inactive fee field error, and version conflict refresh keeping draft', async () => {
    const saveWardDepartments = vi.fn().mockRejectedValue({
      code: 'INPATIENT_WARD_DEPT_HAS_INPATIENTS',
      message: '无法解除综合病区与内科门诊的关联：该病区仍有 2 名内科门诊在院患者',
    })
    const changeBedStatus = vi.fn().mockRejectedValue({
      code: 'INPATIENT_BED_OCCUPIED',
      message: '无法停用床位 01床：该床位当前有患者占用（床号 01床）',
    })
    const updateBed = vi.fn()
      .mockRejectedValueOnce({ code: 'INPATIENT_BED_CHARGE_ITEM_INACTIVE', message: '所选床位费收费项目已停用或未在当前机构启用收费' })
      .mockRejectedValueOnce({ code: 'INPATIENT_BED_REVISION_CONFLICT', message: '床位档案已被其他人修改，请刷新后重试' })

    const { wardBeds } = renderWardBeds({ saveWardDepartments, changeBedStatus, updateBed })
    await screen.findByText('01床')

    // 1. 占用床停用被拒展示床号
    await userEvent.click(screen.getByRole('button', { name: '停用' }))
    const statusDlg = await screen.findByRole('dialog')
    await userEvent.click(within(statusDlg).getByRole('button', { name: '确认停用' }))
    expect(await within(statusDlg).findByText(/无法停用床位 01床/)).toBeInTheDocument()
    await userEvent.click(within(statusDlg).getByRole('button', { name: '取消' }))

    // 2. 编辑床位遇收费失效 + 版本冲突保留输入并提供刷新最新按钮
    await userEvent.click(screen.getAllByRole('button', { name: '编辑' })[0])
    const editDlg = await screen.findByRole('dialog')
    const bedNoInput = within(editDlg).getByDisplayValue('01床')
    await userEvent.clear(bedNoInput)
    await userEvent.type(bedNoInput, '01VIP床')
    await userEvent.click(within(editDlg).getByRole('button', { name: '保存修改' }))
    expect((await within(editDlg).findAllByText(/所选床位费收费项目已停用/)).length).toBeGreaterThan(0)
    expect(within(editDlg).getByDisplayValue('01VIP床')).toBeInTheDocument()

    await userEvent.click(within(editDlg).getByRole('button', { name: '保存修改' }))
    expect(await within(editDlg).findByText(/床位档案已被其他人修改/)).toBeInTheDocument()
    expect(within(editDlg).getByDisplayValue('01VIP床')).toBeInTheDocument()
    const callsBeforeReload = wardBeds.directory.mock.calls.length
    await userEvent.click(within(editDlg).getByRole('button', { name: '刷新最新档案' }))
    await waitFor(() => expect(wardBeds.directory.mock.calls.length).toBeGreaterThan(callsBeforeReload))

    // 3. 关联科室解绑拒绝
    await userEvent.click(screen.getByRole('tab', { name: /关联科室/ }))
    await userEvent.click(screen.getAllByRole('button', { name: '解除关联' })[0])
    expect(await screen.findByText(/该病区仍有 2 名内科门诊在院患者/)).toBeInTheDocument()
  })

  it('resets selected context when switching organizationId', async () => {
    const directory = vi.fn().mockResolvedValue({ wards: [sampleWard] })
    const { rerender, client, api } = renderWardBeds({ directory }, { organizationId: 'org-1' })
    await screen.findByText('01床')
    await userEvent.click(screen.getByRole('tab', { name: /关联科室/ }))

    rerender(
      <QueryClientProvider client={client}>
        <WardBedManagement api={api} organizationId="org-2" canManage />
      </QueryClientProvider>,
    )
    await waitFor(() => expect(directory).toHaveBeenCalledTimes(2))
    const bedsTab = await screen.findByRole('tab', { name: /病房与床位/ })
    expect(bedsTab).toHaveAttribute('aria-selected', 'true')
  })

  it('auto-fills ward code/name from nursing unit and warns when an active ward lacks clinical departments', async () => {
    const unlinkedWard: WardArchive = {
      ...sampleWard,
      id: 'ward-unlinked',
      code: 'NURS-CARD',
      name: '心内科一病区',
      nursingDepartmentId: 'nd-2',
      nursingDepartmentName: '心内科一病区',
      clinicalDepartments: [],
      rooms: [],
      beds: [],
      roomCount: 0,
      totalBedCount: 0,
      occupiedBedCount: 0,
    }
    const directory = vi.fn().mockResolvedValue({ wards: [sampleWard, unlinkedWard] })
    const options = vi.fn().mockResolvedValue({
      ...baseOptions,
      nursingDepartments: [
        ...baseOptions.nursingDepartments,
        { id: 'nd-3', code: 'NURS-NEURO', name: '神经内科病区' },
      ],
    })
    renderWardBeds({ directory, options })

    expect(await screen.findByText(/待配科室/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('treeitem', { name: /心内科一病区/ }))
    expect(await screen.findByText(/该病区尚未关联可收治的临床科室/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '立即关联科室' }))
    expect(await screen.findByRole('dialog', { name: /关联临床科室/ })).toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }))

    expect(screen.getAllByRole('heading', { name: '病区目录' })).toHaveLength(1)
    expect(screen.getByRole('tree', { name: '病区目录树' }).closest('.ui-tree-panel')).toHaveClass('is-embedded')
    const treeHead = screen.getByRole('heading', { name: '病区目录' }).closest('.ui-panel__head') as HTMLElement
    expect(within(treeHead).getByRole('switch', { name: '显示停用' })).toBeInTheDocument()
    const addWardBtn = within(treeHead).getByRole('button', { name: '新增病区' })
    expect(addWardBtn).toHaveClass('ui-icon-action')
    expect(screen.getByText('2 病区')).toBeInTheDocument()
    expect(screen.getByRole('treeitem', { name: /综合病区/ }).style.getPropertyValue('--tree-depth')).toBe('1')
    expect(screen.getByRole('treeitem', { name: /101病房/ }).style.getPropertyValue('--tree-depth')).toBe('2')
    expect(screen.getByLabelText('筛选病房').closest('.ward-bed-toolbar')).toHaveClass('ui-query-filters')
    expect(screen.getByLabelText('搜索床号或责任护士').closest('.ward-bed-toolbar__filters')).toHaveClass('ui-query-filters__group')

    await userEvent.click(addWardBtn)
    const createDlg = await screen.findByRole('dialog', { name: '新增病区' })
    await userEvent.click(within(createDlg).getByLabelText('护理单元'))
    await userEvent.click(await screen.findByRole('option', { name: '神经内科病区' }))
    expect(within(createDlg).getByDisplayValue('NURS-NEURO')).toBeInTheDocument()
    expect(within(createDlg).getByDisplayValue('神经内科病区')).toBeInTheDocument()

    // 若选择已绑定病区的护理单元，自动建议追加不冲突的编码与后缀
    await userEvent.click(within(createDlg).getByLabelText('护理单元'))
    await userEvent.click(await screen.findByRole('option', { name: '综合护理单元' }))
    expect(within(createDlg).getByDisplayValue('WARD-NURS')).toBeInTheDocument()
    expect(within(createDlg).getByDisplayValue('综合护理单元-新病区')).toBeInTheDocument()
  })
})
