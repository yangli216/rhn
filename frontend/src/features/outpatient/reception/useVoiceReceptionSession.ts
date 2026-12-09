import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react'
import type { ClinicalAiDraftContext, ClinicalAiRecordDraft } from '../../../shared/api/clinicalAiApi'
import type { BodyLayer } from '../../../shared/clinical/medical-diagrams'
import type { Encounter } from '../../../shared/model'
import { SESSION_ENDED_EVENT } from '../../../shared/api/httpClient'
import { aiRecordDraftFields, clinicalAiDraftInput } from '../ai/aiDraftAdapter'
import { evaluateVitalsPresentation } from './voiceReceptionEngine'
import type { VoiceReceptionState, VoiceStructuredRecordDraft } from './voiceReceptionTypes'

const PREFIX = 'rhn.voice-reception.v1:'
interface Snapshot {
  version: 1
  key: string
  state: VoiceReceptionState
  initial: VoiceReceptionState
  baseline: ClinicalAiRecordDraft | null
  draftUtterance: string
  bodyLayer: BodyLayer
  startedAt: number
  active?: boolean
  resumePending?: boolean
}

function readSnapshot(key: string): Snapshot | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Snapshot | null
    if (value?.version !== 1 || value.key !== key || !value.state || !value.initial
      || !Array.isArray(value.state.turns) || !Array.isArray(value.state.protectedFields)
      || !value.state.structuredDraft || !value.initial.structuredDraft
      || typeof value.draftUtterance !== 'string' || !Number.isFinite(value.startedAt)
      || !['organs', 'front', 'back'].includes(value.bodyLayer)) return null
    value.state.vitals = evaluateVitalsPresentation(value.state.vitals ?? {})
    value.initial.vitals = evaluateVitalsPresentation(value.initial.vitals ?? {})
    return value
  } catch { return null }
}

/** Same-tab recovery only; audio connections and pending commands are never restored. */
export function useVoiceReceptionSession(encounter: Encounter, context: ClinicalAiDraftContext | null,
  createInitial: () => VoiceReceptionState, trackChartEdits = true) {
  const key = `${PREFIX}${JSON.stringify([encounter.organizationId, encounter.departmentId, encounter.clinicianId,
    encounter.residentId, encounter.id])}`
  const initialization = useRef({ context, createInitial })
  initialization.current = { context, createInitial }
  const initial = useMemo<Snapshot>(() => {
    const { context, createInitial } = initialization.current
    const saved = readSnapshot(key)
    return saved ? { ...saved, active: true, resumePending: true } : {
      version: 1, key, state: createInitial(), initial: createInitial(), active: false,
      baseline: context ? clinicalAiDraftInput(context) : null,
      draftUtterance: '', bodyLayer: 'organs', startedAt: Date.now(),
    }
  }, [key]) // A context refresh must not recreate a running conversation.
  const [snapshot, setSnapshot] = useState(initial)
  const current = snapshot.key === key ? snapshot : initial
  const currentRef = useRef(current)
  currentRef.current = current
  const cleared = useRef(false)
  const [storageError, setStorageError] = useState('')

  useEffect(() => { cleared.current = false; setSnapshot(initial) }, [initial])
  const save = useCallback((value: Snapshot) => {
    if (cleared.current || value.active === false) return
    try { sessionStorage.setItem(value.key, JSON.stringify(value)); setStorageError('') }
    catch { setStorageError('当前浏览器无法保存语音会话，请在离开前完成回填。') }
  }, [])
  useEffect(() => { save(current) }, [current, save])
  useEffect(() => {
    const flush = () => save(currentRef.current)
    const endSession = () => {
      cleared.current = true
      try {
        for (const item of Object.keys(sessionStorage)) if (item.startsWith(PREFIX)) sessionStorage.removeItem(item)
      } catch { /* No storage is available to clear. */ }
    }
    window.addEventListener('pagehide', flush)
    window.addEventListener(SESSION_ENDED_EVENT, endSession)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener(SESSION_ENDED_EVENT, endSession)
    }
  }, [save])

  // Standard-chart edits made while this voice session was parked become protected fields.
  useEffect(() => {
    if (!context || context.busy || context.encounterId !== encounter.id) return
    const baseline = clinicalAiDraftInput(context)
    setSnapshot(prev => {
      if (prev.key !== key) return prev
      // A reloaded editor may contain the last saved chart, not the parked unsaved draft.
      // Begin tracking live edits from this baseline without erasing the checkpoint.
      if (prev.resumePending) return { ...prev, baseline, resumePending: false }
      const changed = aiRecordDraftFields.filter(field => (baseline[field] ?? '') !== (prev.baseline?.[field] ?? ''))
      if (!changed.length && prev.baseline) return prev
      // Voice write-back acknowledgements update the baseline, not field ownership.
      if (!trackChartEdits) return { ...prev, baseline }
      const state = structuredClone(prev.state)
      const source = structuredClone(prev.initial)
      for (const field of changed) {
        const nextValue = baseline[field]
        const isEmpty = nextValue == null || nextValue === ''
        for (const target of [state, source]) {
          if (field in target.structuredDraft) target.structuredDraft[field as keyof VoiceStructuredRecordDraft] = String(nextValue ?? '')
          else Object.assign(target.vitals, { [field]: nextValue })
          if (prev.active || !isEmpty) {
            if (!target.protectedFields.includes(field)) target.protectedFields.push(field)
          } else {
            target.protectedFields = target.protectedFields.filter(item => item !== field)
          }
        }
      }
      const nextBaseline = { ...prev.baseline }
      for (const field of changed) Object.assign(nextBaseline, { [field]: baseline[field] })
      return { ...prev, state, initial: source, baseline: nextBaseline }
    })
  }, [context, encounter.id, key, trackChartEdits])

  const setState = useCallback((value: SetStateAction<VoiceReceptionState>) => {
    cleared.current = false
    setSnapshot(prev => prev.key !== key ? prev : { ...prev,
      active: true, state: typeof value === 'function' ? value(prev.state) : value })
  }, [key])
  const setDraftUtterance = useCallback((draftUtterance: string) => {
    cleared.current = false
    setSnapshot(prev => prev.key === key ? { ...prev, active: true, draftUtterance } : prev)
  }, [key])
  const setBodyLayer = useCallback((bodyLayer: BodyLayer) => {
    cleared.current = false
    setSnapshot(prev => prev.key === key ? { ...prev, active: true, bodyLayer } : prev)
  }, [key])
  const clear = () => {
    cleared.current = true
    try { sessionStorage.removeItem(key) } catch { /* Recovery was already unavailable. */ }
    setSnapshot({ version: 1, key, state: createInitial(), initial: createInitial(), active: false,
      baseline: context ? clinicalAiDraftInput(context) : null, draftUtterance: '', bodyLayer: 'organs', startedAt: Date.now() })
  }
  return { ...current, setState, setDraftUtterance, setBodyLayer, clear, storageError }
}
