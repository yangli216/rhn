import { useEffect, useMemo, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  IconCopy,
  IconEdit,
  IconEye,
  IconFileImport,
  IconPlus,
  IconSearch,
} from '@tabler/icons-react'
import {
  errorMessage,
  type PrintDocumentDefinition,
  type PrintMediaProfile,
  type PrintTemplateDraft,
  type PublishedPrintTemplate,
  type RhnApi,
} from '../../../shared/api'
import {
  Alert,
  Button,
  Dialog,
  EmptyState,
  FormField,
  IconActionButton,
  IconActionGroup,
  Select,
  StatusBadge,
} from '../../../shared/ui'
import { buildDefaultLayout } from './layoutModel'
import {
  categoryLabel,
  draftStatusMeta,
  FALLBACK_HERBAL_DATA,
  FALLBACK_SAMPLE_DATA,
  fallbackFieldsForDocument,
  preferredMedia,
} from './printSamples'
import { PrintArtifactImportDialog } from './PrintArtifactImportDialog'

export function PrintTemplateLibrary({
  api,
  definitions,
  mediaProfiles,
  drafts,
  published,
  onOpenDraft,
  onRefresh,
}: {
  api: RhnApi
  definitions: PrintDocumentDefinition[]
  mediaProfiles: PrintMediaProfile[]
  drafts: PrintTemplateDraft[]
  published: PublishedPrintTemplate[]
  onOpenDraft: (draftId: string) => void
  onRefresh: () => Promise<void>
}) {
  const [keyword, setKeyword] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('ALL')
  const [createOpen, setCreateOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [createDefId, setCreateDefId] = useState('')
  const [createMediaId, setCreateMediaId] = useState('')
  const [createName, setCreateName] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  const [previewTarget, setPreviewTarget] = useState<PublishedPrintTemplate | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [rxSample, setRxSample] = useState<'WESTERN' | 'HERBAL'>('WESTERN')

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

  const openCreateDialog = () => {
    const def = definitions.find((d) => d.documentType === 'ORAL_MEDICATION_CARD') ?? definitions[0]
    if (def) {
      const m = preferredMedia(def, mediaProfiles)
      setCreateDefId(def.id)
      setCreateMediaId(m?.id ?? '')
      setCreateName(`${def.documentName} 自定义模板`)
    }
    setErrorMsg('')
    setCreateOpen(true)
  }

  const createDraft = useMutation({
    mutationFn: async () => {
      const def = definitions.find((d) => d.id === createDefId) ?? definitions[0]
      if (!def) throw new Error('暂无可用单据类型')
      const m = mediaProfiles.find((p) => p.id === createMediaId) ?? preferredMedia(def, mediaProfiles)
      if (!m) throw new Error('暂无匹配打印介质')
      const now = Date.now().toString().slice(-8)
      const fields = fallbackFieldsForDocument(def.documentType)
      return api.printing.createTemplateDraft({
        documentDefinitionId: def.id,
        mediaProfileId: m.id,
        templateCode: `CUSTOM_${def.documentType}_${now}`,
        templateName: createName.trim() || `${def.documentName} 自定义模板`,
        ...buildDefaultLayout(def, m, fields),
      })
    },
    onSuccess: async (created) => {
      setCreateOpen(false)
      setErrorMsg('')
      await onRefresh()
      onOpenDraft(created.id)
    },
    onError: (err) => setErrorMsg(errorMessage(err)),
  })

  const cloneTemplate = useMutation({
    mutationFn: (templateId: string) => api.printing.clonePublishedTemplate(templateId),
    onSuccess: async (cloned) => {
      setErrorMsg('')
      await onRefresh()
      onOpenDraft(cloned.id)
    },
    onError: (err) => setErrorMsg(errorMessage(err)),
  })

  const loadPublishedPreview = async (item: PublishedPrintTemplate, kind: 'WESTERN' | 'HERBAL' = rxSample) => {
    setPreviewTarget(item)
    setErrorMsg('')
    try {
      const sample = (item.documentType === 'OUTPATIENT_PRESCRIPTION' && kind === 'HERBAL')
        ? FALLBACK_HERBAL_DATA
        : FALLBACK_SAMPLE_DATA
      const blob = await api.printing.previewPublishedTemplate(item.id, sample)
      setPreviewUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return URL.createObjectURL(blob) })
    } catch (err) {
      setErrorMsg(errorMessage(err))
    }
  }

  const categoryByDocType = useMemo(() => {
    const map = new Map<string, string>()
    definitions.forEach((d) => map.set(d.documentType, d.category))
    return map
  }, [definitions])

  const docNameByType = useMemo(() => {
    const map = new Map<string, string>()
    definitions.forEach((d) => map.set(d.documentType, d.documentName))
    return map
  }, [definitions])

  const categories = useMemo(() => {
    const set = new Set<string>()
    definitions.forEach((d) => set.add(d.category))
    return ['ALL', ...Array.from(set)]
  }, [definitions])

  const normalizedKw = keyword.trim().toLowerCase()

  const filteredDrafts = useMemo(() => drafts.filter((d) => {
    if (categoryFilter !== 'ALL' && d.documentDefinition.category !== categoryFilter) return false
    if (!normalizedKw) return true
    return d.templateName.toLowerCase().includes(normalizedKw)
      || d.templateCode.toLowerCase().includes(normalizedKw)
      || d.documentDefinition.documentName.toLowerCase().includes(normalizedKw)
  }), [categoryFilter, drafts, normalizedKw])

  const filteredPublished = useMemo(() => published.filter((p) => {
    const cat = categoryByDocType.get(p.documentType) ?? ''
    if (categoryFilter !== 'ALL' && cat !== categoryFilter) return false
    if (!normalizedKw) return true
    const docName = docNameByType.get(p.documentType) ?? p.documentType
    return p.templateName.toLowerCase().includes(normalizedKw)
      || p.templateCode.toLowerCase().includes(normalizedKw)
      || docName.toLowerCase().includes(normalizedKw)
  }), [categoryByDocType, categoryFilter, docNameByType, normalizedKw, published])

  const activeDef = definitions.find((d) => d.id === createDefId) ?? definitions[0]
  const activeMedia = mediaProfiles.find((m) => m.id === createMediaId) ?? mediaProfiles[0]

  return (
    <div className="print-library-shell">
      {errorMsg && <Alert tone="error" onDismiss={() => setErrorMsg('')}>{errorMsg}</Alert>}

      <div className="print-library-toolbar">
        <div className="print-library-filters" role="group" aria-label="单据分类筛选">
          {categories.map((cat) => (
            <Button
              key={cat}
              size="sm"
              variant={categoryFilter === cat ? 'soft' : 'text'}
              onClick={() => setCategoryFilter(cat)}
            >
              {cat === 'ALL' ? '全部单据' : categoryLabel(cat)}
            </Button>
          ))}
        </div>

        <div className="print-library-actions">
          <div className="print-library-search">
            <IconSearch size={15} aria-hidden="true" />
            <input
              value={keyword}
              placeholder="搜索模板名称或编码…"
              aria-label="搜索模板"
              onChange={(e) => setKeyword(e.target.value)}
            />
          </div>
          {typeof api.printing.preflightCandidate === 'function' && (
            <Button size="sm" variant="secondary" onClick={() => setImportOpen(true)}>
              <IconFileImport size={15} /> 导入产物
            </Button>
          )}
          <Button size="sm" onClick={openCreateDialog}>
            <IconPlus size={15} /> 新建模板
          </Button>
        </div>
      </div>

      <div className="print-library-scroll">
        <section className="print-library-section" aria-label="制作中草稿">
          <header className="print-library-section__head">
            <h2>我的草稿与待审版本</h2>
            <span>{filteredDrafts.length} 份</span>
          </header>

          {filteredDrafts.length === 0 ? (
            <EmptyState
              icon="print"
              title="暂无草稿记录"
              copy="点击右上角「新建模板」或下方标准模板「复制并设计」进入工作台"
            />
          ) : (
            <div className="print-library-grid">
              {filteredDrafts.map((item) => {
                const statusInfo = draftStatusMeta(item.status)
                const layoutBadge = item.documentDefinition.layoutMode === 'CANVAS' ? '自由画布' : '栅格文档'
                return (
                  <article key={item.id} className="print-library-card">
                    <div className="print-library-card__head">
                      <div className="print-library-card__title">
                        <strong>{item.templateName}</strong>
                        <small>{item.templateCode}</small>
                      </div>
                      <StatusBadge tone={statusInfo.tone}>{statusInfo.label}</StatusBadge>
                    </div>
                    <div className="print-library-card__meta">
                      <span>{item.documentDefinition.documentName}</span>
                      <span>{layoutBadge}</span>
                      <span>{item.mediaProfile.mediaName}</span>
                    </div>
                    <div className="print-library-card__foot">
                      <small>{item.layoutSchema} · R{item.revision}</small>
                      <Button size="sm" variant="secondary" onClick={() => onOpenDraft(item.id)}>
                        <IconEdit size={14} /> {item.status === 'DRAFT' || item.status === 'REJECTED' ? '继续设计' : '查看设计'}
                      </Button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>

        <section className="print-library-section" aria-label="已发布模板库">
          <header className="print-library-section__head">
            <h2>已发布标准与本院模板</h2>
            <span>{filteredPublished.length} 份</span>
          </header>

          {filteredPublished.length === 0 ? (
            <EmptyState icon="print" title="无匹配的已发布模板" copy="调整上方分类或关键词以查看更多模板" />
          ) : (
            <div className="print-library-grid">
              {filteredPublished.map((item) => (
                <article key={item.id} className="print-library-card">
                  <div className="print-library-card__head">
                    <div className="print-library-card__title">
                      <strong>{item.templateName}</strong>
                      <small>{item.templateCode}</small>
                    </div>
                    <StatusBadge tone={item.scope === 'PLATFORM' ? 'info' : 'success'}>
                      {item.scope === 'PLATFORM' ? '平台' : '本院'} · V{item.currentVersion}
                    </StatusBadge>
                  </div>
                  <div className="print-library-card__meta">
                    <span>{docNameByType.get(item.documentType) ?? item.documentType}</span>
                    <span>{item.layoutSchema}</span>
                  </div>
                  <div className="print-library-card__foot">
                    <small>不可变正式版本</small>
                    <IconActionGroup>
                      <IconActionButton
                        label={`预览已发布模板 ${item.templateName}`}
                        title="预览正式 PDF 效果"
                        icon={<IconEye size={16} />}
                        onClick={() => void loadPublishedPreview(item)}
                      />
                      <Button
                        size="sm"
                        variant="text"
                        aria-label={`复制 ${item.templateName} 为草稿`}
                        busy={cloneTemplate.isPending}
                        onClick={() => cloneTemplate.mutate(item.id)}
                      >
                        <IconCopy size={14} /> 复制并设计
                      </Button>
                    </IconActionGroup>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      {createOpen && (
        <Dialog
          onClose={() => setCreateOpen(false)}
          title="新建打印模板"
          description="选定单据数据契约与物理纸张规格后，直接进入设计工作台"
          footer={
            <div className="print-dialog-footer">
              <Button variant="secondary" onClick={() => setCreateOpen(false)}>取消</Button>
              <Button busy={createDraft.isPending} disabled={!createDefId || !createMediaId} onClick={() => createDraft.mutate()}>
                <IconPlus size={15} /> 进入设计工作台
              </Button>
            </div>
          }
        >
          <div className="print-import-dialog-body">
            <FormField size="sm" label="模板名称" required>
              <input value={createName} placeholder="如 本院门诊处方 A5 模板" onChange={(e) => setCreateName(e.target.value)} />
            </FormField>
            <FormField size="sm" label="单据类型" required>
              <Select
                size="sm"
                value={createDefId}
                clearable={false}
                options={definitions.map((d) => ({
                  value: d.id,
                  label: d.documentName,
                  secondaryText: `${d.documentType} · ${d.layoutMode === 'CANVAS' ? '自由画布' : '栅格文档'}`,
                }))}
                onChange={(val) => {
                  const next = definitions.find((d) => d.id === val)
                  if (!next) return
                  setCreateDefId(next.id)
                  setCreateName(`${next.documentName} 自定义模板`)
                  const nextMedia = preferredMedia(next, mediaProfiles)
                  if (nextMedia) setCreateMediaId(nextMedia.id)
                }}
              />
            </FormField>
            <FormField size="sm" label="纸张 / 标签介质" required>
              <Select
                size="sm"
                value={createMediaId}
                clearable={false}
                options={mediaProfiles.map((m) => ({
                  value: m.id,
                  label: m.mediaName,
                  secondaryText: `${m.widthMm}×${m.heightMm ?? '连续'}mm`,
                }))}
                onChange={setCreateMediaId}
              />
            </FormField>
          </div>
        </Dialog>
      )}

      {previewTarget && (
        <Dialog
          onClose={() => { setPreviewTarget(null); if (previewUrl) { URL.revokeObjectURL(previewUrl); setPreviewUrl('') } }}
          size="xwide"
          title={`正式版本预览 · ${previewTarget.templateName} (V${previewTarget.currentVersion})`}
          footer={
            <div className="print-dialog-footer">
              {previewTarget.documentType === 'OUTPATIENT_PRESCRIPTION' && (
                <>
                  <Button size="sm" variant={rxSample === 'WESTERN' ? 'primary' : 'secondary'}
                    onClick={() => { setRxSample('WESTERN'); void loadPublishedPreview(previewTarget, 'WESTERN') }}>
                    西成药处方预览
                  </Button>
                  <Button size="sm" variant={rxSample === 'HERBAL' ? 'primary' : 'secondary'}
                    onClick={() => { setRxSample('HERBAL'); void loadPublishedPreview(previewTarget, 'HERBAL') }}>
                    中药饮片处方预览（草药方）
                  </Button>
                </>
              )}
              <Button size="sm" variant="secondary" onClick={() => {
                const id = previewTarget.id
                setPreviewTarget(null)
                cloneTemplate.mutate(id)
              }}>
                <IconCopy size={15} /> 复制为草稿并修改
              </Button>
              <Button size="sm" onClick={() => setPreviewTarget(null)}>关闭</Button>
            </div>
          }
        >
          {previewUrl
            ? <iframe className="print-library-pdf" src={previewUrl} title="已发布打印模板 PDF 预览" />
            : <div className="print-library-pdf-loading">正在渲染正式 PDF 样张…</div>}
        </Dialog>
      )}

      {typeof api.printing.preflightCandidate === 'function' && activeDef && activeMedia && (
        <PrintArtifactImportDialog
          api={api}
          open={importOpen}
          onClose={() => setImportOpen(false)}
          definitions={definitions}
          mediaProfiles={mediaProfiles}
          activeDefinitionId={activeDef.id}
          activeMediaId={activeMedia.id}
          currentDraft={null}
          onApplied={async (draftId) => {
            await onRefresh()
            onOpenDraft(draftId)
          }}
        />
      )}
    </div>
  )
}
