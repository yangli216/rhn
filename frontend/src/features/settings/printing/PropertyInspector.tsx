import { Button, FormField, Icon, Select, Switch } from '../../../shared/ui'
import {
  CONDITION_OP_OPTIONS,
  extractTemplateField,
  FORMATTER_OPTIONS,
  nextElementId,
  type FieldOption,
  type LayoutConfig,
  type LayoutRecord,
} from './layoutModel'

function flowBlockTitle(type: string) {
  switch (type) {
    case 'fieldGrid': return '基本信息栅格'
    case 'section': return '正文段落'
    case 'text': return '文本'
    case 'table': return '明细表格'
    case 'repeatGrid': return '多列卡片网格'
    case 'signature': return '签名栏'
    case 'images': return '关键图像'
    case 'qrcode': return '二维码'
    case 'divider': return '分割线'
    case 'pageBreak': return '分页符'
    default: return type
  }
}

function canvasElementTitle(type: string) {
  switch (type) {
    case 'barcode': return '条码元素'
    case 'qrcode': return '二维码元素'
    case 'line': return '线条元素'
    case 'box': return '矩形框元素'
    case 'list': return '明细循环区'
    default: return '文字元素'
  }
}

export function CanvasElementInspector({
  element,
  fields,
  disabled,
  onPatch,
  onDelete,
}: {
  element: LayoutRecord
  fields: FieldOption[]
  disabled: boolean
  onPatch: (patch: LayoutRecord) => void
  onDelete: () => void
}) {
  const type = String(element.type ?? 'text')
  const boundField = type === 'barcode' || type === 'qrcode'
    ? String(element.path ?? '')
    : extractTemplateField(String(element.template ?? ''))
  const visibleWhen = (element.visibleWhen as LayoutRecord | undefined) ?? {}

  return (
    <fieldset className="print-element-properties">
      <legend>{canvasElementTitle(type)}{element.id ? ` (${String(element.id)})` : ''}</legend>
      <div className="print-bounds-grid">
        {(['xMm', 'yMm', 'widthMm', 'heightMm'] as const).map((key) => (
          <FormField size="sm" key={key} label={{ xMm: 'X', yMm: 'Y', widthMm: '宽', heightMm: '高' }[key]}>
            <input
              type="number"
              min="0"
              step="0.5"
              value={Number(element[key] ?? 0)}
              disabled={disabled}
              onChange={(event) => onPatch({ [key]: Number(event.target.value) })}
            />
          </FormField>
        ))}
      </div>

      {type === 'text' && (
        <>
          <FormField size="sm" label="绑定数据项">
            <Select
              size="sm"
              value={boundField}
              disabled={disabled}
              clearable
              searchable={false}
              placeholder="纯文本"
              options={fields.filter((f) => f.type !== 'barcode' && f.dataType !== 'LIST').map((field) => ({
                value: field.key, label: field.label, secondaryText: field.key,
              }))}
              onChange={(value) => {
                const field = fields.find((item) => item.key === value)
                if (field) onPatch({ template: `${field.label}：{{${field.key}}}` })
              }}
            />
          </FormField>
          <FormField size="sm" label="显示文本">
            <textarea
              rows={2}
              value={String(element.template ?? element.text ?? '')}
              disabled={disabled}
              onChange={(event) => onPatch(element.template != null ? { template: event.target.value } : { text: event.target.value })}
            />
          </FormField>
          <div className="print-coordinate-grid">
            <FormField size="sm" label="字号">
              <input
                type="number"
                min="5"
                max="72"
                value={Number(element.fontSize ?? 9)}
                disabled={disabled}
                onChange={(event) => onPatch({ fontSize: Number(event.target.value) })}
              />
            </FormField>
            <FormField size="sm" label="对齐">
              <Select
                size="sm"
                value={String(element.align ?? 'LEFT')}
                disabled={disabled}
                clearable={false}
                searchable={false}
                options={[
                  { value: 'LEFT', label: '左对齐' },
                  { value: 'CENTER', label: '居中' },
                  { value: 'RIGHT', label: '右对齐' },
                ]}
                onChange={(value) => onPatch({ align: value })}
              />
            </FormField>
          </div>
          <div className="print-coordinate-grid">
            <FormField size="sm" label="格式化">
              <Select
                size="sm"
                value={String(element.format ?? '')}
                disabled={disabled}
                clearable={false}
                searchable={false}
                options={FORMATTER_OPTIONS}
                onChange={(value) => onPatch({ format: value })}
              />
            </FormField>
            <FormField size="sm" label="溢出策略">
              <Select
                size="sm"
                value={String(element.overflow ?? 'WARN')}
                disabled={disabled}
                clearable={false}
                searchable={false}
                options={[
                  { value: 'WARN', label: '校验报错提示' },
                  { value: 'SHRINK', label: '自动微缩字号' },
                  { value: 'WRAP', label: '换行截断' },
                ]}
                onChange={(value) => onPatch({ overflow: value })}
              />
            </FormField>
          </div>
          <div className="print-format-switches">
            <Switch size="sm" label="粗体" checked={Boolean(element.bold)} disabled={disabled} onChange={(value) => onPatch({ bold: value })} />
            <Switch size="sm" label="边框" checked={Boolean(element.border)} disabled={disabled} onChange={(value) => onPatch({ border: value })} />
          </div>
        </>
      )}

      {(type === 'barcode' || type === 'qrcode') && (
        <>
          <FormField label={type === 'barcode' ? '条码数据字段' : '二维码数据字段'}>
            <Select
              value={String(element.path ?? 'barcode')}
              disabled={disabled}
              clearable={false}
              searchable={false}
              options={fields.filter((f) => f.dataType !== 'LIST').map((field) => ({
                value: field.key, label: field.label, secondaryText: field.key,
              }))}
              onChange={(value) => onPatch({ path: value })}
            />
          </FormField>
          {type === 'barcode' && (
            <div className="print-format-switches">
              <Switch size="sm" label="显示码值" checked={element.showText !== false} disabled={disabled} onChange={(value) => onPatch({ showText: value })} />
            </div>
          )}
        </>
      )}

      {(type === 'line' || type === 'box') && (
        <div className="print-coordinate-grid">
          <FormField label="线宽 (mm)">
            <input
              type="number"
              min="0.1"
              max="3"
              step="0.1"
              value={Number(element.lineWidthMm ?? 0.25)}
              disabled={disabled}
              onChange={(event) => onPatch({ lineWidthMm: Number(event.target.value) })}
            />
          </FormField>
          <div className="print-format-switches">
            <Switch size="sm" label="虚线" checked={Boolean(element.dashed)} disabled={disabled} onChange={(value) => onPatch({ dashed: value })} />
          </div>
        </div>
      )}

      <details className="print-sub-accordion">
        <summary>显示条件（可选）</summary>
        <FormField label="条件判断">
          <Select
            value={String(visibleWhen.op ?? '')}
            disabled={disabled}
            clearable={false}
            searchable={false}
            options={CONDITION_OP_OPTIONS}
            onChange={(op) => onPatch({ visibleWhen: op ? { ...visibleWhen, op } : undefined })}
          />
        </FormField>
        {Boolean(visibleWhen.op) && (
          <div className="print-coordinate-grid">
            <FormField label="条件字段">
              <Select
                value={String(visibleWhen.path ?? '')}
                disabled={disabled}
                clearable={false}
                searchable={false}
                options={fields.map((f) => ({ value: f.key, label: f.label }))}
                onChange={(path) => onPatch({ visibleWhen: { ...visibleWhen, path } })}
              />
            </FormField>
            {['EQ', 'NEQ'].includes(String(visibleWhen.op)) && (
              <FormField label="比对值">
                <input
                  value={String(visibleWhen.value ?? '')}
                  disabled={disabled}
                  onChange={(event) => onPatch({ visibleWhen: { ...visibleWhen, value: event.target.value } })}
                />
              </FormField>
            )}
          </div>
        )}
      </details>

      <Button size="sm" variant="danger" disabled={disabled} className="print-delete-element" onClick={onDelete}>
        <Icon name="close" /> 删除元素
      </Button>
    </fieldset>
  )
}

export function FlowBlockInspector({
  block,
  index,
  count,
  fields,
  disabled,
  onPatch,
  onDelete,
  onMove,
}: {
  block: LayoutRecord
  index: number
  count: number
  fields: FieldOption[]
  disabled: boolean
  onPatch: (patch: LayoutRecord) => void
  onDelete: () => void
  onMove: (direction: -1 | 1) => void
}) {
  const type = String(block.type ?? 'section')
  const scalarFields = fields.filter((f) => f.dataType !== 'LIST' && f.dataType !== 'IMAGE_LIST')
  const listFields = fields.filter((f) => f.dataType === 'LIST')
  const activeListDef = listFields.find((f) => f.key === String(block.path ?? ''))
  const subFields = activeListDef?.itemFields ?? []

  return (
    <fieldset className="print-element-properties">
      <legend>内容块 · {flowBlockTitle(type)}{block.id ? ` (${String(block.id)})` : ''}</legend>

      {['section', 'text'].includes(type) && (
        <>
          <FormField size="sm" label="区块标题">
            <input value={String(block.title ?? '')} disabled={disabled} onChange={(event) => onPatch({ title: event.target.value })} />
          </FormField>
          <FormField size="sm" label="绑定数据项">
            <Select
              size="sm"
              value={String(block.path ?? '')}
              disabled={disabled}
              clearable
              searchable={false}
              options={scalarFields.map((field) => ({ value: field.key, label: field.label, secondaryText: field.key }))}
              onChange={(value) => onPatch({ path: value })}
            />
          </FormField>
          <div className="print-coordinate-grid">
            <FormField size="sm" label="格式化">
              <Select size="sm" value={String(block.format ?? '')} disabled={disabled} clearable={false} searchable={false}
                options={FORMATTER_OPTIONS} onChange={(value) => onPatch({ format: value })} />
            </FormField>
            {type === 'section' && (
              <FormField size="sm" label="样式">
                <Select size="sm" value={String(block.style ?? 'BOX')} disabled={disabled} clearable={false} searchable={false}
                  options={[{ value: 'BOX', label: '边框卡片' }, { value: 'INLINE', label: '行内标签栏' }, { value: 'HIGHLIGHT', label: '重点高亮栏' }]}
                  onChange={(value) => onPatch({ style: value })} />
              </FormField>
            )}
          </div>
          {type === 'text' && (
            <FormField size="sm" label="静态/模板内容">
              <textarea rows={2} value={String(block.template ?? block.text ?? '')} disabled={disabled}
                onChange={(event) => onPatch(block.template != null ? { template: event.target.value } : { text: event.target.value })} />
            </FormField>
          )}
        </>
      )}

      {type === 'fieldGrid' && (
        <>
          <div className="print-coordinate-grid">
            <FormField size="sm" label="列数">
              <Select size="sm" value={String(block.columns ?? 2)} disabled={disabled} clearable={false} searchable={false}
                options={['1', '2', '3', '4'].map((v) => ({ value: v, label: `${v} 列` }))}
                onChange={(v) => onPatch({ columns: Number(v) })} />
            </FormField>
            <FormField size="sm" label="边框风格">
              <Select size="sm" value={String(block.borderStyle ?? 'GRID')} disabled={disabled} clearable={false} searchable={false}
                options={[{ value: 'GRID', label: '网格线' }, { value: 'UNDERLINE', label: '下划线' }, { value: 'NONE', label: '无边框' }]}
                onChange={(v) => onPatch({ borderStyle: v })} />
            </FormField>
          </div>
          <div className="print-sublist">
            <div className="print-sublist__head">
              <strong>栅格字段</strong>
              <Button size="sm" variant="text" disabled={disabled} onClick={() => {
                const current = Array.isArray(block.fields) ? (block.fields as LayoutRecord[]) : []
                const first = scalarFields[0]
                onPatch({
                  fields: [...current, { id: nextElementId('f', current), label: first?.label ?? '字段', path: first?.key ?? '' }],
                })
              }}>
                <Icon name="add" /> 加字段
              </Button>
            </div>
            {((block.fields as LayoutRecord[]) ?? []).map((f, fi) => {
              const gridCols = Math.min(4, Math.max(1, Number(block.columns ?? 2)))
              return (
                <div className="print-sublist__row is-grid-field" key={String(f.id ?? fi)}>
                  <input value={String(f.label ?? '')} disabled={disabled} aria-label={`栅格字段标题 ${fi + 1}`}
                    onChange={(e) => {
                      const next = [...((block.fields as LayoutRecord[]) ?? [])]
                      next[fi] = { ...next[fi], label: e.target.value }
                      onPatch({ fields: next })
                    }} />
                  <Select value={String(f.path ?? '')} disabled={disabled} clearable={false} searchable={false}
                    options={scalarFields.map((sf) => ({ value: sf.key, label: sf.label }))}
                    onChange={(v) => {
                      const next = [...((block.fields as LayoutRecord[]) ?? [])]
                      next[fi] = { ...next[fi], path: v }
                      onPatch({ fields: next })
                    }} />
                  <Select value={String(Math.min(gridCols, Math.max(1, Number(f.span ?? 1))))} disabled={disabled}
                    clearable={false} searchable={false}
                    options={Array.from({ length: gridCols }, (_, n) => ({ value: String(n + 1), label: `占${n + 1}列` }))}
                    onChange={(v) => {
                      const next = [...((block.fields as LayoutRecord[]) ?? [])]
                      next[fi] = { ...next[fi], span: Number(v) }
                      onPatch({ fields: next })
                    }} />
                  <Button variant="text" disabled={disabled} aria-label={`移除栅格字段 ${fi + 1}`}
                    onClick={() => onPatch({ fields: ((block.fields as LayoutRecord[]) ?? []).filter((_, idx) => idx !== fi) })}>
                    <Icon name="close" />
                  </Button>
                </div>
              )
            })}
          </div>
        </>
      )}

      {type === 'table' && (
        <>
          <div className="print-coordinate-grid">
            <FormField size="sm" label="绑定明细列表">
              <Select size="sm" value={String(block.path ?? '')} disabled={disabled} clearable={false} searchable={false}
                options={listFields.map((lf) => ({ value: lf.key, label: lf.label }))}
                onChange={(v) => onPatch({ path: v })} />
            </FormField>
            <FormField size="sm" label="边框风格">
              <Select size="sm" value={String(block.borderStyle ?? 'GRID')} disabled={disabled} clearable={false} searchable={false}
                options={[
                  { value: 'GRID', label: '全框线' },
                  { value: 'HORIZONTAL', label: '三线表（横线）' },
                  { value: 'NONE', label: '无框线' },
                ]}
                onChange={(v) => onPatch({ borderStyle: v })} />
            </FormField>
          </div>
          <div className="print-format-switches">
            <Switch size="sm" label="跨页重复表头" checked={block.repeatHeader !== false} disabled={disabled}
              onChange={(v) => onPatch({ repeatHeader: v })} />
            <Switch size="sm" label="显示序号列" checked={Boolean(block.showRowIndex)} disabled={disabled}
              onChange={(v) => onPatch({ showRowIndex: v })} />
          </div>
          <FormField size="sm" label="结尾截断提示">
            <input value={String(block.endMarkerText ?? '')} placeholder="如 ——（以下空白）——" disabled={disabled}
              onChange={(e) => onPatch({ endMarkerText: e.target.value })} />
          </FormField>
          <div className="print-sublist">
            <div className="print-sublist__head">
              <strong>表格列配置</strong>
              <Button size="sm" variant="text" disabled={disabled} onClick={() => {
                const cols = Array.isArray(block.columns) ? (block.columns as LayoutRecord[]) : []
                const sub = subFields[0]
                onPatch({
                  columns: [...cols, { id: nextElementId('col', cols), label: sub?.label ?? '新列', path: sub?.path ?? '', width: 1 }],
                })
              }}>
                <Icon name="add" /> 加列
              </Button>
            </div>
            {((block.columns as LayoutRecord[]) ?? []).map((col, ci) => (
              <div className="print-sublist__row is-table-col" key={String(col.id ?? ci)}>
                <input value={String(col.label ?? '')} disabled={disabled} aria-label={`列名 ${ci + 1}`}
                  onChange={(e) => {
                    const next = [...((block.columns as LayoutRecord[]) ?? [])]
                    next[ci] = { ...next[ci], label: e.target.value }
                    onPatch({ columns: next })
                  }} />
                <Select value={String(col.path ?? '')} disabled={disabled} clearable
                  searchable={false} placeholder="模板列"
                  options={subFields.map((sf) => ({ value: sf.path, label: sf.label }))}
                  onChange={(v) => {
                    const next = [...((block.columns as LayoutRecord[]) ?? [])]
                    next[ci] = { ...next[ci], path: v }
                    onPatch({ columns: next })
                  }} />
                <input type="number" min="0.3" max="10" step="0.1" value={Number(col.width ?? 1)} disabled={disabled}
                  aria-label={`列宽 ${ci + 1}`}
                  onChange={(e) => {
                    const next = [...((block.columns as LayoutRecord[]) ?? [])]
                    next[ci] = { ...next[ci], width: Number(e.target.value) }
                    onPatch({ columns: next })
                  }} />
                <Button variant="text" disabled={disabled} aria-label={`移除列 ${ci + 1}`}
                  onClick={() => onPatch({ columns: ((block.columns as LayoutRecord[]) ?? []).filter((_, idx) => idx !== ci) })}>
                  <Icon name="close" />
                </Button>
              </div>
            ))}
          </div>
        </>
      )}

      {type === 'qrcode' && (
        <>
          <FormField label="二维码字段">
            <Select value={String(block.path ?? '')} disabled={disabled} clearable={false} searchable={false}
              options={scalarFields.map((f) => ({ value: f.key, label: f.label }))}
              onChange={(v) => onPatch({ path: v })} />
          </FormField>
          <FormField label="边长 (mm)">
            <input type="number" min="10" max="60" value={Number(block.sizeMm ?? 22)} disabled={disabled}
              onChange={(e) => onPatch({ sizeMm: Number(e.target.value) })} />
          </FormField>
        </>
      )}

      <div className="print-block-order-actions">
        <Button size="sm" variant="secondary" disabled={disabled || index === 0} onClick={() => onMove(-1)}>
          <Icon name="chevron-up" /> 上移
        </Button>
        <Button size="sm" variant="secondary" disabled={disabled || index >= count - 1} onClick={() => onMove(1)}>
          <Icon name="chevron-down" /> 下移
        </Button>
      </div>
      <Button size="sm" variant="danger" disabled={disabled} className="print-delete-element" onClick={onDelete}>
        <Icon name="close" /> 删除内容块
      </Button>
    </fieldset>
  )
}

export function FlowHeaderFooterInspector({
  config,
  disabled,
  onPatchConfig,
}: {
  config: LayoutConfig
  disabled: boolean
  onPatchConfig: (next: LayoutConfig) => void
}) {
  const header = (config.header as LayoutRecord | undefined) ?? {}
  const footer = typeof config.footer === 'object' && config.footer != null ? (config.footer as LayoutRecord) : {}
  const watermark = (config.watermark as LayoutRecord | undefined) ?? {}

  return (
    <details className="print-sub-accordion">
      <summary>页眉、页脚与水印（V2）</summary>
      <FormField size="sm" label="主标题">
        <input value={String(header.title ?? config.title ?? '')} disabled={disabled}
          onChange={(e) => onPatchConfig({ ...config, title: e.target.value, header: { ...header, title: e.target.value } })} />
      </FormField>
      <FormField size="sm" label="续页页眉模板">
        <input value={String(header.continuationHeaderTemplate ?? '')} placeholder="如 门诊处方（续页）· {{resident.fullName}}" disabled={disabled}
          onChange={(e) => onPatchConfig({ ...config, header: { ...header, continuationHeaderTemplate: e.target.value } })} />
      </FormField>
      <div className="print-coordinate-grid">
        <FormField size="sm" label="页脚左侧">
          <input value={String(footer.leftTemplate ?? '')} disabled={disabled}
            onChange={(e) => onPatchConfig({ ...config, footer: { ...footer, leftTemplate: e.target.value, showPageNumber: footer.showPageNumber !== false } })} />
        </FormField>
        <FormField size="sm" label="水印文本">
          <input value={String(watermark.text ?? '')} placeholder="留空不显示" disabled={disabled}
            onChange={(e) => onPatchConfig({ ...config, watermark: e.target.value ? { ...watermark, text: e.target.value } : undefined })} />
        </FormField>
      </div>
    </details>
  )
}
