import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { IconRefresh } from '@tabler/icons-react'
import {
  errorMessage,
  type PrintDocumentDefinition,
  type PrintLayoutSchema,
  type PrintMediaProfile,
  type PrintTemplateDraft,
  type PrintValidationReport,
  type RhnApi,
} from '../../../shared/api'
import { Alert, Button, Dialog, Select } from '../../../shared/ui'
import { WorkspaceColumns, WorkspacePane } from '../../../shared/ui/templates/PageTemplates'
import { packElementsVertically } from '../printing/canvasAlign'
import { StudioCanvasPaper } from './StudioCanvasPaper'
import { StudioFlowPaper } from './StudioFlowPaper'
import { StudioHeaderBar, type StudioInspectorTab, type StudioViewMode } from './StudioHeaderBar'
import { StudioImportDialog } from './StudioImportDialog'
import { StudioInspectorPane } from './StudioInspectorPane'
import { StudioLeftRail } from './StudioLeftRail'
import { StudioStageToolbar } from './StudioStageToolbar'
import {
  alignCanvasNodes,
  applyStudioMedia,
  arrangeNodesAsGrid,
  clampMm,
  computeFieldReadiness,
  createCanvasNode,
  createFlowBlock,
  distributeCanvasNodes,
  extractCandidateLayoutJson,
  extractPaperMetrics,
  fallbackSampleForDocument,
  loadStarterLayout,
  matchNodeSize,
  nextId,
  normalizeContractFields,
  parseDocConfig,
  preferredMediaForDefinition,
  roundMm,
  sanitizeConfigJson,
  serializeDocConfig,
  upgradeToV2Schema,
  type DocConfig,
  type JsonRecord,
  type PrintPreviewContentMode,
  type StudioDragPayload,
  type StudioField,
  type StudioSelection,
} from './studioModel'

interface StudioWorkbenchProps {
  api: RhnApi
  draft: PrintTemplateDraft
  definitions: PrintDocumentDefinition[]
  mediaProfiles: PrintMediaProfile[]
  onBack: () => void
  onDraftChanged: (published?: boolean) => Promise<void>
}

export function StudioWorkbench({
  api,
  draft,
  definitions,
  mediaProfiles,
  onBack,
  onDraftChanged,
}: StudioWorkbenchProps) {
  const [definitionId, setDefinitionId] = useState(draft.documentDefinition.id)
  const [pendingDefinition, setPendingDefinition] = useState<PrintDocumentDefinition | null>(null)
  const definition = definitions.find((d) => d.id === definitionId) ?? draft.documentDefinition
  const layoutMode = definition.layoutMode
  const editable = draft.status === 'DRAFT' || draft.status === 'REJECTED'

  const [templateName, setTemplateName] = useState(draft.templateName)
  const [mediaId, setMediaId] = useState(draft.mediaProfile.id)
  const [layoutSchema, setLayoutSchema] = useState<PrintLayoutSchema>(draft.layoutSchema)
  const [rawJson, setRawJson] = useState(() => sanitizeConfigJson(draft.configJson, layoutMode))
  const [dirty, setDirty] = useState(false)

  const [history, setHistory] = useState<string[]>(() => [sanitizeConfigJson(draft.configJson, layoutMode)])
  const [historyIdx, setHistoryIdx] = useState(0)

  const [selection, setSelection] = useState<StudioSelection>({ kind: 'page' })
  const [zoom, setZoom] = useState(1)
  const [viewMode, setViewMode] = useState<StudioViewMode>('DESIGN')
  const [inspectorTab, setInspectorTab] = useState<StudioInspectorTab>('PROPS')
  const [contentMode, setContentMode] = useState<PrintPreviewContentMode>('SAMPLE')
  const [showGrid, setShowGrid] = useState(true)
  const [snapEnabled, setSnapEnabled] = useState(true)
  const [sampleKey, setSampleKey] = useState('')
  const [pdfUrl, setPdfUrl] = useState('')
  const [validationReport, setValidationReport] = useState<PrintValidationReport | null>(null)
  const [error, setError] = useState('')
  const [importOpen, setImportOpen] = useState(false)

  const lastSyncedIdRef = useRef(`${draft.id}:${draft.revision}`)

  useEffect(() => {
    const token = `${draft.id}:${draft.revision}`
    if (lastSyncedIdRef.current !== token) {
      lastSyncedIdRef.current = token
      const cleanJson = sanitizeConfigJson(draft.configJson, draft.documentDefinition.layoutMode)
      setDefinitionId(draft.documentDefinition.id)
      setTemplateName(draft.templateName)
      setMediaId(draft.mediaProfile.id)
      setLayoutSchema(draft.layoutSchema)
      setRawJson(cleanJson)
      setHistory([cleanJson])
      setHistoryIdx(0)
      setDirty(false)
      setSelection({ kind: 'page' })
    }
  }, [draft])

  useEffect(() => () => {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl)
  }, [pdfUrl])

  const selectedMedia = mediaProfiles.find((m) => m.id === mediaId) ?? draft.mediaProfile
  const { config, error: jsonError } = useMemo(
    () => parseDocConfig(rawJson, layoutMode, selectedMedia),
    [layoutMode, rawJson, selectedMedia],
  )
  const paper = useMemo(() => extractPaperMetrics(config, selectedMedia), [config, selectedMedia])

  const contextQuery = useQuery({
    queryKey: ['print-studio-authoring-context', definition.id, draft.id],
    queryFn: () => api.printing.authoringContext(definition.id, draft.id),
    enabled: typeof api.printing.authoringContext === 'function',
  })

  const fields = useMemo(
    () => normalizeContractFields(contextQuery.data?.contract, definition.documentType),
    [contextQuery.data?.contract, definition.documentType],
  )
  const samples = useMemo(
    () => contextQuery.data?.contract.samples ?? [],
    [contextQuery.data?.contract.samples],
  )
  const activeSample = useMemo(() => {
    const matched = samples.find((s) => s.key === sampleKey) ?? samples[0]
    if (matched?.data) return matched.data
    return fallbackSampleForDocument(definition.documentType)
  }, [definition.documentType, sampleKey, samples])

  useEffect(() => {
    if (!sampleKey && samples[0]?.key) setSampleKey(samples[0].key)
  }, [sampleKey, samples])

  const readiness = useMemo(() => computeFieldReadiness(fields, config), [config, fields])

  const commitJson = useCallback((nextJson: string, recordHistory = true) => {
    setRawJson(nextJson)
    setDirty(true)
    if (recordHistory) {
      setHistory((prev) => [...prev.slice(0, historyIdx + 1), nextJson].slice(-40))
      setHistoryIdx((idx) => Math.min(39, idx + 1))
    }
  }, [historyIdx])

  const commitConfig = useCallback((nextConfig: DocConfig, recordHistory = true) => {
    commitJson(serializeDocConfig(nextConfig, layoutMode), recordHistory)
  }, [commitJson, layoutMode])

  const handleUndo = useCallback(() => {
    if (historyIdx <= 0) return
    const nextIdx = historyIdx - 1
    setHistoryIdx(nextIdx)
    setRawJson(history[nextIdx])
    setDirty(true)
  }, [history, historyIdx])

  const handleRedo = useCallback(() => {
    if (historyIdx >= history.length - 1) return
    const nextIdx = historyIdx + 1
    setHistoryIdx(nextIdx)
    setRawJson(history[nextIdx])
    setDirty(true)
  }, [history, historyIdx])

  const validateMutation = useMutation({
    mutationFn: () => api.printing.validateSnapshot({
      documentDefinitionId: definition.id,
      mediaProfileId: mediaId,
      layoutSchema,
      configJson: sanitizeConfigJson(rawJson, layoutMode),
      sampleKey: sampleKey || undefined,
    }),
    onSuccess: (report) => setValidationReport(report),
    onError: (err) => setError(errorMessage(err)),
  })

  const { mutate: runValidate, isPending: validating } = validateMutation
  const hasValidateSnapshot = typeof api.printing.validateSnapshot === 'function'

  useEffect(() => {
    if (!hasValidateSnapshot || jsonError) return
    const timer = window.setTimeout(() => {
      runValidate()
    }, 240)
    return () => window.clearTimeout(timer)
  }, [definition.id, hasValidateSnapshot, jsonError, layoutSchema, mediaId, rawJson, runValidate, sampleKey])

  const renderQuietPdf = useCallback(async (customSampleKey?: string) => {
    try {
      let blob: Blob
      if (typeof api.printing.previewSnapshot === 'function') {
        const res = await api.printing.previewSnapshot({
          documentDefinitionId: definition.id,
          mediaProfileId: mediaId,
          layoutSchema,
          configJson: sanitizeConfigJson(rawJson, layoutMode),
          sampleKey: (customSampleKey ?? sampleKey) || undefined,
        })
        setValidationReport(res.report)
        const bytes = Uint8Array.from(atob(res.pdfBase64), (c) => c.charCodeAt(0))
        blob = new Blob([bytes], { type: 'application/pdf' })
      } else {
        blob = await api.printing.previewTemplateDraft(draft.id, activeSample)
      }
      setPdfUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev)
        return URL.createObjectURL(blob)
      })
      setError('')
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [activeSample, api.printing, definition.id, draft.id, layoutMode, layoutSchema, mediaId, rawJson, sampleKey])

  const handleViewModeChange = (nextMode: StudioViewMode) => {
    setViewMode(nextMode)
    if (nextMode !== 'DESIGN') void renderQuietPdf()
  }

  const saveMutation = useMutation({
    mutationFn: () => api.printing.updateTemplateDraft(draft.id, {
      expectedRevision: draft.revision,
      documentDefinitionId: definition.id,
      mediaProfileId: mediaId,
      templateName: templateName.trim() || draft.templateName,
      layoutSchema,
      configJson: sanitizeConfigJson(rawJson, layoutMode),
    }),
    onSuccess: async () => {
      setDirty(false)
      setError('')
      await onDraftChanged()
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const transitionMutation = useMutation({
    mutationFn: async (action: 'submit' | 'reject' | 'publish') => {
      let revision = draft.revision
      if (dirty && editable) {
        const saved = await api.printing.updateTemplateDraft(draft.id, {
          expectedRevision: draft.revision,
          documentDefinitionId: definition.id,
          mediaProfileId: mediaId,
          templateName: templateName.trim() || draft.templateName,
          layoutSchema,
          configJson: sanitizeConfigJson(rawJson, layoutMode),
        })
        revision = saved.revision
        setDirty(false)
      }
      try {
        return await api.printing.transitionTemplateDraft(draft.id, action, revision)
      } catch (error) {
        if (revision !== draft.revision) await onDraftChanged()
        throw error
      }
    },
    onSuccess: async (_, action) => {
      setError('')
      await onDraftChanged(action === 'publish')
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  const insertField = (field: StudioField, dropXMm?: number, dropYMm?: number, insertAtIdx?: number, gridIdx?: number) => {
    if (!editable) return
    if (layoutMode === 'CANVAS') {
      const elements = [...(config.elements ?? [])]
      const widthMm = Math.min(44, Math.max(18, paper.widthMm - paper.marginLeftMm - paper.marginRightMm))
      const heightMm = field.dataType === 'BARCODE' ? 12 : field.dataType === 'QRCODE' ? 16 : 7
      const xMm = dropXMm ?? paper.marginLeftMm
      const yMm = dropYMm ?? clampMm(paper.marginTopMm + (elements.length % 7) * 7, 2, paper.heightMm - heightMm - 2)
      const node: JsonRecord = field.dataType === 'BARCODE'
        ? { id: nextId('bc', elements), type: 'barcode', xMm, yMm, widthMm, heightMm, path: field.path, showText: true }
        : field.dataType === 'QRCODE'
          ? { id: nextId('qr', elements), type: 'qrcode', xMm, yMm, widthMm: 16, heightMm: 16, path: field.path }
          : { id: nextId('txt', elements), type: 'text', xMm, yMm, widthMm, heightMm, template: `${field.label}：{{${field.path}}}`, fontSize: 9, align: 'LEFT' }
      elements.push(node)
      commitConfig({ ...config, elements })
      setSelection({ kind: 'nodes', indices: [elements.length - 1] })
      return
    }

    const blocks = [...(config.blocks ?? [])]
    const targetGrid = gridIdx ?? (selection.kind === 'block' ? selection.index : -1)
    if (targetGrid >= 0 && blocks[targetGrid]?.type === 'fieldGrid' && field.dataType !== 'LIST' && field.dataType !== 'IMAGE_LIST') {
      const grid = blocks[targetGrid]
      const list = Array.isArray(grid.fields) ? (grid.fields as JsonRecord[]) : []
      blocks[targetGrid] = {
        ...grid,
        fields: [...list, { id: nextId('cell', list), label: field.label, path: field.path, span: 1 }],
      }
      commitConfig({ ...config, blocks })
      setSelection({ kind: 'block', index: targetGrid })
      return
    }

    const newBlock: JsonRecord = field.dataType === 'LIST'
      ? {
          id: nextId('tbl', blocks),
          type: 'table',
          title: field.label,
          path: field.path,
          repeatHeader: true,
          columns: (field.itemFields.length ? field.itemFields : [{ path: 'itemName', label: '名称' }]).slice(0, 5).map((sub, i) => ({
            id: `col_${i + 1}`,
            label: sub.label,
            path: sub.path,
            width: i === 0 ? 2 : 1,
            align: 'LEFT',
          })),
        }
      : { id: nextId('sec', blocks), type: 'section', title: field.label, path: field.path, style: 'PLAIN' }
    const at = insertAtIdx ?? blocks.length
    blocks.splice(at, 0, newBlock)
    commitConfig({ ...config, blocks })
    setSelection({ kind: 'block', index: at })
  }

  const addWidget = (widgetType: string, dropXMm?: number, dropYMm?: number, insertAtIdx?: number) => {
    if (!editable) return
    if (layoutMode === 'CANVAS') {
      const elements = [...(config.elements ?? [])]
      const node = createCanvasNode(widgetType, elements, dropXMm ?? paper.marginLeftMm, dropYMm ?? paper.marginTopMm + 6)
      elements.push(node)
      commitConfig({ ...config, elements })
      setSelection({ kind: 'nodes', indices: [elements.length - 1] })
      return
    }
    if (['fieldGrid', 'divider', 'qrcode', 'pageBreak'].includes(widgetType)) {
      setLayoutSchema((s) => upgradeToV2Schema(s, 'FLOW'))
    }
    const blocks = [...(config.blocks ?? [])]
    const block = createFlowBlock(widgetType, blocks, fields)
    const at = insertAtIdx ?? blocks.length
    blocks.splice(at, 0, block)
    commitConfig({ ...config, blocks })
    setSelection({ kind: 'block', index: at })
  }

  const handleDropItem = (payload: StudioDragPayload, xMm?: number, yMm?: number, insertAtIdx?: number) => {
    if (payload.kind === 'field') insertField(payload.field, xMm, yMm, insertAtIdx)
    else addWidget(payload.widgetType, xMm, yMm, insertAtIdx)
  }

  const changeDefinition = useMutation({
    mutationFn: async (nextDefinition: PrintDocumentDefinition) => {
      const media = preferredMediaForDefinition(nextDefinition, mediaProfiles) ?? draft.mediaProfile
      const layout = await loadStarterLayout(api, nextDefinition, media)
      return { nextDefinition, media, layout }
    },
    onSuccess: ({ nextDefinition, media, layout }) => {
      const nextJson = sanitizeConfigJson(layout.configJson, nextDefinition.layoutMode)
      setDefinitionId(nextDefinition.id)
      setMediaId(media.id)
      setLayoutSchema(layout.layoutSchema)
      setRawJson(nextJson)
      setHistory([nextJson])
      setHistoryIdx(0)
      setSelection({ kind: 'page' })
      setSampleKey('')
      setValidationReport(null)
      setDirty(true)
      setViewMode('DESIGN')
      setPendingDefinition(null)
    },
  })

  const patchBlock = (index: number, patch: JsonRecord) => {
    const blocks = [...(config.blocks ?? [])]
    if (!blocks[index]) return
    if (patch.format) setLayoutSchema((schema) => upgradeToV2Schema(schema, 'FLOW'))
    blocks[index] = { ...blocks[index], ...patch }
    commitConfig({ ...config, blocks })
  }

  const patchNode = (index: number, patch: JsonRecord) => {
    const elements = [...(config.elements ?? [])]
    if (!elements[index]) return
    if (patch.visibleWhen || patch.overflow || patch.format || (patch.path && elements[index].type === 'text')) {
      setLayoutSchema((schema) => upgradeToV2Schema(schema, 'CANVAS'))
    }
    elements[index] = { ...elements[index], ...patch }
    commitConfig({ ...config, elements })
  }

  const moveOutlineItem = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta
    if (layoutMode === 'CANVAS') {
      const elements = [...(config.elements ?? [])]
      if (targetIdx < 0 || targetIdx >= elements.length) return
      const item = elements[index]
      elements[index] = elements[targetIdx]
      elements[targetIdx] = item
      commitConfig({ ...config, elements })
      setSelection({ kind: 'nodes', indices: [targetIdx] })
      return
    }
    const blocks = [...(config.blocks ?? [])]
    if (targetIdx < 0 || targetIdx >= blocks.length) return
    const item = blocks[index]
    blocks[index] = blocks[targetIdx]
    blocks[targetIdx] = item
    commitConfig({ ...config, blocks })
    setSelection({ kind: 'block', index: targetIdx })
  }

  const duplicateOutlineItem = (index: number) => {
    if (layoutMode === 'CANVAS') {
      const elements = [...(config.elements ?? [])]
      const src = elements[index]
      if (!src) return
      const clone: JsonRecord = {
        ...src,
        id: nextId('copy', elements),
        xMm: roundMm(Number(src.xMm ?? 0) + 2),
        yMm: roundMm(Number(src.yMm ?? 0) + 2),
      }
      elements.splice(index + 1, 0, clone)
      commitConfig({ ...config, elements })
      setSelection({ kind: 'nodes', indices: [index + 1] })
      return
    }
    const blocks = [...(config.blocks ?? [])]
    const src = blocks[index]
    if (!src) return
    const clone: JsonRecord = { ...src, id: nextId('blk', blocks) }
    blocks.splice(index + 1, 0, clone)
    commitConfig({ ...config, blocks })
    setSelection({ kind: 'block', index: index + 1 })
  }

  const removeOutlineItem = (index: number) => {
    if (layoutMode === 'CANVAS') {
      const elements = (config.elements ?? []).filter((_, i) => i !== index)
      commitConfig({ ...config, elements })
      setSelection({ kind: 'page' })
      return
    }
    const blocks = (config.blocks ?? []).filter((_, i) => i !== index)
    commitConfig({ ...config, blocks })
    setSelection({ kind: 'page' })
  }

  const selectedIndices = useMemo(
    () => (selection.kind === 'nodes' ? selection.indices : []),
    [selection],
  )
  const selectedNodes = selectedIndices.map((i) => config.elements?.[i]).filter((v): v is JsonRecord => Boolean(v))
  const selectedBlock = selection.kind === 'block' ? config.blocks?.[selection.index] : undefined
  const blockingIssues = (validationReport?.issues ?? []).some((i) => i.severity === 'ERROR')

  const locateElementId = (elementId: string) => {
    if (layoutMode === 'CANVAS') {
      const idx = (config.elements ?? []).findIndex((e) => String(e.id ?? '') === elementId)
      if (idx >= 0) setSelection({ kind: 'nodes', indices: [idx] })
      return
    }
    const idx = (config.blocks ?? []).findIndex((b) => String(b.id ?? '') === elementId)
    if (idx >= 0) setSelection({ kind: 'block', index: idx })
  }

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault()
        if (ev.shiftKey) handleRedo()
        else handleUndo()
        return
      }
      if (editable && layoutMode === 'CANVAS' && selectedIndices.length && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.key)) {
        ev.preventDefault()
        const step = ev.shiftKey ? 0.5 : 1
        const dx = ev.key === 'ArrowLeft' ? -step : ev.key === 'ArrowRight' ? step : 0
        const dy = ev.key === 'ArrowUp' ? -step : ev.key === 'ArrowDown' ? step : 0
        const selSet = new Set(selectedIndices)
        const nextEls = (config.elements ?? []).map((el, i) => (selSet.has(i)
          ? { ...el, xMm: roundMm(Math.max(0, Number(el.xMm ?? 0) + dx)), yMm: roundMm(Math.max(0, Number(el.yMm ?? 0) + dy)) }
          : el))
        commitConfig({ ...config, elements: nextEls })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [commitConfig, config, editable, handleRedo, handleUndo, layoutMode, selectedIndices])

  return (
    <section className="ui-page-template" aria-label="打印设计工作台">
      <div className="pstudio-studio-shell">
        <StudioHeaderBar
          templateName={templateName}
          mediaSummary={`${selectedMedia.mediaName} · ${paper.widthMm}×${paper.continuous ? '连续' : paper.heightMm}mm`}
          status={draft.status}
          dirty={dirty}
          saving={saveMutation.isPending}
          transitioning={transitionMutation.isPending}
          canUndo={historyIdx > 0}
          canRedo={historyIdx < history.length - 1}
          zoom={zoom}
          viewMode={viewMode}
          inspectorTab={inspectorTab}
          issueCount={validationReport?.issues.length ?? 0}
          hasBlockingIssues={blockingIssues}
          canImport={typeof api.printing.preflightCandidate === 'function'}
          onBack={onBack}
          onNameChange={(name) => { setTemplateName(name); setDirty(true) }}
          onSelectPage={() => { setSelection({ kind: 'page' }); setInspectorTab('PROPS') }}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onZoomChange={setZoom}
          onViewModeChange={handleViewModeChange}
          onInspectorTabChange={setInspectorTab}
          onExportKit={async () => {
            try {
              const blob = await api.printing.exportDesignKit(definition.id, mediaId, draft.id)
              triggerDownload(blob, `rhn-print-kit-${definition.documentType}.zip`)
            } catch (err) { setError(errorMessage(err)) }
          }}
          onExportArtifact={async () => {
            try {
              const blob = await api.printing.exportDraftArtifact(draft.id)
              triggerDownload(blob, `${draft.templateCode}.rhn-print.json`)
            } catch (err) { setError(errorMessage(err)) }
          }}
          onOpenImport={() => setImportOpen(true)}
          onSave={() => saveMutation.mutate()}
          onTransition={(action) => transitionMutation.mutate(action)}
        />

        {error && <Alert tone="error">{error}</Alert>}

        <WorkspaceColumns columns="14rem minmax(0, 1fr) 21.5rem" label="三栏打印设计区" className="pstudio-workspace-grid">
          <WorkspacePane label="数据与组件资源">
            <StudioLeftRail
              layoutMode={layoutMode}
              editable={editable}
              fields={fields}
              config={config}
              requiredTotal={readiness.requiredTotal}
              requiredBound={readiness.requiredBound}
              boundSet={readiness.boundSet}
              selection={selection}
              onInsertField={(f) => insertField(f)}
              onAddWidget={(w) => addWidget(w)}
              onSelect={setSelection}
              onMoveItem={moveOutlineItem}
              onDuplicateItem={duplicateOutlineItem}
              onRemoveItem={removeOutlineItem}
            />
          </WorkspacePane>

          <WorkspacePane label="纸张画布与预览舞台" scroll="content">
            <div className="pstudio-stage-shell">
              <StudioStageToolbar
                layoutMode={layoutMode}
                editable={editable}
                paper={paper}
                selection={selection}
                selectedBlock={selectedBlock}
                selectedNodes={selectedNodes}
                contentMode={contentMode}
                showGrid={showGrid}
                snapEnabled={snapEnabled}
                onContentModeChange={setContentMode}
                onToggleGrid={() => setShowGrid((v) => !v)}
                onToggleSnap={() => setSnapEnabled((v) => !v)}
                onPatchBlock={(patch) => {
                  if (selection.kind === 'block') patchBlock(selection.index, patch)
                }}
                onAddTableColumn={() => {
                  if (selection.kind !== 'block' || !selectedBlock) return
                  const cols = Array.isArray(selectedBlock.columns) ? (selectedBlock.columns as JsonRecord[]) : []
                  patchBlock(selection.index, {
                    columns: [...cols, { id: nextId('col', cols), label: '新增列', path: 'notes', width: 1, align: 'LEFT' }],
                  })
                }}
                onPatchLeadNode={(patch) => {
                  if (selectedIndices[0] != null) patchNode(selectedIndices[0], patch)
                }}
                onAlignNodes={(dir) => {
                  const next = alignCanvasNodes(config.elements ?? [], selectedIndices, dir, paper)
                  commitConfig({ ...config, elements: next })
                }}
                onDistributeNodes={(axis) => {
                  const next = distributeCanvasNodes(config.elements ?? [], selectedIndices, axis)
                  commitConfig({ ...config, elements: next })
                }}
                onPackVertically={() => {
                  const elements = packElementsVertically(config.elements ?? [], selectedIndices, 1.5, paper)
                  commitConfig({ ...config, elements })
                }}
                onArrangeGrid={(cols) => {
                  const next = arrangeNodesAsGrid(config.elements ?? [], selectedIndices, cols, paper)
                  commitConfig({ ...config, elements: next })
                }}
                onMatchSize={(mode) => {
                  const next = matchNodeSize(config.elements ?? [], selectedIndices, mode, paper)
                  commitConfig({ ...config, elements: next })
                }}
              />

              <div className={`pstudio-stage-split ${viewMode === 'SPLIT' ? 'is-split' : ''}`}>
                {viewMode !== 'PDF' && (
                  <div className="pstudio-stage-viewport">
                    {layoutMode === 'CANVAS' ? (
                      <StudioCanvasPaper
                        legacyCanvas={layoutSchema === 'RHN_PRINT_CANVAS_V1'}
                        elements={config.elements ?? []}
                        paper={paper}
                        defaultFontFamily={typeof config.paper?.fontFamily === 'string' ? config.paper.fontFamily : undefined}
                        defaultFontSize={typeof config.paper?.fontSize === 'number' ? config.paper.fontSize : undefined}
                        sampleData={activeSample}
                        contentMode={contentMode}
                        zoom={zoom}
                        showGrid={showGrid}
                        snapEnabled={snapEnabled}
                        editable={editable}
                        selectedIndices={selectedIndices}
                        onSelectIndices={(indices) => setSelection({ kind: 'nodes', indices })}
                        onSelectPage={() => setSelection({ kind: 'page' })}
                        onMoveBatch={(updates) => {
                          const map = new Map(updates.map((u) => [u.index, u]))
                          const elements = (config.elements ?? []).map((el, idx) => {
                            const u = map.get(idx)
                            return u ? { ...el, xMm: u.xMm, yMm: u.yMm } : el
                          })
                          commitConfig({ ...config, elements })
                        }}
                        onResizeNode={(idx, widthMm, heightMm) => patchNode(idx, { widthMm, heightMm })}
                        onPatchNode={patchNode}
                        onDropItem={(payload, xMm, yMm) => handleDropItem(payload, xMm, yMm)}
                        onDuplicateNode={duplicateOutlineItem}
                        onShiftLayer={moveOutlineItem}
                        onDeleteNode={removeOutlineItem}
                        onAlignOne={(dir) => {
                          const next = alignCanvasNodes(config.elements ?? [], selectedIndices, dir, paper)
                          commitConfig({ ...config, elements: next })
                        }}
                      />
                    ) : (
                      <StudioFlowPaper
                        config={config}
                        paper={paper}
                        sampleData={activeSample}
                        contentMode={contentMode}
                        zoom={zoom}
                        editable={editable}
                        selection={selection}
                        onSelect={setSelection}
                        onPatchHeader={(patch) => commitConfig({ ...config, header: { ...(config.header ?? {}), ...patch } })}
                        onPatchFooter={(patch) => commitConfig({ ...config, footer: { ...(config.footer ?? {}), ...patch } })}
                        onPatchBlock={patchBlock}
                        onMoveBlock={moveOutlineItem}
                        onDuplicateBlock={duplicateOutlineItem}
                        onRemoveBlock={removeOutlineItem}
                        onDropAt={(payload, insertIdx) => handleDropItem(payload, undefined, undefined, insertIdx)}
                        onDropFieldIntoGrid={(payload, blockIndex) => {
                          if (payload.kind === 'field') insertField(payload.field, undefined, undefined, undefined, blockIndex)
                        }}
                      />
                    )}
                  </div>
                )}

                {viewMode !== 'DESIGN' && (
                  <div className="pstudio-pdf-pane">
                    <div className="pstudio-pdf-bar">
                      {samples.length > 0 ? (
                        <Select
                          size="sm"
                          aria-label="预览测试数据场景"
                          value={sampleKey || samples[0]?.key || ''}
                          clearable={false}
                          options={samples.map((s) => ({ value: s.key, label: s.label }))}
                          onChange={(key) => {
                            setSampleKey(key)
                            void renderQuietPdf(key)
                          }}
                        />
                      ) : (
                        <span className="pstudio-context-hint">真实服务端 PDF 样张</span>
                      )}
                      <Button size="sm" variant="secondary" onClick={() => { void renderQuietPdf() }}>
                        <IconRefresh size={14} /> 刷新 PDF
                      </Button>
                    </div>
                    {pdfUrl
                      ? <iframe className="pstudio-pdf-frame" src={pdfUrl} title="设计器真 PDF 预览" />
                      : <div className="pstudio-stage-viewport"><span className="pstudio-context-hint">正在生成真 PDF…</span></div>}
                  </div>
                )}
              </div>
            </div>
          </WorkspacePane>

          <WorkspacePane label="属性与 AI 检视器">
            <StudioInspectorPane
              api={api}
              draft={draft}
              definition={definition}
              mediaProfiles={mediaProfiles}
              selectedMediaId={mediaId}
              paper={paper}
              layoutMode={layoutMode}
              editable={editable}
              config={config}
              rawJson={rawJson}
              jsonError={jsonError}
              fields={fields}
              selection={selection}
              inspectorTab={inspectorTab}
              validationReport={validationReport}
              validating={validating}
              onInspectorTabChange={setInspectorTab}
              definitions={definitions}
              onChangeDefinition={(nextId) => {
                const next = definitions.find((item) => item.id === nextId)
                if (next && next.id !== definition.id) setPendingDefinition(next)
              }}
              onChangeMedia={(nextMediaId) => {
                const nextProfile = mediaProfiles.find((m) => m.id === nextMediaId)
                if (!nextProfile) return
                setMediaId(nextMediaId)
                commitConfig(applyStudioMedia(config, nextProfile, layoutMode))
              }}
              onPatchPaper={(patch) => commitConfig({ ...config, paper: { ...(config.paper ?? {}), ...patch } })}
              onChangeRawJson={(val) => commitJson(val)}
              onPatchHeader={(patch) => commitConfig({ ...config, header: { ...(config.header ?? {}), ...patch } })}
              onPatchFooter={(patch) => commitConfig({ ...config, footer: { ...(config.footer ?? {}), ...patch } })}
              legacyCanvas={layoutSchema === 'RHN_PRINT_CANVAS_V1'}
              onPatchBlock={patchBlock}
              onPatchNode={patchNode}
              onSelect={setSelection}
              onAlignNodes={(dir) => {
                const next = alignCanvasNodes(config.elements ?? [], selectedIndices, dir, paper)
                commitConfig({ ...config, elements: next })
              }}
              onArrangeGrid={(cols) => {
                const next = arrangeNodesAsGrid(config.elements ?? [], selectedIndices, cols, paper)
                commitConfig({ ...config, elements: next })
              }}
              onMatchSize={(mode) => {
                const next = matchNodeSize(config.elements ?? [], selectedIndices, mode, paper)
                commitConfig({ ...config, elements: next })
              }}
              onRevalidate={() => runValidate()}
              onLocateElementId={locateElementId}
              onApplyAiConfig={(nextJson, nextSchema) => {
                const resolvedJson = extractCandidateLayoutJson({ artifactJson: nextJson })
                if (!resolvedJson) {
                  setError('AI 候选布局格式异常，未覆盖当前画布')
                  return
                }
                if (nextSchema) setLayoutSchema(nextSchema as PrintLayoutSchema)
                commitJson(resolvedJson, true)
                setInspectorTab('PROPS')
              }}
            />
          </WorkspacePane>
        </WorkspaceColumns>
      </div>

      {pendingDefinition && (
        <Dialog
          title="更换单据类型"
          description={`将当前画布改用「${pendingDefinition.documentName}」的起始版式。`}
          onClose={() => { if (!changeDefinition.isPending) setPendingDefinition(null) }}
          footer={<>
            <Button variant="secondary" disabled={changeDefinition.isPending} onClick={() => setPendingDefinition(null)}>取消</Button>
            <Button busy={changeDefinition.isPending} onClick={() => changeDefinition.mutate(pendingDefinition)}>更换单据类型</Button>
          </>}
        >
          {changeDefinition.error && <Alert tone="error">{errorMessage(changeDefinition.error)}</Alert>}
        </Dialog>
      )}

      {importOpen && (
        <StudioImportDialog
          api={api}
          onClose={() => setImportOpen(false)}
          definitions={definitions}
          mediaProfiles={mediaProfiles}
          activeDefinitionId={definition.id}
          activeMediaId={mediaId}
          currentDraftId={draft.id}
          currentDraftRevision={draft.revision}
          onApplied={async () => {
            await onDraftChanged()
          }}
        />
      )}
    </section>
  )
}
