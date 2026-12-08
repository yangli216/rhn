import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { IconCheck, IconEye, IconUpload } from '@tabler/icons-react'
import {
  errorMessage,
  type PrintAuthoringCandidate,
  type PrintDocumentDefinition,
  type PrintMediaProfile,
  type RhnApi,
} from '../../../shared/api'
import { Alert, Button, Dialog, FormField, Select, StatusBadge } from '../../../shared/ui'
import { preferredMediaForDefinition } from './studioModel'

interface StudioImportDialogProps {
  api: RhnApi
  onClose: () => void
  definitions: PrintDocumentDefinition[]
  mediaProfiles: PrintMediaProfile[]
  activeDefinitionId: string
  activeMediaId: string
  currentDraftId?: string | null
  currentDraftRevision?: number | null
  onApplied: (draftId: string) => void | Promise<void>
}

export function StudioImportDialog({
  api,
  onClose,
  definitions,
  mediaProfiles,
  activeDefinitionId,
  activeMediaId,
  currentDraftId,
  currentDraftRevision,
  onApplied,
}: StudioImportDialogProps) {
  const [definitionId, setDefinitionId] = useState(activeDefinitionId)
  const [mediaProfileId, setMediaProfileId] = useState(activeMediaId)
  const [artifactJson, setArtifactJson] = useState('')
  const [templateName, setTemplateName] = useState('')
  const [candidate, setCandidate] = useState<PrintAuthoringCandidate | null>(null)
  const [pdfUrl, setPdfUrl] = useState('')
  const [error, setError] = useState('')

  useEffect(() => () => {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl)
  }, [pdfUrl])

  const preflightMutation = useMutation({
    mutationFn: () => api.printing.preflightCandidate({
      documentDefinitionId: definitionId,
      mediaProfileId: mediaProfileId || undefined,
      sourceTool: 'PRINT_STUDIO_IMPORT',
      baselineDraftId: currentDraftId ?? undefined,
      baselineRevision: currentDraftRevision ?? undefined,
      artifactJson,
    }),
    onSuccess: (res) => {
      setError('')
      setCandidate(res)
      setTemplateName(res.suggestedTemplateName)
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
      setError('')
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const applyMutation = useMutation({
    mutationFn: async (mode: 'CREATE_NEW' | 'UPDATE_CURRENT') => {
      if (!candidate) throw new Error('请先完成预检校验')
      return api.printing.applyCandidate(candidate.id, {
        mode,
        targetDraftId: mode === 'UPDATE_CURRENT' ? (currentDraftId ?? undefined) : undefined,
        expectedRevision: mode === 'UPDATE_CURRENT' ? (currentDraftRevision ?? undefined) : undefined,
        templateName: templateName.trim() || candidate.suggestedTemplateName,
        mediaProfileId: mediaProfileId || candidate.mediaProfileId,
      })
    },
    onSuccess: async (res) => {
      setError('')
      await onApplied(res.draftId)
      onClose()
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return
    const text = await file.text()
    setArtifactJson(text)
    setCandidate(null)
    setError('')
  }

  return (
    <Dialog
      onClose={onClose}
      size="wide"
      title="导入打印模板产物 (.rhn-print.json)"
      description="先由服务端校验字段契约与版式安全边界，确认无误后再创建新草稿或覆盖当前草稿"
      footer={
        <div className="pstudio-dialog-footer">
          <Button variant="secondary" onClick={onClose}>关闭</Button>
          <Button
            variant="secondary"
            busy={preflightMutation.isPending}
            disabled={!artifactJson.trim() || !definitionId}
            onClick={() => preflightMutation.mutate()}
          >
            <IconUpload size={15} /> 预检并解析
          </Button>
          {candidate && typeof api.printing.previewCandidatePdf === 'function' && (
            <Button
              variant="secondary"
              busy={previewMutation.isPending}
              onClick={() => previewMutation.mutate(candidate.id)}
            >
              <IconEye size={15} /> 预览真 PDF
            </Button>
          )}
          {candidate?.validationReport.valid && currentDraftId && (
            <Button
              variant="secondary"
              busy={applyMutation.isPending}
              onClick={() => applyMutation.mutate('UPDATE_CURRENT')}
            >
              应用到当前草稿
            </Button>
          )}
          {candidate?.validationReport.valid && (
            <Button
              busy={applyMutation.isPending}
              onClick={() => applyMutation.mutate('CREATE_NEW')}
            >
              <IconCheck size={15} /> 导入为新草稿
            </Button>
          )}
        </div>
      }
    >
      <div className="pstudio-dialog-stack">
        {error && <Alert tone="error">{error}</Alert>}

        <div className="pstudio-prop-grid-2">
          <FormField label="单据类型" required>
            <Select
              value={definitionId}
              clearable={false}
              options={definitions.map((d) => ({ value: d.id, label: d.documentName, secondaryText: d.documentType }))}
              onChange={(val) => {
                setDefinitionId(val)
                const next = definitions.find((d) => d.id === val)
                const matched = next ? preferredMediaForDefinition(next, mediaProfiles) : undefined
                if (matched) setMediaProfileId(matched.id)
              }}
            />
          </FormField>
          <FormField label="纸张 / 标签介质" required>
            <Select
              value={mediaProfileId}
              clearable={false}
              options={mediaProfiles.map((m) => ({
                value: m.id,
                label: m.mediaName,
                secondaryText: `${m.widthMm}×${m.heightMm ?? '连续'}mm`,
              }))}
              onChange={setMediaProfileId}
            />
          </FormField>
        </div>

        <FormField label="选择 .rhn-print.json 文件">
          <input
            type="file"
            accept=".json,.rhn-print.json"
            onChange={(e) => { void handleFileChange(e.target.files?.[0]) }}
          />
        </FormField>

        <FormField label="模板产物 JSON 内容" required>
          <textarea
            className="pstudio-json-textarea"
            aria-label="模板产物 JSON 内容"
            placeholder="在此粘贴导出的 .rhn-print.json 或外部智能体生成的模板产物…"
            value={artifactJson}
            onChange={(e) => setArtifactJson(e.target.value)}
          />
        </FormField>

        {candidate && (
          <div className="pstudio-prop-section">
            <div className="pstudio-section-head">
              <StatusBadge tone={candidate.validationReport.valid ? 'success' : 'danger'}>
                {candidate.validationReport.valid
                  ? `预检通过 · 预计 ${candidate.validationReport.pageCount} 页`
                  : `预检未通过（${candidate.validationReport.issues.length} 项问题）`}
              </StatusBadge>
              <span className="pstudio-card__code">{candidate.layoutSchema}</span>
            </div>
            {candidate.validationReport.issues.length > 0 && (
              <div className="pstudio-issue-list">
                {candidate.validationReport.issues.map((issue, idx) => (
                  <Alert key={`${issue.code}-${idx}`} tone={issue.severity === 'ERROR' ? 'error' : 'warning'}>
                    {`${issue.code}: ${issue.message}`}
                  </Alert>
                ))}
              </div>
            )}
            <FormField label="导入后模板名称">
              <input
                aria-label="导入后模板名称"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
              />
            </FormField>
          </div>
        )}

        {pdfUrl && <iframe className="pstudio-pdf-frame" src={pdfUrl} title="导入模板产物真 PDF 预览" />}
      </div>
    </Dialog>
  )
}
