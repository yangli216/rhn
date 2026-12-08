import type {
  PrintDocumentDefinition,
  PrintMediaProfile,
  PrintTemplateDraft,
  PrintValidationReport,
  RhnApi,
} from '../../../shared/api'
import { Alert, Button, EmptyState, FormField, Icon, Select, StatusBadge, Tabs } from '../../../shared/ui'
import type { AlignDirection, DistributeDirection, SizeMatchMode } from './canvasAlign'
import { CanvasMultiSelectionPanel } from './CanvasArrangeToolbar'
import type { FieldOption, LayoutConfig, LayoutRecord } from './layoutModel'
import { PrintAiAssistantPanel } from './PrintAiAssistantPanel'
import { CanvasElementInspector, FlowBlockInspector, FlowHeaderFooterInspector } from './PropertyInspector'
import type { StudioRightMode } from './StudioTopBar'

export function StudioRightPanel({
  api,
  mode,
  onModeChange,
  draft,
  editable,
  layoutMode,
  definitions,
  mediaProfiles,
  definitionId,
  mediaId,
  onChangeDefinition,
  onChangeMedia,
  config,
  rawJson,
  onRawJsonChange,
  onPatchConfig,
  selectedIndices,
  selectedCanvasElement,
  selectedFlowBlock,
  selectedElementIndex,
  fields,
  onClearSelection,
  onPatchCanvasElement,
  onRemoveCanvasSelection,
  onPatchFlowBlock,
  onRemoveFlowBlock,
  onMoveFlowBlock,
  onAlign,
  onDistribute,
  onMatchSize,
  onPackVertically,
  onArrangeGrid,
  validationReport,
  onSelectByElementId,
  configHash,
  sampleKey,
  onExportKit,
  onPreviewCandidate,
  onAiApplied,
}: {
  api: RhnApi
  mode: StudioRightMode
  onModeChange: (mode: StudioRightMode) => void
  draft: PrintTemplateDraft
  editable: boolean
  layoutMode: 'FLOW' | 'CANVAS'
  definitions: PrintDocumentDefinition[]
  mediaProfiles: PrintMediaProfile[]
  definitionId: string
  mediaId: string
  onChangeDefinition: (defId: string) => void
  onChangeMedia: (mediaId: string) => void
  config: LayoutConfig
  rawJson: string
  onRawJsonChange: (raw: string) => void
  onPatchConfig: (next: LayoutConfig) => void
  selectedIndices: number[]
  selectedCanvasElement: LayoutRecord | null | undefined
  selectedFlowBlock: LayoutRecord | null | undefined
  selectedElementIndex: number | null
  fields: FieldOption[]
  onClearSelection: () => void
  onPatchCanvasElement: (patch: LayoutRecord) => void
  onRemoveCanvasSelection: () => void
  onPatchFlowBlock: (patch: LayoutRecord) => void
  onRemoveFlowBlock: () => void
  onMoveFlowBlock: (dir: -1 | 1) => void
  onAlign: (dir: AlignDirection) => void
  onDistribute: (dir: DistributeDirection) => void
  onMatchSize: (mode: SizeMatchMode) => void
  onPackVertically: () => void
  onArrangeGrid: (cols: 2 | 3) => void
  validationReport: PrintValidationReport | null
  onSelectByElementId: (id: string) => void
  configHash?: string
  sampleKey?: string
  onExportKit: () => void
  onPreviewCandidate: (candId: string) => void
  onAiApplied: (draftId: string) => Promise<void>
}) {
  const activeElementId = String(selectedCanvasElement?.id ?? selectedFlowBlock?.id ?? '')
  const hasSelection = selectedIndices.length > 0

  return (
    <aside className="print-studio-right" aria-label="属性与配置面板">
      <div className="print-studio-panel-tabs">
        <Tabs
          value={mode}
          onChange={onModeChange}
          label="右侧面板"
          items={[
            { value: 'PROPS', label: '属性配置' },
            {
              value: 'VALIDATION',
              label: '校验',
              meta: validationReport?.issues.length ? String(validationReport.issues.length) : undefined,
            },
            { value: 'AI', label: 'AI 助手' },
          ]}
        />
      </div>

      {mode === 'AI' && (
        <div className="print-studio-scroll print-studio-right__body">
          <PrintAiAssistantPanel
            api={api}
            documentDefinitionId={definitionId}
            mediaProfileId={mediaId}
            draftId={draft.id}
            draftRevision={draft.revision}
            configHash={configHash}
            selectedElementId={activeElementId || undefined}
            editable={editable}
            sampleKey={sampleKey}
            onExportKit={onExportKit}
            onPreviewCandidate={onPreviewCandidate}
            onApplied={onAiApplied}
          />
        </div>
      )}

      {mode === 'VALIDATION' && (
        <div className="print-studio-scroll print-studio-right__body">
          {validationReport ? (
            <div className="print-validation-panel">
              <StatusBadge tone={validationReport.valid ? 'success' : 'danger'}>
                {validationReport.valid ? `通过 · 共 ${validationReport.pageCount} 页` : '校验未通过'}
              </StatusBadge>
              {validationReport.issues.length === 0 ? (
                <Alert tone="success">结构、字段契约、必显要素与试渲染均通过校验。</Alert>
              ) : (
                <ul className="print-issue-list">
                  {validationReport.issues.map((issue, idx) => (
                    <li key={idx} className={issue.severity === 'ERROR' ? 'is-error' : 'is-warning'}>
                      <Button size="sm" variant="text" onClick={() => onSelectByElementId(issue.elementId)}>
                        <strong>[{issue.code}]</strong> {issue.elementId ? `(${issue.elementId}) ` : ''}{issue.message}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <EmptyState icon="check" title="尚未执行校验" copy="点击顶部「实时校验」或切换至「真PDF」检查模板合规性" />
          )}
        </div>
      )}

      {mode === 'PROPS' && (
        <div className="print-studio-scroll print-studio-right__body">
          {hasSelection ? (
            <>
              <div className="print-studio-back-page">
                <Button size="sm" variant="text" onClick={onClearSelection}>
                  <Icon name="arrow-left" /> 页面与纸张设置
                </Button>
              </div>
              {selectedIndices.length > 1 && layoutMode === 'CANVAS' && (
                <CanvasMultiSelectionPanel
                  count={selectedIndices.length}
                  disabled={!editable}
                  onAlign={onAlign}
                  onDistribute={onDistribute}
                  onMatchSize={onMatchSize}
                  onPackVertically={onPackVertically}
                  onArrangeGrid={onArrangeGrid}
                  onDeleteSelected={onRemoveCanvasSelection}
                />
              )}
              {selectedCanvasElement && (
                <CanvasElementInspector
                  element={selectedCanvasElement}
                  fields={fields}
                  disabled={!editable}
                  onPatch={onPatchCanvasElement}
                  onDelete={onRemoveCanvasSelection}
                />
              )}
              {selectedFlowBlock && (
                <FlowBlockInspector
                  block={selectedFlowBlock}
                  index={selectedElementIndex ?? 0}
                  count={config.blocks?.length ?? 0}
                  fields={fields}
                  disabled={!editable}
                  onPatch={onPatchFlowBlock}
                  onDelete={onRemoveFlowBlock}
                  onMove={onMoveFlowBlock}
                />
              )}
            </>
          ) : (
            <div className="print-studio-page-props">
              <FormField size="sm" label="单据类型">
                <Select
                  size="sm"
                  value={definitionId}
                  disabled={!editable || Boolean(draft.templateId)}
                  clearable={false}
                  options={definitions.map((item) => ({
                    value: item.id,
                    label: item.documentName,
                    secondaryText: item.documentType,
                  }))}
                  onChange={onChangeDefinition}
                />
              </FormField>
              <FormField size="sm" label="纸张 / 标签">
                <Select
                  size="sm"
                  value={mediaId}
                  disabled={!editable}
                  clearable={false}
                  options={mediaProfiles.map((item) => ({
                    value: item.id,
                    label: item.mediaName,
                    secondaryText: `${item.widthMm} x ${item.heightMm ?? '连续'} mm`,
                  }))}
                  onChange={onChangeMedia}
                />
              </FormField>
              {layoutMode === 'FLOW' && (
                <FlowHeaderFooterInspector config={config} disabled={!editable} onPatchConfig={onPatchConfig} />
              )}
            </div>
          )}

          <details className="print-advanced-config">
            <summary>高级布局配置</summary>
            <textarea
              aria-label="高级布局配置 JSON"
              spellCheck={false}
              value={rawJson}
              disabled={!editable}
              onChange={(event) => onRawJsonChange(event.target.value)}
            />
          </details>
        </div>
      )}
    </aside>
  )
}
