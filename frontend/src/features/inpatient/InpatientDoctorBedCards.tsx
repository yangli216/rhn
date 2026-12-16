import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { IconLayoutGrid } from '@tabler/icons-react'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { InpatientEpisode, InpatientStationPatientSummary } from '../../shared/api/inpatientApi'
import { businessToday, isoToBusinessWallTime } from '../../shared/businessTime'
import { dictionaryText } from '../../shared/presentation'
import {
  Button, CellStack, DataTable, EmptyState, FilterToolbar, Icon, IconActionButton, LoadingState, Panel,
  SearchField, SegmentedControl, Select, StatusBadge, StatusFooterBar, TableShell, Tag, ToolbarSlot, tableCellClass,
} from '../../shared/ui'
import {
  ClinicalBedCard,
  ClinicalBedCardGrid,
  ClinicalCardBadge,
  type ClinicalBedCardTone,
  nursingLevelBadge,
  patientAvatarKind,
} from './ClinicalBedCard'
import {
  ConditionBadge, bedLabel, conditionRank, demographics, formatDate, inpatientDay, isCondition,
} from './InpatientStationShared'
import './inpatient-doctor.css'

type DeptScope = 'ALL' | 'DEPT'
type CardQuickFilter = 'ALL' | 'CRITICAL_URGENT' | 'KEY_CARE' | 'DRAFT' | 'ARREARS' | 'TODAY'
type ViewMode = 'CARDS' | 'LIST'

export function InpatientDoctorBedCards({
  clinicalContext,
  episodes,
  summariesByEpisode,
  wardControl,
  keyword,
  loading,
  onKeywordChange,
  onSearch,
  onSelect,
}: {
  clinicalContext: ClinicalContext
  episodes: InpatientEpisode[]
  summariesByEpisode: Map<string, InpatientStationPatientSummary>
  wardControl?: ReactNode
  keyword: string
  loading: boolean
  onKeywordChange: (value: string) => void
  onSearch: (event: FormEvent) => void
  onSelect: (episodeId: string) => void
}) {
  const [deptScope, setDeptScope] = useState<DeptScope>('ALL')
  const [quickFilter, setQuickFilter] = useState<CardQuickFilter>('ALL')
  const [doctorId, setDoctorId] = useState('')
  const [viewMode, setViewMode] = useState<ViewMode>('CARDS')

  const today = businessToday()
  const doctorOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const ep of episodes) {
      if (ep.primaryPractitionerId && ep.primaryPractitionerName) {
        map.set(ep.primaryPractitionerId, ep.primaryPractitionerName)
      }
    }
    return [
      { value: '', label: '全部主管医生' },
      ...[...map.entries()].map(([value, label]) => ({ value, label })),
    ]
  }, [episodes])

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLowerCase()
    const list = episodes.filter((ep) => {
      if (deptScope === 'DEPT' && ep.admissionDepartmentId && ep.admissionDepartmentId !== clinicalContext.department.id) {
        return false
      }
      if (doctorId && ep.primaryPractitionerId !== doctorId) {
        return false
      }
      if (needle && ![ep.episodeNo, ep.residentName, ep.bedNo, ep.healthRecordNo]
        .some((text) => text?.toLowerCase().includes(needle))) {
        return false
      }
      const summary = summariesByEpisode.get(ep.id)
      if (quickFilter === 'CRITICAL_URGENT') return isCondition(ep, 'CRITICAL') || isCondition(ep, 'URGENT')
      if (quickFilter === 'KEY_CARE') return ['SPECIAL', 'LEVEL_I'].includes(ep.nursingLevelCode ?? '')
      if (quickFilter === 'DRAFT') return (summary?.draftOrderCount ?? 0) > 0
      if (quickFilter === 'ARREARS') return Boolean(summary?.arrears)
      if (quickFilter === 'TODAY') return isoToBusinessWallTime(ep.admittedAt).slice(0, 10) === today
      return true
    })
    return [...list].sort((left, right) => conditionRank(left) - conditionRank(right))
  }, [clinicalContext.department.id, deptScope, doctorId, episodes, keyword, quickFilter, summariesByEpisode, today])

  const counts = useMemo(() => {
    let critical = 0
    let draft = 0
    let arrears = 0
    for (const ep of episodes) {
      if (isCondition(ep, 'CRITICAL') || isCondition(ep, 'URGENT')) critical += 1
      const summary = summariesByEpisode.get(ep.id)
      if ((summary?.draftOrderCount ?? 0) > 0) draft += 1
      if (summary?.arrears) arrears += 1
    }
    return { critical, draft, arrears }
  }, [episodes, summariesByEpisode])

  return <div className="inpatient-doctor-bed-view" aria-label="医生站床位卡片">
    <FilterToolbar
      label="床位卡片筛选"
      left={<>
        {wardControl}
        <SegmentedControl<DeptScope>
          label="科室范围"
          value={deptScope}
          onChange={setDeptScope}
          items={[
            { value: 'ALL', label: '全范围' },
            { value: 'DEPT', label: '本科室' },
          ]}
        />
        <SegmentedControl<CardQuickFilter>
          label="患者筛选"
          value={quickFilter}
          onChange={setQuickFilter}
          items={[
            { value: 'ALL', label: '全部' },
            { value: 'CRITICAL_URGENT', label: '危重急症' },
            { value: 'KEY_CARE', label: '重点护理' },
            { value: 'DRAFT', label: '待签署' },
            { value: 'ARREARS', label: '欠费' },
            { value: 'TODAY', label: '今日入院' },
          ]}
        />
      </>}
      right={<>
        {doctorOptions.length > 1 && (
          <ToolbarSlot width="sm">
            <Select
              size="sm"
              aria-label="筛选主管医生"
              value={doctorId}
              clearable={false}
              searchable={false}
              options={doctorOptions}
              onChange={setDoctorId}
            />
          </ToolbarSlot>
        )}
        <form onSubmit={onSearch} className="inpatient-doctor-search-form">
          <ToolbarSlot width="md">
            <SearchField size="sm" label="搜索在院患者" value={keyword} onChange={onKeywordChange} placeholder="床号 / 姓名 / 住院号" />
          </ToolbarSlot>
          <Button type="submit" size="sm" variant="secondary">查询</Button>
        </form>
        <SegmentedControl<ViewMode>
          label="视图切换"
          value={viewMode}
          onChange={setViewMode}
          items={[
            { value: 'CARDS', label: '卡片' },
            { value: 'LIST', label: '列表' },
          ]}
        />
      </>}
    />
    <div className={`inpatient-doctor-bed-view__canvas${!loading && filtered.length > 0 && viewMode === 'LIST' ? ' is-surface' : ''}`}>
      {loading ? <LoadingState label="正在加载病区患者…" /> : filtered.length === 0 ? (
        <Panel className="inpatient-doctor-surface-panel">
          <EmptyState
            icon="clinical"
            title={episodes.length === 0 ? '当前没有在院患者' : '当前筛选下没有匹配患者'}
            copy={episodes.length === 0 ? '完成入院登记后，患者会进入医生工作区。' : '请调整筛选条件或清空搜索关键词。'}
            action={quickFilter !== 'ALL' || deptScope !== 'ALL' || doctorId || keyword
              ? <Button size="sm" variant="secondary" onClick={() => {
                setDeptScope('ALL')
                setQuickFilter('ALL')
                setDoctorId('')
                onKeywordChange('')
              }}>重置筛选</Button>
              : undefined}
          />
        </Panel>
      ) : viewMode === 'CARDS' ? (
        <ClinicalBedCardGrid label="在院患者床位卡片">
          {filtered.map((episode) => (
            <DoctorPatientCard
              key={episode.id}
              episode={episode}
              summary={summariesByEpisode.get(episode.id)}
              onSelect={() => onSelect(episode.id)}
            />
          ))}
        </ClinicalBedCardGrid>
      ) : (
        <TableShell scrollLabel="在院患者">
          <DataTable aria-label="在院患者">
            <thead>
              <tr>
                <th scope="col">床号</th>
                <th scope="col">患者</th>
                <th scope="col">住院号</th>
                <th scope="col">主诊断</th>
                <th scope="col">主管医生</th>
                <th scope="col">入院 / 天数</th>
                <th scope="col">护理 / 病情</th>
                <th scope="col" className={tableCellClass('status')}>提醒</th>
                <th scope="col" className={tableCellClass('actions')}>操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((episode) => {
                const summary = summariesByEpisode.get(episode.id)
                const rowTone = isCondition(episode, 'CRITICAL') ? 'is-critical'
                  : isCondition(episode, 'URGENT') ? 'is-urgent' : ''
                return <tr key={episode.id} className={`inpatient-pool-row ${rowTone}`.trim()} onClick={() => onSelect(episode.id)}>
                  <td><strong>{bedLabel(episode.bedNo)}</strong></td>
                  <td><CellStack primary={episode.residentName} secondary={demographics(episode)} /></td>
                  <td><Tag mono>{episode.episodeNo}</Tag></td>
                  <td>{summary?.primaryDiagnosisDisplay || '待登记'}</td>
                  <td>{episode.primaryPractitionerName || '未分配'}</td>
                  <td><CellStack primary={formatDate(episode.admittedAt)} secondary={`第${inpatientDay(episode.admittedAt)}天`} /></td>
                  <td>
                    <span className="inpatient-pool-badges">
                      <StatusBadge tone="neutral">{dictionaryText(episode.nursingLevelCodeText, episode.nursingLevelCode, '常规护理')}</StatusBadge>
                      <ConditionBadge episode={episode} />
                    </span>
                  </td>
                  <td className={tableCellClass('status')}>
                    <SummaryBadges summary={summary} />
                  </td>
                  <td className={tableCellClass('actions')}>
                    <Button size="sm" variant="text" onClick={(event) => { event.stopPropagation(); onSelect(episode.id) }}
                      aria-label={`进入${bedLabel(episode.bedNo)}${episode.residentName}的住院工作区`}>进入</Button>
                  </td>
                </tr>
              })}
            </tbody>
          </DataTable>
        </TableShell>
      )}
    </div>
    <StatusFooterBar
      label="在院患者统计"
      items={[
        { label: '共', value: `${filtered.length} 位` },
        { label: '危重/急症', value: counts.critical, separatorBefore: true, tone: counts.critical > 0 ? 'warning' : 'default' },
        { label: '待签署', value: counts.draft, tone: counts.draft > 0 ? 'info' : 'default' },
        { label: '欠费', value: counts.arrears, tone: counts.arrears > 0 ? 'danger' : 'default' },
      ]}
    />
  </div>
}

function formatDateTimeCompact(iso?: string) {
  if (!iso) return '—'
  const wall = isoToBusinessWallTime(iso)
  if (!wall) return formatDate(iso)
  return wall.replace('T', ' ').slice(0, 16)
}

function DoctorPatientCard({
  episode,
  summary,
  onSelect,
}: {
  episode: InpatientEpisode
  summary?: InpatientStationPatientSummary
  onSelect: () => void
}) {
  const tone: ClinicalBedCardTone = isCondition(episode, 'CRITICAL') ? 'critical'
    : isCondition(episode, 'URGENT') ? 'urgent' : 'default'
  const allergyText = summary?.allergyStatus === 'ALLERGY' && summary.allergySubstances.length > 0
    ? summary.allergySubstances.join('、') : ''
  const diagnosis = summary?.primaryDiagnosisDisplay || '待登记诊断'
  const doctorName = episode.primaryPractitionerName || '未分配'
  const wardText = episode.wardName ?? episode.departmentName
  const nursingText = dictionaryText(episode.nursingLevelCodeText, episode.nursingLevelCode, '常规护理')
  const nursingBadge = nursingLevelBadge(episode.nursingLevelCode, nursingText)
  const conditionCritical = isCondition(episode, 'CRITICAL')
  const conditionUrgent = isCondition(episode, 'URGENT')

  return (
    <ClinicalBedCard
      avatar={patientAvatarKind(episode.gender, episode.genderText)}
      bedNo={bedLabel(episode.bedNo)}
      bedMeta={dictionaryText(episode.paymentMethodCodeText, episode.paymentMethodCode, '自费')}
      title={episode.residentName}
      subtitle={`${demographics(episode).replace(' · ', ' ')} ${episode.episodeNo}`}
      tone={tone}
      onClick={onSelect}
      fields={[
        {
          label: '医生',
          value: doctorName,
          extra: wardText,
          title: `${doctorName} · ${wardText}`,
        },
        {
          label: '入院',
          value: formatDateTimeCompact(episode.admittedAt),
          extra: `${inpatientDay(episode.admittedAt)}天`,
        },
        { label: '诊断', value: diagnosis, title: diagnosis },
      ]}
      badges={<>
        <ClinicalCardBadge {...nursingBadge} />
        {conditionCritical && <ClinicalCardBadge symbol="危" tone="danger" label="病危患者" />}
        {!conditionCritical && conditionUrgent && <ClinicalCardBadge symbol="急" tone="warning" label="急症患者" />}
        {allergyText && <ClinicalCardBadge symbol="敏" tone="danger" label={`已知过敏：${allergyText}`} />}
        {summary?.arrears && <ClinicalCardBadge symbol="欠" tone="violet" label="费用欠费" />}
        {summary && summary.draftOrderCount > 0 && (
          <ClinicalCardBadge symbol="签" tone="info" label={`待签署草稿 ${summary.draftOrderCount} 条`} />
        )}
        {summary && summary.pendingVerificationOrderCount > 0 && (
          <ClinicalCardBadge symbol="核" tone="warning" label={`待复核医嘱 ${summary.pendingVerificationOrderCount} 条`} />
        )}
        {summary && summary.riskFlags.length > 0 && (
          <ClinicalCardBadge symbol={<Icon name="warning" />} tone="danger" label={`风险提示：${summary.riskFlags.join('、')}`} />
        )}
      </>}
      actions={(
        <IconActionButton
          label={`进入${bedLabel(episode.bedNo)}${episode.residentName}的住院工作区`}
          title="进入患者工作区"
          icon={<IconLayoutGrid aria-hidden="true" />}
          onClick={(event) => { event.stopPropagation(); onSelect() }}
        />
      )}
    />
  )
}

function SummaryBadges({ summary }: { summary?: InpatientStationPatientSummary }) {
  if (!summary) return <span>—</span>
  const hasAny = summary.draftOrderCount > 0 || summary.pendingVerificationOrderCount > 0
    || summary.arrears || summary.riskFlags.length > 0
  if (!hasAny) return <span>正常</span>
  return <span className="inpatient-pool-badges">
    {summary.draftOrderCount > 0 && <StatusBadge tone="info">草稿 {summary.draftOrderCount}</StatusBadge>}
    {summary.pendingVerificationOrderCount > 0 && <StatusBadge tone="warning">待复核 {summary.pendingVerificationOrderCount}</StatusBadge>}
    {summary.arrears && <StatusBadge tone="danger">欠费</StatusBadge>}
    {summary.riskFlags.slice(0, 1).map((flag) => <StatusBadge key={flag} tone="warning">{flag}</StatusBadge>)}
  </span>
}
