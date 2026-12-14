import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { InpatientAppointment, InpatientBed, InpatientEpisode } from '../../shared/api/inpatientApi'
import type { Resident } from '../../shared/model'
import type { RhnApi } from '../../shared/rhnApi'
import { inpatientSystemEnumMock } from '../../test/inpatientSystemEnums'
import { InpatientAdmissionDiagnosisPanel } from './InpatientAdmissionDiagnosisPanel'
import {
  AssignBedDialog, BedBoard, InpatientAdmissionQueryWorkspace, InpatientAdmissionWorkspace, TransferDialog,
} from './InpatientWorkspace'

const residentA: Resident = {
  id: 'resident-a', healthRecordNo: 'HR1001', fullName: '张患者', maskedNationalId: '3301********1111',
  gender: '1', genderText: '男', birthDate: '1988-03-10', deceased: false, createdAt: '2026-08-29T01:00:00Z',
  status: 'ACTIVE', version: 0, identifiers: [], phone: '13900001111',
}

const residentB: Resident = {
  id: 'resident-b', healthRecordNo: 'HR1002', fullName: '李患者', maskedNationalId: '3301********2222',
  gender: '2', genderText: '女', birthDate: '1992-07-15', deceased: false, createdAt: '2026-08-29T01:00:00Z',
  status: 'ACTIVE', version: 0, identifiers: [], phone: '13900002222',
}

const bedsFixture: InpatientBed[] = [
  {
    id: 'bed-1', revision: 0, organizationId: 'org-1', departmentId: 'nd-1', departmentName: '内一护理单元',
    wardId: 'ward-1', wardName: '内一病区', roomId: 'room-1', roomName: '101房', code: 'B01', bedNo: '01床',
    bedType: 'PHYSICAL', genderRestriction: 'ANY', operationalStatus: 'AVAILABLE', displayStatus: 'AVAILABLE',
    chargeCatalogItemName: '普通床位费', chargeUnitPrice: 35,
  },
  {
    id: 'bed-2', revision: 0, organizationId: 'org-1', departmentId: 'nd-1', departmentName: '内一护理单元',
    wardId: 'ward-1', wardName: '内一病区', roomId: 'room-1', roomName: '101房', code: 'B02', bedNo: '02床',
    bedType: 'EXTRA', genderRestriction: 'ANY', operationalStatus: 'AVAILABLE', displayStatus: 'OCCUPIED',
    chargeCatalogItemName: '加床床位费', chargeUnitPrice: 20,
    episodeId: 'ep-active', residentId: 'resident-in', residentName: '王在院',
    occupantGender: '1', occupantGenderText: '男', occupantBirthDate: '1970-01-01',
  },
  {
    id: 'bed-3', revision: 0, organizationId: 'org-1', departmentId: 'nd-2', departmentName: '外一护理单元',
    wardId: 'ward-2', wardName: '外一病区', roomId: 'room-2', roomName: '201房', code: 'B03', bedNo: '08床',
    bedType: 'PHYSICAL', genderRestriction: 'ANY', operationalStatus: 'AVAILABLE', displayStatus: 'AVAILABLE',
    chargeCatalogItemName: '外科床位费', chargeUnitPrice: 50,
  },
]

const admissionOptionsFixture = {
  clinicalDepartments: [
    { id: 'dept-im', code: 'IM', name: '内科', wardIds: ['ward-1'] },
    { id: 'dept-sur', code: 'SUR', name: '外科', wardIds: ['ward-2'] },
    { id: 'dept-noward', code: 'NW', name: '无病区科室', wardIds: [] },
  ],
  wards: [
    {
      id: 'ward-1', code: 'W1', name: '内一病区', nursingDepartmentId: 'nd-1',
      nursingDepartmentName: '内一护理单元', clinicalDepartmentIds: ['dept-im'], sortOrder: 10,
    },
    {
      id: 'ward-2', code: 'W2', name: '外一病区', nursingDepartmentId: 'nd-2',
      nursingDepartmentName: '外一护理单元', clinicalDepartmentIds: ['dept-sur'], sortOrder: 20,
    },
  ],
  attendingDoctors: [
    { id: 'doc-1', code: 'DR001', name: '周主治', departmentIds: ['dept-im'] },
  ],
}

const activeEpisodeFixture: InpatientEpisode = {
  id: 'ep-active', revision: 1, episodeNo: 'IP20261101001', status: 'ADMITTED', statusText: '在院',
  residentId: 'resident-in', residentName: '王在院', healthRecordNo: 'HR9001',
  gender: '1', genderText: '男', birthDate: '1970-01-01',
  organizationId: 'org-1', departmentId: 'nd-1', departmentName: '内一护理单元',
  admissionDepartmentId: 'dept-im', admissionDepartmentName: '内科',
  encounterId: 'enc-active', encounterNo: 'E9001',
  wardId: 'ward-1', wardName: '内一病区', roomId: 'room-1', roomName: '101房',
  bedId: 'bed-2', bedNo: '02床', paymentMethodCode: 'BASIC_MEDICAL_INSURANCE', paymentMethodCodeText: '基本医疗保险',
  admittedAt: '2026-11-01T08:30:00+08:00',
  insuranceRegistration: { status: 'FAILED', message: '医保个人编号异常' },
}

const clinicalContext = {
  organization: { id: 'org-1', name: '示范医院' },
  department: { id: 'dept-im', name: '内科' },
} as ClinicalContext

function createQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
}

let uuidCounter = 0

beforeEach(() => {
  uuidCounter = 0
  vi.stubGlobal('crypto', { randomUUID: () => `uuid-${++uuidCounter}` })
})

describe('入院登记 V2 验收覆盖 (AC1-AC12)', () => {
  it('AC1: switching or re-selecting patient clears all previous patient form fields and quick deposit', async () => {
    const api = {
      inpatient: {
        bootstrap: vi.fn().mockResolvedValue({ beds: bedsFixture, episodes: [] }),
        admissionOptions: vi.fn().mockResolvedValue(admissionOptionsFixture),
        appointments: vi.fn().mockResolvedValue([]),
      },
      residents: { search: vi.fn().mockResolvedValue([residentA, residentB]) },
      dictionaries: {
        resolve: vi.fn().mockResolvedValue([{ code: 'CHILD', name: '子女', sortOrder: 10 }]),
        applicable: vi.fn().mockResolvedValue([{ code: 'CASH', name: '现金', attributes: { TENDER_TYPE: 'CASH', PAYMENT_PRECISION: '0.01', ROUNDING_MODE: 'HALF_UP' } }]),
        systemEnum: inpatientSystemEnumMock(),
      },
    } as unknown as RhnApi

    render(<QueryClientProvider client={createQueryClient()}>
      <InpatientAdmissionWorkspace api={api} clinicalContext={clinicalContext} />
    </QueryClientProvider>)

    await userEvent.type(await screen.findByLabelText('患者姓名、证件或卡号'), '患者')
    await userEvent.click(screen.getByRole('button', { name: '查询' }))
    await userEvent.click(await screen.findByRole('button', { name: /张患者/ }))
    await screen.findByRole('button', { name: '重新选择' })

    // 填写科室、联系人、快捷预交金
    await userEvent.click(screen.getByLabelText('入院科室'))
    // AC5: 无病区科室默认不展示
    expect(screen.queryByRole('option', { name: '无病区科室' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('option', { name: '内科' }))
    // 唯一关联病区自动选中
    expect(screen.getByLabelText('入院病区')).toHaveTextContent('内一病区')
    await userEvent.type(screen.getByLabelText('联系人姓名'), '张家属')
    await userEvent.type(screen.getByLabelText('快捷预交金'), '800')

    await userEvent.click(screen.getByLabelText('床位'))
    await userEvent.click(screen.getByRole('option', { name: /01床/ }))
    await userEvent.type(screen.getByLabelText('登记备注'), '保留备注')
    expect(screen.getByText(/内科 · 内一病区 · 占用 101房 01床 · 基本医疗保险 · 收取预交金 ¥800.00/)).toBeInTheDocument()
    for (const action of ['重新选择', '重置表单']) {
      await userEvent.click(screen.getByRole('button', { name: action }))
      const keep = screen.getByRole('button', { name: '继续填写' })
      expect(keep).toHaveFocus()
      if (action === '重新选择') await userEvent.keyboard('{Escape}')
      else await userEvent.click(keep)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByLabelText('床位')).toHaveTextContent('01床')
      expect(screen.getByLabelText('联系人姓名')).toHaveValue('张家属')
      expect(screen.getByLabelText('快捷预交金')).toHaveValue('800')
      expect(screen.getByLabelText('登记备注')).toHaveValue('保留备注')
    }
    await userEvent.click(screen.getByRole('button', { name: '重新选择' }))
    await userEvent.click(screen.getByRole('button', { name: '清空并重选' }))
    expect(screen.getByLabelText('患者姓名、证件或卡号')).toHaveFocus()
    expect(screen.getByLabelText('登记备注')).toHaveValue('')
    expect(screen.queryByText(/占用 101房/)).not.toBeInTheDocument()
    expect(screen.getByLabelText('入院科室')).toHaveTextContent('请选择')
    expect(screen.getByLabelText('联系人姓名')).toHaveValue('')
    expect(screen.getByLabelText('快捷预交金')).toHaveValue('')
  })

  it('AC1 (doctor station): clears cached diagnoses and disables save when switching episode fails', async () => {
    const admissionDiagnoses = vi.fn()
      .mockResolvedValueOnce({
        episodeId: 'ep-1', encounterId: 'enc-1',
        diagnoses: [{
          diagnosisStage: 'ADMISSION', code: 'J18.9', display: '肺炎',
          diagnosisType: 'PRIMARY', verificationStatus: 'PROVISIONAL',
        }],
      })
      .mockRejectedValueOnce(new Error('网络中断'))
    const api = { inpatient: { admissionDiagnoses, saveAdmissionDiagnoses: vi.fn() } } as unknown as RhnApi
    const ep1 = { ...activeEpisodeFixture, id: 'ep-1', residentName: '患者甲' }
    const ep2 = { ...activeEpisodeFixture, id: 'ep-2', residentName: '患者乙' }

    const client = createQueryClient()
    const { rerender } = render(<QueryClientProvider client={client}>
      <InpatientAdmissionDiagnosisPanel api={api} episode={ep1} />
    </QueryClientProvider>)

    expect(await screen.findByText('肺炎')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存诊断' })).toBeEnabled()

    rerender(<QueryClientProvider client={client}>
      <InpatientAdmissionDiagnosisPanel api={api} episode={ep2} />
    </QueryClientProvider>)

    expect(await screen.findByText('入院诊断加载失败')).toBeInTheDocument()
    expect(screen.queryByText('肺炎')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存诊断' })).toBeDisabled()
  })

  it('AC2: marks already-admitted resident in dropdown, blocks duplicate admission and links to active record', async () => {
    const inResident: Resident = {
      ...residentA, id: 'resident-in', fullName: '王在院', healthRecordNo: 'HR9001',
    }
    const onNavigate = vi.fn()
    const api = {
      inpatient: {
        bootstrap: vi.fn().mockResolvedValue({ beds: bedsFixture, episodes: [activeEpisodeFixture] }),
        admissionOptions: vi.fn().mockResolvedValue(admissionOptionsFixture),
        appointments: vi.fn().mockResolvedValue([]),
      },
      residents: { search: vi.fn().mockResolvedValue([inResident]) },
      dictionaries: { resolve: vi.fn().mockResolvedValue([]), applicable: vi.fn().mockResolvedValue([]), systemEnum: inpatientSystemEnumMock() },
    } as unknown as RhnApi

    render(<QueryClientProvider client={createQueryClient()}>
      <InpatientAdmissionWorkspace api={api} clinicalContext={clinicalContext} onNavigate={onNavigate} />
    </QueryClientProvider>)

    await userEvent.type(await screen.findByLabelText('患者姓名、证件或卡号'), '王在院')
    await userEvent.click(screen.getByRole('button', { name: '查询' }))
    expect(await screen.findByText(/在院 · 内一病区 02床/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /王在院/ }))
    expect(await screen.findByText(/该居民当前已在院/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认入院登记' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: '查看当前在院记录' }))
    expect(onNavigate).toHaveBeenCalledWith('/inpatient/admission-query?episodeId=ep-active')
  })

  it('AC3: handles short query feedback, shows phone in candidates, and creates new resident from empty state', async () => {
    const createdResident: Resident = {
      ...residentB, id: 'resident-new', fullName: '赵新档', healthRecordNo: 'HR8888', phone: '13800009999',
    }
    const createResident = vi.fn().mockResolvedValue(createdResident)
    const search = vi.fn()
      .mockResolvedValueOnce([residentA])
      .mockResolvedValueOnce([])
    const api = {
      inpatient: {
        bootstrap: vi.fn().mockResolvedValue({ beds: bedsFixture, episodes: [] }),
        admissionOptions: vi.fn().mockResolvedValue(admissionOptionsFixture),
        appointments: vi.fn().mockResolvedValue([]),
      },
      residents: { search, page: vi.fn().mockResolvedValue({ content: [], last: true }), create: createResident },
      dictionaries: { resolve: vi.fn().mockResolvedValue([]), applicable: vi.fn().mockResolvedValue([]), systemEnum: inpatientSystemEnumMock() },
    } as unknown as RhnApi

    render(<QueryClientProvider client={createQueryClient()}>
      <InpatientAdmissionWorkspace api={api} clinicalContext={clinicalContext} />
    </QueryClientProvider>)

    const input = await screen.findByLabelText('患者姓名、证件或卡号')
    await userEvent.type(input, '张患者')
    await userEvent.click(screen.getByRole('button', { name: '查询' }))
    expect(await screen.findByText(/手机: 13900001111/)).toBeInTheDocument()

    // 删减至 1 个字符：清空前次浮层并提示至少输入 2 个字符
    await userEvent.clear(input)
    await userEvent.type(input, '张')
    expect(screen.queryByText(/手机: 13900001111/)).not.toBeInTheDocument()
    expect(screen.getByText(/至少输入 2 个字符后检索/)).toBeInTheDocument()

    // 无匹配结果 -> 点击“快捷新建居民档案”并建档后自动选中返回表单
    await userEvent.click(screen.getByRole('button', { name: '清空检索' }))
    await userEvent.type(input, '赵新档')
    await userEvent.click(screen.getByRole('button', { name: '查询' }))
    await userEvent.click(await screen.findByRole('button', { name: '快捷新建居民档案' }))

    const dialog = screen.getByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('出生日期'), '1991-05-20')
    await userEvent.click(within(dialog).getByRole('button', { name: '确认建档并选中' }))

    await waitFor(() => expect(createResident).toHaveBeenCalledWith(expect.objectContaining({ fullName: '赵新档' })))
    expect(await screen.findByText('赵新档')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新选择' })).toBeInTheDocument()
  })

  it('AC4 & AC5 & AC6 & AC7 & AC10 & AC11: pending appointment prompt, safe missing birthDate, visual bed picker, precision check, idempotent retry, 2401 doctor/reason, and completion links', async () => {
    const appt: InpatientAppointment = {
      id: 'appt-1', revision: 0, appointmentNo: 'IPA001', status: 'PENDING', statusText: '待入院',
      residentId: residentA.id, residentName: residentA.fullName, healthRecordNo: residentA.healthRecordNo,
      gender: '1', genderText: '男', birthDate: null, organizationId: 'org-1',
      sourceEncounterId: 'op-1', orderingPractitionerId: 'doc-1', orderingDepartmentId: 'dept-im',
      admissionDepartmentId: 'dept-im', admissionDepartmentName: '内科',
      wardId: null, wardName: null, expectedAdmissionDate: '2026-12-12', expiresOnDate: '2026-12-19',
      diagnoses: [{ code: 'J18.900', display: '肺炎', diagnosisType: 'PRIMARY', verificationStatus: 'CONFIRMED' }],
      admissionReason: '咳嗽发热', createdAt: '2026-12-11T08:00:00+08:00', updatedAt: '2026-12-11T08:00:00+08:00',
    }
    const admittedResult: InpatientEpisode = {
      ...activeEpisodeFixture, id: 'ep-new', encounterId: 'enc-new', residentName: residentA.fullName,
      episodeNo: 'IP20261211009', paymentMethodCode: 'SELF_PAY', insuranceRegistration: { status: 'NOT_REQUIRED' },
    }
    const admit = vi.fn()
      .mockRejectedValueOnce(new Error('网关超时'))
      .mockResolvedValueOnce(admittedResult)
    const onNavigate = vi.fn()
    const api = {
      inpatient: {
        bootstrap: vi.fn().mockResolvedValue({ beds: bedsFixture, episodes: [] }),
        admissionOptions: vi.fn().mockResolvedValue(admissionOptionsFixture),
        appointments: vi.fn().mockResolvedValue([appt]),
        admit,
      },
      residents: { search: vi.fn().mockResolvedValue([{ ...residentA, birthDate: '' }]) },
      dictionaries: {
        resolve: vi.fn().mockResolvedValue([]),
        applicable: vi.fn().mockResolvedValue([{
          code: 'CASH', name: '现金',
          attributes: { TENDER_TYPE: 'CASH', PAYMENT_PRECISION: '0.1', ROUNDING_MODE: 'HALF_UP' },
        }]),
        systemEnum: inpatientSystemEnumMock(),
      },
    } as unknown as RhnApi

    render(<QueryClientProvider client={createQueryClient()}>
      <InpatientAdmissionWorkspace api={api} clinicalContext={clinicalContext} onNavigate={onNavigate} />
    </QueryClientProvider>)

    // AC4: 预约调入数量角标
    expect(await screen.findByTitle('当前有 1 条待入院预约')).toBeInTheDocument()

    // 手工选中有待入院预约的居民 -> 顶部提示且支持一键转为预约调入；出生日期缺失安全展示“—”而非 NaN 岁
    await userEvent.type(screen.getByLabelText('患者姓名、证件或卡号'), '张患者')
    await userEvent.click(screen.getByRole('button', { name: '查询' }))
    await userEvent.click(await screen.findByRole('button', { name: /张患者/ }))
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument()
    expect(screen.getByText(/男 · —/)).toBeInTheDocument()

    await userEvent.click(await screen.findByRole('button', { name: '一键转为预约调入' }))
    expect(await screen.findByText(/已调入住院预约/)).toBeInTheDocument()
    // 预约未指定病区但内科仅关联内一病区 -> 自动带出内一病区
    expect(screen.getByLabelText('入院病区')).toHaveTextContent('内一病区')
    // 预约诊断已自动带入可编辑列表
    expect(screen.getByText('肺炎')).toBeInTheDocument()

    // AC5: 转诊切回非转诊自动清空转诊机构
    await userEvent.click(screen.getByLabelText('入院途径'))
    await userEvent.click(screen.getByRole('option', { name: '转诊入院' }))
    const refInput = screen.getByLabelText('转诊机构')
    expect(refInput).toBeEnabled()
    await userEvent.type(refInput, '上级医院')
    await userEvent.click(screen.getByLabelText('入院途径'))
    await userEvent.click(screen.getByRole('option', { name: '门诊建议入院' }))
    expect(refInput).toBeDisabled()
    expect(refInput).toHaveValue('')

    // AC5: 预交金精度校验（支付方式精度 0.1 时拒绝两位小数）
    const depositInput = screen.getByLabelText('快捷预交金')
    await userEvent.type(depositInput, '100.25')
    expect(screen.getByText(/最多 1 位小数/)).toBeInTheDocument()
    await userEvent.clear(depositInput)

    // AC6: 可视化选床抽屉展示同室性别并可选中空床
    await userEvent.click(screen.getByRole('button', { name: '可视化选床' }))
    const drawer = screen.getByRole('dialog')
    expect(within(drawer).getByText(/同室已住：男 1 人/)).toBeInTheDocument()
    expect(within(drawer).getByText('加床')).toBeInTheDocument()
    await userEvent.click(within(drawer).getByRole('button', { name: '选择 101房 01床' }))
    expect(screen.getByText(/占用 101房 01床/)).toBeInTheDocument()

    // AC11: 选填收治/主治医师
    await userEvent.click(screen.getByLabelText('收治 / 主治医师'))
    await userEvent.click(screen.getByRole('option', { name: /周主治/ }))

    // AC10: 首次提交失败后重试，复用同一幂等 commandCode
    await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))
    expect(await screen.findByText('网关超时')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))
    await waitFor(() => expect(admit).toHaveBeenCalledTimes(2))
    expect(admit.mock.calls[0][0].commandCode).toBe(admit.mock.calls[1][0].commandCode)
    expect(admit.mock.calls[1][0].primaryPractitionerId).toBe('doc-1')
    expect(admit.mock.calls[1][0].initialDiagnoses).toEqual([expect.objectContaining({ code: 'J18.900', display: '肺炎' })])

    // AC7: 完成页“继续登记”为主按钮，“预交金管理”自动拼接 encounterId
    const continueBtn = await screen.findByRole('button', { name: '继续登记' })
    expect(continueBtn).toHaveClass('ui-button--primary')
    await userEvent.click(screen.getByRole('button', { name: '预交金管理' }))
    expect(onNavigate).toHaveBeenCalledWith('/inpatient/deposits?encounterId=enc-new')
  })

  it('AC6: BedBoard renders resident demographics, extra bed tag and non-overlapping fee/actions', () => {
    const onSelect = vi.fn()
    render(<BedBoard beds={bedsFixture} onSelectEpisode={onSelect} onBlock={vi.fn()} />)
    expect(screen.getByText('男 · 56 岁')).toBeInTheDocument()
    expect(screen.getByText('加床')).toBeInTheDocument()
    expect(screen.getByText('普通床位费 ¥35.00/日')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '封床' }).length).toBeGreaterThan(0)
  })

  it('AC7 & AC8: admission query supports insurance-failed filter, retry 2401, full-year datetime, and header assign bed', async () => {
    const unassignedEpisode: InpatientEpisode = {
      ...activeEpisodeFixture,
      id: 'ep-unassigned', bedId: undefined, bedNo: undefined, roomId: undefined, roomName: undefined,
      residentName: '陈未分床', episodeNo: 'IP20261102002',
      insuranceRegistration: { status: 'FAILED', message: '医保个人编号未维护' },
    }
    const retryInsuranceRegistration = vi.fn().mockResolvedValue({
      ...unassignedEpisode,
      insuranceRegistration: { status: 'REGISTERED', insuranceVisitNo: 'YB-888', registeredAt: '2026-11-02T09:00:00+08:00' },
    })
    const api = {
      inpatient: {
        bootstrap: vi.fn().mockResolvedValue({ beds: bedsFixture, episodes: [activeEpisodeFixture, unassignedEpisode] }),
        retryInsuranceRegistration,
      },
      dictionaries: { systemEnum: inpatientSystemEnumMock() },
    } as unknown as RhnApi

    render(<QueryClientProvider client={createQueryClient()}>
      <InpatientAdmissionQueryWorkspace api={api} clinicalContext={clinicalContext} />
    </QueryClientProvider>)

    // AC8: 按钮规范“查询（主按钮）+ 重置（次按钮）”，含年份完整时间 YYYY-MM-DD HH:mm
    expect(await screen.findByRole('button', { name: '查询' })).toHaveClass('ui-button--primary')
    expect(screen.getByRole('button', { name: '重置' })).toHaveClass('ui-button--secondary')
    expect((await screen.findAllByText(/2026-11-01 08:30/)).length).toBeGreaterThan(0)

    // AC7 & AC8: 按“未分床”和“医保登记失败”筛选，并在详情头部直接提供“分配床位”与“重试医保登记”
    await userEvent.click(screen.getByRole('button', { name: '未分床 (1)' }))
    expect(await screen.findByRole('button', { name: '分配床位' })).toBeInTheDocument()
    expect(screen.getAllByText(/医保个人编号未维护/).length).toBeGreaterThan(0)

    await userEvent.click(screen.getByRole('button', { name: '重试医保登记' }))
    await waitFor(() => expect(retryInsuranceRegistration).toHaveBeenCalledWith('ep-unassigned'))
  })

  it('AC10 & AC12: AssignBedDialog refreshes beds on 409 conflict; TransferDialog has empty reason and filters unlinked cross-ward beds', async () => {
    const assignBed = vi.fn().mockRejectedValueOnce({ code: 'INPATIENT_BED_OCCUPIED', message: '目标床位已被占用' })
    const refreshedBootstrap = vi.fn().mockResolvedValue({
      beds: [{ ...bedsFixture[0], displayStatus: 'OCCUPIED' }],
      episodes: [],
    })
    const api = {
      inpatient: {
        assignBed,
        bootstrap: refreshedBootstrap,
        admissionOptions: vi.fn().mockResolvedValue(admissionOptionsFixture),
        transfer: vi.fn(),
      },
    } as unknown as RhnApi

    const client = createQueryClient()
    render(<QueryClientProvider client={client}>
      <AssignBedDialog api={api} episode={{ ...activeEpisodeFixture, bedId: undefined, bedNo: undefined }}
        beds={bedsFixture} onClose={vi.fn()} onSuccess={vi.fn()} />
    </QueryClientProvider>)

    await userEvent.click(screen.getByLabelText('目标床位'))
    await userEvent.click(screen.getByRole('option', { name: /01床.*正床.*¥35.00\/日/ }))
    await userEvent.click(screen.getByRole('button', { name: '确认分配' }))

    await waitFor(() => expect(refreshedBootstrap).toHaveBeenCalled())
    expect(await screen.findByText(/已自动刷新最新床位列表/)).toBeInTheDocument()

    // AC12: TransferDialog 不预填写死原因，并自动过滤未关联当前入院科室的跨病区床位（外一病区 08床）
    render(<QueryClientProvider client={createQueryClient()}>
      <TransferDialog api={api} episode={activeEpisodeFixture} beds={bedsFixture} onClose={vi.fn()} onSuccess={vi.fn()} />
    </QueryClientProvider>)

    const reasonInput = screen.getByLabelText('转床原因')
    expect(reasonInput).toHaveValue('')
    expect(await screen.findByText(/已自动过滤 1 张未关联当前入院科室/)).toBeInTheDocument()
  })

  it('P1-1: mounted admission query reacts to subsequent ?episodeId= route changes and clears blocking filters', async () => {
    const secondEpisode: InpatientEpisode = {
      ...activeEpisodeFixture,
      id: 'ep-second', encounterId: 'enc-second', episodeNo: 'IP20261103002',
      residentId: 'resident-b', residentName: '赵二院', healthRecordNo: 'HR9002',
      wardId: 'ward-2', wardName: '外一病区', bedId: 'bed-3', bedNo: '08床',
      insuranceRegistration: { status: 'REGISTERED', insuranceVisitNo: 'YB-202' },
    }
    const api = {
      inpatient: {
        bootstrap: vi.fn().mockResolvedValue({ beds: bedsFixture, episodes: [activeEpisodeFixture, secondEpisode] }),
        retryInsuranceRegistration: vi.fn(),
      },
      dictionaries: { systemEnum: inpatientSystemEnumMock() },
    } as unknown as RhnApi

    function Harness() {
      const navigate = useNavigate()
      return <>
        <button type="button" onClick={() => navigate('/inpatient/admission-query?episodeId=ep-second')}>跳至第二位患者</button>
        <button type="button" onClick={() => navigate('/inpatient/admission-query?episodeId=ep-active')}>跳回第一位患者</button>
        <InpatientAdmissionQueryWorkspace api={api} clinicalContext={clinicalContext} />
      </>
    }

    render(<MemoryRouter initialEntries={['/inpatient/admission-query?episodeId=ep-active']}>
      <QueryClientProvider client={createQueryClient()}>
        <Harness />
      </QueryClientProvider>
    </MemoryRouter>)

    // 首次定位到第一位在院患者
    expect(await screen.findByRole('heading', { name: '王在院' })).toBeInTheDocument()

    // 启用“医保登记失败”筛选（会隐藏第二位患者），再通过路由二次跳转定位第二位患者
    await userEvent.click(screen.getByRole('button', { name: '医保登记失败 (1)' }))
    await userEvent.click(screen.getByRole('button', { name: '跳至第二位患者' }))
    expect(await screen.findByRole('heading', { name: '赵二院' })).toBeInTheDocument()

    // 再次通过路由切回第一位患者
    await userEvent.click(screen.getByRole('button', { name: '跳回第一位患者' }))
    expect(await screen.findByRole('heading', { name: '王在院' })).toBeInTheDocument()
  })

  it('P1-2 & P2-1: admission form refreshes beds and clears stale bedId on 409 bed conflict, and opens modal bed picker', async () => {
    const bootstrap = vi.fn()
      .mockResolvedValueOnce({ beds: bedsFixture, episodes: [] })
      .mockResolvedValue({
        beds: [
          { ...bedsFixture[0], displayStatus: 'OCCUPIED', residentName: '刚被占用' },
          bedsFixture[1],
          bedsFixture[2],
        ],
        episodes: [],
      })
    const admit = vi.fn().mockRejectedValueOnce({ status: 409, code: 'INPATIENT_BED_OCCUPIED', message: '目标床位已被占用，请重新选择' })
    const api = {
      residents: { search: vi.fn().mockResolvedValue([residentA]) },
      inpatient: {
        bootstrap,
        admissionOptions: vi.fn().mockResolvedValue(admissionOptionsFixture),
        appointments: vi.fn().mockResolvedValue([]),
        admit,
      },
      dictionaries: {
        systemEnum: inpatientSystemEnumMock(),
        resolve: vi.fn().mockResolvedValue([]),
        applicable: vi.fn().mockResolvedValue([{ code: 'CASH', name: '现金', attributes: { TENDER_TYPE: 'CASH', PAYMENT_PRECISION: '0.01', ROUNDING_MODE: 'HALF_UP' } }]),
      },
    } as unknown as RhnApi

    render(<QueryClientProvider client={createQueryClient()}>
      <InpatientAdmissionWorkspace api={api} clinicalContext={clinicalContext} />
    </QueryClientProvider>)

    // 选择患者 + 内科（自动带出内一病区）+ 通过可视化选床弹窗选择 01床
    await userEvent.type(await screen.findByLabelText('患者姓名、证件或卡号'), '张患者')
    await userEvent.click(screen.getByRole('button', { name: '查询' }))
    await userEvent.click(await screen.findByRole('button', { name: /张患者/ }))
    await screen.findByRole('button', { name: '重新选择' })
    await userEvent.click(screen.getByLabelText('入院科室'))
    await userEvent.click(screen.getByRole('option', { name: '内科' }))

    // P1-3: 行内复合控件使用 .ui-field-inline 消除双层外框
    expect(document.querySelectorAll('.ui-field-inline').length).toBeGreaterThanOrEqual(2)

    // P2-1: 可视化选床使用居中宽弹窗（xwide），非全屏抽屉
    await userEvent.click(screen.getByRole('button', { name: '可视化选床' }))
    const pickerDialog = await screen.findByRole('dialog', { name: /可视化选床/ })
    expect(pickerDialog).toHaveClass('ui-dialog--xwide')
    expect(pickerDialog).not.toHaveClass('ui-drawer')
    await userEvent.click(within(pickerDialog).getByRole('button', { name: '选择 101房 01床' }))

    // 提交遭遇 409 床位冲突 -> 自动刷新 bootstrap 床位并清空已失效床位
    await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))
    expect(await screen.findByText(/已自动刷新最新床位列表，已清空冲突床位/)).toBeInTheDocument()
    await waitFor(() => expect(bootstrap.mock.calls.length).toBeGreaterThanOrEqual(2))
    expect(screen.getByLabelText('床位')).toHaveTextContent('暂不分床')
  })

  it('P2-3c: pending appointment badge stays in sync immediately when dialog fetches latest list or cancels appointment', async () => {
    const appt1: InpatientAppointment = {
      id: 'appt-1', revision: 0, appointmentNo: 'AP20261101', status: 'PENDING', statusText: '待入院',
      residentId: residentA.id, residentName: residentA.fullName, healthRecordNo: residentA.healthRecordNo,
      gender: '1', genderText: '男', birthDate: residentA.birthDate, organizationId: 'org-1',
      sourceEncounterId: 'op-1', orderingPractitionerId: 'doc-1', orderingDepartmentId: 'dept-im',
      admissionDepartmentId: 'dept-im', admissionDepartmentName: '内科',
      wardId: 'ward-1', wardName: '内一病区', expectedAdmissionDate: '2026-11-05', expiresOnDate: '2026-11-12',
      diagnoses: [], createdAt: '2026-11-01T09:00:00+08:00', updatedAt: '2026-11-01T09:00:00+08:00',
    }
    const appt2: InpatientAppointment = {
      ...appt1, id: 'appt-2', appointmentNo: 'AP20261102',
      residentId: residentB.id, residentName: residentB.fullName, healthRecordNo: residentB.healthRecordNo,
    }
    let serverAppointments: InpatientAppointment[] = [appt1]
    const appointments = vi.fn().mockImplementation(async () => [...serverAppointments])
    const cancelAppointment = vi.fn().mockImplementation(async (id: string) => {
      serverAppointments = serverAppointments.filter((item) => item.id !== id)
      return { ...appt1, id, status: 'CANCELLED', statusText: '已取消' }
    })
    const api = {
      residents: { search: vi.fn().mockResolvedValue([]) },
      inpatient: {
        bootstrap: vi.fn().mockResolvedValue({ beds: bedsFixture, episodes: [] }),
        admissionOptions: vi.fn().mockResolvedValue(admissionOptionsFixture),
        appointments,
        cancelAppointment,
      },
      dictionaries: { systemEnum: inpatientSystemEnumMock(), items: vi.fn().mockResolvedValue([]) },
      billing: { paymentMethods: vi.fn().mockResolvedValue([{ code: 'CASH', name: '现金', precision: '0.01', enabled: true, sortOrder: 1 }]) },
    } as unknown as RhnApi

    render(<QueryClientProvider client={createQueryClient()}>
      <InpatientAdmissionWorkspace api={api} clinicalContext={clinicalContext} />
    </QueryClientProvider>)

    // 初始待入院角标为 1
    const importButton = await screen.findByRole('button', { name: /预约调入/ })
    await waitFor(() => expect(importButton).toHaveTextContent('预约调入1'))

    // 服务端新增一条预约后，打开弹窗会立刻拉取最新列表并同步刷新主表单角标为 2（无需等待 30s）
    serverAppointments = [appt1, appt2]
    await userEvent.click(importButton)
    const dialog = await screen.findByRole('dialog', { name: '预约调入' })
    expect(await within(dialog).findByText(/AP20261102/)).toBeInTheDocument()
    await waitFor(() => expect(importButton).toHaveTextContent('预约调入2'))

    // 弹窗内取消一条预约后，主表单角标即时同步降为 1
    const cancelButtons = within(dialog).getAllByRole('button', { name: '取消预约' })
    await userEvent.click(cancelButtons[0])
    await userEvent.type(within(dialog).getByLabelText('取消原因'), '患者改期')
    await userEvent.click(within(dialog).getByRole('button', { name: '确认取消预约' }))
    await waitFor(() => expect(cancelAppointment).toHaveBeenCalledWith('appt-1', '患者改期'))
    await waitFor(() => expect(importButton).toHaveTextContent('预约调入1'))
  })
})

describe('医保住院登记重试', () => {
  const first = activeEpisodeFixture
  const second = { ...first, id: 'ep-b', residentId: 'r-b', episodeNo: 'IP2', residentName: '乙患者' }
  const registered: InpatientEpisode = { ...first, insuranceRegistration: {
    status: 'REGISTERED', insuranceVisitNo: 'YB-888', registeredAt: '2026-11-02T09:00:00+08:00',
  } }
  const press = async (name: string) => userEvent.click(await screen.findByRole('button', { name }))
  function start(episodes: () => InpatientEpisode[], retry: (id: string) => Promise<InpatientEpisode>) {
    const api = {
      inpatient: { bootstrap: async () => ({ beds: bedsFixture, episodes: episodes() }), retryInsuranceRegistration: retry },
      dictionaries: { systemEnum: inpatientSystemEnumMock() },
    } as unknown as RhnApi
    render(<QueryClientProvider client={createQueryClient()}>
      <InpatientAdmissionQueryWorkspace api={api} clinicalContext={clinicalContext} />
    </QueryClientProvider>)
  }

  it('失败队列清空后可以核对并关闭回执，查看记录不改变筛选', async () => {
    let current = first
    start(() => [current], async () => {
      current = registered
      return registered
    })
    await press('医保登记失败 (1)')
    await press('重试医保登记')
    await screen.findByText('没有匹配的登记记录')
    await screen.findByText(/王在院.*IP20261101001.*YB-888.*2026-11-02 09:00/)
    await press('查看该记录')
    expect(within(screen.getByRole('dialog')).getByText(/已登记 · YB-888/)).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await press('关闭回执')
    expect(screen.queryByText(/YB-888/)).toBeNull()
    expect(screen.getByText('没有匹配的登记记录')).toBeInTheDocument()
  })

  it.each(['旧数据', '接口失败'])('成功后列表返回%s保留回执，仅刷新列表', async (mode) => {
    let calls = 0
    const retry = vi.fn(async () => registered)
    start(() => {
      calls++
      if (mode === '接口失败' && calls === 2) throw new Error('列表查询异常')
      return [calls < 3 ? first : registered]
    }, retry)
    await press('重试医保登记')
    await screen.findByText(/YB-888.*列表待核对/)
    await waitFor(() => expect(screen.getByRole('button', { name: '刷新查询' })).toBeEnabled())
    expect(screen.queryByRole('button', { name: '重试医保登记' })).toBeNull()
    await press('刷新查询')
    await waitFor(() => expect(screen.queryByText(/列表待核对/)).toBeNull())
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('切换患者后原记录仍锁定，异常只出现在原患者详情', async () => {
    let fail!: (error: Error) => void
    const retry = vi.fn(() => new Promise<InpatientEpisode>((_, reject) => { fail = reject }))
    start(() => [first, second], retry)
    await press('重试医保登记')
    await userEvent.click(screen.getByText('02床 乙患者'))
    expect(screen.getByRole('button', { name: '重试医保登记' })).toBeEnabled()
    await userEvent.click(screen.getByText('02床 王在院'))
    const pending = await screen.findByRole('button', { name: /医保登记中/ })
    expect(pending).toBeDisabled()
    await userEvent.click(pending)
    expect(retry).toHaveBeenCalledTimes(1)
    fail(new Error('未收到医保响应'))
    await screen.findByText('未收到医保响应')
    await userEvent.click(screen.getByText('02床 乙患者'))
    expect(screen.queryByText('未收到医保响应')).toBeNull()
  })

  it('业务失败保留最新原因，错误患者回执不写入当前记录', async () => {
    const retry = vi.fn().mockResolvedValueOnce({ ...first, insuranceRegistration: { status: 'FAILED', message: '最新失败原因' } })
      .mockResolvedValueOnce({ ...registered, residentId: second.residentId })
    start(() => [first], retry)
    await press('重试医保登记')
    await screen.findAllByText(/最新失败原因/)
    await press('重试医保登记')
    await screen.findByText(/医保回执与当前住院记录不一致/)
    expect(screen.queryByText(/YB-888/)).toBeNull()
  })
})
