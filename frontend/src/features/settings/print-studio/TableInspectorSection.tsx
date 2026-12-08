import {
  IconChevronDown,
  IconChevronUp,
  IconEye,
  IconEyeOff,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react'
import { Button, FormField, IconActionButton, ListItemButton, SegmentedControl, Select, Switch } from '../../../shared/ui'
import {
  columnFormatLabel,
  nextId,
  printFontOptions,
  tableBorderLabel,
  tableDensityLabel,
  type JsonRecord,
  type StudioField,
  type StudioSelection,
} from './studioModel'

interface TableInspectorSectionProps {
  blockIndex: number
  block: JsonRecord
  colIndex?: number
  editable: boolean
  fields: StudioField[]
  onPatchBlock: (index: number, patch: JsonRecord) => void
  onSelect: (selection: StudioSelection) => void
}

const FORMAT_OPTIONS = ['NONE', 'AMOUNT_2', 'DATE', 'DATETIME', 'UNIT_CN', 'EMPTY_DASH', 'EMPTY_BLANK'] as const

export function TableInspectorSection({
  blockIndex,
  block,
  colIndex,
  editable,
  fields,
  onPatchBlock,
  onSelect,
}: TableInspectorSectionProps) {
  const cols = Array.isArray(block.columns) ? (block.columns as JsonRecord[]) : []
  const activeColIdx = colIndex != null && cols[colIndex] ? colIndex : (cols.length ? 0 : -1)
  const activeCol = activeColIdx >= 0 ? cols[activeColIdx] : undefined

  const listFields = fields.filter((f) => f.dataType === 'LIST')
  const matchedListField = listFields.find((f) => f.path === String(block.path ?? '')) ?? listFields[0]
  const itemFields = matchedListField?.itemFields ?? []

  const showTitle = block.showTitle !== false
  const showHeader = block.showHeader !== false
  const showRowIndex = Boolean(block.showRowIndex)
  const repeatHeader = block.repeatHeader !== false
  const headerShade = block.headerShade !== false
  const striped = Boolean(block.striped)
  const summary = (block.summaryRow && typeof block.summaryRow === 'object') ? (block.summaryRow as JsonRecord) : null

  const updateColAt = (targetIdx: number, patch: JsonRecord) => {
    const next = cols.map((c, i) => (i === targetIdx ? { ...c, ...patch } : c))
    onPatchBlock(blockIndex, { columns: next })
  }

  const moveCol = (targetIdx: number, delta: -1 | 1) => {
    const nextIdx = targetIdx + delta
    if (nextIdx < 0 || nextIdx >= cols.length) return
    const next = [...cols]
    const tmp = next[targetIdx]
    next[targetIdx] = next[nextIdx]
    next[nextIdx] = tmp
    onPatchBlock(blockIndex, { columns: next })
    onSelect({ kind: 'block', index: blockIndex, colIndex: nextIdx })
  }

  const addCol = () => {
    const nextCol: JsonRecord = {
      id: nextId('col', cols),
      label: '新增列',
      path: itemFields[0]?.path ?? 'notes',
      width: 1,
      align: 'LEFT',
      bold: false,
      hidden: false,
      format: 'NONE',
    }
    const next = [...cols, nextCol]
    onPatchBlock(blockIndex, { columns: next })
    onSelect({ kind: 'block', index: blockIndex, colIndex: next.length - 1 })
  }

  return (
    <>
      <div className="pstudio-prop-section">
        <p className="pstudio-prop-section__title">显示开关与视觉样式</p>
        <div className="pstudio-switch-panel">
          <div className="pstudio-switch-grid">
            <Switch
              size="sm"
              className="pstudio-switch-item"
              label="显示标题"
              checked={showTitle}
              disabled={!editable}
              onChange={(checked) => onPatchBlock(blockIndex, { showTitle: checked })}
            />
            <Switch
              size="sm"
              className="pstudio-switch-item"
              label="显示表头"
              checked={showHeader}
              disabled={!editable}
              onChange={(checked) => onPatchBlock(blockIndex, { showHeader: checked })}
            />
            <Switch
              size="sm"
              className="pstudio-switch-item"
              label="自动序号列"
              checked={showRowIndex}
              disabled={!editable}
              onChange={(checked) => onPatchBlock(blockIndex, { showRowIndex: checked })}
            />
            <Switch
              size="sm"
              className="pstudio-switch-item"
              label="表头底纹"
              checked={headerShade}
              disabled={!editable}
              onChange={(checked) => onPatchBlock(blockIndex, { headerShade: checked })}
            />
            <Switch
              size="sm"
              className="pstudio-switch-item"
              label="隔行斑马纹"
              checked={striped}
              disabled={!editable}
              onChange={(checked) => onPatchBlock(blockIndex, { striped: checked })}
            />
            <Switch
              size="sm"
              className="pstudio-switch-item"
              label="底部合计行"
              checked={Boolean(summary)}
              disabled={!editable}
              onChange={(checked) => onPatchBlock(blockIndex, {
                summaryRow: checked ? { label: '合计', template: '{{totalAmount|AMOUNT_2}}', align: 'RIGHT' } : undefined,
              })}
            />
          </div>
          <div className="pstudio-switch-footer">
            <Switch
              size="sm"
              className="pstudio-switch-item"
              label="分页重复表头"
              checked={repeatHeader}
              disabled={!editable || !showHeader}
              onChange={(checked) => onPatchBlock(blockIndex, { repeatHeader: checked })}
            />
          </div>
        </div>

        <div className="pstudio-prop-grid-2">
          {showTitle ? (
            <FormField size="sm" label="表格标题">
              <input
                aria-label="表格标题"
                disabled={!editable}
                value={String(block.title ?? '')}
                onChange={(e) => onPatchBlock(blockIndex, { title: e.target.value })}
              />
            </FormField>
          ) : (
            <FormField size="sm" label="无记录占位提示">
              <input
                aria-label="无记录占位提示"
                disabled={!editable}
                value={String(block.emptyText ?? '暂无记录')}
                onChange={(e) => onPatchBlock(blockIndex, { emptyText: e.target.value })}
              />
            </FormField>
          )}
          <FormField size="sm" label="表格字号 (pt)">
            <input
              aria-label="表格字号 (pt)"
              type="number"
              step="0.5"
              disabled={!editable}
              value={String(block.fontSize ?? 8.5)}
              onChange={(e) => onPatchBlock(blockIndex, { fontSize: Math.min(18, Math.max(6, Number(e.target.value) || 8.5)) })}
            />
          </FormField>
          <FormField size="sm" label="表格字体">
            <Select
              size="sm"
              aria-label="表格字体"
              disabled={!editable}
              value={String(block.fontFamily ?? 'INHERIT')}
              clearable={false}
              options={[{ value: 'INHERIT', label: '跟随整页默认' }, ...printFontOptions()]}
              onChange={(v) => onPatchBlock(blockIndex, { fontFamily: v === 'INHERIT' ? undefined : v })}
            />
          </FormField>
        </div>

        {showRowIndex && (
          <FormField size="sm" label="序号列标题">
            <input
              aria-label="序号列标题"
              disabled={!editable}
              value={String(block.rowIndexLabel ?? '序号')}
              onChange={(e) => onPatchBlock(blockIndex, { rowIndexLabel: e.target.value })}
            />
          </FormField>
        )}

        <details className="pstudio-collapse-section">
          <summary className="pstudio-collapse-section__head">
            <span>数据与高级设置</span>
            <span className="pstudio-collapse-section__summary">
              {`${matchedListField?.label ?? String(block.path ?? 'items')} · ${tableBorderLabel(String(block.borderStyle ?? 'HORIZONTAL'))}`}
            </span>
          </summary>
          <div className="pstudio-collapse-section__body">
            <FormField size="sm" label="绑定数据源">
              <Select
                size="sm"
                value={String(block.path ?? 'items')}
                clearable={false}
                options={listFields.map((f) => ({
                  value: f.path,
                  label: `${f.label} (${f.path})`,
                }))}
                onChange={(v) => onPatchBlock(blockIndex, { path: v })}
              />
            </FormField>

            <div className="pstudio-prop-grid-2">
              <FormField size="sm" label="边框风格">
                <Select
                  size="sm"
                  value={String(block.borderStyle ?? 'HORIZONTAL')}
                  clearable={false}
                  options={(['HORIZONTAL', 'GRID', 'NONE'] as const).map((code) => ({
                    value: code,
                    label: tableBorderLabel(code),
                  }))}
                  onChange={(v) => onPatchBlock(blockIndex, { borderStyle: v })}
                />
              </FormField>
              <FormField size="sm" label="行高密度">
                <Select
                  size="sm"
                  value={String(block.density ?? 'NORMAL')}
                  clearable={false}
                  options={(['COMPACT', 'NORMAL', 'COMFORTABLE'] as const).map((code) => ({
                    value: code,
                    label: tableDensityLabel(code),
                  }))}
                  onChange={(v) => onPatchBlock(blockIndex, { density: v })}
                />
              </FormField>
            </div>

            {showTitle && (
              <FormField size="sm" label="无记录占位提示">
                <input
                  aria-label="无记录占位提示"
                  disabled={!editable}
                  value={String(block.emptyText ?? '暂无记录')}
                  onChange={(e) => onPatchBlock(blockIndex, { emptyText: e.target.value })}
                />
              </FormField>
            )}

            <FormField size="sm" label="末尾防篡改结束语">
              <input
                aria-label="末尾防篡改结束语"
                placeholder="例如 ——（以下空白）——"
                disabled={!editable}
                value={String(block.endMarkerText ?? '')}
                onChange={(e) => onPatchBlock(blockIndex, { endMarkerText: e.target.value })}
              />
            </FormField>
            {editable && !String(block.endMarkerText ?? '').trim() && (
              <Button size="sm" variant="text" onClick={() => onPatchBlock(blockIndex, { endMarkerText: '——（以下空白）——' })}>
                快速填入“以下空白”标记
              </Button>
            )}
          </div>
        </details>
      </div>

      {summary && (
        <div className="pstudio-prop-section">
          <p className="pstudio-prop-section__title">底部合计行配置</p>
          <div className="pstudio-prop-grid-2">
            <FormField size="sm" label="合计标题">
              <input
                aria-label="合计标题"
                disabled={!editable}
                value={String(summary.label ?? '合计')}
                onChange={(e) => onPatchBlock(blockIndex, { summaryRow: { ...summary, label: e.target.value } })}
              />
            </FormField>
            <FormField size="sm" label="对齐方式">
              <Select
                size="sm"
                value={String(summary.align ?? 'RIGHT')}
                clearable={false}
                options={[
                  { value: 'LEFT', label: '左对齐' },
                  { value: 'CENTER', label: '居中' },
                  { value: 'RIGHT', label: '右对齐' },
                ]}
                onChange={(v) => onPatchBlock(blockIndex, { summaryRow: { ...summary, align: v } })}
              />
            </FormField>
          </div>
          <FormField size="sm" label="合计模板或字段">
            <input
              aria-label="合计模板或字段"
              placeholder="例如 ¥{{totalAmount|AMOUNT_2}}"
              disabled={!editable}
              value={String(summary.template ?? summary.path ?? '')}
              onChange={(e) => onPatchBlock(blockIndex, { summaryRow: { ...summary, template: e.target.value, path: undefined } })}
            />
          </FormField>
        </div>
      )}

      <div className="pstudio-prop-section">
        <div className="pstudio-section-head">
          <p className="pstudio-prop-section__title">{`列表列管理 (${cols.length})`}</p>
          {editable && (
            <Button size="sm" variant="secondary" onClick={addCol}>
              <IconPlus size={13} /> 新增列
            </Button>
          )}
        </div>
        <div className="pstudio-outline-list">
          {cols.map((col, cIdx) => {
            const isActive = cIdx === activeColIdx
            const isHidden = Boolean(col.hidden)
            const colTitle = String(col.label ?? `列 ${cIdx + 1}`)
            return (
              <div key={String(col.id ?? cIdx)} className={`pstudio-col-row ${isActive ? 'is-active' : ''} ${isHidden ? 'is-hidden' : ''}`}>
                <ListItemButton
                  plain
                  className="pstudio-col-row__btn"
                  aria-label={colTitle}
                  aria-selected={isActive}
                  onSelect={() => onSelect({ kind: 'block', index: blockIndex, colIndex: cIdx })}
                  title={
                    <span className="pstudio-col-row__title">
                      <span className="pstudio-col-row__idx">{cIdx + 1}</span>
                      <span className="pstudio-col-row__name">{colTitle}</span>
                    </span>
                  }
                  badge={<span className="pstudio-col-row__weight">{`${Number(col.width ?? 1)}×`}</span>}
                />
                {editable && (
                  <div className="pstudio-card__actions pstudio-col-row__actions">
                    <IconActionButton label="前移列" icon={<IconChevronUp size={13} />} disabled={cIdx === 0} onClick={() => moveCol(cIdx, -1)} />
                    <IconActionButton label="后移列" icon={<IconChevronDown size={13} />} disabled={cIdx === cols.length - 1} onClick={() => moveCol(cIdx, 1)} />
                    <IconActionButton
                      label={isHidden ? `显示 ${String(col.label ?? '列')}` : `隐藏 ${String(col.label ?? '列')}`}
                      icon={isHidden ? <IconEyeOff size={13} /> : <IconEye size={13} />}
                      onClick={() => updateColAt(cIdx, { hidden: !isHidden })}
                    />
                    {cols.length > 1 && (
                      <IconActionButton
                        label={`移除列 ${String(col.label ?? '')}`}
                        icon={<IconTrash size={13} />}
                        onClick={() => {
                          const nextCols = cols.filter((_, i) => i !== cIdx)
                          onPatchBlock(blockIndex, { columns: nextCols })
                          onSelect({ kind: 'block', index: blockIndex, colIndex: Math.max(0, Math.min(cIdx, nextCols.length - 1)) })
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

      {activeCol && activeColIdx >= 0 && (
        <div className="pstudio-col-detail-card" role="region" aria-label="当前列属性详情">
          <p className="pstudio-prop-section__title">{`列属性 · ${String(activeCol.label ?? `列 ${activeColIdx + 1}`)} (#${activeColIdx + 1})`}</p>
          <div className="pstudio-prop-grid-2">
            <FormField size="sm" label="列标题">
              <input
                aria-label="表格列标题"
                disabled={!editable}
                value={String(activeCol.label ?? '')}
                onChange={(e) => updateColAt(activeColIdx, { label: e.target.value })}
              />
            </FormField>
            <FormField size="sm" label="列宽权重">
              <input
                aria-label="表格列宽权重"
                type="number"
                step="0.1"
                disabled={!editable}
                value={String(activeCol.width ?? 1)}
                onChange={(e) => updateColAt(activeColIdx, { width: Number(e.target.value) || 1 })}
              />
            </FormField>
          </div>

          {itemFields.length > 0 && (
            <FormField size="sm" label="绑定数据字段">
              <Select
                size="sm"
                value={String(activeCol.path ?? '')}
                options={itemFields.map((sub) => ({
                  value: sub.path,
                  label: `${sub.label} (${sub.path})`,
                }))}
                onChange={(val) => {
                  const hit = itemFields.find((s) => s.path === val)
                  updateColAt(activeColIdx, { path: val, label: hit ? hit.label : activeCol.label })
                }}
              />
            </FormField>
          )}

          <div className="pstudio-prop-grid-2">
            <div className="pstudio-field-group">
              <span className="pstudio-field-group__label">对齐方式</span>
              <SegmentedControl
                label="列对齐方式"
                value={String(activeCol.align ?? 'LEFT')}
                onChange={(v) => updateColAt(activeColIdx, { align: v })}
                items={[
                  { value: 'LEFT', label: '左' },
                  { value: 'CENTER', label: '中' },
                  { value: 'RIGHT', label: '右' },
                ]}
              />
            </div>
            <FormField size="sm" label="数值/日期格式">
              <Select
                size="sm"
                value={String(activeCol.format ?? 'NONE')}
                clearable={false}
                options={FORMAT_OPTIONS.map((code) => ({
                  value: code,
                  label: columnFormatLabel(code),
                }))}
                onChange={(v) => updateColAt(activeColIdx, { format: v })}
              />
            </FormField>
          </div>

          <div className="pstudio-switch-panel">
            <Switch
              size="sm"
              className="pstudio-switch-item"
              label="列文字加粗突出"
              checked={Boolean(activeCol.bold)}
              disabled={!editable}
              onChange={(checked) => updateColAt(activeColIdx, { bold: checked })}
            />
          </div>

          <details className="pstudio-collapse-section">
            <summary className="pstudio-collapse-section__head">
              <span>自定义字段路径与组合模板</span>
              <span className="pstudio-collapse-section__summary">{String(activeCol.path ?? '—')}</span>
            </summary>
            <div className="pstudio-collapse-section__body">
              <FormField size="sm" label="绑定字段路径 (path)">
                <input
                  aria-label="表格列字段"
                  disabled={!editable}
                  value={String(activeCol.path ?? '')}
                  onChange={(e) => updateColAt(activeColIdx, { path: e.target.value })}
                />
              </FormField>
              <FormField size="sm" label="多字段组合模板 (可选)">
                <input
                  aria-label="列组合模板"
                  placeholder="如 {{medicationName}} {{specification}}"
                  disabled={!editable}
                  value={String(activeCol.template ?? '')}
                  onChange={(e) => updateColAt(activeColIdx, { template: e.target.value || undefined })}
                />
              </FormField>
            </div>
          </details>
        </div>
      )}
    </>
  )
}
