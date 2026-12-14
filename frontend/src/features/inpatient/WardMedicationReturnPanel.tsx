import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import type { ReturnableWardMedicationLine, WardMedicationReturnRequest } from '../../shared/api/pharmacyApi'
import { useRetryableCommand } from '../../shared/hooks/useRetryableCommand'
import { formatTime } from '../../shared/format'
import { wardMedicationReturnStatusPresentation } from '../../shared/presentation'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import {
  Alert, Button, CellStack, EmptyState, FormField, Icon, IconActionButton, LoadingState, PanelHead, StatusBadge,
} from '../../shared/ui'
import { WorkspacePane } from '../../shared/ui/templates/PageTemplates'
import './ward-medication-returns.css'
import { formatNumber } from '../../shared/utils/precision'

// 只保存本标签页的发药行命令号与本次申请数量，不持久化患者信息和自由文本。
type PendingCreation = { commandCode: string; quantity: number }
const memory = new Map<string, PendingCreation>()
const creationKey = (lineId: string) => `WARD-RETURN-CREATE-${lineId}`

function pendingCreation(id: string): PendingCreation | undefined {
  const key = creationKey(id)
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (typeof value?.commandCode === 'string' && value.commandCode.startsWith(`${key}-`)
      && Number.isFinite(value.quantity) && value.quantity > 0) return value
  } catch { /* 禁用会话存储时使用内存。 */ }
  return memory.get(key)
}

function rememberCreation(id: string, value?: PendingCreation) {
  const key = creationKey(id)
  if (value) memory.set(key, value)
  else memory.delete(key)
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value))
    else sessionStorage.removeItem(key)
  } catch { /* 内存仍保留当前页面的未确认命令。 */ }
}

export function WardMedicationReturnPanel({ api, episode, readOnly }: {
  api: RhnApi
  episode: InpatientEpisode
  readOnly: boolean
}) {
  const queryClient = useQueryClient()
  const command = useRetryableCommand()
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
  const [recovered, setRecovered] = useState<string[]>([])
  useEffect(() => {
    if (!requests.isSuccess || requests.isFetching) return
    for (const request of requests.data) {
      if (request.encounterId !== episode.encounterId) continue
      for (const line of request.lines) {
        const pending = pendingCreation(line.originalDispenseLineId)
        if (!pending || !request.events.some((event) => event.eventType === 'CREATED'
          && event.commandCode === pending.commandCode)) continue
        rememberCreation(line.originalDispenseLineId)
        setRecovered((values) => [...values, request.requestNo])
        void queryClient.invalidateQueries({ queryKey: ['ward-medication-returnable', episode.encounterId] })
        void queryClient.invalidateQueries({ queryKey: ['inpatient-orders', episode.id] })
      }
    }
  }, [requests.data, requests.isSuccess, requests.isFetching, episode.encounterId, episode.id, queryClient])
  const updateRequest = (value: WardMedicationReturnRequest) => queryClient
    .setQueryData<WardMedicationReturnRequest[]>(requestsKey, (current = []) => [value,
      ...current.filter((item) => item.id !== value.id)])
  const refreshClinicalFacts = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: balancesKey }),
      queryClient.invalidateQueries({ queryKey: ['ward-medication-return-inbox'] }),
      queryClient.invalidateQueries({ queryKey: ['ward-medication-return-requests', 'handoff'] }),
      queryClient.invalidateQueries({ queryKey: ['inpatient-orders', episode.id] }),
      queryClient.invalidateQueries({ queryKey: ['inpatient-order-tasks', episode.id] }),
      queryClient.invalidateQueries({ queryKey: ['inpatient-discharge-readiness', episode.id] }),
    ])
  }
  const create = useMutation({
    mutationFn: async ({ line, quantity }: { line: ReturnableWardMedicationLine; quantity: number }) => {
      const id = line.originalDispenseLineId
      const commandCode = pendingCreation(id)?.commandCode ?? `${creationKey(id)}-${crypto.randomUUID()}`
      rememberCreation(id, { commandCode, quantity })
      const result = await api.pharmacy.createWardMedicationReturn({
        commandCode,
        encounterId: episode.encounterId,
        note: requestNote.trim() || undefined,
        lines: [{ originalDispenseLineId: line.originalDispenseLineId, quantity }],
      })
      if (pendingCreation(id)?.commandCode === commandCode) rememberCreation(id)
      return result
    },
    onSuccess: async (value, { line }) => {
      updateRequest(value)
      setQuantities((current) => {
        const next = { ...current }
        delete next[line.originalDispenseLineId]
        return next
      })
      await refreshClinicalFacts()
    },
  })
  const handOver = useMutation({
    mutationFn: (request: WardMedicationReturnRequest) => command(`WARD-RETURN-HANDOVER-${request.id}`, {
      expectedRevision: request.revision,
      note: handoverNotes[request.id]?.trim() || undefined,
    }, (input) => api.pharmacy.handOverWardMedicationReturn(request.id, input)),
    onSuccess: async (value) => { updateRequest(value); await refreshClinicalFacts() },
  })
  const refresh = async () => {
    await Promise.all([balances.refetch(), requests.refetch()])
  }
  const busy = create.isPending || handOver.isPending || balances.isFetching || requests.isFetching
  const failed = balances.isError || requests.isError
  const error = balances.error || requests.error || create.error || handOver.error
  const visibleRequests = requests.data ?? []

  const returnableCount = balances.data?.length ?? 0
  return <WorkspacePane label="病区余药退回" header={<PanelHead title="病区余药退回"
    meta={failed ? '核对失败' : balances.isPending || requests.isPending ? '核对中' : returnableCount > 0 ? `${returnableCount} 项可退` : '无可退余药'}
    actions={<IconActionButton label="刷新" disabled={busy} icon={<Icon name="refresh" />} onClick={() => void refresh()} />} />}>
    {recovered.length > 0 && <Alert placement="inline">{`已核实退药申请 ${recovered.join('、')}，请勿重复申请。`}</Alert>}
    {error && <Alert>{errorMessage(error)}</Alert>}
    {failed ? <Alert placement="inline">余药或申请记录读取失败，请刷新核对后继续。</Alert> : (balances.isPending || requests.isPending) ? <LoadingState label="正在核对病区余药…" /> : <>
      {!readOnly && returnableCount > 0 && <div className="ward-medication-returnable">
        <div className="ui-query-filters"><FormField className="ui-query-filter--wide" label="退药原因"><input aria-label="病区退药原因"
          value={requestNote} maxLength={1000} onChange={(event) => setRequestNote(event.target.value)} /></FormField></div>
        {balances.data!.map((line) => {
          const pending = pendingCreation(line.originalDispenseLineId)
          const rawQuantity = quantities[line.originalDispenseLineId] ?? String(pending?.quantity ?? line.returnableQuantity)
          const quantity = Number(rawQuantity)
          const valid = Number.isFinite(quantity) && quantity > 0 && quantity <= line.returnableQuantity
          return <article key={line.originalDispenseLineId}>
            <CellStack primary={<strong>{line.medicationName}</strong>} secondary={dispenseOriginText(line)} />
            {pending && !create.isPending && <Alert placement="inline">上次申请结果未确认，请刷新核对。重试沿用原命令号，请核实数量并填写原退药原因。</Alert>}
            <dl><div><dt>病区实收</dt><dd>{formatQuantity(line.issuedQuantity)} {line.unitCode}</dd></div>
              <div><dt>已给药</dt><dd>{formatQuantity(line.consumedQuantity)} {line.unitCode}</dd></div>
              <div><dt>已退/申请中</dt><dd>{formatQuantity(line.returnedQuantity)} / {formatQuantity(line.pendingReturnQuantity)} {line.unitCode}</dd></div>
              <div><dt>当前可退</dt><dd>{formatQuantity(line.returnableQuantity)} {line.unitCode}</dd></div></dl>
            <div className="ui-query-filters">
              <FormField label="本次退回"><input aria-label={`退回数量 ${line.medicationName}`} type="number" min="0.00000001"
                max={line.returnableQuantity} step="any" disabled={busy} value={rawQuantity}
                onChange={(event) => setQuantities((current) => ({ ...current,
                  [line.originalDispenseLineId]: event.target.value }))} /></FormField>
              <div className="ui-query-filters__actions"><Button busy={create.isPending} disabled={busy || !valid}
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
            <div className="ui-query-filters__actions"><Button busy={handOver.isPending} disabled={busy} onClick={() => handOver.mutate(request)}>确认交出</Button></div></div>}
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
