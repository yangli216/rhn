import { useEffect, useMemo, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  IconCopy,
  IconEdit,
  IconEye,
  IconFileImport,
  IconPlus,
  IconSettings,
  IconTrash,
} from '@tabler/icons-react'
import {
  errorMessage,
  type PrintDocumentDefinition,
  type PrintMediaProfile,
  type PrintTemplateDraft,
  type PublishedPrintTemplate,
  type RhnApi,
} from '../../../shared/api'
import { formatTime } from '../../../shared/format'
import {
  Alert,
  Button,
  Dialog,
  EmptyState,
  IconActionButton,
  PageHeader,
  Popconfirm,
  SearchField,
  SegmentedControl,
  StatusBadge,
} from '../../../shared/ui'
import { CreateTemplateDialog } from './CreateTemplateDialog'
import { PaperThumbPreview } from './PaperThumbPreview'
import { StudioImportDialog } from './StudioImportDialog'
import {
  categoryLabel,
  documentCategoryOf,
  draftStatusMeta,
  fallbackSampleForDocument,
  preferredMediaForDefinition,
  type DocumentCategory,
} from './studioModel'

interface StudioHubViewProps {
  api: RhnApi
  definitions: PrintDocumentDefinition[]
  mediaProfiles: PrintMediaProfile[]
  drafts: PrintTemplateDraft[]
  templates: PublishedPrintTemplate[]
  onOpenDraft: (draftId: string) => void
  onOpenConfiguration: () => void
  onRefresh: () => Promise<void>
}

export function StudioHubView({
  api,
  definitions,
  mediaProfiles,
  drafts,
  templates,
  onOpenDraft,
  onOpenConfiguration,
  onRefresh,
}: StudioHubViewProps) {
  const [category, setCategory] = useState<DocumentCategory | 'ALL'>('ALL')
  const [scopeFilter, setScopeFilter] = useState<'ALL' | 'DRAFT' | 'PUBLISHED'>('ALL')
  const [keyword, setKeyword] = useState('')
  const [error, setError] = useState('')

  const [createOpen, setCreateOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)

  const [previewTarget, setPreviewTarget] = useState<PublishedPrintTemplate | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [rxVariant, setRxVariant] = useState<'WESTERN' | 'HERBAL'>('WESTERN')

  const defaultDef = definitions[0]
  const defaultMedia = defaultDef ? preferredMediaForDefinition(defaultDef, mediaProfiles) : mediaProfiles[0]

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  const openCreateModal = () => {
    setError('')
    setCreateOpen(true)
  }

  const cloneTemplate = useMutation({
    mutationFn: (templateId: string) => api.printing.clonePublishedTemplate(templateId),
    onSuccess: async (cloned) => {
      setError('')
      await onRefresh()
      onOpenDraft(cloned.id)
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const deleteDraft = useMutation({
    mutationFn: (draftId: string) => api.printing.deleteTemplateDraft(draftId),
    onSuccess: async () => {
      setError('')
      await onRefresh()
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const loadQuietPreview = async (tpl: PublishedPrintTemplate, variant: 'WESTERN' | 'HERBAL') => {
    setPreviewTarget(tpl)
    setRxVariant(variant)
    try {
      const sample = fallbackSampleForDocument(tpl.documentType, variant)
      const blob = await api.printing.previewPublishedTemplate(tpl.id, sample)
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev)
        return URL.createObjectURL(blob)
      })
      setError('')
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const normalizedKw = keyword.trim().toLowerCase()
  const filteredDrafts = useMemo(() => drafts.filter((d) => {
    if (scopeFilter === 'PUBLISHED') return false
    if (category !== 'ALL' && documentCategoryOf(d.documentDefinition.documentType) !== category) return false
    if (!normalizedKw) return true
    return d.templateName.toLowerCase().includes(normalizedKw)
      || d.templateCode.toLowerCase().includes(normalizedKw)
      || d.documentDefinition.documentName.toLowerCase().includes(normalizedKw)
  }), [category, drafts, normalizedKw, scopeFilter])

  const filteredTemplates = useMemo(() => templates.filter((t) => {
    if (scopeFilter === 'DRAFT') return false
    if (category !== 'ALL' && documentCategoryOf(t.documentType) !== category) return false
    if (!normalizedKw) return true
    return t.templateName.toLowerCase().includes(normalizedKw)
      || t.templateCode.toLowerCase().includes(normalizedKw)
      || t.documentType.toLowerCase().includes(normalizedKw)
  }), [category, normalizedKw, scopeFilter, templates])

  const defMap = useMemo(() => new Map(definitions.map((d) => [d.documentType, d])), [definitions])

  return (
    <section className="ui-page-template" aria-label="打印设计">
      <PageHeader
        compact
        title="打印设计"
        description="面向门诊、检验检查、输液标签与热敏凭条的毫米级排版工作台，支持 AI 辅助生成与真 PDF 对照校对"
        actions={
          <div className="pstudio-card__actions">
            <Button size="sm" variant="secondary" onClick={onOpenConfiguration}>
              <IconSettings size={15} /> 打印配置
            </Button>
            {typeof api.printing.preflightCandidate === 'function' && (
              <IconActionButton
                label="导入模板产物"
                icon={<IconFileImport size={18} />}
                onClick={() => setImportOpen(true)}
              />
            )}
            <Button size="sm" onClick={openCreateModal}>
              <IconPlus size={15} /> 新建模板
            </Button>
          </div>
        }
      />

      <div className="ui-page-template__toolbar ui-query-filters">
        <SegmentedControl
          label="业务单据分类"
          value={category}
          onChange={setCategory}
          items={[
            { value: 'ALL', label: categoryLabel('ALL') },
            { value: 'OUTPATIENT', label: categoryLabel('OUTPATIENT') },
            { value: 'LAB_EXAM', label: categoryLabel('LAB_EXAM') },
            { value: 'PHARMACY', label: categoryLabel('PHARMACY') },
            { value: 'LABEL_TICKET', label: categoryLabel('LABEL_TICKET') },
          ]}
        />
        <SearchField
          size="sm"
          label="搜索模板名称或编码"
          placeholder="搜索模板名称 / 编码 / 单据类型"
          value={keyword}
          onChange={setKeyword}
          onClear={() => setKeyword('')}
        />
        <div className="ui-query-filters__actions">
          <SegmentedControl
            label="模板状态筛选"
            value={scopeFilter}
            onChange={setScopeFilter}
            items={[
              { value: 'ALL', label: '全部', meta: String(drafts.length + templates.length) },
              { value: 'DRAFT', label: '设计草稿', meta: String(drafts.length) },
              { value: 'PUBLISHED', label: '已发布', meta: String(templates.length) },
            ]}
          />
        </div>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      <div className="pstudio-hub">
        {scopeFilter !== 'PUBLISHED' && (
          <section className="pstudio-section" aria-label="我的设计草稿">
            <div className="pstudio-section-head">
              <h2 className="pstudio-section-title">我的设计草稿</h2>
              <span className="pstudio-filter-meta">{`共 ${filteredDrafts.length} 份`}</span>
            </div>

            {filteredDrafts.length === 0 ? (
              <EmptyState
                title="暂无进行中的模板草稿"
                copy="点击右上角「新建模板」（支持标准起手式、AI 文字生成与参考图复刻），或在下方已发布模板点击「复制定制」即可进入三栏设计工作台。"
                action={<Button size="sm" onClick={openCreateModal}><IconPlus size={14} /> 新建模板</Button>}
              />
            ) : (
              <div className="pstudio-card-grid">
                {filteredDrafts.map((d) => {
                  const status = draftStatusMeta(d.status)
                  return (
                    <article key={d.id} className="pstudio-card">
                      <div className="pstudio-card__stage">
                        <PaperThumbPreview
                          widthMm={d.mediaProfile.widthMm}
                          heightMm={d.mediaProfile.heightMm}
                          layoutMode={d.documentDefinition.layoutMode}
                          documentType={d.documentDefinition.documentType}
                        />
                      </div>
                      <div className="pstudio-card__body">
                        <div className="pstudio-card__title-row">
                          <h3 className="pstudio-card__title">{d.templateName}</h3>
                          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                        </div>
                        <div className="pstudio-card__meta">
                          <span>{d.documentDefinition.documentName}</span>
                          <span>{`${d.mediaProfile.widthMm}×${d.mediaProfile.heightMm ?? '连续'}mm`}</span>
                        </div>
                        <span className="pstudio-card__code">{d.templateCode}</span>
                      </div>
                      <div className="pstudio-card__footer">
                        <span className="pstudio-filter-meta">{formatTime(d.updatedAt) || '刚刚'}</span>
                        <div className="pstudio-card__actions">
                          {(d.status === 'DRAFT' || d.status === 'REJECTED')
                            && typeof api.printing.deleteTemplateDraft === 'function' && (
                            <Popconfirm
                              title={`确认删除草稿“${d.templateName}”？`}
                              description="删除后不可恢复，已发布的正式模板版本不受影响。"
                              okText="确认删除"
                              okVariant="danger"
                              onConfirm={() => deleteDraft.mutateAsync(d.id)}
                            >
                              <Button
                                size="sm"
                                variant="text"
                                className="pstudio-card__delete-btn"
                                aria-label={`删除草稿 ${d.templateName}`}
                                title="删除草稿"
                                disabled={deleteDraft.isPending}
                              >
                                <IconTrash size={18} stroke={1.75} />
                              </Button>
                            </Popconfirm>
                          )}
                          <IconActionButton
                            label="继续设计"
                            title="继续设计"
                            icon={<IconEdit size={18} />}
                            onClick={() => onOpenDraft(d.id)}
                          />
                        </div>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        )}

        {scopeFilter !== 'DRAFT' && (
          <section className="pstudio-section" aria-label="正式模板库">
            <div className="pstudio-section-head">
              <h2 className="pstudio-section-title">正式模板库（生产生效）</h2>
              <span className="pstudio-filter-meta">{`共 ${filteredTemplates.length} 份`}</span>
            </div>

            {filteredTemplates.length === 0 ? (
              <EmptyState title="未找到匹配的正式模板" copy="请调整分类或清空关键词后重试。" />
            ) : (
              <div className="pstudio-card-grid">
                {filteredTemplates.map((t) => {
                  const def = defMap.get(t.documentType)
                  const inferredMode = t.layoutSchema.includes('CANVAS') ? 'CANVAS' : (def?.layoutMode ?? 'FLOW')
                  const matchedMedia = def ? preferredMediaForDefinition(def, mediaProfiles) : mediaProfiles[0]
                  return (
                    <article key={t.id} className="pstudio-card">
                      <div className="pstudio-card__stage">
                        <PaperThumbPreview
                          widthMm={matchedMedia?.widthMm ?? (inferredMode === 'CANVAS' ? 80 : 210)}
                          heightMm={matchedMedia?.heightMm ?? (inferredMode === 'CANVAS' ? 55 : 148)}
                          layoutMode={inferredMode}
                          documentType={t.documentType}
                        />
                      </div>
                      <div className="pstudio-card__body">
                        <div className="pstudio-card__title-row">
                          <h3 className="pstudio-card__title">{t.templateName}</h3>
                          <StatusBadge tone={t.scope === 'PLATFORM' ? 'info' : 'success'}>
                            {t.scope === 'PLATFORM' ? '平台标准' : '本院定制'}
                          </StatusBadge>
                        </div>
                        <div className="pstudio-card__meta">
                          <span>{def?.documentName ?? t.documentType}</span>
                          <span>{`V${t.currentVersion}`}</span>
                        </div>
                        <span className="pstudio-card__code">{t.templateCode}</span>
                      </div>
                      <div className="pstudio-card__footer">
                        <span className="pstudio-filter-meta">
                          {matchedMedia ? `${matchedMedia.widthMm}×${matchedMedia.heightMm ?? '连续'}mm` : ''}
                        </span>
                        <div className="pstudio-card__actions">
                          <IconActionButton
                            label={`预览 ${t.templateName} 真 PDF`}
                            title="预览 PDF 样张"
                            className="pstudio-card__preview-btn"
                            icon={<IconEye size={18} />}
                            onClick={() => { void loadQuietPreview(t, 'WESTERN') }}
                          />
                          <IconActionButton
                            label={`复制定制 ${t.templateName}`}
                            title="复制定制为草稿"
                            icon={<IconCopy size={18} />}
                            busy={cloneTemplate.isPending}
                            onClick={() => cloneTemplate.mutate(t.id)}
                          />
                        </div>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        )}
      </div>

      {createOpen && defaultDef && (
        <CreateTemplateDialog
          api={api}
          onClose={() => setCreateOpen(false)}
          definitions={definitions}
          mediaProfiles={mediaProfiles}
          initialDefinitionId={defaultDef.id}
          onCreated={async (draftId) => {
            await onRefresh()
            onOpenDraft(draftId)
          }}
        />
      )}

      {previewTarget && (
        <Dialog
          onClose={() => {
            setPreviewTarget(null)
            if (previewUrl) {
              URL.revokeObjectURL(previewUrl)
              setPreviewUrl('')
            }
          }}
          size="xwide"
          title={`正式版本预览 · ${previewTarget.templateName} (V${previewTarget.currentVersion})`}
          footer={
            <div className="pstudio-dialog-footer">
              {previewTarget.documentType === 'OUTPATIENT_PRESCRIPTION' && (
                <>
                  <Button
                    size="sm"
                    variant={rxVariant === 'WESTERN' ? 'primary' : 'secondary'}
                    onClick={() => { void loadQuietPreview(previewTarget, 'WESTERN') }}
                  >
                    西成药处方样张
                  </Button>
                  <Button
                    size="sm"
                    variant={rxVariant === 'HERBAL' ? 'primary' : 'secondary'}
                    onClick={() => { void loadQuietPreview(previewTarget, 'HERBAL') }}
                  >
                    中药饮片处方样张
                  </Button>
                </>
              )}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const id = previewTarget.id
                  setPreviewTarget(null)
                  cloneTemplate.mutate(id)
                }}
              >
                <IconCopy size={14} /> 复制为草稿定制
              </Button>
              <Button size="sm" onClick={() => setPreviewTarget(null)}>关闭</Button>
            </div>
          }
        >
          {previewUrl
            ? <iframe className="pstudio-pdf-dialog-frame" src={previewUrl} title="正式模板 PDF 样张预览" />
            : <p className="pstudio-filter-meta">正在渲染正式 PDF 样张…</p>}
        </Dialog>
      )}

      {importOpen && defaultDef && defaultMedia && (
        <StudioImportDialog
          api={api}
          onClose={() => setImportOpen(false)}
          definitions={definitions}
          mediaProfiles={mediaProfiles}
          activeDefinitionId={defaultDef.id}
          activeMediaId={defaultMedia.id}
          onApplied={async (draftId) => {
            await onRefresh()
            onOpenDraft(draftId)
          }}
        />
      )}
    </section>
  )
}
