import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { InpatientBed, InpatientEpisode } from '../../shared/api/inpatientApi'
import type { RhnApi } from '../../shared/rhnApi'
import { InpatientNurseStation } from './InpatientNurseStation'
import { TransferDialog } from './InpatientWorkspace'
import { inpatientSystemEnumMock } from '../../test/inpatientSystemEnums'

const bedWard1Current: InpatientBed = {
  id: 'bed-1', revision: 0, organizationId: 'org-1', departmentId: 'dept-1', departmentName: '内一护理单元',
  wardId: 'ward-1', wardName: '内一病区', roomId: 'room-1', roomName: '101房', code: 'B01', bedNo: '01床',
  bedType: 'PHYSICAL', genderRestriction: 'ANY', operationalStatus: 'AVAILABLE', displayStatus: 'OCCUPIED',
}
const bedWard1Target: InpatientBed = {
  ...bedWard1Current, id: 'bed-2', code: 'B02', bedNo: '02床', operationalStatus: 'AVAILABLE', displayStatus: 'AVAILABLE',
}
const bedWard2Target: InpatientBed = {
  ...bedWard1Current, id: 'bed-3', departmentId: 'dept-2', departmentName: '内二护理单元',
  wardId: 'ward-2', wardName: '内二病区', roomId: 'room-2', roomName: '201房', code: 'B03', bedNo: '05床',
  operationalStatus: 'AVAILABLE', displayStatus: 'AVAILABLE',
}

const episodeInWard1: InpatientEpisode = {
  id: 'ep-1', revision: 1, episodeNo: 'IP20261215001', status: 'ADMITTED', residentId: 'res-1',
  residentName: '张三', healthRecordNo: 'HR0001', gender: '1', genderText: '男', birthDate: '1990-01-01',
  organizationId: 'org-1', departmentId: 'dept-1', departmentName: '内一护理单元',
  admissionDepartmentId: 'clin-1', admissionDepartmentName: '内科',
  encounterId: 'enc-1', encounterNo: 'E001', wardId: 'ward-1', wardName: '内一病区',
  roomId: 'room-1', roomName: '101房', bedId: 'bed-1', bedNo: '01床',
  admittedAt: '2026-12-15T08:00:00+08:00',
}

describe('TransferDialog and NurseStation transfer flow', () => {
  it('shows patient identity, same-ward/cross-ward cleaning notices, and restricts cross-ward when options fail', async () => {
    const admissionOptions = vi.fn().mockRejectedValueOnce(new Error('配置超时'))
      .mockResolvedValueOnce({
        clinicalDepartments: [{ id: 'clin-1', code: 'IM', name: '内科', wardIds: ['ward-1', 'ward-2'] }],
        wards: [],
      })
    const api = { inpatient: { transfer: vi.fn(), admissionOptions } } as unknown as RhnApi
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}>
      <TransferDialog api={api} episode={episodeInWard1} beds={[bedWard1Current, bedWard1Target, bedWard2Target]} onClose={vi.fn()} onSuccess={vi.fn()} />
    </QueryClientProvider>)

    expect(screen.getByText(/IP20261215001/)).toBeInTheDocument()
    expect(await screen.findByText(/跨病区关联配置加载失败，当前仅允许同病区转床/)).toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('目标床位'))
    expect(screen.queryByRole('option', { name: /内二病区.*05床/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('option', { name: /02床/ }))
    expect(screen.getByText(/同区转床.*原床（101房 01床）释放后将自动进入待清洁状态/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '重试加载' }))
    await userEvent.click(screen.getByLabelText('目标床位'))
    await userEvent.click(await screen.findByRole('option', { name: /内二病区.*05床/ }))
    expect(screen.getByText(/跨区转床：患者归属将由「内一病区」变更为「内二病区」/)).toBeInTheDocument()
  })

  it('syncs updated revision after conflict, clears stale error on re-select, and locks controls while pending', async () => {
    let resolveSecond!: (value: InpatientEpisode) => void
    const transfer = vi.fn()
      .mockRejectedValueOnce({ code: 'INPATIENT_REVISION_CONFLICT', message: '住院记录版本已变化' })
      .mockImplementationOnce(() => new Promise<InpatientEpisode>((r) => { resolveSecond = r }))
    const bootstrap = vi.fn().mockResolvedValue({
      beds: [bedWard1Current, bedWard1Target, { ...bedWard2Target, displayStatus: 'OCCUPIED', operationalStatus: 'OCCUPIED' }],
      episodes: [{ ...episodeInWard1, revision: 2 }],
    })
    const api = { inpatient: { transfer, bootstrap } } as unknown as RhnApi
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(<QueryClientProvider client={client}>
      <TransferDialog api={api} episode={episodeInWard1} beds={[bedWard1Current, bedWard1Target, bedWard2Target]} onClose={vi.fn()} onSuccess={vi.fn()} />
    </QueryClientProvider>)

    await userEvent.click(screen.getByLabelText('目标床位'))
    await userEvent.click(await screen.findByRole('option', { name: /05床/ }))
    await userEvent.type(screen.getByLabelText('转床原因'), '护理调整')
    await userEvent.click(screen.getByRole('button', { name: '确认转床' }))
    expect(await screen.findByText(/已自动刷新最新床位列表/)).toBeInTheDocument()

    await userEvent.click(screen.getByLabelText('目标床位'))
    await userEvent.click(await screen.findByRole('option', { name: /02床/ }))
    expect(screen.queryByText('住院记录版本已变化')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '确认转床' }))

    await waitFor(() => expect(transfer).toHaveBeenCalledTimes(2))
    expect(transfer.mock.calls[1][1].expectedRevision).toBe(2)
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    expect(screen.getByLabelText('转床原因')).toBeDisabled()
    resolveSecond({ ...episodeInWard1, revision: 3, bedId: 'bed-2', bedNo: '02床' })
  })

  it('deselects transferred-out patient, invalidates ward board, and shows cross-ward notice in NurseStation', async () => {
    const transferred: InpatientEpisode = {
      ...episodeInWard1, revision: 2, departmentId: 'dept-2', departmentName: '内二护理单元',
      wardId: 'ward-2', wardName: '内二病区', roomId: 'room-2', roomName: '201房', bedId: 'bed-3', bedNo: '05床',
    }
    let moved = false
    const bootstrap = vi.fn().mockImplementation(() => Promise.resolve({
      beds: moved
        ? [{ ...bedWard1Current, displayStatus: 'CLEANING', operationalStatus: 'CLEANING' }, bedWard1Target, { ...bedWard2Target, displayStatus: 'OCCUPIED', operationalStatus: 'OCCUPIED' }]
        : [bedWard1Current, bedWard1Target, bedWard2Target],
      episodes: [moved ? transferred : episodeInWard1],
    }))
    const wardBoard = vi.fn().mockResolvedValue({
      metrics: { totalPatients: 1, unassignedCount: 0, exceptionPatientCount: 0, pendingTasksCount: 0 },
      patients: [],
    })
    const transfer = vi.fn().mockImplementation(async () => { moved = true; return transferred })
    const api = {
      inpatient: {
        bootstrap,
        transfer,
        wardBoard,
        admissionOptions: vi.fn().mockResolvedValue({
          clinicalDepartments: [{ id: 'clin-1', code: 'IM', name: '内科', wardIds: ['ward-1', 'ward-2'] }],
          wards: [
            { id: 'ward-1', code: 'W1', name: '内一病区', nursingDepartmentId: 'dept-1', nursingDepartmentName: '内一护理单元', clinicalDepartmentIds: ['clin-1'], sortOrder: 10 },
            { id: 'ward-2', code: 'W2', name: '内二病区', nursingDepartmentId: 'dept-2', nursingDepartmentName: '内二护理单元', clinicalDepartmentIds: ['clin-1'], sortOrder: 20 },
          ],
        }),
        orders: vi.fn().mockResolvedValue([]),
        tasks: vi.fn().mockResolvedValue([]),
        executions: vi.fn().mockResolvedValue([]),
      },
      dictionaries: { systemEnum: inpatientSystemEnumMock() },
    } as unknown as RhnApi
    const ctx = {
      organization: { id: 'org-1', name: '县医院' },
      department: { id: 'dept-1', name: '内一护理单元', sdDepartmentProperty: 'NURSING' },
    } as ClinicalContext
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/inpatient/nurse-station']}>
          <InpatientNurseStation api={api} clinicalContext={ctx} />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await userEvent.click(await screen.findByText(/张三/))
    await userEvent.click(await screen.findByRole('button', { name: '转床' }))
    await userEvent.click(screen.getByLabelText('目标床位'))
    await userEvent.click(await screen.findByRole('option', { name: /内二病区.*05床/ }))
    await userEvent.type(screen.getByLabelText('转床原因'), '跨区调整')
    await userEvent.click(screen.getByRole('button', { name: '确认转床' }))

    expect(await screen.findByText(/跨区转至 内二病区 201房 05床，原床已进入待清洁状态，患者归属已移出当前病区/)).toBeInTheDocument()
    await waitFor(() => expect(wardBoard.mock.calls.length).toBeGreaterThanOrEqual(2))
    expect(screen.queryByRole('button', { name: '转床' })).not.toBeInTheDocument()
  })
})
