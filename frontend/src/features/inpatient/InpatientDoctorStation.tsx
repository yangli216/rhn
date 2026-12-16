import { useEffect, useMemo, useRef, useState } from 'react'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import { formatTime } from '../../shared/format'
import { dictionaryText, inpatientEpisodeStatusPresentation } from '../../shared/presentation'
import { Alert, Button, DescriptionList, Dialog, Icon, IconActionButton, Panel, PanelHead, StatusBadge, Tabs } from '../../shared/ui'
import { WorkspaceColumns } from '../../shared/ui/templates/PageTemplates'
import { useLoadedSystemEnumName } from '../../shared/ui/useSystemEnum'
import { prefetchCanvasEditor } from './CanvasMedicalRecordEditor'
import '../../styles/features/inpatient.css'
import './inpatient-doctor.css'
import { InpatientAdmissionDiagnosisPanel } from './InpatientAdmissionDiagnosisPanel'
import { InpatientBillingPanel } from './InpatientBillingPanel'
import { InpatientDiagnosticResults } from './InpatientDiagnosticResults'
import { InpatientDoctorBedCards } from './InpatientDoctorBedCards'
import { InpatientDoctorWorkbench } from './InpatientDoctorWorkbench'
import { InpatientMedicalRecordWorkspace } from './InpatientMedicalRecordWorkspace'
import { InpatientNursingDocsHub } from './InpatientNursingDocsHub'
import { InpatientOrderProgress, type DoctorOrderFilter } from './InpatientOrderProgress'
import { InpatientOrderSheetPanel } from './InpatientOrderSheetPanel'
import { InpatientOrderWorkspace } from './InpatientOrderWorkspace'
import {
  INPATIENT_CONDITION_ENUM,
  InpatientStationAreaPage,
  InpatientStationPatientWorkspace,
  InpatientStationTabPanel,
  bedLabel,
  isCondition,
  useInpatientPatientSelection,
  useInpatientStationSummaries,
  useInpatientWardScope,
} from './InpatientStationShared'
import { DoctorStationGuard, useDoctorStationGuard } from './useDoctorStationGuard'
import { DischargeDialog } from './InpatientWorkspace'

type DoctorSection = 'PATIENTS' | 'WORKBENCH' | 'WORKSPACE'
type DoctorArea = 'OVERVIEW' | 'DIAGNOSES' | 'ORDERS' | 'ORDER_SHEET' | 'RESULTS' | 'RECORDS' | 'NURSING_DOCS' | 'BILLING'

export function InpatientDoctorStation({ api, clinicalContext }: {
  api: RhnApi
  clinicalContext: ClinicalContext
}) {
  const edits = useDoctorStationGuard()
  const patient = useInpatientPatientSelection(api, clinicalContext, 'ACTIVE', false, edits.request)
  const [section, setSection] = useState<DoctorSection>('PATIENTS')
  const [openEpisodeIds, setOpenEpisodeIds] = useState<string[]>([])
  const [railKeyword, setRailKeyword] = useState('')
  const wardScope = useInpatientWardScope(api, clinicalContext, patient.beds, patient.episodes)
  const summariesByEpisode = useInpatientStationSummaries(api, clinicalContext)
  const scopedEpisodes = wardScope.filterEpisodes(patient.episodes)
  const needle = railKeyword.trim().toLowerCase()
  const railEpisodes = needle ? scopedEpisodes.filter((item) => [item.episodeNo, item.residentName, item.bedNo]
    .some((text) => text?.toLowerCase().includes(needle))) : scopedEpisodes
  const [area, setArea] = useState<DoctorArea>('OVERVIEW')
  const [orderFocus, setOrderFocus] = useState<{ id: string; filter: DoctorOrderFilter }>()
  const [dischargeOpen, setDischargeOpen] = useState(false)
  const lastSelectedIdRef = useRef('')

  useEffect(() => {
    const timer = setTimeout(() => { prefetchCanvasEditor() }, 1000)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    setOrderFocus((current) => (current?.id === patient.selectedId ? current : undefined))
    setDischargeOpen(false)
  }, [patient.selectedId])

  useEffect(() => {
    setOpenEpisodeIds([])
    setSection('PATIENTS')
  }, [clinicalContext.organization.id, clinicalContext.department.id])

  const scopedIdsKey = scopedEpisodes.map((item) => item.id).join(',')

  useEffect(() => {
    const validIds = new Set(scopedIdsKey ? scopedIdsKey.split(',') : [])
    setOpenEpisodeIds((current) => {
      const next = current.filter((id) => validIds.has(id))
      return next.length === current.length ? current : next
    })
  }, [scopedIdsKey])

  useEffect(() => {
    const currentId = patient.selected?.id ?? ''
    if (currentId && currentId !== lastSelectedIdRef.current) {
      setOpenEpisodeIds((current) => (current.includes(currentId) ? current : [...current, currentId]))
      setSection('WORKSPACE')
    }
    lastSelectedIdRef.current = currentId
  }, [patient.selected?.id])

  const openEpisodes = useMemo(() => {
    const byId = new Map(scopedEpisodes.map((item) => [item.id, item]))
    return openEpisodeIds.map((id) => byId.get(id)).filter((item): item is InpatientEpisode => Boolean(item))
  }, [openEpisodeIds, scopedEpisodes])

  const workbenchAlertCount = useMemo(() => {
    let count = 0
    for (const ep of scopedEpisodes) {
      const summary = summariesByEpisode.get(ep.id)
      if ((summary?.draftOrderCount ?? 0) > 0 || summary?.arrears) count += 1
    }
    return count
  }, [scopedEpisodes, summariesByEpisode])

  const openEpisode = (id: string, targetArea: DoctorArea = 'ORDERS', filter?: DoctorOrderFilter) => {
    setOpenEpisodeIds((current) => (current.includes(id) ? current : [...current, id]))
    patient.setSelectedId(id)
    setRailKeyword('')
    setArea(targetArea)
    setOrderFocus(filter ? { id, filter } : undefined)
    setSection('WORKSPACE')
  }

  const closeTab = (tabId: string) => {
    const remaining = openEpisodeIds.filter((id) => id !== tabId)
    if (tabId !== patient.selectedId) {
      setOpenEpisodeIds(remaining)
      return
    }
    edits.request('关闭患者页签', () => {
      setOpenEpisodeIds(remaining)
      if (remaining.length > 0) {
        const nextIndex = Math.max(0, openEpisodeIds.indexOf(tabId) - 1)
        const nextId = remaining[Math.min(nextIndex, remaining.length - 1)]
        patient.setSelectedId(nextId)
        setSection('WORKSPACE')
      } else {
        patient.setSelectedId('')
        setArea('OVERVIEW')
        setSection('PATIENTS')
      }
    })
  }

  const switchSection = (next: DoctorSection) => {
    if (next === section) return
    if (next === 'WORKSPACE') {
      const targetId = patient.selected?.id || openEpisodes[0]?.id
      if (targetId) {
        patient.setSelectedId(targetId)
        setSection('WORKSPACE')
      }
      return
    }
    if (section === 'WORKSPACE') {
      edits.request(next === 'WORKBENCH' ? '切换至今日工作台' : '返回床位卡片', () => setSection(next))
      return
    }
    setSection(next)
  }

  const feedback = edits.busy ? <Alert tone="info">正在提交，请稍候再切换患者或工作区。</Alert>
    : patient.bootstrap.error ? <Alert>{errorMessage(patient.bootstrap.error)}</Alert> : undefined

  const sectionTabs = <Tabs<DoctorSection>
    value={section}
    onChange={switchSection}
    label="住院医生站视图"
    variant="line"
    items={[
      { value: 'PATIENTS', label: '床位卡片', meta: scopedEpisodes.length || undefined, panelId: 'doctor-section-patients' },
      { value: 'WORKBENCH', label: '今日工作台', meta: workbenchAlertCount || undefined, panelId: 'doctor-section-workbench' },
      ...(openEpisodes.length > 0
        ? [{ value: 'WORKSPACE' as const, label: '诊疗工作区', meta: openEpisodes.length, panelId: 'doctor-section-workspace' }]
        : []),
    ]}
  />

  const patientTabs = patient.selected ? (
    <div role="region" className="inpatient-open-episodes" aria-label="已打开患者">
      <div className="inpatient-open-episodes__list">
        {openEpisodes.map((ep) => {
          const isActive = ep.id === patient.selected?.id
          const summary = summariesByEpisode.get(ep.id)
          const hasDanger = isCondition(ep, 'CRITICAL') || Boolean(summary?.arrears)
          const hasNotice = (summary?.draftOrderCount ?? 0) > 0 || isCondition(ep, 'URGENT')
          return <div key={ep.id} className={`inpatient-open-episode ${isActive ? 'is-active' : ''}`.trim()}>
            {(hasDanger || hasNotice) && (
              <span className={`inpatient-open-episode__dot ${hasDanger ? 'is-danger' : ''}`.trim()} aria-hidden="true" />
            )}
            <Button
              size="sm"
              variant={isActive ? 'soft' : 'text'}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => {
                if (ep.id !== patient.selectedId) {
                  edits.request('切换患者', () => patient.setSelectedId(ep.id))
                }
              }}
            >
              {bedLabel(ep.bedNo)} {ep.residentName}
            </Button>
            <IconActionButton
              label={`关闭${bedLabel(ep.bedNo)}${ep.residentName}页签`}
              icon={<Icon name="close" />}
              onClick={() => closeTab(ep.id)}
            />
          </div>
        })}
      </div>
      <div className="inpatient-open-episodes__aside">
        <Button size="sm" variant="text" onClick={() => switchSection('WORKBENCH')}>今日工作台</Button>
      </div>
    </div>
  ) : undefined

  return <DoctorStationGuard.Provider value={edits.guard}>
    {section === 'PATIENTS' || !patient.selected ? (
      <InpatientStationAreaPage
        title="住院医生站"
        eyebrow="住院医疗 · 临床工作区"
        feedback={feedback}
        areaTabs={sectionTabs}
      >
        {section === 'WORKBENCH' ? (
          <InpatientStationTabPanel id="doctor-section-workbench" fill>
            <InpatientDoctorWorkbench
              api={api}
              clinicalContext={clinicalContext}
              episodes={scopedEpisodes}
              summariesByEpisode={summariesByEpisode}
              loading={patient.bootstrap.isPending}
              onOpenEpisode={(id, targetArea = 'ORDERS', filter) => openEpisode(id, targetArea, filter)}
            />
          </InpatientStationTabPanel>
        ) : (
          <InpatientStationTabPanel id="doctor-section-patients" fill>
            <InpatientDoctorBedCards
              clinicalContext={clinicalContext}
              episodes={scopedEpisodes}
              summariesByEpisode={summariesByEpisode}
              wardControl={wardScope.wardControl}
              keyword={patient.keyword}
              loading={patient.bootstrap.isPending}
              onKeywordChange={patient.setKeyword}
              onSearch={patient.search}
              onSelect={(id) => openEpisode(id, 'ORDERS')}
            />
          </InpatientStationTabPanel>
        )}
      </InpatientStationAreaPage>
    ) : (
      <InpatientStationPatientWorkspace
        title="住院医生站"
        eyebrow="住院医疗 · 临床工作区"
        api={api}
        feedback={feedback}
        episodes={railEpisodes}
        stationRole="DOCTOR"
        summariesByEpisode={summariesByEpisode}
        patientTabs={patientTabs}
        selected={patient.selected}
        selectedId={patient.selectedId}
        keyword={railKeyword}
        loading={patient.bootstrap.isPending}
        onKeywordChange={setRailKeyword}
        onSearch={(event) => event.preventDefault()}
        onSelect={(id) => {
          if (id !== patient.selectedId) edits.request('切换患者', () => openEpisode(id, area))
        }}
        onBack={() => edits.request('返回患者池', () => {
          patient.setSelectedId('')
          setArea('OVERVIEW')
          setSection('PATIENTS')
        })}
        actions={<Button size="sm" variant="secondary" disabled={edits.busy || Boolean(edits.dirty)}
          onClick={() => setDischargeOpen(true)}>办理出院</Button>}
        tabs={<Tabs<DoctorArea> value={area} onChange={(next) => {
          if (next !== area) edits.request('切换工作区', () => { setOrderFocus(undefined); setArea(next) })
        }} label="住院医生工作区" variant="workspace"
          className="inpatient-station-tabbar" items={[
            { value: 'OVERVIEW', label: '患者概览', panelId: 'doctor-overview-panel' },
            { value: 'DIAGNOSES', label: '诊断', panelId: 'doctor-diagnoses-panel' },
            { value: 'ORDERS', label: '医嘱', panelId: 'doctor-orders-panel' },
            { value: 'ORDER_SHEET', label: '医嘱单', panelId: 'doctor-order-sheet-panel' },
            { value: 'RESULTS', label: '检查检验', panelId: 'doctor-results-panel' },
            { value: 'RECORDS', label: '住院病历', panelId: 'doctor-records-panel' },
            { value: 'NURSING_DOCS', label: '护理与体温单', panelId: 'doctor-nursing-docs-panel' },
            { value: 'BILLING', label: '费用账卡', panelId: 'doctor-billing-panel' },
          ]} />}>
      {area === 'OVERVIEW' && <InpatientStationTabPanel id="doctor-overview-panel" fill>
        <WorkspaceColumns columns="minmax(20rem, 0.8fr) minmax(24rem, 1.2fr)" label="患者概览">
          <EpisodeOverviewPanel api={api} episode={patient.selected} onOpen={(filter) => {
            setOrderFocus({ id: patient.selectedId, filter })
            setArea('ORDERS')
          }} />
          <InpatientAdmissionDiagnosisPanel api={api} episode={patient.selected} variant="summary"
            onManage={() => setArea('DIAGNOSES')} />
        </WorkspaceColumns>
      </InpatientStationTabPanel>}
      {area === 'DIAGNOSES' && <InpatientStationTabPanel id="doctor-diagnoses-panel" fill>
        <InpatientAdmissionDiagnosisPanel api={api} episode={patient.selected} />
      </InpatientStationTabPanel>}
      {area === 'ORDERS' && <InpatientStationTabPanel id="doctor-orders-panel" fill>
        <InpatientOrderWorkspace api={api} episode={patient.selected} fixedWorkbench="DOCTOR"
          initialFilter={orderFocus?.id === patient.selectedId ? orderFocus.filter : 'ALL'} />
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
      {area === 'NURSING_DOCS' && <InpatientStationTabPanel id="doctor-nursing-docs-panel" fill>
        <InpatientNursingDocsHub api={api} episode={patient.selected}
          organizationName={clinicalContext.organization.name} readOnly />
      </InpatientStationTabPanel>}
      {area === 'BILLING' && <InpatientStationTabPanel id="doctor-billing-panel" fill>
        <InpatientBillingPanel api={api} clinicalContext={clinicalContext} episode={patient.selected} readOnly />
      </InpatientStationTabPanel>}
    </InpatientStationPatientWorkspace>
    )}
    {edits.action && patient.selected && <Dialog title={`${edits.action.label}前请处理草稿`}
      eyebrow={`${patient.selected.residentName} · ${patient.selected.episodeNo}`} closeOnBackdrop={false}
      onClose={edits.cancel} footer={<>
        <Button variant="secondary" onClick={edits.cancel}>继续编辑</Button>
        <Button variant="danger" disabled={edits.busy} onClick={edits.discard}>放弃修改并{edits.action.label}</Button>
      </>}>
      <p>{edits.action.dirty}尚未保存。放弃后无法恢复。</p>
    </Dialog>}
    {dischargeOpen && patient.selected && <DischargeDialog key={patient.selected.id} api={api} episode={patient.selected}
      onNavigate={(target) => {
        setDischargeOpen(false)
        setOrderFocus(undefined)
        setArea(target)
      }}
      onClose={() => setDischargeOpen(false)} onSuccess={async () => {
        setDischargeOpen(false)
        patient.setSelectedId('')
        await patient.refresh()
      }} />}
  </DoctorStationGuard.Provider>
}

/** 患者概览：只列顶部患者条没有的入院信息（姓名、性别年龄、住院号、床号、病区、护理级别已在患者条显示）。 */
function EpisodeOverviewPanel({ api, episode, onOpen }: {
  api: RhnApi; episode: InpatientEpisode; onOpen: (filter: DoctorOrderFilter) => void
}) {
  const registration = episode.insuranceRegistration
  const conditionName = useLoadedSystemEnumName(INPATIENT_CONDITION_ENUM)
  const status = inpatientEpisodeStatusPresentation(episode.status, episode.statusText)
  const contact = episode.emergencyContactName
    ? `${episode.emergencyContactName} · ${episode.emergencyContactRelationshipText || episode.emergencyContactRelationship || '关系未填'} · ${episode.emergencyContactPhone || '电话未填'}`
    : '未登记联系人'
  return <Panel className="inpatient-station-panel" aria-label="入院信息">
    <PanelHead title="入院信息" actions={<StatusBadge tone={status.tone}>{status.label}</StatusBadge>} />
    <div className="inpatient-station-panel__body is-padded">
      <InpatientOrderProgress api={api} episodeId={episode.id} onOpen={onOpen} />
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
