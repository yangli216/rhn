import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { InpatientAppointment, InpatientBed, InpatientEpisode } from '../../shared/api/inpatientApi'
import type { RhnApi } from '../../shared/rhnApi'
import { inpatientSystemEnumMock } from '../../test/inpatientSystemEnums'
import { InpatientAdmissionWorkspace } from './InpatientWorkspace'

const bed = (id: string, deptId: string, deptName: string, wardId: string, wardName: string, bedNo: string): InpatientBed => ({
  id, revision: 0, organizationId: 'org-1', departmentId: deptId, departmentName: deptName,
  wardId, wardName, roomId: `room-${wardId}`, roomName: '一病室', code: id, bedNo, bedType: 'PHYSICAL',
  genderRestriction: 'ANY', operationalStatus: 'AVAILABLE', displayStatus: 'AVAILABLE',
})

const beds = [
  bed('bed-1', 'dept-1', '内科', 'ward-1', '内一病区', '01床'),
  bed('bed-2', 'dept-2', '外科', 'ward-2', '外一病区', '08床'),
]

const unit = (id: string, name: string, sdOrgType: string) =>
  ({ id, name, sdOrgType, sdOrgStatus: 'ACTIVE', virtual: false })

const pendingAppointment = (patch: Partial<InpatientAppointment> = {}): InpatientAppointment => ({
  id: 'appt-1',
  revision: 0,
  appointmentNo: 'IPA26112600001',
  status: 'PENDING',
  statusText: '待入院',
  residentId: 'resident-2',
  residentName: '李四',
  healthRecordNo: 'HR0002',
  gender: '1',
  genderText: '男',
  birthDate: '1985-05-12',
  organizationId: 'org-1',
  sourceEncounterId: 'enc-op-1',
  sourceEncounterNo: 'OP20261126001',
  orderingPractitionerId: 'doc-1',
  orderingPractitionerName: '王医生',
  orderingDepartmentId: 'dept-1',
  orderingDepartmentName: '内科',
  admissionDepartmentId: 'dept-2',
  admissionDepartmentName: '外科',
  wardId: 'ward-2',
  wardName: '外一病区',
  expectedAdmissionDate: '2026-11-28',
  expiresOnDate: '2026-12-05',
  diagnosisCode: 'K35.800',
  diagnosisDisplay: '急性阑尾炎',
  diagnoses: [{
    code: 'K35.800',
    display: '急性阑尾炎',
    diagnosisType: 'PRIMARY',
    verificationStatus: 'CONFIRMED',
    diagnosisDomain: 'WESTERN_MEDICINE',
  }],
  admissionReason: '右下腹痛12小时加重',
  createdAt: '2026-11-26T09:00:00+08:00',
  updatedAt: '2026-11-26T09:00:00+08:00',
  ...patch,
})

const admittedEpisode: InpatientEpisode = {
  id: 'ep-100',
  revision: 0,
  episodeNo: 'IP20261126010',
  status: 'ADMITTED',
  residentId: 'resident-2',
  residentName: '李四',
  healthRecordNo: 'HR0002',
  gender: '1',
  organizationId: 'org-1',
  departmentId: 'dept-2',
  departmentName: '外科',
  admissionDepartmentId: 'dept-2',
  admissionDepartmentName: '外科',
  encounterId: 'enc-ip-100',
  encounterNo: 'IPENC100',
  wardId: 'ward-2',
  wardName: '外一病区',
  bedId: 'bed-2',
  bedNo: '08床',
  roomName: '一病室',
  paymentMethodCode: 'SELF_PAY',
  admittedAt: '2026-11-26T10:00:00+08:00',
}

const clinicalContext = { organization: { id: 'org-1', name: '县医院' }, department: { id: 'dept-1', name: '内科' } } as ClinicalContext

function renderWorkspace(inpatientOverrides: Record<string, unknown>) {
  const api = {
    inpatient: {
      bootstrap: vi.fn().mockResolvedValue({ beds, episodes: [] }),
      ...inpatientOverrides,
    },
    residents: {
      search: vi.fn().mockResolvedValue([]),
    },
    organization: {
      departments: vi.fn().mockResolvedValue([
        unit('dept-1', '内科', 'CLINICAL_DEPARTMENT'),
        unit('dept-2', '外科', 'CLINICAL_DEPARTMENT'),
        unit('ward-1', '内一病区', 'NURSING_UNIT'),
        unit('ward-2', '外一病区', 'NURSING_UNIT'),
      ]),
    },
    dictionaries: {
      resolve: vi.fn().mockResolvedValue([]),
      applicable: vi.fn().mockResolvedValue([]),
      systemEnum: inpatientSystemEnumMock(),
    },
    billing: {
      cashierPaymentMethods: vi.fn().mockResolvedValue([
        { code: 'CASH', name: '现金' },
      ]),
    },
  } as unknown as RhnApi

  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  vi.stubGlobal('crypto', { randomUUID: () => 'cmd-appt-1' })
  render(<QueryClientProvider client={client}><InpatientAdmissionWorkspace api={api} clinicalContext={clinicalContext} /></QueryClientProvider>)
  return api
}

async function pick(label: string, option: string | RegExp) {
  await userEvent.click(screen.getByLabelText(label))
  await userEvent.click(screen.getByRole('option', { name: option }))
}

describe('InpatientAdmissionWorkspace appointment import', () => {
  it('queries pending appointments, imports fields with OUTPATIENT source, allows edit, and submits appointmentId', async () => {
    const appointment = pendingAppointment()
    const appointmentsMock = vi.fn().mockResolvedValue([appointment])
    const admitMock = vi.fn().mockResolvedValue(admittedEpisode)
    renderWorkspace({ appointments: appointmentsMock, admit: admitMock })

    await userEvent.click(await screen.findByRole('button', { name: '预约调入' }))

    await waitFor(() => {
      expect(appointmentsMock).toHaveBeenCalledWith({ status: 'PENDING', keyword: undefined })
    })
    expect(await screen.findByText('IPA26112600001')).toBeTruthy()
    expect(screen.getByText('外科')).toBeTruthy()
    expect(screen.getByText('外一病区')).toBeTruthy()
    expect(screen.getByText('2026-11-28')).toBeTruthy()
    expect(screen.getByText('内科 · 王医生')).toBeTruthy()
    expect(screen.getByText('急性阑尾炎')).toBeTruthy()

    const dialog = screen.getByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('检索待入院预约'), '李四')
    await userEvent.click(within(dialog).getByRole('button', { name: '查询' }))
    await waitFor(() => {
      expect(appointmentsMock).toHaveBeenCalledWith({ status: 'PENDING', keyword: '李四' })
    })

    await userEvent.click(screen.getByRole('button', { name: '调入登记' }))

    expect(await screen.findByText(/已调入住院预约/)).toBeTruthy()
    expect(screen.getByText('李四')).toBeTruthy()
    const reasonInput = screen.getByLabelText('入院情况 / 入院诊断描述') as HTMLTextAreaElement
    expect(reasonInput.value).toContain('门诊诊断：急性阑尾炎')
    expect(reasonInput.value).toContain('右下腹痛12小时加重')
    expect((screen.getByLabelText('入院科室') as HTMLElement).textContent).toContain('外科')
    expect((screen.getByLabelText('入院病区') as HTMLElement).textContent).toContain('外一病区')
    expect((screen.getByLabelText('入院途径') as HTMLElement).textContent).toContain('门诊建议入院')

    await userEvent.clear(reasonInput)
    await userEvent.type(reasonInput, '门诊诊断：急性阑尾炎；拟急诊手术')

    await pick('入院方式', '平车')
    await pick('入院病情', '急症')
    await pick('床位', /08床/)
    await pick('护理级别', '一级护理')
    await pick('付费方式', '自费')

    await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))

    await waitFor(() => {
      expect(admitMock).toHaveBeenCalledWith(expect.objectContaining({
        residentId: 'resident-2',
        admissionDepartmentId: 'dept-2',
        wardId: 'ward-2',
        bedId: 'bed-2',
        admissionSourceCode: 'OUTPATIENT',
        admissionReason: '门诊诊断：急性阑尾炎；拟急诊手术',
        appointmentId: 'appt-1',
      }))
    })
    expect(await screen.findByText('李四 已成功入院')).toBeTruthy()
    expect(screen.getByText('IP20261126010')).toBeTruthy()
  })

  it('keeps imported appointment associated when admission fails so user can retry', async () => {
    const appointment = pendingAppointment()
    const admitMock = vi.fn()
      .mockRejectedValueOnce(new Error('目标床位已被占用'))
      .mockResolvedValueOnce({ ...admittedEpisode, bedId: undefined, bedNo: undefined })
    renderWorkspace({
      appointments: vi.fn().mockResolvedValue([appointment]),
      admit: admitMock,
    })

    await userEvent.click(await screen.findByRole('button', { name: '预约调入' }))
    await userEvent.click(await screen.findByRole('button', { name: '调入登记' }))

    await pick('护理级别', '二级护理')
    await pick('付费方式', '自费')

    await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))

    expect(await screen.findByText('目标床位已被占用')).toBeTruthy()
    expect(screen.getByText(/已调入住院预约/)).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: '确认入院登记' }))
    await waitFor(() => {
      expect(admitMock).toHaveBeenCalledTimes(2)
    })
    expect(admitMock.mock.calls[1][0]).toEqual(expect.objectContaining({
      appointmentId: 'appt-1',
    }))
    expect(await screen.findByText('李四 已成功入院')).toBeTruthy()
  })

  it('requires reason and cancels pending appointment from import dialog', async () => {
    const appointment = pendingAppointment()
    let activeAppointments: InpatientAppointment[] = [appointment]
    const appointmentsMock = vi.fn().mockImplementation(() => Promise.resolve([...activeAppointments]))
    const cancelMock = vi.fn().mockImplementation(() => {
      activeAppointments = []
      return Promise.resolve({ ...appointment, status: 'CANCELLED', statusText: '已取消' })
    })
    renderWorkspace({
      appointments: appointmentsMock,
      cancelAppointment: cancelMock,
    })

    await userEvent.click(await screen.findByRole('button', { name: '预约调入' }))
    await userEvent.click(await screen.findByRole('button', { name: '取消预约' }))

    const confirmCancelBtn = screen.getByRole('button', { name: '确认取消预约' })
    expect(confirmCancelBtn).toHaveClass('ui-button--danger')
    await userEvent.click(confirmCancelBtn)
    expect(await screen.findByText('请填写取消原因')).toBeTruthy()
    expect(cancelMock).not.toHaveBeenCalled()

    await userEvent.type(screen.getByLabelText('取消原因'), '患者改期住院')
    await userEvent.click(confirmCancelBtn)

    await waitFor(() => {
      expect(cancelMock).toHaveBeenCalledWith('appt-1', '患者改期住院')
    })
    expect(await screen.findByText('暂无待入院住院预约')).toBeTruthy()
  })
})
