import { useState } from 'react'
import { Alert, Button, Dialog, FormField } from '../../../shared/ui'
import { aiVitalDefinitions, recordDraftFieldLabels, validAiVital } from '../ai/aiDraftAdapter'
import { evaluateVitalsPresentation } from './voiceReceptionEngine'
import type { VoiceReceptionState, VoiceStructuredRecordDraft, VoiceVitalState } from './voiceReceptionTypes'

const VOICE_VITAL_FIELDS = ['temperature', 'pulseRate', 'oxygenSaturation', 'systolic', 'diastolic'] as const
type VoiceVitalField = (typeof VOICE_VITAL_FIELDS)[number]

export function VoiceRecordDraftDialog({ state, onSave, onClose }: {
  state: VoiceReceptionState
  onSave: (draft: VoiceStructuredRecordDraft, vitals: VoiceVitalState, protectedFields: string[]) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState({ ...state.structuredDraft })
  const [vitalInputs, setVitalInputs] = useState<Record<VoiceVitalField, string>>({
    temperature: state.vitals.temperature != null ? String(state.vitals.temperature) : '',
    pulseRate: state.vitals.pulseRate != null ? String(state.vitals.pulseRate) : '',
    oxygenSaturation: state.vitals.oxygenSaturation != null ? String(state.vitals.oxygenSaturation) : '',
    systolic: state.vitals.systolic != null ? String(state.vitals.systolic) : '',
    diastolic: state.vitals.diastolic != null ? String(state.vitals.diastolic) : '',
  })
  const [protectedFields, setProtectedFields] = useState(state.protectedFields)
  const [validationError, setValidationError] = useState('')
  const protect = (field: string) => setProtectedFields(prev => [...new Set([...prev, field])])
  const toggleProtect = (field: string) => setProtectedFields(prev => prev.includes(field)
    ? prev.filter(key => key !== field) : [...prev, field])

  const handleSubmit = () => {
    const parsed: Partial<Record<VoiceVitalField, number>> = {}
    for (const field of VOICE_VITAL_FIELDS) {
      const raw = vitalInputs[field].trim()
      if (!raw) continue
      const num = Number(raw)
      if (!validAiVital(field, num)) {
        const rule = aiVitalDefinitions[field]
        setValidationError(`${recordDraftFieldLabels[field]}需在 ${rule.minimum}–${rule.maximum} ${rule.unit} 范围内。`)
        return
      }
      parsed[field] = num
    }
    if ((parsed.systolic != null) !== (parsed.diastolic != null)) {
      setValidationError('收缩压与舒张压需同时填写或同时清空。')
      return
    }
    if (parsed.systolic != null && parsed.diastolic != null && parsed.systolic <= parsed.diastolic) {
      setValidationError('收缩压必须大于舒张压。')
      return
    }
    setValidationError('')
    onSave(draft, evaluateVitalsPresentation(parsed), protectedFields)
  }

  return <Dialog title="病历草稿与字段保护" size="wide" onClose={onClose}
    description="手动修改、清空或确认的字段将保留你的内容，后续 AI 分析不会覆盖。"
    footer={<>
      <Button variant="secondary" onClick={onClose}>取消</Button>
      <Button onClick={handleSubmit}>保存草稿修改</Button>
    </>}>
    {validationError && <Alert tone="warning" placement="inline">{validationError}</Alert>}
    <div className="voice-record-vitals">
      {VOICE_VITAL_FIELDS.map(field => {
        const def = aiVitalDefinitions[field]
        return <div key={field}>
          <FormField label={`${recordDraftFieldLabels[field]}（${def.unit}）`}>
            <input
              type="number"
              inputMode="decimal"
              min={def.minimum}
              max={def.maximum}
              step={def.step}
              value={vitalInputs[field]}
              onChange={event => {
                setVitalInputs(prev => ({ ...prev, [field]: event.target.value }))
                protect(field)
                setValidationError('')
              }}
            />
          </FormField>
          <Button variant="text" onClick={() => toggleProtect(field)}>
            {protectedFields.includes(field) ? '已保护 · 允许 AI 更新' : '确认并保护此字段'}
          </Button>
        </div>
      })}
    </div>
    <div className="voice-record-fields">
      {(Object.keys(draft) as Array<keyof VoiceStructuredRecordDraft>).map(field => <div key={field}>
        <FormField label={recordDraftFieldLabels[field]}>
          <textarea rows={3} value={draft[field]} onChange={event => {
            setDraft(prev => ({ ...prev, [field]: event.target.value })); protect(field)
          }} />
        </FormField>
        <Button variant="text" onClick={() => toggleProtect(field)}>
          {protectedFields.includes(field) ? '已保护 · 允许 AI 更新' : '确认并保护此字段'}
        </Button>
      </div>)}
    </div>
  </Dialog>
}
