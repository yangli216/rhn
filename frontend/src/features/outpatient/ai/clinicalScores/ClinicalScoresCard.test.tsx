import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ClinicalScoreAssessResult, ClinicalScoreCard } from '../../../../shared/api/clinicalAiApi'
import type { RhnApi } from '../../../../shared/rhnApi'
import { ClinicalScoresCard, type WriteClinicalScoreRecord } from './ClinicalScoresCard'
import type { ClinicalScoreInputs } from './useClinicalScores'

const chaComplete: ClinicalScoreCard = {
  calculator: 'cha2ds2_va', title: '房颤卒中风险（CHA2DS2-VA）', status: 'COMPLETE', score: 2, pendingCount: 0, riskLevel: 'HIGH',
  conclusion: '推荐口服抗凝（Ⅰ类）', notes: ['评分仅供参考'], anticoagulated: false, autoExpand: true,
  recordLine: '【临床评分】CHA2DS2-VA 2分（高血压1、糖尿病1）：推荐口服抗凝（Ⅰ类）',
  items: [
    { key: 'htn', label: '高血压', points: 1, value: true, pending: false, modifiable: false,
      source: { type: 'STRUCTURED_DIAGNOSIS', detail: 'I10 高血压', occurredAt: '2026-10-01T02:00:00Z' } },
    { key: 'dm', label: '糖尿病', points: 1, value: true, pending: false, modifiable: false,
      source: { type: 'RECORD_TEXT', detail: '既往史：糖尿病' } },
    { key: 'age', label: '年龄', points: 0, value: 60, pending: false, modifiable: false,
      source: { type: 'DEMOGRAPHICS', detail: '出生日期推算就诊时年龄 60 岁' } },
  ],
}
const chaPending: ClinicalScoreCard = { ...chaComplete, status: 'PENDING', score: 3, pendingCount: 1, conclusion: null,
  recordLine: null, autoExpand: false, notes: [],
  items: [...chaComplete.items!, { key: 'chf', label: '慢性心力衰竭或LVEF≤40%', points: 1, value: null, pending: true, modifiable: false }] }
const hasBled: ClinicalScoreCard = { calculator: 'has_bled', title: '出血风险因素（HAS-BLED，仅供参考）', status: 'COMPLETE', score: 2,
  pendingCount: 0, conclusion: '出血风险因素 2 项', notes: [], anticoagulated: false, autoExpand: false,
  recordLine: '【临床评分】HAS-BLED 2分：关注可纠正因素',
  items: [{ key: 'drugs', label: '合用抗血小板药或NSAIDs', points: 1, value: true, pending: false, modifiable: true,
    source: { type: 'MEDICATION', detail: '阿司匹林肠溶片' } }] }
const crb: ClinicalScoreCard = { calculator: 'crb_65', title: '肺炎严重程度（CRB-65）', status: 'COMPLETE', score: 1, pendingCount: 0,
  conclusion: '建议评估住院', notes: [], anticoagulated: false, autoExpand: false, recordLine: '【临床评分】CRB-65 1分：建议评估住院',
  items: [{ key: 'confusion', label: '新发意识障碍', points: 1, value: true, pending: false, modifiable: false }] }

const inputs: ClinicalScoreInputs = { diagnoses: [{ code: 'I48.0', name: '阵发性心房颤动' }], sections: {}, vitals: {}, currentMedications: [] }

function setup(result: ClinicalScoreAssessResult, options: { recordText?: string; calculate?: ReturnType<typeof vi.fn>; write?: ReturnType<typeof vi.fn<WriteClinicalScoreRecord>> } = {}) {
  const client = {
    assessClinicalScores: vi.fn().mockResolvedValue(result),
    calculateClinicalScore: options.calculate ?? vi.fn(),
    clinicalScoreFeedback: vi.fn().mockResolvedValue({ id: '1' }),
  }
  const api = { clinicalAi: client } as unknown as RhnApi
  const write = options.write ?? vi.fn<WriteClinicalScoreRecord>().mockReturnValue(true)
  const view = render(<ClinicalScoresCard api={api} encounterId="E1" identity="P1/E1" inputs={inputs}
    recordText={options.recordText ?? ''} disabled={false} onWriteRecord={write} debounceMs={0} />)
  return { ...view, client, write }
}

describe('ClinicalScoresCard', () => {
  it('renders nothing when no score is triggered', async () => {
    const { container, client } = setup({ runId: null, scores: [] })
    await waitFor(() => expect(client.assessClinicalScores).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('shows a one-line summary while collapsed', async () => {
    setup({ runId: '7', scores: [chaPending, hasBled, crb] })
    expect(await screen.findByText('CHA2DS2-VA 3分 · 1项待确认 | 出血风险因素 2分 | CRB-65 1分')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '展开' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('auto expands, and a manual collapse persists through re-assessment in the same encounter', async () => {
    const user = userEvent.setup()
    const { client } = setup({ runId: '7', scores: [chaComplete] })
    expect(await screen.findByText('推荐口服抗凝（Ⅰ类）')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '收起' }))
    expect(screen.queryByText('推荐口服抗凝（Ⅰ类）')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重新评估' }))
    await waitFor(() => expect(client.assessClinicalScores).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByRole('button', { name: '重新评估' })).not.toBeDisabled())
    expect(screen.getByRole('button', { name: '展开' })).toBeInTheDocument()
    expect(screen.queryByText('推荐口服抗凝（Ⅰ类）')).not.toBeInTheDocument()
  })

  it('hides the conclusion and disables writing while items are pending', async () => {
    const user = userEvent.setup()
    setup({ runId: '7', scores: [chaPending] })
    await user.click(await screen.findByRole('button', { name: '展开' }))
    expect(screen.getByText('当前 3 分（1 项待确认）')).toBeInTheDocument()
    expect(screen.queryByText('推荐口服抗凝（Ⅰ类）')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '写入病历' })).toBeDisabled()
  })

  it('recalculates immediately on a tri-state change and marks the doctor change', async () => {
    const user = userEvent.setup()
    let resolve!: (card: ClinicalScoreCard) => void
    const calculate = vi.fn().mockReturnValue(new Promise<ClinicalScoreCard>(r => { resolve = r }))
    setup({ runId: '7', scores: [chaComplete] }, { calculate })
    const group = await screen.findByRole('radiogroup', { name: '糖尿病判定' })
    await user.click(within(group).getByRole('radio', { name: '无' }))
    expect(calculate).toHaveBeenCalledWith('E1', { calculator: 'cha2ds2_va', items: { htn: true, dm: false, age: 60 }, anticoagulated: false })
    expect(screen.getByText('计算中')).toBeInTheDocument()
    expect(screen.getByText('医生修改')).toBeInTheDocument()
    expect(within(group).getByRole('radio', { name: '无' })).toHaveAttribute('aria-checked', 'true')
    resolve({ ...chaComplete, score: 1, conclusion: '可考虑口服抗凝', autoExpand: false,
      items: chaComplete.items!.map(item => ({ ...item, source: undefined, value: item.key === 'dm' ? false : item.value })) })
    expect(await screen.findByText('可考虑口服抗凝')).toBeInTheDocument()
    expect(screen.queryByText('计算中')).not.toBeInTheDocument()
    expect(screen.getByText('既往史：糖尿病')).toBeInTheDocument()
  })

  it('keeps the doctor choice and shows “未更新” when recalculation fails', async () => {
    const user = userEvent.setup()
    setup({ runId: '7', scores: [chaComplete] }, { calculate: vi.fn().mockRejectedValue(new Error('down')) })
    const group = await screen.findByRole('radiogroup', { name: '高血压判定' })
    await user.click(within(group).getByRole('radio', { name: '待确认' }))
    expect(await screen.findByText('未更新')).toBeInTheDocument()
    expect(within(group).getByRole('radio', { name: '待确认' })).toHaveAttribute('aria-checked', 'true')
  })

  it('shows an unavailable scale without affecting the others', async () => {
    const user = userEvent.setup()
    setup({ runId: '7', scores: [{ ...hasBled, status: 'UNAVAILABLE', score: null, recordLine: null, conclusion: null }, crb] })
    await user.click(await screen.findByRole('button', { name: '展开' }))
    expect(screen.getByText('评分服务暂不可用')).toBeInTheDocument()
    expect(screen.getByText('建议评估住院')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '写入病历' })).toHaveLength(1)
  })

  it('sends feedback when the doctor records a no-anticoagulation reason', async () => {
    const user = userEvent.setup()
    const { client } = setup({ runId: '7', scores: [chaComplete] })
    await user.click(await screen.findByRole('combobox', { name: '未抗凝原因' }))
    await user.click(screen.getByRole('option', { name: '患者拒绝' }))
    await waitFor(() => expect(client.clinicalScoreFeedback).toHaveBeenCalledWith('E1', '7', expect.objectContaining({
      calculator: 'cha2ds2_va', noAnticoagulationReason: 'PATIENT_REFUSED', writtenToRecord: false, finalScore: 2,
      finalItems: { htn: true, dm: true, age: 60 }, modifiedItems: [],
    })))
  })

  it('writes the merged line through the draft channel, then sends retry-safe feedback', async () => {
    const user = userEvent.setup()
    const write = vi.fn<WriteClinicalScoreRecord>().mockReturnValue(true)
    const { client } = setup({ runId: '7', scores: [chaComplete] }, { recordText: '心电图：房颤', write })
    await user.click(await screen.findByRole('button', { name: '写入病历' }))
    expect(write).toHaveBeenCalledWith(`心电图：房颤\n${chaComplete.recordLine}`, expect.any(Function))
    expect(client.clinicalScoreFeedback).not.toHaveBeenCalled()
    client.clinicalScoreFeedback.mockRejectedValueOnce({ code: 'NETWORK', message: '网络中断' })
    write.mock.calls[0][1]()
    await waitFor(() => expect(client.clinicalScoreFeedback).toHaveBeenCalledWith('E1', '7', expect.objectContaining({
      calculator: 'cha2ds2_va', writtenToRecord: true, finalScore: 2, modifiedItems: [],
    })))
    await user.click(await screen.findByRole('button', { name: '重试' }))
    await waitFor(() => expect(client.clinicalScoreFeedback).toHaveBeenCalledTimes(2))
    const [first, second] = client.clinicalScoreFeedback.mock.calls.map(call => call[2])
    expect(second).toEqual(first)
    expect(screen.getByText('已写入草稿')).toBeInTheDocument()
  })
})
