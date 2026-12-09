import './workspace/pharmacy-content.css'
import type { ClinicalContext } from "../../shared/clinical/workContext";
import type { RhnApi } from "../../shared/rhnApi";
import './pharmacy-dispense-workbench.css'
import '../../styles/features/pharmacy-warehouse.css'
import { type PharmacyWorkspaceMode } from './workspace/pharmacyShared'
import { PageHeader } from '../../shared/ui'
import { usePharmacyWorkspace } from './workspace/usePharmacyWorkspace'
import { PharmacyQueryPanel } from './workspace/PharmacyQueryPanel'
import { PharmacyDispensingPanel } from './workspace/PharmacyDispensingPanel'
import { PharmacyOperationsPanel } from './workspace/PharmacyOperationsPanel'
import { PharmacyCancelDispensePanel } from './workspace/PharmacyCancelDispensePanel'
import { PharmacyReturnMedicationPanel } from './workspace/PharmacyReturnMedicationPanel'
export { parseTraceCodeBatch } from './workspace/pharmacyShared'
export { groupTraceCodesByPrefix } from './workspace/pharmacyShared'
export { usePharmacyWorkspace } from './workspace/usePharmacyWorkspace'
export { PharmacyQueryPanel } from './workspace/PharmacyQueryPanel'
export { PharmacyOperationsPanel } from './workspace/PharmacyOperationsPanel'
export { PharmacyDispensingPanel } from './workspace/PharmacyDispensingPanel'
export { PharmacyCancelDispensePanel } from './workspace/PharmacyCancelDispensePanel'
export { PharmacyReturnMedicationPanel } from './workspace/PharmacyReturnMedicationPanel'

export function PharmacyWorkspace({ api, clinicalContext, mode = 'dispensing' }: {
  api: RhnApi; clinicalContext: ClinicalContext; mode?: PharmacyWorkspaceMode
}) {
 const model = usePharmacyWorkspace({ api, clinicalContext, mode })
 return mode === 'query' ? <PharmacyQueryPanel model={model} />
   : mode === 'dispensing' ? <>
     <PageHeader compact eyebrow="药事管理 · 门诊药房" title="门诊发药"
       description="扫码或检索待发药患者，核对处方明细并完成配药与发药。" />
     <PharmacyDispensingPanel model={model} />
   </>
   : mode === 'cancel-dispense' ? <PharmacyCancelDispensePanel model={model} />
   : mode === 'returns' ? <PharmacyReturnMedicationPanel model={model} />
   : <PharmacyOperationsPanel model={model} />
}
