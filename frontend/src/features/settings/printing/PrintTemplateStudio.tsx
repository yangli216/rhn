import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { IconRefresh } from '@tabler/icons-react'
import {
  errorMessage,
  type PrintDocumentDefinition,
  type PrintMediaProfile,
  type PrintTemplateDraft,
  type PrintValidationReport,
  type RhnApi,
  type SavePrintDraft,
} from '../../../shared/api'
import { Alert, Button, Select } from '../../../shared/ui'
import {
  alignElements,
  arrangeElementsAsGrid,
  distributeElements,
  extractPaperMetrics,
  matchElementSize,
  packElementsVertically,
  type AlignDirection,
  type DistributeDirection,
  type SizeMatchMode,
} from './canvasAlign'
import { CanvasDesigner } from './CanvasDesigner'
import { FlowDesigner } from './FlowDesigner'
import {
  buildFallbackConfig,
  ensureItemIds,
  nextElementId,
  paperFromMedia,
  upgradeSchemaToV2,
  type FieldOption,
  type LayoutConfig,
  type LayoutRecord,
} from './layoutModel'
import { PrintArtifactImportDialog } from './PrintArtifactImportDialog'
import {
  collectUsedFieldPaths,
  FALLBACK_HERBAL_DATA,
  FALLBACK_SAMPLE_DATA,
  fallbackFieldsForDocument,
  preferredMedia,
  type StudioDragPayload,
} from './printSamples'
import { StudioContextBar } from './StudioContextBar'
import { StudioLeftPanel } from './StudioLeftPanel'
import { StudioRightPanel } from './StudioRightPanel'
import { StudioTopBar, type StudioRightMode, type StudioViewMode } from './StudioTopBar'

function createCanvasElementItem(type: string, existing: LayoutRecord[], xMm = 4, yMm = 8): LayoutRecord {
  const id = nextElementId(type, existing)
  switch (type) {
    case 'barcode': return { id, type: 'barcode', xMm, yMm, widthMm: 28, heightMm: 12, path: 'barcode', showText: true }
    case 'qrcode': return { id, type: 'qrcode', xMm, yMm, widthMm: 16, heightMm: 16, path: 'barcode' }
    case 'line': return { id, type: 'line', xMm, yMm, widthMm: 60, heightMm: 0 }
    case 'box': return { id, type: 'box', xMm, yMm, widthMm: 40, heightMm: 15 }
    default: return { id, type: 'text', xMm, yMm, widthMm: 35, heightMm: 7, text: '新文字', fontSize: 9 }
  }
}

function createFlowBlockItem(
  type: string,
  existing: LayoutRecord[],
  availableFields: FieldOption[],
): LayoutRecord {
  const id = nextElementId(type, existing)
  const listField = availableFields.find((f) => f.dataType === 'LIST')
  const scalarFields = availableFields.filter((f) => f.dataType !== 'LIST' && f.dataType !== 'IMAGE_LIST')
  const scalarField = scalarFields[0]
  switch (type) {
    case 'fieldGrid':
      return {
        id,
        type: 'fieldGrid',
        title: '基本信息',
        columns: 3,
        borderStyle: 'GRID',
        fields: scalarFields.slice(0, 3).map((sf, idx) => ({ id: `f_${idx + 1}`, label: sf.label, path: sf.key, span: 1 })),
      }
    case 'table':
      return {
        id,
        type: 'table',
        path: listField?.key ?? 'items',
        repeatHeader: true,
        columns: (listField?.itemFields ?? []).slice(0, 4).map((sub, i) => ({
          id: `col_${i + 1}`,
          label: sub.label,
          path: sub.path,
          width: 1,
        })),
      }
    case 'qrcode': return { id, type: 'qrcode', path: scalarField?.key ?? 'encounterNo', sizeMm: 20, align: 'RIGHT' }
    case 'signature':
      return {
        id,
        type: 'signature',
        columns: 2,
        items: [{ id: 's_1', label: '医师签名', blankLine: true }, { id: 's_2', label: '核对签名', blankLine: true }],
      }
    case 'divider': return { id, type: 'divider', thicknessMm: 0.3 }
    case 'pageBreak': return { id, type: 'pageBreak' }
    default: return { id, type: 'section', title: scalarField?.label ?? '说明', path: scalarField?.key ?? '' }
  }
}

export function PrintTemplateStudio({
  api,
  draft,
  definitions,
  mediaProfiles,
  onBack,
  onRefresh,
  onOpenDraft,
}: {
  api: RhnApi
  draft: PrintTemplateDraft
  definitions: PrintDocumentDefinition[]
  mediaProfiles: PrintMediaProfile[]
  onBack: () => void
  onRefresh: () => Promise<void>
  onOpenDraft: (draftId: string) => void
}) {
  const [config, setConfig] = useState<LayoutConfig>({})
  const [rawJson, setRawJson] = useState('{}')
  const [name, setName] = useState('')
  const [definitionId, setDefinitionId] = useState('')
  const [mediaId, setMediaId] = useState('')
  const [layoutSchema, setLayoutSchema] = useState<string>('RHN_PRINT_CANVAS_V1')
  const [selectedIndices, setSelectedIndices] = useState<number[]>([])
  const selectedElement = selectedIndices.length === 1 ? selectedIndices[0] : null
  const setSelectedElement = (idx: number | null) => setSelectedIndices(idx == null ? [] : [idx])

  const [showGrid, setShowGrid] = useState(true)
  const [snapEnabled, setSnapEnabled] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [viewMode, setViewMode] = useState<StudioViewMode>('DESIGN')
  const [rightMode, setRightMode] = useState<StudioRightMode>('PROPS')
  const [dirty, setDirty] = useState(false)
  const [undoStack, setUndoStack] = useState<LayoutConfig[]>([])
  const [redoStack, setRedoStack] = useState<LayoutConfig[]>([])
  const [feedback, setFeedback] = useState('')
  const [operationError, setOperationError] = useState('')
  const [previewUrl, setPreviewUrl] = useState('')
  const [sampleKey, setSampleKey] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const [validationReport, setValidationReport] = useState<PrintValidationReport | null>(null)

  const editable = draft.status === 'DRAFT' || draft.status === 'REJECTED'
  const definition = definitions.find((item) => item.id === definitionId) ?? draft.documentDefinition
  const media = mediaProfiles.find((item) => item.id === mediaId) ?? draft.mediaProfile
  const layoutMode = definition.layoutMode

  const loadedKeyRef = useRef<string | null>(null)
  useEffect(() => {
    const key = `${draft.id}:${draft.revision}`
    if (loadedKeyRef.current === key) return
    loadedKeyRef.current = key
    try {
      const parsed = ensureItemIds(JSON.parse(draft.configJson) as LayoutConfig, draft.documentDefinition.layoutMode === 'CANVAS')
      setConfig(parsed)
      setRawJson(JSON.stringify(parsed, null, 2))
    } catch {
      setConfig({})
      setRawJson(draft.configJson)
    }
    setName(draft.templateName)
    setDefinitionId(draft.documentDefinition.id)
    setMediaId(draft.mediaProfile.id)
    setLayoutSchema(draft.layoutSchema)
    setSelectedIndices([])
    setDirty(false)
    setUndoStack([])
    setRedoStack([])
    setValidationReport(null)
  }, [draft])

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

  const authoringContext = useQuery({
    queryKey: ['print-authoring-context', definitionId, draft.id],
    queryFn: () => api.printing.authoringContext(definitionId, draft.id),
    enabled: Boolean(definitionId && typeof api.printing.authoringContext === 'function'),
  })

  const availableFields: FieldOption[] = useMemo(() => {
    const contractFields = authoringContext.data?.contract.fields
    if (contractFields?.length) {
      return contractFields.map((f) => ({
        key: f.path,
        label: f.label,
        group: f.group,
        dataType: f.dataType,
        requiredInTemplate: f.requiredInTemplate,
        allowedFormats: f.allowedFormats,
        itemFields: f.itemFields,
        type: f.dataType === 'BARCODE' ? 'barcode' : f.dataType === 'QRCODE' ? 'qrcode' : 'text',
        widthMm: f.dataType === 'BARCODE' ? 30 : undefined,
        heightMm: f.dataType === 'BARCODE' ? 12 : undefined,
      }))
    }
    return fallbackFieldsForDocument(definition.documentType)
  }, [authoringContext.data?.contract.fields, definition.documentType])

  const sampleScenarios = useMemo(
    () => authoringContext.data?.contract.samples ?? [],
    [authoringContext.data?.contract.samples],
  )
  const activeSampleData = useMemo(() => {
    if (sampleScenarios.length) {
      const matched = sampleScenarios.find((s) => s.key === sampleKey) ?? sampleScenarios[0]
      return matched.data
    }
    if (definition.documentType === 'OUTPATIENT_PRESCRIPTION') return FALLBACK_HERBAL_DATA
    return FALLBACK_SAMPLE_DATA
  }, [definition.documentType, sampleKey, sampleScenarios])

  const usedPaths = useMemo(() => collectUsedFieldPaths(config), [config])
  const errorElementIds = useMemo(() => {
    const ids = new Set<string>()
    validationReport?.issues.forEach((issue) => { if (issue.elementId) ids.add(issue.elementId.split('.')[0]) })
    return ids
  }, [validationReport])

  const applyConfig = (next: LayoutConfig, recordHistory = true) => {
    if (recordHistory) {
      setUndoStack((prev) => [...prev.slice(-39), config])
      setRedoStack([])
    }
    setConfig(next)
    setRawJson(JSON.stringify(next, null, 2))
    setDirty(true)
  }

  const pushUndoSnapshot = () => {
    setUndoStack((prev) => [...prev.slice(-39), config])
    setRedoStack([])
  }

  const undo = () => {
    if (!undoStack.length) return
    const prev = undoStack[undoStack.length - 1]
    setUndoStack((s) => s.slice(0, -1))
    setRedoStack((s) => [...s, config])
    setConfig(prev)
    setRawJson(JSON.stringify(prev, null, 2))
    setDirty(true)
  }

  const redo = () => {
    if (!redoStack.length) return
    const next = redoStack[redoStack.length - 1]
    setRedoStack((s) => s.slice(0, -1))
    setUndoStack((s) => [...s, config])
    setConfig(next)
    setRawJson(JSON.stringify(next, null, 2))
    setDirty(true)
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      let parsed: LayoutConfig
      try { parsed = JSON.parse(rawJson) as LayoutConfig } catch { throw new Error('高级配置不是有效的 JSON') }
      return api.printing.updateTemplateDraft(draft.id, {
        expectedRevision: draft.revision,
        documentDefinitionId: definitionId,
        mediaProfileId: mediaId,
        templateName: name,
        layoutSchema: layoutSchema as SavePrintDraft['layoutSchema'],
        configJson: JSON.stringify(parsed),
      })
    },
    onSuccess: async () => {
      setDirty(false)
      setFeedback('草稿已保存并通过布局校验')
      setOperationError('')
      await onRefresh()
    },
    onError: (err) => setOperationError(errorMessage(err)),
  })

  const transitionMutation = useMutation({
    mutationFn: (action: 'submit' | 'reject' | 'publish') => api.printing.transitionTemplateDraft(draft.id, action, draft.revision),
    onSuccess: async (_res, action) => {
      setFeedback({ submit: '已提交审核', reject: '已退回修改', publish: '模板已发布并生成不可变版本' }[action])
      setOperationError('')
      await onRefresh()
    },
    onError: (err) => setOperationError(errorMessage(err)),
  })

  const handleValidate = async () => {
    if (typeof api.printing.validateSnapshot !== 'function') return
    try {
      const report = await api.printing.validateSnapshot({
        documentDefinitionId: definitionId,
        mediaProfileId: mediaId,
        layoutSchema,
        configJson: rawJson,
        sampleKey: sampleKey || undefined,
      })
      setValidationReport(report)
      setRightMode('VALIDATION')
      setOperationError('')
    } catch (err) {
      setOperationError(errorMessage(err))
    }
  }

  const renderPreview = useCallback(async (customSampleKey?: string) => {
    try {
      let blob: Blob
      if (typeof api.printing.previewSnapshot === 'function') {
        const res = await api.printing.previewSnapshot({
          documentDefinitionId: definitionId,
          mediaProfileId: mediaId,
          layoutSchema,
          configJson: rawJson,
          sampleKey: (customSampleKey ?? sampleKey) || undefined,
        })
        setValidationReport(res.report)
        const bytes = Uint8Array.from(atob(res.pdfBase64), (c) => c.charCodeAt(0))
        blob = new Blob([bytes], { type: 'application/pdf' })
      } else {
        blob = await api.printing.previewTemplateDraft(draft.id, activeSampleData)
      }
      setPreviewUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return URL.createObjectURL(blob) })
      setOperationError('')
    } catch (err) {
      setOperationError(errorMessage(err))
    }
  }, [activeSampleData, api.printing, definitionId, draft.id, layoutSchema, mediaId, rawJson, sampleKey])

  const handleViewModeChange = (nextMode: StudioViewMode) => {
    setViewMode(nextMode)
    if (nextMode !== 'DESIGN') void renderPreview()
  }

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove()
    URL.revokeObjectURL(url)
  }

  const handleExportKit = async () => {
    try {
      const blob = await api.printing.exportDesignKit(definitionId, mediaId || undefined, draft.id)
      triggerDownload(blob, `rhn-print-kit-${definition.documentType}.zip`)
    } catch (err) { setOperationError(errorMessage(err)) }
  }

  const handleExportArtifact = async () => {
    try {
      const blob = await api.printing.exportDraftArtifact(draft.id)
      triggerDownload(blob, `${draft.templateCode}.rhn-print.json`)
    } catch (err) { setOperationError(errorMessage(err)) }
  }

  const maybeUpgradeFlowSchema = () => {
    if (layoutMode === 'FLOW' && layoutSchema === 'RHN_PRINT_FLOW_V1') {
      setLayoutSchema(upgradeSchemaToV2(layoutSchema, 'FLOW'))
    }
  }

  const addCanvasField = (field: FieldOption, xMm?: number, yMm?: number) => {
    const elements = [...(config.elements ?? [])]
    const paperWidth = Number(config.paper?.widthMm ?? media.widthMm ?? 80)
    const paperHeight = Number(config.paper?.heightMm ?? media.heightMm ?? 55)
    const widthMm = Math.min(field.widthMm ?? Math.max(24, paperWidth - 6), paperWidth - 4)
    const heightMm = field.heightMm ?? (field.type === 'barcode' ? 12 : 7)
    const row = Math.max(0, elements.length - 1)
    const finalX = xMm ?? 2
    const finalY = yMm ?? Math.min(Math.max(2, 10 + (row % 6) * 7), Math.max(0, paperHeight - heightMm - 2))
    const id = nextElementId(field.type === 'barcode' ? 'bc' : 'f', elements)
    const element: LayoutRecord = field.type === 'barcode'
      ? { id, type: 'barcode', xMm: finalX, yMm: finalY, widthMm, heightMm, path: field.key, showText: true }
      : { id, type: 'text', xMm: finalX, yMm: finalY, widthMm, heightMm, template: `${field.label}：{{${field.key}}}`, fontSize: 9, align: 'LEFT' }
    elements.push(element)
    applyConfig({ ...config, elements })
    setSelectedElement(elements.length - 1)
  }

  const insertFlowField = (field: FieldOption, targetGridIdx?: number | null, insertAtIdx?: number | null) => {
    const blocks = [...(config.blocks ?? [])]
    const gridIdx = targetGridIdx != null ? targetGridIdx : selectedElement
    if (gridIdx != null && blocks[gridIdx]?.type === 'fieldGrid' && field.dataType !== 'LIST' && field.dataType !== 'IMAGE_LIST') {
      const targetGrid = blocks[gridIdx]
      const currentFields = Array.isArray(targetGrid.fields) ? (targetGrid.fields as LayoutRecord[]) : []
      blocks[gridIdx] = {
        ...targetGrid,
        fields: [...currentFields, { id: nextElementId('f', currentFields), label: field.label, path: field.key, span: 1 }],
      }
      applyConfig({ ...config, blocks })
      setSelectedElement(gridIdx)
      return
    }
    const block: LayoutRecord = field.dataType === 'LIST'
      ? {
        id: nextElementId('tbl', blocks),
        type: 'table',
        path: field.key,
        repeatHeader: true,
        columns: (field.itemFields ?? []).slice(0, 5).map((sub, i) => ({
          id: `col_${i + 1}`, label: sub.label, path: sub.path, width: i === 0 ? 2 : 1,
        })),
      }
      : { id: nextElementId('sec', blocks), type: 'section', title: field.label, path: field.key }
    const sigIdx = blocks.findIndex((b) => b.type === 'signature')
    const at = insertAtIdx != null ? insertAtIdx : (sigIdx < 0 ? blocks.length : sigIdx)
    blocks.splice(at, 0, block)
    applyConfig({ ...config, blocks })
    setSelectedElement(at)
  }

  const handleAddComponent = (componentType: string, xMm?: number, yMm?: number, insertAtIdx?: number | null) => {
    if (layoutMode === 'CANVAS') {
      const existing = [...(config.elements ?? [])]
      const el = createCanvasElementItem(componentType, existing, xMm ?? 3, yMm ?? 3)
      existing.push(el)
      applyConfig({ ...config, elements: existing })
      setSelectedElement(existing.length - 1)
      return
    }
    const blocks = [...(config.blocks ?? [])]
    const block = createFlowBlockItem(componentType, blocks, availableFields)
    if (['fieldGrid', 'divider', 'qrcode', 'pageBreak'].includes(componentType)) maybeUpgradeFlowSchema()
    const at = insertAtIdx != null ? insertAtIdx : blocks.length
    blocks.splice(at, 0, block)
    applyConfig({ ...config, blocks })
    setSelectedElement(at)
  }

  const handleCanvasDropItem = (payload: StudioDragPayload, xMm: number, yMm: number) => {
    if (payload.kind === 'field') addCanvasField(payload.field, xMm, yMm)
    else handleAddComponent(payload.componentType, xMm, yMm)
  }

  const handleFlowDropAt = (payload: StudioDragPayload, insertAt: number) => {
    if (payload.kind === 'field') insertFlowField(payload.field, null, insertAt)
    else handleAddComponent(payload.componentType, undefined, undefined, insertAt)
  }

  const patchCanvasAt = (index: number, patch: LayoutRecord) => {
    const elements = [...(config.elements ?? [])]
    if (!elements[index]) return
    elements[index] = { ...elements[index], ...patch }
    applyConfig({ ...config, elements })
  }

  const moveCanvasBatch = (updates: Array<{ index: number; xMm: number; yMm: number }>) => {
    const map = new Map(updates.map((u) => [u.index, u]))
    const elements = (config.elements ?? []).map((el, idx) => {
      const u = map.get(idx)
      return u ? { ...el, xMm: u.xMm, yMm: u.yMm } : el
    })
    applyConfig({ ...config, elements }, false)
  }

  const resizeCanvas = (index: number, widthMm: number, heightMm: number) => {
    const elements = [...(config.elements ?? [])]
    if (!elements[index]) return
    elements[index] = { ...elements[index], widthMm, heightMm }
    applyConfig({ ...config, elements }, false)
  }

  const nudgeCanvas = (dxMm: number, dyMm: number) => {
    if (!selectedIndices.length) return
    const paper = extractPaperMetrics(config, media)
    const set = new Set(selectedIndices)
    const elements = (config.elements ?? []).map((el, idx) => {
      if (!set.has(idx)) return el
      const w = Number(el.widthMm ?? 20)
      const h = Number(el.heightMm ?? 6)
      const xMm = Math.round(Math.min(Math.max(0, paper.widthMm - w), Math.max(0, Number(el.xMm ?? 0) + dxMm)) * 10) / 10
      const yMm = Math.round(Math.min(Math.max(0, paper.heightMm - h), Math.max(0, Number(el.yMm ?? 0) + dyMm)) * 10) / 10
      return { ...el, xMm, yMm }
    })
    applyConfig({ ...config, elements })
  }

  const duplicateCanvasIndices = (indices: number[]) => {
    if (!indices.length) return
    const paper = extractPaperMetrics(config, media)
    const existing = [...(config.elements ?? [])]
    const nextIndices: number[] = []
    indices.forEach((idx) => {
      const src = existing[idx]
      if (!src) return
      const w = Number(src.widthMm ?? 20)
      const h = Number(src.heightMm ?? 6)
      nextIndices.push(existing.length)
      existing.push({
        ...src,
        id: nextElementId(String(src.type ?? 'el'), existing),
        xMm: Math.round(Math.min(Math.max(0, paper.widthMm - w), Number(src.xMm ?? 0) + 2) * 10) / 10,
        yMm: Math.round(Math.min(Math.max(0, paper.heightMm - h), Number(src.yMm ?? 0) + 2) * 10) / 10,
      })
    })
    applyConfig({ ...config, elements: existing })
    setSelectedIndices(nextIndices)
  }

  const removeCanvasIndices = (indices: number[]) => {
    if (!indices.length) return
    const del = new Set(indices)
    applyConfig({ ...config, elements: (config.elements ?? []).filter((_, i) => !del.has(i)) })
    setSelectedIndices([])
  }

  const patchFlowAt = (blockIdx: number, patch: LayoutRecord, recordHistory = true) => {
    const blocks = [...(config.blocks ?? [])]
    if (!blocks[blockIdx]) return
    if (patch.borderStyle != null || (Array.isArray(patch.fields) && (patch.fields as LayoutRecord[]).some((f) => Number(f.span ?? 1) > 1))) {
      maybeUpgradeFlowSchema()
    }
    blocks[blockIdx] = { ...blocks[blockIdx], ...patch }
    applyConfig({ ...config, blocks }, recordHistory)
  }

  const moveFlowAt = (idx: number, dir: -1 | 1) => {
    const blocks = [...(config.blocks ?? [])]
    const target = idx + dir
    if (target < 0 || target >= blocks.length) return
    ;[blocks[idx], blocks[target]] = [blocks[target], blocks[idx]]
    applyConfig({ ...config, blocks })
    setSelectedElement(target)
  }

  const duplicateFlowAt = (idx: number) => {
    const blocks = [...(config.blocks ?? [])]
    const src = blocks[idx]
    if (!src) return
    blocks.splice(idx + 1, 0, { ...(JSON.parse(JSON.stringify(src)) as LayoutRecord), id: nextElementId(String(src.type ?? 'blk'), blocks) })
    applyConfig({ ...config, blocks })
    setSelectedElement(idx + 1)
  }

  const removeFlowAt = (idx: number) => {
    applyConfig({ ...config, blocks: (config.blocks ?? []).filter((_, i) => i !== idx) })
    setSelectedElement(null)
  }

  const paper = extractPaperMetrics(config, media)
  const handleAlign = (dir: AlignDirection) => applyConfig({ ...config, elements: alignElements(config.elements ?? [], selectedIndices, dir, paper) })
  const handleDistribute = (dir: DistributeDirection) => applyConfig({ ...config, elements: distributeElements(config.elements ?? [], selectedIndices, dir) })
  const handleMatchSize = (mode: SizeMatchMode) => applyConfig({ ...config, elements: matchElementSize(config.elements ?? [], selectedIndices, mode, paper) })
  const handlePack = () => applyConfig({ ...config, elements: packElementsVertically(config.elements ?? [], selectedIndices, 1.5, paper) })
  const handleArrangeGrid = (cols: 2 | 3) => applyConfig({ ...config, elements: arrangeElementsAsGrid(config.elements ?? [], selectedIndices, cols, 2, 2, paper) })

  const selectedCanvasElement = selectedElement != null && layoutMode === 'CANVAS' ? config.elements?.[selectedElement] : null
  const selectedFlowBlock = selectedElement != null && layoutMode === 'FLOW' ? config.blocks?.[selectedElement] : null

  return (
    <section className="print-studio-shell" aria-label="打印模板设计工作台">
      <StudioTopBar
        templateName={name}
        onRename={(val) => { setName(val); setDirty(true) }}
        mediaSummary={`${media.mediaName} · ${media.widthMm}×${media.heightMm ?? '连续'}mm`}
        status={draft.status}
        dirty={dirty}
        editable={editable}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        onUndo={undo}
        onRedo={redo}
        zoom={zoom}
        onZoomChange={setZoom}
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
        rightMode={rightMode}
        onRightModeChange={setRightMode}
        onValidate={typeof api.printing.validateSnapshot === 'function' ? () => void handleValidate() : undefined}
        validationIssueCount={validationReport?.issues.length ?? 0}
        onBack={onBack}
        canImport={typeof api.printing.preflightCandidate === 'function'}
        canExportKit={typeof api.printing.exportDesignKit === 'function'}
        canExportArtifact={typeof api.printing.exportDraftArtifact === 'function'}
        onOpenImport={() => setImportOpen(true)}
        onExportKit={() => void handleExportKit()}
        onExportArtifact={() => void handleExportArtifact()}
        onSave={() => saveMutation.mutate()}
        savePending={saveMutation.isPending}
        onTransition={(action) => transitionMutation.mutate(action)}
        transitionPending={transitionMutation.isPending}
      />

      {operationError && <Alert tone="error" onDismiss={() => setOperationError('')}>{operationError}</Alert>}
      {feedback && <Alert tone="success" onDismiss={() => setFeedback('')}>{feedback}</Alert>}

      <div className="print-studio-body">
        <StudioLeftPanel
          layoutMode={layoutMode}
          fields={availableFields}
          usedPaths={usedPaths}
          config={config}
          editable={editable}
          selectedIndices={selectedIndices}
          errorElementIds={errorElementIds}
          onAddField={(f) => layoutMode === 'CANVAS' ? addCanvasField(f) : insertFlowField(f)}
          onAddComponent={(compType) => handleAddComponent(compType)}
          onSelectIndices={setSelectedIndices}
          onMoveOutline={layoutMode === 'FLOW' ? moveFlowAt : undefined}
          onDuplicateOutline={(i) => layoutMode === 'CANVAS' ? duplicateCanvasIndices([i]) : duplicateFlowAt(i)}
          onRemoveOutline={(i) => layoutMode === 'CANVAS' ? removeCanvasIndices([i]) : removeFlowAt(i)}
        />

        <main className="print-studio-center">
          <StudioContextBar
            layoutMode={layoutMode}
            editable={editable}
            selectedIndices={selectedIndices}
            selectedCanvasElement={selectedCanvasElement}
            selectedFlowBlock={selectedFlowBlock}
            showGrid={showGrid}
            snapEnabled={snapEnabled}
            onToggleGrid={() => setShowGrid((v) => !v)}
            onToggleSnap={() => setSnapEnabled((v) => !v)}
            onAlign={handleAlign}
            onDistribute={handleDistribute}
            onMatchSize={handleMatchSize}
            onPackVertically={handlePack}
            onArrangeGrid={handleArrangeGrid}
            onPatchCanvasElement={(patch) => selectedElement != null && patchCanvasAt(selectedElement, patch)}
            onPatchFlowBlock={(patch) => selectedElement != null && patchFlowAt(selectedElement, patch)}
          />

          <div className={`print-studio-workspace is-view-${viewMode.toLowerCase()}`}>
            {viewMode !== 'PDF' && (
              <div className="print-canvas-stage">
                {layoutMode === 'CANVAS' ? (
                  <CanvasDesigner
                    config={config}
                    media={media}
                    sampleData={activeSampleData}
                    selectedIndices={selectedIndices}
                    editable={editable}
                    showGrid={showGrid}
                    snapEnabled={snapEnabled}
                    zoom={zoom}
                    errorElementIds={errorElementIds}
                    onSelectIndices={setSelectedIndices}
                    onInteractionStart={pushUndoSnapshot}
                    onMoveBatch={moveCanvasBatch}
                    onResize={resizeCanvas}
                    onNudge={nudgeCanvas}
                    onDeleteSelected={() => removeCanvasIndices(selectedIndices)}
                    onDuplicateSelected={() => duplicateCanvasIndices(selectedIndices)}
                    onUndo={undo}
                    onRedo={redo}
                    onDropItem={handleCanvasDropItem}
                    onPatchElement={patchCanvasAt}
                    onAlign={handleAlign}
                    onMatchFullWidth={() => handleMatchSize('fullWidth')}
                  />
                ) : (
                  <FlowDesigner
                    config={config}
                    paper={paper}
                    zoom={zoom}
                    sampleData={activeSampleData}
                    selected={selectedElement}
                    editable={editable}
                    errorElementIds={errorElementIds}
                    onSelect={setSelectedElement}
                    onPatchBlock={patchFlowAt}
                    onMoveBlock={moveFlowAt}
                    onDuplicateBlock={duplicateFlowAt}
                    onRemoveBlock={removeFlowAt}
                    onInteractionStart={pushUndoSnapshot}
                    onDropItemAt={handleFlowDropAt}
                    onDropFieldIntoGrid={(gridIdx, field) => insertFlowField(field, gridIdx)}
                  />
                )}
              </div>
            )}

            {viewMode !== 'DESIGN' && (
              <div className="print-studio-pdf-pane">
                <div className="print-studio-pdf-bar">
                  <strong>真实 PDF 渲染预览</strong>
                  <div className="print-studio-pdf-bar__actions">
                    {sampleScenarios.length > 1 && (
                      <Select
                        size="sm"
                        value={sampleKey || sampleScenarios[0].key}
                        clearable={false}
                        searchable={false}
                        options={sampleScenarios.map((s) => ({ value: s.key, label: s.label }))}
                        onChange={(k) => { setSampleKey(k); void renderPreview(k) }}
                      />
                    )}
                    <Button size="sm" variant="secondary" onClick={() => void renderPreview()}>
                      <IconRefresh size={14} /> 刷新预览
                    </Button>
                  </div>
                </div>
                {previewUrl
                  ? <iframe className="print-pdf-preview" src={previewUrl} title="打印模板 PDF 预览" />
                  : <div className="print-library-pdf-loading">正在渲染正式 PDF 样张…</div>}
              </div>
            )}
          </div>
        </main>

        <StudioRightPanel
          api={api}
          mode={rightMode}
          onModeChange={setRightMode}
          draft={draft}
          editable={editable}
          layoutMode={layoutMode}
          definitions={definitions}
          mediaProfiles={mediaProfiles}
          definitionId={definitionId}
          mediaId={mediaId}
          onChangeDefinition={(nextDefId) => {
            const nextDef = definitions.find((d) => d.id === nextDefId)
            if (!nextDef) return
            const nextMedia = preferredMedia(nextDef, mediaProfiles)
            setDefinitionId(nextDef.id)
            if (nextMedia) {
              setMediaId(nextMedia.id)
              setLayoutSchema(nextDef.layoutMode === 'CANVAS' ? 'RHN_PRINT_CANVAS_V1' : 'RHN_PRINT_FLOW_V1')
              applyConfig(buildFallbackConfig(nextDef, nextMedia, fallbackFieldsForDocument(nextDef.documentType)))
            }
          }}
          onChangeMedia={(nextMediaId) => {
            const nextMedia = mediaProfiles.find((m) => m.id === nextMediaId)
            if (!nextMedia) return
            setMediaId(nextMedia.id)
            applyConfig({ ...config, paper: paperFromMedia(nextMedia, layoutMode === 'CANVAS', Number(config.paper?.heightMm)) })
          }}
          config={config}
          rawJson={rawJson}
          onRawJsonChange={(raw) => {
            setRawJson(raw)
            setDirty(true)
            try { setConfig(JSON.parse(raw) as LayoutConfig) } catch { /* editing intermediate JSON */ }
          }}
          onPatchConfig={(next) => applyConfig(next)}
          selectedIndices={selectedIndices}
          selectedCanvasElement={selectedCanvasElement}
          selectedFlowBlock={selectedFlowBlock}
          selectedElementIndex={selectedElement}
          fields={availableFields}
          onClearSelection={() => setSelectedIndices([])}
          onPatchCanvasElement={(patch) => selectedElement != null && patchCanvasAt(selectedElement, patch)}
          onRemoveCanvasSelection={() => removeCanvasIndices(selectedIndices)}
          onPatchFlowBlock={(patch) => selectedElement != null && patchFlowAt(selectedElement, patch)}
          onRemoveFlowBlock={() => selectedElement != null && removeFlowAt(selectedElement)}
          onMoveFlowBlock={(dir) => selectedElement != null && moveFlowAt(selectedElement, dir)}
          onAlign={handleAlign}
          onDistribute={handleDistribute}
          onMatchSize={handleMatchSize}
          onPackVertically={handlePack}
          onArrangeGrid={handleArrangeGrid}
          validationReport={validationReport}
          onSelectByElementId={(elId) => {
            const list = layoutMode === 'CANVAS' ? (config.elements ?? []) : (config.blocks ?? [])
            const idx = list.findIndex((item) => String(item.id ?? '') === elId || elId.startsWith(`${String(item.id ?? '')}.`))
            if (idx >= 0) {
              setSelectedElement(idx)
              setRightMode('PROPS')
            }
          }}
          configHash={authoringContext.data?.currentConfigHash ?? undefined}
          sampleKey={sampleKey || undefined}
          onExportKit={() => void handleExportKit()}
          onPreviewCandidate={(candId) => {
            void api.printing.previewCandidatePdf(candId, sampleKey || undefined).then((blob) => {
              setPreviewUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return URL.createObjectURL(blob) })
              setViewMode('SPLIT')
            })
          }}
          onAiApplied={async (draftId) => {
            await onRefresh()
            onOpenDraft(draftId)
          }}
        />
      </div>

      {typeof api.printing.preflightCandidate === 'function' && (
        <PrintArtifactImportDialog
          api={api}
          open={importOpen}
          onClose={() => setImportOpen(false)}
          definitions={definitions}
          mediaProfiles={mediaProfiles}
          activeDefinitionId={definitionId}
          activeMediaId={mediaId}
          currentDraft={editable ? {
            id: draft.id,
            revision: draft.revision,
            templateName: draft.templateName,
            configHash: authoringContext.data?.currentConfigHash ?? undefined,
          } : null}
          onApplied={async (draftId) => {
            await onRefresh()
            onOpenDraft(draftId)
            setFeedback('外部智能体产物已导入为草稿，请核对后提交审核')
          }}
        />
      )}
    </section>
  )
}
