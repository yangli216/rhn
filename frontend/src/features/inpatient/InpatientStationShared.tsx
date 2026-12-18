import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation } from 'react-router-dom'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type {
  InpatientAdmissionWardOption,
  InpatientBed,
  InpatientEpisode,
  InpatientStationPatientSummary,
  InpatientWardBoard,
} from '../../shared/api/inpatientApi'
import { age, formatTime, formatDateTimeParts } from '../../shared/format'
import { formatAmount } from '../../shared/utils/precision'
import type { RhnApi } from '../../shared/rhnApi'
import { dictionaryText, inpatientConditionPresentation, inpatientEpisodeStatusPresentation } from '../../shared/presentation'
import { useFocusLayout } from '../../shared/hooks/focusLayout'
import { Button, CellStack, DataTable, DescriptionList, EmptyState, FilterToolbar, Icon, IconActionButton,
  ListItemButton, LoadingState, PageHeader, Panel, SearchField, Select, SelectableList, StatusBadge,
  StatusFooterBar, TableShell, Tag, ToolbarSlot, Tooltip, tableCellClass } from '../../shared/ui'
import { StationWorkspacePage } from '../../shared/ui/templates/PageTemplates'
import { useLoadedSystemEnumName, useSystemEnum } from '../../shared/ui/useSystemEnum'
import './inpatient-station.css'

/** 入院病情系统枚举编码（后端 InpatientSystemEnums）。 */
export const INPATIENT_CONDITION_ENUM = 'VIS_INPATIENT_CONDITION'

export function useInpatientPatientSelection(api: RhnApi, clinicalContext: ClinicalContext,
  status: 'ACTIVE' | 'ALL' = 'ACTIVE', selectFirst = true, requestLeave?: (label: string, run: () => void) => void) {
  const location = useLocation()
  const queryClient = useQueryClient()
  const handledEncounter = useRef('')
  const [keyword, setKeyword] = useState('')
  const [submittedKeyword, setSubmittedKeyword] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [dismissedEncounterId, setDismissedEncounterId] = useState('')
  // 患者池与患者条的入院病情徽标（ConditionBadge）共用这份系统枚举缓存。
  useSystemEnum(api.dictionaries, INPATIENT_CONDITION_ENUM)
  const bootstrap = useQuery({
    queryKey: ['inpatient-bootstrap', clinicalContext.organization.id, status, submittedKeyword],
    queryFn: () => api.inpatient.bootstrap(status, submittedKeyword),
  })
  const episodes = bootstrap.data?.episodes ?? []
  const requestedEncounterId = new URLSearchParams(location.search).get('encounterId') ?? ''
  const requestedEncounterToken = requestedEncounterId ? `${location.key}:${requestedEncounterId}` : ''
  const pendingRequestedEncounterId = requestedEncounterId && requestedEncounterToken !== dismissedEncounterId
    ? requestedEncounterId : ''
  const pendingRequestedToken = pendingRequestedEncounterId ? requestedEncounterToken : ''
  const requestedEpisode = pendingRequestedEncounterId
    ? episodes.find((value) => value.encounterId === pendingRequestedEncounterId)
    : undefined

  // 通过 encounterId 定位进入时，若有历史搜索词则先清空重拉，避免因筛选条件漏掉目标患者。
  useEffect(() => {
    if (!pendingRequestedToken || handledEncounter.current === pendingRequestedToken) return
    if (submittedKeyword) {
      setKeyword('')
      setSubmittedKeyword('')
      return
    }
    if (!requestedEpisode) return
    handledEncounter.current = pendingRequestedToken
    if (requestedEpisode.id === selectedId) return
    if (requestLeave && selectedId) requestLeave('切换患者', () => setSelectedId(requestedEpisode.id))
    else setSelectedId(requestedEpisode.id)
  }, [pendingRequestedToken, requestLeave, requestedEpisode, selectedId, submittedKeyword])

  // 定位目标尚未匹配时禁止静默回退到列表首位，避免在补录预交金等场景选错患者。
  const awaitingRequestedEncounter = Boolean(
    pendingRequestedToken
    && handledEncounter.current !== pendingRequestedToken
    && !requestedEpisode,
  )
  const requestedEncounterMissing = Boolean(
    awaitingRequestedEncounter && !bootstrap.isPending && !bootstrap.isFetching && !bootstrap.isError && !submittedKeyword,
  )

  const selected = awaitingRequestedEncounter
    ? undefined
    : (requestedEpisode && handledEncounter.current !== pendingRequestedToken && !(requestLeave && selectedId))
      ? requestedEpisode
      : episodes.find((value) => value.id === selectedId) ?? (selectFirst ? episodes[0] : undefined)

  useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id)
    if (!selected && selectedId) setSelectedId('')
  }, [selected, selectedId])

  useEffect(() => {
    setKeyword('')
    setSubmittedKeyword('')
    setSelectedId('')
    setDismissedEncounterId('')
    handledEncounter.current = ''
  }, [clinicalContext.organization.id, clinicalContext.department.id])

  const selectEpisode = (id: string) => {
    if (pendingRequestedToken && awaitingRequestedEncounter) {
      setDismissedEncounterId(pendingRequestedToken)
    }
    setSelectedId(id)
  }

  const clearRequestedEncounter = () => {
    if (requestedEncounterToken) setDismissedEncounterId(requestedEncounterToken)
  }

  const search = (event: FormEvent) => {
    event.preventDefault()
    if (pendingRequestedToken && awaitingRequestedEncounter) {
      setDismissedEncounterId(pendingRequestedToken)
    }
    setSubmittedKeyword(keyword.trim())
  }

  /** 清除已提交的患者筛选，让被筛掉的患者重新出现在列表中。 */
  const clearSearch = () => {
    setKeyword('')
    setSubmittedKeyword('')
  }

  return {
    clearSearch,
    clearRequestedEncounter,
    requestedEncounterMissing,
    bootstrap,
    beds: bootstrap.data?.beds ?? [],
    episodes,
    keyword,
    selected,
    selectedId,
    setKeyword,
    setSelectedId: selectEpisode,
    search,
    refresh: () => queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] }),
  }
}

export interface InpatientWardScopeOption {
  id: string
  name: string
}

/**
 * 住院工作站页面内物理病区范围控制：
 * - 按当前登录工作科室（护理单元/临床科室）收敛管辖的物理病区；
 * - 80% 单病区场景默认锁定唯一病区；
 * - 20% 一护理单元多病区（或临床科室关联多病区）场景在页内提供病区切换，无需重切顶栏权限上下文。
 */
export function useInpatientWardScope(
  api: RhnApi,
  clinicalContext: ClinicalContext,
  beds: InpatientBed[],
  episodes: InpatientEpisode[],
) {
  const [selectedWardId, setSelectedWardId] = useState('')
  const optionsQuery = useQuery({
    queryKey: ['inpatient-admission-options', clinicalContext.organization.id],
    queryFn: () => api.inpatient.admissionOptions(),
    enabled: typeof api.inpatient.admissionOptions === 'function',
    staleTime: 60_000,
  })

  useEffect(() => {
    setSelectedWardId('')
  }, [clinicalContext.organization.id, clinicalContext.department.id])

  const allWards = useMemo<InpatientAdmissionWardOption[]>(() => {
    const remote = optionsQuery.data?.wards
    if (remote && remote.length > 0) return remote
    const derived = new Map<string, InpatientAdmissionWardOption>()
    beds.forEach((bed) => {
      if (bed.wardId && !derived.has(bed.wardId)) {
        derived.set(bed.wardId, {
          id: bed.wardId,
          code: bed.wardId,
          name: bed.wardName || bed.departmentName || bed.wardId,
          nursingDepartmentId: bed.departmentId,
          nursingDepartmentName: bed.departmentName,
          clinicalDepartmentIds: [],
          sortOrder: derived.size * 10,
        })
      }
    })
    episodes.forEach((ep) => {
      if (ep.wardId && !derived.has(ep.wardId)) {
        derived.set(ep.wardId, {
          id: ep.wardId,
          code: ep.wardId,
          name: ep.wardName || ep.departmentName || ep.wardId,
          nursingDepartmentId: ep.departmentId,
          nursingDepartmentName: ep.departmentName,
          clinicalDepartmentIds: ep.admissionDepartmentId ? [ep.admissionDepartmentId] : [],
          sortOrder: derived.size * 10,
        })
      }
    })
    return [...derived.values()]
  }, [beds, episodes, optionsQuery.data?.wards])

  const scopedWards = useMemo<InpatientWardScopeOption[]>(() => {
    const dept = clinicalContext.department
    let matched: InpatientAdmissionWardOption[] = []
    if (dept.sdDepartmentProperty === 'NURSING') {
      matched = allWards.filter((ward) => ward.nursingDepartmentId === dept.id)
    } else if (dept.sdDepartmentProperty === 'CLINICAL') {
      matched = allWards.filter((ward) => ward.clinicalDepartmentIds.includes(dept.id))
    }
    const effective = matched.length > 0 ? matched : allWards
    return effective.map((ward) => ({ id: ward.id, name: ward.name }))
  }, [allWards, clinicalContext.department])

  const effectiveWardId = useMemo(() => {
    if (scopedWards.length === 1) return scopedWards[0].id
    if (selectedWardId && scopedWards.some((ward) => ward.id === selectedWardId)) return selectedWardId
    return ''
  }, [scopedWards, selectedWardId])

  const scopedWardIds = useMemo(() => new Set(scopedWards.map((ward) => ward.id)), [scopedWards])
  const isScopedSubset = scopedWards.length > 0 && scopedWards.length < allWards.length

  const matchesWard = (wardId?: string) => {
    if (effectiveWardId) return wardId === effectiveWardId
    if (isScopedSubset) return Boolean(wardId && scopedWardIds.has(wardId))
    return true
  }

  const filterEpisodes = (list: InpatientEpisode[]) => (
    !effectiveWardId && !isScopedSubset
      ? list
      : list.filter((episode) => matchesWard(episode.wardId))
  )

  const filterBeds = (list: InpatientBed[]) => (
    !effectiveWardId && !isScopedSubset
      ? list
      : list.filter((bed) => matchesWard(bed.wardId))
  )

  const filterWardBoard = (board?: InpatientWardBoard, visibleEpisodes?: InpatientEpisode[]): InpatientWardBoard | undefined => {
    if (!board) return undefined
    if (!effectiveWardId && !isScopedSubset) return board
    const allowedEpisodeIds = new Set((visibleEpisodes ?? []).map((ep) => ep.id))
    const selectedWardName = scopedWards.find((ward) => ward.id === effectiveWardId)?.name
    const scopedWardNames = new Set(scopedWards.map((ward) => ward.name))
    const filteredPatients = board.patients.filter((patient) => {
      if (allowedEpisodeIds.size > 0) return allowedEpisodeIds.has(patient.episodeId)
      if (selectedWardName) return patient.wardName === selectedWardName
      return Boolean(patient.wardName && scopedWardNames.has(patient.wardName))
    })
    return {
      ...board,
      patients: filteredPatients,
      metrics: {
        ...board.metrics,
        patientCount: filteredPatients.length,
        specialCareCount: filteredPatients.filter((p) => ['SPECIAL', 'LEVEL_I'].includes(p.nursingLevelCode ?? '')).length,
        pendingVerificationCount: filteredPatients.reduce((sum, p) => sum + p.pendingVerificationCount, 0),
        overdueTaskCount: filteredPatients.reduce((sum, p) => sum + p.overdueTaskCount, 0),
        awaitingReceiptBatchCount: filteredPatients.reduce((sum, p) => sum + p.awaitingReceiptCount, 0),
        exceptionPatientCount: filteredPatients.filter((p) => p.attentionLevel === 'EXCEPTION').length,
      },
    }
  }

  const wardControl = scopedWards.length > 1 ? (
    <ToolbarSlot width="sm">
      <Select
        size="sm"
        aria-label="切换病区"
        value={effectiveWardId}
        clearable={false}
        searchable={false}
        options={[
          { value: '', label: `全部管辖病区（${scopedWards.length}）` },
          ...scopedWards.map((ward) => ({ value: ward.id, label: ward.name })),
        ]}
        onChange={setSelectedWardId}
      />
    </ToolbarSlot>
  ) : null

  return {
    wards: scopedWards,
    selectedWardId: effectiveWardId,
    setSelectedWardId,
    filterEpisodes,
    filterBeds,
    filterWardBoard,
    wardControl,
  }
}

/** 医护工作站患者聚合摘要：一次拉取主诊断、过敏、费用余额、风险标签、待复核/草稿/逾期计数；接口不可用时静默降级。 */
export function useInpatientStationSummaries(
  api: RhnApi,
  clinicalContext: ClinicalContext,
  status: 'ACTIVE' | 'ALL' = 'ACTIVE',
) {
  const query = useQuery({
    queryKey: ['inpatient-station-summaries', clinicalContext.organization.id, status],
    queryFn: async () => {
      try {
        return await api.inpatient.stationSummaries(status)
      } catch {
        return { generatedAt: '', patients: [] }
      }
    },
    enabled: typeof api.inpatient?.stationSummaries === 'function',
    staleTime: 20_000,
  })
  return useMemo(() => {
    const byEpisode = new Map<string, InpatientStationPatientSummary>()
    for (const item of query.data?.patients ?? []) {
      byEpisode.set(item.episodeId, item)
    }
    return byEpisode
  }, [query.data])
}

export function InpatientPatientContextBar({ title, episodes, selected, selectedId, keyword, loading,
  onKeywordChange, onSearch, onSelect }: {
  title: string
  episodes: InpatientEpisode[]
  selected?: InpatientEpisode
  selectedId: string
  keyword: string
  loading: boolean
  onKeywordChange: (value: string) => void
  onSearch: (event: FormEvent) => void
  onSelect: (value: string) => void
}) {
  return <Panel className="inpatient-station-context" aria-label={`${title}患者上下文`}>
    <form onSubmit={onSearch} className="inpatient-station-context__search">
      <div className="inpatient-station-context__lookup">
        <SearchField label="搜索在院患者" value={keyword} onChange={onKeywordChange}
          placeholder="姓名 / 住院号 / 床号" />
        <Button type="submit" variant="secondary">查询</Button>
      </div>
      {episodes.length > 0 && <div className="inpatient-station-context__picker"><span>当前患者</span>
        <Select aria-label="当前在院患者" value={selectedId || selected?.id} clearable={false}
          options={episodes.map((episode) => ({
            value: episode.id,
            label: `${bedLabel(episode.bedNo)} · ${episode.residentName}`,
            secondaryText: episode.episodeNo,
            searchKeywords: [episode.residentName, episode.episodeNo, episode.bedNo ?? ''],
          }))} onChange={onSelect} />
      </div>}
    </form>
    {loading ? <LoadingState label="正在加载在院患者…" /> : episodes.length === 0
      ? <EmptyState icon="clinical" title="当前没有在院患者" copy="完成入院登记后，患者会进入对应业务工作台。" />
      : selected && <div className="inpatient-station-context__summary">
        <DescriptionList variant="plain" columns={4} className="inpatient-station-context__facts" items={[
          { label: '患者', value: `${selected.residentName} · ${demographics(selected)}` },
          { label: '住院号', value: selected.episodeNo },
          { label: '床号 · 病区', value: `${selected.bedNo ?? '未分床'} · ${selected.wardName ?? selected.departmentName}` },
          { label: '入院时间', value: formatTime(selected.admittedAt) },
        ]} />
        <StatusBadge tone={inpatientEpisodeStatusPresentation(selected.status, selected.statusText).tone}>
          {inpatientEpisodeStatusPresentation(selected.status, selected.statusText).label}
        </StatusBadge>
      </div>}
  </Panel>
}

type StationPageProps = {
  /** 页面 H1，如“住院医生站”。 */
  title: string
  eyebrow?: string
  description?: string
  /** 页头下方的反馈（Alert 等）。 */
  feedback?: ReactNode
  /** 可选：页头正下方的页面级页签（如护士站“在院患者 / 病区总览 / 交接班”）；不传则与原行为一致。 */
  areaTabs?: ReactNode
  /** 可选：页头右侧操作区（如多病区切换器）。 */
  headerActions?: ReactNode
}

export function isCondition(episode: InpatientEpisode, code: 'CRITICAL' | 'URGENT') {
  return episode.conditionCode === code
}

export function demographics(episode: InpatientEpisode) {
  return `${episode.genderText ?? '未知'} · ${episode.birthDate ? `${age(episode.birthDate)}岁` : '年龄未知'}`
}

/** 危重 > 急症 > 其他；同级保持接口顺序。 */
export function conditionRank(episode: InpatientEpisode) {
  return isCondition(episode, 'CRITICAL') ? 0 : isCondition(episode, 'URGENT') ? 1 : 2
}

export function ConditionBadge({ episode }: { episode: InpatientEpisode }) {
  const conditionName = useLoadedSystemEnumName(INPATIENT_CONDITION_ENUM)
  const condition = inpatientConditionPresentation(episode.conditionCode, conditionName(episode.conditionCode))
  // 一般病情不单独标示，只提示急症、危重等需要关注的病情。
  if (condition.tone === 'neutral') return null
  return <Tag tone={condition.tone}>{condition.label}</Tag>
}

/** 未选患者时的患者池：紧凑列表，危重/急症优先，点击行或“进入”按钮进入工作区。 */
export function InpatientPatientPool({ title, eyebrow, description, feedback, areaTabs, headerActions, episodes, keyword,
  loading, onKeywordChange, onSearch, onSelect, wardControl, summary, footer }: StationPageProps & {
  episodes: InpatientEpisode[]
  keyword: string
  loading: boolean
  onKeywordChange: (value: string) => void
  onSearch: (event: FormEvent) => void
  onSelect: (value: string) => void
  /** 页面内病区切换或当前病区标签。 */
  wardControl?: ReactNode
  /** 附加在统计胶囊之后的病区统计。 */
  summary?: ReactNode
  /** 列表下方的固定区（如护士站床位管理）。 */
  footer?: ReactNode
}) {
  const sorted = [...episodes].sort((left, right) => conditionRank(left) - conditionRank(right))
  const critical = episodes.filter((value) => isCondition(value, 'CRITICAL')).length
  const urgent = episodes.filter((value) => isCondition(value, 'URGENT')).length
  const keyCare = episodes.filter((value) => ['SPECIAL', 'LEVEL_I'].includes(value.nursingLevelCode ?? '')).length

  return (
    <StationWorkspacePage
      title={title}
      header={!areaTabs ? <PageHeader eyebrow={eyebrow} title={title} description={description} actions={headerActions} compact /> : undefined}
      tabs={areaTabs}
      actions={areaTabs ? headerActions : undefined}
      feedback={feedback}
      surface="fill"
      className="inpatient-station-pool"
    >
      <FilterToolbar
        label="在院患者筛选"
        left={<>
          {!headerActions && wardControl}
          <form onSubmit={onSearch} className="inpatient-pool-search">
            <ToolbarSlot width="md">
              <SearchField size="sm" label="搜索在院患者" value={keyword} onChange={onKeywordChange}
                placeholder="住院号 / 床号 / 姓名，回车查询" />
            </ToolbarSlot>
            <Button type="submit" size="sm" variant="secondary">查询</Button>
          </form>
        </>}
        right={summary}
      />
      <div className="inpatient-station-pool__body">
        {loading ? <LoadingState label="正在加载病区患者…" /> : sorted.length === 0
          ? <Panel className="inpatient-pool-empty"><EmptyState icon="clinical" title="当前没有在院患者" copy="完成入院登记后，患者会进入医生站和护士站。" /></Panel>
          : <TableShell scrollLabel="在院患者" resetScrollKey={keyword}>
            <DataTable aria-label="在院患者">
              <thead><tr>
                <th scope="col">床号</th>
                <th scope="col">患者</th>
                <th scope="col">住院号</th>
                <th scope="col">入院</th>
                <th scope="col">病区</th>
                <th scope="col">护理级别</th>
                <th scope="col" className={tableCellClass('status')}>病情</th>
                <th scope="col" className={tableCellClass('actions')}>操作</th>
              </tr></thead>
              <tbody>{sorted.map((episode) => <PatientPoolRow key={episode.id} episode={episode}
                onSelect={() => onSelect(episode.id)} />)}</tbody>
            </DataTable>
          </TableShell>}
      </div>
      {footer}
      <StatusFooterBar
        label="在院患者统计"
        items={[
          { label: '在院', value: `${episodes.length} 位` },
          { label: '危重', value: critical, separatorBefore: true, tone: critical > 0 ? 'danger' : 'default' },
          { label: '急症', value: urgent, tone: urgent > 0 ? 'warning' : 'default' },
          { label: '重点护理', value: keyCare, tone: keyCare > 0 ? 'info' : 'default' },
        ]}
      />
    </StationWorkspacePage>
  )
}

function PatientPoolRow({ episode, onSelect }: { episode: InpatientEpisode; onSelect: () => void }) {
  const keyCare = ['SPECIAL', 'LEVEL_I'].includes(episode.nursingLevelCode ?? '')
  const rowClass = isCondition(episode, 'CRITICAL') ? 'is-critical' : isCondition(episode, 'URGENT') ? 'is-urgent' : ''
  return <tr className={`inpatient-pool-row ${rowClass}`.trim()} onClick={onSelect}>
    <td><strong>{bedLabel(episode.bedNo)}</strong></td>
    <td><CellStack primary={episode.residentName} secondary={demographics(episode)} /></td>
    <td><Tag mono>{episode.episodeNo}</Tag></td>
    <td><CellStack primary={formatDate(episode.admittedAt)} secondary={`第${inpatientDay(episode.admittedAt)}天`} /></td>
    <td>{episode.wardName ?? episode.departmentName}</td>
    <td>{dictionaryText(episode.nursingLevelCodeText, episode.nursingLevelCode, '护理级别未登记')}</td>
    <td className={tableCellClass('status')}>
      <span className="inpatient-pool-badges">
        <ConditionBadge episode={episode} />
        {keyCare && <StatusBadge tone="info">重点护理</StatusBadge>}
      </span>
    </td>
    <td className={tableCellClass('actions')}>
      <Button size="sm" variant="text" onClick={(event) => { event.stopPropagation(); onSelect() }}
        aria-label={`进入${bedLabel(episode.bedNo)}${episode.residentName}的住院工作区`}>进入</Button>
    </td>
  </tr>
}

/** 选中患者后的工作区：统一全幅通栏壳层 + 左侧极窄速切栏 + 右侧双行患者上下文条、页签与内容。 */
export function InpatientStationPatientWorkspace({ title, feedback, areaTabs, headerActions, api, episodes, selected, selectedId,
  keyword, loading, stationRole, summariesByEpisode, patientTabs, onKeywordChange, onSearch, onSelect, onBack, actions, tabs, children }: StationPageProps & {
  api?: RhnApi
  episodes: InpatientEpisode[]
  selected: InpatientEpisode
  selectedId: string
  keyword: string
  loading: boolean
  stationRole?: 'DOCTOR' | 'NURSE'
  summariesByEpisode?: Map<string, InpatientStationPatientSummary>
  patientTabs?: ReactNode
  onKeywordChange: (value: string) => void
  onSearch: (event: FormEvent) => void
  onSelect: (value: string) => void
  onBack: () => void
  actions?: ReactNode
  /** 一级工作区页签（Tabs），固定在上下文条下方。 */
  tabs?: ReactNode
  /** 页签内容，用 InpatientStationTabPanel 包裹。 */
  children: ReactNode
}) {
  useFocusLayout()
  // 左侧“在院患者”栏可折叠让出宽度（如住院病历页签）；折叠后保留窄条、展开按钮与当前患者床号。
  const [railCollapsed, setRailCollapsed] = useState(false)
  const railFooter = !railCollapsed && stationRole
    ? <RailSummaryFooter role={stationRole} episodes={episodes} summariesByEpisode={summariesByEpisode} />
    : undefined
  const selectedSummary = summariesByEpisode?.get(selected.id)
  const combinedTabs = areaTabs && patientTabs ? (
    <div className="inpatient-station-topbar-split">
      <div className="inpatient-station-topbar-split__area">{areaTabs}</div>
      <div className="inpatient-station-topbar-split__patients">{patientTabs}</div>
    </div>
  ) : (areaTabs ?? patientTabs)

  return (
    <StationWorkspacePage
      title={title}
      tabs={combinedTabs}
      actions={headerActions}
      feedback={feedback}
      surface="fill"
      className="inpatient-station-focused"
    >
      <div className={`inpatient-focused-split ${railCollapsed ? 'is-rail-collapsed' : ''}`.trim()}>
        <aside className="inpatient-focused-rail" aria-label="在院患者列表">
          {railCollapsed ? (
            <>
              <div className="inpatient-focused-rail__head is-collapsed">
                <IconActionButton label="展开在院患者列表" icon={<Icon name="chevron-right" />}
                  onClick={() => setRailCollapsed(false)} />
              </div>
              <div className="inpatient-focused-rail__body">
                <span className="inpatient-rail-collapsed__bed" title={`${bedLabel(selected.bedNo)} ${selected.residentName}`}>
                  {bedLabel(selected.bedNo)}
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="inpatient-focused-rail__head">
                <div className="inpatient-focused-rail__titlebar">
                  <strong>在院患者</strong>
                  <small>{episodes.length} 位</small>
                  <IconActionButton label="折叠在院患者列表" icon={<Icon name="chevron-left" />}
                    onClick={() => setRailCollapsed(true)} />
                </div>
                <form onSubmit={onSearch} className="inpatient-rail-search">
                  <SearchField size="sm" label="筛选在院患者" value={keyword} onChange={onKeywordChange} placeholder="床号 / 姓名 / 住院号" />
                </form>
              </div>
              <div className="inpatient-focused-rail__body" key={keyword}>
                {loading ? <LoadingState label="加载患者…" /> : episodes.length === 0
                  ? <EmptyState icon="clinical" size="compact" title="没有匹配的患者" />
                  : <SelectableList label="在院患者" className="inpatient-rail-list">
                    {episodes.map((episode) => (
                      <RailPatientItem
                        key={episode.id}
                        episode={episode}
                        selected={episode.id === selectedId}
                        role={stationRole}
                        summary={summariesByEpisode?.get(episode.id)}
                        onSelect={() => onSelect(episode.id)}
                      />
                    ))}
                  </SelectableList>}
              </div>
              {railFooter && <div className="inpatient-focused-rail__footer">{railFooter}</div>}
            </>
          )}
        </aside>
        <section className="inpatient-focused-main" aria-label={`${title}患者工作区`}>
          <div className="inpatient-focused-card inpatient-focused-card--context">
            <PatientContextBar api={api} episode={selected} summary={selectedSummary} actions={actions} onBack={onBack} />
          </div>
          <div className="inpatient-focused-card inpatient-focused-card--workspace">
            {tabs && <div className="inpatient-focused-card__tabs">{tabs}</div>}
            <div className="inpatient-focused-main__body" key={selectedId}>
              <Fragment key={selected.id}>{children}</Fragment>
            </div>
          </div>
        </section>
      </div>
    </StationWorkspacePage>
  )
}

function RailPatientItem({ episode, selected, role, summary, onSelect }: {
  episode: InpatientEpisode
  selected: boolean
  role?: 'DOCTOR' | 'NURSE'
  summary?: InpatientStationPatientSummary
  onSelect: () => void
}) {
  const nurseVerifyCount = summary?.pendingVerificationOrderCount ?? 0
  const overdueCount = summary?.overdueTaskCount ?? 0
  const draftCount = summary?.draftOrderCount ?? 0
  const attention = role === 'NURSE' && nurseVerifyCount > 0
  const careLevel = dictionaryText(episode.nursingLevelCodeText, episode.nursingLevelCode, '')
  const secondaryDetail = summary?.primaryDiagnosisDisplay?.trim() || careLevel
  const metaText = secondaryDetail ? `${demographics(episode)} · ${secondaryDetail}` : demographics(episode)
  const badge = <span className="inpatient-rail-badges">
    <ConditionBadge episode={episode} />
    {role === 'NURSE' && nurseVerifyCount > 0 && <StatusBadge tone="warning">待复核 {nurseVerifyCount}</StatusBadge>}
    {role === 'NURSE' && overdueCount > 0 && <StatusBadge tone="danger">逾期 {overdueCount}</StatusBadge>}
    {role === 'DOCTOR' && draftCount > 0 && <StatusBadge tone="info">草稿 {draftCount}</StatusBadge>}
    {role === 'DOCTOR' && summary?.arrears && <StatusBadge tone="danger">欠费</StatusBadge>}
  </span>
  const identityTitle = (
    <span className="inpatient-rail-item__identity">
      <span className="inpatient-rail-item__bed">{bedLabel(episode.bedNo)}</span>
      <span className="inpatient-rail-item__name">{episode.residentName}</span>
    </span>
  )
  return <div className={`inpatient-rail-entry ${attention ? 'is-attention' : ''}`.trim()}>
    <ListItemButton plain selected={selected}
      className="inpatient-rail-item"
      title={identityTitle}
      hint={`${bedLabel(episode.bedNo)} ${episode.residentName} · ${metaText}`}
      badge={badge}
      meta={metaText}
      onSelect={onSelect} />
  </div>
}

function RailSummaryFooter({ role, episodes, summariesByEpisode }: {
  role: 'DOCTOR' | 'NURSE'
  episodes: InpatientEpisode[]
  summariesByEpisode?: Map<string, InpatientStationPatientSummary>
}) {
  let primaryCount = 0
  let secondaryCount = 0
  for (const episode of episodes) {
    const item = summariesByEpisode?.get(episode.id)
    if (!item) continue
    if (role === 'NURSE') {
      if (item.pendingVerificationOrderCount > 0) primaryCount += 1
      if (item.overdueTaskCount > 0) secondaryCount += 1
    } else {
      if (item.draftOrderCount > 0) primaryCount += 1
      if (item.arrears) secondaryCount += 1
    }
  }
  return <div className="inpatient-rail-footer" aria-label="病区速切提醒汇总">
    {role === 'NURSE'
      ? <>
        <span className={primaryCount > 0 ? 'is-warning' : ''}>待复核 {primaryCount} 人</span>
        <span className={secondaryCount > 0 ? 'is-danger' : ''}>逾期 {secondaryCount} 人</span>
      </>
      : <>
        <span>待签署 {primaryCount} 人</span>
        <span className={secondaryCount > 0 ? 'is-danger' : ''}>欠费 {secondaryCount} 人</span>
      </>}
  </div>
}

/**
 * 病区级页面骨架：页头 + 页面级页签 + 填满剩余高度的内容区（不带患者列表栏）。
 * 内容区用 InpatientStationTabPanel 包裹；骨架样式沿用模板的 ui-page-template。
 */
export function InpatientStationAreaPage({ title, eyebrow, description, feedback, areaTabs, headerActions, children }: StationPageProps & {
  children: ReactNode
}) {
  return (
    <StationWorkspacePage
      title={title}
      header={!areaTabs ? <PageHeader eyebrow={eyebrow} title={title} description={description} actions={headerActions} compact /> : undefined}
      tabs={areaTabs}
      actions={areaTabs ? headerActions : undefined}
      feedback={feedback}
      surface="fill"
      className="inpatient-station-area"
    >
      <div className="inpatient-station-area__body">{children}</div>
    </StationWorkspacePage>
  )
}

/**
 * 一级页签的内容容器：占满页签下方的剩余高度，默认由它自身滚动。
 * `fill` 用于内容自带 WorkspaceColumns / FilterToolbar / TableShell 的页签：容器本身不滚动，只提供纵向 flex 高度链。
 */
export function InpatientStationTabPanel({ id, fill = false, surface = 'surface', children }: {
  id: string
  fill?: boolean
  surface?: 'surface' | 'stage'
  children: ReactNode
}) {
  return (
    <div
      className={`inpatient-station-tabpanel ${fill ? 'is-fill' : ''} ${surface === 'stage' ? 'is-stage' : ''}`.trim()}
      role="tabpanel"
      id={id}
    >
      {children}
    </div>
  )
}

function CopyableIdentifier({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1800)
    return () => window.clearTimeout(timer)
  }, [copied])
  return <Tooltip content={copied ? '已复制' : `点击复制${label}`}>
    <Button variant="text" size="sm" type="button" className="ui-button--copy inpatient-context-copy"
      aria-label={`复制${label} ${value}`}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => setCopied(true)).catch(() => undefined)
      }}><span>{value}</span><Icon name="copy" /></Button>
  </Tooltip>
}

function renderAllergyBadge(status: 'ALLERGY' | 'NO_KNOWN' | 'UNRECORDED', substances: string[]) {
  if (status === 'ALLERGY' && substances.length > 0) {
    const text = `${substances.slice(0, 2).join('、')}${substances.length > 2 ? `等${substances.length}项` : ''}`
    return <Tooltip content={`已知过敏：${substances.join('、')}`}>
      <Tag tone="danger">过敏：{text}</Tag>
    </Tooltip>
  }
  return <Tag tone={status === 'NO_KNOWN' ? 'success' : 'neutral'}>
    {status === 'NO_KNOWN' ? '无已知过敏' : '未核对'}
  </Tag>
}

function InpatientAllergyBadge({ api, residentId }: { api: RhnApi; residentId: string }) {
  const query = useQuery({
    queryKey: ['resident-allergies', residentId],
    queryFn: () => api.residents.allergies(residentId),
    enabled: Boolean(residentId) && typeof api.residents?.allergies === 'function',
    staleTime: 60_000,
  })
  if (query.isPending) return <Tag tone="neutral">核对中…</Tag>
  if (query.isError) return <Tag tone="warning">过敏读取失败</Tag>
  const list = query.data ?? []
  const actual = list
    .filter((item) => item.assertionType === 'ALLERGY')
    .map((item) => item.substanceDisplay)
    .filter((name): name is string => Boolean(name))
  const noKnown = list.some((item) => item.assertionType !== 'ALLERGY')
  return renderAllergyBadge(actual.length > 0 ? 'ALLERGY' : noKnown ? 'NO_KNOWN' : 'UNRECORDED', actual)
}

/**
 * 住院患者双行高密度上下文条：
 * 第 1 行展示身份、病情/护理/费别、跌倒/压疮风险、主诊断与红底具体过敏药物；
 * 第 2 行展示住院号/档案号一键复制、入院天数、主管医生、责任护士、电话、饮食体重与财务预交/余额摘要。
 */
export function PatientContextBar({ api, episode, summary, actions, onBack }: {
  api?: RhnApi
  episode: InpatientEpisode
  summary?: InpatientStationPatientSummary
  actions?: ReactNode
  onBack?: () => void
}) {
  const locationText = [episode.wardName ?? episode.departmentName, episode.roomName]
    .filter(Boolean).join(' · ')
  const identityMeta = [demographics(episode), locationText].filter(Boolean).join(' · ')
  const canCheckAllergy = Boolean(api && typeof api.residents?.allergies === 'function')
  const riskFlags = summary?.riskFlags ?? []
  const visibleRiskFlags = riskFlags.slice(0, 2)
  const diagnosisText = summary?.primaryDiagnosisDisplay
    ? <span title={summary.primaryDiagnosisCode ? `${summary.primaryDiagnosisCode} ${summary.primaryDiagnosisDisplay}` : summary.primaryDiagnosisDisplay}>
      {summary.primaryDiagnosisDisplay}
    </span>
    : '待登记'
  const allergyNode = summary
    ? renderAllergyBadge(summary.allergyStatus, summary.allergySubstances)
    : canCheckAllergy && api
      ? <InpatientAllergyBadge api={api} residentId={episode.residentId} />
      : undefined
  const dietText = episode.dietCode || episode.dietCodeText
    ? dictionaryText(episode.dietCodeText, episode.dietCode, '')
    : ''

  return <div className="inpatient-patient-context" aria-label={`${episode.residentName}患者上下文`}>
    <div className="inpatient-context-primary">
      <div className="inpatient-context-primary__identity">
        <span className="inpatient-context-bed">{bedLabel(episode.bedNo)}</span>
        <strong className="inpatient-context-name">{episode.residentName}</strong>
        <span className="inpatient-context-meta">{identityMeta}</span>
        <span className="inpatient-patient-context__badges">
          <ConditionBadge episode={episode} />
          <span className="inpatient-context-tag">{dictionaryText(episode.nursingLevelCodeText, episode.nursingLevelCode, '护理级别未登记')}</span>
          <span className="inpatient-context-tag">{dictionaryText(episode.paymentMethodCodeText, episode.paymentMethodCode, '付费方式未登记')}</span>
          {visibleRiskFlags.map((flag) => <StatusBadge key={flag} tone="warning">{flag}</StatusBadge>)}
          {riskFlags.length > 2 && <Tooltip content={riskFlags.join('、')}>
            <StatusBadge tone="warning">+{riskFlags.length - 2}风险</StatusBadge>
          </Tooltip>}
        </span>
        <span className="inpatient-context-kv"><em>主诊断：</em>{diagnosisText}</span>
        {allergyNode && <span className="inpatient-context-kv"><em>过敏：</em>{allergyNode}</span>}
      </div>
      <div className="inpatient-patient-context__actions">
        {actions}
        {onBack && <Button size="sm" variant="text" onClick={onBack}><Icon name="arrow-left" />患者池</Button>}
      </div>
    </div>
    <dl className="inpatient-context-strip" aria-label="住院管理与财务摘要">
      <div><dt>住院号</dt><dd><CopyableIdentifier label="住院号" value={episode.episodeNo} /></dd></div>
      {episode.healthRecordNo && <div><dt>档案号</dt><dd><CopyableIdentifier label="健康档案号" value={episode.healthRecordNo} /></dd></div>}
      <div><dt>入院</dt><dd>{formatDate(episode.admittedAt)} · 第{inpatientDay(episode.admittedAt)}天</dd></div>
      <div><dt>主管医生</dt><dd>{episode.primaryPractitionerName || '未分配'}</dd></div>
      <div><dt>责任护士</dt><dd>{summary?.responsibleNurseName || '未分配'}</dd></div>
      {summary?.residentPhone && <div><dt>电话</dt><dd>{summary.residentPhone}</dd></div>}
      {dietText && <div><dt>饮食</dt><dd>{dietText}</dd></div>}
      {summary?.latestWeightKg != null && <div><dt>体重</dt><dd>{summary.latestWeightKg}kg</dd></div>}
      {summary && <div className="inpatient-context-strip__billing">
        <dt>费用</dt>
        <dd className={summary.arrears ? 'is-arrears' : ''}>
          <span>预交 {formatAmount(summary.depositAmount, 'CNY')}</span>
          <span>总费 {formatAmount(summary.totalChargeAmount, 'CNY')}</span>
          <span>余额 {formatAmount(summary.balanceAmount, 'CNY')}</span>
          {summary.arrears && <StatusBadge tone="danger">欠费</StatusBadge>}
        </dd>
      </div>}
    </dl>
  </div>
}

export function bedLabel(value?: string) {
  if (!value) return '未分床'
  return value.endsWith('床') ? value : `${value}床`
}

export function formatDate(value: string) {
  return formatDateTimeParts(new Date(value), { month: '2-digit', day: '2-digit' })
}

export function inpatientDay(value: string) {
  return Math.max(1, Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000) + 1)
}
