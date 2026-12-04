import { useContextSession } from '../../../shared/clinical/useContextSession'
import { useFocusLayout } from '../../../shared/hooks/focusLayout'
import { signClinicalDocument } from "../record/clinicalDocumentWorkflow";
import { useClinicalDocumentSession } from "../record/useClinicalDocumentSession";
import { completeEncounter } from "../record/completeEncounter";
import { createCompletionBillingWriter } from "../record/completionBillingWrites";
import { completionModeKey, requireCompletionMode, confirmCompletionFacts } from "../record/completionFacts";
import type { ClinicalAiFieldStream } from "../../../shared/api/clinicalAiStream";
import { OutpatientDiagnosticResults } from "../OutpatientDiagnosticResults";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClinicalContext } from "../../../shared/clinical/workContext";
import type { ClinicalDocument } from "../../../shared/api/clinicalDocumentsApi";
import type { ClinicalAiDraftContext, ClinicalScoreCode } from "../../../shared/api/clinicalAiApi";
import type { CompleteEncounterInput } from "../../../shared/api/encountersApi";
import type { TerminateEncounterInput } from "../../../shared/api/outpatientFlowApi";
import { type PrepareAiPlan } from "../record/useAiPlanApplication";
import type { Encounter, Resident } from "../../../shared/model";
import { age } from "../../../shared/format";
import { encounterStatusPresentation } from "../../../shared/presentation";
import { errorMessage, type RhnApi } from "../../../shared/rhnApi";
import { Alert, Button, Dialog, EmptyState, Icon, LoadingState, ActionMenu, ObjectContextBar, PanelHead, StatusBadge, Tooltip } from "../../../shared/ui";
import { type AiOrderReviewCommand } from "../UnifiedOrderListEditor";
import type { ClinicalAiSurfaceRefs } from "../ai/ClinicalAiInlineWorkspace";
import { type ClinicalAiDraftRequest } from "../ai/aiDraftAdapter";
import { QueueCapsuleBar } from "../waiting/QueueCapsuleBar";
import { QueuePeekDrawer } from "../waiting/QueuePeekDrawer";
import type { EnhancedQueueItem } from "../waiting/queueTypes";
import type { OrderSetPreselect, TemplatePurpose } from '../templates/templateLibrary'
import { type QueueCommand, type WorkTool, type HistoryCopyDraft, type EncounterDraftState, emptyDraftState, type GuardedPatientAction, commandCode, draftStateLabels, AllergyContextValue, toggleTool, toolLabel, ToolButton } from './workstationShared'
import { ClinicalRecordPanel } from '../record/ClinicalRecordPanel'
import { MedicalKnowledgePanel } from '../ai/MedicalKnowledgePanel'
import { HistoryPanel } from '../history/HistoryPanel'
import { AllergySafetyPanel } from '../record/AllergySafetyPanel'
import { ReferralCoordinationPanel } from '../referrals/ReferralCoordination'
import { InpatientAppointmentPanel } from './InpatientAppointmentPanel'
import { EncounterPrintPanel, BatchPrintDialog } from '../printing/EncounterPrintPanel'
import { EncounterCompletionDialog } from '../record/EncounterCompletionDialog'
import { bloodPressureMissing, useBloodPressureRequirement } from '../bloodPressurePolicy'
import { EncounterCancelCompletionDialog, EncounterSuspendDialog, EncounterTerminationDialog } from './EncounterFlowDialogs'
import { ReceptionModeSwitcher } from '../reception/ReceptionModeSwitcher'
import { VoiceReceptionWorkspace } from '../reception/VoiceReceptionWorkspace'
import { VoiceReceptionSessionProvider } from '../reception/VoiceReceptionSessionProvider'
import { voiceSpeakerLabel } from '../reception/VoiceTranscriptEditor'
import type { ReceptionMode, VoiceDialogueTurn } from '../reception/voiceReceptionTypes'

export const ClinicalAiAssistantPanel = lazy(() => import('../ai/ClinicalAiAssistantPanel')
  .then((module) => ({ default: module.ClinicalAiAssistantPanel })))

export function PatientContextIdentifier({ label, value }: { label: string; value: string }) {
  const [notice, setNotice] = useState('')
  useEffect(() => setNotice(''), [value])
  return <Tooltip content={notice || `${value}；点击复制`}>
    <Button variant="text" size="sm" className="doctor-context-identifier" aria-label={`复制${label} ${value}`}
      onClick={() => {
        void (async () => {
          try { await navigator.clipboard.writeText(value); setNotice('已复制') }
          catch { setNotice(`复制失败，请手动复制：${value}`) }
        })()
      }}><span>{value}</span><Icon name="copy" /></Button>
  </Tooltip>
}

export function PatientWorkspace({ resident, encounterId, entryIntent, api, clinicalContext, canEdit, onBack, onQueueRefresh,
  enhancedQueueItems = [], callingEnabled = true, onSwitchPatient, onQueueAction, peekDrawerOpen = false, setPeekDrawerOpen }: {
  resident: Resident; encounterId: string | null; api: RhnApi; clinicalContext: ClinicalContext
  entryIntent: 'READ' | 'EDIT'; canEdit: boolean; onBack: () => void; onQueueRefresh: () => Promise<unknown>
  enhancedQueueItems?: EnhancedQueueItem[]
  callingEnabled?: boolean
  onSwitchPatient?: (item: EnhancedQueueItem) => void
  onQueueAction?: (item: EnhancedQueueItem, action: QueueCommand) => Promise<unknown>
  peekDrawerOpen?: boolean
  setPeekDrawerOpen?: (open: boolean) => void
}) {
  // The chart needs the record and orders side by side, so the main navigation folds away while it is open.
  useFocusLayout()
  const [activeTool, setActiveTool] = useState<WorkTool | null>(null)
  const [reportFocus, setReportFocus] = useState<{ encounterId: string; ids: string[] }>()
  const [completionOpen, setCompletionOpen] = useState(false)
  const [suspensionOpen, setSuspensionOpen] = useState(false)
  const [cancelCompletionOpen, setCancelCompletionOpen] = useState(false)
  const [terminationOpen, setTerminationOpen] = useState(false)
  const [receptionMode, setReceptionMode] = useState<ReceptionMode>('STANDARD')
  const [voiceHeaderSupportHost, setVoiceHeaderSupportHost] = useState<HTMLDivElement | null>(null)
  const [voiceHeaderActionsHost, setVoiceHeaderActionsHost] = useState<HTMLDivElement | null>(null)
  const [hasUsedVoiceInSession, setHasUsedVoiceInSession] = useState(false)
  const [completedVoiceTurns, setCompletedVoiceTurns] = useState<VoiceDialogueTurn[]>([])
  const [voiceTranscriptOpen, setVoiceTranscriptOpen] = useState(false)
  const [historyCopy, setHistoryCopy] = useState<HistoryCopyDraft | null>(null)
  const [aiFieldStream, setAiFieldStream] = useState<ClinicalAiFieldStream | null>(null)
  const [aiOrderReview, setAiOrderReview] = useState<AiOrderReviewCommand | null>(null)
  const [existingTreatmentKeys, setExistingTreatmentKeys] = useState<string[]>([])
  const [aiContext, setAiContext] = useState<ClinicalAiDraftContext | null>(null)
  const [aiDraft, setAiDraft] = useState<ClinicalAiDraftRequest | null>(null)
  const aiPlanHandler = useRef<PrepareAiPlan | null>(null)
  const aiTreatmentBatchDiscard = useRef<(() => (() => void) | undefined) | null>(null)
  const registerTreatmentBatchDiscard = useCallback((capture: (() => (() => void) | undefined) | null) => {
    aiTreatmentBatchDiscard.current = capture
  }, [])
  const captureTreatmentBatchDiscard = useCallback(() => aiTreatmentBatchDiscard.current?.(), [])
  const registerAiPlan = useCallback((handler: PrepareAiPlan | null) => { aiPlanHandler.current = handler }, [])
  const prepareAiPlan = useCallback<PrepareAiPlan>(request => {
    if (!aiPlanHandler.current) return Promise.reject(new Error('当前病历编辑器不可用，AI 方案未带入。'))
    return aiPlanHandler.current(request)
  }, [])
  const [aiAdoptionBusy, setAiAdoptionBusy] = useState(false)
  const [aiNote, setAiNote] = useState<HTMLDivElement | null>(null)
  const [aiDiagnoses, setAiDiagnoses] = useState<HTMLDivElement | null>(null)
  const [aiPlans, setAiPlans] = useState<HTMLDivElement | null>(null)
  const [aiDetail, setAiDetail] = useState<HTMLDivElement | null>(null)
  const [aiChiefComplaint, setAiChiefComplaint] = useState<HTMLDivElement | null>(null)
  const [clinicalHints, setClinicalHints] = useState<Record<string, HTMLElement | null>>({})
  const [recommendedPlanId, setRecommendedPlanId] = useState<string>()
  // 统一模板抽屉的打开用途：临床模板工具钮和 AI 推荐为 DIAGNOSIS，病历区为 RECORD，医嘱区为 ORDERS。
  const [templatePurpose, setTemplatePurpose] = useState<TemplatePurpose>('DIAGNOSIS')
  // 医嘱录入框检索选中新医嘱组套时，随用途一并请求抽屉预选该组套（其余入口不带预选）。
  const [templatePreselect, setTemplatePreselect] = useState<OrderSetPreselect>()
  const preselectNonce = useRef(0)
  const openTemplateLibrary = useCallback((purpose: TemplatePurpose, orderSetId?: string) => {
    setTemplatePurpose(purpose)
    setTemplatePreselect(orderSetId ? { id: orderSetId, nonce: ++preselectNonce.current } : undefined)
    setActiveTool('plans')
  }, [])
  const [planTemplateDrawerHost, setPlanTemplateDrawerHost] = useState<HTMLDivElement | null>(null)
  const workspaceDrawerRef = useRef<HTMLElement | null>(null)
  const aiSurfaceRefs = useMemo<ClinicalAiSurfaceRefs>(() => ({
    note: setAiNote, diagnoses: setAiDiagnoses, plans: setAiPlans, chiefComplaint: setAiChiefComplaint,
    clinicalHint: (key, element) => setClinicalHints(current => {
      if ((current[key] ?? null) === element) return current
      if (element) return { ...current, [key]: element }
      const { [key]: _removed, ...rest } = current
      return rest
    }),
  }), [])
  const [draftState, setDraftState] = useState<EncounterDraftState>(emptyDraftState)
  const [currentMedications, setCurrentMedications] = useState<{ encounterId: string; items: ClinicalScoreCode[] } | null>(null)
  const [guardedAction, setGuardedAction] = useState<GuardedPatientAction | null>(null)
  // 切换患者的目标；有未保存草稿时先经 guardedAction 确认，确认后才呼叫（如需）并切换。
  const pendingSwitch = useRef<{ item: EnhancedQueueItem; call: boolean } | null>(null)
  const [editing, setEditing] = useState(false)
  const saveDraftHandlerRef = useRef<(() => Promise<boolean>) | null>(null)
  // Only the button that started a save shows its spinner, so the header never runs two loaders at once.
  const [savingFor, setSavingFor] = useState<GuardedPatientAction | null>(null)
  const [saveDraftNotice, setSaveDraftNotice] = useState<{ message: string; tone?: 'success' | 'error' | 'warning'; id?: number } | null>(null)
  const automaticEntry = useRef<string | null>(null)
  const [resumeCommandCode] = useState(() => commandCode('RESUME', encounterId ?? resident.id))
  const queryClient = useQueryClient()
  const encounters = useQuery({ queryKey: ['doctor-encounters', resident.id], queryFn: () => api.encounters.byResident(resident.id) })
  const allergies = useQuery({ queryKey: ['doctor-allergies', resident.id], queryFn: () => api.residents.allergies(resident.id) })
  const allergyState: ClinicalAiDraftContext['allergyState'] = allergies.isFetching
    ? 'LOADING' : allergies.error ? 'ERROR' : 'READY'
  const encounter = encounters.data?.find((item) => item.id === encounterId)
  const currentEncounterId = encounter?.id
  const handleCurrentMedications = useCallback((items: ClinicalScoreCode[]) => {
    if (currentEncounterId) setCurrentMedications({ encounterId: currentEncounterId, items })
  }, [currentEncounterId])
  useEffect(() => { setRecommendedPlanId(undefined) }, [encounterId])
    ?? encounters.data?.find((item) => ['IN_PROGRESS', 'SUSPENDED', 'REGISTERED'].includes(item.status))
    ?? encounters.data?.[0]
  const currentEnhancedItem = enhancedQueueItems.find((i) => i.residentId === resident.id || i.encounterId === encounter?.id)
  const currentCalledItem = enhancedQueueItems.find((item) => item.status === 'CALLED')
  const documents = useQuery({
    queryKey: ['doctor-document', encounter?.id],
    queryFn: () => api.clinicalDocuments.byEncounter(encounter!.id),
    enabled: Boolean(encounter?.id),
  })
  const patientTriageRecord = useQuery({
    queryKey: ['patient-latest-triage', encounter?.id],
    queryFn: () => api.outpatientTriage.getByEncounter(encounter!.id),
    enabled: Boolean(encounter?.id),
    staleTime: 60 * 1000,
  })
  const effectiveTriageVitals = useMemo(() => {
    if (patientTriageRecord.data) {
      const rec = patientTriageRecord.data
      return {
        systolic: rec.systolic,
        diastolic: rec.diastolic,
        temperature: rec.temperature,
        pulseRate: rec.pulseRate,
        spo2: rec.oxygenSaturation,
        measuredAt: rec.triageTime,
      }
    }
    return currentEnhancedItem?.vitals
  }, [patientTriageRecord.data, currentEnhancedItem?.vitals])
  const outpatientNote = documents.data?.find((item) => item.documentType === 'OUTPATIENT_NOTE' && item.instanceKey === 'DEFAULT')
  const completionConfigurationSession = useContextSession(api)
  const completionModeQuery = useQuery({
    queryKey: ['outpatient-completion-mode', completionConfigurationSession, encounter?.organizationId, encounter?.departmentId],
    queryFn: async () => requireCompletionMode(await api.configuration.resolve<string>(completionModeKey, {
      organizationId: encounter?.organizationId,
      departmentId: encounter?.departmentId,
      moduleCode: 'DOCTOR_WORKSTATION',
    })),
    enabled: Boolean(encounter), retry: false,
    staleTime: 5 * 60 * 1000,
  })
  const completionMode = completionModeQuery.isSuccess && !completionModeQuery.isFetching ? completionModeQuery.data : undefined
  const bloodPressureRequirement = useBloodPressureRequirement(api, encounter?.id ?? '')
  // 与医嘱面板共用缓存：简单模式“保存即生效”，没有单独的开立，诊毕前自动保存。
  const orderingPolicy = useQuery({
    queryKey: ['outpatient-ordering-policy', encounter?.id],
    queryFn: () => api.encounters.orderingPolicy(encounter!.id),
    enabled: Boolean(encounter?.id), staleTime: 5 * 60 * 1000,
  })
  const simpleOrdering = orderingPolicy.data?.reviewMode === 'SIMPLE'
  const unsignedOrderCount = orderingPolicy.data && !simpleOrdering ? draftState.unissuedOrderCount ?? 0 : 0
  const completionBlockers = [
    !encounter?.chiefComplaint && { code: 'CHIEF_COMPLAINT', label: '主诉' },
    !encounter?.diagnoses.some((item) => item.type === 'PRIMARY') && { code: 'PRIMARY_DIAGNOSIS', label: '主要诊断' },
    !outpatientNote && { code: 'OUTPATIENT_NOTE', label: '门诊病历' },
    bloodPressureMissing(bloodPressureRequirement.data, encounter) && { code: 'BLOOD_PRESSURE', label: '血压' },
    unsignedOrderCount > 0 && { code: 'UNSIGNED_ORDERS', label: `存在未签署医嘱 ${unsignedOrderCount} 项` },
  ].filter((item): item is { code: string; label: string } => Boolean(item))
  const hasCompletionBasics = completionBlockers.length === 0
  // Read after an awaited save, when this render's closure still holds the pre-save encounter.
  const completionBlockersRef = useRef(completionBlockers)
  completionBlockersRef.current = completionBlockers
  const readyToComplete = Boolean(completionMode && hasCompletionBasics && (outpatientNote?.status === 'SIGNED'
    || completionMode === 'COMBINED_CONFIRMATION'))
  const captureDocumentSession = useClinicalDocumentSession(api, JSON.stringify([encounter?.id, resident.id,
    clinicalContext.organization.id, clinicalContext.department.id]), canEdit)
  const signNoteMutation = useMutation({
    mutationFn: async () => {
      const assertCurrent = captureDocumentSession()
      const signed = await signClinicalDocument(api.clinicalDocuments, outpatientNote!, assertCurrent)
      return { signed, assertCurrent }
    },
    onSuccess: async ({ signed, assertCurrent }) => {
      assertCurrent()
      queryClient.setQueryData<ClinicalDocument[]>(['doctor-document', signed.encounterId], current =>
        current?.map(item => item.id === signed.id ? signed : item) ?? [signed])
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['doctor-document', encounter?.id] }),
        queryClient.invalidateQueries({ queryKey: ['doctor-encounters', resident.id] }),
        queryClient.invalidateQueries({ queryKey: ['encounters'] }),
      ])
    },
  })
  const draftLabels = draftStateLabels(draftState)
  const hasUnsavedDraft = draftLabels.length > 0
  const hasPendingSave = hasUnsavedDraft || (simpleOrdering && (draftState.unissuedOrderCount ?? 0) > 0)
  useEffect(() => {
    setEditing(false)
    setAiContext(null)
    setAiDraft(null)
    setAiAdoptionBusy(false)
    setActiveTool((current) => current === 'assistant' || current === 'plans' || current === 'allergy' ? null : current)
  }, [encounter?.id])
  useEffect(() => {
    if (outpatientNote?.status === 'SIGNED') {
      setActiveTool((current) => current === 'plans' ? null : current)
    }
  }, [outpatientNote?.status])
  useEffect(() => {
    const drawer = workspaceDrawerRef.current
    if (activeTool !== 'plans' || !drawer) return

    const updateVisibleHeight = () => {
      const availableHeight = Math.max(1, Math.floor(window.innerHeight - drawer.getBoundingClientRect().top - 16))
      drawer.style.setProperty('--doctor-plan-drawer-height', `${availableHeight}px`)
    }
    updateVisibleHeight()
    window.addEventListener('resize', updateVisibleHeight)
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateVisibleHeight)
    if (drawer.parentElement) resizeObserver?.observe(drawer.parentElement)
    return () => {
      window.removeEventListener('resize', updateVisibleHeight)
      resizeObserver?.disconnect()
      drawer.style.removeProperty('--doctor-plan-drawer-height')
    }
  }, [activeTool])
  useEffect(() => {
    if (!hasUnsavedDraft) return
    const preventUnload = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', preventUnload)
    return () => window.removeEventListener('beforeunload', preventUnload)
  }, [hasUnsavedDraft])
  const handleSaveDraft = useCallback(async () => {
    if (saveDraftHandlerRef.current) {
      return saveDraftHandlerRef.current()
    } else {
      setSaveDraftNotice({ message: '病历编辑器尚未就绪，请稍后重试保存', tone: 'error' })
      return false
    }
  }, [])
  const handleRegisterSaveDraft = useCallback((handler: (() => Promise<boolean>) | null) => {
    saveDraftHandlerRef.current = handler
  }, [])
  // 诊毕前的自动保存不单独提示成功或待补录，由诊毕核对给出一条合并提示；保存失败照常提示。
  const quietSaveNoticeRef = useRef(false)
  const handleSaveDraftNotice = useCallback((notice: { message: string; tone?: 'success' | 'error' | 'warning' }) => {
    if (quietSaveNoticeRef.current && notice.tone !== 'error') return
    // The toast's own duration (and its progress bar) decides when it closes; a new notice restarts it.
    setSaveDraftNotice({ ...notice, id: Date.now() })
  }, [])
  const canUseVoiceReception = Boolean(editing && encounter?.status === 'IN_PROGRESS' && outpatientNote?.status !== 'SIGNED')
  const effectiveReceptionMode: ReceptionMode = canUseVoiceReception ? receptionMode : 'STANDARD'
  const updateReceptionMode = useCallback((next: ReceptionMode | ((prev: ReceptionMode) => ReceptionMode)) => {
    setReceptionMode((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next
      if (resolved === 'VOICE') setHasUsedVoiceInSession(true)
      return resolved
    })
  }, [])
  useEffect(() => {
    setReceptionMode('STANDARD')
    setHasUsedVoiceInSession(false)
    setCompletedVoiceTurns([])
    setVoiceTranscriptOpen(false)
  }, [encounter?.id])
  useEffect(() => {
    if (!editing || encounter?.status !== 'IN_PROGRESS') return
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        handleSaveDraft()
      }
      if (e.altKey && e.key.toLowerCase() === 'v' && canUseVoiceReception && effectiveReceptionMode === 'STANDARD') {
        e.preventDefault()
        updateReceptionMode('VOICE')
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [editing, encounter?.status, handleSaveDraft, canUseVoiceReception, effectiveReceptionMode, updateReceptionMode])
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['doctor-encounters', resident.id] }),
      queryClient.invalidateQueries({ queryKey: ['doctor-document', encounter?.id] }),
      queryClient.invalidateQueries({ queryKey: ['doctor-allergies', resident.id] }),
      onQueueRefresh(),
    ])
  }
  const start = useMutation({
    mutationFn: (targetEncounter: Encounter) => api.encounters.start(targetEncounter.id, {
      commandCode: commandCode('START', targetEncounter.id),
      factorResults: { NAME: true, DEMOGRAPHIC_OR_IDENTIFIER: true },
      terminalCode: 'WEB-DOCTOR-WORKSTATION',
      ...(typeof targetEncounter.revision === 'number' ? { expectedRevision: targetEncounter.revision } : {}),
    }),
    onSuccess: async () => { await refresh(); setEditing(true) },
  })
  const [completionBatchPrint, setCompletionBatchPrint] = useState(false)
  const completionBillingWriter = useRef(createCompletionBillingWriter()).current
  const [workstationBatchPrintOpen, setWorkstationBatchPrintOpen] = useState(false)
  const finishCompletion = async ({ completed, assertCurrent }: { completed: Encounter; assertCurrent: () => void }) => {
    assertCurrent()
    queryClient.setQueryData<Encounter[]>(['doctor-encounters', completed.residentId], current =>
      current?.map(item => item.id === completed.id ? completed : item))
    await refresh()
    assertCurrent()
    setCompletionOpen(false)
    if (completionBatchPrint) setWorkstationBatchPrintOpen(true)
    else onBack()
  }
  const complete = useMutation({
    mutationFn: async (input: CompleteEncounterInput) => {
      const assertCurrent = captureDocumentSession()
      await confirmCompletionFacts(api, encounter!, completionMode, assertCurrent)
      const completed = await completeEncounter(api.encounters, encounter!, input, assertCurrent)
      return { completed, assertCurrent }
    },
    onSuccess: finishCompletion,
  })
  const completeWithSignature = useMutation({
    mutationFn: async (input: CompleteEncounterInput) => {
      if (!outpatientNote) throw new Error('请先保存门诊病历')
      const assertCurrent = captureDocumentSession()
      await confirmCompletionFacts(api, encounter!, completionMode, assertCurrent)
      const signedNote = await signClinicalDocument(api.clinicalDocuments, outpatientNote, assertCurrent)
      assertCurrent()
      queryClient.setQueryData<ClinicalDocument[]>(['doctor-document', encounter!.id], current =>
        current?.map(item => item.id === signedNote.id ? signedNote : item) ?? [signedNote])
      const completed = await completeEncounter(api.encounters, encounter!, input, assertCurrent)
      assertCurrent()
      return { completed, assertCurrent }
    },
    onSuccess: finishCompletion,
  })
  const suspend = useMutation({
    mutationFn: (input: { commandCode: string; reason: string }) => api.encounters.suspend(encounter!.id, {
      ...input,
      ...(typeof encounter?.revision === 'number' ? { expectedRevision: encounter.revision } : {}),
    }),
    onSuccess: async () => { setSuspensionOpen(false); await refresh(); onBack() },
  })
  const resume = useMutation({
    mutationFn: () => api.encounters.resume(encounter!.id, {
      commandCode: resumeCommandCode, terminalCode: 'WEB-DOCTOR-WORKSTATION',
      ...(typeof encounter?.revision === 'number' ? { expectedRevision: encounter.revision } : {}),
    }),
    onSuccess: async () => { await refresh(); setEditing(true) },
  })
  const cancelCompletion = useMutation({
    mutationFn: (input: { commandCode: string; reason: string }) => api.encounters.cancelCompletion(encounter!.id, {
      ...input, terminalCode: 'WEB-DOCTOR-WORKSTATION',
      ...(typeof encounter?.revision === 'number' ? { expectedRevision: encounter.revision } : {}),
    }),
    onSuccess: async () => { setCancelCompletionOpen(false); await refresh(); setEditing(true) },
  })
  const terminate = useMutation({
    mutationFn: (input: TerminateEncounterInput) => api.outpatientFlow.terminate(encounter!.id, input),
    onSuccess: async () => { setTerminationOpen(false); await refresh(); onBack() },
  })
  const requestAction = (action: GuardedPatientAction) => {
    if (aiAdoptionBusy) return
    // 简单模式诊毕：未保存内容直接保存并生效，成功后进入诊毕核对；失败原因已在保存提示和医嘱区展示。
    if (action === 'complete' && simpleOrdering && hasPendingSave) { void saveAndContinue(action); return }
    if (hasUnsavedDraft) { setGuardedAction(action); return }
    runAction(action)
  }
  const requestSwitch = (item: EnhancedQueueItem, call: boolean) => {
    pendingSwitch.current = { item, call }
    requestAction('switch')
  }
  const runAction = (action: GuardedPatientAction, savedBeforeAction = false) => {
    setGuardedAction(null)
    if (action === 'switch') {
      const target = pendingSwitch.current
      pendingSwitch.current = null
      if (!target) return
      void (async () => {
        if (target.call) await onQueueAction?.(target.item, 'call')
        onSwitchPatient?.(target.item)
      })()
    }
    if (action === 'queue') onBack()
    if (action === 'suspend') setSuspensionOpen(true)
    if (action === 'complete') {
      // 必填未完成时留在当前页面提示，避免打开诊毕窗口后还要关闭才能修改。
      const blockers = completionBlockersRef.current
      if (!blockers.length) { setCompletionOpen(true); return }
      handleSaveDraftNotice({ message: `${savedBeforeAction ? '门诊病历、诊断与医嘱已保存；' : ''}暂不能诊毕，请先完善：${blockers.map((item) => item.label).join('、')}`, tone: 'warning' })
      // Put the cursor where the doctor has to type, so the missing vital is noticed and filled at once.
      if (blockers.some((item) => item.code === 'BLOOD_PRESSURE')) window.requestAnimationFrame(() => {
        const input = document.getElementById('doctor-vital-systolic')
        if (!(input instanceof HTMLInputElement) || input.disabled) return
        input.scrollIntoView?.({ block: 'center' })
        input.focus()
      })
    }
    if (action === 'terminate') setTerminationOpen(true)
  }
  const saveAndContinue = async (action: GuardedPatientAction) => {
    setSavingFor(action)
    quietSaveNoticeRef.current = action === 'complete'
    try {
      const saved = await handleSaveDraft()
      quietSaveNoticeRef.current = false
      if (saved) runAction(action, true)
    } finally { quietSaveNoticeRef.current = false; setSavingFor(null) }
  }
  const enterEditing = () => {
    if (!encounter || !canEdit) return
    if (encounter.status === 'REGISTERED') { start.mutate(encounter); return }
    if (encounter.status === 'SUSPENDED') { resume.mutate(); return }
    if (encounter.status === 'IN_PROGRESS') setEditing(true)
  }
  useEffect(() => {
    if (!encounter || entryIntent !== 'EDIT' || !canEdit) return
    // StrictMode replays effects in development. Re-apply the local edit state on
    // every replay, while keeping API-backed start/resume commands idempotent.
    // 进入编辑后即视为已消费自动接诊：之后医生主动暂挂时，不能再被本 effect 自动恢复。
    if (encounter.status === 'IN_PROGRESS') { automaticEntry.current = encounter.id; setEditing(true); return }
    if (automaticEntry.current === encounter.id) return
    automaticEntry.current = encounter.id
    if (encounter.status === 'REGISTERED') start.mutate(encounter)
    else if (encounter.status === 'SUSPENDED') resume.mutate()
  }, [canEdit, encounter, entryIntent, resume, start])
  const enterReading = () => {
    setEditing(false)
    setActiveTool((current) => current === 'assistant' || current === 'plans' || current === 'coordination' ? null : current)
  }
  return <section className={`doctor-patient-workspace${effectiveReceptionMode === 'VOICE' ? ' is-voice-reception' : ''}`}>
    {encounter && canUseVoiceReception && effectiveReceptionMode === 'STANDARD' && (
      <ReceptionModeSwitcher
        className="voice-mode-floating-anchor"
        disabled={aiAdoptionBusy}
        transcriptCount={completedVoiceTurns.length}
        onEnterVoice={() => updateReceptionMode('VOICE')}
        onOpenTranscript={() => setVoiceTranscriptOpen(true)}
      />
    )}
    <ObjectContextBar avatar={resident.fullName.slice(-1)} title={resident.fullName}
      description={`${resident.genderText ?? '未知'} · ${age(resident.birthDate)} 岁 · ${resident.maskedNationalId || '无证件标识'}`}
      identityStatus={encounter && <StatusBadge tone={encounterStatusPresentation(encounter.status).tone}>
        {encounterStatusPresentation(encounter.status).label}</StatusBadge>}
      facts={[{ label: '健康档案号', value: <PatientContextIdentifier label="健康档案号" value={resident.healthRecordNo} /> },
        { label: '就诊号', value: encounter ? <PatientContextIdentifier label="就诊号" value={encounter.encounterNo} /> : '无当前就诊' },
        ...(patientTriageRecord.data ? [{
          label: '预检分诊',
          value: (
            <span className="doctor-context-triage">
              <StatusBadge tone={
                patientTriageRecord.data.triageLevel === 'LEVEL_1_CRITICAL' ? 'danger'
                : patientTriageRecord.data.triageLevel === 'LEVEL_2_URGENT' ? 'warning'
                : patientTriageRecord.data.triageLevel === 'LEVEL_3_ROUTINE_URGENT' ? 'info'
                : 'neutral'
              }>
                {patientTriageRecord.data.triageLevel === 'LEVEL_1_CRITICAL' ? '一级·危急'
                : patientTriageRecord.data.triageLevel === 'LEVEL_2_URGENT' ? '二级·急症'
                : patientTriageRecord.data.triageLevel === 'LEVEL_3_ROUTINE_URGENT' ? '三级·急诊'
                : '四级·普通'}
              </StatusBadge>
              {patientTriageRecord.data.fever && <StatusBadge tone="danger">发热</StatusBadge>}
            </span>
          ),
        }] : []),
        { label: '联系电话', value: resident.phone
          ? <PatientContextIdentifier label="联系电话" value={resident.phone} /> : <span className="doctor-context-empty">未登记</span> },
        // 过敏信息是风险提示，放在事实信息之后，与联系人等普通信息分开。
        { label: '过敏信息', value: <AllergyContextValue allergies={allergies.data ?? []}
          loading={allergies.isPending} error={allergies.error} disabled={!encounter}
          onClick={() => setActiveTool(toggleTool(activeTool, 'allergy'))} /> }]}
      support={effectiveReceptionMode === 'VOICE' ? (
        <div ref={setVoiceHeaderSupportHost} className="doctor-context-support voice-header-slot" />
      ) : encounter && enhancedQueueItems.length > 0 ? (
        <div className="doctor-context-support">
          <QueueCapsuleBar
            items={enhancedQueueItems}
            currentEncounterId={encounter.id}
            currentResidentName={resident.fullName}
            canEdit={canEdit}
            callingEnabled={callingEnabled}
            onCallAndEnterNext={(targetItem) => requestSwitch(targetItem, callingEnabled)}
            onRecallCurrent={currentCalledItem && onQueueAction
              ? () => { void onQueueAction(currentCalledItem, 'recall') } : undefined}
            onSkipAndPostpone={currentCalledItem && onQueueAction
              ? () => { void onQueueAction(currentCalledItem, 'miss') } : undefined}
            onSuspendCurrent={() => requestAction('suspend')}
            onOpenPeekDrawer={() => setPeekDrawerOpen?.(true)}
          />
        </div>
      ) : null}
      actions={effectiveReceptionMode === 'VOICE' ? (
        <div ref={setVoiceHeaderActionsHost} className="doctor-context-actions voice-header-slot" />
      ) : <div className="doctor-context-actions">
        {entryIntent === 'READ' && !editing && (
          <Button size="sm" variant="secondary" aria-label="返回患者列表"
            title="退出当前患者并返回患者列表" onClick={() => requestAction('queue')}>
            <Icon name="arrow-left" /><span>返回列表</span>
          </Button>
        )}
        {encounter && <>
          <div className="doctor-context-actions__buttons">
            {encounter.status === 'COMPLETED' && canEdit && (
              <Button size="sm" variant="secondary" disabled={aiAdoptionBusy}
                title="恢复为接诊中，以更正诊断、病历或医嘱；原诊毕记录保留"
                onClick={() => setCancelCompletionOpen(true)}>取消诊毕</Button>
            )}
            {editing && encounter.status === 'IN_PROGRESS' && <>
              <Button
                size="sm"
                variant="secondary"
                className="doctor-btn--save-draft"
                aria-label={hasPendingSave ? (simpleOrdering ? '保存' : '保存草稿') : '已保存'}
                busy={draftState.busy && !savingFor}
                disabled={aiAdoptionBusy || Boolean(aiFieldStream) || !hasPendingSave || Boolean(savingFor)}
                title={!hasPendingSave ? '当前内容已与服务器同步 (Ctrl+S)'
                  : simpleOrdering ? '保存病历、诊断，医嘱随保存生效 (Ctrl+S)' : '保存病历、诊断与医嘱草稿 (Ctrl+S)'}
                onClick={() => { void handleSaveDraft() }}
              >
                {hasPendingSave ? (simpleOrdering ? '保存' : '保存草稿') : '已保存'}
              </Button>
              <Button size="sm" variant="secondary" disabled={aiAdoptionBusy}
                title="暂时释放当前接诊工作会话，患者返回后可继续"
                onClick={() => requestAction('suspend')}>暂挂</Button>
              <Button size="sm" busy={complete.isPending || savingFor === 'complete'} disabled={aiAdoptionBusy || draftState.busy}
                title={simpleOrdering && hasPendingSave ? '自动保存未保存内容后进入诊毕汇总' : '进入诊毕汇总，核对费用和转归信息'}
                onClick={() => requestAction('complete')}>诊毕</Button>
              <ActionMenu label="更多" disabled={aiAdoptionBusy} items={[{
                key: 'inpatient-appointment', label: '住院预约',
                onSelect: () => setActiveTool('inpatient-appointment'),
              }, {
                key: 'coordination', label: '会诊 / 转科',
                onSelect: () => setActiveTool('coordination'),
              }, {
                key: 'terminate', label: '终止诊疗', danger: true,
                onSelect: () => requestAction('terminate'),
              }]} />
            </>}
          </div>
        </>}
      </div>} />
    {encounters.isPending ? <LoadingState label="正在加载就诊记录…" /> : !encounter
      ? <EmptyState icon="clinical" title="没有可处理的门诊就诊" copy="请先在门诊挂号工作台完成挂号。" />
      : <VoiceReceptionSessionProvider encounter={encounter} departmentName={clinicalContext.department.name}
          triageVitals={effectiveTriageVitals} allergies={allergies.data ?? []} aiContext={aiContext}
          trackChartEdits={effectiveReceptionMode === 'STANDARD'}>
        <div className="doctor-workspace-body">
          {effectiveReceptionMode === 'VOICE' && (
            <VoiceReceptionWorkspace
              encounter={encounter}
              departmentName={clinicalContext.department.name}
              residentGender={resident.gender}
              residentBirthDate={resident.birthDate}
              triageVitals={effectiveTriageVitals}
              allergies={allergies.data ?? []}
              historyEncounters={encounters.data ?? []}
              api={api}
              aiContext={aiContext}
              busy={draftState.busy}
              headerSupportHost={voiceHeaderSupportHost}
              headerActionsHost={voiceHeaderActionsHost}
              onApplyDraft={setAiDraft}
              onApplyOrderReview={setAiOrderReview}
              onExitToStandard={() => updateReceptionMode('STANDARD')}
              onCompletedWriteBack={(summary) => {
                if (summary.capturedTurns?.length) {
                  setCompletedVoiceTurns((prev) => [...prev, ...summary.capturedTurns!])
                }
                updateReceptionMode('STANDARD')
                const orderMsg = summary.resolvedOrderCount > 0
                  ? `，加入 ${summary.resolvedOrderCount} 项待确认医嘱草稿`
                  : summary.unresolvedOrderTitles.length > 0
                    ? `，${summary.unresolvedOrderTitles.length} 项建议项目待医嘱区核对`
                    : ''
                handleSaveDraftNotice({
                  tone: 'success',
                  message: `语音接诊草稿已接收：更新 ${summary.appliedFieldsCount} 个病历或体征字段、${summary.appliedDiagnosisCount} 项诊断${orderMsg}${summary.existingOrderCount ? `，跳过 ${summary.existingOrderCount} 项已有医嘱` : ''}，请核对后保存。`,
                })
              }}
            />
          )}
          <main className={`doctor-workspace-main${aiAdoptionBusy ? ' is-ai-adoption-busy' : ''}${effectiveReceptionMode === 'VOICE' ? ' voice-hidden-record-host' : hasUsedVoiceInSession ? ' is-returning-from-voice' : ''}`}
            aria-busy={aiAdoptionBusy || undefined}
            aria-hidden={effectiveReceptionMode === 'VOICE' || undefined}>
            {(start.error || resume.error) && <Alert className="ui-page-feedback">{errorMessage(start.error || resume.error)}</Alert>}
            {saveDraftNotice && <Alert key={saveDraftNotice.id} tone={saveDraftNotice.tone ?? 'success'} className="ui-page-feedback"
              onDismiss={() => setSaveDraftNotice(null)}>
              {saveDraftNotice.message}
            </Alert>}
            <ClinicalRecordPanel aiSurfaceRefs={aiSurfaceRefs} key={encounter.id} encounter={encounter} editing={editing} canEdit={canEdit}
                completionMode={completionMode}
                enteringEdit={start.isPending || resume.isPending}
                currentDepartmentName={clinicalContext.department.name}
                allergies={allergies.data ?? []} allergyState={allergyState} api={api} historyCopy={historyCopy}
                onHistoryCopyConsumed={() => setHistoryCopy(null)} onDraftStateChange={setDraftState}
                onRegisterSaveDraft={handleRegisterSaveDraft}
                onSaveDraftNotice={handleSaveDraftNotice}
                aiFieldStream={aiFieldStream} aiOrderReview={aiOrderReview} onAiOrderReviewConsumed={() => setAiOrderReview(null)}
                onTreatmentKeysChange={setExistingTreatmentKeys}
                onCaptureTreatmentBatchDiscard={captureTreatmentBatchDiscard}
                onRegisterAiPlan={registerAiPlan} aiDraft={aiDraft} onAiDraftConsumed={() => setAiDraft(null)} onAiContextChange={setAiContext}
                onRequestEditing={enterEditing} onRequestReading={enterReading} onRefresh={refresh}
                aiPreConsultation={currentEnhancedItem?.aiPreConsultation}
                triageVitals={effectiveTriageVitals}
                historyEncounters={encounters.data ?? []}
                planTemplateDrawerHost={planTemplateDrawerHost} planTemplatePurpose={templatePurpose} planTemplatePreselect={templatePreselect} recommendedPlanId={recommendedPlanId}
                onClosePlanDrawer={() => setActiveTool(null)} onOpenTemplateLibrary={openTemplateLibrary} onOpenPrintCenter={() => setActiveTool('prints')}
                onCurrentMedicationsChange={handleCurrentMedications} />
          </main>
          {editing && encounter.status === 'IN_PROGRESS' && aiContext?.encounterId === encounter.id
            && aiContext.residentId === encounter.residentId && (
              <Suspense fallback={<LoadingState label="正在加载 AI 辅诊…" />}>
                <ClinicalAiAssistantPanel key={encounter.id}
                  encounter={encounter} currentContext={aiContext} allergies={allergies.data ?? []}
                  allergyState={allergyState} api={api}
                  disabled={outpatientNote?.status === 'SIGNED' || draftState.busy}
                  surfaces={{ summary: aiNote, note: aiNote, diagnoses: aiDiagnoses, plans: aiPlans, detail: aiDetail,
                    chiefComplaint: aiChiefComplaint, clinicalHints }}
                  onOpenDetail={() => setActiveTool('assistant')}
                  onReviewRecommendedPlan={(plan) => { setRecommendedPlanId(plan.templateId); openTemplateLibrary('DIAGNOSIS') }}
                  onOpenHistory={() => setActiveTool('history')} onOpenResults={(ids) => {
                    setReportFocus({ encounterId: encounter.id, ids }); setActiveTool('results')
                  }}
                  onAdoptionBusyChange={setAiAdoptionBusy} onApply={setAiDraft} onPreparePlan={prepareAiPlan} onFieldStream={setAiFieldStream}
                  existingTreatmentKeys={existingTreatmentKeys}
                  onRegisterTreatmentBatchDiscard={registerTreatmentBatchDiscard}
                  onReviewTreatment={(items, onCompleted, onFailed) => setAiOrderReview({
                    id: crypto.randomUUID(), encounterId: encounter.id, items, onCompleted, onFailed,
                  })}
                  historyEncounters={encounters.data ?? []}
                  currentMedications={currentMedications?.encounterId === encounter.id ? currentMedications.items : undefined} />
              </Suspense>
            )}
          {activeTool && <aside ref={workspaceDrawerRef} className={`doctor-workspace-drawer${activeTool === 'history' ? ' is-history' : ''}${activeTool === 'assistant' ? ' is-assistant' : ''}${activeTool === 'plans' ? ' is-plans' : ''}${activeTool === 'results' ? ' is-results' : ''}${activeTool === 'allergy' ? ' is-allergy' : ''}${activeTool === 'prints' ? ' is-prints' : ''}`}
            aria-label={toolLabel(activeTool)}>
            <PanelHead title={toolLabel(activeTool)}
              actions={<Button variant="text" aria-label="关闭扩展工具" disabled={activeTool === 'assistant' && aiAdoptionBusy}
                onClick={() => setActiveTool(null)}><Icon name="close" /></Button>} />
            <div className="doctor-workspace-drawer__content">
              {activeTool === 'assistant' && <div ref={setAiDetail} />}
              {activeTool === 'knowledge' && <MedicalKnowledgePanel key={encounter.id} encounterId={encounter.id} api={api} />}
              {activeTool === 'plans' && <div ref={setPlanTemplateDrawerHost} className="doctor-plan-drawer-host" />}
              {activeTool === 'history' && <HistoryPanel encounters={encounters.data ?? []}
                currentEncounter={encounter} api={api} allergies={allergies.data ?? []} allergyReady={allergyState === 'READY'} copyDisabled={!editing || encounter.status !== 'IN_PROGRESS' || outpatientNote?.status === 'SIGNED'}
                onCopy={(draft) => { setHistoryCopy({ ...draft, targetEncounterId: encounter.id, targetResidentId: encounter.residentId }); setActiveTool(null) }} />}
              {activeTool === 'results' && <OutpatientDiagnosticResults encounter={encounter} resident={resident} api={api}
                historyEncounters={encounters.data ?? []}
                preferredReportIds={reportFocus?.encounterId === encounter.id ? reportFocus.ids : undefined}
                organizationName={clinicalContext.organization.name} departmentName={clinicalContext.department.name} />}
              {activeTool === 'allergy' && <AllergySafetyPanel resident={resident} encounter={encounter}
                allergies={allergies.data ?? []} loading={allergies.isPending} error={allergies.error}
                api={api} readOnly={!editing} />}
              {activeTool === 'coordination' && editing && <ReferralCoordinationPanel encounter={encounter}
                clinicalContext={clinicalContext} api={api} hasUnsavedDraft={hasUnsavedDraft} onRefresh={refresh} />}
              {activeTool === 'inpatient-appointment' && <InpatientAppointmentPanel encounter={encounter}
                api={api} canEdit={canEdit && editing && encounter.status === 'IN_PROGRESS'} />}
              {activeTool === 'prints' && <EncounterPrintPanel encounter={encounter} resident={resident} api={api} />}
            </div>
          </aside>}
          <nav className="doctor-workspace-tools" aria-label="医生站扩展工具">
            {editing && encounter.status === 'IN_PROGRESS' && aiContext?.encounterId === encounter.id && aiContext.residentId === encounter.residentId &&
              <ToolButton icon="sparkles" label="诊疗伙伴" active={activeTool === 'assistant'} onClick={() => setActiveTool(toggleTool(activeTool, 'assistant'))} />}
            <ToolButton icon="clinical" label="医学知识" active={activeTool === 'knowledge'} onClick={() => setActiveTool(toggleTool(activeTool, 'knowledge'))} />
            {editing && encounter.status === 'IN_PROGRESS' && outpatientNote?.status !== 'SIGNED'
              && <ToolButton icon="stethoscope" label="临床模板" active={activeTool === 'plans'}
                onClick={() => { setTemplatePurpose('DIAGNOSIS'); setTemplatePreselect(undefined); setActiveTool(toggleTool(activeTool, 'plans')) }} />}
            <ToolButton icon="roadmap" label="就诊历史" active={activeTool === 'history'} onClick={() => setActiveTool(toggleTool(activeTool, 'history'))} />
            <ToolButton icon="clinical" label="检验报告" active={activeTool === 'results'} onClick={() => {
              setReportFocus(undefined); setActiveTool(toggleTool(activeTool, 'results'))
            }} />
            <ToolButton icon="print" label="就诊文书" active={activeTool === 'prints'} onClick={() => setActiveTool(toggleTool(activeTool, 'prints'))} />
          </nav>
        </div></VoiceReceptionSessionProvider>}
    {completionOpen && encounter && <EncounterCompletionDialog encounter={encounter} api={api} simpleOrdering={simpleOrdering}
      canEdit={canEdit} billingWriter={completionBillingWriter}
      signed={outpatientNote?.status === 'SIGNED'} ready={readyToComplete}
      busy={complete.isPending || completeWithSignature.isPending}
      completionMode={completionMode}
      configurationError={completionModeQuery.error} configurationLoading={completionModeQuery.isPending || completionModeQuery.isFetching}
      onReloadConfiguration={() => completionModeQuery.refetch()}
      error={complete.error || completeWithSignature.error || signNoteMutation.error} onClose={() => setCompletionOpen(false)}
      onComplete={(input, batchPrint) => {
        if (!completionMode) return
        setCompletionBatchPrint(Boolean(batchPrint))
        if (completionMode === 'COMBINED_CONFIRMATION') {
          completeWithSignature.mutate(input)
        } else {
          complete.mutate(input)
        }
      }}
      onSignNote={completionMode === 'SEPARATE_CONFIRMATIONS' && outpatientNote
        ? () => signNoteMutation.mutate() : undefined}
      onOpenInpatientAppointment={() => {
        setCompletionOpen(false)
        setActiveTool('inpatient-appointment')
      }}
      signing={signNoteMutation.isPending || completeWithSignature.isPending} />}
    {workstationBatchPrintOpen && encounter && (
      <BatchPrintDialog
        encounter={encounter}
        api={api}
        onClose={() => {
          setWorkstationBatchPrintOpen(false)
          if (completionBatchPrint) {
            setCompletionBatchPrint(false)
            onBack()
          }
        }}
        onPrinted={() => void queryClient.invalidateQueries({ queryKey: ['doctor-print-records', encounter.id] })}
      />
    )}
    {suspensionOpen && encounter && <EncounterSuspendDialog encounterId={encounter.id}
      busy={suspend.isPending} error={suspend.error}
      onClose={() => setSuspensionOpen(false)} onConfirm={(input) => suspend.mutate(input)} />}
    {cancelCompletionOpen && encounter && <EncounterCancelCompletionDialog encounterId={encounter.id}
      busy={cancelCompletion.isPending} error={cancelCompletion.error}
      onClose={() => setCancelCompletionOpen(false)} onConfirm={(input) => cancelCompletion.mutate(input)} />}
    {terminationOpen && encounter && <EncounterTerminationDialog encounter={encounter} api={api}
      busy={terminate.isPending} error={terminate.error} onClose={() => setTerminationOpen(false)}
      onConfirm={(input) => terminate.mutate(input)} />}
    {guardedAction && <UnsavedPatientWorkDialog residentName={resident.fullName} action={guardedAction}
      labels={draftLabels} saving={draftState.busy} onClose={() => { pendingSwitch.current = null; setGuardedAction(null) }}
      onSaveAndContinue={() => saveAndContinue(guardedAction)} onDiscard={() => runAction(guardedAction)} />}
    {voiceTranscriptOpen && completedVoiceTurns.length > 0 && (
      <Dialog
        title="本次语音问诊原文"
        description={`已回填 ${completedVoiceTurns.length} 轮对话记录，仅当前就诊有效（切换患者后清空）。`}
        onClose={() => setVoiceTranscriptOpen(false)}
        footer={<Button onClick={() => setVoiceTranscriptOpen(false)}>关闭</Button>}
      >
        <div className="voice-timeline-feed">
          {completedVoiceTurns.map((turn) => (
            <div key={turn.id} className={`voice-turn-row is-${turn.speaker.toLowerCase()}`}>
              <div className="voice-turn-meta">
                <StatusBadge tone={turn.speaker === 'DOCTOR' ? 'info' : 'neutral'}>
                  {voiceSpeakerLabel(turn.speaker)}
                </StatusBadge>
                <span>{turn.timestamp}</span>
              </div>
              <p className="voice-turn-text">{turn.text}</p>
            </div>
          ))}
        </div>
      </Dialog>
    )}
    {setPeekDrawerOpen && (
      <QueuePeekDrawer
        open={peekDrawerOpen}
        onClose={() => setPeekDrawerOpen(false)}
        items={enhancedQueueItems}
        currentEncounterId={encounter?.id ?? null}
        canEdit={canEdit}
        onSelectPatient={(targetItem) => requestSwitch(targetItem, false)}
        onSkipItem={onQueueAction ? (item) => { void onQueueAction(item, 'miss') } : undefined}
      />
    )}
  </section>
}

export function UnsavedPatientWorkDialog({ residentName, action, labels, saving, onClose, onSaveAndContinue, onDiscard }: {
  residentName: string; action: GuardedPatientAction; labels: string[]; saving: boolean
  onClose: () => void; onSaveAndContinue: () => Promise<void>; onDiscard: () => void
}) {
  const actionText = ({ queue: '切换患者', switch: '切换患者', suspend: '暂挂接诊', complete: '完成诊毕', terminate: '终止诊疗' } as const)[action]
  const completionBlocked = action === 'complete'
  return <Dialog title={`${actionText}前请处理草稿`} eyebrow={`${residentName} · 防止串写`}
    closeOnBackdrop={false} description="当前页面还有未保存内容，直接离开会丢失这些修改。"
    onClose={onClose} footer={completionBlocked
      ? <><Button variant="secondary" disabled={saving} onClick={onClose}>继续修改</Button>
        <Button busy={saving} onClick={() => { void onSaveAndContinue() }}>保存并继续诊毕</Button></>
      : <><Button variant="secondary" onClick={onClose}>继续当前患者</Button>
        <Button onClick={onDiscard}>放弃草稿并{actionText}</Button></>}>
    <div className="doctor-unsaved-work-list" role="list" aria-label="未保存内容">
      {labels.map((label) => <div role="listitem" key={label}><Icon name="warning" /><span>{label}</span></div>)}
    </div>
    {completionBlocked && <Alert placement="inline" tone="info">保存将同步病历、诊断和医嘱草稿；校验通过后自动进入诊毕核对。</Alert>}
  </Dialog>
}
