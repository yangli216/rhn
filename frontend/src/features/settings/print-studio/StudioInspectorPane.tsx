import { IconRefresh } from '@tabler/icons-react'
import {
  type PrintDocumentDefinition,
  type PrintLayoutMode,
  type PrintMediaProfile,
  type PrintTemplateDraft,
  type PrintValidationReport,
  type RhnApi,
} from '../../../shared/api'
import {
  Alert,
  Button,
  EmptyState,
  FormField,
  Select,
  StatusBadge,
  Switch,
  Tabs,
} from '../../../shared/ui'
import { CONDITION_OP_OPTIONS, extractTemplateField, FORMATTER_OPTIONS } from '../printing/layoutModel'
import {
  blockTypeLabel,
  canvasNodeTypeLabel,
  printFontOptions,
  resolveBorderConfig,
  type AlignDirection,
  type DocConfig,
  type JsonRecord,
  type PaperMetrics,
  type SizeMatchMode,
  type StudioField,
  type StudioSelection,
} from './studioModel'
import type { StudioInspectorTab } from './StudioHeaderBar'
import { BorderInspectorSection } from './BorderInspectorSection'
import { FieldGridInspectorSection } from './FieldGridInspectorSection'
import { StudioAiAssistantPane } from './StudioAiAssistantPane'
import { TableInspectorSection } from './TableInspectorSection'

interface StudioInspectorPaneProps {
  api: RhnApi
  draft: PrintTemplateDraft
  definition: PrintDocumentDefinition
  definitions: PrintDocumentDefinition[]
  mediaProfiles: PrintMediaProfile[]
  selectedMediaId: string
  paper: PaperMetrics
  layoutMode: PrintLayoutMode
  legacyCanvas: boolean
  editable: boolean
  config: DocConfig
  rawJson: string
  jsonError: string | null
  fields: StudioField[]
  selection: StudioSelection
  inspectorTab: StudioInspectorTab
  validationReport: PrintValidationReport | null
  validating: boolean
  onInspectorTabChange: (tab: StudioInspectorTab) => void
  onChangeDefinition: (definitionId: string) => void
  onChangeMedia: (mediaId: string) => void
  onPatchPaper: (patch: JsonRecord) => void
  onChangeRawJson: (raw: string) => void
  onPatchHeader: (patch: JsonRecord) => void
  onPatchFooter: (patch: JsonRecord) => void
  onPatchBlock: (index: number, patch: JsonRecord) => void
  onPatchNode: (index: number, patch: JsonRecord) => void
  onSelect: (selection: StudioSelection) => void
  onAlignNodes: (dir: AlignDirection) => void
  onArrangeGrid: (cols: 2 | 3) => void
  onMatchSize: (mode: SizeMatchMode) => void
  onRevalidate: () => void
  onLocateElementId: (elementId: string) => void
  onApplyAiConfig: (nextJson: string, nextSchema?: string) => void
}

export function StudioInspectorPane({
  api,
  draft,
  definition,
  definitions,
  mediaProfiles,
  selectedMediaId,
  paper,
  layoutMode,
  legacyCanvas,
  editable,
  config,
  rawJson,
  jsonError,
  fields,
  selection,
  inspectorTab,
  validationReport,
  validating,
  onInspectorTabChange,
  onChangeDefinition,
  onChangeMedia,
  onPatchPaper,
  onChangeRawJson,
  onPatchHeader,
  onPatchFooter,
  onPatchBlock,
  onPatchNode,
  onSelect,
  onAlignNodes,
  onArrangeGrid,
  onMatchSize,
  onRevalidate,
  onLocateElementId,
  onApplyAiConfig,
}: StudioInspectorPaneProps) {
  const activeBlock = selection.kind === 'block' ? config.blocks?.[selection.index] : undefined
  const activeColIdx = selection.kind === 'block' ? selection.colIndex : undefined
  const activeFieldIdx = selection.kind === 'block' ? selection.fieldIndex : undefined
  const activeNodeIdx = selection.kind === 'nodes' && selection.indices.length === 1 ? selection.indices[0] : null
  const activeNode = activeNodeIdx != null ? config.elements?.[activeNodeIdx] : undefined

  const fontOverrideOptions = [
    { value: 'INHERIT', label: '跟随整页默认' },
    ...printFontOptions(),
  ]
  const fieldOptions = fields.filter((field) => field.dataType !== 'LIST')
    .map(({ path, label }) => ({ value: path, label, secondaryText: path }))

  const renderFieldBinding = (node: JsonRecord, patch: (value: JsonRecord) => void) => {
    const path = String(node.path ?? '')
    const template = String(node.template ?? '')
    return (
      <div className="pstudio-prop-grid-2">
        <FormField size="sm" label="绑定数据项">
          <Select size="sm" disabled={!editable} value={path || extractTemplateField(template)}
            placeholder="选择数据项" options={fieldOptions}
            onChange={(value) => patch({ path: value || undefined, template: undefined })} />
        </FormField>
        <FormField size="sm" label="格式化">
          <Select size="sm" disabled={!editable || !path || Boolean(template)} value={String(node.format ?? '')}
            clearable={false} options={FORMATTER_OPTIONS}
            onChange={(value) => patch({ format: value || undefined })} />
        </FormField>
      </div>
    )
  }

  const renderProps = () => {
    if (selection.kind === 'header') {
      return (
        <div className="pstudio-prop-section">
          <p className="pstudio-prop-section__title">页眉抬头设置</p>
          <FormField size="sm" label="主标题模板">
            <input
              aria-label="页眉主标题"
              disabled={!editable}
              value={String(config.header?.title ?? '')}
              onChange={(e) => onPatchHeader({ title: e.target.value })}
            />
          </FormField>
          <FormField size="sm" label="副标题模板">
            <input
              aria-label="页眉副标题"
              disabled={!editable}
              value={String(config.header?.subtitle ?? '')}
              onChange={(e) => onPatchHeader({ subtitle: e.target.value })}
            />
          </FormField>
          <FormField size="sm" label="页眉字体">
            <Select
              size="sm"
              aria-label="页眉字体"
              disabled={!editable}
              value={String(config.header?.fontFamily ?? 'INHERIT')}
              clearable={false}
              options={fontOverrideOptions}
              onChange={(v) => onPatchHeader({ fontFamily: v === 'INHERIT' ? undefined : v })}
            />
          </FormField>
          <div className="pstudio-prop-grid-2">
            <FormField size="sm" label="机构字号 (pt)">
              <input
                aria-label="机构字号 (pt)"
                type="number"
                step="0.5"
                min={6}
                max={24}
                disabled={!editable}
                value={String(config.header?.orgFontSize ?? 11)}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isFinite(n) && n > 0) onPatchHeader({ orgFontSize: Math.min(24, n) })
                }}
                onBlur={(e) => {
                  const n = Number(e.target.value) || 11
                  onPatchHeader({ orgFontSize: Math.min(24, Math.max(6, n)) })
                }}
              />
            </FormField>
            <FormField size="sm" label="主标题字号 (pt)">
              <input
                aria-label="主标题字号 (pt)"
                type="number"
                step="0.5"
                min={8}
                max={28}
                disabled={!editable}
                value={String(config.header?.titleFontSize ?? 16)}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isFinite(n) && n > 0) onPatchHeader({ titleFontSize: Math.min(28, n) })
                }}
                onBlur={(e) => {
                  const n = Number(e.target.value) || 16
                  onPatchHeader({ titleFontSize: Math.min(28, Math.max(8, n)) })
                }}
              />
            </FormField>
          </div>
          <BorderInspectorSection
            border={resolveBorderConfig(config.header, 'header')}
            editable={editable}
            onChange={(border) => onPatchHeader({ border, showDivider: undefined })}
          />
        </div>
      )
    }

    if (selection.kind === 'footer') {
      return (
        <div className="pstudio-prop-section">
          <p className="pstudio-prop-section__title">页脚说明设置</p>
          <FormField size="sm" label="页脚文本">
            <input
              aria-label="页脚文本"
              disabled={!editable}
              value={String(config.footer?.text ?? '')}
              onChange={(e) => onPatchFooter({ text: e.target.value })}
            />
          </FormField>
          {editable && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onPatchFooter({ text: '第{{pageNumber}}页 / 共{{pageCount}}页' })}
            >
              填入标准页码格式
            </Button>
          )}
          <BorderInspectorSection
            border={resolveBorderConfig(config.footer, 'footer')}
            editable={editable}
            onChange={(border) => onPatchFooter({ border, showDivider: undefined })}
          />
        </div>
      )
    }

    if (selection.kind === 'block' && activeBlock) {
      const idx = selection.index
      const bType = String(activeBlock.type ?? 'section')
      const blockBorderEl = (
        <BorderInspectorSection
          key={String(activeBlock.id ?? idx)}
          title={bType === 'table' || bType === 'fieldGrid' || bType === 'repeatGrid' ? '区块外框' : '边框'}
          border={resolveBorderConfig(activeBlock, 'block')}
          editable={editable}
          onChange={(border) => onPatchBlock(idx, { border })}
        />
      )

      if (bType === 'table') {
        return (
          <>
            <TableInspectorSection
              blockIndex={idx}
              block={activeBlock}
              colIndex={activeColIdx}
              editable={editable}
              fields={fields}
              onPatchBlock={onPatchBlock}
              onSelect={onSelect}
            />
            {blockBorderEl}
          </>
        )
      }

      if (bType === 'fieldGrid') {
        return (
          <>
            <FieldGridInspectorSection
              blockIndex={idx}
              block={activeBlock}
              fieldIndex={activeFieldIdx}
              editable={editable}
              fields={fields}
              onPatchBlock={onPatchBlock}
              onSelect={onSelect}
            />
            {blockBorderEl}
          </>
        )
      }

      return (
        <>
          <div className="pstudio-prop-section">
            <p className="pstudio-prop-section__title">{`区块属性 · ${blockTypeLabel(bType)}`}</p>

            {(bType === 'section' || bType === 'text') && (
              <>
                <FormField size="sm" label="段落标题">
                  <input
                    aria-label="段落标题"
                    disabled={!editable}
                    value={String(activeBlock.title ?? '')}
                    onChange={(e) => onPatchBlock(idx, { title: e.target.value })}
                  />
                </FormField>
                {renderFieldBinding(activeBlock, (patch) => onPatchBlock(idx, patch))}
                {bType === 'section' && <FormField size="sm" label="显示样式">
                  <Select
                    size="sm"
                    value={String(activeBlock.style ?? 'PLAIN')}
                    clearable={false}
                    options={[
                      { value: 'LABELED', label: '无框左标签同行' },
                      { value: 'INLINE', label: '浅底同行表格' },
                      { value: 'HIGHLIGHT', label: '高亮同行强调' },
                      { value: 'PLAIN', label: '纯文本段落' },
                      { value: 'BOX', label: '线框强调区块' },
                    ]}
                    disabled={!editable}
                    onChange={(v) => onPatchBlock(idx, { style: v })}
                  />
                </FormField>}
                <div className="pstudio-prop-grid-2">
                  <FormField size="sm" label="字号 (pt)">
                    <input
                      aria-label="段落字号"
                      type="number"
                      step="0.5"
                      min={6}
                      max={20}
                      disabled={!editable}
                      value={String(activeBlock.fontSize ?? config.paper?.fontSize ?? 9)}
                      onChange={(e) => {
                        const n = Number(e.target.value)
                        if (Number.isFinite(n) && n > 0) onPatchBlock(idx, { fontSize: Math.min(20, n) })
                      }}
                      onBlur={(e) => {
                        const n = Number(e.target.value) || 9
                        onPatchBlock(idx, { fontSize: Math.min(20, Math.max(6, n)) })
                      }}
                    />
                  </FormField>
                  <FormField size="sm" label="段落字体">
                    <Select
                      size="sm"
                      aria-label="段落字体"
                      disabled={!editable}
                      value={String(activeBlock.fontFamily ?? 'INHERIT')}
                      clearable={false}
                      options={fontOverrideOptions}
                      onChange={(v) => onPatchBlock(idx, { fontFamily: v === 'INHERIT' ? undefined : v })}
                    />
                  </FormField>
                </div>
                <FormField size="sm" label="内容模板">
                  <textarea
                    rows={3}
                    aria-label="段落内容模板"
                    disabled={!editable}
                    value={String(activeBlock.template ?? activeBlock.text ?? '')}
                    onChange={(e) => onPatchBlock(idx, { template: e.target.value })}
                  />
                </FormField>
              </>
            )}

            {bType === 'signature' && (
              <>
                <FormField size="sm" label="左侧签名标签">
                  <input
                    aria-label="左侧签名标签"
                    disabled={!editable}
                    value={String(activeBlock.leftLabel ?? '')}
                    onChange={(e) => onPatchBlock(idx, { leftLabel: e.target.value })}
                  />
                </FormField>
                <FormField size="sm" label="右侧签名标签">
                  <input
                    aria-label="右侧签名标签"
                    disabled={!editable}
                    value={String(activeBlock.rightLabel ?? '')}
                    onChange={(e) => onPatchBlock(idx, { rightLabel: e.target.value })}
                  />
                </FormField>
              </>
            )}

            {bType === 'divider' && (
              <FormField size="sm" label="下间距 (pt)">
                <input
                  aria-label="分割线下间距 (pt)"
                  type="number"
                  step="1"
                  min={0}
                  max={24}
                  disabled={!editable}
                  value={String(activeBlock.spacingAfter ?? 6)}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    if (Number.isFinite(n) && n >= 0) onPatchBlock(idx, { spacingAfter: Math.min(24, n) })
                  }}
                />
              </FormField>
            )}

            {bType === 'qrcode' && (
              <div className="pstudio-prop-grid-2">
                <FormField size="sm" label="绑定字段">
                  <input
                    aria-label="二维码绑定字段"
                    disabled={!editable}
                    value={String(activeBlock.path ?? '')}
                    onChange={(e) => onPatchBlock(idx, { path: e.target.value })}
                  />
                </FormField>
                <FormField size="sm" label="尺寸 (mm)">
                  <input
                    aria-label="二维码尺寸"
                    type="number"
                    disabled={!editable}
                    value={String(activeBlock.sizeMm ?? 18)}
                    onChange={(e) => onPatchBlock(idx, { sizeMm: Number(e.target.value) || 18 })}
                  />
                </FormField>
              </div>
            )}
          </div>
          {bType === 'divider' ? (
            <BorderInspectorSection
              key={String(activeBlock.id ?? idx)}
              line
              border={resolveBorderConfig(activeBlock, 'divider')}
              editable={editable}
              onChange={(border) => onPatchBlock(idx, { border })}
            />
          ) : bType !== 'pageBreak' && blockBorderEl}
        </>
      )
    }

    if (selection.kind === 'nodes' && selection.indices.length > 1) {
      return (
        <div className="pstudio-prop-section">
          <p className="pstudio-prop-section__title">{`多选批量排版（已选 ${selection.indices.length} 项）`}</p>
          <div className="pstudio-chip-row">
            <Button size="sm" variant="secondary" disabled={!editable} onClick={() => onAlignNodes('LEFT')}>左对齐</Button>
            <Button size="sm" variant="secondary" disabled={!editable} onClick={() => onAlignNodes('CENTER_X')}>居中对齐</Button>
            <Button size="sm" variant="secondary" disabled={!editable} onClick={() => onArrangeGrid(2)}>排 2 列</Button>
            <Button size="sm" variant="secondary" disabled={!editable} onClick={() => onArrangeGrid(3)}>排 3 列</Button>
            <Button size="sm" variant="secondary" disabled={!editable} onClick={() => onMatchSize('WIDTH')}>等宽</Button>
            <Button size="sm" variant="secondary" disabled={!editable} onClick={() => onMatchSize('FULL_WIDTH')}>通栏</Button>
          </div>
        </div>
      )
    }

    if (activeNodeIdx != null && activeNode) {
      const nType = String(activeNode.type ?? 'text')
      const condition = activeNode.visibleWhen as JsonRecord | undefined
      return (
        <div className="pstudio-prop-section">
          <p className="pstudio-prop-section__title">{`元素属性 · ${canvasNodeTypeLabel(nType)}`}</p>
          <div className="pstudio-prop-grid-2">
            <FormField size="sm" label="X 坐标 (mm)">
              <input
                aria-label="X 坐标 (mm)"
                type="number"
                step="0.5"
                disabled={!editable}
                value={String(activeNode.xMm ?? 0)}
                onChange={(e) => onPatchNode(activeNodeIdx, { xMm: Number(e.target.value) || 0 })}
              />
            </FormField>
            <FormField size="sm" label="Y 坐标 (mm)">
              <input
                aria-label="Y 坐标 (mm)"
                type="number"
                step="0.5"
                disabled={!editable}
                value={String(activeNode.yMm ?? 0)}
                onChange={(e) => onPatchNode(activeNodeIdx, { yMm: Number(e.target.value) || 0 })}
              />
            </FormField>
            <FormField size="sm" label="宽度 (mm)">
              <input
                aria-label="宽度 (mm)"
                type="number"
                step="0.5"
                disabled={!editable}
                value={String(activeNode.widthMm ?? 20)}
                onChange={(e) => onPatchNode(activeNodeIdx, { widthMm: Math.max(2, Number(e.target.value) || 2) })}
              />
            </FormField>
            <FormField size="sm" label="高度 (mm)">
              <input
                aria-label="高度 (mm)"
                type="number"
                step="0.5"
                disabled={!editable}
                value={String(activeNode.heightMm ?? 7)}
                onChange={(e) => onPatchNode(activeNodeIdx, { heightMm: Math.max(1, Number(e.target.value) || 1) })}
              />
            </FormField>
          </div>

          {nType === 'list' && activeNode.fixedLines === true && (
            <FixedRowTableProperties node={activeNode} editable={editable}
              onChange={(patch) => onPatchNode(activeNodeIdx, patch)} />
          )}

          {nType === 'text' && (
            <>
              {renderFieldBinding(activeNode, (patch) => onPatchNode(activeNodeIdx, patch))}
              <FormField size="sm" label="文本内容 / {{字段}}">
                <input
                  aria-label="文本内容模板"
                  disabled={!editable}
                  value={String(activeNode.template ?? activeNode.text ?? '')}
                  onChange={(e) => onPatchNode(activeNodeIdx, { template: e.target.value })}
                />
              </FormField>
              <div className="pstudio-prop-grid-2">
                <FormField size="sm" label="字号 (pt)">
                  <input
                    aria-label="字号 (pt)"
                    type="number"
                    disabled={!editable}
                    value={String(activeNode.fontSize ?? 9)}
                    onChange={(e) => onPatchNode(activeNodeIdx, { fontSize: Math.max(6, Number(e.target.value) || 9) })}
                  />
                </FormField>
                <FormField size="sm" label="水平对齐">
                  <Select
                    size="sm"
                    disabled={!editable}
                    value={String(activeNode.align ?? 'LEFT')}
                    clearable={false}
                    options={[
                      { value: 'LEFT', label: '左对齐' },
                      { value: 'CENTER', label: '居中' },
                      { value: 'RIGHT', label: '右对齐' },
                    ]}
                    onChange={(v) => onPatchNode(activeNodeIdx, { align: v })}
                  />
                </FormField>
              </div>
              <FormField size="sm" label="溢出策略">
                <Select size="sm" disabled={!editable} value={String(activeNode.overflow ?? 'WARN')}
                  clearable={false} options={[
                    { value: 'WARN', label: '提示溢出' },
                    { value: 'WRAP', label: '换行截断' },
                    { value: 'SHRINK', label: '缩小字号' },
                  ]} onChange={(overflow) => onPatchNode(activeNodeIdx, { overflow })} />
              </FormField>
              <FormField size="sm" label="文本字体">
                <Select
                  size="sm"
                  aria-label="文本字体"
                  disabled={!editable}
                  value={String(activeNode.fontFamily ?? 'INHERIT')}
                  clearable={false}
                  options={fontOverrideOptions}
                  onChange={(v) => onPatchNode(activeNodeIdx, { fontFamily: v === 'INHERIT' ? undefined : v })}
                />
              </FormField>
            </>
          )}

          {(nType === 'barcode' || nType === 'qrcode') && (
            <FormField size="sm" label="条码/二维码字段路径">
              <input
                aria-label="条码绑定字段"
                disabled={!editable}
                value={String(activeNode.path ?? '')}
                onChange={(e) => onPatchNode(activeNodeIdx, { path: e.target.value })}
              />
            </FormField>
          )}
          {nType === 'barcode' && (
            <Switch size="sm" label="显示码值" checked={activeNode.showText !== false} disabled={!editable}
              onChange={(showText) => onPatchNode(activeNodeIdx, { showText })} />
          )}
          <details className="pstudio-collapse-section">
            <summary className="pstudio-collapse-section__head">显示条件</summary>
            <div className="pstudio-collapse-section__body">
              <FormField size="sm" label="条件判断">
                <Select size="sm" disabled={!editable} value={String(condition?.op ?? '')} clearable={false}
                  options={CONDITION_OP_OPTIONS}
                  onChange={(op) => onPatchNode(activeNodeIdx, { visibleWhen: op ? { ...condition, op } : undefined })} />
              </FormField>
              {Boolean(condition?.op) && <FormField size="sm" label="条件字段">
                <Select size="sm" disabled={!editable} value={String(condition?.path ?? '')} clearable={false}
                  options={fieldOptions}
                  onChange={(path) => onPatchNode(activeNodeIdx, { visibleWhen: { ...condition, path } })} />
              </FormField>}
              {['EQ', 'NEQ'].includes(String(condition?.op)) && <FormField size="sm" label="比对值">
                <input disabled={!editable} value={String(condition?.value ?? '')}
                  onChange={(event) => onPatchNode(activeNodeIdx, { visibleWhen: { ...condition, value: event.target.value } })} />
              </FormField>}
            </div>
          </details>
          <BorderInspectorSection
            key={String(activeNode.id ?? activeNodeIdx)}
            line={nType === 'line'}
            border={resolveBorderConfig(activeNode, nType === 'line' ? 'canvasLine' : 'canvas', legacyCanvas)}
            editable={editable}
            onChange={(border) => onPatchNode(activeNodeIdx, { border })}
          />
        </div>
      )
    }

    return (
      <div className="pstudio-prop-section">
        <p className="pstudio-prop-section__title">页面与纸张配置</p>
        <div className="pstudio-kv-readout">
          <span>{`单据类型：${definition.documentName}`}</span>
          <span>{`布局规范：${draft.layoutSchema} (${layoutMode === 'CANVAS' ? '自由画布' : '栅格文档'})`}</span>
          <span>{`物理尺寸：${paper.widthMm} × ${paper.continuous ? '连续自适应' : paper.heightMm} mm`}</span>
          <span>{`安全边距：上${paper.marginTopMm} · 右${paper.marginRightMm} · 下${paper.marginBottomMm} · 左${paper.marginLeftMm} mm`}</span>
        </div>
        <FormField size="sm" label="单据类型">
          <Select size="sm" value={definition.id} disabled={!editable || Boolean(draft.templateId)} clearable={false}
            options={definitions.map((item) => ({ value: item.id, label: item.documentName, secondaryText: item.documentType }))}
            onChange={onChangeDefinition} />
        </FormField>
        <FormField size="sm" label="纸张 / 标签介质">
          <Select
            size="sm"
            value={selectedMediaId}
            disabled={!editable}
            clearable={false}
            options={mediaProfiles.map((m) => ({
              value: m.id,
              label: m.mediaName,
              secondaryText: `${m.widthMm}×${m.heightMm ?? '连续'}mm`,
            }))}
            onChange={onChangeMedia}
          />
        </FormField>
        <div className="pstudio-prop-grid-2">
          <FormField size="sm" label="模板默认字体">
            <Select
              size="sm"
              aria-label="模板默认字体"
              disabled={!editable}
              value={String(config.paper?.fontFamily ?? 'NOTO_SANS_SC')}
              clearable={false}
              options={printFontOptions()}
              onChange={(v) => onPatchPaper({ fontFamily: v })}
            />
          </FormField>
          <FormField size="sm" label="默认字号 (pt)">
            <input
              aria-label="模板默认字号"
              type="number"
              step="0.5"
              min={6}
              max={20}
              disabled={!editable}
              value={String(config.paper?.fontSize ?? 9)}
              onChange={(e) => {
                const n = Number(e.target.value)
                if (Number.isFinite(n) && n > 0) onPatchPaper({ fontSize: Math.min(20, n) })
              }}
              onBlur={(e) => {
                const n = Number(e.target.value) || 9
                onPatchPaper({ fontSize: Math.min(20, Math.max(6, n)) })
              }}
            />
          </FormField>
        </div>
        {layoutMode === 'FLOW' && (
          <div className="pstudio-chip-row">
            <Button size="sm" variant="secondary" onClick={() => onSelect({ kind: 'header' })}>编辑页眉</Button>
            <Button size="sm" variant="secondary" onClick={() => onSelect({ kind: 'footer' })}>编辑页脚</Button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="pstudio-inspector">
      <Tabs
        label="检视面板切换"
        value={inspectorTab}
        onChange={onInspectorTabChange}
        items={[
          { value: 'PROPS', label: '属性' },
          { value: 'VALIDATION', label: '校验', meta: validationReport ? String(validationReport.issues.length) : undefined },
          { value: 'AI', label: 'AI 助手' },
        ]}
      />

      {inspectorTab === 'PROPS' && (
        <>
          {renderProps()}
          <details className="pstudio-json-details">
            <summary className="pstudio-prop-section__title">高级布局源码 JSON</summary>
            {jsonError && <Alert tone="error">{jsonError}</Alert>}
            <FormField size="sm" label="高级布局配置 JSON">
              <textarea
                aria-label="高级布局配置 JSON"
                className="pstudio-json-textarea"
                readOnly={!editable}
                value={rawJson}
                onChange={(e) => onChangeRawJson(e.target.value)}
              />
            </FormField>
          </details>
        </>
      )}

      {inspectorTab === 'VALIDATION' && (
        <div className="pstudio-inspector">
          <div className="pstudio-section-head">
            <StatusBadge tone={validationReport?.valid !== false ? 'success' : 'danger'}>
              {validationReport
                ? (validationReport.valid ? `通过 · ${validationReport.pageCount} 页` : `${validationReport.issues.length} 项待处理`)
                : '等待校验'}
            </StatusBadge>
            <Button size="sm" variant="secondary" busy={validating} onClick={onRevalidate}>
              <IconRefresh size={14} /> 立即校验
            </Button>
          </div>

          {!validationReport?.issues.length ? (
            <EmptyState title="当前版式无校验问题" copy="服务端校验通过，可直接保存或提交审核。" />
          ) : (
            <div className="pstudio-issue-list">
              {validationReport.issues.map((issue, idx) => (
                <div
                  key={`${issue.code}-${idx}`}
                  className="pstudio-issue-card"
                  onClick={() => issue.elementId && onLocateElementId(issue.elementId)}
                >
                  <div className="pstudio-section-head">
                    <StatusBadge tone={issue.severity === 'ERROR' ? 'danger' : 'warning'}>
                      {issue.severity === 'ERROR' ? '阻断' : '警告'}
                    </StatusBadge>
                    {issue.elementId && <span className="pstudio-card__code">{issue.elementId}</span>}
                  </div>
                  <span>{issue.message}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {inspectorTab === 'AI' && (
        <StudioAiAssistantPane
          api={api}
          draft={draft}
          definition={definition}
          selectedMediaId={selectedMediaId}
          layoutMode={layoutMode}
          editable={editable}
          config={config}
          rawJson={rawJson}
          selection={selection}
          active={inspectorTab === 'AI'}
          onApplyAiConfig={onApplyAiConfig}
        />
      )}
    </div>
  )
}

function FixedRowTableProperties({ node, editable, onChange }: {
  node: JsonRecord
  editable: boolean
  onChange: (patch: JsonRecord) => void
}) {
  const columns = Array.isArray(node.columns) ? node.columns as JsonRecord[] : []
  const rowHeight = Number(node.rowHeightMm ?? 6)
  const headerRows = columns.some((column) => String(column.headerGroup ?? '').trim()) ? 2 : 1
  const capacity = Math.max(0, Math.floor(Number(node.heightMm) / rowHeight + 0.000001) - headerRows)

  const changeWidth = (index: number, width: number) => {
    let offset = 0
    const nextColumns = columns.map((column, columnIndex) => {
      const nextWidth = columnIndex === index ? width : Number(column.widthMm)
      const nextColumn = { ...column, widthMm: nextWidth, xOffsetMm: offset }
      offset += nextWidth
      return nextColumn
    })
    onChange({ columns: nextColumns, widthMm: offset })
  }

  return (
    <>
      <FormField size="sm" label="物理行距 (mm)" hint={`每页可用 ${capacity || 0} 个物理行`}>
        <input type="number" min={2} step="0.1" disabled={!editable} value={rowHeight}
          onChange={(event) => onChange({ rowHeightMm: Math.max(2, Number(event.target.value)) })} />
      </FormField>
      <FormField size="sm" label="每格文字行数">
        <Select size="sm" disabled={!editable} value={String(node.textLinesPerRow ?? 1)}
          clearable={false} options={[
            { value: '1', label: '1 行' },
            { value: '2', label: '2 行' },
          ]} onChange={(value) => onChange({ textLinesPerRow: Number(value) })} />
      </FormField>
      {columns.map((column, index) => (
        <div className="pstudio-prop-grid-2" key={String(column.id ?? column.path)}>
          <FormField size="sm" label={`${String(column.label ?? column.path)}列宽 (mm)`}>
            <input type="number" min={2} step="0.1" disabled={!editable} value={Number(column.widthMm)}
              onChange={(event) => changeWidth(index, Math.max(2, Number(event.target.value)))} />
          </FormField>
          <FormField size="sm" label={`${String(column.label ?? column.path)}字号 (pt)`}>
            <input type="number" min={5} max={72} step="0.5" disabled={!editable} value={Number(column.fontSize ?? 8)}
              onChange={(event) => onChange({ columns: columns.map((item, itemIndex) => itemIndex === index
                ? { ...item, fontSize: Math.min(72, Math.max(5, Number(event.target.value))) }
                : item) })} />
          </FormField>
        </div>
      ))}
    </>
  )
}
