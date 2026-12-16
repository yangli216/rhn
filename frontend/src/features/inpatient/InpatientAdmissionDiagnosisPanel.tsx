import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { DiseaseConcept } from '../../shared/api/masterDataApi'
import type { InpatientAdmissionDiagnosis, InpatientEpisode } from '../../shared/api/inpatientApi'
import { diagnosisDomainLabel, inpatientDiagnosisVerificationPresentation } from '../../shared/presentation'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { Alert, Button, ClinicalResourceSearch, EmptyState, LoadingState, Panel, PanelHead, Select, StatusBadge,
  type ClinicalResourceOption } from '../../shared/ui'
import { useDoctorEdit } from './useDoctorStationGuard'
import './inpatient-diagnoses.css'

function nextDiagnosisCommandCode() {
  return `ADMISSION-DIAGNOSIS-${crypto.randomUUID()}`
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
  const [dirty, setDirty] = useState(false)
  const [diagnoses, setDiagnoses] = useState<InpatientAdmissionDiagnosis[]>([])
  const [selected, setSelected] = useState<ClinicalResourceOption<DiseaseConcept>>()
  const [duplicateNotice, setDuplicateNotice] = useState('')
  const [initializedEpisode, setInitializedEpisode] = useState('')
  const commandCodeRef = useRef<string>(nextDiagnosisCommandCode())

  const query = useQuery({
    queryKey: ['inpatient-admission-diagnoses', episode.id],
    queryFn: () => api.inpatient.admissionDiagnoses(episode.id),
  })

  const save = useMutation({
    mutationFn: () => api.inpatient.saveAdmissionDiagnoses(episode.id, {
      expectedEpisodeRevision: episode.revision,
      diagnoses: diagnoses.map(({ code, display, diagnosisType, verificationStatus, conceptId, diagnosisDomain }) => ({
        code, display, diagnosisType, verificationStatus, conceptId, diagnosisDomain,
      })),
      commandCode: commandCodeRef.current,
    }),
    onSuccess: async (value) => {
      setDirty(false)
      setDiagnoses(value.diagnoses)
      commandCodeRef.current = nextDiagnosisCommandCode()
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['inpatient-admission-diagnoses', episode.id] }),
        queryClient.invalidateQueries({ queryKey: ['inpatient-discharge-readiness', episode.id] }),
      ])
    },
  })

  useDoctorEdit('入院诊断', canEdit && dirty, save.isPending)

  // 切换患者时立即清空前一位患者的本地诊断缓存并重置幂等键，防止跨患者串单或误覆盖。
  useEffect(() => {
    setDirty(false)
    setDiagnoses([])
    setSelected(undefined)
    setInitializedEpisode('')
    commandCodeRef.current = nextDiagnosisCommandCode()
    save.reset()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episode.id])

  // 接口加载失败时强制清空本地旧诊断，杜绝失败态下误点保存覆盖当前患者诊断。
  useEffect(() => {
    if (query.isError) {
      setDiagnoses([])
      setInitializedEpisode('')
    }
  }, [query.isError])

  useEffect(() => {
    if (!query.data || query.isError || initializedEpisode === episode.id) return
    setDiagnoses(query.data.diagnoses)
    setInitializedEpisode(episode.id)
    commandCodeRef.current = nextDiagnosisCommandCode()
  }, [episode.id, initializedEpisode, query.data, query.isError])

  const updateDiagnoses = (updater: (current: InpatientAdmissionDiagnosis[]) => InpatientAdmissionDiagnosis[]) => {
    if (save.isPending) return
    setDirty(true)
    setDiagnoses(updater)
    commandCodeRef.current = nextDiagnosisCommandCode()
  }

  const primary = diagnoses.find((value) => value.diagnosisType === 'PRIMARY')
  const loadedForEpisode = initializedEpisode === episode.id && !query.isPending && !query.isError
  const appendDisease = (option?: ClinicalResourceOption<DiseaseConcept>) => {
    const disease = option?.raw
    if (!disease) return
    if (diagnoses.some((value) => value.code.toLowerCase() === disease.code.toLowerCase())) {
      setDuplicateNotice(`诊断「${disease.display}」已在列表中，无需重复添加。`)
      setSelected(undefined)
      return
    }
    setDuplicateNotice('')
    updateDiagnoses((current) => [...current, {
      diagnosisStage: 'ADMISSION', code: disease.code, display: disease.display,
      conceptId: disease.id, diagnosisDomain: disease.sdDiagnosisDomain,
      diagnosisType: current.some((value) => value.diagnosisType === 'PRIMARY') ? 'SECONDARY' : 'PRIMARY',
      verificationStatus: 'PROVISIONAL',
    }])
    setSelected(undefined)
  }
  const summary = variant === 'summary'
  return <Panel embedded={!summary} className={`inpatient-station-panel inpatient-admission-diagnoses ${summary ? 'is-summary' : ''}`}
    aria-label="入院诊断">
    <PanelHead title="入院诊断" meta={summary ? '主要诊断与确认状态' : undefined}
      actions={<>
        <StatusBadge tone={primary ? 'success' : 'warning'}>{primary ? '已记录主要诊断' : '待补主要诊断'}</StatusBadge>
        {summary && onManage && <Button size="sm" variant="secondary" onClick={onManage}>维护诊断</Button>}
        {canEdit && <Button size="sm" busy={save.isPending}
          disabled={!loadedForEpisode || !primary || diagnoses.length === 0}
          onClick={() => save.mutate()}>保存诊断</Button>}
      </>} />
    <div className="inpatient-station-panel__body">
    {(query.error || save.error) && <Alert>{errorMessage(query.error || save.error)}</Alert>}
    {duplicateNotice && <Alert tone="info" placement="inline">{duplicateNotice}</Alert>}
    {query.isPending ? <LoadingState label="正在读取入院诊断…" /> : query.isError ? (
      <EmptyState icon="stethoscope" tone="warning" title="入院诊断加载失败"
        copy="为防止误覆盖患者记录，已清空本地缓存并禁用保存；请重试加载。"
        action={<Button size="sm" variant="secondary" onClick={() => void query.refetch()}>重新加载</Button>} />
    ) : <>
      {canEdit && <div className="inpatient-admission-diagnoses__add">
        <ClinicalResourceSearch<DiseaseConcept> api={api} resource="diagnosis" value={selected}
          onChange={(option) => {
            if (option) appendDisease(option)
            else setSelected(undefined)
          }} aria-label="搜索入院诊断" placeholder="输入疾病名称、ICD 编码或拼音码，选中即加入列表" />
      </div>}
      {diagnoses.length === 0 ? <EmptyState icon="stethoscope" tone="neutral" title="尚未记录入院诊断"
        copy={readOnly ? '本次住院未留下结构化入院诊断。' : '先检索疾病，首条诊断会自动设为主要诊断。'} />
        : <div className="inpatient-admission-diagnoses__list">{diagnoses.map((diagnosis) => <article key={diagnosis.code}>
          <span><StatusBadge tone={diagnosis.diagnosisType === 'PRIMARY' ? 'info' : 'neutral'}>
            {diagnosis.diagnosisType === 'PRIMARY' ? '主要' : '次要'}</StatusBadge>
            <strong>{diagnosis.display}</strong><small>{diagnosis.code} · {diagnosisDomainLabel(diagnosis.diagnosisDomain)}</small></span>
          <div>{!canEdit ? <StatusBadge tone={inpatientDiagnosisVerificationPresentation(diagnosis.verificationStatus).tone}>
            {inpatientDiagnosisVerificationPresentation(diagnosis.verificationStatus).label}</StatusBadge> : <>
            <Select aria-label={`诊断确认状态 ${diagnosis.display}`} value={diagnosis.verificationStatus}
              clearable={false} searchable={false} options={[
                { value: 'PROVISIONAL', label: '初步诊断' },
                { value: 'CONFIRMED', label: '已确认' },
              ]} onChange={(verificationStatus) => updateDiagnoses((current) => current.map((value) => value.code === diagnosis.code
                ? { ...value, verificationStatus: verificationStatus as InpatientAdmissionDiagnosis['verificationStatus'] }
                : value))} />
            {diagnosis.diagnosisType !== 'PRIMARY' && <Button size="sm" variant="text" onClick={() =>
              updateDiagnoses((current) => current.map((value) => ({ ...value,
                diagnosisType: value.code === diagnosis.code ? 'PRIMARY'
                  : value.diagnosisType === 'PRIMARY' ? 'SECONDARY' : value.diagnosisType })))}>设为主要</Button>}
            <Button size="sm" variant="text" onClick={() => updateDiagnoses((current) =>
              current.filter((value) => value.code !== diagnosis.code))}>移除</Button></>}</div>
        </article>)}</div>}
    </>}
    </div>
  </Panel>
}
