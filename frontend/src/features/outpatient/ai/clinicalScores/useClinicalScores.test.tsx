import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClinicalScoreAssessResult, ClinicalScoreCard } from '../../../../shared/api/clinicalAiApi'
import type { RhnApi } from '../../../../shared/rhnApi'
import { useClinicalScores, type ClinicalScoreInputs } from './useClinicalScores'

const crb: ClinicalScoreCard = { calculator: 'crb_65', title: '肺炎严重程度（CRB-65）', status: 'COMPLETE', score: 1, pendingCount: 0,
  conclusion: '建议评估住院', notes: [], anticoagulated: false, autoExpand: true, recordLine: '【临床评分】CRB-65 1分：建议评估住院',
  items: [{ key: 'confusion', label: '新发意识障碍', points: 1, value: false, pending: false, modifiable: false }] }
const result = (title: string): ClinicalScoreAssessResult => ({ runId: '7', scores: [{ ...crb, title }] })
const inputs = (code = 'J18.9', systolic: number | null = 120): ClinicalScoreInputs => ({
  diagnoses: [{ code, name: '肺炎' }], sections: { chiefComplaint: '咳嗽' }, vitals: { systolic },
  currentMedications: [],
})
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }

describe('useClinicalScores', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  function setup(assess: ReturnType<typeof vi.fn>) {
    const api = { clinicalAi: { assessClinicalScores: assess, calculateClinicalScore: vi.fn(), clinicalScoreFeedback: vi.fn() } } as unknown as RhnApi
    return renderHook(props => useClinicalScores({ api, encounterId: props.encounterId, identity: props.identity,
      inputs: props.inputs, enabled: true }), { initialProps: { encounterId: 'E1', identity: 'P1/E1', inputs: inputs() } })
  }

  it('debounces diagnosis and vitals changes and ignores record text edits', async () => {
    const assess = vi.fn().mockResolvedValue(result('A'))
    const hook = setup(assess)
    await act(async () => { vi.advanceTimersByTime(500) })
    hook.rerender({ encounterId: 'E1', identity: 'P1/E1', inputs: inputs('J18.9', 130) })
    await act(async () => { vi.advanceTimersByTime(500) })
    expect(assess).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(300) })
    expect(assess).toHaveBeenCalledTimes(1)
    expect(assess).toHaveBeenLastCalledWith('E1', expect.objectContaining({ vitals: { systolic: 130 } }))
    hook.rerender({ encounterId: 'E1', identity: 'P1/E1', inputs: { ...inputs('J18.9', 130), sections: { chiefComplaint: '咳嗽三天' } } })
    await act(async () => { vi.advanceTimersByTime(2000) })
    expect(assess).toHaveBeenCalledTimes(1)
    expect(hook.result.current.cards).toHaveLength(1)
  })

  it('discards a late assessment after the patient changed', async () => {
    const first = deferred<ClinicalScoreAssessResult>(), second = deferred<ClinicalScoreAssessResult>()
    const assess = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const hook = setup(assess)
    await act(async () => { vi.advanceTimersByTime(800) })
    hook.rerender({ encounterId: 'E2', identity: 'P2/E2', inputs: inputs('J15.9') })
    await act(async () => { first.resolve(result('旧患者')) })
    expect(hook.result.current.cards).toHaveLength(0)
    await act(async () => { vi.advanceTimersByTime(800) })
    expect(assess).toHaveBeenLastCalledWith('E2', expect.anything())
    await act(async () => { second.resolve(result('新患者')) })
    expect(hook.result.current.cards.map(card => card.card.title)).toEqual(['新患者'])
  })
})
