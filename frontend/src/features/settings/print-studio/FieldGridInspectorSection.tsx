import {
  IconChevronDown,
  IconChevronUp,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react'
import { Button, FormField, IconActionButton, ListItemButton, SegmentedControl, Select, Switch } from '../../../shared/ui'
import {
  fieldFormatLabel,
  gridBorderLabel,
  nextId,
  normalizeGridBorderStyle,
  printFontOptions,
  type JsonRecord,
  type StudioField,
  type StudioSelection,
} from './studioModel'

interface FieldGridInspectorSectionProps {
  blockIndex: number
  block: JsonRecord
  fieldIndex?: number
  editable: boolean
  fields: StudioField[]
  onPatchBlock: (index: number, patch: JsonRecord) => void
  onSelect: (selection: StudioSelection) => void
}

const GRID_FORMAT_OPTIONS = [
  '',
  'AGE',
  'DATE',
  'DATETIME',
  'GENDER',
  'AMOUNT_2',
  'AMOUNT_CN',
  'UNIT_CN',
  'JOIN_DIAGNOSES',
  'EMPTY_DASH',
  'EMPTY_UNRECORDED',
  'EMPTY_BLANK',
] as const

function shortFormatTag(format: unknown): string {
  switch (String(format ?? '').trim().toUpperCase()) {
    case 'AGE':
      return '年龄'
    case 'DATE':
      return '日期'
    case 'DATETIME':
      return '时间'
    case 'GENDER':
      return '性别'
    case 'AMOUNT_2':
      return '金额'
    case 'AMOUNT_CN':
      return '大写'
    case 'UNIT_CN':
      return '单位'
    case 'JOIN_DIAGNOSES':
      return '诊断'
    case 'EMPTY_DASH':
      return '—'
    case 'EMPTY_UNRECORDED':
      return '未记录'
    case 'EMPTY_BLANK':
      return '留白'
    default:
      return ''
  }
}

export function FieldGridInspectorSection({
  blockIndex,
  block,
  fieldIndex,
  editable,
  fields,
  onPatchBlock,
  onSelect,
}: FieldGridInspectorSectionProps) {
  const gridFields = Array.isArray(block.fields) ? (block.fields as JsonRecord[]) : []
  const columns = Math.min(4, Math.max(1, Number(block.columns ?? 3)))
  const borderStyle = normalizeGridBorderStyle(block.borderStyle)

  const activeFieldIdx = fieldIndex != null && gridFields[fieldIndex] ? fieldIndex : (gridFields.length ? 0 : -1)
  const activeField = activeFieldIdx >= 0 ? gridFields[activeFieldIdx] : undefined

  const scalarFields = fields.filter((f) => f.dataType !== 'LIST' && f.dataType !== 'IMAGE_LIST')
  const currentPath = String(activeField?.path ?? '')
  const bindingOptions = [
    ...scalarFields.map((f) => ({
      value: f.path,
      label: `${f.label} (${f.path})`,
    })),
    ...(currentPath && !scalarFields.some((f) => f.path === currentPath)
      ? [{ value: currentPath, label: currentPath }]
      : []),
  ]

  const updateFieldAt = (targetIdx: number, patch: JsonRecord) => {
    const next = gridFields.map((item, i) => (i === targetIdx ? { ...item, ...patch } : item))
    onPatchBlock(blockIndex, { fields: next })
  }

  const moveField = (targetIdx: number, delta: -1 | 1) => {
    const nextIdx = targetIdx + delta
    if (nextIdx < 0 || nextIdx >= gridFields.length) return
    const next = [...gridFields]
    const tmp = next[targetIdx]
    next[targetIdx] = next[nextIdx]
    next[nextIdx] = tmp
    onPatchBlock(blockIndex, { fields: next })
    onSelect({ kind: 'block', index: blockIndex, fieldIndex: nextIdx })
  }

  const addField = () => {
    const usedPaths = new Set(gridFields.map((item) => String(item.path ?? '')))
    const candidate = scalarFields.find((f) => !usedPaths.has(f.path)) ?? scalarFields[0]
    const nextItem: JsonRecord = {
      id: nextId('cell', gridFields),
      label: candidate?.label ?? '新字段',
      path: candidate?.path ?? 'resident.fullName',
      span: 1,
      ...(candidate?.dataType === 'DATETIME' ? { format: 'DATETIME' } : {}),
    }
    const next = [...gridFields, nextItem]
    onPatchBlock(blockIndex, { fields: next })
    onSelect({ kind: 'block', index: blockIndex, fieldIndex: next.length - 1 })
  }

  const activeSpan = Math.min(columns, Math.max(1, Number(activeField?.span ?? 1)))

  return (
    <>
      <div className="pstudio-prop-section">
        <p className="pstudio-prop-section__title">区块属性 · 信息栅格</p>
        <div className="pstudio-prop-grid-2">
          <FormField size="sm" label="每行列数">
            <Select
              size="sm"
              aria-label="每行列数"
              disabled={!editable}
              value={String(columns)}
              clearable={false}
              options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n} 列` }))}
              onChange={(v) => onPatchBlock(blockIndex, { columns: Number(v) })}
            />
          </FormField>
          <FormField size="sm" label="边框风格">
            <Select
              size="sm"
              aria-label="边框风格"
              disabled={!editable}
              value={borderStyle}
              clearable={false}
              options={(['UNDERLINE', 'DIVIDER', 'BOX', 'NONE'] as const).map((code) => ({
                value: code,
                label: gridBorderLabel(code),
              }))}
              onChange={(v) => onPatchBlock(blockIndex, { borderStyle: v })}
            />
          </FormField>
        </div>

        <div className="pstudio-prop-grid-2">
          <FormField size="sm" label="栅格字号 (pt)">
            <input
              aria-label="栅格字号 (pt)"
              type="number"
              step="0.5"
              min={6}
              max={18}
              disabled={!editable}
              value={String(block.fontSize ?? 8.5)}
              onChange={(e) => onPatchBlock(blockIndex, { fontSize: Math.min(18, Math.max(6, Number(e.target.value) || 8.5)) })}
            />
          </FormField>
          <FormField size="sm" label="栅格字体">
            <Select
              size="sm"
              aria-label="栅格字体"
              disabled={!editable}
              value={String(block.fontFamily ?? 'INHERIT')}
              clearable={false}
              options={[{ value: 'INHERIT', label: '跟随整页默认' }, ...printFontOptions()]}
              onChange={(v) => onPatchBlock(blockIndex, { fontFamily: v === 'INHERIT' ? undefined : v })}
            />
          </FormField>
        </div>
      </div>

      <div className="pstudio-prop-section">
        <div className="pstudio-section-head">
          <p className="pstudio-prop-section__title">{`字段管理 (${gridFields.length})`}</p>
          {editable && (
            <Button size="sm" variant="secondary" onClick={addField}>
              <IconPlus size={13} /> 新增字段
            </Button>
          )}
        </div>
        <div className="pstudio-outline-list">
          {gridFields.map((item, fIdx) => {
            const isActive = fIdx === activeFieldIdx
            const labelStr = String(item.label ?? `字段 ${fIdx + 1}`)
            const fmtTag = shortFormatTag(item.format)
            const spanNum = Math.min(columns, Math.max(1, Number(item.span ?? 1)))
            const badgeText = [fmtTag, spanNum > 1 ? `${spanNum}列` : ''].filter(Boolean).join(' · ')
            return (
              <div key={String(item.id ?? fIdx)} className={`pstudio-col-row ${isActive ? 'is-active' : ''}`}>
                <ListItemButton
                  plain
                  className="pstudio-col-row__btn"
                  aria-label={`选择栅格字段 ${labelStr}`}
                  aria-selected={isActive}
                  onSelect={() => onSelect({ kind: 'block', index: blockIndex, fieldIndex: fIdx })}
                  title={
                    <span className="pstudio-col-row__title">
                      <span className="pstudio-col-row__idx">{fIdx + 1}</span>
                      <span className="pstudio-col-row__name">{labelStr}</span>
                    </span>
                  }
                  badge={badgeText ? <span className="pstudio-col-row__weight">{badgeText}</span> : undefined}
                />
                {editable && (
                  <div className="pstudio-card__actions pstudio-col-row__actions">
                    <IconActionButton label={`上移字段 ${labelStr}`} icon={<IconChevronUp size={13} />} disabled={fIdx === 0} onClick={() => moveField(fIdx, -1)} />
                    <IconActionButton label={`下移字段 ${labelStr}`} icon={<IconChevronDown size={13} />} disabled={fIdx === gridFields.length - 1} onClick={() => moveField(fIdx, 1)} />
                    {gridFields.length > 1 && (
                      <IconActionButton
                        label={`移除字段 ${labelStr}`}
                        icon={<IconTrash size={13} />}
                        onClick={() => {
                          const nextFields = gridFields.filter((_, i) => i !== fIdx)
                          onPatchBlock(blockIndex, { fields: nextFields })
                          onSelect({ kind: 'block', index: blockIndex, fieldIndex: Math.max(0, Math.min(fIdx, nextFields.length - 1)) })
                        }}
                      />
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {activeField && activeFieldIdx >= 0 && (
        <div className="pstudio-col-detail-card" role="region" aria-label="当前字段属性详情">
          <p className="pstudio-prop-section__title">{`字段属性 · ${String(activeField.label ?? `字段 ${activeFieldIdx + 1}`)} (#${activeFieldIdx + 1})`}</p>
          <FormField size="sm" label="显示标签">
            <input
              aria-label="栅格字段标签"
              disabled={!editable}
              value={String(activeField.label ?? '')}
              onChange={(e) => updateFieldAt(activeFieldIdx, { label: e.target.value })}
            />
          </FormField>

          {bindingOptions.length > 0 && (
            <FormField size="sm" label="绑定数据字段">
              <Select
                size="sm"
                aria-label="绑定数据字段"
                disabled={!editable}
                value={currentPath}
                clearable={false}
                options={bindingOptions}
                onChange={(val) => {
                  const prevField = scalarFields.find((s) => s.path === currentPath)
                  const hit = scalarFields.find((s) => s.path === val)
                  const curLabel = String(activeField.label ?? '').trim()
                  const shouldSyncLabel = !curLabel || curLabel === '新字段' || (prevField && curLabel === prevField.label)
                  const patch: JsonRecord = {
                    path: val,
                    ...(shouldSyncLabel && hit ? { label: hit.label } : {}),
                  }
                  if (hit?.dataType === 'DATETIME' && !activeField.format) {
                    patch.format = 'DATETIME'
                  }
                  updateFieldAt(activeFieldIdx, patch)
                }}
              />
            </FormField>
          )}

          <FormField size="sm" label="显示格式">
            <Select
              size="sm"
              aria-label="栅格字段显示格式"
              disabled={!editable}
              value={String(activeField.format ?? '')}
              clearable={false}
              options={GRID_FORMAT_OPTIONS.map((code) => ({
                value: code,
                label: fieldFormatLabel(code),
              }))}
              onChange={(v) => updateFieldAt(activeFieldIdx, { format: v || undefined })}
            />
          </FormField>

          <div className="pstudio-prop-grid-2">
            <div className="pstudio-field-group">
              <span className="pstudio-field-group__label">跨列数</span>
              <SegmentedControl
                label="字段跨列数"
                value={String(activeSpan)}
                onChange={(v) => updateFieldAt(activeFieldIdx, { span: Number(v) })}
                items={Array.from({ length: columns }, (_, i) => i + 1).map((n) => ({
                  value: String(n),
                  label: `${n}列`,
                }))}
              />
            </div>
            <div className="pstudio-field-group">
              <span className="pstudio-field-group__label">对齐方式</span>
              <SegmentedControl
                label="字段对齐方式"
                value={String(activeField.align ?? 'LEFT')}
                onChange={(v) => updateFieldAt(activeFieldIdx, { align: v })}
                items={[
                  { value: 'LEFT', label: '左' },
                  { value: 'CENTER', label: '中' },
                  { value: 'RIGHT', label: '右' },
                ]}
              />
            </div>
          </div>

          <div className="pstudio-switch-panel">
            <Switch
              size="sm"
              className="pstudio-switch-item"
              label="字段值加粗突出"
              checked={Boolean(activeField.bold)}
              disabled={!editable}
              onChange={(checked) => updateFieldAt(activeFieldIdx, { bold: checked })}
            />
          </div>

          <details className="pstudio-collapse-section">
            <summary className="pstudio-collapse-section__head">
              <span>自定义字段路径与组合模板</span>
              <span className="pstudio-collapse-section__summary">{String(activeField.path ?? '—')}</span>
            </summary>
            <div className="pstudio-collapse-section__body">
              <FormField size="sm" label="绑定字段路径 (path)">
                <input
                  aria-label="栅格字段路径"
                  disabled={!editable}
                  value={String(activeField.path ?? '')}
                  onChange={(e) => updateFieldAt(activeFieldIdx, { path: e.target.value })}
                />
              </FormField>
              <FormField size="sm" label="组合显示模板 (可选)">
                <input
                  aria-label="栅格字段组合模板"
                  placeholder="例如 {{resident.birthDate|AGE}}"
                  disabled={!editable}
                  value={String(activeField.template ?? '')}
                  onChange={(e) => updateFieldAt(activeFieldIdx, { template: e.target.value || undefined })}
                />
              </FormField>
            </div>
          </details>
        </div>
      )}
    </>
  )
}
