import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  ClinicalScoreCard, ClinicalScoreCode, ClinicalScoreFeedbackRequest, ClinicalScoreSections, ClinicalScoreSource,
  ClinicalScoreVitals,
} from '../../../../shared/api/clinicalAiApi'
import { errorMessage, type RhnApi } from '../../../../shared/rhnApi'

export type ClinicalScoreValue = boolean | number | null
export type NoAnticoagulationReason = NonNullable<ClinicalScoreFeedbackRequest['noAnticoagulationReason']>

export interface ClinicalScoreInputs {
  diagnoses: ClinicalScoreCode[]
  sections: ClinicalScoreSections
  vitals: ClinicalScoreVitals
  currentMedications: ClinicalScoreCode[]
}

export interface ClinicalScoreCardState {
  card: ClinicalScoreCard
  /** Values prefilled by the assessment; doctor changes are measured against these. */
  prefill: Record<string, ClinicalScoreValue>
  sources: Record<string, ClinicalScoreSource | undefined>
  /** The doctor's current choices, kept even when recalculation fails. */
  values: Record<string, ClinicalScoreValue>
  calculating: boolean
  stale: boolean
  written: boolean
  /** Record line last written into the draft; a different current line means the written score is outdated. */
  writtenLine?: string
  reason?: NoAnticoagulationReason
  reasonNote?: string
  feedbackBusy: boolean
  feedbackError: string
}

interface ScoreState {
  identity: string
  runId: string | null
  cards: ClinicalScoreCardState[]
}

export interface ScoreFeedbackInput {
  writtenToRecord?: boolean
  /** The record line that was written (local state only, not sent). */
  writtenLine?: string
  reason?: NoAnticoagulationReason | null
  reasonNote?: string | null
}

const ANTICOAGULATION_SCALES = new Set(['cha2ds2_va', 'has_bled'])
/** Numeric items (age, blood pressure, respiratory rate) come from demographics/vitals, not a yes/no choice. */
const NUMERIC_ITEMS = new Set(['cha2ds2_va.age', 'has_bled.sbp', 'has_bled.age', 'crb_65.rr', 'crb_65.sbp', 'crb_65.dbp',
  'crb_65.age', 'centor.age'])
export function isNumericScoreItem(calculator: string, key: string, value: unknown) {
  return typeof value === 'number' || NUMERIC_ITEMS.has(`${calculator}.${key}`)
}
export const CLINICAL_SCORE_DEBOUNCE_MS = 800

function itemValue(value: unknown): ClinicalScoreValue {
  return typeof value === 'boolean' || typeof value === 'number' ? value : null
}

function cardState(card: ClinicalScoreCard): ClinicalScoreCardState {
  const items = card.items ?? []
  const prefill = Object.fromEntries(items.map(item => [item.key ?? '', itemValue(item.value)]))
  return {
    card, prefill, values: { ...prefill }, sources: Object.fromEntries(items.map(item => [item.key ?? '', item.source ?? undefined])),
    calculating: false, stale: false, written: false, feedbackBusy: false, feedbackError: '',
  }
}

export function modifiedScoreItems(state: Pick<ClinicalScoreCardState, 'prefill' | 'values'>) {
  return Object.keys(state.values).filter(key => state.values[key] !== state.prefill[key])
}

/** Assessment trigger: diagnosis code/name and vitals only; record text edits do not re-assess. */
export function clinicalScoreTriggerKey(inputs: ClinicalScoreInputs) {
  return JSON.stringify([inputs.diagnoses.map(item => [item.code ?? '', item.name ?? '']), inputs.vitals])
}

function errorCode(failure: unknown) {
  return typeof failure === 'object' && failure !== null && 'code' in failure ? String(failure.code) : undefined
}

/**
 * Clinical score session for one encounter. Responses that return after the patient/encounter/API session
 * changed are discarded; the doctor's item choices survive recalculation failures and re-assessment.
 */
export function useClinicalScores({ api, encounterId, identity, inputs, enabled, debounceMs = CLINICAL_SCORE_DEBOUNCE_MS }: {
  api: RhnApi
  encounterId: string
  /** Session identity (patient, encounter, organisation, department, clinician). */
  identity: string
  inputs: ClinicalScoreInputs
  enabled: boolean
  debounceMs?: number
}) {
  const [state, setState] = useState<ScoreState & { api: RhnApi } | null>(null)
  const current = state && state.api === api && state.identity === identity ? state : null
  const [assessing, setAssessing] = useState<string | null>(null)
  const [error, setError] = useState<{ identity: string; message: string } | null>(null)
  const session = useRef({ api, identity, encounterId })
  session.current = { api, identity, encounterId }
  const latestInputs = useRef(inputs)
  latestInputs.current = inputs
  const stateRef = useRef(current)
  stateRef.current = current
  const assessSequence = useRef(0)
  const calculateSequence = useRef(new Map<string, number>())
  const commands = useRef(new Map<string, { key: string; commandId: string }>())
  const available = enabled && typeof api.clinicalAi?.assessClinicalScores === 'function'

  const isCurrent = useCallback((captured: { api: RhnApi; identity: string }) =>
    session.current.api === captured.api && session.current.identity === captured.identity, [])

  const updateCard = useCallback((captured: { api: RhnApi; identity: string }, runId: string | null, calculator: string,
    update: (card: ClinicalScoreCardState) => ClinicalScoreCardState) => {
    if (!isCurrent(captured)) return
    setState(previous => previous && previous.api === captured.api && previous.identity === captured.identity
      && previous.runId === runId ? { ...previous, cards: previous.cards.map(card =>
        card.card.calculator === calculator ? update(card) : card) } : previous)
  }, [isCurrent])

  const calculate = useCallback(async (runId: string | null, target: ClinicalScoreCardState,
    values: Record<string, ClinicalScoreValue>) => {
    const calculator = target.card.calculator ?? ''
    const captured = { api: session.current.api, identity: session.current.identity }
    const sequence = (calculateSequence.current.get(calculator) ?? 0) + 1
    calculateSequence.current.set(calculator, sequence)
    updateCard(captured, runId, calculator, card => ({ ...card, values, calculating: true }))
    try {
      const result = await captured.api.clinicalAi.calculateClinicalScore(session.current.encounterId, {
        calculator, items: values,
        anticoagulated: ANTICOAGULATION_SCALES.has(calculator) ? Boolean(target.card.anticoagulated) : undefined,
      })
      if (calculateSequence.current.get(calculator) !== sequence) return
      updateCard(captured, runId, calculator, card => ({ ...card, calculating: false, stale: false,
        card: { ...result, items: (result.items ?? []).map(item => ({ ...item,
          source: item.source ?? card.sources[item.key ?? ''] })) } }))
    } catch {
      if (calculateSequence.current.get(calculator) !== sequence) return
      updateCard(captured, runId, calculator, card => ({ ...card, calculating: false, stale: true }))
    }
  }, [updateCard])

  const assess = useCallback(async () => {
    if (!available) return
    const captured = { api: session.current.api, identity: session.current.identity }
    const request = latestInputs.current
    const sequence = ++assessSequence.current
    if (!request.diagnoses.length) {
      setAssessing(null)
      setState({ api: captured.api, identity: captured.identity, runId: null, cards: [] })
      return
    }
    const overrides = new Map((stateRef.current?.cards ?? []).map(card => [card.card.calculator ?? '',
      Object.fromEntries(modifiedScoreItems(card).map(key => [key, card.values[key]]))]))
    setAssessing(captured.identity); setError(null)
    try {
      const result = await captured.api.clinicalAi.assessClinicalScores(session.current.encounterId, request)
      if (!isCurrent(captured) || sequence !== assessSequence.current) return
      const runId = result.runId ?? null
      const cards = (result.scores ?? []).map(cardState)
      commands.current.clear(); calculateSequence.current.clear()
      setState({ api: captured.api, identity: captured.identity, runId, cards })
      setAssessing(null)
      // Doctor confirmations from the previous run are carried over and recalculated, never silently dropped.
      for (const card of cards) {
        const carried = overrides.get(card.card.calculator ?? '')
        if (!carried || card.card.status === 'UNAVAILABLE') continue
        const changes = Object.entries(carried).filter(([key, value]) => key in card.values && card.prefill[key] !== value)
        if (changes.length) void calculate(runId, card, { ...card.values, ...Object.fromEntries(changes) })
      }
    } catch (failure) {
      if (!isCurrent(captured) || sequence !== assessSequence.current) return
      setAssessing(null)
      setError({ identity: captured.identity, message: errorMessage(failure) })
    }
  }, [available, calculate, isCurrent])

  const triggerKey = clinicalScoreTriggerKey(inputs)
  useEffect(() => {
    if (!available) return
    const timer = window.setTimeout(() => { void assess() }, debounceMs)
    return () => window.clearTimeout(timer)
  }, [assess, available, debounceMs, triggerKey, identity, api])

  const setItem = useCallback((calculator: string, key: string, value: ClinicalScoreValue) => {
    const snapshot = stateRef.current
    const target = snapshot?.cards.find(card => card.card.calculator === calculator)
    if (!snapshot || !target || target.values[key] === value) return
    void calculate(snapshot.runId, target, { ...target.values, [key]: value })
  }, [calculate])

  const sendFeedback = useCallback(async (calculator: string, input: ScoreFeedbackInput = {}) => {
    const snapshot = stateRef.current
    const target = snapshot?.cards.find(card => card.card.calculator === calculator)
    if (!snapshot?.runId || !target) return false
    const captured = { api: session.current.api, identity: session.current.identity }
    const runId = snapshot.runId
    const written = target.written || input.writtenToRecord === true
    const reason = input.reason === undefined ? target.reason : input.reason ?? undefined
    const reasonNote = input.reasonNote === undefined ? target.reasonNote : input.reasonNote ?? undefined
    const body: Omit<ClinicalScoreFeedbackRequest, 'commandId'> = {
      calculator, finalItems: target.values, modifiedItems: modifiedScoreItems(target),
      finalScore: target.card.score ?? null, writtenToRecord: written,
      noAnticoagulationReason: calculator === 'cha2ds2_va' ? reason ?? null : null,
      reasonNote: calculator === 'cha2ds2_va' && reason ? reasonNote?.trim() || null : null,
    }
    // The same content always reuses its command so a retry stays idempotent on the server.
    const key = JSON.stringify([runId, body])
    const previous = commands.current.get(calculator)
    const commandId = previous?.key === key ? previous.commandId : globalThis.crypto.randomUUID()
    commands.current.set(calculator, { key, commandId })
    updateCard(captured, runId, calculator, card => ({ ...card, written, writtenLine: input.writtenLine ?? card.writtenLine, reason, reasonNote,
      feedbackBusy: true, feedbackError: '' }))
    try {
      await captured.api.clinicalAi.clinicalScoreFeedback(session.current.encounterId, runId, { commandId, ...body })
      updateCard(captured, runId, calculator, card => ({ ...card, feedbackBusy: false }))
      return isCurrent(captured)
    } catch (failure) {
      if (errorCode(failure) === 'CLINICAL_SCORE_COMMAND_CONFLICT') commands.current.delete(calculator)
      updateCard(captured, runId, calculator, card => ({ ...card, feedbackBusy: false,
        feedbackError: `评分反馈未确认：${errorMessage(failure)}` }))
      return false
    }
  }, [isCurrent, updateCard])

  return {
    available,
    runId: current?.runId ?? null,
    cards: current?.cards ?? [],
    assessing: assessing === identity,
    error: error?.identity === identity ? error.message : '',
    reassess: assess,
    setItem,
    sendFeedback,
  }
}
