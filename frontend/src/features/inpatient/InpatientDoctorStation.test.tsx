import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { RhnApi } from '../../shared/rhnApi'
import { inpatientSystemEnumMock } from '../../test/inpatientSystemEnums'
import { InpatientDoctorStation } from './InpatientDoctorStation'

vi.mock('./CanvasMedicalRecordEditor', () => ({ prefetchCanvasEditor: vi.fn() }))

const context = { organization: { id: 'org', name: '县医院' }, department: { id: 'dept', name: '内科' } } as ClinicalContext
const episodes = ['张三', '李四'].map((residentName, i) => ({ id: `ep-${i}`, encounterId: `enc-${i}`,
  organizationId: 'org', departmentId: 'dept', departmentName: '内科', residentId: `r-${i}`, residentName,
  episodeNo: `ZY00${i}`, status: 'ADMITTED', bedNo: `0${i + 1}床`, admittedAt: '2026-08-30T08:00:00+08:00' }))

function renderStation() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const inpatient = {
    bootstrap: vi.fn().mockResolvedValue({ episodes, beds: [] }), createOrderDraft: vi.fn(),
    doctorOrderWorklist: vi.fn().mockResolvedValue({ orders: [] }), nurseOrderWorklist: vi.fn().mockResolvedValue({ tasks: [] }),
    admissionDiagnoses: vi.fn().mockResolvedValue({ diagnoses: [{ code: 'D1', display: '测试诊断', diagnosisType: 'PRIMARY' }] }),
  }
  const api = { inpatient, dictionaries: { systemEnum: inpatientSystemEnumMock() },
    masterData: { activeMedicationRoutes: vi.fn().mockResolvedValue([]), activeOrderFrequencies: vi.fn().mockResolvedValue([]) },
    pharmacy: { wardDeliveries: vi.fn().mockResolvedValue([]) }, residents: { allergies: vi.fn().mockResolvedValue([]) },
  } as unknown as RhnApi
  render(<QueryClientProvider client={client}><MemoryRouter>
    <InpatientDoctorStation api={api} clinicalContext={context} />
  </MemoryRouter></QueryClientProvider>)
  return inpatient
}

const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }))
async function startOrder(name = '原患者草稿') {
  await click(/进入01床张三/)
  await addSmartOrder(name)
}

async function addSmartOrder(name: string) {
  await screen.findByRole('table', { name: '住院医嘱' })
  const trigger = screen.queryByRole('button', { name: /添加医嘱/ })
  if (trigger) await userEvent.click(trigger)
  await userEvent.click(await screen.findByRole('combobox', { name: '智能检索住院医嘱' }))
  const searchInput = await screen.findByLabelText('远程检索')
  await userEvent.type(searchInput, `@${name}`)
  await userEvent.click(await screen.findByRole('option', { name: new RegExp(name) }))
  const noteInput = await screen.findByLabelText('住院医嘱执行说明')
  await userEvent.type(noteInput, '{Enter}')
}

describe('住院医生站患者切换', () => {
  it('keeps a draft on cancel and discards it only for a confirmed patient switch with cached data', async () => {
    const api = renderStation()
    await click(/进入02床李四/)
    await screen.findByText('患者医嘱')
    await click('患者池')
    await startOrder()
    await userEvent.click(within(screen.getByLabelText('在院患者列表')).getByRole('button', { name: /02床.*李四/ }))
    expect(screen.queryByLabelText('李四患者上下文')).not.toBeInTheDocument()
    await click('继续编辑')
    expect(screen.getByText('原患者草稿')).toBeInTheDocument()
    await userEvent.click(within(screen.getByLabelText('在院患者列表')).getByRole('button', { name: /02床.*李四/ }))
    await click('放弃修改并切换患者')
    expect(screen.getByLabelText('李四患者上下文')).toBeInTheDocument()
    expect(screen.queryByText('原患者草稿')).not.toBeInTheDocument()
    expect(api.createOrderDraft).not.toHaveBeenCalled()
  })

  it('filters the rail without leaving a draft and guards the tab, close and back actions', async () => {
    const api = renderStation()
    await startOrder()
    await userEvent.type(screen.getByLabelText('筛选在院患者'), 'ZY001{Enter}')
    expect(screen.getByLabelText('张三患者上下文')).toBeInTheDocument()
    expect(api.bootstrap).toHaveBeenCalledTimes(1)
    expect(within(screen.getByLabelText('在院患者列表')).queryByRole('button', { name: /01床.*张三/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: '诊断' }))
    await click('继续编辑')
    await click('患者池')
    await click('放弃修改并返回患者池')
    expect(screen.getByLabelText('在院患者床位卡片')).toBeInTheDocument()
  })

  it('opens the selected queue from the overview and resets the filter on patient switch', async () => {
    const api = renderStation()
    const row = { orderCategory: 'NURSING', durationType: 'TEMPORARY', tasks: [] }
    api.doctorOrderWorklist.mockResolvedValueOnce({ orders: [
      { ...row, id: 'a', itemName: '待签项目', status: 'DRAFT' }, { ...row, id: 'b', itemName: '已签项目', status: 'SIGNED' },
    ] })
    await click(/进入01床张三/)
    await screen.findByText('待签项目')
    await userEvent.click(screen.getByRole('tab', { name: '患者概览' }))
    await click('待签署 1')
    expect(screen.getByText('待签项目')).toBeInTheDocument()
    expect(screen.queryByText('已签项目')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: /待护士核对/ }))
    expect(screen.getByText('已签项目')).toBeInTheDocument()
    await click(/02床.*李四/)
    await waitFor(() => expect(within(screen.getByRole('radiogroup', { name: '医嘱状态筛选' })).getByRole('radio', { name: /全部/ })).toBeChecked())
    expect(screen.queryByText('已签项目')).not.toBeInTheDocument()
  })

  it('keeps edited diagnoses on cancel and prompts before returning to orders', async () => {
    renderStation()
    await click(/进入01床张三/)
    await userEvent.click(screen.getByRole('tab', { name: '诊断' }))
    await click(/^移除 /)
    await userEvent.click(screen.getByRole('tab', { name: '医嘱' }))
    expect(screen.getByText(/住院诊断尚未保存/)).toBeInTheDocument()
    await click('继续编辑')
    expect(screen.getByText(/首条诊断自动设为主诊断/)).toBeInTheDocument()
    await click(/02床.*李四/)
    await click('放弃修改并切换患者')
    expect(await screen.findByText('测试诊断')).toBeInTheDocument()
  })

  it('preserves a failed draft and still prompts before leaving', async () => {
    const api = renderStation()
    api.createOrderDraft.mockRejectedValueOnce(new Error('草稿保存失败'))
    await startOrder()
    await click('保存 (1)')
    await screen.findByText(/草稿保存失败/)
    await click(/02床.*李四/)
    await click('继续编辑')
    expect(screen.getByText('原患者草稿')).toBeInTheDocument()
    expect(api.createOrderDraft).toHaveBeenCalledTimes(1)
  })

  it('preserves a stop reason across empty filters and guards patient changes', async () => {
    const api = renderStation()
    api.doctorOrderWorklist.mockResolvedValueOnce({ orders: [{ id: 'o1', orderNo: 'IO001', orderCategory: 'NURSING',
      durationType: 'LONG_TERM', itemName: '护理项目', status: 'ACTIVE', tasks: [] }] })
    await click(/进入01床张三/)
    await click('停嘱')
    const reason = screen.getByLabelText('停嘱原因 护理项目')
    await userEvent.clear(reason)
    await userEvent.type(reason, '原患者停嘱原因')
    await userEvent.click(screen.getByRole('radio', { name: /待签署/ }))
    expect(screen.queryByLabelText('停嘱原因 护理项目')).not.toBeInTheDocument()
    await click('查看全部医嘱')
    expect(screen.getByLabelText('停嘱原因 护理项目')).toHaveValue('原患者停嘱原因')
    await click(/02床.*李四/)
    await click('继续编辑')
    expect(screen.getByLabelText('停嘱原因 护理项目')).toHaveValue('原患者停嘱原因')
  })

  it('blocks navigation during save, then switches directly after a successful save', async () => {
    const api = renderStation()
    let finish!: (value: unknown) => void
    api.createOrderDraft.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    await startOrder()
    await click('保存 (1)')
    await waitFor(() => expect(api.createOrderDraft).toHaveBeenCalledWith(expect.objectContaining({ episodeId: 'ep-0' })))
    await click(/02床.*李四/)
    expect(screen.getByLabelText('张三患者上下文')).toBeInTheDocument()
    expect(screen.getByText('原患者草稿')).toBeInTheDocument()
    finish({
      id: 'saved-1', revision: 0, orderNo: 'IO901', orderCategory: 'NURSING', durationType: 'TEMPORARY',
      status: 'DRAFT', episodeId: 'ep-0', itemCode: 'NURSING', itemName: '原患者草稿', tasks: [],
    })
    await screen.findByText(/已保存 1 条医嘱草稿/)
    expect(screen.queryByText('原患者草稿')).not.toBeInTheDocument()
    await click(/02床.*李四/)
    expect(await screen.findByLabelText('李四患者上下文')).toBeInTheDocument()
  })
})

describe('住院医生站床位卡片、今日工作台与多患者Tab', () => {
  function renderWithSummaries() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    const todayIso = new Date().toISOString()
    const richEpisodes = [
      { ...episodes[0], admittedAt: todayIso, primaryPractitionerName: '沈医生', paymentMethodCodeText: '居民医保' },
      { ...episodes[1], admittedAt: '2026-08-30T08:00:00+08:00', conditionCode: 'CRITICAL', primaryPractitionerName: '陈医生' },
    ]
    const inpatient = {
      bootstrap: vi.fn().mockResolvedValue({ episodes: richEpisodes, beds: [] }),
      stationSummaries: vi.fn().mockResolvedValue({
        generatedAt: todayIso,
        patients: [
          {
            episodeId: 'ep-0', encounterId: 'enc-0', residentId: 'r-0',
            primaryDiagnosisDisplay: '慢性阻塞性肺疾病', allergyStatus: 'ALLERGY', allergySubstances: ['青霉素'],
            riskFlags: ['跌倒高风险'], depositAmount: 500, totalChargeAmount: 900, balanceAmount: -400, arrears: true,
            draftOrderCount: 2, pendingVerificationOrderCount: 1, pendingTaskCount: 0, overdueTaskCount: 0,
          },
          {
            episodeId: 'ep-1', encounterId: 'enc-1', residentId: 'r-1',
            primaryDiagnosisDisplay: '急性肺炎', allergyStatus: 'NO_KNOWN', allergySubstances: [],
            riskFlags: [], depositAmount: 3000, totalChargeAmount: 800, balanceAmount: 2200, arrears: false,
            draftOrderCount: 0, pendingVerificationOrderCount: 0, pendingTaskCount: 0, overdueTaskCount: 0,
          },
        ],
      }),
      appointments: vi.fn().mockResolvedValue([
        {
          id: 'apt-1', appointmentNo: 'IPAPT001', status: 'PENDING', residentId: 'r-9', residentName: '王五',
          gender: '1', admissionDepartmentName: '呼吸内科', wardName: '综合病区',
          expectedAdmissionDate: '2026-12-17', diagnosisDisplay: '支气管炎', orderingPractitionerName: '林医生',
        },
      ]),
      createOrderDraft: vi.fn(),
      doctorOrderWorklist: vi.fn().mockResolvedValue({
        orders: [{ id: 'd1', orderCategory: 'NURSING', durationType: 'TEMPORARY', itemName: '草稿嘱托', status: 'DRAFT', tasks: [] }],
      }),
      nurseOrderWorklist: vi.fn().mockResolvedValue({ tasks: [] }),
      admissionDiagnoses: vi.fn().mockResolvedValue({ diagnoses: [] }),
    }
    const api = {
      inpatient,
      dictionaries: { systemEnum: inpatientSystemEnumMock() },
      masterData: { activeMedicationRoutes: vi.fn().mockResolvedValue([]), activeOrderFrequencies: vi.fn().mockResolvedValue([]) },
      pharmacy: { wardDeliveries: vi.fn().mockResolvedValue([]) },
      residents: { allergies: vi.fn().mockResolvedValue([]) },
    } as unknown as RhnApi
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter><InpatientDoctorStation api={api} clinicalContext={context} /></MemoryRouter>
      </QueryClientProvider>,
    )
    return inpatient
  }

  it('renders dense bed cards with diagnosis, allergy and arrears and switches to list table', async () => {
    renderWithSummaries()
    const cards = await screen.findByLabelText('在院患者床位卡片')
    expect(await within(cards).findByText('慢性阻塞性肺疾病')).toBeInTheDocument()
    expect(within(cards).getByText('急性肺炎')).toBeInTheDocument()
    expect(within(cards).getByLabelText('待签署草稿 2 条')).toBeInTheDocument()
    expect(within(cards).getByLabelText('费用欠费')).toBeInTheDocument()
    expect(within(cards).getByLabelText('已知过敏：青霉素')).toBeInTheDocument()
    expect(within(cards).getAllByLabelText(/常规护理|一级护理|二级护理|三级护理|特级护理/).length).toBeGreaterThan(0)

    await userEvent.click(screen.getByRole('radio', { name: '欠费' }))
    expect(screen.getByText('慢性阻塞性肺疾病')).toBeInTheDocument()
    expect(screen.queryByText('急性肺炎')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: '全部' }))
    await userEvent.click(screen.getByRole('radio', { name: '列表' }))
    expect(screen.getByRole('table', { name: '在院患者' })).toBeInTheDocument()
  })

  it('shows today workbench stats, pending appointments and opens draft orders directly', async () => {
    renderWithSummaries()
    await screen.findByText('慢性阻塞性肺疾病')
    await userEvent.click(screen.getByRole('tab', { name: /今日工作台/ }))

    expect(await screen.findByLabelText('医生站今日工作台')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /待入院预约/ }))
    expect(await screen.findByText('IPAPT001')).toBeInTheDocument()
    expect(screen.getByText('王五')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /待签署草稿/ }))
    await click('去签署')
    expect(await screen.findByLabelText('张三患者上下文')).toBeInTheDocument()
    expect(within(screen.getByRole('radiogroup', { name: '医嘱状态筛选' })).getByRole('radio', { name: /待签署/ })).toBeChecked()
  })

  it('supports multiple patient tabs with unsaved draft guard and clean close fallback', async () => {
    renderWithSummaries()
    await screen.findByLabelText('在院患者床位卡片')
    await click(/进入01床张三/)
    await click(/02床.*李四/)

    const nav = screen.getByRole('region', { name: '已打开患者' })
    expect(within(nav).getByRole('button', { name: '01床 张三' })).toBeInTheDocument()
    expect(within(nav).getByRole('button', { name: '02床 李四' })).toBeInTheDocument()

    // 在李四处录入未保存草稿
    await addSmartOrder('多患者Tab测试草稿')

    // 关闭非当前激活的张三页签不应触发拦截也不丢李四草稿
    await userEvent.click(within(nav).getByRole('button', { name: '关闭01床张三页签' }))
    expect(within(nav).queryByRole('button', { name: '01床 张三' })).not.toBeInTheDocument()
    expect(screen.getByText('多患者Tab测试草稿')).toBeInTheDocument()

    // 关闭当前激活的李四页签需拦截，确认放弃后无其余页签自动回到床位卡片
    await userEvent.click(within(nav).getByRole('button', { name: '关闭02床李四页签' }))
    expect(screen.getByText(/待保存医嘱尚未保存/)).toBeInTheDocument()
    await click('放弃修改并关闭患者页签')
    expect(await screen.findByLabelText('在院患者床位卡片')).toBeInTheDocument()
  })

  it('allows doctor read-only access to nursing docs hub and billing ledger inside workspace', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    const richEpisodes = [
      { ...episodes[0], admittedAt: '2026-08-30T08:00:00+08:00', primaryPractitionerName: '沈医生' },
    ]
    const inpatient = {
      bootstrap: vi.fn().mockResolvedValue({ episodes: richEpisodes, beds: [] }),
      stationSummaries: vi.fn().mockResolvedValue({ generatedAt: '2026-08-30T08:00:00+08:00', patients: [] }),
      appointments: vi.fn().mockResolvedValue([]),
      doctorOrderWorklist: vi.fn().mockResolvedValue({ orders: [] }),
      nurseOrderWorklist: vi.fn().mockResolvedValue({ tasks: [] }),
      admissionDiagnoses: vi.fn().mockResolvedValue({ diagnoses: [] }),
      temperatureChart: vi.fn().mockResolvedValue({
        readOnly: false,
        observations: [],
        events: [],
        days: [],
      }),
      nursingRecords: vi.fn().mockResolvedValue([
        {
          id: 'nr-1',
          occurredAt: '2026-08-30T10:00:00+08:00',
          recordType: 'CONDITION',
          recorderName: '陈护士',
          content: { focus: '生命体征监测', observation: '神志清醒，无发热' },
          observationSummary: { temperatureCelsius: 36.6, pulseRate: 76, riskFlags: [] },
        },
      ]),
      billing: vi.fn().mockResolvedValue({
        currencyCode: 'CNY',
        depositAmount: 2000,
        postedChargeAmount: 650,
        estimatedOrderAmount: 120,
        estimatedBedAmount: 80,
        estimatedTotalAmount: 850,
        estimatedOutstandingAmount: 0,
        paymentDue: false,
        deposits: [],
        costLines: [{
          sourceType: 'ORDER_CHARGE',
          sourceId: 'c-1',
          itemCode: 'FEE01',
          itemName: '静脉输液费',
          quantity: 1,
          unitCode: '次',
          totalAmount: 15,
          currencyCode: 'CNY',
          occurredAt: '2026-08-30T10:00:00+08:00',
          posted: true,
        }],
      }),
      dailyStatement: vi.fn().mockResolvedValue({
        postedAmount: 15,
        estimatedAmount: 0,
        categorySummaries: [{ categoryName: '治疗费', amount: 15 }],
        lines: [],
      }),
    }
    const api = {
      inpatient,
      clinicalSafety: { vitalSignRules: vi.fn().mockResolvedValue({ rules: [] }) },
      dictionaries: { systemEnum: inpatientSystemEnumMock(), resolve: vi.fn().mockResolvedValue([]) },
      masterData: { activeMedicationRoutes: vi.fn().mockResolvedValue([]), activeOrderFrequencies: vi.fn().mockResolvedValue([]) },
      pharmacy: { wardDeliveries: vi.fn().mockResolvedValue([]) },
      residents: { allergies: vi.fn().mockResolvedValue([]) },
    } as unknown as RhnApi

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter><InpatientDoctorStation api={api} clinicalContext={context} /></MemoryRouter>
      </QueryClientProvider>,
    )

    await click(/进入01床张三/)
    await userEvent.click(screen.getByRole('tab', { name: '护理与体温单' }))
    expect(await screen.findByLabelText('护理文书只读阅览')).toBeInTheDocument()
    expect(screen.getByText('只读阅览')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '体征录入' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('tab', { name: '一般护理记录单' }))
    expect(await screen.findByText('县医院 一般护理记录单')).toBeInTheDocument()
    expect(screen.getByText('神志清醒，无发热')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新增护理记录' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('tab', { name: '费用账卡' }))
    expect(await screen.findByRole('group', { name: '住院费用汇总' })).toBeInTheDocument()
    expect(screen.getByText('只读查看')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '查看费用明细（1 项）' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '收取预交金' })).not.toBeInTheDocument()
  })
})
