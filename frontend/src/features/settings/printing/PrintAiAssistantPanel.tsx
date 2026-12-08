import { useState, type ChangeEvent } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  errorMessage,
  type PrintAiGenerationResult,
  type RhnApi,
} from '../../../shared/api'
import { Alert, Button, FormField, Icon, StatusBadge } from '../../../shared/ui'

export function PrintAiAssistantPanel({
  api,
  documentDefinitionId,
  mediaProfileId,
  draftId,
  draftRevision,
  configHash,
  selectedElementId,
  editable,
  sampleKey,
  onExportKit,
  onPreviewCandidate,
  onApplied,
}: {
  api: RhnApi
  documentDefinitionId: string
  mediaProfileId: string
  draftId?: string
  draftRevision?: number
  configHash?: string
  selectedElementId?: string
  editable: boolean
  sampleKey?: string
  onExportKit: () => void
  onPreviewCandidate: (candidateId: string) => void
  onApplied: (draftId: string) => Promise<void>
}) {
  const [prompt, setPrompt] = useState('')
  const [imageData, setImageData] = useState<{ mime: string; base64: string; name: string } | null>(null)
  const [result, setResult] = useState<PrintAiGenerationResult | null>(null)
  const [feedback, setFeedback] = useState('')

  const aiStatus = useQuery({
    queryKey: ['print-ai-status'],
    queryFn: () => api.printing.aiStatus(),
  })

  const generate = useMutation({
    mutationFn: () => api.printing.aiGenerate({
      documentDefinitionId,
      mediaProfileId: mediaProfileId || undefined,
      baselineDraftId: draftId,
      prompt,
      sampleKey,
    }),
    onSuccess: (res) => { setResult(res); setFeedback('') },
  })

  const patch = useMutation({
    mutationFn: () => {
      if (!draftId) throw new Error('请先选择可编辑草稿再进行局部修改')
      return api.printing.aiPatch({
        documentDefinitionId,
        draftId,
        mediaProfileId: mediaProfileId || undefined,
        expectedRevision: draftRevision,
        expectedConfigHash: configHash,
        selectedElementId,
        instruction: prompt,
        sampleKey,
      })
    },
    onSuccess: (res) => { setResult(res); setFeedback('') },
  })

  const fromImage = useMutation({
    mutationFn: () => {
      if (!imageData) throw new Error('请先选择参考单据图片')
      return api.printing.aiFromImage({
        documentDefinitionId,
        mediaProfileId: mediaProfileId || undefined,
        baselineDraftId: draftId,
        imageMimeType: imageData.mime,
        imageBase64: imageData.base64,
        prompt,
        sampleKey,
      })
    },
    onSuccess: (res) => { setResult(res); setFeedback('') },
  })

  const apply = useMutation({
    mutationFn: (mode: 'CREATE_NEW' | 'UPDATE_CURRENT') => {
      if (!result) throw new Error('暂无可应用的 AI 候选')
      return api.printing.applyCandidate(result.candidate.id, {
        mode,
        targetDraftId: mode === 'UPDATE_CURRENT' ? draftId : undefined,
        expectedRevision: mode === 'UPDATE_CURRENT' ? draftRevision : undefined,
        expectedBaselineHash: mode === 'UPDATE_CURRENT' ? configHash : undefined,
        mediaProfileId: mediaProfileId || undefined,
        idempotencyKey: `AI-${result.candidate.id}-${mode}-${draftRevision ?? 0}`,
      })
    },
    onSuccess: async (res) => {
      setFeedback(`已应用到草稿 ${res.templateName}`)
      await onApplied(res.draftId)
    },
  })

  const handleImagePick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    const buffer = await file.arrayBuffer()
    const bytes = new Uint8Array(buffer)
    let binary = ''
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
    setImageData({ mime: file.type || 'image/png', base64: btoa(binary), name: file.name })
  }

  const textAvailable = aiStatus.data?.textAvailable ?? false
  const visionAvailable = aiStatus.data?.visionAvailable ?? false
  const err = generate.error || patch.error || fromImage.error || apply.error

  return (
    <div className="print-ai-panel">
      {aiStatus.data && (
        <Alert tone={textAvailable ? 'info' : 'warning'}>
          {aiStatus.data.message}
          {!textAvailable && (
            <div className="print-ai-fallback-action">
              <Button size="sm" variant="secondary" onClick={onExportKit}>
                <Icon name="download" /> 导出外部智能体资料包
              </Button>
            </div>
          )}
        </Alert>
      )}
      {err && <Alert tone="error">{errorMessage(err)}</Alert>}
      {feedback && <Alert tone="success" onDismiss={() => setFeedback('')}>{feedback}</Alert>}

      {selectedElementId && (
        <div className="print-ai-selection-chip">
          当前选中元素：<code>{selectedElementId}</code>（局部修改将优先针对该元素）
        </div>
      )}

      <FormField label="排版或修改要求">
        <textarea
          rows={4}
          value={prompt}
          placeholder="例如：A5 门诊处方，患者信息三列栅格，药品明细跨页重复表头，底部保留四签栏"
          onChange={(e) => setPrompt(e.target.value)}
        />
      </FormField>

      <div className="print-ai-actions">
        <Button
          size="sm"
          busy={generate.isPending}
          disabled={!textAvailable || !documentDefinitionId || !prompt.trim()}
          onClick={() => generate.mutate()}
        >
          <Icon name="sparkles" /> 生成整版候选
        </Button>
        <Button
          size="sm"
          variant="secondary"
          busy={patch.isPending}
          disabled={!textAvailable || !editable || !draftId || !prompt.trim()}
          onClick={() => patch.mutate()}
        >
          局部调整当前草稿
        </Button>
      </div>

      <div className="print-ai-vision-box">
        <FormField label="参考单据图片（脱敏样张）" hint={visionAvailable ? '支持 PNG / JPG / WEBP（≤6MB）' : '当前配置模型暂不支持视觉识图'}>
          <input type="file" accept="image/png,image/jpeg,image/webp" disabled={!visionAvailable} onChange={(e) => void handleImagePick(e)} />
        </FormField>
        {imageData && <div className="print-ai-file-meta">已选图片：{imageData.name}</div>}
        <Button
          variant="secondary"
          busy={fromImage.isPending}
          disabled={!visionAvailable || !imageData || !documentDefinitionId}
          onClick={() => fromImage.mutate()}
        >
          识图建模板
        </Button>
      </div>

      {result && (
        <div className="print-candidate-box">
          <div className="print-candidate-box__head">
            <StatusBadge tone={result.candidate.candidateStatus === 'VALIDATED' ? 'success' : 'danger'}>
              {result.candidate.candidateStatus === 'VALIDATED' ? '校验通过' : '存在阻断项'}
            </StatusBadge>
            {result.selfRepaired && <StatusBadge tone="info">已自动自修复</StatusBadge>}
            <Button
              size="sm"
              variant="secondary"
              disabled={result.candidate.candidateStatus !== 'VALIDATED'}
              onClick={() => onPreviewCandidate(result.candidate.id)}
            >
              <Icon name="eye" /> 预览 PDF
            </Button>
          </div>

          {result.diffs.length > 0 && (
            <ul className="print-ai-diff-list">
              {result.diffs.map((d, idx) => (
                <li key={idx}><code>{d.kind}</code> {d.elementId}：{d.summary}</li>
              ))}
            </ul>
          )}

          {result.unresolvedMappings.length > 0 && (
            <Alert tone="warning">
              检测到 {result.unresolvedMappings.length} 处图片区域无法确定数据字段，已阻断直接发布：
              {result.unresolvedMappings.map((u) => `「${u.detectedLabel}」`).join('、')}
            </Alert>
          )}

          {result.candidate.validationReport.issues.length > 0 && (
            <ul className="print-issue-list">
              {result.candidate.validationReport.issues.map((issue, idx) => (
                <li key={idx} className={issue.severity === 'ERROR' ? 'is-error' : 'is-warning'}>
                  <strong>[{issue.code}]</strong> {issue.message}
                </li>
              ))}
            </ul>
          )}

          {result.candidate.candidateStatus === 'VALIDATED' && (
            <div className="print-ai-actions">
              {editable && draftId && (
                <Button size="sm" busy={apply.isPending} onClick={() => apply.mutate('UPDATE_CURRENT')}>
                  <Icon name="check" /> 应用到当前草稿
                </Button>
              )}
              <Button size="sm" variant="secondary" busy={apply.isPending} onClick={() => apply.mutate('CREATE_NEW')}>
                另存为新草稿
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
