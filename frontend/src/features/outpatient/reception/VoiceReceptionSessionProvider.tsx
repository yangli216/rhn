import { createContext, useContext, type PropsWithChildren } from 'react'
import type { ClinicalAiDraftContext } from '../../../shared/api/clinicalAiApi'
import type { AllergyIntolerance } from '../../../shared/api/residentsApi'
import type { Encounter } from '../../../shared/model'
import type { VitalsSummary } from '../waiting/queueTypes'
import { createInitialVoiceState } from './voiceReceptionEngine'
import { useVoiceReceptionSession } from './useVoiceReceptionSession'

const VoiceSessionContext = createContext<ReturnType<typeof useVoiceReceptionSession> | null>(null)
export const useVoiceSession = () => useContext(VoiceSessionContext)

/** Stays with the patient workspace while the doctor switches between chart and voice. */
export function VoiceReceptionSessionProvider({ encounter, departmentName, triageVitals, allergies, aiContext, trackChartEdits = true, children }: PropsWithChildren<{
  encounter: Encounter
  departmentName?: string
  triageVitals?: VitalsSummary | null
  allergies: AllergyIntolerance[]
  aiContext: ClinicalAiDraftContext | null
  trackChartEdits?: boolean
}>) {
  const session = useVoiceReceptionSession(encounter, aiContext, () =>
    createInitialVoiceState({ encounter, departmentName, triageVitals, allergies, aiContext }), trackChartEdits)
  return <VoiceSessionContext.Provider value={session}>{children}</VoiceSessionContext.Provider>
}
