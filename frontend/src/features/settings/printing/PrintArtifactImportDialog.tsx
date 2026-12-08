import { useEffect, useState, type ChangeEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  errorMessage,
  type PrintAuthoringCandidate,
  type PrintDocumentDefinition,
  type PrintMediaProfile,
  type RhnApi,
} from '../../../shared/api'
import { Alert, Button, Dialog, FormField, Icon, Select, StatusBadge } from '../../../shared/ui'

export function PrintArtifactImportDialog({
  api,
  open,
  onClose,
  definitions,
  mediaProfiles,
  activeDefinitionId,
  activeMediaId,
  currentDraft,
  onApplied,
}: {
  api: RhnApi
  open: boolean
  onClose: () => void
  definitions: PrintDocumentDefinition[]
  mediaProfiles: PrintMediaProfile[]
  activeDefinitionId: string
  activeMediaId: string
  currentDraft?: { id: string; revision: number; templateName: string; configHash?: string } | null
  onApplied: (draftId: string) => Promise<void>
}) {
  const [definitionId, setDefinitionId] = useState(activeDefinitionId)
  const [mediaId, setMediaId] = useState(activeMediaId)
  const [artifactJson, setArtifactJson] = useState('')
  const [candidate, setCandidate] = useState<PrintAuthoringCandidate | null>(null)
  const [applyMode, setApplyMode] = useState<'CREATE_NEW' | 'UPDATE_CURRENT'>('CREATE_NEW')
  const [templateCode, setTemplateCode] = useState('')
  const [templateName, setTemplateName] = useState('')
  const [previewUrl, setPreviewUrl] = useState('')

  useEffect(() => {
    if (open) {
      setDefinitionId(activeDefinitionId || definitions[0]?.id || '')
      setMediaId(activeMediaId || mediaProfiles[0]?.id || '')
    }
  }, [open, activeDefinitionId, activeMediaId, definitions, mediaProfiles])

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

  const preflight = useMutation({
    mutationFn: () => api.printing.preflightCandidate({
      documentDefinitionId: definitionId,
      mediaProfileId: mediaId || undefined,
      baselineDraftId: applyMode === 'UPDATE_CURRENT' ? currentDraft?.id : undefined,
      baselineRevision: applyMode === 'UPDATE_CURRENT' ? currentDraft?.revision : undefined,
      baselineHash: applyMode === 'UPDATE_CURRENT' ? currentDraft?.configHash : undefined,
      artifactJson,
    }),
    onSuccess: (res) => {
      setCandidate(res)
      setTemplateName(res.suggestedTemplateName || '')
      setTemplateCode(res.suggestedTemplateCode || '')
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl)
        setPreviewUrl('')
      }
    },
  })

  const previewPdf = useMutation({
    mutationFn: async () => {
      if (!candidate) throw new Error('请先执行产物预检')
      const blob = await api.printing.previewCandidatePdf(candidate.id)
      const url = URL.createObjectURL(blob)
      setPreviewUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return url })
    },
  })

  const apply = useMutation({
    mutationFn: () => {
      if (!candidate) throw new Error('请先执行产物预检')
      return api.printing.applyCandidate(candidate.id, {
        mode: applyMode,
        targetDraftId: applyMode === 'UPDATE_CURRENT' ? currentDraft?.id : undefined,
        expectedRevision: applyMode === 'UPDATE_CURRENT' ? currentDraft?.revision : undefined,
        expectedBaselineHash: applyMode === 'UPDATE_CURRENT' ? currentDraft?.configHash : undefined,
        templateCode: applyMode === 'CREATE_NEW' && templateCode.trim() ? templateCode.trim() : undefined,
        templateName: templateName.trim() || undefined,
        mediaProfileId: mediaId || undefined,
        idempotencyKey: `IMP-${candidate.id}-${applyMode}-${currentDraft?.revision ?? 0}`,
      })
    },
    onSuccess: async (res) => {
      await onApplied(res.draftId)
      onClose()
    },
  })

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    const text = await file.text()
    setArtifactJson(text)
    setCandidate(null)
  }

  if (!open) return null
  const err = preflight.error || previewPdf.error || apply.error

  return (
    <Dialog
      title="导入智能体模板产物 (.rhn-print.json)"
      eyebrow="受控导入 · 严格预检"
      description="外部智能体或导出的模板产物均须经过契约摘要核对、字段白名单校验及服务端 PDF 试渲染后才可落入草稿。"
      size="wide"
      onClose={onClose}
      footer={
        <div className="print-dialog-footer">
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button
            variant="secondary"
            busy={preflight.isPending}
            disabled={!definitionId || !artifactJson.trim()}
            onClick={() => preflight.mutate()}
          >
            <Icon name="check" /> 执行预检
          </Button>
          <Button
            busy={apply.isPending}
            disabled={!candidate || candidate.candidateStatus !== 'VALIDATED'}
            onClick={() => apply.mutate()}
          >
            <Icon name="download" /> 应用到草稿
          </Button>
        </div>
      }
    >
      <div className="print-import-dialog-body">
        {err && <Alert tone="error">{errorMessage(err)}</Alert>}
        <div className="print-coordinate-grid">
          <FormField label="目标单据类型" required>
            <Select
              value={definitionId}
              clearable={false}
              searchable={false}
              options={definitions.map((d) => ({ value: d.id, label: d.documentName, secondaryText: d.documentType }))}
              onChange={(val) => { setDefinitionId(val); setCandidate(null) }}
            />
          </FormField>
          <FormField label="目标纸张 / 标签" required>
            <Select
              value={mediaId}
              clearable={false}
              options={mediaProfiles.map((m) => ({ value: m.id, label: m.mediaName, secondaryText: `${m.widthMm}×${m.heightMm ?? '连续'}mm` }))}
              onChange={(val) => { setMediaId(val); setCandidate(null) }}
            />
          </FormField>
        </div>

        <FormField label="上传 .rhn-print.json 文件">
          <input type="file" accept=".json,.rhn-print.json,application/json" onChange={(e) => void handleFile(e)} />
        </FormField>

        <FormField label="产物 JSON 内容">
          <textarea
            rows={7}
            spellCheck={false}
            value={artifactJson}
            placeholder="粘贴 .rhn-print.json 内容或通过上方选择文件"
            onChange={(e) => { setArtifactJson(e.target.value); setCandidate(null) }}
          />
        </FormField>

        {candidate && (
          <div className="print-candidate-box">
            <div className="print-candidate-box__head">
              <StatusBadge tone={candidate.candidateStatus === 'VALIDATED' ? 'success' : 'danger'}>
                {candidate.candidateStatus === 'VALIDATED' ? `预检通过 · ${candidate.validationReport.pageCount} 页` : '预检未通过'}
              </StatusBadge>
              <span>来源：{candidate.sourceTool || candidate.sourceKind}</span>
              <Button
                size="sm"
                variant="secondary"
                busy={previewPdf.isPending}
                disabled={candidate.candidateStatus !== 'VALIDATED'}
                onClick={() => previewPdf.mutate()}
              >
                <Icon name="eye" /> 预览候选 PDF
              </Button>
            </div>

            {candidate.validationReport.issues.length > 0 && (
              <ul className="print-issue-list">
                {candidate.validationReport.issues.map((issue, idx) => (
                  <li key={idx} className={issue.severity === 'ERROR' ? 'is-error' : 'is-warning'}>
                    <strong>[{issue.code}]</strong> {issue.elementId ? `(${issue.elementId}) ` : ''}{issue.message}
                  </li>
                ))}
              </ul>
            )}

            {candidate.candidateStatus === 'VALIDATED' && (
              <div className="print-coordinate-grid">
                <FormField label="落库方式">
                  <Select
                    value={applyMode}
                    clearable={false}
                    searchable={false}
                    options={[
                      { value: 'CREATE_NEW', label: '新建独立草稿' },
                      ...(currentDraft ? [{ value: 'UPDATE_CURRENT', label: `覆盖当前草稿 (${currentDraft.templateName})` }] : []),
                    ]}
                    onChange={(v) => setApplyMode(v as 'CREATE_NEW' | 'UPDATE_CURRENT')}
                  />
                </FormField>
                <FormField label="模板名称">
                  <input value={templateName} onChange={(e) => setTemplateName(e.target.value)} />
                </FormField>
                {applyMode === 'CREATE_NEW' && (
                  <FormField label="模板编码（可选，留空自动生成）">
                    <input value={templateCode} placeholder="如 OP_RX_A5_CUSTOM" onChange={(e) => setTemplateCode(e.target.value.toUpperCase())} />
                  </FormField>
                )}
              </div>
            )}

            {previewUrl && (
              <iframe className="print-candidate-pdf" src={previewUrl} title="候选模板 PDF 预览" />
            )}
          </div>
        )}
      </div>
    </Dialog>
  )
}
