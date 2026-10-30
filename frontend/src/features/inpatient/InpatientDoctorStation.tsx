import { useEffect, useState } from 'react'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { Alert, Button, Tabs } from '../../shared/ui'
import { prefetchCanvasEditor } from './CanvasMedicalRecordEditor'
import '../../styles/features/inpatient.css'
import { InpatientAdmissionDiagnosisPanel } from './InpatientAdmissionDiagnosisPanel'
import { InpatientDiagnosticResults } from './InpatientDiagnosticResults'
import { InpatientMedicalRecordWorkspace } from './InpatientMedicalRecordWorkspace'
import { InpatientOrderWorkspace } from './InpatientOrderWorkspace'
import { InpatientPatientPool, InpatientStationPatientWorkspace, InpatientStationTabPanel,
  useInpatientPatientSelection } from './InpatientStationShared'
import { DischargeDialog, EpisodeDetail } from './InpatientWorkspace'

type DoctorArea = 'OVERVIEW' | 'DIAGNOSES' | 'ORDERS' | 'RESULTS' | 'RECORDS'

export function InpatientDoctorStation({ api, clinicalContext }: {
  api: RhnApi
  clinicalContext: ClinicalContext
}) {
  const patient = useInpatientPatientSelection(api, clinicalContext, 'ACTIVE', false)
  const [area, setArea] = useState<DoctorArea>('OVERVIEW')
  const [dischargeOpen, setDischargeOpen] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => { prefetchCanvasEditor() }, 1000)
    return () => clearTimeout(timer)
  }, [])

  const feedback = patient.bootstrap.error ? <Alert>{errorMessage(patient.bootstrap.error)}</Alert> : undefined

  return <>
    {!patient.selected ? <InpatientPatientPool title="住院医生站" eyebrow="住院医疗 · 临床工作区"
      description="从病区患者池定位患者，点击进入诊疗工作区；危重和重点护理患者优先显示。" feedback={feedback}
      episodes={patient.episodes} keyword={patient.keyword} loading={patient.bootstrap.isPending}
      onKeywordChange={patient.setKeyword} onSearch={patient.search} onSelect={(id) => {
        patient.setSelectedId(id)
        setArea('ORDERS')
      }} /> : <InpatientStationPatientWorkspace title="住院医生站" eyebrow="住院医疗 · 临床工作区"
        feedback={feedback} episodes={patient.episodes}
        selected={patient.selected} selectedId={patient.selectedId} keyword={patient.keyword}
        loading={patient.bootstrap.isPending} onKeywordChange={patient.setKeyword} onSearch={patient.search}
        onSelect={patient.setSelectedId} onBack={() => {
          patient.setSelectedId('')
          setArea('OVERVIEW')
        }} actions={<Button size="sm" variant="secondary" onClick={() => setDischargeOpen(true)}>办理出院</Button>}
        tabs={<Tabs value={area} onChange={setArea} label="住院医生工作区" variant="workspace" items={[
          { value: 'OVERVIEW', label: '患者概览', panelId: 'doctor-overview-panel' },
          { value: 'DIAGNOSES', label: '诊断', panelId: 'doctor-diagnoses-panel' },
          { value: 'ORDERS', label: '医嘱', panelId: 'doctor-orders-panel' },
          { value: 'RESULTS', label: '检查检验', panelId: 'doctor-results-panel' },
          { value: 'RECORDS', label: '住院病历', panelId: 'doctor-records-panel' },
        ]} />}>
      {area === 'OVERVIEW' && <InpatientStationTabPanel id="doctor-overview-panel">
        <div className="inpatient-doctor-overview">
          <EpisodeDetail value={patient.selected} onDischarge={() => setDischargeOpen(true)} />
          <InpatientAdmissionDiagnosisPanel api={api} episode={patient.selected} variant="summary"
            onManage={() => setArea('DIAGNOSES')} />
        </div>
      </InpatientStationTabPanel>}
      {area === 'DIAGNOSES' && <InpatientStationTabPanel id="doctor-diagnoses-panel">
        <InpatientAdmissionDiagnosisPanel api={api} episode={patient.selected} />
      </InpatientStationTabPanel>}
      {area === 'ORDERS' && <InpatientStationTabPanel id="doctor-orders-panel" fill>
        <InpatientOrderWorkspace api={api} episode={patient.selected} fixedWorkbench="DOCTOR" />
      </InpatientStationTabPanel>}
      {area === 'RESULTS' && <InpatientStationTabPanel id="doctor-results-panel">
        <InpatientDiagnosticResults api={api} episode={patient.selected} />
      </InpatientStationTabPanel>}
      {area === 'RECORDS' && <InpatientStationTabPanel id="doctor-records-panel">
        <InpatientMedicalRecordWorkspace api={api} episode={patient.selected}
          organizationName={clinicalContext.organization.name} />
      </InpatientStationTabPanel>}
    </InpatientStationPatientWorkspace>}
    {dischargeOpen && patient.selected && <DischargeDialog api={api} episode={patient.selected}
      onClose={() => setDischargeOpen(false)} onSuccess={async () => {
        setDischargeOpen(false)
        patient.setSelectedId('')
        await patient.refresh()
      }} />}
  </>
}

export default InpatientDoctorStation
