import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation } from 'react-router-dom'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import { age, formatTime, formatDateTimeParts } from '../../shared/format'
import type { RhnApi } from '../../shared/rhnApi'
import { Button, CellStack, DataTable, DescriptionList, EmptyState, Icon, ListItemButton, LoadingState, Panel, PanelHead,
  SearchField, Select, SelectableList, StatChips, StatusBadge, Tag, tableCellClass } from '../../shared/ui'
import { ListPage, MasterDetailPage } from '../../shared/ui/templates/PageTemplates'
import './inpatient-station.css'

export function useInpatientPatientSelection(api: RhnApi, clinicalContext: ClinicalContext,
  status: 'ACTIVE' | 'ALL' = 'ACTIVE', selectFirst = true) {
  const location = useLocation()
  const queryClient = useQueryClient()
  const handledEncounter = useRef('')
  const [keyword, setKeyword] = useState('')
  const [submittedKeyword, setSubmittedKeyword] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const bootstrap = useQuery({
    queryKey: ['inpatient-bootstrap', clinicalContext.organization.id, status, submittedKeyword],
    queryFn: () => api.inpatient.bootstrap(status, submittedKeyword),
  })
  const episodes = bootstrap.data?.episodes ?? []
  const selected = episodes.find((value) => value.id === selectedId) ?? (selectFirst ? episodes[0] : undefined)
  const requestedEncounterId = new URLSearchParams(location.search).get('encounterId') ?? ''

  useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id)
    if (!selected && selectedId) setSelectedId('')
  }, [selected, selectedId])

  useEffect(() => {
    if (!requestedEncounterId || handledEncounter.current === requestedEncounterId) return
    const requested = episodes.find((value) => value.encounterId === requestedEncounterId)
    if (!requested) return
    handledEncounter.current = requestedEncounterId
    setSelectedId(requested.id)
  }, [episodes, requestedEncounterId])

  useEffect(() => {
    setKeyword('')
    setSubmittedKeyword('')
    setSelectedId('')
    handledEncounter.current = ''
  }, [clinicalContext.organization.id, clinicalContext.department.id])

  const search = (event: FormEvent) => {
    event.preventDefault()
    setSubmittedKeyword(keyword.trim())
  }

  return {
    bootstrap,
    beds: bootstrap.data?.beds ?? [],
    episodes,
    keyword,
    selected,
    selectedId,
    setKeyword,
    setSelectedId,
    search,
    refresh: () => queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] }),
  }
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
        <span><strong>{selected.residentName}</strong><small>{selected.genderText ?? '未知'} · {
          selected.birthDate ? `${age(selected.birthDate)}岁` : '年龄未知'}</small></span>
        <span><b>{selected.bedNo ?? '未分床'}</b><small>{selected.wardName ?? selected.departmentName}</small></span>
        <span><b>{selected.episodeNo}</b><small>{formatTime(selected.admittedAt)} 入院</small></span>
        <StatusBadge tone={selected.status === 'ADMITTED' ? 'success' : 'neutral'}>
          {selected.status === 'ADMITTED' ? '在院' : '已出院'}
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
}

function isCondition(episode: InpatientEpisode, code: 'CRITICAL' | 'URGENT') {
  return episode.conditionCode === code
}

function demographics(episode: InpatientEpisode) {
  return `${episode.genderText ?? '未知'} · ${episode.birthDate ? `${age(episode.birthDate)}岁` : '年龄未知'}`
}

/** 危重 > 急症 > 其他；同级保持接口顺序。 */
function conditionRank(episode: InpatientEpisode) {
  return isCondition(episode, 'CRITICAL') ? 0 : isCondition(episode, 'URGENT') ? 1 : 2
}

function ConditionBadge({ episode }: { episode: InpatientEpisode }) {
  if (!episode.conditionCode || episode.conditionCode === 'GENERAL') return null
  return <StatusBadge tone={isCondition(episode, 'CRITICAL') ? 'danger' : 'warning'}>
    {conditionLabel(episode.conditionCode)}
  </StatusBadge>
}

/** 未选患者时的患者池：紧凑列表，危重/急症优先，点击行或“进入”按钮进入工作区。 */
export function InpatientPatientPool({ title, eyebrow, description, feedback, episodes, keyword, loading, onKeywordChange,
  onSearch, onSelect, summary, footer }: StationPageProps & {
  episodes: InpatientEpisode[]
  keyword: string
  loading: boolean
  onKeywordChange: (value: string) => void
  onSearch: (event: FormEvent) => void
  onSelect: (value: string) => void
  /** 附加在统计胶囊之后的病区统计。 */
  summary?: ReactNode
  /** 列表下方的固定区（如护士站床位管理）。 */
  footer?: ReactNode
}) {
  const sorted = [...episodes].sort((left, right) => conditionRank(left) - conditionRank(right))
  const critical = episodes.filter((value) => isCondition(value, 'CRITICAL')).length
  const urgent = episodes.filter((value) => isCondition(value, 'URGENT')).length
  const keyCare = episodes.filter((value) => ['SPECIAL', 'LEVEL_I'].includes(value.nursingLevelCode ?? '')).length

  return <ListPage title={title} eyebrow={eyebrow} description={description} feedback={feedback}
    resetScrollKey={keyword} footer={footer}
    filters={<>
      <form onSubmit={onSearch} className="ui-query-filters__group inpatient-pool-search">
        <SearchField label="搜索在院患者" value={keyword} onChange={onKeywordChange}
          placeholder="住院号 / 床号 / 姓名，回车查询" />
        <Button type="submit" variant="secondary">定位患者</Button>
      </form>
      <StatChips items={[
        { label: '在院', value: episodes.length },
        { label: '危重', value: critical, tone: critical ? 'danger' : undefined },
        { label: '急症', value: urgent, tone: urgent ? 'warning' : undefined },
        { label: '重点护理', value: keyCare },
      ]} />
      {summary}
    </>}>
    {loading ? <LoadingState label="正在加载病区患者…" /> : sorted.length === 0
      ? <EmptyState icon="clinical" title="当前没有在院患者" copy="完成入院登记后，患者会进入医生站和护士站。" />
      : <DataTable aria-label="在院患者">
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
      </DataTable>}
  </ListPage>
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
    <td>{nursingLevelLabel(episode.nursingLevelCode)}</td>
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

/** 选中患者后的工作区：左侧窄患者列表 + 右侧（患者上下文条、一级页签、填满剩余高度的页签内容）。 */
export function InpatientStationPatientWorkspace({ title, eyebrow, description, feedback, episodes, selected, selectedId,
  keyword, loading, onKeywordChange, onSearch, onSelect, onBack, actions, tabs, children }: StationPageProps & {
  episodes: InpatientEpisode[]
  selected: InpatientEpisode
  selectedId: string
  keyword: string
  loading: boolean
  onKeywordChange: (value: string) => void
  onSearch: (event: FormEvent) => void
  onSelect: (value: string) => void
  onBack: () => void
  actions?: ReactNode
  /** 一级工作区页签（Tabs variant="workspace"），固定在上下文条下方。 */
  tabs?: ReactNode
  /** 页签内容，用 InpatientStationTabPanel 包裹。 */
  children: ReactNode
}) {
  return <MasterDetailPage title={title} eyebrow={eyebrow}
    description={description ?? `正在处理 ${selected.bedNo ?? '未分床'} · ${selected.residentName}`}
    feedback={feedback}
    navigationLabel="在院患者列表" navigationResetScrollKey={keyword}
    navigationHeader={<>
      <PanelHead title="在院患者" meta={`${episodes.length} 位`} />
      <form onSubmit={onSearch} className="inpatient-rail-search">
        <SearchField label="筛选在院患者" value={keyword} onChange={onKeywordChange} placeholder="床号 / 姓名" />
      </form>
    </>}
    navigation={loading ? <LoadingState label="加载患者…" /> : episodes.length === 0
      ? <EmptyState icon="clinical" size="compact" title="没有匹配的患者" />
      : <SelectableList label="在院患者" className="inpatient-rail-list">
        {episodes.map((episode) => <ListItemButton key={episode.id} selected={episode.id === selectedId}
          title={bedLabel(episode.bedNo)} badge={<ConditionBadge episode={episode} />}
          meta={`${episode.residentName} · ${demographics(episode)}`}
          onSelect={() => onSelect(episode.id)} />)}
      </SelectableList>}
    detailLabel={`${title}患者工作区`} detailScroll="content" detailResetScrollKey={selectedId}
    detailHeader={<>
      <PatientContextBar episode={selected} actions={actions} onBack={onBack} />
      {tabs}
    </>}>
    {children}
  </MasterDetailPage>
}

/**
 * 一级页签的内容容器：占满页签下方的剩余高度，默认由它自身滚动。
 * `fill` 用于内容自带 WorkspaceColumns / WorkspacePane / TableShell 的页签：容器本身不滚动，只提供纵向 flex 高度链。
 */
export function InpatientStationTabPanel({ id, fill = false, children }: { id: string; fill?: boolean; children: ReactNode }) {
  return <div className={`inpatient-station-tabpanel ${fill ? 'is-fill' : ''}`.trim()} role="tabpanel" id={id}>{children}</div>
}

/**
 * 住院患者上下文条（一行）：姓名性别年龄、病情/护理级别/付费方式徽标、床号/住院号/病区/入院信息、
 * 操作区与返回患者池。医生站、护士站及后续住院工作区复用。
 */
export function PatientContextBar({ episode, actions, onBack }: {
  episode: InpatientEpisode
  actions?: ReactNode
  onBack?: () => void
}) {
  return <section className="inpatient-patient-context" aria-label={`${episode.residentName}患者上下文`}>
    {onBack && <Button size="sm" variant="text" onClick={onBack}><Icon name="arrow-left" />患者池</Button>}
    <div className="inpatient-patient-context__identity">
      <h2>{episode.residentName}</h2>
      <small>{demographics(episode)}</small>
    </div>
    <div className="inpatient-patient-context__badges">
      <StatusBadge tone="info">{paymentLabel(episode.paymentMethodCode)}</StatusBadge>
      <ConditionBadge episode={episode} />
      <StatusBadge tone="neutral">{nursingLevelLabel(episode.nursingLevelCode)}</StatusBadge>
    </div>
    <DescriptionList variant="plain" columns={4} className="inpatient-patient-context__facts" items={[
      { label: '床号', value: bedLabel(episode.bedNo) },
      { label: '住院号', value: episode.episodeNo },
      { label: '病区', value: episode.wardName ?? episode.departmentName },
      { label: '入院', value: `${formatDate(episode.admittedAt)} · 第${inpatientDay(episode.admittedAt)}天` },
    ]} />
    {actions && <div className="inpatient-patient-context__actions">{actions}</div>}
  </section>
}

function bedLabel(value?: string) {
  if (!value) return '未分床'
  return value.endsWith('床') ? value : `${value}床`
}

function nursingLevelLabel(value?: string) {
  const labels: Record<string, string> = {
    SPECIAL: '特级护理', LEVEL_I: '一级护理', LEVEL_II: '二级护理', LEVEL_III: '三级护理',
  }
  return labels[value ?? ''] ?? '护理级别未登记'
}

function conditionLabel(value: NonNullable<InpatientEpisode['conditionCode']>) {
  return ({ GENERAL: '一般', URGENT: '急症', CRITICAL: '危重' } as const)[value]
}

function paymentLabel(value?: InpatientEpisode['paymentMethodCode']) {
  const labels: Record<NonNullable<InpatientEpisode['paymentMethodCode']>, string> = {
    SELF_PAY: '自费', BASIC_MEDICAL_INSURANCE: '基本医保', COMMERCIAL_INSURANCE: '商业保险', OTHER: '其他支付',
  }
  return value ? labels[value] ?? value : '付费方式未登记'
}

function formatDate(value: string) {
  return formatDateTimeParts(new Date(value), { month: '2-digit', day: '2-digit' })
}

function inpatientDay(value: string) {
  return Math.max(1, Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000) + 1)
}
