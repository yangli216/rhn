import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useInRouterContext, useLocation } from 'react-router-dom'
import { isoToBusinessWallTime } from '../../shared/businessTime'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import { formatAge, formatDateTime } from '../../shared/utils/displayFormat'
import { dictionaryText } from '../../shared/presentation'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import {
  Alert, Button, ChoiceChip, DateRangePicker, DescriptionList, Dialog, EmptyState,
  ListItemButton, LoadingState, PanelHead, SearchField, SegmentedControl, Select,
  SelectableList, StatusBadge,
} from '../../shared/ui'
import { MasterDetailPage } from '../../shared/ui/templates/PageTemplates'
import { useLoadedSystemEnumName, useSystemEnum } from '../../shared/ui/useSystemEnum'
import type { DateRange } from '../../shared/utils/dateRange'
import { useInsuranceRetry } from './useInsuranceRetry'
import { InpatientOrderSheetPanel } from './InpatientOrderSheetPanel'

async function loadInpatientBootstrap(api: RhnApi, status: 'ACTIVE' | 'ALL', keyword?: string) {
  const value = await api.inpatient.bootstrap(status, keyword)
  if (!value || !Array.isArray(value.beds) || !Array.isArray(value.episodes)) {
    throw new Error('入院登记数据加载不完整，请重试')
  }
  return value
}

export function PatientRow({ value, active, onClick }: {
  value: InpatientEpisode
  active: boolean
  onClick: () => void
}) {
  const admitted = value.status === 'ADMITTED'
  const insuranceFailed = value.insuranceRegistration?.status === 'FAILED'
  const titleText = `${value.bedNo ?? (admitted ? '未分床' : '已离院')} ${value.residentName}`
  return <ListItemButton selected={active} onSelect={onClick}
    title={titleText}
    hint={`${titleText} · ${value.episodeNo} · ${value.healthRecordNo}${insuranceFailed ? ' · 医保登记失败' : ''}`}
    badge={<StatusBadge tone={admitted ? 'info' : 'neutral'}>{admitted ? '在院' : '已出院'}</StatusBadge>}
    meta={[value.genderText ?? '未知', formatAge(value.birthDate), value.healthRecordNo, value.episodeNo].filter(Boolean).join(' · ')}
    aside={<span className="inpatient-row-aside">
      {insuranceFailed && <StatusBadge tone="danger">医保失败</StatusBadge>}
      <span>{formatDateTime(value.admittedAt)}</span>
    </span>} />
}

export function EpisodeDetail({
  value,
  onTransfer,
  onAssignBed,
  onDischarge,
  onViewOrderSheet,
  onRetryInsurance,
  retryingInsurance = false,
  retryInsuranceError,
}: {
  value: InpatientEpisode
  onTransfer?: () => void
  /** 在院且未分床时在详情头部显示“分配床位”。 */
  onAssignBed?: () => void
  onDischarge?: () => void
  onViewOrderSheet?: () => void
  /** 医保 2401 登记失败时提供重试入口。 */
  onRetryInsurance?: () => void
  retryingInsurance?: boolean
  retryInsuranceError?: unknown
}) {
  const unassigned = value.status === 'ADMITTED' && !value.bedId
  const conditionName = useLoadedSystemEnumName('VIS_INPATIENT_CONDITION')
  const sourceName = useLoadedSystemEnumName('VIS_INPATIENT_ADMISSION_SOURCE')
  const registration = value.insuranceRegistration
  const departmentName = value.admissionDepartmentName ?? value.departmentName
  const insuranceApplies = value.paymentMethodCode === 'BASIC_MEDICAL_INSURANCE'
    || (registration !== undefined && registration.status !== 'NOT_REQUIRED')
  const insuranceFailed = insuranceApplies && registration?.status !== 'REGISTERED'
  const pathwayText = value.admissionSourceCode
    ? dictionaryText(value.admissionSourceCodeText ?? sourceName(value.admissionSourceCode), value.admissionSourceCode)
    : undefined

  return <div className="inpatient-episode-detail">
    <header className="inpatient-episode-detail__header">
      <div className="inpatient-episode-detail__identity">
        <span>{departmentName} · {value.bedNo ?? (value.status === 'ADMITTED' ? '未分床' : '已离院')}</span>
        <h2>{value.residentName}</h2>
        <p>{value.genderText ?? '未知'} · {formatAge(value.birthDate)} · 健康档案 {value.healthRecordNo}</p>
      </div>
      <div className="inpatient-episode-detail__actions">
        {unassigned && onAssignBed && <Button size="sm" variant="primary" onClick={onAssignBed}>分配床位</Button>}
        {onViewOrderSheet && <Button size="sm" variant="secondary" onClick={onViewOrderSheet}>查看医嘱单</Button>}
        <StatusBadge tone={value.status === 'ADMITTED' ? 'info' : 'neutral'}>
          {dictionaryText(value.statusText, value.status === 'ADMITTED' ? '在院' : '已出院')}
        </StatusBadge>
      </div>
    </header>

    {insuranceFailed && <div className="inpatient-episode-detail__insurance-alert">
      <Alert tone="warning" placement="inline">
        <div className="inpatient-alert-row">
          <span>
            {value.status === 'DISCHARGED'
              ? `历史医保住院登记（2401）未完成：${registration?.message || '医保未返回失败原因'}`
              : registration?.status === 'FAILED'
                ? `医保住院登记（2401）失败：${registration.message || '医保未返回失败原因'}`
                : '医保住院登记（2401）尚未完成，请核实参保信息后重试。'}
          </span>
          {onRetryInsurance && <Button size="sm" variant="secondary" busy={retryingInsurance}
            onClick={onRetryInsurance}>{retryingInsurance ? '医保登记中' : '重试医保登记'}</Button>}
        </div>
      </Alert>
      {Boolean(retryInsuranceError) && <Alert tone="error">{errorMessage(retryInsuranceError)}</Alert>}
    </div>}

    <DescriptionList items={[
      { label: '住院号', value: value.episodeNo },
      { label: '入院时间', value: formatDateTime(value.admittedAt) },
      { label: '入院科室', value: departmentName },
      { label: '病区 / 病房 / 床位', value: [value.wardName, value.roomName, unassigned ? '未分床' : value.bedNo].filter(Boolean).join(' · ') },
      { label: '收治 / 主治医师', value: value.primaryPractitionerName || '未指定' },
      { label: '护理级别', value: dictionaryText(value.nursingLevelCodeText, value.nursingLevelCode) },
      { label: '入院途径', value: pathwayText },
      { label: '入院方式', value: dictionaryText(value.admissionMethodCodeText, value.admissionMethodCode) },
      { label: '入院病情', value: dictionaryText(conditionName(value.conditionCode), value.conditionCode) },
      { label: '付费方式', value: dictionaryText(value.paymentMethodCodeText, value.paymentMethodCode) },
      ...(registration && registration.status !== 'NOT_REQUIRED' ? [{
        label: '医保登记',
        value: registration.status === 'REGISTERED'
          ? `已登记 · ${registration.insuranceVisitNo || '—'}${registration.registeredAt ? `（${formatDateTime(registration.registeredAt)}）` : ''}`
          : `登记失败${registration.message ? `：${registration.message}` : ''}`,
      }] : []),
      { label: '饮食', value: dictionaryText(value.dietCodeText, value.dietCode) },
      { label: '转诊机构', value: value.referralOrganizationName },
    ]} />
    <section><h3>入院情况 / 入院诊断描述</h3><p>{value.admissionReason || '未填写入院情况'}</p></section>
    <section><h3>联系人</h3><p>{value.emergencyContactName
      ? `${value.emergencyContactName} · ${value.emergencyContactRelationshipText || value.emergencyContactRelationship || '关系未填'} · ${value.emergencyContactPhone || '电话未填'}`
      : '未登记联系人'}</p></section>
    {value.admissionNote && <section><h3>登记备注</h3><p>{value.admissionNote}</p></section>}
    {value.status === 'DISCHARGED' && <section><h3>出院记录</h3><p>{value.dischargeNote || '已完成出院登记'}</p>
      <small>{value.dischargedAt ? formatDateTime(value.dischargedAt) : ''}</small></section>}
    {value.status === 'ADMITTED' && (onTransfer || onDischarge) && <div className="ui-form-actions">
      {!unassigned && onTransfer && <Button variant="secondary" onClick={onTransfer}>转床</Button>}
      {onDischarge && <Button onClick={onDischarge}>办理出院</Button>}
    </div>}
  </div>
}

interface InpatientAdmissionQueryWorkspaceProps {
  api: RhnApi
  clinicalContext: ClinicalContext
  renderAssignBedDialog: (props: {
    episode: InpatientEpisode
    onClose: () => void
    onSuccess: () => void | Promise<void>
  }) => React.ReactNode
}

function InpatientAdmissionQueryWorkspaceContent({
  api,
  clinicalContext,
  renderAssignBedDialog,
  locationSearch,
  locationKey,
}: InpatientAdmissionQueryWorkspaceProps & {
  locationSearch: string
  locationKey: string
}) {
  const [history, setHistory] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [submittedKeyword, setSubmittedKeyword] = useState('')
  const [wardFilter, setWardFilter] = useState('')
  const [dateRange, setDateRange] = useState<DateRange>({ from: '', to: '' })
  const [unassignedOnly, setUnassignedOnly] = useState(false)
  const [insuranceFailedOnly, setInsuranceFailedOnly] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const [orderSheetId, setOrderSheetId] = useState<string | null>(null)
  const [assignOpen, setAssignOpen] = useState(false)
  const [dismissedUrlKey, setDismissedUrlKey] = useState('')
  const handledUrlEpisode = useRef('')
  const queryClient = useQueryClient()

  // 登记详情（EpisodeDetail）的入院病情与入院途径名称共用系统枚举缓存。
  useSystemEnum(api.dictionaries, 'VIS_INPATIENT_CONDITION')
  useSystemEnum(api.dictionaries, 'VIS_INPATIENT_ADMISSION_SOURCE')
  const bootstrap = useQuery({
    queryKey: ['inpatient-bootstrap', clinicalContext.organization.id, history, submittedKeyword],
    queryFn: () => loadInpatientBootstrap(api, history ? 'ALL' : 'ACTIVE', submittedKeyword),
  })
  const { retries, submit, dismiss } = useInsuranceRetry(api, clinicalContext.organization.id)
  const [receiptId, setReceiptId] = useState('')
  const allEpisodes = useMemo(() => (bootstrap.data?.episodes ?? []).map((episode) => {
    const registration = retries[episode.id]?.receipt?.insuranceRegistration
    if (!registration || episode.insuranceRegistration?.status === 'REGISTERED') return episode
    return { ...episode, insuranceRegistration: registration }
  }), [bootstrap.data?.episodes, retries])
  const receiptDetail = allEpisodes.find((episode) => episode.id === receiptId)
  const wardOptions = useMemo(() => {
    const map = new Map<string, string>()
    ;(bootstrap.data?.beds ?? []).forEach((bed) => {
      if (bed.wardId && !map.has(bed.wardId)) map.set(bed.wardId, bed.wardName || bed.wardId)
    })
    allEpisodes.forEach((ep) => {
      if (ep.wardId && !map.has(ep.wardId)) map.set(ep.wardId, ep.wardName || ep.wardId)
    })
    return [{ value: '', label: '全部病区' }, ...[...map.entries()].map(([value, label]) => ({ value, label }))]
  }, [allEpisodes, bootstrap.data?.beds])

  const baseFilteredEpisodes = useMemo(() => allEpisodes.filter((ep) => {
    if (wardFilter && ep.wardId !== wardFilter) return false
    if (dateRange.from || dateRange.to) {
      const admittedDate = isoToBusinessWallTime(ep.admittedAt).slice(0, 10)
      if (dateRange.from && admittedDate < dateRange.from) return false
      if (dateRange.to && admittedDate > dateRange.to) return false
    }
    return true
  }), [allEpisodes, dateRange.from, dateRange.to, wardFilter])

  const filteredEpisodes = useMemo(() => baseFilteredEpisodes.filter((ep) => {
    if (unassignedOnly && (ep.status !== 'ADMITTED' || Boolean(ep.bedId))) return false
    if (insuranceFailedOnly && ep.insuranceRegistration?.status !== 'FAILED') return false
    return true
  }), [baseFilteredEpisodes, insuranceFailedOnly, unassignedOnly])

  const searchParams = useMemo(() => new URLSearchParams(locationSearch), [locationSearch])
  const targetEpisodeId = searchParams.get('episodeId') ?? ''
  const targetEncounterId = searchParams.get('encounterId') ?? ''
  const urlTargetMarker = targetEpisodeId || targetEncounterId
  const urlRequestKey = urlTargetMarker ? `${locationKey}:${urlTargetMarker}` : ''
  const activeUrlRequestKey = urlRequestKey && urlRequestKey !== dismissedUrlKey ? urlRequestKey : ''
  const urlMatchedEpisode = useMemo(() => {
    if (!activeUrlRequestKey) return undefined
    return targetEpisodeId
      ? allEpisodes.find((ep) => ep.id === targetEpisodeId)
      : allEpisodes.find((ep) => ep.encounterId === targetEncounterId)
  }, [activeUrlRequestKey, allEpisodes, targetEncounterId, targetEpisodeId])

  // 支持从入院登记页已在院警示直达查看（?episodeId=... 或 ?encounterId=...），兼容已挂载页面二次跳转定位。
  useEffect(() => {
    if (!activeUrlRequestKey) {
      handledUrlEpisode.current = ''
      return
    }
    if (handledUrlEpisode.current === activeUrlRequestKey) return
    if (urlMatchedEpisode) {
      handledUrlEpisode.current = activeUrlRequestKey
      if (wardFilter && urlMatchedEpisode.wardId !== wardFilter) setWardFilter('')
      if (unassignedOnly && (urlMatchedEpisode.status !== 'ADMITTED' || Boolean(urlMatchedEpisode.bedId))) setUnassignedOnly(false)
      if (insuranceFailedOnly && urlMatchedEpisode.insuranceRegistration?.status !== 'FAILED') setInsuranceFailedOnly(false)
      if (dateRange.from || dateRange.to) {
        const admittedDate = isoToBusinessWallTime(urlMatchedEpisode.admittedAt).slice(0, 10)
        if ((dateRange.from && admittedDate < dateRange.from) || (dateRange.to && admittedDate > dateRange.to)) {
          setDateRange({ from: '', to: '' })
        }
      }
      setSelectedId(urlMatchedEpisode.id)
      return
    }
    if (!bootstrap.isPending && !bootstrap.isFetching) {
      if (submittedKeyword) {
        setKeyword('')
        setSubmittedKeyword('')
      } else if (!history) {
        setHistory(true)
      }
    }
  }, [
    activeUrlRequestKey, bootstrap.isFetching, bootstrap.isPending, dateRange.from, dateRange.to,
    history, insuranceFailedOnly, submittedKeyword, unassignedOnly, urlMatchedEpisode, wardFilter,
  ])

  const awaitingUrlTarget = Boolean(
    activeUrlRequestKey && handledUrlEpisode.current !== activeUrlRequestKey && !urlMatchedEpisode,
  )
  const urlTargetMissing = Boolean(
    awaitingUrlTarget && !bootstrap.isPending && !bootstrap.isFetching && !bootstrap.isError && !submittedKeyword && history,
  )
  const selected = awaitingUrlTarget
    ? undefined
    : (filteredEpisodes.find((value) => value.id === selectedId) ?? filteredEpisodes[0])

  useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id)
    if (!selected && selectedId) setSelectedId('')
  }, [selected, selectedId])

  useEffect(() => {
    setKeyword('')
    setSubmittedKeyword('')
    setHistory(false)
    setWardFilter('')
    setDateRange({ from: '', to: '' })
    setUnassignedOnly(false)
    setInsuranceFailedOnly(false)
    setSelectedId('')
    setReceiptId('')
    setOrderSheetId(null)
    setAssignOpen(false)
    setDismissedUrlKey('')
    handledUrlEpisode.current = ''
  }, [clinicalContext.organization.id])

  const handleReset = () => {
    const unchanged = !submittedKeyword && !history
    setKeyword('')
    setSubmittedKeyword('')
    setHistory(false)
    setWardFilter('')
    setDateRange({ from: '', to: '' })
    setUnassignedOnly(false)
    setInsuranceFailedOnly(false)
    if (urlRequestKey) setDismissedUrlKey(urlRequestKey)
    if (unchanged) void bootstrap.refetch()
  }

  const failedCount = useMemo(
    () => baseFilteredEpisodes.filter((ep) => ep.insuranceRegistration?.status === 'FAILED').length,
    [baseFilteredEpisodes],
  )
  const unassignedCount = useMemo(
    () => baseFilteredEpisodes.filter((ep) => ep.status === 'ADMITTED' && !ep.bedId).length,
    [baseFilteredEpisodes],
  )
  const keywordPending = keyword.trim() !== submittedKeyword
  const hasActiveFilters = Boolean(submittedKeyword || wardFilter || dateRange.from || dateRange.to || unassignedOnly || insuranceFailedOnly)

  const filterBar = <div className="inpatient-query-toolbar ui-query-filters">
    <form className="ui-query-filters__group" onSubmit={(event) => {
      event.preventDefault()
      setSubmittedKeyword(keyword.trim())
    }}>
      <SearchField value={keyword} onChange={setKeyword} onClear={() => {
        setKeyword('')
        setSubmittedKeyword('')
      }} label="搜索入院登记" placeholder="姓名 / 健康档案号 / 住院号 / 床号" />
      <Select aria-label="病区筛选" className="ui-query-filters__select" value={wardFilter}
        options={wardOptions} searchable={false} clearable={false} onChange={setWardFilter} />
      <DateRangePicker value={dateRange} onChange={setDateRange} showPresets={false}
        startAriaLabel="入院开始日期" endAriaLabel="入院结束日期"
        placeholder={['入院起期', '入院止期']} />
      <div className="ui-query-filters__actions">
        <Button type="submit" variant="primary">查询</Button>
        <Button type="button" variant="secondary" onClick={handleReset}>重置</Button>
      </div>
    </form>
    <div className="inpatient-query-toolbar__secondary">
      <SegmentedControl label="住院记录范围" value={history ? 'ALL' : 'ACTIVE'}
        onChange={(value) => setHistory(value === 'ALL')}
        items={[{ value: 'ACTIVE', label: '当前在院' }, { value: 'ALL', label: '全部登记' }]} />
      <ChoiceChip selected={unassignedOnly} onToggle={() => setUnassignedOnly((prev) => !prev)}>
        {unassignedCount > 0 ? `未分床 (${unassignedCount})` : '未分床'}
      </ChoiceChip>
      <ChoiceChip selected={insuranceFailedOnly} onToggle={() => setInsuranceFailedOnly((prev) => !prev)}>
        {failedCount > 0 ? `医保登记失败 (${failedCount})` : '医保登记失败'}
      </ChoiceChip>
    </div>
  </div>

  const feedback = <>
    {bootstrap.error && <Alert>{errorMessage(bootstrap.error)}</Alert>}
    {filterBar}
    {keywordPending && <Alert tone="info" placement="inline">
      <div className="inpatient-alert-row">
        <span>{`关键词已修改为“${keyword.trim() || '全部'}”，当前列表仍为上一次查询结果，请按回车或点击「查询」更新。`}</span>
        <Button type="button" size="sm" variant="secondary" onClick={() => setSubmittedKeyword(keyword.trim())}>立即查询</Button>
      </div>
    </Alert>}
    {urlTargetMissing && <Alert tone="warning" placement="inline">
      <div className="inpatient-alert-row">
        <span>未在当前机构全部住院记录中找到目标登记，为避免误操作已暂停自动选中，请刷新查询或清空定位。</span>
        <Button type="button" size="sm" variant="secondary" busy={bootstrap.isFetching}
          onClick={() => void bootstrap.refetch()}>刷新查询</Button>
        <Button type="button" size="sm" variant="text"
          onClick={() => setDismissedUrlKey(urlRequestKey)}>清空定位</Button>
      </div>
    </Alert>}
    {Object.values(retries).map(({ receipt, dismissed }) => {
      const registration = receipt?.insuranceRegistration
      if (!receipt || registration?.status !== 'REGISTERED') return null
      const row = bootstrap.data?.episodes.find((episode) => episode.id === receipt.id)
      const listed = row?.insuranceRegistration
      const mismatch = bootstrap.isError || (row && (listed?.status !== 'REGISTERED'
        || listed.insuranceVisitNo !== registration.insuranceVisitNo))
      if (!row || dismissed) return null
      return <Alert key={receipt.id} tone={mismatch ? 'warning' : 'success'} placement="inline">
        <div className="inpatient-alert-row">
          <span>{`${receipt.residentName} · 住院号 ${receipt.episodeNo} · 医保登记成功 · 医保住院号 ${registration.insuranceVisitNo || '—'}`}
            {registration.registeredAt && ` · ${formatDateTime(registration.registeredAt)}`}
            {mismatch && ' · 列表待核对'}</span>
          {mismatch && <Button size="sm" variant="secondary" busy={bootstrap.isFetching}
            onClick={() => void bootstrap.refetch()}>刷新查询</Button>}
          <Button size="sm" variant="secondary" onClick={() => setReceiptId(receipt.id)}>查看该记录</Button>
          <Button size="sm" variant="text" onClick={() => dismiss(receipt.id)}>关闭回执</Button>
        </div>
      </Alert>
    })}
  </>

  return <>
    <MasterDetailPage
      eyebrow="住院医疗 · 登记管理"
      title="入院登记查询"
      description="查询入院登记，核对住院号、床位、医保登记状态并支持补分床与医保重试。"
      feedback={feedback}
      navigationLabel="登记记录列表"
      navigationResetScrollKey={`${history}-${submittedKeyword}-${wardFilter}-${unassignedOnly}-${insuranceFailedOnly}-${dateRange.from}-${dateRange.to}`}
      navigationHeader={<PanelHead title="登记记录"
        meta={keywordPending ? `${filteredEpisodes.length} 条 · 关键词待查询` : `${filteredEpisodes.length} 条`} />}
      navigation={bootstrap.isPending ? <LoadingState label="正在查询入院登记…" /> : bootstrap.isError ? (
        <Alert tone="warning" placement="inline">
          <div className="inpatient-alert-row">
            <span>入院登记查询失败，请重试。</span>
            <Button size="sm" variant="secondary" onClick={() => void bootstrap.refetch()}>重试登记查询</Button>
          </div>
        </Alert>
      ) : filteredEpisodes.length === 0 ? (
        <EmptyState icon="residents" title="没有匹配的登记记录"
          copy={!history
            ? '当前仅显示在院记录，可切换至“全部登记”查看已出院患者，或重置筛选条件。'
            : '请调整或重置查询条件后重试。'}
          action={<>
            {!history && <Button type="button" size="sm" variant="secondary"
              onClick={() => setHistory(true)}>查看全部登记（含已出院）</Button>}
            {hasActiveFilters && <Button type="button" size="sm" variant="secondary"
              onClick={handleReset}>重置筛选</Button>}
          </>} />
      ) : (
        <SelectableList label="登记记录" className="inpatient-query-list">
          {filteredEpisodes.map((value) => (
            <PatientRow key={value.id} value={value} active={value.id === selected?.id}
              onClick={() => {
                if (awaitingUrlTarget && urlRequestKey) setDismissedUrlKey(urlRequestKey)
                setSelectedId(value.id)
              }} />
          ))}
        </SelectableList>
      )}
      detailLabel="入院登记详情"
      detailResetScrollKey={selected?.id ?? ''}>
      {bootstrap.isPending ? <LoadingState label="正在加载登记详情…" /> : selected ? (
        <EpisodeDetail
          value={selected}
          onAssignBed={() => setAssignOpen(true)}
          onViewOrderSheet={selected.status === 'DISCHARGED' ? () => setOrderSheetId(selected.id) : undefined}
          onRetryInsurance={selected.status === 'ADMITTED' ? () => submit(selected) : undefined}
          retryingInsurance={retries[selected.id]?.pending}
          retryInsuranceError={retries[selected.id]?.error}
        />
      ) : (
        <EmptyState icon="residents" title="请选择登记记录" copy="选择后查看完整入院登记信息。" />
      )}
    </MasterDetailPage>
    {receiptDetail && <Dialog title="医保登记对应住院记录" size="wide" onClose={() => setReceiptId('')}>
      <EpisodeDetail value={receiptDetail} />
    </Dialog>}
    {selected && orderSheetId === selected.id && <Dialog title="出院医嘱单" size="xwide" onClose={() => setOrderSheetId(null)}>
      <InpatientOrderSheetPanel key={selected.id} api={api} episode={selected} scope={clinicalContext.department.id} />
    </Dialog>}
    {assignOpen && selected && renderAssignBedDialog({
      episode: selected,
      onClose: () => setAssignOpen(false),
      onSuccess: async () => {
        setAssignOpen(false)
        await queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] })
      },
    })}
  </>
}

function InpatientAdmissionQueryWorkspaceWithRouter(props: InpatientAdmissionQueryWorkspaceProps) {
  const location = useLocation()
  return <InpatientAdmissionQueryWorkspaceContent {...props} locationSearch={location.search} locationKey={location.key} />
}

export function InpatientAdmissionQueryWorkspace(props: InpatientAdmissionQueryWorkspaceProps) {
  const inRouter = useInRouterContext()
  if (inRouter) return <InpatientAdmissionQueryWorkspaceWithRouter {...props} />
  const fallbackSearch = typeof window !== 'undefined' ? window.location.search : ''
  return <InpatientAdmissionQueryWorkspaceContent {...props} locationSearch={fallbackSearch} locationKey="window" />
}
