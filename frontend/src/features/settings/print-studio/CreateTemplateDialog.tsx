import { useEffect, useId, useRef, useState, type ClipboardEvent } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { IconCheck, IconEye, IconPhotoPlus, IconPlus, IconSparkles, IconX } from '@tabler/icons-react'
import {
  errorMessage,
  type PrintAiGenerationResult,
  type PrintDocumentDefinition,
  type PrintMediaProfile,
  type RhnApi,
} from '../../../shared/api'
import {
  Alert,
  Button,
  Dialog,
  FormField,
  IconActionButton,
  ListItemButton,
  SegmentedControl,
  Select,
  StatusBadge,
} from '../../../shared/ui'
import {
  loadStarterLayout,
  preferredMediaForDefinition,
} from './studioModel'

type CreateTemplateMode = 'STANDARD' | 'TEXT' | 'IMAGE'

interface CreateTemplateDialogProps {
  api: RhnApi
  onClose: () => void
  definitions: PrintDocumentDefinition[]
  mediaProfiles: PrintMediaProfile[]
  initialDefinitionId: string
  onCreated: (draftId: string) => void | Promise<void>
}

function quickPromptsForDocument(documentType: string): Array<{ title: string; prompt: string }> {
  if (documentType === 'OUTPATIENT_PRESCRIPTION') {
    return [
      {
        title: '经典 A5 处方单',
        prompt: '按二甲以上医院经典 A5 横版处方排版：居中大号医院抬头与费别，3列下划线患者信息（姓名、性别、年龄、门诊号、科别、诊断），三线表药品明细含单价与用法，底部医师与审方药师双签字栏。',
      },
      {
        title: '中药饮片处方',
        prompt: '生成中药饮片处方版式：突出总剂数、煎服法与脚注说明，患者诊断与辨证信息分 3 列整齐排列，底部署名与金额核对栏对齐。',
      },
    ]
  }
  if (documentType.includes('LABEL') || documentType === 'ORAL_MEDICATION_CARD') {
    return [
      {
        title: '高辨识 70×50 瓶签',
        prompt: '70×50mm 热敏标签紧凑排版：顶部突出患者姓名、床号、组号（加粗较大字号），中部展示药品名称与剂量用法，底部放执行条码并居中显示条码文字。',
      },
      {
        title: '80mm 紧凑药卡',
        prompt: '80mm 热敏纸紧凑口服药卡：患者信息占两行对齐，中间突出药品与服药时段，底部保留二维码与执行提示。',
      },
    ]
  }
  return [
    {
      title: '标准门诊单据',
      prompt: '医院标准化单据版式：顶部居中医院名称和单据主标题，3列下划线患者信息栅格，清晰展示核心明细表格与注意事项，底部分左中右签字与页码。',
    },
    {
      title: '简洁高效双列',
      prompt: '信息高密度 2 列信息栅格配明细表格，保留必填字段并减少空白留白，确保单页完整打印不分页。',
    },
  ]
}

function formatMediaSpec(media: PrintMediaProfile | undefined): string {
  if (!media) return ''
  const size = `${media.widthMm}×${media.heightMm ?? '连续'}mm`
  if (media.columns > 1 || media.rows > 1) {
    return `${size} · ${media.columns}×${media.rows}联`
  }
  if (media.mediaKind === 'LABEL') return `${size} · 标签`
  if (media.mediaKind === 'CONTINUOUS') return `${size} · 卷纸`
  return `${size} · 单页`
}

function defaultNameForDefinition(def: PrintDocumentDefinition | undefined): string {
  return def ? `${def.documentName} 自定义版` : ''
}

export function CreateTemplateDialog({
  api,
  onClose,
  definitions,
  mediaProfiles,
  initialDefinitionId,
  onCreated,
}: CreateTemplateDialogProps) {
  const promptId = useId()
  const promptRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const [definitionId, setDefinitionId] = useState(initialDefinitionId)
  const activeDef = definitions.find((d) => d.id === definitionId) ?? definitions[0]
  const [mediaId, setMediaId] = useState(() => (activeDef ? preferredMediaForDefinition(activeDef, mediaProfiles)?.id : '') ?? '')
  const activeMedia = mediaProfiles.find((m) => m.id === mediaId) ?? mediaProfiles[0]

  const [createMode, setCreateMode] = useState<CreateTemplateMode>('STANDARD')
  const [templateName, setTemplateName] = useState(() => defaultNameForDefinition(activeDef))
  const [prompt, setPrompt] = useState('')
  const [imageMimeType, setImageMimeType] = useState('')
  const [imageBase64, setImageBase64] = useState('')
  const [imageName, setImageName] = useState('')
  const [imageSizeLabel, setImageSizeLabel] = useState('')
  const [imagePreviewUrl, setImagePreviewUrl] = useState('')
  const [dragOverImage, setDragOverImage] = useState(false)
  const [result, setResult] = useState<PrintAiGenerationResult | null>(null)
  const [pdfUrl, setPdfUrl] = useState('')
  const [error, setError] = useState('')

  useEffect(() => () => {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl)
  }, [pdfUrl])

  useEffect(() => () => {
    if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreviewUrl)
    }
  }, [imagePreviewUrl])

  const aiStatus = useQuery({
    queryKey: ['print-studio-ai-status'],
    queryFn: () => api.printing.aiStatus(),
    enabled: createMode !== 'STANDARD' && typeof api.printing.aiStatus === 'function',
  })

  const clearImage = () => {
    if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreviewUrl)
    }
    setImageBase64('')
    setImageMimeType('')
    setImageName('')
    setImageSizeLabel('')
    setImagePreviewUrl('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleImageSelect = async (file: File | undefined) => {
    if (!file) return
    if (file.type && !file.type.startsWith('image/')) {
      setError('请选择 PNG、JPG、WebP 等图片格式文件')
      return
    }
    const buffer = await file.arrayBuffer()
    const bytes = new Uint8Array(buffer)
    let binary = ''
    bytes.forEach((b) => { binary += String.fromCharCode(b) })
    const b64 = btoa(binary)
    const mime = file.type || 'image/png'
    if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreviewUrl)
    }
    const nextPreview = typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(file)
      : `data:${mime};base64,${b64}`

    setImageBase64(b64)
    setImageMimeType(mime)
    setImageName(file.name || 'clipboard-reference.png')
    setImageSizeLabel(file.size > 0 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : '')
    setImagePreviewUrl(nextPreview)
    setError('')
  }

  const createStandardMutation = useMutation({
    mutationFn: async () => {
      const def = activeDef
      const media = activeMedia
      if (!def || !media) throw new Error('请选择单据类型与纸张规格')

      const layout = await loadStarterLayout(api, def, media)

      return api.printing.createTemplateDraft({
        documentDefinitionId: def.id,
        mediaProfileId: media.id,
        templateCode: `STUDIO_${def.documentType}_${String(Date.now()).slice(-5)}`,
        templateName: templateName.trim() || defaultNameForDefinition(def),
        ...layout,
      })
    },
    onSuccess: async (created) => {
      setError('')
      await onCreated(created.id)
      onClose()
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const generateMutation = useMutation({
    mutationFn: () => {
      if (createMode === 'IMAGE') {
        if (!imageBase64) throw new Error('请先选择参考单据照片或样张截图')
        return api.printing.aiFromImage({
          documentDefinitionId: definitionId,
          mediaProfileId: mediaId || undefined,
          imageMimeType: imageMimeType || 'image/png',
          imageBase64,
          prompt: prompt.trim() || undefined,
        })
      }
      return api.printing.aiGenerate({
        documentDefinitionId: definitionId,
        mediaProfileId: mediaId || undefined,
        prompt: prompt.trim() || quickPromptsForDocument(activeDef?.documentType ?? '')[0].prompt,
      })
    },
    onSuccess: (res) => {
      setError('')
      setResult(res)
      if (pdfUrl) {
        URL.revokeObjectURL(pdfUrl)
        setPdfUrl('')
      }
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const previewMutation = useMutation({
    mutationFn: async (candidateId: string) => {
      const blob = await api.printing.previewCandidatePdf(candidateId)
      return URL.createObjectURL(blob)
    },
    onSuccess: (url) => {
      if (pdfUrl) URL.revokeObjectURL(pdfUrl)
      setPdfUrl(url)
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const applyMutation = useMutation({
    mutationFn: async () => {
      if (!result) throw new Error('请先生成候选方案')
      return api.printing.applyCandidate(result.candidate.id, {
        mode: 'CREATE_NEW',
        templateName: result.candidate.suggestedTemplateName,
        mediaProfileId: mediaId || result.candidate.mediaProfileId,
      })
    },
    onSuccess: async (res) => {
      await onCreated(res.draftId)
      onClose()
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items
    if (!items?.length) return
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) {
          e.preventDefault()
          setCreateMode('IMAGE')
          void handleImageSelect(file)
        }
        break
      }
    }
  }

  const presets = quickPromptsForDocument(activeDef?.documentType ?? '')
  const canCreateStandard = Boolean(definitionId && mediaId)
  const canGenerate = Boolean(definitionId) && (createMode !== 'IMAGE' || Boolean(imageBase64))
  const hasValidCandidate = Boolean(result?.candidate.validationReport.valid)
  const constraintSummary = [
    activeDef?.layoutMode === 'CANVAS' ? '自由画布' : '流式文档',
    activeMedia ? `${activeMedia.mediaName} (${activeMedia.widthMm}×${activeMedia.heightMm ?? '连续'}mm)` : '',
  ].filter(Boolean).join(' · ')

  const footerHint = createMode === 'STANDARD'
    ? '创建后将直接进入三栏设计工作台'
    : (createMode === 'IMAGE' && !imageBase64
        ? '请先上传或粘贴参考单据照片 / 样张截图'
        : '支持 ⌘/Ctrl + Enter 快速生成候选模板')

  return (
    <Dialog
      onClose={onClose}
      size="wide"
      title="新建打印模板"
      description="选择目标单据与纸张介质，可基于标准起手式快速新建，或通过 AI 文字描述 / 参考图复刻生成初版"
      footer={
        <div className="pstudio-dialog-footer pstudio-dialog-footer--split">
          <span className="pstudio-ai-composer__hint">{footerHint}</span>
          <div className="pstudio-card__actions">
            <Button variant="secondary" onClick={onClose}>取消</Button>
            {createMode === 'STANDARD' ? (
              <Button
                busy={createStandardMutation.isPending}
                disabled={!canCreateStandard}
                onClick={() => createStandardMutation.mutate()}
              >
                <IconPlus size={15} /> 创建并进入设计
              </Button>
            ) : hasValidCandidate ? (
              <>
                <Button
                  variant="secondary"
                  busy={generateMutation.isPending}
                  disabled={!canGenerate}
                  onClick={() => generateMutation.mutate()}
                >
                  <IconSparkles size={15} /> {generateMutation.isPending ? '正在生成…' : '重新生成'}
                </Button>
                <Button busy={applyMutation.isPending} onClick={() => applyMutation.mutate()}>
                  <IconCheck size={15} /> 采用并进入设计工作台
                </Button>
              </>
            ) : (
              <Button
                busy={generateMutation.isPending}
                disabled={!canGenerate}
                onClick={() => generateMutation.mutate()}
              >
                <IconSparkles size={15} /> {generateMutation.isPending ? '正在生成方案…' : '生成候选模板'}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="pstudio-dialog-stack" onPaste={handlePaste}>
        {createMode !== 'STANDARD' && aiStatus.data && !aiStatus.data.textAvailable && (
          <Alert tone="warning">{`AI 服务状态提示：${aiStatus.data.message}`}</Alert>
        )}
        {error && <Alert tone="error">{error}</Alert>}

        <div className="pstudio-prop-grid-2">
          <FormField label="目标单据类型" required>
            <Select
              aria-label="目标单据类型"
              value={definitionId}
              clearable={false}
              options={definitions.map((d) => ({
                value: d.id,
                label: d.documentName,
                secondaryText: `${d.documentType} · ${d.layoutMode === 'CANVAS' ? '自由画布' : '流式文档'}`,
              }))}
              onChange={(val) => {
                const prevDefault = defaultNameForDefinition(activeDef)
                const next = definitions.find((d) => d.id === val)
                setDefinitionId(val)
                const matched = next ? preferredMediaForDefinition(next, mediaProfiles) : undefined
                if (matched) setMediaId(matched.id)
                if (!templateName.trim() || templateName === prevDefault) {
                  setTemplateName(defaultNameForDefinition(next))
                }
                setResult(null)
              }}
            />
          </FormField>
          <FormField label="纸张 / 标签介质" required>
            <Select
              aria-label="纸张 / 标签介质"
              value={mediaId}
              clearable={false}
              options={mediaProfiles.map((m) => ({
                value: m.id,
                label: m.mediaName,
                secondaryText: formatMediaSpec(m),
              }))}
              onChange={(val) => {
                setMediaId(val)
                setResult(null)
              }}
            />
          </FormField>
        </div>

        <div className="pstudio-ai-create-modebar">
          <SegmentedControl
            label="创建方式"
            value={createMode}
            onChange={(mode) => {
              setCreateMode(mode)
              setError('')
            }}
            items={[
              { value: 'STANDARD', label: '标准起手式' },
              { value: 'TEXT', label: 'AI 文字生成' },
              { value: 'IMAGE', label: '参考图复刻' },
            ]}
          />
          {constraintSummary && (
            <span className="pstudio-ai-create-meta">{constraintSummary}</span>
          )}
        </div>

        {createMode === 'STANDARD' && (
          <div className="pstudio-dialog-stack">
            <FormField label="模板名称" required>
              <input
                aria-label="模板名称"
                placeholder="如 本院门诊处方 A5 模板"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && canCreateStandard && !createStandardMutation.isPending) {
                    e.preventDefault()
                    createStandardMutation.mutate()
                  }
                }}
              />
            </FormField>
            <p className="pstudio-ai-composer__hint">
              将基于该单据的平台标准契约生成初始版式，创建后自动进入三栏设计工作台进行细调。
            </p>
          </div>
        )}

        {createMode === 'TEXT' && (
          <div className="pstudio-ai-presets">
            <div className="pstudio-ai-presets__head">
              <span className="pstudio-field-group__label">推荐版式预设</span>
              <span className="pstudio-ai-composer__hint">点击填入描述，也可直接修改细节</span>
            </div>
            <div className="pstudio-ai-create-presets">
              {presets.map((preset) => (
                <ListItemButton
                  key={preset.title}
                  aria-label={preset.title}
                  hint={preset.prompt}
                  onSelect={() => {
                    setPrompt(preset.prompt)
                    promptRef.current?.focus()
                  }}
                  title={
                    <span className="pstudio-ai-preset__title">
                      <IconSparkles size={13} className="pstudio-ai-preset__icon" />
                      <span>{preset.title}</span>
                    </span>
                  }
                  meta={<span className="pstudio-ai-create-preset-copy">{preset.prompt}</span>}
                />
              ))}
            </div>
          </div>
        )}

        {createMode === 'IMAGE' && (
          <div className="pstudio-ai-composer">
            <div className="pstudio-ai-composer__head">
              <span className="pstudio-field-group__label">
                参考单据照片 / 样张截图 <span className="pstudio-required-mark" aria-hidden="true">*</span>
              </span>
              <span className="pstudio-ai-composer__hint">支持拖拽或 Ctrl+V 直接粘贴截图</span>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              aria-label="选择参考单据照片或样张截图"
              className="pstudio-file-input-hidden"
              onChange={(e) => { void handleImageSelect(e.target.files?.[0]) }}
            />
            {!imageBase64 ? (
              <div
                className={`pstudio-ai-create-dropzone ${dragOverImage ? 'is-dragover' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragOverImage(true)
                }}
                onDragLeave={() => setDragOverImage(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragOverImage(false)
                  void handleImageSelect(e.dataTransfer?.files?.[0])
                }}
              >
                <div className="pstudio-ai-create-dropzone__lead">
                  <IconPhotoPlus size={22} className="pstudio-ai-preset__icon" aria-hidden="true" />
                  <div className="pstudio-ai-create-dropzone__text">
                    <span className="pstudio-ai-create-dropzone__title">拖拽或粘贴医院原纸质单据照片 / 样张截图</span>
                    <span className="pstudio-ai-create-dropzone__sub">支持 PNG / JPG / WebP，AI 将按版面结构与当前数据契约进行复刻</span>
                  </div>
                </div>
                <Button size="sm" variant="secondary" onClick={() => fileInputRef.current?.click()}>
                  选择图片
                </Button>
              </div>
            ) : (
              <div className="pstudio-ai-create-preview">
                {imagePreviewUrl && (
                  <img className="pstudio-ai-create-thumb" src={imagePreviewUrl} alt={imageName || '参考单据预览'} />
                )}
                <div className="pstudio-ai-create-dropzone__text">
                  <span className="pstudio-ai-create-dropzone__title" title={imageName}>{imageName || '已选择参考图'}</span>
                  <span className="pstudio-ai-create-dropzone__sub">
                    {imageSizeLabel ? `图片已就绪（${imageSizeLabel}）` : '参考图已就绪，可直接点击「生成候选模板」'}
                  </span>
                </div>
                <div className="pstudio-card__actions">
                  <Button size="sm" variant="secondary" onClick={() => fileInputRef.current?.click()}>
                    更换图片
                  </Button>
                  <IconActionButton label="移除参考图" icon={<IconX size={15} />} onClick={clearImage} />
                </div>
              </div>
            )}
          </div>
        )}

        {createMode !== 'STANDARD' && (
          <>
            <div className="pstudio-ai-composer">
              <div className="pstudio-ai-composer__head">
                <label htmlFor={promptId} className="pstudio-field-group__label">
                  {createMode === 'IMAGE' ? '补充版式要求（可选）' : '版式描述与字段需求'}
                </label>
                {prompt && (
                  <Button size="sm" variant="text" onClick={() => setPrompt('')}>
                    清空
                  </Button>
                )}
              </div>
              <textarea
                id={promptId}
                ref={promptRef}
                rows={4}
                className="pstudio-ai-textarea"
                aria-label="版式描述与字段需求"
                placeholder={createMode === 'IMAGE'
                  ? '可选补充说明：例如「顶部保持居中医院名称，明细区域改用三线表，底部增加审核药师签字栏」'
                  : '例如：顶部居中医院名称，3列下划线患者基本信息，三线表展示明细，底部加医生与药师双签字……'}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canGenerate && !generateMutation.isPending) {
                    e.preventDefault()
                    generateMutation.mutate()
                  }
                }}
              />
            </div>

            {result && (
              <div className="pstudio-ai-result-card" role="region" aria-label="AI 候选模板结果">
                <div className="pstudio-section-head">
                  <div className="pstudio-card__actions">
                    <StatusBadge tone={hasValidCandidate ? 'success' : 'warning'}>
                      {hasValidCandidate
                        ? (result.candidate.validationReport.issues.length > 0
                            ? `生成成功 · 预计 ${result.candidate.validationReport.pageCount} 页（含 ${result.candidate.validationReport.issues.length} 项提示）`
                            : `生成成功 · 预计 ${result.candidate.validationReport.pageCount} 页`)
                        : `已生成（含 ${result.candidate.validationReport.issues.length} 项校验阻断）`}
                    </StatusBadge>
                    <span className="pstudio-filter-meta">{result.candidate.suggestedTemplateName}</span>
                  </div>
                  {typeof api.printing.previewCandidatePdf === 'function' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      busy={previewMutation.isPending}
                      onClick={() => previewMutation.mutate(result.candidate.id)}
                    >
                      <IconEye size={14} /> 预览真 PDF
                    </Button>
                  )}
                </div>
                {result.diffs.length > 0 && (
                  <div className="pstudio-ai-diff-list">
                    {result.diffs.slice(0, 6).map((d, idx) => (
                      <span key={`${d.elementId}-${idx}`} className="pstudio-filter-meta">{`• ${d.summary}`}</span>
                    ))}
                  </div>
                )}
                {result.candidate.validationReport.issues.length > 0 && (
                  <div className="pstudio-ai-issue-list" aria-label="候选方案校验提示">
                    {result.candidate.validationReport.issues.map((issue, idx) => (
                      <div key={`${issue.code}-${idx}`} className="pstudio-ai-issue-item">
                        <StatusBadge tone={issue.severity === 'ERROR' ? 'danger' : 'warning'}>
                          {issue.severity === 'ERROR' ? '阻断' : '提示'}
                        </StatusBadge>
                        <span className="pstudio-ai-composer__hint">{issue.message}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {pdfUrl && <iframe className="pstudio-pdf-frame" src={pdfUrl} title="AI 生成候选方案 PDF 预览" />}
          </>
        )}
      </div>
    </Dialog>
  )
}
