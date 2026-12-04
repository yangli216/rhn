import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FocusLayoutContext } from '../../../shared/hooks/focusLayout'
import type { ClinicalContext } from '../../../shared/clinical/workContext'
import type { Encounter, Resident } from '../../../shared/model'
import type { RhnApi } from '../../../shared/rhnApi'
import { PatientWorkspace } from '../workstation/PatientWorkspace'

const originalScrollIntoView = HTMLElement.prototype.scrollIntoView
beforeEach(() => sessionStorage.clear())
beforeAll(() => { HTMLElement.prototype.scrollIntoView = vi.fn() })
afterAll(() => { HTMLElement.prototype.scrollIntoView = originalScrollIntoView })

const resident = {
  id: 'resident-vr-real',
  fullName: '王明轩',
  gender: '1',
  birthDate: '1988-04-12',
  healthRecordNo: 'HR202612020088',
  phone: '13900001234',
  idCardNo: '320102198804121234',
  maskedNationalId: '320102********1234',
  address: '南京市建邺区云龙山路 8 号',
  status: 'ACTIVE',
  version: 1,
} as unknown as Resident

const encounter = {
  id: 'enc-vr-real-100',
  encounterNo: 'ENC20261202088',
  residentId: 'resident-vr-real',
  organizationId: 'org-1',
  departmentId: 'dept-1',
  status: 'IN_PROGRESS',
  visitType: 'GENERAL',
  chiefComplaint: '',
  presentIllness: '',
  medicalHistory: '',
  physicalExam: '',
  treatmentPlan: '',
  registeredAt: '2026-12-02T09:00:00Z',
  diagnoses: [],
  version: 1,
} as unknown as Encounter

const clinicalContext: ClinicalContext = {
  organization: { id: 'org-1', name: '基层社区卫生服务中心' },
  department: { id: 'dept-1', name: '全科医疗科' },
} as ClinicalContext

function createWorkstationMockApi(): RhnApi {
  return {
    clinicalAi: {
      recommendPlans: vi.fn().mockResolvedValue([]),
      capabilities: vi.fn().mockResolvedValue({ available: true, mode: 'MODEL', provider: 'test', model: 'qwen', features: [] }),
      history: vi.fn().mockResolvedValue([]),
      generate: vi.fn().mockResolvedValue({
        id: 'sug-ws-1',
        status: 'GENERATED',
        contextHash: 'h',
        clientContextFingerprint: 'fp',
        provider: 'test',
        model: 'qwen',
        promptVersion: 'v1',
        generatedAt: '2026-12-02T09:05:00Z',
        expiresAt: '2026-12-02T10:05:00Z',
        summary: '急性上感待排',
        recordDraft: {
          chiefComplaint: '咽痛干咳 2 天',
          presentIllness: '患者受凉后咽痛伴干咳 2 天，体温 38.6℃。',
          temperature: 38.6,
          systolic: 134,
          diastolic: 82,
        },
        diagnosisCandidates: [{ code: 'J06.900', display: '急性上呼吸道感染', type: 'PRIMARY', confidence: 0.85 }],
        differentialDiagnoses: [],
        missingInformation: [],
        safetyAlerts: [],
        recommendedPlans: [],
        treatmentRecommendations: [],
        disclaimer: '参考',
      }),
    },
    clinicalSafety: { vitalSignRules: vi.fn().mockResolvedValue({ rules: [] }) },
    outpatientReferrals: { inbox: vi.fn().mockResolvedValue([]) },
    residents: {
      get: vi.fn().mockResolvedValue(resident),
      allergies: vi.fn().mockResolvedValue([]),
      conditions: vi.fn().mockResolvedValue([]),
      medications: vi.fn().mockResolvedValue([]),
      familyMembers: vi.fn().mockResolvedValue([]),
      socialRelations: vi.fn().mockResolvedValue([]),
    },
    encounters: {
      bloodPressureRequirement: vi.fn().mockResolvedValue({ required: false, enforceAt: 'COMPLETION', minAge: 18 }),
      byResident: vi.fn().mockResolvedValue([encounter]),
      prescriptions: vi.fn().mockResolvedValue([]),
      serviceRequests: vi.fn().mockResolvedValue([]),
      medicationRequests: vi.fn().mockResolvedValue([]),
      orderableMedications: vi.fn().mockResolvedValue([]),
      searchExaminationOrders: vi.fn().mockResolvedValue({ services: [], candidates: [] }),
      orderableMedicationsBatch: vi.fn().mockResolvedValue({}),
      triageVitalSigns: vi.fn().mockResolvedValue(null),
    },
    clinicalDocuments: {
      byEncounter: vi.fn().mockResolvedValue([]),
      activeTemplates: vi.fn().mockResolvedValue([]),
    },
    outpatientNoteForms: { list: vi.fn().mockResolvedValue([]) },
    outpatientNoteTemplates: { list: vi.fn().mockResolvedValue([]) },
    outpatientPlanTemplates: {
      list: vi.fn().mockResolvedValue([]),
      minedSuggestions: vi.fn().mockResolvedValue([]),
      getHistoricalStablePlan: vi.fn().mockResolvedValue(null),
    },
    unifiedOrders: {
      list: vi.fn().mockResolvedValue([]),
      serviceDefinitions: vi.fn().mockResolvedValue([]),
    },
    prescriptions: { byEncounter: vi.fn().mockResolvedValue([]) },
    treatmentTasks: { byEncounter: vi.fn().mockResolvedValue([]) },
    diagnostics: {
      byEncounter: vi.fn().mockResolvedValue([]),
      reportsByEncounter: vi.fn().mockResolvedValue([]),
    },
    followUp: { byEncounter: vi.fn().mockResolvedValue([]) },
    configuration: {
      resolve: vi.fn().mockResolvedValue({
        key: 'outpatient.doctor-workstation.completion-mode',
        value: 'COMBINED_CONFIRMATION',
      }),
    },
    dictionaries: {
      systemEnum: vi.fn().mockResolvedValue({ code: 'TEST', name: '测试', items: [] }),
      applicable: vi.fn().mockResolvedValue([]),
    },
    organization: {
      departments: vi.fn().mockResolvedValue([
        { id: 'dept-1', organizationId: 'org-1', name: '全科医疗科', sdOrgStatus: 'ACTIVE', validFrom: '2020-01-01', validTo: null },
      ]),
    },
    masterData: {
      diseases: vi.fn().mockResolvedValue([{ id: 'catalog-j06900', code: 'J06.900', display: '急性上呼吸道感染',
        systemCode: 'WHO.BD.CS.ICD10', sdDiagnosisDomain: 'WESTERN_MEDICINE', sdStatus: 'ACTIVE',
        effectiveFrom: '2020-01-01', managementPrograms: [] }]),
      searchServices: vi.fn().mockResolvedValue({ content: [] }),
    },
  } as unknown as RhnApi
}

describe('PatientWorkspace ReceptionModeSwitcher & real write-back', () => {
  it('clears the voice session after confirming discard on exit so re-entry starts fresh', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const api = createWorkstationMockApi()
    render(<MemoryRouter><QueryClientProvider client={client}>
      <PatientWorkspace resident={resident} encounterId={encounter.id} entryIntent="EDIT" api={api}
        clinicalContext={clinicalContext} canEdit onBack={vi.fn()} onQueueRefresh={vi.fn().mockResolvedValue(undefined)} />
    </QueryClientProvider></MemoryRouter>)
    await screen.findByTestId('reception-mode-switcher')
    fireEvent.click(screen.getByRole('button', { name: '智能语音接诊' }))
    fireEvent.change(screen.getByPlaceholderText(/输入实际对话内容/), { target: { value: '咽痛干咳两天' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
    fireEvent.click(screen.getByRole('button', { name: '返回标准病历' }))
    const discardDialog = await screen.findByRole('dialog', { name: '放弃本次语音接诊？' })
    fireEvent.click(within(discardDialog).getByRole('button', { name: '放弃并返回' }))
    await screen.findByTestId('reception-mode-switcher')
    fireEvent.click(screen.getByRole('button', { name: '智能语音接诊' }))
    expect(screen.getByText('暂无实时对话记录')).toBeInTheDocument()
    expect(screen.queryByText('咽痛干咳两天', { selector: '.voice-turn-text' })).toBeNull()
  })
  it('renders opaque help panel and writes captured voice + AI findings straight back to standard record', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <PatientWorkspace
            resident={resident}
            encounterId={encounter.id}
            entryIntent="EDIT"
            api={createWorkstationMockApi()}
            clinicalContext={clinicalContext}
            canEdit
            onBack={vi.fn()}
            onQueueRefresh={vi.fn().mockResolvedValue(undefined)}
          />
        </QueryClientProvider>
      </MemoryRouter>
    )

    await screen.findByTestId('reception-mode-switcher')

    // 点击模式说明按钮，确认悬浮 Panel 挂载且无透明遮挡问题
    fireEvent.click(screen.getByRole('button', { name: '接诊模式与快捷键说明' }))
    expect(await screen.findByRole('dialog', { name: '智能语音接诊说明' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '关闭说明' }))

    fireEvent.click(screen.getByRole('button', { name: '智能语音接诊' }))
    expect(await screen.findByTestId('voice-reception-workspace')).toBeInTheDocument()
    expect(screen.queryByTestId('reception-mode-switcher')).toBeNull()

    const input = screen.getByPlaceholderText(/输入实际对话内容/)
    fireEvent.change(input, { target: { value: '咽痛干咳两天，体温38.6度，血压134/82' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))

    // 真实默认防抖窗口 1200ms 后触发 AI 推理并回显诊断候选
    expect((await screen.findAllByText('急性上呼吸道感染', undefined, { timeout: 2500 })).length).toBeGreaterThanOrEqual(1)

    fireEvent.click(screen.getByTestId('voice-finish-writeback'))

    await waitFor(() => expect(screen.queryByTestId('voice-reception-workspace')).toBeNull())
    expect(screen.getByTestId('reception-mode-switcher')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()

    const chiefInput = screen.getByLabelText('主诉') as HTMLTextAreaElement
    await waitFor(() => expect(chiefInput.value).toBe('咽痛干咳 2 天'))
    expect(screen.getAllByText('急性上呼吸道感染').length).toBeGreaterThanOrEqual(1)

    // 回填切回标准模式后，支持只读回看本次语音问诊原文
    fireEvent.click(screen.getByRole('button', { name: /查看本次语音原文/ }))
    const transcriptDialog = await screen.findByRole('dialog', { name: '本次语音问诊原文' })
    expect(within(transcriptDialog).getByText('咽痛干咳两天，体温38.6度，血压134/82')).toBeInTheDocument()
    fireEvent.click(within(transcriptDialog).getByRole('button', { name: '关闭' }))
    expect(screen.queryByRole('dialog', { name: '本次语音问诊原文' })).toBeNull()
  })

  it('keeps floating entry inside PatientWorkspace and swaps ObjectContextBar cleanly with single exit path in voice mode', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    function ShellSlotHarness() {
      return (
        <MemoryRouter>
          <QueryClientProvider client={queryClient}>
            <div data-testid="mock-app-topbar-slot" />
            <FocusLayoutContext.Provider value={{ tabId: '/outpatient/reception', visible: true, setFocus: vi.fn() }}>
              <PatientWorkspace
                resident={resident}
                encounterId={encounter.id}
                entryIntent="EDIT"
                api={createWorkstationMockApi()}
                clinicalContext={clinicalContext}
                canEdit
                onBack={vi.fn()}
                onQueueRefresh={vi.fn().mockResolvedValue(undefined)}
              />
            </FocusLayoutContext.Provider>
          </QueryClientProvider>
        </MemoryRouter>
      )
    }

    render(<ShellSlotHarness />)

    // 入口挂载在医生站工作区内，不应进入门户顶栏
    const switcher = await screen.findByTestId('reception-mode-switcher')
    const topbarSlot = screen.getByTestId('mock-app-topbar-slot')
    expect(within(topbarSlot).queryByTestId('reception-mode-switcher')).toBeNull()
    expect(switcher).toHaveClass('voice-mode-floating-anchor')

    // 标准模式下，患者栏右侧为标准病历操作按钮
    const contextBar = screen.getByLabelText('王明轩业务上下文')
    expect(within(contextBar).getByRole('button', { name: '诊毕' })).toBeInTheDocument()

    // 进入语音模式后：悬浮入口隐藏（仅可通过返回/结束问诊退出），患者栏右侧移除 AI 引擎徽标与长文案，仅留麦克风+操作
    fireEvent.click(within(switcher).getByRole('button', { name: '智能语音接诊' }))
    const voiceWorkspace = await screen.findByTestId('voice-reception-workspace')

    expect(screen.queryByTestId('reception-mode-switcher')).toBeNull()
    expect(within(contextBar).queryByRole('button', { name: '诊毕' })).toBeNull()
    const headerSupport = within(contextBar).getByTestId('voice-header-support')
    expect(within(headerSupport).queryByText(/就绪：可开启/)).toBeNull()
    expect(within(contextBar).getByTestId('voice-header-actions')).toBeInTheDocument()
    expect(within(contextBar).getByTestId('voice-finish-writeback')).toBeInTheDocument()
    expect(within(voiceWorkspace).queryByTestId('voice-header-support')).toBeNull()

    // 点击「返回标准病历」恢复标准工具栏并重新呈现悬浮入口
    fireEvent.click(within(contextBar).getByRole('button', { name: '返回标准病历' }))
    await waitFor(() => expect(screen.queryByTestId('voice-reception-workspace')).toBeNull())
    expect(await screen.findByTestId('reception-mode-switcher')).toBeInTheDocument()
    expect(within(contextBar).getByRole('button', { name: '诊毕' })).toBeInTheDocument()
  })
})
