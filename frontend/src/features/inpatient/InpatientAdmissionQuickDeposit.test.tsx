import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { InpatientBed, InpatientEpisode } from '../../shared/api/inpatientApi'
import type { Resident } from '../../shared/model'
import type { RhnApi } from '../../shared/rhnApi'
import { InpatientDepositWorkspace } from './InpatientDepositWorkspace'
import { InpatientAdmissionWorkspace } from './InpatientWorkspace'
import { inpatientSystemEnumMock } from '../../test/inpatientSystemEnums'

const resident: Resident = {
  id: 'resident-1', healthRecordNo: 'HR0001', fullName: '张三', maskedNationalId: '3301********1234',
  gender: '1', birthDate: '1990-01-01', deceased: false, createdAt: '2026-08-29T01:00:00Z',
  status: 'ACTIVE', version: 0, identifiers: [], phone: '13900000001',
}

const bed: InpatientBed = {
  id: 'bed-1', revision: 0, organizationId: 'org-1', departmentId: 'dept-1', departmentName: '综合病区',
  wardId: 'ward-1', wardName: '综合病区', roomId: 'room-1', roomName: '一病室', code: 'B01', bedNo: '01床',
  bedType: 'PHYSICAL', genderRestriction: 'ANY', operationalStatus: 'AVAILABLE', displayStatus: 'AVAILABLE',
}

const episode: InpatientEpisode = {
  id: 'episode-1', revision: 0, episodeNo: 'IP20260831001', status: 'ADMITTED', residentId: resident.id,
  residentName: resident.fullName, healthRecordNo: resident.healthRecordNo, gender: resident.gender,
  birthDate: resident.birthDate, organizationId: 'org-1', departmentId: 'dept-1', departmentName: '综合病区',
  encounterId: 'encounter-1', encounterNo: 'E001', wardId: bed.wardId, wardName: bed.wardName,
  roomId: bed.roomId, roomName: bed.roomName, bedId: bed.id, bedNo: bed.bedNo,
  admittedAt: '2026-08-31T08:00:00+08:00',
}

describe('InpatientAdmissionWorkspace quick deposit', () => {
  it.each([false, true])('collects an optional deposit and preserves admission success when refresh fails: %s', async (refreshFails) => {
    const admit = vi.fn().mockResolvedValue(episode)
    const registerDeposit = vi.fn().mockResolvedValue({ paymentId: 'payment-1', paymentNo: 'IPD-1',
      amount: 500, currencyCode: 'CNY', paymentMethodCode: 'CASH', paidAt: '2026-08-31T08:00:00+08:00',
      duplicate: false, account: {},
    })
    const bootstrap = vi.fn().mockResolvedValue({ beds: [bed], episodes: [] })
    const api = { inpatient: { bootstrap,
      admit, registerDeposit }, residents: { search: vi.fn().mockResolvedValue([resident]) },
      dictionaries: { resolve: vi.fn().mockResolvedValue([
        { code: 'SPOUSE', name: '配偶', sortOrder: 10 },
        { code: 'CHILD', name: '子女', sortOrder: 30 },
      ]), applicable: vi.fn().mockResolvedValue([{ code: 'CASH', name: '现金',
        attributes: { TENDER_TYPE: 'CASH', PAYMENT_PRECISION: '0.01', ROUNDING_MODE: 'HALF_UP' } }]),
      systemEnum: inpatientSystemEnumMock() },
    } as unknown as RhnApi
    const clinicalContext = { organization: { id: 'org-1', name: '县医院' },
      department: { id: 'dept-1', name: '综合病区' } } as ClinicalContext
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    vi.stubGlobal('crypto', { randomUUID: () => 'command-1' })

    render(<QueryClientProvider client={client}><InpatientAdmissionWorkspace api={api}
      clinicalContext={clinicalContext} /></QueryClientProvider>)

    await screen.findByRole('region', { name: '患者确认' })
    await userEvent.type(screen.getByLabelText('患者姓名、证件或卡号'), '330102199001011234')
    await userEvent.click(screen.getByRole('button', { name: '查询' }))
    expect(await screen.findByRole('button', { name: '重新选择' })).toBeInTheDocument()
    expect(screen.getByText('张三')).toBeInTheDocument()
    expect(screen.queryByText('从居民主索引选择患者，避免重复建档')).not.toBeInTheDocument()
    expect(screen.queryByText('登记入院时间、来源、方式及病情状态')).not.toBeInTheDocument()
    expect(screen.getByLabelText('联系电话')).toHaveValue('')
    // V2 默认预填高频值（AC5）
    expect(screen.getByLabelText('入院途径')).toHaveTextContent('门诊建议入院')
    expect(screen.getByLabelText('入院方式')).toHaveTextContent('步行')
    expect(screen.getByLabelText('入院病情')).toHaveTextContent('一般')
    expect(screen.getByLabelText('护理级别')).toHaveTextContent('三级护理')
    expect(screen.getByLabelText('付费方式')).toHaveTextContent('基本医疗保险')
    expect(screen.getByLabelText('饮食类别')).toHaveTextContent('请选择')
    for (const [label, option] of [['入院途径', '急诊入院'], ['入院方式', '轮椅'],
      ['入院病情', '急症'], ['护理级别', '一级护理'], ['付费方式', '自费']]) {
      await userEvent.click(screen.getByLabelText(label))
      await userEvent.click(screen.getByRole('option', { name: option }))
    }
    await userEvent.click(screen.getByLabelText('入院科室'))
    await userEvent.click(screen.getByRole('option', { name: /综合病区/ }))
    // 唯一关联病区自动选中
    expect(screen.getByLabelText('入院病区')).toHaveTextContent('综合病区')
    await userEvent.type(screen.getByLabelText('联系人姓名'), '李家属')
    const relationship = screen.getByLabelText('与患者关系')
    await waitFor(() => expect(relationship).toBeEnabled())
    await userEvent.click(relationship)
    await userEvent.click(await screen.findByRole('option', { name: /子女/ }))
    await userEvent.type(screen.getByLabelText('联系电话'), '13800000000')
    await userEvent.type(screen.getByLabelText('快捷预交金'), '500')
    if (refreshFails) bootstrap.mockRejectedValue(new Error('床位刷新失败'))
    await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))

    await waitFor(() => expect(admit).toHaveBeenCalledWith(expect.objectContaining({
      residentId: resident.id, admissionDepartmentId: 'dept-1', wardId: 'ward-1', bedId: undefined, emergencyContactName: '李家属',
      admissionTypeCode: 'EMERGENCY', admissionSourceCode: 'EMERGENCY', admissionMethodCode: 'WHEELCHAIR',
      conditionCode: 'URGENT', nursingLevelCode: 'LEVEL_I', dietCode: undefined, paymentMethodCode: 'SELF_PAY',
      emergencyContactRelationship: 'CHILD', emergencyContactPhone: '13800000000',
    })))
    await waitFor(() => expect(registerDeposit).toHaveBeenCalledWith(episode.id, expect.objectContaining({
      amount: 500, currencyCode: 'CNY', paymentMethodCode: 'CASH', description: '张三入院快捷预交金',
    })))
    expect(await screen.findByText(/快捷预交金.*¥500.00（现金）已收取，凭证号 IPD-1/)).toBeInTheDocument()
  })

  it('shows warning status, amount, method, and direct deposit button when quick deposit fails', async () => {
    const admit = vi.fn().mockResolvedValue(episode)
    const registerDeposit = vi.fn().mockRejectedValue(new Error('收款网关超时'))
    const onNavigate = vi.fn()
    const api = {
      inpatient: { bootstrap: vi.fn().mockResolvedValue({ beds: [bed], episodes: [] }), admit, registerDeposit },
      residents: { search: vi.fn().mockResolvedValue([resident]) },
      dictionaries: {
        resolve: vi.fn().mockResolvedValue([]),
        applicable: vi.fn().mockResolvedValue([
          { code: 'CASH', name: '现金', sortOrder: 1, attributes: { TENDER_TYPE: 'CASH', PAYMENT_PRECISION: '0.1', ROUNDING_MODE: 'HALF_UP' } },
          { code: 'WECHAT', name: '微信支付', sortOrder: 2, attributes: { TENDER_TYPE: 'THIRD_PARTY', PAYMENT_PRECISION: '0.01', ROUNDING_MODE: 'HALF_UP' } },
        ]),
        systemEnum: inpatientSystemEnumMock(),
      },
    } as unknown as RhnApi
    const clinicalContext = { organization: { id: 'org-1', name: '县医院' }, department: { id: 'dept-1', name: '综合病区' } } as ClinicalContext
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

    render(<QueryClientProvider client={client}><InpatientAdmissionWorkspace api={api} clinicalContext={clinicalContext} onNavigate={onNavigate} /></QueryClientProvider>)

    await screen.findByRole('region', { name: '患者确认' })
    await userEvent.type(screen.getByLabelText('患者姓名、证件或卡号'), '330102199001011234')
    await userEvent.click(screen.getByRole('button', { name: '查询' }))
    await screen.findByRole('button', { name: '重新选择' })
    await userEvent.click(screen.getByLabelText('入院科室'))
    await userEvent.click(await screen.findByRole('option', { name: /综合病区/ }))
    await userEvent.click(screen.getByLabelText('付费方式'))
    await userEvent.click(await screen.findByRole('option', { name: '自费' }))
    await userEvent.type(screen.getByLabelText('快捷预交金'), '500')
    await userEvent.click(screen.getByLabelText('预交金支付方式'))
    await userEvent.click(await screen.findByRole('option', { name: '微信支付' }))
    await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))

    expect(await screen.findByText('入院完成 · 待补收预交金')).toBeInTheDocument()
    const warning = screen.getByText(/入院登记已完成，但快捷预交金.*¥500\.00（微信支付）收取失败：收款网关超时/)
    expect(warning.textContent).toContain('先在“预交金管理”核对流水')
    await userEvent.click(screen.getByRole('button', { name: '前往预交金管理补办' }))
    expect(onNavigate).toHaveBeenCalledWith('/inpatient/deposits?encounterId=encounter-1')
  })

  it('shows payment method in summary, clears dirty method when amount cleared, isolates org cache, and validates bounds/empty methods', async () => {
    const applicable = vi.fn().mockResolvedValue([
      { code: 'CASH', name: '现金', sortOrder: 1, attributes: { TENDER_TYPE: 'CASH', PAYMENT_PRECISION: '0.1', ROUNDING_MODE: 'HALF_UP' } },
      { code: 'WECHAT', name: '微信支付', sortOrder: 2, attributes: { TENDER_TYPE: 'THIRD_PARTY', PAYMENT_PRECISION: '0.01', ROUNDING_MODE: 'HALF_UP' } },
    ])
    const admit = vi.fn()
    const api = {
      inpatient: { bootstrap: vi.fn().mockResolvedValue({ beds: [bed], episodes: [] }), admit, registerDeposit: vi.fn() },
      residents: { search: vi.fn().mockResolvedValue([resident]) },
      dictionaries: { resolve: vi.fn().mockResolvedValue([]), applicable, systemEnum: inpatientSystemEnumMock() },
    } as unknown as RhnApi
    const ctx1 = { organization: { id: 'org-1', name: '县医院' }, department: { id: 'dept-1', name: '综合病区' } } as ClinicalContext
    const ctx2 = { organization: { id: 'org-2', name: '分院' }, department: { id: 'dept-2', name: '外科' } } as ClinicalContext
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 }, mutations: { retry: false } } })

    const { rerender, unmount } = render(<QueryClientProvider client={client}><InpatientAdmissionWorkspace api={api} clinicalContext={ctx1} /></QueryClientProvider>)

    await screen.findByRole('region', { name: '患者确认' })
    const depositInput = screen.getByLabelText('快捷预交金')
    await userEvent.type(depositInput, '500')
    await userEvent.click(screen.getByLabelText('预交金支付方式'))
    await userEvent.click(await screen.findByRole('option', { name: '微信支付' }))
    expect(document.querySelector('.inpatient-admission-summary')?.textContent).toContain('收取预交金 ¥500.00（微信支付）')

    // Clearing deposit amount also clears chosenDepositMethod so resetting does not prompt
    await userEvent.clear(depositInput)
    await userEvent.click(screen.getByRole('button', { name: '重置表单' }))
    expect(screen.queryByText('确认重置表单？')).not.toBeInTheDocument()

    // Oversized amount is blocked before submission
    await userEvent.type(screen.getByLabelText('快捷预交金'), '9999999999999999999')
    expect(screen.getByText('预交金金额不能超过 999,999,999.99 元')).toBeInTheDocument()

    // Switching org fetches cashier payment methods for the new org
    rerender(<QueryClientProvider client={client}><InpatientAdmissionWorkspace api={api} clinicalContext={ctx2} /></QueryClientProvider>)
    await waitFor(() => expect(applicable).toHaveBeenCalledTimes(2))

    // Empty cashier payment methods explains configuration issue
    unmount()
    applicable.mockResolvedValue([])
    const clientEmpty = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(<QueryClientProvider client={clientEmpty}><InpatientAdmissionWorkspace api={api} clinicalContext={ctx1} /></QueryClientProvider>)
    await userEvent.type(await screen.findByLabelText('快捷预交金'), '100')
    await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))
    expect((await screen.findAllByText('暂无可用的收银支付方式，请联系管理员配置')).length).toBeGreaterThan(0)
    expect(admit).not.toHaveBeenCalled()
  })

  it('prevents selecting wrong patient on /inpatient/deposits when encounterId is missing or hidden by prior search', async () => {
    const episodeOld: InpatientEpisode = {
      ...episode, id: 'ep-old', episodeNo: 'IP20260801001', residentId: 'resident-old',
      residentName: '王旧人', healthRecordNo: 'HR0099', encounterId: 'encounter-old', encounterNo: 'E099',
    }
    let includeNew = false
    const bootstrap = vi.fn().mockImplementation((_status: string, kw?: string) => {
      if (kw === '王旧人') return Promise.resolve({ beds: [bed], episodes: [episodeOld] })
      return Promise.resolve({ beds: [bed], episodes: includeNew ? [episodeOld, episode] : [episodeOld] })
    })
    const api = {
      inpatient: {
        bootstrap,
        billing: vi.fn().mockResolvedValue({
          episodeId: episode.id, currencyCode: 'CNY', depositAmount: 0, estimatedTotalAmount: 0,
          estimatedOutstandingAmount: 0, paymentDue: false, deposits: [], costLines: [],
        }),
      },
      dictionaries: {
        applicable: vi.fn().mockResolvedValue([
          { code: 'CASH', name: '现金', sortOrder: 1, attributes: { TENDER_TYPE: 'CASH', PAYMENT_PRECISION: '0.1', ROUNDING_MODE: 'HALF_UP' } },
        ]),
        systemEnum: inpatientSystemEnumMock(),
      },
    } as unknown as RhnApi
    const ctx = { organization: { id: 'org-1', name: '县医院' }, department: { id: 'dept-1', name: '综合病区' } } as ClinicalContext
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

    function Harness() {
      const navigate = useNavigate()
      return <>
        <button type="button" onClick={() => navigate('/inpatient/deposits?encounterId=encounter-1')}>跳转新患者补办</button>
        <InpatientDepositWorkspace api={api} clinicalContext={ctx} />
      </>
    }

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/inpatient/deposits?encounterId=encounter-1']}>
          <Routes>
            <Route path="/inpatient/deposits" element={<Harness />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Missing target: warns and refuses to auto-select episodeOld
    expect(await screen.findByText(/未在当前住院列表中找到目标患者/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '收取预交金' })).not.toBeInTheDocument()

    // Refreshing once backend returns new episode automatically selects it
    includeNew = true
    await userEvent.click(screen.getByRole('button', { name: '刷新列表' }))
    expect(await screen.findByRole('button', { name: '收取预交金' })).toBeInTheDocument()
    expect(screen.queryByText(/未在当前住院列表中找到目标患者/)).not.toBeInTheDocument()

    // Filter to 王旧人, then navigate again to encounter-1: clears prior search and selects 张三
    await userEvent.type(screen.getByRole('searchbox'), '王旧人{enter}')
    await waitFor(() => expect(bootstrap).toHaveBeenCalledWith('ALL', '王旧人'))
    await userEvent.click(screen.getByRole('button', { name: '跳转新患者补办' }))
    await waitFor(() => expect(screen.getAllByText(/IP20260831001/).length).toBeGreaterThan(0))
  })
})
