import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { DiseaseConcept } from '../../shared/api/masterDataApi'
import type {
  InpatientAdmissionCondition,
  InpatientAdmissionDiagnosis,
  InpatientDiagnosisStage,
  InpatientDischargeDiagnosis,
  InpatientEpisode,
  InpatientTreatmentOutcome,
} from '../../shared/api/inpatientApi'
import { formatTime } from '../../shared/format'
import { diagnosisDomainLabel, inpatientDiagnosisVerificationPresentation } from '../../shared/presentation'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import {
  Alert,
  Button,
  ClinicalResourceSearch,
  DataTable,
  EmptyState,
  Icon,
  IconActionButton,
  Input,
  LoadingState,
  Panel,
  PanelHead,
  Select,
  StatusBadge,
  TableShell,
  Tabs,
  Tag,
  Tooltip,
  tableCellClass,
  type ClinicalResourceOption,
} from '../../shared/ui'
import { useDoctorEdit } from './useDoctorStationGuard'
import './inpatient-diagnoses.css'

type EditableDiagnosisRow = {
  id?: string
  code: string
  display: string
  conceptId?: string | null
  diagnosisDomain?: 'WESTERN_MEDICINE' | 'TCM_DISEASE' | 'TCM_SYNDROME' | null
  diagnosisType: 'PRIMARY' | 'SECONDARY'
  verificationStatus: 'CONFIRMED' | 'PROVISIONAL'
  clinicalNote?: string | null
  admissionCondition?: InpatientAdmissionCondition | null
  treatmentOutcome?: InpatientTreatmentOutcome | null
  recordedAt?: string | null
  recordedByName?: string | null
}

const ADMISSION_CONDITION_OPTIONS: Array<{ value: InpatientAdmissionCondition; label: string }> = [
  { value: '1', label: '1 有' },
  { value: '2', label: '2 临床未确定' },
  { value: '3', label: '3 情况不明' },
  { value: '4', label: '4 无' },
]

const TREATMENT_OUTCOME_OPTIONS: Array<{ value: InpatientTreatmentOutcome; label: string }> = [
  { value: 'CURED', label: '治愈' },
  { value: 'IMPROVED', label: '好转' },
  { value: 'UNHEALED', label: '未愈' },
  { value: 'DEAD', label: '死亡' },
  { value: 'OTHER', label: '其他' },
]

type DiagnosisSearchDomain = '' | 'WESTERN_MEDICINE' | 'TCM_DISEASE' | 'TCM_SYNDROME'

const DIAGNOSIS_SEARCH_DOMAIN_OPTIONS: Array<{ value: DiagnosisSearchDomain; label: string }> = [
  { value: '', label: '自动' },
  { value: 'WESTERN_MEDICINE', label: '西医诊断' },
  { value: 'TCM_DISEASE', label: '中医病名' },
  { value: 'TCM_SYNDROME', label: '中医证候' },
]

const STAGE_LABEL: Record<InpatientDiagnosisStage, string> = {
  ADMISSION: '入院诊断',
  REVISED: '修正 / 补充诊断',
  DISCHARGE: '出院诊断',
}

function admissionConditionLabel(value?: InpatientAdmissionCondition | null): string {
  return ADMISSION_CONDITION_OPTIONS.find((item) => item.value === value)?.label ?? '—'
}

function treatmentOutcomeLabel(value?: InpatientTreatmentOutcome | null): string {
  return TREATMENT_OUTCOME_OPTIONS.find((item) => item.value === value)?.label ?? '—'
}

function nextDiagnosisCommandCode(stage: InpatientDiagnosisStage) {
  return `${stage}-DIAGNOSIS-${crypto.randomUUID()}`
}

function toEditableRow(
  item: InpatientAdmissionDiagnosis | InpatientDischargeDiagnosis,
): EditableDiagnosisRow {
  return {
    id: item.id,
    code: item.code,
    display: item.display,
    conceptId: item.conceptId,
    diagnosisDomain: item.diagnosisDomain,
    diagnosisType: item.diagnosisType,
    verificationStatus: item.verificationStatus === 'PROVISIONAL' ? 'PROVISIONAL' : 'CONFIRMED',
    clinicalNote: item.clinicalNote,
    admissionCondition: item.admissionCondition,
    treatmentOutcome: item.treatmentOutcome,
    recordedAt: item.recordedAt,
    recordedByName: item.recordedByName,
  }
}

function buildAdmissionPayload(row: EditableDiagnosisRow) {
  const payload: {
    code: string
    display: string
    diagnosisType: 'PRIMARY' | 'SECONDARY'
    verificationStatus: 'CONFIRMED' | 'PROVISIONAL'
    conceptId?: string | null
    diagnosisDomain?: 'WESTERN_MEDICINE' | 'TCM_DISEASE' | 'TCM_SYNDROME' | null
    clinicalNote?: string | null
    admissionCondition?: InpatientAdmissionCondition | null
    treatmentOutcome?: InpatientTreatmentOutcome | null
  } = {
    code: row.code,
    display: row.display,
    diagnosisType: row.diagnosisType,
    verificationStatus: row.verificationStatus,
    conceptId: row.conceptId,
    diagnosisDomain: row.diagnosisDomain,
  }
  const note = row.clinicalNote?.trim()
  if (note) payload.clinicalNote = note
  if (row.admissionCondition) payload.admissionCondition = row.admissionCondition
  if (row.treatmentOutcome) payload.treatmentOutcome = row.treatmentOutcome
  return payload
}

function buildDischargePayload(row: EditableDiagnosisRow) {
  const payload: {
    code: string
    display: string
    diagnosisType: 'PRIMARY' | 'SECONDARY'
    conceptId?: string | null
    diagnosisDomain?: 'WESTERN_MEDICINE' | 'TCM_DISEASE' | 'TCM_SYNDROME' | null
    clinicalNote?: string | null
    admissionCondition?: InpatientAdmissionCondition | null
    treatmentOutcome?: InpatientTreatmentOutcome | null
  } = {
    code: row.code,
    display: row.display,
    diagnosisType: row.diagnosisType,
    conceptId: row.conceptId,
    diagnosisDomain: row.diagnosisDomain,
  }
  const note = row.clinicalNote?.trim()
  if (note) payload.clinicalNote = note
  if (row.admissionCondition) payload.admissionCondition = row.admissionCondition
  if (row.treatmentOutcome) payload.treatmentOutcome = row.treatmentOutcome
  return payload
}

export function InpatientAdmissionDiagnosisPanel({ api, episode, variant = 'editor', onManage }: {
  api: RhnApi
  episode: InpatientEpisode
  variant?: 'editor' | 'summary'
  onManage?: () => void
}) {
  const queryClient = useQueryClient()
  const readOnly = episode.status !== 'ADMITTED'
  const canEdit = !readOnly && variant === 'editor'
  const summary = variant === 'summary'

  const [stage, setStage] = useState<InpatientDiagnosisStage>('ADMISSION')
  const [dirtyStages, setDirtyStages] = useState<Record<InpatientDiagnosisStage, boolean>>({
    ADMISSION: false,
    REVISED: false,
    DISCHARGE: false,
  })
  const [draftsByStage, setDraftsByStage] = useState<Record<InpatientDiagnosisStage, EditableDiagnosisRow[]>>({
    ADMISSION: [],
    REVISED: [],
    DISCHARGE: [],
  })
  const [initializedStages, setInitializedStages] = useState<Record<InpatientDiagnosisStage, string>>({
    ADMISSION: '',
    REVISED: '',
    DISCHARGE: '',
  })
  const [selected, setSelected] = useState<ClinicalResourceOption<DiseaseConcept>>()
  const [searchDomain, setSearchDomain] = useState<DiagnosisSearchDomain>('')
  const [composerOpen, setComposerOpen] = useState(false)
  const [editingCode, setEditingCode] = useState<string | null>(null)
  const composerRowRef = useRef<HTMLTableRowElement>(null)
  const editingRowRef = useRef<HTMLTableRowElement>(null)
  const [toast, setToast] = useState<{ tone: 'success' | 'info'; message: string } | null>(null)
  const commandCodesRef = useRef<Record<InpatientDiagnosisStage, string>>({
    ADMISSION: nextDiagnosisCommandCode('ADMISSION'),
    REVISED: nextDiagnosisCommandCode('REVISED'),
    DISCHARGE: nextDiagnosisCommandCode('DISCHARGE'),
  })

  const hasRevisedApi = typeof api.inpatient?.revisedDiagnoses === 'function'
  const hasDischargeApi = typeof api.inpatient?.dischargeDiagnoses === 'function'

  const admissionQuery = useQuery({
    queryKey: ['inpatient-admission-diagnoses', episode.id],
    queryFn: () => api.inpatient.admissionDiagnoses(episode.id),
  })

  const revisedQuery = useQuery({
    queryKey: ['inpatient-revised-diagnoses', episode.id],
    queryFn: () => api.inpatient.revisedDiagnoses(episode.id),
    enabled: hasRevisedApi,
  })

  const dischargeQuery = useQuery({
    queryKey: ['inpatient-discharge-diagnoses', episode.id],
    queryFn: () => api.inpatient.dischargeDiagnoses(episode.id),
    enabled: hasDischargeApi,
  })

  const anyDirty = dirtyStages.ADMISSION || dirtyStages.REVISED || dirtyStages.DISCHARGE

  const save = useMutation({
    mutationFn: async (targetStage: InpatientDiagnosisStage) => {
      const rows = draftsByStage[targetStage]
      const commandCode = commandCodesRef.current[targetStage]
      if (targetStage === 'ADMISSION') {
        const res = await api.inpatient.saveAdmissionDiagnoses(episode.id, {
          expectedEpisodeRevision: episode.revision,
          diagnoses: rows.map(buildAdmissionPayload),
          commandCode,
        })
        return { stage: targetStage, diagnoses: res.diagnoses.map(toEditableRow) }
      }
      if (targetStage === 'REVISED') {
        const res = await api.inpatient.saveRevisedDiagnoses(episode.id, {
          expectedEpisodeRevision: episode.revision,
          diagnoses: rows.map(buildAdmissionPayload),
          commandCode,
        })
        return { stage: targetStage, diagnoses: res.diagnoses.map(toEditableRow) }
      }
      const res = await api.inpatient.saveDischargeDiagnoses(episode.id, {
        expectedEpisodeRevision: episode.revision,
        diagnoses: rows.map(buildDischargePayload),
        commandCode,
      })
      return { stage: targetStage, diagnoses: res.diagnoses.map(toEditableRow) }
    },
    onSuccess: async (result) => {
      setDirtyStages((prev) => ({ ...prev, [result.stage]: false }))
      setDraftsByStage((prev) => ({ ...prev, [result.stage]: result.diagnoses }))
      commandCodesRef.current[result.stage] = nextDiagnosisCommandCode(result.stage)
      setToast({ tone: 'success', message: `已保存${STAGE_LABEL[result.stage]}（共 ${result.diagnoses.length} 条）。` })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['inpatient-admission-diagnoses', episode.id] }),
        queryClient.invalidateQueries({ queryKey: ['inpatient-revised-diagnoses', episode.id] }),
        queryClient.invalidateQueries({ queryKey: ['inpatient-discharge-diagnoses', episode.id] }),
        queryClient.invalidateQueries({ queryKey: ['inpatient-discharge-readiness', episode.id] }),
        queryClient.invalidateQueries({ queryKey: ['inpatient-station-summaries'] }),
      ])
    },
  })

  useDoctorEdit('住院诊断', canEdit && anyDirty, save.isPending)

  // 自动收起浮动提示
  useEffect(() => {
    if (!toast) return
    const timer = globalThis.setTimeout(() => setToast(null), 4000)
    return () => globalThis.clearTimeout(timer)
  }, [toast])

  // 切换患者时清空本地缓存并重置幂等键，防止跨患者串单
  useEffect(() => {
    setStage('ADMISSION')
    setDirtyStages({ ADMISSION: false, REVISED: false, DISCHARGE: false })
    setDraftsByStage({ ADMISSION: [], REVISED: [], DISCHARGE: [] })
    setInitializedStages({ ADMISSION: '', REVISED: '', DISCHARGE: '' })
    setSelected(undefined)
    setComposerOpen(false)
    setEditingCode(null)
    setToast(null)
    commandCodesRef.current = {
      ADMISSION: nextDiagnosisCommandCode('ADMISSION'),
      REVISED: nextDiagnosisCommandCode('REVISED'),
      DISCHARGE: nextDiagnosisCommandCode('DISCHARGE'),
    }
    save.reset()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episode.id])

  // 同步各阶段加载结果
  useEffect(() => {
    if (admissionQuery.isError) {
      setDraftsByStage((prev) => ({ ...prev, ADMISSION: [] }))
      setInitializedStages((prev) => ({ ...prev, ADMISSION: '' }))
      return
    }
    if (!admissionQuery.data || initializedStages.ADMISSION === episode.id) return
    setDraftsByStage((prev) => ({ ...prev, ADMISSION: admissionQuery.data.diagnoses.map(toEditableRow) }))
    setInitializedStages((prev) => ({ ...prev, ADMISSION: episode.id }))
    commandCodesRef.current.ADMISSION = nextDiagnosisCommandCode('ADMISSION')
  }, [episode.id, initializedStages.ADMISSION, admissionQuery.data, admissionQuery.isError])

  useEffect(() => {
    if (!hasRevisedApi) return
    if (revisedQuery.isError) {
      setDraftsByStage((prev) => ({ ...prev, REVISED: [] }))
      setInitializedStages((prev) => ({ ...prev, REVISED: '' }))
      return
    }
    if (!revisedQuery.data || initializedStages.REVISED === episode.id) return
    setDraftsByStage((prev) => ({ ...prev, REVISED: revisedQuery.data.diagnoses.map(toEditableRow) }))
    setInitializedStages((prev) => ({ ...prev, REVISED: episode.id }))
    commandCodesRef.current.REVISED = nextDiagnosisCommandCode('REVISED')
  }, [episode.id, hasRevisedApi, initializedStages.REVISED, revisedQuery.data, revisedQuery.isError])

  useEffect(() => {
    if (!hasDischargeApi) return
    if (dischargeQuery.isError) {
      setDraftsByStage((prev) => ({ ...prev, DISCHARGE: [] }))
      setInitializedStages((prev) => ({ ...prev, DISCHARGE: '' }))
      return
    }
    if (!dischargeQuery.data || initializedStages.DISCHARGE === episode.id) return
    setDraftsByStage((prev) => ({ ...prev, DISCHARGE: dischargeQuery.data.diagnoses.map(toEditableRow) }))
    setInitializedStages((prev) => ({ ...prev, DISCHARGE: episode.id }))
    commandCodesRef.current.DISCHARGE = nextDiagnosisCommandCode('DISCHARGE')
  }, [episode.id, hasDischargeApi, initializedStages.DISCHARGE, dischargeQuery.data, dischargeQuery.isError])

  const activeQuery = stage === 'ADMISSION'
    ? admissionQuery
    : stage === 'REVISED'
      ? revisedQuery
      : dischargeQuery
  const diagnoses = draftsByStage[stage]
  const primary = diagnoses.find((value) => value.diagnosisType === 'PRIMARY')
  const stageApiAvailable = stage === 'ADMISSION'
    || (stage === 'REVISED' && hasRevisedApi)
    || (stage === 'DISCHARGE' && hasDischargeApi)
  const loadedForStage = stageApiAvailable
    && initializedStages[stage] === episode.id
    && !activeQuery.isPending
    && !activeQuery.isError

  const updateStageDiagnoses = useCallback((
    targetStage: InpatientDiagnosisStage,
    updater: (current: EditableDiagnosisRow[]) => EditableDiagnosisRow[],
  ) => {
    if (save.isPending) return
    setDirtyStages((prev) => ({ ...prev, [targetStage]: true }))
    setDraftsByStage((prev) => ({ ...prev, [targetStage]: updater(prev[targetStage]) }))
    commandCodesRef.current[targetStage] = nextDiagnosisCommandCode(targetStage)
  }, [save.isPending])

  const isListEmpty = diagnoses.length === 0
  const showComposer = canEdit && (composerOpen || isListEmpty)

  // 非空列表展开录入行后，点击录入行与下拉弹层外部区域自动收起
  useEffect(() => {
    if (!composerOpen || isListEmpty) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      const isInsideRow = composerRowRef.current?.contains(target)
      const isInsidePopover = Boolean(
        (target as Element)?.closest?.('.ui-remote-search__popover, .ui-select__popover'),
      )
      if (!isInsideRow && !isInsidePopover && !selected) {
        setComposerOpen(false)
      }
    }
    window.document.addEventListener('pointerdown', handlePointerDown)
    return () => window.document.removeEventListener('pointerdown', handlePointerDown)
  }, [composerOpen, isListEmpty, selected])

  // 编辑态行点击外部区域时自动切回阅读态（忽略挂在 body 下的下拉弹层）
  useEffect(() => {
    if (!editingCode) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      const isInsideRow = editingRowRef.current?.contains(target)
      const isInsidePopover = Boolean(
        (target as Element)?.closest?.('.ui-remote-search__popover, .ui-select__popover'),
      )
      if (!isInsideRow && !isInsidePopover) {
        setEditingCode(null)
      }
    }
    window.document.addEventListener('pointerdown', handlePointerDown)
    return () => window.document.removeEventListener('pointerdown', handlePointerDown)
  }, [editingCode])

  const openDiagnosisComposer = () => {
    setEditingCode(null)
    setComposerOpen(true)
    window.requestAnimationFrame(() => {
      window.document.getElementById('inpatient-diagnosis-composer-search')?.focus()
    })
  }

  // Ctrl+S / Cmd+S 保存当前阶段诊断
  useEffect(() => {
    if (!canEdit) return
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        if (loadedForStage && primary && diagnoses.length > 0 && !save.isPending) {
          save.mutate(stage)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canEdit, diagnoses.length, loadedForStage, primary, save, stage])

  const appendDisease = (option?: ClinicalResourceOption<DiseaseConcept>) => {
    const disease = option?.raw
    if (!disease) return
    if (diagnoses.some((value) => value.code.toLowerCase() === disease.code.toLowerCase())) {
      setToast({ tone: 'info', message: `诊断「${disease.display}」已在当前列表中，无需重复添加。` })
      setSelected(undefined)
      return
    }
    updateStageDiagnoses(stage, (current) => [
      ...current,
      {
        code: disease.code,
        display: disease.display,
        conceptId: disease.id,
        diagnosisDomain: disease.sdDiagnosisDomain,
        diagnosisType: current.some((value) => value.diagnosisType === 'PRIMARY') ? 'SECONDARY' : 'PRIMARY',
        verificationStatus: stage === 'DISCHARGE' ? 'CONFIRMED' : 'PROVISIONAL',
        admissionCondition: stage === 'DISCHARGE' ? '1' : undefined,
        treatmentOutcome: stage === 'DISCHARGE' ? 'IMPROVED' : undefined,
      },
    ])
    setComposerOpen(true)
    setSelected(undefined)
  }

  const moveRow = (index: number, delta: -1 | 1) => {
    const targetIndex = index + delta
    if (targetIndex < 0 || targetIndex >= diagnoses.length) return
    updateStageDiagnoses(stage, (current) => {
      const next = [...current]
      const [moved] = next.splice(index, 1)
      next.splice(targetIndex, 0, moved)
      return next
    })
  }

  const promoteToPrimary = (code: string) => {
    updateStageDiagnoses(stage, (current) => {
      const target = current.find((item) => item.code === code)
      if (!target) return current
      const rest = current
        .filter((item) => item.code !== code)
        .map((item) => (item.diagnosisType === 'PRIMARY' ? { ...item, diagnosisType: 'SECONDARY' as const } : item))
      return [{ ...target, diagnosisType: 'PRIMARY' as const }, ...rest]
    })
  }

  const inheritFromStage = (sourceStage: 'ADMISSION' | 'REVISED') => {
    const sourceRows = draftsByStage[sourceStage]
    if (sourceRows.length === 0) return
    updateStageDiagnoses(stage, () => sourceRows.map((row) => ({
      ...row,
      id: undefined,
      verificationStatus: stage === 'DISCHARGE' ? 'CONFIRMED' : row.verificationStatus,
      admissionCondition: row.admissionCondition ?? '1',
      treatmentOutcome: stage === 'DISCHARGE' ? (row.treatmentOutcome ?? 'IMPROVED') : row.treatmentOutcome,
    })))
    setToast({
      tone: 'info',
      message: `已从${STAGE_LABEL[sourceStage]}带入 ${sourceRows.length} 条诊断，核对后请点击保存。`,
    })
  }

  // 概览摘要模式：优先展示最新有效阶段（出院 → 修正 → 入院）
  const summaryStage: InpatientDiagnosisStage = useMemo(() => {
    if (draftsByStage.DISCHARGE.length > 0) return 'DISCHARGE'
    if (draftsByStage.REVISED.length > 0) return 'REVISED'
    return 'ADMISSION'
  }, [draftsByStage.DISCHARGE.length, draftsByStage.REVISED.length])

  if (summary) {
    const summaryList = draftsByStage[summaryStage]
    const summaryPrimary = summaryList.find((item) => item.diagnosisType === 'PRIMARY')
    return (
      <Panel embedded className="inpatient-station-panel inpatient-diagnosis-workspace is-summary" aria-label="住院诊断">
        <PanelHead
          title={STAGE_LABEL[summaryStage]}
          meta="主要诊断与确认状态"
          actions={
            <>
              <Tag tone={summaryPrimary ? 'success' : 'warning'}>
                {summaryPrimary ? '已记录主要诊断' : '待补主要诊断'}
              </Tag>
              {onManage && <Button size="sm" variant="secondary" onClick={onManage}>维护诊断</Button>}
            </>
          }
        />
        <div className="inpatient-station-panel__body">
          {admissionQuery.error && <Alert>{errorMessage(admissionQuery.error)}</Alert>}
          {admissionQuery.isPending ? (
            <LoadingState label="正在读取诊断…" />
          ) : summaryList.length === 0 ? (
            <EmptyState
              icon="stethoscope"
              tone="neutral"
              title="尚未记录入院诊断"
              copy={readOnly ? '本次住院未留下结构化诊断。' : '点击「维护诊断」录入结构化住院诊断。'}
            />
          ) : (
            <div className="inpatient-diagnosis-summary-list">
              {summaryList.map((diagnosis) => (
                <div key={diagnosis.code} className="inpatient-diagnosis-summary-item">
                  <div className="inpatient-diagnosis-summary-item__main">
                    <Tag tone={diagnosis.diagnosisType === 'PRIMARY' ? 'info' : 'neutral'}>
                      {diagnosis.diagnosisType === 'PRIMARY' ? '主要' : '次要'}
                    </Tag>
                    <span className="inpatient-diagnosis-name">
                      <strong>{diagnosis.display}</strong>
                      <span className="inpatient-diagnosis-name__code">{diagnosis.code}</span>
                    </span>
                    <span className="inpatient-diagnosis-domain">{diagnosisDomainLabel(diagnosis.diagnosisDomain)}</span>
                  </div>
                  <div className="inpatient-diagnosis-summary-item__meta">
                    {diagnosis.admissionCondition && (
                      <span className="inpatient-diagnosis-domain">
                        病情：{admissionConditionLabel(diagnosis.admissionCondition)}
                      </span>
                    )}
                    {summaryStage === 'DISCHARGE' && diagnosis.treatmentOutcome && (
                      <Tag tone="info">{treatmentOutcomeLabel(diagnosis.treatmentOutcome)}</Tag>
                    )}
                    <StatusBadge tone={inpatientDiagnosisVerificationPresentation(diagnosis.verificationStatus).tone}>
                      {inpatientDiagnosisVerificationPresentation(diagnosis.verificationStatus).label}
                    </StatusBadge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Panel>
    )
  }

  const isDischarge = stage === 'DISCHARGE'
  const showRevisedTab = hasRevisedApi
  const showDischargeTab = hasDischargeApi
  const inheritSource: 'REVISED' | 'ADMISSION' | null = stage === 'DISCHARGE'
    ? (draftsByStage.REVISED.length > 0 ? 'REVISED' : draftsByStage.ADMISSION.length > 0 ? 'ADMISSION' : null)
    : stage === 'REVISED' && draftsByStage.ADMISSION.length > 0
      ? 'ADMISSION'
      : null

  const headers = [
    { label: '#', width: '3rem', className: 'inpatient-diagnosis-col-index' },
    { label: '主/次', width: '5.25rem' },
    { label: '类别', width: '7rem' },
    { label: '诊断名称 / ICD 编码' },
    { label: '补充说明', width: '11rem' },
    { label: '确认状态', width: '7.5rem' },
    { label: '入院病情', width: '9rem' },
    ...(isDischarge ? [{ label: '治疗转归', width: '7rem' }] : []),
    { label: '记录人 / 时间', width: '10.5rem' },
    ...(canEdit ? [{ label: '操作', width: '8.5rem', className: `${tableCellClass('actions')} inpatient-diagnosis-col-actions-sticky` }] : []),
  ]

  return (
    <Panel embedded className="inpatient-station-panel inpatient-diagnosis-workspace" aria-label="住院诊断">
      {toast && (
        <div className={`inpatient-diagnosis-toast is-${toast.tone}`} role="status">
          <span>{toast.message}</span>
          <IconActionButton label="关闭提示" icon={<Icon name="close" />} onClick={() => setToast(null)} />
        </div>
      )}
      <div className="inpatient-diagnosis-toolbar">
        <div className="inpatient-diagnosis-toolbar__left">
          <Tabs<InpatientDiagnosisStage>
            variant="segmented"
            label="住院诊断阶段"
            value={stage}
            onChange={(next) => {
              setStage(next)
              setSelected(undefined)
              setComposerOpen(false)
              setEditingCode(null)
              save.reset()
            }}
            items={[
              {
                value: 'ADMISSION',
                label: '入院诊断',
                meta: `${draftsByStage.ADMISSION.length}${dirtyStages.ADMISSION ? '*' : ''}`,
              },
              ...(showRevisedTab ? [{
                value: 'REVISED' as const,
                label: '修正补充',
                meta: `${draftsByStage.REVISED.length}${dirtyStages.REVISED ? '*' : ''}`,
              }] : []),
              ...(showDischargeTab ? [{
                value: 'DISCHARGE' as const,
                label: '出院诊断',
                meta: `${draftsByStage.DISCHARGE.length}${dirtyStages.DISCHARGE ? '*' : ''}`,
              }] : []),
            ]}
          />
          <Tag tone={primary ? 'success' : 'warning'}>
            {primary ? '已记录主要诊断' : '待补主要诊断'}
          </Tag>
        </div>
        <div className="inpatient-diagnosis-toolbar__right">
          {canEdit && inheritSource && (
            <Button
              size="sm"
              variant="secondary"
              disabled={save.isPending}
              onClick={() => inheritFromStage(inheritSource)}
            >
              {inheritSource === 'REVISED' ? '从修正诊断带入' : '从入院诊断带入'}
            </Button>
          )}
          {canEdit && (
            <Button
              size="sm"
              busy={save.isPending}
              disabled={!loadedForStage || !primary || diagnoses.length === 0}
              onClick={() => save.mutate(stage)}
            >
              保存诊断
            </Button>
          )}
        </div>
      </div>

      <div className="inpatient-station-panel__body">
        {(activeQuery.error || save.error) && <Alert>{errorMessage(activeQuery.error || save.error)}</Alert>}
        {activeQuery.isPending ? (
          <LoadingState label={`正在读取${STAGE_LABEL[stage]}…`} />
        ) : activeQuery.isError ? (
          <EmptyState
            icon="stethoscope"
            tone="warning"
            title={`${STAGE_LABEL[stage]}加载失败`}
            copy="为防止误覆盖患者记录，已清空本地缓存并禁用保存；请重试加载。"
            action={<Button size="sm" variant="secondary" onClick={() => void activeQuery.refetch()}>重新加载</Button>}
          />
        ) : (
          <div className="inpatient-diagnosis-table-wrap">
            <div className="ui-table-launcher-anchor">
              <TableShell>
              <DataTable aria-label={STAGE_LABEL[stage]} className="inpatient-diagnosis-table">
                <colgroup>
                  {headers.map((header) => (
                    <col key={header.label} style={header.width ? { width: header.width } : undefined} />
                  ))}
                </colgroup>
                <thead>
                  <tr>
                    {headers.map((header) => (
                      <th key={header.label} className={header.className}>{header.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {diagnoses.map((diagnosis, index) => {
                    const isRowEditing = canEdit && editingCode === diagnosis.code
                    return (
                    <tr
                      key={diagnosis.code}
                      ref={isRowEditing ? editingRowRef : undefined}
                      tabIndex={canEdit ? 0 : undefined}
                      className={`inpatient-diagnosis-row ${canEdit ? 'is-editable' : ''} ${isRowEditing ? 'is-editing' : ''}`.trim()}
                      onClick={() => {
                        if (canEdit && editingCode !== diagnosis.code) {
                          setEditingCode(diagnosis.code)
                        }
                      }}
                      onFocus={() => {
                        if (canEdit && editingCode !== diagnosis.code) {
                          setEditingCode(diagnosis.code)
                        }
                      }}
                      onBlur={(event) => {
                        if (!isRowEditing) return
                        const nextFocus = event.relatedTarget as Node | null
                        if (!nextFocus) return
                        const stillInside = event.currentTarget.contains(nextFocus)
                          || Boolean((nextFocus as Element)?.closest?.('.ui-select__popover, .ui-remote-search__popover'))
                        if (!stillInside) {
                          setEditingCode(null)
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape' && isRowEditing) {
                          event.preventDefault()
                          setEditingCode(null)
                        }
                      }}
                    >
                      <td className="inpatient-diagnosis-col-index">{index + 1}</td>
                      <td onClick={canEdit && diagnosis.diagnosisType !== 'PRIMARY' ? (event) => event.stopPropagation() : undefined}>
                        {diagnosis.diagnosisType === 'PRIMARY' || !canEdit ? (
                          <Tag tone={diagnosis.diagnosisType === 'PRIMARY' ? 'info' : 'neutral'}>
                            {diagnosis.diagnosisType === 'PRIMARY' ? '主要' : '次要'}
                          </Tag>
                        ) : (
                          <Tooltip content="点击设为主要诊断">
                            <Button
                              size="sm"
                              variant="text"
                              className="inpatient-diagnosis-promote-trigger"
                              aria-label={`将${diagnosis.display}设为主要诊断`}
                              onClick={() => promoteToPrimary(diagnosis.code)}
                            >
                              <span className="inpatient-diagnosis-promote-trigger__default">次要</span>
                              <span className="inpatient-diagnosis-promote-trigger__hover">设为主</span>
                            </Button>
                          </Tooltip>
                        )}
                      </td>
                      <td>
                        <span className="inpatient-diagnosis-domain">{diagnosisDomainLabel(diagnosis.diagnosisDomain)}</span>
                      </td>
                      <td>
                        <span className="inpatient-diagnosis-name" title={`${diagnosis.display} (${diagnosis.code})`}>
                          <strong>{diagnosis.display}</strong>
                          <span className="inpatient-diagnosis-name__code">{diagnosis.code}</span>
                        </span>
                      </td>
                      <td className={isRowEditing ? tableCellClass('control') : undefined}>
                        {isRowEditing ? (
                          <Input
                            size="sm"
                            className="inpatient-diagnosis-note-input"
                            aria-label={`补充说明 ${diagnosis.display}`}
                            value={diagnosis.clinicalNote ?? ''}
                            placeholder="如：左侧、II级、待排"
                            onChange={(event) => {
                              const nextNote = event.target.value
                              updateStageDiagnoses(stage, (current) =>
                                current.map((item) => (item.code === diagnosis.code ? { ...item, clinicalNote: nextNote } : item)),
                              )
                            }}
                          />
                        ) : (
                          <span className={`inpatient-diagnosis-read-text ${diagnosis.clinicalNote ? '' : 'is-empty'}`.trim()}>
                            {diagnosis.clinicalNote || '—'}
                          </span>
                        )}
                      </td>
                      <td className={isRowEditing && !isDischarge ? tableCellClass('control') : undefined}>
                        {!isRowEditing || isDischarge ? (
                          <span className="inpatient-diagnosis-read-text">
                            {inpatientDiagnosisVerificationPresentation(diagnosis.verificationStatus).label}
                          </span>
                        ) : (
                          <Select
                            size="sm"
                            className="inpatient-diagnosis-select"
                            aria-label={`诊断确认状态 ${diagnosis.display}`}
                            value={diagnosis.verificationStatus}
                            clearable={false}
                            searchable={false}
                            options={[
                              { value: 'PROVISIONAL', label: '初步诊断' },
                              { value: 'CONFIRMED', label: '已确认' },
                            ]}
                            onChange={(verificationStatus) => {
                              updateStageDiagnoses(stage, (current) =>
                                current.map((item) => (item.code === diagnosis.code
                                  ? { ...item, verificationStatus: verificationStatus as EditableDiagnosisRow['verificationStatus'] }
                                  : item)),
                              )
                            }}
                          />
                        )}
                      </td>
                      <td className={isRowEditing ? tableCellClass('control') : undefined}>
                        {isRowEditing ? (
                          <Select
                            size="sm"
                            className="inpatient-diagnosis-select--condition"
                            aria-label={`入院病情 ${diagnosis.display}`}
                            value={diagnosis.admissionCondition ?? ''}
                            placeholder="选入院病情"
                            clearable
                            searchable={false}
                            options={ADMISSION_CONDITION_OPTIONS}
                            onChange={(value) => {
                              const next = (value || undefined) as InpatientAdmissionCondition | undefined
                              updateStageDiagnoses(stage, (current) =>
                                current.map((item) => (item.code === diagnosis.code ? { ...item, admissionCondition: next } : item)),
                              )
                            }}
                          />
                        ) : (
                          <span className={`inpatient-diagnosis-read-text ${diagnosis.admissionCondition ? '' : 'is-empty'}`.trim()}>
                            {admissionConditionLabel(diagnosis.admissionCondition)}
                          </span>
                        )}
                      </td>
                      {isDischarge && (
                        <td className={isRowEditing ? tableCellClass('control') : undefined}>
                          {isRowEditing ? (
                            <Select
                              size="sm"
                              className="inpatient-diagnosis-select"
                              aria-label={`治疗转归 ${diagnosis.display}`}
                              value={diagnosis.treatmentOutcome ?? ''}
                              placeholder="选转归"
                              clearable
                              searchable={false}
                              options={TREATMENT_OUTCOME_OPTIONS}
                              onChange={(value) => {
                                const next = (value || undefined) as InpatientTreatmentOutcome | undefined
                                updateStageDiagnoses(stage, (current) =>
                                  current.map((item) => (item.code === diagnosis.code ? { ...item, treatmentOutcome: next } : item)),
                                )
                              }}
                            />
                          ) : (
                            <span className={`inpatient-diagnosis-read-text ${diagnosis.treatmentOutcome ? '' : 'is-empty'}`.trim()}>
                              {treatmentOutcomeLabel(diagnosis.treatmentOutcome)}
                            </span>
                          )}
                        </td>
                      )}
                      <td>
                        <span className="inpatient-diagnosis-recorder">
                          {diagnosis.recordedByName || diagnosis.recordedAt
                            ? [diagnosis.recordedByName, diagnosis.recordedAt ? formatTime(diagnosis.recordedAt) : '']
                                .filter(Boolean)
                                .join(' · ')
                            : '待保存'}
                        </span>
                      </td>
                      {canEdit && (
                        <td
                          className={`${tableCellClass('actions')} inpatient-diagnosis-col-actions-sticky`}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <span className="inpatient-diagnosis-actions">
                            <IconActionButton
                              label={`上移 ${diagnosis.display}`}
                              icon={<Icon name="chevron-up" />}
                              disabled={index === 0}
                              onClick={() => moveRow(index, -1)}
                            />
                            <IconActionButton
                              label={`下移 ${diagnosis.display}`}
                              icon={<Icon name="chevron-down" />}
                              disabled={index === diagnoses.length - 1}
                              onClick={() => moveRow(index, 1)}
                            />
                            <IconActionButton
                              label={`移除 ${diagnosis.display}`}
                              icon={<Icon name="close" />}
                              onClick={() => {
                                if (editingCode === diagnosis.code) setEditingCode(null)
                                updateStageDiagnoses(stage, (current) =>
                                  current.filter((item) => item.code !== diagnosis.code))
                              }}
                            />
                          </span>
                        </td>
                      )}
                    </tr>
                    )
                  })}
                  {showComposer && (
                    <tr
                      ref={composerRowRef}
                      className="inpatient-diagnosis-composer-row"
                      onKeyDown={(event) => {
                        if (event.key === 'Escape' && !selected && !isListEmpty) {
                          event.preventDefault()
                          setComposerOpen(false)
                        }
                      }}
                    >
                      <td className="inpatient-diagnosis-col-index">+</td>
                      <td>
                        <span className="inpatient-diagnosis-composer-hint">
                          {isListEmpty ? '主要' : '新增'}
                        </span>
                      </td>
                      <td className={tableCellClass('control')}>
                        <Select
                          size="sm"
                          aria-label="检索诊断类别"
                          value={searchDomain}
                          clearable={false}
                          searchable={false}
                          options={DIAGNOSIS_SEARCH_DOMAIN_OPTIONS}
                          onChange={(next) => {
                            setSearchDomain(next as DiagnosisSearchDomain)
                            setSelected(undefined)
                          }}
                        />
                      </td>
                      <td className={tableCellClass('control')}>
                        <div className="inpatient-diagnosis-composer-search">
                          <ClinicalResourceSearch<DiseaseConcept>
                            id="inpatient-diagnosis-composer-search"
                            size="sm"
                            api={api}
                            resource="diagnosis"
                            diagnosisDomain={searchDomain || undefined}
                            value={selected}
                            onChange={(option) => {
                              if (option) {
                                appendDisease(option)
                                window.requestAnimationFrame(() => {
                                  window.document.getElementById('inpatient-diagnosis-composer-search')?.focus()
                                })
                              } else {
                                setSelected(undefined)
                              }
                            }}
                            aria-label={`搜索${STAGE_LABEL[stage]}`}
                            placeholder={searchDomain
                              ? `输入${diagnosisDomainLabel(searchDomain)}名称、编码或拼音码`
                              : '输入疾病名称、ICD 编码或拼音码，选中即加入列表'}
                          />
                        </div>
                      </td>
                      <td colSpan={headers.length - 5}>
                        <span className="inpatient-diagnosis-composer-hint">
                          {isListEmpty
                            ? `首条诊断自动设为主诊断 · Ctrl+S 保存${STAGE_LABEL[stage]}`
                            : `已录 ${diagnoses.length} 条 · 支持连续检索录入 · Esc 退出`}
                        </span>
                      </td>
                      <td className={`${tableCellClass('actions')} inpatient-diagnosis-col-actions-sticky`}>
                        {!isListEmpty && (
                          <IconActionButton
                            label="退出诊断录入"
                            icon={<Icon name="close" />}
                            onClick={() => {
                              setSelected(undefined)
                              setComposerOpen(false)
                            }}
                          />
                        )}
                      </td>
                    </tr>
                  )}
                  {!canEdit && diagnoses.length === 0 && (
                    <tr>
                      <td colSpan={headers.length}>
                        <EmptyState
                          icon="stethoscope"
                          tone="neutral"
                          title={`尚未记录${STAGE_LABEL[stage]}`}
                          copy="当前患者非在院状态，诊断记录为只读。"
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </DataTable>
              </TableShell>
              {canEdit && !showComposer && (
                <div className="ui-table-launcher is-launcher" onClick={openDiagnosisComposer}>
                  <Button
                    size="sm"
                    variant="text"
                    className="ui-table-launcher__btn"
                    onClick={(event) => {
                      event.stopPropagation()
                      openDiagnosisComposer()
                    }}
                  >
                    <Icon name="add" />
                    新增诊断
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Panel>
  )
}
