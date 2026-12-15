import type { ClinicalContext } from '../../shared/clinical/workContext'
import '../../styles/features/inpatient.css'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { Alert, EmptyState, PageHeader } from '../../shared/ui'
import { InpatientBillingPanel } from './InpatientBillingPanel'
import { InpatientPatientContextBar, useInpatientPatientSelection } from './InpatientStationShared'

export function InpatientBillingWorkspace({ api, clinicalContext }: {
  api: RhnApi
  clinicalContext: ClinicalContext
}) {
  const patient = useInpatientPatientSelection(api, clinicalContext, 'ALL')
  return <>
    <PageHeader compact eyebrow="收费管理" title="住院费用结算"
      description="查看费用明细和日清单，办理出院结算。" />
    {patient.bootstrap.error && <Alert>{errorMessage(patient.bootstrap.error)}</Alert>}
    <InpatientPatientContextBar title="住院费用结算" episodes={patient.episodes} selected={patient.selected}
      selectedId={patient.selectedId} keyword={patient.keyword} loading={patient.bootstrap.isPending}
      onKeywordChange={patient.setKeyword} onSearch={patient.search} onSelect={patient.setSelectedId} />
    {!patient.selected && !patient.bootstrap.isPending
      ? <EmptyState icon="billing" title="请选择住院记录" copy="可查询当前在院及历史出院患者的住院费用。" />
      : patient.selected && <InpatientBillingPanel api={api} clinicalContext={clinicalContext} episode={patient.selected} />}
  </>
}

export default InpatientBillingWorkspace
