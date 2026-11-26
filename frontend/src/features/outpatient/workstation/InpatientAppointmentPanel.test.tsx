import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { InpatientAppointment } from '../../../shared/api/inpatientApi'
import type { Encounter } from '../../../shared/model'
import type { RhnApi } from '../../../shared/rhnApi'
import { EncounterCompletionDialog } from '../record/EncounterCompletionDialog'
import { createCompletionBillingWriter } from '../record/completionBillingWrites'
import { InpatientAppointmentPanel } from './InpatientAppointmentPanel'

function sampleEncounter(): Encounter {
  return {
    id: 'enc-1',
    residentId: 'res-1',
    encounterNo: 'OP26112600001',
    organizationId: 'org-1',
    departmentId: 'dept-gp',
    status: 'IN_PROGRESS',
    chiefComplaint: '反复胸闷气促',
    diagnoses: [{
      conceptId: 'diag-1',
      code: 'I50.9',
      display: '心力衰竭',
      type: 'PRIMARY',
      diagnosisDomain: 'WESTERN_MEDICINE',
    }],
    registeredAt: '2026-11-26T01:00:00Z',
    startedAt: '2026-11-26T01:10:00Z',
  }
}

function sampleAppointment(overrides: Partial<InpatientAppointment> = {}): InpatientAppointment {
  return {
    id: 'appt-1',
    revision: 0,
    appointmentNo: 'IPA26112600001',
    status: 'PENDING',
    statusText: '待入院',
    residentId: 'res-1',
    residentName: '张三',
    healthRecordNo: 'RHN0001',
    gender: '1',
    organizationId: 'org-1',
    sourceEncounterId: 'enc-1',
    sourceEncounterNo: 'OP26112600001',
    orderingPractitionerId: 'prac-1',
    orderingPractitionerName: '王医生',
    orderingDepartmentId: 'dept-gp',
    orderingDepartmentName: '全科门诊',
    admissionDepartmentId: 'dept-surg',
    admissionDepartmentName: '外科门诊',
    wardId: 'ward-1',
    wardName: '综合病区',
    expectedAdmissionDate: '2026-11-27',
    expiresOnDate: '2026-12-04',
    diagnosisCode: 'I50.9',
    diagnosisDisplay: '心力衰竭',
    diagnoses: [{
      code: 'I50.9',
      display: '心力衰竭',
      diagnosisType: 'PRIMARY',
      verificationStatus: 'CONFIRMED',
    }],
    admissionReason: '心功能恶化需住院治疗',
    createdAt: '2026-11-26T02:00:00Z',
    updatedAt: '2026-11-26T02:00:00Z',
    ...overrides,
  }
}

describe('InpatientAppointmentPanel & completion reminder', () => {
  it('defaults outpatient diagnosis, supports creating and cancelling an appointment', async () => {
    const user = userEvent.setup()
    let rows: InpatientAppointment[] = []
    const createAppointment = vi.fn(async (input) => {
      const created = sampleAppointment({
        admissionDepartmentId: input.admissionDepartmentId,
        admissionDepartmentName: input.admissionDepartmentId === 'dept-surg' ? '外科门诊' : '全科门诊',
        expectedAdmissionDate: input.expectedAdmissionDate,
        admissionReason: input.admissionReason,
      })
      rows = [created]
      return created
    })
    const cancelAppointment = vi.fn(async (_id, reason) => {
      const updated = sampleAppointment({ status: 'CANCELLED', statusText: '已取消', cancelReason: reason })
      rows = [updated]
      return updated
    })
    const api = {
      inpatient: {
        appointmentOptions: vi.fn(async () => ({
          validityDays: 7,
          departments: [
            { id: 'dept-gp', code: 'GENERAL', name: '全科门诊' },
            { id: 'dept-surg', code: 'SURGERY', name: '外科门诊' },
          ],
          wards: [{ id: 'ward-1', name: '综合病区', departmentId: 'dept-ward' }],
        })),
        appointments: vi.fn(async () => rows),
        createAppointment,
        cancelAppointment,
      },
    } as unknown as RhnApi

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <InpatientAppointmentPanel encounter={sampleEncounter()} api={api} canEdit />
      </QueryClientProvider>,
    )

    const diagInput = await screen.findByLabelText('入院诊断')
    expect((diagInput as HTMLInputElement).value).toBe('心力衰竭')

    await user.click(screen.getByRole('combobox', { name: '拟入院科室' }))
    await user.click(await screen.findByRole('option', { name: '外科门诊' }))
    await user.type(screen.getByLabelText('入院原因 / 备注'), '建议收治外科住院')
    await user.click(screen.getByRole('button', { name: '开立住院预约' }))

    await waitFor(() => expect(createAppointment).toHaveBeenCalledTimes(1))
    expect(createAppointment.mock.calls[0][0].admissionDepartmentId).toBe('dept-surg')
    expect(createAppointment.mock.calls[0][0].diagnoses[0].code).toBe('I50.9')

    await waitFor(() => expect(screen.getByText(/患者已有待入院预约/)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: '开立住院预约' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: '取消预约' }))
    await user.type(screen.getByLabelText('取消预约原因'), '患者要求改期')
    await user.click(screen.getByRole('button', { name: '确认取消' }))

    await waitFor(() => expect(cancelAppointment).toHaveBeenCalledWith('appt-1', '患者要求改期'))
  })

  it('shows non-blocking gentle reminder in EncounterCompletionDialog when ADMISSION is selected without appointment', async () => {
    const user = userEvent.setup()
    const onComplete = vi.fn()
    const onOpenInpatientAppointment = vi.fn()
    const api = {
      context: { current: vi.fn().mockResolvedValue({ organizationId: 'org-1', departmentId: 'dept-gp' }) },
      billing: {
        statement: vi.fn().mockResolvedValue({
          accountId: 'acc-1',
          currencyCode: 'CNY',
          chargeAmount: 0,
          paymentAmount: 0,
          uninvoicedAmount: 0,
          outstandingAmount: 0,
          accountBalance: 0,
          charges: [],
          settlements: [],
          payments: [],
        }),
        paymentOrders: vi.fn().mockResolvedValue([]),
      },
      encounters: {
        serviceRequests: vi.fn().mockResolvedValue([]),
        medicationRequests: vi.fn().mockResolvedValue([]),
      },
      dictionaries: {
        applicable: vi.fn().mockResolvedValue([]),
      },
      clinicalDocuments: {
        list: vi.fn().mockResolvedValue([]),
      },
      inpatient: {
        appointments: vi.fn().mockResolvedValue([]),
      },
    } as unknown as RhnApi

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <EncounterCompletionDialog
          encounter={sampleEncounter()}
          api={api}
          signed
          ready
          busy={false}
          error={null}
          completionMode="SEPARATE_CONFIRMATIONS"
          configurationError={null}
          configurationLoading={false}
          onReloadConfiguration={vi.fn().mockResolvedValue(undefined)}
          canEdit
          billingWriter={createCompletionBillingWriter()}
          onClose={vi.fn()}
          onComplete={onComplete}
          onOpenInpatientAppointment={onOpenInpatientAppointment}
        />
      </QueryClientProvider>,
    )

    await user.click(screen.getByRole('combobox', { name: /就诊转归/ }))
    await user.click(await screen.findByRole('option', { name: '收治住院' }))

    await waitFor(() => expect(screen.getByText(/尚无有效的“待入院”住院预约/)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: '确认诊毕' })).not.toBeDisabled()

    await user.click(screen.getByRole('button', { name: '去开立住院预约' }))
    expect(onOpenInpatientAppointment).toHaveBeenCalledTimes(1)
  })
})
