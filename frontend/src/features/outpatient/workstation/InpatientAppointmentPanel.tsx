/* 门诊医生站住院预约抽屉 / 复用 doctor-referral-* 布局 / Select+DatePicker+FormField+Button+StatusBadge+Alert / 抽屉内独立滚动 / 无自定义 CSS */
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { InpatientAppointment, InpatientAppointmentDiagnosis } from '../../../shared/api/inpatientApi'
import type { Encounter } from '../../../shared/model'
import { businessToday } from '../../../shared/businessTime'
import { formatTime } from '../../../shared/format'
import { inpatientAppointmentStatusPresentation } from '../../../shared/presentation'
import { errorMessage, type RhnApi } from '../../../shared/rhnApi'
import { Alert, Button, DatePicker, EmptyState, FormField, LoadingState, Select, StatusBadge } from '../../../shared/ui'
import { commandCode } from './workstationShared'

function defaultDiagnosisText(encounter: Encounter): string {
  return encounter.diagnoses.map((item) => item.display).filter(Boolean).join('、')
}

function buildDiagnosisInputs(encounter: Encounter, text: string) {
  const trimmed = text.trim()
  if (!trimmed) return undefined
  if (trimmed === defaultDiagnosisText(encounter) && encounter.diagnoses.length > 0) {
    return encounter.diagnoses.map((item) => ({
      code: item.code || undefined,
      display: item.display,
      diagnosisType: item.type,
      verificationStatus: 'CONFIRMED' as const,
      conceptId: item.conceptId || undefined,
      diagnosisDomain: item.diagnosisDomain || undefined,
    }))
  }
  const byDisplay = new Map(encounter.diagnoses.map((item) => [item.display.trim(), item]))
  const parts = trimmed.split(/[、,，;；\n]+/).map((part) => part.trim()).filter(Boolean)
  return parts.map((display, index) => {
    const matched = byDisplay.get(display)
    return {
      code: matched?.code || undefined,
      display,
      diagnosisType: index === 0 ? ('PRIMARY' as const) : ('SECONDARY' as const),
      verificationStatus: 'CONFIRMED' as const,
      conceptId: matched?.conceptId || undefined,
      diagnosisDomain: matched?.diagnosisDomain || undefined,
    }
  })
}

function diagnosesSummary(item: InpatientAppointment): string {
  if (item.diagnoses?.length) {
    return item.diagnoses.map((diag: InpatientAppointmentDiagnosis) => diag.display).filter(Boolean).join('、')
  }
  return item.diagnosisDisplay || '未填写'
}

export function InpatientAppointmentPanel({ encounter, api, canEdit }: {
  encounter: Encounter
  api: RhnApi
  canEdit: boolean
}) {
  const queryClient = useQueryClient()
  const today = businessToday()
  const [admissionDepartmentId, setAdmissionDepartmentId] = useState('')
  const [wardId, setWardId] = useState('')
  const [expectedAdmissionDate, setExpectedAdmissionDate] = useState(today)
  const [diagnosisText, setDiagnosisText] = useState(() => defaultDiagnosisText(encounter))
  const [admissionReason, setAdmissionReason] = useState('')
  const [cancellingId, setCancellingId] = useState('')
  const [cancelReason, setCancelReason] = useState('')
  const [submitCommand, setSubmitCommand] = useState(() => commandCode('INP-APPT', encounter.id))
  const [syncedEncounterId, setSyncedEncounterId] = useState(encounter.id)

  if (syncedEncounterId !== encounter.id) {
    setSyncedEncounterId(encounter.id)
    setDiagnosisText(defaultDiagnosisText(encounter))
    setSubmitCommand(commandCode('INP-APPT', encounter.id))
  }

  const optionsQuery = useQuery({
    queryKey: ['inpatient-appointment-options'],
    queryFn: () => api.inpatient.appointmentOptions(),
  })
  const appointmentsQuery = useQuery({
    queryKey: ['inpatient-appointments', encounter.residentId],
    queryFn: () => api.inpatient.appointments({ residentId: encounter.residentId }),
  })

  const departments = useMemo(() => optionsQuery.data?.departments ?? [], [optionsQuery.data?.departments])
  const wards = optionsQuery.data?.wards ?? []
  const appointments = useMemo(() => appointmentsQuery.data ?? [], [appointmentsQuery.data])
  const activeAppointment = useMemo(
    () => appointments.find((item) => item.status === 'PENDING'),
    [appointments],
  )

  useEffect(() => {
    if (!admissionDepartmentId && departments.length > 0) {
      const sameDept = departments.find((item) => item.id === encounter.departmentId)
      setAdmissionDepartmentId(sameDept?.id ?? departments[0].id)
    }
  }, [admissionDepartmentId, departments, encounter.departmentId])

  const refreshAppointments = () => queryClient.invalidateQueries({
    queryKey: ['inpatient-appointments', encounter.residentId],
  })

  const createMutation = useMutation({
    mutationFn: () => api.inpatient.createAppointment({
      sourceEncounterId: encounter.id,
      residentId: encounter.residentId,
      admissionDepartmentId,
      wardId: wardId || undefined,
      expectedAdmissionDate,
      diagnoses: buildDiagnosisInputs(encounter, diagnosisText),
      admissionReason: admissionReason.trim() || undefined,
      commandCode: submitCommand,
    }),
    onSuccess: async () => {
      setAdmissionReason('')
      setWardId('')
      setSubmitCommand(commandCode('INP-APPT', encounter.id))
      await refreshAppointments()
    },
  })

  const cancelMutation = useMutation({
    mutationFn: (item: InpatientAppointment) => api.inpatient.cancelAppointment(item.id, cancelReason.trim()),
    onSuccess: async () => {
      setCancellingId('')
      setCancelReason('')
      await refreshAppointments()
    },
  })

  const canSubmit = canEdit
    && Boolean(admissionDepartmentId)
    && Boolean(expectedAdmissionDate)
    && !activeAppointment
    && !createMutation.isPending

  const error = optionsQuery.error || appointmentsQuery.error || createMutation.error || cancelMutation.error

  return (
    <div className="doctor-referral-coordination">
      <section className="doctor-referral-create">
        <header>
          <div>
            <strong>开立住院预约</strong>
            <small>允许跨科室预约；有效期默认 {optionsQuery.data?.validityDays ?? 7} 天，暂不锁定床位或收取押金。</small>
          </div>
        </header>
        {!canEdit && <Alert tone="info" placement="inline">当前不在接诊编辑状态，仅可查看历史预约。</Alert>}
        {activeAppointment && (
          <Alert tone="warning" placement="inline">
            患者已有待入院预约（{activeAppointment.admissionDepartmentName || '拟入院科室未记录'}，预计入院日期 {activeAppointment.expectedAdmissionDate}），需先取消或待办理入院后方可重新开立。
          </Alert>
        )}
        <div className="doctor-referral-form">
          <FormField label="拟入院科室" required>
            <Select
              aria-label="拟入院科室"
              value={admissionDepartmentId}
              clearable={false}
              disabled={!canEdit || departments.length === 0}
              loading={optionsQuery.isPending}
              emptyText="暂无可选临床科室"
              onChange={(value) => {
                setAdmissionDepartmentId(value)
                setSubmitCommand(commandCode('INP-APPT', encounter.id))
              }}
              options={departments.map((dept) => ({ value: dept.id, label: dept.name }))}
            />
          </FormField>
          <FormField label="拟入院病区" hint="可选">
            <Select
              aria-label="拟入院病区"
              value={wardId}
              placeholder="暂不指定病区"
              clearable
              disabled={!canEdit}
              emptyText="暂无可选病区"
              onChange={(value) => {
                setWardId(value)
                setSubmitCommand(commandCode('INP-APPT', encounter.id))
              }}
              options={wards.map((ward) => ({ value: ward.id, label: ward.name }))}
            />
          </FormField>
          <FormField label="预计入院日期" required>
            <DatePicker
              aria-label="预计入院日期"
              value={expectedAdmissionDate}
              min={today}
              clearable={false}
              disabled={!canEdit}
              onChange={(value) => {
                setExpectedAdmissionDate(value)
                setSubmitCommand(commandCode('INP-APPT', encounter.id))
              }}
            />
          </FormField>
          <FormField className="doctor-referral-form__wide" label="入院诊断" hint="默认带入本次门诊诊断，可调整">
            <input
              aria-label="入院诊断"
              value={diagnosisText}
              maxLength={500}
              disabled={!canEdit}
              placeholder="输入或调整入院诊断，多项可用顿号分隔"
              onChange={(event) => {
                setDiagnosisText(event.target.value)
                setSubmitCommand(commandCode('INP-APPT', encounter.id))
              }}
            />
          </FormField>
          <FormField className="doctor-referral-form__wide" label="入院原因 / 备注">
            <textarea
              aria-label="入院原因"
              rows={2}
              value={admissionReason}
              maxLength={1000}
              disabled={!canEdit}
              placeholder="简要说明建议住院的临床指征或注意事项"
              onChange={(event) => {
                setAdmissionReason(event.target.value)
                setSubmitCommand(commandCode('INP-APPT', encounter.id))
              }}
            />
          </FormField>
        </div>
        <div className="doctor-referral-submit">
          <Button
            size="sm"
            busy={createMutation.isPending}
            disabled={!canSubmit}
            onClick={() => createMutation.mutate()}
          >
            开立住院预约
          </Button>
        </div>
      </section>

      <section className="doctor-referral-history">
        <header>
          <strong>住院预约记录</strong>
          <small>{appointments.length} 条</small>
        </header>
        {appointmentsQuery.isPending ? (
          <LoadingState label="正在加载住院预约记录…" />
        ) : appointments.length === 0 ? (
          <EmptyState icon="tasks" title="暂无住院预约" copy="开立后的住院预约将同步供入院登记处调入。" />
        ) : (
          <div className="doctor-referral-list">
            {appointments.map((item) => {
              const badge = inpatientAppointmentStatusPresentation(item.status, item.statusText)
              return (
                <article key={item.id}>
                  <header>
                    <div>
                      <span>{item.appointmentNo}</span>
                      <strong>
                        {item.admissionDepartmentName || '科室未记录'}
                        {item.wardName ? ` · ${item.wardName}` : ''}
                      </strong>
                      <small>
                        预计入院 {item.expectedAdmissionDate} · 开单 {item.orderingPractitionerName || '医生'} · {formatTime(item.createdAt)}
                      </small>
                    </div>
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                  </header>
                  <dl>
                    <div><dt>入院诊断</dt><dd>{diagnosesSummary(item)}</dd></div>
                    {item.admissionReason && <div><dt>入院原因</dt><dd>{item.admissionReason}</dd></div>}
                    {item.careEpisodeNo && <div><dt>关联住院号</dt><dd>{item.careEpisodeNo}</dd></div>}
                    {item.cancelReason && <div><dt>取消原因</dt><dd>{item.cancelReason}</dd></div>}
                  </dl>
                  {item.status === 'PENDING' && (
                    <div className="doctor-referral-actions">
                      <Button
                        size="sm"
                        variant="text"
                        disabled={cancelMutation.isPending}
                        onClick={() => {
                          setCancellingId(item.id)
                          setCancelReason('')
                        }}
                      >
                        取消预约
                      </Button>
                    </div>
                  )}
                  {cancellingId === item.id && (
                    <div className="doctor-referral-reject">
                      <FormField label="取消原因" required>
                        <input
                          aria-label="取消预约原因"
                          value={cancelReason}
                          maxLength={1000}
                          placeholder="请填写取消住院预约的原因"
                          onChange={(event) => setCancelReason(event.target.value)}
                        />
                      </FormField>
                      <div>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={cancelMutation.isPending}
                          onClick={() => {
                            setCancellingId('')
                            setCancelReason('')
                          }}
                        >
                          返回
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          busy={cancelMutation.isPending}
                          disabled={!cancelReason.trim()}
                          onClick={() => cancelMutation.mutate(item)}
                        >
                          确认取消
                        </Button>
                      </div>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>
      {error && <Alert>{errorMessage(error)}</Alert>}
    </div>
  )
}
