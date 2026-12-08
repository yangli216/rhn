import { useMemo, useState } from 'react'
import {
  IconBarcode,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconCopy,
  IconFileText,
  IconLayoutGrid,
  IconLine,
  IconPageBreak,
  IconPlus,
  IconQrcode,
  IconSearch,
  IconSeparatorHorizontal,
  IconSquare,
  IconTable,
  IconTrash,
  IconTypography,
  IconWritingSign,
} from '@tabler/icons-react'
import { Button, IconActionButton, Tabs } from '../../../shared/ui'
import type { FieldOption, LayoutConfig, LayoutRecord } from './layoutModel'
import { DRAG_MIME, encodeDragPayload } from './printSamples'

function flowComponentLabel(type: string) {
  switch (type) {
    case 'fieldGrid': return '信息栅格'
    case 'section': return '段落'
    case 'table': return '表格'
    case 'repeatGrid': return '多列卡片'
    case 'qrcode': return '二维码'
    case 'signature': return '签名栏'
    case 'divider': return '分割线'
    case 'pageBreak': return '分页符'
    case 'images': return '图像区'
    case 'text': return '文本'
    default: return type
  }
}

function canvasComponentLabel(type: string) {
  switch (type) {
    case 'text': return '文字'
    case 'barcode': return '条码'
    case 'qrcode': return '二维码'
    case 'line': return '线条'
    case 'box': return '矩形'
    case 'list': return '明细区'
    default: return type
  }
}

const CANVAS_COMPONENT_ITEMS = [
  { type: 'text', label: '文字', hint: '动态或固定文字', icon: IconTypography },
  { type: 'barcode', label: '条码', hint: 'Code128 一维码', icon: IconBarcode },
  { type: 'qrcode', label: '二维码', hint: 'ISO 标准 QR 码', icon: IconQrcode },
  { type: 'line', label: '线条', hint: '水平/垂直分割线', icon: IconLine },
  { type: 'box', label: '矩形', hint: '线框容器', icon: IconSquare },
] as const

const FLOW_COMPONENT_ITEMS = [
  { type: 'fieldGrid', label: '信息栅格', hint: '1~4 列医疗网格', icon: IconLayoutGrid },
  { type: 'section', label: '段落', hint: '带标题长文本区', icon: IconFileText },
  { type: 'table', label: '表格', hint: '跨页明细清单表', icon: IconTable },
  { type: 'qrcode', label: '二维码', hint: '二维码区块', icon: IconQrcode },
  { type: 'signature', label: '签名栏', hint: '医师/药师多签栏', icon: IconWritingSign },
  { type: 'divider', label: '分割线', hint: '水平隔断细线', icon: IconSeparatorHorizontal },
  { type: 'pageBreak', label: '分页符', hint: '强制另起新页', icon: IconPageBreak },
] as const

export function StudioLeftPanel({
  layoutMode,
  fields,
  usedPaths,
  config,
  editable,
  selectedIndices,
  errorElementIds,
  onAddField,
  onAddComponent,
  onSelectIndices,
  onMoveOutline,
  onDuplicateOutline,
  onRemoveOutline,
}: {
  layoutMode: 'FLOW' | 'CANVAS'
  fields: FieldOption[]
  usedPaths: Set<string>
  config: LayoutConfig
  editable: boolean
  selectedIndices: number[]
  errorElementIds: Set<string>
  onAddField: (field: FieldOption) => void
  onAddComponent: (componentType: string) => void
  onSelectIndices: (indices: number[]) => void
  onMoveOutline?: (index: number, direction: -1 | 1) => void
  onDuplicateOutline: (index: number) => void
  onRemoveOutline: (index: number) => void
}) {
  const [tab, setTab] = useState<'FIELDS' | 'COMPONENTS' | 'OUTLINE'>('FIELDS')
  const [search, setSearch] = useState('')

  const kw = search.trim().toLowerCase()
  const filteredFields = useMemo(() => {
    if (!kw) return fields
    return fields.filter((f) => f.label.toLowerCase().includes(kw) || f.key.toLowerCase().includes(kw))
  }, [fields, kw])

  const groupedFields = useMemo(() => filteredFields.reduce<Record<string, FieldOption[]>>((acc, f) => {
    ;(acc[f.group] ??= []).push(f)
    return acc
  }, {}), [filteredFields])

  const requiredStats = useMemo(() => {
    const required = fields.filter((f) => f.requiredInTemplate)
    const placed = required.filter((f) => usedPaths.has(f.key)).length
    return { total: required.length, placed }
  }, [fields, usedPaths])

  const outlineItems: LayoutRecord[] = layoutMode === 'CANVAS' ? (config.elements ?? []) : (config.blocks ?? [])
  const selectedSet = new Set(selectedIndices)
  const componentItems = layoutMode === 'CANVAS' ? CANVAS_COMPONENT_ITEMS : FLOW_COMPONENT_ITEMS

  return (
    <aside className="print-studio-left" aria-label="组件与字段面板">
      <div className="print-studio-panel-tabs">
        <Tabs
          value={tab}
          onChange={setTab}
          label="左侧素材栏分类"
          items={[
            { value: 'FIELDS', label: '数据字段' },
            { value: 'COMPONENTS', label: '布局组件' },
            { value: 'OUTLINE', label: '大纲', meta: String(outlineItems.length) },
          ]}
        />
      </div>

      {tab === 'FIELDS' && (
        <div className="print-studio-left__body">
          <div className="print-studio-field-search">
            <div className="print-library-search">
              <IconSearch size={14} aria-hidden="true" />
              <input
                value={search}
                aria-label="搜索数据字段"
                placeholder="搜索业务字段…"
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {requiredStats.total > 0 && (
              <div className="print-studio-required-pill">
                必显字段已放 <strong>{requiredStats.placed}/{requiredStats.total}</strong>
              </div>
            )}
          </div>

          <div className="print-studio-scroll">
            {Object.entries(groupedFields).map(([group, groupItems]) => (
              <section key={group} className="print-studio-field-group">
                <h3>{group}</h3>
                <div className="print-studio-field-list">
                  {groupItems.map((field) => {
                    const placed = usedPaths.has(field.key)
                    const missingRequired = Boolean(field.requiredInTemplate && !placed)
                    return (
                      <div
                        key={field.key}
                        className={`print-studio-field-item ${placed ? 'is-placed' : ''} ${missingRequired ? 'is-missing-required' : ''}`}
                        draggable={editable}
                        onDragStart={(e) => {
                          e.dataTransfer.setData(DRAG_MIME, encodeDragPayload({ kind: 'field', field }))
                          e.dataTransfer.effectAllowed = 'copy'
                        }}
                      >
                        <Button
                          size="sm"
                          variant="text"
                          disabled={!editable}
                          className="print-studio-field-btn"
                          onClick={() => onAddField(field)}
                        >
                          <IconPlus size={13} />
                          <span>{field.label}</span>
                        </Button>
                        <div className="print-studio-field-badges">
                          {placed && <span className="print-field-check" title="已放入模板"><IconCheck size={12} /></span>}
                          {missingRequired && <span className="print-field-required">必显</span>}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}

      {tab === 'COMPONENTS' && (
        <div className="print-studio-scroll">
          <p className="print-studio-tip">点击直接添加，或拖拽到中间纸张指定位置</p>
          <div className="print-studio-comp-grid">
            {componentItems.map((comp) => {
              const CompIcon = comp.icon
              return (
                <div
                  key={comp.type}
                  className="print-studio-comp-card"
                  draggable={editable}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRAG_MIME, encodeDragPayload({ kind: 'component', componentType: comp.type }))
                    e.dataTransfer.effectAllowed = 'copy'
                  }}
                >
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!editable}
                    className="print-studio-comp-btn"
                    onClick={() => onAddComponent(comp.type)}
                  >
                    <CompIcon size={16} />
                    <span>{comp.label}</span>
                  </Button>
                  <small>{comp.hint}</small>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {tab === 'OUTLINE' && (
        <div className="print-studio-scroll">
          <div className="print-studio-outline-list">
            {outlineItems.map((item, idx) => {
              const type = String(item.type ?? 'text')
              const id = String(item.id ?? `#${idx + 1}`)
              const title = layoutMode === 'CANVAS'
                ? `${canvasComponentLabel(type)} · ${String(item.template ?? item.text ?? item.path ?? id)}`
                : `${flowComponentLabel(type)}${item.title ? ` · ${String(item.title)}` : item.path ? ` · ${String(item.path)}` : ''}`
              const hasErr = Boolean(item.id && errorElementIds.has(String(item.id)))
              return (
                <div
                  key={id || idx}
                  className={`print-studio-outline-row ${selectedSet.has(idx) ? 'is-selected' : ''} ${hasErr ? 'has-error' : ''}`}
                >
                  <Button
                    size="sm"
                    variant="text"
                    className="print-studio-outline-pick"
                    onClick={(e) => {
                      if (layoutMode === 'CANVAS' && (e.shiftKey || e.metaKey || e.ctrlKey)) {
                        const next = selectedSet.has(idx)
                          ? selectedIndices.filter((i) => i !== idx)
                          : [...selectedIndices, idx]
                        onSelectIndices(next)
                      } else {
                        onSelectIndices([idx])
                      }
                    }}
                  >
                    <span>{title}</span>
                  </Button>
                  {editable && (
                    <div className="print-studio-outline-actions">
                      {onMoveOutline && (
                        <>
                          <IconActionButton label={`上移第 ${idx + 1} 项`} icon={<IconChevronUp size={13} />}
                            disabled={idx === 0} onClick={() => onMoveOutline(idx, -1)} />
                          <IconActionButton label={`下移第 ${idx + 1} 项`} icon={<IconChevronDown size={13} />}
                            disabled={idx >= outlineItems.length - 1} onClick={() => onMoveOutline(idx, 1)} />
                        </>
                      )}
                      <IconActionButton label={`复制第 ${idx + 1} 项`} icon={<IconCopy size={13} />}
                        onClick={() => onDuplicateOutline(idx)} />
                      <IconActionButton label={`删除第 ${idx + 1} 项`} icon={<IconTrash size={13} />}
                        onClick={() => onRemoveOutline(idx)} />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </aside>
  )
}
