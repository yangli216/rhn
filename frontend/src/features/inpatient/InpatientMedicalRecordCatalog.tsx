import { useMemo, useState } from 'react'
import type { ClinicalDocument, ClinicalDocumentType } from '../../shared/api/clinicalDocumentsApi'
import {
  clinicalDocumentDirectoryStatusPresentation,
  clinicalDocumentReviewPresentation,
} from '../../shared/presentation'
import { formatDateTimeParts } from '../../shared/format'
import {
  EmptyState, Icon, IconActionButton, ListItemButton, PanelHead, Panel, SearchField,
  SegmentedControl, SelectableList, StatusBadge,
} from '../../shared/ui'
import { WorkspacePane } from '../../shared/ui/templates/PageTemplates'
import { inpatientDocumentCategories } from './InpatientMedicalRecordTemplates'

const PROGRESS_TIMELINE_CATEGORIES = new Set(['PROGRESS', 'COLLABORATION'])

export function mostRecentFirst(left: ClinicalDocument, right: ClinicalDocument) {
  return Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
}

export function formatRecordTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : formatDateTimeParts(date, {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

function structuredBusinessTimeRaw(document: ClinicalDocument): string | undefined {
  const structured = (document.content as { structuredValues?: Record<string, unknown> } | undefined)?.structuredValues
  if (!structured || typeof structured !== 'object') return undefined
  for (const key of ['recordedAt', 'rescueStartedAt', 'requestedAt', 'deathAt']) {
    const value = structured[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

/** 病程时间线排序用的业务时间戳：优先取文书内记录/发生时间，缺失时回退创建时间。 */
export function documentBusinessTimestamp(document: ClinicalDocument): number {
  const raw = structuredBusinessTimeRaw(document)
  if (raw) {
    const normalized = /^\d{4}-\d{2}-\d{2}$/.test(raw)
      ? `${raw}T00:00:00+08:00`
      : /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(raw)
        ? `${raw.replace(' ', 'T')}+08:00`
        : raw
    const parsed = Date.parse(normalized)
    if (!Number.isNaN(parsed)) return parsed
  }
  return Date.parse(document.createdAt)
}

export function formatDocumentBusinessTime(document: ClinicalDocument): string {
  const raw = structuredBusinessTimeRaw(document)
  if (raw) return raw
  return formatRecordTime(document.createdAt)
}

export interface DocumentTypeGroup {
  value: string
  label: string
  types: ClinicalDocumentType[]
}

/** 按住院文书类别分组；类别顺序来自前端类别表，服务端新增的未知类别排在最后。 */
export function groupDocumentTypes(types: ClinicalDocumentType[]): DocumentTypeGroup[] {
  const known: string[] = inpatientDocumentCategories.map((category) => category.value)
  const groups: DocumentTypeGroup[] = inpatientDocumentCategories
    .map((category) => ({ value: category.value as string, label: category.label,
      types: types.filter((item) => item.category === category.value) }))
    .filter((group) => group.types.length > 0)
  const unknown = [...new Set(types.map((item) => item.category).filter((category) => !known.includes(category)))]
  return [...groups, ...unknown.map((category) => ({
    value: category, label: category, types: types.filter((item) => item.category === category),
  }))]
}

export function InpatientMedicalRecordCatalog({ groups, documents, selectedTypeCode, selectedDocumentId, creating,
  locked, readOnly, collapsed, requiredDocumentCodes, onToggleCollapsed, onSelectType, onSelectInstance, onCreate }: {
  groups: DocumentTypeGroup[]
  documents: ClinicalDocument[]
  selectedTypeCode?: string
  selectedDocumentId?: string
  /** 当前正在书写尚未保存的新实例所属类型。 */
  creating: boolean
  /** 有未保存修改时锁定目录，避免丢失草稿。 */
  locked: boolean
  readOnly: boolean
  collapsed: boolean
  /** 当前出院转归（如死亡）下标记为“应写”的文书类型编码集合。 */
  requiredDocumentCodes?: ReadonlySet<string>
  onToggleCollapsed: () => void
  onSelectType: (code: string) => void
  onSelectInstance: (code: string, documentId: string) => void
  onCreate: (code: string) => void
}) {
  const [keyword, setKeyword] = useState('')
  const [viewMode, setViewMode] = useState<'catalog' | 'timeline'>('catalog')
  const written = documents.length
  const typesByCode = useMemo(() => {
    const map = new Map<string, ClinicalDocumentType>()
    for (const group of groups) {
      for (const item of group.types) map.set(item.code, item)
    }
    return map
  }, [groups])
  const documentsOf = (code: string) => documents.filter((item) => item.documentType === code).sort(mostRecentFirst)
  const visibleGroups = useMemo(() => {
    const text = keyword.trim().toLowerCase()
    return groups
      .map((group) => ({
        ...group,
        types: group.types.filter((item) => {
          const hasDocs = documents.some((doc) => doc.documentType === item.code)
          if (item.selectable === false && !hasDocs) return false
          return !text || item.name.toLowerCase().includes(text)
        }),
      }))
      .filter((group) => group.types.length > 0)
  }, [groups, documents, keyword])

  const timelineDocuments = useMemo(() => {
    const text = keyword.trim().toLowerCase()
    return documents
      .filter((doc) => {
        const type = typesByCode.get(doc.documentType)
        if (!type || !PROGRESS_TIMELINE_CATEGORIES.has(type.category)) return false
        if (!text) return true
        return type.name.toLowerCase().includes(text) || doc.title.toLowerCase().includes(text)
      })
      .sort((left, right) => {
        const delta = documentBusinessTimestamp(left) - documentBusinessTimestamp(right)
        return delta !== 0 ? delta : Date.parse(left.createdAt) - Date.parse(right.createdAt)
      })
  }, [documents, typesByCode, keyword])

  const requiredSummary = useMemo(() => {
    if (!requiredDocumentCodes || requiredDocumentCodes.size === 0) return undefined
    let signedCount = 0
    for (const code of requiredDocumentCodes) {
      if (documents.some((doc) => doc.documentType === code && doc.status === 'SIGNED')) signedCount += 1
    }
    return `应写 ${signedCount}/${requiredDocumentCodes.size}`
  }, [requiredDocumentCodes, documents])

  if (collapsed) {
    return <Panel className="inpatient-record-workspace__rail" aria-label="文书目录（已折叠）">
      <IconActionButton label="展开文书目录" icon={<Icon name="chevron-right" />} onClick={onToggleCollapsed} />
      <span className="inpatient-record-workspace__rail-count" title={`已书写 ${written} 份`}>{written}</span>
    </Panel>
  }

  return <WorkspacePane label="文书目录" className="inpatient-record-workspace__catalog"
    header={<>
      <PanelHead title="文书目录" meta={requiredSummary ? `已书写 ${written} 份 · ${requiredSummary}` : `已书写 ${written} 份`}
        actions={<IconActionButton label="折叠文书目录" icon={<Icon name="chevron-left" />} onClick={onToggleCollapsed} />} />
      <div className="inpatient-record-workspace__mode">
        <SegmentedControl label="病历目录视图" value={viewMode} onChange={setViewMode} items={[
          { value: 'catalog', label: '按类型' },
          { value: 'timeline', label: '病程时间线', meta: String(timelineDocuments.length) },
        ]} />
      </div>
      <div className="inpatient-record-workspace__search">
        <SearchField size="sm" label="搜索文书类型" placeholder={viewMode === 'timeline' ? '搜索病程文书' : '搜索文书类型'}
          value={keyword} onChange={setKeyword} />
      </div>
    </>}>
    {viewMode === 'timeline'
      ? (timelineDocuments.length === 0
        ? <EmptyState icon="clinical" title="暂无病程类文书"
          copy="书写首次病程、日常病程、上级医师查房、阶段小结、抢救、交接班或转科记录后，将按业务时间自动汇总在此。" />
        : <SelectableList label="病程时间线">
          {timelineDocuments.map((instance) => {
            const type = typesByCode.get(instance.documentType)
            const status = clinicalDocumentDirectoryStatusPresentation(instance)
            const review = clinicalDocumentReviewPresentation(instance)
            const timeLabel = formatDocumentBusinessTime(instance)
            const metaText = review ? `${timeLabel} · ${review.label}` : timeLabel
            return <ListItemButton plain key={instance.id} title={type?.name ?? instance.title}
              hint={`${type?.name ?? instance.title} · ${timeLabel}`}
              selected={!creating && selectedDocumentId === instance.id}
              disabled={locked && selectedDocumentId !== instance.id}
              badge={<StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
              meta={metaText}
              onSelect={() => {
                if (type?.multiInstance) onSelectInstance(instance.documentType, instance.id)
                else onSelectType(instance.documentType)
              }} />
          })}
        </SelectableList>)
      : visibleGroups.length === 0
        ? <EmptyState icon="search" title="没有匹配的文书类型" copy="请调整搜索关键词。" />
        : <SelectableList label="文书类型目录">
          {visibleGroups.map((group) => {
            const count = group.types.reduce((sum, item) => sum + documentsOf(item.code).length, 0)
            return <section key={group.value} className="inpatient-record-catalog__group" aria-label={group.label}>
              <PanelHead level="section" title={group.label} meta={count > 0 ? `${count}份` : undefined} />
              {group.types.map((item) => {
                const existing = documentsOf(item.code)
                const isRequired = Boolean(requiredDocumentCodes?.has(item.code))
                if (!item.multiInstance) {
                  const latest = existing[0]
                  const status = clinicalDocumentDirectoryStatusPresentation(latest)
                  const badge = isRequired && latest?.status !== 'SIGNED'
                    ? <span className="inpatient-record-catalog__badges">
                      <StatusBadge tone="warning">应写</StatusBadge>
                      <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                    </span>
                    : isRequired
                      ? <span className="inpatient-record-catalog__badges">
                        <StatusBadge tone="neutral">应写</StatusBadge>
                        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                      </span>
                      : <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                  return <ListItemButton plain key={item.code} title={item.name} hint={item.name}
                    selected={selectedTypeCode === item.code} disabled={locked && selectedTypeCode !== item.code}
                    badge={badge}
                    meta={latest ? formatRecordTime(latest.updatedAt) : undefined}
                    onSelect={() => onSelectType(item.code)} />
                }
                const isCurrentType = selectedTypeCode === item.code
                return <div key={item.code} className="inpatient-record-catalog__type">
                  <div className="inpatient-record-catalog__type-head">
                    <strong title={item.name}>{item.name}</strong>
                    {existing.length > 0 && <small>{existing.length} 份</small>}
                    {!readOnly && item.selectable !== false && <IconActionButton label={`新建${item.name}`}
                      icon={<Icon name="add" />} disabled={locked} onClick={() => onCreate(item.code)} />}
                  </div>
                  {(existing.length > 0 || (isCurrentType && creating)) && <div className="inpatient-record-catalog__instances">
                    {isCurrentType && creating && <ListItemButton plain title="新文书（未保存）" selected
                      badge={<StatusBadge tone="neutral">未创建</StatusBadge>} onSelect={() => undefined} />}
                    {existing.map((instance) => {
                      const status = clinicalDocumentDirectoryStatusPresentation(instance)
                      const sequence = existing.filter((other) => Date.parse(other.createdAt) <= Date.parse(instance.createdAt)).length
                      return <ListItemButton plain key={instance.id} title={`第 ${sequence} 份 · ${formatRecordTime(instance.createdAt)}`}
                        selected={isCurrentType && !creating && selectedDocumentId === instance.id}
                        disabled={locked && !(isCurrentType && !creating && selectedDocumentId === instance.id)}
                        badge={<StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
                        meta={formatRecordTime(instance.updatedAt)}
                        onSelect={() => onSelectInstance(item.code, instance.id)} />
                    })}
                  </div>}
                </div>
              })}
            </section>
          })}
        </SelectableList>}
  </WorkspacePane>
}
