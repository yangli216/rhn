import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { IEditorData } from '@yangl/canvas-editor'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import type { ClinicalDocument } from '../../shared/api/clinicalDocumentsApi'
import {
  clinicalDocumentReviewPresentation,
  clinicalDocumentStatusPresentation,
} from '../../shared/presentation'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { Alert, Button, Dialog, EmptyState, FormField, LoadingState, PanelHead, StatusBadge } from '../../shared/ui'
import { WorkspaceColumns, WorkspacePane } from '../../shared/ui/templates/PageTemplates'
import { useDoctorEdit } from './useDoctorStationGuard'
import { CanvasMedicalRecordEditor, type CanvasEditorSnapshot } from './CanvasMedicalRecordEditor'
import { InpatientMedicalRecordCatalog, groupDocumentTypes, mostRecentFirst } from './InpatientMedicalRecordCatalog'
import { InpatientMedicalRecordVersions } from './InpatientMedicalRecordVersions'
import { createInpatientDocumentTemplate } from './InpatientMedicalRecordTemplates'
import './inpatient-medical-records.css'

const CONTENT_SCHEMA = 'RHN.CANVAS_EDITOR_DOCUMENT.V1'
const DEATH_REQUIRED_DOCUMENTS: ReadonlySet<string> = new Set([
  'INPATIENT_DEATH_RECORD',
  'INPATIENT_DEATH_DISCUSSION',
])
const DEATH_POST_DISCHARGE_EDITABLE_TYPES: ReadonlySet<string> = new Set([
  'INPATIENT_DEATH_RECORD',
  'INPATIENT_DEATH_DISCUSSION',
  'INPATIENT_ADMISSION_DEATH_24H',
])
let documentInstanceSequence = 0

interface CanvasDocumentContent {
  editorVersion: string
  templateId: string
  templateVersion: string
  editorData: IEditorData
  plainText: string
  structuredValues: Record<string, unknown>
}

function contentOf(document?: ClinicalDocument): CanvasDocumentContent | undefined {
  if (!document || document.contentSchema !== CONTENT_SCHEMA) return undefined
  const content = document.content as Partial<CanvasDocumentContent>
  if (!content.editorData || !Array.isArray(content.editorData.main)) return undefined
  return content as CanvasDocumentContent
}

function newInstanceKey() {
  documentInstanceSequence += 1
  return `INST-${Date.now().toString(36)}-${documentInstanceSequence.toString(36)}`
}

export function InpatientMedicalRecordWorkspace({ api, episode, organizationName }: {
  api: RhnApi
  episode: InpatientEpisode
  organizationName: string
}) {
  const queryClient = useQueryClient()
  const [selectedType, setSelectedType] = useState<string>()
  const [instanceId, setInstanceId] = useState<string>()
  const [newInstanceDraft, setNewInstanceDraft] = useState(false)
  const [snapshot, setSnapshot] = useState<CanvasEditorSnapshot>()
  const [dirty, setDirty] = useState(false)
  const [editorReset, setEditorReset] = useState(0)
  const [amendmentOpen, setAmendmentOpen] = useState(false)
  const [amendmentReason, setAmendmentReason] = useState('')
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [catalogCollapsed, setCatalogCollapsed] = useState(false)
  const [signBlocked, setSignBlocked] = useState(false)
  const types = useQuery({
    queryKey: ['clinical-document-types', 'INPATIENT'],
    queryFn: () => api.clinicalDocuments.types('INPATIENT'),
    staleTime: Infinity,
  })
  const documents = useQuery({
    queryKey: ['inpatient-documents', episode.encounterId],
    queryFn: () => api.clinicalDocuments.byEncounter(episode.encounterId),
  })
  const groups = useMemo(() => groupDocumentTypes(types.data ?? []), [types.data])
  const orderedTypes = useMemo(() => groups.flatMap((group) => group.types), [groups])
  const knownDocuments = useMemo(() => (documents.data ?? [])
    .filter((item) => orderedTypes.some((value) => value.code === item.documentType)), [documents.data, orderedTypes])
  // 未选择时默认打开第一份已创建的文书，没有任何文书则打开目录第一项（空白模板，打开即可书写）。
  const type = orderedTypes.find((item) => item.code === selectedType)
    ?? orderedTypes.find((item) => knownDocuments.some((value) => value.documentType === item.code))
    ?? orderedTypes.find((item) => item.selectable !== false)
    ?? orderedTypes[0]
  const documentsForType = useMemo(() => knownDocuments
    .filter((item) => item.documentType === type?.code).sort(mostRecentFirst), [knownDocuments, type?.code])
  const document = type?.multiInstance
    ? newInstanceDraft ? undefined : documentsForType.find((item) => item.id === instanceId) ?? documentsForType[0]
    : documentsForType[0]
  const savedContent = contentOf(document)
  const template = useMemo(() => type && createInpatientDocumentTemplate(type, episode, organizationName),
    [type, episode, organizationName])
  const editorKey = `${episode.id}-${type?.code}-${document?.id ?? 'new'}-${document?.currentVersion ?? 0}-${editorReset}`
  const episodeReadOnly = episode.status !== 'ADMITTED'
  const deathDischarged = episode.status === 'DISCHARGED' && episode.dischargeDispositionCode === 'DEATH'
  const canWriteAfterDischarge = deathDischarged && Boolean(type && DEATH_POST_DISCHARGE_EDITABLE_TYPES.has(type.code))
  const documentLockedByEpisode = episodeReadOnly && !canWriteAfterDischarge
  const editableDocument = !document || document.status === 'DRAFT' || document.status === 'AMENDMENT_IN_PROGRESS'
  const editorReadOnly = documentLockedByEpisode || !editableDocument
  const compatible = !document || Boolean(savedContent)
  const requiredDocumentCodes = deathDischarged ? DEATH_REQUIRED_DOCUMENTS : undefined

  const resetEditor = () => {
    setSnapshot(undefined)
    setDirty(false)
    setAmendmentOpen(false)
    setAmendmentReason('')
    setSignBlocked(false)
    setEditorReset((value) => value + 1)
  }
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['inpatient-documents', episode.encounterId] })
  }
  const save = useMutation({
    mutationFn: async () => {
      if (!snapshot || !type) throw new Error('病历编辑器尚未准备完成')
      const content: CanvasDocumentContent = {
        editorVersion: snapshot.editorVersion,
        templateId: type.templateId,
        templateVersion: type.templateVersion,
        editorData: snapshot.editorData,
        plainText: snapshot.plainText,
        structuredValues: snapshot.structuredValues,
      }
      if (document) {
        return api.clinicalDocuments.updateDraft(document.id, {
          expectedCurrentVersion: document.currentVersion,
          contentSchema: CONTENT_SCHEMA,
          content: content as unknown as Record<string, unknown>,
          changeReason: `保存${type.name}`,
        })
      }
      return api.clinicalDocuments.create({
        residentId: episode.residentId,
        encounterId: episode.encounterId,
        organizationId: episode.organizationId,
        departmentId: episode.departmentId,
        documentType: type.code,
        instanceKey: type.multiInstance ? newInstanceKey() : undefined,
        title: `${episode.residentName} ${type.name}`,
        contentSchema: CONTENT_SCHEMA,
        content: content as unknown as Record<string, unknown>,
        changeReason: `创建${type.name}`,
      })
    },
    onSuccess: async (result) => {
      if (type?.multiInstance) {
        setInstanceId(result.id)
        setNewInstanceDraft(false)
      }
      resetEditor()
      await refresh()
    },
  })
  const sign = useMutation({
    mutationFn: () => api.clinicalDocuments.sign(document!.id, document!.currentVersion, 'AUTHOR'),
    onSuccess: async () => { resetEditor(); await refresh() },
  })
  const countersign = useMutation({
    mutationFn: () => api.clinicalDocuments.countersign(document!.id, document!.currentVersion),
    onSuccess: async () => { resetEditor(); await refresh() },
  })
  const amend = useMutation({
    mutationFn: () => api.clinicalDocuments.amend(document!.id, {
      expectedCurrentVersion: document!.currentVersion,
      contentSchema: CONTENT_SCHEMA,
      content: savedContent as unknown as Record<string, unknown>,
      changeReason: amendmentReason.trim(),
    }),
    onSuccess: async () => { resetEditor(); await refresh() },
  })

  const busy = save.isPending || sign.isPending || countersign.isPending || amend.isPending
  useDoctorEdit('住院病历', dirty, busy)

  if (documents.isPending || types.isPending) return <LoadingState label="正在加载住院病历…" />
  if (documents.error || types.error) return <Alert placement="inline" tone="error">
    {errorMessage(documents.error ?? types.error)}
    <Button size="sm" variant="secondary" onClick={() => { void types.refetch(); void documents.refetch() }}>重试</Button>
  </Alert>
  if (!type || !template) return <EmptyState icon="clinical" title="尚未配置住院文书类型"
    copy="文书类型目录为空，无法书写住院病历。" />

  const status = document ? clinicalDocumentStatusPresentation(document) : undefined
  const review = document ? clinicalDocumentReviewPresentation(document) : undefined
  const operationError = save.error || sign.error || countersign.error || amend.error
  const missingFields = snapshot?.validationErrors.map((item) => item.label ?? item.fieldId).join('、') ?? ''
  const requestSign = () => {
    if (snapshot && snapshot.validationErrors.length > 0) { setSignBlocked(true); return }
    sign.mutate()
  }
  const switchTo = (code: string, nextInstanceId: string | undefined, draft: boolean) => {
    setSelectedType(code)
    setInstanceId(nextInstanceId)
    setNewInstanceDraft(draft)
    setVersionsOpen(false)
    resetEditor()
  }
  const submitAmendment = () => { if (amendmentReason.trim()) amend.mutate() }
  const hasNotices = episodeReadOnly || dirty || (!editorReadOnly && missingFields) || (signBlocked && missingFields) || operationError

  return <WorkspaceColumns flush columns="var(--record-catalog-width) minmax(0, 1fr)"
    label="住院病历" className={`inpatient-record-workspace ${catalogCollapsed ? 'is-catalog-collapsed' : ''}`.trim()}>
    <InpatientMedicalRecordCatalog groups={groups} documents={knownDocuments}
      selectedTypeCode={type.code} selectedDocumentId={document?.id} creating={newInstanceDraft}
      locked={dirty || busy} readOnly={episodeReadOnly} collapsed={catalogCollapsed}
      requiredDocumentCodes={requiredDocumentCodes}
      onToggleCollapsed={() => setCatalogCollapsed((value) => !value)}
      onSelectType={(code) => switchTo(code, undefined, false)}
      onSelectInstance={(code, id) => switchTo(code, id, false)}
      onCreate={(code) => switchTo(code, undefined, true)} />
    <WorkspacePane embedded label="文书详情" scroll="content" className="inpatient-record-workspace__detail"
      header={<PanelHead title={type.name}
        meta={<>
          {status ? <StatusBadge tone={status.tone}>{status.label}</StatusBadge> : <StatusBadge tone="neutral">未创建</StatusBadge>}
          {review && <StatusBadge tone={review.tone}>{review.label}</StatusBadge>}
          {type.minSignLevel && type.minSignLevel !== 'NONE' && <StatusBadge tone="info">
            {type.minSignLevel === 'CHIEF' ? '需副主任及以上签署' : '需主治及以上签署'}
          </StatusBadge>}
        </>}
        actions={<>
          {document && document.history.length > 0 && <Button size="sm" variant="secondary"
            onClick={() => setVersionsOpen(true)}>版本记录（{document.history.length}）</Button>}
          {!documentLockedByEpisode && document?.status === 'SIGNED' && compatible && <Button size="sm" variant="secondary"
            onClick={() => setAmendmentOpen(true)}>发起修订</Button>}
          {dirty && <Button size="sm" variant="text" onClick={resetEditor}>放弃修改</Button>}
          {document?.status === 'SIGNED' && document.review?.state === 'PENDING' && <Button size="sm"
            busy={countersign.isPending} onClick={() => countersign.mutate()}>上级审签</Button>}
          {!documentLockedByEpisode && editableDocument && compatible && <Button size="sm" variant="secondary" busy={save.isPending}
            disabled={!snapshot || (!dirty && Boolean(document))} onClick={() => save.mutate()}>保存病历</Button>}
          {!documentLockedByEpisode && document && editableDocument && compatible && <Button size="sm" busy={sign.isPending}
            disabled={dirty || !snapshot} onClick={requestSign}>签署</Button>}
        </>} />}>
      {hasNotices && <div className="inpatient-record-workspace__notices">
        {episodeReadOnly && <Alert tone="info" placement="inline">
          {deathDischarged
            ? '该患者已办理死亡出院，普通病历已只读；仍可补写、签署或修订死亡记录与死亡病例讨论记录，已签署病历仍可由上级医师审签。'
            : '该住院患者已出院，病历不能再新增或修改；已签署的病历仍可由上级医师审签。'}
        </Alert>}
        {dirty && <Alert tone="warning" placement="inline">当前病历有未保存修改；请先保存或放弃，再切换其他病历。</Alert>}
        {/* 必填项未完成只做行内提示，不在打开时弹出错误 toast；点击“签署”才提示拦截。 */}
        {!editorReadOnly && missingFields && <Alert tone="info" placement="inline">
          草稿可以继续保存；签署前请完成：{missingFields}。
        </Alert>}
        {signBlocked && missingFields && <Alert onDismiss={() => setSignBlocked(false)}>无法签署，请先完成：{missingFields}。</Alert>}
        {operationError && <Alert>{errorMessage(operationError)}</Alert>}
      </div>}
      {document && !savedContent ? <EmptyState icon="clinical" title="病历格式暂不兼容"
        copy="该病历不是当前 Canvas Editor 文档，已保持只读，避免覆盖历史内容。" /> :
        <CanvasMedicalRecordEditor key={editorKey} template={template} initialData={savedContent?.editorData}
          readOnly={editorReadOnly || busy} onSnapshot={(value) => {
            setSnapshot(value)
            if (value.changed) setDirty(true)
          }} />}
    </WorkspacePane>
    {versionsOpen && document && <InpatientMedicalRecordVersions api={api} document={document}
      onClose={() => setVersionsOpen(false)} />}
    {amendmentOpen && document && <Dialog title="发起修订" description="签署后的病历需说明原因，才会创建修订版本。"
      onClose={() => { setAmendmentOpen(false); setAmendmentReason('') }}
      footer={<>
        <Button variant="text" onClick={() => { setAmendmentOpen(false); setAmendmentReason('') }}>取消</Button>
        <Button busy={amend.isPending} disabled={!amendmentReason.trim()} onClick={submitAmendment}>创建修订版本</Button>
      </>}>
      <form onSubmit={(event) => { event.preventDefault(); submitAmendment() }}>
        <FormField label="修订原因" required><input aria-label="修订原因" value={amendmentReason} maxLength={500} autoFocus
          onChange={(event) => setAmendmentReason(event.target.value)} placeholder="说明签署后需要修订的原因" required /></FormField>
      </form>
    </Dialog>}
  </WorkspaceColumns>
}
