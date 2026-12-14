import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { InpatientEpisode, InpatientOrderSheetRow, InpatientOrderSheetType, OrderSheetPaperResult } from '../../shared/api/inpatientApi'
import type { PrintReceipt } from '../../shared/api/printingApi'
import { createOperationId, DesktopPrintResultNotRecordedError, printReceipt } from '../../shared/desktop/desktopPrintDelivery'
import { formatTime } from '../../shared/format'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { Alert, Button, DataTable, Dialog, EmptyState, FormField, LoadingState, PanelHead, Select, TableShell, Tabs } from '../../shared/ui'
import { WorkspacePane } from '../../shared/ui/templates/PageTemplates'
import { useDoctorEdit } from './useDoctorStationGuard'

const paperOptions = [
  { value: 'PRINTED', label: '完整出纸' },
  { value: 'NOT_PRINTED', label: '未出纸' },
  { value: 'PARTIAL', label: '部分出纸，原纸作废' },
  { value: 'UNCERTAIN', label: '仍需核对' },
] as const

export function InpatientOrderSheetPanel({ api, episode, scope }: { api: RhnApi; episode: InpatientEpisode; scope: string }) {
  const [type, setType] = useState<InpatientOrderSheetType>('LONG_TERM')
  return <OrderSheetContent key={`${scope}-${episode.id}-${type}`} api={api} episode={episode} type={type} scope={scope} setType={setType} />
}

function OrderSheetContent({ api, episode, type, scope, setType }: {
  api: RhnApi; episode: InpatientEpisode; type: InpatientOrderSheetType; scope: string; setType: (type: InpatientOrderSheetType) => void
}) {
  const queryClient = useQueryClient()
  const queryKey = ['inpatient-order-sheet', scope, episode.id, type] as const
  const [preview, setPreview] = useState<Blob | null>(null)
  const [reviewRow, setReviewRow] = useState<InpatientOrderSheetRow | null>(null)
  const sheetQuery = useQuery({ queryKey, queryFn: () => api.inpatient.orderSheet(episode.id, type) })
  const printQuery = useQuery({
    queryKey: [...queryKey, 'prints'], queryFn: () => api.inpatient.orderSheetPrints(episode.id, type),
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey })
  const generate = useMutation({
    mutationFn: (page: number | undefined) => api.inpatient.generateOrderSheetPrint(episode.id, type, createOperationId(), page),
    onSettled: refresh,
  })
  const submit = useMutation({
    mutationFn: async ({ id, receipt }: { id: string; receipt: PrintReceipt }) => {
      const write = (result: OrderSheetPaperResult, detail?: string) => api.inpatient.recordOrderSheetResult(episode.id, type, id, result, detail)
      await write('DISPATCHING')
      try {
        const submitted = await printReceipt(api.printing, receipt)
        if (submitted.kind === 'desktop' && submitted.settlement.kind === 'not-executed') {
          await write('NOT_PRINTED', '工作站未执行本次打印')
        } else if (submitted.kind === 'desktop' && submitted.settlement.kind === 'uncertain') {
          await write('UNCERTAIN', '工作站提交结果不确定，请核对纸面')
        } else {
          await write('SUBMITTED')
        }
      } catch (error) {
        await write('UNCERTAIN', error instanceof DesktopPrintResultNotRecordedError
          ? '工作站结果回写失败，请核对纸面' : '打印提交未完成登记，请核对纸面').catch(() => undefined)
        throw error
      }
    },
    onSettled: refresh,
  })
  const confirm = useMutation({
    mutationFn: ({ id, paper, note }: { id: string; paper: OrderSheetPaperResult; note: string }) =>
      api.inpatient.recordOrderSheetResult(episode.id, type, id, paper, note.trim() || undefined),
    onSettled: refresh,
  })
  const verify = useMutation({
    mutationFn: (row: InpatientOrderSheetRow) => api.inpatient.verifyOrderStop(String(row.orderId), Number(row.revision), createOperationId()),
    onSuccess: () => setReviewRow(null),
    onSettled: refresh,
  })
  const pdf = useMutation({
    mutationFn: (downloadUrl: string) => api.printing.content(downloadUrl), onSuccess: setPreview,
  })
  const data = printQuery.isSuccess ? printQuery.data : undefined
  const recent = data?.batches ?? []
  const pending = recent.find((batch) => !batch.paperResult || batch.paperResult === 'UNCERTAIN')
  const pendingReceipt = data?.pendingReceipt
  const replacement = data?.replacementPages ?? []
  const pages = [...new Set(recent.filter((batch) => batch.paperResult === 'PRINTED').map((batch) => batch.pageNo))]
  const failure = sheetQuery.error || printQuery.error || generate.error || submit.error || confirm.error || verify.error || pdf.error
  const writing = submit.isPending || confirm.isPending || generate.isPending || verify.isPending
  const busy = writing || printQuery.isFetching || sheetQuery.isFetching || !sheetQuery.isSuccess
  const request = useDoctorEdit('医嘱单操作', false, writing)
  const longTerm = type === 'LONG_TERM'
  const canSubmit = pending && !pending.dispatchStartedAt && !pending.submittedAt && !pending.paperResult
  const canConfirm = pending && (pending.dispatchStartedAt || pending.submittedAt || pending.paperResult === 'UNCERTAIN')

  return <WorkspacePane label="住院医嘱单" header={<Tabs<InpatientOrderSheetType> label="医嘱单类型" variant="line" value={type}
    onChange={(next) => {
      if (writing || next === type) return
      if (request) request('切换医嘱单', () => setType(next))
      else setType(next)
    }} items={[
      { value: 'LONG_TERM', label: '长期医嘱单' }, { value: 'TEMPORARY', label: '临时医嘱单' },
    ]} />}>
    <PanelHead title={longTerm ? '长期医嘱单' : '临时医嘱单'} actions={<>
      <Button size="sm" variant="secondary" disabled={writing} onClick={() => void refresh()}>刷新</Button>
      <Button size="sm" disabled={!data?.hasNewRows || !!pending || replacement.length > 0 || busy}
        onClick={() => generate.mutate(undefined)}>{pages.length ? '生成续打' : '生成打印'}</Button>
    </>} />
    {failure && <Alert>{errorMessage(failure)}</Alert>}
    {replacement.length > 0 && <Alert tone="warning">{`第 ${replacement.join('、')} 页需整页重打。请核对替换后的纸面，并登记原纸作废。`}</Alert>}
    {pending && pendingReceipt && <>
      <Alert tone="info">{pending.action === 'CONTINUE'
        ? `将第 ${pending.pageNo} 页原纸按原方向放回打印机。本次从第 ${Number(pending.startLine) + 1} 个物理行开始套打。`
        : `第 ${pending.pageNo} 页${pending.actionText ?? ''}。请以实际纸面结果为准。`}</Alert>
      <PanelHead title="当前批次" actions={<>
        <Button size="sm" variant="secondary" disabled={busy} busy={pdf.isPending} onClick={() => pdf.mutate(String(pendingReceipt.downloadUrl))}>预览 PDF</Button>
        {canSubmit && <Button size="sm" disabled={busy} busy={submit.isPending} onClick={() => submit.mutate({ id: String(pending.id), receipt: pendingReceipt as PrintReceipt })}>提交打印</Button>}
      </>} />
      {canConfirm && <PaperConfirmation key={pending.id} busy={busy} saving={confirm.isPending}
        onSave={(paper, note) => confirm.mutateAsync({ id: String(pending.id), paper, note })} />}
    </>}
    {sheetQuery.isPending ? <LoadingState label="正在读取医嘱单" /> : sheetQuery.data && (sheetQuery.data.orders?.length ?
      <TableShell scrollLabel="医嘱明细"><DataTable aria-label="医嘱明细"><thead><tr>
        <th scope="col">{longTerm ? '开始时间' : '开立时间'}</th><th scope="col">医嘱</th><th scope="col">医生签名</th>
        <th scope="col">{longTerm ? '核对护士签名' : '执行时间'}</th><th scope="col">{longTerm ? '停止时间' : '执行护士签名'}</th>
        <th scope="col">{longTerm ? '停嘱医生签名' : '执行结果'}</th>{longTerm && <th scope="col">停嘱复核护士签名</th>}
      </tr></thead><tbody>{sheetQuery.data.orders.map((row) => <tr key={row.rowKey}>
        <td>{formatTime(longTerm ? row.startedAt : row.orderedAt)}</td><td>{row.orderText}</td><td>{row.orderingDoctor ?? '—'}</td>
        <td>{longTerm ? row.verifyingNurse ?? '—' : formatTime(row.executedAt)}</td>
        <td>{longTerm ? formatTime(row.stoppedAt) : row.executingNurse ?? '—'}</td>
        <td>{longTerm ? row.stoppingDoctor ?? '—' : row.executionResult ?? '—'}</td>
        {longTerm && <td>{row.stopVerifyingNurse ?? (row.canVerifyStop
          ? <Button size="sm" variant="secondary" onClick={() => setReviewRow(row)}>复核停嘱</Button> : '—')}</td>}
      </tr>)}</tbody></DataTable></TableShell> : <EmptyState title="暂无已签署医嘱" />)}
    {recent.length > 0 && <>
      <PanelHead title="打印记录" />
      <TableShell scrollLabel="医嘱单打印记录"><DataTable aria-label="医嘱单打印记录"><thead><tr>
        <th scope="col">页码</th><th scope="col">方式</th><th scope="col">模板版本</th><th scope="col">纸面结果</th>
        <th scope="col">生成时间</th><th scope="col">确认时间</th><th scope="col">操作</th>
      </tr></thead><tbody>{recent.map((batch, index) => <tr key={batch.id}>
        <td>{batch.pageNo}</td><td>{batch.actionText ?? '—'}</td><td>{batch.templateVersion}</td>
        <td>{batch.paperResultText ?? '—'}</td>
        <td>{formatTime(batch.generatedAt)}</td><td>{formatTime(batch.confirmedAt)}</td>
        <td>{(pages.includes(batch.pageNo) || replacement.includes(Number(batch.pageNo)))
          && !recent.slice(0, index).some((later) => later.pageNo === batch.pageNo) &&
          <Button size="sm" variant="secondary" disabled={busy || !!pending} onClick={() => generate.mutate(Number(batch.pageNo))}>整页重打</Button>}</td>
      </tr>)}</tbody></DataTable></TableShell>
    </>}
    {reviewRow && <Dialog title="复核停嘱" onClose={() => setReviewRow(null)} description={reviewRow.orderText}
      footer={<Button busy={verify.isPending} onClick={() => verify.mutate(reviewRow)}>确认复核</Button>} />}
    {preview && <OrderSheetPdfPreview pdf={preview} onClose={() => setPreview(null)} />}
  </WorkspacePane>
}

function PaperConfirmation({ busy, saving, onSave }: {
  busy: boolean; saving: boolean; onSave: (paper: OrderSheetPaperResult, note: string) => Promise<unknown>
}) {
  const [paper, setPaper] = useState<OrderSheetPaperResult | ''>('')
  const [note, setNote] = useState('')
  useDoctorEdit('纸面核对', Boolean(paper || note), saving)
  const needsNote = Boolean(paper && paper !== 'PRINTED')
  return <div className="ui-query-filters">
    <FormField label="纸面结果" required><Select value={paper} disabled={saving} clearable={false} placeholder="请选择实际出纸情况"
      options={paperOptions.map((option) => ({ ...option }))} onChange={(value) => setPaper(value as OrderSheetPaperResult)} /></FormField>
    <FormField label="核对说明" required={needsNote}>
      <input value={note} disabled={saving} maxLength={500} onChange={(event) => setNote(event.target.value)} />
    </FormField>
    <div className="ui-query-filters__actions"><Button busy={saving} disabled={busy || !paper || (needsNote && !note.trim())}
      onClick={async () => {
        if (!paper) return
        try { await onSave(paper, note); setNote(''); setPaper('') } catch { /* 保留输入，错误由上层展示。 */ }
      }}>保存纸面结果</Button></div>
  </div>
}

function OrderSheetPdfPreview({ pdf, onClose }: { pdf: Blob; onClose: () => void }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const resource = URL.createObjectURL(pdf)
    setUrl(resource)
    return () => URL.revokeObjectURL(resource)
  }, [pdf])
  return <Dialog title="医嘱单 PDF 预览" size="xwide" onClose={onClose}>
    {url && <iframe title="医嘱单 PDF" className="inpatient-order-sheet-preview" src={url} />}
  </Dialog>
}
