import { useEffect, useState } from 'react'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import { formatTime } from '../../shared/format'
import { dictionaryText, inpatientEpisodeStatusPresentation } from '../../shared/presentation'
import { Alert, Button, DescriptionList, Panel, PanelHead, StatusBadge, Tabs } from '../../shared/ui'
import { WorkspaceColumns } from '../../shared/ui/templates/PageTemplates'
import { useLoadedSystemEnumName } from '../../shared/ui/useSystemEnum'
import { prefetchCanvasEditor } from './CanvasMedicalRecordEditor'
import '../../styles/features/inpatient.css'
import { InpatientAdmissionDiagnosisPanel } from './InpatientAdmissionDiagnosisPanel'
import { InpatientDiagnosticResults } from './InpatientDiagnosticResults'
import { InpatientMedicalRecordWorkspace } from './InpatientMedicalRecordWorkspace'
import { InpatientOrderSheetPanel } from './InpatientOrderSheetPanel'
import { InpatientOrderWorkspace } from './InpatientOrderWorkspace'
import { INPATIENT_CONDITION_ENUM, InpatientPatientPool, InpatientStationPatientWorkspace, InpatientStationTabPanel,
  useInpatientPatientSelection, useInpatientWardScope } from './InpatientStationShared'
import { DischargeDialog } from './InpatientWorkspace'

type DoctorArea = 'OVERVIEW' | 'DIAGNOSES' | 'ORDERS' | 'ORDER_SHEET' | 'RESULTS' | 'RECORDS'

export function InpatientDoctorStation({ api, clinicalContext }: {
  api: RhnApi
  clinicalContext: ClinicalContext
}) {
  const patient = useInpatientPatientSelection(api, clinicalContext, 'ACTIVE', false)
  const wardScope = useInpatientWardScope(api, clinicalContext, patient.beds, patient.episodes)
  const scopedEpisodes = wardScope.filterEpisodes(patient.episodes)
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
      wardControl={wardScope.wardControl}
      episodes={scopedEpisodes} keyword={patient.keyword} loading={patient.bootstrap.isPending}
      onKeywordChange={patient.setKeyword} onSearch={patient.search} onSelect={(id) => {
        patient.setSelectedId(id)
        setArea('ORDERS')
      }} /> : <InpatientStationPatientWorkspace title="住院医生站" eyebrow="住院医疗 · 临床工作区"
        feedback={feedback} episodes={scopedEpisodes}
        selected={patient.selected} selectedId={patient.selectedId} keyword={patient.keyword}
        loading={patient.bootstrap.isPending} onKeywordChange={patient.setKeyword} onSearch={patient.search}
        onSelect={patient.setSelectedId} onBack={() => {
          patient.setSelectedId('')
          setArea('OVERVIEW')
        }} actions={<Button size="sm" variant="secondary" onClick={() => setDischargeOpen(true)}>办理出院</Button>}
        tabs={<Tabs value={area} onChange={setArea} label="住院医生工作区" variant="workspace"
          className="inpatient-station-tabbar" items={[
          { value: 'OVERVIEW', label: '患者概览', panelId: 'doctor-overview-panel' },
          { value: 'DIAGNOSES', label: '诊断', panelId: 'doctor-diagnoses-panel' },
          { value: 'ORDERS', label: '医嘱', panelId: 'doctor-orders-panel' },
          { value: 'ORDER_SHEET', label: '医嘱单', panelId: 'doctor-order-sheet-panel' },
          { value: 'RESULTS', label: '检查检验', panelId: 'doctor-results-panel' },
          { value: 'RECORDS', label: '住院病历', panelId: 'doctor-records-panel' },
        ]} />}>
      {area === 'OVERVIEW' && <InpatientStationTabPanel id="doctor-overview-panel" fill>
        <WorkspaceColumns columns="minmax(20rem, 0.8fr) minmax(24rem, 1.2fr)" label="患者概览">
          <EpisodeOverviewPanel episode={patient.selected} />
          <InpatientAdmissionDiagnosisPanel api={api} episode={patient.selected} variant="summary"
            onManage={() => setArea('DIAGNOSES')} />
        </WorkspaceColumns>
      </InpatientStationTabPanel>}
      {area === 'DIAGNOSES' && <InpatientStationTabPanel id="doctor-diagnoses-panel" fill>
        <InpatientAdmissionDiagnosisPanel api={api} episode={patient.selected} />
      </InpatientStationTabPanel>}
      {area === 'ORDERS' && <InpatientStationTabPanel id="doctor-orders-panel" fill>
        <InpatientOrderWorkspace api={api} episode={patient.selected} fixedWorkbench="DOCTOR" />
      </InpatientStationTabPanel>}
      {area === 'ORDER_SHEET' && <InpatientStationTabPanel id="doctor-order-sheet-panel" fill>
        <InpatientOrderSheetPanel key={patient.selected.id} api={api} episode={patient.selected} scope={clinicalContext.department.id} />
      </InpatientStationTabPanel>}
      {area === 'RESULTS' && <InpatientStationTabPanel id="doctor-results-panel" fill>
        <InpatientDiagnosticResults api={api} episode={patient.selected} />
      </InpatientStationTabPanel>}
      {area === 'RECORDS' && <InpatientStationTabPanel id="doctor-records-panel" fill>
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

/** 患者概览：只列顶部患者条没有的入院信息（姓名、性别年龄、住院号、床号、病区、护理级别已在患者条显示）。 */
function EpisodeOverviewPanel({ episode }: { episode: InpatientEpisode }) {
  const registration = episode.insuranceRegistration
  const conditionName = useLoadedSystemEnumName(INPATIENT_CONDITION_ENUM)
  const status = inpatientEpisodeStatusPresentation(episode.status, episode.statusText)
  const contact = episode.emergencyContactName
    ? `${episode.emergencyContactName} · ${episode.emergencyContactRelationshipText || episode.emergencyContactRelationship || '关系未填'} · ${episode.emergencyContactPhone || '电话未填'}`
    : '未登记联系人'
  return <Panel className="inpatient-station-panel" aria-label="入院信息">
    <PanelHead title="入院信息" actions={<StatusBadge tone={status.tone}>{status.label}</StatusBadge>} />
    <div className="inpatient-station-panel__body is-padded">
      <DescriptionList columns={2} items={[
        { label: '入院时间', value: formatTime(episode.admittedAt) },
        { label: '入院科室', value: episode.admissionDepartmentName ?? episode.departmentName },
        { label: '入院来源', value: dictionaryText(episode.admissionSourceCodeText, episode.admissionSourceCode) },
        { label: '入院类型', value: dictionaryText(episode.admissionTypeCodeText, episode.admissionTypeCode) },
        { label: '入院方式', value: dictionaryText(episode.admissionMethodCodeText, episode.admissionMethodCode) },
        { label: '入院病情', value: dictionaryText(conditionName(episode.conditionCode), episode.conditionCode) },
        { label: '付费方式', value: dictionaryText(episode.paymentMethodCodeText, episode.paymentMethodCode) },
        { label: '饮食', value: dictionaryText(episode.dietCodeText, episode.dietCode) },
        ...(registration && registration.status !== 'NOT_REQUIRED' ? [{
          label: '医保登记',
          value: registration.status === 'REGISTERED' ? `已登记 · ${registration.insuranceVisitNo || '—'}`
            : `登记失败${registration.message ? `：${registration.message}` : ''}`,
          span: 2,
        }] : []),
        { label: '转诊机构', value: episode.referralOrganizationName || '—' },
        { label: '联系人', value: contact },
        { label: '入院原因', value: episode.admissionReason || '未填写入院原因', span: 2 },
        ...(episode.admissionNote ? [{ label: '登记备注', value: episode.admissionNote, span: 2 }] : []),
        ...(episode.status === 'DISCHARGED' ? [{
          label: '出院记录',
          value: `${episode.dischargeNote || '已完成出院登记'}${episode.dischargedAt ? ` · ${formatTime(episode.dischargedAt)}` : ''}`,
          span: 2,
        }] : []),
      ]} />
    </div>
  </Panel>
}

export default InpatientDoctorStation
