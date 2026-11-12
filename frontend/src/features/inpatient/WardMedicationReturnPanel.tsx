import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import type { ReturnableWardMedicationLine, WardMedicationReturnRequest } from '../../shared/api/pharmacyApi'
import { formatTime } from '../../shared/format'
import { wardMedicationReturnStatusPresentation } from '../../shared/presentation'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import {
  Alert, Button, CellStack, EmptyState, FormField, Icon, IconActionButton, LoadingState, PanelHead, StatusBadge,
} from '../../shared/ui'
import { WorkspacePane } from '../../shared/ui/templates/PageTemplates'
import './ward-medication-returns.css'
import { formatNumber } from '../../shared/utils/precision'

export function WardMedicationReturnPanel({ api, episode, readOnly }: {
  api: RhnApi
  episode: InpatientEpisode
  readOnly: boolean
}) {
  const queryClient = useQueryClient()
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [requestNote, setRequestNote] = useState('停嘱后未使用，申请退回药房')
  const [handoverNotes, setHandoverNotes] = useState<Record<string, string>>({})
  const balancesKey = ['ward-medication-returnable', episode.encounterId] as const
  const requestsKey = ['ward-medication-return-requests', episode.encounterId] as const
  const balances = useQuery({
    queryKey: balancesKey,
    queryFn: () => api.pharmacy.returnableWardMedications(episode.encounterId),
  })
  const requests = useQuery({
    queryKey: requestsKey,
    queryFn: () => api.pharmacy.wardMedicationReturns({ status: 'ALL', encounterId: episode.encounterId }),
  })
  const updateRequest = (value: WardMedicationReturnRequest) => queryClient
    .setQueryData<WardMedicationReturnRequest[]>(requestsKey, (current = []) => [value,
      ...current.filter((item) => item.id !== value.id)])
  const refreshClinicalFacts = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: balancesKey }),
      queryClient.invalidateQueries({ queryKey: ['inpatient-orders', episode.id] }),
      queryClient.invalidateQueries({ queryKey: ['inpatient-order-tasks', episode.id] }),
      queryClient.invalidateQueries({ queryKey: ['inpatient-discharge-readiness', episode.id] }),
    ])
  }
  const create = useMutation({
    mutationFn: ({ line, quantity }: { line: ReturnableWardMedicationLine; quantity: number }) =>
      api.pharmacy.createWardMedicationReturn({
        encounterId: episode.encounterId,
        commandCode: `WARD-RETURN-CREATE-${line.originalDispenseLineId}-${crypto.randomUUID()}`,
        note: requestNote.trim() || undefined,
        lines: [{ originalDispenseLineId: line.originalDispenseLineId, quantity }],
      }),
    onSuccess: async (value) => { updateRequest(value); await refreshClinicalFacts() },
  })
  const handOver = useMutation({
    mutationFn: (request: WardMedicationReturnRequest) => api.pharmacy.handOverWardMedicationReturn(request.id, {
      expectedRevision: request.revision,
      commandCode: `WARD-RETURN-HANDOVER-${request.id}-${crypto.randomUUID()}`,
      note: handoverNotes[request.id]?.trim() || undefined,
    }),
    onSuccess: async (value) => { updateRequest(value); await refreshClinicalFacts() },
  })
  const refresh = async () => {
    await Promise.all([balances.refetch(), requests.refetch()])
  }
  const error = balances.error || requests.error || create.error || handOver.error
  const visibleRequests = requests.data ?? []

  const returnableCount = balances.data?.length ?? 0
  return <WorkspacePane label="病区余药退回" header={<PanelHead title="病区余药退回"
    meta={returnableCount > 0 ? `${returnableCount} 项可退` : '无可退余药'}
    actions={<IconActionButton label="刷新" icon={<Icon name="refresh" />} onClick={() => void refresh()} />} />}>
    {error && <Alert>{errorMessage(error)}</Alert>}
    {(balances.isPending || requests.isPending) ? <LoadingState label="正在核对病区余药…" /> : <>
      {!readOnly && returnableCount > 0 && <div className="ward-medication-returnable">
        <div className="ui-query-filters"><FormField className="ui-query-filter--wide" label="退药原因"><input aria-label="病区退药原因"
          value={requestNote} maxLength={1000} onChange={(event) => setRequestNote(event.target.value)} /></FormField></div>
        {balances.data!.map((line) => {
          const rawQuantity = quantities[line.originalDispenseLineId] ?? String(line.returnableQuantity)
          const quantity = Number(rawQuantity)
          const valid = Number.isFinite(quantity) && quantity > 0 && quantity <= line.returnableQuantity
          return <article key={line.originalDispenseLineId}>
            <CellStack primary={<strong>{line.medicationName}</strong>} secondary={dispenseOriginText(line)} />
            <dl><div><dt>病区实收</dt><dd>{formatQuantity(line.issuedQuantity)} {line.unitCode}</dd></div>
              <div><dt>已给药</dt><dd>{formatQuantity(line.consumedQuantity)} {line.unitCode}</dd></div>
              <div><dt>已退/申请中</dt><dd>{formatQuantity(line.returnedQuantity)} / {formatQuantity(line.pendingReturnQuantity)} {line.unitCode}</dd></div>
              <div><dt>当前可退</dt><dd>{formatQuantity(line.returnableQuantity)} {line.unitCode}</dd></div></dl>
            <div className="ui-query-filters">
              <FormField label="本次退回"><input aria-label={`退回数量 ${line.medicationName}`} type="number" min="0.00000001"
                max={line.returnableQuantity} step="any" value={rawQuantity}
                onChange={(event) => setQuantities((current) => ({ ...current,
                  [line.originalDispenseLineId]: event.target.value }))} /></FormField>
              <div className="ui-query-filters__actions"><Button busy={create.isPending} disabled={!valid}
                onClick={() => create.mutate({ line, quantity })}>创建退药申请</Button></div>
            </div>
          </article>
        })}
      </div>}
      {returnableCount === 0 && visibleRequests.length === 0
        && <EmptyState icon="pharmacy" title="暂无可退余药" size="compact" copy="已签收且未给药的药品会显示在这里。" />}
      {visibleRequests.length > 0 && <div className="ward-medication-return-requests">
        {visibleRequests.map((request) => <article key={request.id} aria-label={`退药申请 ${request.requestNo}`}>
          <header><div><strong>{request.requestNo}</strong><small>{formatTime(request.requestedAt)} 申请</small></div>
            <StatusBadge tone={wardMedicationReturnStatusPresentation(request.status, request.statusText).tone}>
              {wardMedicationReturnStatusPresentation(request.status, request.statusText).label}</StatusBadge></header>
          <div className="ward-medication-return-requests__lines">{request.lines.map((line) => <span key={line.id}>
            <strong>{line.medicationName}</strong><small>{formatQuantity(line.requestedQuantity)} {line.unitCode}
              {line.disposition ? ` · ${line.dispositionText ?? line.disposition}` : ''}</small>
            {dispenseOriginText(line) && <small>{dispenseOriginText(line)}</small>}</span>)}</div>
          {request.requestNote && <p>{request.requestNote}</p>}
          {request.status === 'REQUESTED' && !readOnly && <div className="ui-query-filters">
            <FormField className="ward-return-field--grow" label="交出备注"><input aria-label={`交出备注 ${request.requestNo}`} value={handoverNotes[request.id] ?? ''} maxLength={1000}
              placeholder="可选：与配送员当面核对"
              onChange={(event) => setHandoverNotes((current) => ({ ...current, [request.id]: event.target.value }))} /></FormField>
            <div className="ui-query-filters__actions"><Button busy={handOver.isPending} onClick={() => handOver.mutate(request)}>确认交出</Button></div></div>}
          {request.status === 'IN_TRANSIT' && <small className="ward-medication-return-requests__hint">
            {request.handedOverAt ? `${formatTime(request.handedOverAt)} 已交出，` : ''}等待药房逐项验收。</small>}
          {request.status === 'RECEIVED' && <small className="ward-medication-return-requests__hint">
            {request.receivedAt ? `${formatTime(request.receivedAt)} 药房已接收` : '药房已接收'}
            {request.receiptNote ? ` · ${request.receiptNote}` : ''}</small>}
        </article>)}
      </div>}
    </>}
  </WorkspacePane>
}

/** 原发药核对信息：发药操作没有展示编号，用病区签收的配送交接单号、发药时间与发药药房供护士核对。 */
function dispenseOriginText(line: { deliveryNo?: string; dispensedAt?: string; stockSiteName?: string }) {
  return [
    line.deliveryNo ? `交接单 ${line.deliveryNo}` : '',
    line.dispensedAt ? `${formatTime(line.dispensedAt)} 发药` : '',
    line.stockSiteName ?? '',
  ].filter(Boolean).join(' · ')
}

function formatQuantity(value: number) {
  return formatNumber(value, { maximumFractionDigits: 8 })
}
