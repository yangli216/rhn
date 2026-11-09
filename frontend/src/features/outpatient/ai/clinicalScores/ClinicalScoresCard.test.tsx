import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ClinicalScoreAssessResult, ClinicalScoreCard } from '../../../../shared/api/clinicalAiApi'
import type { RhnApi } from '../../../../shared/rhnApi'
import { ClinicalScoresCard, type ClinicalScoreChipSurface, type WriteClinicalScoreRecord } from './ClinicalScoresCard'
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
    expect(within(screen.getByRole('article', { name: chaPending.title! })).getByText('1 项待确认')).toBeInTheDocument()
    expect(screen.getByText('3 分')).toBeInTheDocument()
    expect(screen.queryByText('推荐口服抗凝（Ⅰ类）')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '写入病历' })).toBeDisabled()
  })

  it('recalculates immediately on a tri-state change and marks the doctor change', async () => {
    const user = userEvent.setup()
    let resolve!: (card: ClinicalScoreCard) => void
    const calculate = vi.fn().mockReturnValue(new Promise<ClinicalScoreCard>(r => { resolve = r }))
    setup({ runId: '7', scores: [chaComplete] }, { calculate })
    await user.click(await screen.findByRole('button', { name: '核对条目（3）' }))
    const group = screen.getByRole('radiogroup', { name: '糖尿病判定' })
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
    await user.click(await screen.findByRole('button', { name: '核对条目（3）' }))
    const group = screen.getByRole('radiogroup', { name: '高血压判定' })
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

  it('always shows the fixed HAS-BLED note, also while items are pending', async () => {
    const user = userEvent.setup()
    const note = '出血风险高不能作为不启用口服抗凝的依据'
    setup({ runId: '7', scores: [{ ...hasBled, status: 'PENDING', pendingCount: 1, conclusion: null, recordLine: null, notes: [note],
      items: [...hasBled.items!, { key: 'sbp', label: '收缩压（>160mmHg 计分）', points: 0, value: null, pending: true, modifiable: true }] }] })
    await user.click(await screen.findByRole('button', { name: '展开' }))
    expect(screen.getByText('1 项待确认')).toBeInTheDocument()
    expect(screen.getByText('2 分')).toBeInTheDocument()
    expect(screen.getByText(note)).toBeInTheDocument()
  })

  it('folds the item table unless something is pending, and keeps the doctor toggle through re-assessment', async () => {
    const user = userEvent.setup()
    const { client } = setup({ runId: '7', scores: [chaComplete, { ...chaPending, calculator: 'has_bled', title: '出血风险' }] })
    expect(await screen.findByText('推荐口服抗凝（Ⅰ类）')).toBeInTheDocument()
    // Complete scale: header, conclusion and write action visible, items folded.
    expect(screen.queryByRole('table', { name: `${chaComplete.title}条目` })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '核对条目（3）' })).toHaveAttribute('aria-expanded', 'false')
    // Pending scale opens its items by default.
    expect(screen.getByRole('table', { name: '出血风险条目' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '核对条目（3）' }))
    expect(screen.getByRole('table', { name: `${chaComplete.title}条目` })).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: '收起条目' })[1])
    expect(screen.queryByRole('table', { name: '出血风险条目' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重新评估' }))
    await waitFor(() => expect(client.assessClinicalScores).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByRole('button', { name: '重新评估' })).not.toBeDisabled())
    expect(screen.getByRole('table', { name: `${chaComplete.title}条目` })).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: '出血风险条目' })).not.toBeInTheDocument()
  })

  it('groups unmentioned special-population items as “未提及” with a 有/无 choice only', async () => {
    const user = userEvent.setup()
    const special = (key: string, label: string) => ({ key, label, points: 0, value: null, pending: false, modifiable: false })
    const specials = [special('hcm', '肥厚型心肌病'), special('cardiac_amyloidosis', '心脏淀粉样变'), special('mechanical_valve', '机械瓣膜'),
      special('moderate_severe_mitral_stenosis', '中重度二尖瓣狭窄')]
    const calculate = vi.fn().mockResolvedValue({ ...chaComplete, status: 'SPECIAL_POPULATION', autoExpand: false,
      items: [...chaComplete.items!, ...specials.map(item => item.key === 'hcm' ? { ...item, value: true } : item)] })
    setup({ runId: '7', scores: [{ ...chaComplete, items: [...chaComplete.items!, ...specials] }] }, { calculate })
    await user.click(await screen.findByRole('button', { name: '核对条目（7）' }))
    const table = screen.getByRole('table', { name: `${chaComplete.title}条目` })
    expect(within(table).queryByText('肥厚型心肌病')).not.toBeInTheDocument()
    const group = within(table).getByRole('button', { name: '特殊人群（未提及 4 项）' })
    expect(group).toHaveAttribute('aria-expanded', 'false')
    await user.click(group)
    const hcm = within(table).getByRole('radiogroup', { name: '肥厚型心肌病判定' })
    expect(within(hcm).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['有', '无'])
    expect(within(hcm).getAllByRole('radio').every(radio => radio.getAttribute('aria-checked') === 'false')).toBe(true)
    expect(within(table).getAllByText('未提及')).toHaveLength(4)
    expect(within(table).queryByText('来源：无记录')).not.toBeInTheDocument()
    await user.click(within(hcm).getByRole('radio', { name: '有' }))
    expect(calculate).toHaveBeenCalledWith('E1', expect.objectContaining({ items: expect.objectContaining({ hcm: true }) }))
    // A positive special-population item leaves the group and is shown prominently.
    expect(await within(table).findByRole('button', { name: '特殊人群（未提及 3 项）' })).toBeInTheDocument()
    expect(within(table).getByText('特殊人群')).toBeInTheDocument()
  })

  it('warns that the written score is outdated once the result changes', async () => {
    const user = userEvent.setup()
    const write = vi.fn<WriteClinicalScoreRecord>().mockReturnValue(true)
    const changed = { ...chaComplete, score: 1, conclusion: '可考虑口服抗凝', autoExpand: false,
      recordLine: '【临床评分】CHA2DS2-VA 1分（高血压1）：可考虑口服抗凝',
      items: chaComplete.items!.map(item => ({ ...item, value: item.key === 'dm' ? false : item.value })) }
    setup({ runId: '7', scores: [chaComplete] }, { write, calculate: vi.fn().mockResolvedValue(changed) })
    await user.click(await screen.findByRole('button', { name: '写入病历' }))
    write.mock.calls[0][1]()
    expect(await screen.findByText('已写入草稿')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '核对条目（3）' }))
    await user.click(within(screen.getByRole('radiogroup', { name: '糖尿病判定' })).getByRole('radio', { name: '无' }))
    expect(await screen.findByText('评分已变化，请重新写入')).toBeInTheDocument()
    expect(screen.queryByText('已写入草稿')).not.toBeInTheDocument()
  })

  describe('chip + floating panel (inline workspace)', () => {
    function setupChip(result: ClinicalScoreAssessResult, calculate = vi.fn()) {
      const hostA = document.body.appendChild(document.createElement('div')), hostB = document.body.appendChild(document.createElement('div'))
      const surface: ClinicalScoreChipSurface = { hosts: { a: hostA, b: hostB }, keys: ['a', 'b'] }
      const api = { clinicalAi: { assessClinicalScores: vi.fn().mockResolvedValue(result), calculateClinicalScore: calculate,
        clinicalScoreFeedback: vi.fn().mockResolvedValue({ id: '1' }) } } as unknown as RhnApi
      const chipInputs = { ...inputs, diagnoses: [{ code: 'I10', name: '高血压' }, { code: 'I48.0', name: '阵发性心房颤动' }] }
      render(<ClinicalScoresCard api={api} encounterId="E1" identity="P1/E1" inputs={chipInputs} recordText="" disabled={false}
        onWriteRecord={vi.fn().mockReturnValue(true)} chipSurface={surface} debounceMs={0} />)
      return { hostA, hostB }
    }

    it('puts the summary chip on the triggering diagnosis and opens the full card only on click', async () => {
      const user = userEvent.setup()
      const { hostA, hostB } = setupChip({ runId: '7', scores: [chaComplete, hasBled] })
      const chip = await within(hostB).findByRole('button', { name: /临床评分：CHA2DS2-VA 2分 \| .*2分，点击查看/ })
      expect(chip).toHaveAttribute('title', expect.stringContaining('CHA2DS2-VA 2分'))
      // One line: the primary scale only (HAS-BLED assists), no pending badge at zero.
      expect(chip).toHaveTextContent(/^CHA2DS2-VA 2分$/)
      expect(chip.querySelector('.clinical-scores__chip-count')).toBeNull()
      expect(within(hostA).queryByRole('button')).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog', { name: '临床评分' })).not.toBeInTheDocument()
      expect(screen.queryByText('推荐口服抗凝（Ⅰ类）')).not.toBeInTheDocument()
      await user.click(chip)
      const panel = screen.getByRole('dialog', { name: '临床评分' })
      expect(within(panel).getByText('推荐口服抗凝（Ⅰ类）')).toBeInTheDocument()
      expect(within(panel).getByRole('button', { name: '重新评估' })).toBeInTheDocument()
      expect(within(panel).getAllByRole('button', { name: '写入病历' })).toHaveLength(2)
    })

    it('closes with Esc and outside clicks, keeping the doctor’s item changes', async () => {
      const user = userEvent.setup()
      const calculate = vi.fn().mockResolvedValue({ ...chaComplete, score: 1, conclusion: '可考虑口服抗凝',
        items: chaComplete.items!.map(item => ({ ...item, value: item.key === 'dm' ? false : item.value })) })
      const { hostB } = setupChip({ runId: '7', scores: [chaComplete] }, calculate)
      const chip = await within(hostB).findByRole('button', { name: /临床评分/ })
      await user.click(chip)
      await user.click(screen.getByRole('button', { name: '核对条目（3）' }))
      await user.click(within(screen.getByRole('radiogroup', { name: '糖尿病判定' })).getByRole('radio', { name: '无' }))
      expect(await screen.findByText('可考虑口服抗凝')).toBeInTheDocument()
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('dialog', { name: '临床评分' })).not.toBeInTheDocument()
      await user.click(chip)
      expect(screen.getByText('医生修改')).toBeInTheDocument()
      expect(within(screen.getByRole('radiogroup', { name: '糖尿病判定' })).getByRole('radio', { name: '无' })).toHaveAttribute('aria-checked', 'true')
      await new Promise(resolve => setTimeout(resolve, 30))
      fireEvent.mouseDown(document.body)
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '临床评分' })).not.toBeInTheDocument())
    })

    it('shows a pending count badge on the chip', async () => {
      const { hostB } = setupChip({ runId: '7', scores: [chaPending] })
      const chip = await within(hostB).findByRole('button', { name: /共 1 项待确认/ })
      expect(chip.querySelector('.clinical-scores__chip-count')).toHaveTextContent('1')
      expect(chip).toHaveTextContent('CHA2DS2-VA 3分')
    })
  })
})
