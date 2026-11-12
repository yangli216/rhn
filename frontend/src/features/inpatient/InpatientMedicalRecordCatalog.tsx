import { useMemo, useState } from 'react'
import type { ClinicalDocument, ClinicalDocumentType } from '../../shared/api/clinicalDocumentsApi'
import { clinicalDocumentDirectoryStatusPresentation } from '../../shared/presentation'
import { formatDateTimeParts } from '../../shared/format'
import {
  EmptyState, Icon, IconActionButton, ListItemButton, PanelHead, Panel, SearchField, SelectableList, StatusBadge,
} from '../../shared/ui'
import { WorkspacePane } from '../../shared/ui/templates/PageTemplates'
import { inpatientDocumentCategories } from './InpatientMedicalRecordTemplates'

export function mostRecentFirst(left: ClinicalDocument, right: ClinicalDocument) {
  return Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
}

export function formatRecordTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : formatDateTimeParts(date, {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  })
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
  locked, readOnly, collapsed, onToggleCollapsed, onSelectType, onSelectInstance, onCreate }: {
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
  onToggleCollapsed: () => void
  onSelectType: (code: string) => void
  onSelectInstance: (code: string, documentId: string) => void
  onCreate: (code: string) => void
}) {
  const [keyword, setKeyword] = useState('')
  const written = documents.length
  const visibleGroups = useMemo(() => {
    const text = keyword.trim().toLowerCase()
    return groups
      .map((group) => ({ ...group, types: group.types.filter((item) => !text || item.name.toLowerCase().includes(text)) }))
      .filter((group) => group.types.length > 0)
  }, [groups, keyword])
  const documentsOf = (code: string) => documents.filter((item) => item.documentType === code).sort(mostRecentFirst)

  if (collapsed) {
    return <Panel className="inpatient-record-workspace__rail" aria-label="文书目录（已折叠）">
      <IconActionButton label="展开文书目录" icon={<Icon name="chevron-right" />} onClick={onToggleCollapsed} />
      <span className="inpatient-record-workspace__rail-count" title={`已书写 ${written} 份`}>{written}</span>
    </Panel>
  }

  return <WorkspacePane label="文书目录" className="inpatient-record-workspace__catalog"
    header={<>
      <PanelHead title="文书目录" meta={`已书写 ${written} 份`}
        actions={<IconActionButton label="折叠文书目录" icon={<Icon name="chevron-left" />} onClick={onToggleCollapsed} />} />
      <div className="inpatient-record-workspace__search">
        <SearchField size="sm" label="搜索文书类型" placeholder="搜索文书类型" value={keyword} onChange={setKeyword} />
      </div>
    </>}>
    {visibleGroups.length === 0
      ? <EmptyState icon="search" title="没有匹配的文书类型" copy="请调整搜索关键词。" />
      : <SelectableList label="文书类型目录">
        {visibleGroups.map((group) => {
          const count = group.types.reduce((sum, item) => sum + documentsOf(item.code).length, 0)
          return <section key={group.value} className="inpatient-record-catalog__group" aria-label={group.label}>
            <PanelHead level="section" title={group.label} meta={count > 0 ? `${count}份` : undefined} />
            {group.types.map((item) => {
              const existing = documentsOf(item.code)
              if (!item.multiInstance) {
                const latest = existing[0]
                const status = clinicalDocumentDirectoryStatusPresentation(latest)
                return <ListItemButton plain key={item.code} title={item.name} hint={item.name}
                  selected={selectedTypeCode === item.code} disabled={locked && selectedTypeCode !== item.code}
                  badge={<StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
                  meta={latest ? formatRecordTime(latest.updatedAt) : undefined}
                  onSelect={() => onSelectType(item.code)} />
              }
              const isCurrentType = selectedTypeCode === item.code
              return <div key={item.code} className="inpatient-record-catalog__type">
                <div className="inpatient-record-catalog__type-head">
                  <strong title={item.name}>{item.name}</strong>
                  {existing.length > 0 && <small>{existing.length} 份</small>}
                  {!readOnly && <IconActionButton label={`新建${item.name}`} icon={<Icon name="add" />}
                    disabled={locked} onClick={() => onCreate(item.code)} />}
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
