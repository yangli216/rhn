import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { businessNowWallTime, businessWallTimeToIso } from '../../shared/businessTime'
import { useCashierPaymentMethods } from '../../shared/billing/useCashierPaymentMethods'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type {
  InpatientAdmissionDiagnosis,
  InpatientAdmissionOptions,
  InpatientAppointment,
  InpatientBed,
  InpatientDischargeDiagnosis,
  InpatientEpisode,
} from '../../shared/api/inpatientApi'
import type { DiseaseConcept } from '../../shared/api/masterDataApi'
import { genderLabel } from '../../shared/format'
import { formatAge, formatDateTime } from '../../shared/utils/displayFormat'
import type { ApiError, Resident } from '../../shared/model'
import { diagnosisDomainLabel } from '../../shared/presentation'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import {
  Alert, Button, ClinicalResourceSearch, DateTimePicker, DescriptionList, Dialog, DictionarySelect,
  EmptyState, FormField, ListItemButton, LoadingState, Panel, PanelHead, PatientIdentitySearch,
  SearchField, Select, SelectableList, StatusBadge, type ClinicalResourceOption,
} from '../../shared/ui'
import { FormPage } from '../../shared/ui/templates/PageTemplates'
import { useSystemEnum } from '../../shared/ui/useSystemEnum'
import '../../styles/features/inpatient.css'
import { AdmissionBedPickerDialog } from './AdmissionBedPickerDialog'
import {
  assignableBeds, BedBoard, bedOptionLabel, formatMoney, sortBeds,
} from './InpatientBedBoard'
import {
  EpisodeDetail,
  InpatientAdmissionQueryWorkspace as AdmissionQueryWorkspaceView,
  PatientRow,
} from './InpatientAdmissionQueryWorkspace'
import { useRetryableCommand } from '../../shared/hooks/useRetryableCommand'
import { useDoctorEdit } from './useDoctorStationGuard'
import { useInsuranceRetry } from './useInsuranceRetry'
import { QuickResidentCreateDialog } from './QuickResidentCreateDialog'

export { AdmissionBedPickerDialog, BedBoard, EpisodeDetail, PatientRow, QuickResidentCreateDialog }

interface AdmissionCompletion {
  episode: InpatientEpisode
  depositAmount?: number
  depositPaymentMethodName?: string
  depositPaymentNo?: string
  depositError?: string
}

const MAX_QUICK_DEPOSIT_AMOUNT = 999_999_999.99

type AdmissionWayCode = 'OUTPATIENT' | 'EMERGENCY' | 'REFERRAL' | 'DIRECT'
type AdmissionMethodCode = 'WALKING' | 'WHEELCHAIR' | 'STRETCHER' | 'AMBULANCE'
type AdmissionConditionCode = 'GENERAL' | 'URGENT' | 'CRITICAL'
type NursingLevelCode = 'SPECIAL' | 'LEVEL_I' | 'LEVEL_II' | 'LEVEL_III'
type PaymentMethodCode = 'SELF_PAY' | 'BASIC_MEDICAL_INSURANCE' | 'COMMERCIAL_INSURANCE' | 'OTHER'

const DEFAULT_ADMISSION_WAY: AdmissionWayCode = 'OUTPATIENT'
const DEFAULT_METHOD: AdmissionMethodCode = 'WALKING'
const DEFAULT_CONDITION: AdmissionConditionCode = 'GENERAL'
const DEFAULT_LEVEL: NursingLevelCode = 'LEVEL_III'
const DEFAULT_PAYMENT: PaymentMethodCode = 'BASIC_MEDICAL_INSURANCE'

const ADMISSION_WAY_OPTIONS: Array<{ value: AdmissionWayCode; label: string }> = [
  { value: 'OUTPATIENT', label: '门诊建议入院' },
  { value: 'EMERGENCY', label: '急诊入院' },
  { value: 'REFERRAL', label: '转诊入院' },
  { value: 'DIRECT', label: '直接入院' },
]

function admissionTypeFromWay(way: AdmissionWayCode): 'GENERAL' | 'EMERGENCY' | 'TRANSFER' {
  if (way === 'EMERGENCY') return 'EMERGENCY'
  if (way === 'REFERRAL') return 'TRANSFER'
  return 'GENERAL'
}

function isBedConflictError(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const apiErr = error as Partial<ApiError> & { status?: number }
  if (apiErr.status === 409) return true
  const code = typeof apiErr.code === 'string' ? apiErr.code : ''
  return code === 'HTTP_409'
    || code === 'INPATIENT_REVISION_CONFLICT'
    || code === 'INPATIENT_ROOM_INACTIVE'
    || code.startsWith('INPATIENT_BED_')
}

function validateDepositPrecision(raw: string, precision?: string): string | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return '请输入有效的正数金额'
  const num = Number(trimmed)
  if (!Number.isFinite(num) || num <= 0) return '请输入大于 0 的金额'
  if (num > MAX_QUICK_DEPOSIT_AMOUNT) return '预交金金额不能超过 999,999,999.99 元'
  const decimals = trimmed.includes('.') ? trimmed.split('.')[1].length : 0
  if (precision === '0.1' && decimals > 1) return '当前支付方式仅支持最多 1 位小数（角）'
  if (decimals > 2) return '预交金金额最多支持 2 位小数（分）'
  return undefined
}

async function loadInpatientBootstrap(api: RhnApi, status: 'ACTIVE' | 'ALL', keyword?: string) {
  const value = await api.inpatient.bootstrap(status, keyword)
  if (!value || !Array.isArray(value.beds) || !Array.isArray(value.episodes)) {
    throw new Error('入院登记数据加载不完整，请重试')
  }
  return value
}

export function InpatientAdmissionWorkspace({ api, clinicalContext, onNavigate }: {
  api: RhnApi
  clinicalContext: ClinicalContext
  onNavigate?: (path: string) => void
}) {
  const queryClient = useQueryClient()
  const [formVersion, setFormVersion] = useState(0)
  const [completed, setCompleted] = useState<AdmissionCompletion | null>(null)
  const bootstrap = useQuery({
    queryKey: ['inpatient-bootstrap', clinicalContext.organization.id, 'admission'],
    queryFn: () => loadInpatientBootstrap(api, 'ACTIVE'),
  })
  const beds = bootstrap.data?.beds ?? []
  const activeEpisodes = bootstrap.data?.episodes ?? []

  useEffect(() => {
    setCompleted(null)
  }, [clinicalContext.organization.id])

  const openQuery = (episodeId?: string) => onNavigate?.(
    episodeId ? `/inpatient/admission-query?episodeId=${encodeURIComponent(episodeId)}` : '/inpatient/admission-query',
  )
  const pageProps = { title: '入院登记', eyebrow: '住院医疗 · 登记窗口' } as const
  const queryButton = <Button variant="secondary" onClick={() => openQuery()}>查询登记记录</Button>

  if (completed) {
    const depositFailed = Boolean(completed.depositError)
    const depositPath = `/inpatient/deposits?encounterId=${encodeURIComponent(completed.episode.encounterId)}`
    return <FormPage {...pageProps} onSubmit={(event) => event.preventDefault()}
      footer={<>
        <Button type="button" variant="secondary" onClick={() => openQuery(completed.episode.id)}>查询登记记录</Button>
        <Button type="button" variant={depositFailed ? 'primary' : 'secondary'} onClick={() => onNavigate?.(depositPath)}>预交金管理</Button>
        <Button type="button" variant={depositFailed ? 'secondary' : 'primary'} onClick={() => setCompleted(null)}>继续登记</Button>
      </>}>
      <AdmissionResult api={api} value={completed} onOpenDeposits={onNavigate ? () => onNavigate(depositPath) : undefined} />
    </FormPage>
  }
  if (bootstrap.isPending || bootstrap.isError) {
    return <FormPage {...pageProps} onSubmit={(event) => event.preventDefault()}
      feedback={bootstrap.error ? <Alert>{errorMessage(bootstrap.error)}</Alert> : undefined} footer={queryButton}>
      {bootstrap.isPending ? <LoadingState label="正在加载病区与床位…" /> :
        <Alert tone="warning" placement="inline">
          <div className="inpatient-alert-row">
            <span>床位信息加载失败，请重试。</span>
            <Button size="sm" variant="secondary" onClick={() => void bootstrap.refetch()}>重试床位查询</Button>
          </div>
        </Alert>}
    </FormPage>
  }
  return <AdmissionForm key={`${clinicalContext.organization.id}-${formVersion}`} onReset={() => setFormVersion((value) => value + 1)}
    api={api} clinicalContext={clinicalContext} beds={beds} activeEpisodes={activeEpisodes} organizationId={clinicalContext.organization.id}
    pageProps={pageProps} onOpenQuery={openQuery}
    onSuccess={async (value) => {
      setCompleted(value)
      await queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] })
      await queryClient.invalidateQueries({ queryKey: ['inpatient-appointments'] })
    }} />
}

/** 位置文本：科室 · 病区 · 床位；未分床显示“未分床，待分配”。 */
function placementText(episode: InpatientEpisode) {
  const bed = episode.bedNo ? [episode.roomName, episode.bedNo].filter(Boolean).join(' ') : '未分床，待分配'
  return [episode.admissionDepartmentName ?? episode.departmentName, episode.wardName, bed].filter(Boolean).join(' · ')
}

function AdmissionResult({ api, value, onOpenDeposits }: {
  api: RhnApi
  value: AdmissionCompletion
  onOpenDeposits?: () => void
}) {
  const { episode } = value
  const { retries, submit } = useInsuranceRetry(api, episode.organizationId)
  const retry = retries[episode.id]
  const registration = retry?.receipt?.insuranceRegistration ?? episode.insuranceRegistration
  const insuranceApplies = episode.paymentMethodCode === 'BASIC_MEDICAL_INSURANCE'
    || (registration !== undefined && registration.status !== 'NOT_REQUIRED')
  return <Panel className="inpatient-admission-result">
    <PanelHead title={`${episode.residentName} 已成功入院`}
      meta={value.depositError
        ? <StatusBadge tone="warning">入院完成 · 待补收预交金</StatusBadge>
        : <StatusBadge tone="success">登记完成</StatusBadge>} />
    <DescriptionList columns={3} variant="plain" items={[
      { label: '住院号', value: episode.episodeNo },
      { label: '科室 · 病区 · 床位', value: placementText(episode), span: 2 },
    ]} />
    {value.depositAmount !== undefined && !value.depositError && <Alert tone="success" placement="inline">
      快捷预交金 {formatMoney(value.depositAmount)}
      {value.depositPaymentMethodName ? `（${value.depositPaymentMethodName}）` : ''}已收取
      {value.depositPaymentNo ? `，凭证号 ${value.depositPaymentNo}` : ''}，可在“预交金管理”中查看流水。
    </Alert>}
    {value.depositError && <Alert tone="warning" placement="inline">
      <div className="inpatient-alert-row">
        <span>
          入院登记已完成，但快捷预交金
          {value.depositAmount !== undefined ? ` ${formatMoney(value.depositAmount)}` : ''}
          {value.depositPaymentMethodName ? `（${value.depositPaymentMethodName}）` : ''}
          收取失败：{value.depositError}。如因网络超时失败，请先在“预交金管理”核对流水，确认未入账后再补收。
        </span>
        {onOpenDeposits && <Button type="button" size="sm" variant="secondary" onClick={onOpenDeposits}>
          前往预交金管理补办
        </Button>}
      </div>
    </Alert>}
    {insuranceApplies && registration?.status === 'REGISTERED' && <Alert tone="success" placement="inline">
      医保住院登记成功，医保住院号 <strong>{registration.insuranceVisitNo || '—'}</strong>
      {registration.registeredAt ? `（${formatDateTime(registration.registeredAt)}）` : ''}。</Alert>}
    {insuranceApplies && registration?.status !== 'REGISTERED' && <Alert tone="warning" placement="inline">
      <div className="inpatient-alert-row">
        <span>
          {registration?.status === 'FAILED'
            ? `医保住院登记失败：${registration.message || '医保未返回失败原因'}。入院已完成，可重试医保登记。`
            : '医保住院登记尚未完成，可重试医保登记。'}
        </span>
        <Button size="sm" variant="secondary" busy={retry?.pending} onClick={() => submit(episode)}>
          {retry?.pending ? '医保登记中' : '重试医保登记'}
        </Button>
      </div>
    </Alert>}
    {Boolean(retry?.error) && <Alert>{errorMessage(retry.error)}</Alert>}
  </Panel>
}

/** @deprecated Use the role-oriented inpatient workspaces instead. */
export const InpatientWorkspace = InpatientAdmissionWorkspace

export function InpatientAdmissionQueryWorkspace({ api, clinicalContext }: {
  api: RhnApi
  clinicalContext: ClinicalContext
}) {
  return <AdmissionQueryWorkspaceView api={api} clinicalContext={clinicalContext}
    renderAssignBedDialog={({ episode, onClose, onSuccess }) => (
      <AssignBedDialog api={api} episode={episode} onClose={onClose} onSuccess={onSuccess} />
    )} />
}

function localDateTimeValue() {
  return businessNowWallTime()
}

const NO_BED = '__NO_BED__'

interface UnitOption { value: string; label: string }

/** 入院科室（临床科室）、入院病区与在职临床医师选项；兼容轻量测试桩。 */
function useAdmissionUnits(api: RhnApi, organizationId: string, beds: InpatientBed[]) {
  const optionsQuery = useQuery<InpatientAdmissionOptions | null>({
    queryKey: ['inpatient-admission-options', organizationId],
    queryFn: async () => {
      if (typeof api.inpatient.admissionOptions === 'function') {
        const res = await api.inpatient.admissionOptions()
        if (res && Array.isArray(res.clinicalDepartments) && Array.isArray(res.wards)) {
          return res
        }
      }
      try {
        const list = await api.organization.departments(organizationId)
        const active = list.filter((value) => value.sdOrgStatus === 'ACTIVE' && !value.virtual)
        const clinical = active.filter((value) => value.sdOrgType === 'CLINICAL_DEPARTMENT')
        const nursingWards = active.filter((value) => value.sdOrgType === 'NURSING_UNIT')
        const wardMap = new Map<string, string>()
        beds.forEach((bed) => {
          if (bed.wardId && !wardMap.has(bed.wardId)) wardMap.set(bed.wardId, bed.wardName || bed.wardId)
        })
        const wards = wardMap.size > 0
          ? [...wardMap.entries()].map(([id, name], index) => ({
            id, code: id, name, nursingDepartmentId: id, nursingDepartmentName: name,
            clinicalDepartmentIds: clinical.map((dept) => dept.id), sortOrder: (index + 1) * 10,
          }))
          : nursingWards.map((dept, index) => ({
            id: dept.id, code: dept.code, name: dept.name, nursingDepartmentId: dept.id,
            nursingDepartmentName: dept.name, clinicalDepartmentIds: clinical.map((c) => c.id),
            sortOrder: (index + 1) * 10,
          }))
        const allWardIds = wards.map((ward) => ward.id)
        return {
          clinicalDepartments: clinical.map((dept) => ({
            id: dept.id, code: dept.code, name: dept.name, wardIds: allWardIds,
          })),
          wards,
          attendingDoctors: [],
        }
      } catch {
        return null
      }
    },
    staleTime: 60_000,
  })
  return useMemo(() => {
    const data = optionsQuery.data
    if (data) {
      return {
        loading: optionsQuery.isPending,
        clinicalDepartments: data.clinicalDepartments,
        wards: data.wards,
        attendingDoctors: data.attendingDoctors ?? [],
      }
    }
    const seenDepts = new Map<string, string>()
    const seenWards = new Map<string, string>()
    beds.forEach((bed) => {
      if (bed.departmentId && !seenDepts.has(bed.departmentId)) seenDepts.set(bed.departmentId, bed.departmentName || bed.departmentId)
      if (bed.wardId && !seenWards.has(bed.wardId)) seenWards.set(bed.wardId, bed.wardName || bed.wardId)
    })
    const wardIds = [...seenWards.keys()]
    const deptIds = [...seenDepts.keys()]
    return {
      loading: optionsQuery.isPending,
      clinicalDepartments: [...seenDepts.entries()].map(([id, name]) => ({ id, code: id, name, wardIds })),
      wards: [...seenWards.entries()].map(([id, name], idx) => ({
        id, code: id, name, nursingDepartmentId: id, nursingDepartmentName: name,
        clinicalDepartmentIds: deptIds, sortOrder: (idx + 1) * 10,
      })),
      attendingDoctors: [],
    }
  }, [beds, optionsQuery.data, optionsQuery.isPending])
}

function AdmissionPatientBar({
  api,
  resident,
  activeEpisodeByResidentId,
  onSelect,
  onClear,
  searchRef,
  submitting,
  onQuickCreate,
  trailing,
}: {
  api: RhnApi
  resident: Resident | null
  activeEpisodeByResidentId: Map<string, InpatientEpisode>
  onSelect: (value: Resident) => void
  onClear: () => void
  searchRef: Ref<HTMLInputElement>
  submitting: boolean
  onQuickCreate: (query: string) => void
  trailing: ReactNode
}) {
  return <Panel className="inpatient-admission-patient" aria-label="患者确认">
    {resident ? <div className="inpatient-admission-patient__identity">
      <span className={`resident-avatar ${resident.gender.toLowerCase()}`} aria-hidden="true">{resident.fullName.slice(-1)}</span>
      <strong>{resident.fullName}</strong>
      <DescriptionList columns={4} variant="plain" items={[
        { label: '性别 · 年龄', value: `${resident.genderText || genderLabel(resident.gender)} · ${formatAge(resident.birthDate)}` },
        { label: '健康档案号', value: resident.healthRecordNo },
        { label: '身份证', value: resident.maskedNationalId || '未登记' },
        { label: '联系电话', value: resident.phone || '未登记' },
      ]} />
      <Button variant="secondary" disabled={submitting} onClick={onClear}>重新选择</Button>
    </div> : <PatientIdentitySearch className="inpatient-admission-patient__search" queryKey="inpatient-admission"
      search={api.residents.search} selected={resident} inputRef={searchRef} compact showInitialEmpty={false}
      showSelectedSummary={false} hideResultsWhenSelected onSelect={onSelect}
      emptyCopy="输入姓名、证件号、手机号或档案号检索居民。"
      getOptionDisabledReason={(value) => value.deceased ? '已死亡，不能办理入院'
        : value.status !== 'ACTIVE' ? '居民档案状态不可用' : undefined}
      renderOptionBadge={(value) => {
        const activeEp = activeEpisodeByResidentId.get(value.id)
        if (!activeEp) return null
        return <StatusBadge tone="warning">
          在院 · {[activeEp.wardName, activeEp.bedNo ?? '未分床'].filter(Boolean).join(' ')}
        </StatusBadge>
      }}
      candidateAction={(searchQuery) => (
        <footer className="inpatient-quick-resident-action">
          <Button variant="secondary" onClick={() => onQuickCreate(searchQuery)}>均非本人，继续建档</Button>
        </footer>
      )}
      emptyAction={(searchQuery) => (
        <Button size="sm" variant="primary" onClick={() => onQuickCreate(searchQuery)}>快捷新建居民档案</Button>
      )} />}
    <div className="inpatient-admission-patient__trailing">{trailing}</div>
  </Panel>
}

function AdmissionForm({ api, clinicalContext, beds, activeEpisodes, organizationId, pageProps, onReset, onOpenQuery, onSuccess }: {
  api: RhnApi
  clinicalContext: ClinicalContext
  beds: InpatientBed[]
  activeEpisodes: InpatientEpisode[]
  organizationId: string
  pageProps: { title: string; eyebrow: string }
  onReset: () => void
  onOpenQuery: (episodeId?: string) => void
  onSuccess: (value: AdmissionCompletion) => void | Promise<void>
}) {
  const queryClient = useQueryClient()
  const units = useAdmissionUnits(api, organizationId, beds)
  // 入院登记封闭码值由后端系统枚举发布，同时为高频默认值提供无闪烁展示。
  const admissionSources = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_ADMISSION_SOURCE')
  const admissionMethods = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_ADMISSION_METHOD')
  const admissionConditions = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_CONDITION')
  const nursingLevels = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_NURSING_LEVEL')
  const diets = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_DIET')
  const paymentMethods = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_PAYMENT_METHOD')

  const pendingAppointmentsQuery = useQuery({
    queryKey: ['inpatient-appointments', organizationId, 'PENDING', ''],
    queryFn: () => (typeof api.inpatient.appointments === 'function'
      ? api.inpatient.appointments({ status: 'PENDING' })
      : Promise.resolve([])),
    staleTime: 30_000,
  })
  const pendingAppointments = useMemo(
    () => (pendingAppointmentsQuery.data ?? []).filter((item) => item.status === 'PENDING'),
    [pendingAppointmentsQuery.data],
  )

  const [resident, setResident] = useState<Resident | null>(null)
  const [importedAppointment, setImportedAppointment] = useState<InpatientAppointment | null>(null)
  const [detachedId, setDetachedId] = useState<string>()
  const [replacement, setReplacement] = useState<InpatientAppointment>()
  const [manualConfirmId, setManualConfirmId] = useState<string>()
  const [appointmentDialogOpen, setAppointmentDialogOpen] = useState(false)
  const [quickCreateOpen, setQuickCreateOpen] = useState(false)
  const [quickCreateQuery, setQuickCreateQuery] = useState('')
  const [bedPickerOpen, setBedPickerOpen] = useState(false)
  const [leaveConfirmTarget, setLeaveConfirmTarget] = useState<string | null>(null)

  const [departmentId, setDepartmentId] = useState('')
  const [wardId, setWardId] = useState('')
  const [bedId, setBedId] = useState('')
  const [initialTime, setInitialTime] = useState(localDateTimeValue)
  const [admittedAt, setAdmittedAt] = useState(initialTime)
  const [admissionSource, setAdmissionSource] = useState<AdmissionWayCode>(DEFAULT_ADMISSION_WAY)
  const [method, setMethod] = useState<AdmissionMethodCode>(DEFAULT_METHOD)
  const [condition, setCondition] = useState<AdmissionConditionCode>(DEFAULT_CONDITION)
  const [level, setLevel] = useState<NursingLevelCode>(DEFAULT_LEVEL)
  const [diet, setDiet] = useState('')
  const [payment, setPayment] = useState<PaymentMethodCode>(DEFAULT_PAYMENT)
  const [primaryPractitionerId, setPrimaryPractitionerId] = useState('')
  const [initialDiagnoses, setInitialDiagnoses] = useState<InpatientAdmissionDiagnosis[]>([])
  const [selectedDiagnosis, setSelectedDiagnosis] = useState<ClinicalResourceOption<DiseaseConcept>>()
  const [reason, setReason] = useState('')
  const [referralOrganization, setReferralOrganization] = useState('')
  const [contactName, setContactName] = useState('')
  const [contactRelationshipCode, setContactRelationshipCode] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [note, setNote] = useState('')
  const [depositAmount, setDepositAmount] = useState('')
  const [chosenDepositMethod, setDepositPaymentMethod] = useState('')
  const [submitAttempted, setSubmitAttempted] = useState(false)
  const [clearAction, setClearAction] = useState<'reselect' | 'reset' | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const continueRef = useRef<HTMLButtonElement>(null)
  const formId = useId()
  const [bedConflictRefreshed, setBedConflictRefreshed] = useState(false)

  // 幂等请求号绑定到单次表单会话，仅在重置表单、切换患者或提交成功后刷新 UUID。
  const commandCodeRef = useRef(`ADMIT-${crypto.randomUUID()}`)
  const depositPaymentNoRef = useRef(`IPD-${crypto.randomUUID().slice(0, 12)}`)
  const feedbackRef = useRef<HTMLDivElement>(null)

  const depositMethods = useCashierPaymentMethods(api, clinicalContext)
  const quickDepositPaymentOptions = depositMethods.options.map((item) => ({ value: item.code, label: item.name }))
  const depositPaymentMethod = chosenDepositMethod || quickDepositPaymentOptions[0]?.value || ''
  const selectedDepositOption = depositMethods.options.find((item) => item.code === depositPaymentMethod)
  const depositRequested = depositAmount.trim().length > 0
  const depositPrecisionError = depositRequested
    ? validateDepositPrecision(depositAmount, selectedDepositOption?.precision)
    : undefined
  const parsedDepositAmount = Number(depositAmount)
  const validDepositAmount = depositRequested && !depositPrecisionError && Number.isFinite(parsedDepositAmount) && parsedDepositAmount > 0

  const activeEpisodeByResidentId = useMemo(() => {
    const map = new Map<string, InpatientEpisode>()
    activeEpisodes.forEach((ep) => {
      if (ep.status === 'ADMITTED') map.set(ep.residentId, ep)
    })
    return map
  }, [activeEpisodes])

  const activeEpisodeForSelected = resident ? activeEpisodeByResidentId.get(resident.id) : undefined
  const matchingPendingAppointment = useMemo(() => {
    if (!resident || importedAppointment || activeEpisodeForSelected) return undefined
    return pendingAppointments.find((item) => item.residentId === resident.id)
  }, [activeEpisodeForSelected, importedAppointment, pendingAppointments, resident])

  const activeWardIds = useMemo(() => new Set(units.wards.map((ward) => ward.id)), [units.wards])

  // 默认仅展示已关联至少一个启用病区的临床科室；同时保障已选科室（如旧预约调入）仍可见。
  const linkedClinicalDepartments = useMemo(() => {
    return units.clinicalDepartments.filter((dept) =>
      dept.wardIds.some((id) => activeWardIds.has(id)) || dept.id === departmentId,
    )
  }, [activeWardIds, departmentId, units.clinicalDepartments])

  const visibleDepartmentOptions = useMemo<UnitOption[]>(() => {
    const selectedWard = wardId ? units.wards.find((item) => item.id === wardId) : undefined
    const filtered = selectedWard
      ? linkedClinicalDepartments.filter((dept) => selectedWard.clinicalDepartmentIds.includes(dept.id) || dept.id === departmentId)
      : linkedClinicalDepartments
    return filtered.map((dept) => ({ value: dept.id, label: dept.name }))
  }, [departmentId, linkedClinicalDepartments, units.wards, wardId])

  const visibleWardOptions = useMemo<UnitOption[]>(() => {
    const selectedDept = departmentId ? units.clinicalDepartments.find((item) => item.id === departmentId) : undefined
    const filtered = selectedDept
      ? units.wards.filter((ward) => selectedDept.wardIds.includes(ward.id))
      : units.wards
    return filtered.map((ward) => ({ value: ward.id, label: ward.name }))
  }, [departmentId, units.clinicalDepartments, units.wards])

  const attendingDoctorOptions = useMemo<UnitOption[]>(() => {
    const all = units.attendingDoctors
    if (all.length === 0) return []
    const inDept = departmentId ? all.filter((doc) => doc.departmentIds.includes(departmentId)) : all
    const pool = inDept.length > 0 ? inDept : all
    return pool.map((doc) => ({ value: doc.id, label: `${doc.name}（${doc.code}）` }))
  }, [departmentId, units.attendingDoctors])

  const wardAllBeds = useMemo(() => sortBeds(beds.filter((bed) => bed.wardId === wardId)), [beds, wardId])
  const wardBeds = useMemo(() => assignableBeds(beds, wardId, resident?.gender), [beds, resident?.gender, wardId])
  const totalAvailable = beds.filter((value) => value.displayStatus === 'AVAILABLE').length
  const bedOptions = useMemo(() => [
    { value: NO_BED, label: '暂不分床' },
    ...wardBeds.map((bed) => ({ value: bed.id, label: bedOptionLabel(bed) })),
  ], [wardBeds])
  const selectedBed = wardBeds.find((value) => value.id === bedId)
  const selectedWardName = units.wards.find((item) => item.id === wardId)?.name ?? ''
  const selectedDeptHasNoWard = Boolean(departmentId && !units.loading && visibleWardOptions.length === 0)

  const pathwayOptions = admissionSources.options.length > 0 ? admissionSources.options : ADMISSION_WAY_OPTIONS

  useEffect(() => {
    if (bedId && !wardBeds.some((item) => item.id === bedId)) {
      setBedId('')
    }
  }, [bedId, wardBeds])

  const hasEdits = Boolean(
    importedAppointment
    || admittedAt !== initialTime
    || selectedDiagnosis
    || chosenDepositMethod
    || departmentId
    || wardId
    || bedId
    || primaryPractitionerId
    || initialDiagnoses.length > 0
    || reason.trim()
    || referralOrganization.trim()
    || contactName.trim()
    || contactRelationshipCode
    || contactPhone.trim()
    || note.trim()
    || depositAmount.trim()
    || diet
    || admissionSource !== DEFAULT_ADMISSION_WAY
    || method !== DEFAULT_METHOD
    || condition !== DEFAULT_CONDITION
    || level !== DEFAULT_LEVEL
    || payment !== DEFAULT_PAYMENT,
  )

  const isDirty = Boolean(resident || hasEdits)

  useEffect(() => {
    if (!isDirty) return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [isDirty])

  const admit = useMutation({
    mutationFn: async () => {
      const episode = await api.inpatient.admit({
        residentId: resident!.id,
        admissionDepartmentId: departmentId,
        wardId,
        bedId: bedId || undefined,
        admittedAt: businessWallTimeToIso(admittedAt),
        admissionTypeCode: admissionTypeFromWay(admissionSource),
        admissionSourceCode: admissionSource,
        admissionReason: reason.trim() || undefined,
        nursingLevelCode: level,
        dietCode: diet || undefined,
        primaryPractitionerId: primaryPractitionerId || undefined,
        admissionMethodCode: method,
        conditionCode: condition,
        paymentMethodCode: payment,
        referralOrganizationName: admissionSource === 'REFERRAL' ? (referralOrganization.trim() || undefined) : undefined,
        emergencyContactName: contactName.trim() || undefined,
        emergencyContactRelationship: contactRelationshipCode || undefined,
        emergencyContactPhone: contactPhone.trim() || undefined,
        admissionNote: note.trim() || undefined,
        commandCode: commandCodeRef.current,
        appointmentId: importedAppointment?.id,
        initialDiagnoses: initialDiagnoses.length > 0
          ? initialDiagnoses.map(({ code, display, diagnosisType, verificationStatus, conceptId, diagnosisDomain }) => ({
            code, display, diagnosisType, verificationStatus, conceptId, diagnosisDomain,
          }))
          : undefined,
      })
      if (!depositRequested) return { episode }
      const depositPaymentMethodName = selectedDepositOption?.name || depositPaymentMethod
      try {
        const deposit = await api.inpatient.registerDeposit(episode.id, {
          paymentNo: depositPaymentNoRef.current,
          amount: parsedDepositAmount,
          currencyCode: 'CNY',
          paymentMethodCode: depositPaymentMethod,
          description: `${episode.residentName}入院快捷预交金`,
        })
        return {
          episode,
          depositAmount: parsedDepositAmount,
          depositPaymentMethodName,
          depositPaymentNo: deposit?.paymentNo,
        }
      } catch (error) {
        return {
          episode,
          depositAmount: parsedDepositAmount,
          depositPaymentMethodName,
          depositError: errorMessage(error),
        }
      }
    },
    onSuccess: (result) => {
      setBedConflictRefreshed(false)
      commandCodeRef.current = `ADMIT-${crypto.randomUUID()}`
      depositPaymentNoRef.current = `IPD-${crypto.randomUUID().slice(0, 12)}`
      return onSuccess(result)
    },
    onError: async (error) => {
      if (isBedConflictError(error)) {
        setBedId('')
        commandCodeRef.current = `ADMIT-${crypto.randomUUID()}`
        setBedConflictRefreshed(true)
        await queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] })
        await queryClient.refetchQueries({ queryKey: ['inpatient-bootstrap'] })
      }
    },
  })

  useEffect(() => {
    if (admit.error) feedbackRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [admit.error])

  // 弹窗关闭后应用解除 inert，此时再聚焦新表单的患者检索框。
  useEffect(() => {
    searchRef.current?.focus()
  }, [])

  const resetFormFields = () => {
    setDetachedId(undefined)
    setDepartmentId('')
    setWardId('')
    setBedId('')
    const now = localDateTimeValue()
    setInitialTime(now)
    setAdmittedAt(now)
    setAdmissionSource(DEFAULT_ADMISSION_WAY)
    setMethod(DEFAULT_METHOD)
    setCondition(DEFAULT_CONDITION)
    setLevel(DEFAULT_LEVEL)
    setDiet('')
    setPayment(DEFAULT_PAYMENT)
    setPrimaryPractitionerId('')
    setInitialDiagnoses([])
    setSelectedDiagnosis(undefined)
    setReason('')
    setReferralOrganization('')
    setContactName('')
    setContactRelationshipCode('')
    setContactPhone('')
    setNote('')
    setDepositAmount('')
    setDepositPaymentMethod('')
    setSubmitAttempted(false)
    setBedConflictRefreshed(false)
    admit.reset()
    commandCodeRef.current = `ADMIT-${crypto.randomUUID()}`
    depositPaymentNoRef.current = `IPD-${crypto.randomUUID().slice(0, 12)}`
  }

  const requestClear = (action: 'reselect' | 'reset') => {
    if (hasEdits) setClearAction(action)
    else onReset()
  }

  const handleResidentSelect = (selected: Resident) => {
    if (resident && selected.id !== resident.id) {
      resetFormFields()
      setImportedAppointment(null)
    } else if (importedAppointment && selected.id !== importedAppointment.residentId) {
      resetFormFields()
      setImportedAppointment(null)
    }
    setResident(selected)
  }

  const handleDepartmentChange = (nextDeptId: string) => {
    setDepartmentId(nextDeptId)
    if (!nextDeptId) {
      return
    }
    const dept = units.clinicalDepartments.find((item) => item.id === nextDeptId)
    const linkedWards = dept
      ? units.wards.filter((ward) => dept.wardIds.includes(ward.id))
      : []
    if (linkedWards.length === 1) {
      setWardId(linkedWards[0].id)
      if (wardId !== linkedWards[0].id) setBedId('')
    } else if (wardId && dept && !dept.wardIds.includes(wardId)) {
      setWardId('')
      setBedId('')
    }
  }

  const handleWardChange = (nextWardId: string) => {
    setWardId(nextWardId)
    setBedId('')
    if (nextWardId && departmentId) {
      const ward = units.wards.find((item) => item.id === nextWardId)
      if (ward && !ward.clinicalDepartmentIds.includes(departmentId)) {
        setDepartmentId('')
      }
    }
  }

  const handleAdmissionSourceChange = (nextSource: string) => {
    const typed = nextSource as AdmissionWayCode
    setAdmissionSource(typed)
    if (typed !== 'REFERRAL') {
      setReferralOrganization('')
    }
  }

  const addInitialDiagnosis = () => {
    const disease = selectedDiagnosis?.raw
    if (!disease || initialDiagnoses.some((item) => item.code.toLowerCase() === disease.code.toLowerCase())) return
    setInitialDiagnoses((current) => [...current, {
      diagnosisStage: 'ADMISSION',
      code: disease.code,
      display: disease.display,
      conceptId: disease.id,
      diagnosisDomain: disease.sdDiagnosisDomain,
      diagnosisType: current.some((item) => item.diagnosisType === 'PRIMARY') ? 'SECONDARY' : 'PRIMARY',
      verificationStatus: 'PROVISIONAL',
    }])
    setSelectedDiagnosis(undefined)
  }

  const applyAppointment = (appointment: InpatientAppointment) => {
    // 预约调入先全量清空前一位患者字段，再仅回填该预约本身信息，彻底防串单。
    resetFormFields()
    const baselineResident: Resident = {
      id: appointment.residentId,
      healthRecordNo: appointment.healthRecordNo,
      fullName: appointment.residentName,
      gender: appointment.gender,
      genderText: appointment.genderText ?? undefined,
      birthDate: appointment.birthDate ?? '',
      deceased: false,
      createdAt: '',
      status: 'ACTIVE',
      version: 0,
      identifiers: [],
    }
    setResident(baselineResident)
    setImportedAppointment(appointment)
    setDepartmentId(appointment.admissionDepartmentId)

    // 校验预约病区是否与拟入院科室关联；若预约未指定病区且科室仅关联唯一病区则自动带出。
    const dept = units.clinicalDepartments.find((item) => item.id === appointment.admissionDepartmentId)
    const linkedWards = dept ? units.wards.filter((ward) => dept.wardIds.includes(ward.id)) : []
    if (appointment.wardId) {
      const wardValidForDept = !dept || dept.wardIds.includes(appointment.wardId)
      setWardId(wardValidForDept ? appointment.wardId : (linkedWards.length === 1 ? linkedWards[0].id : ''))
    } else if (linkedWards.length === 1) {
      setWardId(linkedWards[0].id)
    }
    setBedId('')
    setAdmissionSource('OUTPATIENT')

    // 区分有编码诊断（带入可编辑 ICD 列表）与无编码诊断（保留在入院情况描述中不丢失）。
    const rawDiags = appointment.diagnoses ?? []
    const codedDiags: InpatientAdmissionDiagnosis[] = []
    const uncodedDisplays: string[] = []
    rawDiags.forEach((diag) => {
      const code = diag.code?.trim()
      const display = diag.display?.trim()
      if (!display) return
      if (code) {
        if (!codedDiags.some((item) => item.code.toLowerCase() === code.toLowerCase())) {
          codedDiags.push({
            diagnosisStage: 'ADMISSION',
            code,
            display,
            diagnosisType: diag.diagnosisType === 'PRIMARY' && !codedDiags.some((item) => item.diagnosisType === 'PRIMARY')
              ? 'PRIMARY' : 'SECONDARY',
            verificationStatus: diag.verificationStatus === 'CONFIRMED' ? 'CONFIRMED' : 'PROVISIONAL',
            conceptId: diag.conceptId ?? undefined,
            diagnosisDomain: (diag.diagnosisDomain as InpatientAdmissionDiagnosis['diagnosisDomain']) ?? undefined,
          })
        }
      } else {
        uncodedDisplays.push(display)
      }
    })
    if (codedDiags.length > 0 && !codedDiags.some((item) => item.diagnosisType === 'PRIMARY')) {
      codedDiags[0] = { ...codedDiags[0], diagnosisType: 'PRIMARY' }
    }
    setInitialDiagnoses(codedDiags)

    const diagnosisSummary = rawDiags.length > 0
      ? rawDiags.map((item) => item.display).filter(Boolean).join('、')
      : (appointment.diagnosisDisplay ?? '')
    const combinedReason = [
      diagnosisSummary ? `门诊诊断：${diagnosisSummary}` : '',
      uncodedDisplays.length > 0 && !diagnosisSummary ? `门诊诊断：${uncodedDisplays.join('、')}` : '',
      appointment.admissionReason ?? '',
    ].filter(Boolean).join('；').slice(0, 1000)
    setReason(combinedReason)
    setAppointmentDialogOpen(false)

    if (typeof api.residents?.search === 'function') {
      void api.residents.search(appointment.healthRecordNo).then((matches) => {
        const matched = matches.find((item) => item.id === appointment.residentId)
        if (matched) {
          setResident((current) => (current?.id === appointment.residentId ? matched : current))
        }
      }).catch(() => undefined)
    }
  }

  const contactIncomplete = Boolean(contactName.trim() || contactRelationshipCode || contactPhone.trim())
    && !(contactName.trim() && contactRelationshipCode && contactPhone.trim())

  // 按表单顺序计算，顶部跳转和字段提示始终使用同一份结果。
  const errors = {
    patient: !resident ? '请先检索并选择患者' : undefined,
    department: !departmentId ? '请选择入院科室' : undefined,
    ward: !wardId ? '请选择入院病区' : undefined,
    level: !level ? '请选择护理级别' : undefined,
    time: !admittedAt ? '请选择入院时间' : undefined,
    source: !admissionSource ? '请选择入院途径' : undefined,
    method: !method ? '请选择入院方式' : undefined,
    condition: !condition ? '请选择入院病情' : undefined,
    payment: !payment ? '请选择付费方式' : undefined,
    deposit: depositPrecisionError,
    depositMethod: !depositRequested ? undefined
      : depositMethods.isPending ? '预交金支付方式加载中，请稍候'
      : depositMethods.isError ? '预交金支付方式加载失败，请重试加载'
      : quickDepositPaymentOptions.length === 0 ? '暂无可用的收银支付方式，请联系管理员配置'
      : !depositPaymentMethod ? '请选择预交金支付方式' : undefined,
    contactName: contactIncomplete && !contactName.trim() ? '请填写联系人姓名' : undefined,
    relationship: contactIncomplete && !contactRelationshipCode ? '请选择与患者关系' : undefined,
    phone: contactIncomplete && !contactPhone.trim() ? '请填写联系电话' : undefined,
  }
  type Field = keyof typeof errors
  const fieldId = (field: Field) => `${formId}-${field}`
  const invalidFields = (Object.keys(errors) as Field[]).filter((field) => errors[field])
  const focusField = (field: Field) => {
    const target = field === 'patient' ? searchRef.current
      : document.getElementById(fieldId(field))
    if (!target) return
    const wrapper = target.closest('.ui-field') ?? target
    const control = target.matches('input:enabled, button:enabled') ? target
      : wrapper.querySelector<HTMLElement>('.ui-field__control input:enabled, .ui-field__control button:enabled, .ui-dictionary-select__error button')
    // 只移动表单正文，避免短屏上 scrollIntoView 将工作区顶栏一起滚出视口。
    const body = wrapper.closest('.ui-page-template__form-body')
    if (body) {
      const rect = wrapper.getBoundingClientRect()
      body.scrollTop += rect.top - body.getBoundingClientRect().top - (body.clientHeight - rect.height) / 2
    }
    control?.focus({ preventScroll: true })
  }
  const requestImport = (appointment: InpatientAppointment) => {
    setAppointmentDialogOpen(false)
    if (appointment.id === importedAppointment?.id) return
    if (appointment.id === detachedId && appointment.residentId === resident?.id) {
      setImportedAppointment(appointment)
      setDetachedId(undefined)
    } else if (hasEdits || (resident && resident.id !== appointment.residentId)) {
      setReplacement(appointment)
    } else {
      applyAppointment(appointment)
    }
  }

  const validateAndSubmit = (confirmedId?: string) => {
    if (activeEpisodeForSelected || admit.isPending) return
    setSubmitAttempted(true)
    if (invalidFields.length) {
      focusField(invalidFields[0])
      return
    }
    if (matchingPendingAppointment && matchingPendingAppointment.id !== confirmedId) {
      setManualConfirmId(matchingPendingAppointment.id)
      return
    }
    setBedConflictRefreshed(false)
    admit.mutate()
  }

  const handleNavigateToQuery = (episodeId?: string) => {
    if (isDirty) {
      setLeaveConfirmTarget(episodeId ?? '__ALL__')
      return
    }
    onOpenQuery(episodeId)
  }

  const placement = selectedBed ? `占用 ${[selectedBed.roomName, selectedBed.bedNo].filter(Boolean).join(' ')}` : '暂不分床，待后续分配'
  const departmentName = visibleDepartmentOptions.find((item) => item.value === departmentId)?.label
  const paymentName = paymentMethods.options.find((item) => item.value === payment)?.label
  const depositMethodLabel = selectedDepositOption?.name ?? ''
  const summary = [departmentName || '待选科室', selectedWardName || '待选病区', placement,
    paymentName || '付费方式待核对',
    validDepositAmount
      ? `收取预交金 ${formatMoney(parsedDepositAmount)}${depositMethodLabel ? `（${depositMethodLabel}）` : ''}`
      : ''].filter(Boolean).join(' · ')
  const select = (field: Field | undefined, label: string, value: string, options: UnitOption[], onChange: (value: string) => void, extra: object = {}) =>
    <Select id={field && fieldId(field)} aria-label={label} placeholder="请选择" value={value} options={options} searchable={false} clearable={false}
      onChange={onChange} {...extra} />

  return <FormPage {...pageProps}
    onSubmit={(event) => event.preventDefault()}
    feedback={<div ref={feedbackRef} className="inpatient-admission-feedback">
      {admit.error && <Alert tone="error">{errorMessage(admit.error)}</Alert>}
      {bedConflictRefreshed && <Alert tone="info" placement="inline">
        已自动刷新最新床位列表，已清空冲突床位，请重新选择可用床位或暂不分床。
      </Alert>}
      {submitAttempted && invalidFields.length > 0 && <Alert tone="error" placement="inline">
        请补齐以下必填或校验项：{invalidFields.map((field) => (
          <Button key={field} variant="text" size="sm" onClick={() => focusField(field)}>
            {field === 'deposit' ? `快捷预交金：${errors[field]}` : errors[field]}
          </Button>
        ))}
      </Alert>}
      {activeEpisodeForSelected && <Alert tone="warning" placement="inline">
        <div className="inpatient-alert-row">
          <span>
            该居民当前已在院（住院号 <strong>{activeEpisodeForSelected.episodeNo}</strong>，
            {[activeEpisodeForSelected.wardName, activeEpisodeForSelected.bedNo ?? '未分床'].filter(Boolean).join(' · ')}），
            不能重复办理入院登记。
          </span>
          <Button type="button" size="sm" variant="secondary"
            onClick={() => onOpenQuery(activeEpisodeForSelected.id)}>查看当前在院记录</Button>
        </div>
      </Alert>}
      {matchingPendingAppointment && <Alert tone="info" placement="inline">
        <div className="inpatient-alert-row">
          <span>
            该居民名下已有本机构待入院预约 <strong>{matchingPendingAppointment.appointmentNo}</strong>
            （拟入院科室：{matchingPendingAppointment.admissionDepartmentName || '—'}，预计 {matchingPendingAppointment.expectedAdmissionDate}），
            直接手工办理将自动作废原预约。
          </span>
          <Button type="button" size="sm" variant="secondary"
            disabled={admit.isPending || pendingAppointmentsQuery.isFetching || pendingAppointmentsQuery.isError}
            onClick={() => requestImport(matchingPendingAppointment)}>
            {detachedId === matchingPendingAppointment.id ? '恢复关联，保留已填内容' : '一键转为预约调入'}
          </Button>
        </div>
      </Alert>}
      {importedAppointment && <Alert tone="info" placement="inline">
        <div className="inpatient-alert-row">
          <span>
            已调入住院预约 <strong>{importedAppointment.appointmentNo}</strong>
            {importedAppointment.orderingDepartmentName || importedAppointment.orderingPractitionerName
              ? `（${[importedAppointment.orderingDepartmentName, importedAppointment.orderingPractitionerName].filter(Boolean).join(' · ')}，预计 ${importedAppointment.expectedAdmissionDate}）`
              : `（预计 ${importedAppointment.expectedAdmissionDate}）`}
            ，办理入院成功后将自动转为“已入院”。
          </span>
          <Button type="button" size="sm" variant="text" disabled={admit.isPending} onClick={() => {
            setDetachedId(importedAppointment.id)
            setImportedAppointment(null)
          }}>解除关联，保留已填内容</Button>
        </div>
      </Alert>}
      <AdmissionPatientBar api={api} resident={resident} activeEpisodeByResidentId={activeEpisodeByResidentId}
        onSelect={handleResidentSelect}
        searchRef={searchRef} submitting={admit.isPending} onClear={() => requestClear('reselect')}
        onQuickCreate={(searchQuery) => { setQuickCreateQuery(searchQuery); setQuickCreateOpen(true) }}
        trailing={<>
          <StatusBadge tone={totalAvailable > 0 ? 'success' : 'warning'}>
            {totalAvailable > 0 ? `全院空床 ${totalAvailable}` : '暂无空床'}</StatusBadge>
          <Button type="button" variant="secondary"
            disabled={admit.isPending}
            title={pendingAppointments.length > 0 ? `当前有 ${pendingAppointments.length} 条待入院预约` : undefined}
            onClick={() => setAppointmentDialogOpen(true)}>
            预约调入
            {pendingAppointments.length > 0 && <span className="inpatient-btn-count" aria-hidden="true">
              {pendingAppointments.length}
            </span>}
          </Button>
          <Button type="button" variant="secondary" onClick={() => handleNavigateToQuery()}>查询登记记录</Button>
        </>} />
      {appointmentDialogOpen && <AppointmentImportDialog api={api} organizationId={organizationId}
        importedId={importedAppointment?.id}
        onClose={() => {
          setAppointmentDialogOpen(false)
          void queryClient.invalidateQueries({ queryKey: ['inpatient-appointments'] })
        }}
        onImport={requestImport}
        onCancelled={(cancelledId) => {
          if (detachedId === cancelledId) setDetachedId(undefined)
          if (importedAppointment?.id === cancelledId) setImportedAppointment(null)
        }} />}
      {quickCreateOpen && <QuickResidentCreateDialog api={api} initialQuery={quickCreateQuery}
        onClose={() => setQuickCreateOpen(false)}
        onSuccess={(created) => handleResidentSelect(created)} />}
      {bedPickerOpen && wardId && <AdmissionBedPickerDialog
        wardName={selectedWardName}
        beds={wardAllBeds}
        selectedBedId={bedId}
        residentGender={resident?.gender}
        allowUnassigned
        onSelect={(nextBedId) => {
          setBedId(nextBedId)
          setBedConflictRefreshed(false)
        }}
        onClose={() => setBedPickerOpen(false)} />}
      {replacement && <Dialog title="确认覆盖当前登记？" initialFocusRef={continueRef}
        onClose={() => setReplacement(undefined)} footer={<>
          <Button ref={continueRef} variant="secondary" onClick={() => setReplacement(undefined)}>返回登记</Button>
          <Button variant="danger" onClick={() => {
            applyAppointment(replacement)
            setReplacement(undefined)
          }}>清空并调入</Button>
        </>}>
        <p>{`将调入 ${replacement.residentName}（${replacement.healthRecordNo}）的预约 ${replacement.appointmentNo}。`}</p>
        <p>当前登记的科室病区、床位、临床信息、预交金、联系人和备注将被清空，无法恢复。</p>
      </Dialog>}
      {matchingPendingAppointment && manualConfirmId === matchingPendingAppointment.id && <Dialog
        title="确认手工办理入院？" initialFocusRef={continueRef} onClose={() => setManualConfirmId(undefined)}
        footer={<>
          <Button ref={continueRef} variant="secondary" onClick={() => setManualConfirmId(undefined)}>返回登记</Button>
          <Button variant="secondary" onClick={() => {
            setManualConfirmId(undefined)
            requestImport(matchingPendingAppointment)
          }}>转为预约调入</Button>
          <Button variant="danger" onClick={() => {
            setManualConfirmId(undefined)
            validateAndSubmit(manualConfirmId)
          }}>确认手工办理</Button>
        </>}>
        <p>{`手工入院成功后，将自动作废 ${matchingPendingAppointment.residentName} 的预约 ${matchingPendingAppointment.appointmentNo}。`}</p>
      </Dialog>}
      {clearAction && <Dialog title={clearAction === 'reselect' ? '清空并重新选择患者？' : '确认重置表单？'}
        initialFocusRef={continueRef} onClose={() => setClearAction(null)}
        footer={<>
          <Button ref={continueRef} variant="secondary" onClick={() => setClearAction(null)}>继续填写</Button>
          <Button variant="danger" onClick={onReset}>{clearAction === 'reselect' ? '清空并重选' : '确认重置'}</Button>
        </>}>
        <p>将清空当前患者选择、科室病区、床位、临床信息、预交金、联系人和备注。清空后无法恢复。</p>
      </Dialog>}
      {leaveConfirmTarget !== null && <Dialog title="确认离开入院登记？" size="default"
        onClose={() => setLeaveConfirmTarget(null)}
        footer={<>
          <Button variant="secondary" onClick={() => setLeaveConfirmTarget(null)}>继续填写</Button>
          <Button variant="danger" onClick={() => {
            const target = leaveConfirmTarget === '__ALL__' ? undefined : leaveConfirmTarget
            setLeaveConfirmTarget(null)
            onOpenQuery(target)
          }}>确认离开</Button>
        </>}>
        <p>当前入院登记表单有未保存的填写内容，离开后将丢失已填信息，是否确认离开？</p>
      </Dialog>}
    </div>}
    footer={<>
      <span className="inpatient-admission-summary" title={summary}>{summary}</span>
      <Button type="button" variant="secondary" disabled={admit.isPending} onClick={() => requestClear('reset')}>重置表单</Button>
      <Button type="button" variant="primary" onClick={() => validateAndSubmit()} busy={admit.isPending} disabled={Boolean(activeEpisodeForSelected)}>
        确认入院登记
      </Button>
    </>}>
    <Panel>
      <PanelHead title="科室、病区与床位" />
      <div className="inpatient-admission-fields">
        <FormField label="入院科室" required error={submitAttempted ? errors.department : undefined}>
          {select('department', '入院科室', departmentId, visibleDepartmentOptions, handleDepartmentChange, {
            searchable: true, clearable: true, loading: units.loading,
            emptyText: wardId ? '所选病区暂无关联临床科室' : '暂无已关联病区的临床科室',
          })}
        </FormField>
        <FormField label="入院病区" required error={submitAttempted ? errors.ward : undefined}>
          {select('ward', '入院病区', wardId, visibleWardOptions, handleWardChange, {
            searchable: true, clearable: true, loading: units.loading,
            emptyText: departmentId ? '所选科室暂无关联病区' : '暂无可选病区',
          })}
        </FormField>
        <FormField label="床位" className="is-bed" hint="选填，可暂不分床，登记后再分配。">
          <div className="ui-field-inline">
            <Select aria-label="床位" value={bedId || NO_BED} options={bedOptions} disabled={!wardId}
              placeholder={wardId ? '暂不分床' : '请先选择病区'} clearable={false} searchable={false}
              onChange={(value) => {
                setBedId(value === NO_BED ? '' : value)
                setBedConflictRefreshed(false)
              }} />
            <Button type="button" variant="secondary" disabled={!wardId}
              onClick={() => setBedPickerOpen(true)}>可视化选床</Button>
          </div>
        </FormField>
        <FormField label="收治 / 主治医师" hint="选填，未选时医保上报留空不冒充登记员">
          <Select aria-label="收治 / 主治医师" value={primaryPractitionerId} options={attendingDoctorOptions}
            placeholder="可选，未指定" searchable clearable emptyText="暂无在职临床医师"
            onChange={setPrimaryPractitionerId} />
        </FormField>
        <FormField label="护理级别" required error={submitAttempted ? errors.level : undefined}>
          {select('level', '护理级别', level, nursingLevels.options, (value) => setLevel(value as NursingLevelCode))}
        </FormField>
        <FormField label="饮食类别">
          {select(undefined, '饮食类别', diet, diets.options, setDiet, { clearable: true })}
        </FormField>
        {selectedDeptHasNoWard && <div className="inpatient-admission-note">
          <Alert tone="warning" placement="inline">所选入院科室暂无已启用的关联病区，请联系管理员在病区床位维护中配置。</Alert>
        </div>}
        {wardId && wardBeds.length === 0 && <div className="inpatient-admission-note">
          <Alert tone="info" placement="inline">所选病区暂无可用床位，可先登记并暂不分床。</Alert>
        </div>}
      </div>
    </Panel>

    <Panel>
      <PanelHead title="入院与临床信息" />
      <div className="inpatient-admission-fields">
        <FormField label="入院时间" required className="is-time"
          error={submitAttempted ? errors.time : undefined}>
          <div id={fieldId('time')} className="ui-field-inline">
            <DateTimePicker value={admittedAt} max={localDateTimeValue()} onChange={setAdmittedAt} clearable={false} />
            <Button type="button" variant="secondary" onClick={() => setAdmittedAt(localDateTimeValue())}>设为当前时间</Button>
          </div>
        </FormField>
        <FormField label="入院途径" required error={submitAttempted ? errors.source : undefined}>
          {select('source', '入院途径', admissionSource, pathwayOptions, handleAdmissionSourceChange)}
        </FormField>
        <FormField label="入院方式" required error={submitAttempted ? errors.method : undefined}>
          {select('method', '入院方式', method, admissionMethods.options, (value) => setMethod(value as AdmissionMethodCode))}
        </FormField>
        <FormField label="入院病情" required error={submitAttempted ? errors.condition : undefined}>
          {select('condition', '入院病情', condition, admissionConditions.options, (value) => setCondition(value as AdmissionConditionCode))}
        </FormField>
        <FormField label="转诊机构" hint={admissionSource === 'REFERRAL' ? '转诊入院请填写来源机构' : '仅转诊入院填写'}>
          <input value={referralOrganization} maxLength={200}
            onChange={(event) => setReferralOrganization(event.target.value)}
            disabled={admissionSource !== 'REFERRAL'} />
        </FormField>
        <FormField label="入院情况 / 入院诊断描述" className="is-wide">
          <textarea rows={2} value={reason} maxLength={1000}
            placeholder="填写主要症状、入院情况或初步诊断描述（基本医保同步上报 2401）"
            onChange={(event) => setReason(event.target.value)} />
        </FormField>
        <div className="inpatient-admission-diagnoses-field">
          <div className="inpatient-admission-diagnoses-field__header">
            <span>入院初步诊断（ICD，选填）</span>
            <small>门诊预约调入自动带出，支持增删修改并同步医保 2401 主诊断</small>
          </div>
          <div className="inpatient-admission-diagnoses-field__add">
            <ClinicalResourceSearch<DiseaseConcept> api={api} resource="diagnosis" value={selectedDiagnosis}
              onChange={setSelectedDiagnosis} aria-label="搜索入院初步诊断" placeholder="疾病名称、ICD 编码或拼音码" />
            <Button type="button" variant="secondary" disabled={!selectedDiagnosis} onClick={addInitialDiagnosis}>添加诊断</Button>
          </div>
          {initialDiagnoses.length > 0 && <div className="inpatient-selected-diagnoses">
            {initialDiagnoses.map((diagnosis) => <article key={diagnosis.code}>
              <span>
                <StatusBadge tone={diagnosis.diagnosisType === 'PRIMARY' ? 'info' : 'neutral'}>
                  {diagnosis.diagnosisType === 'PRIMARY' ? '主要' : '次要'}
                </StatusBadge>
                <strong>{diagnosis.display}</strong>
                <small>{diagnosis.code} · {diagnosisDomainLabel(diagnosis.diagnosisDomain)}</small>
              </span>
              <div>
                {diagnosis.diagnosisType !== 'PRIMARY' && <Button type="button" size="sm" variant="text"
                  onClick={() => setInitialDiagnoses((current) => current.map((item) => ({
                    ...item,
                    diagnosisType: item.code === diagnosis.code ? 'PRIMARY'
                      : item.diagnosisType === 'PRIMARY' ? 'SECONDARY' : item.diagnosisType,
                  })))}>设为主要</Button>}
                <Button type="button" size="sm" variant="text"
                  onClick={() => setInitialDiagnoses((current) => {
                    const remaining = current.filter((item) => item.code !== diagnosis.code)
                    if (remaining.length > 0 && !remaining.some((item) => item.diagnosisType === 'PRIMARY')) {
                      remaining[0] = { ...remaining[0], diagnosisType: 'PRIMARY' }
                    }
                    return remaining
                  })}>移除</Button>
              </div>
            </article>)}
          </div>}
        </div>
      </div>
    </Panel>

    <Panel>
      <PanelHead title="费用、预交金与联系人" />
      <div className="inpatient-admission-fields">
        <FormField label="付费方式" required error={submitAttempted ? errors.payment : undefined}>
          {select('payment', '付费方式', payment, paymentMethods.options, (value) => setPayment(value as PaymentMethodCode))}
        </FormField>
        <FormField label="快捷预交金" hint="登记后直接收取，可不填"
          error={errors.deposit}>
          <input id={fieldId('deposit')} inputMode="decimal" value={depositAmount} placeholder="0.00"
            disabled={admit.isPending}
            onChange={(event) => {
              const next = event.target.value
              setDepositAmount(next)
              if (!next.trim()) setDepositPaymentMethod('')
            }} />
        </FormField>
        <FormField label="预交金支付方式"
          error={submitAttempted || depositMethods.isError ? errors.depositMethod : undefined}>
          <Select id={depositMethods.isError ? undefined : fieldId('depositMethod')} aria-label="预交金支付方式"
            value={depositRequested ? depositPaymentMethod : ''}
            options={quickDepositPaymentOptions} searchable={false} clearable={false}
            disabled={!depositRequested || admit.isPending || depositMethods.isPending || depositMethods.isError || quickDepositPaymentOptions.length === 0}
            placeholder={!depositRequested ? '输入金额后选择'
              : depositMethods.isPending ? '正在加载…'
              : depositMethods.isError ? '加载失败'
              : quickDepositPaymentOptions.length === 0 ? '暂无可用支付方式' : '请选择'}
            onChange={setDepositPaymentMethod} />
        </FormField>
        <FormField label="联系人姓名" error={errors.contactName}>
          <input id={fieldId('contactName')} value={contactName} maxLength={100} onChange={(event) => setContactName(event.target.value)} />
        </FormField>
        <FormField label="与患者关系" error={errors.relationship}>
          <DictionarySelect id={fieldId('relationship')} api={api.dictionaries} dictionaryCode="PI_RELATED_PERSON_RELATIONSHIP"
            value={contactRelationshipCode} placeholder="请选择" clearable onChange={setContactRelationshipCode} />
        </FormField>
        <FormField label="联系电话" error={errors.phone}>
          <input id={fieldId('phone')} value={contactPhone} maxLength={32} inputMode="tel" onChange={(event) => setContactPhone(event.target.value)} />
        </FormField>
        <FormField label="登记备注" className="is-wide">
          <textarea rows={1} value={note} maxLength={1000}
            placeholder="陪护、沟通等注意事项" onChange={(event) => setNote(event.target.value)} />
        </FormField>
        {depositMethods.isError && <div className="inpatient-admission-note">
          <Alert tone="warning" placement="inline">
            <div className="inpatient-alert-row">
              <span>预交金支付方式加载失败：{errorMessage(depositMethods.error)}</span>
              <Button id={fieldId('depositMethod')} type="button" size="sm" variant="secondary" onClick={() => void depositMethods.refetch()}>重试加载</Button>
            </div>
          </Alert>
        </div>}
        {payment === 'BASIC_MEDICAL_INSURANCE' && <div className="inpatient-admission-note">
          <Alert tone="info" placement="inline">登记后将同步办理医保住院登记（2401），失败不影响入院且可在结果页或登记查询页重试。</Alert>
        </div>}
      </div>
    </Panel>
  </FormPage>
}

export function AppointmentImportDialog({ api, organizationId = 'current', importedId, onClose, onImport, onCancelled }: {
  api: RhnApi
  organizationId?: string
  importedId?: string
  onClose: () => void
  onImport: (appointment: InpatientAppointment) => void
  onCancelled: (appointmentId: string) => void
}) {
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelAttempted, setCancelAttempted] = useState(false)

  const pendingQuery = useQuery({
    queryKey: ['inpatient-appointments', organizationId, 'PENDING', searchKeyword],
    queryFn: () => api.inpatient.appointments({ status: 'PENDING', keyword: searchKeyword || undefined }),
    refetchOnMount: 'always',
  })
  const pendingItems = (pendingQuery.data ?? []).filter((item) => item.status === 'PENDING')

  const cancelMutation = useMutation({
    mutationFn: ({ appointmentId, reason }: { appointmentId: string; reason: string }) =>
      api.inpatient.cancelAppointment(appointmentId, reason),
    onSuccess: async (cancelled) => {
      setCancellingId(null)
      setCancelReason('')
      setCancelAttempted(false)
      onCancelled(cancelled.id)
      const queryKey = ['inpatient-appointments', organizationId, 'PENDING']
      queryClient.setQueriesData<InpatientAppointment[]>({ queryKey }, (items) =>
        items?.filter((item) => item.id !== cancelled.id))
      await queryClient.invalidateQueries({ queryKey })
    },
  })

  const searching = keyword.trim() !== searchKeyword
  const cancelling = cancelMutation.isPending
  const closeDialog = () => {
    if (!cancelling) onClose()
  }
  const startCancel = (item: InpatientAppointment) => {
    setCancellingId(item.id)
    setCancelReason('')
    setCancelAttempted(false)
    cancelMutation.reset()
  }

  const submitCancel = (appointmentId: string) => {
    const trimmed = cancelReason.trim()
    setCancelAttempted(true)
    if (!trimmed) return
    cancelMutation.mutate({ appointmentId, reason: trimmed })
  }

  return <Dialog title="预约调入" eyebrow="门诊住院预约" size="wide" onClose={closeDialog}
    description="仅展示本机构“待入院”的门诊住院预约，调入后可修改科室、病区并补齐床位办理入院。"
    footer={<Button type="button" variant="secondary" disabled={cancelling} onClick={closeDialog}>关闭</Button>}>
    <form className="ui-query-filters__group" onSubmit={(event) => {
      event.preventDefault()
      event.stopPropagation()
      if (cancelling) return
      if (searching) setSearchKeyword(keyword.trim())
      else void pendingQuery.refetch()
    }}>
      <SearchField label="检索待入院预约" value={keyword} disabled={cancelling} clearable={!cancelling}
        onChange={(value) => {
          setKeyword(value)
          setCancellingId(null)
        }}
        onClear={() => { setKeyword(''); setSearchKeyword('') }}
        placeholder="输入患者姓名、健康档案号或预约单号" />
      <Button type="submit" variant="primary" disabled={cancelling}>查询</Button>
      {searchKeyword && <Button type="button" variant="secondary" disabled={cancelling} onClick={() => {
        setCancellingId(null)
        setKeyword('')
        setSearchKeyword('')
      }}>查看全部</Button>}
    </form>

    {searching ? <Alert tone="info" placement="inline">检索条件已更改，请按回车或点击查询。</Alert> :
      pendingQuery.isPending || pendingQuery.isFetching ? <LoadingState label="正在查询待入院预约…" /> :
      pendingQuery.isError ? <Alert tone="error">
        {errorMessage(pendingQuery.error)}
        <Button variant="secondary" size="sm" onClick={() => void pendingQuery.refetch()}>重试查询</Button>
      </Alert> :
      pendingItems.length === 0 ? <EmptyState title={searchKeyword ? '未找到匹配预约' : '暂无待入院预约'}
        copy={searchKeyword ? '请更换关键词后重试。' : '当前机构暂无可调入的待入院预约。'} /> :
        <div className="inpatient-appointment-list">
          {pendingItems.map((item) => {
            const diagnosisSummary = item.diagnoses?.length
              ? item.diagnoses.map((diag) => diag.display).join('、')
              : (item.diagnosisDisplay || '未填写')
            const cancellingThis = cancellingId === item.id
            return <Panel key={item.id}>
              <PanelHead
                title={`${item.residentName} · ${item.healthRecordNo} · ${item.genderText || genderLabel(item.gender)} · ${item.birthDate || '出生日期未知'}`}
                meta={<div className="inpatient-appointment-card__actions">
                  <StatusBadge tone="info">{item.statusText || '待入院'}</StatusBadge>
                  {importedId === item.id && <StatusBadge tone="success">已调入当前表单</StatusBadge>}
                </div>}
                actions={<div className="inpatient-appointment-card__actions">
                  <Button type="button" size="sm" variant="secondary"
                    disabled={cancelling || cancellingThis} onClick={() => startCancel(item)}>取消预约</Button>
                  <Button type="button" size="sm" disabled={cancelling || cancellingThis} onClick={() => onImport(item)}>
                    {importedId === item.id ? '返回登记' : '调入登记'}
                  </Button>
                </div>}
              />
              <DescriptionList columns={3} variant="plain" items={[
                { label: '预约单号', value: item.appointmentNo },
                { label: '拟入院科室', value: item.admissionDepartmentName || item.admissionDepartmentId },
                { label: '拟入院病区', value: item.wardName || '未指定病区' },
                { label: '预计入院日期', value: item.expectedAdmissionDate },
                { label: '开单科室 · 医生', value: [item.orderingDepartmentName, item.orderingPractitionerName].filter(Boolean).join(' · ') || '—' },
                { label: '入院诊断', value: diagnosisSummary },
                ...(item.admissionReason ? [{ label: '入院原因', value: item.admissionReason, span: 3 as const }] : []),
              ]} />
              {cancellingThis && <div className="inpatient-appointment-cancel">
                <strong>{`取消 ${item.residentName} 的预约 ${item.appointmentNo}`}</strong>
                {cancelMutation.error && <Alert tone="error">{errorMessage(cancelMutation.error)}</Alert>}
                <FormField label="取消原因" required
                  error={cancelAttempted && !cancelReason.trim() ? '请填写取消原因' : undefined}>
                  <input aria-label="取消原因" disabled={cancelling} value={cancelReason} maxLength={200} placeholder="请输入取消原因，如：患者暂缓住院"
                    onChange={(event) => setCancelReason(event.target.value)} />
                </FormField>
                <div className="inpatient-appointment-card__actions">
                  <Button type="button" size="sm" variant="secondary" disabled={cancelling} onClick={() => setCancellingId(null)}>暂不取消</Button>
                  <Button type="button" size="sm" variant="danger" busy={cancelMutation.isPending}
                    onClick={() => submitCancel(item.id)}>确认取消预约</Button>
                </div>
              </div>}
            </Panel>
          })}
        </div>}
  </Dialog>
}

export function AssignBedDialog({ api, episode, beds: initialBeds, initialBedId, onClose, onSuccess }: {
  api: RhnApi
  episode: InpatientEpisode
  beds?: InpatientBed[]
  initialBedId?: string
  onClose: () => void
  onSuccess: (value: InpatientEpisode) => void | Promise<void>
}) {
  const queryClient = useQueryClient()
  const canBootstrap = typeof api.inpatient.bootstrap === 'function'
  const liveBootstrap = useQuery({
    queryKey: ['inpatient-bootstrap', episode.organizationId, 'assign-bed-dialog'],
    queryFn: () => api.inpatient.bootstrap('ACTIVE'),
    enabled: !initialBeds && canBootstrap,
  })
  const [refreshedBeds, setRefreshedBeds] = useState<InpatientBed[] | null>(null)
  const [latestEpisode, setLatestEpisode] = useState<InpatientEpisode | null>(null)
  const [refreshingBeds, setRefreshingBeds] = useState(false)
  const [refreshError, setRefreshError] = useState<unknown>(null)
  const liveData = !initialBeds ? liveBootstrap.data : undefined
  const currentEpisode = useMemo(
    () => latestEpisode ?? liveData?.episodes?.find((item) => item.id === episode.id) ?? episode,
    [episode, latestEpisode, liveData?.episodes],
  )
  const effectiveBeds = useMemo(
    () => refreshedBeds ?? liveData?.beds ?? initialBeds ?? [],
    [initialBeds, liveData?.beds, refreshedBeds],
  )
  const wardAllBeds = useMemo(
    () => sortBeds(effectiveBeds.filter((bed) => bed.wardId === (currentEpisode.wardId ?? ''))),
    [effectiveBeds, currentEpisode.wardId],
  )
  const targets = useMemo(
    () => assignableBeds(effectiveBeds, currentEpisode.wardId ?? '', currentEpisode.gender),
    [effectiveBeds, currentEpisode.gender, currentEpisode.wardId],
  )
  const wardAvailableCount = useMemo(
    () => wardAllBeds.filter((bed) => bed.displayStatus === 'AVAILABLE').length,
    [wardAllBeds],
  )
  const genderExcludedCount = Math.max(0, wardAvailableCount - targets.length)
  const alreadyAssigned = Boolean(currentEpisode.bedId)
  const notAdmitted = currentEpisode.status !== 'ADMITTED'
  const cannotAssign = alreadyAssigned || notAdmitted
  const [bedId, setBedId] = useState(initialBedId ?? '')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [conflictRefreshed, setConflictRefreshed] = useState(false)
  const commandCodeRef = useRef(`ASSIGN-BED-${crypto.randomUUID()}`)

  useEffect(() => {
    if (!initialBedId) {
      setBedId('')
      return
    }
    setBedId(targets.some((item) => item.id === initialBedId) ? initialBedId : '')
  }, [initialBedId, targets])

  const refreshLatest = async (fromConflict: boolean) => {
    if (!canBootstrap) return
    setRefreshingBeds(true)
    setRefreshError(null)
    try {
      const latest = await api.inpatient.bootstrap('ACTIVE')
      if (latest && Array.isArray(latest.beds)) {
        setRefreshedBeds(latest.beds)
        const matched = Array.isArray(latest.episodes)
          ? latest.episodes.find((item) => item.id === episode.id)
          : undefined
        if (matched) setLatestEpisode(matched)
        const nextEpisode = matched ?? currentEpisode
        if (fromConflict) setConflictRefreshed(true)
        if (!assignableBeds(latest.beds, nextEpisode.wardId ?? '', nextEpisode.gender).some((b) => b.id === bedId)) {
          setBedId('')
        }
      }
    } catch (error) {
      setRefreshError(error)
    } finally {
      setRefreshingBeds(false)
    }
  }

  const assign = useMutation({
    mutationFn: () => api.inpatient.assignBed(currentEpisode.id, {
      expectedRevision: currentEpisode.revision,
      targetBedId: bedId,
      commandCode: commandCodeRef.current,
    }),
    onSuccess: (result) => {
      commandCodeRef.current = `ASSIGN-BED-${crypto.randomUUID()}`
      return onSuccess(result)
    },
    onError: async (error) => {
      if (isBedConflictError(error)) {
        await queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] })
        await refreshLatest(true)
      }
    },
  })

  const handleBedChange = (nextBedId: string) => {
    if (nextBedId !== bedId) {
      commandCodeRef.current = `ASSIGN-BED-${crypto.randomUUID()}`
      assign.reset()
      setConflictRefreshed(false)
    }
    setBedId(nextBedId)
  }

  const bedsInitialLoading = !initialBeds && liveBootstrap.isPending
  const bedsBusy = bedsInitialLoading || refreshingBeds
  const bedsLoadError = (!initialBeds && liveBootstrap.isError ? liveBootstrap.error : null) || refreshError
  const genderDisplay = currentEpisode.genderText || (currentEpisode.gender ? genderLabel(currentEpisode.gender) : '')
  const eyebrow = [currentEpisode.residentName, genderDisplay, currentEpisode.episodeNo, currentEpisode.wardName ?? '未登记病区']
    .filter(Boolean).join(' · ')
  const assignedBedText = [currentEpisode.roomName, currentEpisode.bedNo].filter(Boolean).join(' ') || '已分配床位'

  return <>
    <Dialog title="分配床位" eyebrow={eyebrow}
      onClose={assign.isPending ? () => undefined : onClose}
      closeOnBackdrop={!assign.isPending}
      footer={cannotAssign ? (
        <Button variant="primary" onClick={() => {
          void queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] })
          onClose()
        }}>关闭并刷新</Button>
      ) : <>
        <Button variant="secondary" disabled={assign.isPending} onClick={onClose}>取消</Button>
        <Button busy={assign.isPending} disabled={!bedId || bedsBusy} onClick={() => assign.mutate()}>确认分配</Button>
      </>}>
      {assign.error && <Alert>{errorMessage(assign.error)}</Alert>}
      {alreadyAssigned && <Alert tone="warning" placement="inline">
        该患者已分配床位（{assignedBedText}），无需重复分配；如需调换请使用“转床”。
      </Alert>}
      {!alreadyAssigned && notAdmitted && <Alert tone="warning" placement="inline">
        该患者当前已非在院状态，不能继续分配床位。
      </Alert>}
      {!cannotAssign && conflictRefreshed && <Alert tone="info" placement="inline">
        已自动刷新最新床位列表，请重新选择可用床位。
      </Alert>}
      {Boolean(bedsLoadError) && <Alert tone="warning" placement="inline">
        <div className="inpatient-alert-row">
          <span>床位信息加载失败：{errorMessage(bedsLoadError)}</span>
          <Button type="button" size="sm" variant="secondary" busy={bedsBusy} onClick={() => {
            if (!initialBeds && liveBootstrap.isError) void liveBootstrap.refetch()
            else void refreshLatest(false)
          }}>重试加载床位</Button>
        </div>
      </Alert>}
      {bedsInitialLoading ? <LoadingState label="正在加载最新床位…" /> : !cannotAssign && <>
        {!bedsBusy && !bedsLoadError && targets.length === 0 && <Alert tone="warning" placement="inline">
          {genderExcludedCount > 0
            ? `入院病区暂无符合患者性别的可用床位（尚有 ${genderExcludedCount} 张空床受性别限制不可分配，可点击“可视化选床”查看）。`
            : '入院病区暂无可用床位，请待床位释放后再分配。'}
        </Alert>}
        <FormField label="目标床位" required>
          <div className="ui-field-inline">
            <Select aria-label="目标床位" value={bedId} placeholder="请选择可用床位"
              options={targets.map((bed) => ({ value: bed.id, label: bedOptionLabel(bed) }))}
              emptyText="暂无可用床位" clearable={false} searchable={false}
              disabled={targets.length === 0 || assign.isPending || bedsBusy}
              onChange={handleBedChange} />
            <Button type="button" variant="secondary"
              disabled={wardAllBeds.length === 0 || assign.isPending || bedsBusy}
              onClick={() => setPickerOpen(true)}>可视化选床</Button>
            {canBootstrap && <Button type="button" variant="secondary"
              busy={refreshingBeds} disabled={assign.isPending}
              onClick={() => void refreshLatest(false)}>刷新床位</Button>}
          </div>
        </FormField>
      </>}
    </Dialog>
    {pickerOpen && !assign.isPending && <AdmissionBedPickerDialog
      wardName={currentEpisode.wardName ?? '入院病区'}
      beds={wardAllBeds}
      selectedBedId={bedId}
      residentGender={currentEpisode.gender}
      allowUnassigned={false}
      onSelect={handleBedChange}
      onClose={() => setPickerOpen(false)} />}
  </>
}

export function TransferDialog({ api, episode, beds: initialBeds, onClose, onSuccess }: {
  api: RhnApi
  episode: InpatientEpisode
  beds: InpatientBed[]
  onClose: () => void
  onSuccess: (value: InpatientEpisode) => void | Promise<void>
}) {
  const queryClient = useQueryClient()
  const canBootstrap = typeof api.inpatient.bootstrap === 'function'
  const [refreshedBeds, setRefreshedBeds] = useState<InpatientBed[] | null>(null)
  const [latestEpisode, setLatestEpisode] = useState<InpatientEpisode | null>(null)
  const [refreshingBeds, setRefreshingBeds] = useState(false)
  const [refreshError, setRefreshError] = useState<unknown>(null)
  const [conflictRefreshed, setConflictRefreshed] = useState(false)
  const [wardLinkError, setWardLinkError] = useState('')
  const currentEpisode = latestEpisode ?? episode
  const effectiveBeds = refreshedBeds ?? initialBeds

  const optionsQuery = useQuery({
    queryKey: ['inpatient-admission-options', currentEpisode.organizationId],
    queryFn: () => api.inpatient.admissionOptions(),
    enabled: typeof api.inpatient.admissionOptions === 'function',
    staleTime: 60_000,
  })
  const allowedWardIds = useMemo(() => {
    if (!currentEpisode.admissionDepartmentId || !optionsQuery.data) return null
    const dept = optionsQuery.data.clinicalDepartments.find((item) => item.id === currentEpisode.admissionDepartmentId)
    return dept ? new Set(dept.wardIds) : null
  }, [currentEpisode.admissionDepartmentId, optionsQuery.data])

  const otherAvailable = useMemo(
    () => effectiveBeds.filter((value) => value.displayStatus === 'AVAILABLE' && value.id !== currentEpisode.bedId),
    [currentEpisode.bedId, effectiveBeds],
  )
  const allAvailable = useMemo(() => sortBeds(otherAvailable.filter((value) =>
    (value.genderRestriction === 'ANY' || !currentEpisode.gender || value.genderRestriction === currentEpisode.gender)
    && (!value.roomGenderRestriction || value.roomGenderRestriction === 'ANY' || !currentEpisode.gender || value.roomGenderRestriction === currentEpisode.gender))),
  [currentEpisode.gender, otherAvailable])

  const targets = useMemo(() => {
    if (optionsQuery.isError && currentEpisode.wardId) {
      return allAvailable.filter((bed) => bed.wardId === currentEpisode.wardId)
    }
    if (!allowedWardIds) return allAvailable
    return allAvailable.filter((bed) => !bed.wardId || bed.wardId === currentEpisode.wardId || allowedWardIds.has(bed.wardId))
  }, [allAvailable, allowedWardIds, currentEpisode.wardId, optionsQuery.isError])

  const excludedCrossWardCount = optionsQuery.isError ? 0 : allAvailable.length - targets.length
  const genderExcludedCount = Math.max(0, otherAvailable.length - allAvailable.length)
  const alreadyMoved = Boolean(latestEpisode && latestEpisode.bedId !== episode.bedId)
  const notAdmitted = currentEpisode.status !== 'ADMITTED'
  const cannotTransfer = alreadyMoved || notAdmitted

  const [bedId, setBedId] = useState('')
  const [reason, setReason] = useState('')
  const commandCodeRef = useRef(`TRANSFER-${crypto.randomUUID()}`)

  const refreshLatest = async (fromConflict: boolean) => {
    if (!canBootstrap) return
    setRefreshingBeds(true)
    setRefreshError(null)
    try {
      const latest = await api.inpatient.bootstrap('ACTIVE')
      if (latest && Array.isArray(latest.beds)) {
        setRefreshedBeds(latest.beds)
        const matched = Array.isArray(latest.episodes)
          ? latest.episodes.find((item) => item.id === episode.id)
          : undefined
        if (matched) setLatestEpisode(matched)
        if (fromConflict) setConflictRefreshed(true)
        if (!latest.beds.some((b) => b.id === bedId && b.displayStatus === 'AVAILABLE')) {
          setBedId('')
        }
      }
    } catch (error) {
      setRefreshError(error)
    } finally {
      setRefreshingBeds(false)
    }
  }

  const transfer = useMutation({
    mutationFn: () => api.inpatient.transfer(currentEpisode.id, {
      expectedRevision: currentEpisode.revision,
      targetBedId: bedId,
      reason: reason.trim(),
      commandCode: commandCodeRef.current,
    }),
    onSuccess: (result) => {
      commandCodeRef.current = `TRANSFER-${crypto.randomUUID()}`
      return onSuccess(result)
    },
    onError: async (error) => {
      if (isBedConflictError(error)) {
        await queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] })
        await refreshLatest(true)
      }
    },
  })

  const handleBedChange = (nextBedId: string) => {
    if (nextBedId !== bedId) {
      commandCodeRef.current = `TRANSFER-${crypto.randomUUID()}`
      transfer.reset()
      setConflictRefreshed(false)
    }
    setBedId(nextBedId)
    setWardLinkError('')
  }

  const handleReasonChange = (nextReason: string) => {
    if (nextReason !== reason) {
      commandCodeRef.current = `TRANSFER-${crypto.randomUUID()}`
    }
    setReason(nextReason)
  }

  const submitTransfer = () => {
    const selectedTarget = effectiveBeds.find((b) => b.id === bedId)
    if (selectedTarget?.wardId && selectedTarget.wardId !== currentEpisode.wardId
      && allowedWardIds && !allowedWardIds.has(selectedTarget.wardId)) {
      setWardLinkError(`目标病区未关联当前入院科室（${currentEpisode.admissionDepartmentName ?? currentEpisode.departmentName}），不能跨未关联病区转床。`)
      return
    }
    setWardLinkError('')
    transfer.mutate()
  }

  const selectedTarget = targets.find((b) => b.id === bedId)
  const isCrossWard = Boolean(selectedTarget?.wardId && currentEpisode.wardId && selectedTarget.wardId !== currentEpisode.wardId)
  const genderDisplay = currentEpisode.genderText || (currentEpisode.gender ? genderLabel(currentEpisode.gender) : '')
  const sourceBedText = [currentEpisode.roomName, currentEpisode.bedNo].filter(Boolean).join(' ') || '原床'
  const currentLocationText = [currentEpisode.wardName, sourceBedText].filter(Boolean).join(' ')
  const eyebrow = [currentEpisode.residentName, genderDisplay, currentEpisode.episodeNo, currentLocationText].filter(Boolean).join(' · ')

  return <Dialog title="转床" eyebrow={eyebrow}
    onClose={transfer.isPending ? () => undefined : onClose}
    closeOnBackdrop={!transfer.isPending}
    footer={cannotTransfer ? (
      <Button variant="primary" onClick={() => {
        void queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] })
        void queryClient.invalidateQueries({ queryKey: ['inpatient-ward-board'] })
        onClose()
      }}>关闭并刷新</Button>
    ) : <>
      <Button variant="secondary" disabled={transfer.isPending} onClick={onClose}>取消</Button>
      <Button busy={transfer.isPending} disabled={!bedId || !reason.trim() || refreshingBeds} onClick={submitTransfer}>确认转床</Button>
    </>}>
    {(transfer.error || wardLinkError) && <Alert>{wardLinkError || errorMessage(transfer.error)}</Alert>}
    {alreadyMoved && <Alert tone="warning" placement="inline">
      该患者床位已更新为 {currentLocationText || '其他床位'}，请关闭并刷新后再核对。
    </Alert>}
    {!alreadyMoved && notAdmitted && <Alert tone="warning" placement="inline">
      该患者当前已非在院状态，不能继续办理转床。
    </Alert>}
    {!cannotTransfer && conflictRefreshed && <Alert tone="info" placement="inline">
      已自动刷新最新床位列表，请重新选择可用床位。
    </Alert>}
    {Boolean(refreshError) && <Alert tone="warning" placement="inline">
      <div className="inpatient-alert-row">
        <span>床位信息刷新失败：{errorMessage(refreshError)}</span>
        <Button type="button" size="sm" variant="secondary" busy={refreshingBeds}
          onClick={() => void refreshLatest(false)}>重试刷新</Button>
      </div>
    </Alert>}
    {!cannotTransfer && optionsQuery.isError && <Alert tone="warning" placement="inline">
      <div className="inpatient-alert-row">
        <span>跨病区关联配置加载失败，当前仅允许同病区转床。</span>
        <Button type="button" size="sm" variant="secondary" busy={optionsQuery.isFetching}
          onClick={() => void optionsQuery.refetch()}>重试加载</Button>
      </div>
    </Alert>}
    {!cannotTransfer && excludedCrossWardCount > 0 && <Alert tone="info" placement="inline">
      已自动过滤 {excludedCrossWardCount} 张未关联当前入院科室（{currentEpisode.admissionDepartmentName ?? currentEpisode.departmentName}）的跨病区床位。
    </Alert>}
    {!cannotTransfer && !refreshingBeds && targets.length === 0 && <Alert tone="warning" placement="inline">
      {genderExcludedCount > 0
        ? `当前暂无可转入的空床（尚有 ${genderExcludedCount} 张空床受性别限制不可转入）。`
        : '当前暂无可转入的空床，请待床位释放后再办理转床。'}
    </Alert>}
    {!cannotTransfer && selectedTarget && (isCrossWard ? (
      <Alert tone="warning" placement="inline">
        跨区转床：患者归属将由「{currentEpisode.wardName || '当前病区'}」变更为「{selectedTarget.wardName || '目标病区'}」，原床（{sourceBedText}）释放后将自动进入待清洁状态。
      </Alert>
    ) : (
      <Alert tone="info" placement="inline">
        同区转床：将转至 {[selectedTarget.roomName, selectedTarget.bedNo].filter(Boolean).join(' ')}，原床（{sourceBedText}）释放后将自动进入待清洁状态。
      </Alert>
    ))}
    {!cannotTransfer && <div className="inpatient-form-grid">
      <FormField label="目标床位" required>
        <div className="ui-field-inline">
          <Select aria-label="目标床位" value={bedId}
            placeholder="请选择可用床位" emptyText="暂无可用床位" clearable={false} searchable={false}
            disabled={targets.length === 0 || transfer.isPending || refreshingBeds}
            options={targets.map((bed) => ({ value: bed.id, label: `${bed.wardName ? `${bed.wardName} · ` : ''}${bedOptionLabel(bed)}` }))}
            onChange={handleBedChange} />
          {canBootstrap && <Button type="button" variant="secondary" busy={refreshingBeds}
            disabled={transfer.isPending} onClick={() => void refreshLatest(false)}>刷新床位</Button>}
        </div>
      </FormField>
      <FormField label="转床原因" required>
        <input aria-label="转床原因" value={reason} disabled={transfer.isPending}
          placeholder="请输入转床原因，如：病情变化、护理调整或患者申请"
          onChange={(event) => handleReasonChange(event.target.value)} />
      </FormField>
    </div>}
  </Dialog>
}

export function DischargeDialog({ api, episode, onClose, onSuccess, onNavigate }: {
  api: RhnApi
  episode: InpatientEpisode
  onClose: () => void
  onNavigate?: (target: 'ORDERS' | 'RECORDS') => void
  onSuccess: (value: InpatientEpisode) => void | Promise<void>
}) {
  const [disposition, setDisposition] = useState<'HOME' | 'TRANSFER' | 'DEATH' | 'OTHER' | ''>('')
  const dispositions = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_DISCHARGE_DISPOSITION')
  const [note, setNote] = useState('')
  const [diagnosisQuery, setDiagnosisQuery] = useState('')
  const [diagnosisSearch, setDiagnosisSearch] = useState('')
  const command = useRetryableCommand()
  const [draft, setDraft] = useState<InpatientDischargeDiagnosis[]>()
  const readiness = useQuery({
    queryKey: ['inpatient-discharge-readiness', episode.id, disposition],
    queryFn: () => (disposition
      ? api.inpatient.dischargeReadiness(episode.id, disposition)
      : api.inpatient.dischargeReadiness(episode.id)),
  })
  const diseaseResults = useQuery({
    queryKey: ['inpatient-discharge-disease-search', diagnosisSearch],
    queryFn: () => api.masterData.diseases(diagnosisSearch, '', 'ACTIVE'),
    enabled: diagnosisSearch.length >= 2,
  })
  const persisted = readiness.data?.dischargeDiagnoses ?? []
  const diagnoses = draft ?? persisted
  const dirty = draft !== undefined && JSON.stringify(draft) !== JSON.stringify(persisted)
  const readOnly = episode.status !== 'ADMITTED' || readiness.data?.dischargeCompleted === true
    || (readiness.isSuccess && readiness.data.episodeStatus !== 'ADMITTED')
  const saveDiagnoses = useMutation({
    mutationFn: () => command(`DISCHARGE-DIAGNOSIS-${episode.id}`, {
      expectedEpisodeRevision: episode.revision,
      diagnoses: diagnoses.map(({ code, display, diagnosisType, conceptId, diagnosisDomain }) => ({ code, display, diagnosisType, conceptId, diagnosisDomain })),
    }, (input) => api.inpatient.saveDischargeDiagnoses(episode.id, input)),
    onSuccess: async (value) => {
      setDraft(value.diagnoses)
      const checked = await readiness.refetch()
      if (checked.isSuccess) setDraft(undefined)
    },
  })
  const discharge = useMutation({ mutationFn: () => {
    if (!disposition) throw new Error('请选择出院转归')
    return command(`DISCHARGE-${episode.id}`, {
      expectedRevision: episode.revision, dispositionCode: disposition, note: note.trim() || undefined,
    }, (input) => api.inpatient.discharge(episode.id, input))
  }, onSuccess })
  const primaryDiagnosis = diagnoses.find((value) => value.diagnosisType === 'PRIMARY')
  const busy = saveDiagnoses.isPending || discharge.isPending
  const locked = readOnly || busy || !readiness.isSuccess || readiness.isFetching
  const ready = !locked && !dirty && Boolean(primaryDiagnosis) && readiness.data?.ready === true
  const request = useDoctorEdit('出院信息', dirty || Boolean(disposition || note.trim()), busy)
  const leave = (label: string, run: () => void) => {
    if (busy) return
    if (request) request(label, run, '出院信息')
    else run()
  }
  const close = () => leave('关闭出院窗口', onClose)
  const blockers = readiness.data?.blockers ?? []
  const orderIssue = blockers.some((issue) => ['INPATIENT_ORDER', 'INPATIENT_ORDER_TASK', 'MEDICATION_REQUEST', 'WARD_DELIVERY'].includes(issue.objectType))
  const recordIssue = blockers.some((issue) => issue.objectType === 'CLINICAL_DOCUMENT')
  const addDiagnosis = (disease: DiseaseConcept) => {
    if (locked) return
    const { code, display } = disease
    if (diagnoses.some((value) => value.code.toUpperCase() === code.toUpperCase())) return
    setDraft([...diagnoses, {
      diagnosisStage: 'DISCHARGE', code, display, conceptId: disease.id, diagnosisDomain: disease.sdDiagnosisDomain,
      diagnosisType: diagnoses.some((value) => value.diagnosisType === 'PRIMARY') ? 'SECONDARY' : 'PRIMARY',
    }])
  }
  return <Dialog title="办理出院" eyebrow={`${episode.residentName} · ${episode.episodeNo}`} size="wide"
    closeOnBackdrop={false} onClose={close}
    description="请先完成医嘱处理、出院记录签署和出院诊断；欠费仅提示，不影响出院。"
    footer={<><Button variant="secondary" disabled={busy} onClick={close}>取消</Button><Button busy={discharge.isPending}
      disabled={!ready || !disposition} title={!ready ? '请先处理出院条件中的待办项' : !disposition ? '请选择出院转归' : '确认出院'}
      onClick={() => { if (ready && disposition) discharge.mutate() }}>确认出院</Button></>}>
    {(readiness.error || saveDiagnoses.error || discharge.error) && <Alert>
      {errorMessage(readiness.error || saveDiagnoses.error || discharge.error)}</Alert>}
    <div className="ui-query-filters__actions">
      <Button variant="secondary" disabled={busy || readiness.isFetching} onClick={() => void readiness.refetch()}>重新核对出院条件</Button>
      {onNavigate && orderIssue && <Button variant="secondary" disabled={busy}
        onClick={() => leave('查看医嘱', () => onNavigate('ORDERS'))}>查看医嘱</Button>}
      {onNavigate && recordIssue && <Button variant="secondary" disabled={busy}
        onClick={() => leave('查看病历', () => onNavigate('RECORDS'))}>查看病历</Button>}
    </div>
    {readiness.isFetching ? <LoadingState label="正在核对出院条件…" /> : readiness.isSuccess && readiness.data && <section
      className={`inpatient-discharge-readiness ${ready ? 'is-ready' : 'is-blocked'}`}>
      <header><div><span>出院条件</span><strong>{readOnly ? '已出院，仅供查阅'
          : dirty ? '出院诊断尚未保存' : busy ? '提交中' : ready ? '临床条件已满足'
            : blockers.length ? `还有 ${blockers.length} 项待处理` : '请核对主要出院诊断'}</strong></div>
        <StatusBadge tone={ready ? 'success' : 'warning'}>{readOnly ? '只读' : ready ? '可以出院' : '暂不可出院'}</StatusBadge></header>
      <div className="inpatient-discharge-checks">
        <span className={readiness.data.openLongTermOrderCount === 0 ? 'is-ready' : ''}>医嘱处理
          <small>{readiness.data.openLongTermOrderCount ? `${readiness.data.openLongTermOrderCount} 条长期医嘱未停止` : '长期医嘱已停止'}</small></span>
        <span className={readiness.data.incompleteTemporaryOrderCount === 0 && readiness.data.pendingTaskCount === 0 ? 'is-ready' : ''}>执行完成
          <small>{readiness.data.incompleteTemporaryOrderCount + readiness.data.pendingTaskCount
            ? `${readiness.data.incompleteTemporaryOrderCount} 条临时医嘱、${readiness.data.pendingTaskCount} 个任务待处理` : '临时医嘱及任务已完成'}</small></span>
        {readiness.data.requiredDocuments.map((document) => <span key={document.documentType}
          className={document.satisfied ? 'is-ready' : ''}>{document.title}
          <small>{document.satisfied
            ? '已签署'
            : document.blocking === false
              ? '应写文书（可出院后补写）'
              : '请在住院病历中完成并签署'}</small></span>)}
        <span className={primaryDiagnosis ? 'is-ready' : ''}>主要出院诊断
          <small>{primaryDiagnosis?.display ?? '请录入一条主要诊断'}</small></span>
      </div>
      {!ready && readiness.data.blockers.length > 0 && <ul>{readiness.data.blockers.map((blocker) =>
        <li key={blocker.code}>{blocker.message}</li>)}</ul>}
    </section>}
    <section className="inpatient-discharge-diagnoses"><header><div><span>出院诊断</span>
      <strong>{diagnoses.length ? `${diagnoses.length} 条` : '尚未录入'}</strong></div>
      <Button size="sm" variant="secondary" busy={saveDiagnoses.isPending}
        disabled={locked || !dirty || !primaryDiagnosis} onClick={() => saveDiagnoses.mutate()}>保存诊断</Button></header>
      <form className="ui-query-filters__group" onSubmit={(event) => { event.preventDefault(); setDiagnosisSearch(diagnosisQuery.trim()) }}>
        <SearchField disabled={locked} label="搜索出院诊断" value={diagnosisQuery} onChange={setDiagnosisQuery}
          onClear={() => { setDiagnosisQuery(''); setDiagnosisSearch('') }}
          placeholder="输入疾病名称、ICD 编码或拼音码" /><Button type="submit" variant="secondary"
          disabled={locked || diagnosisQuery.trim().length < 2}>查询</Button>
      </form>
      {!locked && diseaseResults.data && <SelectableList label="出院诊断候选" className="inpatient-disease-results">
        {diseaseResults.data.slice(0, 8).map((disease) => <ListItemButton key={disease.id} title={disease.display}
          meta={`${disease.code} · ${disease.systemName}`} onSelect={() => addDiagnosis(disease)} />)}</SelectableList>}
      <div className="inpatient-selected-diagnoses">{diagnoses.map((diagnosis) => <article key={diagnosis.code}>
        <span><StatusBadge tone={diagnosis.diagnosisType === 'PRIMARY' ? 'info' : 'neutral'}>
          {diagnosis.diagnosisType === 'PRIMARY' ? '主要' : '次要'}</StatusBadge><strong>{diagnosis.display}</strong>
          <small>{diagnosis.code} · {diagnosisDomainLabel(diagnosis.diagnosisDomain)}</small></span><div>{diagnosis.diagnosisType !== 'PRIMARY' && <Button size="sm" variant="text"
            disabled={locked} onClick={() => setDraft(diagnoses.map((value) => ({ ...value,
              diagnosisType: value.code === diagnosis.code ? 'PRIMARY' : value.diagnosisType === 'PRIMARY' ? 'SECONDARY' : value.diagnosisType })))}>
              设为主要</Button>}<Button size="sm" variant="text" disabled={locked} onClick={() => setDraft(
                diagnoses.filter((value) => value.code !== diagnosis.code))}>移除</Button></div></article>)}</div>
    </section>
    <div className="inpatient-form-grid"><FormField label="出院转归" required><Select disabled={busy || readOnly} aria-label="出院转归" value={disposition}
      placeholder="请选择出院转归" clearable={false} searchable={false}
      options={dispositions.options}
      onChange={(value) => setDisposition(value as typeof disposition)} /></FormField>
      <FormField label="出院说明" className="is-wide"><textarea disabled={busy || readOnly} rows={3} value={note}
        placeholder="病情、用药和随访交代" onChange={(event) => setNote(event.target.value)} /></FormField></div>
  </Dialog>
}

export default InpatientWorkspace
