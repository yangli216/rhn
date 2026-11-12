import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { InpatientEpisode, InpatientShiftHandoff } from '../../shared/api/inpatientApi'
import { formatTime } from '../../shared/format'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import {
  Alert, Button, DictionarySelect, EmptyState, FormField, LoadingState, MetricStrip, Panel, PanelHead, StatusBadge, TagInput,
} from '../../shared/ui'
import { PaneBody } from '../../shared/ui/templates/PageTemplates'
import { NURSING_RISK_FLAG_DICTIONARY, NursingRiskFlags } from './InpatientNursingWorkspace'
import { currentWardShiftWindow } from './InpatientWardBoard'
import './inpatient-nursing.css'

type PatientDraft = { situation: string; pendingActions: string[]; riskFlags: string[] }
const emptyPatientDraft: PatientDraft = { situation: '', pendingActions: [], riskFlags: [] }

export function InpatientShiftHandoffWorkspace({ api, episodes }: {
  api: RhnApi
  episodes: InpatientEpisode[]
}) {
  return <WardShiftHandoffWorkspace key={`${episodes[0]?.organizationId}:${episodes[0]?.departmentId}`} api={api} episodes={episodes} />
}

function WardShiftHandoffWorkspace({ api, episodes }: { api: RhnApi; episodes: InpatientEpisode[] }) {
  const queryClient = useQueryClient()
  const shift = useMemo(() => currentWardShiftWindow(), [episodes[0]?.departmentId])
  const episodeKey = episodes.map((episode) => episode.id).join('|')
  const [open, setOpen] = useState(false)
  const [wardSummary, setWardSummary] = useState('')
  const [generalItems, setGeneralItems] = useState<string[]>([])
  const [patientDrafts, setPatientDrafts] = useState<Record<string, PatientDraft>>({})
  // 在院患者集合变化时保留仍在院患者的草稿；只依赖患者标识集合，不随每次重渲染的数组引用重置。
  useEffect(() => setPatientDrafts((current) => Object.fromEntries(episodeKey.split('|').filter(Boolean)
    .map((episodeId) => [episodeId, current[episodeId] ?? emptyPatientDraft]))), [episodeKey])
  const handoffs = useQuery({
    queryKey: ['inpatient-shift-handoffs', episodes[0]?.departmentId ?? 'empty', shift.from, shift.to],
    queryFn: async () => {
      const values = await api.inpatient.shiftHandoffs(shift.from, shift.to)
      if (!Array.isArray(values)) throw new Error('交接记录返回不完整')
      return values
    },
    enabled: episodes.length > 0,
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['inpatient-shift-handoffs'] })
  const create = useMutation({
    mutationFn: () => api.inpatient.createShiftHandoff({
      from: shift.from,
      to: shift.to,
      wardSummary: wardSummary.trim(),
      generalItems,
      patients: episodes.map((episode) => ({
        episodeId: episode.id,
        situation: patientDrafts[episode.id]?.situation?.trim() || '',
        pendingActions: patientDrafts[episode.id]?.pendingActions ?? [],
        riskFlags: patientDrafts[episode.id]?.riskFlags ?? [],
      })),
      commandCode: `IP-HANDOFF-CREATE-${crypto.randomUUID()}`,
    }),
    onSuccess: async () => { setOpen(false); setWardSummary(''); setGeneralItems([]); setPatientDrafts({}); await refresh() },
  })
  const submit = useMutation({
    mutationFn: (value: InpatientShiftHandoff) => api.inpatient.submitShiftHandoff(
      value.id, `IP-HANDOVER-${crypto.randomUUID()}`),
    onSuccess: refresh,
  })
  const accept = useMutation({
    mutationFn: (value: InpatientShiftHandoff) => api.inpatient.acceptShiftHandoff(
      value.id, `IP-TAKEOVER-${crypto.randomUUID()}`),
    onSuccess: refresh,
  })
  const values = [...(handoffs.isSuccess ? handoffs.data : [])].sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  const latest = values[0]
  const riskCount = latest?.patients.filter((patient) => patient.riskFlags.length > 0).length ?? 0
  // 待办事项 = 病区公共待办 + 各患者待办之和。
  const pendingCount = latest
    ? latest.generalItems.length + latest.patients.reduce((count, patient) => count + patient.pendingActions.length, 0) : 0
  const busy = create.isPending || submit.isPending || accept.isPending
  const error = handoffs.error || create.error || submit.error || accept.error
  const updatePatient = (episodeId: string, change: Partial<PatientDraft>) => setPatientDrafts((current) => ({
    ...current,
    [episodeId]: { ...(current[episodeId] ?? emptyPatientDraft), ...change },
  }))
  const complete = episodes.length > 0 && Boolean(wardSummary.trim())
    && episodes.every((episode) => Boolean(patientDrafts[episode.id]?.situation?.trim()))
  const save = (event: FormEvent) => {
    event.preventDefault()
    if (complete) create.mutate()
  }

  return <Panel className="inpatient-shift-workspace" aria-label="病区交接班">
    <PanelHead title="病区交接班" meta={`${formatTime(shift.from)} 至 ${formatTime(shift.to)}`}
      actions={<Button size="sm" disabled={episodes.length === 0} onClick={() => setOpen((value) => !value)}>
        {open ? '收起交班' : latest?.status === 'DRAFT' ? '新建补充交班' : '新建本班交班'}
      </Button>} />
    <PaneBody label="病区交接班内容">
    <MetricStrip className="inpatient-shift-metrics" label="本班交接摘要" items={[
      { label: '在院患者', value: episodes.length },
      { label: '已标记风险患者', value: latest ? riskCount : '—' },
      { label: '已记录待办事项', value: latest ? pendingCount : '—' },
      { label: '当前状态', value: handoffs.isError ? '查询失败' : handoffs.isFetching ? '查询中' : latest ? handoffText(latest.status) : episodes.length ? '未创建' : '尚未查询' },
    ]} />
    {error && <Alert>{errorMessage(error)}</Alert>}
    {open && <form className="inpatient-shift-form" onSubmit={save}>
      <div className="inpatient-shift-form__summary">
        <FormField label="病区摘要" required><textarea aria-label="病区摘要" required value={wardSummary} rows={2} maxLength={2000}
          onChange={(event) => setWardSummary(event.target.value)} /></FormField>
        <FormField label="病区公共待办"><TagInput aria-label="病区公共待办" value={generalItems} maxItems={100} maxLength={500}
          placeholder="输入待办后回车添加，如：抢救车清点" onChange={setGeneralItems} /></FormField>
      </div>
      <div className="inpatient-shift-form__patients">
        <PanelHead level="section" title="患者交接事项" meta={`${episodes.length} 位患者`} />
        {episodes.map((episode) => <section key={episode.id} className="inpatient-shift-patient">
          <div className="inpatient-shift-patient__identity"><strong>{bedLabel(episode.bedNo)} · {episode.residentName}</strong>
            <small>{episode.episodeNo}</small></div>
          <FormField label="患者情况" required><input aria-label="患者情况" required value={patientDrafts[episode.id]?.situation ?? ''}
            onChange={(event) => updatePatient(episode.id, { situation: event.target.value })} /></FormField>
          <FormField label="待办事项"><TagInput aria-label={`待办事项 ${episode.residentName}`} maxItems={50} maxLength={500}
            value={patientDrafts[episode.id]?.pendingActions ?? []} placeholder="回车添加，如：复测体温"
            onChange={(next) => updatePatient(episode.id, { pendingActions: next })} /></FormField>
          <FormField label="风险标记"><DictionarySelect api={api.dictionaries} dictionaryCode={NURSING_RISK_FLAG_DICTIONARY} multiple
            aria-label={`风险标记 ${episode.residentName}`} placeholder="未标记" value={patientDrafts[episode.id]?.riskFlags ?? []}
            onChange={(next) => updatePatient(episode.id, { riskFlags: next })} /></FormField>
        </section>)}
      </div>
      <footer><Button type="submit" size="sm" busy={busy} disabled={!complete}>保存交班草稿</Button></footer>
    </form>}
    {handoffs.isError ? <Alert tone="warning">交接记录查询失败，不能判断是否已创建
      <Button size="sm" variant="secondary" onClick={() => void handoffs.refetch()}>重试交接记录</Button>
    </Alert> : episodes.length === 0 ? <EmptyState icon="clinical" title="当前病区暂无在院患者" copy="有在院患者后可记录患者交接事项。" />
      : handoffs.isPending ? <LoadingState label="正在读取本班交接记录…" /> : values.length === 0
      ? <EmptyState icon="clinical" title="本班尚未创建交班" copy="创建后集中记录病区摘要、患者风险与下一班待办。" />
      : <div className="inpatient-shift-list">{values.map((value) => <article key={value.id}>
        <header><div><strong>{formatTime(value.from)}–{formatTime(value.to)}</strong><small>{value.creatorName} 创建 · {value.patients.length} 位患者</small></div>
          <StatusBadge tone={handoffTone(value.status)}>{handoffText(value.status)}</StatusBadge></header>
        <p>{value.wardSummary}</p>
        {value.generalItems.length > 0 && <small>病区待办：{value.generalItems.join('、')}</small>}
        <div className="inpatient-shift-list__patients">{value.patients.map((patient) => <div key={patient.id}>
          <strong>{bedLabel(patient.bedNo)} · {patient.residentName}</strong><span>{patient.situation}</span>
          {patient.pendingActions.length > 0 && <small>待办：{patient.pendingActions.join('、')}</small>}
          <NursingRiskFlags flags={patient.riskFlags} texts={patient.riskFlagsText} />
        </div>)}</div>
        {value.status !== 'ACCEPTED' && <footer>{value.status === 'DRAFT' && <Button size="sm" busy={busy}
          onClick={() => submit.mutate(value)}>交班签署</Button>}
          {value.status === 'SUBMITTED' && <Button size="sm" busy={busy}
            onClick={() => accept.mutate(value)}>接班确认</Button>}</footer>}
      </article>)}</div>}
    </PaneBody>
  </Panel>
}

function bedLabel(value?: string) {
  if (!value) return '未分床'
  return value.endsWith('床') ? value : `${value}床`
}

function handoffText(value: InpatientShiftHandoff['status']) {
  return value === 'DRAFT' ? '草稿' : value === 'SUBMITTED' ? '待接班' : value === 'ACCEPTED' ? '已接班' : value
}

function handoffTone(value: InpatientShiftHandoff['status']): 'neutral' | 'warning' | 'success' {
  return value === 'DRAFT' ? 'neutral' : value === 'SUBMITTED' ? 'warning' : value === 'ACCEPTED' ? 'success' : 'neutral'
}
