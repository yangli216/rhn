import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { InpatientBed } from '../../shared/api/inpatientApi'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { Alert, Button, StatChips, Tabs } from '../../shared/ui'
import { InpatientNursingWorkspace } from './InpatientNursingWorkspace'
import { InpatientOrderWorkspace } from './InpatientOrderWorkspace'
import { InpatientShiftHandoffWorkspace } from './InpatientShiftHandoffWorkspace'
import { InpatientPatientPool, InpatientStationPatientWorkspace, InpatientStationTabPanel,
  useInpatientPatientSelection } from './InpatientStationShared'
import { InpatientTemperatureChartPanel } from './InpatientTemperatureChart'
import { currentWardShiftWindow, InpatientWardBoard } from './InpatientWardBoard'
import { AssignBedDialog, BedBoard, TransferDialog } from './InpatientWorkspace'

type NurseArea = 'OVERVIEW' | 'EXECUTION' | 'MEDICATION' | 'NURSING' | 'HANDOFF' | 'TEMPERATURE'

export function InpatientNurseStation({ api, clinicalContext }: {
  api: RhnApi
  clinicalContext: ClinicalContext
}) {
  const queryClient = useQueryClient()
  const patient = useInpatientPatientSelection(api, clinicalContext, 'ACTIVE', false)
  const [area, setArea] = useState<NurseArea>('OVERVIEW')
  const [transferOpen, setTransferOpen] = useState(false)
  const [assignOpen, setAssignOpen] = useState(false)
  const shift = useMemo(() => currentWardShiftWindow(), [
    clinicalContext.organization.id, clinicalContext.department.id,
  ])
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
  const available = patient.beds.filter((value) => value.displayStatus === 'AVAILABLE').length
  const occupied = patient.beds.filter((value) => value.displayStatus === 'OCCUPIED').length
  const cleaning = patient.beds.filter((value) => value.displayStatus === 'CLEANING').length
  const error = patient.bootstrap.error || wardBoard.error || bedStatus.error

  const feedback = error ? <Alert>{errorMessage(error)}</Alert> : undefined
  const selectEpisode = (id: string) => {
    patient.setSelectedId(id)
    setArea('EXECUTION')
  }

  return <>
    {!patient.selected ? <InpatientPatientPool title="病区护士站" eyebrow="住院医疗 · 护理工作区"
      description="先处理危重、逾期和重点护理患者，也可以按床号、住院号或姓名定位。" feedback={feedback}
      episodes={patient.episodes} keyword={patient.keyword} loading={patient.bootstrap.isPending}
      onKeywordChange={patient.setKeyword} onSearch={patient.search} onSelect={selectEpisode}
      summary={<StatChips items={[
        { label: '占用床位', value: occupied, note: clinicalContext.department.name },
        { label: '可用床位', value: available },
        { label: '待清洁', value: cleaning },
        { label: '需重点交接', value: wardBoard.data?.metrics.exceptionPatientCount ?? 0 },
      ]} />}
      footer={<details className="inpatient-nurse-pool-support">
        <summary><span>病区床位管理</span><small>空床 {available} · 待清洁 {cleaning}</small></summary>
        <div className="inpatient-nurse-pool-support__body">
          <BedBoard beds={patient.beds} onSelectEpisode={selectEpisode}
            onRelease={(bed) => bedStatus.mutate({ bed, status: 'AVAILABLE', reason: '床单位清洁消毒完成' })}
            onBlock={(bed) => bedStatus.mutate({ bed,
              status: bed.displayStatus === 'BLOCKED' ? 'AVAILABLE' : 'BLOCKED',
              reason: bed.displayStatus === 'BLOCKED' ? '恢复床位使用' : '人工封床' })} />
        </div>
      </details>} />
    : <InpatientStationPatientWorkspace title="病区护士站" eyebrow="住院医疗 · 护理工作区" feedback={feedback} episodes={patient.episodes}
      selected={patient.selected} selectedId={patient.selectedId} keyword={patient.keyword}
      loading={patient.bootstrap.isPending} onKeywordChange={patient.setKeyword} onSearch={patient.search}
      onSelect={patient.setSelectedId} onBack={() => {
        patient.setSelectedId('')
        setArea('OVERVIEW')
      }} actions={patient.selected.bedId
        ? <Button size="sm" variant="secondary" onClick={() => setTransferOpen(true)}>转床</Button>
        : <Button size="sm" variant="secondary" onClick={() => setAssignOpen(true)}>分配床位</Button>}
      tabs={<Tabs value={area} onChange={setArea} label="护士站工作区" variant="workspace" items={[
          { value: 'EXECUTION', label: '执行任务', meta: wardBoard.data?.metrics.pendingTaskCount,
            panelId: 'nurse-execution-panel' },
          { value: 'MEDICATION', label: '病区药品', meta: wardBoard.data?.metrics.awaitingReceiptBatchCount,
            panelId: 'nurse-medication-panel' },
          { value: 'NURSING', label: '护理记录', panelId: 'nurse-nursing-panel' },
          { value: 'TEMPERATURE', label: '体温单', panelId: 'nurse-temperature-panel' },
          { value: 'HANDOFF', label: '交接班', meta: wardBoard.data?.metrics.exceptionPatientCount,
            panelId: 'nurse-handoff-panel' },
          { value: 'OVERVIEW', label: '病区总览', panelId: 'nurse-overview-panel' },
        ]} />}>
      {area === 'OVERVIEW' && <InpatientStationTabPanel id="nurse-overview-panel">
        <section className="inpatient-metrics" aria-label="病区运行摘要">
          <div><span>在院患者</span><strong>{occupied}</strong><small>{clinicalContext.department.name}</small></div>
          <div><span>可用床位</span><strong>{available}</strong><small>可接收入院患者</small></div>
          <div><span>待清洁</span><strong>{cleaning}</strong><small>清洁后释放</small></div>
          <div><span>需重点交接</span><strong>{wardBoard.data?.metrics.exceptionPatientCount ?? 0}</strong><small>本班异常事项</small></div>
        </section>
        <InpatientWardBoard value={wardBoard.data} loading={wardBoard.isPending}
          selectedId={patient.selected.id} onSelect={patient.setSelectedId} />
        <BedBoard beds={patient.beds} selectedId={patient.selected.id} onSelectEpisode={patient.setSelectedId}
          onRelease={(bed) => bedStatus.mutate({ bed, status: 'AVAILABLE', reason: '床单位清洁消毒完成' })}
          onBlock={(bed) => bedStatus.mutate({ bed,
            status: bed.displayStatus === 'BLOCKED' ? 'AVAILABLE' : 'BLOCKED',
            reason: bed.displayStatus === 'BLOCKED' ? '恢复床位使用' : '人工封床' })} />
      </InpatientStationTabPanel>}
      {area === 'EXECUTION'
      && <InpatientStationTabPanel id="nurse-execution-panel" fill><InpatientOrderWorkspace api={api} episode={patient.selected}
        fixedWorkbench="NURSE" nurseArea="EXECUTION" /></InpatientStationTabPanel>}
      {area === 'MEDICATION'
      && <InpatientStationTabPanel id="nurse-medication-panel" fill><InpatientOrderWorkspace api={api} episode={patient.selected}
        fixedWorkbench="NURSE" nurseArea="MEDICATION" /></InpatientStationTabPanel>}
      {area === 'NURSING' && <InpatientStationTabPanel id="nurse-nursing-panel">
      <InpatientNursingWorkspace api={api} episode={patient.selected} /></InpatientStationTabPanel>}
      {area === 'HANDOFF' && <InpatientStationTabPanel id="nurse-handoff-panel">
      <InpatientShiftHandoffWorkspace api={api} episodes={patient.episodes} /></InpatientStationTabPanel>}
      {area === 'TEMPERATURE' && <InpatientStationTabPanel id="nurse-temperature-panel">
      <InpatientTemperatureChartPanel api={api} episode={patient.selected} /></InpatientStationTabPanel>}
    </InpatientStationPatientWorkspace>}
    {transferOpen && patient.selected && <TransferDialog api={api} episode={patient.selected} beds={patient.beds}
      onClose={() => setTransferOpen(false)} onSuccess={async (value) => {
        setTransferOpen(false)
        patient.setSelectedId(value.id)
        await patient.refresh()
      }} />}
    {assignOpen && patient.selected && <AssignBedDialog api={api} episode={patient.selected} beds={patient.beds}
      onClose={() => setAssignOpen(false)} onSuccess={async (value) => {
        setAssignOpen(false)
        patient.setSelectedId(value.id)
        await patient.refresh()
      }} />}
  </>
}

export default InpatientNurseStation
