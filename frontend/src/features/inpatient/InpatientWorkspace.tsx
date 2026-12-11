import { InpatientOrderSheetPanel } from './InpatientOrderSheetPanel'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import { age, formatTime, genderLabel } from '../../shared/format'
import type { InpatientAppointment, InpatientBed, InpatientDischargeDiagnosis, InpatientEpisode } from '../../shared/api/inpatientApi'
import { diagnosisDomainLabel, dictionaryText } from '../../shared/presentation'
import type { DiseaseConcept } from '../../shared/api/masterDataApi'
import type { Resident } from '../../shared/model'
import { useCashierPaymentMethods } from '../../shared/billing/useCashierPaymentMethods'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { Alert, Button, DateTimePicker, DescriptionList, Dialog, DictionarySelect, EmptyState, FormField, ListItemButton, LoadingState, PageHeader,
  Panel, PanelHead, PatientIdentitySearch, SearchField, SegmentedControl, SelectableList, Select, StatusBadge } from '../../shared/ui'
import { FormPage } from '../../shared/ui/templates/PageTemplates'
import { useLoadedSystemEnumName, useSystemEnum } from '../../shared/ui/useSystemEnum'
import '../../styles/features/inpatient.css'
import { formatAmount } from '../../shared/utils/precision'
import { businessNowWallTime, businessWallTimeToIso } from '../../shared/businessTime'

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
        <Button type="button" onClick={openQuery}>查询登记记录</Button>
      </>}>
      <AdmissionResult api={api} value={completed} onChange={setCompleted} />
    </FormPage>
  }
  if (bootstrap.isPending || bootstrap.isError) {
    return <FormPage {...pageProps} onSubmit={(event) => event.preventDefault()}
      feedback={bootstrap.error ? <Alert>{errorMessage(bootstrap.error)}</Alert> : undefined} footer={queryButton}>
      {bootstrap.isPending ? <LoadingState label="正在加载病区与床位…" /> :
        <Alert tone="warning" placement="inline">床位信息加载失败，请重试。
          <Button variant="secondary" onClick={() => void bootstrap.refetch()}>重试床位查询</Button></Alert>}
    </FormPage>
  }
  return <AdmissionForm key={clinicalContext.organization.id} api={api} beds={beds}
    organizationId={clinicalContext.organization.id} pageProps={pageProps} onOpenQuery={openQuery}
    onSuccess={async (value) => {
      setCompleted(value)
      await queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] })
      await queryClient.invalidateQueries({ queryKey: ['inpatient-appointments'] })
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
        ? `医保住院登记失败：${registration.message || '医保未返回失败原因'}。入院已完成，可重试医保登记。`
        : '医保住院登记尚未完成，可重试医保登记。'}
      <Button variant="secondary" busy={retry.isPending} onClick={() => retry.mutate()}>重试医保登记</Button></Alert>}
    {retry.error && <Alert>{errorMessage(retry.error)}</Alert>}
  </Panel>
}

async function loadInpatientBootstrap(api: RhnApi, status: 'ACTIVE' | 'ALL', keyword?: string) {
  const value = await api.inpatient.bootstrap(status, keyword)
  if (!value || !Array.isArray(value.beds) || !Array.isArray(value.episodes)) {
    throw new Error('入院登记数据加载不完整，请重试')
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
  const [orderSheetId, setOrderSheetId] = useState<string | null>(null)
  const [assignOpen, setAssignOpen] = useState(false)
  const queryClient = useQueryClient()
  // 登记详情（EpisodeDetail）的入院病情名称共用这份系统枚举缓存。
  useSystemEnum(api.dictionaries, 'VIS_INPATIENT_CONDITION')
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
      description="查询入院登记，核对住院号、床位和登记信息。" />
    {bootstrap.error && <Alert>{errorMessage(bootstrap.error)}</Alert>}
    <div className="inpatient-toolbar ui-query-filters"><form className="ui-query-filters__group" onSubmit={(event) => {
      event.preventDefault(); setSubmittedKeyword(keyword.trim())
    }}><SearchField value={keyword} onChange={setKeyword} label="搜索入院登记"
      placeholder="姓名 / 健康档案号 / 住院号 / 床号" />
      <div className="ui-query-filters__actions"><Button type="button" variant="secondary" onClick={() => {
        const unchanged = !submittedKeyword && !history
        setKeyword(''); setSubmittedKeyword(''); setHistory(false)
        if (unchanged) void bootstrap.refetch()
      }}>重置</Button><Button type="submit" variant="secondary">查询</Button></div></form>
      <SegmentedControl label="住院记录范围" value={history ? 'ALL' : 'ACTIVE'} onChange={(value) => setHistory(value === 'ALL')}
        items={[{ value: 'ACTIVE', label: '当前在院' }, { value: 'ALL', label: '全部登记' }]} /></div>
    {bootstrap.isPending ? <LoadingState label="正在查询入院登记…" /> : bootstrap.isError ? <Alert tone="warning">
      入院登记查询失败，请重试。<Button variant="secondary" onClick={() => void bootstrap.refetch()}>重试登记查询</Button>
    </Alert> : <div className="inpatient-layout inpatient-query-layout">
      <Panel className="inpatient-patient-panel inpatient-query-list"><PanelHead title="登记记录" meta={`${episodes.length} 条`} />
        {episodes.length === 0 ? <EmptyState icon="residents" title="没有匹配的登记记录" copy="请调整查询条件后重试。" /> :
          <SelectableList label="登记记录" className="inpatient-patient-list">{episodes.map((value) => <PatientRow key={value.id}
            value={value} active={value.id === selected?.id} onClick={() => setSelectedId(value.id)} />)}</SelectableList>}</Panel>
      <Panel className="inpatient-detail-panel">{selected ? <EpisodeDetail value={selected}
        onAssignBed={() => setAssignOpen(true)}
        onViewOrderSheet={selected.status === 'DISCHARGED' ? () => setOrderSheetId(selected.id) : undefined} /> :
        <EmptyState icon="residents" title="请选择登记记录" copy="选择后查看完整入院登记信息。" />}</Panel>
    </div>}
    {selected && orderSheetId === selected.id && <Dialog title="出院医嘱单" size="xwide" onClose={() => setOrderSheetId(null)}>
      <InpatientOrderSheetPanel key={selected.id} api={api} episode={selected} scope={clinicalContext.department.id} />
    </Dialog>}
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
  const rooms = useMemo(() => Object.entries(sortBeds(beds).reduce<Record<string, InpatientBed[]>>((grouped, bed) => {
    const key = `${bed.wardName ?? '病区'} · ${bed.roomName ?? '未分房间'}`
    ;(grouped[key] ??= []).push(bed)
    return grouped
  }, {})), [beds])
  return <Panel className="inpatient-bed-board">
    <PanelHead title="病区床位板" meta="点击占用床位可定位患者" />
    <div className="inpatient-bed-board__body">
      {rooms.map(([room, values]) => <section className="inpatient-room" key={room}><h3>{room}</h3>
        <div className="inpatient-bed-grid">{values.map((bed) => <article key={bed.id}
          className={`inpatient-bed inpatient-bed--${bed.displayStatus.toLowerCase()} ${selectedId && bed.episodeId === selectedId ? 'is-active' : ''}`}>
          <button type="button" className="inpatient-bed__main" disabled={!bed.episodeId}
            onClick={() => bed.episodeId && onSelectEpisode(bed.episodeId)}>
            {/* 可访问名称取自隐藏的完整描述，可见内容对读屏隐藏，避免重复播报 */}
            <em className="visually-hidden">{bedAriaLabel(bed)}</em>
            <span aria-hidden="true"><strong>{bed.bedNo}</strong><StatusBadge tone={bedTone[bed.displayStatus]}>{bed.displayStatusText || bed.displayStatus}</StatusBadge></span>
            <b aria-hidden="true">{bed.residentName ?? (bed.bedType === 'EXTRA' ? '加床' : '待分配')}</b>
            <small aria-hidden="true">{bed.chargeCatalogItemName
              ? (bed.chargeUnitPrice === undefined ? bed.chargeCatalogItemName : `${bed.chargeCatalogItemName} ${money(bed.chargeUnitPrice)}/日`)
              : bed.code}</small>
          </button>
          {bed.displayStatus === 'CLEANING' && onRelease && <Button size="sm" variant="text" onClick={() => onRelease(bed)}>清洁完成</Button>}
          {['AVAILABLE', 'BLOCKED'].includes(bed.displayStatus) && onBlock && <Button size="sm" variant="text" onClick={() => onBlock(bed)}>
            {bed.displayStatus === 'BLOCKED' ? '恢复' : '封床'}</Button>}
        </article>)}</div></section>)}
    </div>
  </Panel>
}

/** 床位卡片的可访问名称：床号 + 患者/状态 + 点击后的动作。 */
function bedAriaLabel(bed: InpatientBed) {
  const bedName = /床$/.test(bed.bedNo) ? bed.bedNo : `${bed.bedNo}床`
  const state = bed.displayStatusText || bed.displayStatus
  if (bed.episodeId) return `${bedName} ${bed.residentName ?? ''} ${state}，进入患者工作区`.replace(/\s+/g, ' ')
  return `${bedName} ${state}，无患者`
}

export function PatientRow({ value, active, onClick }: { value: InpatientEpisode; active: boolean; onClick: () => void }) {
  const admitted = value.status === 'ADMITTED'
  return <ListItemButton selected={active} onSelect={onClick}
    title={`${value.bedNo ?? (admitted ? '未分床' : '已离院')} ${value.residentName}`}
    badge={<StatusBadge tone={admitted ? 'info' : 'neutral'}>{admitted ? '在院' : '已出院'}</StatusBadge>}
    meta={`${value.genderText ?? '未知'} · ${value.birthDate ? `${age(value.birthDate)}岁` : '年龄未知'} · ${value.healthRecordNo}`}
    aside={<span>{value.episodeNo} · {formatTime(value.admittedAt)}</span>} />
}

export function EpisodeDetail({ value, onTransfer, onAssignBed, onDischarge, onViewOrderSheet }: {
  value: InpatientEpisode
  onTransfer?: () => void
  /** 在院且未分床时显示“分配床位”。 */
  onAssignBed?: () => void
  onDischarge?: () => void
  onViewOrderSheet?: () => void
}) {
  const unassigned = value.status === 'ADMITTED' && !value.bedId
  const conditionName = useLoadedSystemEnumName('VIS_INPATIENT_CONDITION')
  const registration = value.insuranceRegistration
  const departmentName = value.admissionDepartmentName ?? value.departmentName
  return <div className="inpatient-episode-detail">
    <header><div><span>{departmentName} · {value.bedNo ?? (value.status === 'ADMITTED' ? '未分床' : '已离院')}</span><h2>{value.residentName}</h2>
      <p>{value.genderText ?? '未知'} · {value.birthDate ? `${age(value.birthDate)}岁` : '年龄未知'} · 健康档案 {value.healthRecordNo}</p></div>
      {onViewOrderSheet && <Button size="sm" variant="secondary" onClick={onViewOrderSheet}>查看医嘱单</Button>}
      <StatusBadge tone={value.status === 'ADMITTED' ? 'info' : 'neutral'}>{dictionaryText(value.statusText, value.status)}</StatusBadge></header>
    <DescriptionList items={[
      { label: '住院号', value: value.episodeNo },
      { label: '入院时间', value: formatTime(value.admittedAt) },
      { label: '入院科室', value: departmentName },
      { label: '病区 / 病房 / 床位', value: [value.wardName, value.roomName, unassigned ? '未分床' : value.bedNo].filter(Boolean).join(' · ') },
      { label: '护理级别', value: dictionaryText(value.nursingLevelCodeText, value.nursingLevelCode) },
      { label: '入院来源', value: dictionaryText(value.admissionSourceCodeText, value.admissionSourceCode) },
      { label: '入院类型', value: dictionaryText(value.admissionTypeCodeText, value.admissionTypeCode) },
      { label: '入院方式', value: dictionaryText(value.admissionMethodCodeText, value.admissionMethodCode) },
      { label: '入院病情', value: dictionaryText(conditionName(value.conditionCode), value.conditionCode) },
      { label: '付费方式', value: dictionaryText(value.paymentMethodCodeText, value.paymentMethodCode) },
      ...(registration && registration.status !== 'NOT_REQUIRED' ? [{ label: '医保登记', value: registration.status === 'REGISTERED'
        ? `已登记 · ${registration.insuranceVisitNo || '—'}` : `登记失败${registration.message ? `：${registration.message}` : ''}` }] : []),
      { label: '饮食', value: dictionaryText(value.dietCodeText, value.dietCode) },
      { label: '转诊机构', value: value.referralOrganizationName },
    ]} />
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
  return businessNowWallTime()
}

function money(value: number) {
  return formatAmount(value, 'CNY', {
     minimumFractionDigits: 2 })
}

const NO_BED = '__NO_BED__'

interface UnitOption { value: string; label: string }

/** 入院科室(临床科室)与入院病区(实际ServiceLocation病区)双向关联过滤；仅兼容无新接口的轻量测试桩。 */
function useAdmissionUnits(api: RhnApi, organizationId: string, beds: InpatientBed[]) {
  const optionsQuery = useQuery({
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
    }
  }, [beds, optionsQuery.data, optionsQuery.isPending])
}

const naturalCompare = (left = '', right = '') => left.localeCompare(right, 'zh-CN', { numeric: true })

/** 按病区、病房、床号的自然序排列(“2床”在“10床”之前)。 */
function sortBeds(beds: InpatientBed[]) {
  return [...beds].sort((left, right) => naturalCompare(left.wardName, right.wardName)
    || naturalCompare(left.roomName, right.roomName) || naturalCompare(left.bedNo, right.bedNo))
}

/** 病区内可分配的空床;床位及所属病房的性别限制须同时满足患者性别。 */
function assignableBeds(beds: InpatientBed[], wardId: string, gender?: string, excludeBedId?: string) {
  return sortBeds(beds.filter((bed) => bed.wardId === wardId && bed.displayStatus === 'AVAILABLE' && bed.id !== excludeBedId
    && (bed.genderRestriction === 'ANY' || !gender || bed.genderRestriction === gender)
    && (!bed.roomGenderRestriction || bed.roomGenderRestriction === 'ANY' || !gender || bed.roomGenderRestriction === gender)))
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
  // 入院登记的封闭码值由后端系统枚举发布，选项与名称不在前端另存一份。
  const admissionTypes = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_ADMISSION_TYPE')
  const admissionSources = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_ADMISSION_SOURCE')
  const admissionMethods = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_ADMISSION_METHOD')
  const admissionConditions = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_CONDITION')
  const nursingLevels = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_NURSING_LEVEL')
  const diets = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_DIET')
  const paymentMethods = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_PAYMENT_METHOD')
  const [resident, setResident] = useState<Resident | null>(null)
  const [importedAppointment, setImportedAppointment] = useState<InpatientAppointment | null>(null)
  const [appointmentDialogOpen, setAppointmentDialogOpen] = useState(false)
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
  const visibleDepartmentOptions = useMemo<UnitOption[]>(() => {
    const selectedWard = wardId ? units.wards.find((item) => item.id === wardId) : undefined
    const filtered = selectedWard
      ? units.clinicalDepartments.filter((dept) => selectedWard.clinicalDepartmentIds.includes(dept.id))
      : units.clinicalDepartments
    return filtered.map((dept) => ({ value: dept.id, label: dept.name }))
  }, [units.clinicalDepartments, units.wards, wardId])
  const visibleWardOptions = useMemo<UnitOption[]>(() => {
    const selectedDept = departmentId ? units.clinicalDepartments.find((item) => item.id === departmentId) : undefined
    const filtered = selectedDept
      ? units.wards.filter((ward) => selectedDept.wardIds.includes(ward.id))
      : units.wards
    return filtered.map((ward) => ({ value: ward.id, label: ward.name }))
  }, [departmentId, units.clinicalDepartments, units.wards])
  useEffect(() => {
    if (bedId && !wardBeds.some((item) => item.id === bedId)) {
      setBedId('')
    }
  }, [bedId, wardBeds])
  const handleDepartmentChange = (nextDeptId: string) => {
    setDepartmentId(nextDeptId)
    if (nextDeptId && wardId) {
      const dept = units.clinicalDepartments.find((item) => item.id === nextDeptId)
      if (dept && !dept.wardIds.includes(wardId)) {
        setWardId('')
        setBedId('')
      }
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
  const admit = useMutation({
    mutationFn: async () => {
      if (!admissionType || !source || !method || !condition || !level || !payment) {
        throw new Error('请明确选择入院信息、护理级别和付费方式')
      }
      const episode = await api.inpatient.admit({
        residentId: resident!.id, admissionDepartmentId: departmentId, wardId, bedId: bedId || undefined,
        admittedAt: businessWallTimeToIso(admittedAt), admissionTypeCode: admissionType,
        admissionSourceCode: source, admissionReason: reason.trim() || undefined, nursingLevelCode: level,
        dietCode: diet || undefined, admissionMethodCode: method, conditionCode: condition, paymentMethodCode: payment,
        referralOrganizationName: referralOrganization.trim() || undefined,
        emergencyContactName: contactName.trim() || undefined,
        emergencyContactRelationship: contactRelationshipCode || undefined,
        emergencyContactPhone: contactPhone.trim() || undefined,
        admissionNote: note.trim() || undefined, commandCode: `ADMIT-${crypto.randomUUID()}`,
        appointmentId: importedAppointment?.id,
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

  const applyAppointment = (appointment: InpatientAppointment) => {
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
    setWardId(appointment.wardId ?? '')
    setBedId('')
    setSource('OUTPATIENT')
    const diagnosisText = appointment.diagnoses?.length
      ? appointment.diagnoses.map((item) => item.display).join('、')
      : (appointment.diagnosisDisplay ?? '')
    const combinedReason = [
      diagnosisText ? `门诊诊断：${diagnosisText}` : '',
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

  return <FormPage {...pageProps}
    onSubmit={(event) => { event.preventDefault(); if (canSubmit) admit.mutate() }}
    feedback={<>
      {admit.error && <Alert>{errorMessage(admit.error)}</Alert>}
      {importedAppointment && <Alert tone="info" placement="inline">
        已调入住院预约 <strong>{importedAppointment.appointmentNo}</strong>
        {importedAppointment.orderingDepartmentName || importedAppointment.orderingPractitionerName
          ? `（${[importedAppointment.orderingDepartmentName, importedAppointment.orderingPractitionerName].filter(Boolean).join(' · ')}，预计 ${importedAppointment.expectedAdmissionDate}）`
          : `（预计 ${importedAppointment.expectedAdmissionDate}）`}
        ，办理入院成功后将自动转为“已入院”。
        <Button type="button" size="sm" variant="text" onClick={() => setImportedAppointment(null)}>取消关联预约</Button>
      </Alert>}
      <AdmissionPatientBar api={api} resident={resident}
        onSelect={(selected) => {
          setResident(selected)
          if (importedAppointment && selected.id !== importedAppointment.residentId) setImportedAppointment(null)
        }}
        onClear={() => { setResident(null); setBedId(''); setImportedAppointment(null) }}
        trailing={<>
          <StatusBadge tone={totalAvailable > 0 ? 'success' : 'warning'}>
            {totalAvailable > 0 ? `全院空床 ${totalAvailable}` : '暂无空床'}</StatusBadge>
          <Button type="button" variant="secondary" onClick={() => setAppointmentDialogOpen(true)}>预约调入</Button>
          <Button type="button" variant="secondary" onClick={onOpenQuery}>查询登记记录</Button>
        </>} />
      {appointmentDialogOpen && <AppointmentImportDialog api={api} importedId={importedAppointment?.id}
        onClose={() => setAppointmentDialogOpen(false)}
        onImport={applyAppointment}
        onCancelled={(cancelledId) => {
          if (importedAppointment?.id === cancelledId) setImportedAppointment(null)
        }} />}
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
        <FormField label="入院时间" required><DateTimePicker value={admittedAt} max={localDateTimeValue()}
          onChange={setAdmittedAt} clearable={false} /></FormField>
        <FormField label="入院类型" required>{select('入院类型', admissionType, admissionTypes.options,
          (value) => setAdmissionType(value as typeof admissionType))}</FormField>
        <FormField label="入院来源" required>{select('入院来源', source, admissionSources.options,
          (value) => setSource(value as typeof source))}</FormField>
        <FormField label="入院方式" required>{select('入院方式', method, admissionMethods.options,
          (value) => setMethod(value as typeof method))}</FormField>
        <FormField label="入院病情" required>{select('入院病情', condition, admissionConditions.options,
          (value) => setCondition(value as typeof condition))}</FormField>
        <FormField label="转诊机构" hint={source === 'REFERRAL' ? '转诊入院请填写' : '仅转诊入院填写'}><input
          value={referralOrganization} onChange={(event) => setReferralOrganization(event.target.value)}
          disabled={source !== 'REFERRAL'} /></FormField>
        <FormField label="入院原因 / 主要症状" className="is-wide"><textarea rows={1} value={reason}
          maxLength={1000} placeholder="简要记录主要症状、持续时间或住院目的" onChange={(event) => setReason(event.target.value)} /></FormField>
      </div>
    </Panel>

    <Panel>
      <PanelHead title="科室与护理" />
      <div className="inpatient-admission-fields">
        <FormField label="入院科室" required>{select('入院科室', departmentId, visibleDepartmentOptions, handleDepartmentChange,
          { searchable: true, clearable: true, loading: units.loading, emptyText: wardId ? '所选病区暂无关联临床科室' : '暂无可选科室' })}</FormField>
        <FormField label="入院病区" required>{select('入院病区', wardId, visibleWardOptions,
          handleWardChange,
          { searchable: true, clearable: true, loading: units.loading, emptyText: departmentId ? '所选科室暂无关联病区' : '暂无可选病区' })}</FormField>
        <FormField label="床位" hint="仅列所选病区的可用床位，可暂不分床，登记后再分配。">
          <Select aria-label="床位" value={bedId || NO_BED} options={bedOptions} disabled={!wardId}
            placeholder={wardId ? '暂不分床' : '请先选择病区'} clearable={false} searchable={false}
            onChange={(value) => setBedId(value === NO_BED ? '' : value)} /></FormField>
        <FormField label="护理级别" required>{select('护理级别', level, nursingLevels.options,
          (value) => setLevel(value as typeof level))}</FormField>
        {wardId && wardBeds.length === 0 && <div className="inpatient-admission-note">
          <Alert tone="info" placement="inline">所选病区暂无可用床位，可先登记并暂不分床。</Alert></div>}
      </div>
    </Panel>

    <Panel>
      <PanelHead title="饮食与费用" />
      <div className="inpatient-admission-fields">
        <FormField label="饮食类别">{select('饮食类别', diet, diets.options, setDiet)}</FormField>
        <FormField label="付费方式" required>{select('付费方式', payment, paymentMethods.options,
          (value) => setPayment(value as typeof payment))}</FormField>
        <FormField label="快捷预交金" hint="登记后直接收取，可不填"
          error={depositRequested && !validDepositAmount ? '请输入大于 0 的金额' : undefined}>
          <input inputMode="decimal" value={depositAmount} placeholder="0.00"
            onChange={(event) => setDepositAmount(event.target.value)} /></FormField>
        <FormField label="预交金支付方式"><Select aria-label="预交金支付方式" value={depositPaymentMethod}
          options={quickDepositPaymentOptions} searchable={false} clearable={false} disabled={!depositRequested}
          onChange={setDepositPaymentMethod} /></FormField>
        {payment === 'BASIC_MEDICAL_INSURANCE' && <div className="inpatient-admission-note">
          <Alert tone="info" placement="inline">登记后将同步办理医保住院登记，失败可在结果页重试。</Alert></div>}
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
          placeholder="陪护、沟通等注意事项" onChange={(event) => setNote(event.target.value)} /></FormField>
      </div>
    </Panel>
  </FormPage>
}

export function AppointmentImportDialog({ api, importedId, onClose, onImport, onCancelled }: {
  api: RhnApi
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
    queryKey: ['inpatient-appointments', 'PENDING', searchKeyword],
    queryFn: () => api.inpatient.appointments({ status: 'PENDING', keyword: searchKeyword || undefined }),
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
      await queryClient.invalidateQueries({ queryKey: ['inpatient-appointments'] })
      await pendingQuery.refetch()
    },
  })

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

  return <Dialog title="预约调入" eyebrow="门诊住院预约" size="wide" onClose={onClose}
    description="仅展示本机构“待入院”的门诊住院预约，调入后可修改科室、病区并补齐床位办理入院。"
    footer={<Button type="button" variant="secondary" onClick={onClose}>关闭</Button>}>
    <form className="ui-query-filters__group" onSubmit={(event) => {
      event.preventDefault()
      event.stopPropagation()
      setSearchKeyword(keyword.trim())
    }}>
      <SearchField label="检索待入院预约" value={keyword} onChange={setKeyword}
        placeholder="输入患者姓名、健康档案号或预约单号" />
      <Button type="submit" variant="secondary">查询</Button>
      {searchKeyword && <Button type="button" variant="text" onClick={() => {
        setKeyword('')
        setSearchKeyword('')
      }}>查看全部</Button>}
    </form>

    {(pendingQuery.error || cancelMutation.error) && <Alert>
      {errorMessage(pendingQuery.error || cancelMutation.error)}
    </Alert>}

    {pendingQuery.isPending ? <LoadingState label="正在查询待入院预约…" /> :
      pendingItems.length === 0 ? <EmptyState title="暂无待入院住院预约"
        copy={searchKeyword ? '未找到匹配的待入院预约，请更换关键词后重试。' : '当前机构暂无可调入的待入院住院预约。'} /> :
        <div className="inpatient-appointment-list">
          {pendingItems.map((item) => {
            const diagnosisSummary = item.diagnoses?.length
              ? item.diagnoses.map((diag) => diag.display).join('、')
              : (item.diagnosisDisplay || '未填写')
            const cancellingThis = cancellingId === item.id
            return <Panel key={item.id}>
              <PanelHead
                title={`${item.residentName} · ${item.healthRecordNo}`}
                meta={<div className="inpatient-appointment-card__actions">
                  <StatusBadge tone="info">{item.statusText || '待入院'}</StatusBadge>
                  {importedId === item.id && <StatusBadge tone="success">已调入当前表单</StatusBadge>}
                </div>}
                actions={<div className="inpatient-appointment-card__actions">
                  <Button type="button" size="sm" variant="secondary"
                    onClick={() => startCancel(item)}>取消预约</Button>
                  <Button type="button" size="sm" onClick={() => onImport(item)}>调入登记</Button>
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
                <FormField label="取消原因" required
                  error={cancelAttempted && !cancelReason.trim() ? '请填写取消原因' : undefined}>
                  <input aria-label="取消原因" value={cancelReason} maxLength={200} placeholder="请输入取消原因，如：患者暂缓住院"
                    onChange={(event) => setCancelReason(event.target.value)} />
                </FormField>
                <div className="inpatient-appointment-card__actions">
                  <Button type="button" size="sm" variant="secondary" onClick={() => setCancellingId(null)}>暂不取消</Button>
                  <Button type="button" size="sm" busy={cancelMutation.isPending}
                    onClick={() => submitCancel(item.id)}>确认取消预约</Button>
                </div>
              </div>}
            </Panel>
          })}
        </div>}
  </Dialog>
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
  const targets = sortBeds(beds.filter((value) => value.displayStatus === 'AVAILABLE' && value.id !== episode.bedId
    && (value.genderRestriction === 'ANY' || !episode.gender || value.genderRestriction === episode.gender)
    && (!value.roomGenderRestriction || value.roomGenderRestriction === 'ANY' || !episode.gender || value.roomGenderRestriction === episode.gender)))
  const [bedId, setBedId] = useState(targets[0]?.id ?? '')
  const [reason, setReason] = useState('病情及护理需要')
  const transfer = useMutation({ mutationFn: () => api.inpatient.transfer(episode.id, {
    expectedRevision: episode.revision, targetBedId: bedId, reason, commandCode: `TRANSFER-${crypto.randomUUID()}`,
  }), onSuccess })
  return <Dialog title="转床" eyebrow={`${episode.residentName} · ${episode.bedNo}`} onClose={onClose}
    footer={<><Button variant="secondary" onClick={onClose}>取消</Button><Button busy={transfer.isPending}
      disabled={!bedId || !reason.trim()} onClick={() => transfer.mutate()}>确认转床</Button></>}>
    {transfer.error && <Alert>{errorMessage(transfer.error)}</Alert>}
    <div className="inpatient-form-grid"><FormField label="目标床位" required><Select aria-label="目标床位" value={bedId}
      placeholder="请选择可用床位" emptyText="暂无可用床位" clearable={false} searchable={false} disabled={targets.length === 0}
      options={targets.map((bed) => ({ value: bed.id, label: [bed.wardName, bed.roomName, bed.bedNo].filter(Boolean).join(' · ') }))}
      onChange={setBedId} /></FormField>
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
  const dispositions = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_DISCHARGE_DISPOSITION')
  const [note, setNote] = useState('')
  const [diagnosisQuery, setDiagnosisQuery] = useState('')
  const [diagnosisSearch, setDiagnosisSearch] = useState('')
  const [diagnoses, setDiagnoses] = useState<InpatientDischargeDiagnosis[]>([])
  const [diagnosesInitialized, setDiagnosesInitialized] = useState(false)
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
    description="请先完成医嘱处理、出院记录签署和出院诊断；欠费仅提示，不影响出院。"
    footer={<><Button variant="secondary" onClick={onClose}>取消</Button><Button busy={discharge.isPending}
      disabled={!ready || !disposition} title={!ready ? '请先处理出院条件中的待办项' : !disposition ? '请选择出院转归' : '确认出院'}
      onClick={() => { if (ready && disposition) discharge.mutate() }}>确认出院</Button></>}>
    {(readiness.error || saveDiagnoses.error || discharge.error) && <Alert>
      {errorMessage(readiness.error || saveDiagnoses.error || discharge.error)}</Alert>}
    {readiness.isError && <Button variant="secondary" onClick={() => void readiness.refetch()}>重新核对出院条件</Button>}
    {readiness.isFetching ? <LoadingState label="正在核对出院条件…" /> : readiness.isSuccess && readiness.data && <section
      className={`inpatient-discharge-readiness ${ready ? 'is-ready' : 'is-blocked'}`}>
      <header><div><span>出院条件</span><strong>{ready ? '临床条件已满足' : `还有 ${readiness.data.blockers.length} 项待处理`}</strong></div>
        <StatusBadge tone={ready ? 'success' : 'warning'}>{ready ? '可以出院' : '暂不可出院'}</StatusBadge></header>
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
        disabled={!primaryDiagnosis || diagnoses.length === 0} onClick={() => saveDiagnoses.mutate()}>保存诊断</Button></header>
      <form className="ui-query-filters__group" onSubmit={(event) => { event.preventDefault(); setDiagnosisSearch(diagnosisQuery.trim()) }}>
        <SearchField label="搜索出院诊断" value={diagnosisQuery} onChange={setDiagnosisQuery}
          placeholder="输入疾病名称、ICD 编码或拼音码" /><Button type="submit" variant="secondary"
          disabled={diagnosisQuery.trim().length < 2}>查询</Button>
      </form>
      {diseaseResults.data && <SelectableList label="出院诊断候选" className="inpatient-disease-results">
        {diseaseResults.data.slice(0, 8).map((disease) => <ListItemButton key={disease.id} title={disease.display}
          meta={`${disease.code} · ${disease.systemName}`} onSelect={() => addDiagnosis(disease)} />)}</SelectableList>}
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
      options={dispositions.options}
      onChange={(value) => setDisposition(value as typeof disposition)} /></FormField>
      <FormField label="出院说明" className="is-wide"><textarea rows={3} value={note}
        placeholder="病情、用药和随访交代" onChange={(event) => setNote(event.target.value)} /></FormField></div>
  </Dialog>
}

export default InpatientWorkspace
