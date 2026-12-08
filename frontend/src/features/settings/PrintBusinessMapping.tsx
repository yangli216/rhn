import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  errorMessage, type PrintBusinessTask, type PrintImplementationScope, type PrintPurpose, type RhnApi,
} from '../../shared/rhnApi'
import {
  Alert, Button, DescriptionList, EmptyState, FormField, Icon, ListItemButton, LoadingState, PanelHead,
  SearchField, Select, SelectableList, StatusBadge, Tabs,
} from '../../shared/ui'
import { WorkspaceColumns, WorkspacePane } from '../../shared/ui/templates/PageTemplates'

type EditableScope = Exclude<PrintImplementationScope, 'PLATFORM'>
type FallbackPolicy = 'FAIL_CLOSED' | 'PLATFORM_DEFAULT'

const CATEGORY_LABELS: Record<string, string> = {
  CLINICAL_DOCUMENT: '临床文书', PRESCRIPTION: '处方', APPLICATION: '申请单',
  CARD: '执行卡', LABEL: '标签', LIST: '清单',
}
const PURPOSE_LABELS: Record<string, string> = {
  '*': '全部用途', CLINICAL_USE: '临床使用', PATIENT_COPY: '患者副本', ARCHIVE_COPY: '归档副本',
}
const SCOPE_LABELS: Record<PrintImplementationScope, string> = {
  PLATFORM: '平台', TENANT: '租户', ORGANIZATION: '机构', DEPARTMENT: '科室',
}

export function PrintBusinessMapping({ api }: { api: RhnApi }) {
  const queryClient = useQueryClient()
  const overview = useQuery({ queryKey: ['print-business-overview'], queryFn: api.printing.printBusinessOverview })
  const [selectedTaskId, setSelectedTaskId] = useState('')
  const [search, setSearch] = useState('')
  const [previewPurpose, setPreviewPurpose] = useState<PrintPurpose>('CLINICAL_USE')
  const [scope, setScope] = useState<EditableScope>('ORGANIZATION')
  const [bindingPurpose, setBindingPurpose] = useState<PrintPurpose | '*'>('*')
  const [implementationEdit, setImplementationEdit] = useState<string>()
  const [fallbackEdit, setFallbackEdit] = useState<FallbackPolicy>()
  const [feedback, setFeedback] = useState('')

  const tasks = overview.data?.tasks ?? []
  const selectedTask = tasks.find((item) => item.id === selectedTaskId) ?? tasks[0]
  const purpose = selectedTask?.allowedPurposes.includes(previewPurpose) ? previewPurpose : selectedTask?.allowedPurposes[0]
  const resolution = useQuery({
    queryKey: ['print-task-resolution', selectedTask?.taskCode, purpose],
    queryFn: () => api.printing.previewPrintTaskResolution(selectedTask!.taskCode, purpose!),
    enabled: Boolean(selectedTask && purpose),
  })
  const compatible = overview.data?.implementations.filter((item) => item.payloadSchema === selectedTask?.payloadSchema) ?? []
  const currentBinding = overview.data?.bindings.find((item) => item.taskDefinitionId === selectedTask?.id
    && item.scopeType === scope && item.purpose === bindingPurpose)
  const implementationId = implementationEdit ?? currentBinding?.implementationId ?? resolution.data?.implementation.id ?? ''
  const fallbackPolicy = fallbackEdit ?? currentBinding?.fallbackPolicy ?? 'FAIL_CLOSED'
  const keyword = search.trim().toLowerCase()
  const groups = groupTasks(tasks.filter((task) => `${task.taskName} ${task.taskCode}`.toLowerCase().includes(keyword)))

  const save = useMutation({
    mutationFn: () => api.printing.bindPrintImplementation({
      expectedRevision: currentBinding?.revision ?? 0, taskDefinitionId: selectedTask.id,
      scopeType: scope, purpose: bindingPurpose, implementationId, fallbackPolicy,
    }),
    onSuccess: async () => {
      setFeedback('打印业务映射已生效')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['print-business-overview'] }),
        queryClient.invalidateQueries({ queryKey: ['print-task-resolution'] }),
      ])
    },
  })

  function resetEditor() {
    setImplementationEdit(undefined)
    setFallbackEdit(undefined)
    setFeedback('')
    save.reset()
  }

  if (overview.isPending) return <LoadingState label="正在加载打印业务标准…" />
  if (overview.error || !overview.data) return <Alert tone="error">{errorMessage(overview.error)}</Alert>

  return (
    <WorkspaceColumns className="print-config-workspace" columns="var(--print-config-directory-width) minmax(0, 1.4fr) minmax(16rem, 1fr)" label="业务映射工作区">
      <WorkspacePane label="标准打印任务" header={<PanelHead title="打印任务" meta={`${tasks.length} 项`} />}>
        <div className="print-config-stack">
          <SearchField size="sm" label="搜索打印任务" placeholder="搜索任务名称" value={search} onChange={setSearch} />
          {Object.keys(groups).length ? (
            <SelectableList label="标准打印任务列表" className="print-config-directory">
              {Object.entries(groups).map(([category, categoryTasks]) => (
                <section className="print-config-list-group" key={category}>
                  <h3>{CATEGORY_LABELS[category] ?? '其他'}</h3>
                  {categoryTasks.map((task) => (
                    <ListItemButton plain key={task.id} title={task.taskName} hint={task.taskName}
                      badge={task.batchSupported && <StatusBadge tone="info">批量</StatusBadge>}
                      selected={task.id === selectedTask?.id} disabled={save.isPending}
                      onSelect={() => {
                        if (task.id === selectedTask?.id) return
                        setSelectedTaskId(task.id)
                        if (bindingPurpose !== '*' && !task.allowedPurposes.includes(bindingPurpose)) setBindingPurpose('*')
                        resetEditor()
                      }} />
                  ))}
                </section>
              ))}
            </SelectableList>
          ) : <EmptyState title={keyword ? '未找到匹配任务' : '暂无打印任务'} />}
        </div>
      </WorkspacePane>

      <WorkspacePane label="生效配置" resetScrollKey={selectedTask?.id}
        header={<PanelHead title="生效配置" meta={selectedTask ? `${selectedTask.taskName} · ${overview.data.organizationName}` : overview.data.organizationName} />}>
        {selectedTask ? (
          <div className="print-config-stack">
            <div className="print-config-fit-field">
              <FormField label="验证打印用途"><Select value={purpose ?? ''} clearable={false} searchable={false}
                options={selectedTask.allowedPurposes.map((value) => ({ value, label: PURPOSE_LABELS[value] }))}
                onChange={(value) => setPreviewPurpose(value as PrintPurpose)} /></FormField>
            </div>
            {resolution.isLoading && <LoadingState label="正在解析生效配置…" />}
            {resolution.error && <Alert tone="error">{errorMessage(resolution.error)}</Alert>}
            {resolution.data && <>
              <DescriptionList items={[
                { label: '当前生效实现', value: resolution.data.implementation.implementationName },
                { label: '当前模板', value: `${SCOPE_LABELS[resolution.data.binding.scopeType]} · ${resolution.data.templateName} V${resolution.data.templateVersion}` },
              ]} />
              <div>
                <PanelHead level="section" className="print-config-subhead" title="匹配顺序" />
                <ol className="print-config-trace">
                  {resolution.data.trace.map((step) => (
                    <li key={`${step.scopeType}-${step.bindingId ?? 'empty'}`}>
                      <strong>{SCOPE_LABELS[step.scopeType]}</strong>
                      <span>{step.result}</span>
                      {step.selected && <StatusBadge tone="success">命中</StatusBadge>}
                    </li>
                  ))}
                </ol>
              </div>
            </>}
            <details className="print-config-details">
              <summary>技术信息</summary>
              <DescriptionList variant="plain" items={[
                { label: '数据提供器', value: selectedTask.dataProviderCode },
                { label: '任务编码', value: selectedTask.taskCode },
                { label: '来源类型', value: selectedTask.sourceType },
                { label: '契约编码', value: selectedTask.payloadSchema, span: 2 },
              ]} />
            </details>
          </div>
        ) : <EmptyState title="选择打印任务" />}
      </WorkspacePane>

      <WorkspacePane label="覆盖配置" resetScrollKey={selectedTask?.id}
        header={<PanelHead title="覆盖配置" meta={scope === 'ORGANIZATION' ? overview.data.organizationName : undefined} />}
        footer={selectedTask && (
          <div className="print-config-actions ui-form-actions">
            <Button busy={save.isPending} disabled={!compatible.some((item) => item.id === implementationId)}
              onClick={() => save.mutate()}><Icon name="check" /> 保存并立即生效</Button>
          </div>
        )}>
        {selectedTask ? (
          <div className="print-config-stack">
            {save.error && <Alert tone="error">{errorMessage(save.error)}</Alert>}
            {feedback && <Alert tone="success" onDismiss={() => setFeedback('')}>{feedback}</Alert>}
            <Tabs value={scope} onChange={(value) => { setScope(value); resetEditor() }} label="配置作用域" items={[
              { value: 'TENANT', label: '租户', disabled: save.isPending },
              { value: 'ORGANIZATION', label: '机构', disabled: save.isPending },
              { value: 'DEPARTMENT', label: '科室', disabled: save.isPending },
            ]} />
            {currentBinding && <StatusBadge tone="info">{`现有配置 · 修订 ${currentBinding.revision}`}</StatusBadge>}
            <FormField label="适用用途"><Select value={bindingPurpose} clearable={false} searchable={false} disabled={save.isPending}
              options={[{ value: '*', label: '全部用途' }, ...selectedTask.allowedPurposes.map((value) => ({
                value, label: PURPOSE_LABELS[value],
              }))]} onChange={(value) => { setBindingPurpose(value as PrintPurpose | '*'); resetEditor() }} /></FormField>
            <FormField label="打印实现"><Select value={implementationId} clearable={false} disabled={save.isPending || !compatible.length}
              options={compatible.map((item) => ({ value: item.id, label: item.implementationName,
                secondaryText: [item.scope === 'PLATFORM' ? '平台' : '本院', item.templateName].filter(Boolean).join(' · ') }))}
              onChange={setImplementationEdit} /></FormField>
            <FormField label="实现不可用时"><Select value={fallbackPolicy} clearable={false} searchable={false} disabled={save.isPending}
              options={[{ value: 'FAIL_CLOSED', label: '阻断打印并提示配置错误' },
                { value: 'PLATFORM_DEFAULT', label: '回退平台默认实现' }]}
              onChange={(value) => setFallbackEdit(value as FallbackPolicy)} /></FormField>
            {!compatible.length && <Alert tone="warning">暂无兼容的已发布实现。</Alert>}
          </div>
        ) : <EmptyState title="选择任务后配置" />}
      </WorkspacePane>
    </WorkspaceColumns>
  )
}

function groupTasks(values: PrintBusinessTask[]) {
  return values.reduce<Record<string, PrintBusinessTask[]>>((groups, item) => {
    (groups[item.category] ??= []).push(item)
    return groups
  }, {})
}
