import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { PharmacyInboxItem } from '../../shared/api/pharmacyApi'
import type { RhnApi } from '../../shared/rhnApi'
import { PharmacyWorkspace } from './PharmacyWorkspace'

const clinicalContext = {
  organization: { id: 'org-1', name: '三江镇中心卫生院' },
  department: { id: 'dept-1', name: '全科医疗科' },
} as ClinicalContext

const pharmacySystemEnums: Record<string, { code: string; name: string; description: string; items: { code: string; name: string; description: string; sortOrder: number }[] }> = {
  SUP_PHARMACIST_REVIEW_RESULT: { code: 'SUP_PHARMACIST_REVIEW_RESULT', name: '审方结论', description: '', items: [
    { code: 'PASS', name: '通过', description: '', sortOrder: 10 }, { code: 'REJECT', name: '驳回', description: '', sortOrder: 20 },
    { code: 'INTERVENE', name: '干预', description: '', sortOrder: 30 }, { code: 'OVERRIDE', name: '强制通过', description: '', sortOrder: 40 }] },
}

describe('PharmacyWorkspace (Dispensing Mode)', () => {
  it('renders redesigned outpatient dispensing workbench matching screenshot', async () => {
    const mockInboxItems: PharmacyInboxItem[] = [
      {
        request: {
          id: 'req-1',
          revision: 1,
          residentId: 'res-1',
          encounterId: 'enc-1',
          requestNo: 'REQ001',
          status: 'ACTIVE',
          prescriptionId: 'rx-1',
          catalogItemId: 'cat-1',
          medicationId: 'med-1',
          itemCode: 'ITEM001',
          itemName: '护肝片 200片/盒',
          medicationCode: 'MED001',
          medicationName: '护肝片',
          medicationType: 'CHINESE_PATENT',
          skinTestRequired: false,
          antimicrobial: false,
          doseValue: 1,
          doseUnit: 'G',
          routeCode: '口服',
          frequencyName: 'TID',
          quantity: 1,
          quantityUnit: 'BOX',
          baseQuantity: 200,
          baseUnit: 'TAB',
          packageFactor: 200,
          packageUnitName: '盒',
          packageSpec: '200片/盒',
          substitutionAllowed: true,
          selfProvided: false,
          unitPrice: 21.5,
          totalAmount: 21.5,
          durationValue: 1,
          durationUnit: 'DAY',
          itemAttributeSnapshot: {},
          itemAttributeHash: 'hash-1',
          medicationSnapshot: {
            residentName: '晓康',
            gender: '1',
            birthDate: '1945-05-11',
            nationalId: '230208194505119377',
            phone: '13367581545',
            manufacturerName: '云南制药有限公司',
            organizationName: '三江镇中心卫生院', departmentName: '全科医疗科', doctorName: '范贺欣',
          },
          standardMappings: [],
          authoredAt: '2026-08-30T13:32:00.000Z',
        },
        taskId: 'task-1',
        taskNo: 'TASK001',
        taskStatus: 'READY_TO_DISPENSE',
        stockItemId: 'stock-1',
        clinicalContext: {
          encounterId: 'enc-1',
          encounterNo: 'ENC20260828001',
          clinicianId: '范贺欣',
          chiefComplaint: '定期复查肝功能，常规配药。',
          diagnoses: [{ code: 'B18.2', display: '慢性病毒性肝炎', type: 'PRIMARY' }],
        },
      },
    ]

    const api = {
      dictionaries: { systemEnum: vi.fn(async (code: string) => pharmacySystemEnums[code]) },
      pharmacy: {
        sites: vi.fn().mockResolvedValue([
          { id: 'site-1', name: '门诊药房', code: 'W-01', active: true, siteType: 'PHARMACY', departmentId: 'dept-1' },
        ]),
        inbox: vi.fn().mockResolvedValue(mockInboxItems),
        stockItems: vi.fn().mockResolvedValue([
          { id: 'stock-1', productName: '护肝片', productCode: 'P001', packageSpec: '200片/盒', packageUnitName: '盒', status: 'ACTIVE', catalogItemId: 'cat-1', medicationId: 'med-1', traceRequired: true },
        ]),
        task: vi.fn().mockResolvedValue({
          id: 'task-1', taskNo: 'TASK001', status: 'READY_TO_DISPENSE', stockSiteId: 'site-1',
          lines: [{ id: 'line-1', requestId: 'req-1', stockItemId: 'stock-1', plannedQuantity: 1, dispensedQuantity: 0, returnedQuantity: 0, dispenseUnitCode: 'BOX', status: 'READY', productCode: 'P001', productName: '护肝片', traceRequired: true }],
          reviews: [],
        }),
        balances: vi.fn().mockResolvedValue([]),
        reservations: vi.fn().mockResolvedValue({ allocations: [] }),
        trace: vi.fn().mockResolvedValue({ events: [] }),
        scanTraceCode: vi.fn().mockResolvedValue({
          id: 'trace-1', revision: 0, stockSiteId: 'site-1', stockBinId: 'bin-1', stockItemId: 'stock-1',
          stockLotId: 'lot-1', traceCode: '8690020000000001002', productCode: 'P001', productName: '护肝片', lotNo: 'LOT-1',
          packageQuantity: 1, baseQuantity: 200, remainingBaseQuantity: 200, status: 'AVAILABLE', updatedAt: '2026-08-30T13:00:00Z',
        }),
        scanTraceCodes: vi.fn().mockImplementation((_siteId: string, traceCodes: string[]) => Promise.resolve({
          codes: traceCodes.map((traceCode, index) => ({
            id: `trace-${traceCode.slice(-1)}-${index}`, revision: 0, stockSiteId: 'site-1', stockBinId: 'bin-1', stockItemId: 'stock-1',
            stockLotId: 'lot-1', traceCode, productCode: 'P001', productName: '护肝片', lotNo: 'LOT-1',
            packageQuantity: 1, baseQuantity: 200, remainingBaseQuantity: 200, status: 'AVAILABLE', updatedAt: '2026-08-30T13:00:00Z',
          })),
          notFoundCodes: [],
        })),
        dispense: vi.fn().mockResolvedValue({ taskId: 'task-1' }),
      },
      organization: {
        practitioners: vi.fn().mockResolvedValue([
          { id: '101', fullName: '非药房医生', code: 'P001', sdPersonnelStatus: 'ACTIVE' },
          { id: '201', fullName: '王药师', code: 'P002', sdPersonnelStatus: 'ACTIVE' },
        ]),
        assignments: vi.fn().mockResolvedValue([
          { id: '301', practitionerId: '201', organizationId: 'org-1', departmentId: 'dept-1',
            positionName: '主管药师', departmentName: '全科医疗科', sdPositionType: 'PHARMACY',
            primaryAssignment: true, sdPersonnelStatus: 'ACTIVE' },
        ]),
        practitioner: vi.fn().mockImplementation((id: string) => Promise.resolve({
          practitioner: { id, fullName: id === '201' ? '王药师' : '非药房医生', code: 'P001', sdPersonnelStatus: 'ACTIVE' },
          assignments: id === '201'
            ? [{ id: '301', practitionerId: '201', organizationId: 'org-1', departmentId: 'dept-1',
              positionName: '主管药师', departmentName: '全科医疗科', sdPositionType: 'PHARMACY',
              primaryAssignment: true, sdPersonnelStatus: 'ACTIVE' }]
            : [{ id: '302', practitionerId: '101', organizationId: 'org-1', departmentId: 'dept-other',
              positionName: '医师', departmentName: '其他科室', sdPositionType: 'CLINICAL',
              primaryAssignment: true, sdPersonnelStatus: 'ACTIVE' }],
        })),
      },
      residents: {
        page: vi.fn().mockResolvedValue({
          items: [{ id: 'res-1', fullName: '晓康', gender: '1', birthDate: '1945-05-11', phone: '13367581545', maskedNationalId: '230208194505119377' }],
          total: 1,
        }),
        get: vi.fn().mockResolvedValue({
          id: 'res-1', fullName: '晓康', gender: '1', birthDate: '1945-05-11', phone: '13367581545',
          maskedNationalId: '230208194505119377', nationalId: '230208194505119377',
        }),
        profile: vi.fn().mockResolvedValue({
          resident: { id: 'res-1', fullName: '晓康', gender: '1', birthDate: '1945-05-11', phone: '13367581545', maskedNationalId: '230208194505119377' },
          demographicProfile: { ethnicityCodeText: '汉族' },
          addresses: [{ addressText: '浙江省杭州市滨江区浦沿街道浦沿社区浦沿苑', primary: true }],
          coverages: [{ sdCoverageType: 'SELF_PAY', sdCoverageTypeText: '自费' }],
          relatedPersons: [],
          employments: [],
        }),
        allergies: vi.fn().mockResolvedValue([]),
      },
      printing: {
        prescription: vi.fn().mockResolvedValue({
          jobId: 'rx-job-1',
          downloadUrl: '/api/platform/printing/jobs/rx-job-1/pdf',
        }),
        printPdf: vi.fn().mockResolvedValue(undefined),
      },
    } as unknown as RhnApi

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PharmacyWorkspace api={api} clinicalContext={clinicalContext} mode="dispensing" />
        </MemoryRouter>
      </QueryClientProvider>
    )

    // 1. Verify Top Action Bar buttons & window selector
    expect(await screen.findByRole('button', { name: '发药(F4)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '叫号屏' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '配药' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '更多设置' })).toBeInTheDocument()
    expect(screen.getByPlaceholderText('批量扫码，或输入处方/患者/就诊号')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '发药窗口' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '查询' })).toBeInTheDocument()

    // 2. Verify Left Patient Queue & standard Expiry select
    expect(screen.getByText('待发药患者')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '效期天数' })).toBeInTheDocument()
    expect((await screen.findAllByText('晓康')).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: '叫号' })).toBeInTheDocument()

    // Typing only edits the draft. Enter/click applies an intent-aware query; empty submission restores the queue.
    const scanInput = screen.getByRole('textbox', { name: '追溯码或处方患者检索' })
    await userEvent.type(scanInput, '不存在')
    expect(screen.queryByText('未找到匹配的待发药患者')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '查询' }))
    expect(await screen.findByText('未找到匹配的待发药患者')).toBeInTheDocument()
    expect(api.pharmacy.scanTraceCode).not.toHaveBeenCalled()
    expect(api.pharmacy.scanTraceCodes).not.toHaveBeenCalled()
    await userEvent.clear(scanInput)
    await userEvent.click(screen.getByRole('button', { name: '查询' }))
    await waitFor(() => expect(screen.queryByText('未找到匹配的待发药患者')).not.toBeInTheDocument())
    await userEvent.type(scanInput, '晓康{Enter}')
    expect(await screen.findByText(/已按患者姓名查询，匹配 1 位待发药患者/)).toBeInTheDocument()
    expect(api.pharmacy.scanTraceCode).not.toHaveBeenCalled()
    expect(api.pharmacy.scanTraceCodes).not.toHaveBeenCalled()
    await userEvent.clear(scanInput)
    await userEvent.click(screen.getByRole('button', { name: '查询' }))

    // 3. Verify Patient Banner
    expect(screen.getByText('汉族')).toBeInTheDocument()
    expect(screen.getByText('自费')).toBeInTheDocument()
    expect(screen.getByText(/230208194505119377/)).toBeInTheDocument()
    expect(screen.getByText(/13367581545/)).toBeInTheDocument()
    expect(screen.getByText(/浙江省杭州市滨江区浦沿街道浦沿社区浦沿苑/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /过敏史/ })).toBeInTheDocument()

    // 4. Verify Prescription Card & Table with merged columns and dosage calculation
    expect(screen.getByText('处方一')).toBeInTheDocument()
    expect(screen.getByText('三江镇中心卫生院 / 全科医疗科 / 范贺欣')).toBeInTheDocument()
    expect(screen.getByText(/开单时间:/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '病史摘要' })).toBeInTheDocument()
    expect(screen.getByText('药品名称/规格')).toBeInTheDocument()
    expect(screen.getAllByRole('columnheader', { name: '药品名称/规格' })).toHaveLength(1)
    expect(screen.getByText('护肝片')).toBeInTheDocument()
    expect(screen.getByText('200片/盒')).toBeInTheDocument()
    expect(screen.getByText('云南制药有限公司')).toBeInTheDocument()
    expect(screen.getByText('每次剂量')).toBeInTheDocument()
    // Historical request has no structured frequency snapshot: show the prescribed dose only.
    expect(screen.getByText(/^1 g$/)).toBeInTheDocument()
    expect(screen.queryByText(/66\.67片/)).not.toBeInTheDocument()
    expect(screen.getByText('TID')).toBeInTheDocument()
    expect(screen.getByText('口服')).toBeInTheDocument()

    // 5. Verify Trace code scan status: red/insufficient before scan, green/success after scan
    const scanStatusBadge = await screen.findByTitle('追溯码尚未扫码')
    expect(scanStatusBadge).toHaveClass('pharmacy-scan-status--danger')
    expect(scanStatusBadge).toHaveTextContent('0 / 1 盒')
    fireEvent.change(scanInput, { target: { value: '8690020000000001002' } })
    fireEvent.keyDown(scanInput, { key: 'Enter' })
    fireEvent.change(scanInput, { target: { value: '8690020000000001003' } })
    fireEvent.keyDown(scanInput, { key: 'Enter' })
    await waitFor(() => expect(api.pharmacy.scanTraceCodes).toHaveBeenCalledTimes(1))
    expect(api.pharmacy.scanTraceCodes).toHaveBeenCalledWith('site-1', [
      '8690020000000001002', '8690020000000001003',
    ])
    const completedBadge = screen.getByTitle('追溯码数量已核对完成')
    expect(completedBadge).toHaveClass('pharmacy-scan-status--success')
    expect(completedBadge).toHaveTextContent('1 盒')
    expect(await screen.findByText(/成功 1 个，重复 0 个，失败 1 个，按前 7 位合并为 1 组请求/)).toBeInTheDocument()

    await userEvent.type(scanInput, '8690020000000001002{Enter}')
    expect(await screen.findByText(/成功 0 个，重复 1 个，失败 0 个/)).toBeInTheDocument()
    expect(completedBadge).toHaveTextContent('1 盒')

    await userEvent.click(screen.getByRole('button', { name: '清空' }))
    expect(screen.getByTitle('追溯码尚未扫码')).toHaveTextContent('0 / 1 盒')
    await userEvent.click(screen.getByRole('button', { name: '发药(F4)' }))
    expect(await screen.findByText(/请先扫齐“护肝片”的追溯码/)).toBeInTheDocument()
    expect(api.pharmacy.dispense).not.toHaveBeenCalled()
    await userEvent.type(scanInput, '8690020000000001002{Enter}')
    expect(await screen.findByTitle('追溯码数量已核对完成')).toHaveTextContent('1 盒')
    await waitFor(() => expect(screen.queryByText(/请先扫齐“护肝片”的追溯码/)).not.toBeInTheDocument())
    expect(screen.queryByText(/批量扫入完成：成功 1 个/)).not.toBeInTheDocument()

    // 6. Verify Bottom Summary Amounts
    expect(screen.getByText('已选处方总金额:')).toBeInTheDocument()
    expect(screen.getAllByText(/21\.50/).length).toBeGreaterThan(0)

    // 7. Test History Summary Dialog
    await userEvent.click(screen.getByRole('button', { name: '病史摘要' }))
    expect(await screen.findByText('门诊就诊号')).toBeInTheDocument()
    expect(screen.getByText('ENC20260828001')).toBeInTheDocument()
    expect(screen.getByText('定期复查肝功能，常规配药。')).toBeInTheDocument()
    expect(screen.getByText(/慢性病毒性肝炎/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '关闭弹窗' }))

    // Test "配药" button when task is already READY_TO_DISPENSE: does not call dispense, alerts info
    await userEvent.click(screen.getByRole('button', { name: '配药' }))
    expect(await screen.findByText('所选处方均已完成配药，无需重复配药')).toBeInTheDocument()
    expect(api.pharmacy.dispense).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: '关闭提示' }))

    // Test controlled printing menu ("打印处方笺" & "打印发药单")
    const windowPrintSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    await userEvent.click(screen.getByRole('button', { name: '打印' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '打印处方笺' }))
    await waitFor(() => {
      expect(api.printing.prescription).toHaveBeenCalledWith('enc-1', 'rx-1', 'PATIENT_COPY', 1)
      expect(api.printing.printPdf).toHaveBeenCalledWith('/api/platform/printing/jobs/rx-job-1/pdf')
    })
    expect(await screen.findByText('已生成 1 份处方笺受控打印 PDF。')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '关闭提示' }))

    await userEvent.click(screen.getByRole('button', { name: '打印' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '打印发药单' }))
    await waitFor(() => {
      expect(api.printing.prescription).toHaveBeenCalledWith('enc-1', 'rx-1', 'CLINICAL_USE', 1)
    })
    expect(await screen.findByText('已生成 1 份发药单受控打印 PDF。')).toBeInTheDocument()
    expect(windowPrintSpy).not.toHaveBeenCalled()
    windowPrintSpy.mockRestore()
    await userEvent.click(screen.getByRole('button', { name: '关闭提示' }))

    // 8. Test F4 Dispense Button
    await userEvent.click(screen.getByRole('button', { name: '发药(F4)' }))
    await waitFor(() => {
      expect(api.pharmacy.dispense).toHaveBeenCalled()
    })
    expect(api.pharmacy.dispense).toHaveBeenCalledWith('task-1', expect.objectContaining({
      dispenserPractitionerId: '201',
      dispenserAssignmentId: '301',
      traceCodeIds: ['trace-2-0'],
    }))
    expect(await screen.findByText(/已成功完成发药：晓康/)).toBeInTheDocument()

    // 9. Backend business failures must replace the success notice with the real result.
    vi.mocked(api.pharmacy.dispense).mockRejectedValueOnce({
      code: 'INVENTORY_PREVIOUS_PERIOD_NOT_CLOSED',
      message: '上一库存期间尚未月结，不能开启下一期间',
      correlationId: 'correlation-1',
    })
    await userEvent.type(scanInput, '8690020000000001002{Enter}')
    expect(await screen.findByTitle('追溯码数量已核对完成')).toHaveTextContent('1 盒')
    await userEvent.click(screen.getByRole('button', { name: '发药(F4)' }))
    const failedNotice = await screen.findByRole('alert')
    expect(failedNotice).toHaveTextContent('发药失败：上一库存期间尚未月结，不能开启下一期间')
    expect(screen.queryByText(/已成功完成发药：晓康/)).not.toBeInTheDocument()
    expect(failedNotice).toHaveClass('ui-toast')

    await userEvent.click(screen.getByRole('button', { name: '关闭提示' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    vi.mocked(api.pharmacy.dispense).mockClear()
    vi.mocked(api.pharmacy.inbox).mockResolvedValue([{ ...mockInboxItems[0],
      request: { ...mockInboxItems[0].request, quantity: 0 },
    }])
    await act(async () => { await queryClient.invalidateQueries({ queryKey: ['pharmacy-inbox'] }) })
    await userEvent.click(screen.getByRole('button', { name: '发药(F4)' }))
    expect(await screen.findByText(/缺少有效的发药数量/)).toBeInTheDocument()
    expect(api.pharmacy.dispense).not.toHaveBeenCalled()
  }, 15000)

  it('uses the matched stock-item trace policy before intake and displays countable dose units', async () => {
    const mockInboxItems: PharmacyInboxItem[] = [
      {
        request: {
          id: 'req-2',
          revision: 1,
          residentId: 'res-1',
          encounterId: 'enc-1',
          requestNo: 'REQ002',
          status: 'ACTIVE',
          prescriptionId: 'rx-2',
          catalogItemId: 'cat-2',
          medicationId: 'med-2',
          itemCode: 'ITEM002',
          itemName: '阿莫西林胶囊 0.25g*24粒/盒',
          medicationCode: 'MED002',
          medicationName: '阿莫西林胶囊',
          medicationType: 'WESTERN',
          skinTestRequired: false,
          antimicrobial: true,
          doseValue: 2,
          doseUnit: 'CAPSULE',
          routeCode: '口服',
          frequencyCode: 'TID',
          quantity: 1,
          quantityUnit: 'BOX',
          baseQuantity: 24,
          baseUnit: 'CAPSULE',
          packageFactor: 24,
          packageUnitName: '盒',
          packageSpec: '0.25g*24粒/盒',
          preparationSpec: '0.25g',
          preparationUnit: '粒',
          substitutionAllowed: true,
          selfProvided: false,
          unitPrice: 15.0,
          totalAmount: 15.0,
          durationValue: 4,
          durationUnit: 'DAY',
          itemAttributeSnapshot: {},
          itemAttributeHash: 'hash-2',
          medicationSnapshot: {
            residentName: '晓康',
            gender: '1',
            birthDate: '1945-05-11',
            manufacturerName: '示范制药有限公司',
          },
          standardMappings: [],
          authoredAt: '2026-08-30T13:32:00.000Z',
        },
        clinicalContext: {
          encounterId: 'enc-1',
          encounterNo: 'ENC20260828001',
          clinicianId: '范贺欣',
          chiefComplaint: '咽痛，发热。',
          diagnoses: [{ code: 'J02.9', display: '急性咽炎', type: 'PRIMARY' }],
        },
      },
    ]

    const api = {
      dictionaries: { systemEnum: vi.fn(async (code: string) => pharmacySystemEnums[code]) },
      pharmacy: {
        sites: vi.fn().mockResolvedValue([
          { id: 'site-1', name: '门诊药房', code: 'W-01', active: true, siteType: 'PHARMACY', departmentId: 'dept-1' },
        ]),
        inbox: vi.fn().mockResolvedValue(mockInboxItems),
        stockItems: vi.fn().mockResolvedValue([
          { id: 'stock-2', productName: '阿莫西林胶囊', productCode: 'P002', packageSpec: '0.25g*24粒/盒',
            packageUnitName: '盒', status: 'ACTIVE', catalogItemId: 'cat-2', medicationId: 'med-2', traceRequired: true },
        ]),
        task: vi.fn().mockResolvedValue({
          id: 'task-2', taskNo: 'TASK002', status: 'READY_TO_DISPENSE', stockSiteId: 'site-1',
          lines: [], reviews: [],
        }),
        balances: vi.fn().mockResolvedValue([]),
        reservations: vi.fn().mockResolvedValue({ allocations: [] }),
        trace: vi.fn().mockResolvedValue({ events: [] }),
        dispense: vi.fn().mockResolvedValue({ taskId: 'task-2' }),
      },
      organization: {
        practitioners: vi.fn().mockResolvedValue([]),
        assignments: vi.fn().mockResolvedValue([]),
        practitioner: vi.fn().mockResolvedValue({ assignments: [] }),
      },
      residents: {
        page: vi.fn().mockResolvedValue({ items: [], total: 0 }),
        get: vi.fn().mockResolvedValue({ id: 'res-1', fullName: '晓康' }),
        profile: vi.fn().mockResolvedValue({ resident: { id: 'res-1', fullName: '晓康' } }),
        allergies: vi.fn().mockResolvedValue([]),
      },
      printing: {
        prescription: vi.fn().mockResolvedValue({
          jobId: 'rx-job-1',
          downloadUrl: '/api/platform/printing/jobs/rx-job-1/pdf',
        }),
        printPdf: vi.fn().mockResolvedValue(undefined),
      },
    } as unknown as RhnApi

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PharmacyWorkspace api={api} clinicalContext={clinicalContext} mode="dispensing" />
        </MemoryRouter>
      </QueryClientProvider>
    )

    // Verify dual units displayed: 0.5 g (physical strength dose) and 2粒 (minimum package unit)
    await waitFor(() => expect(screen.getAllByText('未维护').length).toBeGreaterThanOrEqual(3))
    expect(screen.queryByText('230208194505119377')).not.toBeInTheDocument()
    expect(screen.queryByText('13367581545')).not.toBeInTheDocument()
    expect(screen.queryByText('浙江省杭州市滨江区浦沿街道浦沿社区浦沿苑')).not.toBeInTheDocument()
    expect(await screen.findByText('0.5 g（2粒）')).toBeInTheDocument()
    expect(screen.getByText('阿莫西林胶囊')).toBeInTheDocument()
    expect(screen.getByText('0.25g*24粒/盒')).toBeInTheDocument()
    expect(await screen.findByTitle('追溯码尚未扫码')).toHaveTextContent('0 / 1 盒')
    // Historical incomplete records must stay incomplete in the live card, line and summary.
    vi.mocked(api.pharmacy.inbox).mockResolvedValue([{ ...mockInboxItems[0], clinicalContext: undefined,
      request: { ...mockInboxItems[0].request, unitPrice: undefined, totalAmount: undefined,
        doseValue: undefined, doseUnit: undefined, durationValue: undefined, durationUnit: undefined,
        packageSpec: undefined, preparationSpec: undefined, authoredAt: '', medicationSnapshot: {},
      },
    }])
    await act(async () => { await queryClient.invalidateQueries({ queryKey: ['pharmacy-inbox'] }) })
    expect(await screen.findByText('剂量未记录')).toBeInTheDocument()
    expect(screen.getByText('疗程未记录')).toBeInTheDocument()
    expect(screen.getByText('厂家未记录')).toBeInTheDocument()
    expect(screen.getByText('规格未记录')).toBeInTheDocument()
    expect(screen.getByText('单价未提供')).toBeInTheDocument()
    expect(screen.getAllByText('金额未提供').length).toBeGreaterThanOrEqual(3)
    expect(screen.getByText('开立机构未记录 / 开立科室未记录 / 开立医生未记录')).toBeInTheDocument()
    expect(screen.queryByText('21.50')).not.toBeInTheDocument()
    expect(screen.queryByText('云南制药有限公司')).not.toBeInTheDocument()
    expect(screen.queryByText('范贺欣')).not.toBeInTheDocument()
    expect(screen.getByText(/开单时间:/)).toHaveTextContent('开单时间: 未记录')
  })

  it('renders a single unified table header without duplicate headers across multiple prescriptions', async () => {
    const multiRxInboxItems: PharmacyInboxItem[] = [
      {
        request: {
          id: 'req-multi-1',
          revision: 1,
          residentId: 'res-multi',
          encounterId: 'enc-1',
          requestNo: 'REQ-M-01',
          status: 'ACTIVE',
          prescriptionId: 'rx-multi-1',
          catalogItemId: 'cat-1',
          medicationId: 'med-1', medicationCode: 'MED-1',
          itemCode: 'ITEM001',
          itemName: '对乙酰氨基酚 0.5g*20片/盒',
          medicationName: '对乙酰氨基酚',
          medicationType: 'WESTERN',
          skinTestRequired: false,
          antimicrobial: false,
          doseValue: 0.5,
          doseUnit: 'G',
          routeCode: '口服',
          frequencyName: '必要时',
          quantity: 1,
          quantityUnit: 'BOX',
          baseQuantity: 20,
          baseUnit: 'TAB',
          packageFactor: 20,
          packageUnitName: '盒',
          packageSpec: '0.5g*20片/盒',
          substitutionAllowed: true,
          selfProvided: false,
          unitPrice: 8.6,
          totalAmount: 8.6,
          itemAttributeSnapshot: {},
          itemAttributeHash: 'hash-m1',
          medicationSnapshot: {
            residentName: '多方患者',
            gender: '1',
            birthDate: '1975-01-01',
            manufacturerName: '安康制药有限公司',
          },
          standardMappings: [],
          authoredAt: '2026-10-20T20:30:00.000Z',
        },
        clinicalContext: {
          encounterId: 'enc-1',
          encounterNo: 'ENC20261020001',
          clinicianId: '张医生',
          chiefComplaint: '发热头痛。',
          diagnoses: [{ code: 'R50.9', display: '发热', type: 'PRIMARY' }],
        },
      },
      {
        request: {
          id: 'req-multi-2',
          revision: 1,
          residentId: 'res-multi',
          encounterId: 'enc-1',
          requestNo: 'REQ-M-02',
          status: 'ACTIVE',
          prescriptionId: 'rx-multi-2',
          catalogItemId: 'cat-2',
          medicationId: 'med-2', medicationCode: 'MED-2',
          itemCode: 'ITEM002',
          itemName: '氨氯地平 5mg*14片/盒',
          medicationName: '氨氯地平',
          medicationType: 'WESTERN',
          skinTestRequired: false,
          antimicrobial: false,
          doseValue: 5,
          doseUnit: 'MG',
          routeCode: '口服',
          frequencyName: '每日一次',
          quantity: 3,
          quantityUnit: 'BOX',
          baseQuantity: 42,
          baseUnit: 'TAB',
          packageFactor: 14,
          packageUnitName: '盒',
          packageSpec: '5mg*14片/盒',
          substitutionAllowed: true,
          selfProvided: false,
          unitPrice: 18.6,
          totalAmount: 55.8,
          durationValue: 30,
          durationUnit: 'DAY',
          itemAttributeSnapshot: {},
          itemAttributeHash: 'hash-m2',
          medicationSnapshot: {
            residentName: '多方患者',
            gender: '1',
            birthDate: '1975-01-01',
            manufacturerName: '示范制药有限公司',
          },
          standardMappings: [],
          authoredAt: '2026-10-22T23:28:00.000Z',
        },
        clinicalContext: {
          encounterId: 'enc-1',
          encounterNo: 'ENC20261020001',
          clinicianId: '张医生',
          chiefComplaint: '高血压随访。',
          diagnoses: [{ code: 'I10', display: '原发性高血压', type: 'PRIMARY' }],
        },
      },
    ]

    const api = {
      dictionaries: { systemEnum: vi.fn(async (code: string) => pharmacySystemEnums[code]) },
      pharmacy: {
        sites: vi.fn().mockResolvedValue([
          { id: 'site-1', name: '门诊药房', code: 'W-01', active: true, siteType: 'PHARMACY', departmentId: 'dept-1' },
        ]),
        inbox: vi.fn().mockResolvedValue(multiRxInboxItems),
        stockItems: vi.fn().mockResolvedValue([]),
        task: vi.fn().mockResolvedValue({ id: 'task-m', taskNo: 'TASK-M', status: 'READY_TO_DISPENSE', stockSiteId: 'site-1', lines: [] }),
        balances: vi.fn().mockResolvedValue([]),
        reservations: vi.fn().mockResolvedValue({ allocations: [] }),
        trace: vi.fn().mockResolvedValue({ events: [] }),
      },
      organization: {
        practitioners: vi.fn().mockResolvedValue([]),
        assignments: vi.fn().mockResolvedValue([]),
        practitioner: vi.fn().mockResolvedValue({ assignments: [] }),
      },
      residents: {
        page: vi.fn().mockResolvedValue({ items: [], total: 0 }),
        get: vi.fn().mockResolvedValue({ id: 'res-multi', fullName: '多方患者' }),
        profile: vi.fn().mockResolvedValue({ resident: { id: 'res-multi', fullName: '多方患者' } }),
        allergies: vi.fn().mockResolvedValue([]),
      },
      printing: {
        prescription: vi.fn().mockResolvedValue({
          jobId: 'rx-job-1',
          downloadUrl: '/api/platform/printing/jobs/rx-job-1/pdf',
        }),
        printPdf: vi.fn().mockResolvedValue(undefined),
      },
    } as unknown as RhnApi

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PharmacyWorkspace api={api} clinicalContext={clinicalContext} mode="dispensing" />
        </MemoryRouter>
      </QueryClientProvider>
    )

    // 1. Both prescriptions are displayed
    expect(await screen.findByText('处方一')).toBeInTheDocument()
    expect(screen.getByText('处方二')).toBeInTheDocument()

    // 2. Table column header must NOT be duplicated: exactly 1 header for "药品名称/规格"
    const headers = screen.getAllByRole('columnheader', { name: '药品名称/规格' })
    expect(headers).toHaveLength(1)

    // 3. Authorship times are rendered on each prescription group line
    expect(screen.getAllByText(/开单时间:/)).toHaveLength(2)

    // 4. Medication items are present under the unified table
    expect(screen.getByText('对乙酰氨基酚')).toBeInTheDocument()
    expect(screen.getByText('氨氯地平')).toBeInTheDocument()
  })

  it('uses the top pharmacy context and omits the duplicated site toolbar in review mode', async () => {
    const stockItems = vi.fn().mockResolvedValue([])
    const api = {
      dictionaries: { systemEnum: vi.fn(async (code: string) => pharmacySystemEnums[code]) },
      pharmacy: {
        sites: vi.fn().mockResolvedValue([
          { id: 'site-current', name: '门诊药房', code: 'PH-01', active: true, siteType: 'PHARMACY', departmentId: 'dept-1' },
          { id: 'site-other', name: '住院药房', code: 'PH-02', active: true, siteType: 'PHARMACY', departmentId: 'dept-2' },
        ]),
        inbox: vi.fn().mockResolvedValue([]),
        prescriptionReviewMode: vi.fn().mockResolvedValue({ enabled: true, mode: 'PRE_DISPENSE' }),
        stockItems,
      },
      organization: {
        practitioners: vi.fn().mockResolvedValue([]),
        assignments: vi.fn().mockResolvedValue([]),
        practitioner: vi.fn(),
      },
    } as unknown as RhnApi
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PharmacyWorkspace api={api} clinicalContext={clinicalContext} mode="review" />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('事前审方')).toBeInTheDocument()
    await waitFor(() => expect(stockItems).toHaveBeenCalledWith('site-current'))
    expect(document.querySelector('.pharmacy-toolbar')).not.toBeInTheDocument()
    expect(screen.queryByText('当前药房')).not.toBeInTheDocument()
    expect(screen.queryByText('当前工作上下文')).not.toBeInTheDocument()
  })

  it('connects the submitted safety context to pharmacist intervention and shows its saved result', async () => {
    const user = userEvent.setup()
    const request = { id: 'req-safety', prescriptionId: 'rx-safety', requestNo: 'MR-SAFETY',
      residentId: 'resident-safety', encounterId: 'encounter-safety', medicationName: '合成测试药品',
      itemName: '测试产品', quantity: 1, quantityUnit: '片', itemAttributeSnapshot: {},
      authoredAt: '2026-09-21T08:00:00Z' }
    const context = { prescriptionId: 'rx-safety', prescriptionNo: 'RX-SAFETY',
      submittedAt: '2026-09-21T08:00:00Z', doctorReason: '医生已核对重复用药条件',
      medications: [{ requestId: 'req-safety', name: '合成测试药品' }],
      evaluation: { evaluationId: 'eval-safety', mode: 'ENFORCED', decision: 'WARN', failureCodes: [], findings: [{
        findingId: 'f1', category: 'DUPLICATE_THERAPY', decision: 'WARN', message: '合成重复用药提示',
        medicationRequestIds: ['req-safety'], evidence: [], suggestedAction: '请核对是否应调整处方',
      }] } }
    let task = { id: 'task-safety', taskNo: 'TASK-SAFETY', status: 'PENDING_REVIEW', lines: [],
      prescriptionSafety: [context], reviews: [] as any[] }
    const assignment = { id: 'assignment-1', practitionerId: 'pharmacist-1', organizationId: 'org-1',
      departmentId: 'dept-1', sdPositionType: 'PHARMACY', sdPersonnelStatus: 'ACTIVE', primaryAssignment: true }
    const review = vi.fn().mockImplementation(async (_id, input) => {
      task = { ...task, status: 'INTERVENTION', reviews: [{ id: 'review-1', result: input.result,
        description: input.description, reviewedAt: '2026-09-21T09:00:00Z' }] }
      return task
    })
    const api = {
      dictionaries: { systemEnum: vi.fn(async (code: string) => pharmacySystemEnums[code]) },
      pharmacy: {
        sites: vi.fn().mockResolvedValue([{ id: 'site-1', departmentId: 'dept-1', siteType: 'PHARMACY', active: true }]),
        inbox: vi.fn().mockImplementation(async () => [{ request, taskId: 'task-safety', taskStatus: task.status }]),
        prescriptionReviewMode: vi.fn().mockResolvedValue({ enabled: true, mode: 'PRE_DISPENSE' }),
        stockItems: vi.fn().mockResolvedValue([]), task: vi.fn().mockImplementation(async () => task),
        trace: vi.fn().mockResolvedValue({ events: [] }), review,
      },
      organization: {
        practitioners: vi.fn().mockResolvedValue([{ id: 'pharmacist-1', fullName: '测试药师', sdPersonnelStatus: 'ACTIVE' }]),
        assignments: vi.fn().mockResolvedValue([assignment]),
        practitioner: vi.fn().mockResolvedValue({ assignments: [assignment] }),
      },
    } as unknown as RhnApi
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(<QueryClientProvider client={queryClient}><MemoryRouter>
      <PharmacyWorkspace api={api} clinicalContext={clinicalContext} mode="review" />
    </MemoryRouter></QueryClientProvider>)
    expect(await screen.findByText('合成重复用药提示')).toBeVisible()
    expect(screen.getByText(/医生已核对重复用药条件/)).toBeVisible()
    await user.click(screen.getByRole('combobox', { name: '审方结论' }))
    await user.click(screen.getByRole('option', { name: /干预/ }))
    await user.type(screen.getByRole('textbox', { name: '原因编码' }), 'DUPLICATE_CONFIRM')
    await user.type(screen.getByRole('textbox', { name: '审方说明' }), '联系医生核对重复开立，暂缓发药')
    await user.click(screen.getByRole('button', { name: '提交审方结论' }))
    await waitFor(() => expect(review).toHaveBeenCalledWith('task-safety', {
      result: 'INTERVENE', reasonCode: 'DUPLICATE_CONFIRM', description: '联系医生核对重复开立，暂缓发药',
      pharmacistPractitionerId: 'pharmacist-1', reviewerAssignmentId: 'assignment-1',
    }))
    expect(await screen.findByText('联系医生核对重复开立，暂缓发药')).toBeVisible()
    expect(screen.getByText(/医生已核对重复用药条件/)).toBeVisible()
  })

  it('renders a record-oriented query table without exposing internal workflow identifiers', async () => {
    const api = {
      dictionaries: { systemEnum: vi.fn(async (code: string) => pharmacySystemEnums[code]) },
      pharmacy: {
        sites: vi.fn().mockResolvedValue([
          { id: 'site-1', name: '门诊药房', code: 'PH-01', active: true, siteType: 'PHARMACY', departmentId: 'dept-1' },
        ]),
        inbox: vi.fn().mockResolvedValue([{
          request: {
            id: 'req-query-1', residentId: 'resident-1', encounterId: 'encounter-1', requestNo: 'MR-INTERNAL-001',
            prescriptionId: 'prescription-1', medicationId: 'med-1', medicationCode: 'MED-001', medicationName: '阿莫西林',
            itemCode: 'ITEM-001', itemName: '阿莫西林胶囊 0.25g', localCode: 'LOCAL-001', localName: '阿莫西林胶囊',
            quantity: 1, quantityUnit: 'BOX', packageUnitName: '盒', packageFactor: 24, baseQuantity: 24, baseUnit: 'CAPSULE',
            routeCode: '口服', frequencyCode: 'TID', authoredAt: '2026-09-18T06:03:40Z', itemAttributeSnapshot: {},
            packageSpec: '0.25g*24粒/盒', doseValue: 2, doseUnit: 'CAPSULE',
            itemAttributeHash: 'HASH-INTERNAL', manufacturerName: '示范制药有限公司', medicationSnapshot: {},
          },
          taskId: 'task-query-1', taskNo: 'TASK-INTERNAL-001', taskStatus: 'COMPLETED',
          residentName: '李梅', healthRecordNo: 'HR20260001', residentPhone: '13800000000',
          residentGender: '2', residentBirthDate: '1985-06-15',
          selectedProductName: '阿莫西林胶囊', dispensedAt: new Date().toISOString(),
          dispenserPractitionerId: 'pharmacist-1', plannedQuantity: 1, dispensedQuantity: 1,
          returnedQuantity: 0, dispenseUnitCode: 'BOX',
          clinicalContext: { encounterId: 'encounter-1', encounterNo: 'OP20260918001', diagnoses: [] },
        }]),
        stockItems: vi.fn().mockResolvedValue([]),
        task: vi.fn().mockResolvedValue({
          id: 'task-query-1', taskNo: 'TASK-INTERNAL-001', status: 'COMPLETED', stockSiteId: 'site-1',
          lines: [{ id: 'line-1', plannedQuantity: 1, dispensedQuantity: 1, returnedQuantity: 0, dispenseUnitCode: 'BOX' }],
          reviews: [],
        }),
        trace: vi.fn().mockResolvedValue({
          plannedQuantity: 1, dispensedQuantity: 1, returnedQuantity: 0, unitCode: 'BOX',
          events: [{
            id: 'event-1', dispenseNo: 'DISPENSE-INTERNAL-001', dispenseType: 'DISPENSE', occurredAt: '2026-09-18T06:15:00Z',
            dispenserPractitionerId: 'pharmacist-1', lines: [{ id: 'line-1', lotNo: '20260501', quantityDispensed: 1, dispenseUnitCode: 'BOX' }],
          }],
        }),
      },
      organization: {
        practitioners: vi.fn().mockResolvedValue([{ id: 'pharmacist-1', fullName: '王药师', sdPersonnelStatus: 'ACTIVE' }]),
        assignments: vi.fn().mockResolvedValue([]),
        practitioner: vi.fn().mockResolvedValue({ assignments: [] }),
      },
      residents: {
        page: vi.fn().mockResolvedValue({
          content: [{ id: 'resident-1', fullName: '李梅', gender: '2', birthDate: '1985-06-15', phone: '13800000000', healthRecordNo: 'HR20260001' }],
        }),
      },
    } as unknown as RhnApi
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

    render(<QueryClientProvider client={queryClient}><MemoryRouter>
      <PharmacyWorkspace api={api} clinicalContext={clinicalContext} mode="query" />
    </MemoryRouter></QueryClientProvider>)

    expect(await screen.findByRole('table', { name: '历史发药记录' })).toBeInTheDocument()
    expect(screen.getByText('李梅')).toBeInTheDocument()
    expect(screen.getByText(/女 · \d+岁/)).toBeInTheDocument()
    expect(screen.getByText('阿莫西林胶囊')).toBeInTheDocument()
    expect(screen.getByText(/通用名: 阿莫西林/)).toBeInTheDocument()
    expect(screen.getByText('0.25g*24粒/盒')).toBeInTheDocument()
    expect(screen.getByText('示范制药有限公司')).toBeInTheDocument()
    expect(screen.getByText('每次 2粒')).toBeInTheDocument()
    expect(screen.getByText('王药师')).toBeInTheDocument()
    expect(screen.getByTitle('点击切换快捷日期范围')).toHaveTextContent('今日')
    expect(screen.getByText('共 1 条')).toBeInTheDocument()
    expect(screen.queryByText('TASK-INTERNAL-001')).not.toBeInTheDocument()
    expect(screen.queryByText('DISPENSE-INTERNAL-001')).not.toBeInTheDocument()
    expect(screen.queryByText('COMPLETED')).not.toBeInTheDocument()
    expect(api.pharmacy.task).not.toHaveBeenCalled()
    expect(api.pharmacy.trace).not.toHaveBeenCalled()

    const queryInput = screen.getByPlaceholderText('姓名、手机号、就诊号、处方号或药品名称')
    fireEvent.change(queryInput, { target: { value: '不存在的患者' } })
    expect(screen.getByRole('table', { name: '历史发药记录' })).toBeInTheDocument()
    fireEvent.keyDown(queryInput, { key: 'Enter' })
    expect(await screen.findByText('未查询到匹配记录')).toBeInTheDocument()
  })

  it('completes picking without dispensing medication when clicking 配药 button', async () => {
    const mockInboxItems: PharmacyInboxItem[] = [
      {
        request: {
          id: 'req-pick-1',
          revision: 1,
          residentId: 'res-1',
          encounterId: 'enc-1',
          requestNo: 'REQ-PICK-001',
          status: 'ACTIVE',
          prescriptionId: 'rx-pick-1',
          catalogItemId: 'cat-1',
          medicationId: 'med-1',
          itemCode: 'ITEM001',
          itemName: '护肝片 200片/盒',
          medicationCode: 'MED001',
          medicationName: '护肝片',
          medicationType: 'CHINESE_PATENT',
          skinTestRequired: false,
          antimicrobial: false,
          doseValue: 1,
          doseUnit: 'G',
          routeCode: '口服',
          frequencyName: 'TID',
          quantity: 1,
          quantityUnit: 'BOX',
          baseQuantity: 200,
          baseUnit: 'TAB',
          packageFactor: 200,
          packageUnitName: '盒',
          packageSpec: '200片/盒',
          substitutionAllowed: true,
          selfProvided: false,
          unitPrice: 21.5,
          totalAmount: 21.5,
          itemAttributeSnapshot: {},
          itemAttributeHash: 'hash-pick-1',
          medicationSnapshot: {
            residentName: '晓康',
            gender: '1',
            birthDate: '1945-05-11',
            nationalId: '230208194505119377',
            phone: '13367581545',
            manufacturerName: '云南制药有限公司',
            organizationName: '三江镇中心卫生院',
            departmentName: '全科医疗科',
            doctorName: '范贺欣',
          },
          standardMappings: [],
          authoredAt: '2026-08-30T13:32:00.000Z',
        },
        taskId: 'task-pick-1',
        taskNo: 'TASK-PICK-001',
        taskStatus: 'PICKING',
        stockItemId: 'stock-1',
        clinicalContext: {
          encounterId: 'enc-1',
          encounterNo: 'ENC20260828001',
          clinicianId: '范贺欣',
          chiefComplaint: '常规配药',
          diagnoses: [],
        },
      },
    ]

    const api = {
      dictionaries: { systemEnum: vi.fn(async (code: string) => pharmacySystemEnums[code]) },
      pharmacy: {
        sites: vi.fn().mockResolvedValue([
          { id: 'site-1', name: '门诊药房', code: 'W-01', active: true, siteType: 'PHARMACY', departmentId: 'dept-1' },
        ]),
        inbox: vi.fn().mockResolvedValue(mockInboxItems),
        stockItems: vi.fn().mockResolvedValue([
          { id: 'stock-1', productName: '护肝片', productCode: 'P001', packageSpec: '200片/盒', packageUnitName: '盒', status: 'ACTIVE', catalogItemId: 'cat-1', medicationId: 'med-1', traceRequired: false },
        ]),
        task: vi.fn().mockResolvedValue({
          id: 'task-pick-1', taskNo: 'TASK-PICK-001', status: 'PICKING', stockSiteId: 'site-1',
          lines: [{ id: 'line-1', requestId: 'req-pick-1', stockItemId: 'stock-1', plannedQuantity: 1, dispensedQuantity: 0, returnedQuantity: 0, dispenseUnitCode: 'BOX', status: 'PICKING', productCode: 'P001', productName: '护肝片' }],
          reviews: [],
        }),
        balances: vi.fn().mockResolvedValue([]),
        reservations: vi.fn().mockResolvedValue({ allocations: [] }),
        trace: vi.fn().mockResolvedValue({ events: [] }),
        completePicking: vi.fn().mockResolvedValue({ taskId: 'task-pick-1', taskStatus: 'READY_TO_DISPENSE' }),
        dispense: vi.fn().mockResolvedValue({ taskId: 'task-pick-1' }),
      },
      organization: {
        practitioners: vi.fn().mockResolvedValue([
          { id: '201', fullName: '王药师', code: 'P002', sdPersonnelStatus: 'ACTIVE' },
        ]),
        assignments: vi.fn().mockResolvedValue([
          { id: '301', practitionerId: '201', organizationId: 'org-1', departmentId: 'dept-1',
            positionName: '主管药师', departmentName: '全科医疗科', sdPositionType: 'PHARMACY',
            primaryAssignment: true, sdPersonnelStatus: 'ACTIVE' },
        ]),
        practitioner: vi.fn().mockImplementation((id: string) => Promise.resolve({
          practitioner: { id, fullName: '王药师', code: 'P002', sdPersonnelStatus: 'ACTIVE' },
          assignments: [{ id: '301', practitionerId: '201', organizationId: 'org-1', departmentId: 'dept-1',
            positionName: '主管药师', departmentName: '全科医疗科', sdPositionType: 'PHARMACY',
            primaryAssignment: true, sdPersonnelStatus: 'ACTIVE' }],
        })),
      },
      residents: {
        page: vi.fn().mockResolvedValue({
          items: [{ id: 'res-1', fullName: '晓康', gender: '1', birthDate: '1945-05-11', phone: '13367581545', maskedNationalId: '230208194505119377' }],
          total: 1,
        }),
        get: vi.fn().mockResolvedValue({
          id: 'res-1', fullName: '晓康', gender: '1', birthDate: '1945-05-11', phone: '13367581545',
          maskedNationalId: '230208194505119377', nationalId: '230208194505119377',
        }),
        profile: vi.fn().mockResolvedValue({
          resident: { id: 'res-1', fullName: '晓康', gender: '1', birthDate: '1945-05-11', phone: '13367581545', maskedNationalId: '230208194505119377' },
          demographicProfile: { ethnicityCodeText: '汉族' },
          addresses: [{ addressText: '浙江省杭州市滨江区浦沿街道浦沿社区浦沿苑', primary: true }],
          coverages: [{ sdCoverageType: 'SELF_PAY', sdCoverageTypeText: '自费' }],
          relatedPersons: [],
          employments: [],
        }),
        allergies: vi.fn().mockResolvedValue([]),
      },
      printing: {
        prescription: vi.fn().mockResolvedValue({
          jobId: 'rx-job-1',
          downloadUrl: '/api/platform/printing/jobs/rx-job-1/pdf',
        }),
        printPdf: vi.fn().mockResolvedValue(undefined),
      },
    } as unknown as RhnApi

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PharmacyWorkspace api={api} clinicalContext={clinicalContext} mode="dispensing" />
        </MemoryRouter>
      </QueryClientProvider>
    )

    expect(await screen.findByRole('button', { name: '配药' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '配药' }))

    await waitFor(() => {
      expect(api.pharmacy.completePicking).toHaveBeenCalledWith('task-pick-1', expect.objectContaining({
        pickerPractitionerId: '201',
        pickerAssignmentId: '301',
        description: '已完成药品调配与配药复核',
      }))
    })

    // CRITICAL: verify that clicking 配药 DOES NOT call dispense!
    expect(api.pharmacy.dispense).not.toHaveBeenCalled()
    expect(await screen.findByText(/已成功完成配药：晓康/)).toBeInTheDocument()
  })

  it('supports cancelling a mistakenly dispensed prescription in cancel-dispense mode', async () => {
    const mockInboxItems: PharmacyInboxItem[] = [
      {
        request: {
          id: 'req-cancel-1',
          revision: 1,
          residentId: 'res-1',
          encounterId: 'enc-1',
          requestNo: 'REQ-CANCEL-001',
          status: 'ACTIVE',
          prescriptionId: 'rx-cancel-1',
          catalogItemId: 'cat-1',
          medicationId: 'med-1',
          itemCode: 'ITEM001',
          itemName: '护肝片 200片/盒',
          medicationCode: 'MED001',
          medicationName: '护肝片',
          medicationType: 'CHINESE_PATENT',
          skinTestRequired: false,
          antimicrobial: false,
          doseValue: 1,
          doseUnit: 'G',
          routeCode: '口服',
          frequencyName: 'TID',
          quantity: 1,
          quantityUnit: 'BOX',
          baseQuantity: 200,
          baseUnit: 'TAB',
          packageFactor: 200,
          packageUnitName: '盒',
          packageSpec: '200片/盒',
          substitutionAllowed: true,
          selfProvided: false,
          unitPrice: 21.5,
          totalAmount: 21.5,
          durationValue: 1,
          durationUnit: 'DAY',
          itemAttributeSnapshot: {},
          itemAttributeHash: 'hash-1',
          medicationSnapshot: {
            residentName: '晓康',
            gender: '1',
            birthDate: '1945-05-11',
            nationalId: '230208194505119377',
            phone: '13367581545',
            manufacturerName: '云南制药有限公司',
            organizationName: '三江镇中心卫生院',
            departmentName: '全科医疗科',
            doctorName: '范贺欣',
          },
          standardMappings: [],
          authoredAt: '2026-08-30T13:32:00.000Z',
        },
        taskId: 'task-cancel-1',
        taskNo: 'TASK-CANCEL-001',
        taskStatus: 'COMPLETED',
        dispensedQuantity: 1,
        dispensedAt: '2026-08-30T13:40:00.000Z',
        stockItemId: 'stock-1',
        clinicalContext: {
          encounterId: 'enc-1',
          encounterNo: 'ENC20260828001',
          clinicianId: '范贺欣',
          chiefComplaint: '常规配药',
          diagnoses: [],
        },
      },
    ]

    const api = {
      dictionaries: { systemEnum: vi.fn(async (code: string) => pharmacySystemEnums[code]) },
      pharmacy: {
        sites: vi.fn().mockResolvedValue([
          { id: 'site-1', name: '门诊药房', code: 'W-01', active: true, siteType: 'PHARMACY', departmentId: 'dept-1' },
        ]),
        inbox: vi.fn().mockResolvedValue(mockInboxItems),
        stockItems: vi.fn().mockResolvedValue([
          { id: 'stock-1', productName: '护肝片', productCode: 'P001', packageSpec: '200片/盒', packageUnitName: '盒', status: 'ACTIVE', catalogItemId: 'cat-1', medicationId: 'med-1', traceRequired: false },
        ]),
        task: vi.fn().mockResolvedValue({
          id: 'task-cancel-1', taskNo: 'TASK-CANCEL-001', status: 'COMPLETED', stockSiteId: 'site-1',
          lines: [{ id: 'line-1', requestId: 'req-cancel-1', stockItemId: 'stock-1', plannedQuantity: 1, dispensedQuantity: 1, returnedQuantity: 0, dispenseUnitCode: 'BOX', status: 'DISPENSED', productCode: 'P001', productName: '护肝片' }],
          reviews: [],
        }),
        balances: vi.fn().mockResolvedValue([]),
        reservations: vi.fn().mockResolvedValue({ allocations: [] }),
        trace: vi.fn().mockResolvedValue({ events: [] }),
        cancelDispense: vi.fn().mockResolvedValue({ taskId: 'task-cancel-1', taskNo: 'TASK-CANCEL-001', cancelNo: 'CNC-001', taskStatus: 'READY_TO_DISPENSE' }),
        cancelDispenses: vi.fn().mockImplementation((taskIds: string[]) => Promise.resolve(taskIds.map(taskId =>
          ({ taskId, taskNo: 'TASK-CANCEL-001', cancelNo: `CNC-${taskId}`, taskStatus: 'READY_TO_DISPENSE' })))),
      },
      organization: {
        practitioners: vi.fn().mockResolvedValue([
          { id: '201', fullName: '王药师', code: 'P002', sdPersonnelStatus: 'ACTIVE' },
        ]),
        assignments: vi.fn().mockResolvedValue([
          { id: '301', practitionerId: '201', organizationId: 'org-1', departmentId: 'dept-1',
            positionName: '主管药师', departmentName: '全科医疗科', sdPositionType: 'PHARMACY',
            primaryAssignment: true, sdPersonnelStatus: 'ACTIVE' },
        ]),
        practitioner: vi.fn().mockImplementation((id: string) => Promise.resolve({
          practitioner: { id, fullName: '王药师', code: 'P002', sdPersonnelStatus: 'ACTIVE' },
          assignments: [{ id: '301', practitionerId: '201', organizationId: 'org-1', departmentId: 'dept-1',
            positionName: '主管药师', departmentName: '全科医疗科', sdPositionType: 'PHARMACY',
            primaryAssignment: true, sdPersonnelStatus: 'ACTIVE' }],
        })),
      },
      residents: {
        page: vi.fn().mockResolvedValue({
          items: [{ id: 'res-1', fullName: '晓康', gender: '1', birthDate: '1945-05-11', phone: '13367581545', maskedNationalId: '230208194505119377' }],
          total: 1,
        }),
        get: vi.fn().mockResolvedValue({
          id: 'res-1', fullName: '晓康', gender: '1', birthDate: '1945-05-11', phone: '13367581545',
          maskedNationalId: '230208194505119377', nationalId: '230208194505119377',
        }),
        profile: vi.fn().mockResolvedValue({
          resident: { id: 'res-1', fullName: '晓康', gender: '1', birthDate: '1945-05-11', phone: '13367581545', maskedNationalId: '230208194505119377' },
          demographicProfile: { ethnicityCodeText: '汉族' },
          addresses: [{ addressText: '浙江省杭州市滨江区浦沿街道浦沿社区浦沿苑', primary: true }],
          coverages: [{ sdCoverageType: 'SELF_PAY', sdCoverageTypeText: '自费' }],
          relatedPersons: [],
          employments: [],
        }),
        allergies: vi.fn().mockResolvedValue([]),
      },
      printing: {
        prescription: vi.fn().mockResolvedValue({
          jobId: 'rx-job-1',
          downloadUrl: '/api/platform/printing/jobs/rx-job-1/pdf',
        }),
        printPdf: vi.fn().mockResolvedValue(undefined),
      },
    } as unknown as RhnApi

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PharmacyWorkspace api={api} clinicalContext={clinicalContext} mode="cancel-dispense" />
        </MemoryRouter>
      </QueryClientProvider>
    )

    expect(await screen.findByText('取消发药（撤销发药）')).toBeInTheDocument()
    expect(await screen.findByText('已发药')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '确认撤销发药' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /撤销发药/ })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /撤销发药/ }))

    expect(await screen.findByRole('heading', { name: '确认撤销发药' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '确定撤销发药' }))

    await waitFor(() => {
      expect(api.pharmacy.cancelDispenses).toHaveBeenCalledTimes(1)
      expect(api.pharmacy.cancelDispenses).toHaveBeenCalledWith(['task-cancel-1'], expect.objectContaining({
        reasonCode: 'MISTAKEN_CLICK',
      }))
    })

    expect(await screen.findByText(/已成功取消 1 张处方的发药记录/)).toBeInTheDocument()
  })

  it('supports outpatient medication return with return-related fields in returns mode', async () => {
    const mockInboxItems: PharmacyInboxItem[] = [
      {
        request: {
          id: 'req-ret-1',
          revision: 1,
          residentId: 'res-1',
          encounterId: 'enc-1',
          requestNo: 'REQ-RET-001',
          status: 'ACTIVE',
          prescriptionId: 'rx-ret-1',
          catalogItemId: 'cat-1',
          medicationId: 'med-1',
          itemCode: 'ITEM001',
          itemName: '护肝片 200片/盒',
          medicationCode: 'MED001',
          medicationName: '护肝片',
          medicationType: 'CHINESE_PATENT',
          skinTestRequired: false,
          antimicrobial: false,
          doseValue: 1,
          doseUnit: 'G',
          routeCode: '口服',
          frequencyName: 'TID',
          quantity: 2,
          quantityUnit: 'BOX',
          baseQuantity: 400,
          baseUnit: 'TAB',
          packageFactor: 200,
          packageUnitName: '盒',
          packageSpec: '200片/盒',
          substitutionAllowed: true,
          selfProvided: false,
          unitPrice: 20,
          totalAmount: 40,
          durationValue: 2,
          durationUnit: 'DAY',
          itemAttributeSnapshot: {},
          itemAttributeHash: 'hash-1',
          medicationSnapshot: {
            residentName: '晓康',
            gender: '1',
            birthDate: '1945-05-11',
            nationalId: '230208194505119377',
            phone: '13367581545',
            manufacturerName: '云南制药有限公司',
            organizationName: '三江镇中心卫生院',
            departmentName: '全科医疗科',
            doctorName: '范贺欣',
          },
          standardMappings: [],
          authoredAt: '2026-08-30T13:32:00.000Z',
        },
        taskId: 'task-ret-1',
        taskNo: 'TASK-RET-001',
        taskStatus: 'COMPLETED',
        dispensedQuantity: 2,
        returnedQuantity: 0,
        dispensedAt: '2026-08-30T13:40:00.000Z',
        stockItemId: 'stock-1',
        clinicalContext: {
          encounterId: 'enc-1',
          encounterNo: 'ENC20260828001',
          clinicianId: '范贺欣',
          chiefComplaint: '常规配药',
          diagnoses: [],
        },
      },
    ]

    const api = {
      dictionaries: { systemEnum: vi.fn(async (code: string) => pharmacySystemEnums[code]) },
      pharmacy: {
        sites: vi.fn().mockResolvedValue([
          { id: 'site-1', name: '门诊药房', code: 'W-01', active: true, siteType: 'PHARMACY', departmentId: 'dept-1' },
        ]),
        inbox: vi.fn().mockResolvedValue(mockInboxItems),
        stockItems: vi.fn().mockResolvedValue([
          { id: 'stock-1', productName: '护肝片', productCode: 'P001', packageSpec: '200片/盒', packageUnitName: '盒', status: 'ACTIVE', catalogItemId: 'cat-1', medicationId: 'med-1', traceRequired: false },
        ]),
        task: vi.fn().mockResolvedValue({
          id: 'task-ret-1', taskNo: 'TASK-RET-001', status: 'COMPLETED', stockSiteId: 'site-1',
          lines: [{ id: 'line-1', requestId: 'req-ret-1', stockItemId: 'stock-1', plannedQuantity: 2, dispensedQuantity: 2, returnedQuantity: 0, dispenseUnitCode: 'BOX', status: 'DISPENSED', productCode: 'P001', productName: '护肝片' }],
          reviews: [],
        }),
        balances: vi.fn().mockResolvedValue([]),
        reservations: vi.fn().mockResolvedValue({ allocations: [] }),
        traces: vi.fn().mockResolvedValue([
          {
            taskId: 'task-ret-1',
            events: [
              {
                id: 'dispense-event-1',
                dispenseType: 'DISPENSE',
                lines: [{ id: 'dispense-line-1', quantityDispensed: 2, dispenseUnitCode: 'BOX' }],
              },
            ],
          },
        ]),
        returnMedication: vi.fn().mockResolvedValue({ id: 'ret-event-1', returnNo: 'RET-001' }),
      },
      organization: {
        practitioners: vi.fn().mockResolvedValue([
          { id: '201', fullName: '王药师', code: 'P002', sdPersonnelStatus: 'ACTIVE' },
        ]),
        assignments: vi.fn().mockResolvedValue([
          { id: '301', practitionerId: '201', organizationId: 'org-1', departmentId: 'dept-1',
            positionName: '主管药师', departmentName: '全科医疗科', sdPositionType: 'PHARMACY',
            primaryAssignment: true, sdPersonnelStatus: 'ACTIVE' },
        ]),
        practitioner: vi.fn().mockImplementation((id: string) => Promise.resolve({
          practitioner: { id, fullName: '王药师', code: 'P002', sdPersonnelStatus: 'ACTIVE' },
          assignments: [{ id: '301', practitionerId: '201', organizationId: 'org-1', departmentId: 'dept-1',
            positionName: '主管药师', departmentName: '全科医疗科', sdPositionType: 'PHARMACY',
            primaryAssignment: true, sdPersonnelStatus: 'ACTIVE' }],
        })),
      },
      residents: {
        page: vi.fn().mockResolvedValue({
          items: [{ id: 'res-1', fullName: '晓康', gender: '1', birthDate: '1945-05-11', phone: '13367581545', maskedNationalId: '230208194505119377' }],
          total: 1,
        }),
        get: vi.fn().mockResolvedValue({
          id: 'res-1', fullName: '晓康', gender: '1', birthDate: '1945-05-11', phone: '13367581545',
          maskedNationalId: '230208194505119377', nationalId: '230208194505119377',
        }),
        profile: vi.fn().mockResolvedValue({
          resident: { id: 'res-1', fullName: '晓康', gender: '1', birthDate: '1945-05-11', phone: '13367581545', maskedNationalId: '230208194505119377' },
          demographicProfile: { ethnicityCodeText: '汉族' },
          addresses: [{ addressText: '浙江省杭州市滨江区浦沿街道浦沿社区浦沿苑', primary: true }],
          coverages: [{ sdCoverageType: 'SELF_PAY', sdCoverageTypeText: '自费' }],
          relatedPersons: [],
          employments: [],
        }),
        allergies: vi.fn().mockResolvedValue([]),
      },
      printing: {
        prescription: vi.fn().mockResolvedValue({
          jobId: 'rx-job-1',
          downloadUrl: '/api/platform/printing/jobs/rx-job-1/pdf',
        }),
        printPdf: vi.fn().mockResolvedValue(undefined),
      },
    } as unknown as RhnApi

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PharmacyWorkspace api={api} clinicalContext={clinicalContext} mode="returns" />
        </MemoryRouter>
      </QueryClientProvider>
    )

    // Left queue header & patient card return fields
    expect(await screen.findByText('已发药待退药记录')).toBeInTheDocument()
    expect(await screen.findByText('已发药·可退')).toBeInTheDocument()
    expect(await screen.findByText(/发药 ¥40\.00/)).toBeInTheDocument()
    expect(await screen.findByText(/可退 ¥40\.00/)).toBeInTheDocument()

    // Right main stage return fields in prescription table
    expect(await screen.findByText('门诊退药说明：')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '发药数量' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '已退数量' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '可退数量' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '本次退药数量' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '处置方式' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '退药金额' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '退药状态' })).toBeInTheDocument()

    // Submit batch return
    const batchReturnBtn = screen.getByRole('button', { name: '确认办理退药' })
    expect(batchReturnBtn).toBeInTheDocument()
    await userEvent.click(batchReturnBtn)

    expect(await screen.findByRole('heading', { name: '确认办理门诊退药' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '确认退药出库冲回' }))

    await waitFor(() => {
      expect(api.pharmacy.traces).toHaveBeenCalledTimes(1)
      expect(api.pharmacy.traces).toHaveBeenCalledWith(['task-ret-1'])
      expect(api.pharmacy.returnMedication).toHaveBeenCalledWith(
        'dispense-event-1',
        expect.objectContaining({
          processorPractitionerId: '201',
          processorAssignmentId: '301',
          lines: [
            expect.objectContaining({
              originalDispenseLineId: 'dispense-line-1',
              quantity: 2,
              disposition: 'RESTOCK',
            }),
          ],
        })
      )
    })

    expect(await screen.findByText(/成功办理 1 项药品退药/)).toBeInTheDocument()
  })
})
