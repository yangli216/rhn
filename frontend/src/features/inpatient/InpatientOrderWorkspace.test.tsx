import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { InpatientEpisode, InpatientOrder, InpatientOrderTask } from '../../shared/api/inpatientApi'
import type { ReturnableWardMedicationLine, WardDelivery, WardMedicationReturnRequest } from '../../shared/api/pharmacyApi'
import type { AllergyIntolerance } from '../../shared/api/residentsApi'
import type { RhnApi } from '../../shared/rhnApi'
import { InpatientOrderWorkspace, OrderComposer } from './InpatientOrderWorkspace'
import { inpatientSystemEnumMock } from '../../test/inpatientSystemEnums'

const episode: InpatientEpisode = {
  id: 'episode-1', revision: 1, episodeNo: 'ZY20260830001', status: 'ADMITTED', residentId: 'resident-1',
  residentName: '张三', healthRecordNo: 'HR001', gender: '1', birthDate: '1980-01-01',
  organizationId: 'org-1', departmentId: 'dept-1', departmentName: '综合病区', encounterId: 'encounter-1',
  encounterNo: 'E001', bedId: 'bed-1', bedNo: '01床', admittedAt: '2026-08-30T08:00:00+08:00',
}

const draftOrder: InpatientOrder = {
  id: 'order-draft', revision: 0, orderNo: 'IO001', orderCategory: 'NURSING', durationType: 'LONG_TERM',
  status: 'DRAFT', episodeId: episode.id, episodeNo: episode.episodeNo, encounterId: episode.encounterId,
  residentId: episode.residentId, residentName: episode.residentName, organizationId: episode.organizationId,
  departmentId: episode.departmentId, itemCode: 'NURSING', itemName: '一级护理', authoredBy: 'user-1',
  authoredAt: '2026-08-30T08:30:00+08:00', tasks: [],
}

const activeOrder: InpatientOrder = {
  ...draftOrder, id: 'order-active', revision: 2, orderNo: 'IO002', orderCategory: 'MEDICATION', status: 'ACTIVE',
  itemCode: 'MED001', itemName: '阿莫西林胶囊', dosageAmount: 0.5, dosageUnit: 'g', routeCode: 'PO', frequencyCode: 'TID',
  signedBy: 'doctor-1', signedAt: '2026-08-30T08:35:00+08:00', verifiedBy: 'nurse-1', verifiedAt: '2026-08-30T08:40:00+08:00',
}

const medicationDraft: InpatientOrder = {
  ...draftOrder, id: 'order-medication-draft', orderNo: 'IO004', orderCategory: 'MEDICATION',
  itemCode: 'MED001', itemName: '阿莫西林胶囊', dosageAmount: 0.5, dosageUnit: 'g', routeCode: 'PO',
  frequencyCode: 'TID',
}

const signedOrder: InpatientOrder = {
  ...draftOrder, id: 'order-signed', revision: 1, orderNo: 'IO003', durationType: 'TEMPORARY', status: 'SIGNED',
  itemName: '监测血糖', signedBy: 'doctor-1', signedAt: '2026-08-30T08:45:00+08:00',
}

const plannedTask: InpatientOrderTask = {
  id: 'task-1', revision: 0, orderId: activeOrder.id, orderNo: activeOrder.orderNo,
  orderCategory: activeOrder.orderCategory, durationType: activeOrder.durationType, episodeId: episode.id,
  encounterId: episode.encounterId, residentId: episode.residentId, residentName: episode.residentName,
  organizationId: episode.organizationId, departmentId: episode.departmentId, itemCode: activeOrder.itemCode,
  itemName: activeOrder.itemName, dosageAmount: activeOrder.dosageAmount, dosageUnit: activeOrder.dosageUnit,
  routeCode: activeOrder.routeCode, frequencyCode: activeOrder.frequencyCode, occurrenceNo: 1,
  scheduledAt: '2026-08-30T10:00:00+08:00', status: 'PLANNED', pharmacyFulfillmentRequired: true,
  pharmacyFulfilled: true, dispenseId: '998877', netDispensedQuantity: 1, pharmacyFulfillmentStatus: 'COMPLETED',
  medicationConsumptions: [],
}

function renderWorkspace(api: RhnApi, value: InpatientEpisode = episode, fixedWorkbench?: 'DOCTOR' | 'NURSE') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}><InpatientOrderWorkspace api={api} episode={value}
    fixedWorkbench={fixedWorkbench} /></QueryClientProvider>)
}

function mockApi(orders: InpatientOrder[], tasks: InpatientOrderTask[] = [], deliveries: WardDelivery[] = []) {
  return {
    masterData: { activeMedicationRoutes: vi.fn().mockResolvedValue([]), activeOrderFrequencies: vi.fn().mockResolvedValue([]) },
    dictionaries: { systemEnum: inpatientSystemEnumMock() },
    inpatient: {
      doctorOrderWorklist: vi.fn().mockResolvedValue({ orders }),
      nurseOrderWorklist: vi.fn().mockResolvedValue({ tasks }),
      createOrderDraft: vi.fn(), signOrder: vi.fn().mockResolvedValue(draftOrder),
      withdrawOrder: vi.fn().mockResolvedValue(draftOrder),
      deleteOrderDraft: vi.fn().mockResolvedValue(undefined),
      verifyOrder: vi.fn().mockResolvedValue(activeOrder), planOrder: vi.fn().mockResolvedValue(activeOrder),
      stopOrder: vi.fn().mockResolvedValue({ ...activeOrder, status: 'STOPPED' }),
      executeOrderTask: vi.fn().mockResolvedValue({ ...plannedTask, status: 'EXECUTED' }),
      executeOrderTasksBatch: vi.fn().mockImplementation((items: { taskId: string }[]) => Promise.resolve({
        succeededTaskIds: items.map((item) => item.taskId), failures: [],
      })),
      skipOrderTask: vi.fn().mockResolvedValue({ ...plannedTask, status: 'SKIPPED' }),
    },
    pharmacy: {
      wardDeliveries: vi.fn().mockResolvedValue(deliveries),
      receiveWardDelivery: vi.fn().mockImplementation((_id: string) => Promise.resolve(deliveries[0])),
      returnableWardMedications: vi.fn().mockResolvedValue([]),
      wardMedicationReturns: vi.fn().mockResolvedValue([]),
      createWardMedicationReturn: vi.fn(),
      handOverWardMedicationReturn: vi.fn(),
    },
    residents: { allergies: vi.fn().mockResolvedValue([]) },
  } as unknown as RhnApi
}

describe('OrderComposer', () => {
  it('switches among medication, service and nursing entry and creates a nursing draft', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('crypto', { randomUUID: () => 'request-1' })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={queryClient}>
      <OrderComposer api={{ masterData: { activeMedicationRoutes: vi.fn().mockResolvedValue([]), activeOrderFrequencies: vi.fn().mockResolvedValue([]) } } as unknown as RhnApi}
        episode={episode} onCreate={onCreate} />
    </QueryClientProvider>)

    expect(screen.getByRole('combobox', { name: '搜索住院药品' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('combobox', { name: '医嘱类别' }))
    await userEvent.click(screen.getByRole('option', { name: '诊疗' }))
    expect(screen.getByRole('combobox', { name: '搜索住院诊疗项目' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('combobox', { name: '医嘱类别' }))
    await userEvent.click(screen.getByRole('option', { name: '护理' }))
    await userEvent.click(screen.getByRole('combobox', { name: '医嘱时效' }))
    await userEvent.click(screen.getByRole('option', { name: '长期' }))
    await userEvent.type(screen.getByLabelText('护理医嘱内容'), '一级护理')
    await userEvent.type(screen.getByLabelText('住院医嘱执行说明'), '每两小时巡视')
    await userEvent.click(screen.getByRole('button', { name: '保存草稿' }))

    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
      episodeId: episode.id, orderCategory: 'NURSING', durationType: 'LONG_TERM', itemCode: 'NURSING',
      itemName: '一级护理', instructions: '每两小时巡视', commandCode: 'ORDER-CREATE-request-1',
    })))
  })
})

describe('InpatientOrderWorkspace', () => {
  it('locks the workbench to the owning station without exposing the other role tab', async () => {
    const doctor = renderWorkspace(mockApi([activeOrder], [plannedTask]), episode, 'DOCTOR')
    expect(await screen.findByText('患者医嘱')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /护士执行/ })).not.toBeInTheDocument()
    doctor.unmount()

    renderWorkspace(mockApi([signedOrder], [plannedTask]), episode, 'NURSE')
    expect(await screen.findByText('待核对医嘱')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /医生医嘱/ })).not.toBeInTheDocument()
  })

  it('requires allergy review and an override reason before signing a matched medication order', async () => {
    const allergy: AllergyIntolerance = {
      id: 'allergy-1', revision: 0, residentId: episode.residentId, assertionType: 'ALLERGY',
      categoryCode: 'DRUG', clinicalStatus: 'ACTIVE', verificationStatus: 'CONFIRMED',
      informationSource: 'MEDICAL_RECORD', substanceCode: 'MED001', substanceDisplay: '阿莫西林',
      reactionSeverity: 'SEVERE', reactionText: '全身皮疹', recordedAt: '2026-08-30T08:00:00+08:00',
    }
    const api = mockApi([medicationDraft])
    api.residents.allergies = vi.fn().mockResolvedValue([allergy])
    vi.stubGlobal('crypto', { randomUUID: () => 'allergy-sign' })
    renderWorkspace(api)

    await userEvent.click(await screen.findByRole('button', { name: '核对并签署' }))
    expect(screen.getByText('有效药物过敏：阿莫西林')).toBeInTheDocument()
    const submit = screen.getByRole('button', { name: '确认签署' })
    expect(submit).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox', { name: '我已核对患者药物过敏信息及本次用药' }))
    await userEvent.type(screen.getByLabelText('继续签署理由 阿莫西林胶囊'), '无替代药，严密监护下使用')
    await userEvent.click(submit)

    await waitFor(() => expect(api.inpatient.signOrder).toHaveBeenCalledWith(
      medicationDraft.id, medicationDraft.revision, 'ORDER-SIGN-allergy-sign', true,
      '无替代药，严密监护下使用',
    ))
  })

  it('creates and hands over an unused ward medication return from the nursing workbench', async () => {
    const returnable: ReturnableWardMedicationLine = {
      originalDispenseId: 'dispense-1', originalDispenseLineId: 'dispense-line-1', requestId: activeOrder.id,
      residentId: episode.residentId, encounterId: episode.encounterId, stockSiteId: 'site-1',
      nursingUnitDepartmentId: episode.departmentId, medicationName: activeOrder.itemName,
      issuedQuantity: 2, returnedQuantity: 0, consumedQuantity: 1, pendingReturnQuantity: 0,
      returnableQuantity: 1, unitCode: '粒', baseQuantityFactor: 1, baseUnitCode: '粒',
      deliveryNo: 'WD26083100001', dispensedAt: '2026-08-31T08:30:00+08:00', stockSiteName: '住院药房',
    }
    const requested: WardMedicationReturnRequest = {
      id: 'ward-return-1', revision: 0, requestNo: 'WMR001', status: 'REQUESTED',
      organizationId: episode.organizationId, stockSiteId: 'site-1', nursingUnitDepartmentId: episode.departmentId,
      residentId: episode.residentId, encounterId: episode.encounterId,
      requestedAt: '2026-08-31T09:00:00+08:00', requestedBy: 'nurse-1', requestNote: '停嘱后未使用',
      lines: [{ id: 'ward-return-line-1', requestId: activeOrder.id, originalDispenseId: 'dispense-1',
        originalDispenseLineId: 'dispense-line-1', dispenseTaskLineId: 'task-line-1',
        medicationName: activeOrder.itemName, requestedQuantity: 1, unitCode: '粒',
        requestedBaseQuantity: 1, baseUnitCode: '粒' }], events: [],
    }
    const handedOver: WardMedicationReturnRequest = {
      ...requested, revision: 1, status: 'IN_TRANSIT', handedOverAt: '2026-08-31T09:05:00+08:00',
      handedOverBy: 'nurse-1', handoverNote: '护士与配送员当面核对交出',
    }
    const api = mockApi([activeOrder])
    api.pharmacy.returnableWardMedications = vi.fn().mockResolvedValue([returnable])
    api.pharmacy.createWardMedicationReturn = vi.fn().mockRejectedValueOnce(new Error('申请回写超时')).mockResolvedValue(requested)
    api.pharmacy.handOverWardMedicationReturn = vi.fn().mockRejectedValueOnce(new Error('交出回写超时')).mockResolvedValue(handedOver)
    vi.stubGlobal('crypto', { randomUUID: vi.fn().mockReturnValueOnce('create').mockReturnValueOnce('handover').mockReturnValue('unexpected') })
    const initial = renderWorkspace(api)

    await userEvent.click(await screen.findByRole('tab', { name: /护士执行/ }))
    const panel = await screen.findByRole('region', { name: '病区余药退回' })
    expect(within(panel).getByText('当前可退').parentElement).toHaveTextContent('1 粒')
    expect(within(panel).getByText(/^交接单 WD26083100001 · 08.31 08:30 发药 · 住院药房$/)).toBeInTheDocument()
    await userEvent.click(within(panel).getByRole('button', { name: '创建退药申请' }))
    expect(await screen.findByText(/申请回写超时/)).toBeInTheDocument()
    initial.unmount()
    renderWorkspace(api)
    await userEvent.click(await screen.findByRole('tab', { name: /护士执行/ }))
    expect(await screen.findByText(/上次申请结果未确认/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '创建退药申请' }))
    expect(vi.mocked(api.pharmacy.createWardMedicationReturn).mock.calls[1]).toEqual(vi.mocked(api.pharmacy.createWardMedicationReturn).mock.calls[0])
    await waitFor(() => expect(api.pharmacy.createWardMedicationReturn).toHaveBeenCalledWith({
      encounterId: episode.encounterId,
      commandCode: 'WARD-RETURN-CREATE-dispense-line-1-create',
      note: '停嘱后未使用，申请退回药房',
      lines: [{ originalDispenseLineId: 'dispense-line-1', quantity: 1 }],
    }))

    const requestCard = await screen.findByRole('article', { name: '退药申请 WMR001' })
    await userEvent.type(within(requestCard).getByLabelText('交出备注 WMR001'), '护士与配送员当面核对交出')
    await userEvent.click(within(requestCard).getByRole('button', { name: '确认交出' }))
    expect(await screen.findByText(/交出回写超时/)).toBeInTheDocument()
    await userEvent.click(within(requestCard).getByRole('button', { name: '确认交出' }))
    expect(vi.mocked(api.pharmacy.handOverWardMedicationReturn).mock.calls[1]).toEqual(vi.mocked(api.pharmacy.handOverWardMedicationReturn).mock.calls[0])
    await waitFor(() => expect(api.pharmacy.handOverWardMedicationReturn).toHaveBeenCalledWith('ward-return-1', {
      expectedRevision: 0,
      commandCode: 'WARD-RETURN-HANDOVER-ward-return-1-handover',
      note: '护士与配送员当面核对交出',
    }))
    expect(await within(requestCard).findByText(/等待药房逐项验收/)).toBeInTheDocument()
  })

  it('does not report zero balance when return requests fail to load', async () => {
    const api = mockApi([activeOrder])
    vi.mocked(api.pharmacy.wardMedicationReturns).mockRejectedValueOnce(new Error('退药单读取失败'))
    renderWorkspace(api, episode, 'NURSE')
    const panel = within(await screen.findByRole('region', { name: '病区余药退回' }))
    expect(await screen.findByText(/退药单读取失败/)).toBeInTheDocument()
    expect(panel.queryByText(/无可退余药/)).not.toBeInTheDocument()
    await userEvent.click(panel.getByRole('button', { name: '刷新' }))
    expect(await panel.findByText('暂无可退余药')).toBeInTheDocument()
  })

  it.each([['IN_TRANSIT', '在途待收'], ['DISCREPANCY', '交接差异'], ['RECEIVED', '病区待退']])(
    'distinguishes %s before stopping', async (status, label) => {
      const delivery = { status, lines: [{ dispenseId: plannedTask.dispenseId }] } as WardDelivery
      renderWorkspace(mockApi([{ ...activeOrder, tasks: [plannedTask] }], [], [delivery]))
      await userEvent.click(await screen.findByRole('button', { name: '停嘱' }))
      expect(within(screen.getByRole('region', { name: /药品去向/ })).getByText(label)).toBeInTheDocument()
    })

  it('does not infer a return quantity from the first of several dispensing batches', async () => {
    const tasks = [plannedTask, { ...plannedTask, id: 'other-task', dispenseId: 'other-dispense' }]
    renderWorkspace(mockApi([{ ...activeOrder, tasks }]))
    await userEvent.click(await screen.findByRole('button', { name: '停嘱' }))
    expect(screen.getByText(/暂无法核实药品余量/)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /药品去向/ })).not.toBeInTheDocument()
  })

  it('previews automatic pharmacy cancellation before stopping an unfulfilled medication order', async () => {
    const api = mockApi([activeOrder])
    vi.stubGlobal('crypto', { randomUUID: () => 'stop-auto-cancel' })
    renderWorkspace(api)

    await userEvent.click(await screen.findByRole('button', { name: '停嘱' }))
    const closure = screen.getByRole('region', { name: '药品去向 阿莫西林胶囊' })
    expect(within(closure).getByText('未发药，停嘱后自动取消')).toBeInTheDocument()
    expect(within(closure).getByText('自动取消')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '确认停嘱' }))
    await waitFor(() => expect(api.inpatient.stopOrder).toHaveBeenCalledWith(
      activeOrder.id, activeOrder.revision, '病情变化，停止执行', 'ORDER-STOP-stop-auto-cancel',
    ))
  })

  it('matches a lost response to its creation event after reload without resubmission', async () => {
    const commandCode = 'WARD-RETURN-CREATE-line-7-original'
    sessionStorage.setItem('WARD-RETURN-CREATE-line-7', JSON.stringify({ commandCode, quantity: 1 }))
    const api = mockApi([activeOrder])
    api.pharmacy.wardMedicationReturns = vi.fn().mockResolvedValue([{
      id: 'return-7', encounterId: episode.encounterId, requestNo: 'WMR007', status: 'REQUESTED',
      requestedAt: activeOrder.authoredAt, events: [{ eventType: 'CREATED', commandCode }],
      lines: [{ id: 'row', originalDispenseLineId: 'line-7', medicationName: activeOrder.itemName, requestedQuantity: 1 }],
    }])
    renderWorkspace(api)
    await userEvent.click(await screen.findByRole('tab', { name: /护士执行/ }))
    expect(await screen.findByText(/已核实退药申请 WMR007/)).toBeInTheDocument()
    expect(sessionStorage.getItem('WARD-RETURN-CREATE-line-7')).toBeNull()
    expect(api.pharmacy.createWardMedicationReturn).not.toHaveBeenCalled()
  })

  it('lists transit and partially returned batches separately after stopping', async () => {
    renderWorkspace(mockApi([{ ...activeOrder, status: 'STOPPED', medicationClosure: {
      status: 'RETURN_REQUIRED', action: 'MIXED', batches: [
        { originalDispenseLineId: '1', deliveryNo: 'WD1', action: 'WAIT_RECEIPT', deliveryStatus: 'IN_TRANSIT', returnableQuantity: 0 },
        { originalDispenseLineId: '2', deliveryNo: 'WD2', action: 'WARD_RETURN', dispensedQuantity: 5, consumedQuantity: 1,
          returnedQuantity: 1, pendingReturnQuantity: 1, returnableQuantity: 2, unitCode: '粒' },
      ],
    } }]))
    expect(await screen.findByText('第 1 批 · WD1')).toBeInTheDocument()
    expect(screen.getByText('在途待收')).toBeInTheDocument()
    expect(screen.getByText('病区待退')).toBeInTheDocument()
    expect(screen.getByText('已发 5 · 已用 1 · 已退 1 · 申请中 1 · 可退 2 粒')).toBeInTheDocument()
  })

  it('shows the immutable medication closure and returnable ward quantity after stopping', async () => {
    const stoppedOrder: InpatientOrder = {
      ...activeOrder, status: 'STOPPED', revision: 3, stoppedBy: 'doctor-1',
      stoppedAt: '2026-08-31T09:00:00+08:00', stopReason: '病情变化，停止执行',
      medicationClosure: {
        status: 'RETURN_REQUIRED', dispenseTaskId: 'dispense-task-1', pharmacyTaskStatus: 'RETURN_REQUIRED',
        dispensedQuantity: 10, consumedQuantity: 4, returnedQuantity: 1, returnableQuantity: 5, unitCode: '粒',
        deliveryId: 'delivery-1', deliveryStatus: 'RECEIVED', action: 'WARD_RETURN',
      },
    }
    const api = mockApi([stoppedOrder])
    vi.mocked(api.pharmacy.wardDeliveries).mockRejectedValue(new Error('交接查询失败'))
    renderWorkspace(api)

    const closure = await screen.findByRole('region', { name: '药品去向 阿莫西林胶囊' })
    expect(within(closure).getByText('病区余药 5 粒，待退')).toBeInTheDocument()
    expect(within(closure).getByText('病区待退')).toBeInTheDocument()
    expect(within(closure).getByText('已发 10 · 已用 4 · 已退 1 · 可退 5 粒')).toBeInTheDocument()
  })

  it('lets the doctor sign a draft and plan one exact execution time for an active order', async () => {
    const api = mockApi([draftOrder, activeOrder])
    vi.stubGlobal('crypto', { randomUUID: () => 'request-2' })
    renderWorkspace(api)

    await userEvent.click(await screen.findByRole('button', { name: '签署' }))
    await waitFor(() => expect(api.inpatient.signOrder).toHaveBeenCalledWith(
      draftOrder.id, draftOrder.revision, 'ORDER-SIGN-request-2', undefined, undefined,
    ))
    await userEvent.click(screen.getByRole('button', { name: '安排时点' }))
    await userEvent.click(screen.getByRole('button', { name: '生成任务' }))

    await waitFor(() => expect(api.inpatient.planOrder).toHaveBeenCalledWith(
      activeOrder.id, activeOrder.revision, [expect.any(String)], 'ORDER-PLAN-request-2',
    ))
  })

  it('lets the nurse verify signed orders and execute or skip planned tasks', async () => {
    const secondTask = { ...plannedTask, id: 'task-2', itemName: '雾化吸入', orderNo: 'IO004' }
    const api = mockApi([signedOrder, activeOrder], [plannedTask, secondTask])
    vi.stubGlobal('crypto', { randomUUID: () => 'request-3' })
    renderWorkspace(api)

    await userEvent.click(await screen.findByRole('tab', { name: /护士执行/ }))
    await userEvent.click(screen.getByRole('button', { name: '核对通过' }))
    await waitFor(() => expect(api.inpatient.verifyOrder).toHaveBeenCalledWith(
      signedOrder.id, signedOrder.revision, 'ORDER-VERIFY-request-3',
    ))
    const medicationRow = screen.getByText('阿莫西林胶囊').closest('tr')!
    await userEvent.type(within(medicationRow).getByLabelText('执行备注 阿莫西林胶囊'), '患者已服药')
    await userEvent.click(within(medicationRow).getByRole('button', { name: '执行' }))
    await waitFor(() => expect(api.inpatient.executeOrderTask).toHaveBeenCalledWith(
      plannedTask.id, plannedTask.revision, 'COMPLETED', '患者已服药', 'ORDER-TASK-EXECUTE-request-3',
    ))
    const aerosolRow = screen.getByText('雾化吸入').closest('tr')!
    await userEvent.click(within(aerosolRow).getByLabelText('跳过原因 雾化吸入'))
    await userEvent.click(screen.getByRole('option', { name: '病情变化' }))
    await userEvent.click(within(aerosolRow).getByRole('button', { name: '跳过' }))
    await waitFor(() => expect(api.inpatient.skipOrderTask).toHaveBeenCalledWith(
      secondTask.id, secondTask.revision, 'CLINICAL_CHANGE', undefined, 'ORDER-TASK-SKIP-request-3',
    ))
  })

  it('shows request-level pharmacy fulfillment and blocks administration until dispensing is complete', async () => {
    const awaitingDispense = {
      ...plannedTask, pharmacyFulfilled: false, dispenseId: undefined, netDispensedQuantity: 0,
      pharmacyFulfillmentStatus: 'NOT_INTAKE', pharmacyFulfillmentStatusText: '待药房接收',
    }
    const api = mockApi([activeOrder], [awaitingDispense])
    renderWorkspace(api)

    await userEvent.click(await screen.findByRole('tab', { name: /护士执行/ }))
    const taskRow = screen.getByRole('row', { name: '阿莫西林胶囊 第 1 次执行任务' })
    expect(within(taskRow).getByText('待药房接收')).toBeInTheDocument()
    expect(within(taskRow).getByText(/发药完成后方可执行/)).toBeInTheDocument()
    expect(within(taskRow).getByRole('button', { name: '待发药' })).toBeDisabled()
    expect(within(taskRow).getByRole('button', { name: '跳过' })).toBeEnabled()
  })

  it('lets the ward receive a dispatched batch before medication administration', async () => {
    const delivery: WardDelivery = {
      id: 'delivery-1', revision: 1, organizationId: episode.organizationId, stockSiteId: 'site-1',
      nursingUnitDepartmentId: episode.departmentId, deliveryNo: 'PS20260831001', status: 'IN_TRANSIT',
      stockSiteName: '住院药房', nursingUnitName: episode.departmentName, createdAt: '2026-08-31T08:00:00+08:00',
      createdBy: 'pharmacist-1', dispatchedAt: '2026-08-31T08:05:00+08:00', dispatchedBy: 'pharmacist-1',
      lines: [{ id: 'delivery-line-1', dispenseId: plannedTask.dispenseId!, residentId: episode.residentId,
        encounterId: episode.encounterId, residentName: episode.residentName, medicationName: plannedTask.itemName,
        expectedQuantity: 1, receivedQuantity: 0, unitCode: '粒', status: 'PENDING' }], events: [],
    }
    const api = mockApi([{ ...activeOrder, tasks: [plannedTask] }], [plannedTask], [delivery])
    renderWorkspace(api)
    expect(await screen.findByText('待执行 1 · 待签收 1')).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('tab', { name: /护士执行/ }))
    expect(screen.getByRole('region', { name: '病区药品交接' })).toHaveTextContent('1 批待签收')
    expect(screen.getByRole('button', { name: '待签收' })).toBeDisabled()
    expect(screen.queryByRole('checkbox', { name: /选择执行 阿莫西林胶囊/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '数量无误，确认签收' }))

    await waitFor(() => expect(api.pharmacy.receiveWardDelivery).toHaveBeenCalledWith(delivery.id, {
      expectedRevision: delivery.revision,
      commandCode: 'WARD-RECEIVE-delivery-1-MATCHED',
      note: '病区逐项核对无误',
      lines: [{ lineId: 'delivery-line-1', receivedQuantity: 1 }],
    }))
  })

  it('excludes medication from individual and batch execution when delivery lookup fails and allows retry', async () => {
    const nursing = { ...plannedTask, id: 'care', itemName: '护理项目', orderCategory: 'NURSING' as const,
      pharmacyFulfillmentRequired: false, pharmacyFulfilled: false, dispenseId: undefined }
    const api = mockApi([activeOrder], [plannedTask, nursing])
    vi.mocked(api.pharmacy.wardDeliveries).mockRejectedValueOnce(new Error('交接查询失败'))
    renderWorkspace(api, episode, 'NURSE')
    const row = await screen.findByRole('row', { name: /阿莫西林胶囊 第 1 次执行任务/ })
    expect(within(row).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(within(row).getByRole('button', { name: '交接待核实' })).toBeDisabled()
    await userEvent.click(screen.getByLabelText('选择当前可执行任务'))
    await userEvent.click(screen.getByRole('button', { name: '执行所选' }))
    await waitFor(() => expect(api.inpatient.executeOrderTasksBatch).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.inpatient.executeOrderTasksBatch).mock.calls[0][0]).toEqual([{ taskId: 'care', expectedRevision: 0 }])
    expect(api.inpatient.executeOrderTask).not.toHaveBeenCalled()
    await screen.findByText('已完成 1 项执行。')
    expect(await screen.findByLabelText(/选择执行 阿莫西林胶囊/)).toBeInTheDocument()
  })

  it('groups tasks by execution time and safely executes the selected available tasks', async () => {
    const secondTask = { ...plannedTask, id: 'task-2', itemName: '维生素 C', orderNo: 'IO004', occurrenceNo: 2 }
    const awaitingDispense = { ...plannedTask, id: 'task-3', itemName: '头孢呋辛', orderNo: 'IO005', occurrenceNo: 3,
      pharmacyFulfilled: false, dispenseId: undefined, netDispensedQuantity: 0, pharmacyFulfillmentStatus: 'PENDING' }
    const api = mockApi([activeOrder], [plannedTask, secondTask, awaitingDispense])
    vi.stubGlobal('crypto', { randomUUID: () => 'batch-request' })
    renderWorkspace(api)

    await userEvent.click(await screen.findByRole('tab', { name: /护士执行/ }))
    expect(screen.getByRole('rowgroup', { name: /10:00执行任务/ })).toHaveTextContent('3 项待执行 · 共 3 项')
    const selectAvailable = screen.getByRole('checkbox', { name: '选择当前可执行任务' })
    expect(selectAvailable.closest('label')).toHaveTextContent('选择当前可执行 2 项')
    await userEvent.click(selectAvailable)
    await userEvent.type(screen.getByLabelText('批量执行备注'), '同一时点床旁核对完成')
    await userEvent.click(screen.getByRole('button', { name: '执行所选' }))

    await waitFor(() => expect(api.inpatient.executeOrderTasksBatch).toHaveBeenCalledTimes(1))
    expect(api.inpatient.executeOrderTasksBatch).toHaveBeenCalledWith(
      [{ taskId: plannedTask.id, expectedRevision: plannedTask.revision },
        { taskId: secondTask.id, expectedRevision: secondTask.revision }],
      'COMPLETED', '同一时点床旁核对完成', 'ORDER-TASK-BATCH-batch-request')
    expect(api.inpatient.executeOrderTask).not.toHaveBeenCalled()
    expect(await screen.findByText('已完成 2 项执行。')).toBeInTheDocument()
  })

  it('presents dispensing trace and completed task facts without treating them as editable', async () => {
    const completed = {
      ...plannedTask, status: 'EXECUTED' as const, outcomeCode: 'GIVEN', executionNote: '患者已服药',
      completedAt: '2026-08-30T10:05:00+08:00', completedBy: 'nurse-7',
      medicationConsumptions: [{ id: 'consume-1', dispenseTaskLineId: 'task-line-1', dispenseId: '998877',
        dispenseLineId: 'dispense-line-1', consumedQuantity: 1, dispenseUnitCode: '粒', consumedBaseQuantity: 1,
        baseUnitCode: '粒', commandCode: 'EXEC-1', consumedAt: '2026-08-30T10:05:00+08:00' }],
    }
    const api = mockApi([activeOrder], [completed])
    renderWorkspace(api)

    await userEvent.click(await screen.findByRole('tab', { name: /护士执行/ }))
    await userEvent.click(screen.getByRole('radio', { name: '全部' }))
    const taskRow = screen.getByRole('row', { name: '阿莫西林胶囊 第 1 次执行任务' })
    expect(within(taskRow).getByText('已发药')).toBeInTheDocument()
    expect(within(taskRow).getByText('净发药量 1')).toBeInTheDocument()
    expect(within(taskRow).getByText('发药记录 998877')).toBeInTheDocument()
    expect(within(taskRow).getByText('患者已服药')).toBeInTheDocument()
    expect(within(taskRow).getByText(/执行人 nurse-7/)).toBeInTheDocument()
    expect(within(taskRow).getByText('已核销 1 粒 · 1 条发药明细')).toBeInTheDocument()
    expect(within(taskRow).queryByRole('button', { name: '执行' })).not.toBeInTheDocument()
  })

  it('keeps orders and planned tasks read-only after discharge', async () => {
    const api = mockApi([draftOrder, signedOrder, activeOrder], [plannedTask])
    renderWorkspace({ ...api } as RhnApi, { ...episode, status: 'DISCHARGED', dischargedAt: '2026-08-31T09:00:00+08:00' })

    expect(await screen.findByText('出院只读')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '开立医嘱' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '签署' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: /护士执行/ }))
    expect(screen.queryByRole('button', { name: '核对通过' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '执行' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '跳过' })).not.toBeInTheDocument()
  })

  it('supports smart search direct multi-row entry without add button and batch saves or signs together', async () => {
    const api = mockApi([])
    let seq = 0
    vi.mocked(api.inpatient.createOrderDraft).mockImplementation(async (input) => ({
      ...draftOrder,
      id: `created-${++seq}`,
      orderCategory: input.orderCategory,
      durationType: input.durationType,
      priorityCode: input.priorityCode,
      itemCode: input.itemCode ?? 'NURSING',
      itemName: input.itemName ?? '',
      frequencyCode: input.frequencyCode,
      firstDayTimes: input.firstDayTimes,
    }))
    vi.stubGlobal('crypto', { randomUUID: () => `uuid-${++seq}` })
    renderWorkspace(api)

    const table = await screen.findByRole('table', { name: '住院医嘱' })
    expect(within(table).getByRole('row', { name: '新开医嘱' })).toBeInTheDocument()
    expect(within(table).queryByText(/暂无已开医嘱/)).not.toBeInTheDocument()
    expect(within(table).queryByRole('button', { name: '加入' })).not.toBeInTheDocument()

    // 使用 @ 前缀检索并点选第一条常用护理医嘱，同行按 Enter 自动落入上方只读「待保存」行
    await userEvent.click(within(table).getByRole('combobox', { name: '智能检索住院医嘱' }))
    await userEvent.type(screen.getByLabelText('远程检索'), '@')
    await userEvent.click(await screen.findByRole('option', { name: /一级护理/ }))
    const note1 = await screen.findByLabelText('住院医嘱执行说明')
    await userEvent.type(note1, '{Enter}')
    expect(api.inpatient.createOrderDraft).not.toHaveBeenCalled()
    expect(within(table).getByText('待保存')).toBeInTheDocument()

    // 继续在底部唯一录入行点选第二条并按 Enter 入列
    await userEvent.click(within(table).getByRole('combobox', { name: '智能检索住院医嘱' }))
    await userEvent.type(screen.getByLabelText('远程检索'), '@')
    await userEvent.click(await screen.findByRole('option', { name: /低盐低脂饮食/ }))
    const note2 = await screen.findByLabelText('住院医嘱执行说明')
    await userEvent.type(note2, '{Enter}')
    expect(api.inpatient.createOrderDraft).not.toHaveBeenCalled()
    expect(within(table).getAllByText('待保存')).toHaveLength(2)

    // 行获得焦点（点击）即自动进入编辑态，点完成恢复只读；不再提供编辑/只读切换开关
    expect(screen.queryByRole('radiogroup', { name: '医嘱工作模式' })).not.toBeInTheDocument()
    await userEvent.click(within(table).getByText('一级护理'))
    expect(within(table).getByText('编辑中')).toBeInTheDocument()
    await userEvent.click(within(table).getByRole('button', { name: '完成编辑 一级护理' }))
    expect(within(table).queryByText('编辑中')).not.toBeInTheDocument()

    // 统一点击「保存并签署 (2)」一次性批量落库并签署
    await userEvent.click(screen.getByRole('button', { name: '保存并签署 (2)' }))
    await waitFor(() => expect(api.inpatient.createOrderDraft).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(api.inpatient.signOrder).toHaveBeenCalledTimes(2))
    expect(await screen.findByText(/已保存 2 条医嘱；并签署 2 条/)).toBeInTheDocument()
  })

  it('supports keyboard-first order entry with Alt+L/T, Enter focus advance, Ctrl+S save and Ctrl+Enter sign', async () => {
    const api = mockApi([])
    let seq = 0
    vi.mocked(api.inpatient.createOrderDraft).mockImplementation(async (input) => ({
      ...draftOrder,
      id: `kb-${++seq}`,
      orderCategory: input.orderCategory,
      durationType: input.durationType,
      itemCode: input.itemCode ?? 'NURSING',
      itemName: input.itemName ?? '',
    }))
    vi.stubGlobal('crypto', { randomUUID: () => `kb-uuid-${++seq}` })
    renderWorkspace(api)

    const table = await screen.findByRole('table', { name: '住院医嘱' })

    // Alt+L 切换默认时效为长期
    await userEvent.keyboard('{Alt>}l{/Alt}')
    expect(within(table).getByRole('combobox', { name: '医嘱时效' })).toHaveTextContent('长期')

    // 选中护理医嘱后自动聚焦到同行嘱托框，按 Enter 自动入列并保留只读行
    await userEvent.click(within(table).getByRole('combobox', { name: '智能检索住院医嘱' }))
    await userEvent.type(screen.getByLabelText('远程检索'), '@')
    await userEvent.click(await screen.findByRole('option', { name: /一级护理/ }))
    const noteInput = await screen.findByLabelText('住院医嘱执行说明')
    await waitFor(() => expect(noteInput).toHaveFocus())
    await userEvent.type(noteInput, '{Enter}')
    expect(within(table).getByText('待保存')).toBeInTheDocument()

    // Ctrl+S 直接批量保存草稿（不签署）
    await userEvent.keyboard('{Control>}s{/Control}')
    await waitFor(() => expect(api.inpatient.createOrderDraft).toHaveBeenCalledTimes(1))
    expect(api.inpatient.signOrder).not.toHaveBeenCalled()

    // 再录入一条，按 Enter 入列后按 Ctrl+Enter 直接保存并签署
    await userEvent.click(within(table).getByRole('combobox', { name: '智能检索住院医嘱' }))
    await userEvent.type(screen.getByLabelText('远程检索'), '@')
    await userEvent.click(await screen.findByRole('option', { name: /禁食/ }))
    const note2 = await screen.findByLabelText('住院医嘱执行说明')
    await userEvent.type(note2, '{Enter}')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(api.inpatient.createOrderDraft).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(api.inpatient.signOrder).toHaveBeenCalledTimes(1))
  })

  it('clusters infusion group members with bracket markers and supports + 同组 session', async () => {
    const groupHead: InpatientOrder = {
      ...medicationDraft,
      id: 'inf-head',
      orderNo: 'IO-INF-1',
      itemName: '0.9%氯化钠注射液',
      dosageAmount: 250,
      dosageUnit: 'ml',
      routeCode: 'IVGTT',
      frequencyCode: 'QD',
      infusionGroupId: 'inf-head',
      infusionRateText: '40滴/分',
    }
    const groupTail: InpatientOrder = {
      ...medicationDraft,
      id: 'inf-tail',
      orderNo: 'IO-INF-2',
      itemName: '头孢呋辛钠',
      dosageAmount: 1.5,
      dosageUnit: 'g',
      routeCode: 'IVGTT',
      frequencyCode: 'QD',
      infusionGroupId: 'inf-head',
    }
    const otherOrder: InpatientOrder = {
      ...draftOrder,
      id: 'other-oral',
      orderNo: 'IO-OTHER',
      itemName: '口服钾片',
    }
    const api = mockApi([groupTail, otherOrder, groupHead])
    renderWorkspace(api)

    await screen.findByText('0.9%氯化钠注射液')
    const table = screen.getByRole('table', { name: '住院医嘱' })
    const rows = within(table).getAllByRole('row')
    const headIndex = rows.findIndex((r) => r.textContent?.includes('0.9%氯化钠注射液'))
    const tailIndex = rows.findIndex((r) => r.textContent?.includes('头孢呋辛钠'))
    const otherIndex = rows.findIndex((r) => r.textContent?.includes('口服钾片'))
    expect(headIndex).toBeGreaterThan(0)
    expect(tailIndex).toBe(headIndex + 1)
    expect(otherIndex).toBe(tailIndex + 1)

    expect(within(rows[headIndex]).getByText('40滴/分')).toBeInTheDocument()
    expect(within(rows[headIndex]).getByText('输液组 · 2 项')).toBeInTheDocument()
    expect(within(rows[tailIndex]).getByText('同组输液')).toBeInTheDocument()

    await userEvent.click(within(rows[headIndex]).getByRole('button', { name: '+ 同组' }))
    expect(screen.getByText('正在向输液组「0.9%氯化钠注射液」追加同组药品')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '结束成组' }))
    expect(screen.queryByText('正在向输液组「0.9%氯化钠注射液」追加同组药品')).not.toBeInTheDocument()
  })

  it('filters existing orders by keyword and displays duration counts in panel meta', async () => {
    const api = mockApi([draftOrder, signedOrder])
    renderWorkspace(api)

    expect(await screen.findByText('2 条 · 长 1 · 临 1')).toBeInTheDocument()
    await userEvent.type(screen.getByRole('searchbox', { name: '筛选医嘱' }), '血糖')
    expect(screen.getByText('监测血糖')).toBeInTheDocument()
    expect(screen.queryByText('一级护理')).not.toBeInTheDocument()

    await userEvent.type(screen.getByRole('searchbox', { name: '筛选医嘱' }), '不存在')
    expect(screen.getByText('当前状态下没有医嘱')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '查看全部医嘱' }))
    expect(screen.getByText('一级护理')).toBeInTheDocument()
    expect(screen.getByText('监测血糖')).toBeInTheDocument()
  })

  it('supports checkbox selection with batch withdraw, delete draft, stop and clone to pending queue', async () => {
    const api = mockApi([draftOrder, signedOrder, activeOrder])
    vi.stubGlobal('crypto', { randomUUID: () => 'batch-op-1' })
    renderWorkspace(api)

    await screen.findByText('一级护理')
    // 1. 勾选已签署的「监测血糖」，点击右上角批量「撤回 (1)」
    await userEvent.click(screen.getByRole('checkbox', { name: '选择医嘱 监测血糖' }))
    expect(screen.getByText('已选 1 条')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '撤回 (1)' }))
    await waitFor(() => expect(api.inpatient.withdrawOrder).toHaveBeenCalledWith(
      signedOrder.id, signedOrder.revision, 'ORDER-WITHDRAW-batch-op-1',
    ))

    // 2. 勾选草稿「一级护理」，点击「删除 (1)」并确认删除
    await userEvent.click(screen.getByRole('checkbox', { name: '选择医嘱 一级护理' }))
    await userEvent.click(screen.getByRole('button', { name: '删除 (1)' }))
    await userEvent.click(await screen.findByRole('button', { name: '确认删除 (1)' }))
    await waitFor(() => expect(api.inpatient.deleteOrderDraft).toHaveBeenCalledWith(
      draftOrder.id, draftOrder.revision,
    ))

    // 3. 勾选执行中「阿莫西林胶囊」，测试「复制重开」克隆进待保存队列
    await userEvent.click(screen.getByRole('checkbox', { name: '选择医嘱 阿莫西林胶囊' }))
    await userEvent.click(screen.getByRole('button', { name: '复制重开' }))
    expect(screen.getByRole('button', { name: '保存 (1)' })).toBeInTheDocument()

    // 4. 再次勾选「阿莫西林胶囊」，点击「停嘱 (1)」弹出统一停嘱窗口并确认
    await userEvent.click(screen.getByRole('checkbox', { name: '选择医嘱 阿莫西林胶囊' }))
    await userEvent.click(screen.getByRole('button', { name: '停嘱 (1)' }))
    await userEvent.click(await screen.findByRole('button', { name: '确认停嘱' }))
    await waitFor(() => expect(api.inpatient.stopOrder).toHaveBeenCalledWith(
      activeOrder.id, activeOrder.revision, '病情变化，停止执行', 'ORDER-STOP-batch-op-1',
    ))
  })

  it('requires at least 1 char before querying, defaults prefix mode to medications only, and expands / bundles into pending queue', async () => {
    const api = mockApi([])
    const itemGroups = vi.fn().mockResolvedValue([
      {
        id: 'grp-lis-1',
        revision: 1,
        code: 'LIS-FEVER',
        name: '发热常规检验组合',
        groupType: 'LIS',
        pointOfCare: false,
        status: 'ACTIVE',
        validFrom: '2025-01-01',
        members: [
          { id: 'm1', catalogItemId: 'svc-cbc', itemCode: 'CBC', itemName: '血常规', serviceType: 'LABORATORY', sortOrder: 1, quantity: 1, requiredMember: true },
          { id: 'm2', catalogItemId: 'svc-crp', itemCode: 'CRP', itemName: 'C反应蛋白', serviceType: 'LABORATORY', sortOrder: 2, quantity: 1, requiredMember: true },
        ],
      },
    ])
    const listOrderSets = vi.fn().mockResolvedValue([
      {
        id: 'tpl-1',
        revision: 1,
        templateKind: 'ORDER_SET',
        scopeType: 'DEPARTMENT',
        name: '入院常规检查组套',
        status: 'ACTIVE',
        sortOrder: 1,
        useCount: 3,
        diagnoses: [],
        medications: [],
        services: [
          { catalogItemId: 'svc-ecg', itemCode: 'ECG', itemName: '心电图', serviceType: 'EXAMINATION', quantity: 1 },
        ],
        tasks: [],
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ])
    const medications = vi.fn().mockResolvedValue([])
    const services = vi.fn().mockResolvedValue([])
    Object.assign(api.masterData, { medications, services, itemGroups })
    Object.assign(api, { outpatientPlanTemplates: { list: listOrderSets } })

    let seq = 0
    vi.stubGlobal('crypto', { randomUUID: () => `bundle-uuid-${++seq}` })
    localStorage.removeItem('rhn_inpatient_order_search_mode')
    renderWorkspace(api)

    const table = await screen.findByRole('table', { name: '住院医嘱' })
    await userEvent.click(within(table).getByRole('combobox', { name: '智能检索住院医嘱' }))

    // 1. 空输入不发起任何医嘱查询，且不平铺护理预设
    expect(screen.getByText('请输入至少 1 个字符开始检索')).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /一级护理/ })).not.toBeInTheDocument()
    expect(medications).not.toHaveBeenCalled()
    expect(services).not.toHaveBeenCalled()
    expect(itemGroups).not.toHaveBeenCalled()

    // 2. 前缀模式下无前缀仅查询药品，不查诊疗/组合/组套
    const searchInput = screen.getByLabelText('远程检索')
    await userEvent.type(searchInput, '阿莫')
    await waitFor(() => expect(medications).toHaveBeenCalledWith('阿莫', '', 'ACTIVE', episode.organizationId))
    expect(services).not.toHaveBeenCalled()
    expect(itemGroups).not.toHaveBeenCalled()
    expect(listOrderSets).not.toHaveBeenCalled()

    // 3. 输入 / 开头查询所有组合和组套，点选检验组合直接展开为待保存医嘱行
    await userEvent.clear(searchInput)
    await userEvent.type(searchInput, '/')
    await waitFor(() => expect(itemGroups).toHaveBeenCalledWith('', '', 'ACTIVE'))
    await waitFor(() => expect(listOrderSets).toHaveBeenCalledWith('', 'ORDER_SET'))
    expect(await screen.findByRole('option', { name: /入院常规检查组套/ })).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('option', { name: /发热常规检验组合/ }))

    expect(await within(table).findByText('血常规')).toBeInTheDocument()
    expect(within(table).getByText('C反应蛋白')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存 (2)' })).toBeInTheDocument()
  })
})
