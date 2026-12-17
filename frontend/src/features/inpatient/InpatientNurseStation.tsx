import { Activity, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { InpatientBed, InpatientEpisode } from '../../shared/api/inpatientApi'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { Alert, Button, Dialog, ListItemButton, SelectableList, Tabs } from '../../shared/ui'
import { WorkspaceColumns } from '../../shared/ui/templates/PageTemplates'
import { InpatientNursingPrintDialog } from './InpatientNursingPrintDialog'
import { InpatientNursingWorkspace } from './InpatientNursingWorkspace'
import { InpatientOrderSheetPanel } from './InpatientOrderSheetPanel'
import { InpatientOrderWorkspace } from './InpatientOrderWorkspace'
import { InpatientShiftHandoffWorkspace } from './InpatientShiftHandoffWorkspace'
import { InpatientPatientPool, InpatientStationAreaPage, InpatientStationPatientWorkspace, InpatientStationTabPanel,
  useInpatientPatientSelection, useInpatientStationSummaries, useInpatientWardScope } from './InpatientStationShared'
import { InpatientTemperatureChartPanel } from './InpatientTemperatureChart'
import { useWardShiftWindow, InpatientWardBoard, WardFooterSummaryBar, WardMetricStrip } from './InpatientWardBoard'
import { AssignBedDialog, BedBoard, TransferDialog } from './InpatientWorkspace'

/** 页面级页签：患者池/患者工作区、病区总览、交接班；病区级内容不依赖选中患者。 */
type NurseSection = 'PATIENTS' | 'OVERVIEW' | 'HANDOFF'
/** 选中患者后的二级页签，均为患者级内容（药品交接与余药退回按住院就诊 encounter 查询）。 */
type NurseArea = 'EXECUTION' | 'MEDICATION' | 'ORDER_SHEET' | 'NURSING' | 'TEMPERATURE'

export function InpatientNurseStation({ api, clinicalContext }: {
  api: RhnApi
  clinicalContext: ClinicalContext
}) {
  const queryClient = useQueryClient()
  const patient = useInpatientPatientSelection(api, clinicalContext, 'ACTIVE', false)
  const [section, setSection] = useState<NurseSection>('PATIENTS')
  const [area, setArea] = useState<NurseArea>('EXECUTION')
  const [transferOpen, setTransferOpen] = useState(false)
  const [transferNotice, setTransferNotice] = useState('')
  const [assignTarget, setAssignTarget] = useState<{ episode: InpatientEpisode; initialBedId?: string } | null>(null)
  const [pickUnassignedBed, setPickUnassignedBed] = useState<InpatientBed | null>(null)
  const [printTarget, setPrintTarget] = useState<{ kind: 'ward' } | { kind: 'identity'; episodeId: string }>()
  const shift = useWardShiftWindow()
  const [handoffVisited, setHandoffVisited] = useState(false)
  const [taskEpisode, setTaskEpisode] = useState<string>()
  const wardBoard = useQuery({
    queryKey: ['inpatient-ward-board', clinicalContext.organization.id, clinicalContext.department.id,
      shift.from, shift.to],
    queryFn: () => api.inpatient.wardBoard(shift.from, shift.to),
  })
  const bedStatus = useMutation({
    mutationFn: ({ bed, status, reason }: {
      bed: InpatientBed
      status: 'AVAILABLE' | 'BLOCKED'
      reason: string
    }) => api.inpatient.changeBedStatus(bed.id, {
      expectedRevision: bed.revision, status, reason, commandCode: `BED-${crypto.randomUUID()}`,
    }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] }),
        queryClient.invalidateQueries({ queryKey: ['inpatient-ward-board'] }),
      ])
    },
  })
  const releaseBed = (bed: InpatientBed) => bedStatus.mutate({
    bed, status: 'AVAILABLE', reason: '床单位清洁消毒完成',
  })
  /** 已封床的恢复使用，其余封床。 */
  const toggleBedBlock = (bed: InpatientBed) => {
    const blocked = bed.displayStatus === 'BLOCKED'
    bedStatus.mutate({ bed, status: blocked ? 'AVAILABLE' : 'BLOCKED', reason: blocked ? '恢复床位使用' : '人工封床' })
  }
  // 病区级页签需要完整的在院名单与床位，不受患者池关键词筛选影响；无关键词时与患者池共用同一份缓存。
  const ward = useQuery({
    queryKey: ['inpatient-bootstrap', clinicalContext.organization.id, 'ACTIVE', ''],
    queryFn: () => api.inpatient.bootstrap('ACTIVE', ''),
  })
  const rawWardBeds = ward.data?.beds ?? []
  const rawWardEpisodes = ward.data?.episodes ?? []
  const wardScope = useInpatientWardScope(api, clinicalContext, rawWardBeds, rawWardEpisodes)
  const summariesByEpisode = useInpatientStationSummaries(api, clinicalContext)
  const scopedEpisodes = wardScope.filterEpisodes(patient.episodes)
  const wardBeds = wardScope.filterBeds(rawWardBeds)
  const wardEpisodes = wardScope.filterEpisodes(rawWardEpisodes)
  const scopedWardBoard = wardScope.filterWardBoard(wardBoard.data, wardEpisodes)
  const available = wardBeds.filter((value) => value.displayStatus === 'AVAILABLE').length
  const cleaning = wardBeds.filter((value) => value.displayStatus === 'CLEANING').length
  const unassignedCount = wardEpisodes.filter((value) => !value.bedId).length
  const metrics = scopedWardBoard?.metrics
  const error = patient.bootstrap.error || ward.error || wardBoard.error || bedStatus.error

  // 切换病区后若当前选中患者不属于新病区范围，自动取消选中，防止跨病区误操作。
  const selectedPatient = patient.selected
  const setSelectedPatientId = patient.setSelectedId
  useEffect(() => {
    if (!selectedPatient) return
    if (wardScope.selectedWardId && selectedPatient.wardId !== wardScope.selectedWardId) {
      setSelectedPatientId('')
    }
  }, [selectedPatient, setSelectedPatientId, wardScope.selectedWardId])

  const refreshOverview = () => {
    void queryClient.invalidateQueries({ queryKey: ['inpatient-ward-board'] })
    void queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] })
  }

  const feedback = (error || transferNotice) ? <>
    {error && <Alert>{errorMessage(error)}</Alert>}
    {transferNotice && <Alert tone="success" placement="inline">
      <div className="inpatient-alert-row">
        <span>{transferNotice}</span>
        <Button type="button" size="sm" variant="text" onClick={() => setTransferNotice('')}>关闭提示</Button>
      </div>
    </Alert>}
  </> : undefined
  /** 从病区看板、床位板或患者池进入某位患者的工作区。 */
  const openPatient = (id: string, nextArea: NurseArea = 'EXECUTION') => {
    // 患者池正按关键词筛选且不含该患者时，先清除筛选，否则选中会被立即复位。
    if (!scopedEpisodes.some((value) => value.id === id)) patient.clearSearch()
    patient.setSelectedId(id)
    setSection('PATIENTS')
    setArea(nextArea)
  }
  // 各页签对应不同的页面骨架，切换时页签条会重新挂载；用固定 id 在切换后把焦点还给当前页签，保证键盘连续操作。
  const focusSection = useRef<NurseSection | null>(null)
  useEffect(() => {
    if (focusSection.current !== section) return
    focusSection.current = null
    document.getElementById(`nurse-section-${section}-tab`)?.focus()
  }, [section])
  const changeSection = (value: NurseSection) => {
    if (value === 'HANDOFF' || value === 'OVERVIEW') {
      if (value === 'HANDOFF') setHandoffVisited(true)
      refreshOverview()
    }
    setTaskEpisode(undefined)
    focusSection.current = value
    setSection(value)
  }
  const sectionTabs = <Tabs value={section} onChange={changeSection} label="护士站页面" variant="line" items={[
    { value: 'PATIENTS', label: '在院患者', meta: wardEpisodes.length || undefined, tabId: 'nurse-section-PATIENTS-tab' },
    { value: 'OVERVIEW', label: '病区总览', tabId: 'nurse-section-OVERVIEW-tab', panelId: 'nurse-overview-panel' },
    { value: 'HANDOFF', label: '交接班', meta: metrics?.exceptionPatientCount || undefined,
      tabId: 'nurse-section-HANDOFF-tab', panelId: 'nurse-handoff-panel' },
  ]} />
  const selectedBoard = scopedWardBoard?.patients.find((value) => value.episodeId === patient.selected?.id)
  const nursingPrintAvailable = clinicalContext.department.sdDepartmentProperty === 'NURSING'
  const wardActions = <>{wardScope.wardControl}{nursingPrintAvailable && wardScope.wards.length > 0
    && <Button size="sm" variant="secondary" onClick={() => setPrintTarget({ kind: 'ward' })}>病区执行打印</Button>}</>
  const pageProps = { title: '病区护士站', eyebrow: '住院医疗 · 护理工作区', feedback, areaTabs: sectionTabs,
    headerActions: wardActions }

  const handleAssignFromBed = (bed: InpatientBed) => {
    const sameWard = wardEpisodes.filter((ep) => !ep.bedId && (!bed.wardId || !ep.wardId || ep.wardId === bed.wardId))
    const candidates = sameWard.length > 0 ? sameWard : wardEpisodes.filter((ep) => !ep.bedId)
    if (candidates.length === 1) {
      setAssignTarget({ episode: candidates[0], initialBedId: bed.id })
    } else if (candidates.length > 1) {
      setPickUnassignedBed(bed)
    }
  }


  return <>
    {section === 'OVERVIEW' ? <InpatientStationAreaPage {...pageProps}>
      <InpatientStationTabPanel id="nurse-overview-panel" fill>
        <div className="inpatient-station-overview">
          <div className="inpatient-station-overview__main">
            <div className="inpatient-station-overview__metrics">
              <WardMetricStrip value={scopedWardBoard} availableBeds={available} cleaningBeds={cleaning}
                unassignedPatients={unassignedCount} />
            </div>
            <WorkspaceColumns columns="minmax(0, 1fr) minmax(0, 1.3fr)" label="病区患者与床位">
              <InpatientWardBoard value={scopedWardBoard} loading={wardBoard.isPending} error={wardBoard.error}
                refreshing={wardBoard.isFetching || ward.isFetching} onRefresh={refreshOverview}
                selectedId={patient.selected?.id} onSelect={openPatient} />
              <BedBoard beds={wardBeds} loading={ward.isPending}
                busyBedId={bedStatus.isPending ? bedStatus.variables?.bed.id : undefined}
                selectedId={patient.selected?.id}
                summariesByEpisode={summariesByEpisode}
                unassignedCount={unassignedCount}
                headerActions={nursingPrintAvailable && wardScope.wards.length > 0 ? (
                  <Button size="sm" variant="secondary" onClick={() => setPrintTarget({ kind: 'ward' })}>集中打印执行单</Button>
                ) : undefined}
                onSelectEpisode={openPatient}
                onRelease={releaseBed}
                onBlock={toggleBedBlock}
                onAssignToBed={handleAssignFromBed}
                onPrintIdentity={(episodeId) => setPrintTarget({ kind: 'identity', episodeId })} />
            </WorkspaceColumns>
          </div>
          <WardFooterSummaryBar beds={wardBeds} episodes={wardEpisodes} board={scopedWardBoard}
            actions={nursingPrintAvailable && wardScope.wards.length > 0 ? (
              <Button size="sm" variant="secondary" onClick={() => setPrintTarget({ kind: 'ward' })}>集中打印执行单</Button>
            ) : undefined} />
        </div>
      </InpatientStationTabPanel>
    </InpatientStationAreaPage>
    : section === 'HANDOFF' ? null
    : !patient.selected ? <InpatientPatientPool {...pageProps}
      episodes={scopedEpisodes} keyword={patient.keyword} loading={patient.bootstrap.isPending}
      onKeywordChange={patient.setKeyword} onSearch={patient.search} onSelect={openPatient} />
    : <InpatientStationPatientWorkspace {...pageProps} api={api} episodes={scopedEpisodes}
      stationRole="NURSE" summariesByEpisode={summariesByEpisode}
      selected={patient.selected} selectedId={patient.selectedId} keyword={patient.keyword}
      loading={patient.bootstrap.isPending} onKeywordChange={patient.setKeyword} onSearch={patient.search}
      onSelect={patient.setSelectedId} onBack={() => {
        patient.setSelectedId('')
        setArea('EXECUTION')
      }} actions={<>{taskEpisode === patient.selected.id && <Button size="sm" variant="secondary"
        onClick={() => changeSection('HANDOFF')}>返回交接班</Button>}{nursingPrintAvailable && <Button size="sm" variant="secondary" onClick={() => setPrintTarget({ kind: 'identity', episodeId: patient.selected!.id })}>腕带与床头卡</Button>}
        {patient.selected.bedId
        ? <Button size="sm" variant="secondary" onClick={() => setTransferOpen(true)}>转床</Button>
        : <Button size="sm" variant="secondary" onClick={() => setAssignTarget({ episode: patient.selected! })}>分配床位</Button>}</>}
      tabs={<Tabs value={area} onChange={setArea} label="护士站工作区" variant="line"
        className="inpatient-station-tabbar" items={[
          { value: 'EXECUTION', label: '执行任务', meta: selectedBoard?.pendingTaskCount || undefined,
            panelId: 'nurse-execution-panel' },
          { value: 'MEDICATION', label: '药品签收与退回', meta: selectedBoard?.awaitingReceiptCount || undefined,
            panelId: 'nurse-medication-panel' },
          { value: 'ORDER_SHEET', label: '医嘱单', panelId: 'nurse-order-sheet-panel' },
          { value: 'NURSING', label: '护理记录', panelId: 'nurse-nursing-panel' },
          { value: 'TEMPERATURE', label: '体温单', panelId: 'nurse-temperature-panel' },
        ]} />}>
      {area === 'EXECUTION'
      && <InpatientStationTabPanel id="nurse-execution-panel" fill><InpatientOrderWorkspace api={api} episode={patient.selected}
        fixedWorkbench="NURSE" nurseArea="EXECUTION" /></InpatientStationTabPanel>}
      {area === 'MEDICATION'
      && <InpatientStationTabPanel id="nurse-medication-panel" fill><InpatientOrderWorkspace api={api} episode={patient.selected}
        fixedWorkbench="NURSE" nurseArea="MEDICATION" /></InpatientStationTabPanel>}
      {area === 'ORDER_SHEET' && <InpatientStationTabPanel id="nurse-order-sheet-panel" fill>
        <InpatientOrderSheetPanel key={patient.selected.id} api={api} episode={patient.selected} scope={clinicalContext.department.id} />
      </InpatientStationTabPanel>}
      {area === 'NURSING' && <InpatientStationTabPanel id="nurse-nursing-panel" fill>
      <InpatientNursingWorkspace api={api} episode={patient.selected}
        organizationName={clinicalContext.organization.name}
        onOpenTemperatureChart={() => setArea('TEMPERATURE')} /></InpatientStationTabPanel>}
      {area === 'TEMPERATURE' && <InpatientStationTabPanel id="nurse-temperature-panel" fill>
      <InpatientTemperatureChartPanel api={api} episode={patient.selected}
        organizationName={clinicalContext.organization.name} /></InpatientStationTabPanel>}
    </InpatientStationPatientWorkspace>}
    {handoffVisited && <Activity mode={section === 'HANDOFF' ? 'visible' : 'hidden'}>
      <InpatientStationAreaPage {...pageProps} areaTabs={section === 'HANDOFF' ? sectionTabs : undefined}
        headerActions={section === 'HANDOFF' ? wardActions : undefined}
        description="本班病区交接：汇总、患者交接要点与交接记录。">
        <InpatientStationTabPanel id="nurse-handoff-panel" fill>
          <InpatientShiftHandoffWorkspace api={api} episodes={wardEpisodes} wardId={wardScope.selectedWardId}
            onTask={(id, target) => {
              if (!wardEpisodes.some((episode) => episode.id === id)) return
              openPatient(id)
              setTaskEpisode(id)
              setArea(target)
            }}
            organizationId={clinicalContext.organization.id} departmentId={clinicalContext.department.id} />
        </InpatientStationTabPanel>
      </InpatientStationAreaPage>
    </Activity>}
    {printTarget?.kind === 'ward' && <InpatientNursingPrintDialog key={`ward-${clinicalContext.department.id}`} api={api}
      target={{ kind: 'ward', wards: wardScope.wards, selectedId: wardScope.selectedWardId }} onClose={() => setPrintTarget(undefined)} />}
    {printTarget?.kind === 'identity' && <InpatientNursingPrintDialog key={printTarget.episodeId} api={api}
      target={{ kind: 'identity', episodeId: printTarget.episodeId }} onClose={() => setPrintTarget(undefined)} />}
    {transferOpen && patient.selected && <TransferDialog api={api} episode={patient.selected} beds={patient.beds}
      onClose={() => setTransferOpen(false)} onSuccess={async (value) => {
        const previous = patient.selected
        const fromText = [previous?.wardName, previous?.roomName, previous?.bedNo].filter(Boolean).join(' ')
        const toText = [value.wardName, value.roomName, value.bedNo].filter(Boolean).join(' ')
        const movedWard = Boolean(previous?.wardId && value.wardId && previous.wardId !== value.wardId)
        const leftCurrentWard = Boolean(movedWard && wardScope.selectedWardId && value.wardId !== wardScope.selectedWardId)
        setTransferOpen(false)
        setTransferNotice(movedWard
          ? `${value.residentName}已从 ${fromText || '原床'} 跨区转至 ${toText || '目标床位'}，原床已进入待清洁状态${leftCurrentWard ? '，患者归属已移出当前病区' : ''}。`
          : `${value.residentName}已从 ${[previous?.roomName, previous?.bedNo].filter(Boolean).join(' ') || '原床'} 转至 ${[value.roomName, value.bedNo].filter(Boolean).join(' ') || '目标床位'}，原床已进入待清洁状态。`)
        patient.setSelectedId(leftCurrentWard ? '' : value.id)
        await Promise.all([
          patient.refresh(),
          queryClient.invalidateQueries({ queryKey: ['inpatient-ward-board'] }),
        ])
      }} />}
    {pickUnassignedBed && <Dialog title={`为 ${pickUnassignedBed.bedNo} 分配患者`}
      onClose={() => setPickUnassignedBed(null)}
      footer={<Button variant="secondary" onClick={() => setPickUnassignedBed(null)}>取消</Button>}>
      <SelectableList label="待分床患者列表">
        {wardEpisodes.filter((ep) => !ep.bedId).map((ep) => (
          <ListItemButton key={ep.id} title={`${ep.residentName} · ${ep.episodeNo}`}
            meta={ep.wardName ?? ep.departmentName}
            onSelect={() => {
              const targetBedId = pickUnassignedBed.id
              setPickUnassignedBed(null)
              setAssignTarget({ episode: ep, initialBedId: targetBedId })
            }} />
        ))}
      </SelectableList>
    </Dialog>}
    {assignTarget && <AssignBedDialog api={api} episode={assignTarget.episode} beds={patient.beds}
      initialBedId={assignTarget.initialBedId}
      onClose={() => setAssignTarget(null)} onSuccess={async (value) => {
        setAssignTarget(null)
        patient.setSelectedId(value.id)
        await Promise.all([
          patient.refresh(),
          queryClient.invalidateQueries({ queryKey: ['inpatient-ward-board'] }),
        ])
      }} />}
  </>
}

export default InpatientNurseStation
