import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useFontSizePreference } from '../shared/preferences/useFontSizePreference'
import type { InpatientEpisode, InpatientOrder, InpatientOrderTask } from '../shared/api/inpatientApi'
import type { ReturnableWardMedicationLine, WardDelivery, WardMedicationReturnRequest } from '../shared/api/pharmacyApi'
import type { RhnApi } from '../shared/rhnApi'
import { InpatientOrderWorkspace } from '../features/inpatient/InpatientOrderWorkspace'
import { InpatientStationPatientWorkspace, InpatientStationTabPanel } from '../features/inpatient/InpatientStationShared'
import { Button, Tabs } from '../shared/ui'
import { inpatientSystemEnumSample, inpatientSystemEnumSampleName } from './inpatientSystemEnumSamples'

// 虚构数据:覆盖医嘱各状态、药房履约受阻、病区待签收批次与余药退回,供住院医嘱面板截图基线使用。
const episode = (index: number, patch: Partial<InpatientEpisode>): InpatientEpisode => ({
  id: `ep-${index}`, revision: 1, episodeNo: `ZY2026100${index}`, status: 'ADMITTED', residentId: `res-${index}`,
  residentName: `示例患者${index}`, healthRecordNo: `HR00${index}`, gender: '1', genderText: '男', birthDate: '1962-04-12',
  organizationId: 'org-1', departmentId: 'dept-1', departmentName: '内科', encounterId: `enc-${index}`, encounterNo: `E00${index}`,
  wardId: 'w1', wardName: '内科一病区', roomName: '301', bedNo: `${index}床`, admissionReason: '胸闷气促3天',
  conditionCode: 'GENERAL', paymentMethodCode: 'BASIC_MEDICAL_INSURANCE', nursingLevelCode: 'LEVEL_II',
  admittedAt: '2026-10-26T09:30:00+08:00', ...patch,
} as InpatientEpisode)

/** 模拟服务端翻译的 xxxText 字段与入院病情系统枚举缓存。 */
const withTexts = (value: InpatientEpisode): InpatientEpisode => ({ ...value, statusText: '在院',
  paymentMethodCodeText: inpatientSystemEnumSampleName('VIS_INPATIENT_PAYMENT_METHOD', value.paymentMethodCode),
  nursingLevelCodeText: inpatientSystemEnumSampleName('VIS_INPATIENT_NURSING_LEVEL', value.nursingLevelCode) })
const sampleQueryClient = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(['system-enum', 'VIS_INPATIENT_CONDITION'], inpatientSystemEnumSample('VIS_INPATIENT_CONDITION'))
  return client
}

const episodes: InpatientEpisode[] = [
  episode(1, { residentName: '张建国', conditionCode: 'CRITICAL', nursingLevelCode: 'SPECIAL' }),
  episode(2, { residentName: '李翠华', gender: '2', genderText: '女', birthDate: '1975-08-20', nursingLevelCode: 'LEVEL_I', conditionCode: 'URGENT' }),
  episode(3, { residentName: '王振华', paymentMethodCode: 'SELF_PAY' }),
  episode(4, { residentName: '赵秀兰', gender: '2', genderText: '女', birthDate: '1950-01-05', nursingLevelCode: 'LEVEL_III' }),
].map(withTexts)
const selected = episodes[1]

const baseOrder: InpatientOrder = {
  id: 'o', revision: 1, orderNo: 'IO', orderCategory: 'MEDICATION', durationType: 'TEMPORARY', status: 'DRAFT',
  episodeId: selected.id, episodeNo: selected.episodeNo, encounterId: selected.encounterId, residentId: selected.residentId,
  residentName: selected.residentName, organizationId: selected.organizationId, departmentId: selected.departmentId,
  itemCode: 'MED', itemName: '药品', authoredBy: 'user-1', authoredAt: '2026-10-28T08:30:00+08:00', tasks: [],
}
const orders: InpatientOrder[] = [
  { ...baseOrder, id: 'o1', orderNo: 'IO001', itemCode: 'MED002', itemName: '注射用头孢呋辛钠', dosageAmount: 1.5, dosageUnit: 'g', routeCode: 'IV', frequencyCode: 'Q12H', instructions: '皮试阴性后使用' },
  { ...baseOrder, id: 'o2', orderNo: 'IO002', orderCategory: 'NURSING', durationType: 'LONG_TERM', itemCode: 'NURSING', itemName: '一级护理' },
  { ...baseOrder, id: 'o3', orderNo: 'IO003', orderCategory: 'SERVICE', status: 'SIGNED', itemCode: 'LAB001', itemName: '血常规检查', instructions: '晨起空腹采血' },
  { ...baseOrder, id: 'o4', orderNo: 'IO004', durationType: 'LONG_TERM', status: 'ACTIVE', itemCode: 'MED001', itemName: '阿莫西林胶囊', dosageAmount: 0.5, dosageUnit: 'g', routeCode: 'PO', frequencyCode: 'TID' },
  { ...baseOrder, id: 'o5', orderNo: 'IO005', orderCategory: 'NURSING', durationType: 'LONG_TERM', status: 'ACTIVE', itemCode: 'NURSING', itemName: '低盐低脂饮食', instructions: '每日监测体重' },
  { ...baseOrder, id: 'o6', orderNo: 'IO006', durationType: 'LONG_TERM', status: 'STOPPED', itemCode: 'MED003', itemName: '0.9%氯化钠注射液', dosageAmount: 250, dosageUnit: 'ml', routeCode: 'IV', frequencyCode: 'QD',
    medicationClosure: { status: 'RETURN_REQUIRED', action: 'WARD_RETURN', dispensedQuantity: 10, consumedQuantity: 4, returnedQuantity: 1, returnableQuantity: 5, unitCode: '袋' } },
]

const baseTask: InpatientOrderTask = {
  id: 't', revision: 0, orderId: 'o4', orderNo: 'IO004', orderCategory: 'MEDICATION', durationType: 'LONG_TERM',
  episodeId: selected.id, encounterId: selected.encounterId, residentId: selected.residentId, residentName: selected.residentName,
  organizationId: selected.organizationId, departmentId: selected.departmentId, itemCode: 'MED001', itemName: '阿莫西林胶囊',
  dosageAmount: 0.5, dosageUnit: 'g', routeCode: 'PO', frequencyCode: 'TID', occurrenceNo: 1, scheduledAt: '2026-10-28T10:00:00+08:00',
  status: 'PLANNED', pharmacyFulfillmentRequired: true, pharmacyFulfilled: true, dispenseId: 'D-998877', netDispensedQuantity: 1,
  pharmacyFulfillmentStatus: 'COMPLETED', medicationConsumptions: [],
}
const tasks: InpatientOrderTask[] = [
  { ...baseTask, id: 't1' },
  { ...baseTask, id: 't2', orderId: 'o7', itemCode: 'MED004', itemName: '维生素C片', occurrenceNo: 2, dispenseId: undefined, netDispensedQuantity: 0, pharmacyFulfilled: false, pharmacyFulfillmentStatus: 'PENDING' },
  { ...baseTask, id: 't3', orderCategory: 'NURSING', itemCode: 'NURSING', itemName: '测量血压', occurrenceNo: 3, pharmacyFulfillmentRequired: false, pharmacyFulfilled: false, dispenseId: undefined, netDispensedQuantity: undefined, dosageAmount: undefined, dosageUnit: undefined, routeCode: undefined, frequencyCode: undefined },
  { ...baseTask, id: 't4', itemName: '头孢呋辛钠', itemCode: 'MED002', occurrenceNo: 1, scheduledAt: '2026-10-28T14:00:00+08:00', dispenseId: 'D-998878', routeCode: 'IV' },
  { ...baseTask, id: 't5', orderCategory: 'NURSING', itemCode: 'NURSING', itemName: '测量体温', occurrenceNo: 1, scheduledAt: '2026-10-28T08:00:00+08:00', status: 'EXECUTED', outcomeCode: 'GIVEN',
    executionNote: '体温 36.8℃，患者无不适', completedAt: '2026-10-28T08:05:00+08:00', completedBy: 'nurse-7', pharmacyFulfillmentRequired: false, pharmacyFulfilled: false,
    dispenseId: undefined, netDispensedQuantity: undefined, dosageAmount: undefined, dosageUnit: undefined, routeCode: undefined, frequencyCode: undefined },
]

const delivery = (id: string, status: WardDelivery['status'], extra: Partial<WardDelivery> = {}): WardDelivery => ({
  id, revision: 1, organizationId: 'org-1', stockSiteId: 'site-1', nursingUnitDepartmentId: 'dept-1', deliveryNo: `PS2026102800${id}`,
  status, stockSiteName: '住院药房', nursingUnitName: '内科一病区', createdAt: `2026-10-28T08:0${id}:00+08:00`, createdBy: 'pharmacist-1',
  dispatchedAt: '2026-10-28T08:05:00+08:00', dispatchedBy: 'pharmacist-1',
  lines: [{ id: `l${id}`, dispenseId: id === '1' ? 'D-998878' : `D-0${id}`, residentId: selected.residentId, encounterId: selected.encounterId,
    residentName: selected.residentName, medicationName: id === '1' ? '头孢呋辛钠' : '阿莫西林胶囊', expectedQuantity: 2, receivedQuantity: status === 'IN_TRANSIT' ? 0 : 2,
    unitCode: '支', status: status === 'IN_TRANSIT' ? 'PENDING' : 'RECEIVED' }], events: [], ...extra,
} as WardDelivery)
const deliveries: WardDelivery[] = [
  delivery('1', 'IN_TRANSIT'),
  delivery('2', 'RECEIVED', { receivedAt: '2026-10-27T16:20:00+08:00', receiptNote: '病区逐项核对无误' }),
]

const returnable: ReturnableWardMedicationLine = {
  originalDispenseId: 'D-0', originalDispenseLineId: 'DL-1', requestId: 'o6', residentId: selected.residentId, encounterId: selected.encounterId,
  stockSiteId: 'site-1', nursingUnitDepartmentId: 'dept-1', medicationName: '0.9%氯化钠注射液', issuedQuantity: 10, returnedQuantity: 1,
  consumedQuantity: 4, pendingReturnQuantity: 0, returnableQuantity: 5, unitCode: '袋', baseQuantityFactor: 1, baseUnitCode: '袋',
}
const returnRequest = {
  id: 'wr-1', revision: 0, requestNo: 'WMR001', status: 'IN_TRANSIT', organizationId: 'org-1', stockSiteId: 'site-1',
  nursingUnitDepartmentId: 'dept-1', residentId: selected.residentId, encounterId: selected.encounterId,
  requestedAt: '2026-10-27T17:00:00+08:00', requestedBy: 'nurse-1', requestNote: '停嘱后未使用', handedOverAt: '2026-10-27T17:05:00+08:00',
  lines: [{ id: 'wrl-1', requestId: 'o6', originalDispenseId: 'D-0', originalDispenseLineId: 'DL-1', dispenseTaskLineId: 'tl-1',
    medicationName: '0.9%氯化钠注射液', requestedQuantity: 1, unitCode: '袋', requestedBaseQuantity: 1, baseUnitCode: '袋' }], events: [],
} as unknown as WardMedicationReturnRequest

const resolve = <T,>(value: T) => () => Promise.resolve(value)
const api = {
  masterData: { activeMedicationRoutes: resolve([{ code: 'PO', name: '口服' }, { code: 'IV', name: '静脉滴注' }]) },
  inpatient: { doctorOrderWorklist: resolve({ orders }), nurseOrderWorklist: resolve({ tasks }) },
  pharmacy: { wardDeliveries: resolve(deliveries), returnableWardMedications: resolve([returnable]), wardMedicationReturns: resolve([returnRequest]) },
  residents: { allergies: resolve([]) },
} as unknown as RhnApi

/** 住院医嘱面板演示页:?view=doctor(默认) | nurse | medication;?composer=1 展开「开立医嘱」。 */
export function InpatientOrdersSample() {
  useFontSizePreference()
  const [client] = useState(sampleQueryClient)
  const params = new URLSearchParams(location.search)
  const view = params.get('view') ?? 'doctor'
  const [keyword, setKeyword] = useState('')
  const [area, setArea] = useState(view === 'doctor' ? 'ORDERS' : view === 'nurse' ? 'EXECUTION' : 'MEDICATION')
  const noop = () => undefined
  const doctor = view === 'doctor'
  return <main className="waiting-sample inpatient-orders-sample">
    <QueryClientProvider client={client}>
      <InpatientStationPatientWorkspace title={doctor ? '住院医生站' : '住院护士站'}
        eyebrow={doctor ? '住院医疗 · 临床工作区' : '住院护理 · 病区工作区'} episodes={episodes} selected={selected}
        selectedId={selected.id} keyword={keyword} loading={false} onKeywordChange={setKeyword}
        onSearch={event => event.preventDefault()} onSelect={noop} onBack={noop}
        actions={doctor ? <Button size="sm" variant="secondary">办理出院</Button> : undefined}
        tabs={doctor
          ? <Tabs value={area} onChange={setArea} label="住院医生工作区" variant="workspace" items={[
            { value: 'OVERVIEW', label: '患者概览', panelId: 'p1' }, { value: 'DIAGNOSES', label: '诊断', panelId: 'p2' },
            { value: 'ORDERS', label: '医嘱', panelId: 'p3' }, { value: 'RESULTS', label: '检查检验', panelId: 'p4' },
            { value: 'RECORDS', label: '住院病历', panelId: 'p5' }]} />
          : <Tabs value={area} onChange={setArea} label="住院护士工作区" variant="workspace" items={[
            { value: 'OVERVIEW', label: '患者概览', panelId: 'p1' }, { value: 'EXECUTION', label: '医嘱执行', panelId: 'p3' },
            { value: 'MEDICATION', label: '药品交接', panelId: 'p3' }, { value: 'NURSING', label: '护理记录', panelId: 'p4' }]} />}>
        <InpatientStationTabPanel id="p3" fill>
          <InpatientOrderWorkspace api={api} episode={selected} fixedWorkbench={doctor ? 'DOCTOR' : 'NURSE'}
            nurseArea={doctor ? undefined : area === 'MEDICATION' ? 'MEDICATION' : 'EXECUTION'} />
        </InpatientStationTabPanel>
      </InpatientStationPatientWorkspace>
    </QueryClientProvider>
  </main>
}
