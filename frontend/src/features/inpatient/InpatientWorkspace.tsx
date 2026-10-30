import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import { age, formatTime, genderLabel } from '../../shared/format'
import type { InpatientBed, InpatientDischargeDiagnosis, InpatientEpisode } from '../../shared/api/inpatientApi'
import { diagnosisDomainLabel } from '../../shared/presentation'
import type { DiseaseConcept } from '../../shared/api/masterDataApi'
import type { Resident } from '../../shared/model'
import { useCashierPaymentMethods } from '../../shared/billing/useCashierPaymentMethods'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { Alert, Button, DescriptionList, Dialog, DictionarySelect, EmptyState, FormField, LoadingState, PageHeader, Panel,
  PanelHead, PatientIdentitySearch, SearchField, Select, StatusBadge } from '../../shared/ui'
import { FormPage } from '../../shared/ui/templates/PageTemplates'
import '../../styles/features/inpatient.css'
import { formatAmount } from '../../shared/utils/precision'

const bedTone: Record<InpatientBed['displayStatus'], 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = {
  AVAILABLE: 'success', OCCUPIED: 'info', CLEANING: 'warning', BLOCKED: 'neutral', MAINTENANCE: 'danger',
}

interface AdmissionCompletion {
  episode: InpatientEpisode
  depositAmount?: number
  depositError?: string
}

export function InpatientAdmissionWorkspace({ api, clinicalContext, onNavigate }: {
  api: RhnApi
  clinicalContext: ClinicalContext
  onNavigate?: (path: string) => void
}) {
  const queryClient = useQueryClient()
  const [completed, setCompleted] = useState<AdmissionCompletion | null>(null)
  const bootstrap = useQuery({
    queryKey: ['inpatient-bootstrap', clinicalContext.organization.id, 'admission'],
    queryFn: () => loadInpatientBootstrap(api, 'ACTIVE'),
  })
  const beds = bootstrap.data?.beds ?? []

  useEffect(() => {
    setCompleted(null)
  }, [clinicalContext.organization.id])

  const openQuery = () => onNavigate?.('/inpatient/admission-query')
  const pageProps = { title: '入院登记', eyebrow: '住院医疗 · 登记窗口' } as const
  const queryButton = <Button variant="secondary" onClick={openQuery}>查询登记记录</Button>

  if (completed) {
    return <FormPage {...pageProps} onSubmit={(event) => event.preventDefault()}
      footer={<>
        <Button type="button" variant="secondary" onClick={() => setCompleted(null)}>继续登记</Button>
        <Button type="button" variant="secondary" onClick={() => onNavigate?.('/inpatient/deposits')}>预交金管理</Button>
        <Button type="button" onClick={openQuery}>查看登记记录</Button>
      </>}>
      <AdmissionResult api={api} value={completed} onChange={setCompleted} />
    </FormPage>
  }
  if (bootstrap.isPending || bootstrap.isError) {
    return <FormPage {...pageProps} onSubmit={(event) => event.preventDefault()}
      feedback={bootstrap.error ? <Alert>{errorMessage(bootstrap.error)}</Alert> : undefined} footer={queryButton}>
      {bootstrap.isPending ? <LoadingState label="正在加载病区与床位…" /> :
        <Alert tone="warning" placement="inline">床位查询失败，尚不能判断病区与床位情况。
          <Button variant="secondary" onClick={() => void bootstrap.refetch()}>重试床位查询</Button></Alert>}
    </FormPage>
  }
  return <AdmissionForm key={clinicalContext.organization.id} api={api} beds={beds}
    organizationId={clinicalContext.organization.id} pageProps={pageProps} onOpenQuery={openQuery}
    onSuccess={async (value) => {
      setCompleted(value)
      await queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] })
    }} />
}

/** 位置文本:科室 · 病区 · 床位;未分床显示“未分床,待分配”。 */
function placementText(episode: InpatientEpisode) {
  const bed = episode.bedNo ? [episode.roomName, episode.bedNo].filter(Boolean).join(' ') : '未分床，待分配'
  return [episode.admissionDepartmentName ?? episode.departmentName, episode.wardName, bed].filter(Boolean).join(' · ')
}

function AdmissionResult({ api, value, onChange }: {
  api: RhnApi
  value: AdmissionCompletion
  onChange: (value: AdmissionCompletion) => void
}) {
  const { episode } = value
  const registration = episode.insuranceRegistration
  const retry = useMutation({
    mutationFn: () => api.inpatient.retryInsuranceRegistration(episode.id),
    onSuccess: (next) => onChange({ ...value, episode: next }),
  })
  const insuranceApplies = episode.paymentMethodCode === 'BASIC_MEDICAL_INSURANCE'
    || (registration !== undefined && registration.status !== 'NOT_REQUIRED')
  return <Panel className="inpatient-admission-result">
    <PanelHead title={`${episode.residentName} 已成功入院`} meta={<StatusBadge tone="success">登记完成</StatusBadge>} />
    <DescriptionList columns={3} variant="plain" items={[
      { label: '住院号', value: episode.episodeNo },
      { label: '科室 · 病区 · 床位', value: placementText(episode), span: 2 },
    ]} />
    {value.depositAmount !== undefined && !value.depositError && <Alert tone="success" placement="inline">
      快捷预交金 {money(value.depositAmount)} 已收取，可在“预交金管理”中查看流水。
    </Alert>}
    {value.depositError && <Alert tone="warning" placement="inline">入院登记已完成，但快捷预交金收取失败：
      {value.depositError}。请前往“预交金管理”补录。</Alert>}
    {insuranceApplies && registration?.status === 'REGISTERED' && <Alert tone="success" placement="inline">
      医保住院登记成功，医保住院号 <strong>{registration.insuranceVisitNo || '—'}</strong>
      {registration.registeredAt ? `（${formatTime(registration.registeredAt)}）` : ''}。</Alert>}
    {insuranceApplies && registration?.status !== 'REGISTERED' && <Alert tone="warning" placement="inline">
      {registration?.status === 'FAILED'
        ? `医保住院登记失败：${registration.message || '医保接口未返回原因'}。临床入院已完成，可重试医保登记。`
        : '医保住院登记尚未完成，可重试医保登记。'}
      <Button variant="secondary" busy={retry.isPending} onClick={() => retry.mutate()}>重试医保登记</Button></Alert>}
    {retry.error && <Alert>{errorMessage(retry.error)}</Alert>}
  </Panel>
}

async function loadInpatientBootstrap(api: RhnApi, status: 'ACTIVE' | 'ALL', keyword?: string) {
  const value = await api.inpatient.bootstrap(status, keyword)
  if (!value || !Array.isArray(value.beds) || !Array.isArray(value.episodes)) {
    throw new Error('住院登记数据返回不完整')
  }
  return value
}

/** @deprecated Use the role-oriented inpatient workspaces instead. */
export const InpatientWorkspace = InpatientAdmissionWorkspace

export function InpatientAdmissionQueryWorkspace({ api, clinicalContext }: {
  api: RhnApi
  clinicalContext: ClinicalContext
}) {
  const [history, setHistory] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [submittedKeyword, setSubmittedKeyword] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [assignOpen, setAssignOpen] = useState(false)
  const queryClient = useQueryClient()
  const bootstrap = useQuery({
    queryKey: ['inpatient-bootstrap', clinicalContext.organization.id, history, submittedKeyword],
    queryFn: () => loadInpatientBootstrap(api, history ? 'ALL' : 'ACTIVE', submittedKeyword),
  })
  const episodes = bootstrap.data?.episodes ?? []
  const selected = episodes.find((value) => value.id === selectedId) ?? episodes[0]

  useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id)
    if (!selected && selectedId) setSelectedId('')
  }, [selected, selectedId])
  useEffect(() => setSelectedId(''), [clinicalContext.organization.id])

  return <>
    <PageHeader eyebrow="住院医疗 · 登记管理" title="入院登记查询"
      description="集中查询当前及历史入院登记，核对住院号、床位和登记详情。" />
    {bootstrap.error && <Alert>{errorMessage(bootstrap.error)}</Alert>}
    <div className="inpatient-toolbar ui-query-filters"><form className="ui-query-filters__group" onSubmit={(event) => {
      event.preventDefault(); setSubmittedKeyword(keyword.trim())
    }}><SearchField value={keyword} onChange={setKeyword} label="搜索入院登记"
      placeholder="姓名 / 健康档案号 / 住院号 / 床号" /><Button type="submit" variant="secondary">查询</Button></form>
      <nav aria-label="住院记录范围"><button type="button" className={!history ? 'is-active' : ''}
        onClick={() => setHistory(false)}>当前在院</button><button type="button" className={history ? 'is-active' : ''}
        onClick={() => setHistory(true)}>全部登记</button></nav></div>
    {bootstrap.isPending ? <LoadingState label="正在查询入院登记…" /> : bootstrap.isError ? <Alert tone="warning">
      入院登记查询失败，记录尚未核验。<Button variant="secondary" onClick={() => void bootstrap.refetch()}>重试登记查询</Button>
    </Alert> : <div className="inpatient-layout inpatient-query-layout">
      <Panel className="inpatient-patient-panel inpatient-query-list"><header className="inpatient-section-head"><div><h2>登记记录</h2>
        <span>共 {episodes.length} 条</span></div></header>
        {episodes.length === 0 ? <EmptyState icon="residents" title="没有匹配的登记记录" copy="请调整查询条件后重试。" /> :
          <div className="inpatient-patient-list">{episodes.map((value) => <PatientRow key={value.id} value={value}
            active={value.id === selected?.id} onClick={() => setSelectedId(value.id)} />)}</div>}</Panel>
      <Panel className="inpatient-detail-panel">{selected ? <EpisodeDetail value={selected}
        onAssignBed={() => setAssignOpen(true)} /> :
        <EmptyState icon="residents" title="请选择登记记录" copy="选择后查看完整入院登记信息。" />}</Panel>
    </div>}
    {assignOpen && selected && <AssignBedDialog api={api} episode={selected} beds={bootstrap.data?.beds ?? []}
      onClose={() => setAssignOpen(false)} onSuccess={async () => {
        setAssignOpen(false)
        await queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] })
      }} />}
  </>
}

export function BedBoard({ beds, selectedId, onSelectEpisode, onRelease, onBlock }: {
  beds: InpatientBed[]
  selectedId?: string
  onSelectEpisode: (episodeId: string) => void
  onRelease?: (bed: InpatientBed) => void
  onBlock?: (bed: InpatientBed) => void
}) {
  const rooms = useMemo(() => Object.entries(beds.reduce<Record<string, InpatientBed[]>>((grouped, bed) => {
    const key = `${bed.wardName ?? '病区'} · ${bed.roomName ?? '未分房间'}`
    ;(grouped[key] ??= []).push(bed)
    return grouped
  }, {})), [beds])
  return <Panel className="inpatient-bed-board"><header className="inpatient-section-head"><div><h2>病区床位板</h2>
    <span>颜色即状态，患者占床可直接定位</span></div></header>
    {rooms.map(([room, values]) => <section className="inpatient-room" key={room}><h3>{room}</h3>
      <div className="inpatient-bed-grid">{values.map((bed) => <article key={bed.id}
        className={`inpatient-bed inpatient-bed--${bed.displayStatus.toLowerCase()} ${selectedId && bed.episodeId === selectedId ? 'is-active' : ''}`}>
        <button type="button" className="inpatient-bed__main" disabled={!bed.episodeId}
          onClick={() => bed.episodeId && onSelectEpisode(bed.episodeId)}>
          <span><strong>{bed.bedNo}</strong><StatusBadge tone={bedTone[bed.displayStatus]}>{bed.displayStatusText || bed.displayStatus}</StatusBadge></span>
          <b>{bed.residentName ?? (bed.bedType === 'EXTRA' ? '加床' : '待分配')}</b>
          <small>{bed.dailyBedRate === undefined ? bed.code : `床位费 ¥${bed.dailyBedRate}/日`}</small>
        </button>
        {bed.displayStatus === 'CLEANING' && onRelease && <Button size="sm" variant="text" onClick={() => onRelease(bed)}>清洁完成</Button>}
        {['AVAILABLE', 'BLOCKED'].includes(bed.displayStatus) && onBlock && <Button size="sm" variant="text" onClick={() => onBlock(bed)}>
          {bed.displayStatus === 'BLOCKED' ? '恢复' : '封床'}</Button>}
      </article>)}</div></section>)}
  </Panel>
}

export function PatientRow({ value, active, onClick }: { value: InpatientEpisode; active: boolean; onClick: () => void }) {
  return <button type="button" className={active ? 'is-active' : ''} onClick={onClick}>
    <span><strong>{value.bedNo ?? (value.status === 'ADMITTED' ? '未分床' : '已离院')}</strong><b>{value.residentName}</b></span>
    <span>{value.genderText ?? '未知'} · {value.birthDate ? `${age(value.birthDate)}岁` : '年龄未知'} · {value.healthRecordNo}</span>
    <small>{value.episodeNo} · {formatTime(value.admittedAt)}</small>
    <StatusBadge tone={value.status === 'ADMITTED' ? 'info' : 'neutral'}>{value.status === 'ADMITTED' ? '在院' : '已出院'}</StatusBadge>
  </button>
}

export function EpisodeDetail({ value, onTransfer, onAssignBed, onDischarge }: {
  value: InpatientEpisode
  onTransfer?: () => void
  /** 在院且未分床时显示“分配床位”。 */
  onAssignBed?: () => void
  onDischarge?: () => void
}) {
  const unassigned = value.status === 'ADMITTED' && !value.bedId
  const registration = value.insuranceRegistration
  const departmentName = value.admissionDepartmentName ?? value.departmentName
  return <div className="inpatient-episode-detail">
    <header><div><span>{departmentName} · {value.bedNo ?? (value.status === 'ADMITTED' ? '未分床' : '已离院')}</span><h2>{value.residentName}</h2>
      <p>{value.genderText ?? '未知'} · {value.birthDate ? `${age(value.birthDate)}岁` : '年龄未知'} · 健康档案 {value.healthRecordNo}</p></div>
      <StatusBadge tone={value.status === 'ADMITTED' ? 'info' : 'neutral'}>{value.status === 'ADMITTED' ? '在院' : '已出院'}</StatusBadge></header>
    <dl><div><dt>住院号</dt><dd>{value.episodeNo}</dd></div><div><dt>入院时间</dt><dd>{formatTime(value.admittedAt)}</dd></div>
      <div><dt>入院科室</dt><dd>{departmentName}</dd></div>
      <div><dt>病区 / 病房 / 床位</dt><dd>{[value.wardName, value.roomName, unassigned ? '未分床' : value.bedNo].filter(Boolean).join(' · ') || '—'}</dd></div>
      <div><dt>护理级别</dt><dd>{nursingLevelText(value.nursingLevelCode)}</dd></div>
      <div><dt>入院来源</dt><dd>{admissionSourceText(value.admissionSourceCode)}</dd></div>
      <div><dt>入院类型</dt><dd>{admissionTypeText(value.admissionTypeCode)}</dd></div>
      <div><dt>入院方式</dt><dd>{admissionMethodText(value.admissionMethodCode)}</dd></div>
      <div><dt>入院病情</dt><dd>{conditionText(value.conditionCode)}</dd></div>
      <div><dt>付费方式</dt><dd>{paymentMethodText(value.paymentMethodCode)}</dd></div>
      {registration && registration.status !== 'NOT_REQUIRED' && <div><dt>医保登记</dt><dd>
        {registration.status === 'REGISTERED' ? `已登记 · ${registration.insuranceVisitNo || '—'}`
          : `登记失败${registration.message ? `：${registration.message}` : ''}`}</dd></div>}
      <div><dt>饮食</dt><dd>{dietText(value.dietCode)}</dd></div>
      <div><dt>转诊机构</dt><dd>{value.referralOrganizationName || '—'}</dd></div></dl>
    <section><h3>入院原因</h3><p>{value.admissionReason || '未填写入院原因'}</p></section>
    <section><h3>联系人</h3><p>{value.emergencyContactName ?
      `${value.emergencyContactName} · ${value.emergencyContactRelationshipText || value.emergencyContactRelationship || '关系未填'} · ${value.emergencyContactPhone || '电话未填'}` : '未登记联系人'}</p></section>
    {value.admissionNote && <section><h3>登记备注</h3><p>{value.admissionNote}</p></section>}
    {value.status === 'DISCHARGED' && <section><h3>出院记录</h3><p>{value.dischargeNote || '已完成出院登记'}</p>
      <small>{value.dischargedAt ? formatTime(value.dischargedAt) : ''}</small></section>}
    {value.status === 'ADMITTED' && (onTransfer || onAssignBed || onDischarge) && <div className="ui-form-actions">
      {unassigned && onAssignBed && <Button variant="secondary" onClick={onAssignBed}>分配床位</Button>}
      {!unassigned && onTransfer && <Button variant="secondary" onClick={onTransfer}>转床</Button>}
      {onDischarge && <Button onClick={onDischarge}>办理出院</Button>}
    </div>}
  </div>
}

function localDateTimeValue() {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function money(value: number) {
  return formatAmount(value, 'CNY', {
     minimumFractionDigits: 2 })
}

const admissionTypeOptions = [
  { value: 'GENERAL', label: '一般入院' }, { value: 'EMERGENCY', label: '急诊入院' },
  { value: 'TRANSFER', label: '转院入院' },
]
const admissionSourceOptions = [
  { value: 'OUTPATIENT', label: '门诊建议入院' }, { value: 'EMERGENCY', label: '急诊入院' },
  { value: 'REFERRAL', label: '转诊入院' }, { value: 'DIRECT', label: '直接入院' },
]
const admissionMethodOptions = [
  { value: 'WALKING', label: '步行' }, { value: 'WHEELCHAIR', label: '轮椅' },
  { value: 'STRETCHER', label: '平车' }, { value: 'AMBULANCE', label: '救护车' },
]
const admissionConditionOptions = [
  { value: 'GENERAL', label: '一般' }, { value: 'URGENT', label: '急' }, { value: 'CRITICAL', label: '危重' },
]
const nursingLevelOptions = [
  { value: 'LEVEL_III', label: '三级护理' }, { value: 'LEVEL_II', label: '二级护理' },
  { value: 'LEVEL_I', label: '一级护理' }, { value: 'SPECIAL', label: '特级护理' },
]
const dietOptions = [
  { value: 'NORMAL', label: '普通饮食' }, { value: 'SOFT', label: '软食' },
  { value: 'LIQUID', label: '流质' }, { value: 'FASTING', label: '禁食' },
]
const inpatientPaymentOptions = [
  { value: 'BASIC_MEDICAL_INSURANCE', label: '基本医疗保险' }, { value: 'SELF_PAY', label: '自费' },
  { value: 'COMMERCIAL_INSURANCE', label: '商业保险' }, { value: 'OTHER', label: '其他' },
]

const NO_BED = '__NO_BED__'

interface UnitOption { value: string; label: string }

/** 入院科室(临床科室)与入院病区(护理单元):优先取机构科室目录,取不到时由床位数据去重推导。 */
function useAdmissionUnits(api: RhnApi, organizationId: string, beds: InpatientBed[]) {
  const directory = useQuery({
    queryKey: ['inpatient-admission-units', organizationId],
    queryFn: async () => {
      try {
        const list = await api.organization.departments(organizationId)
        const active = list.filter((value) => value.sdOrgStatus === 'ACTIVE' && !value.virtual)
        const options = (type: string): UnitOption[] => active.filter((value) => value.sdOrgType === type)
          .map((value) => ({ value: value.id, label: value.name }))
        return { departments: options('CLINICAL_DEPARTMENT'), wards: options('NURSING_UNIT') }
      } catch {
        return null
      }
    },
    staleTime: 5 * 60_000,
  })
  return useMemo(() => {
    const fromBeds = (id: (bed: InpatientBed) => string | undefined, name: (bed: InpatientBed) => string | undefined) => {
      const seen = new Map<string, string>()
      beds.forEach((bed) => { const key = id(bed); if (key && !seen.has(key)) seen.set(key, name(bed) || key) })
      return [...seen].map(([value, label]) => ({ value, label }))
    }
    return {
      loading: directory.isPending,
      departments: directory.data?.departments.length ? directory.data.departments
        : fromBeds((bed) => bed.departmentId, (bed) => bed.departmentName),
      wards: directory.data?.wards.length ? directory.data.wards
        : fromBeds((bed) => bed.wardId, (bed) => bed.wardName),
    }
  }, [beds, directory.data, directory.isPending])
}

/** 病区内可分配的空床;性别限制与患者性别不符的床位不列出。 */
function assignableBeds(beds: InpatientBed[], wardId: string, gender?: string, excludeBedId?: string) {
  return beds.filter((bed) => bed.wardId === wardId && bed.displayStatus === 'AVAILABLE' && bed.id !== excludeBedId
    && (bed.genderRestriction === 'ANY' || !gender || bed.genderRestriction === gender))
}

const bedOptionLabel = (bed: InpatientBed) => [bed.roomName, bed.bedNo].filter(Boolean).join(' · ')

function AdmissionPatientBar({ api, resident, onSelect, onClear, trailing }: {
  api: RhnApi
  resident: Resident | null
  onSelect: (value: Resident) => void
  onClear: () => void
  trailing: ReactNode
}) {
  return <section className="inpatient-admission-patient" aria-label="患者确认">
    {resident ? <div className="inpatient-admission-patient__identity">
      <span className={`resident-avatar ${resident.gender.toLowerCase()}`} aria-hidden="true">{resident.fullName.slice(-1)}</span>
      <strong>{resident.fullName}</strong>
      <DescriptionList columns={4} variant="plain" items={[
        { label: '性别 · 年龄', value: `${resident.genderText || genderLabel(resident.gender)} · ${age(resident.birthDate)} 岁` },
        { label: '健康档案号', value: resident.healthRecordNo },
        { label: '身份证', value: resident.maskedNationalId || '未登记' },
        { label: '联系电话', value: resident.phone || '未登记' },
      ]} />
      <Button size="sm" variant="secondary" onClick={onClear}>重新选择</Button>
    </div> : <PatientIdentitySearch className="inpatient-admission-patient__search" queryKey="inpatient-admission"
      search={api.residents.search} selected={resident} autoFocus compact showInitialEmpty={false}
      showSelectedSummary={false} hideResultsWhenSelected onSelect={onSelect}
      emptyCopy="输入姓名、证件号或档案号检索居民。"
      getOptionDisabledReason={(value) => value.deceased ? '已死亡，不能办理入院'
        : value.status !== 'ACTIVE' ? '居民档案状态不可用' : undefined} />}
    <div className="inpatient-admission-patient__trailing">{trailing}</div>
  </section>
}

function AdmissionForm({ api, beds, organizationId, pageProps, onOpenQuery, onSuccess }: {
  api: RhnApi
  beds: InpatientBed[]
  organizationId: string
  pageProps: { title: string; eyebrow: string }
  onOpenQuery: () => void
  onSuccess: (value: AdmissionCompletion) => void | Promise<void>
}) {
  const units = useAdmissionUnits(api, organizationId, beds)
  const [resident, setResident] = useState<Resident | null>(null)
  const [departmentId, setDepartmentId] = useState('')
  const [wardId, setWardId] = useState('')
  const [bedId, setBedId] = useState('')
  const [admittedAt, setAdmittedAt] = useState(localDateTimeValue)
  const [admissionType, setAdmissionType] = useState<'GENERAL' | 'EMERGENCY' | 'TRANSFER' | ''>('')
  const [source, setSource] = useState<'OUTPATIENT' | 'EMERGENCY' | 'REFERRAL' | 'DIRECT' | ''>('')
  const [method, setMethod] = useState<'WALKING' | 'WHEELCHAIR' | 'STRETCHER' | 'AMBULANCE' | ''>('')
  const [condition, setCondition] = useState<'GENERAL' | 'URGENT' | 'CRITICAL' | ''>('')
  const [level, setLevel] = useState<'SPECIAL' | 'LEVEL_I' | 'LEVEL_II' | 'LEVEL_III' | ''>('')
  const [diet, setDiet] = useState('')
  const [payment, setPayment] = useState<'SELF_PAY' | 'BASIC_MEDICAL_INSURANCE' | 'COMMERCIAL_INSURANCE' | 'OTHER' | ''>('')
  const [reason, setReason] = useState('')
  const [referralOrganization, setReferralOrganization] = useState('')
  const [contactName, setContactName] = useState('')
  const [contactRelationshipCode, setContactRelationshipCode] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [note, setNote] = useState('')
  const [depositAmount, setDepositAmount] = useState('')
  const [chosenDepositMethod, setDepositPaymentMethod] = useState('')
  const depositMethods = useCashierPaymentMethods(api)
  const quickDepositPaymentOptions = depositMethods.options.map((item) => ({ value: item.code, label: item.name }))
  const depositPaymentMethod = chosenDepositMethod || quickDepositPaymentOptions[0]?.value || ''
  const parsedDepositAmount = Number(depositAmount)
  const depositRequested = depositAmount.trim().length > 0
  const validDepositAmount = Number.isFinite(parsedDepositAmount) && parsedDepositAmount > 0
  const wardBeds = useMemo(() => assignableBeds(beds, wardId, resident?.gender), [beds, resident?.gender, wardId])
  const totalAvailable = beds.filter((value) => value.displayStatus === 'AVAILABLE').length
  const bedOptions = [{ value: NO_BED, label: '暂不分床' },
    ...wardBeds.map((bed) => ({ value: bed.id, label: bedOptionLabel(bed) }))]
  const selectedBed = wardBeds.find((value) => value.id === bedId)
  const admit = useMutation({
    mutationFn: async () => {
      if (!admissionType || !source || !method || !condition || !level || !payment) {
        throw new Error('请明确选择入院信息、护理级别和付费方式')
      }
      const episode = await api.inpatient.admit({
        residentId: resident!.id, admissionDepartmentId: departmentId, wardId, bedId: bedId || undefined,
        admittedAt: new Date(admittedAt).toISOString(), admissionTypeCode: admissionType,
        admissionSourceCode: source, admissionReason: reason.trim() || undefined, nursingLevelCode: level,
        dietCode: diet || undefined, admissionMethodCode: method, conditionCode: condition, paymentMethodCode: payment,
        referralOrganizationName: referralOrganization.trim() || undefined,
        emergencyContactName: contactName.trim() || undefined,
        emergencyContactRelationship: contactRelationshipCode || undefined,
        emergencyContactPhone: contactPhone.trim() || undefined,
        admissionNote: note.trim() || undefined, commandCode: `ADMIT-${crypto.randomUUID()}`,
      })
      if (!depositRequested) return { episode }
      try {
        await api.inpatient.registerDeposit(episode.id, {
          paymentNo: `IPD-${episode.id}-${Date.now()}`, amount: parsedDepositAmount,
          currencyCode: 'CNY', paymentMethodCode: depositPaymentMethod,
          description: `${episode.residentName}入院快捷预交金`,
        })
        return { episode, depositAmount: parsedDepositAmount }
      } catch (error) {
        return { episode, depositAmount: parsedDepositAmount, depositError: errorMessage(error) }
      }
    },
    onSuccess,
  })
  const contactIncomplete = Boolean(contactName || contactRelationshipCode || contactPhone) &&
    !(contactName.trim() && contactRelationshipCode && contactPhone.trim())
  const canSubmit = Boolean(resident && departmentId && wardId && admittedAt && admissionType && source && method && condition
    && level && payment && !contactIncomplete && (!depositRequested || (validDepositAmount && Boolean(depositPaymentMethod))))
  const placement = selectedBed ? `占用 ${[selectedBed.roomName, selectedBed.bedNo].filter(Boolean).join(' ')}` : '暂不分床，待后续分配'
  const select = (label: string, value: string, options: UnitOption[], onChange: (value: string) => void, extra: object = {}) =>
    <Select aria-label={label} placeholder="请选择" value={value} options={options} searchable={false} clearable={false}
      onChange={onChange} {...extra} />

  return <FormPage {...pageProps}
    onSubmit={(event) => { event.preventDefault(); if (canSubmit) admit.mutate() }}
    feedback={<>
      {admit.error && <Alert>{errorMessage(admit.error)}</Alert>}
      <AdmissionPatientBar api={api} resident={resident} onSelect={setResident} onClear={() => { setResident(null); setBedId('') }}
        trailing={<>
          <StatusBadge tone={totalAvailable > 0 ? 'success' : 'warning'}>
            {totalAvailable > 0 ? `全院空床 ${totalAvailable}` : '暂无空床'}</StatusBadge>
          <Button variant="secondary" onClick={onOpenQuery}>查询登记记录</Button>
        </>} />
    </>}
    footer={<>
      <span className="inpatient-admission-summary">
        {depositRequested && validDepositAmount
          ? `登记后将生成住院号，${placement}，并收取预交金 ${money(parsedDepositAmount)}。`
          : `登记后将生成住院号，${placement}。`}</span>
      <Button type="submit" busy={admit.isPending} disabled={!canSubmit}>确认入院登记</Button>
    </>}>
    <Panel>
      <PanelHead title="入院信息" />
      <div className="inpatient-admission-fields">
        <FormField label="入院时间" required><input type="datetime-local" value={admittedAt} max={localDateTimeValue()}
          onChange={(event) => setAdmittedAt(event.target.value)} /></FormField>
        <FormField label="入院类型" required>{select('入院类型', admissionType, admissionTypeOptions,
          (value) => setAdmissionType(value as typeof admissionType))}</FormField>
        <FormField label="入院来源" required>{select('入院来源', source, admissionSourceOptions,
          (value) => setSource(value as typeof source))}</FormField>
        <FormField label="入院方式" required>{select('入院方式', method, admissionMethodOptions,
          (value) => setMethod(value as typeof method))}</FormField>
        <FormField label="入院病情" required>{select('入院病情', condition, admissionConditionOptions,
          (value) => setCondition(value as typeof condition))}</FormField>
        <FormField label="转诊机构" hint={source === 'REFERRAL' ? '转诊入院时建议填写' : '非转诊入院可不填'}><input
          value={referralOrganization} onChange={(event) => setReferralOrganization(event.target.value)}
          disabled={source !== 'REFERRAL'} /></FormField>
        <FormField label="入院原因 / 主要症状" className="is-wide"><textarea rows={1} value={reason}
          maxLength={1000} placeholder="简要记录主要症状、持续时间或住院目的" onChange={(event) => setReason(event.target.value)} /></FormField>
      </div>
    </Panel>

    <Panel>
      <PanelHead title="科室与病区" />
      <div className="inpatient-admission-fields">
        <FormField label="入院科室" required>{select('入院科室', departmentId, units.departments, setDepartmentId,
          { searchable: true, loading: units.loading, emptyText: '暂无可选科室' })}</FormField>
        <FormField label="入院病区" required>{select('入院病区', wardId, units.wards,
          (value) => { setWardId(value); setBedId('') },
          { searchable: true, loading: units.loading, emptyText: '暂无可选病区' })}</FormField>
        <FormField label="床位（选填）" hint="仅列出所选病区的可用床位，可暂不分床，登记后在病区分配。">
          <Select aria-label="床位" value={bedId || NO_BED} options={bedOptions} disabled={!wardId}
            placeholder={wardId ? '暂不分床' : '请先选择病区'} clearable={false} searchable={false}
            onChange={(value) => setBedId(value === NO_BED ? '' : value)} /></FormField>
        {wardId && wardBeds.length === 0 && <div className="inpatient-admission-note">
          <Alert tone="info" placement="inline">所选病区暂无可用床位，可先登记并暂不分床。</Alert></div>}
      </div>
    </Panel>

    <Panel>
      <PanelHead title="护理与费用" />
      <div className="inpatient-admission-fields">
        <FormField label="护理级别" required>{select('护理级别', level, nursingLevelOptions,
          (value) => setLevel(value as typeof level))}</FormField>
        <FormField label="饮食类别">{select('饮食类别', diet, dietOptions, setDiet)}</FormField>
        <FormField label="付费方式" required>{select('付费方式', payment, inpatientPaymentOptions,
          (value) => setPayment(value as typeof payment))}</FormField>
        <FormField label="快捷预交金（选填）" hint="登记成功后直接收取"
          error={depositRequested && !validDepositAmount ? '请输入大于 0 的金额' : undefined}>
          <input inputMode="decimal" value={depositAmount} placeholder="0.00"
            onChange={(event) => setDepositAmount(event.target.value)} /></FormField>
        <FormField label="预交金支付方式"><Select aria-label="预交金支付方式" value={depositPaymentMethod}
          options={quickDepositPaymentOptions} searchable={false} clearable={false} disabled={!depositRequested}
          onChange={setDepositPaymentMethod} /></FormField>
        {payment === 'BASIC_MEDICAL_INSURANCE' && <div className="inpatient-admission-note">
          <Alert tone="info" placement="inline">登记成功后将自动办理医保住院登记，失败不影响临床入院，可在结果页重试。</Alert></div>}
      </div>
    </Panel>

    <Panel>
      <PanelHead title="联系人与备注" />
      <div className="inpatient-admission-fields">
        <FormField label="联系人姓名" error={contactIncomplete && !contactName.trim() ? '请填写联系人姓名' : undefined}>
          <input value={contactName} maxLength={100} onChange={(event) => setContactName(event.target.value)} /></FormField>
        <FormField label="与患者关系" error={contactIncomplete && !contactRelationshipCode ? '请选择与患者关系' : undefined}>
          <DictionarySelect api={api.dictionaries} dictionaryCode="PI_RELATED_PERSON_RELATIONSHIP"
            value={contactRelationshipCode} placeholder="请选择" clearable onChange={setContactRelationshipCode} /></FormField>
        <FormField label="联系电话" error={contactIncomplete && !contactPhone.trim() ? '请填写联系电话' : undefined}>
          <input value={contactPhone} maxLength={32} inputMode="tel" onChange={(event) => setContactPhone(event.target.value)} /></FormField>
        <FormField label="登记备注" className="is-wide"><textarea rows={1} value={note} maxLength={1000}
          placeholder="可记录陪护、沟通或其他行政注意事项" onChange={(event) => setNote(event.target.value)} /></FormField>
      </div>
    </Panel>
  </FormPage>
}

export function AssignBedDialog({ api, episode, beds, onClose, onSuccess }: {
  api: RhnApi
  episode: InpatientEpisode
  beds: InpatientBed[]
  onClose: () => void
  onSuccess: (value: InpatientEpisode) => void | Promise<void>
}) {
  const targets = assignableBeds(beds, episode.wardId ?? '', episode.gender)
  const [bedId, setBedId] = useState('')
  const assign = useMutation({ mutationFn: () => api.inpatient.assignBed(episode.id, {
    expectedRevision: episode.revision, targetBedId: bedId, commandCode: `ASSIGN-BED-${crypto.randomUUID()}`,
  }), onSuccess })
  return <Dialog title="分配床位" eyebrow={`${episode.residentName} · ${episode.wardName ?? '未登记病区'}`} onClose={onClose}
    footer={<><Button variant="secondary" onClick={onClose}>取消</Button><Button busy={assign.isPending}
      disabled={!bedId} onClick={() => assign.mutate()}>确认分配</Button></>}>
    {assign.error && <Alert>{errorMessage(assign.error)}</Alert>}
    {targets.length === 0 && <Alert tone="warning" placement="inline">入院病区暂无可用床位，请待床位释放后再分配。</Alert>}
    <FormField label="目标床位" required><Select aria-label="目标床位" value={bedId} placeholder="请选择可用床位"
      options={targets.map((bed) => ({ value: bed.id, label: bedOptionLabel(bed) }))} emptyText="暂无可用床位"
      clearable={false} searchable={false} disabled={targets.length === 0} onChange={setBedId} /></FormField>
  </Dialog>
}

export function TransferDialog({ api, episode, beds, onClose, onSuccess }: {
  api: RhnApi
  episode: InpatientEpisode
  beds: InpatientBed[]
  onClose: () => void
  onSuccess: (value: InpatientEpisode) => void | Promise<void>
}) {
  const targets = beds.filter((value) => value.displayStatus === 'AVAILABLE' && value.id !== episode.bedId)
  const [bedId, setBedId] = useState(targets[0]?.id ?? '')
  const [reason, setReason] = useState('病情及护理需要')
  const transfer = useMutation({ mutationFn: () => api.inpatient.transfer(episode.id, {
    expectedRevision: episode.revision, targetBedId: bedId, reason, commandCode: `TRANSFER-${crypto.randomUUID()}`,
  }), onSuccess })
  return <Dialog title="转床" eyebrow={`${episode.residentName} · ${episode.bedNo}`} onClose={onClose}
    footer={<><Button variant="secondary" onClick={onClose}>取消</Button><Button busy={transfer.isPending}
      disabled={!bedId || !reason.trim()} onClick={() => transfer.mutate()}>确认转床</Button></>}>
    {transfer.error && <Alert>{errorMessage(transfer.error)}</Alert>}
    <div className="inpatient-form-grid"><FormField label="目标床位" required><select value={bedId}
      onChange={(event) => setBedId(event.target.value)}>{targets.map((bed) => <option key={bed.id} value={bed.id}>
        {bed.wardName} · {bed.roomName} · {bed.bedNo}</option>)}</select></FormField>
      <FormField label="转床原因" required><input value={reason} onChange={(event) => setReason(event.target.value)} /></FormField></div>
  </Dialog>
}

export function DischargeDialog({ api, episode, onClose, onSuccess }: {
  api: RhnApi
  episode: InpatientEpisode
  onClose: () => void
  onSuccess: (value: InpatientEpisode) => void | Promise<void>
}) {
  const [disposition, setDisposition] = useState<'HOME' | 'TRANSFER' | 'DEATH' | 'OTHER' | ''>('')
  const [note, setNote] = useState('')
  const [diagnosisQuery, setDiagnosisQuery] = useState('')
  const [diagnosisSearch, setDiagnosisSearch] = useState('')
  const [diagnoses, setDiagnoses] = useState<InpatientDischargeDiagnosis[]>([])
  const [diagnosesInitialized, setDiagnosesInitialized] = useState(false)
  const readiness = useQuery({
    queryKey: ['inpatient-discharge-readiness', episode.id],
    queryFn: () => api.inpatient.dischargeReadiness(episode.id),
  })
  const diseaseResults = useQuery({
    queryKey: ['inpatient-discharge-disease-search', diagnosisSearch],
    queryFn: () => api.masterData.diseases(diagnosisSearch, '', 'ACTIVE'),
    enabled: diagnosisSearch.length >= 2,
  })
  useEffect(() => {
    if (!diagnosesInitialized && readiness.data) {
      setDiagnoses(readiness.data.dischargeDiagnoses)
      setDiagnosesInitialized(true)
    }
  }, [diagnosesInitialized, readiness.data])
  const saveDiagnoses = useMutation({
    mutationFn: () => api.inpatient.saveDischargeDiagnoses(episode.id, {
      expectedEpisodeRevision: episode.revision,
      diagnoses: diagnoses.map(({ code, display, diagnosisType, conceptId, diagnosisDomain }) => ({ code, display, diagnosisType, conceptId, diagnosisDomain })),
      commandCode: `DISCHARGE-DIAGNOSIS-${crypto.randomUUID()}`,
    }),
    onSuccess: async (value) => {
      setDiagnoses(value.diagnoses)
      await readiness.refetch()
    },
  })
  const discharge = useMutation({ mutationFn: () => {
    if (!disposition) throw new Error('请选择出院转归')
    return api.inpatient.discharge(episode.id, {
      expectedRevision: episode.revision, dispositionCode: disposition, note: note.trim() || undefined,
      commandCode: `DISCHARGE-${crypto.randomUUID()}`,
    })
  }, onSuccess })
  const primaryDiagnosis = diagnoses.find((value) => value.diagnosisType === 'PRIMARY')
  const ready = readiness.isSuccess && !readiness.isFetching && readiness.data.ready === true
  const addDiagnosis = (disease: DiseaseConcept) => {
    const { code, display } = disease
    if (diagnoses.some((value) => value.code.toUpperCase() === code.toUpperCase())) return
    setDiagnoses((current) => [...current, {
      diagnosisStage: 'DISCHARGE', code, display, conceptId: disease.id, diagnosisDomain: disease.sdDiagnosisDomain,
      diagnosisType: current.some((value) => value.diagnosisType === 'PRIMARY') ? 'SECONDARY' : 'PRIMARY',
    }])
  }
  return <Dialog title="办理出院" eyebrow={`${episode.residentName} · ${episode.episodeNo}`} size="wide"
    closeOnBackdrop={false} onClose={onClose}
    description="先完成医嘱收口、出院记录签署和结构化出院诊断；临床条件满足后释放床位，欠费仅提示、不阻断医疗出院。"
    footer={<><Button variant="secondary" onClick={onClose}>取消</Button><Button busy={discharge.isPending}
      disabled={!ready || !disposition} title={!ready ? '请先处理出院门禁项' : !disposition ? '请选择出院转归' : '确认临床出院'}
      onClick={() => { if (ready && disposition) discharge.mutate() }}>确认出院</Button></>}>
    {(readiness.error || saveDiagnoses.error || discharge.error) && <Alert>
      {errorMessage(readiness.error || saveDiagnoses.error || discharge.error)}</Alert>}
    {readiness.isError && <Button variant="secondary" onClick={() => void readiness.refetch()}>重新核对出院条件</Button>}
    {readiness.isFetching ? <LoadingState label="正在核对出院条件…" /> : readiness.isSuccess && readiness.data && <section
      className={`inpatient-discharge-readiness ${ready ? 'is-ready' : 'is-blocked'}`}>
      <header><div><span>出院门禁</span><strong>{ready ? '临床条件已满足' : `还有 ${readiness.data.blockers.length} 项待处理`}</strong></div>
        <StatusBadge tone={ready ? 'success' : 'warning'}>{ready ? '可以出院' : '暂不可出院'}</StatusBadge></header>
      <div className="inpatient-discharge-checks">
        <span className={readiness.data.openLongTermOrderCount === 0 ? 'is-ready' : ''}>医嘱收口
          <small>{readiness.data.openLongTermOrderCount ? `${readiness.data.openLongTermOrderCount} 条长期医嘱未停止` : '长期医嘱已停止'}</small></span>
        <span className={readiness.data.incompleteTemporaryOrderCount === 0 && readiness.data.pendingTaskCount === 0 ? 'is-ready' : ''}>执行完成
          <small>{readiness.data.incompleteTemporaryOrderCount + readiness.data.pendingTaskCount
            ? `${readiness.data.incompleteTemporaryOrderCount} 条临时医嘱、${readiness.data.pendingTaskCount} 个任务待处理` : '临时医嘱及任务已完成'}</small></span>
        {readiness.data.requiredDocuments.map((document) => <span key={document.documentType}
          className={document.satisfied ? 'is-ready' : ''}>{document.title}
          <small>{document.satisfied ? '已签署' : '请在下方住院病历中完成并签署'}</small></span>)}
        <span className={primaryDiagnosis ? 'is-ready' : ''}>主要出院诊断
          <small>{primaryDiagnosis?.display ?? '请录入一条主要诊断'}</small></span>
      </div>
      {!ready && readiness.data.blockers.length > 0 && <ul>{readiness.data.blockers.map((blocker) =>
        <li key={blocker.code}>{blocker.message}</li>)}</ul>}
    </section>}
    <section className="inpatient-discharge-diagnoses"><header><div><span>结构化出院诊断</span>
      <strong>{diagnoses.length ? `${diagnoses.length} 条` : '尚未录入'}</strong></div>
      <Button size="sm" variant="secondary" busy={saveDiagnoses.isPending}
        disabled={!primaryDiagnosis || diagnoses.length === 0} onClick={() => saveDiagnoses.mutate()}>保存诊断</Button></header>
      <form className="ui-query-filters__group" onSubmit={(event) => { event.preventDefault(); setDiagnosisSearch(diagnosisQuery.trim()) }}>
        <input aria-label="搜索出院诊断" value={diagnosisQuery} onChange={(event) => setDiagnosisQuery(event.target.value)}
          placeholder="输入疾病名称、ICD 编码或拼音码" /><Button type="submit" variant="secondary"
          disabled={diagnosisQuery.trim().length < 2}>查询</Button>
      </form>
      {diseaseResults.data && <div className="inpatient-disease-results">{diseaseResults.data.slice(0, 8).map((disease) =>
        <Button type="button" variant="text" key={disease.id} onClick={() => addDiagnosis(disease)}>
          <strong>{disease.display}</strong><small>{disease.code} · {disease.systemName}</small></Button>)}</div>}
      <div className="inpatient-selected-diagnoses">{diagnoses.map((diagnosis) => <article key={diagnosis.code}>
        <span><StatusBadge tone={diagnosis.diagnosisType === 'PRIMARY' ? 'info' : 'neutral'}>
          {diagnosis.diagnosisType === 'PRIMARY' ? '主要' : '次要'}</StatusBadge><strong>{diagnosis.display}</strong>
          <small>{diagnosis.code} · {diagnosisDomainLabel(diagnosis.diagnosisDomain)}</small></span><div>{diagnosis.diagnosisType !== 'PRIMARY' && <Button size="sm" variant="text"
            onClick={() => setDiagnoses((current) => current.map((value) => ({ ...value,
              diagnosisType: value.code === diagnosis.code ? 'PRIMARY' : value.diagnosisType === 'PRIMARY' ? 'SECONDARY' : value.diagnosisType })))}>
              设为主要</Button>}<Button size="sm" variant="text" onClick={() => setDiagnoses((current) =>
                current.filter((value) => value.code !== diagnosis.code))}>移除</Button></div></article>)}</div>
    </section>
    <div className="inpatient-form-grid"><FormField label="出院转归" required><Select aria-label="出院转归" value={disposition}
      placeholder="请选择出院转归" clearable={false} searchable={false}
      options={[{ value: 'HOME', label: '回家' }, { value: 'TRANSFER', label: '转院' },
        { value: 'DEATH', label: '死亡' }, { value: 'OTHER', label: '其他' }]}
      onChange={(value) => setDisposition(value as typeof disposition)} /></FormField>
      <FormField label="出院说明" className="is-wide"><textarea rows={3} value={note}
        placeholder="病情、用药和随访交代" onChange={(event) => setNote(event.target.value)} /></FormField></div>
  </Dialog>
}

function nursingLevelText(value?: string) {
  return ({ SPECIAL: '特级护理', LEVEL_I: '一级护理', LEVEL_II: '二级护理', LEVEL_III: '三级护理' } as Record<string, string>)[value ?? ''] ?? '未登记'
}

function admissionSourceText(value?: string) {
  return ({ OUTPATIENT: '门诊建议入院', EMERGENCY: '急诊入院', REFERRAL: '转诊入院', DIRECT: '直接入院' } as Record<string, string>)[value ?? ''] ?? '未登记'
}

function admissionTypeText(value?: string) {
  return ({ GENERAL: '一般入院', EMERGENCY: '急诊入院', TRANSFER: '转院入院' } as Record<string, string>)[value ?? ''] ?? '未登记'
}

function admissionMethodText(value?: string) {
  return ({ WALKING: '步行', WHEELCHAIR: '轮椅', STRETCHER: '平车', AMBULANCE: '救护车' } as Record<string, string>)[value ?? ''] ?? '未登记'
}

function conditionText(value?: string) {
  return ({ GENERAL: '一般', URGENT: '急', CRITICAL: '危重' } as Record<string, string>)[value ?? ''] ?? '未登记'
}

function paymentMethodText(value?: string) {
  return ({ SELF_PAY: '自费', BASIC_MEDICAL_INSURANCE: '基本医疗保险', COMMERCIAL_INSURANCE: '商业保险', OTHER: '其他' } as Record<string, string>)[value ?? ''] ?? '未登记'
}

function dietText(value?: string) {
  return ({ NORMAL: '普通饮食', SOFT: '软食', LIQUID: '流质', FASTING: '禁食' } as Record<string, string>)[value ?? ''] ?? value ?? '未登记'
}

export default InpatientWorkspace
