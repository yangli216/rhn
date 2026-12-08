import { useEffect, useId, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { IconCheck, IconEye, IconPhotoPlus, IconSparkles, IconX } from '@tabler/icons-react'
import {
  errorMessage,
  type PrintAiGenerationResult,
  type PrintDocumentDefinition,
  type PrintLayoutMode,
  type PrintTemplateDraft,
  type RhnApi,
} from '../../../shared/api'
import {
  Alert,
  Button,
  IconActionButton,
  ListItemButton,
  SegmentedControl,
  StatusBadge,
  Tag,
} from '../../../shared/ui'
import {
  blockTypeLabel,
  canvasNodeTypeLabel,
  extractCandidateLayoutJson,
  sanitizeConfigJson,
  type DocConfig,
  type StudioSelection,
} from './studioModel'

interface StudioAiAssistantPaneProps {
  api: RhnApi
  draft: PrintTemplateDraft
  definition: PrintDocumentDefinition
  selectedMediaId: string
  layoutMode: PrintLayoutMode
  editable: boolean
  config: DocConfig
  rawJson: string
  selection: StudioSelection
  active: boolean
  onApplyAiConfig: (nextJson: string, nextSchema?: string) => void
}

type AiScopeMode = 'ELEMENT' | 'TEMPLATE'

function buildPresetInstructions(
  scopeMode: AiScopeMode,
  hasElement: boolean,
  blockType: string | undefined,
  layoutMode: PrintLayoutMode,
): string[] {
  if (hasElement && scopeMode === 'ELEMENT') {
    if (blockType === 'table') {
      return [
        '调整为全框线并开启隔行斑马纹',
        '隐藏表格标题，保留表头与序号列',
        '底部补充合计行并右对齐金额',
      ]
    }
    if (blockType === 'fieldGrid') {
      return [
        '调整为 3 列下划线紧凑排布',
        '放大患者姓名与诊断字号',
        '改为带细分隔线的 2 列布局',
      ]
    }
    if (layoutMode === 'CANVAS') {
      return [
        '放大字号并加粗居中显示',
        '优化文本框高度避免内容溢出',
        '与其余元素左对齐并等距分布',
      ]
    }
  }
  return [
    '优化全页字段对齐为 3 列下划线',
    '补充当前未绑定的业务必填字段',
    '压缩页边距与行高使整单更紧凑',
  ]
}

export function StudioAiAssistantPane({
  api,
  draft,
  definition,
  selectedMediaId,
  layoutMode,
  editable,
  config,
  rawJson,
  selection,
  active,
  onApplyAiConfig,
}: StudioAiAssistantPaneProps) {
  const promptId = useId()
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const [scopeMode, setScopeMode] = useState<AiScopeMode>('ELEMENT')
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiImageB64, setAiImageB64] = useState('')
  const [aiImageMime, setAiImageMime] = useState('')
  const [aiImageName, setAiImageName] = useState('')
  const [aiImagePreviewUrl, setAiImagePreviewUrl] = useState('')
  const [dragOverImage, setDragOverImage] = useState(false)
  const [aiResult, setAiResult] = useState<PrintAiGenerationResult | null>(null)
  const [aiPdfUrl, setAiPdfUrl] = useState('')
  const [aiError, setAiError] = useState('')

  useEffect(() => () => {
    if (aiPdfUrl) URL.revokeObjectURL(aiPdfUrl)
  }, [aiPdfUrl])

  useEffect(() => () => {
    if (aiImagePreviewUrl) URL.revokeObjectURL(aiImagePreviewUrl)
  }, [aiImagePreviewUrl])

  const aiStatus = useQuery({
    queryKey: ['print-studio-ai-status'],
    queryFn: () => api.printing.aiStatus(),
    enabled: active && typeof api.printing.aiStatus === 'function',
  })

  const selectedBlock = selection.kind === 'block' ? config.blocks?.[selection.index] : undefined
  const selectedNode = selection.kind === 'nodes' && selection.indices.length === 1
    ? config.elements?.[selection.indices[0]]
    : undefined

  const rawElementId = selectedBlock?.id
    ? String(selectedBlock.id)
    : selectedNode?.id
      ? String(selectedNode.id)
      : undefined

  const readableTargetLabel = (() => {
    if (selection.kind === 'header') return '页眉抬头'
    if (selection.kind === 'footer') return '页脚说明'
    if (selectedBlock) {
      const base = blockTypeLabel(String(selectedBlock.type ?? 'section'))
      const title = selectedBlock.title ? String(selectedBlock.title).trim() : ''
      return title ? `${base} · ${title}` : base
    }
    if (selectedNode) {
      return `画布元素 · ${canvasNodeTypeLabel(String(selectedNode.type ?? 'text'))}`
    }
    if (selection.kind === 'nodes' && selection.indices.length > 1) {
      return `已选 ${selection.indices.length} 个元素`
    }
    return '整份打印模板'
  })()

  const effectiveSelectedElementId = rawElementId && scopeMode === 'ELEMENT' ? rawElementId : undefined
  const activeBlockType = selectedBlock ? String(selectedBlock.type ?? '') : undefined
  const presetInstructions = buildPresetInstructions(
    scopeMode,
    Boolean(rawElementId),
    activeBlockType,
    layoutMode,
  )

  const clearImage = () => {
    if (aiImagePreviewUrl) URL.revokeObjectURL(aiImagePreviewUrl)
    setAiImageB64('')
    setAiImageMime('')
    setAiImageName('')
    setAiImagePreviewUrl('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const loadImageFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setAiError('请上传 PNG、JPG 等图片格式作为参考图')
      return
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    let bin = ''
    bytes.forEach((b) => { bin += String.fromCharCode(b) })
    if (aiImagePreviewUrl) URL.revokeObjectURL(aiImagePreviewUrl)
    setAiError('')
    setAiImageB64(btoa(bin))
    setAiImageMime(file.type || 'image/png')
    setAiImageName(file.name || '参考图.png')
    setAiImagePreviewUrl(URL.createObjectURL(file))
  }

  const runAiMutation = useMutation({
    mutationFn: () => {
      if (aiImageB64) {
        return api.printing.aiFromImage({
          documentDefinitionId: definition.id,
          mediaProfileId: selectedMediaId || undefined,
          baselineDraftId: draft.id,
          imageMimeType: aiImageMime || 'image/png',
          imageBase64: aiImageB64,
          prompt: aiPrompt.trim() || undefined,
        })
      }
      if (typeof api.printing.aiPatch === 'function') {
        return api.printing.aiPatch({
          documentDefinitionId: definition.id,
          draftId: draft.id,
          mediaProfileId: selectedMediaId || undefined,
          expectedRevision: draft.revision,
          selectedElementId: effectiveSelectedElementId,
          instruction: aiPrompt.trim() || '优化医院单据字段对齐与页边距留白，保持必填字段完整展示',
          templateName: draft.templateName,
          currentConfigJson: sanitizeConfigJson(rawJson, layoutMode),
        })
      }
      return api.printing.aiGenerate({
        documentDefinitionId: definition.id,
        mediaProfileId: selectedMediaId || undefined,
        baselineDraftId: draft.id,
        prompt: aiPrompt.trim() || '生成医院单据清晰版式',
      })
    },
    onSuccess: (res) => {
      setAiError('')
      setAiResult(res)
      if (aiPdfUrl) {
        URL.revokeObjectURL(aiPdfUrl)
        setAiPdfUrl('')
      }
    },
    onError: (err) => setAiError(errorMessage(err)),
  })

  const previewAiPdf = useMutation({
    mutationFn: async (candidateId: string) => {
      const blob = await api.printing.previewCandidatePdf(candidateId)
      return URL.createObjectURL(blob)
    },
    onSuccess: (url) => {
      if (aiPdfUrl) URL.revokeObjectURL(aiPdfUrl)
      setAiPdfUrl(url)
    },
    onError: (err) => setAiError(errorMessage(err)),
  })

  const applyPreset = (text: string) => {
    setAiPrompt(text)
    textareaRef.current?.focus()
  }

  return (
    <div className="pstudio-inspector">
      {aiStatus.data && !aiStatus.data.textAvailable && (
        <Alert tone="warning">{`AI 服务提示：${aiStatus.data.message}`}</Alert>
      )}
      {aiError && <Alert tone="error">{aiError}</Alert>}

      <div className="pstudio-ai-scope-card" role="region" aria-label="AI 修改范围设置">
        <div className="pstudio-ai-scope-row">
          <span className="pstudio-prop-section__title">作用范围</span>
          {rawElementId ? (
            <SegmentedControl
              label="AI 修改范围"
              value={scopeMode}
              onChange={setScopeMode}
              items={[
                { value: 'ELEMENT', label: '当前区块' },
                { value: 'TEMPLATE', label: '整份模板' },
              ]}
            />
          ) : (
            <Tag tone="neutral">{readableTargetLabel}</Tag>
          )}
        </div>
        {rawElementId && (
          <div className="pstudio-ai-scope-target">
            <Tag tone={scopeMode === 'ELEMENT' ? 'brand' : 'neutral'}>
              {scopeMode === 'ELEMENT' ? readableTargetLabel : '全局作用域（整份打印模板）'}
            </Tag>
          </div>
        )}
      </div>

      <div className="pstudio-ai-presets">
        <div className="pstudio-ai-presets__head">
          <p className="pstudio-prop-section__title">快捷指令</p>
          <span className="pstudio-ai-composer__hint">点击填入</span>
        </div>
        <div className="pstudio-outline-list">
          {presetInstructions.map((hint) => (
            <div key={hint} className="pstudio-field-item">
              <ListItemButton
                plain
                aria-label={hint}
                disabled={!editable}
                onSelect={() => applyPreset(hint)}
                title={
                  <span className="pstudio-ai-preset__title">
                    <IconSparkles size={13} className="pstudio-ai-preset__icon" aria-hidden="true" />
                    <span className="pstudio-field-item__name">{hint}</span>
                  </span>
                }
              />
            </div>
          ))}
        </div>
      </div>

      <div className="pstudio-ai-composer">
        <div className="pstudio-ai-composer__head">
          <label className="pstudio-field-group__label" htmlFor={promptId}>AI 修改指令</label>
          {aiPrompt.trim() && (
            <Button size="sm" variant="text" disabled={!editable} onClick={() => setAiPrompt('')}>
              清空
            </Button>
          )}
        </div>
        <textarea
          ref={textareaRef}
          id={promptId}
          rows={3}
          aria-label="AI 修改指令"
          className="ui-field__control pstudio-ai-textarea"
          disabled={!editable}
          placeholder="输入修改要求，例如：把明细表格放在页中，底部增加药师核对栏…"
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && editable && !runAiMutation.isPending) {
              e.preventDefault()
              runAiMutation.mutate()
            }
          }}
          onPaste={(e) => {
            const imgItem = [...(e.clipboardData?.items ?? [])].find((item) => item.type.startsWith('image/'))
            const pastedFile = imgItem?.getAsFile()
            if (pastedFile && editable) {
              e.preventDefault()
              void loadImageFile(pastedFile)
            }
          }}
        />
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        aria-label="参考图复刻上传"
        className="pstudio-file-input-hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void loadImageFile(file)
        }}
      />

      {!aiImagePreviewUrl ? (
        <div
          className={`pstudio-ai-dropzone ${dragOverImage ? 'is-dragover' : ''}`}
          onDragOver={(e) => {
            if (!editable) return
            e.preventDefault()
            setDragOverImage(true)
          }}
          onDragLeave={() => setDragOverImage(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOverImage(false)
            const file = e.dataTransfer?.files?.[0]
            if (file && editable) void loadImageFile(file)
          }}
        >
          <span className="pstudio-ai-dropzone__label">
            <IconPhotoPlus size={15} aria-hidden="true" />
            <span>拖拽或粘贴参考图（可选）</span>
          </span>
          <Button
            size="sm"
            variant="secondary"
            disabled={!editable}
            onClick={() => fileInputRef.current?.click()}
          >
            选择图片
          </Button>
        </div>
      ) : (
        <div className="pstudio-ai-image-preview">
          <img className="pstudio-ai-image-thumb" src={aiImagePreviewUrl} alt={aiImageName || '参考图预览'} />
          <span className="pstudio-ai-image-name" title={aiImageName}>{aiImageName || '已选择参考图'}</span>
          <IconActionButton label="移除参考图" icon={<IconX size={14} />} onClick={clearImage} />
        </div>
      )}

      <div className="pstudio-ai-composer">
        <Button
          size="sm"
          className="pstudio-ai-submit"
          busy={runAiMutation.isPending}
          disabled={!editable}
          onClick={() => runAiMutation.mutate()}
        >
          <IconSparkles size={14} /> {runAiMutation.isPending ? '生成建议中…' : (aiImageB64 ? '按参考图复刻版式' : '生成修改方案')}
        </Button>
        <span className="pstudio-ai-composer__hint">支持 ⌘/Ctrl + Enter 提交 · 生成后可先预览再应用</span>
      </div>

      {aiResult && (
        <div className="pstudio-ai-result-card" role="region" aria-label="AI 修改建议结果">
          <div className="pstudio-section-head">
            <div className="pstudio-card__actions">
              <StatusBadge tone={aiResult.candidate.validationReport.valid ? 'success' : 'warning'}>
                {aiResult.candidate.validationReport.valid ? '建议方案校验通过' : '建议方案含提示'}
              </StatusBadge>
              <span className="pstudio-ai-composer__hint">{`${aiResult.diffs.length} 项变更`}</span>
            </div>
            <IconActionButton
              label="清除建议方案"
              icon={<IconX size={14} />}
              onClick={() => {
                setAiResult(null)
                if (aiPdfUrl) {
                  URL.revokeObjectURL(aiPdfUrl)
                  setAiPdfUrl('')
                }
              }}
            />
          </div>

          <div className="pstudio-ai-diff-list">
            {aiResult.diffs.length > 0 ? (
              aiResult.diffs.map((d, idx) => (
                <span key={`${d.elementId}-${idx}`} className="pstudio-filter-meta">{`• ${d.summary}`}</span>
              ))
            ) : (
              <span className="pstudio-filter-meta">已按要求生成新版本候选布局，可直接预览或应用。</span>
            )}
          </div>

          {aiResult.candidate.validationReport.issues.length > 0 && (
            <div className="pstudio-ai-issue-list" aria-label="建议方案校验提示">
              {aiResult.candidate.validationReport.issues.map((issue, idx) => (
                <div key={`${issue.code}-${idx}`} className="pstudio-ai-issue-item">
                  <StatusBadge tone={issue.severity === 'ERROR' ? 'danger' : 'warning'}>
                    {issue.severity === 'ERROR' ? '阻断' : '提示'}
                  </StatusBadge>
                  <span className="pstudio-ai-composer__hint">{issue.message}</span>
                </div>
              ))}
            </div>
          )}

          <div className="pstudio-ai-result-actions">
            {typeof api.printing.previewCandidatePdf === 'function' && (
              <Button
                size="sm"
                variant="secondary"
                busy={previewAiPdf.isPending}
                onClick={() => previewAiPdf.mutate(aiResult.candidate.id)}
              >
                <IconEye size={14} /> 预览 PDF
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => {
                const resolvedJson = extractCandidateLayoutJson(aiResult.candidate)
                if (!resolvedJson) {
                  setAiError('AI 候选方案缺少有效布局内容，已阻止覆盖当前画布')
                  return
                }
                onApplyAiConfig(resolvedJson, aiResult.candidate.layoutSchema)
              }}
            >
              <IconCheck size={14} /> 应用到当前画布
            </Button>
          </div>

          {aiPdfUrl && (
            <>
              <iframe className="pstudio-pdf-frame" src={aiPdfUrl} title="AI 修改方案 PDF 预览" />
              <Button
                size="sm"
                variant="text"
                onClick={() => {
                  URL.revokeObjectURL(aiPdfUrl)
                  setAiPdfUrl('')
                }}
              >
                收起预览
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
