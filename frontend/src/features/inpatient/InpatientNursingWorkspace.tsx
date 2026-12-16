import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDateTimeParts, formatTime } from '../../shared/format'
import type {
  InpatientEpisode,
  InpatientNursingAssessment,
  InpatientNursingObservationSummary,
  InpatientNursingRecord,
  InpatientNursingRecordType,
} from '../../shared/api/inpatientApi'
import type { VitalValidationProfile } from '../../shared/api/clinicalSafetyApi'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { exceedsWarning, VITAL_HARD_LIMITS, vitalRule } from '../../shared/validation/businessValidation'
import { dictionaryTextList, inpatientNursingAssessmentTypeLabel } from '../../shared/presentation'
import {
  Alert, Button, DataTable, DateTimePicker, DictionarySelect, EmptyState, FormField, ListItemButton, LoadingState,
  Panel, PanelHead, Select, SelectableList, StatusBadge, TableShell, Tabs, Tag, TagInput, UnitNumberInput,
} from '../../shared/ui'
import { PaneBody } from '../../shared/ui/templates/PageTemplates'
import './inpatient-nursing.css'
import { BUSINESS_TIME_ZONE, businessWallTimeToIso, isoToBusinessWallTime } from '../../shared/businessTime'

type WorkspaceTab = 'ASSESSMENT' | 'RECORD'
type ConsciousnessCode = NonNullable<InpatientNursingObservationSummary['consciousnessCode']>

const consciousnessText: Record<ConsciousnessCode, string> = {
  ALERT: '清醒', DROWSY: '嗜睡', STUPOR: '昏睡', COMA: '昏迷', OTHER: '其他',
}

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

export function InpatientNursingWorkspace({ api, episode, readOnly = false, organizationName,
  initialTab = 'RECORD', hideDirectory = false, onOpenTemperatureChart }: {
  api: RhnApi
  episode: InpatientEpisode
  readOnly?: boolean
  organizationName?: string
  initialTab?: WorkspaceTab
  hideDirectory?: boolean
  onOpenTemperatureChart?: () => void
}) {
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<WorkspaceTab>(initialTab)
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
  useEffect(() => setTab(initialTab), [episode.id, initialTab])
  useEffect(() => setFormOpen(false), [episode.id, tab])
  const refreshRecords = () => queryClient.invalidateQueries({ queryKey: ['inpatient-nursing-records', episode.id] })
  const append = useMutation({
    mutationFn: (input: Parameters<typeof api.inpatient.appendNursingRecord>[1]) =>
      api.inpatient.appendNursingRecord(episode.id, input),
    onSuccess: refreshRecords,
  })
  const allRecords = records.data ?? []
  const assessments = allRecords.filter((value) => value.recordType === 'ASSESSMENT' && value.assessment)
  const orderedRecords = useMemo(() => [...allRecords].reverse(), [allRecords])
  const ioSummary = useMemo(() => computeIoSummary(orderedRecords), [orderedRecords])
  const error = records.error || append.error
  const busy = append.isPending
  const isReadOnly = Boolean(readOnly) || episode.status !== 'ADMITTED'
  const readOnlyLabel = episode.status !== 'ADMITTED' ? '出院只读' : '只读阅览'
  const submitRecord = async (input: Parameters<typeof api.inpatient.appendNursingRecord>[1]) => {
    await append.mutateAsync(input)
    setFormOpen(false)
  }

  const handlePrintSheet = () => {
    if (orderedRecords.length === 0) return
    printNursingSheetHtml(buildNursingSheetPrintHtml(episode, orderedRecords, organizationName, ioSummary))
  }

  const mainContent = <>
    {error && <Alert>{errorMessage(error)}</Alert>}
    {records.isPending ? <LoadingState label="正在读取护理记录…" />
      : records.isError ? <Alert tone="warning">护理记录查询失败，尚未核验
        <Button size="sm" variant="secondary" onClick={() => void records.refetch()}>重试护理记录</Button>
      </Alert> : tab === 'ASSESSMENT'
        ? <NursingAssessmentPane key={episode.id} values={assessments} open={formOpen && !isReadOnly} busy={busy}
            dictionaries={api.dictionaries} onSubmit={submitRecord} />
        : <NursingRecordPane key={episode.id} episode={episode} records={orderedRecords} ioSummary={ioSummary}
            organizationName={organizationName} open={formOpen && !isReadOnly} busy={busy}
            profile={vitalRules.data} dictionaries={api.dictionaries} onSubmit={submitRecord} />}
  </>

  return <Panel embedded className="inpatient-nursing" aria-label="护理评估与记录">
    <PanelHead title="护理评估与记录"
      meta={isReadOnly ? <StatusBadge tone="neutral">{readOnlyLabel}</StatusBadge> : undefined}
      actions={<div className="inpatient-nursing__actions">
        <Tabs value={tab} onChange={setTab} label="护理工作面" variant="segmented" items={[
          { value: 'ASSESSMENT', label: '入院评估', meta: records.isSuccess ? String(assessments.length) : '—', panelId: 'nursing-assessment-panel' },
          { value: 'RECORD', label: '护理记录', meta: records.isSuccess ? String(allRecords.length) : '—', panelId: 'nursing-record-panel' },
        ]} />
        {tab === 'RECORD' && records.isSuccess && orderedRecords.length > 0 && (
          <Button size="sm" variant="secondary" onClick={handlePrintSheet}>打印记录单</Button>
        )}
        {!isReadOnly && records.isSuccess && <Button size="sm" onClick={() => setFormOpen((value) => !value)}>
          {tab === 'ASSESSMENT' ? (formOpen ? '收起评估' : '新增护理评估') : (formOpen ? '收起录入' : '新增护理记录')}</Button>}
      </div>} />
    <PaneBody label="护理评估与记录内容">
      {hideDirectory ? mainContent : (
        <div className="inpatient-nursing-layout">
          <aside className="inpatient-nursing-tree" aria-label="护理文书目录">
            <div className="inpatient-nursing-tree__group">
              <strong className="inpatient-nursing-tree__heading">护理文书目录</strong>
              <SelectableList label="护理文书目录列表">
                <ListItemButton selected={tab === 'RECORD'} onSelect={() => setTab('RECORD')}
                  title="一般护理记录单" aside={records.isSuccess ? `${allRecords.length} 条` : undefined} />
                <ListItemButton selected={tab === 'ASSESSMENT'} onSelect={() => setTab('ASSESSMENT')}
                  title="入院与再评估" aside={records.isSuccess ? `${assessments.length} 条` : undefined} />
                {onOpenTemperatureChart && (
                  <ListItemButton selected={false} onSelect={onOpenTemperatureChart}
                    title="成人体温单" meta="三测单与生命体征" />
                )}
              </SelectableList>
            </div>
          </aside>
          <div className="inpatient-nursing-content">{mainContent}</div>
        </div>
      )}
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

interface NursingIoSummary {
  hasIntake: boolean
  hasOutput: boolean
  totalIntake: number
  totalOutput: number
}

function computeIoSummary(records: InpatientNursingRecord[]): NursingIoSummary {
  let hasIntake = false
  let hasOutput = false
  let totalIntake = 0
  let totalOutput = 0
  for (const record of records) {
    const summary = record.observationSummary
    if (summary?.intakeVolumeMl !== undefined) {
      hasIntake = true
      totalIntake += summary.intakeVolumeMl
    }
    if (summary?.outputVolumeMl !== undefined) {
      hasOutput = true
      totalOutput += summary.outputVolumeMl
    }
  }
  return { hasIntake, hasOutput, totalIntake, totalOutput }
}

function NursingRecordPane({ episode, records, ioSummary, organizationName, open, busy, profile, dictionaries, onSubmit }: {
  episode: InpatientEpisode
  records: InpatientNursingRecord[]
  ioSummary: NursingIoSummary
  organizationName?: string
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
  const [respiratoryRate, setRespiratoryRate] = useState('')
  const [systolicBp, setSystolicBp] = useState('')
  const [diastolicBp, setDiastolicBp] = useState('')
  const [oxygen, setOxygen] = useState('')
  const [intakeVolume, setIntakeVolume] = useState('')
  const [outputVolume, setOutputVolume] = useState('')
  const [consciousness, setConsciousness] = useState<string>('')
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
        && ![temperature, pulse, respiratoryRate, systolicBp, diastolicBp, oxygen, intakeVolume, outputVolume, consciousness].some(Boolean)) {
      setValidation('请至少填写一项护理内容或观察值。'); return
    }
    setValidation('')
    await onSubmit({
      occurredAt: businessWallTimeToIso(occurredAt), recordType,
      content: cleanObject({ focus, observation, intervention, response }),
      observationSummary: cleanObject({
        temperatureCelsius: numberOrUndefined(temperature),
        pulseRate: numberOrUndefined(pulse),
        respiratoryRate: numberOrUndefined(respiratoryRate),
        systolicBloodPressure: numberOrUndefined(systolicBp),
        diastolicBloodPressure: numberOrUndefined(diastolicBp),
        oxygenSaturation: numberOrUndefined(oxygen),
        intakeVolumeMl: numberOrUndefined(intakeVolume),
        outputVolumeMl: numberOrUndefined(outputVolume),
        consciousnessCode: (consciousness || undefined) as ConsciousnessCode | undefined,
        riskFlags,
      }),
      commandCode: `IP-NURSING-${crypto.randomUUID()}`,
    })
    setObservation(''); setIntervention(''); setResponse(''); setTemperature(''); setPulse(''); setRespiratoryRate('')
    setSystolicBp(''); setDiastolicBp(''); setOxygen(''); setIntakeVolume(''); setOutputVolume(''); setConsciousness('')
    setRiskFlags([]); setOccurredAt(toLocalDateTime(new Date()))
  }
  const balance = ioSummary.totalIntake - ioSummary.totalOutput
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
      <FormField label="意识状态"><Select aria-label="护理记录意识" placeholder="未记录" value={consciousness} searchable={false}
        options={Object.entries(consciousnessText).map(([value, label]) => ({ value, label }))}
        onChange={setConsciousness} /></FormField>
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
      <FormField label="呼吸"><UnitNumberInput aria-label="护理记录呼吸" unit="次/分" unitReadOnly step="1"
        min={VITAL_HARD_LIMITS.respiratoryRate.minimum} max={VITAL_HARD_LIMITS.respiratoryRate.maximum} value={respiratoryRate}
        placeholder="18" onValueChange={setRespiratoryRate} /></FormField>
      <FormField label="收缩压"><UnitNumberInput aria-label="护理记录收缩压" unit="mmHg" unitReadOnly step="1"
        min={VITAL_HARD_LIMITS.systolicPressure.minimum} max={VITAL_HARD_LIMITS.systolicPressure.maximum} value={systolicBp}
        placeholder="120" onValueChange={setSystolicBp} /></FormField>
      <FormField label="舒张压"><UnitNumberInput aria-label="护理记录舒张压" unit="mmHg" unitReadOnly step="1"
        min={VITAL_HARD_LIMITS.diastolicPressure.minimum} max={VITAL_HARD_LIMITS.diastolicPressure.maximum} value={diastolicBp}
        placeholder="78" onValueChange={setDiastolicBp} /></FormField>
      <FormField label="血氧"><UnitNumberInput aria-label="护理记录血氧" unit="%" unitReadOnly step="1"
        min={VITAL_HARD_LIMITS.oxygenSaturation.minimum} max={VITAL_HARD_LIMITS.oxygenSaturation.maximum} value={oxygen}
        placeholder="98" onValueChange={setOxygen} /></FormField>
      <FormField label="入量"><UnitNumberInput aria-label="护理记录入量" unit="ml" unitReadOnly step="10"
        min={0} value={intakeVolume} placeholder="0" onValueChange={setIntakeVolume} /></FormField>
      <FormField label="出量"><UnitNumberInput aria-label="护理记录出量" unit="ml" unitReadOnly step="10"
        min={0} value={outputVolume} placeholder="0" onValueChange={setOutputVolume} /></FormField>
      <FormField label="风险标记"><DictionarySelect api={dictionaries} dictionaryCode={NURSING_RISK_FLAG_DICTIONARY} multiple
        aria-label="护理风险标记" placeholder="未标记" value={riskFlags} onChange={(next) => setRiskFlags(next)} /></FormField>
      <div className="inpatient-nursing__form-actions"><Button type="submit" size="sm" busy={busy}>保存护理事实</Button></div>
    </form>}
    {records.length === 0 ? <EmptyState icon="clinical" title="暂无护理记录" copy="新增护理记录后按纸质表格式显示在这里。" /> : <>
      <section className="inpatient-nursing-sheet__summary" role="region" aria-label="护理出入量汇总">
        <span>共 <b>{records.length}</b> 条记录</span>
        <span>累计入量 <b>{ioSummary.hasIntake ? `${ioSummary.totalIntake} ml` : '—'}</b></span>
        <span>累计出量 <b>{ioSummary.hasOutput ? `${ioSummary.totalOutput} ml` : '—'}</b></span>
        <span>出入量平衡 <b>{ioSummary.hasIntake || ioSummary.hasOutput ? `${balance >= 0 ? '+' : ''}${balance} ml` : '—'}</b></span>
      </section>
      <section className="inpatient-nursing-sheet" aria-label="纸质一般护理记录单">
        <header className="inpatient-nursing-sheet__head">
          <strong>{organizationName || '住院病区'} 一般护理记录单</strong>
          <span>姓名：{episode.residentName} · 科别：{episode.departmentName} · 床号：{episode.bedNo ?? '未分床'} · 住院号：{episode.episodeNo}</span>
        </header>
        <TableShell scrollLabel="一般护理记录单">
          <DataTable aria-label="一般护理记录单">
            <thead>
              <tr>
                <th scope="col">日期 / 时间</th>
                <th scope="col">类别</th>
                <th scope="col">T (℃)</th>
                <th scope="col">P (次/分)</th>
                <th scope="col">R (次/分)</th>
                <th scope="col">BP (mmHg)</th>
                <th scope="col">SpO₂ (%)</th>
                <th scope="col">入量 (ml)</th>
                <th scope="col">出量 (ml)</th>
                <th scope="col">意识 / 疼痛</th>
                <th scope="col">病情观察与护理措施</th>
                <th scope="col">签名</th>
              </tr>
            </thead>
            <tbody>
              {records.map((value) => <NursingSheetRow key={value.id} value={value} />)}
            </tbody>
          </DataTable>
        </TableShell>
      </section>
    </>}
  </div>
}

function NursingSheetRow({ value }: { value: InpatientNursingRecord }) {
  const s = value.observationSummary
  const bp = s && (s.systolicBloodPressure !== undefined || s.diastolicBloodPressure !== undefined)
    ? `${s.systolicBloodPressure ?? '—'}/${s.diastolicBloodPressure ?? '—'}`
    : '—'
  const consciousnessLabel = s?.consciousnessCode ? consciousnessText[s.consciousnessCode] : ''
  const painLabel = s?.painScore !== undefined ? `疼痛 ${s.painScore}` : ''
  const neuro = [consciousnessLabel, painLabel].filter(Boolean).join(' · ') || '—'
  return <tr>
    <td><span className="inpatient-nursing-sheet__time">{formatSheetTime(value.occurredAt)}</span></td>
    <td><StatusBadge tone="info">{recordTypeText[value.recordType]}</StatusBadge></td>
    <td>{s?.temperatureCelsius ?? '—'}</td>
    <td>{s?.pulseRate ?? '—'}</td>
    <td>{s?.respiratoryRate ?? '—'}</td>
    <td>{bp}</td>
    <td>{s?.oxygenSaturation ?? '—'}</td>
    <td>{s?.intakeVolumeMl ?? '—'}</td>
    <td>{s?.outputVolumeMl ?? '—'}</td>
    <td>{neuro}</td>
    <td>
      <div className="inpatient-nursing-sheet__detail">
        {value.content.focus && <strong>{value.content.focus}</strong>}
        {value.content.observation && <p>{value.content.observation}</p>}
        {value.content.intervention && <p><b>措施：</b>{value.content.intervention}</p>}
        {value.content.response && <p><b>反应：</b>{value.content.response}</p>}
        {!value.content.focus && !value.content.observation && !value.content.intervention && !value.content.response && '—'}
        <NursingRiskFlags flags={s?.riskFlags} texts={s?.riskFlagsText} />
      </div>
    </td>
    <td>{value.recorderName}</td>
  </tr>
}

function formatSheetTime(iso: string) {
  return formatDateTimeParts(new Date(iso), {
    timeZone: BUSINESS_TIME_ZONE, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

function escapeHtml(raw: string) {
  return raw.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

/** 生成纸质风格 A4 横向一般护理记录单打印 HTML。 */
export function buildNursingSheetPrintHtml(
  episode: InpatientEpisode,
  records: InpatientNursingRecord[],
  organizationName: string | undefined,
  ioSummary: NursingIoSummary,
) {
  const rows = records.map((value) => {
    const s = value.observationSummary
    const bp = s && (s.systolicBloodPressure !== undefined || s.diastolicBloodPressure !== undefined)
      ? `${s.systolicBloodPressure ?? '—'}/${s.diastolicBloodPressure ?? '—'}` : '—'
    const neuro = [s?.consciousnessCode ? consciousnessText[s.consciousnessCode] : '',
      s?.painScore !== undefined ? `疼痛${s.painScore}` : ''].filter(Boolean).join('·') || '—'
    const detail = [
      value.content.focus ? `[${value.content.focus}]` : '',
      value.content.observation ?? '',
      value.content.intervention ? `措施:${value.content.intervention}` : '',
      value.content.response ? `反应:${value.content.response}` : '',
      s?.riskFlags?.length ? `风险:${dictionaryTextList(s.riskFlags, s.riskFlagsText).join('、')}` : '',
    ].filter(Boolean).join(' ') || '—'
    return `<tr>
      <td>${escapeHtml(formatSheetTime(value.occurredAt))}</td>
      <td>${escapeHtml(recordTypeText[value.recordType])}</td>
      <td>${s?.temperatureCelsius ?? '—'}</td>
      <td>${s?.pulseRate ?? '—'}</td>
      <td>${s?.respiratoryRate ?? '—'}</td>
      <td>${escapeHtml(bp)}</td>
      <td>${s?.oxygenSaturation ?? '—'}</td>
      <td>${s?.intakeVolumeMl ?? '—'}</td>
      <td>${s?.outputVolumeMl ?? '—'}</td>
      <td>${escapeHtml(neuro)}</td>
      <td class="detail">${escapeHtml(detail)}</td>
      <td>${escapeHtml(value.recorderName)}</td>
    </tr>`
  }).join('')
  const balance = ioSummary.totalIntake - ioSummary.totalOutput
  const summaryText = `共 ${records.length} 条记录 · 累计入量 ${ioSummary.hasIntake ? `${ioSummary.totalIntake} ml` : '—'} · 累计出量 ${ioSummary.hasOutput ? `${ioSummary.totalOutput} ml` : '—'} · 平衡 ${ioSummary.hasIntake || ioSummary.hasOutput ? `${balance >= 0 ? '+' : ''}${balance} ml` : '—'}`
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" /><title>一般护理记录单</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  body { font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; color: black; font-size: 12px; margin: 0; }
  h2 { margin: 0 0 4px; text-align: center; font-size: 15px; }
  .meta { display: flex; justify-content: space-between; margin-bottom: 6px; border-bottom: 1.5px solid dimgray; padding-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid dimgray; padding: 4px 5px; text-align: center; vertical-align: top; }
  th { background: whitesmoke; font-weight: 600; }
  td.detail { text-align: left; }
  .foot { margin-top: 6px; font-size: 12px; text-align: right; color: dimgray; }
</style></head><body>
  <h2>${escapeHtml(organizationName || '住院病区')} 一般护理记录单</h2>
  <div class="meta">
    <span>姓名：${escapeHtml(episode.residentName)} &nbsp; 科别：${escapeHtml(episode.departmentName)} &nbsp; 床号：${escapeHtml(episode.bedNo ?? '未分床')}</span>
    <span>住院号：${escapeHtml(episode.episodeNo)}</span>
  </div>
  <table>
    <thead><tr><th>日期/时间</th><th>类别</th><th>T(℃)</th><th>P(次/分)</th><th>R(次/分)</th><th>BP(mmHg)</th><th>SpO₂(%)</th><th>入量(ml)</th><th>出量(ml)</th><th>意识/疼痛</th><th>病情观察与护理措施</th><th>签名</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="foot">${escapeHtml(summaryText)}</div>
</body></html>`
}

function printNursingSheetHtml(html: string) {
  if (typeof document === 'undefined') return
  const frame = document.createElement('iframe')
  frame.style.position = 'fixed'
  frame.style.right = '0'
  frame.style.bottom = '0'
  frame.style.width = '0'
  frame.style.height = '0'
  frame.style.border = '0'
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  if (!doc) {
    frame.remove()
    window.print()
    return
  }
  doc.open()
  doc.write(html)
  doc.close()
  frame.contentWindow?.focus()
  frame.contentWindow?.print()
  setTimeout(() => frame.remove(), 500)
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
