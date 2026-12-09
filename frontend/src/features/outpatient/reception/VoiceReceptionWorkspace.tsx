import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQueries, useQuery } from '@tanstack/react-query'
import { IconAlertTriangle, IconInfoCircle, IconSquare, IconSquareCheckFilled } from '@tabler/icons-react'
import type { ClinicalAiDraftContext, ClinicalAiSuggestion, ReceptionSceneType } from '../../../shared/api/clinicalAiApi'
import type { DiagnosticReport } from '../../../shared/api/diagnosticsApi'
import type { AllergyIntolerance } from '../../../shared/api/residentsApi'
import type { BodyProfile, DentalDentition } from '../../../shared/clinical/medical-diagrams'
import { age } from '../../../shared/format'
import type { Encounter } from '../../../shared/model'
import { errorMessage, type RhnApi } from '../../../shared/rhnApi'
import { useContextSession } from '../../../shared/clinical/useContextSession'
import {
  Alert,
  AnchoredPanel,
  Button,
  EmptyState,
  Icon,
  Panel,
  PanelHead,
  SearchField,
  SegmentedControl,
  StatusBadge,
  Tag,
} from '../../../shared/ui'
import { speechRecognitionConstructor, type BrowserSpeechRecognition } from '../../../shared/utils/speechRecognition'
import {
  clinicalAiContextFingerprint,
  clinicalAiDraftInput,
  type ClinicalAiDraftRequest,
} from '../ai/aiDraftAdapter'
import { assessReceptionScene } from '../ai/receptionSceneAssessment'
import { isVoiceReplayEnabled, useBailianRealtimeSpeech } from '../ai/useBailianRealtimeSpeech'
import { outpatientReportQueries } from '../outpatientReportQueries'
import type { AiOrderReviewCommand } from '../orders/orderDraftTypes'
import type { VitalsSummary } from '../waiting/queueTypes'
import { DigitalTwinStage } from './DigitalTwinStage'
import { formatElapsedDuration } from './ReceptionElapsedBadge'
import {
  VoiceReceptionHeaderActions,
  VoiceReceptionHeaderSupport,
} from './VoiceReceptionHeaderControls'
import {
  applyAiSuggestionToState,
  applyConfirmedLateralityToState,
  applyUtteranceToState,
  buildRealGuardrails,
  extractLateralityInfo,
  hasClinicalInputForAutoAi,
  rebuildVoiceTurns,
  recommendedBodyLayerForFindings,
} from './voiceReceptionEngine'
import type {
  ConfirmedLaterality,
  TwinFocusMode,
  VoiceDialogueSummaryItem,
  VoiceDirectWriteBackSummary,
  VoiceReceptionState,
  VoiceSpeaker,
} from './voiceReceptionTypes'
import { executeDirectVoiceWriteBack } from './voiceWriteBack'
import { VoiceReceptionSessionProvider, useVoiceSession } from './VoiceReceptionSessionProvider'
import { VoiceTranscriptEditor, voiceSpeakerLabel } from './VoiceTranscriptEditor'
import { VoiceRecordDraftDialog } from './VoiceRecordDraftDialog'
import {
  VoiceMicrophoneSettings,
  preferredAutoListen,
  preferredMicrophone,
  saveAutoListenPreference,
} from './VoiceMicrophoneSettings'
import './voice-reception.css'

const DEFAULT_AI_DEBOUNCE_MS = 3500
const MANUAL_AI_DEBOUNCE_CAP_MS = 1200
const FINALIZE_AI_DEBOUNCE_CAP_MS = 500
const MIN_AI_FIRST_CHARS_MANUAL = 4
const MIN_AI_DELTA_CHARS_MANUAL = 6
const MIN_AI_FIRST_CHARS_LIVE = 20
const MIN_AI_DELTA_CHARS_LIVE = 30
const DevVoiceReplayPanel = lazy(() => import('../../../dev/VoiceReceptionReplayPanel'))

function VoiceReceptionWorkspaceContent({
  encounter,
  departmentName,
  residentGender,
  residentBirthDate,
  allergies,
  historyEncounters = [],
  api,
  aiContext,
  busy,
  aiDebounceMs = DEFAULT_AI_DEBOUNCE_MS,
  headerSupportHost,
  headerActionsHost,
  onApplyDraft,
  onApplyOrderReview,
  onExitToStandard,
  onCompletedWriteBack,
}: {
  encounter: Encounter
  departmentName?: string
  residentGender?: string | null
  residentBirthDate?: string | null
  triageVitals?: VitalsSummary | null
  allergies: AllergyIntolerance[]
  historyEncounters?: Encounter[]
  api: RhnApi
  aiContext: ClinicalAiDraftContext | null
  busy: boolean
  /** 自动语音推理防抖窗口（毫秒），默认 1200ms 聚合连续短句 */
  aiDebounceMs?: number
  /** 患者上下文栏右侧状态区挂载节点（由 PatientWorkspace 传入以替代独占控制栏） */
  headerSupportHost?: HTMLElement | null
  /** 患者上下文栏右侧操作按钮区挂载节点 */
  headerActionsHost?: HTMLElement | null
  onApplyDraft: (request: ClinicalAiDraftRequest) => void
  onApplyOrderReview: (command: AiOrderReviewCommand) => void
  onExitToStandard: () => void
  onCompletedWriteBack: (summary: VoiceDirectWriteBackSummary) => void
}) {
  const patientAge = residentBirthDate ? age(residentBirthDate) : undefined
  const bodyProfile: BodyProfile =
    typeof patientAge === 'number' && patientAge <= 14
      ? 'child'
      : residentGender === '2'
        ? 'female'
        : 'male'
  const defaultDentition: DentalDentition =
    typeof patientAge === 'number' && patientAge <= 6
      ? 'primary'
      : typeof patientAge === 'number' && patientAge <= 12
        ? 'mixed'
        : 'permanent'

  const session = useVoiceSession()!
  const { state, setState, bodyLayer, setBodyLayer, draftUtterance, setDraftUtterance } = session
  const clientSession = useContextSession(api)
  const receptionIdentity = `${clientSession}:${session.key}`
  const identityRef = useRef(receptionIdentity)
  identityRef.current = receptionIdentity
  const [editingTurnId, setEditingTurnId] = useState<string | null>(null)
  const [recordEditorOpen, setRecordEditorOpen] = useState(false)
  const [microphoneId, setMicrophoneId] = useState(preferredMicrophone)
  const [autoListen, setAutoListen] = useState(preferredAutoListen)
  const [aiSyncing, setAiSyncing] = useState(false)
  const [aiError, setAiError] = useState('')
  const [completing, setCompleting] = useState(false)
  const [statusError, setStatusError] = useState('')
  const [speechInterim, setSpeechInterim] = useState('')
  const [browserListening, setBrowserListening] = useState(false)
  const [latestSuggestion, setLatestSuggestion] = useState<ClinicalAiSuggestion | null>(null)
  const [sceneOverride, setSceneOverride] = useState<ReceptionSceneType | null>(null)
  const [dentition, setDentition] = useState<DentalDentition>(defaultDentition)
  const [replayResetSignal, setReplayResetSignal] = useState(0)
  const [guardrailsOpen, setGuardrailsOpen] = useState(false)
  const [dialogueView, setDialogueView] = useState<'SUMMARY' | 'RAW'>('SUMMARY')
  const [expandedSummaryIds, setExpandedSummaryIds] = useState<Record<string, boolean>>({})
  const [dialogueSummarizing, setDialogueSummarizing] = useState(false)
  const timelineFeedRef = useRef<HTMLDivElement | null>(null)
  const guardrailAnchorRef = useRef<HTMLDivElement | null>(null)
  const announcedCriticalIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    setDentition(defaultDentition)
  }, [defaultDentition])

  const canQueryReports = typeof api.diagnostics?.reportsByEncounter === 'function'
  const reportQueries = useQueries({
    queries: canQueryReports ? outpatientReportQueries(api, encounter, historyEncounters) : [],
  })
  const reportDataKey = JSON.stringify(reportQueries.map((query) => query.isSuccess && !query.isFetching ? query.data : []))
  const diagnosticReports = useMemo(() => JSON.parse(reportDataKey).flat() as DiagnosticReport[], [reportDataKey])
  const sceneAssessment = useMemo(() => assessReceptionScene({
    encounter,
    historyEncounters,
    diagnosticReports,
    currentDraft: {
      ...(aiContext ?? {}),
      chiefComplaint: state.structuredDraft.chiefComplaint || aiContext?.chiefComplaint,
      presentIllness: state.structuredDraft.presentIllness || aiContext?.presentIllness,
      medicalHistory: state.structuredDraft.medicalHistory || aiContext?.medicalHistory,
    },
  }), [encounter, historyEncounters, diagnosticReports, aiContext,
    state.structuredDraft.chiefComplaint, state.structuredDraft.presentIllness, state.structuredDraft.medicalHistory])
  const effectiveScene: ReceptionSceneType = sceneOverride ?? sceneAssessment.scene

  const stateRef = useRef(state)
  stateRef.current = state
  const browserRecognitionRef = useRef<BrowserSpeechRecognition | null>(null)
  const startedAtRef = useRef(session.startedAt)
  const aiDebounceTimerRef = useRef<number | null>(null)
  const aiAbortRef = useRef<AbortController | null>(null)
  const aiQueuedFollowUpRef = useRef(false)
  const aiGenerationRef = useRef(0)
  const lastAnalyzedCharsRef = useRef(0)
  const latestSuggestionRef = useRef(latestSuggestion)
  const completingRef = useRef(false)
  const writeBackAbortRef = useRef<AbortController | null>(null)
  const latestContextRef = useRef(aiContext)
  latestContextRef.current = aiContext
  const analyzedTranscriptRef = useRef('')
  const bailianStateRef = useRef<'idle' | 'starting' | 'recording' | 'finishing'>('idle')
  const prevBailianStateRef = useRef<'idle' | 'starting' | 'recording' | 'finishing'>('idle')
  const summaryTimerRef = useRef<number | null>(null)
  const summaryAbortRef = useRef<AbortController | null>(null)
  const summaryQueuedRef = useRef(false)
  const summaryGenerationRef = useRef(0)
  const summarizedTurnIdsRef = useRef<Set<string>>(
    new Set((state.dialogueSummaries ?? []).flatMap((item) => item.sourceTurnIds)),
  )
  const summarySeqRef = useRef(state.dialogueSummaries?.length ?? 0)
  const transcriptKey = (turns: VoiceReceptionState['turns']) => JSON.stringify(turns.map(t => [t.id, t.speaker, t.text]))

  const cancelPendingDialogueSummary = useCallback(() => {
    if (summaryTimerRef.current !== null) {
      window.clearTimeout(summaryTimerRef.current)
      summaryTimerRef.current = null
    }
    summaryQueuedRef.current = false
    summaryAbortRef.current?.abort()
    summaryAbortRef.current = null
    summaryGenerationRef.current += 1
    setDialogueSummarizing(false)
  }, [])

  const cancelPendingAi = useCallback(() => {
    if (aiDebounceTimerRef.current !== null) {
      window.clearTimeout(aiDebounceTimerRef.current)
      aiDebounceTimerRef.current = null
    }
    aiQueuedFollowUpRef.current = false
    aiAbortRef.current?.abort()
    aiAbortRef.current = null
    aiGenerationRef.current += 1
    setAiSyncing(false)
    cancelPendingDialogueSummary()
  }, [cancelPendingDialogueSummary])

  const capabilities = useQuery({
    queryKey: ['clinical-ai-capabilities'],
    queryFn: () => api.clinicalAi.capabilities(),
    staleTime: 60 * 1000,
  })

  // 切换患者时重置问诊状态并中断在途 AI/语音任务
  const lastEncounterRef = useRef(encounter.id)
  const lastReceptionRef = useRef(receptionIdentity)
  useEffect(() => {
    if (lastReceptionRef.current === receptionIdentity) return
    lastReceptionRef.current = receptionIdentity
    lastEncounterRef.current = encounter.id
    cancelPendingAi()
    writeBackAbortRef.current?.abort()
    browserRecognitionRef.current?.stop()
    browserRecognitionRef.current = null
    setBrowserListening(false)
    startedAtRef.current = session.startedAt
    lastAnalyzedCharsRef.current = 0
    analyzedTranscriptRef.current = ''
    setLatestSuggestion(null)
    latestSuggestionRef.current = null
    setSceneOverride(null)
    setDentition(defaultDentition)
    completingRef.current = false
    setCompleting(false)
    setEditingTurnId(null)
    setRecordEditorOpen(false)
    setGuardrailsOpen(false)
    setExpandedSummaryIds({})
    summarizedTurnIdsRef.current = new Set((session.state.dialogueSummaries ?? []).flatMap((item) => item.sourceTurnIds))
    summarySeqRef.current = session.state.dialogueSummaries?.length ?? 0
    announcedCriticalIdsRef.current.clear()
    setAiError('')
    setStatusError('')
    setSpeechInterim('')
  }, [encounter, departmentName, allergies, aiContext, cancelPendingAi, session.startedAt, session.state.dialogueSummaries, receptionIdentity, defaultDentition])

  // 离开页面或卸载时停止浏览器语音捕获与在途 AI 推理
  useEffect(() => {
    return () => {
      cancelPendingAi()
      writeBackAbortRef.current?.abort()
      const recognition = browserRecognitionRef.current
      browserRecognitionRef.current = null
      try {
        recognition?.stop()
      } catch {
        // ignore cleanup error
      }
    }
  }, [cancelPendingAi])

  const runRealAiReasoning = useCallback(
    async (turnsSnapshot: VoiceReceptionState['turns']) => {
      if (!capabilities.data?.available || !aiContext) {
        return false
      }
      if (!turnsSnapshot.length && !Object.values(stateRef.current.structuredDraft).some(value => value.trim())) {
        return false
      }
      if (aiDebounceTimerRef.current !== null) {
        window.clearTimeout(aiDebounceTimerRef.current)
        aiDebounceTimerRef.current = null
      }
      aiQueuedFollowUpRef.current = false
      aiAbortRef.current?.abort()
      const controller = new AbortController()
      aiAbortRef.current = controller
      const requestGen = ++aiGenerationRef.current
      let shouldFollowUp = false

      setAiSyncing(true)
      setAiError('')
      setStatusError('')
      try {
        const current = stateRef.current
        const baseTranscript = turnsSnapshot
          .map((t) => `${voiceSpeakerLabel(t.speaker)}${t.kind === 'QUESTION' ? '（提问）' : ''}：${t.text}`)
          .join('\n')
        const confirmedLabel = current.confirmedLaterality === 'left'
          ? '左侧'
          : current.confirmedLaterality === 'right'
            ? '右侧'
            : current.confirmedLaterality === 'bilateral'
              ? '双侧'
              : ''
        const transcriptText = confirmedLabel
          ? [baseTranscript, `接诊医师（核对确认）：本次患侧已确认为${confirmedLabel}，请以${confirmedLabel}为准生成主诉、现病史与检查部位。`]
              .filter(Boolean)
              .join('\n')
          : baseTranscript
        const baseDraft = clinicalAiDraftInput(aiContext)
        const hasSceneContext = sceneAssessment.matchedConditions.length > 0 || sceneAssessment.selectedReportIds.length > 0
        const suggestion = await api.clinicalAi.generate(
          encounter.id,
          {
            receptionScene: effectiveScene,
            ...(hasSceneContext ? {
              receptionSceneContext: {
                selectedConditions: sceneAssessment.matchedConditions,
                selectedReportIds: sceneAssessment.selectedReportIds,
              },
            } : {}),
            clientContextFingerprint: clinicalAiContextFingerprint(aiContext),
            voiceTranscript: transcriptText || undefined,
            draft: {
              ...baseDraft,
              ...current.structuredDraft,
              chiefComplaint: current.structuredDraft.chiefComplaint || baseDraft.chiefComplaint,
              presentIllness: current.structuredDraft.presentIllness || baseDraft.presentIllness,
              physicalExam: current.structuredDraft.physicalExam || baseDraft.physicalExam,
              allergyHistory: current.structuredDraft.allergyHistory || baseDraft.allergyHistory,
              ...(typeof current.vitals.temperature === 'number' ? { temperature: current.vitals.temperature } : {}),
              ...(typeof current.vitals.pulseRate === 'number' ? { pulseRate: current.vitals.pulseRate } : {}),
              ...(typeof current.vitals.oxygenSaturation === 'number'
                ? { oxygenSaturation: current.vitals.oxygenSaturation }
                : {}),
              ...(typeof current.vitals.systolic === 'number' ? { systolic: current.vitals.systolic } : {}),
              ...(typeof current.vitals.diastolic === 'number' ? { diastolic: current.vitals.diastolic } : {}),
            },
          },
          controller.signal
        )
        if (controller.signal.aborted || requestGen !== aiGenerationRef.current || identityRef.current !== receptionIdentity) {
          return false
        }
        lastAnalyzedCharsRef.current = turnsSnapshot.reduce((sum, t) => sum + t.text.length, 0)
        analyzedTranscriptRef.current = transcriptKey(turnsSnapshot)
        setLatestSuggestion(suggestion)
        latestSuggestionRef.current = suggestion
        const next = applyAiSuggestionToState({
          current: stateRef.current,
          suggestion,
          allergies,
          bodyProfile,
          defaultDentition,
        })
        stateRef.current = next
        setState(next)
        const targetLayer = recommendedBodyLayerForFindings(suggestion.anatomyFindings) ?? next.recommendedBodyLayer
        if (targetLayer) setBodyLayer(targetLayer)
        if (next.recommendedDentition) setDentition(next.recommendedDentition)
        const currentTurns = stateRef.current.turns
        const hasUnanalyzedTurns = transcriptKey(currentTurns) !== analyzedTranscriptRef.current
        const totalChars = currentTurns.reduce((sum, t) => sum + t.text.length, 0)
        const deltaChars = totalChars - lastAnalyzedCharsRef.current
        const speechState = bailianStateRef.current
        const liveNeedsFollowUp = speechState === 'recording'
          ? deltaChars >= MIN_AI_DELTA_CHARS_LIVE
          : speechState === 'idle'
        shouldFollowUp = aiQueuedFollowUpRef.current && hasUnanalyzedTurns && liveNeedsFollowUp
        return true
      } catch (error) {
        if ((error as Error)?.name === 'AbortError' || controller.signal.aborted) {
          return false
        }
        const message = error instanceof Error ? error.message : errorMessage(error)
        const resolved = message && message !== '操作失败，请稍后重试'
          ? message
          : '临床 AI 实时分析失败，已保留已捕获对话与生命体征。'
        setAiError(resolved)
        setStatusError(resolved)
        return false
      } finally {
        if (aiAbortRef.current === controller) {
          aiAbortRef.current = null
          setAiSyncing(false)
          if (shouldFollowUp && !completingRef.current && identityRef.current === receptionIdentity) {
            aiQueuedFollowUpRef.current = false
            const followUpDelay = bailianStateRef.current === 'idle'
              ? Math.min(aiDebounceMs, FINALIZE_AI_DEBOUNCE_CAP_MS)
              : aiDebounceMs
            aiDebounceTimerRef.current = window.setTimeout(() => {
              aiDebounceTimerRef.current = null
              void runRealAiReasoning(stateRef.current.turns)
            }, followUpDelay)
          }
        }
      }
    },
    [api, encounter.id, aiContext, capabilities.data?.available, allergies, receptionIdentity, setState,
      setBodyLayer, effectiveScene, sceneAssessment.matchedConditions, sceneAssessment.selectedReportIds,
      aiDebounceMs, bodyProfile, defaultDentition]
  )

  const scheduleAiReasoning = useCallback(
    (turnsSnapshot: VoiceReceptionState['turns'], source: 'live' | 'manual' | 'finalize' = 'manual') => {
      if (!capabilities.data?.available || !aiContext) return
      if (!hasClinicalInputForAutoAi(turnsSnapshot, stateRef.current.structuredDraft)) return
      if (source === 'live' && bailianStateRef.current === 'finishing') {
        // ASR 正在排空收齐尾句：先挂起，待切换回 idle 后合并为最终定稿推理
        aiQueuedFollowUpRef.current = true
        return
      }
      const totalChars = turnsSnapshot.reduce((sum, t) => sum + t.text.length, 0)
      const deltaChars = totalChars - lastAnalyzedCharsRef.current
      if (source !== 'finalize') {
        const minFirst = source === 'live' ? MIN_AI_FIRST_CHARS_LIVE : MIN_AI_FIRST_CHARS_MANUAL
        const minDelta = source === 'live' ? MIN_AI_DELTA_CHARS_LIVE : MIN_AI_DELTA_CHARS_MANUAL
        if (totalChars < minFirst) return
        if (lastAnalyzedCharsRef.current > 0 && deltaChars < minDelta) return
      } else if (transcriptKey(turnsSnapshot) === analyzedTranscriptRef.current) {
        return
      }

      // Single-flight trailing throttle: let an active live request finish instead of aborting every sentence.
      if (aiAbortRef.current) {
        aiQueuedFollowUpRef.current = true
        return
      }
      if (aiDebounceTimerRef.current !== null) {
        window.clearTimeout(aiDebounceTimerRef.current)
      }
      const delay = source === 'finalize'
        ? Math.min(aiDebounceMs, FINALIZE_AI_DEBOUNCE_CAP_MS)
        : source === 'manual'
          ? Math.min(aiDebounceMs, MANUAL_AI_DEBOUNCE_CAP_MS)
          : aiDebounceMs
      aiDebounceTimerRef.current = window.setTimeout(() => {
        aiDebounceTimerRef.current = null
        void runRealAiReasoning(stateRef.current.turns)
      }, delay)
    },
    [capabilities.data?.available, aiContext, aiDebounceMs, runRealAiReasoning]
  )

  const runDialogueSummary = useCallback(async () => {
    if (!capabilities.data?.available || typeof api.clinicalAi.summarizeDialogue !== 'function') return
    if (completingRef.current) return
    const currentTurns = stateRef.current.turns
    const unsummarized = currentTurns.filter(
      (turn) => turn.kind !== 'QUESTION' && !summarizedTurnIdsRef.current.has(turn.id),
    )
    if (unsummarized.length === 0) return

    const batch = unsummarized.slice(0, 12)
    const existingSummaries = stateRef.current.dialogueSummaries ?? []
    const contextTurns = existingSummaries.length > 0
      ? existingSummaries.slice(-2).map((item) => ({
          id: item.id,
          speaker: item.speaker,
          text: item.summary,
          timestamp: item.timestamp,
        }))
      : currentTurns
          .filter((turn) => turn.kind !== 'QUESTION' && summarizedTurnIdsRef.current.has(turn.id))
          .slice(-2)
          .map((turn) => ({
            id: turn.id,
            speaker: turn.speaker,
            text: turn.text,
            timestamp: turn.timestamp,
          }))

    const controller = new AbortController()
    const requestIdentity = receptionIdentity
    const generation = ++summaryGenerationRef.current
    summaryAbortRef.current = controller
    summaryQueuedRef.current = false
    setDialogueSummarizing(true)

    try {
      const response = await api.clinicalAi.summarizeDialogue(
        encounter.id,
        {
          contextTurns,
          newTurns: batch.map((turn) => ({
            id: turn.id,
            speaker: turn.speaker,
            text: turn.text,
            timestamp: turn.timestamp,
          })),
        },
        controller.signal,
      )
      if (controller.signal.aborted || identityRef.current !== requestIdentity || summaryGenerationRef.current !== generation) {
        return
      }
      const turnById = new Map(batch.map((turn) => [turn.id, turn]))
      batch.forEach((turn) => summarizedTurnIdsRef.current.add(turn.id))
      const appended: VoiceDialogueSummaryItem[] = (response.items ?? [])
        .filter((item) => item.summary.trim().length > 0)
        .map((item) => {
          const validIds = (item.sourceTurnIds ?? []).filter((id) => turnById.has(id))
          const sourceTurnIds = validIds.length > 0 ? validIds : batch.map((turn) => turn.id)
          const timestamp = item.timestamp || turnById.get(sourceTurnIds[0])?.timestamp || batch[0].timestamp
          return {
            id: `sum-${++summarySeqRef.current}`,
            speaker: item.speaker,
            summary: item.summary.trim(),
            sourceTurnIds,
            timestamp,
          }
        })
      if (appended.length > 0) {
        setState((prev) => {
          const next = { ...prev, dialogueSummaries: [...(prev.dialogueSummaries ?? []), ...appended] }
          stateRef.current = next
          return next
        })
      }
    } catch {
      // 要点整理失败时静默保留原始转写兜底，不阻塞接诊流程
    } finally {
      if (summaryAbortRef.current === controller) {
        summaryAbortRef.current = null
        setDialogueSummarizing(false)
        const hasMore = stateRef.current.turns.some(
          (turn) => turn.kind !== 'QUESTION' && !summarizedTurnIdsRef.current.has(turn.id),
        )
        if ((summaryQueuedRef.current || hasMore) && !completingRef.current && identityRef.current === requestIdentity) {
          summaryQueuedRef.current = false
          summaryTimerRef.current = window.setTimeout(() => {
            summaryTimerRef.current = null
            void runDialogueSummary()
          }, Math.min(aiDebounceMs, 450))
        }
      }
    }
  }, [api.clinicalAi, capabilities.data?.available, encounter.id, receptionIdentity, setState, aiDebounceMs])

  const scheduleDialogueSummary = useCallback(() => {
    if (!capabilities.data?.available || typeof api.clinicalAi.summarizeDialogue !== 'function') return
    if (summaryAbortRef.current) {
      summaryQueuedRef.current = true
      return
    }
    if (summaryTimerRef.current !== null) {
      window.clearTimeout(summaryTimerRef.current)
    }
    summaryTimerRef.current = window.setTimeout(() => {
      summaryTimerRef.current = null
      void runDialogueSummary()
    }, Math.min(aiDebounceMs, 450))
  }, [api.clinicalAi, capabilities.data?.available, aiDebounceMs, runDialogueSummary])

  const handleRecognizedUtterance = useCallback(
    (text: string, speaker: VoiceSpeaker, source: 'live' | 'manual' = 'manual') => {
      if (!text.trim()) return
      const elapsed = Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000))
      const next = applyUtteranceToState({
        current: stateRef.current,
        text,
        speaker,
        encounter,
        departmentName,
        allergies,
        timestampLabel: formatElapsedDuration(elapsed),
        bodyProfile,
        defaultDentition,
      })
      stateRef.current = next
      setState(next)
      if (next.recommendedBodyLayer) setBodyLayer(next.recommendedBodyLayer)
      if (next.recommendedDentition) setDentition(next.recommendedDentition)
      if (next.turns.length > 0) {
        scheduleAiReasoning(next.turns, source)
        scheduleDialogueSummary()
      }
    },
    [encounter, departmentName, allergies, scheduleAiReasoning, scheduleDialogueSummary, setState, bodyProfile, defaultDentition, setBodyLayer]
  )

  const { state: bailianState, toggle: toggleBailianSpeech, supported: bailianSupported, getInputLevel,
    source: speechSource, startReplay, pause: pauseReplay, stop: stopBailianSpeech, getReplayPosition,
    replayMuted, toggleReplayMute } =
    useBailianRealtimeSpeech(
      api,
      encounter.id,
      (text, isFinal) => {
        if (!text.trim()) {
          if (!isFinal) setSpeechInterim('')
          return
        }
        if (isFinal) {
          setSpeechInterim('')
          handleRecognizedUtterance(text, 'UNKNOWN', 'live')
        } else {
          setSpeechInterim(text)
        }
      },
      (errMsg) => setStatusError(errMsg),
      microphoneId,
    )

  const bailianAvailable = Boolean(bailianSupported && capabilities.data?.features?.includes('REALTIME_SPEECH'))
  const webSpeechAvailable = Boolean(speechRecognitionConstructor())
  const anySpeechSupported = bailianAvailable || webSpeechAvailable

  useEffect(() => {
    const prev = prevBailianStateRef.current
    bailianStateRef.current = bailianState
    prevBailianStateRef.current = bailianState
    if ((prev === 'recording' || prev === 'finishing') && bailianState === 'idle' && !completingRef.current) {
      const turns = stateRef.current.turns
      if (turns.length > 0 && transcriptKey(turns) !== analyzedTranscriptRef.current) {
        scheduleAiReasoning(turns, 'finalize')
      }
    }
  }, [bailianState, scheduleAiReasoning])

  const startSpeech = () => {
    if (bailianAvailable) {
      if (bailianState === 'idle') {
        void toggleBailianSpeech()
      }
      return
    }
    if (browserRecognitionRef.current) return
    const SpeechRecognition = speechRecognitionConstructor()
    if (!SpeechRecognition) {
      setStatusError('当前浏览器不支持麦克风实时听写，请使用 Chrome/Edge 或直接在下方输入医患陈述。')
      return
    }
    try {
      const recognition = new SpeechRecognition()
      const ownsRecognition = () => browserRecognitionRef.current === recognition && identityRef.current === receptionIdentity
      const finalIndexes = new Set<number>()
      recognition.continuous = true
      recognition.interimResults = true
      recognition.lang = 'zh-CN'
      recognition.maxAlternatives = 1

      recognition.onstart = () => {
        if (!ownsRecognition()) return
        setBrowserListening(true)
        setStatusError('')
      }
      recognition.onresult = (event) => {
        if (!ownsRecognition()) return
        let finalChunk = ''
        let interimChunk = ''
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          const res = event.results[i]
          if (res.isFinal) {
            if (finalIndexes.has(i)) continue
            finalIndexes.add(i)
            finalChunk += res[0]?.transcript || ''
          } else {
            interimChunk += res[0]?.transcript || ''
          }
        }
        if (finalChunk.trim()) {
          setSpeechInterim('')
          handleRecognizedUtterance(finalChunk.trim(), 'UNKNOWN', 'live')
        } else {
          setSpeechInterim(interimChunk)
        }
      }
      recognition.onerror = (event) => {
        if (!ownsRecognition()) return
        if (event.error !== 'no-speech') {
          setStatusError(
            event.error === 'not-allowed'
              ? '请在浏览器地址栏授予麦克风权限后再试'
              : `语音识别提示：${event.error}`
          )
        }
      }
      recognition.onend = () => {
        if (!ownsRecognition()) return
        browserRecognitionRef.current = null
        setBrowserListening(false)
        setSpeechInterim('')
      }
      browserRecognitionRef.current = recognition
      recognition.start()
      setBrowserListening(true)
    } catch {
      setBrowserListening(false)
      setStatusError('启动实时语音识别失败，请检查麦克风权限或直接在下方输入。')
    }
  }

  const toggleSpeech = () => {
    if (bailianAvailable) {
      void toggleBailianSpeech()
      return
    }
    if (browserRecognitionRef.current) {
      browserRecognitionRef.current?.stop()
      return
    }
    startSpeech()
  }

  const handleAutoListenChange = useCallback((enabled: boolean) => {
    setAutoListen(enabled)
    saveAutoListenPreference(enabled)
  }, [])

  const handleAppendUtterance = (speaker: VoiceSpeaker) => {
    const text = draftUtterance.trim()
    if (!text) return
    setDraftUtterance('')
    handleRecognizedUtterance(text, speaker)
  }

  const handleSetPrimaryDiagnosis = (dxId: string) => {
    setState((prev) => {
      const target = prev.differentials.find((item) => item.id === dxId)
      if (!target) return prev
      const rest = prev.differentials.filter((item) => item.id !== dxId)
      return {
        ...prev,
        differentials: [{ ...target, adopted: true, selectionChanged: true }, ...rest],
      }
    })
  }

  const handleFinishAndWriteBack = async () => {
    if (completingRef.current || busy || bailianState !== 'idle' || browserRecognitionRef.current) return
    if (!aiContext || aiContext.busy || aiContext.encounterId !== encounter.id || aiContext.residentId !== encounter.residentId) {
      setStatusError('当前就诊草稿尚未就绪，请稍候重试。')
      return
    }
    if (draftUtterance.trim()) {
      setStatusError('下方还有未加入对话的内容，请先记为患者口述或医生查体后再回填。')
      return
    }
    completingRef.current = true
    cancelPendingAi()
    setCompleting(true)
    setStatusError('')
    const finishIdentity = receptionIdentity
    try {
      const turns = stateRef.current.turns
      if (capabilities.data?.available && aiContext && transcriptKey(turns) !== analyzedTranscriptRef.current) {
        // Include the final short correction even when it is below the live debounce threshold.
        if (!await runRealAiReasoning(turns)) return
      }
      if (identityRef.current !== finishIdentity) return
      const controller = new AbortController()
      writeBackAbortRef.current = controller
      const summary = await executeDirectVoiceWriteBack({
        api,
        encounter,
        state: stateRef.current,
        aiContext: latestContextRef.current,
        suggestion: latestSuggestionRef.current,
        applyDraft: onApplyDraft,
        applyOrderReview: onApplyOrderReview,
        signal: controller.signal,
      })
      if (controller.signal.aborted || identityRef.current !== finishIdentity) return
      if (summary.orderFailure) {
        setStatusError(`病历草稿已接收；医嘱尚未全部带入：${summary.orderFailure}。会话已保留，可重试回填。`)
        return
      }
      session.clear()
      onCompletedWriteBack(summary)
    } catch (error) {
      if (identityRef.current === finishIdentity && !writeBackAbortRef.current?.signal.aborted) {
        const message = error instanceof Error ? error.message : errorMessage(error)
        setStatusError(message && message !== '操作失败，请稍后重试' ? message : '回写医生站时出现异常，请重试。')
      }
    } finally {
      if (identityRef.current === finishIdentity) {
        completingRef.current = false
        setCompleting(false)
      }
    }
  }

  const handleStopReplay = useCallback(() => {
    stopBailianSpeech()
    setReplayResetSignal((n) => n + 1)
  }, [stopBailianSpeech])

  const handleDiscardAndExit = useCallback(() => {
    cancelPendingAi()
    writeBackAbortRef.current?.abort()
    if (bailianState !== 'idle') {
      stopBailianSpeech()
    }
    if (browserRecognitionRef.current) {
      const recognition = browserRecognitionRef.current
      browserRecognitionRef.current = null
      try {
        recognition.stop()
      } catch {
        // ignore stop error during discard
      }
    }
    setBrowserListening(false)
    setSpeechInterim('')
    setLatestSuggestion(null)
    latestSuggestionRef.current = null
    lastAnalyzedCharsRef.current = 0
    analyzedTranscriptRef.current = ''
    setReplayResetSignal((n) => n + 1)
    setStatusError('')
    setAiError('')
    session.clear()
    onExitToStandard()
  }, [bailianState, cancelPendingAi, onExitToStandard, session, stopBailianSpeech])

  useEffect(() => {
    const el = timelineFeedRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
    }
  }, [state.turns.length, state.dialogueSummaries?.length, dialogueView])

  useEffect(() => {
    if (state.guardrails.length === 0) {
      setGuardrailsOpen(false)
      return
    }
    const freshCritical = state.guardrails.find(
      (g) => g.severity === 'CRITICAL' && !announcedCriticalIdsRef.current.has(g.id),
    )
    if (freshCritical) {
      announcedCriticalIdsRef.current.add(freshCritical.id)
      setStatusError(`${freshCritical.title}：${freshCritical.detail}`)
    }
  }, [state.guardrails])

  const highestGuardrailSeverity = state.guardrails.some((g) => g.severity === 'CRITICAL')
    ? 'critical'
    : state.guardrails.some((g) => g.severity === 'WARNING')
      ? 'warning'
      : 'info'

  const listening = bailianState === 'recording' || browserListening
  const editing = Boolean(editingTurnId || recordEditorOpen)
  const speechActive = bailianState !== 'idle' || browserListening
  const startSpeechRef = useRef(startSpeech)
  startSpeechRef.current = startSpeech
  const autoStartAttemptedRef = useRef<string | null>(null)

  useEffect(() => {
    if (capabilities.isPending) return
    if (autoStartAttemptedRef.current === receptionIdentity) return
    autoStartAttemptedRef.current = receptionIdentity
    if (!autoListen || !anySpeechSupported || editing || completing || busy || speechActive) return
    startSpeechRef.current()
  }, [receptionIdentity, capabilities.isPending, autoListen, anySpeechSupported, editing, completing, busy, speechActive])

  const handleConfirmLaterality = useCallback(
    (side: ConfirmedLaterality) => {
      const next = applyConfirmedLateralityToState({
        current: stateRef.current,
        laterality: side,
        allergies,
        aiAlerts: latestSuggestionRef.current?.safetyAlerts,
      })
      stateRef.current = next
      setState(next)
      const draftLaterality = extractLateralityInfo(
        [next.structuredDraft.chiefComplaint, next.structuredDraft.presentIllness].filter(Boolean).join('。'),
      ).laterality
      if (draftLaterality !== side && capabilities.data?.available && aiContext && !editing && !completing) {
        analyzedTranscriptRef.current = ''
        void runRealAiReasoning(next.turns)
      }
    },
    [allergies, capabilities.data?.available, aiContext, editing, completing, runRealAiReasoning, setState],
  )

  const handleResetLateralityConfirmation = useCallback(() => {
    const next = applyConfirmedLateralityToState({
      current: stateRef.current,
      laterality: undefined,
      allergies,
      aiAlerts: latestSuggestionRef.current?.safetyAlerts,
    })
    stateRef.current = next
    setState(next)
  }, [allergies, setState])

  const hasLateralityConflict = state.guardrails.some((g) => g.id === 'guard-laterality-conflict')
  const confirmedLateralityText = state.confirmedLaterality === 'left'
    ? '左侧'
    : state.confirmedLaterality === 'right'
      ? '右侧'
      : state.confirmedLaterality === 'bilateral'
        ? '双侧'
        : ''

  const canEditSource = !completing && !speechActive
  const adoptedCount = state.differentials.filter((d) => d.adopted).length
  const primaryAdoptedId = state.differentials.find((d) => d.adopted)?.id
  const checkedOrderCount = state.orders.filter((o) => o.checked).length
  const hasPromptInput = state.turns.length > 0 || Object.values(state.structuredDraft).some(value => value.trim())
  const hasAnyCapturedData =
    hasPromptInput ||
    state.protectedFields.some(field => field in state.structuredDraft) ||
    Boolean(latestSuggestion)

  const headerSupportNode = (
    <VoiceReceptionHeaderSupport
      listening={listening}
      anySpeechSupported={anySpeechSupported}
      speechBusy={editing || completing || speechSource === 'replay' || bailianState === 'starting' || bailianState === 'finishing'}
      autoListen={autoListen}
      onAutoListenChange={handleAutoListenChange}
      replaying={speechSource === 'replay'}
      replayFinishing={speechSource === 'replay' && bailianState === 'finishing'}
      onToggleSpeech={toggleSpeech}
      onPauseReplay={pauseReplay}
      onStopReplay={handleStopReplay}
    />
  )

  const headerActionsNode = (
    <VoiceReceptionHeaderActions
      hasAnyCapturedData={hasAnyCapturedData}
      confirmDiscard={hasAnyCapturedData}
      completing={completing}
      speechActive={bailianState !== 'idle' || browserListening}
      busy={editing || busy || !aiContext || aiContext.busy}
      onExitToStandard={handleDiscardAndExit}
      onFinishAndWriteBack={() => void handleFinishAndWriteBack()}
    />
  )

  const mountInHeader = Boolean(headerSupportHost && headerActionsHost)

  return (
    <section className="voice-reception-shell" aria-label="智能语音接诊工作台" data-testid="voice-reception-workspace">
      {mountInHeader && headerSupportHost && createPortal(headerSupportNode, headerSupportHost)}
      {mountInHeader && headerActionsHost && createPortal(headerActionsNode, headerActionsHost)}

      {!mountInHeader && (
        <div className="voice-inline-fallback-bar">
          {headerSupportNode}
          {headerActionsNode}
        </div>
      )}

      {statusError && (
        <Alert tone="warning" onDismiss={() => setStatusError('')}>
          {statusError}
        </Alert>
      )}
      {session.storageError && <Alert tone="warning">{session.storageError}</Alert>}

      <div className="voice-workbench-grid">
        <div className="voice-left-column">
          <DigitalTwinStage
            state={state}
            bodyProfile={bodyProfile}
            bodyLayer={bodyLayer}
            dentition={dentition}
            defaultDentition={defaultDentition}
            onChangeTwinMode={(mode: TwinFocusMode) => setState((prev) => ({ ...prev, twinMode: mode }))}
            onDentitionChange={setDentition}
            onSelectPart={(partId) => setState((prev) => ({ ...prev, selectedPartId: partId }))}
            onSelectTooth={(toothId) => setState((prev) => ({ ...prev, selectedToothId: toothId }))}
            onViewChange={({ layer }) => setBodyLayer(layer)}
          />
        </div>

        <div className="voice-right-column">
          <Panel className="voice-reasoning-panel">
            <PanelHead
              level="section"
              title="AI 诊断与病历摘要"
              meta={aiSyncing
                ? <StatusBadge tone="info">实时分析中…</StatusBadge>
                : aiError
                  ? <StatusBadge tone="warning">分析失败</StatusBadge>
                  : adoptedCount > 0 ? `已选 ${adoptedCount} 项` : '待形成'}
              actions={
                <div className="voice-panel-actions">
                  {state.guardrails.length > 0 && (
                    <div ref={guardrailAnchorRef} className="voice-guardrail-anchor">
                      <Button
                        size="sm"
                        variant="text"
                        className="voice-guardrail-trigger"
                        aria-label={`临床提醒（${state.guardrails.length} 条）`}
                        title={`查看 ${state.guardrails.length} 条临床提醒`}
                        aria-pressed={guardrailsOpen}
                        onClick={() => setGuardrailsOpen((prev) => !prev)}
                      >
                        <span className={`voice-guardrail-pill is-${highestGuardrailSeverity}`}>
                          {highestGuardrailSeverity === 'info'
                            ? <IconInfoCircle size={14} stroke={2} aria-hidden="true" />
                            : <IconAlertTriangle size={14} stroke={2} aria-hidden="true" />}
                          <span className="voice-guardrail-pill__count">{state.guardrails.length}</span>
                        </span>
                      </Button>
                    </div>
                  )}
                  <SegmentedControl
                    label="接诊场景切换"
                    value={effectiveScene}
                    onChange={(next) => {
                      setSceneOverride(next as ReceptionSceneType)
                      analyzedTranscriptRef.current = ''
                      if (!editing && hasPromptInput) {
                        void runRealAiReasoning(stateRef.current.turns)
                      }
                    }}
                    items={[
                      { value: 'FIRST_VISIT', label: '初诊' },
                      { value: 'CHRONIC_REFILL', label: '慢病配药' },
                      { value: 'REPORT_FOLLOW_UP', label: '报告回诊' },
                    ]}
                  />
                  <Button
                    size="sm"
                    variant="text"
                    disabled={editing || completing || !capabilities.data?.available || !hasPromptInput}
                    title="基于当前对话与场景重新生成临床 AI 推理建议"
                    onClick={() => { if (!editing) void runRealAiReasoning(state.turns) }}
                  >
                    <Icon name="refresh" />
                    {aiError ? '重试分析' : '重新分析'}
                  </Button>
                </div>
              }
            />
            {guardrailsOpen && state.guardrails.length > 0 && (
              <AnchoredPanel
                className="voice-guardrail-popover-portal"
                anchorRect={guardrailAnchorRef.current?.getBoundingClientRect() ?? null}
                anchorElement={guardrailAnchorRef.current}
                onClose={() => setGuardrailsOpen(false)}
                label="临床提醒列表"
                width={400}
              >
                <Panel className="voice-guardrail-popover">
                  <PanelHead
                    level="section"
                    title={`临床提醒（${state.guardrails.length}）`}
                    actions={
                      <Button variant="text" size="sm" aria-label="关闭提醒" onClick={() => setGuardrailsOpen(false)}>
                        <Icon name="close" />
                      </Button>
                    }
                  />
                  <div className="voice-guardrail-popover__list">
                    {state.guardrails.map((g) => (
                      <div key={g.id} className="voice-guardrail-popover__item">
                        <div className="voice-guardrail-popover__head">
                          <StatusBadge tone={g.severity === 'CRITICAL' ? 'danger' : g.severity === 'WARNING' ? 'warning' : 'info'}>
                            {g.severity === 'CRITICAL' ? '高危' : g.severity === 'WARNING' ? '注意' : '提示'}
                          </StatusBadge>
                          <strong>{g.title}</strong>
                        </div>
                        <p>{g.detail}</p>
                        {g.id === 'guard-laterality-conflict' && (
                          <div className="voice-laterality-actions">
                            <Button size="sm" variant="secondary" disabled={completing} onClick={() => handleConfirmLaterality('left')}>
                              确认左侧
                            </Button>
                            <Button size="sm" variant="secondary" disabled={completing} onClick={() => handleConfirmLaterality('right')}>
                              确认右侧
                            </Button>
                            <Button size="sm" variant="secondary" disabled={completing} onClick={() => handleConfirmLaterality('bilateral')}>
                              双侧
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </Panel>
              </AnchoredPanel>
            )}
            <div className="voice-reasoning-body">
              <div className="voice-chief-card">
                <div className="voice-chief-head">
                  <span className="voice-chief-label">主诉</span>
                  <strong>{state.structuredDraft.chiefComplaint || '等待捕获患者主诉…'}</strong>
                  <Button
                    size="sm"
                    variant="text"
                    className="voice-chief-edit"
                    disabled={!canEditSource}
                    title={speechActive ? '请先暂停拾音后编辑病历草稿' : '查看、修改或保护病历字段'}
                    onClick={() => { cancelPendingAi(); setRecordEditorOpen(true) }}
                  >
                    编辑病历草稿
                  </Button>
                </div>
                {state.structuredDraft.presentIllness && (
                  <p className="voice-record-brief" title={state.structuredDraft.presentIllness}>
                    <strong>现病史：</strong>{state.structuredDraft.presentIllness}
                  </p>
                )}
                {hasLateralityConflict && (
                  <div className="voice-laterality-bar is-conflict" role="group" aria-label="患侧歧义快捷确认">
                    <IconAlertTriangle size={14} stroke={2} aria-hidden="true" className="voice-laterality-bar__icon" />
                    <span className="voice-laterality-bar__text">对话先后提及左/右侧，请快捷确认患侧：</span>
                    <div className="voice-laterality-actions">
                      <Button size="sm" variant="secondary" disabled={completing} onClick={() => handleConfirmLaterality('left')}>
                        左侧
                      </Button>
                      <Button size="sm" variant="secondary" disabled={completing} onClick={() => handleConfirmLaterality('right')}>
                        右侧
                      </Button>
                      <Button size="sm" variant="secondary" disabled={completing} onClick={() => handleConfirmLaterality('bilateral')}>
                        双侧
                      </Button>
                    </div>
                  </div>
                )}
                {!hasLateralityConflict && confirmedLateralityText && (
                  <div className="voice-laterality-bar is-confirmed">
                    <Tag tone="success">{`已确认患侧：${confirmedLateralityText}`}</Tag>
                    <Button size="sm" variant="text" disabled={completing} onClick={handleResetLateralityConfirmation}>
                      重选
                    </Button>
                  </div>
                )}
                {state.structuredDraft.physicalExam && (
                  <p className="voice-record-brief" title={state.structuredDraft.physicalExam}>
                    <strong>查体：</strong>{state.structuredDraft.physicalExam}
                  </p>
                )}
              </div>

              {state.differentials.length > 0 ? (
                <div className="voice-diff-list">
                  {state.differentials.map((dx) => (
                    <div key={dx.id} className={`voice-diff-item ${dx.adopted ? 'is-adopted' : ''}`}>
                      <div className="voice-diff-main">
                        <Button
                          size="sm"
                          variant="text"
                          className={`voice-select-toggle ${dx.adopted ? 'is-selected' : ''}`}
                          aria-pressed={dx.adopted}
                          disabled={completing}
                          onClick={() =>
                            setState((prev) => ({
                              ...prev,
                              differentials: prev.differentials.map((item) =>
                                item.id === dx.id ? { ...item, adopted: !item.adopted, selectionChanged: true } : item
                              ),
                            }))
                          }
                        >
                          {dx.adopted
                            ? <IconSquareCheckFilled size={16} className="voice-select-icon is-checked" aria-hidden="true" />
                            : <IconSquare size={16} stroke={1.7} className="voice-select-icon" aria-hidden="true" />}
                          <span className="voice-select-label">{dx.display}</span>
                        </Button>
                        <span className="voice-diff-code">{dx.code}</span>
                        {dx.adopted && dx.id === primaryAdoptedId && <Tag tone="info">主诊断</Tag>}
                        {dx.adopted && dx.id !== primaryAdoptedId && (
                          <Button size="sm" variant="text" disabled={completing}
                            onClick={() => handleSetPrimaryDiagnosis(dx.id)}>
                            设为主诊断
                          </Button>
                        )}
                        {dx.probability != null && (
                          <span className="voice-diff-prob" title={`AI 参考置信度 ${dx.probability}%`}>
                            {`${dx.probability}%`}
                          </span>
                        )}
                      </div>
                      {dx.evidence.length > 0 && (
                        <p className="voice-diff-rationale" title={dx.evidence.join('；')}>
                          {dx.evidence.join('；')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="voice-empty-hint">
                  记录患者症状并触发临床 AI 分析后，此处展示鉴别诊断供勾选采纳。
                </div>
              )}
            </div>
            {state.followUps.length > 0 && (
              <div className="voice-followups" aria-label="建议追问参考">
                <div className="voice-followups__head">
                  <Tag tone="info">建议追问</Tag>
                </div>
                <div className="voice-followups__list">
                  {state.followUps.map((f) => (
                    <span key={f.id} className="voice-followup-item" title={f.question}>
                      {f.question}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </Panel>

          <Panel className={`voice-orders-panel ${state.orders.length === 0 ? 'is-empty' : ''}`.trim()}>
            <PanelHead
              level="section"
              title="推荐处置与检查"
              meta={checkedOrderCount > 0 ? `已选 ${checkedOrderCount} 项` : '待生成'}
            />
            <div className="voice-orders-body">
              {state.orders.length > 0 ? (
                state.orders.map((order) => (
                  <div key={order.id} className={`voice-order-card ${order.checked ? 'is-checked' : ''}`}>
                    <div className="voice-order-top">
                      <div className="voice-order-title-group">
                        <Button
                          size="sm"
                          variant="text"
                          className={`voice-select-toggle ${order.checked ? 'is-selected' : ''}`}
                          aria-pressed={order.checked}
                          disabled={completing}
                          onClick={() =>
                            setState((prev) => ({
                              ...prev,
                              orders: prev.orders.map((o) =>
                                o.id === order.id ? { ...o, checked: !o.checked } : o
                              ),
                            }))
                          }
                        >
                          {order.checked
                            ? <IconSquareCheckFilled size={16} className="voice-select-icon is-checked" aria-hidden="true" />
                            : <IconSquare size={16} stroke={1.7} className="voice-select-icon" aria-hidden="true" />}
                          <span className="voice-select-label">{order.title}</span>
                        </Button>
                        {order.siteSummary && (
                          <Tag
                            tone={
                              order.resolvedRecommendation?.examinationSites?.resolution === 'UNRESOLVED'
                              || order.resolvedRecommendation?.examinationSites?.resolution === 'PARTIAL'
                                ? 'warning'
                                : 'info'
                            }
                          >
                            {order.siteSummary}
                          </Tag>
                        )}
                      </div>
                      <span className={`voice-order-kind is-${order.kind.toLowerCase()}`}>
                        {order.categoryLabel}
                      </span>
                    </div>
                    <p className="voice-order-rationale" title={order.rationale}>{order.rationale}</p>
                  </div>
                ))
              ) : (
                <div className="voice-empty-hint">
                  AI 分析完成后将自动匹配院内检查、检验与用药推荐供勾选。
                </div>
              )}
            </div>
          </Panel>

          <Panel className="voice-timeline-panel">
            <PanelHead
              level="section"
              title="实时问诊对话"
              meta={
                listening && speechInterim
                  ? `实时识别：${speechInterim}`
                  : dialogueView === 'SUMMARY' && (state.dialogueSummaries?.length ?? 0) > 0
                    ? `${state.dialogueSummaries?.length ?? 0} 条要点 · ${state.turns.length} 条原话`
                    : `${state.turns.length} 条`
              }
              actions={(
                <div className="voice-panel-actions">
                  <SegmentedControl
                    label="对话视图切换"
                    value={dialogueView}
                    onChange={(next) => setDialogueView(next as 'SUMMARY' | 'RAW')}
                    items={[
                      { value: 'SUMMARY', label: '对话要点' },
                      { value: 'RAW', label: '原始转写' },
                    ]}
                  />
                  {bailianAvailable && isVoiceReplayEnabled() && (
                    <Suspense fallback={null}>
                      <DevVoiceReplayPanel
                        state={bailianState}
                        source={speechSource}
                        disabled={editing || completing || busy || browserListening}
                        onStart={startReplay}
                        onPause={pauseReplay}
                        onStop={handleStopReplay}
                        getPosition={getReplayPosition}
                        resetSignal={replayResetSignal}
                        muted={replayMuted}
                        onToggleMute={toggleReplayMute}
                      />
                    </Suspense>
                  )}
                  {bailianAvailable && (
                    <VoiceMicrophoneSettings
                      value={microphoneId}
                      onChange={setMicrophoneId}
                      active={speechActive}
                      getInputLevel={getInputLevel}
                      autoListen={autoListen}
                      onAutoListenChange={handleAutoListenChange}
                    />
                  )}
                </div>
              )}
            />
            <div ref={timelineFeedRef} className="voice-timeline-feed">
              {state.turns.length === 0 ? (
                <EmptyState
                  size="compact"
                  icon="mic"
                  title="暂无实时对话记录"
                  copy="请点击右上角「开始拾音」，或在下方补充患者口述或查体信息（如：咳嗽三天伴发热 38.2℃）。"
                />
              ) : dialogueView === 'SUMMARY' ? (
                <>
                  {(state.dialogueSummaries ?? []).map((item) => {
                    const linkedTurns = item.sourceTurnIds
                      .map((id) => state.turns.find((t) => t.id === id))
                      .filter((t): t is NonNullable<typeof t> => Boolean(t))
                    const expanded = Boolean(expandedSummaryIds[item.id])
                    return (
                      <div key={item.id} className={`voice-summary-item is-${item.speaker.toLowerCase()}`}>
                        <div className={`voice-turn-row is-${item.speaker.toLowerCase()}`}>
                          <span className="voice-turn-time">{item.timestamp}</span>
                          {item.speaker === 'UNKNOWN' ? (
                            <span className="voice-turn-role">未区分</span>
                          ) : (
                            <Tag tone={item.speaker === 'DOCTOR' ? 'info' : 'neutral'}>
                              {voiceSpeakerLabel(item.speaker)}
                            </Tag>
                          )}
                          <div className="voice-turn-content">
                            <span className="voice-turn-text">{item.summary}</span>
                          </div>
                          {linkedTurns.length > 0 && (
                            <Button
                              size="sm"
                              variant="text"
                              className="voice-turn-edit"
                              aria-expanded={expanded}
                              onClick={() =>
                                setExpandedSummaryIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                              }
                            >
                              {expanded ? '收起' : '原话'}
                            </Button>
                          )}
                        </div>
                        {expanded && linkedTurns.length > 0 && (
                          <div className="voice-summary-sources">
                            {linkedTurns.map((sourceTurn) => {
                              const turnIndex = state.turns.findIndex((t) => t.id === sourceTurn.id)
                              return (
                                <div key={sourceTurn.id} className="voice-summary-source-row">
                                  <span className="voice-turn-time">{sourceTurn.timestamp}</span>
                                  <span className="voice-summary-source-text">{sourceTurn.text}</span>
                                  <Button
                                    size="sm"
                                    variant="text"
                                    className="voice-turn-edit"
                                    disabled={!canEditSource}
                                    aria-label={`修订第 ${turnIndex + 1} 条转写`}
                                    onClick={() => { cancelPendingAi(); setEditingTurnId(sourceTurn.id) }}
                                  >
                                    修订
                                  </Button>
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )
                  })}
                  {state.turns
                    .filter((turn) => !summarizedTurnIdsRef.current.has(turn.id))
                    .map((turn) => {
                      const turnIndex = state.turns.findIndex((t) => t.id === turn.id)
                      return (
                        <div
                          key={turn.id}
                          className={`voice-turn-row is-${turn.speaker.toLowerCase()}${dialogueSummarizing ? ' is-pending' : ''}`}
                        >
                          <span className="voice-turn-time">{turn.timestamp}</span>
                          {turn.speaker === 'UNKNOWN' ? (
                            <span className="voice-turn-role">未区分</span>
                          ) : (
                            <Tag tone={turn.speaker === 'DOCTOR' ? 'info' : 'neutral'}>
                              {voiceSpeakerLabel(turn.speaker)}
                            </Tag>
                          )}
                          <div className="voice-turn-content">
                            <span className="voice-turn-text">{turn.text}</span>
                            {dialogueSummarizing && (
                              <span className="voice-turn-tags">
                                <Tag tone="neutral">整理中</Tag>
                              </span>
                            )}
                            {!dialogueSummarizing && turn.tags && turn.tags.length > 0 && (
                              <span className="voice-turn-tags">
                                {turn.tags.map((tag) => (
                                  <Tag key={tag} tone={tag.includes('过敏') ? 'danger' : 'info'}>
                                    {tag}
                                  </Tag>
                                ))}
                              </span>
                            )}
                          </div>
                          <Button
                            size="sm"
                            variant="text"
                            className="voice-turn-edit"
                            disabled={!canEditSource}
                            aria-label={`修订第 ${turnIndex + 1} 条转写`}
                            onClick={() => { cancelPendingAi(); setEditingTurnId(turn.id) }}
                          >
                            修订
                          </Button>
                        </div>
                      )
                    })}
                </>
              ) : (
                state.turns.map((turn, idx) => (
                  <div key={turn.id} className={`voice-turn-row is-${turn.speaker.toLowerCase()}`}>
                    <span className="voice-turn-time">{turn.timestamp}</span>
                    {turn.speaker === 'UNKNOWN' ? (
                      <span className="voice-turn-role">未区分</span>
                    ) : (
                      <Tag tone={turn.speaker === 'DOCTOR' ? 'info' : 'neutral'}>
                        {voiceSpeakerLabel(turn.speaker)}
                      </Tag>
                    )}
                    <div className="voice-turn-content">
                      <span className="voice-turn-text">{turn.text}</span>
                      {turn.tags && turn.tags.length > 0 && (
                        <span className="voice-turn-tags">
                          {turn.tags.map((tag) => (
                            <Tag key={tag} tone={tag.includes('过敏') ? 'danger' : 'info'}>
                              {tag}
                            </Tag>
                          ))}
                        </span>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="text"
                      className="voice-turn-edit"
                      disabled={!canEditSource}
                      aria-label={`修订第 ${idx + 1} 条转写`}
                      onClick={() => { cancelPendingAi(); setEditingTurnId(turn.id) }}
                    >
                      修订
                    </Button>
                  </div>
                ))
              )}
            </div>
            <div className="voice-utterance-composer">
              <div className="voice-utterance-field">
                <SearchField
                  size="sm"
                  label="录入或补充实时口述"
                  placeholder="输入实际对话内容（如：咳黄痰两天，体温38.5度，血压135/85）"
                  value={draftUtterance}
                  disabled={completing}
                  onChange={setDraftUtterance}
                  onClear={() => setDraftUtterance('')}
                />
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={completing || !draftUtterance.trim()}
                onClick={() => handleAppendUtterance('PATIENT')}
              >
                记为患者口述
              </Button>
              <Button
                size="sm"
                variant="text"
                disabled={completing || !draftUtterance.trim()}
                onClick={() => handleAppendUtterance('DOCTOR')}
              >
                记为医生查体
              </Button>
            </div>
          </Panel>
        </div>
      </div>
      {editingTurnId && state.turns.find(turn => turn.id === editingTurnId) && <VoiceTranscriptEditor
        turn={state.turns.find(turn => turn.id === editingTurnId)!}
        onClose={() => setEditingTurnId(null)}
        onSave={(text, speaker) => {
          cancelPendingAi()
          const turns = stateRef.current.turns.map(turn => turn.id === editingTurnId
            ? { ...turn, text, speaker, kind: speaker === 'DOCTOR' ? turn.kind : undefined } : turn)
          const editedIdx = turns.findIndex((t) => t.id === editingTurnId)
          const invalidatedTurnIds = new Set(editedIdx >= 0 ? turns.slice(editedIdx).map((t) => t.id) : [editingTurnId])
          const keptSummaries = (stateRef.current.dialogueSummaries ?? []).filter(
            (item) => !item.sourceTurnIds.some((id) => invalidatedTurnIds.has(id)),
          )
          summarizedTurnIdsRef.current = new Set(keptSummaries.flatMap((item) => item.sourceTurnIds))
          const rebuilt = rebuildVoiceTurns({ initial: session.initial, current: stateRef.current, turns,
            encounter, departmentName, allergies, bodyProfile, defaultDentition })
          const next = { ...rebuilt, dialogueSummaries: keptSummaries }
          stateRef.current = next; setState(next)
          if (next.recommendedBodyLayer) setBodyLayer(next.recommendedBodyLayer)
          if (next.recommendedDentition) setDentition(next.recommendedDentition)
          lastAnalyzedCharsRef.current = 0; analyzedTranscriptRef.current = ''
          latestSuggestionRef.current = null; setLatestSuggestion(null)
          setEditingTurnId(null)
          scheduleAiReasoning(next.turns)
          scheduleDialogueSummary()
        }} />}
      {recordEditorOpen && <VoiceRecordDraftDialog state={state} onClose={() => setRecordEditorOpen(false)}
        onSave={(structuredDraft, vitals, protectedFields) => {
          const next = {
            ...stateRef.current,
            structuredDraft,
            vitals,
            protectedFields,
            guardrails: buildRealGuardrails({
              allergies,
              vitals,
              turns: stateRef.current.turns,
              aiAlerts: latestSuggestionRef.current?.safetyAlerts,
              confirmedLaterality: stateRef.current.confirmedLaterality,
            }),
          }
          stateRef.current = next; setState(next)
          analyzedTranscriptRef.current = ''
          setRecordEditorOpen(false)
        }} />}
    </section>
  )
}

export function VoiceReceptionWorkspace(props: Parameters<typeof VoiceReceptionWorkspaceContent>[0]) {
  const session = useVoiceSession()
  return session ? <VoiceReceptionWorkspaceContent {...props} /> :
    <VoiceReceptionSessionProvider {...props}><VoiceReceptionWorkspaceContent {...props} /></VoiceReceptionSessionProvider>
}
