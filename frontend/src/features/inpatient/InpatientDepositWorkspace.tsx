import type { ClinicalContext } from '../../shared/clinical/workContext'
import '../../styles/features/inpatient.css'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { Alert, Button, EmptyState, PageHeader } from '../../shared/ui'
import { InpatientBillingPanel } from './InpatientBillingPanel'
import { InpatientPatientContextBar, useInpatientPatientSelection } from './InpatientStationShared'

export function InpatientDepositWorkspace({ api, clinicalContext }: {
  api: RhnApi
  clinicalContext: ClinicalContext
}) {
  const patient = useInpatientPatientSelection(api, clinicalContext, 'ALL')
  return <>
    <PageHeader compact eyebrow="收费管理" title="住院预交金"
      description="收取预交金，核对每笔款项的抵扣、退款和可用余额。" />
    {patient.bootstrap.error && <Alert>{errorMessage(patient.bootstrap.error)}</Alert>}
    {patient.requestedEncounterMissing && <Alert tone="warning" placement="inline">
      <div className="inpatient-alert-row">
        <span>未在当前住院列表中找到目标患者，为避免误操作已暂停自动选中，请刷新列表或清空定位后手动选择。</span>
        <Button type="button" size="sm" variant="secondary" onClick={() => void patient.refresh()}>刷新列表</Button>
        <Button type="button" size="sm" variant="text" onClick={patient.clearRequestedEncounter}>清空定位</Button>
      </div>
    </Alert>}
    <InpatientPatientContextBar title="住院预交金" episodes={patient.episodes} selected={patient.selected}
      selectedId={patient.selectedId} keyword={patient.keyword} loading={patient.bootstrap.isPending}
      onKeywordChange={patient.setKeyword} onSearch={patient.search} onSelect={patient.setSelectedId} />
    {!patient.selected && !patient.bootstrap.isPending
      ? <EmptyState icon="billing" title="请选择住院记录" copy="可查询当前在院及历史出院患者的预交金记录。" />
      : patient.selected && <InpatientBillingPanel api={api} clinicalContext={clinicalContext} episode={patient.selected} view="deposits" />}
  </>
}

export default InpatientDepositWorkspace
