import { useMemo, useState } from 'react'
import {
  IconBarcode,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconCopy,
  IconFileText,
  IconGripVertical,
  IconLayoutGrid,
  IconLine,
  IconPageBreak,
  IconPlus,
  IconQrcode,
  IconSeparatorHorizontal,
  IconSquare,
  IconTable,
  IconTrash,
  IconTypography,
  IconWritingSign,
} from '@tabler/icons-react'
import type { PrintLayoutMode } from '../../../shared/api'
import { Button, IconActionButton, ListItemButton, SearchField, Tabs } from '../../../shared/ui'
import {
  blockTypeLabel,
  canvasNodeTypeLabel,
  clearActiveStudioDrag,
  encodeStudioDrag,
  setActiveStudioDrag,
  STUDIO_DRAG_MIME,
  type DocConfig,
  type JsonRecord,
  type StudioField,
  type StudioSelection,
} from './studioModel'

type LeftTab = 'FIELDS' | 'WIDGETS' | 'OUTLINE'

interface StudioLeftRailProps {
  layoutMode: PrintLayoutMode
  editable: boolean
  fields: StudioField[]
  config: DocConfig
  requiredTotal: number
  requiredBound: number
  boundSet: Set<string>
  selection: StudioSelection
  onInsertField: (field: StudioField) => void
  onAddWidget: (widgetType: string) => void
  onSelect: (selection: StudioSelection) => void
  onMoveItem: (index: number, delta: -1 | 1) => void
  onDuplicateItem: (index: number) => void
  onRemoveItem: (index: number) => void
}

function flowWidgetItems() {
  return [
    { type: 'fieldGrid', label: '信息栅格', icon: <IconLayoutGrid size={18} /> },
    { type: 'table', label: '明细表格', icon: <IconTable size={18} /> },
    { type: 'section', label: '文本段落', icon: <IconFileText size={18} /> },
    { type: 'signature', label: '签字栏', icon: <IconWritingSign size={18} /> },
    { type: 'qrcode', label: '二维码', icon: <IconQrcode size={18} /> },
    { type: 'divider', label: '分割线', icon: <IconSeparatorHorizontal size={18} /> },
    { type: 'pageBreak', label: '分页符', icon: <IconPageBreak size={18} /> },
  ]
}

function canvasWidgetItems() {
  return [
    { type: 'text', label: '文本字段', icon: <IconTypography size={18} /> },
    { type: 'barcode', label: '一维条码', icon: <IconBarcode size={18} /> },
    { type: 'qrcode', label: '二维码', icon: <IconQrcode size={18} /> },
    { type: 'line', label: '分割线', icon: <IconLine size={18} /> },
    { type: 'box', label: '边框矩形', icon: <IconSquare size={18} /> },
  ]
}

export function StudioLeftRail({
  layoutMode,
  editable,
  fields,
  config,
  requiredTotal,
  requiredBound,
  boundSet,
  selection,
  onInsertField,
  onAddWidget,
  onSelect,
  onMoveItem,
  onDuplicateItem,
  onRemoveItem,
}: StudioLeftRailProps) {
  const [tab, setTab] = useState<LeftTab>('FIELDS')
  const [kw, setKw] = useState('')
  const [onlyMissingRequired, setOnlyMissingRequired] = useState(false)

  const groupedFields = useMemo(() => {
    const q = kw.trim().toLowerCase()
    const filtered = fields.filter((f) => {
      if (onlyMissingRequired && (!f.required || boundSet.has(f.path))) return false
      if (!q) return true
      return f.label.toLowerCase().includes(q) || f.path.toLowerCase().includes(q) || f.group.toLowerCase().includes(q)
    })
    const groups = new Map<string, StudioField[]>()
    for (const field of filtered) {
      const list = groups.get(field.group) ?? []
      list.push(field)
      groups.set(field.group, list)
    }
    return [...groups.entries()]
  }, [boundSet, fields, kw, onlyMissingRequired])

  const outlineItems: JsonRecord[] = layoutMode === 'CANVAS'
    ? (config.elements ?? [])
    : (config.blocks ?? [])

  const isSelectedAt = (idx: number) => (
    layoutMode === 'CANVAS'
      ? selection.kind === 'nodes' && selection.indices.includes(idx)
      : selection.kind === 'block' && selection.index === idx
  )

  return (
    <div className="pstudio-left-box">
      <Tabs
        label="设计资源面板"
        value={tab}
        onChange={setTab}
        items={[
          { value: 'FIELDS', label: '数据字段' },
          { value: 'WIDGETS', label: '布局组件' },
          { value: 'OUTLINE', label: '大纲', meta: String(outlineItems.length) },
        ]}
      />

      {tab === 'FIELDS' && (
        <div className="pstudio-left-box">
          <SearchField
            size="sm"
            label="筛选数据字段"
            placeholder="搜索字段中文名或标识"
            value={kw}
            onChange={setKw}
            onClear={() => setKw('')}
          />
          <div className="pstudio-readiness-bar">
            <span>{`必填完成 ${requiredBound}/${requiredTotal}`}</span>
            <Button
              size="sm"
              variant={onlyMissingRequired ? 'secondary' : 'text'}
              onClick={() => setOnlyMissingRequired((v) => !v)}
            >
              {onlyMissingRequired ? '显示全部' : '只看缺项'}
            </Button>
          </div>

          {groupedFields.map(([groupName, groupFields]) => (
            <details key={groupName} className="pstudio-group-block" open>
              <summary className="pstudio-group-title">
                <span>{groupName}</span>
                <span className="pstudio-group-count">{groupFields.length}</span>
              </summary>
              <div className="pstudio-field-list">
                {groupFields.map((field) => {
                  const bound = boundSet.has(field.path)
                  return (
                    <div
                      key={field.path}
                      className={`pstudio-field-item ${bound ? 'is-bound' : ''}`}
                      draggable={editable}
                      onDragStart={(e) => {
                        const payload = { kind: 'field' as const, field }
                        const encoded = encodeStudioDrag(payload)
                        setActiveStudioDrag(payload)
                        e.dataTransfer.setData(STUDIO_DRAG_MIME, encoded)
                        e.dataTransfer.setData('text/plain', encoded)
                        e.dataTransfer.effectAllowed = 'copy'
                      }}
                      onDragEnd={() => clearActiveStudioDrag()}
                    >
                      <ListItemButton
                        plain
                        aria-label={field.label}
                        disabled={!editable}
                        hint={`${field.label} (${field.path}) · 点击插入或拖拽至画布`}
                        onSelect={() => onInsertField(field)}
                        title={
                          <span className="pstudio-field-item__title">
                            <IconGripVertical size={13} className="pstudio-drag-grip" aria-hidden="true" />
                            <span className="pstudio-field-item__name">{field.label}</span>
                            {field.required && <span className="pstudio-required-dot" aria-label="必填">*</span>}
                          </span>
                        }
                        badge={
                          bound ? (
                            <span className="pstudio-bound-mark" aria-label="已绑定">
                              <IconCheck size={14} />
                            </span>
                          ) : editable ? (
                            <span className="pstudio-field-item__add" aria-hidden="true">
                              <IconPlus size={13} />
                            </span>
                          ) : undefined
                        }
                      />
                    </div>
                  )
                })}
              </div>
            </details>
          ))}
        </div>
      )}

      {tab === 'WIDGETS' && (
        <div className="pstudio-widget-grid">
          {(layoutMode === 'CANVAS' ? canvasWidgetItems() : flowWidgetItems()).map((w) => (
            <div
              key={w.type}
              className="pstudio-widget-card"
              draggable={editable}
              onClick={() => { if (editable) onAddWidget(w.type) }}
              onDragStart={(e) => {
                const payload = { kind: 'widget' as const, widgetType: w.type }
                const encoded = encodeStudioDrag(payload)
                setActiveStudioDrag(payload)
                e.dataTransfer.setData(STUDIO_DRAG_MIME, encoded)
                e.dataTransfer.setData('text/plain', encoded)
                e.dataTransfer.effectAllowed = 'copy'
              }}
              onDragEnd={() => clearActiveStudioDrag()}
            >
              {w.icon}
              <Button
                size="sm"
                variant="text"
                disabled={!editable}
                onClick={(e) => {
                  e.stopPropagation()
                  onAddWidget(w.type)
                }}
              >
                {w.label}
              </Button>
            </div>
          ))}
        </div>
      )}

      {tab === 'OUTLINE' && (
        <div className="pstudio-outline-list">
          {layoutMode === 'FLOW' && (
            <div className={`pstudio-outline-row ${selection.kind === 'header' ? 'is-active' : ''}`}>
              <Button size="sm" variant="text" onClick={() => onSelect({ kind: 'header' })}>
                页眉抬头
              </Button>
            </div>
          )}

          {outlineItems.map((item, idx) => {
            const active = isSelectedAt(idx)
            const typeStr = String(item.type ?? '')
            const label = layoutMode === 'CANVAS'
              ? String(item.template ?? item.path ?? canvasNodeTypeLabel(typeStr))
              : String(item.title ?? blockTypeLabel(typeStr))
            return (
              <div key={String(item.id ?? idx)} className={`pstudio-outline-row ${active ? 'is-active' : ''}`}>
                <Button
                  size="sm"
                  variant="text"
                  onClick={() => onSelect(layoutMode === 'CANVAS' ? { kind: 'nodes', indices: [idx] } : { kind: 'block', index: idx })}
                >
                  {label}
                </Button>
                {editable && active && (
                  <div className="pstudio-card__actions">
                    <IconActionButton label="上移" icon={<IconChevronUp size={14} />} disabled={idx === 0} onClick={() => onMoveItem(idx, -1)} />
                    <IconActionButton label="下移" icon={<IconChevronDown size={14} />} disabled={idx === outlineItems.length - 1} onClick={() => onMoveItem(idx, 1)} />
                    <IconActionButton label="复制" icon={<IconCopy size={14} />} onClick={() => onDuplicateItem(idx)} />
                    <IconActionButton label="删除" icon={<IconTrash size={14} />} onClick={() => onRemoveItem(idx)} />
                  </div>
                )}
              </div>
            )
          })}

          {layoutMode === 'FLOW' && (
            <div className={`pstudio-outline-row ${selection.kind === 'footer' ? 'is-active' : ''}`}>
              <Button size="sm" variant="text" onClick={() => onSelect({ kind: 'footer' })}>
                页脚说明
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
