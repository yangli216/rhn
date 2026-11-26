import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { UnifiedOrderListEditor, syncMedicationDraftGroup, type ServicePlanDraft } from './UnifiedOrderListEditor'
import { calculatePackageQuantity } from './orders/medicationQuantity'
import type { ActiveOrderFrequency } from '../../shared/api/masterDataApi'
import type { MedicationPlanDraft } from './PrescriptionListEditor'
import type { Encounter } from '../../shared/model'
import type { RhnApi } from '../../shared/rhnApi'

describe('UnifiedOrderListEditor', () => {
  const mockApi = {
    encounters: {
      orderableMedications: vi.fn().mockResolvedValue([]),
      searchExaminationOrders: vi.fn().mockResolvedValue({ services: [], candidates: [] }),
    },
    organization: {
      department: vi.fn().mockResolvedValue({ department: { id: 'dept-1', organizationId: 'org-1', name: '真实执行科室', sdOrgStatus: 'ACTIVE', validFrom: '2020-01-01', validTo: null } }),
      departments: vi.fn().mockResolvedValue([{ id: 'dept-1', organizationId: 'org-1', name: '真实执行科室', sdOrgStatus: 'ACTIVE', validFrom: '2020-01-01', validTo: null }]),
    },
    treatments: {
      skinTestWorklist: vi.fn().mockResolvedValue([]),
      validNegativeSkinTests: vi.fn().mockResolvedValue([]),
    },
    masterData: {
      medications: vi.fn().mockResolvedValue([]),
      activeOrderFrequencies: vi.fn().mockResolvedValue([{
        code: 'QD', name: '每日一次', executionTimes: ['08:00'], shortName: '每日一次',
        ruleType: 'TIMES_PER_PERIOD', frequencyCount: 1, periodValue: 1, periodUnit: 'D',
      }]),
      activeMedicationRoutes: vi.fn().mockResolvedValue([{
        code: 'ORAL', name: '口服', executionType: 'NONE',
      }]),
      services: vi.fn().mockResolvedValue([]),
      searchServices: vi.fn().mockResolvedValue({ content: [] }),
      itemGroups: vi.fn().mockResolvedValue([]),
    },
    outpatientPlanTemplates: { list: vi.fn().mockResolvedValue([]) },
    clinicalAi: {
      getWikiDoc: vi.fn().mockResolvedValue({
        id: 'doc-1',
        title: '阿莫西林克拉维酸钾片说明书',
        docType: 'LABEL',
        structuredData: {
          commonName: '阿莫西林克拉维酸钾片',
          indications: '本品适用于敏感菌引起的各种感染。',
        },
      }),
    },
  } as unknown as RhnApi

  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    vi.mocked(mockApi.masterData.medications).mockResolvedValue([])
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([])
    vi.mocked(mockApi.encounters.searchExaminationOrders).mockResolvedValue({ services: [], candidates: [] })
    vi.mocked(mockApi.masterData.services).mockResolvedValue([])
    vi.mocked(mockApi.masterData.itemGroups).mockResolvedValue([])
    vi.mocked(mockApi.organization.departments).mockResolvedValue([
      { id: 'dept-1', organizationId: 'org-1', name: '真实执行科室', sdOrgStatus: 'ACTIVE', validFrom: '2020-01-01', validTo: null },
    ] as never)
    vi.mocked(mockApi.masterData.activeOrderFrequencies).mockResolvedValue([{
      code: 'QD', name: '每日一次', executionTimes: ['08:00'], shortName: '每日一次',
        ruleType: 'TIMES_PER_PERIOD', frequencyCount: 1, periodValue: 1, periodUnit: 'D',
    }] as never)
    vi.mocked(mockApi.masterData.activeMedicationRoutes).mockResolvedValue([{
      code: 'ORAL', name: '口服', executionType: 'NONE',
    }] as never)
    vi.mocked(mockApi.treatments.skinTestWorklist).mockResolvedValue([])
    vi.mocked(mockApi.treatments.validNegativeSkinTests).mockResolvedValue([])
  })

  const mockEncounter: Encounter = {
    id: 'enc-1',
    residentId: 'res-1',
    encounterNo: 'ENC001',
    organizationId: 'org-1',
    departmentId: 'dept-1',
    status: 'IN_PROGRESS',
    registeredAt: '2026-09-02T10:00:00Z',
    diagnoses: [],
  }

  it('rechecks multiple AI catalog selections and converts them directly to pending drafts', async () => {
    const raw = { id: 'lab-1', code: 'LAB001', name: '血常规', sdServiceType: 'LABORATORY', sdUsageType: 'COMMON',
      sdStatus: 'ACTIVE', orderable: true, chargeable: true, unitCode: '次', validFrom: '2020-01-01', prices: [{ id: 'service-price', organizationId: 'org-1', sdStatus: 'ACTIVE', sdPriceType: 'SALE', price: 12.5, currencyCode: 'CNY', validFrom: '2020-01-01' }], organizationAdoption: {
        organizationId: 'org-1', sdStatus: 'ACTIVE', orderable: true, executable: true, chargeable: true, validFrom: '2020-01-01' } }
    vi.mocked(mockApi.masterData.searchServices).mockResolvedValue({ content: [raw] } as never)
    const consumed = vi.fn(), completed = vi.fn(), setServices = vi.fn(), setMedications = vi.fn()
    renderComponent({ aiOrderReview: { id: 'review-1', encounterId: 'enc-1', items: [{
      type: 'LABORATORY', catalogItemId: 'lab-1', code: 'LAB001', name: '模型名称', rationale: '评估病因' }],
      onCompleted: completed },
      onAiOrderReviewConsumed: consumed, setServiceDrafts: setServices, setMedicationDrafts: setMedications })
    await waitFor(() => expect(consumed).toHaveBeenCalled())
    expect(mockApi.masterData.searchServices).toHaveBeenCalledWith('LAB001', 'LABORATORY', 'ACTIVE', 'org-1', 0, 100)
    expect(setServices).toHaveBeenCalledTimes(1)
    expect(setServices.mock.calls[0][0]([])).toEqual([expect.objectContaining({
      catalogItemId: 'lab-1', itemName: '血常规', quantity: 1, clinicalDescription: undefined,
    })])
    expect(setMedications).not.toHaveBeenCalled()
    expect(completed).toHaveBeenCalledWith(['LABORATORY:lab-1'])
    expect(screen.queryByDisplayValue('评估病因')).not.toBeInTheDocument()
  })

  it('rejects AI projects that are no longer orderable', async () => {
    vi.mocked(mockApi.masterData.searchServices).mockResolvedValue({ content: [] } as never)
    renderComponent({ aiOrderReview: { id: 'review-2', encounterId: 'enc-1', items: [{
      type: 'LABORATORY', catalogItemId: 'missing', code: 'X', name: '不存在项目', rationale: '' }] } })
    expect(await screen.findByText('不存在项目：已不在本次可用诊疗目录中')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('不存在项目')).not.toBeInTheDocument()
  })

  it.each([undefined, { packageId: 'package-para', doseValue: 1, doseUnit: 'g', routeCode: 'ORAL',
    frequencyCode: 'QD', durationValue: 3, quantity: 2, instruction: '测试医生核对的嘱托' }])(
    'requires explicit AI quantity or a complete calculation basis: %j', async (orderDraft) => {
    const medication = {
      id: 'm-para', code: 'MED-PARA', name: '对乙酰氨基酚片', preparationSpec: '0.5g', preparationUnit: '片',
      defaultDose: 0.5, defaultDoseUnit: 'g', defaultRoute: 'ORAL', defaultFrequency: 'QD',
      sdMedicationType: 'WESTERN', availablePackageQuantity: 20, stockSiteName: '门诊药房', packageUnitName: '盒',
      products: [{ id: 'product-para', code: 'P-PARA', name: '对乙酰氨基酚片 0.5g', manufacturerName: '示范制药',
        unitCode: '片', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'package-para', unitCode: 'BOX', unitName: '盒', packageSpec: '0.5g*20片/盒',
          quantityFactor: 20, sdStatus: 'ACTIVE', validFrom: '2020-01-01', defaultDispense: true, defaultSale: true }],
        prices: [{ id: 'price-para', packageId: 'package-para', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1',
          price: 8.6, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }],
    }
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([medication] as never)
    const setMedications = vi.fn(), completed = vi.fn()
    renderComponent({ setMedicationDrafts: setMedications, aiOrderReview: {
      id: 'review-medication', encounterId: 'enc-1', items: [{ type: 'MEDICATION', medicationId: 'm-para',
        catalogItemId: 'product-para', code: 'MED-PARA', name: '对乙酰氨基酚片', rationale: '退热', orderDraft }],
      onCompleted: completed,
    } })
    if (!orderDraft) {
      expect(await screen.findByText(/剂量、疗程或包装信息无法可靠推算总量/)).toBeInTheDocument()
      expect(setMedications).not.toHaveBeenCalled()
      expect(completed).not.toHaveBeenCalled()
      return
    }
    await waitFor(() => expect(completed).toHaveBeenCalledWith(['MEDICATION:product-para']))
    expect(setMedications).toHaveBeenCalledTimes(1)
    expect(setMedications.mock.calls[0][0]([])[0]).toMatchObject({
      medicationName: '对乙酰氨基酚片', productName: '对乙酰氨基酚片 0.5g', unitPrice: 8.6,
      request: { catalogItemId: 'product-para', doseValue: orderDraft.doseValue, doseUnit: 'g', routeCode: 'ORAL',
        frequencyCode: 'QD', quantityUnit: 'BOX', durationValue: 3, durationUnit: 'd', quantity: 2,
        medicationInstruction: orderDraft.instruction },
    })
    expect(screen.queryByDisplayValue('对乙酰氨基酚片')).not.toBeInTheDocument()
  })

  it('ignores a late catalog response after the editor unmounts', async () => {
    let resolve!: (value: unknown) => void
    vi.mocked(mockApi.masterData.searchServices).mockImplementation(() => new Promise((done) => { resolve = done }) as never)
    const consumed = vi.fn()
    const rendered = renderComponent({ aiOrderReview: { id: 'late', encounterId: 'enc-1', items: [{
      type: 'LABORATORY', catalogItemId: 'lab-1', code: 'LAB001', name: '血常规', rationale: '' }] }, onAiOrderReviewConsumed: consumed })
    await waitFor(() => expect(mockApi.masterData.searchServices).toHaveBeenCalled())
    rendered.unmount()
    resolve({ content: [] })
    await Promise.resolve()
    expect(consumed).not.toHaveBeenCalled()
  })

  const mockMedicationDraft: MedicationPlanDraft = {
    id: 'draft-med-1',
    editorMode: 'regular',
    categoryCode: 'WESTERN',
    medicationName: '阿莫西林胶囊',
    medicationCode: 'MED001',
    preparationSpec: '0.25g',
    productName: '阿莫西林胶囊（示范产品）',
    productSpec: '0.25g*24粒/盒',
    manufacturerName: '示范制药有限公司',
    unitPrice: 18.8,
    currencyCode: 'CNY',
    request: {
      medicationId: 'm-1',
      doseValue: 0.5,
      doseUnit: 'g',
      routeCode: '口服',
      frequencyCode: 'TID',
      durationValue: 3,
      durationUnit: '天',
      quantity: 1,
      quantityUnit: '盒',
      substitutionAllowed: false,
      selfProvided: false,
      medicationInstruction: '饭后服用',
    },
  }

  const mockServiceDraft: ServicePlanDraft = {
    id: 'draft-srv-1',
    serviceType: 'LABORATORY',
    catalogItemId: 'srv-1',
    itemCode: 'LAB001',
    itemName: '血常规五分类',
    quantity: 1,
    unitCode: '次',
    clinicalDescription: '空腹抽血',
  }

  const renderComponent = (props = {}) => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    return render(
      <QueryClientProvider client={queryClient}>
        <UnifiedOrderListEditor
          encounter={mockEncounter}
          api={mockApi}
          medicationDrafts={[]}
          setMedicationDrafts={vi.fn()}
          serviceDrafts={[]}
          setServiceDrafts={vi.fn()}
          allergies={[]}
          {...props}
        />
      </QueryClientProvider>,
    )
  }

  it('renders one category header for interleaved orders imported from a plan', () => {
    renderComponent({
      medicationDrafts: [
        { ...mockMedicationDraft, id: 'med1', sequence: 2 },
        { ...mockMedicationDraft, id: 'med2', sequence: 4, medicationName: '阿奇霉素片' },
      ],
      serviceDrafts: [
        { id: 'lab1', sequence: 1, catalogItemId: 'lab1', itemName: '血细胞分析', serviceType: 'LABORATORY', quantity: 1 },
        { id: 'lab2', sequence: 3, catalogItemId: 'lab2', itemName: 'C反应蛋白测定', serviceType: 'LABORATORY', quantity: 1 },
        { id: 'exam', sequence: 5, catalogItemId: 'exam', itemName: '胸片', serviceType: 'EXAMINATION', quantity: 1 },
      ],
    })
    expect(screen.getAllByLabelText('西药/中成药处方分组')).toHaveLength(1)
    expect(screen.getByLabelText('西药/中成药处方分组')).toHaveTextContent('共 2 项')
    expect(screen.getAllByLabelText('检验申请分组')).toHaveLength(1)
    expect(screen.getByLabelText('检验申请分组')).toHaveTextContent('共 2 项')
    expect(screen.getAllByLabelText('检查申请分组')).toHaveLength(1)
    expect(screen.getAllByRole('row', { name: /编辑待确认医嘱/ })).toHaveLength(5)
  })

  it('renders saved orders with document rows and preserves pending drafts', async () => {
    const onOpenDocument = vi.fn(), setServiceDrafts = vi.fn()
    renderComponent({ services: [{ id: 's1', serviceType: 'LABORATORY', itemName: '已存血常规', quantity: 1,
      unitCode: '次', status: 'ACTIVE', authoredAt: '2026-09-19T01:00:00Z' }],
      serviceDrafts: [{ id: 'draft-s', catalogItemId: 'srv-1', itemName: '血常规五分类', serviceType: 'LABORATORY', quantity: 1, unitCode: '次' }], setServiceDrafts,
      documentRows: { s1: { key: 'service:s1', label: '检验1', selected: true } }, onOpenDocument })
    expect(setServiceDrafts).not.toHaveBeenCalled()
    expect(document.getElementById('order-s1')).toHaveClass('is-document-selected')
    expect(screen.getByText('血常规五分类')).toBeInTheDocument()
    const group = screen.getByLabelText('检验单1分组')
    const edit = within(group).getByRole('button', { name: '编辑检验单1' })
    expect(edit.closest('.doctor-group-actions')).toContainElement(within(group).getByRole('button', { name: '打印检验单1' }))
    await userEvent.click(edit)
    expect(onOpenDocument).toHaveBeenCalledWith('service:s1')
    expect(setServiceDrafts).not.toHaveBeenCalled()
  })

  it('keeps a saved order in its original position while it is being revised', async () => {
    const services = [
      { id: 'sv1', serviceType: 'LABORATORY', itemName: '甲项目', quantity: 1, unitCode: '次', status: 'DRAFT', revision: 1,
        catalogItemId: 'c1', itemCode: 'C1', performerOrganizationId: 'org-1', performerDepartmentId: 'dept-1', authoredAt: '2026-09-19T01:00:00Z' },
      { id: 'sv2', serviceType: 'LABORATORY', itemName: '乙项目', quantity: 1, unitCode: '次', status: 'DRAFT', revision: 1,
        catalogItemId: 'c2', itemCode: 'C2', performerOrganizationId: 'org-1', performerDepartmentId: 'dept-1', authoredAt: '2026-09-19T01:00:01Z' },
    ]
    function Harness() {
      const [serviceDrafts, setServiceDrafts] = useState<ServicePlanDraft[]>([])
      return <UnifiedOrderListEditor encounter={mockEncounter} api={mockApi} orderMode="SIMPLE" services={services as never}
        medicationDrafts={[]} setMedicationDrafts={vi.fn()} serviceDrafts={serviceDrafts} setServiceDrafts={setServiceDrafts} allergies={[]} />
    }
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Harness /></QueryClientProvider>)
    const order = () => screen.getAllByRole('row').map(row => row.textContent ?? '')
      .filter(text => text.includes('甲项目') || text.includes('乙项目')).map(text => text.includes('甲项目') ? '甲' : '乙')
    expect(order()).toEqual(['甲', '乙'])
    await userEvent.click(screen.getAllByRole('button', { name: '修改' })[0])
    // 修改中的甲项目仍在乙项目之前，不会被移到列表最下方。
    expect(await screen.findByRole('row', { name: '编辑待确认医嘱 甲项目' })).toBeInTheDocument()
    const rows = screen.getAllByRole('row'), editIndex = rows.findIndex(row => row.getAttribute('aria-label') === '编辑待确认医嘱 甲项目')
    const otherIndex = rows.findIndex(row => (row.textContent ?? '').includes('乙项目'))
    expect(editIndex).toBeGreaterThanOrEqual(0)
    expect(editIndex).toBeLessThan(otherIndex)
  })

  it('opens the correct saved prescription from its group edit action', async () => {
    const onOpenDocument = vi.fn(), onSelectDocument = vi.fn()
    const medication = { id: 'med-edit', prescriptionId: 'rx-edit', status: 'ACTIVE', medicationName: '阿莫西林', quantity: 1 }
    renderComponent({ prescriptions: [{ id: 'rx-edit', status: 'DRAFT', categoryCode: 'WESTERN',
      authoredAt: '2026-10-12T01:00:00Z', medicationRequests: [medication] }], medications: [medication],
      onOpenDocument, onSelectDocument })
    await userEvent.click(screen.getByRole('button', { name: '编辑西药处方1' }))
    expect(onOpenDocument).toHaveBeenCalledWith('prescription:rx-edit')
    expect(onSelectDocument).toHaveBeenCalledWith('prescription:rx-edit')
  })

  it.each([
    { readOnly: true },
    { documentInfoEditable: false },
  ])('hides document edit actions for a locked or read-only service (%j)', (options) => {
    renderComponent({ readOnly: options.readOnly, onOpenDocument: vi.fn(), services: [{
      id: 'locked', serviceType: 'LABORATORY', itemName: '血常规', quantity: 1,
      authoredAt: '2026-10-12T01:00:00Z', status: 'ACTIVE', documentInfoEditable: options.documentInfoEditable,
    }] })
    expect(screen.queryByRole('button', { name: '编辑检验单1' })).not.toBeInTheDocument()
  })

  it('disables cancelling orders whose fulfillment has started and explains why', () => {
    renderComponent({ onOpenDocument: vi.fn(), services: [
      { id: 'collected', serviceType: 'LABORATORY', itemName: '血常规', quantity: 1, status: 'ACTIVE',
        authoredAt: '2026-10-12T01:00:00Z', cancelBlockedReason: '检验检查申请已采集、执行或出具报告，不能撤销' },
      { id: 'waiting', serviceType: 'EXAMINATION', itemName: '腹部超声', quantity: 1, status: 'ACTIVE',
        authoredAt: '2026-10-12T01:00:00Z', cancelBlockedReason: null },
    ] })
    const blocked = screen.getAllByTitle('检验检查申请已采集、执行或出具报告，不能撤销')
    expect(blocked.length).toBeGreaterThan(0)
    blocked.forEach((button) => expect(button).toBeDisabled())
    expect(screen.getByRole('button', { name: '撤销检查单1整单' })).toBeEnabled()
  })

  it.each([{ busy: true }, { documentEditing: true }])('disables group editing during pending work (%j)', (options) => {
    renderComponent({ ...options, onOpenDocument: vi.fn(), services: [{ id: 'pending',
      serviceType: 'LABORATORY', itemName: '血常规', quantity: 1, status: 'ACTIVE',
      authoredAt: '2026-10-12T01:00:00Z' }] })
    expect(screen.getByRole('button', { name: '编辑检验单1' })).toBeDisabled()
  })

  const ensureComposerOpen = async (user?: ReturnType<typeof userEvent.setup>) => {
    const launcher = screen.queryByRole('button', { name: '新增医嘱' })
    if (launcher) {
      if (user) await user.click(launcher)
      else await userEvent.click(launcher)
    }
  }

  it('renders medication product details in separate readable columns', () => {
    renderComponent({ medicationDrafts: [mockMedicationDraft] })

    const row = screen.getByRole('row', { name: '编辑待确认医嘱 阿莫西林胶囊' })
    expect(within(row).getByText('阿莫西林胶囊（示范产品）')).toBeInTheDocument()
    expect(within(row).getByText('0.25g*24粒/盒')).toBeInTheDocument()
    expect(within(row).getByText('示范制药有限公司')).toBeInTheDocument()
    expect(within(row).getByText('¥18.80')).toBeInTheDocument()
    expect(within(row).getByText('0.5g')).toBeInTheDocument()
    expect(within(row).getByText('口服')).toBeInTheDocument()
    expect(within(row).getByText('TID')).toBeInTheDocument()
    expect(within(row).getByText('3天')).toBeInTheDocument()
    expect(within(row).getByText('待确认')).toBeInTheDocument()
  })

  it('renders persisted medication product snapshots without inventory text', () => {
    renderComponent({ medications: [{
      id: 'med-request-1', status: 'ACTIVE', medicationType: 'WESTERN',
      itemName: '阿莫西林胶囊（已开立产品）', itemCode: 'P001',
      medicationName: '阿莫西林胶囊', preparationSpec: '0.25g', packageSpec: '0.25g*24粒/盒',
      manufacturerName: '示范制药有限公司', packageQuantity: 3, packageUnitName: '盒',
      dose: 0.5, doseUnit: 'g', routeName: '口服', frequencyCode: 'TID',
      pricingRequired: true, unitPrice: 18.8,
    } as never] })

    const row = screen.getByRole('row', { name: /阿莫西林胶囊（已开立产品）/ })
    expect(within(row).getByText('阿莫西林胶囊（已开立产品）')).toBeInTheDocument()
    expect(within(row).getByText('0.25g*24粒/盒')).toBeInTheDocument()
    expect(within(row).getByText('示范制药有限公司')).toBeInTheDocument()
    expect(within(row).getByText('价格待确认')).toBeInTheDocument()
    expect(within(row).getByText('已开立')).toBeInTheDocument()
    expect(within(row).queryByText(/库存|可用|余量/)).not.toBeInTheDocument()
  })

  it('resolves saved laboratory department names in item rows without repeating them in document headers', async () => {
    vi.mocked(mockApi.organization.departments).mockResolvedValue([
      { id: 'lab-dept', organizationId: 'org-1', name: '医学检验科', sdOrgStatus: 'ACTIVE', validFrom: '2020-01-01', validTo: null },
    ] as never)
    renderComponent({ services: ['血常规（五分类）', 'C反应蛋白测定'].map((itemName, index) => ({
      id: `saved-lab-${index}`, status: 'ACTIVE', serviceType: 'LABORATORY', itemName,
      authoredAt: '2026-10-09T00:00:00Z',
      performerOrganizationId: 'org-1', performerDepartmentId: 'lab-dept', quantity: 1, unitCode: '次',
    } as never)) })
    // 行内已有执行科室列，单一科室的单据抬头不再重复显示
    await waitFor(() => expect(screen.getAllByText('医学检验科')).toHaveLength(2))
    for (const itemName of ['血常规（五分类）', 'C反应蛋白测定']) {
      expect(within(screen.getByRole('row', { name: new RegExp(itemName) })).getByText('医学检验科')).toBeInTheDocument()
    }
    expect(screen.queryByText(/科室编号：lab-dept/)).not.toBeInTheDocument()
    expect(mockApi.organization.departments).toHaveBeenCalledTimes(1)
    expect(mockApi.organization.departments).toHaveBeenCalledWith('org-1')
  })

  it('renders read row for service orders properly without itemCode and with price', () => {
    renderComponent({
      serviceDrafts: [{ ...mockServiceDraft, unitPrice: 25, currencyCode: 'CNY' }],
      services: [{
        id: 'srv-persisted-1',
        status: 'ACTIVE',
        serviceType: 'LABORATORY',
        itemName: 'C反应蛋白测定',
        itemCode: 'DEMO-LAB-CRP',
        performerDepartmentId: '98648483543646209',
        unitPrice: 25,
        currencyCode: 'CNY',
        quantity: 1,
        unitCode: '次',
      } as never],
    })

    expect(screen.getByText('血常规五分类')).toBeInTheDocument()
    expect(screen.getByText('C反应蛋白测定')).toBeInTheDocument()
    expect(screen.queryByText('DEMO-LAB-CRP')).not.toBeInTheDocument()
    expect(screen.getAllByText('科室编号：98648483543646209（名称待确认）')).toHaveLength(1)
    expect(screen.queryByText('检验科')).not.toBeInTheDocument()
    expect(screen.queryByText('LAB001')).not.toBeInTheDocument()
    expect(screen.getAllByText('¥25.00').length).toBeGreaterThanOrEqual(1)
  })

  it('defaults to inserting an empty composer row when order list is empty and does not activate/steal focus', async () => {
    renderComponent()

    expect(screen.queryByRole('button', { name: '新增医嘱' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('加入医嘱')).toBeInTheDocument()
    expect(screen.getByText('搜索药品/项目名称或拼音')).toBeInTheDocument()
    expect(screen.getByLabelText('尚未形成医嘱')).toHaveTextContent('—')
    expect(screen.queryByText('录入中')).not.toBeInTheDocument()
    // 确保新接诊时空白行不自动激活弹出下拉框或抢夺焦点
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText('输入通用名、编码或别名')).not.toBeInTheDocument()
  })

  it('shows add order launcher when existing orders are present and automatically enters edit state when clicking add order', async () => {
    renderComponent({ medicationDrafts: [mockMedicationDraft] })

    const addOrderLauncher = screen.getByRole('button', { name: '新增医嘱' })
    const table = screen.getByRole('table', { name: '本次医嘱连续录入列表' })
    // 启动器是挂在列表容器底边的倒挂标签（与诊断一致），不在滚动容器内、不另占一行
    expect(table).not.toContainElement(addOrderLauncher)
    expect(table.nextElementSibling).toHaveClass('is-launcher')
    expect(table.nextElementSibling).toContainElement(addOrderLauncher)
    await userEvent.click(addOrderLauncher)
    expect(screen.getByLabelText('加入医嘱')).toBeInTheDocument()

    // 点击新增医嘱按钮后，新空白行自动进入编辑状态并聚焦检索输入框，无需鼠标再点一次
    await waitFor(() => {
      expect(screen.getByRole('listbox')).toBeInTheDocument()
      expect(screen.getByPlaceholderText('输入通用名、编码或别名')).toHaveFocus()
    })
  })

  it('keeps reading mode focused on persisted order content', () => {
    renderComponent({ readOnly: true })

    expect(screen.getByText('暂无已开立医嘱')).toBeInTheDocument()
    expect(screen.queryByText('操作')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('加入医嘱')).not.toBeInTheDocument()
  })

  it('renders a single-line continuous composer with keyboard flow', async () => {
    renderComponent()

    expect(screen.getByRole('table', { name: '本次医嘱连续录入列表' })).toBeInTheDocument()
    await ensureComposerOpen()
    expect(screen.getByLabelText('医嘱类型')).toBeInTheDocument()
    expect(screen.getByLabelText('总量')).toBeInTheDocument()
    // 医嘱项目未调入时，其它编辑框不允许操作
    expect(screen.getByLabelText('单次剂量')).toBeDisabled()
    expect(screen.getByLabelText('给药途径')).toBeDisabled()
    expect(screen.getByLabelText('频次')).toBeDisabled()
    expect(screen.getByLabelText('疗程')).toBeDisabled()
    expect(screen.getByLabelText('用药嘱托')).toBeDisabled()
    expect(screen.getByLabelText('总量')).toBeDisabled()
    expect(screen.getByRole('button', { name: '加入医嘱' })).toBeDisabled()
    expect(screen.getByTitle('加入待确认列表 (Enter / Ctrl+Enter)')).toBeInTheDocument()
    expect(screen.getByLabelText('退出医嘱录入')).toBeInTheDocument()
    // 剂量单位不允许编辑：不存在 doctor-unified-dose-unit 输入框
    expect(screen.queryByLabelText('剂量单位')).not.toBeInTheDocument()
  })

  it('uses one shared grid track for the header, read rows and composer', async () => {
    renderComponent({ medicationDrafts: [mockMedicationDraft] })
    expect(screen.getByText('用法用量 / 执行要求').parentElement).toHaveClass('doctor-unified-order-head')
    expect(screen.getByRole('row', { name: '编辑待确认医嘱 阿莫西林胶囊' })).toHaveClass('doctor-unified-order-row')

    await userEvent.click(screen.getByRole('button', { name: '新增医嘱' }))
    expect(screen.getByRole('combobox', { name: '医嘱类型' }).closest('.doctor-unified-inline-composer'))
      .toHaveClass('doctor-unified-inline-composer')
  })

  it('moves through medication fields with Enter and creates a new row from total quantity', async () => {
    const user = userEvent.setup()
    const setMedicationDrafts = vi.fn()
    const medication = {
      id: 'm-1', code: 'MED001', name: '阿莫西林胶囊', preparationSpec: '0.25g', preparationUnit: '粒',
      defaultDose: 1, defaultDoseUnit: '粒', defaultRoute: 'ORAL', defaultFrequency: 'QD',
      sdMedicationType: 'WESTERN', sdMedicationTypeText: '西药', products: [{
        id: 'product-1', code: 'P001', name: '阿莫西林胶囊（示范产品）', manufacturerName: '示范制药有限公司',
        unitCode: '粒', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'package-1', unitCode: 'BOX', unitName: '盒', packageSpec: '0.25g*24粒/盒',
          quantityFactor: 24, sdStatus: 'ACTIVE', validFrom: '2020-01-01', defaultDispense: true, defaultSale: true }],
        prices: [{ id: 'price-1', packageId: 'package-1', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1',
          price: 18.8, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }],
    }
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValueOnce([medication] as never)
    renderComponent({ setMedicationDrafts })

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '阿莫')
    await user.click(await screen.findByRole('option', { name: /阿莫西林胶囊/ }))

    // 选定西药后，医嘱类型自动变为具体的类型（西药），而非停留在“请选择”或“全部类型”
    expect(screen.getByRole('combobox', { name: '医嘱类型' })).toHaveTextContent('西药')
    expect(screen.getByRole('combobox', { name: '搜索西药名称/拼音' }).closest('.doctor-inline-order-resource')).toHaveClass('has-selected')

    // 产品规格为静态只读展示，不可修改
    expect(screen.queryByRole('combobox', { name: '产品规格' })).not.toBeInTheDocument()
    expect(screen.getByText('0.25g*24粒/盒')).toBeInTheDocument()

    // 焦点直接自动落入单次剂量输入框，且检索弹层必须处于关闭收起状态
    await waitFor(() => expect(screen.getByLabelText('单次剂量')).toHaveFocus())
    expect(screen.queryByPlaceholderText('输入通用名、编码或别名')).not.toBeInTheDocument()

    await user.keyboard('{Enter}')
    // 给药途径支持 openOnFocus，进入时自动展开并高亮默认选项
    expect(await screen.findByRole('listbox')).toBeInTheDocument()

    // 下拉选项只需按单次回车即可确认进入下一个字段（频次）
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('listbox')).toBeInTheDocument()

    // 频次同样只需按单次回车即可确认并进入疗程
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByLabelText('疗程')).toHaveFocus())
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByLabelText('总量')).toHaveFocus())
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByLabelText('用药嘱托')).toHaveFocus())
    await user.keyboard('{Enter}')

    expect(setMedicationDrafts).toHaveBeenCalledTimes(1)
    const updater = setMedicationDrafts.mock.calls[0][0]
    expect(updater([])[0]).toMatchObject({
      productSpec: '0.25g*24粒/盒', manufacturerName: '示范制药有限公司', unitPrice: 18.8,
      request: { quantityUnit: 'BOX' },
    })
    // 验证：回车新增行后，药品检索弹窗直接自动展开，且搜索框直接获得焦点，支持医生直接盲打输入
    await waitFor(() => expect(screen.getByPlaceholderText('输入通用名、编码或别名')).toHaveFocus())
  })

  it('jumps directly to frequency instead of infusion group when pressing Enter on infusion route', async () => {
    const user = userEvent.setup()
    const medication = {
      id: 'm-iv-jump', code: 'IV002', name: '葡萄糖注射液', preparationSpec: '250ml', preparationUnit: '瓶',
      defaultDose: 250, defaultDoseUnit: 'ml', defaultRoute: 'IV', defaultFrequency: 'QD',
      sdMedicationType: 'WESTERN', sdMedicationTypeText: '西药', products: [{
        id: 'product-iv-jump', code: 'PIV002', name: '葡萄糖注射液', manufacturerName: '示范制药有限公司',
        unitCode: '瓶', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'package-iv-jump', unitCode: 'BOTTLE', unitName: '瓶', packageSpec: '250ml/瓶',
          quantityFactor: 1, sdStatus: 'ACTIVE', validFrom: '2020-01-01', defaultDispense: true, defaultSale: true }],
        prices: [{ id: 'price-iv-jump', packageId: 'package-iv-jump', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1',
          price: 6.0, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }],
    }
    vi.mocked(mockApi.masterData.activeMedicationRoutes).mockResolvedValueOnce([
      { code: 'IV', name: '静脉滴注', executionType: 'INFUSION' },
    ] as never)
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([medication] as never)
    renderComponent()

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '葡萄糖')
    await user.click(await screen.findByRole('option', { name: /葡萄糖注射液/ }))

    // 焦点落入单次剂量，按 Enter 跳入给药途径（自动展开）
    await waitFor(() => expect(screen.getByLabelText('单次剂量')).toHaveFocus())
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('listbox')).toBeInTheDocument()

    // 在输液途径上敲回车确认，直接跳转到频次，而不是跳到输液分组
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '输液分组' })).toBeNull()

    // 再次回车确认频次并跳到疗程
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByLabelText('疗程')).toHaveFocus())
  })

  it('automatically enters grouping mode when adding an infusion head drug, locks route/frequency, and restores normal mode on finish', async () => {
    const user = userEvent.setup()
    const setMedicationDrafts = vi.fn()
    const medication = {
      id: 'm-iv', code: 'IV001', name: '氯化钠注射液', preparationSpec: '100ml', preparationUnit: '瓶', strengthValue: 100, strengthUnit: 'ml',
      defaultDose: 100, defaultDoseUnit: 'ml', defaultRoute: 'IV', defaultFrequency: 'QD',
      sdMedicationType: 'WESTERN', sdMedicationTypeText: '西药', products: [{
        id: 'product-iv', code: 'PIV001', name: '氯化钠注射液', manufacturerName: '示范制药有限公司',
        unitCode: '瓶', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'package-iv', unitCode: 'BOTTLE', unitName: '瓶', packageSpec: '100ml/瓶',
          quantityFactor: 1, sdStatus: 'ACTIVE', validFrom: '2020-01-01', defaultDispense: true, defaultSale: true }],
        prices: [{ id: 'price-iv', packageId: 'package-iv', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1',
          price: 4.5, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }],
    }
    vi.mocked(mockApi.masterData.activeMedicationRoutes).mockResolvedValueOnce([
      { code: 'IV', name: '静脉滴注', executionType: 'INFUSION' },
    ] as never)
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([medication] as never)
    renderComponent({ setMedicationDrafts })

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '氯化钠')
    await user.click(await screen.findByRole('option', { name: /氯化钠注射液/ }))

    // 点击加入医嘱，首药（组头药）加入待确认后，系统自动激活成组模式
    await user.click(screen.getByRole('button', { name: '加入医嘱' }))

    // 成组是录入模式而非医嘱状态，仅在模式提示横条中展示。
    expect(await screen.findByText(/成组录入模式/)).toBeInTheDocument()
    expect(screen.queryByText('成组中')).not.toBeInTheDocument()
    expect(screen.getByText(/已关联首药：氯化钠注射液/)).toBeInTheDocument()
    // 操作按钮栏不再挤入重复的“组方完成”，整行仅有 banner 内唯一的“组方完成”按钮
    const finishBtns = screen.getAllByRole('button', { name: '组方完成' })
    expect(finishBtns).toHaveLength(1)

    // 验证当前处于成组录入中的草稿行左侧已渲染 ┗ 括线标记，与上方首药形成 [ 方括号
    const composerBracket = document.querySelector('.doctor-unified-inline-composer .doctor-group-bracket.is-tail')
    expect(composerBracket).toBeInTheDocument()
    expect(composerBracket).toHaveTextContent('┗')

    // 点击组方完成，退出成组模式，恢复常规开立
    await user.click(finishBtns[0])
    expect(screen.queryByText('成组中')).not.toBeInTheDocument()
    expect(screen.queryByText(/成组录入模式/)).not.toBeInTheDocument()
    expect(document.querySelector('.doctor-unified-inline-composer .doctor-group-bracket')).toBeNull()
  })

  it('retains herbal formula settings while clearing the ingredient-specific fields', async () => {
    const user = userEvent.setup()
    const setMedicationDrafts = vi.fn()
    const herb = {
      id: 'm-herb', code: 'HERB001', name: '黄芪', preparationSpec: '饮片', preparationUnit: 'g',
      defaultDose: 10, defaultDoseUnit: 'g', defaultRoute: 'ORAL', defaultFrequency: 'BID',
      sdMedicationType: 'HERBAL', sdMedicationTypeText: '草药', products: [{
        id: 'product-herb', code: 'PH001', name: '黄芪饮片', manufacturerName: '中药饮片有限公司',
        unitCode: 'g', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'package-herb', unitCode: 'g', unitName: 'g', packageSpec: '500g/袋',
          quantityFactor: 1, sdStatus: 'ACTIVE', validFrom: '2020-01-01', defaultDispense: true, defaultSale: true }],
        prices: [{ id: 'price-herb', packageId: 'package-herb', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1',
          price: 0.12, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }],
    }
    vi.mocked(mockApi.masterData.activeOrderFrequencies).mockResolvedValueOnce([{
      code: 'BID', name: '每日两次', executionTimes: ['08:00', '16:00'], shortName: '每日两次',
    }] as never)
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([herb] as never)
    renderComponent({ setMedicationDrafts })

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '医嘱类型' }))
    await user.click(await screen.findByRole('option', { name: '草药' }))
    await user.click(screen.getByRole('combobox', { name: '搜索中草药名称/拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '黄芪')
    await user.click(await screen.findByRole('option', { name: /黄芪/ }))
    // 录入行仅保留单味每付剂量与特殊煎法，移除了冗余的剂数/煎法/频次输入框
    expect(screen.getByLabelText('每付剂量')).toHaveValue(10)
    fireEvent.change(screen.getByLabelText('特殊煎法'), { target: { value: '后下' } })
    expect(screen.getByRole('status')).toHaveTextContent('草药连续组方中')
    expect(screen.getByRole('button', { name: '完成组方' })).toBeInTheDocument()

    await user.click(screen.getByLabelText('加入医嘱'))
    await waitFor(() => expect(setMedicationDrafts).toHaveBeenCalledTimes(1))

    const updater = setMedicationDrafts.mock.calls[0][0]
    expect(updater([])[0]).toMatchObject({
      request: { durationValue: 7, durationUnit: '剂', quantity: 70, medicationInstruction: '水煎服；后下' },
    })

    // 录入成功后焦点自动回到搜索框准备录入下一味中药
    await waitFor(() => {
      const input = screen.queryByPlaceholderText('输入通用名、编码或别名')
      const trigger = screen.queryByRole('combobox', { name: '搜索中草药名称/拼音' })
      expect(document.activeElement === input || document.activeElement === trigger).toBe(true)
    })
  })

  it('opens a pending medication row for editing and saves it back on blur or enter', async () => {
    const setMedicationDrafts = vi.fn()
    renderComponent({ medicationDrafts: [mockMedicationDraft], setMedicationDrafts })

    await userEvent.click(screen.getByRole('row', { name: '编辑待确认医嘱 阿莫西林胶囊' }))
    const editorRow = screen.getByRole('row', { name: '编辑待确认医嘱 阿莫西林胶囊' })
    expect(within(editorRow).getByText('待确认')).toBeInTheDocument()
    expect(within(editorRow).queryByText('编辑中')).not.toBeInTheDocument()
    expect(screen.getByLabelText('编辑单次剂量')).toHaveValue(0.5)
    expect(screen.getByLabelText('编辑用药嘱托')).toHaveValue('饭后服用')
    expect(screen.queryByLabelText('保存医嘱修改')).not.toBeInTheDocument()

    // 失去焦点或回车自动保存回写待确认列表
    const instructionInput = screen.getByLabelText('编辑用药嘱托')
    await userEvent.type(instructionInput, '{enter}')
    expect(setMedicationDrafts).toHaveBeenCalledTimes(1)
  })

  it('cancels pending medication row edit on Escape and reverts to read-only mode', async () => {
    const setMedicationDrafts = vi.fn()
    renderComponent({ medicationDrafts: [mockMedicationDraft], setMedicationDrafts })

    await userEvent.click(screen.getByRole('row', { name: '编辑待确认医嘱 阿莫西林胶囊' }))
    expect(screen.getByLabelText('编辑单次剂量')).toBeInTheDocument()

    // 按 Escape 键取消编辑
    fireEvent.keyDown(screen.getByRole('row', { name: '编辑待确认医嘱 阿莫西林胶囊' }), { key: 'Escape' })
    expect(setMedicationDrafts).not.toHaveBeenCalled()
    // 恢复为只读行
    expect(screen.queryByLabelText('编辑单次剂量')).not.toBeInTheDocument()
    expect(screen.getByText('阿莫西林胶囊（示范产品）')).toBeInTheDocument()
  })

  it('auto-saves medication draft on blur when clicking outside', async () => {
    const setMedicationDrafts = vi.fn()
    renderComponent({ medicationDrafts: [mockMedicationDraft], setMedicationDrafts })

    await userEvent.click(screen.getByRole('row', { name: '编辑待确认医嘱 阿莫西林胶囊' }))
    const editorRow = screen.getByRole('row', { name: '编辑待确认医嘱 阿莫西林胶囊' })
    expect(screen.getByLabelText('编辑单次剂量')).toBeInTheDocument()

    // 模拟编辑行失去焦点移出外部
    fireEvent.blur(editorRow, { relatedTarget: document.body })
    expect(setMedicationDrafts).toHaveBeenCalledTimes(1)
  })

  it('formats english unit code such as BOX to friendly chinese unit', () => {
    const draftWithEnglishUnit: MedicationPlanDraft = {
      ...mockMedicationDraft,
      request: {
        ...mockMedicationDraft.request,
        quantityUnit: 'BOX',
      },
    }
    renderComponent({ medicationDrafts: [draftWithEnglishUnit] })

    // 'BOX' 自动转为 '盒'
    expect(screen.getByText('盒')).toBeInTheDocument()
    expect(screen.queryByText('BOX')).not.toBeInTheDocument()
  })

  it('calculates package quantity accurately based on dose, frequency and duration', () => {
    // 场景 1：30mg * QD * 7天 = 210mg；制剂含量 30mg/片（7片）；包装系数 7片/盒 -> 1 盒
    const res1 = calculatePackageQuantity({
      medication: {
        preparationSpec: '30mg', strengthValue: 30, strengthUnit: 'mg',
        preparationUnit: '片',
      } as any,
      doseValue: 30,
      doseUnit: 'mg',
      frequencies: [{ code: 'QD', ruleType: 'TIMES_PER_PERIOD', frequencyCount: 1, periodValue: 1, periodUnit: 'D' },
        { code: 'BID', ruleType: 'TIMES_PER_PERIOD', frequencyCount: 2, periodValue: 1, periodUnit: 'D' }] as ActiveOrderFrequency[],
      frequencyCode: 'QD',
      durationValue: 7,
      selectedPackage: {
        product: { unitCode: '片' },
        packageFactor: 7,
        unitName: '盒',
        unitCode: 'BOX',
      } as any,
    })
    expect(res1?.quantity).toBe(1)
    expect(res1?.totalBaseUnits).toBe(7)

    // 场景 2：20mg * BID * 5天 = 200mg；制剂含量 10mg/片（20片）；包装系数 10片/盒 -> 2 盒
    const res2 = calculatePackageQuantity({
      medication: {
        preparationSpec: '10mg', strengthValue: 10, strengthUnit: 'mg',
        preparationUnit: '片',
      } as any,
      doseValue: 20,
      doseUnit: 'mg',
      frequencies: [{ code: 'QD', ruleType: 'TIMES_PER_PERIOD', frequencyCount: 1, periodValue: 1, periodUnit: 'D' },
        { code: 'BID', ruleType: 'TIMES_PER_PERIOD', frequencyCount: 2, periodValue: 1, periodUnit: 'D' }] as ActiveOrderFrequency[],
      frequencyCode: 'BID',
      durationValue: 5,
      selectedPackage: {
        product: { unitCode: '片' },
        packageFactor: 10,
        unitName: '盒',
        unitCode: 'BOX',
      } as any,
    })
    expect(res2?.quantity).toBe(2)
    expect(res2?.totalBaseUnits).toBe(20)

    // 场景 3：未整除向上取整：15片 / 10片每盒 -> 2 盒
    const res3 = calculatePackageQuantity({
      medication: {
        preparationSpec: '10mg', strengthValue: 10, strengthUnit: 'mg',
        preparationUnit: '片',
      } as any,
      doseValue: 15,
      doseUnit: 'mg',
      frequencies: [{ code: 'QD', ruleType: 'TIMES_PER_PERIOD', frequencyCount: 1, periodValue: 1, periodUnit: 'D' },
        { code: 'BID', ruleType: 'TIMES_PER_PERIOD', frequencyCount: 2, periodValue: 1, periodUnit: 'D' }] as ActiveOrderFrequency[],
      frequencyCode: 'QD',
      durationValue: 10, // 150mg = 15片
      selectedPackage: {
        product: { unitCode: '片' },
        packageFactor: 10,
        unitName: '盒',
        unitCode: 'BOX',
      } as any,
    })
    expect(res3?.quantity).toBe(2)
    expect(res3?.totalBaseUnits).toBe(15)
  })

  it('does not expose stock quantity in either summary or edit mode, while displaying executing pharmacy', async () => {
    const draftWithStock: MedicationPlanDraft = {
      ...mockMedicationDraft,
      stockSiteName: '门诊西药房',
      availablePackageQuantity: 75,
      packageUnitName: '盒',
    }
    renderComponent({ medicationDrafts: [draftWithStock] })

    expect(screen.getAllByText('门诊西药房').length).toBeGreaterThan(0)
    expect(screen.queryByText(/75盒/)).not.toBeInTheDocument()
    expect(screen.queryByText(/库存/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('row', { name: '编辑待确认医嘱 阿莫西林胶囊' }))
    expect(screen.getAllByText('门诊西药房').length).toBeGreaterThan(0)
    expect(screen.queryByText(/75盒/)).not.toBeInTheDocument()
    expect(screen.queryByText(/库存/)).not.toBeInTheDocument()
  })

  it('does not invent executing departments from drug types, item names or the current department', async () => {
    const examDraft: ServicePlanDraft = {
      id: 'draft-srv-exam',
      serviceType: 'EXAMINATION',
      catalogItemId: 'srv-exam-1',
      itemCode: 'EXAM001',
      itemName: '胸部正侧位片(DR)',
      quantity: 1,
      unitCode: '次',
      clinicalDescription: '咳嗽待查',
    }
    const treatmentDraft: ServicePlanDraft = {
      id: 'draft-srv-treat',
      serviceType: 'TREATMENT',
      catalogItemId: 'srv-treat-1',
      itemCode: 'TREAT001',
      itemName: '静脉输液处置费',
      quantity: 1,
      unitCode: '次',
      clinicalDescription: '门诊处置',
    }
    renderComponent({
      currentDepartmentName: '全科医疗科',
      medicationDrafts: [mockMedicationDraft],
      serviceDrafts: [mockServiceDraft, examDraft, treatmentDraft],
    })

    // 表头包含执行科室
    expect(screen.getByText('执行科室')).toBeInTheDocument()

    expect(screen.getAllByText('发药药房待确认').length).toBeGreaterThan(0)
    expect(screen.getAllByText('执行科室待确认').length).toBeGreaterThan(0)
    for (const guessed of ['门诊西药房', '西药房', '检验科', '放射影像科', '放射/超声科', '全科医疗科', '门诊治疗室执行']) {
      expect(screen.queryByText(guessed)).not.toBeInTheDocument()
    }
    await userEvent.click(screen.getByRole('row', { name: '编辑待确认医嘱 胸部正侧位片(DR)' }))
    const serviceEditorRow = screen.getByRole('row', { name: '编辑待确认医嘱 胸部正侧位片(DR)' })
    expect(within(serviceEditorRow).getByText('待确认')).toBeInTheDocument()
    expect(within(serviceEditorRow).queryByText('编辑中')).not.toBeInTheDocument()
    expect(screen.getAllByText('执行科室待确认').length).toBeGreaterThan(0)
    expect(screen.queryByText('放射影像科')).not.toBeInTheDocument()
  })

  it.each(['头部CT', 'tbct', 'stale', 'plain'])('prefills and validates a single examination site for %s', async scenario => {
    const query = scenario === 'tbct' ? 'tbct' : '头部CT'
    const user = userEvent.setup(), setServiceDrafts = vi.fn()
    const service = { id: 'ct-prefill', code: 'CT01', name: 'CT平扫', sdServiceType: 'EXAMINATION',
      sdServiceTypeText: '检查', unitCode: '部位', orderable: true, chargeable: true, sdStatus: 'ACTIVE',
      sdUsageType: 'OUTPATIENT', validFrom: '2020-01-01',
      organizationAdoption: { organizationId: 'org-1', sdStatus: 'ACTIVE', orderable: true, chargeable: true, validFrom: '2020-01-01' },
      prices: [{ id: 'p-ct', price: 100, currencyCode: 'CNY', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1', validFrom: '2020-01-01' }] }
    vi.mocked(mockApi.encounters.searchExaminationOrders).mockResolvedValue({ services: [service],
      candidates: [{ catalogItemId: service.id, site: { variantId: 'head', code: 'HEAD', name: '头部' } }] } as never)
    const examinationSiteOptions = vi.fn().mockResolvedValue({ catalogItemId: service.id, configured: true,
      bodySiteRequired: true, multiBodySite: false, sitePricingMode: 'PER_SITE',
      sites: scenario === 'stale' ? [] : [{ code: 'HEAD', name: '头部', chargeableSiteUnits: 2 }] })
    const api = { ...mockApi, encounters: { ...mockApi.encounters, examinationSiteOptions } } as unknown as RhnApi
    renderComponent({ api, setServiceDrafts })
    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    fireEvent.change(screen.getByPlaceholderText('输入通用名、编码或别名'), { target: { value: query } })
    await user.click(await screen.findByRole('option', { name: /头部 · CT平扫/ }))
    if (scenario === 'stale') {
      await waitFor(() => expect(examinationSiteOptions).toHaveBeenCalled())
      await user.click(screen.getByLabelText('加入医嘱'))
      expect(await screen.findByText('所选检查部位已停用或配置已变更，请重新选择检查部位')).toBeInTheDocument()
      expect(setServiceDrafts).not.toHaveBeenCalled()
      return
    }
    expect(await screen.findByRole('combobox', { name: '检查部位' })).toHaveTextContent('头部')
    if (scenario === 'plain') {
      vi.mocked(mockApi.masterData.services).mockResolvedValue([service] as never)
      vi.mocked(mockApi.encounters.searchExaminationOrders).mockResolvedValue({ services: [], candidates: [] })
      await user.click(screen.getByRole('combobox', { name: '搜索检查项目名称/拼音' }))
      fireEvent.change(screen.getByPlaceholderText('输入项目名称、编码或项目类型'), { target: { value: 'CT' } })
      await user.click(await screen.findByRole('option', { name: /CT平扫/ }))
      expect(screen.getByRole('combobox', { name: '检查部位' })).not.toHaveTextContent('头部')
      await user.click(screen.getByLabelText('加入医嘱'))
      expect(await screen.findByText('“CT平扫”必须选择检查部位')).toBeInTheDocument()
      expect(setServiceDrafts).not.toHaveBeenCalled()
      return
    }
    expect(screen.getByLabelText('项目数量')).toHaveValue(2)
    await user.click(screen.getByLabelText('加入医嘱'))
    await waitFor(() => expect(setServiceDrafts).toHaveBeenCalled())
    const update = setServiceDrafts.mock.calls.at(-1)?.[0]
    const [draft] = typeof update === 'function' ? update([]) : update
    expect(draft).toMatchObject({ catalogItemId: service.id, itemName: 'CT平扫', quantity: 2,
      bodySites: [{ code: 'HEAD', name: '头部' }], unitPrice: 100 })
    expect(mockApi.masterData.services).toHaveBeenCalledExactlyOnceWith(query, '', 'ACTIVE', 'org-1')
  })

  it('edits examination body sites and derives the per-site quantity before saving the draft', async () => {
    const examinationSiteOptions = vi.fn().mockResolvedValue({ catalogItemId: 'srv-ct', configured: true,
      bodySiteRequired: true, multiBodySite: true, maxBodySiteCount: 3, sitePricingMode: 'PER_SITE',
      maxChargeableSiteCount: null, sites: [{ code: 'CHEST', name: '胸部' }, { code: 'ABDOMEN', name: '上腹部' }] })
    const api = { ...mockApi, encounters: { ...mockApi.encounters, examinationSiteOptions } } as unknown as RhnApi
    const draft: ServicePlanDraft = { id: 'draft-ct', serviceType: 'EXAMINATION', catalogItemId: 'srv-ct',
      itemCode: 'CT01', itemName: '胸腹部CT平扫', quantity: 1, unitCode: '部位' }
    const setServiceDrafts = vi.fn()
    renderComponent({ api, serviceDrafts: [draft], setServiceDrafts })

    await userEvent.click(screen.getByRole('row', { name: '编辑待确认医嘱 胸腹部CT平扫' }))
    const siteSelect = await screen.findByRole('combobox', { name: '检查部位' })
    expect(examinationSiteOptions).toHaveBeenCalledWith(mockEncounter.id, 'srv-ct')
    expect(siteSelect).toHaveAttribute('aria-invalid', 'true')
    await userEvent.click(siteSelect)
    await userEvent.click(await screen.findByRole('option', { name: /胸部/ }))
    await userEvent.click(await screen.findByRole('option', { name: /上腹部/ }))
    expect((screen.getByLabelText('编辑项目数量') as HTMLInputElement).value).toBe('2')
    fireEvent.keyDown(screen.getByLabelText('编辑临床说明'), { key: 'Enter' })

    await waitFor(() => expect(setServiceDrafts).toHaveBeenCalled())
    const update = setServiceDrafts.mock.calls.at(-1)?.[0]
    const [saved] = typeof update === 'function' ? update([draft]) : update
    expect(saved).toMatchObject({ quantity: 2, bodySites: [{ code: 'CHEST', name: '胸部' }, { code: 'ABDOMEN', name: '上腹部' }] })
  })

  it('automatically selects input text on focus for quick value replacement without backspacing', async () => {
    renderComponent({ medicationDrafts: [mockMedicationDraft] })

    await userEvent.click(screen.getByRole('row', { name: '编辑待确认医嘱 阿莫西林胶囊' }))
    const doseInput = screen.getByLabelText('编辑单次剂量') as HTMLInputElement
    const selectSpy = vi.spyOn(doseInput, 'select')

    fireEvent.focus(doseInput)
    expect(selectSpy).toHaveBeenCalled()
  })

  it('collapses unentered order composer back to launcher on outside blur when orders exist', async () => {
    renderComponent({ medicationDrafts: [mockMedicationDraft] })

    await userEvent.click(screen.getByRole('button', { name: '新增医嘱' }))
    expect(screen.getByLabelText('加入医嘱')).toBeInTheDocument()

    fireEvent.pointerDown(document.body)
    expect(screen.getByRole('button', { name: '新增医嘱' })).toBeInTheDocument()
    expect(screen.queryByLabelText('加入医嘱')).not.toBeInTheDocument()
  })

  it('preserves empty composer row on outside blur when order list is empty', async () => {
    renderComponent()

    expect(screen.getByLabelText('加入医嘱')).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    expect(screen.getByLabelText('加入医嘱')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新增医嘱' })).not.toBeInTheDocument()
  })

  it('switches between smart mode and prefix mode in popover and persists user choice to localStorage', async () => {
    const user = userEvent.setup()
    localStorage.clear()
    renderComponent()

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))

    // Popover 展开后默认智能模式
    const smartTab = screen.getByRole('tab', { name: /智能模式/ })
    const prefixTab = screen.getByRole('tab', { name: /前缀模式/ })
    expect(smartTab).toHaveAttribute('aria-selected', 'true')
    expect(prefixTab).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByText(/全库混搜/)).toBeInTheDocument()

    // 切换至前缀模式
    await user.click(prefixTab)
    expect(await screen.findByRole('tab', { name: /前缀模式/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: /智能模式/ })).toHaveAttribute('aria-selected', 'false')
    expect(localStorage.getItem('rhn_order_search_mode')).toBe('prefix')
    expect(screen.getByText('项目', { selector: '.doctor-order-hint-text' })).toBeInTheDocument()

    // 切回智能模式
    await user.click(screen.getByRole('tab', { name: /智能模式/ }))
    expect(await screen.findByRole('tab', { name: /智能模式/ })).toHaveAttribute('aria-selected', 'true')
    expect(localStorage.getItem('rhn_order_search_mode')).toBe('smart')
  })

  it('supports smart mode auto-detecting service items and adapting row layout to laboratory fields', async () => {
    const user = userEvent.setup()
    const setServiceDrafts = vi.fn()
    const labItem = {
      id: 'srv-lab-1', code: 'LAB001', name: '血常规五分类', sdServiceType: 'LABORATORY',
      sdServiceTypeText: '检验', unitCode: '次', orderable: true, chargeable: true, sdStatus: 'ACTIVE', sdUsageType: 'OUTPATIENT', validFrom: '2020-01-01',
      organizationAdoption: { organizationId: 'org-1', sdStatus: 'ACTIVE', orderable: true, chargeable: true, validFrom: '2020-01-01' },
      prices: [{ id: 'p-1', price: 20, currencyCode: 'CNY', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1', validFrom: '2020-01-01' }],
    }
    vi.mocked(mockApi.masterData.services).mockResolvedValue([labItem] as never)
    renderComponent({ setServiceDrafts })

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '血常规')
    await user.click(await screen.findByRole('option', { name: /血常规五分类/ }))

    // 自动识别为检验类型，焦点直接落入数量，嘱托/临床说明默认不经过
    await waitFor(() => expect(screen.getByLabelText('项目数量')).toHaveFocus())
    expect(screen.getByRole('combobox', { name: '医嘱类型' })).toHaveTextContent('检验')
    expect(screen.queryByLabelText('单次剂量')).not.toBeInTheDocument()

    // 需要时手动 Tab 到临床说明填写，回车添加
    await user.tab()
    expect(screen.getByLabelText('临床说明')).toHaveFocus()
    await user.type(screen.getByLabelText('临床说明'), '空腹')
    await user.keyboard('{Enter}')

    expect(setServiceDrafts).toHaveBeenCalledTimes(1)
    const updater = setServiceDrafts.mock.calls[0][0]
    expect(updater([])[0]).toMatchObject({
      itemName: '血常规五分类',
      serviceType: 'LABORATORY',
      clinicalDescription: '空腹',
      quantity: 1,
    })
  })

  function configureOrderSetApi(orderSet: { members: Array<{ catalogItemId: string; itemCode: string; itemName: string; serviceType: string }> }) {
    vi.mocked(mockApi.masterData.itemGroups).mockResolvedValue([orderSet] as never)
    vi.mocked(mockApi.masterData.searchServices).mockImplementation(async code => ({ content: orderSet.members.filter(member => member.itemCode === code)
      .map(member => ({ id: member.catalogItemId, code: member.itemCode, name: member.itemName, sdServiceType: member.serviceType,
        unitCode: '次', sdUsageType: 'OUTPATIENT', sdStatus: 'ACTIVE', orderable: true, chargeable: true, validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', sdStatus: 'ACTIVE', orderable: true, chargeable: true, validFrom: '2020-01-01' },
        prices: [{ id: `${member.catalogItemId}-price`, organizationId: 'org-1', sdStatus: 'ACTIVE', sdPriceType: 'SALE', price: 12.5, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      })) } as never))
  }

  it('supports prefix mode with slash prefix and imports entire order set members in batch', async () => {
    const user = userEvent.setup()
    const setServiceDrafts = vi.fn()
    const orderSet = {
      id: 'set-1', code: 'SET001', name: '高血压常规检查组套', groupType: 'ORDER_SET', status: 'ACTIVE', revision: 0, organizationId: null, executionDepartmentId: null,
      usageType: 'COMMON', validFrom: '2020-01-01', validTo: null,
      members: [
        { id: 'm-1', sortOrder: 0, requiredMember: true, catalogItemId: 'srv-1', itemCode: 'LAB001', itemName: '血常规五分类', serviceType: 'LABORATORY', quantity: 1, unitCode: '次' },
        { id: 'm-2', sortOrder: 1, requiredMember: true, catalogItemId: 'srv-2', itemCode: 'EXAM001', itemName: '十二导联心电图', serviceType: 'EXAMINATION', quantity: 1, unitCode: '次' },
      ],
    }
    configureOrderSetApi(orderSet)
    renderComponent({ setServiceDrafts })

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    // 在 popover 切换至前缀模式
    await user.click(screen.getByRole('tab', { name: /前缀模式/ }))
    // 输入 / 开头检索组套
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '/高血压')
    await user.click(await screen.findByRole('option', { name: /高血压常规检查组套/ }))

    // 所有真实目录核对完成后才一次性调入。
    await waitFor(() => expect(setServiceDrafts).toHaveBeenCalledTimes(1))
    const updater = setServiceDrafts.mock.calls[0][0]
    const drafts = updater([])
    expect(drafts).toHaveLength(2)
    expect(drafts[0]).toMatchObject({ itemName: '血常规五分类', serviceType: 'LABORATORY', unitPrice: 12.5, currencyCode: 'CNY', performerDepartmentId: 'dept-1' })
    expect(drafts[1]).toMatchObject({ itemName: '十二导联心电图', serviceType: 'EXAMINATION' })

    // 验证界面显示一键调入成功的 Toast 提示
    expect(screen.getByText(/已成功调入组套【高血压常规检查组套】共 2 项项目/).closest('[role="status"]')).not.toBeNull()
  })

  it('shows a new order-set template in the "/" search and opens it for preview instead of expanding it', async () => {
    const user = userEvent.setup()
    const setServiceDrafts = vi.fn(), setMedicationDrafts = vi.fn(), onOpenOrderSetTemplate = vi.fn()
    vi.mocked(mockApi.outpatientPlanTemplates.list).mockResolvedValue([{
      id: 'tpl-set-1', revision: 1, templateKind: 'ORDER_SET', scopeType: 'DEPARTMENT', name: '血常规复查组套', status: 'ACTIVE',
      sortOrder: 0, useCount: 0, createdAt: '', updatedAt: '', diagnoses: [], tasks: [],
      medications: [{ lineId: 'l1', medicationId: 'm1', medicationName: '阿莫西林胶囊' }],
      services: [{ catalogItemId: 'srv-1', itemCode: 'LAB001', itemName: '血常规五分类' }],
    }] as never)
    renderComponent({ setServiceDrafts, setMedicationDrafts, onOpenOrderSetTemplate })

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.click(screen.getByRole('tab', { name: /前缀模式/ }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '/血常规')
    const option = await screen.findByRole('option', { name: /血常规复查组套/ })
    expect(option).toHaveTextContent('医嘱组套')
    expect(option).toHaveTextContent('科室')
    expect(option).toHaveTextContent('包含 2 项明细')
    expect(mockApi.outpatientPlanTemplates.list).toHaveBeenCalledWith('血常规', 'ORDER_SET')
    await user.click(option)

    expect(onOpenOrderSetTemplate).toHaveBeenCalledExactlyOnceWith('tpl-set-1')
    // 不立即展开：没有任何草稿被加入，也没有请求组套项目目录
    expect(setServiceDrafts).not.toHaveBeenCalled()
    expect(setMedicationDrafts).not.toHaveBeenCalled()
    expect(screen.queryByText(/已成功调入组套/)).not.toBeInTheDocument()
  })

  it('keeps composer open with a new empty row and focused after importing an order set', async () => {
    const user = userEvent.setup()
    const orderSet = {
      id: 'set-trt', code: 'SET_TRT', name: '门诊清创包组套', groupType: 'ORDER_SET', status: 'ACTIVE', revision: 0, organizationId: null, executionDepartmentId: null,
      usageType: 'COMMON', validFrom: '2020-01-01', validTo: null,
      members: [
        { id: 'm-trt-1', sortOrder: 0, requiredMember: true, catalogItemId: 'srv-trt-1', itemCode: 'TRT001', itemName: '清创缝合', serviceType: 'TREATMENT', quantity: 1, unitCode: '次' },
      ],
    }
    configureOrderSetApi(orderSet)

    function StatefulWrapper() {
      const [serviceDrafts, setServiceDrafts] = useState<ServicePlanDraft[]>([])
      return (
        <UnifiedOrderListEditor
          encounter={mockEncounter}
          api={mockApi}
          medicationDrafts={[]}
          setMedicationDrafts={vi.fn()}
          serviceDrafts={serviceDrafts}
          setServiceDrafts={setServiceDrafts}
          allergies={[]}
        />
      )
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <StatefulWrapper />
      </QueryClientProvider>
    )

    // 初始没有医嘱，录入行默认激活展开
    expect(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' })).toBeInTheDocument()
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.click(screen.getByRole('tab', { name: /前缀模式/ }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '/清创')
    await user.click(await screen.findByRole('option', { name: /门诊清创包组套/ }))

    // 调入成功后，草稿列表中出现清创缝合
    expect(await screen.findByText('清创缝合')).toBeInTheDocument()

    // 关键断言：无需手动点击“新增医嘱”，录入框依然默认展开为新的一行，处于激活状态
    expect(screen.queryByRole('button', { name: '新增医嘱' })).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' })).toBeInTheDocument()
  })

  it('focuses quantity and adds on Enter without passing through service note for treatment orders', async () => {
    const user = userEvent.setup()
    const setServiceDrafts = vi.fn()
    const treatmentItem = {
      id: 'srv-treatment-1', code: 'TRT001', name: '创口清创缝合术', sdServiceType: 'TREATMENT',
      sdServiceTypeText: '处置', unitCode: '次', orderable: true, chargeable: true, sdStatus: 'ACTIVE', sdUsageType: 'OUTPATIENT', validFrom: '2020-01-01',
      organizationAdoption: { organizationId: 'org-1', sdStatus: 'ACTIVE', orderable: true, chargeable: true, validFrom: '2020-01-01' },
      prices: [{ id: 'p-trt-1', price: 68, currencyCode: 'CNY', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1', validFrom: '2020-01-01' }],
    }
    vi.mocked(mockApi.masterData.services).mockResolvedValue([treatmentItem] as never)
    renderComponent({ setServiceDrafts })

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '清创')
    await user.click(await screen.findByRole('option', { name: /创口清创缝合术/ }))

    // 1. 自动识别为处置/治疗类型，焦点优先落入数量字段（而不是嘱托/说明）
    await waitFor(() => expect(screen.getByLabelText('项目数量')).toHaveFocus())
    expect(screen.getByRole('combobox', { name: '医嘱类型' })).toHaveTextContent('治疗')

    // 2. 在数量框按下回车直接添加，不经过临床说明/嘱托框
    await user.keyboard('{Enter}')

    expect(setServiceDrafts).toHaveBeenCalledTimes(1)
    const updater = setServiceDrafts.mock.calls[0][0]
    expect(updater([])[0]).toMatchObject({
      itemName: '创口清创缝合术',
      serviceType: 'TREATMENT',
      quantity: 1,
    })
  })

  it('closes medication search popover when pressing Enter to select a medication and moves focus to dose', async () => {
    const user = userEvent.setup()
    const medication = {
      id: 'm-2', code: 'MED002', name: '头孢曲松钠', preparationSpec: '1g', preparationUnit: '瓶',
      defaultDose: 1, defaultDoseUnit: 'g', defaultRoute: 'INTRAVENOUS_DRIP', defaultFrequency: 'QD',
      sdMedicationType: 'WESTERN', sdMedicationTypeText: '西药', products: [{
        id: 'product-2', code: 'P002', name: '头孢曲松钠注射剂', manufacturerName: '安康制药有限公司',
        unitCode: '瓶', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'package-2', unitCode: 'VIAL', unitName: '瓶', packageSpec: '1g/瓶',
          quantityFactor: 1, sdStatus: 'ACTIVE', validFrom: '2020-01-01', defaultDispense: true, defaultSale: true }],
        prices: [{ id: 'price-2', packageId: 'package-2', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1',
          price: 8.6, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }],
    }
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValueOnce([medication] as never)
    renderComponent({})

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    const input = screen.getByPlaceholderText('输入通用名、编码或别名')
    await user.type(input, '头孢')
    await screen.findByRole('option', { name: /头孢曲松钠/ })

    // 在检索输入框中直接按下 Enter 键进行选择
    await user.keyboard('{Enter}')

    // 验证：焦点成功进入单次剂量字段，且搜索弹层彻底关闭
    await waitFor(() => expect(screen.getByLabelText('单次剂量')).toHaveFocus())
    expect(screen.queryByPlaceholderText('输入通用名、编码或别名')).not.toBeInTheDocument()
    expect(screen.getByText('头孢曲松钠 (1g)')).toBeInTheDocument()
  })
  it.each(['TID', 'PRN'])('keeps safety prompts and requires explicit quantity for noncomputable frequency %s', async (frequencyCode) => {
    const user = userEvent.setup()
    const setMedicationDrafts = vi.fn()
    const skintestMed = {
      id: 'm-skin', code: 'SKIN001', name: '青霉素V钾片', preparationSpec: '0.25g', preparationUnit: '片',
      defaultDose: 0.25, defaultDoseUnit: 'g', defaultRoute: 'ORAL', defaultFrequency: frequencyCode,
      skinTestRequired: true,
      sdMedicationType: 'WESTERN', sdMedicationTypeText: '西药', products: [{
        id: 'product-skin', code: 'PSKIN', name: '青霉素V钾片', manufacturerName: '华北制药',
        unitCode: '盒', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'package-skin', unitCode: 'BOX', unitName: '盒', packageSpec: '0.25g*24片/盒',
          quantityFactor: 1, sdStatus: 'ACTIVE', validFrom: '2020-01-01', defaultDispense: true, defaultSale: true }],
        prices: [{ id: 'price-skin', packageId: 'package-skin', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1',
          price: 15.0, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }],
    }
    vi.mocked(mockApi.masterData.activeOrderFrequencies).mockResolvedValue([{ code: frequencyCode, name: frequencyCode,
      ruleType: frequencyCode === 'PRN' ? 'PRN' : 'TIMES_PER_PERIOD', frequencyCount: 3, periodValue: 1, periodUnit: 'D', executionTimes: [] }] as never)
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValueOnce([skintestMed] as never)
    renderComponent({ setMedicationDrafts })

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '青霉素')
    await user.click(await screen.findByRole('option', { name: /青霉素V钾片/ }))

    // 验证：用药风险提示展示，但手动勾选框已彻底移除
    expect(screen.getByText(/需皮试药品/)).toBeInTheDocument()
    expect(screen.getByText(/患者药物过敏信息尚未核验/)).toBeInTheDocument()
    expect(screen.queryByText(/已完成用药禁忌与配伍安全核对/)).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /已完成用药禁忌与配伍安全核对/ })).not.toBeInTheDocument()

    {
      expect(screen.getByLabelText('总量')).toHaveValue(null)
      expect(screen.getByText(frequencyCode === 'PRN' ? '当前频次无法自动推算总量，请核对并手动填写数量。'
        : '剂量、疗程或包装信息不足，无法自动推算总量，请核对并手动填写数量。')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: '加入医嘱' }))
      expect(setMedicationDrafts).not.toHaveBeenCalled()
      await user.type(screen.getByLabelText('总量'), '3')
      await user.clear(screen.getByLabelText('单次剂量'))
      await user.type(screen.getByLabelText('单次剂量'), '0.5')
      expect(screen.getByLabelText('总量')).toHaveValue(3)
    }
    // 医生无需手动打勾，点击加入医嘱按钮即可顺利入单
    await user.click(screen.getByRole('button', { name: '加入医嘱' }))
    expect(setMedicationDrafts).toHaveBeenCalledTimes(1)
    const updater = setMedicationDrafts.mock.calls[0][0]
    expect(updater([])[0].request.allergyReviewConfirmed).toBe(false)
    if (frequencyCode === 'PRN') expect(updater([])[0]).toMatchObject({ quantityManuallySet: true, request: { quantity: 3 } })
  })

  it('automatically groups subsequent infusion medication, shows bracket without IV-01 or 同组, and allows finishing group', async () => {
    const user = userEvent.setup()
    const setMedicationDrafts = vi.fn()
    const existingDraft = {
      id: 'draft-iv-1',
      medicationId: 'm-nacl',
      medicationName: '0.9%氯化钠注射液',
      productName: '0.9%氯化钠注射液 100ml',
      productSpec: '100ml/瓶',
      categoryCode: 'WESTERN',
      routeExecutionType: 'INFUSION' as const,
      routeName: '静脉滴注',
      administrationGroupKey: 'group-iv-01',
      unitPrice: 4.5,
      request: {
        doseValue: 100,
        doseUnit: 'ml',
        routeCode: 'IV',
        frequencyCode: 'QD',
        durationValue: 3,
        quantity: 3,
        quantityUnit: 'BOTTLE',
      },
    }

    const ceftriaxone = {
      id: 'm-cef', code: 'CEF001', name: '注射用头孢曲松钠', preparationSpec: '1g', preparationUnit: '支', strengthValue: 1, strengthUnit: 'g',
      defaultDose: 1, defaultDoseUnit: 'g', defaultRoute: 'IV', defaultFrequency: 'QD',
      sdMedicationType: 'WESTERN', sdMedicationTypeText: '西药', products: [{
        id: 'product-cef', code: 'PCEF', name: '注射用头孢曲松钠', manufacturerName: '安康制药',
        unitCode: '支', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'package-cef', unitCode: 'VIAL', unitName: '支', packageSpec: '1g/支',
          quantityFactor: 1, sdStatus: 'ACTIVE', validFrom: '2020-01-01', defaultDispense: true, defaultSale: true }],
        prices: [{ id: 'price-cef', packageId: 'package-cef', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1',
          price: 8.6, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }],
    }

    vi.mocked(mockApi.masterData.activeMedicationRoutes).mockResolvedValue([
      { code: 'IV', name: '静脉滴注', executionType: 'INFUSION' },
    ] as never)
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([ceftriaxone] as never)

    const secondDraft = {
      id: 'draft-iv-2',
      medicationId: 'm-cef',
      medicationName: '注射用头孢曲松钠',
      productName: '注射用头孢曲松钠 1g',
      productSpec: '1g/支',
      categoryCode: 'WESTERN',
      routeExecutionType: 'INFUSION' as const,
      routeName: '静脉滴注',
      administrationGroupKey: 'group-iv-01',
      unitPrice: 8.6,
      request: {
        doseValue: 1,
        doseUnit: 'g',
        routeCode: 'IV',
        frequencyCode: 'QD',
        durationValue: 3,
        quantity: 3,
        quantityUnit: 'VIAL',
      },
    }

    renderComponent({
      medicationDrafts: [existingDraft as never, secondDraft as never],
      setMedicationDrafts,
    })

    // 验证列表中渲染了形如 [ 的纯粹树形成组括线：组头 ┏，组尾 ┗
    const brackets = screen.getAllByLabelText('输液成组标识')
    expect(brackets).toHaveLength(2)
    expect(brackets[0]).toHaveTextContent('┏')
    expect(brackets[1]).toHaveTextContent('┗')

    // 验证彻底移除了 IV-01 标记与“同组”二字，节省空间
    expect(screen.queryByText('IV-01')).toBeNull()
    expect(screen.queryByText('同组')).toBeNull()

    // 录入第二味输液药
    await user.click(screen.getByRole('button', { name: '新增医嘱' }))
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '头孢')
    await user.click(await screen.findByRole('option', { name: /注射用头孢曲松钠/ }))

    // 点击加入医嘱
    await user.click(screen.getByRole('button', { name: '加入医嘱' }))

    expect(setMedicationDrafts).toHaveBeenCalled()
    const updater = setMedicationDrafts.mock.calls[0][0]
    const nextDrafts = updater([existingDraft, secondDraft])
    expect(nextDrafts).toHaveLength(3)
    // 验证新加入的输液药成功继承同属于 group-iv-01
    expect(nextDrafts[2].administrationGroupKey).toBe('group-iv-01')
  })

  it('renders bracket connecting single head draft and active composer row during grouping session', async () => {
    const user = userEvent.setup()
    const ceftriaxone = {
      id: 'm-cef', code: 'CEF001', name: '注射用头孢曲松钠', preparationSpec: '1g', preparationUnit: '支', strengthValue: 1, strengthUnit: 'g',
      defaultDose: 1, defaultDoseUnit: 'g', defaultRoute: 'IV', defaultFrequency: 'QD',
      sdMedicationType: 'WESTERN', sdMedicationTypeText: '西药', products: [{
        id: 'product-cef', code: 'PCEF', name: '注射用头孢曲松钠', manufacturerName: '安康制药',
        unitCode: '支', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'package-cef', unitCode: 'VIAL', unitName: '支', packageSpec: '1g/支',
          quantityFactor: 1, sdStatus: 'ACTIVE', validFrom: '2020-01-01', defaultDispense: true, defaultSale: true }],
        prices: [{ id: 'price-cef', packageId: 'package-cef', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1',
          price: 8.6, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }],
    }

    vi.mocked(mockApi.masterData.activeMedicationRoutes).mockResolvedValue([
      { code: 'IV', name: '静脉滴注', executionType: 'INFUSION' },
    ] as never)
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([ceftriaxone] as never)

    function TestWrapper() {
      const [drafts, setDrafts] = useState<MedicationPlanDraft[]>([])
      return (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <UnifiedOrderListEditor
            encounter={mockEncounter}
            api={mockApi}
            medicationDrafts={drafts}
            setMedicationDrafts={setDrafts}
            serviceDrafts={[]}
            setServiceDrafts={vi.fn()}
            allergies={[]}
          />
        </QueryClientProvider>
      )
    }

    render(<TestWrapper />)

    // 录入第一味输液药（组头药）
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '头孢')
    await user.click(await screen.findByRole('option', { name: /注射用头孢曲松钠/ }))
    await user.click(screen.getByRole('button', { name: '加入医嘱' }))

    // 验证成组录入模式已激活，但不占用医嘱状态列。
    expect(await screen.findByText(/成组录入模式/)).toBeInTheDocument()
    expect(screen.queryByText('成组中')).not.toBeInTheDocument()

    // 待确认列表中首药显示 ┏，正在录入的草稿行左侧显示 ┗，组合成 [
    const brackets = screen.getAllByLabelText('输液成组标识')
    expect(brackets).toHaveLength(2)
    expect(brackets[0]).toHaveTextContent('┏')
    expect(brackets[1]).toHaveTextContent('┗')
  })

  it('splits western and patent medicine into separate entry types and records correct category', async () => {
    const user = userEvent.setup()
    const setMedicationDrafts = vi.fn()
    const patentMedicine = {
      id: 'm-patent',
      code: 'DRUG-PATENT-1',
      name: '感冒清热颗粒',
      sdMedicationType: 'CHINESE_PATENT',
      sdDoseForm: 'GRANULE',
      defaultRoute: 'ORAL',
      defaultFrequency: 'TID',
      strengthValue: 12,
      strengthUnit: 'g',
      preparationUnit: '袋',
      defaultDose: 12,
      defaultDoseUnit: 'g',
      products: [{
        id: 'product-patent',
        code: 'P-PATENT',
        name: '感冒清热颗粒',
        manufacturerName: '北京同仁堂',
        unitCode: '袋',
        sdStatus: 'ACTIVE',
        orderable: true,
        chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{
          id: 'package-patent',
          unitCode: 'BOX',
          unitName: '盒',
          packageSpec: '12g*10袋/盒',
          quantityFactor: 10,
          sdStatus: 'ACTIVE',
          validFrom: '2020-01-01',
          defaultDispense: true,
          defaultSale: true,
        }],
        prices: [{
          id: 'price-patent',
          packageId: 'package-patent',
          sdStatus: 'ACTIVE',
          sdPriceType: 'SALE', organizationId: 'org-1',
          price: 25.5,
          currencyCode: 'CNY',
          validFrom: '2020-01-01',
        }],
      }],
    }
    vi.mocked(mockApi.masterData.activeOrderFrequencies).mockResolvedValue([
      { code: 'TID', name: '每日三次', ruleType: 'TIMES_PER_PERIOD', frequencyCount: 3, periodValue: 1, periodUnit: 'D', executionTimes: ['08:00', '12:00', '18:00'], shortName: '每日三次' },
    ] as never)
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([patentMedicine] as never)

    renderComponent({ setMedicationDrafts })
    await ensureComposerOpen(user)

    // 点击医嘱类型下拉框，验证“西药”和“中成药”已拆分为两项
    await user.click(screen.getByRole('combobox', { name: '医嘱类型' }))
    expect(await screen.findByRole('option', { name: '西药' })).toBeInTheDocument()
    expect(await screen.findByRole('option', { name: '中成药' })).toBeInTheDocument()

    // 选中“中成药”
    await user.click(screen.getByRole('option', { name: '中成药' }))
    expect(screen.getByRole('combobox', { name: '医嘱类型' })).toHaveTextContent('中成药')

    // 搜索并选择中成药
    await user.click(screen.getByRole('combobox', { name: '搜索中成药名称/拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '感冒清热')
    await user.click(await screen.findByRole('option', { name: /感冒清热颗粒/ }))

    // 验证剂量和单位可正常展示
    expect(screen.getByLabelText('单次剂量')).toHaveValue(12)
    const unitSelect = screen.getByLabelText('单次剂量单位')
    expect(unitSelect).toHaveValue('g')

    // 加入医嘱
    await user.click(screen.getByRole('button', { name: '加入医嘱' }))
    expect(setMedicationDrafts).toHaveBeenCalled()
    const updater = setMedicationDrafts.mock.calls[0][0]
    const drafts = updater([])
    expect(drafts).toHaveLength(1)
    expect(drafts[0].categoryCode).toBe('CHINESE_PATENT')
    expect(drafts[0].medicationName).toBe('感冒清热颗粒')
  })

  it('detects recent negative skin test and applies exemption when clicked', async () => {
    const user = userEvent.setup()
    const setMedicationDrafts = vi.fn()
    const skintestMed = {
      id: 'm-penicillin-test', code: 'PEN001', name: '青霉素V钾片', sdMedicationType: 'WESTERN', sdMedicationTypeText: '西药',
      preparationSpec: '250mg', preparationUnit: '片', strengthValue: 250, strengthUnit: 'mg', defaultDose: 250, defaultDoseUnit: 'mg',
      defaultRoute: 'ORAL', defaultFrequency: 'QD', skinTestRequired: true, skinTestResultValidityHours: 24,
      products: [{
        id: 'product-pen', code: 'PPEN', name: '青霉素V钾片 250mg', manufacturerName: '华北制药',
        unitCode: '片', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'package-pen', unitCode: 'BOX', unitName: '盒', packageSpec: '250mg*12片/盒',
          quantityFactor: 12, sdStatus: 'ACTIVE', validFrom: '2020-01-01', defaultDispense: true, defaultSale: true }],
        prices: [{ id: 'price-pen', packageId: 'package-pen', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1',
          price: 18.0, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }],
    }
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValueOnce([skintestMed] as never)
    vi.mocked(mockApi.treatments.validNegativeSkinTests).mockResolvedValueOnce([{
      medicationRequestId: 'mr-old', medicationRequestRevision: 1, requestNo: 'MR20260901',
      residentId: 'res-1', residentName: '张三', healthRecordNo: 'HR001', encounterId: 'enc-old',
      organizationId: 'org-1', departmentId: 'dept-1', medicationId: 'm-penicillin-test',
      medicationCode: 'PEN001', medicationName: '青霉素V钾片', itemName: '青霉素V钾片',
      settlementRequiredBeforeStart: false, dispenseRequiredBeforeStart: false, status: 'NEGATIVE',
      eventId: 'evt-999', eventRevision: 1, originalSolution: false, result: 'NEGATIVE',
      completedAt: '2026-09-13T10:00:00Z', verifiedByName: '王复核护士', resultValidityHours: 24,
    }] as never)

    renderComponent({ setMedicationDrafts })

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '青霉素')
    await user.click(await screen.findByRole('option', { name: /青霉素V钾片/ }))

    // 验证探测到历史有效皮试
    expect(await screen.findByText(/探测到历史有效皮试/)).toBeInTheDocument()
    expect(screen.getByText(/王复核护士/)).toBeInTheDocument()

    // 手工勾选不能自动捏造历史阴性依据；只有显式引用才带入真实记录。
    await user.click(screen.getByLabelText('免做皮试'))
    expect(screen.getByLabelText('免试原因')).toHaveTextContent('请选择免试原因')
    await user.click(screen.getByRole('button', { name: '加入医嘱' }))
    expect(setMedicationDrafts).not.toHaveBeenCalled()
    expect(screen.getByText('已勾选免做皮试，必须选择或填写免试原因')).toBeInTheDocument()
    await user.click(screen.getByLabelText('免试原因'))
    await user.click(screen.getByRole('option', { name: '外院有效皮试结果证明' }))
    expect(screen.queryByText('已引用免试')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '一键引用免试' })).toBeInTheDocument()
    await user.click(screen.getByLabelText('免做皮试'))

    // 点击一键引用免试
    await user.click(screen.getByRole('button', { name: '一键引用免试' }))
    expect(await screen.findByText(/已引用免试/)).toBeInTheDocument()

    // 点击加入医嘱
    await user.click(screen.getByRole('button', { name: '加入医嘱' }))
    expect(setMedicationDrafts).toHaveBeenCalledTimes(1)
    const updater = setMedicationDrafts.mock.calls[0][0]
    const drafts = updater([])
    expect(drafts[0].request.skinTestExempt).toBe(true)
    expect(drafts[0].request.exemptEvidenceEventId).toBe('evt-999')
  })

  it('warns and blocks ordering when skin test result is positive', async () => {
    const user = userEvent.setup()
    const setMedicationDrafts = vi.fn()
    const skintestMed = {
      id: 'm-penicillin-pos', code: 'PEN002', name: '注射用青霉素钠', sdMedicationType: 'WESTERN', sdMedicationTypeText: '西药',
      preparationSpec: '80万U', preparationUnit: '支', strengthValue: 800000, strengthUnit: 'U', defaultDose: 800000, defaultDoseUnit: 'U',
      defaultRoute: 'ORAL', defaultFrequency: 'QD', skinTestRequired: true,
      products: [{
        id: 'product-pen2', code: 'PPEN2', name: '注射用青霉素钠 80万U', manufacturerName: '华北制药',
        unitCode: '支', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'package-pen2', unitCode: 'VIAL', unitName: '支', packageSpec: '80万U/支',
          quantityFactor: 1, sdStatus: 'ACTIVE', validFrom: '2020-01-01', defaultDispense: true, defaultSale: true }],
        prices: [{ id: 'price-pen2', packageId: 'package-pen2', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1',
          price: 5.0, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }],
    }
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValueOnce([skintestMed] as never)
    vi.mocked(mockApi.treatments.skinTestWorklist).mockResolvedValue([
      { medicationId: 'm-penicillin-pos', status: 'POSITIVE' } as never,
    ])

    renderComponent({ setMedicationDrafts })

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '青霉素')
    await user.click(await screen.findByRole('option', { name: /注射用青霉素钠/ }))

    // 验证出现严正警示
    expect(await screen.findByText(/严正警示：患者当前药品皮试结果为【阳性】，禁止开立！/)).toBeInTheDocument()

    // 点击加入医嘱会被拦截
    await user.click(screen.getByRole('button', { name: '加入医嘱' }))
    expect(await screen.findByText(/当前药品患者皮试结果为【阳性】（严重禁忌），系统禁止开立！/)).toBeInTheDocument()
    expect(setMedicationDrafts).not.toHaveBeenCalled()
  })

  it('synchronizes frequency, duration, route, and recalculates quantity across drafts in the same infusion group', () => {
    const medA = {
      id: 'med-a',
      code: 'MED-A',
      name: '注射用头孢曲松钠',
      sdMedicationType: 'WESTERN',
      strengthValue: 1,
      strengthUnit: 'g',
      preparationUnit: '支',
      products: [{
        id: 'prod-a', code: 'P-A', name: '头孢曲松钠', unitCode: '支', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'pkg-a', unitCode: 'VIAL', unitName: '支', packageSpec: '1g/支', quantityFactor: 1, sdStatus: 'ACTIVE', defaultDispense: true, defaultSale: true, validFrom: '2020-01-01' }],
        prices: [{ id: 'price-a', packageId: 'pkg-a', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1', price: 6.8, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }]
    }
    const medB = {
      id: 'med-b',
      code: 'MED-B',
      name: '维生素B1注射液',
      sdMedicationType: 'WESTERN',
      strengthValue: 100,
      strengthUnit: 'mg',
      preparationUnit: '支',
      products: [{
        id: 'prod-b', code: 'P-B', name: '维生素B1注射液', unitCode: '支', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'pkg-b', unitCode: 'AMP', unitName: '安瓿', packageSpec: '100mg/2ml/支', quantityFactor: 1, sdStatus: 'ACTIVE', defaultDispense: true, defaultSale: true, validFrom: '2020-01-01' }],
        prices: [{ id: 'price-b', packageId: 'pkg-b', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1', price: 1.2, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }]
    }

    const freqQD = { ruleType: 'TIMES_PER_PERIOD', frequencyCount: 1, periodValue: 1, periodUnit: 'D', code: 'QD', name: '每日一次', executionTimes: ['08:00'], shortName: '每日一次' }
    const freqBID = { ruleType: 'TIMES_PER_PERIOD', frequencyCount: 2, periodValue: 1, periodUnit: 'D', code: 'BID', name: '每日两次', executionTimes: ['08:00', '16:00'], shortName: '每日两次' }

    const draftA: MedicationPlanDraft = {
      id: 'draft-a', editorMode: 'regular', categoryCode: 'WESTERN', medicationName: '注射用头孢曲松钠', medicationCode: 'MED-A',
      productName: '头孢曲松钠', routeName: '静脉滴注', routeExecutionType: 'INFUSION', administrationGroupKey: 'grp-test-1',
      request: {
        medicationId: 'med-a', catalogItemId: 'prod-a', packageId: 'pkg-a',
        doseValue: 1, doseUnit: 'g', routeCode: 'IV', frequencyCode: 'QD', durationValue: 7, durationUnit: 'd', quantity: 7, quantityUnit: '支',
        substitutionAllowed: true, selfProvided: false,
      }
    }

    const draftB: MedicationPlanDraft = {
      id: 'draft-b', editorMode: 'regular', categoryCode: 'WESTERN', medicationName: '维生素B1注射液', medicationCode: 'MED-B',
      productName: '维生素B1注射液', routeName: '静脉滴注', routeExecutionType: 'INFUSION', administrationGroupKey: 'grp-test-1',
      request: {
        medicationId: 'med-b', catalogItemId: 'prod-b', packageId: 'pkg-b',
        doseValue: 100, doseUnit: 'mg', routeCode: 'IV', frequencyCode: 'QD', durationValue: 7, durationUnit: 'd', quantity: 7, quantityUnit: '支',
        substitutionAllowed: true, selfProvided: false,
      }
    }

    // 用户在草稿中修改了 draftA：频次从 QD 改为 BID，疗程从 7天 改为 5天
    const updatedDraftA: MedicationPlanDraft = {
      ...draftA,
      request: {
        ...draftA.request,
        frequencyCode: 'BID',
        durationValue: 5,
        quantity: 10,
      }
    }

    const result = syncMedicationDraftGroup(
      [draftA, draftB],
      updatedDraftA,
      [freqQD as never, freqBID as never],
      [medA as never, medB as never],
      'org-1'
    )

    expect(result).toHaveLength(2)
    // 验证 draftA 自身更新
    expect(result[0].request.frequencyCode).toBe('BID')
    expect(result[0].request.durationValue).toBe(5)
    expect(result[0].request.quantity).toBe(10)

    // 验证同组的 draftB 自动同步更新频次为 BID，天数为 5天，且数量重新计算为 10（BID * 5天 = 10支）
    expect(result[1].request.frequencyCode).toBe('BID')
    expect(result[1].request.durationValue).toBe(5)
    expect(result[1].request.quantity).toBe(10)
  })

  it('shows skin test query failures in draft editing and supports retry without claiming no history', async () => {
    vi.mocked(mockApi.treatments.validNegativeSkinTests).mockRejectedValueOnce(new Error('offline'))
    vi.mocked(mockApi.treatments.skinTestWorklist).mockRejectedValueOnce(new Error('offline'))
    const draft = { ...mockMedicationDraft, skinTestRequired: true, skinTestResultValidityHours: 24 }
    renderComponent({ medicationDrafts: [draft] })
    await userEvent.click(screen.getByRole('row', { name: `编辑待确认医嘱 ${draft.medicationName}` }))
    expect(await screen.findByText('皮试历史查询失败，尚未核验')).toBeInTheDocument()
    expect(await screen.findByText('当前就诊皮试结果查询失败，尚未核验')).toBeInTheDocument()
    expect(screen.queryByText('未查到有效历史阴性凭据')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '一键引用免试' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重试皮试历史' }))
    expect(await screen.findByText('未查到有效历史阴性凭据')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重试就诊皮试结果' }))
    await waitFor(() => expect(screen.queryByText('当前就诊皮试结果查询失败，尚未核验')).not.toBeInTheDocument())
  })

  it('does not substitute another search result for missing draft medication safety knowledge', async () => {
    vi.mocked(mockApi.masterData.medications).mockResolvedValue([{
      id: 'different-medication', skinTestRequired: true, antimicrobial: true,
    }] as never)
    const draft = { ...mockMedicationDraft, skinTestRequired: undefined, antimicrobial: undefined }
    const setMedicationDrafts = vi.fn()
    renderComponent({ medicationDrafts: [draft], setMedicationDrafts })
    await userEvent.click(screen.getByRole('row', { name: `编辑待确认医嘱 ${draft.medicationName}` }))
    expect(await screen.findByText('当前药品安全资料查询失败，尚未核验')).toBeInTheDocument()
    expect(screen.queryByText(/需皮试药品/)).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('编辑用药嘱托'), '{enter}')
    await waitFor(() => expect(setMedicationDrafts).toHaveBeenCalled())
    const updated = setMedicationDrafts.mock.calls[0][0]([draft])
    expect(updated[0].skinTestRequired).toBeUndefined()
    expect(updated[0].antimicrobial).toBeUndefined()
  })

  it('displays skin test safety alert and exemption options in draft edit mode, and saves exemption back to draft', async () => {
    const mockSkinTestDraft: MedicationPlanDraft = {
      ...mockMedicationDraft,
      id: 'draft-skintest-1',
      medicationName: '注射用头孢曲松钠',
      productName: '注射用头孢曲松钠 1g',
      skinTestRequired: true,
      routeExecutionType: 'INFUSION',
      administrationGroupKey: 'group-iv-1',
      request: {
        ...mockMedicationDraft.request,
        doseValue: 1,
        doseUnit: 'g',
        routeCode: 'IV_DRIP',
        frequencyCode: 'QD',
        durationValue: 3,
        durationUnit: '天',
        quantity: 3,
        quantityUnit: '支',
        skinTestExempt: false,
      },
    }

    let currentDrafts = [mockSkinTestDraft]
    const setMedicationDrafts = vi.fn((updater) => {
      currentDrafts = typeof updater === 'function' ? updater(currentDrafts) : updater
    })
    renderComponent({ medicationDrafts: currentDrafts, setMedicationDrafts })

    // 点击进入待确认编辑态
    await userEvent.click(screen.getByRole('row', { name: '编辑待确认医嘱 注射用头孢曲松钠' }))

    // 应该显示用药风险提醒和需皮试药品
    expect(screen.getByText(/用药风险提醒/)).toBeInTheDocument()
    expect(screen.getByText(/需皮试药品/)).toBeInTheDocument()
    expect(screen.getByLabelText('免做皮试')).toBeInTheDocument()

    // 勾选免做皮试
    await userEvent.click(screen.getByLabelText('免做皮试'))
    expect(screen.getByText('免试原因待填写')).toBeInTheDocument()
    expect(screen.getByLabelText('免试原因')).toHaveTextContent('请选择免试原因')
    await userEvent.type(screen.getByLabelText('编辑用药嘱托'), '{enter}')
    expect(setMedicationDrafts).not.toHaveBeenCalled()
    expect(screen.getByText('已勾选免做皮试，必须选择或填写免试原因')).toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('免试原因'))
    await userEvent.click(screen.getByRole('option', { name: '外院有效皮试结果证明' }))

    // 确认回车保存
    const instructionInput = screen.getByLabelText('编辑用药嘱托')
    await userEvent.type(instructionInput, '{enter}')

    expect(setMedicationDrafts).toHaveBeenCalled()
    expect(currentDrafts[0].request.skinTestExempt).toBe(true)
    expect(currentDrafts[0].request.skinTestExemptReason).toBe('外院有效皮试结果证明')
  })

  it('shows + 同组 for infusion drafts in edit mode and activates grouping session with pre-filled route/frequency', async () => {
    const mockSkinTestDraft: MedicationPlanDraft = {
      ...mockMedicationDraft,
      id: 'draft-skintest-1',
      medicationName: '注射用头孢曲松钠',
      productName: '注射用头孢曲松钠 1g',
      skinTestRequired: true,
      routeExecutionType: 'INFUSION',
      administrationGroupKey: 'group-iv-1',
      request: {
        ...mockMedicationDraft.request,
        doseValue: 1,
        doseUnit: 'g',
        routeCode: 'IV_DRIP',
        frequencyCode: 'QD',
        durationValue: 3,
        durationUnit: '天',
        quantity: 3,
        quantityUnit: '支',
        skinTestExempt: false,
      },
    }

    const setMedicationDrafts = vi.fn()
    renderComponent({ medicationDrafts: [mockSkinTestDraft], setMedicationDrafts })

    // 点击进入待确认编辑态
    await userEvent.click(screen.getByRole('row', { name: '编辑待确认医嘱 注射用头孢曲松钠' }))

    // 应该显示【+ 同组】按钮
    const addGroupBtn = screen.getByRole('button', { name: '+ 同组' })
    expect(addGroupBtn).toBeInTheDocument()

    // 点击【+ 同组】
    await userEvent.click(addGroupBtn)

    // 应该激活成组录入模式
    expect(screen.getByText(/成组录入模式/)).toBeInTheDocument()
    expect(screen.getByText(/已关联首药：注射用头孢曲松钠 1g/)).toBeInTheDocument()
  })

  it('allows clicking + 同组 directly from pending infusion draft row without entering edit mode first', async () => {
    const mockSkinTestDraft: MedicationPlanDraft = {
      ...mockMedicationDraft,
      id: 'draft-skintest-1',
      medicationName: '注射用头孢曲松钠',
      productName: '注射用头孢曲松钠 1g',
      skinTestRequired: true,
      routeExecutionType: 'INFUSION',
      administrationGroupKey: 'group-iv-1',
      request: {
        ...mockMedicationDraft.request,
        doseValue: 1,
        doseUnit: 'g',
        routeCode: 'IV_DRIP',
        frequencyCode: 'QD',
        durationValue: 3,
        durationUnit: '天',
        quantity: 3,
        quantityUnit: '支',
        skinTestExempt: false,
      },
    }

    const setMedicationDrafts = vi.fn()
    renderComponent({ medicationDrafts: [mockSkinTestDraft], setMedicationDrafts })

    // 直接在待确认只读行点击【+ 同组】
    const addGroupBtn = screen.getByRole('button', { name: '+ 同组' })
    expect(addGroupBtn).toBeInTheDocument()

    await userEvent.click(addGroupBtn)

    // 同样进入成组录入模式
    expect(screen.getByText(/成组录入模式/)).toBeInTheDocument()
    expect(screen.getByText(/已关联首药：注射用头孢曲松钠 1g/)).toBeInTheDocument()
  })

  it('renders grouping composer immediately below the last item of the infusion group rather than at the very bottom', async () => {
    const mockInfusionDraft: MedicationPlanDraft = {
      ...mockMedicationDraft,
      id: 'draft-infusion-head',
      medicationName: '注射用头孢曲松钠',
      productName: '注射用头孢曲松钠 1g',
      routeExecutionType: 'INFUSION',
      administrationGroupKey: 'group-iv-ceftriaxone',
      sequence: 1,
      request: {
        ...mockMedicationDraft.request,
        doseValue: 1,
        doseUnit: 'g',
        routeCode: 'IV_DRIP',
        frequencyCode: 'QD',
        durationValue: 3,
        durationUnit: '天',
        quantity: 3,
        quantityUnit: '支',
      },
    }

    const mockServiceDraft: ServicePlanDraft = {
      id: 'draft-service-exam',
      catalogItemId: 'service-peds-exam',
      itemCode: 'PED001',
      itemName: '儿科门诊诊查',
      serviceType: 'OTHER',
      quantity: 1,
      unitCode: '次',
      unitPrice: 20,
      currencyCode: 'CNY',
      sequence: 2,
    }

    renderComponent({
      medicationDrafts: [mockInfusionDraft],
      serviceDrafts: [mockServiceDraft],
    })

    // 点击【+ 同组】
    const addGroupBtn = screen.getByRole('button', { name: '+ 同组' })
    await userEvent.click(addGroupBtn)

    // 获取所有行并检查顺序
    const rows = screen.getAllByRole('row')
    // row 0: 表头, row 1: 头孢曲松钠, row 2: 成组录入行, row 3: 儿科门诊诊查
    expect(rows[1]).toHaveTextContent('注射用头孢曲松钠 1g')
    expect(rows[2]).toHaveClass('doctor-unified-inline-composer')
    expect(rows[3]).toHaveTextContent('儿科门诊诊查')
  })

  it('renders compact inline safety bar and does not exit edit mode when clicking table container or scrollbar', async () => {
    const mockSkinTestDraft: MedicationPlanDraft = {
      ...mockMedicationDraft,
      id: 'draft-skintest-edit',
      medicationName: '注射用头孢曲松钠',
      productName: '注射用头孢曲松钠 1g',
      skinTestRequired: true,
      routeExecutionType: 'INFUSION',
      administrationGroupKey: 'group-iv-1',
      request: {
        ...mockMedicationDraft.request,
        doseValue: 1,
        doseUnit: 'g',
        routeCode: 'IV_DRIP',
        frequencyCode: 'QD',
        durationValue: 3,
        durationUnit: '天',
        quantity: 3,
        quantityUnit: '支',
        skinTestExempt: false,
      },
    }

    renderComponent({ medicationDrafts: [mockSkinTestDraft] })

    // 点击进入待确认编辑态
    await userEvent.click(screen.getByRole('row', { name: '编辑待确认医嘱 注射用头孢曲松钠' }))

    // 检查用药风险栏使用了紧凑单行 is-compact
    const safetyRow = document.querySelector('.doctor-unified-order-safety')
    expect(safetyRow).toHaveClass('is-compact')
    expect(document.querySelector('.doctor-skintest-exempt-inline')).toBeInTheDocument()

    // 检查分组选择器在第 2 列的 .doctor-draft-edit-resource-wrap 内，不遮挡药品名
    const groupSelector = document.querySelector('.doctor-draft-edit-resource-wrap .doctor-draft-group-selector')
    expect(groupSelector).toBeInTheDocument()

    // 模拟在表格容器上点击（如点击横向滚动条或空白区）
    const tableContainer = document.querySelector('.doctor-unified-order-list')
    tableContainer?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    tableContainer?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))

    // 应当依然保持编辑态
    expect(screen.getByRole('row', { name: '编辑待确认医嘱 注射用头孢曲松钠' })).toBeInTheDocument()
    expect(document.querySelector('.doctor-unified-draft-editor-wrap')).toBeInTheDocument()
  })

  it('supports typewriter continuous stream entry of herbal medicine with Enter keys and focus loop', async () => {
    const user = userEvent.setup()
    const setMedicationDrafts = vi.fn()
    const herb1 = {
      id: 'm-herb1', code: 'HERB001', name: '黄芪', preparationSpec: '饮片', preparationUnit: 'g',
      defaultDose: 10, defaultDoseUnit: 'g', defaultRoute: 'ORAL', defaultFrequency: 'BID',
      sdMedicationType: 'HERBAL', sdMedicationTypeText: '草药', products: [{
        id: 'product-herb1', code: 'PH001', name: '黄芪饮片', manufacturerName: '中药饮片有限公司',
        unitCode: 'g', sdStatus: 'ACTIVE', orderable: true, chargeable: true,
        validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE', orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'package-herb1', unitCode: 'g', unitName: 'g', packageSpec: '500g/袋',
          quantityFactor: 1, sdStatus: 'ACTIVE', validFrom: '2020-01-01', defaultDispense: true, defaultSale: true }],
        prices: [{ id: 'price-herb1', packageId: 'package-herb1', sdStatus: 'ACTIVE', sdPriceType: 'SALE', organizationId: 'org-1',
          price: 0.12, currencyCode: 'CNY', validFrom: '2020-01-01' }],
      }],
    }
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([herb1] as never)
    renderComponent({ setMedicationDrafts })

    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '医嘱类型' }))
    await user.click(await screen.findByRole('option', { name: '草药' }))

    // 搜索并选择黄芪
    await user.click(screen.getByRole('combobox', { name: '搜索中草药名称/拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '黄芪')
    await user.click(await screen.findByRole('option', { name: /黄芪/ }))

    // 焦点自动进入每付剂量输入框
    const doseInput = screen.getByLabelText('每付剂量')
    await waitFor(() => expect(document.activeElement).toBe(doseInput))
    expect(doseInput).toHaveValue(10)

    // 在剂量输入框输入 15，并直接按 Enter
    await user.clear(doseInput)
    await user.type(doseInput, '15{enter}')

    // 验证黄芪已被成功添加
    await waitFor(() => expect(setMedicationDrafts).toHaveBeenCalledTimes(1))
    const firstUpdater = setMedicationDrafts.mock.calls[0][0]
    const draftsAfterFirst = firstUpdater([])
    expect(draftsAfterFirst[0]).toMatchObject({
      medicationName: '黄芪',
      request: { doseValue: 15, quantity: 105, durationValue: 7 },
    })

    // 焦点自动流转回到草药搜索框
    await waitFor(() => {
      const searchInput = screen.queryByPlaceholderText('输入通用名、编码或别名')
      const trigger = screen.queryByRole('combobox', { name: '搜索中草药名称/拼音' })
      expect(document.activeElement === searchInput || document.activeElement === trigger).toBe(true)
    })
  })

  it('supports in-place dose editing and special decoction method selection on herbal matrix cards', async () => {
    const user = userEvent.setup()
    const setMedicationDrafts = vi.fn()
    const mockHerbalDraft: MedicationPlanDraft = {
      id: 'draft-herb-1',
      editorMode: 'herbal',
      categoryCode: 'HERBAL',
      medicationName: '黄芪',
      medicationCode: 'HERB001',
      unitPrice: 0.12,
      productName: '黄芪饮片',
      request: {
        medicationId: 'm-herb1',
        catalogItemId: 'srv-1',
        doseValue: 10,
        doseUnit: 'g',
        routeCode: 'ORAL',
        frequencyCode: 'BID',
        durationValue: 7,
        durationUnit: '剂',
        quantity: 70,
        quantityUnit: 'g',
        medicationInstruction: '水煎服',
        substitutionAllowed: true,
        selfProvided: false,
        priceType: 'SALE',
        pricingRequired: true,
        reason: '门诊草药处方',
      },
    }

    renderComponent({ medicationDrafts: [mockHerbalDraft], setMedicationDrafts })

    // 验证草药矩阵中渲染了黄芪卡片和剂量按钮
    const doseBtn = screen.getByRole('button', { name: '修改 黄芪 剂量 10g' })
    expect(doseBtn).toBeInTheDocument()

    // 点击剂量按钮，原地转换为输入框
    await user.click(doseBtn)
    const inlineDoseInput = screen.getByRole('spinbutton', { name: '编辑 黄芪 剂量' })
    expect(inlineDoseInput).toBeInTheDocument()
    expect(inlineDoseInput).toHaveValue(10)

    // 输入 20 并回车
    await user.clear(inlineDoseInput)
    await user.type(inlineDoseInput, '20{enter}')

    // 验证 setMedicationDrafts 接收到了修改后的每剂克数和总克数
    expect(setMedicationDrafts).toHaveBeenCalled()
    const updater = setMedicationDrafts.mock.calls[0][0]
    const updated = updater([mockHerbalDraft])
    expect(updated[0].request.doseValue).toBe(20)
    expect(updated[0].request.quantity).toBe(140) // 20g * 7剂

    // 验证特殊煎法添加按钮与切换
    const addMethodBtn = screen.getByRole('button', { name: '为 黄芪 添加特殊煎法' })
    await user.click(addMethodBtn)
    const firstOption = await screen.findByRole('button', { name: '先煎' })
    await user.click(firstOption)

    const methodUpdater = setMedicationDrafts.mock.calls[1][0]
    const methodUpdated = methodUpdater([mockHerbalDraft])
    expect(methodUpdated[0].request.medicationInstruction).toBe('水煎服；先煎')
  })

  it('allows modifying whole formula attributes outside composer and syncs batch drafts and summary bar', async () => {
    const user = userEvent.setup()
    const setMedicationDrafts = vi.fn()
    const mockHerb1: MedicationPlanDraft = {
      id: 'draft-herb-1',
      editorMode: 'herbal',
      categoryCode: 'HERBAL',
      medicationCode: 'HERB001',
      medicationName: '黄芪',
      unitPrice: 0.18,
      productName: '黄芪饮片',
      request: {
        medicationId: 'm-herb1',
        catalogItemId: 'srv-1',
        doseValue: 10,
        doseUnit: 'g',
        routeCode: 'ORAL',
        frequencyCode: 'BID',
        durationValue: 7,
        durationUnit: '剂',
        quantity: 70,
        quantityUnit: 'g',
        medicationInstruction: '水煎服；先煎',
        substitutionAllowed: true,
        selfProvided: false,
        priceType: 'SALE',
        pricingRequired: true,
        reason: '门诊草药处方',
      },
    }

    renderComponent({ medicationDrafts: [mockHerb1], setMedicationDrafts })

    // 验证初始为整方属性阅读态
    const readingBar = screen.getByRole('region', { name: '整方属性（点击或获得焦点可调整）' })
    expect(readingBar).toBeInTheDocument()
    expect(readingBar).toHaveTextContent('7 剂')
    expect(readingBar).toHaveTextContent('水煎服')
    expect(readingBar).toHaveTextContent('BID')

    // 点击整方阅读胶囊，自动进入编辑形态
    await user.click(readingBar)

    // 验证切换为整方属性设置工具栏且可操作
    const formulaBar = screen.getByRole('region', { name: '整方属性设置' })
    expect(formulaBar).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '完成' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /继续添加草药/ })).not.toBeInTheDocument()

    // 检查付数输入框初始为 7
    const countInput = screen.getByRole('spinbutton', { name: '整方剂数' })
    expect(countInput).toHaveValue(7)

    // 修改付数为 14
    await user.clear(countInput)
    await user.type(countInput, '14')

    expect(setMedicationDrafts).toHaveBeenCalled()
    const countUpdater = setMedicationDrafts.mock.calls[setMedicationDrafts.mock.calls.length - 1][0]
    const countUpdated = countUpdater([mockHerb1])
    expect(countUpdated[0].request.durationValue).toBe(14)
    expect(countUpdated[0].request.quantity).toBe(140) // 10g * 14剂

    // 修改煎服法为代煎，保留该药的原有先煎特殊煎法
    const methodSelect = screen.getByRole('combobox', { name: '整方煎服法' })
    await user.selectOptions(methodSelect, '代煎')
    const methodUpdater = setMedicationDrafts.mock.calls[setMedicationDrafts.mock.calls.length - 1][0]
    const methodUpdated = methodUpdater([mockHerb1])
    expect(methodUpdated[0].request.medicationInstruction).toBe('代煎；先煎')

    // 修改整方嘱托
    const instructionInput = screen.getByRole('textbox', { name: '整方嘱托' })
    await user.type(instructionInput, '早晚温服')
    const instUpdater = setMedicationDrafts.mock.calls[setMedicationDrafts.mock.calls.length - 1][0]
    const instUpdated = instUpdater([mockHerb1])
    expect(instUpdated[0].request.medicationInstruction).toContain('早晚温服')
  })

  it('verifies dose input step base min="0" step="0.5" on herbal matrix card', async () => {
    const user = userEvent.setup()
    const mockHerb: MedicationPlanDraft = {
      id: 'draft-herb-step',
      editorMode: 'herbal',
      categoryCode: 'HERBAL',
      medicationCode: 'HERB001',
      medicationName: '黄芪',
      unitPrice: 0.18,
      productName: '黄芪饮片',
      request: {
        medicationId: 'm-herb1',
        catalogItemId: 'srv-1',
        doseValue: 10,
        doseUnit: 'g',
        routeCode: 'ORAL',
        frequencyCode: 'BID',
        durationValue: 7,
        durationUnit: '剂',
        quantity: 70,
        quantityUnit: 'g',
        medicationInstruction: '水煎服',
        substitutionAllowed: true,
        selfProvided: false,
        priceType: 'SALE',
        pricingRequired: true,
        reason: '门诊草药处方',
      },
    }

    renderComponent({ medicationDrafts: [mockHerb] })

    const doseBtn = screen.getByRole('button', { name: '修改 黄芪 剂量 10g' })
    await user.click(doseBtn)

    const doseInput = screen.getByRole('spinbutton', { name: '编辑 黄芪 剂量' })
    expect(doseInput).toHaveAttribute('min', '0')
    expect(doseInput).toHaveAttribute('step', '0.5')
  })

  it('eliminates floating point precision issues and displays clean weights in summary bar', async () => {
    // 3 味药：10.1g, 10.0g, 10.6g，JS 浮点相加为 30.700000000000003
    const mockHerbs: MedicationPlanDraft[] = [
      {
        id: 'draft-1',
        editorMode: 'herbal',
        categoryCode: 'HERBAL',
        medicationCode: 'HERB001',
        medicationName: '黄芪',
        unitPrice: 0.18, currencyCode: 'CNY',
        productName: '黄芪饮片',
        request: {
          medicationId: 'm-1', catalogItemId: 'srv-1', doseValue: 10.1, doseUnit: 'g',
          routeCode: 'ORAL', frequencyCode: 'BID', durationValue: 7, durationUnit: '剂',
          quantity: 70.7, quantityUnit: 'g', medicationInstruction: '水煎服',
          substitutionAllowed: true, selfProvided: false, priceType: 'SALE', pricingRequired: true,
          reason: '门诊草药处方',
        },
      },
      {
        id: 'draft-2',
        editorMode: 'herbal',
        categoryCode: 'HERBAL',
        medicationCode: 'HERB002',
        medicationName: '党参',
        unitPrice: 0.20, currencyCode: 'CNY',
        productName: '党参饮片',
        request: {
          medicationId: 'm-2', catalogItemId: 'srv-2', doseValue: 10, doseUnit: 'g',
          routeCode: 'ORAL', frequencyCode: 'BID', durationValue: 7, durationUnit: '剂',
          quantity: 70, quantityUnit: 'g', medicationInstruction: '水煎服',
          substitutionAllowed: true, selfProvided: false, priceType: 'SALE', pricingRequired: true,
          reason: '门诊草药处方',
        },
      },
      {
        id: 'draft-3',
        editorMode: 'herbal',
        categoryCode: 'HERBAL',
        medicationCode: 'HERB003',
        medicationName: '甘草',
        unitPrice: 0.16, currencyCode: 'CNY',
        productName: '炙甘草饮片',
        request: {
          medicationId: 'm-3', catalogItemId: 'srv-3', doseValue: 10.6, doseUnit: 'g',
          routeCode: 'ORAL', frequencyCode: 'BID', durationValue: 7, durationUnit: '剂',
          quantity: 74.2, quantityUnit: 'g', medicationInstruction: '水煎服',
          substitutionAllowed: true, selfProvided: false, priceType: 'SALE', pricingRequired: true,
          reason: '门诊草药处方',
        },
      },
    ]

    renderComponent({ medicationDrafts: mockHerbs })

    // 验证处方底栏整行已彻底移除，无冗余堆叠
    expect(document.querySelector('.doctor-herbal-summary-bar')).not.toBeInTheDocument()

    // 验证单据栏小计金额精确计算且格式化为标准2位小数（¥38.60），无 38.598 等多余小数或浮点长尾
    const subtotal = document.querySelector('.doctor-group-subtotal')
    expect(subtotal).toBeInTheDocument()
    expect(subtotal).toHaveTextContent('¥38.60')
    expect(subtotal?.textContent).not.toContain('0000000000003')

    // 验证单据栏标题精简为“中药处方”，无冗余的“门诊”或“（待开立）”
    const groupTitle = document.querySelector('.doctor-group-title')
    expect(groupTitle).toHaveTextContent('中药处方')
    expect(groupTitle?.textContent).not.toContain('（待开立）')

    // 验证整方属性精简标签内联至单据栏中以高质感胶囊展示
    const groupHeaderMiddle = document.querySelector('.doctor-group-header-middle')
    expect(groupHeaderMiddle).toBeInTheDocument()
    expect(groupHeaderMiddle).toHaveTextContent('7 剂')
    expect(groupHeaderMiddle).toHaveTextContent('水煎服')
    expect(groupHeaderMiddle).toHaveTextContent('BID')
    expect(groupHeaderMiddle).toHaveTextContent('点击调整')
  })

  it('supports re-entering herbal continuous adding mode from matrix chip and header button, and finishing via banner button', async () => {
    const user = userEvent.setup()
    const setMedicationDrafts = vi.fn()
    const mockHerb: MedicationPlanDraft = {
      id: 'draft-herb-1',
      editorMode: 'herbal',
      categoryCode: 'HERBAL',
      medicationName: '黄芪',
      medicationCode: 'HERB001',
      unitPrice: 0.18,
      productName: '黄芪饮片',
      request: {
        medicationId: 'm-herb1',
        catalogItemId: 'srv-1',
        doseValue: 10,
        doseUnit: 'g',
        routeCode: 'ORAL',
        frequencyCode: 'BID',
        durationValue: 7,
        durationUnit: '剂',
        quantity: 70,
        quantityUnit: 'g',
        medicationInstruction: '水煎服',
        substitutionAllowed: true,
        selfProvided: false,
        priceType: 'SALE',
        pricingRequired: true,
        reason: '门诊草药处方',
      },
    }

    renderComponent({ medicationDrafts: [mockHerb], setMedicationDrafts })

    // 1. 草药矩阵末尾存在“+ 继续加药”卡片按钮
    const addChip = screen.getByRole('button', { name: '继续加药' })
    expect(addChip).toBeInTheDocument()

    // 2. 点击“+ 继续加药”，激活草药组方模式并挂载录入行
    await user.click(addChip)
    const herbalBanner = document.querySelector('.doctor-grouping-banner.is-herbal')
    expect(herbalBanner).toBeInTheDocument()
    expect(herbalBanner).toHaveTextContent('草药连续组方中')
    expect(herbalBanner).toHaveTextContent('已加入 1 味')
    expect(screen.getByRole('combobox', { name: '搜索中草药名称/拼音' })).toBeInTheDocument()

    // 组方过程中，单据栏中的整方属性栏常态保持编辑态（可随时查看和调整剂数、煎法、频次等），且无多余的“完成”按钮
    expect(screen.getByRole('region', { name: '整方属性设置' })).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: '整方剂数' })).toHaveValue(7)
    expect(screen.getByRole('combobox', { name: '整方煎服法' })).toHaveValue('水煎服')
    expect(screen.queryByRole('button', { name: '完成' })).not.toBeInTheDocument()

    // 3. 点击底栏【完成组方】按钮，退出草药连续录入形态并切回常规全部类型
    const finishBtn = screen.getByRole('button', { name: '完成组方' })
    await user.click(finishBtn)
    expect(document.querySelector('.doctor-grouping-banner.is-herbal')).not.toBeInTheDocument()
    expect(document.querySelector('.doctor-unified-order-toast')).toHaveTextContent('中药方剂组方已完成')
    expect(screen.getByRole('combobox', { name: '医嘱类型' })).toHaveTextContent('全部')

    // 4. 组方完成后整方属性栏自动恢复为阅读胶囊；点击后进入编辑形态，整方属性区不再冗余显示加药按钮，加药入口统一保留在明细区图标按钮
    const readingBar = screen.getByRole('region', { name: '整方属性（点击或获得焦点可调整）' })
    expect(readingBar).toBeInTheDocument()
    expect(readingBar).toHaveTextContent('7 剂')
    expect(readingBar).toHaveTextContent('水煎服')
    await user.click(readingBar)
    expect(screen.queryByRole('button', { name: '继续添加草药' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '完成' })).toBeInTheDocument()

    // 点击明细区图标加药按钮，重新唤起草药录入行
    const iconAddBtn = screen.getByRole('button', { name: '继续加药' })
    await user.click(iconAddBtn)
    expect(document.querySelector('.doctor-grouping-banner.is-herbal')).toHaveTextContent('草药连续组方中')
  })

  it('optimizes document header cleanliness by removing duplicate 待确认 badge and hides +煎法 by default', async () => {
    const mockHerb: MedicationPlanDraft = {
      id: 'draft-herb-clean',
      editorMode: 'herbal',
      categoryCode: 'HERBAL',
      medicationCode: 'HERB001',
      medicationName: '黄芪',
      unitPrice: 0.18,
      productName: '黄芪饮片',
      request: {
        medicationId: 'm-herb1',
        catalogItemId: 'srv-1',
        doseValue: 10,
        doseUnit: 'g',
        routeCode: 'ORAL',
        frequencyCode: 'BID',
        durationValue: 7,
        durationUnit: '剂',
        quantity: 70,
        quantityUnit: 'g',
        medicationInstruction: '水煎服',
        substitutionAllowed: true,
        selfProvided: false,
        priceType: 'SALE',
        pricingRequired: true,
        reason: '门诊草药处方',
      },
    }

    const mockService: ServicePlanDraft = {
      id: 'draft-service-lab',
      catalogItemId: 'srv-lab-1',
      serviceType: 'LABORATORY',
      itemCode: 'LAB001',
      itemName: 'C反应蛋白测定',
      quantity: 1,
      unitCode: '次',
      unitPrice: 35,
      currencyCode: 'CNY',
      clinicalDescription: '炎症评估',
    }

    renderComponent({
      medicationDrafts: [mockHerb],
      serviceDrafts: [mockService],
    })

    // 1. 单据栏分组 Header 均不显示多余的“待确认”徽标，避免与行内状态列重复
    const herbalHeader = screen.getByLabelText('中药处方分组')
    expect(within(herbalHeader).getByText('待确认').closest('.doctor-group-subtotal')).toBeInTheDocument()
    const labHeader = screen.getByLabelText('检验申请分组')
    expect(within(labHeader).queryByText('待确认')).not.toBeInTheDocument()

    // 2. 明细行状态列保留规范的“待确认”状态
    const serviceRow = screen.getByRole('row', { name: '编辑待确认医嘱 C反应蛋白测定' })
    expect(within(serviceRow).getByText('待确认')).toBeInTheDocument()

    // 3. 未配置特殊煎法的中药卡片，其煎法外层包裹容器标记为 is-empty，常态下隐藏
    const herbCard = document.querySelector('#order-draft-herb-clean')
    expect(herbCard).toBeInTheDocument()
    const methodWrap = herbCard?.querySelector('.doctor-herb-method-wrap')
    expect(methodWrap).toHaveClass('is-empty')

    // 4. 明细区加药按钮为紧凑 icon-only 按钮，无中文占用
    const addChip = screen.getByRole('button', { name: '继续加药' })
    expect(addChip).toHaveClass('is-icon-only')
    expect(addChip).not.toHaveTextContent('继续加药')
  })
  function dispensingMedication() {
    return {
      id: 'facts-med', code: 'FACTS-MED', name: '处方事实测试药品', preparationUnit: '片',
      defaultDose: 1, defaultDoseUnit: '片', defaultRoute: 'ORAL', defaultFrequency: 'QD',
      sdMedicationType: 'WESTERN', products: [{
        id: 'facts-product', name: '处方事实产品', unitCode: '片', sdStatus: 'ACTIVE',
        validFrom: '2020-01-01', orderable: true, chargeable: true,
        organizationAdoption: { organizationId: 'org-1', validFrom: '2020-01-01', sdStatus: 'ACTIVE',
          orderable: true, chargeable: true, dispensable: true },
        packages: [{ id: 'facts-package', unitCode: 'BOX', unitName: '盒', quantityFactor: 10,
          sdStatus: 'ACTIVE', validFrom: '2020-01-01' }],
        prices: [{ id: 'facts-price', organizationId: 'org-1', packageId: 'facts-package', price: 2,
          currencyCode: 'CNY', sdStatus: 'ACTIVE', sdPriceType: 'SALE', validFrom: '2020-01-01' }],
      }],
    }
  }
  async function selectFactsMedication(user: ReturnType<typeof userEvent.setup>) {
    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '处方事实')
    await user.click(await screen.findByRole('option', { name: /处方事实测试药品/ }))
  }
  it.each(['price', 'currency', 'factor'])('prevents %s defects from entering pending medication drafts', async field => {
    const medication = dispensingMedication(), product = medication.products[0]
    if (field === 'price') Object.assign(product.prices[0], { price: null })
    if (field === 'currency') Object.assign(product.prices[0], { currencyCode: undefined })
    if (field === 'factor') product.packages[0].quantityFactor = 0
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([medication] as never)
    const user = userEvent.setup(), setMedicationDrafts = vi.fn()
    renderComponent({ setMedicationDrafts })
    await selectFactsMedication(user)
    await user.type(screen.getByLabelText('总量'), '2')
    await user.click(screen.getByRole('button', { name: '加入医嘱' }))
    expect(screen.getByText('所选发药产品、包装或有效价格尚未确认，请核实目录后重新选择')).toBeInTheDocument()
    expect(setMedicationDrafts).not.toHaveBeenCalled()
  })
  it('clears a stale automatic quantity when duration is erased and preserves explicit manual totals', async () => {
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([dispensingMedication()] as never)
    const user = userEvent.setup(), setMedicationDrafts = vi.fn()
    renderComponent({ setMedicationDrafts })
    await selectFactsMedication(user)
    expect(screen.getByLabelText('总量')).toHaveValue(1)
    await user.clear(screen.getByLabelText('疗程'))
    expect(screen.getByLabelText('总量')).toHaveValue(null)
    expect(screen.getByText('剂量、疗程或包装信息不足，无法自动推算总量，请核对并手动填写数量。')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '加入医嘱' }))
    expect(setMedicationDrafts).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('总量'), '2')
    await user.type(screen.getByLabelText('疗程'), '3')
    expect(screen.getByLabelText('总量')).toHaveValue(2)
    await user.click(screen.getByRole('button', { name: '加入医嘱' }))
    expect(setMedicationDrafts.mock.calls[0][0]([])[0]).toMatchObject({ quantityManuallySet: true, request: { quantity: 2 } })
  })
  it('does not silently switch product after the selected option becomes unusable', async () => {
    const medication = dispensingMedication(), original = medication.products[0]
    medication.products.push({ ...original, id: 'alternative-product', name: '另一个产品' })
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([medication] as never)
    const user = userEvent.setup(), setMedicationDrafts = vi.fn()
    renderComponent({ setMedicationDrafts })
    await selectFactsMedication(user)
    original.sdStatus = 'INACTIVE'
    await user.clear(screen.getByLabelText('单次剂量'))
    await user.type(screen.getByLabelText('单次剂量'), '2')
    await user.type(screen.getByLabelText('总量'), '2')
    await user.click(screen.getByRole('button', { name: '加入医嘱' }))
    expect(screen.getByText('所选发药产品、包装或有效价格尚未确认，请核实目录后重新选择')).toBeInTheDocument()
    expect(setMedicationDrafts).not.toHaveBeenCalled()
  })

  it('does not present a partial draft subtotal when one price is unknown', () => {
    renderComponent({ serviceDrafts: [
      { ...mockServiceDraft, id: 's1', unitPrice: 10, currencyCode: 'CNY' },
      { ...mockServiceDraft, id: 's2', unitPrice: undefined, currencyCode: 'CNY' },
    ] })
    const header = screen.getByLabelText('检验申请分组')
    expect(header).toHaveTextContent('小计 待确认')
    expect(header).not.toHaveTextContent('¥10')
  })
  it('shows zero-priced draft lines and separates currencies in the header', () => {
    renderComponent({ serviceDrafts: [
      { ...mockServiceDraft, id: 's1', unitPrice: 0, currencyCode: 'CNY' },
      { ...mockServiceDraft, id: 's2', quantity: 2, unitPrice: 3, currencyCode: 'USD' },
    ] })
    expect(screen.getByLabelText('检验申请分组')).toHaveTextContent('¥0.00；USD 6.00')
  })
  it.each([undefined, 3.5])('uses saved service amount snapshots without inventing a value: %s', totalAmount => {
    renderComponent({ services: [{ id: 'saved-price', serviceType: 'LABORATORY', itemName: '保存项目',
      status: 'ACTIVE', quantity: 10, unitPrice: 10, totalAmount, currencyCode: 'USD', unitCode: '次' }] })
    const header = document.querySelector('.doctor-group-subtotal')
    expect(header).toHaveTextContent(totalAmount === undefined ? '小计 待确认' : 'USD 3.50')
    expect(header).not.toHaveTextContent('100.00')
  })
  it('adds active saved prescription snapshots and excludes cancelled lines', () => {
    const row = { authoredAt: '2026-10-01T00:00:00Z', prescriptionId: 'rx-facts', medicationType: 'WESTERN', unitPrice: 10, quantity: 10, currencyCode: 'USD' }
    renderComponent({ medications: [
      { ...row, id: 'mr1', itemName: '已开立药品甲', status: 'ACTIVE', totalAmount: 3 },
      { ...row, id: 'mr2', itemName: '已开立药品乙', status: 'ACTIVE', totalAmount: 2 },
      { ...row, id: 'mr3', itemName: '已撤销药品丙', status: 'CANCELLED', totalAmount: 10 },
    ] })
    expect(screen.getByLabelText('西药处方分组')).toHaveTextContent('USD 5.00')
  })
  it.each(['valid', 'expired', 'missing-currency'])('uses the verified service price in the composer and draft: %s', condition => {
    // Interaction is async; return its promise so the test waits for the complete selection.
    return (async () => {
      const service = { id: 'price-service', code: 'PRICE', name: '价格核验项目', sdServiceType: 'LABORATORY',
        unitCode: '次', sdUsageType: 'OUTPATIENT', sdStatus: 'ACTIVE', orderable: true, chargeable: true, validFrom: '2020-01-01',
        organizationAdoption: { organizationId: 'org-1', sdStatus: 'ACTIVE', orderable: true, chargeable: true, validFrom: '2020-01-01' },
        prices: [
          { id: 'purchase', sdPriceType: 'PURCHASE', price: 1, currencyCode: 'CNY', sdStatus: 'ACTIVE' },
          { id: 'sale', sdPriceType: 'SALE', organizationId: 'org-1', price: 8, currencyCode: condition === 'missing-currency' ? undefined : 'USD',
            sdStatus: 'ACTIVE', validFrom: '2020-01-01', validTo: condition === 'expired' ? '2020-01-01' : undefined },
        ] }
      vi.mocked(mockApi.masterData.services).mockResolvedValue([service] as never)
      const user = userEvent.setup(), setServiceDrafts = vi.fn()
      renderComponent({ setServiceDrafts })
      await ensureComposerOpen(user)
      await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
      await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '价格核验')
      await user.click(await screen.findByRole('option', { name: /价格核验项目/ }))
      await user.click(screen.getByRole('button', { name: '加入医嘱' }))
      if (condition === 'valid') {
        expect(setServiceDrafts.mock.calls[0][0]([])[0]).toMatchObject({ unitPrice: 8, currencyCode: 'USD' })
      } else {
        expect(setServiceDrafts).not.toHaveBeenCalled()
        expect(screen.getByText('价格待确认')).toBeInTheDocument()
        expect(screen.getByText(condition === 'expired'
          ? '当前机构及业务日期未配置有效销售价格，请维护价格后重新选择'
          : '诊疗项目或销售价格信息待确认，请核实目录后重新选择')).toBeInTheDocument()
      }
    })()
  })

  it('retains a failed group import for retry without adding a partial draft or showing success', async () => {
    const user = userEvent.setup(), setServiceDrafts = vi.fn()
    const group = { id: 'retry-group', revision: 0, code: 'RETRY', name: '重试组套', groupType: 'ORDER_SET', status: 'ACTIVE',
      organizationId: null, executionDepartmentId: null, usageType: 'OUTPATIENT', validFrom: '2020-01-01', validTo: null,
      members: [{ id: 'retry-member', catalogItemId: 'retry-service', itemCode: 'RETRY-SRV', itemName: '重试项目',
        serviceType: 'LABORATORY', quantity: 1, unitCode: '次', sortOrder: 0, requiredMember: true }] }
    configureOrderSetApi(group)
    vi.mocked(mockApi.masterData.searchServices).mockRejectedValueOnce(new Error('项目目录请求失败'))
    renderComponent({ setServiceDrafts })
    await ensureComposerOpen(user)
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    await user.click(screen.getByRole('tab', { name: /前缀模式/ }))
    await user.type(screen.getByPlaceholderText('输入通用名、编码或别名'), '/重试')
    await user.click(await screen.findByRole('option', { name: /重试组套/ }))
    expect(await screen.findByText('组套未导入：项目目录请求失败')).toBeInTheDocument()
    expect(setServiceDrafts).not.toHaveBeenCalled()
    expect(screen.queryByText(/已成功调入组套/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重试导入组套' }))
    await waitFor(() => expect(setServiceDrafts).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('button', { name: '重试导入组套' })).not.toBeInTheDocument()
  })
  it('displays the verified execution department on imported service drafts and their editor', async () => {
    const user = userEvent.setup()
    vi.mocked(mockApi.organization.departments).mockResolvedValue([
      { id: 'actual-dept', organizationId: 'org-1', name: '医技中心二部', sdOrgStatus: 'ACTIVE', validFrom: '2020-01-01', validTo: null },
    ] as never)
    renderComponent({ serviceDrafts: [{ ...mockServiceDraft, performerDepartmentId: 'actual-dept', performerDepartmentName: '医技中心二部' }] })
    const row = screen.getByRole('row', { name: `编辑待确认医嘱 ${mockServiceDraft.itemName}` })
    expect(within(row).getByText('医技中心二部')).toBeInTheDocument()
    await user.click(row)
    await waitFor(() => expect(screen.getByRole('combobox', { name: '编辑执行科室' })).toHaveTextContent('医技中心二部'))
  })

  it('displays medication insert button and opens MedicalInsertViewerModal upon click', async () => {
    const user = userEvent.setup()
    renderComponent({
      medications: [
        {
          id: 'med-saved-1',
          prescriptionId: 'rx-1',
          medicationCode: 'MED001',
          medicationName: '阿莫西林克拉维酸钾片',
          status: 'ACTIVE',
          doseValue: 0.228,
          doseUnit: 'g',
          quantity: 1,
          quantityUnit: '盒',
        } as any,
      ],
      medicationDrafts: [
        {
          ...mockMedicationDraft,
          medicationName: '布洛芬缓释胶囊',
          productName: '布洛芬缓释胶囊',
        },
      ],
    })

    const insertButtons = screen.getAllByRole('button', { name: /说明书/ })
    expect(insertButtons.length).toBeGreaterThanOrEqual(2)

    await user.click(insertButtons[0])

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText(/药品说明书 · 阿莫西林克拉维酸钾片/)).toBeInTheDocument()
  })

  it('orders left-matched services and medications first in doctor workstation smart, prefix, and specific entry modes', async () => {
    const user = userEvent.setup()
    localStorage.clear()
    vi.mocked(mockApi.masterData.itemGroups).mockResolvedValue([] as never)
    vi.mocked(mockApi.outpatientPlanTemplates.list).mockResolvedValue([] as never)
    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([
      {
        id: 'med-nacl',
        code: 'MED-250',
        name: '复方氯化钠注射液',
        aliasName: '盐水yl',
        preparationSpec: '250ml',
        sdMedicationType: 'WESTERN',
        sdDoseFormText: '注射剂',
        products: [],
      },
    ] as never)
    vi.mocked(mockApi.masterData.services).mockResolvedValue([
      {
        id: 'srv-mid',
        code: 'TRT-MID',
        name: '胸腔引流管拔除',
        sdServiceType: 'TREATMENT',
        sdServiceTypeText: '治疗',
        unitCode: '次',
        orderable: true,
        chargeable: true,
        sdStatus: 'ACTIVE',
        sdUsageType: 'OUTPATIENT',
        validFrom: '2020-01-01',
        prices: [],
      },
      {
        id: 'srv-left',
        code: 'TRT-LEFT',
        name: '引流管冲洗',
        sdServiceType: 'TREATMENT',
        sdServiceTypeText: '治疗',
        unitCode: '次',
        orderable: true,
        chargeable: true,
        sdStatus: 'ACTIVE',
        sdUsageType: 'OUTPATIENT',
        validFrom: '2020-01-01',
        prices: [],
      },
    ] as never)

    renderComponent()
    await ensureComposerOpen(user)

    // 1. 智能模式（ALL）下，左匹配的「引流管冲洗」排在「复方氯化钠注射液 (250ml)」及中间命中的「胸腔引流管拔除」之前
    await user.click(screen.getByRole('combobox', { name: '搜索药品/项目名称或拼音' }))
    const searchInput = screen.getByPlaceholderText('输入通用名、编码或别名')
    await user.type(searchInput, 'yl')
    const smartOptions = await screen.findAllByRole('option')
    expect(smartOptions.map((el) => el.querySelector('strong')?.textContent)).toEqual([
      '引流管冲洗',
      '复方氯化钠注射液 (250ml) · 注射剂',
      '胸腔引流管拔除',
    ])

    // 2. 前缀模式下输入 .yl 同样左匹配优先
    await user.click(screen.getByRole('tab', { name: /前缀模式/ }))
    await user.clear(searchInput)
    await user.type(searchInput, '.yl')
    const prefixOptions = await screen.findAllByRole('option')
    expect(prefixOptions.map((el) => el.querySelector('strong')?.textContent)).toEqual([
      '引流管冲洗',
      '胸腔引流管拔除',
    ])

    // 3. 切换为具体医嘱类型「治疗」后检索，同样左匹配优先
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('combobox', { name: '医嘱类型' }))
    await user.click(screen.getByRole('option', { name: '治疗' }))
    await user.click(screen.getByRole('combobox', { name: '搜索治疗项目名称/拼音' }))
    const trtInput = screen.getByPlaceholderText('输入项目名称、编码或项目类型')
    await user.type(trtInput, 'yinliu')
    const trtOptions = await screen.findAllByRole('option')
    expect(trtOptions.map((el) => el.querySelector('strong')?.textContent)).toEqual([
      '引流管冲洗',
      '胸腔引流管拔除',
    ])
  })

});
