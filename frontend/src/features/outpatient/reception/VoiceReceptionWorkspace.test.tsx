import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClinicalAiSuggestion } from '../../../shared/api/clinicalAiApi'
import type { Encounter } from '../../../shared/model'
import type { RhnApi } from '../../../shared/rhnApi'
import type { BrowserSpeechRecognitionEvent } from '../../../shared/utils/speechRecognition'
import { ReceptionElapsedBadge } from './ReceptionElapsedBadge'
import { VoiceReceptionWorkspace } from './VoiceReceptionWorkspace'
import type { AiRecordDraftField, ClinicalAiDraftRequest } from '../ai/aiDraftAdapter'
import type { AiOrderReviewCommand } from '../orders/orderDraftTypes'

beforeEach(() => {
  sessionStorage.clear()
  localStorage.removeItem('rhn.voice.autoListen')
})

const baseEncounter: Encounter = {
  id: 'enc-voice-real-1',
  encounterNo: 'ENC20261202009',
  residentId: 'res-voice-real-1',
  organizationId: 'org-1',
  departmentId: 'dept-1',
  status: 'IN_PROGRESS',
  visitType: 'GENERAL',
  chiefComplaint: '',
  registeredAt: '2026-12-02T08:30:00Z',
  diagnoses: [],
  createdAt: '2026-12-02T08:30:00Z',
  updatedAt: '2026-12-02T08:30:00Z',
  version: 1,
} as unknown as Encounter

const mockAiSuggestion: ClinicalAiSuggestion = {
  id: 'sug-real-1',
  status: 'GENERATED',
  contextHash: 'h1',
  clientContextFingerprint: 'fp1',
  provider: 'openai-compatible',
  model: 'qwen-plus',
  promptVersion: 'v1',
  generatedAt: '2026-12-02T08:35:00Z',
  expiresAt: '2026-12-02T09:35:00Z',
  summary: '急性咳嗽伴高热，结合查体建议排查下呼吸道感染',
  recordDraft: {
    chiefComplaint: '咳嗽、咳黄痰伴发热 3 天',
    presentIllness: '患者 3 天前受凉后出现咳嗽、咳黄痰，自测体温最高 39.1℃，伴乏力。',
    physicalExam: '咽红，双下肺呼吸音粗。',
    temperature: 39.1,
    systolic: 152,
    diastolic: 94,
  },
  diagnosisCandidates: [
    { code: 'J20.900', display: '急性支气管炎', type: 'PRIMARY', confidence: 0.78, rationale: '咳嗽伴黄痰及发热' },
  ],
  differentialDiagnoses: [
    { code: 'J18.900', display: '社区获得性肺炎（待排除）', type: 'SECONDARY', confidence: 0.22, rationale: '高热 39.1℃' },
  ],
  missingInformation: ['有无青霉素或头孢类药物过敏史？'],
  safetyAlerts: [{ level: 'WARNING', title: '高热警惕', detail: '体温超过 39℃，注意排除肺炎实变' }],
  recommendedPlans: [],
  treatmentRecommendations: [
    {
      type: 'LABORATORY',
      catalogItemId: 'srv-cbc-1',
      code: 'LAB001',
      name: '血常规+CRP',
      rationale: '明确白细胞及炎症指标',
      purpose: '评估感染情况',
    },
  ],
  disclaimer: '仅供临床辅助参考',
}

function mockApi(aiAvailable = true): RhnApi {
  return {
    masterData: { diseases: vi.fn().mockImplementation(async (code: string) => [{ id: `concept-${code}`, code,
      display: '急性支气管炎', systemCode: 'WHO.BD.CS.ICD10', sdDiagnosisDomain: 'WESTERN_MEDICINE',
      sdStatus: 'ACTIVE', effectiveFrom: '2020-01-01', managementPrograms: [] }]) },
    clinicalAi: {
      capabilities: vi.fn().mockResolvedValue({
        available: aiAvailable,
        mode: aiAvailable ? 'MODEL' : 'DISABLED',
        provider: 'openai-compatible',
        model: 'qwen-plus',
        features: [],
      }),
      generate: vi.fn().mockResolvedValue(mockAiSuggestion),
    },
  } as unknown as RhnApi
}

function renderWorkspace(props: Partial<Parameters<typeof VoiceReceptionWorkspace>[0]> = {}, api = mockApi(true)) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const onApplyDraft = vi.fn((request: ClinicalAiDraftRequest) => request.onReceived?.({
    appliedFields: Object.keys(request.recordDraft ?? {}) as AiRecordDraftField[], appliedDiagnosisCount: request.diagnoses?.length ?? 0,
  }))
  const onApplyOrderReview = vi.fn((command: AiOrderReviewCommand) => command.onReceived?.({
    acceptedKeys: command.items.map(item => `${item.type}:${item.catalogItemId}`), existingKeys: [],
  }))
  const onExitToStandard = vi.fn()
  const onCompletedWriteBack = vi.fn()

  const content = (overrides = props) => (
    <QueryClientProvider client={client}>
      <VoiceReceptionWorkspace
        encounter={baseEncounter}
        departmentName="全科医疗科"
        residentGender="1"
        triageVitals={null}
        allergies={[]}
        api={api}
        aiContext={{
          encounterId: baseEncounter.id,
          residentId: baseEncounter.residentId,
          encounterStatus: 'IN_PROGRESS',
          documentVersion: 1,
          documentStatus: 'NONE',
          structuredContextFingerprint: 's',
          medicationDraftFingerprint: 'm',
          serviceDraftFingerprint: 'sv',
          allergyContextFingerprint: 'a',
          allergyState: 'READY',
          busy: false,
          diagnoses: [],
        }}
        busy={false}
        onApplyDraft={onApplyDraft}
        onApplyOrderReview={onApplyOrderReview}
        onExitToStandard={onExitToStandard}
        onCompletedWriteBack={onCompletedWriteBack}
        {...overrides}
      />
    </QueryClientProvider>
  )
  const view = render(content())

  return { onApplyDraft, onApplyOrderReview, onExitToStandard, onCompletedWriteBack, api, unmount: view.unmount, rerenderWorkspace: (overrides: typeof props) => view.rerender(content(overrides)) }
}

function mockRecognition() {
  class Recognition {
    onstart: (() => void) | null = null
    onend: (() => void) | null = null
    onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null = null
    start() { this.onstart?.() }
    stop = vi.fn()
    results: Array<{ isFinal: boolean; length: number; 0: { transcript: string } }> = []
    say(transcript: string) {
      const resultIndex = this.results.length
      this.results.push({ isFinal: true, length: 1, 0: { transcript } })
      act(() => this.onresult?.({ resultIndex, results: this.results }))
    }
  }
  const recognition = new Recognition()
  vi.stubGlobal('SpeechRecognition', class { constructor() { return recognition } })
  return recognition
}

describe('VoiceReceptionWorkspace (Real Mode)', () => {
  it('corrects equal-length text and an unknown role before the next AI request', async () => {
    const api = mockApi()
    renderWorkspace({ aiDebounceMs: 60000 }, api)
    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalled())
    fireEvent.change(screen.getByPlaceholderText(/输入实际对话内容/), { target: { value: '体温38.6度' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
    fireEvent.click(screen.getByRole('button', { name: '修订第 1 条转写' }))
    const dialog = screen.getByRole('dialog', { name: '修订转写' })
    fireEvent.change(within(dialog).getByLabelText('转写内容'), { target: { value: '体温37.6度' } })
    fireEvent.click(within(dialog).getByRole('combobox', { name: '说话角色' }))
    fireEvent.click(screen.getByRole('option', { name: '未区分角色' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '保存修订' }))
    expect(screen.getByTestId('voice-kpi-temp')).toHaveTextContent('37.6')
    fireEvent.click(screen.getByRole('button', { name: '重新分析' }))
    await waitFor(() => expect(api.clinicalAi.generate).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.clinicalAi.generate).mock.calls[0][1].voiceTranscript).toContain('未区分角色：体温37.6度')
    expect(vi.mocked(api.clinicalAi.generate).mock.calls[0][1].voiceTranscript).not.toContain('38.6')
  })

  it('keeps manually edited fields through subsequent AI analysis and recovery', async () => {
    const api = mockApi()
    const h = renderWorkspace({ aiDebounceMs: 60000 }, api)
    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalled())
    fireEvent.change(screen.getByPlaceholderText(/输入实际对话内容/), { target: { value: '咳嗽三天' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
    fireEvent.click(screen.getByRole('button', { name: '编辑病历草稿' }))
    const dialog = screen.getByRole('dialog', { name: '病历草稿与字段保护' })
    fireEvent.change(within(dialog).getByLabelText('主诉'), { target: { value: '医生修订主诉' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存草稿修改' }))
    fireEvent.click(screen.getByRole('button', { name: '重新分析' }))
    await screen.findByText('血常规+CRP')
    expect(screen.getByText('医生修订主诉', { selector: '.voice-chief-card strong' })).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText(/输入实际对话内容/), { target: { value: '未提交补充内容' } })
    h.unmount()
    renderWorkspace({}, api)
    expect(screen.getByText('医生修订主诉', { selector: '.voice-chief-card strong' })).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/输入实际对话内容/)).toHaveValue('未提交补充内容')
    expect(screen.getByText('咳嗽三天', { selector: '.voice-turn-text' })).toBeInTheDocument()
  })

  it('retains the session on order failure and leaves only after a successful retry receipt', async () => {
    const api = mockApi()
    let attempts = 0
    const applyOrder = vi.fn((command: AiOrderReviewCommand) => {
      if (++attempts === 1) command.onFailed?.('目录暂不可用')
      else command.onReceived?.({ acceptedKeys: ['LABORATORY:srv-cbc-1'], existingKeys: [] })
    })
    const h = renderWorkspace({ aiDebounceMs: 60000, onApplyOrderReview: applyOrder }, api)
    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalled())
    fireEvent.change(screen.getByPlaceholderText(/输入实际对话内容/), { target: { value: '咳嗽三天' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
    fireEvent.click(screen.getByTestId('voice-finish-writeback'))
    expect(await screen.findByText(/病历草稿已接收；医嘱尚未全部带入/)).toBeInTheDocument()
    expect(h.onCompletedWriteBack).not.toHaveBeenCalled()
    expect(sessionStorage.length).toBeGreaterThan(0)
    fireEvent.click(screen.getByTestId('voice-finish-writeback'))
    await waitFor(() => expect(h.onCompletedWriteBack).toHaveBeenCalledOnce())
    expect(sessionStorage.length).toBe(0)
  })
  it('waits for browser speech to end before write-back and ignores old recognition callbacks', async () => {
    const recognition = mockRecognition()
    try {
      const { rerenderWorkspace } = renderWorkspace({}, mockApi(false))
      fireEvent.click(screen.getByRole('button', { name: '开始拾音' }))
      const event: BrowserSpeechRecognitionEvent = { resultIndex: 0, results: [{ isFinal: true, length: 1, 0: { transcript: '咳嗽已经三天' } }] }
      act(() => recognition.onresult?.(event))
      expect(screen.getByTestId('voice-finish-writeback')).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: '暂停拾音' }))
      expect(recognition.stop).toHaveBeenCalled()
      expect(screen.getByTestId('voice-finish-writeback')).toBeDisabled()
      act(() => recognition.onend?.())
      expect(screen.getByTestId('voice-finish-writeback')).toBeEnabled()
      rerenderWorkspace({ encounter: { ...baseEncounter, id: 'enc-other' }, aiContext: null })
      act(() => recognition.onresult?.(event))
      expect(screen.getByText('暂无实时对话记录')).toBeInTheDocument()
    } finally { vi.unstubAllGlobals() }
  })
  it('shows failures as dismissible toast feedback without a persistent banner', async () => {
    const api = mockApi()
    vi.mocked(api.clinicalAi.generate).mockRejectedValue(new Error('分析暂不可用'))
    renderWorkspace({ aiDebounceMs: 10 }, api)
    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalled())
    fireEvent.change(screen.getByPlaceholderText(/输入实际对话内容/), { target: { value: '咳嗽已经三天' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveClass('ui-toast')
    fireEvent.click(screen.getByRole('button', { name: '关闭提示' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('咳嗽已经三天', { selector: '.voice-turn-text' })).toBeInTheDocument()
  })

  it('analyzes the last short correction before writing back and preserves unchecked selections', async () => {
    const api = mockApi()
    const { onApplyDraft, onApplyOrderReview } = renderWorkspace({ aiDebounceMs: 20 }, api)
    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalled())
    const input = screen.getByPlaceholderText(/输入实际对话内容/)
    fireEvent.change(input, { target: { value: '咳嗽三天伴有发热' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
    await screen.findByText('血常规+CRP')
    fireEvent.click(screen.getByRole('button', { name: '血常规+CRP' }))
    fireEvent.click(screen.getByRole('button', { name: '急性支气管炎' }))
    fireEvent.change(input, { target: { value: '两天' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
    vi.mocked(api.clinicalAi.generate).mockResolvedValueOnce({ ...mockAiSuggestion, recordDraft: { chiefComplaint: '咳嗽两天' } })
    fireEvent.click(screen.getByTestId('voice-finish-writeback'))
    await waitFor(() => expect(onApplyDraft).toHaveBeenCalledTimes(1))
    expect(api.clinicalAi.generate).toHaveBeenCalledTimes(2)
    expect(onApplyDraft.mock.calls[0][0].recordDraft?.chiefComplaint).toBe('咳嗽两天')
    expect(onApplyDraft.mock.calls[0][0].diagnoses).toEqual([])
    expect(onApplyOrderReview).not.toHaveBeenCalled()
  })

  it('keeps captured data on final analysis failure and blocks unsubmitted input', async () => {
    const api = mockApi()
    const { onApplyDraft } = renderWorkspace({ aiDebounceMs: 60000 }, api)
    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalled())
    const input = screen.getByPlaceholderText(/输入实际对话内容/)
    fireEvent.change(input, { target: { value: '咳嗽三天伴有发热' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
    fireEvent.change(input, { target: { value: '还有胸闷' } })
    fireEvent.click(screen.getByTestId('voice-finish-writeback'))
    expect(await screen.findByText(/还有未加入对话的内容/)).toBeInTheDocument()
    expect(api.clinicalAi.generate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
    vi.mocked(api.clinicalAi.generate).mockRejectedValueOnce(new Error('最终分析失败'))
    fireEvent.click(screen.getByTestId('voice-finish-writeback'))
    expect(await screen.findByText('最终分析失败')).toBeInTheDocument()
    expect(onApplyDraft).not.toHaveBeenCalled()
    expect(screen.getByText('还有胸闷', { selector: '.voice-turn-text' })).toBeInTheDocument()
  })

  it('clears patient-specific input and rejects late AI results on encounter change', async () => {
    const api = mockApi()
    let resolve!: (value: ClinicalAiSuggestion) => void
    vi.mocked(api.clinicalAi.generate).mockImplementation(() => new Promise(done => { resolve = done }))
    const { rerenderWorkspace } = renderWorkspace({ aiDebounceMs: 10 }, api)
    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalled())
    fireEvent.change(screen.getByPlaceholderText(/输入实际对话内容/), { target: { value: '咳嗽已经三天' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
    await waitFor(() => expect(api.clinicalAi.generate).toHaveBeenCalled())
    fireEvent.change(screen.getByPlaceholderText(/输入实际对话内容/), { target: { value: '旧患者尚未提交的口述' } })
    rerenderWorkspace({ encounter: { ...baseEncounter, id: 'enc-other' }, aiContext: null })
    await act(async () => { resolve(mockAiSuggestion) })
    expect(screen.getByPlaceholderText(/输入实际对话内容/)).toHaveValue('')
    expect(screen.getByText('暂无实时对话记录')).toBeInTheDocument()
    expect(screen.queryByText('急性支气管炎')).toBeNull()
  })

  it('displays filtered clinical inquiry hints as read-only guidance without injecting them into physical exam or turns', async () => {
    const api = mockApi(true)
    vi.mocked(api.clinicalAi.generate).mockResolvedValueOnce({
      ...mockAiSuggestion, expiresAt: new Date(0).toISOString(),
      missingInformation: [
        '补充既往史及长期用药情况',
        '补充诊疗计划和随访安排',
        '有无青霉素或头孢类药物过敏史？',
        '痰液颜色及痰量如何？',
        '起病前有无受凉或接触呼吸道感染患者？',
        '是否伴有胸闷气促？',
      ],
    })
    const { onApplyDraft } = renderWorkspace({ aiDebounceMs: 10 }, api)
    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalled())
    fireEvent.change(screen.getByPlaceholderText(/输入实际对话内容/), { target: { value: '咳嗽已经三天' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
    expect(await screen.findByText('有无青霉素或头孢类药物过敏史？')).toBeInTheDocument()
    expect(screen.getByText('痰液颜色及痰量如何？')).toBeInTheDocument()
    expect(screen.getByText('起病前有无受凉或接触呼吸道感染患者？')).toBeInTheDocument()
    expect(screen.queryByText('是否伴有胸闷气促？')).toBeNull()
    expect(screen.queryByText('补充诊疗计划和随访安排')).toBeNull()
    expect(screen.queryByRole('button', { name: '有无青霉素或头孢类药物过敏史？' })).toBeNull()
    vi.mocked(api.clinicalAi.generate).mockResolvedValue({ ...mockAiSuggestion, recordDraft: {} })
    fireEvent.click(screen.getByTestId('voice-finish-writeback'))
    await waitFor(() => expect(onApplyDraft).toHaveBeenCalledTimes(1))
    // The final model returned no exam. Neither an earlier AI guess nor inquiry hints are evidence.
    expect(vi.mocked(api.clinicalAi.generate).mock.calls[1][1].draft.physicalExam).toBeFalsy()
    expect(onApplyDraft.mock.calls[0][0].recordDraft?.physicalExam).toBeUndefined()
    expect(onApplyDraft.mock.calls[0][0].recordDraft?.presentIllness).toBe('咳嗽已经三天')
  })
  it('starts empty without hardcoded demo content when no triage vitals or conversation exist', () => {
    renderWorkspace({}, mockApi(false))
    expect(screen.getByTestId('voice-kpi-temp')).toHaveTextContent('待采集')
    expect(screen.getByTestId('voice-kpi-hr')).toHaveTextContent('待采集')
    expect(screen.getByText('暂无实时对话记录')).toBeInTheDocument()
    expect(screen.getByText('等待捕获患者主诉…')).toBeInTheDocument()
    expect(screen.getByTestId('voice-finish-writeback')).toBeDisabled()
  })

  it('extracts vitals & spatial anatomy live, syncs real AI suggestions, and writes back directly', async () => {
    const api = mockApi(true)
    const { onApplyDraft, onApplyOrderReview, onCompletedWriteBack } = renderWorkspace({ aiDebounceMs: 30 }, api)

    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalledTimes(1))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15))
    })

    const input = screen.getByPlaceholderText(/输入实际对话内容/)
    fireEvent.change(input, { target: { value: '咳嗽三天咳黄痰，体温39.1度，血压152/94' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))

    expect(screen.getByTestId('voice-kpi-temp')).toHaveTextContent('39.1')
    expect(screen.getByTestId('voice-kpi-bp')).toHaveTextContent('152/94')
    expect(screen.getByTestId('body-callout-callout-throat')).toBeInTheDocument()

    await waitFor(() => expect(api.clinicalAi.generate).toHaveBeenCalledTimes(1))
    expect((await screen.findAllByText('急性支气管炎')).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('血常规+CRP')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('voice-finish-writeback'))
    await waitFor(() => expect(onApplyDraft).toHaveBeenCalledTimes(1))
    expect(onCompletedWriteBack).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()

    const draftArg = onApplyDraft.mock.calls[0][0]
    expect(draftArg.recordDraft?.chiefComplaint).toBe('咳嗽、咳黄痰伴发热 3 天')
    expect(draftArg.recordDraft?.temperature).toBe(39.1)
    expect(draftArg.diagnoses?.[0].display).toBe('急性支气管炎')
    expect(onApplyOrderReview).toHaveBeenCalledTimes(1)
    expect(onApplyOrderReview.mock.calls[0][0].skipAutoReview).toBe(true)
  })

  it('skips short utterances and coalesces rapid turns inside the debounce window', async () => {
    const api = mockApi(true)
    renderWorkspace({ aiDebounceMs: 80 }, api)

    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalledTimes(1))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15))
    })

    const input = screen.getByPlaceholderText(/输入实际对话内容/)
    const submitBtn = screen.getByRole('button', { name: '记为患者口述' })

    // 不足 4 字的寒暄短句不触发 AI 请求
    fireEvent.change(input, { target: { value: '你好' } })
    fireEvent.click(submitBtn)
    await new Promise((resolve) => setTimeout(resolve, 120))
    expect(api.clinicalAi.generate).not.toHaveBeenCalled()

    // 防抖窗口内连续录入两句，合并为 1 次 AI 推理调用
    fireEvent.change(input, { target: { value: '咳嗽三天了' } })
    fireEvent.click(submitBtn)
    fireEvent.change(input, { target: { value: '还伴发热38.6度' } })
    fireEvent.click(submitBtn)

    await waitFor(() => expect(api.clinicalAi.generate).toHaveBeenCalledTimes(1), { timeout: 1000 })
    const generateMock = api.clinicalAi.generate as ReturnType<typeof vi.fn>
    const inputArg = generateMock.mock.calls[0][1]
    expect(inputArg.voiceTranscript).toContain('咳嗽三天了')
    expect(inputArg.voiceTranscript).toContain('还伴发热38.6度')
  })

  it('queues live follow-up in single-flight mode without parentSuggestionId and aborts on explicit manual re-analysis', async () => {
    const pendingResolvers: Array<(value: ClinicalAiSuggestion) => void> = []
    const capturedSignals: Array<AbortSignal | undefined> = []
    const api = mockApi(true)
    ;(api.clinicalAi.generate as ReturnType<typeof vi.fn>).mockImplementation(
      (_encounterId: string, _input: unknown, signal?: AbortSignal) => {
        capturedSignals.push(signal)
        return new Promise<ClinicalAiSuggestion>((resolve) => {
          pendingResolvers.push(resolve)
        })
      },
    )

    renderWorkspace({ aiDebounceMs: 20 }, api)
    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalledTimes(1))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15))
    })

    const input = screen.getByPlaceholderText(/输入实际对话内容/)
    const submitBtn = screen.getByRole('button', { name: '记为患者口述' })
    fireEvent.change(input, { target: { value: '胸闷咳嗽两天，体温38.5度' } })
    fireEvent.click(submitBtn)

    await waitFor(() => expect(capturedSignals).toHaveLength(1))
    expect(capturedSignals[0]?.aborted).toBe(false)

    // 第 1 个请求在途时录入新口述：单飞模式不打断第 1 个请求，而是排队等待其返回后再续发第 2 轮
    fireEvent.change(input, { target: { value: '还伴明显呼吸困难三天' } })
    fireEvent.click(submitBtn)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40))
    })
    expect(capturedSignals).toHaveLength(1)
    expect(capturedSignals[0]?.aborted).toBe(false)

    await act(async () => {
      pendingResolvers[0](mockAiSuggestion)
      await Promise.resolve()
    })
    expect((await screen.findAllByText('急性支气管炎')).length).toBeGreaterThanOrEqual(1)

    await waitFor(() => expect(capturedSignals).toHaveLength(2))
    expect(vi.mocked(api.clinicalAi.generate).mock.calls[1][1].parentSuggestionId).toBeUndefined()

    // 医生主动点击「重新分析」时立即中断第 2 个在途请求，并丢弃迟到的旧响应
    fireEvent.click(screen.getByRole('button', { name: '重新分析' }))
    await waitFor(() => expect(capturedSignals).toHaveLength(3))
    expect(capturedSignals[1]?.aborted).toBe(true)
    expect(capturedSignals[2]?.aborted).toBe(false)

    await act(async () => {
      pendingResolvers[2]({ ...mockAiSuggestion, id: 'sug-fresh-3' })
      await Promise.resolve()
    })
    await act(async () => {
      pendingResolvers[1]({
        ...mockAiSuggestion,
        id: 'sug-stale-2',
        diagnosisCandidates: [{ code: 'J00.000', display: '陈旧诊断不应覆盖', type: 'PRIMARY', confidence: 0.5, rationale: '' }],
      })
      await Promise.resolve()
    })
    expect(screen.queryByText('陈旧诊断不应覆盖')).toBeNull()
    expect(screen.getAllByText('急性支气管炎').length).toBeGreaterThanOrEqual(1)
  })

  it('detects chronic refill scene from history, allows primary diagnosis switching, and edits/clears vitals in draft dialog', async () => {
    const api = mockApi(true)
    const historyEncounter = {
      ...baseEncounter,
      id: 'enc-history-htn',
      status: 'COMPLETED',
      registeredAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
      diagnoses: [{ code: 'I10.x00', display: '原发性高血压', type: 'PRIMARY' }],
    } as unknown as Encounter

    const { onApplyDraft } = renderWorkspace({
      aiDebounceMs: 60000,
      historyEncounters: [historyEncounter],
    }, api)
    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalled())

    // 慢病配药场景被自动识别，并在 AI 请求中携带 receptionScene 与 receptionSceneContext
    const input = screen.getByPlaceholderText(/输入实际对话内容/)
    fireEvent.change(input, { target: { value: '来开降压药，体温38.5度' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
    fireEvent.click(screen.getByRole('button', { name: '重新分析' }))

    await waitFor(() => expect(api.clinicalAi.generate).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.clinicalAi.generate).mock.calls[0][1].receptionScene).toBe('CHRONIC_REFILL')
    expect(vi.mocked(api.clinicalAi.generate).mock.calls[0][1].receptionSceneContext?.selectedConditions).toContain('高血压')

    // 勾选第 2 条诊断并设为主诊断
    fireEvent.click(screen.getByRole('button', { name: '社区获得性肺炎（待排除）' }))
    fireEvent.click(screen.getByRole('button', { name: '设为主诊断' }))

    // 在草稿弹窗清空体温并保护，确认回填通过 clearRecordFields 清理体温
    fireEvent.click(screen.getByRole('button', { name: '编辑病历草稿' }))
    const dialog = screen.getByRole('dialog', { name: '病历草稿与字段保护' })
    fireEvent.change(within(dialog).getByLabelText('体温（℃）'), { target: { value: '' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存草稿修改' }))

    fireEvent.click(screen.getByTestId('voice-finish-writeback'))
    await waitFor(() => expect(onApplyDraft).toHaveBeenCalledTimes(1))
    expect(onApplyDraft.mock.calls[0][0].diagnoses?.[0].code).toBe('J18.900')
    expect(onApplyDraft.mock.calls[0][0].diagnoses?.[0].type).toBe('PRIMARY')
    expect(onApplyDraft.mock.calls[0][0].clearRecordFields).toContain('temperature')
    expect(onApplyDraft.mock.calls[0][0].recordDraft?.temperature).toBeUndefined()
  })

  it('isolates the 1-second timer tick inside ReceptionElapsedBadge', () => {
    vi.useFakeTimers()
    try {
      const { rerender } = render(<ReceptionElapsedBadge encounterId="enc-timer-1" listening={false} />)
      expect(screen.getByText('就绪 · 00:00')).toBeInTheDocument()

      act(() => {
        vi.advanceTimersByTime(1100)
      })
      expect(screen.getByText('就绪 · 00:01')).toBeInTheDocument()

      rerender(<ReceptionElapsedBadge encounterId="enc-timer-2" listening />)
      expect(screen.getByText('LIVE · 00:00')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('locks body profile to patient demographics and allows interactive dental dentition switching', () => {
    renderWorkspace({ residentGender: '2', residentBirthDate: '1992-05-01' }, mockApi(false))

    expect(screen.getByTestId('body-profile-locked')).toHaveTextContent('患者模型：女性')
    expect(screen.queryByRole('group', { name: '人物形象切换' })).toBeNull()

    fireEvent.click(screen.getByRole('radio', { name: '口腔牙床' }))
    expect(screen.queryByTestId('tooth-hotspot-55')).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: '混合牙(双弓)' }))
    expect(screen.getByTestId('tooth-hotspot-55')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: '乳牙(20)' }))
    expect(screen.queryByTestId('tooth-hotspot-16')).toBeNull()
    expect(screen.getByTestId('tooth-hotspot-55')).toBeInTheDocument()
  })

  it('skips greeting-only speech questions for auto AI, shows ApiError message with retry, and auto-switches body and dental forms', async () => {
    class Recognition {
      continuous = false
      interimResults = false
      lang = ''
      maxAlternatives = 1
      onstart: (() => void) | null = null
      onend: (() => void) | null = null
      onerror = null
      onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null = null
      start() { this.onstart?.() }
      stop = vi.fn()
    }
    let recognition!: Recognition
    vi.stubGlobal('SpeechRecognition', class extends Recognition {
      constructor() { super(); recognition = this }
    })
    try {
      const api = mockApi(true)
      vi.mocked(api.clinicalAi.generate).mockRejectedValueOnce({ code: 'AI_TIMEOUT', message: '模型服务响应超时' })
      renderWorkspace({ aiDebounceMs: 20 }, api)
      await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalled())

      fireEvent.click(screen.getByRole('button', { name: '开始拾音' }))
      act(() => recognition.onresult?.({
        resultIndex: 0,
        results: [{ isFinal: true, length: 1, 0: { transcript: '您好，请问今天哪里不舒服？' } }],
      }))
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)) })
      expect(api.clinicalAi.generate).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('button', { name: '暂停拾音' }))
      act(() => recognition.onend?.())

      const input = screen.getByPlaceholderText(/输入实际对话内容/)
      const submitBtn = screen.getByRole('button', { name: '记为患者口述' })

      fireEvent.change(input, { target: { value: '腰部扭伤腰痛三天，体温37.6℃' } })
      fireEvent.click(submitBtn)
      expect(screen.queryByText('口腔牙体')).toBeNull()
      expect(screen.getByTestId('body-hotspot-lower_back')).toBeInTheDocument()
      expect(screen.getByTestId('body-callout-callout-lower_back')).toBeInTheDocument()

      expect(await screen.findByText('模型服务响应超时')).toBeInTheDocument()
      expect(screen.getByText('分析失败')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '重试分析' })).toBeInTheDocument()

      fireEvent.change(input, { target: { value: '右膝盖疼痛两天' } })
      fireEvent.click(submitBtn)
      expect(screen.getByTestId('body-hotspot-lower_limbs')).toBeInTheDocument()

      fireEvent.change(input, { target: { value: '乳牙55号牙痛两天' } })
      fireEvent.click(submitBtn)
      expect(screen.getByTestId('tooth-hotspot-55')).toBeInTheDocument()
      expect(screen.queryByTestId('tooth-hotspot-16')).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('uses light green safe styling for normal measured vitals and streamlines right-column diagnostic summary', async () => {
    const api = mockApi(true)
    renderWorkspace({
      aiDebounceMs: 20,
      triageVitals: { pulseRate: 78, systolic: 120, diastolic: 78 },
    }, api)
    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalled())

    const hrTile = screen.getByTestId('voice-kpi-hr')
    const bpTile = screen.getByTestId('voice-kpi-bp')
    const spo2Tile = screen.getByTestId('voice-kpi-spo2')
    expect(hrTile).toHaveClass('is-safe')
    expect(bpTile).toHaveClass('is-safe')
    expect(within(hrTile).getByText('平稳')).toHaveClass('ui-badge--success')
    expect(within(spo2Tile).getByText('待采集')).toHaveClass('ui-badge--neutral')

    expect(screen.queryByText('临床风险提示')).toBeNull()
    expect(screen.queryByText('病历草稿预览')).toBeNull()

    const input = screen.getByPlaceholderText(/输入实际对话内容/)
    fireEvent.change(input, { target: { value: '咳嗽三天伴黄痰' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))

    expect(await screen.findByText('78%')).toBeInTheDocument()
    expect(screen.queryByText(/AI 参考置信度/)).toBeNull()
    expect(screen.getByText('检验')).toBeInTheDocument()
    expect(screen.queryByText('高热警惕')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '临床提醒（1 条）' }))
    const guardrailDialog = await screen.findByRole('dialog', { name: '临床提醒列表' })
    expect(within(guardrailDialog).getByText('高热警惕')).toBeInTheDocument()
  })

  it('hides idle ready timer badge and keeps body/dental unselected on initial clean visit', () => {
    renderWorkspace({}, mockApi(false))

    expect(screen.queryByText(/就绪 · /)).toBeNull()
    expect(screen.getByText('待定位')).toBeInTheDocument()
    expect(screen.getByTestId('body-hotspot-lungs')).not.toHaveClass('is-active')

    fireEvent.click(screen.getByRole('radio', { name: '口腔牙床' }))
    expect(screen.getByText('待定位')).toBeInTheDocument()
    expect(screen.getByTestId('tooth-hotspot-16')).not.toHaveClass('is-active')
  })

  it('persists auto-listen switch and automatically starts speech on re-entry without restarting after pause', async () => {
    class Recognition {
      continuous = false
      interimResults = false
      lang = ''
      maxAlternatives = 1
      onstart: (() => void) | null = null
      onend: (() => void) | null = null
      onerror = null
      onresult = null
      start = vi.fn(() => { this.onstart?.() })
      stop = vi.fn(() => { this.onend?.() })
    }
    const instances: Recognition[] = []
    vi.stubGlobal('SpeechRecognition', class extends Recognition {
      constructor() { super(); instances.push(this) }
    })
    try {
      const first = renderWorkspace({}, mockApi(false))
      await waitFor(() => expect(first.api.clinicalAi.capabilities).toHaveBeenCalled())
      await act(async () => {})
      expect(instances).toHaveLength(0)

      const autoSwitch = screen.getByRole('switch', { name: '自动拾音' })
      expect(autoSwitch).toHaveAttribute('aria-checked', 'false')
      fireEvent.click(autoSwitch)
      expect(localStorage.getItem('rhn.voice.autoListen')).toBe('1')
      expect(instances).toHaveLength(0)
      first.unmount()

      renderWorkspace({}, mockApi(false))
      await waitFor(() => expect(instances).toHaveLength(1))
      expect(instances[0].start).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: '暂停拾音' })).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: '暂停拾音' }))
      await waitFor(() => expect(screen.getByRole('button', { name: '开始拾音' })).toBeInTheDocument())
      expect(instances[0].start).toHaveBeenCalledTimes(1)

      const bailianApi = mockApi(true)
      vi.mocked(bailianApi.clinicalAi.capabilities).mockResolvedValue({
        available: true,
        mode: 'MODEL',
        provider: 'openai-compatible',
        model: 'qwen-plus',
        features: ['REALTIME_SPEECH'],
        message: 'ok',
      })
      bailianApi.clinicalAi.startRealtimeSpeech = vi.fn().mockResolvedValue({ sessionId: 'rt-auto-1' })
      bailianApi.clinicalAi.realtimeSpeechAudio = vi.fn().mockResolvedValue({ events: [], closed: true })
      bailianApi.clinicalAi.cancelRealtimeSpeech = vi.fn().mockResolvedValue(undefined)
      vi.stubGlobal('AudioContext', class { close = vi.fn().mockResolvedValue(undefined) })
      vi.stubGlobal('navigator', {
        mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
      })

      renderWorkspace({}, bailianApi)
      await waitFor(() => expect(bailianApi.clinicalAi.startRealtimeSpeech).toHaveBeenCalledTimes(1))
      expect(instances).toHaveLength(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('confirms discarding non-empty voice session on exit and exits immediately when empty', () => {
    const emptyExit = renderWorkspace({}, mockApi(false))
    fireEvent.click(screen.getByRole('button', { name: '返回标准病历' }))
    expect(screen.queryByRole('dialog', { name: '放弃本次语音接诊？' })).toBeNull()
    expect(emptyExit.onExitToStandard).toHaveBeenCalledTimes(1)
    emptyExit.unmount()

    const { onExitToStandard } = renderWorkspace({}, mockApi(false))
    fireEvent.change(screen.getByPlaceholderText(/输入实际对话内容/), { target: { value: '咳嗽三天伴低热' } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
    expect(sessionStorage.length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: '返回标准病历' }))
    const dialog = screen.getByRole('dialog', { name: '放弃本次语音接诊？' })
    expect(onExitToStandard).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: '继续接诊' }))
    expect(screen.queryByRole('dialog', { name: '放弃本次语音接诊？' })).toBeNull()
    expect(screen.getByText('咳嗽三天伴低热', { selector: '.voice-turn-text' })).toBeInTheDocument()
    expect(onExitToStandard).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '返回标准病历' }))
    const confirmDialog = screen.getByRole('dialog', { name: '放弃本次语音接诊？' })
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '放弃并返回' }))
    expect(onExitToStandard).toHaveBeenCalledTimes(1)
    expect(sessionStorage.length).toBe(0)
  })

  it('defaults to dialogue summary view, expands linked raw turns, and switches to raw transcript view', async () => {
    const api = mockApi(true)
    const summarizeDialogue = vi.fn().mockImplementation(async (_encId: string, req: { newTurns: Array<{ id: string; timestamp?: string }> }) => ({
      provider: 'openai-compatible',
      model: 'qwen-plus',
      items: [
        {
          speaker: 'DOCTOR',
          summary: '询问疼痛部位及伴随症状',
          sourceTurnIds: [req.newTurns[0].id],
          timestamp: req.newTurns[0].timestamp,
        },
        {
          speaker: 'PATIENT',
          summary: '右侧臀部疼痛放射至右下肢伴轻度麻木3～4天',
          sourceTurnIds: [req.newTurns[0].id],
          timestamp: req.newTurns[0].timestamp,
        },
      ],
    }))
    api.clinicalAi.summarizeDialogue = summarizeDialogue

    renderWorkspace({ aiDebounceMs: 10 }, api)
    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalled())

    fireEvent.change(screen.getByPlaceholderText(/输入实际对话内容/), {
      target: { value: '右边啊，右这屁股这里一直到腿上脚上都胀，麻有一点，就这三四天' },
    })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))

    await waitFor(() => expect(summarizeDialogue).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('右侧臀部疼痛放射至右下肢伴轻度麻木3～4天')).toBeInTheDocument()
    expect(screen.getByText('询问疼痛部位及伴随症状')).toBeInTheDocument()
    // 原话默认收起
    expect(screen.queryByText(/右边啊，右这屁股这里/)).toBeNull()

    // 展开原话
    const expandButtons = screen.getAllByRole('button', { name: '原话' })
    fireEvent.click(expandButtons[0])
    expect(screen.getByText(/右边啊，右这屁股这里/)).toBeInTheDocument()

    // 切换到原始转写视图
    fireEvent.click(screen.getByRole('radio', { name: '原始转写' }))
    expect(screen.queryByText('右侧臀部疼痛放射至右下肢伴轻度麻木3～4天')).toBeNull()
    expect(screen.getByText(/右边啊，右这屁股这里/)).toBeInTheDocument()
  })

  it('offers one-click laterality confirmation when dialogue mentions both left and right sides', async () => {
    const api = mockApi(false)
    renderWorkspace({}, api)

    fireEvent.change(screen.getByPlaceholderText(/输入实际对话内容/), {
      target: { value: '右边屁股疼，就左边这半边拉着痛' },
    })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))

    const confirmGroup = await screen.findByRole('group', { name: '患侧歧义快捷确认' })
    expect(within(confirmGroup).getByRole('button', { name: '左侧' })).toBeInTheDocument()
    expect(within(confirmGroup).getByRole('button', { name: '右侧' })).toBeInTheDocument()
    expect(within(confirmGroup).getByRole('button', { name: '双侧' })).toBeInTheDocument()

    fireEvent.click(within(confirmGroup).getByRole('button', { name: '右侧' }))
    expect(screen.queryByRole('group', { name: '患侧歧义快捷确认' })).toBeNull()
    expect(screen.getByText('已确认患侧：右侧')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重选' }))
    expect(screen.getByRole('group', { name: '患侧歧义快捷确认' })).toBeInTheDocument()
  })
})

describe('voice analysis and final review', () => {
  async function ready(api: RhnApi, aiDebounceMs = 20) {
    const h = renderWorkspace({ aiDebounceMs }, api)
    await waitFor(() => expect(api.clinicalAi.capabilities).toHaveBeenCalled())
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    return h
  }
  function append(text: string) {
    fireEvent.change(screen.getByPlaceholderText(/输入实际对话内容/), { target: { value: text } })
    fireEvent.click(screen.getByRole('button', { name: '记为患者口述' }))
  }

  it('previews streamed fields without adopting them and joins exactly the running snapshot at writeback', async () => {
    const api = mockApi()
    vi.mocked(api.clinicalAi.capabilities).mockResolvedValue({ available: true, mode: 'MODEL', provider: 'test', message: '', features: ['STREAMING_DRAFT'] })
    let finish!: (suggestion: ClinicalAiSuggestion) => void
    api.clinicalAi.generateStream = vi.fn((_encounter, _input, _signal, delta) => {
      delta('{"recordDraft":{"chiefComplaint":"临时预览内容"')
      return new Promise<ClinicalAiSuggestion>(resolve => { finish = resolve })
    })
    const h = await ready(api)
    append('这两天一直咳嗽')
    expect(await screen.findByLabelText('病历草稿预览')).toHaveTextContent('临时预览内容')
    expect(Object.values(sessionStorage).join('')).not.toContain('临时预览内容')
    fireEvent.click(screen.getByTestId('voice-finish-writeback'))
    expect(h.onApplyDraft).not.toHaveBeenCalled()
    await act(async () => { finish(mockAiSuggestion) })
    await waitFor(() => expect(h.onCompletedWriteBack).toHaveBeenCalledOnce())
    expect(api.clinicalAi.generateStream).toHaveBeenCalledOnce()
    expect(api.clinicalAi.generate).not.toHaveBeenCalled()
    expect(h.onApplyDraft.mock.calls[0][0].recordDraft?.chiefComplaint).toBe(mockAiSuggestion.recordDraft.chiefComplaint)
    expect(screen.queryByLabelText('病历草稿预览')).toBeNull()
  })

  it('does not automatically issue a second model call on stream failure and clears the preview', async () => {
    const api = mockApi()
    vi.mocked(api.clinicalAi.capabilities).mockResolvedValue({ available: true, mode: 'MODEL', provider: 'test', message: '', features: ['STREAMING_DRAFT'] })
    api.clinicalAi.generateStream = vi.fn(async (_encounter, _input, _signal, delta) => {
      delta('{"recordDraft":{"chiefComplaint":"断流草稿"')
      throw new Error('模拟断流')
    })
    const h = await ready(api)
    append('咳嗽两天伴发热')
    expect(await screen.findByText('模拟断流')).toBeInTheDocument()
    expect(api.clinicalAi.generateStream).toHaveBeenCalledOnce()
    expect(api.clinicalAi.generate).not.toHaveBeenCalled()
    expect(screen.queryByText(/断流草稿/)).toBeNull()
    expect(h.onApplyDraft).not.toHaveBeenCalled()
  })

  it('backs off once after summary failure, preserves raw text and accepts a new batch', async () => {
    const api = mockApi(false)
    api.clinicalAi.summarizeDialogue = vi.fn().mockRejectedValueOnce(new Error('断开')).mockRejectedValueOnce(new Error('断开'))
      .mockResolvedValue({ items: [], provider: 'test' })
    vi.mocked(api.clinicalAi.capabilities).mockResolvedValue({ available: true, mode: 'MODEL', provider: 'test', message: '', features: [] })
    await ready(api)
    vi.useFakeTimers()
    try {
      append('出现咳嗽两天')
      await act(() => vi.advanceTimersByTimeAsync(1499))
      expect(api.clinicalAi.summarizeDialogue).toHaveBeenCalledTimes(1)
      await act(() => vi.advanceTimersByTimeAsync(15000))
      expect(api.clinicalAi.summarizeDialogue).toHaveBeenCalledTimes(2)
      append('补充刚才的信息')
      await act(() => vi.advanceTimersByTimeAsync(2000))
      expect(api.clinicalAi.summarizeDialogue).toHaveBeenCalledTimes(3)
      expect(vi.mocked(api.clinicalAi.summarizeDialogue).mock.calls[2][1].newTurns.map(turn => turn.text)).toEqual(['补充刚才的信息'])
      expect(screen.getByText('补充刚才的信息', { selector: '.voice-turn-text' })).toBeInTheDocument()
      expect(screen.getByText('出现咳嗽两天', { selector: '.voice-turn-text' })).toBeInTheDocument()
    } finally { vi.useRealTimers() }
  })

  it('sends the selected scene immediately and excludes prior unconfirmed suggestions', async () => {
    const api = mockApi()
    await ready(api)
    append('咳嗽两天')
    await screen.findByText('血常规+CRP')
    fireEvent.click(screen.getByText('慢病配药'))
    await waitFor(() => expect(api.clinicalAi.generate).toHaveBeenCalledTimes(2))
    const [, request, , trace] = vi.mocked(api.clinicalAi.generate).mock.calls[1]
    expect(request.receptionScene).toBe('CHRONIC_REFILL')
    expect(request.draft.chiefComplaint).toBe('咳嗽两天')
    expect(request.draft.temperature).toBeUndefined()
    expect(trace?.trigger).toBe('SCENE')
  })

  it('coalesces routine speech, skips a confirmed duplicate and includes the last short turn once at final review', async () => {
    const recognition = mockRecognition()
    const api = mockApi()
    const first = '这几天一直反复咳嗽，早上起来喉咙有点痒，特别是天气变化的时候更加明显。'
    const routine = '平常在家里主要是早上起来比较明显，下午出去散步的时候感觉会比早上稍微好一点。'
    api.clinicalAi.summarizeDialogue = vi.fn(async (_id, { newTurns, contextTurns }) => ({
      items: newTurns.map((t: { id: string }) => ({ speaker: 'PATIENT' as const, summary: '简要描述', sourceTurnIds: [t.id] })),
      changeType: contextTurns?.at(-1)?.text === first && newTurns[0].text === first
        ? 'NO_CHANGE' as const : 'UPDATE_FACTS' as const,
      provider: 'test',
    }))
    vi.mocked(api.clinicalAi.generate).mockResolvedValue({ ...mockAiSuggestion, expiresAt: new Date(Date.now() + 600000).toISOString() })
    try {
      const h = await ready(api, 3500)
      vi.useFakeTimers()
      const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
      fireEvent.click(screen.getByRole('button', { name: '开始拾音' }))
      recognition.say(first)
      await tick(3500)
      expect(api.clinicalAi.generate).toHaveBeenCalledOnce()
      recognition.say(first)
      await tick(15000)
      expect(api.clinicalAi.generate).toHaveBeenCalledOnce()
      recognition.say(routine)
      await tick(6000)
      recognition.say('白天也会有一点。')
      await tick(3999)
      expect(api.clinicalAi.generate).toHaveBeenCalledOnce()
      await tick(1)
      expect(api.clinicalAi.generate).toHaveBeenCalledTimes(2)
      recognition.say('三天')
      act(() => recognition.onend?.())
      await tick(500)
      const calls = vi.mocked(api.clinicalAi.generate).mock.calls
      expect(calls.map(call => call[3]?.trigger)).toEqual(['LIVE', 'LIVE', 'FINALIZE'])
      expect(calls[2][1].voiceTranscript).toContain('三天')
      expect(calls[2][1].voiceTranscript).toContain(routine)
      fireEvent.click(screen.getByTestId('voice-finish-writeback'))
      await tick(10)
      expect(h.onCompletedWriteBack).toHaveBeenCalledOnce()
      expect(calls).toHaveLength(3)
    } finally { vi.useRealTimers(); vi.unstubAllGlobals() }
  })

  it('interrupts a running analysis on a live safety signal and ignores the late response', async () => {
    const recognition = mockRecognition()
    const api = mockApi()
    let finish!: (s: ClinicalAiSuggestion) => void
    vi.mocked(api.clinicalAi.generate).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    try {
      await ready(api)
      fireEvent.click(screen.getByRole('button', { name: '开始拾音' }))
      recognition.say('这几天一直反复咳嗽，早上起来喉咙有点痒，特别是天气变化的时候更加明显。')
      await waitFor(() => expect(api.clinicalAi.generate).toHaveBeenCalledOnce())
      recognition.say('青霉素过敏')
      await act(async () => {})
      const calls = vi.mocked(api.clinicalAi.generate).mock.calls
      expect(calls[0][2]?.aborted).toBe(true)
      expect(calls[1][3]?.trigger).toBe('SAFETY')
      expect(calls[1][1].voiceTranscript).toContain('青霉素过敏')
      await act(async () => { finish({ ...mockAiSuggestion, recordDraft: { chiefComplaint: '已失效内容' } }) })
      expect(Object.values(sessionStorage).join('')).not.toContain('已失效内容')
    } finally { vi.unstubAllGlobals() }
  })

  it('keeps newer vitals and raw turn IDs when a slow analysis returns', async () => {
    const api = mockApi()
    let finish!: (s: ClinicalAiSuggestion) => void
    vi.mocked(api.clinicalAi.generate).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await ready(api)
    append('咳嗽已经两天了')
    await waitFor(() => expect(api.clinicalAi.generate).toHaveBeenCalledOnce())
    append('37.2度')
    const snapshot = () => JSON.parse(sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.startsWith('rhn.voice-reception.'))!)!).state
    const turns = snapshot().turns
    await act(async () => { finish(mockAiSuggestion) })
    expect(snapshot().vitals.temperature).toBe(37.2)
    expect(snapshot().turns).toEqual(turns)
    expect(snapshot().structuredDraft.presentIllness).toContain('37.2度')
  })
})
