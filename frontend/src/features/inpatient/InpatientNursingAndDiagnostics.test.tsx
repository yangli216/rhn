import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { CriticalValueAlert, DiagnosticReport } from '../../shared/api/diagnosticsApi'
import type { InpatientEpisode, InpatientShiftHandoff } from '../../shared/api/inpatientApi'
import type { RhnApi } from '../../shared/rhnApi'
import { InpatientDiagnosticResults } from './InpatientDiagnosticResults'
import { InpatientNursingWorkspace } from './InpatientNursingWorkspace'
import { currentWardShiftWindow } from './InpatientWardBoard'
import { InpatientShiftHandoffWorkspace } from './InpatientShiftHandoffWorkspace'

const episode: InpatientEpisode = {
  id: 'episode-1', revision: 0, episodeNo: 'IP20260831001', status: 'ADMITTED', residentId: 'resident-1',
  residentName: '张三', healthRecordNo: 'HR001', gender: '1', organizationId: 'org-1',
  departmentId: 'ward-1', departmentName: '综合病区', encounterId: 'encounter-1', encounterNo: 'E001',
  bedId: 'bed-1', bedNo: '01床', admittedAt: '2026-08-31T08:00:00+08:00',
}

const riskFlagDictionary = { resolve: vi.fn().mockResolvedValue([
  { code: 'FALL', name: '跌倒/坠床', sortOrder: 10 }, { code: 'PRESSURE_INJURY', name: '压力性损伤', sortOrder: 20 },
  { code: 'DVT', name: '深静脉血栓', sortOrder: 80 },
]) }

function renderWithQuery(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const result = render(<QueryClientProvider client={client}>{children}</QueryClientProvider>)
  return { ...result, client, rerender: (next: React.ReactNode) => result.rerender(<QueryClientProvider client={client}>{next}</QueryClientProvider>) }
}

describe('InpatientNursingWorkspace', () => {
  it('records compact nursing and assessment facts with shared form controls', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'command-1' })
    const appendNursingRecord = vi.fn().mockResolvedValue({ id: 'record-1' })
    const api = {
      clinicalSafety: { vitalSignRules: vi.fn().mockResolvedValue({ rules: [] }) },
      dictionaries: riskFlagDictionary,
      inpatient: {
        nursingRecords: vi.fn().mockResolvedValue([]), appendNursingRecord,
      },
    } as unknown as RhnApi
    renderWithQuery(<InpatientNursingWorkspace api={api} episode={episode} />)

    await userEvent.click(await screen.findByRole('button', { name: '新增护理记录' }))
    await userEvent.type(screen.getByLabelText('病情观察'), '患者神志清，主诉轻微咳嗽')
    await userEvent.type(screen.getByLabelText('护理记录体温'), '37.8')
    expect(screen.queryByText(/逗号分隔/)).not.toBeInTheDocument()
    expect(screen.getByLabelText('护理记录时间')).not.toHaveAttribute('type', 'datetime-local')
    await userEvent.click(screen.getByLabelText('护理风险标记'))
    await userEvent.click(await screen.findByRole('option', { name: /跌倒\/坠床/ }))
    await userEvent.click(screen.getByRole('option', { name: /深静脉血栓/ }))
    await userEvent.click(screen.getByRole('button', { name: '保存护理事实' }))
    await waitFor(() => expect(appendNursingRecord).toHaveBeenCalledWith(episode.id, expect.objectContaining({
      recordType: 'CONDITION', content: expect.objectContaining({ observation: '患者神志清，主诉轻微咳嗽' }),
      observationSummary: expect.objectContaining({ temperatureCelsius: 37.8, riskFlags: ['FALL', 'DVT'] }),
      commandCode: 'IP-NURSING-command-1',
    })))

    await userEvent.click(screen.getByRole('tab', { name: /入院评估/ }))
    await userEvent.click(screen.getByRole('button', { name: '新增护理评估' }))
    expect(screen.getByRole('button', { name: '保存评估事实' })).toBeDisabled()
    expect(screen.getByLabelText('护理评估疼痛评分')).toHaveValue(null)
    for (const [label, option] of [
      ['入院方式', '轮椅'], ['沟通状态', '受限'], ['自理能力', '部分协助'], ['活动能力', '需协助'],
      ['皮肤状态', '有风险'], ['营养状态', '正常'], ['跌倒风险', '高'], ['压力损伤风险', '中'],
    ]) {
      expect(screen.getByLabelText(label)).toHaveTextContent('未评估')
      await userEvent.click(screen.getByLabelText(label))
      await userEvent.click(screen.getByRole('option', { name: option }))
    }
    await userEvent.type(screen.getByLabelText('护理评估结论'), '步态不稳，活动时需陪同')
    await userEvent.click(screen.getByLabelText('护理评估风险标记'))
    await userEvent.click(await screen.findByRole('option', { name: /压力性损伤/ }))
    await userEvent.keyboard('{Escape}')
    await userEvent.type(screen.getByLabelText('护理评估即时措施'), '床旁放置防跌倒提示{Enter}活动时由家属陪同')
    await userEvent.click(screen.getByRole('button', { name: '保存评估事实' }))
    await waitFor(() => expect(appendNursingRecord).toHaveBeenCalledWith(episode.id, expect.objectContaining({
      recordType: 'ASSESSMENT', assessment: expect.objectContaining({
        assessmentType: 'ADMISSION', admissionMethod: 'WHEELCHAIR', communicationStatus: 'IMPAIRED',
        selfCareLevel: 'PARTIAL_ASSISTANCE', fallRiskLevel: 'HIGH', painScore: undefined,
        conclusion: '步态不稳，活动时需陪同',
        riskFlags: ['PRESSURE_INJURY'], immediateActions: ['床旁放置防跌倒提示', '活动时由家属陪同'],
      }), commandCode: 'IP-NURSING-ASSESSMENT-command-1',
    })))
    await userEvent.click(await screen.findByRole('button', { name: '新增护理评估' }))
    expect(screen.getByLabelText('自理能力')).toHaveTextContent('未评估')
    expect(screen.getByRole('button', { name: '保存评估事实' })).toBeDisabled()
  })

  it('shows dictionary text for coded risk flags and keeps historical free text as recorded', async () => {
    const api = {
      clinicalSafety: { vitalSignRules: vi.fn().mockResolvedValue({ rules: [] }) },
      dictionaries: riskFlagDictionary,
      inpatient: { nursingRecords: vi.fn().mockResolvedValue([
        { id: 'record-1', occurredAt: '2026-08-31T09:00:00+08:00', recordType: 'CONDITION', recorderName: '护士甲',
          content: { focus: '发热观察' },
          observationSummary: { riskFlags: ['FALL', '夜间躁动'], riskFlagsText: ['跌倒/坠床', '夜间躁动'] } },
        { id: 'record-2', occurredAt: '2026-08-30T09:00:00+08:00', recordType: 'ROUTINE', recorderName: '护士乙',
          content: { focus: '历史记录' }, observationSummary: { riskFlags: ['压力损伤'] } },
      ]) },
    } as unknown as RhnApi
    renderWithQuery(<InpatientNursingWorkspace api={api} episode={episode} />)

    const flags = await screen.findAllByRole('group', { name: '风险标记' })
    expect(flags).toHaveLength(2)
    expect(flags[0]).toHaveTextContent('压力损伤')
    expect(flags[1]).toHaveTextContent('跌倒/坠床')
    expect(flags[1]).toHaveTextContent('夜间躁动')
    expect(flags[1]).not.toHaveTextContent('FALL')
  })

  it.each([new Error('网络不可用'), null])('does not present a failed or malformed query as no nursing facts: %s', async (response) => {
    const nursingRecords = response instanceof Error ? vi.fn().mockRejectedValue(response) : vi.fn().mockResolvedValue(response)
    const api = { clinicalSafety: { vitalSignRules: vi.fn().mockResolvedValue({ rules: [] }) },
      inpatient: { nursingRecords } } as unknown as RhnApi
    renderWithQuery(<InpatientNursingWorkspace api={api} episode={episode} />)
    expect(await screen.findByRole('button', { name: '重试护理记录' })).toBeInTheDocument()
    expect(screen.queryByText('尚未完成护理评估')).not.toBeInTheDocument()
    nursingRecords.mockResolvedValue([])
    await userEvent.click(screen.getByRole('button', { name: '重试护理记录' }))
    expect(await screen.findByRole('button', { name: '新增护理记录' })).toBeInTheDocument()
  })

  it('clears unsaved observations when switching patients', async () => {
    const api = { clinicalSafety: { vitalSignRules: vi.fn().mockResolvedValue({ rules: [] }) },
      inpatient: { nursingRecords: vi.fn().mockResolvedValue([]) } } as unknown as RhnApi
    const view = renderWithQuery(<InpatientNursingWorkspace api={api} episode={episode} />)
    await userEvent.click(await screen.findByRole('button', { name: '新增护理记录' }))
    await userEvent.type(screen.getByLabelText('病情观察'), '仅属于张三的观察')
    const originalKey = view.client.getQueryCache().find({ queryKey: ['inpatient-nursing-records', episode.id], exact: false })!.queryKey
    view.client.setQueryData([originalKey[0], 'episode-2', ...originalKey.slice(2)], [])
    view.rerender(<InpatientNursingWorkspace api={api} episode={{ ...episode, id: 'episode-2', residentName: '李四' }} />)
    await userEvent.click(await screen.findByRole('button', { name: '新增护理记录' }))
    expect(screen.getByLabelText('病情观察')).toHaveValue('')
  })

  it('renders paper-style nursing sheet with vitals, IO balance summary, print action and read-only mode', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'sheet-cmd-1' })
    const appendNursingRecord = vi.fn().mockResolvedValue({ id: 'record-new' })
    const api = {
      clinicalSafety: { vitalSignRules: vi.fn().mockResolvedValue({ rules: [] }) },
      dictionaries: riskFlagDictionary,
      inpatient: {
        nursingRecords: vi.fn().mockResolvedValue([
          {
            id: 'r1',
            occurredAt: '2026-08-31T08:00:00+08:00',
            recordType: 'ROUTINE',
            recorderName: '王护士',
            content: { focus: '晨间护理', observation: '一般情况可', intervention: '翻身拍背', response: '配合' },
            observationSummary: {
              temperatureCelsius: 36.8,
              pulseRate: 78,
              respiratoryRate: 18,
              systolicBloodPressure: 120,
              diastolicBloodPressure: 80,
              oxygenSaturation: 98,
              intakeVolumeMl: 500,
              outputVolumeMl: 300,
              consciousnessCode: 'ALERT',
              riskFlags: [],
            },
          },
        ]),
        appendNursingRecord,
      },
    } as unknown as RhnApi

    const view = renderWithQuery(<InpatientNursingWorkspace api={api} episode={episode} organizationName="市人民医院" />)
    expect(await screen.findByText('市人民医院 一般护理记录单')).toBeInTheDocument()
    const table = screen.getByRole('table', { name: '一般护理记录单' })
    expect(table).toHaveTextContent('36.8')
    expect(table).toHaveTextContent('120/80')
    expect(table).toHaveTextContent('清醒')
    expect(table).toHaveTextContent('王护士')

    const ioSummary = screen.getByRole('region', { name: '护理出入量汇总' })
    expect(ioSummary).toHaveTextContent('累计入量 500 ml')
    expect(ioSummary).toHaveTextContent('累计出量 300 ml')
    expect(ioSummary).toHaveTextContent('出入量平衡 +200 ml')
    expect(screen.getByRole('button', { name: '打印记录单' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '新增护理记录' }))
    await userEvent.type(screen.getByLabelText('护理记录呼吸'), '20')
    await userEvent.type(screen.getByLabelText('护理记录收缩压'), '125')
    await userEvent.type(screen.getByLabelText('护理记录舒张压'), '82')
    await userEvent.type(screen.getByLabelText('护理记录入量'), '250')
    await userEvent.type(screen.getByLabelText('护理记录出量'), '100')
    await userEvent.click(screen.getByRole('button', { name: '保存护理事实' }))
    await waitFor(() => expect(appendNursingRecord).toHaveBeenCalledWith(episode.id, expect.objectContaining({
      observationSummary: expect.objectContaining({
        respiratoryRate: 20,
        systolicBloodPressure: 125,
        diastolicBloodPressure: 82,
        intakeVolumeMl: 250,
        outputVolumeMl: 100,
      }),
    })))

    view.rerender(<InpatientNursingWorkspace api={api} episode={episode} readOnly organizationName="市人民医院" />)
    expect(await screen.findByText('只读阅览')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新增护理记录' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '打印记录单' })).toBeInTheDocument()
  })
})

describe('InpatientShiftHandoffWorkspace', () => {
  it('matches live tasks and returns to this encounter and removes completed items on refresh', async () => {
    const patient = { episodeId: episode.id, encounterId: episode.encounterId, overdueTaskCount: 2,
      awaitingReceiptCount: 1, deliveryDiscrepancyCount: 1 }
    const wardBoard = vi.fn().mockResolvedValue({ patients: [patient] })
    const request = { organizationId: episode.organizationId, nursingUnitDepartmentId: episode.departmentId,
      encounterId: episode.encounterId, status: 'REQUESTED' }
    const wardMedicationReturns = vi.fn().mockResolvedValue([request, { ...request, encounterId: 'other' },
      { ...request, status: 'IN_TRANSIT' }, { ...request, status: 'RECEIVED' }])
    const api = { inpatient: { wardBoard, shiftHandoffs: vi.fn().mockResolvedValue([]) },
      pharmacy: { wardMedicationReturns } } as unknown as RhnApi
    renderWithQuery(<InpatientShiftHandoffWorkspace api={api} episodes={[episode]} />)
    expect(await screen.findByText(/到期待执行 2/)).toBeInTheDocument()
    expect(screen.getByText(/未签收 1/)).toBeInTheDocument()
    expect(screen.getByText(/交接差异 1/)).toBeInTheDocument()
    expect(screen.getByText(/退药待交出 1/)).toBeInTheDocument()
    expect(screen.getByText(/待药房接收 1/)).toBeInTheDocument()
    wardBoard.mockResolvedValue({ patients: [{ ...patient, overdueTaskCount: 0, awaitingReceiptCount: 0, deliveryDiscrepancyCount: 0 }] })
    wardMedicationReturns.mockRejectedValueOnce(new Error('超时')).mockResolvedValue([])
    await userEvent.click(screen.getByRole('button', { name: '刷新待办' }))
    expect(await screen.findByText(/退药待办读取失败/)).toBeInTheDocument()
    expect(screen.queryByText(/退药待交出 1/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '刷新待办' }))
    expect(await screen.findByText('当前在院患者暂无上述待办')).toBeInTheDocument()
  })

  it('requires actual ward and patient facts and clears them after saving', async () => {
    const createShiftHandoff = vi.fn().mockResolvedValue({ id: 'handoff-2' })
    const api = { dictionaries: riskFlagDictionary,
      inpatient: { shiftHandoffs: vi.fn().mockResolvedValue([]), createShiftHandoff } } as unknown as RhnApi
    renderWithQuery(<InpatientShiftHandoffWorkspace api={api} episodes={[episode,
      { ...episode, id: 'episode-2', residentName: '李四' }]} />)
    await userEvent.click(await screen.findByRole('button', { name: '新建本班交班' }))
    expect(screen.getByLabelText('病区摘要')).toHaveValue('')
    expect(screen.getAllByLabelText('患者情况').every((input) => (input as HTMLInputElement).value === '')).toBe(true)
    expect(screen.getByRole('button', { name: '保存交班草稿' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText('病区摘要'), '本班收治两位患者')
    await userEvent.type(screen.getAllByLabelText('患者情况')[0], '张三发热待复测')
    expect(screen.getByRole('button', { name: '保存交班草稿' })).toBeDisabled()
    await userEvent.type(screen.getAllByLabelText('患者情况')[1], '李四术后需观察伤口')
    expect(screen.queryByText(/逗号分隔/)).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('病区公共待办'), '夜班重点巡查{Enter}抢救车清点{Enter}')
    await userEvent.type(screen.getByLabelText('待办事项 张三'), '22:00复测体温')
    await userEvent.click(screen.getByLabelText('风险标记 李四'))
    await userEvent.click(await screen.findByRole('option', { name: /跌倒\/坠床/ }))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: '保存交班草稿' }))
    await waitFor(() => expect(createShiftHandoff).toHaveBeenCalledWith(expect.objectContaining({
      wardSummary: '本班收治两位患者', generalItems: ['夜班重点巡查', '抢救车清点'], patients: [
        expect.objectContaining({ episodeId: 'episode-1', situation: '张三发热待复测',
          pendingActions: ['22:00复测体温'], riskFlags: [] }),
        expect.objectContaining({ episodeId: 'episode-2', situation: '李四术后需观察伤口',
          pendingActions: [], riskFlags: ['FALL'] }),
      ],
    })))
    await userEvent.click(await screen.findByRole('button', { name: '新建本班交班' }))
    expect(screen.getByLabelText('病区摘要')).toHaveValue('')
    expect(screen.getAllByLabelText('患者情况')[0]).toHaveValue('')
    expect(screen.getByRole('button', { name: '保存交班草稿' })).toBeDisabled()
  })

  it.each([new Error('网络不可用'), null])('does not report absent handoffs when the query fails: %s', async (response) => {
    const shiftHandoffs = response instanceof Error ? vi.fn().mockRejectedValue(response) : vi.fn().mockResolvedValue(response)
    const api = { inpatient: { shiftHandoffs } } as unknown as RhnApi
    renderWithQuery(<InpatientShiftHandoffWorkspace api={api} episodes={[episode]} />)
    expect(await screen.findByRole('button', { name: '重试交接记录' })).toBeInTheDocument()
    expect(screen.queryByText('本班尚未创建交班')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建本班交班' })).toBeDisabled()
    expect(screen.getByText('查询失败')).toBeInTheDocument()
    shiftHandoffs.mockResolvedValue([])
    await userEvent.click(screen.getByRole('button', { name: '重试交接记录' }))
    expect(await screen.findByText('本班尚未创建交班')).toBeInTheDocument()
  })

  it('refreshes the shift on wake and saves a draft against its original shift', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-08-31T15:59:00+08:00'))
      const before = currentWardShiftWindow()
      const createShiftHandoff = vi.fn().mockResolvedValue({ id: 'old' })
      const api = { dictionaries: riskFlagDictionary, inpatient: {
        shiftHandoffs: vi.fn().mockResolvedValue([]), createShiftHandoff,
        wardBoard: vi.fn().mockResolvedValue({ patients: [] }),
      }, pharmacy: { wardMedicationReturns: vi.fn().mockResolvedValue([]) } } as unknown as RhnApi
      const view = renderWithQuery(<InpatientShiftHandoffWorkspace api={api} episodes={[episode]} />)
      await userEvent.click(await screen.findByRole('button', { name: '新建本班交班' }))
      await userEvent.type(screen.getByLabelText('病区摘要'), '白班记录')
      await userEvent.type(screen.getByLabelText('患者情况'), '待复测')
      vi.setSystemTime(new Date(before.to))
      fireEvent.focus(window)
      expect(await screen.findByText(/草稿仍归原班次/)).toBeInTheDocument()
      expect(api.inpatient.wardBoard).toHaveBeenLastCalledWith(before.to, currentWardShiftWindow().to)
      await userEvent.click(await screen.findByRole('button', { name: '保存交班草稿' }))
      await waitFor(() => expect(createShiftHandoff).toHaveBeenCalledWith(expect.objectContaining(before)))
      view.unmount()
    } finally { vi.useRealTimers() }
  })

  it('keeps the complete previous handoff in the department after transfer', async () => {
    const previous = currentWardShiftWindow(new Date(Date.parse(currentWardShiftWindow().from) - 1))
    const record = { ...previous, id: 'old', organizationId: 'org-1', departmentId: 'ward-1', status: 'DRAFT',
      wardSummary: '转区前交班', generalItems: [], patients: [episode, { ...episode, id: 'ep2', residentName: '李四' }]
        .map((item) => ({ ...item, episodeId: item.id, pendingActions: [], riskFlags: [] })) }
    const api = { inpatient: { shiftHandoffs: vi.fn().mockResolvedValue([record]) } } as unknown as RhnApi
    renderWithQuery(<InpatientShiftHandoffWorkspace api={api} wardId="unit-1" episodes={[episode]} />)
    const all = await screen.findByRole('button', { name: '查看全科交班记录' })
    expect(screen.queryByText('转区前交班')).not.toBeInTheDocument()
    await userEvent.click(all)
    expect(screen.getByText('转区前交班')).toBeInTheDocument()
    expect(screen.getByText(/李四/)).toBeInTheDocument()
    expect(screen.getByText(/上一班 ·/)).toBeInTheDocument()
  })

  it('clears unsaved handoff facts when switching wards', async () => {
    const api = { inpatient: { shiftHandoffs: vi.fn().mockResolvedValue([]) } } as unknown as RhnApi
    const view = renderWithQuery(<InpatientShiftHandoffWorkspace api={api} wardId="unit-1" episodes={[episode]} />)
    await userEvent.click(await screen.findByRole('button', { name: '新建本班交班' }))
    await userEvent.type(screen.getByLabelText('病区摘要'), '综合病区摘要')
    await userEvent.type(screen.getByLabelText('患者情况'), '原病区患者情况')
    view.rerender(<InpatientShiftHandoffWorkspace api={api} wardId="unit-2" episodes={[episode]} />)
    await userEvent.click(await screen.findByRole('button', { name: '新建本班交班' }))
    expect(screen.getByLabelText('病区摘要')).toHaveValue('')
    expect(screen.getByLabelText('患者情况')).toHaveValue('')
  })

  it('presents and signs a ward-level shift handoff', async () => {
    vi.stubGlobal('crypto', { randomUUID: vi.fn().mockReturnValueOnce('command-1').mockReturnValue('different') })
    const handoff: InpatientShiftHandoff = {
      id: 'handoff-1', revision: 0, organizationId: 'org-1', departmentId: 'ward-1',
      ...currentWardShiftWindow(), wardSummary: '病区平稳',
      generalItems: [], status: 'DRAFT', createdBySubjectId: 'user-1', creatorName: '护士甲',
      createdAt: '2026-08-31T08:00:00+08:00', updatedAt: '2026-08-31T08:00:00+08:00',
      contentDigestAlgorithm: 'SM3', contentDigest: 'digest', integrityEvidenceId: 'evidence-1', signatures: [],
      patients: [{ id: 'item-1', episodeId: episode.id, encounterId: episode.encounterId,
        residentId: episode.residentId, residentName: episode.residentName, bedNo: episode.bedNo,
        situation: '病情平稳，继续观察', pendingActions: ['复测体温'], riskFlags: [], sortOrder: 0 }],
    }
    const submitShiftHandoff = vi.fn().mockRejectedValueOnce(new Error('签署回写超时')).mockResolvedValue({ ...handoff, status: 'SUBMITTED' })
    const acceptShiftHandoff = vi.fn().mockResolvedValue({ ...handoff, status: 'ACCEPTED' })
    const previous = { ...handoff, id: 'previous', status: 'SUBMITTED', wardSummary: '上一班待确认',
      ...currentWardShiftWindow(new Date(Date.parse(handoff.from) - 1)), patients: [] }
    const api = { inpatient: {
      shiftHandoffs: vi.fn().mockResolvedValue([handoff, previous]), createShiftHandoff: vi.fn(),
      submitShiftHandoff, acceptShiftHandoff,
    } } as unknown as RhnApi
    renderWithQuery(<InpatientShiftHandoffWorkspace api={api} episodes={[episode]} />)

    expect(await screen.findByRole('heading', { name: '病区交接班' })).toBeInTheDocument()
    expect(await screen.findByText(/复测体温/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '交班签署' }))
    expect(await screen.findByText(/签署回写超时/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '交班签署' }))
    expect(submitShiftHandoff.mock.calls[1]).toEqual(submitShiftHandoff.mock.calls[0])
    await waitFor(() => expect(submitShiftHandoff).toHaveBeenCalledWith('handoff-1', 'IP-HANDOVER-command-1'))
    expect(screen.getByText('上一班待确认')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '接班确认' }))
    await waitFor(() => expect(acceptShiftHandoff).toHaveBeenCalledWith('previous', expect.stringMatching(/^IP-TAKEOVER-/)))
  })
})

describe('InpatientDiagnosticResults', () => {
  it('shows final inpatient reports and highlights abnormal observations', async () => {
    const report: DiagnosticReport = {
      id: 'report-1', residentId: episode.residentId, encounterId: episode.encounterId, requestId: 'request-1',
      endpointCode: 'LIS', externalReportId: 'LIS-1', reportVersion: 1, reportType: 'LABORATORY', status: 'FINAL',
      reportCode: 'CBC', reportName: '血细胞分析', issuedAt: '2026-08-31T10:00:00+08:00',
      receivedAt: '2026-08-31T10:01:00+08:00', conclusion: '白细胞轻度升高', authorName: '检验科',
      contentDigestAlgorithm: 'SM3', contentDigest: 'digest', inboundMessageId: 'message-1',
      observations: [{ id: 'obs-1', sortOrder: 1, codeSystemUri: 'http://loinc.org', observationCode: 'WBC',
        observationName: '白细胞计数', status: 'FINAL', valueType: 'NUMBER', effectiveAt: '2026-08-31T09:58:00+08:00',
        valueNumber: 12.6, unitCode: '10^9/L', referenceRangeLow: 3.5, referenceRangeHigh: 9.5,
        interpretationCode: 'H' }],
    }
    const api = { diagnostics: {
      reportsByEncounter: vi.fn().mockResolvedValue([report]),
      criticalValues: { active: vi.fn().mockResolvedValue([]) },
    } } as unknown as RhnApi
    const { container } = renderWithQuery(<InpatientDiagnosticResults api={api} episode={episode} />)

    expect(await screen.findByText('血细胞分析')).toBeInTheDocument()
    expect(screen.getByText('白细胞轻度升高')).toBeInTheDocument()
    expect(screen.getByText('12.6').closest('tr')).toHaveTextContent('10^9/L')
    expect(container.querySelector('.is-abnormal')).toBeInTheDocument()
  })

  it('lets the current ward acknowledge an inpatient critical value', async () => {
    const alert: CriticalValueAlert = {
      id: 'critical-1', revision: 0, reportId: 'report-1', observationId: 'obs-1',
      residentId: episode.residentId, encounterId: episode.encounterId, requestId: 'request-1',
      organizationId: episode.organizationId, departmentId: episode.departmentId, recipientUserId: 'doctor-1',
      severity: 'CRITICAL', observationCode: 'K', observationName: '血钾',
      triggerEvidence: '血钾=6.8 mmol/L，标记=HH', status: 'OPEN',
      detectedAt: '2026-08-31T10:00:00+08:00', acknowledgeDeadlineAt: '2026-08-31T10:15:00+08:00',
      escalationLevel: 0,
    }
    const acknowledge = vi.fn().mockResolvedValue({ ...alert, revision: 1, status: 'ACKNOWLEDGED' })
    const api = { diagnostics: {
      reportsByEncounter: vi.fn().mockResolvedValue([]),
      criticalValues: { active: vi.fn().mockResolvedValue([alert]), acknowledge, close: vi.fn() },
    } } as unknown as RhnApi
    renderWithQuery(<InpatientDiagnosticResults api={api} episode={episode} />)

    expect(await screen.findByText('血钾=6.8 mmol/L，标记=HH')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('确认说明'), '已电话通知值班医生')
    await userEvent.click(screen.getByRole('button', { name: '确认已知晓' }))
    await waitFor(() => expect(acknowledge).toHaveBeenCalledWith(
      alert.id, 0, '已电话通知值班医生',
    ))
  })
})
