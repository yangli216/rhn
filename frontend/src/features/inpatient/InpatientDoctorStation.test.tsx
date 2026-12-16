import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { RhnApi } from '../../shared/rhnApi'
import { inpatientSystemEnumMock } from '../../test/inpatientSystemEnums'
import { InpatientDoctorStation } from './InpatientDoctorStation'

vi.mock('./CanvasMedicalRecordEditor', () => ({ prefetchCanvasEditor: vi.fn() }))

const context = { organization: { id: 'org', name: '县医院' }, department: { id: 'dept', name: '内科' } } as ClinicalContext
const episodes = ['张三', '李四'].map((residentName, i) => ({ id: `ep-${i}`, encounterId: `enc-${i}`,
  organizationId: 'org', departmentId: 'dept', departmentName: '内科', residentId: `r-${i}`, residentName,
  episodeNo: `ZY00${i}`, status: 'ADMITTED', bedNo: `0${i + 1}床`, admittedAt: '2026-08-30T08:00:00+08:00' }))

function renderStation() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const inpatient = {
    bootstrap: vi.fn().mockResolvedValue({ episodes, beds: [] }), createOrderDraft: vi.fn(),
    doctorOrderWorklist: vi.fn().mockResolvedValue({ orders: [] }), nurseOrderWorklist: vi.fn().mockResolvedValue({ tasks: [] }),
    admissionDiagnoses: vi.fn().mockResolvedValue({ diagnoses: [{ code: 'D1', display: '测试诊断', diagnosisType: 'PRIMARY' }] }),
  }
  const api = { inpatient, dictionaries: { systemEnum: inpatientSystemEnumMock() },
    masterData: { activeMedicationRoutes: vi.fn().mockResolvedValue([]), activeOrderFrequencies: vi.fn().mockResolvedValue([]) },
    pharmacy: { wardDeliveries: vi.fn().mockResolvedValue([]) }, residents: { allergies: vi.fn().mockResolvedValue([]) },
  } as unknown as RhnApi
  render(<QueryClientProvider client={client}><MemoryRouter>
    <InpatientDoctorStation api={api} clinicalContext={context} />
  </MemoryRouter></QueryClientProvider>)
  return inpatient
}

const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }))
async function startOrder() {
  await click(/进入01床张三/)
  await userEvent.click(await screen.findByRole('combobox', { name: '医嘱类别' }))
  await userEvent.click(screen.getByRole('option', { name: '护理' }))
  await userEvent.type(screen.getByLabelText('护理医嘱内容'), '原患者草稿')
}

describe('住院医生站患者切换', () => {
  it('keeps a draft on cancel and discards it only for a confirmed patient switch with cached data', async () => {
    const api = renderStation()
    await click(/进入02床李四/)
    await screen.findByText('患者医嘱')
    await click('患者池')
    await startOrder()
    await click(/02床.*李四/)
    expect(screen.queryByLabelText('李四患者上下文')).not.toBeInTheDocument()
    await click('继续编辑')
    expect(screen.getByLabelText('护理医嘱内容')).toHaveValue('原患者草稿')
    await click(/02床.*李四/)
    await click('放弃修改并切换患者')
    expect(screen.getByLabelText('李四患者上下文')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('原患者草稿')).not.toBeInTheDocument()
    expect(api.createOrderDraft).not.toHaveBeenCalled()
  })

  it('filters the rail without leaving a draft and guards the tab, close and back actions', async () => {
    const api = renderStation()
    await startOrder()
    await userEvent.type(screen.getByLabelText('筛选在院患者'), 'ZY001{Enter}')
    expect(screen.getByLabelText('张三患者上下文')).toBeInTheDocument()
    expect(api.bootstrap).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /01床.*张三/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: '诊断' }))
    await click('继续编辑')
    await click('收起开立')
    await click('继续编辑')
    await click('患者池')
    await click('放弃修改并返回患者池')
    expect(screen.getByRole('table', { name: '在院患者' })).toBeInTheDocument()
  })

  it('opens the selected queue from the overview and resets the filter on patient switch', async () => {
    const api = renderStation()
    const row = { orderCategory: 'NURSING', durationType: 'TEMPORARY', tasks: [] }
    api.doctorOrderWorklist.mockResolvedValueOnce({ orders: [
      { ...row, id: 'a', itemName: '待签项目', status: 'DRAFT' }, { ...row, id: 'b', itemName: '已签项目', status: 'SIGNED' },
    ] })
    await click(/进入01床张三/)
    await screen.findByText('待签项目')
    await userEvent.click(screen.getByRole('tab', { name: '患者概览' }))
    await click('待签署 1')
    expect(screen.getByText('待签项目')).toBeInTheDocument()
    expect(screen.queryByText('已签项目')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: /待护士核对/ }))
    expect(screen.getByText('已签项目')).toBeInTheDocument()
    await click(/02床.*李四/)
    await waitFor(() => expect(within(screen.getByRole('radiogroup', { name: '医嘱状态筛选' })).getByRole('radio', { name: /全部/ })).toBeChecked())
    expect(screen.queryByText('已签项目')).not.toBeInTheDocument()
  })

  it('keeps edited diagnoses on cancel and prompts before returning to orders', async () => {
    renderStation()
    await click(/进入01床张三/)
    await userEvent.click(screen.getByRole('tab', { name: '诊断' }))
    await click('移除')
    await userEvent.click(screen.getByRole('tab', { name: '医嘱' }))
    expect(screen.getByText(/入院诊断尚未保存/)).toBeInTheDocument()
    await click('继续编辑')
    expect(screen.getByText('尚未记录入院诊断')).toBeInTheDocument()
    await click(/02床.*李四/)
    await click('放弃修改并切换患者')
    expect(await screen.findByText('测试诊断')).toBeInTheDocument()
  })

  it('preserves a failed draft and still prompts before leaving', async () => {
    const api = renderStation()
    api.createOrderDraft.mockRejectedValueOnce(new Error('草稿保存失败'))
    await startOrder()
    await click('保存草稿')
    await screen.findByText(/草稿保存失败/)
    await click(/02床.*李四/)
    await click('继续编辑')
    expect(screen.getByLabelText('护理医嘱内容')).toHaveValue('原患者草稿')
    expect(api.createOrderDraft).toHaveBeenCalledTimes(1)
  })

  it('preserves a stop reason across empty filters and guards patient changes', async () => {
    const api = renderStation()
    api.doctorOrderWorklist.mockResolvedValueOnce({ orders: [{ id: 'o1', orderNo: 'IO001', orderCategory: 'NURSING',
      durationType: 'LONG_TERM', itemName: '护理项目', status: 'ACTIVE', tasks: [] }] })
    await click(/进入01床张三/)
    await click('停嘱')
    const reason = screen.getByLabelText('停嘱原因 护理项目')
    await userEvent.clear(reason)
    await userEvent.type(reason, '原患者停嘱原因')
    await userEvent.click(screen.getByRole('radio', { name: /待签署/ }))
    expect(screen.queryByLabelText('停嘱原因 护理项目')).not.toBeInTheDocument()
    await click('查看全部医嘱')
    expect(screen.getByLabelText('停嘱原因 护理项目')).toHaveValue('原患者停嘱原因')
    await click(/02床.*李四/)
    await click('继续编辑')
    expect(screen.getByLabelText('停嘱原因 护理项目')).toHaveValue('原患者停嘱原因')
  })

  it('blocks navigation during save, then switches directly after a successful save', async () => {
    const api = renderStation()
    let finish!: () => void
    api.createOrderDraft.mockReturnValue(new Promise<void>((resolve) => { finish = resolve }))
    await startOrder()
    await click('保存草稿')
    await waitFor(() => expect(api.createOrderDraft).toHaveBeenCalledWith(expect.objectContaining({ episodeId: 'ep-0' })))
    await click(/02床.*李四/)
    expect(screen.getByLabelText('张三患者上下文')).toBeInTheDocument()
    expect(screen.getByLabelText('护理医嘱内容')).toBeDisabled()
    finish()
    await screen.findByText(/已加入草稿：原患者草稿/)
    expect(screen.getByLabelText('护理医嘱内容')).toHaveValue('')
    await click(/02床.*李四/)
    expect(await screen.findByLabelText('李四患者上下文')).toBeInTheDocument()
  })
})
