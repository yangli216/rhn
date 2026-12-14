import { useEffect, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { InpatientEpisode, InpatientShiftHandoff } from '../../shared/api/inpatientApi'
import { useRetryableCommand } from '../../shared/hooks/useRetryableCommand'
import { formatTime } from '../../shared/format'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import {
  Alert, Button, DictionarySelect, EmptyState, FormField, LoadingState, MetricStrip, Panel, PanelHead, StatusBadge, TagInput,
} from '../../shared/ui'
import { PaneBody } from '../../shared/ui/templates/PageTemplates'
import { NURSING_RISK_FLAG_DICTIONARY, NursingRiskFlags } from './InpatientNursingWorkspace'
import { currentWardShiftWindow, useWardShiftWindow } from './InpatientWardBoard'
import './inpatient-nursing.css'

type PatientDraft = { situation: string; pendingActions: string[]; riskFlags: string[] }
const emptyPatientDraft: PatientDraft = { situation: '', pendingActions: [], riskFlags: [] }

type HandoffProps = {
  api: RhnApi
  episodes: InpatientEpisode[]
  wardId?: string
  organizationId?: string
  departmentId?: string
  onTask?: (episodeId: string, area: 'EXECUTION' | 'MEDICATION') => void
}

export function InpatientShiftHandoffWorkspace({ api, episodes, wardId, onTask, organizationId = episodes[0]?.organizationId,
  departmentId = episodes[0]?.departmentId }: HandoffProps) {
  return <WardShiftHandoffWorkspace key={`${organizationId}:${departmentId}:${wardId ?? 'all'}`} api={api}
    episodes={episodes} wardId={wardId} onTask={onTask} organizationId={organizationId} departmentId={departmentId} />
}

function WardShiftHandoffWorkspace({ api, episodes, wardId, onTask, organizationId, departmentId }: HandoffProps) {
  const queryClient = useQueryClient()
  const command = useRetryableCommand()
  const shift = useWardShiftWindow()
  const [draftShift, setDraftShift] = useState<typeof shift>()
  const draftWindow = draftShift ?? shift
  const crossed = draftWindow.from !== shift.from
  const previous = currentWardShiftWindow(new Date(Date.parse(shift.from) - 1))
  const episodeKey = episodes.map((episode) => episode.id).join('|')
  const [open, setOpen] = useState(false)
  const [wardSummary, setWardSummary] = useState('')
  const [generalItems, setGeneralItems] = useState<string[]>([])
  const [patientDrafts, setPatientDrafts] = useState<Record<string, PatientDraft>>({})
  // 在院患者集合变化时保留仍在院患者的草稿；只依赖患者标识集合，不随每次重渲染的数组引用重置。
  useEffect(() => setPatientDrafts((current) => Object.fromEntries(episodeKey.split('|').filter(Boolean)
    .map((episodeId) => [episodeId, current[episodeId] ?? emptyPatientDraft]))), [episodeKey])
  const handoffs = useQuery({
    queryKey: ['inpatient-shift-handoffs', organizationId, departmentId, previous.from, shift.to],
    queryFn: async () => {
      const values = await api.inpatient.shiftHandoffs(previous.from, shift.to)
      if (!Array.isArray(values)) throw new Error('交接记录返回不完整')
      return values
    },
    enabled: Boolean(organizationId && departmentId),
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['inpatient-shift-handoffs'] })
  const resetDraft = () => {
    setDraftShift(undefined)
    setWardSummary('')
    setGeneralItems([])
    setPatientDrafts({})
  }
  const create = useMutation({
    mutationFn: () => command('IP-HANDOFF-CREATE', {
      from: draftWindow.from,
      to: draftWindow.to,
      wardSummary: wardSummary.trim(),
      generalItems,
      patients: episodes.map((episode) => ({
        episodeId: episode.id,
        situation: patientDrafts[episode.id]?.situation?.trim() || '',
        pendingActions: patientDrafts[episode.id]?.pendingActions ?? [],
        riskFlags: patientDrafts[episode.id]?.riskFlags ?? [],
      })),
    }, (input) => api.inpatient.createShiftHandoff(input)),
    onSuccess: async () => { setOpen(false); resetDraft(); await refresh() },
  })
  const submit = useMutation({
    mutationFn: (value: InpatientShiftHandoff) => command('IP-HANDOVER', { id: value.id },
      ({ id, commandCode }) => api.inpatient.submitShiftHandoff(id, commandCode)),
    onSuccess: refresh,
  })
  const accept = useMutation({
    mutationFn: (value: InpatientShiftHandoff) => command('IP-TAKEOVER', { id: value.id },
      ({ id, commandCode }) => api.inpatient.acceptShiftHandoff(id, commandCode)),
    onSuccess: refresh,
  })
  const currentShift = (value: InpatientShiftHandoff) => Date.parse(value.to) > Date.parse(shift.from)
  const [showDepartment, setShowDepartment] = useState(false)
  const departmentRecords = (handoffs.isSuccess ? handoffs.data : []).filter((value) =>
    value.organizationId === organizationId && value.departmentId === departmentId
    && Date.parse(value.to) > Date.parse(previous.from) && Date.parse(value.from) < Date.parse(shift.to))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  // 已签署记录按科室保存，不能截断跨病区交班单后再让护士签署。
  const activeIds = new Map(episodes.map((episode) => [episode.id, episode.encounterId]))
  const scopedRecords = wardId ? departmentRecords.filter((value) => value.patients.length > 0
    && value.patients.every((patient) => activeIds.get(patient.episodeId) === patient.encounterId)) : departmentRecords
  const values = showDepartment ? departmentRecords : scopedRecords
  const latest = scopedRecords.find(currentShift)
  const riskCount = latest?.patients.filter((patient) => patient.riskFlags.length > 0).length ?? 0
  // 待办事项 = 病区公共待办 + 各患者待办之和。
  const pendingCount = latest
    ? latest.generalItems.length + latest.patients.reduce((count, patient) => count + patient.pendingActions.length, 0) : 0
  const busy = handoffs.isFetching || create.isPending || submit.isPending || accept.isPending
  const error = handoffs.error || create.error || submit.error || accept.error
  const updatePatient = (episodeId: string, change: Partial<PatientDraft>) => setPatientDrafts((current) => ({
    ...current,
    [episodeId]: { ...(current[episodeId] ?? emptyPatientDraft), ...change },
  }))
  const complete = episodes.length > 0 && Boolean(wardSummary.trim())
    && episodes.every((episode) => Boolean(patientDrafts[episode.id]?.situation?.trim()))
  const save = (event: FormEvent) => {
    event.preventDefault()
    if (complete && handoffs.isSuccess && !busy) create.mutate()
  }

  return <Panel className="inpatient-shift-workspace" aria-label="病区交接班">
    <PanelHead title="病区交接班" meta={`${formatTime(shift.from)} 至 ${formatTime(shift.to)}`}
      actions={<Button size="sm" disabled={busy || !handoffs.isSuccess || episodes.length === 0} onClick={() => {
        if (!open && !draftShift) setDraftShift(shift)
        setOpen((value) => !value)
      }}>
        {open ? '收起交班' : draftShift ? '继续编辑交班' : latest?.status === 'DRAFT' ? '新建补充交班' : '新建本班交班'}
      </Button>} />
    <PaneBody label="病区交接班内容">
    <MetricStrip className="inpatient-shift-metrics" label="本班交接摘要" items={[
      { label: '在院患者', value: episodes.length },
      { label: '已标记风险患者', value: latest ? riskCount : '—' },
      { label: '已记录待办事项', value: latest ? pendingCount : '—' },
      { label: '当前状态', value: handoffs.isError ? '查询失败' : handoffs.isFetching ? '查询中' : latest ? handoffText(latest.status) : episodes.length ? '未创建' : '尚未查询' },
    ]} />
    {error && <Alert>{errorMessage(error)}</Alert>}
    {episodes.length > 0 && <ShiftTasks api={api} episodes={episodes} organizationId={organizationId}
      departmentId={departmentId} shift={shift} onTask={onTask} />}
    {crossed && <Alert placement="inline" tone="warning">
      {`班次已切换，草稿仍归原班次 ${formatTime(draftWindow.from)} 至 ${formatTime(draftWindow.to)}，请核对患者名单后保存。`}
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => { resetDraft(); setOpen(false) }}>放弃原班草稿</Button>
    </Alert>}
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
      <footer><Button type="submit" size="sm" busy={busy} disabled={!complete || !handoffs.isSuccess}>保存交班草稿</Button></footer>
    </form>}
    {departmentRecords.length > scopedRecords.length && <PanelHead level="section"
      title={showDepartment ? '全科交班记录' : '当前病区交班记录'} meta="跨病区或含已离区患者的交班单请在全科查看"
      actions={<Button size="sm" variant="secondary" onClick={() => setShowDepartment((value) => !value)}>
        {showDepartment ? '仅看当前病区' : '查看全科交班记录'}</Button>} />}
    {handoffs.isError ? <Alert tone="warning">交接记录查询失败，不能判断是否已创建
      <Button size="sm" variant="secondary" onClick={() => void handoffs.refetch()}>重试交接记录</Button>
    </Alert> : !values.length && departmentRecords.length ? null : episodes.length === 0 && !values.length ? <EmptyState icon="clinical" title="当前病区暂无在院患者" copy="有在院患者后可记录患者交接事项。" />
      : handoffs.isPending ? <LoadingState label="正在读取本班交接记录…" /> : values.length === 0
      ? <EmptyState icon="clinical" title="本班尚未创建交班" copy="创建后集中记录病区摘要、患者风险与下一班待办。" />
      : <div className="inpatient-shift-list">{values.map((value) => <article key={value.id}>
        <header><div><strong>{!currentShift(value) && '上一班 · '}{formatTime(value.from)}–{formatTime(value.to)}</strong><small>{value.creatorName} 创建 · {value.patients.length} 位患者</small></div>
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

/** 动态工作清单与已签署的交班事实分开，避免将未核实的待办写进交班单。 */
function ShiftTasks({ api, episodes, organizationId, departmentId, shift, onTask }: HandoffProps & {
  shift: ReturnType<typeof currentWardShiftWindow>
}) {
  const board = useQuery({
    queryKey: ['inpatient-ward-board', organizationId, departmentId, shift.from, shift.to],
    queryFn: () => api.inpatient.wardBoard(shift.from, shift.to),
  })
  const returns = useQuery({
    queryKey: ['ward-medication-return-requests', 'handoff', organizationId, departmentId],
    queryFn: () => api.pharmacy.wardMedicationReturns({ status: 'ALL' }),
  })
  const patients = new Map((board.isSuccess ? board.data.patients : []).map((item) => [item.episodeId, item]))
  const byEncounter = new Map<string, { requested: number; inTransit: number }>()
  for (const item of returns.isSuccess ? returns.data : []) {
    if (item.organizationId !== organizationId || item.nursingUnitDepartmentId !== departmentId) continue
    const counts = byEncounter.get(item.encounterId) ?? { requested: 0, inTransit: 0 }
    if (item.status === 'REQUESTED') counts.requested++
    if (item.status === 'IN_TRANSIT') counts.inTransit++
    byEncounter.set(item.encounterId, counts)
  }
  const loading = board.isFetching || returns.isFetching
  let incomplete = false
  const rows = episodes.flatMap((episode) => {
    const patient = patients.get(episode.id)
    const matched = patient?.encounterId === episode.encounterId ? patient : undefined
    if (!matched) incomplete = true
    const count = byEncounter.get(episode.encounterId)
    const items = [
      matched?.overdueTaskCount && `到期待执行 ${matched.overdueTaskCount} 项`,
      matched?.awaitingReceiptCount && `未签收 ${matched.awaitingReceiptCount} 批`,
      matched?.deliveryDiscrepancyCount && `交接差异 ${matched.deliveryDiscrepancyCount} 批`,
      count?.requested && `退药待交出 ${count.requested} 单`,
      count?.inTransit && `待药房接收 ${count.inTransit} 单`,
    ].filter(Boolean)
    return items.length ? [<div key={episode.id}><strong>{bedLabel(episode.bedNo)} · {episode.residentName}</strong>
      <span>{items.join(' · ')}</span>
      {onTask && matched && <div className="ui-query-filters__actions">
        {matched.overdueTaskCount > 0 && <Button size="sm" variant="secondary" disabled={loading}
          onClick={() => onTask(episode.id, 'EXECUTION')}>查看执行任务</Button>}
        {Boolean(matched.awaitingReceiptCount || matched.deliveryDiscrepancyCount || count?.requested || count?.inTransit)
          && <Button size="sm" variant="secondary" disabled={loading}
            onClick={() => onTask(episode.id, 'MEDICATION')}>核对药品交接</Button>}
      </div>}
    </div>] : []
  })
  return <section aria-label="在院患者动态待办">
    <PanelHead level="section" title="在院患者动态待办" meta="仅供核对，不写入交班记录"
      actions={<Button size="sm" variant="secondary" busy={loading} onClick={() => {
        void board.refetch()
        void returns.refetch()
      }}>刷新待办</Button>} />
    {board.isError && <Alert placement="inline">执行和配送待办读取失败，请刷新待办。</Alert>}
    {returns.isError && <Alert placement="inline">退药待办读取失败，请刷新待办。</Alert>}
    {board.isSuccess && incomplete && <Alert placement="inline">部分患者未匹配到病区看板，请刷新核对。</Alert>}
    {rows.length > 0 ? <div className="inpatient-shift-list__patients">{rows}</div>
      : loading ? <LoadingState label="正在核对待办…" /> : !incomplete && returns.isSuccess && <small>当前在院患者暂无上述待办</small>}
  </section>
}
