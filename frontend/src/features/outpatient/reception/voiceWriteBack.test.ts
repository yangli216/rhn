import { describe, expect, it, vi } from 'vitest'
import type { ClinicalAiDraftContext } from '../../../shared/api/clinicalAiApi'
import type { Encounter } from '../../../shared/model'
import type { RhnApi } from '../../../shared/rhnApi'
import type { ClinicalAiDraftRequest } from '../ai/aiDraftAdapter'
import type { AiOrderReviewCommand } from '../orders/orderDraftTypes'
import { createInitialVoiceState } from './voiceReceptionEngine'
import { executeDirectVoiceWriteBack } from './voiceWriteBack'

function setup() {
  const encounter = { id: 'enc-1', residentId: 'res-1', diagnoses: [] } as unknown as Encounter
  const aiContext = { encounterId: 'enc-1', residentId: 'res-1', diagnoses: [] } as unknown as ClinicalAiDraftContext
  const state = createInitialVoiceState({ encounter, allergies: [] })
  state.structuredDraft.chiefComplaint = '咳嗽两天'
  state.orders = [{ id: 'LABORATORY:cbc', kind: 'LABORATORY', title: '血常规', categoryLabel: '检验', rationale: '', checked: true,
    resolvedRecommendation: { type: 'LABORATORY', catalogItemId: 'cbc', code: 'cbc', name: '血常规' } }]
  const applyDraft = vi.fn((request: ClinicalAiDraftRequest) => request.onReceived?.({ appliedFields: ['chiefComplaint'], appliedDiagnosisCount: 0 }))
  const applyOrderReview = vi.fn((command: AiOrderReviewCommand) => command.onReceived?.({ acceptedKeys: ['LABORATORY:cbc'], existingKeys: [] }))
  const api = { masterData: { diseases: vi.fn().mockResolvedValue([{ id: 'dx-1', code: 'J06.9', display: '目录上呼吸道感染',
    systemCode: 'WHO.BD.CS.ICD10', sdDiagnosisDomain: 'WESTERN_MEDICINE', sdStatus: 'ACTIVE',
    effectiveFrom: '2020-01-01', managementPrograms: [] }]) } } as unknown as RhnApi
  return { api, encounter, aiContext, state, applyDraft, applyOrderReview }
}

describe('voice write-back receipts', () => {
  it('resolves real catalog identity and management evidence before accepting a voice diagnosis', async () => {
    const h = setup()
    h.state.differentials = [{ id: 'ai-dx', code: 'J06.9', display: 'AI名称', adopted: true, evidence: [] }]
    await executeDirectVoiceWriteBack(h)
    expect(h.api.masterData.diseases).toHaveBeenCalledWith('J06.9', '', 'ACTIVE')
    expect(h.applyDraft.mock.calls[0][0].diagnoses).toEqual([{ code: 'J06.9', display: '目录上呼吸道感染', type: 'PRIMARY',
      conceptId: 'dx-1', codeSystem: 'WHO.BD.CS.ICD10', diagnosisDomain: 'WESTERN_MEDICINE',
      managementResolutionStatus: 'CONFIRMED', managementPrograms: [] }])
  })

  it('preserves an existing TCM concept instead of assuming that every code is ICD-10', async () => {
    const h = setup()
    const existing = { code: 'J06.9', display: '中医目录名称', type: 'PRIMARY' as const, conceptId: 'tcm', codeSystem: 'TCM', diagnosisDomain: 'TCM_DISEASE' as const }
    h.state.differentials = [{ id: 'existing-dx', code: existing.code, display: existing.display, adopted: true, evidence: [], sourceDiagnosis: existing }]
    vi.mocked(h.api.masterData.diseases).mockResolvedValue([{ id: 'tcm', code: 'J06.9', display: existing.display,
      systemCode: 'TCM', sdDiagnosisDomain: 'TCM_DISEASE', sdStatus: 'ACTIVE', effectiveFrom: '2020-01-01', managementPrograms: [] }] as never)
    await executeDirectVoiceWriteBack(h)
    expect(h.applyDraft.mock.calls[0][0].diagnoses?.[0]).toMatchObject(existing)
  })

  it('keeps the voice session retryable without editor writes when a diagnosis has no unique catalog match', async () => {
    const h = setup()
    h.state.differentials = [{ id: 'ai-dx', code: 'J06.9', display: 'AI名称', adopted: true, evidence: [] }]
    vi.mocked(h.api.masterData.diseases).mockResolvedValue([])
    await expect(executeDirectVoiceWriteBack(h)).rejects.toThrow('诊断身份未确认')
    expect(h.applyDraft).not.toHaveBeenCalled()
    expect(h.applyOrderReview).not.toHaveBeenCalled()
  })
  it('waits for record acceptance before dispatching orders and reports actual received counts', async () => {
    const h = setup()
    let record!: ClinicalAiDraftRequest
    let order!: AiOrderReviewCommand
    h.applyDraft.mockImplementation(request => { record = request })
    h.applyOrderReview.mockImplementation(command => { order = command })
    const promise = executeDirectVoiceWriteBack(h)
    expect(h.applyOrderReview).not.toHaveBeenCalled()
    record.onReceived?.({ appliedFields: [], appliedDiagnosisCount: 0 })
    await Promise.resolve()
    expect(h.applyOrderReview).toHaveBeenCalledOnce()
    order.onReceived?.({ acceptedKeys: [], existingKeys: ['LABORATORY:cbc'] })
    await expect(promise).resolves.toMatchObject({ appliedFieldsCount: 0, appliedDiagnosisCount: 0, resolvedOrderCount: 0, existingOrderCount: 1 })
  })

  it('does not dispatch orders or report success when the record editor rejects the draft', async () => {
    const h = setup()
    h.applyDraft.mockImplementation(request => request.onRejected?.('当前病历已变化'))
    await expect(executeDirectVoiceWriteBack(h)).rejects.toThrow('当前病历已变化')
    expect(h.applyOrderReview).not.toHaveBeenCalled()
  })

  it('reports partial acceptance when catalog resolution fails after record acceptance', async () => {
    const h = setup()
    h.applyOrderReview.mockImplementation(command => command.onFailed?.('目录读取失败'))
    await expect(executeDirectVoiceWriteBack(h)).resolves.toMatchObject({ appliedFieldsCount: 1, resolvedOrderCount: 0, orderFailure: '目录读取失败' })
  })

  it('cancels a pending command when leaving the encounter', async () => {
    const h = setup()
    const controller = new AbortController()
    let record!: ClinicalAiDraftRequest
    h.applyDraft.mockImplementation(request => { record = request })
    const promise = executeDirectVoiceWriteBack({ ...h, signal: controller.signal })
    controller.abort()
    await expect(promise).rejects.toThrow('已取消')
    expect(record.signal?.aborted).toBe(true)
    expect(h.applyOrderReview).not.toHaveBeenCalled()
  })

  it('times out without treating dispatch as acceptance and cancels late application', async () => {
    vi.useFakeTimers()
    try {
      const h = setup()
      let record!: ClinicalAiDraftRequest
      h.applyDraft.mockImplementation(request => { record = request })
      const promise = executeDirectVoiceWriteBack(h)
      const assertion = expect(promise).rejects.toThrow('回执超时')
      await vi.advanceTimersByTimeAsync(30000)
      await assertion
      expect(record.signal?.aborted).toBe(true)
      expect(h.applyOrderReview).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })
})
