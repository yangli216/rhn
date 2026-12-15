import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { InpatientWardBoard as WardBoardValue } from '../../shared/api/inpatientApi'
import { currentWardShiftWindow, InpatientWardBoard, WardMetricStrip } from './InpatientWardBoard'

const board: WardBoardValue = {
  generatedAt: '2026-08-31T08:00:00+08:00',
  from: '2026-08-31T08:00:00+08:00',
  to: '2026-08-31T16:00:00+08:00',
  metrics: {
    patientCount: 2, specialCareCount: 1, pendingVerificationCount: 1,
    pendingTaskCount: 3, overdueTaskCount: 1, awaitingReceiptPatientCount: 1,
    awaitingReceiptBatchCount: 1, exceptionPatientCount: 1,
  },
  patients: [{
    episodeId: 'episode-1', encounterId: 'encounter-1', residentId: 'resident-1', residentName: '张三',
    episodeNo: 'IP001', bedNo: '02床', wardName: '综合病区', nursingLevelCode: 'LEVEL_I',
    admittedAt: '2026-08-30T08:00:00+08:00', pendingVerificationCount: 1,
    pendingTaskCount: 2, overdueTaskCount: 1, medicationTaskCount: 1, serviceTaskCount: 0,
    nursingTaskCount: 1, pendingDispatchCount: 0, awaitingReceiptCount: 1,
    deliveryDiscrepancyCount: 0, attentionLevel: 'OVERDUE',
    handoverSummary: '待核对医嘱 1 条；本班待执行 2 项（逾期 1 项）；1 批药品待签收',
  }, {
    episodeId: 'episode-2', encounterId: 'encounter-2', residentId: 'resident-2', residentName: '李四',
    episodeNo: 'IP002', bedNo: '10床', wardName: '综合病区', nursingLevelCode: 'LEVEL_III',
    admittedAt: '2026-08-30T09:00:00+08:00', pendingVerificationCount: 0,
    pendingTaskCount: 1, overdueTaskCount: 0, medicationTaskCount: 0, serviceTaskCount: 1,
    nursingTaskCount: 0, pendingDispatchCount: 0, awaitingReceiptCount: 0,
    deliveryDiscrepancyCount: 0, attentionLevel: 'PENDING',
    handoverSummary: '本班待执行 1 项',
  }],
}

describe('InpatientWardBoard', () => {
  it('describes the absence of task alerts without asserting clinical stability', () => {
    render(<InpatientWardBoard value={{ ...board, patients: [{ ...board.patients[1], attentionLevel: 'STABLE' }] }}
      loading={false} onSelect={() => undefined} />)
    expect(screen.getByText('暂无待办预警')).toBeInTheDocument()
    expect(screen.queryByText('平稳')).not.toBeInTheDocument()
  })

  it('renders one metric strip with bed counts and warns on overdue and exception items', () => {
    render(<WardMetricStrip value={board} availableBeds={3} cleaningBeds={2} />)

    const metrics = screen.getByRole('group', { name: '病区运行摘要' })
    for (const label of ['在院', '重点护理', '可用床位', '待清洁', '待核对医嘱', '逾期执行', '待签收批次', '需重点交接']) {
      expect(within(metrics).getByText(label)).toBeInTheDocument()
    }
    expect(within(metrics).getByText('可用床位').parentElement).toHaveTextContent('3')
    expect(within(metrics).getByText('逾期执行').parentElement).toHaveClass('is-warning')
    expect(within(metrics).getByText('需重点交接').parentElement).toHaveClass('is-warning')
    expect(within(metrics).getByText('待核对医嘱').parentElement).not.toHaveClass('is-warning')
  })

  it('renders the shift window and selects a patient row', async () => {
    const onSelect = vi.fn()
    render(<InpatientWardBoard value={board} loading={false} onSelect={onSelect} />)

    expect(screen.getByText(/本班.*08:00.*16:00/)).toBeInTheDocument()
    expect(screen.getByText(/逾期 1 项/)).toBeInTheDocument()
    expect(screen.getByText('执行逾期')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /02床.*张三/ }))
    expect(onSelect).toHaveBeenCalledWith('episode-1')
  })

  it('builds an explicit eight-hour ward shift window', () => {
    const reference = new Date('2026-08-31T10:37:12+08:00')
    const shift = currentWardShiftWindow(reference)

    expect(shift.from).toBe('2026-08-31T00:00:00.000Z') // 业务时区 08:00
    expect(shift.to).toBe('2026-08-31T08:00:00.000Z') // 业务时区 16:00
    expect(new Date(shift.to).getTime() - new Date(shift.from).getTime()).toBe(8 * 60 * 60 * 1000)
  })

  it('shows an empty state instead of an empty board', () => {
    render(<InpatientWardBoard value={{ ...board, patients: [] }} loading={false} onSelect={() => undefined} />)
    expect(screen.getByText('当前没有在院患者')).toBeInTheDocument()
  })

  it('shows unassigned metric, filters unassigned/actionable/high-care patients, and renders error retry instead of empty ward', async () => {
    const withUnassigned: WardBoardValue = {
      ...board,
      patients: [
        ...board.patients,
        {
          ...board.patients[1], episodeId: 'episode-3', encounterId: 'encounter-3', residentId: 'resident-3',
          residentName: '王未分床', episodeNo: 'IP003', bedNo: undefined,
          pendingVerificationCount: 0, pendingTaskCount: 0, attentionLevel: 'STABLE', handoverSummary: '新入院待分床',
        },
      ],
    }
    const onRefresh = vi.fn()
    const { rerender } = render(<>
      <WardMetricStrip value={withUnassigned} availableBeds={3} cleaningBeds={2} unassignedPatients={1} />
      <InpatientWardBoard value={withUnassigned} loading={false} onSelect={() => undefined} onRefresh={onRefresh} />
    </>)

    const metrics = screen.getByRole('group', { name: '病区运行摘要' })
    expect(within(metrics).getByText('未分床').parentElement).toHaveTextContent('1')
    expect(within(metrics).getByText('未分床').parentElement).toHaveClass('is-warning')

    await userEvent.click(screen.getByRole('radio', { name: '未分床 (1)' }))
    expect(screen.getByText(/王未分床/)).toBeInTheDocument()
    expect(screen.queryByText(/张三/)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: '重点护理 (1)' }))
    expect(screen.getByText(/张三/)).toBeInTheDocument()
    expect(screen.queryByText(/王未分床/)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(onRefresh).toHaveBeenCalledTimes(1)

    rerender(<InpatientWardBoard value={undefined} loading={false} error={new Error('看板服务超时')}
      onSelect={() => undefined} onRefresh={onRefresh} />)
    expect(screen.getByText(/病区患者一览加载失败：看板服务超时/)).toBeInTheDocument()
    expect(screen.queryByText('当前没有在院患者')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(onRefresh).toHaveBeenCalledTimes(2)
  })
})
