import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatTime } from '../../shared/format'
import type {
  InpatientEpisode,
  InpatientNursingAssessment,
  InpatientNursingRecord,
  InpatientNursingRecordType,
} from '../../shared/api/inpatientApi'
import type { VitalValidationProfile } from '../../shared/api/clinicalSafetyApi'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { exceedsWarning, VITAL_HARD_LIMITS, vitalRule } from '../../shared/validation/businessValidation'
import { dictionaryTextList, inpatientNursingAssessmentTypeLabel } from '../../shared/presentation'
import {
  Alert, Button, DateTimePicker, DictionarySelect, EmptyState, FormField, LoadingState, Panel, PanelHead, Select,
  StatusBadge, Tabs, Tag, TagInput, UnitNumberInput,
} from '../../shared/ui'
import { PaneBody } from '../../shared/ui/templates/PageTemplates'
import './inpatient-nursing.css'
import { businessWallTimeToIso, isoToBusinessWallTime } from '../../shared/businessTime'

type WorkspaceTab = 'ASSESSMENT' | 'RECORD'

const recordTypeText: Record<InpatientNursingRecordType, string> = {
  ASSESSMENT: '护理评估',
  ROUTINE: '一般护理', CONDITION: '病情观察', INTERVENTION: '护理措施', MEDICATION: '用药护理',
  SAFETY: '安全护理', EDUCATION: '健康教育', OTHER: '其他',
}
/** 护理风险标记字典：评估、护理记录与交接班共用，提交字典编码。 */
export const NURSING_RISK_FLAG_DICTIONARY = 'NURSING_RISK_FLAG'
type DictionaryApi = RhnApi['dictionaries']

const recordEntryTypes = (Object.keys(recordTypeText) as InpatientNursingRecordType[])
  .filter((value) => value !== 'ASSESSMENT')

export function InpatientNursingWorkspace({ api, episode }: { api: RhnApi; episode: InpatientEpisode }) {
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<WorkspaceTab>('RECORD')
  const range = useMemo(() => nursingQueryRange(), [episode.id])
  const records = useQuery({
    queryKey: ['inpatient-nursing-records', episode.id, range.from, range.to],
    queryFn: async () => {
      const values = await api.inpatient.nursingRecords(episode.id, range.from, range.to)
      if (!Array.isArray(values)) throw new Error('护理记录返回不完整')
      return values
    },
  })
  const vitalRules = useQuery({
    queryKey: ['clinical-safety-vital-rules'],
    queryFn: api.clinicalSafety.vitalSignRules,
    staleTime: 5 * 60 * 1000,
  })
  const [formOpen, setFormOpen] = useState(false)
  useEffect(() => setTab('RECORD'), [episode.id])
  useEffect(() => setFormOpen(false), [episode.id, tab])
  const refreshRecords = () => queryClient.invalidateQueries({ queryKey: ['inpatient-nursing-records', episode.id] })
  const append = useMutation({
    mutationFn: (input: Parameters<typeof api.inpatient.appendNursingRecord>[1]) =>
      api.inpatient.appendNursingRecord(episode.id, input),
    onSuccess: refreshRecords,
  })
  const assessments = (records.data ?? []).filter((value) => value.recordType === 'ASSESSMENT' && value.assessment)
  const error = records.error || append.error
  const busy = append.isPending
  const readOnly = episode.status !== 'ADMITTED'
  const submitRecord = async (input: Parameters<typeof api.inpatient.appendNursingRecord>[1]) => {
    await append.mutateAsync(input)
    setFormOpen(false)
  }

  return <Panel embedded className="inpatient-nursing" aria-label="护理评估与记录">
    <PanelHead title="护理评估与记录"
      meta={readOnly ? <StatusBadge tone="neutral">出院只读</StatusBadge> : undefined}
      actions={<div className="inpatient-nursing__actions">
        <Tabs value={tab} onChange={setTab} label="护理工作面" variant="segmented" items={[
          { value: 'ASSESSMENT', label: '入院评估', meta: records.isSuccess ? String(assessments.length) : '—', panelId: 'nursing-assessment-panel' },
          { value: 'RECORD', label: '护理记录', meta: records.isSuccess ? String(records.data.length) : '—', panelId: 'nursing-record-panel' },
        ]} />
        {!readOnly && records.isSuccess && <Button size="sm" onClick={() => setFormOpen((value) => !value)}>
          {tab === 'ASSESSMENT' ? (formOpen ? '收起评估' : '新增护理评估') : (formOpen ? '收起录入' : '新增护理记录')}</Button>}
      </div>} />
    <PaneBody label="护理评估与记录内容">
      {error && <Alert>{errorMessage(error)}</Alert>}
      {records.isPending ? <LoadingState label="正在读取护理记录…" />
        : records.isError ? <Alert tone="warning">护理记录查询失败，尚未核验
          <Button size="sm" variant="secondary" onClick={() => void records.refetch()}>重试护理记录</Button>
        </Alert> : tab === 'ASSESSMENT'
          ? <NursingAssessmentPane key={episode.id} values={assessments} open={formOpen && !readOnly} busy={busy}
              dictionaries={api.dictionaries} onSubmit={submitRecord} />
          : <NursingRecordPane key={episode.id} records={records.data ?? []} open={formOpen && !readOnly} busy={busy}
              profile={vitalRules.data} dictionaries={api.dictionaries} onSubmit={submitRecord} />}
    </PaneBody>
  </Panel>
}

function NursingAssessmentPane({ values, open, busy, dictionaries, onSubmit }: {
  values: InpatientNursingRecord[]
  open: boolean
  busy: boolean
  dictionaries: DictionaryApi
  onSubmit: (input: Parameters<RhnApi['inpatient']['appendNursingRecord']>[1]) => Promise<unknown>
}) {
  const [occurredAt, setOccurredAt] = useState(toLocalDateTime(new Date()))
  const [assessmentType, setAssessmentType] = useState<InpatientNursingAssessment['assessmentType']>('ADMISSION')
  const [admissionMethod, setAdmissionMethod] = useState<InpatientNursingAssessment['admissionMethod'] | ''>('')
  const [communicationStatus, setCommunicationStatus] = useState<InpatientNursingAssessment['communicationStatus'] | ''>('')
  const [selfCareLevel, setSelfCareLevel] = useState<InpatientNursingAssessment['selfCareLevel'] | ''>('')
  const [mobilityLevel, setMobilityLevel] = useState<InpatientNursingAssessment['mobilityLevel'] | ''>('')
  const [skinStatus, setSkinStatus] = useState<InpatientNursingAssessment['skinStatus'] | ''>('')
  const [nutritionStatus, setNutritionStatus] = useState<InpatientNursingAssessment['nutritionStatus'] | ''>('')
  const [fallRiskLevel, setFallRiskLevel] = useState<InpatientNursingAssessment['fallRiskLevel'] | ''>('')
  const [pressureInjuryRiskLevel, setPressureInjuryRiskLevel] = useState<InpatientNursingAssessment['pressureInjuryRiskLevel'] | ''>('')
  const [painScore, setPainScore] = useState('')
  const [riskFlags, setRiskFlags] = useState<string[]>([])
  const [conclusion, setConclusion] = useState('')
  const [immediateActions, setImmediateActions] = useState<string[]>([])
  const assessmentComplete = Boolean(admissionMethod && communicationStatus && selfCareLevel && mobilityLevel
    && skinStatus && nutritionStatus && fallRiskLevel && pressureInjuryRiskLevel)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!admissionMethod || !communicationStatus || !selfCareLevel || !mobilityLevel
      || !skinStatus || !nutritionStatus || !fallRiskLevel || !pressureInjuryRiskLevel) return
    await onSubmit({
      occurredAt: businessWallTimeToIso(occurredAt), recordType: 'ASSESSMENT',
      content: { focus: inpatientNursingAssessmentTypeLabel(assessmentType) },
      assessment: {
        assessmentType, admissionMethod, communicationStatus, selfCareLevel, mobilityLevel,
        skinStatus, nutritionStatus, fallRiskLevel, pressureInjuryRiskLevel,
        painScore: numberOrUndefined(painScore), riskFlags,
        conclusion: conclusion.trim() || undefined, immediateActions,
      },
      commandCode: `IP-NURSING-ASSESSMENT-${crypto.randomUUID()}`,
    })
    setAdmissionMethod(''); setCommunicationStatus(''); setSelfCareLevel(''); setMobilityLevel('');
    setSkinStatus(''); setNutritionStatus(''); setFallRiskLevel(''); setPressureInjuryRiskLevel(''); setPainScore('');
    setOccurredAt(toLocalDateTime(new Date())); setRiskFlags([]); setConclusion(''); setImmediateActions([])
  }
  return <div className="inpatient-nursing__pane" role="tabpanel" id="nursing-assessment-panel">
    {open && <form className="inpatient-nursing__form inpatient-nursing__form--assessment"
      onSubmit={(event) => void submit(event).catch(() => undefined)}>
      <FormField label="评估时间" required><DateTimePicker aria-label="护理评估时间" value={occurredAt} clearable={false}
        onChange={setOccurredAt} /></FormField>
      <AssessmentSelect label="评估类型" value={assessmentType} onChange={(value) => setAssessmentType(value as typeof assessmentType)}
        options={{ ADMISSION: '入院评估', REASSESSMENT: '护理再评估' }} />
      <AssessmentSelect label="入院方式" value={admissionMethod} onChange={(value) => setAdmissionMethod(value as typeof admissionMethod)}
        options={{ WALKING: '步行', WHEELCHAIR: '轮椅', STRETCHER: '平车', AMBULANCE: '救护车' }} />
      <AssessmentSelect label="沟通状态" value={communicationStatus} onChange={(value) => setCommunicationStatus(value as typeof communicationStatus)}
        options={{ NORMAL: '正常', IMPAIRED: '受限', UNABLE: '无法沟通' }} />
      <AssessmentSelect label="自理能力" value={selfCareLevel} onChange={(value) => setSelfCareLevel(value as typeof selfCareLevel)}
        options={{ INDEPENDENT: '自理', PARTIAL_ASSISTANCE: '部分协助', DEPENDENT: '完全依赖' }} />
      <AssessmentSelect label="活动能力" value={mobilityLevel} onChange={(value) => setMobilityLevel(value as typeof mobilityLevel)}
        options={{ INDEPENDENT: '独立活动', ASSISTED: '需协助', BEDBOUND: '卧床' }} />
      <AssessmentSelect label="皮肤状态" value={skinStatus} onChange={(value) => setSkinStatus(value as typeof skinStatus)}
        options={{ INTACT: '完整', AT_RISK: '有风险', DAMAGED: '已有损伤' }} />
      <AssessmentSelect label="营养状态" value={nutritionStatus} onChange={(value) => setNutritionStatus(value as typeof nutritionStatus)}
        options={{ NORMAL: '正常', AT_RISK: '有风险', MALNOURISHED: '营养不良' }} />
      <AssessmentSelect label="跌倒风险" value={fallRiskLevel} onChange={(value) => setFallRiskLevel(value as typeof fallRiskLevel)}
        options={{ LOW: '低', MEDIUM: '中', HIGH: '高' }} />
      <AssessmentSelect label="压力损伤风险" value={pressureInjuryRiskLevel} onChange={(value) => setPressureInjuryRiskLevel(value as typeof pressureInjuryRiskLevel)}
        options={{ LOW: '低', MEDIUM: '中', HIGH: '高' }} />
      <FormField label="疼痛评分"><UnitNumberInput aria-label="护理评估疼痛评分" unit="分" unitReadOnly step="1" min={0} max={10}
        value={painScore} placeholder="0–10" onValueChange={setPainScore} /></FormField>
      <FormField label="风险标记"><DictionarySelect api={dictionaries} dictionaryCode={NURSING_RISK_FLAG_DICTIONARY} multiple
        aria-label="护理评估风险标记" placeholder="未标记" value={riskFlags} onChange={(next) => setRiskFlags(next)} /></FormField>
      <FormField label="评估结论" className="is-wide"><input aria-label="护理评估结论" value={conclusion}
        placeholder="可补充个体化观察结论" onChange={(event) => setConclusion(event.target.value)} /></FormField>
      <FormField label="即时护理措施" className="is-wide"><TagInput aria-label="护理评估即时措施" value={immediateActions}
        maxItems={20} maxLength={500} placeholder="输入已立即采取的措施，回车添加一条" onChange={setImmediateActions} /></FormField>
      <div className="inpatient-nursing__form-actions"><Button type="submit" size="sm" busy={busy} disabled={!assessmentComplete}>保存评估事实</Button></div>
    </form>}
    {values.length === 0 ? <EmptyState icon="clinical" title="尚未完成护理评估" copy="新增护理评估后显示在这里。" />
      : <div className="inpatient-nursing__assessments">{[...values].reverse().map((value) =>
        <NursingAssessmentRow key={value.id} value={value} />)}</div>}
  </div>
}

function AssessmentSelect({ label, value, options, onChange }: {
  label: string; value: string; options: Record<string, string>; onChange: (value: string) => void
}) {
  return <FormField label={label} required><Select aria-label={label} placeholder="未评估" value={value} clearable={false} searchable={false}
    options={Object.entries(options).map(([code, text]) => ({ value: code, label: text }))} onChange={onChange} /></FormField>
}

function NursingAssessmentRow({ value }: { value: InpatientNursingRecord }) {
  const item = value.assessment!
  const highRisk = item.fallRiskLevel === 'HIGH' || item.pressureInjuryRiskLevel === 'HIGH'
  return <article><header><div><strong>{inpatientNursingAssessmentTypeLabel(item.assessmentType)}</strong>
    <small>{formatTime(value.occurredAt)} · {value.recorderName}</small></div>
    <StatusBadge tone={highRisk ? 'danger' : 'success'}>{highRisk ? '存在高风险' : '基础评估完成'}</StatusBadge></header>
    <div className="inpatient-nursing__assessment-facts">
      <Tag>自理 {assessmentText.selfCare[item.selfCareLevel]}</Tag><Tag>活动 {assessmentText.mobility[item.mobilityLevel]}</Tag>
      <Tag>皮肤 {assessmentText.skin[item.skinStatus]}</Tag><Tag>营养 {assessmentText.nutrition[item.nutritionStatus]}</Tag>
      <Tag>跌倒 {assessmentText.risk[item.fallRiskLevel]}</Tag><Tag>压力损伤 {assessmentText.risk[item.pressureInjuryRiskLevel]}</Tag>
      {item.painScore !== undefined && <Tag>疼痛 {item.painScore}</Tag>}
    </div>
    {item.conclusion && <p>{item.conclusion}</p>}
    {item.immediateActions.length > 0 && <small>即时措施：{item.immediateActions.join('、')}</small>}
    <NursingRiskFlags flags={item.riskFlags} texts={item.riskFlagsText} />
  </article>
}

const assessmentText = {
  selfCare: { INDEPENDENT: '自理', PARTIAL_ASSISTANCE: '部分协助', DEPENDENT: '完全依赖' },
  mobility: { INDEPENDENT: '独立', ASSISTED: '需协助', BEDBOUND: '卧床' },
  skin: { INTACT: '完整', AT_RISK: '有风险', DAMAGED: '已有损伤' },
  nutrition: { NORMAL: '正常', AT_RISK: '有风险', MALNOURISHED: '营养不良' },
  risk: { LOW: '低', MEDIUM: '中', HIGH: '高' },
} as const

function NursingRecordPane({ records, open, busy, profile, dictionaries, onSubmit }: {
  records: InpatientNursingRecord[]
  open: boolean
  busy: boolean
  dictionaries: DictionaryApi
  profile?: VitalValidationProfile
  onSubmit: (input: Parameters<RhnApi['inpatient']['appendNursingRecord']>[1]) => Promise<unknown>
}) {
  const [occurredAt, setOccurredAt] = useState(toLocalDateTime(new Date()))
  const [recordType, setRecordType] = useState<InpatientNursingRecordType>('CONDITION')
  const [focus, setFocus] = useState('')
  const [observation, setObservation] = useState('')
  const [intervention, setIntervention] = useState('')
  const [response, setResponse] = useState('')
  const [temperature, setTemperature] = useState('')
  const [pulse, setPulse] = useState('')
  const [oxygen, setOxygen] = useState('')
  const [riskFlags, setRiskFlags] = useState<string[]>([])
  const [validation, setValidation] = useState('')
  const warningItems = [
    exceedsWarning(numberOrUndefined(temperature), vitalRule(profile, 'temperature')) ? '体温' : '',
    exceedsWarning(numberOrUndefined(pulse), vitalRule(profile, 'pulse')) ? '脉搏' : '',
    exceedsWarning(numberOrUndefined(oxygen), vitalRule(profile, 'oxygen-saturation')) ? '血氧' : '',
  ].filter(Boolean)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (![focus, observation, intervention, response].some((value) => value.trim())
        && ![temperature, pulse, oxygen].some(Boolean)) {
      setValidation('请至少填写一项护理内容或观察值。'); return
    }
    setValidation('')
    await onSubmit({
      occurredAt: businessWallTimeToIso(occurredAt), recordType,
      content: cleanObject({ focus, observation, intervention, response }),
      observationSummary: cleanObject({
        temperatureCelsius: numberOrUndefined(temperature), pulseRate: numberOrUndefined(pulse),
        oxygenSaturation: numberOrUndefined(oxygen), riskFlags,
      }),
      commandCode: `IP-NURSING-${crypto.randomUUID()}`,
    })
    setObservation(''); setIntervention(''); setResponse(''); setTemperature(''); setPulse(''); setOxygen(''); setRiskFlags([])
    setOccurredAt(toLocalDateTime(new Date()))
  }
  return <div className="inpatient-nursing__pane" role="tabpanel" id="nursing-record-panel">
    {open && <form className="inpatient-nursing__form" onSubmit={(event) => void submit(event).catch(() => undefined)}>
      {validation && <Alert>{validation}</Alert>}
      {warningItems.length > 0 && <Alert tone="warning">{warningItems.join('、')}达到警戒范围，请核对测量结果并及时处置。</Alert>}
      <FormField label="记录时间" required><DateTimePicker aria-label="护理记录时间" value={occurredAt} clearable={false}
        onChange={setOccurredAt} /></FormField>
      <FormField label="记录类型"><Select aria-label="护理记录类型" value={recordType} clearable={false} searchable={false}
        options={recordEntryTypes.map((value) => ({ value, label: recordTypeText[value] }))}
        onChange={(value) => setRecordType(value as InpatientNursingRecordType)} /></FormField>
      <FormField label="护理重点"><input aria-label="护理重点" value={focus} maxLength={300}
        placeholder="如：发热观察" onChange={(event) => setFocus(event.target.value)} /></FormField>
      <FormField label="病情观察" className="is-wide"><textarea aria-label="病情观察" rows={2} value={observation}
        placeholder="记录患者状态与客观表现" onChange={(event) => setObservation(event.target.value)} /></FormField>
      <FormField label="护理措施" className="is-wide"><textarea aria-label="护理措施" rows={2} value={intervention}
        placeholder="记录已采取的护理措施" onChange={(event) => setIntervention(event.target.value)} /></FormField>
      <FormField label="护理反应"><input aria-label="护理反应" value={response}
        placeholder="如：症状缓解" onChange={(event) => setResponse(event.target.value)} /></FormField>
      <FormField label="体温"><UnitNumberInput aria-label="护理记录体温" unit="℃" unitReadOnly step="0.1"
        min={VITAL_HARD_LIMITS.temperature.minimum} max={VITAL_HARD_LIMITS.temperature.maximum} value={temperature}
        placeholder="36.5" onValueChange={setTemperature} /></FormField>
      <FormField label="脉搏"><UnitNumberInput aria-label="护理记录脉搏" unit="次/分" unitReadOnly step="1"
        min={VITAL_HARD_LIMITS.pulse.minimum} max={VITAL_HARD_LIMITS.pulse.maximum} value={pulse}
        placeholder="72" onValueChange={setPulse} /></FormField>
      <FormField label="血氧"><UnitNumberInput aria-label="护理记录血氧" unit="%" unitReadOnly step="1"
        min={VITAL_HARD_LIMITS.oxygenSaturation.minimum} max={VITAL_HARD_LIMITS.oxygenSaturation.maximum} value={oxygen}
        placeholder="98" onValueChange={setOxygen} /></FormField>
      <FormField label="风险标记"><DictionarySelect api={dictionaries} dictionaryCode={NURSING_RISK_FLAG_DICTIONARY} multiple
        aria-label="护理风险标记" placeholder="未标记" value={riskFlags} onChange={(next) => setRiskFlags(next)} /></FormField>
      <div className="inpatient-nursing__form-actions"><Button type="submit" size="sm" busy={busy}>保存护理事实</Button></div>
    </form>}
    {records.length === 0 ? <EmptyState icon="clinical" title="暂无护理记录" copy="新增护理记录后按时间显示在这里。" />
      : <div className="inpatient-nursing__timeline">{[...records].reverse().map((value) => <NursingRecordRow key={value.id} value={value} />)}</div>}
  </div>
}

function NursingRecordRow({ value }: { value: InpatientNursingRecord }) {
  const summary = value.observationSummary
  const vitals = [summary?.temperatureCelsius !== undefined ? `体温 ${summary.temperatureCelsius}℃` : '',
    summary?.pulseRate !== undefined ? `脉搏 ${summary.pulseRate}` : '',
    summary?.oxygenSaturation !== undefined ? `血氧 ${summary.oxygenSaturation}%` : ''].filter(Boolean)
  return <article><time>{formatTime(value.occurredAt)}</time><div><header><strong>{value.content.focus || recordTypeText[value.recordType]}</strong>
    <StatusBadge tone="info">{recordTypeText[value.recordType]}</StatusBadge></header>
    {value.content.observation && <p>{value.content.observation}</p>}
    {value.content.intervention && <p><b>措施：</b>{value.content.intervention}</p>}
    {value.content.response && <p><b>反应：</b>{value.content.response}</p>}
    {vitals.length > 0 && <small>{vitals.join(' · ')}</small>}
    <NursingRiskFlags flags={summary?.riskFlags} texts={summary?.riskFlagsText} />
    <footer>{value.recorderName}</footer></div></article>
}

/**
 * 风险标记展示：字典编码显示服务端同序返回的字典文本；字典化之前保存的自由文本没有对应字典项，按原值显示。
 */
export function NursingRiskFlags({ flags, texts }: { flags?: string[]; texts?: readonly string[] | null }) {
  if (!flags?.length) return null
  return <div className="inpatient-nursing__risk-flags" role="group" aria-label="风险标记"><small>风险</small>
    {dictionaryTextList(flags, texts).map((text, index) => <Tag key={`${flags[index]}-${index}`} tone="danger">{text}</Tag>)}
  </div>
}

function nursingQueryRange() {
  const to = new Date(); to.setHours(to.getHours() + 8)
  const from = new Date(); from.setDate(from.getDate() - 7)
  return { from: from.toISOString(), to: to.toISOString() }
}

function toLocalDateTime(value: Date) {
  return isoToBusinessWallTime(value)
}

function numberOrUndefined(value: string) {
  return value.trim() ? Number(value) : undefined
}

function cleanObject<T extends Record<string, unknown>>(value: T) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== '')) as T
}
