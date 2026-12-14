import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { IdentityPrintType, InfusionPrintType, NursingPrintConfirmation, WardPrintSelection } from '../../shared/api/inpatientApi'
import type { PrintReceipt, PrintRecord } from '../../shared/api/printingApi'
import { businessHour, businessToday } from '../../shared/businessTime'
import { createOperationId, printReceipt } from '../../shared/desktop/desktopPrintDelivery'
import { formatTime } from '../../shared/format'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { Alert, Button, DataTable, DatePicker, Dialog, EmptyState, FormField, LoadingState, Select, TableShell } from '../../shared/ui'

const wardDocuments = [{ value: 'EXECUTION', label: '护士执行单' }, { value: 'ORAL_PREPARATION', label: '口服药摆药单' }]
const shifts = [{ value: 'DAY', label: '白班' }, { value: 'EVENING', label: '晚班' }, { value: 'NIGHT', label: '夜班' }]
const categories = [
  { value: 'ORAL', label: '口服' }, { value: 'INJECTION', label: '注射' }, { value: 'INFUSION', label: '输液' },
  { value: 'TREATMENT', label: '治疗' }, { value: 'NURSING', label: '护理' },
]
const identityDocuments = [{ value: 'WRISTBAND', label: '腕带' }, { value: 'BEDSIDE_CARD', label: '床头卡' }]

const infusionDocuments = [{ value: 'LABEL', label: '输液瓶签' }, { value: 'CARD', label: '输液卡' }]

type PrintTarget = { kind: 'ward'; wards: { id: string; name: string }[]; selectedId: string }
  | { kind: 'identity'; episodeId: string }
  | { kind: 'infusion'; occurrenceId: string }

export function InpatientNursingPrintDialog({ api, target, onClose }: {
  api: RhnApi; target: PrintTarget; onClose: () => void
}) {
  const client = useQueryClient()
  const isWard = target.kind === 'ward'
  const isIdentity = target.kind === 'identity'
  const [wardId, setWardId] = useState(isWard ? target.selectedId : '')
  const [identity, setIdentity] = useState<IdentityPrintType>('WRISTBAND')
  const [infusion, setInfusion] = useState<InfusionPrintType>('LABEL')
  const [selection, setSelection] = useState<WardPrintSelection>(() => {
    const hour = businessHour()
    return { type: 'EXECUTION', date: businessToday(), shift: hour < 8 ? 'NIGHT' : hour < 16 ? 'DAY' : 'EVENING', category: 'ORAL' }
  })
  const [pendingReprint, setPendingReprint] = useState<PrintRecord>()
  const [reason, setReason] = useState('')
  const [status, setStatus] = useState('')
  const [receipt, setReceipt] = useState<PrintReceipt>()
  const command = useRef<{ selectionKey: string; commandCode: string }>(null)
  const sourceId = isWard ? wardId : isIdentity ? target.episodeId : target.occurrenceId
  const preview = useQuery({
    queryKey: ['inpatient-identity-print-preview', sourceId, identity],
    queryFn: () => api.inpatient.previewIdentityPrint(sourceId, identity), enabled: isIdentity,
  })
  const wardPreview = useQuery({
    queryKey: ['inpatient-ward-print-preview', sourceId, selection],
    queryFn: () => api.inpatient.previewWardPrint(sourceId, selection), enabled: isWard && Boolean(sourceId && selection.date),
  })
  const infusionPreview = useQuery({
    queryKey: ['inpatient-infusion-print-preview', sourceId, infusion],
    queryFn: () => api.inpatient.previewInfusionPrint(sourceId, infusion), enabled: target.kind === 'infusion',
  })
  const historyKey = ['inpatient-nursing-print-records', target.kind, sourceId]
  const history = useQuery({
    queryKey: historyKey, queryFn: () => api.inpatient.nursingPrintRecords(isWard ? 'wards' : isIdentity ? 'episodes' : 'infusions', sourceId),
    enabled: Boolean(sourceId),
  })
  const activePreview = isWard ? wardPreview : isIdentity ? preview : infusionPreview
  // 刷新失败时 React Query 仍保留上次成功的快照，不能据此确认打印。
  const document = activePreview.isSuccess ? activePreview.data : undefined
  const token = document?.document?.token
  const template = document?.template
  const generate = useMutation({
    mutationFn: () => {
      if (!token || !template?.templateVersionId) throw new Error('请先取得当前打印预览')
      const selectionKey = `${sourceId}/${token}/${template.templateVersionId}`
      if (command.current?.selectionKey !== selectionKey) command.current = { selectionKey, commandCode: createOperationId() }
      const confirmation: NursingPrintConfirmation = {
        token, templateVersionId: template.templateVersionId, commandCode: command.current.commandCode,
      }
      return isWard ? api.inpatient.generateWardPrint(sourceId, selection, confirmation)
        : isIdentity ? api.inpatient.generateIdentityPrint(sourceId, identity, confirmation)
          : api.inpatient.generateInfusionPrint(sourceId, infusion, confirmation)
    },
    onSuccess: (value) => { setReceipt(value); setStatus('PDF 已生成，可提交打印') },
    onSettled: () => client.invalidateQueries({ queryKey: historyKey }),
  })
  const reprintCommand = useRef<{ key: string; id: string }>(null)
  const reprint = useMutation({
    mutationFn: () => {
      const jobId = pendingReprint?.jobs.find((job) => job.requestType === 'ORIGINAL')?.jobId
      if (!jobId || !reason.trim()) throw new Error('请输入补打原因')
      const key = `${jobId}/${reason.trim()}`
      if (reprintCommand.current?.key !== key) reprintCommand.current = { key, id: createOperationId() }
      return api.printing.reprint(jobId, 1, reason.trim(), reprintCommand.current.id)
    },
    onSuccess: (value) => {
      setReceipt(value)
      setStatus('补打已登记，可提交打印')
      setPendingReprint(undefined)
      setReason('')
      reprintCommand.current = null
    },
    onSettled: () => client.invalidateQueries({ queryKey: historyKey }),
  })
  const submit = useMutation({
    mutationFn: async (value: PrintReceipt) => {
      setReceipt(undefined)
      setStatus('正在提交打印')
      const result = await printReceipt(api.printing, value)
      if (result.kind === 'desktop' && result.settlement.kind === 'not-executed') {
        setReceipt(value)
        return '工作站未执行，可检查设备后重新提交'
      }
      if (result.kind === 'desktop' && result.settlement.kind === 'uncertain') return '提交结果待核对，请先检查打印机纸面'
      if (result.kind === 'desktop' || result.kind === 'queued') return '已提交打印队列，请核对纸面'
      return '已打开打印预览，请在打印窗口完成操作'
    },
    onSuccess: setStatus,
    onError: () => setStatus('打印提交出现异常，请先核对纸面和打印记录'),
  })
  const busy = generate.isPending || reprint.isPending || submit.isPending
  const change = () => {
    setReceipt(undefined); setStatus(''); setPendingReprint(undefined); setReason('')
    generate.reset(); reprint.reset(); submit.reset()
  }
  const sharedError = activePreview.error || history.error || generate.error || reprint.error || submit.error
  const wardSheet = wardPreview.isSuccess ? wardPreview.data.document : undefined
  const rows = wardSheet?.rows ?? []
  const fields = preview.isSuccess ? preview.data.document?.fields : undefined
  const infusionGroup = infusionPreview.isSuccess ? infusionPreview.data.document : undefined
  const noPrintableRows = isWard && rows.length === 0 || target.kind === 'infusion' && !infusionGroup?.printable
  return <Dialog title={isWard ? '病区执行打印' : isIdentity ? '腕带与床头卡' : '输液组次打印'} size={isWard ? 'xwide' : 'wide'}
    onClose={busy ? () => undefined : onClose} closeOnBackdrop={!busy}
    footer={<>
      <Button variant="secondary" disabled={busy} onClick={onClose}>关闭</Button>
      <Button variant="secondary" disabled={busy || !sourceId || (isWard && !selection.date)} onClick={() => {
        change()
        void activePreview.refetch()
      }}>刷新预览</Button>
      {receipt ? <Button busy={submit.isPending} disabled={busy} onClick={() => submit.mutate(receipt)}>提交打印</Button>
        : <Button busy={generate.isPending || reprint.isPending}
          disabled={busy || (pendingReprint ? !reason.trim() : !token || !template?.templateVersionId || activePreview.isFetching || noPrintableRows || Boolean(status))}
          onClick={() => pendingReprint ? reprint.mutate() : generate.mutate()}>{pendingReprint ? '确认补打' : '生成 PDF'}</Button>}
    </>}>
    <div className="ui-query-filters">
      {isWard ? <>
        <FormField label="病区"><Select aria-label="打印病区" value={wardId} disabled={busy}
          options={target.wards.map((ward) => ({ value: ward.id, label: ward.name }))}
          onChange={(value) => { change(); setWardId(value) }} /></FormField>
        <FormField label="单据"><Select aria-label="打印单据" value={selection.type} disabled={busy} options={wardDocuments}
          onChange={(value) => { change(); setSelection({ ...selection, type: value as WardPrintSelection['type'] }) }} /></FormField>
        <FormField label="业务日期"><DatePicker aria-label="打印业务日期" value={selection.date} disabled={busy}
          onChange={(date) => { change(); setSelection({ ...selection, date }) }} /></FormField>
        <FormField label="班次"><Select aria-label="打印班次" value={selection.shift} disabled={busy} options={shifts}
          onChange={(value) => { change(); setSelection({ ...selection, shift: value as WardPrintSelection['shift'] }) }} /></FormField>
        <FormField label="医嘱类别"><Select aria-label="打印医嘱类别" value={selection.type === 'ORAL_PREPARATION' ? 'ORAL' : selection.category}
          disabled={busy || selection.type === 'ORAL_PREPARATION'} options={categories}
          onChange={(value) => { change(); setSelection({ ...selection, category: value as WardPrintSelection['category'] }) }} /></FormField>
      </> : isIdentity ? <FormField label="单据"><Select aria-label="身份卡类型" value={identity} options={identityDocuments} disabled={busy}
        onChange={(value) => { change(); setIdentity(value as IdentityPrintType) }} /></FormField>
        : <FormField label="单据"><Select aria-label="输液单据类型" value={infusion} options={infusionDocuments} disabled={busy}
          onChange={(value) => { change(); setInfusion(value as InfusionPrintType) }} /></FormField>}
    </div>
    {sharedError && <Alert>{errorMessage(sharedError)}</Alert>}
    {status && <p role="status">{status}</p>}
    {!sourceId ? <EmptyState title="请选择要打印的病区" /> : activePreview.isFetching && <LoadingState />}
    {template && <p>{template.templateName} · {template.mediaName || '模板默认介质'}</p>}
    {isWard && wardSheet && <>
      <p>{wardSheet.wardName} · {wardSheet.shiftText} · {wardSheet.categoryText} · 共 {rows.length} 项
        {Boolean(wardSheet.unclassifiedCount) && ` · ${wardSheet.unclassifiedCount} 项途径缺失或未归类`}</p>
      {rows.length > 0 ? <TableShell><DataTable aria-label="执行打印预览">
        <thead><tr><th>床号</th><th>患者</th><th>药品或项目</th><th>剂量</th><th>计划时间</th><th>签名</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.taskId}><td>{row.bedNo || '未分床'}</td><td>{row.patientName} · {row.admissionNo}</td>
          <td>{row.itemName}</td><td>{row.doseText}</td><td>{row.scheduledTime}</td><td>{row.signature}</td></tr>)}</tbody>
      </DataTable></TableShell> : <EmptyState title="当前筛选范围内无可打印任务" />}
    </>}
    {isIdentity && fields && <TableShell><DataTable aria-label="身份卡内容">
      <thead><tr><th>姓名</th><th>性别</th><th>年龄</th><th>住院号</th><th>护理级别</th><th>过敏标识</th></tr></thead>
      <tbody><tr><td>{fields.patientName}</td><td>{fields.genderText}</td><td>{fields.ageText}</td><td>{fields.admissionNo}</td>
        <td>{fields.nursingLevelText}</td><td><strong>{fields.allergyText}</strong></td></tr></tbody>
    </DataTable></TableShell>}
    {target.kind === 'infusion' && infusionGroup && <>
      <p>{infusionGroup.patientName} · {infusionGroup.admissionNo} · {infusionGroup.bedNo || '未分床'} · {infusionGroup.scheduledTime}
        {infusionGroup.rateText && ` · 滴速 ${infusionGroup.rateText}`}</p>
      {!infusionGroup.active ? <Alert tone="warning">该组次已停嘱或含非待执行成员</Alert>
        : !infusionGroup.printable && <Alert tone="warning">组内药未到，暂不能打印瓶签</Alert>}
      <TableShell><DataTable aria-label="输液组次内容">
        <thead><tr><th>药品</th><th>剂量</th><th>途径</th><th>供药状态</th></tr></thead>
        <tbody>{infusionGroup.rows?.map((row) => <tr key={row.taskId}><td>{row.itemName}</td><td>{row.doseText}</td>
          <td>{row.routeText}</td><td>{row.drugReady ? '可用' : '药未到'}</td></tr>)}</tbody>
      </DataTable></TableShell>
    </>}
    {pendingReprint && <FormField label={`补打原因 · ${pendingReprint.fileName}`} required>
      <input aria-label="补打原因" value={reason} disabled={busy} maxLength={500} onChange={(event) => setReason(event.target.value)} />
    </FormField>}
    {!!history.data?.length && <TableShell><DataTable aria-label="最近打印记录">
      <thead><tr><th>打印记录</th><th>生成时间</th><th>补打次数</th><th>操作</th></tr></thead>
      <tbody>{history.data.map((record) => <tr key={record.outputId}>
        <td>{record.fileName}</td><td>{formatTime(record.generatedAt)}</td><td>{record.jobs.filter((job) => job.requestType === 'REPRINT').length}</td>
        <td><Button variant="secondary" size="sm" disabled={busy || !!receipt} onClick={() => {
          setStatus(''); setPendingReprint(record); setReason('')
        }}>登记补打</Button></td>
      </tr>)}</tbody>
    </DataTable></TableShell>}
  </Dialog>
}
