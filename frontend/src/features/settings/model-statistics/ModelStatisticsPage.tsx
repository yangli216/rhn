import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, DateRangePicker, EmptyState, FormField, LoadingState, Select } from '../../../shared/ui'
import { ListPage } from '../../../shared/ui/templates/PageTemplates'
import { errorMessage, type RhnApi } from '../../../shared/rhnApi'
import { observationScope } from '../../../shared/api/observationScope'
import { businessToday, businessWallTimeToIso } from '../../../shared/businessTime'
import { formatTime } from '../../../shared/format'
import { formatDate, offsetDays, parseDate, type DateRange, type PresetOption } from '../../../shared/utils/dateRange'
import { UsageResult, MonitorResult } from './StatisticsResults'

type Module = 'usage' | 'monitor'
type Props = { api: RhnApi; module: Module; contextKey: string; organizationName?: string | null }

function recent(days: number): DateRange {
  const to = businessToday()
  return { from: formatDate(offsetDays(parseDate(to), 1 - days)), to }
}
const presets: PresetOption[] = [
  { key: 'TODAY', label: '1 天', getRange: () => recent(1) },
  { key: 'LAST_7_DAYS', label: '7 天', getRange: () => recent(7) },
  { key: 'LAST_31_DAYS', label: '31 天', getRange: () => recent(31) },
]

function parameters(dates: DateRange, model: string, feature: string, scope: string) {
  if (!dates.from || !dates.to) return null
  const from = businessWallTimeToIso(`${dates.from}T00:00`)
  const nextDay = formatDate(offsetDays(parseDate(dates.to), 1))
  const to = businessWallTimeToIso(`${nextDay}T00:00`)
  const span = Date.parse(to) - Date.parse(from)
  if (!Number.isFinite(span) || span <= 0 || span > 31 * 86400000) return null
  const query = new URLSearchParams({ from, to })
  if (model.trim()) query.set('model', model.trim())
  if (feature.trim()) query.set('feature', feature.trim())
  if (scope) query.set('scope', scope)
  return query
}

export default function ModelStatisticsPage(props: Props) {
  return <StatisticsQuery key={`${props.module}:${props.contextKey}:${observationScope(props.api)}`} {...props} />
}

function StatisticsQuery({ api, module, contextKey, organizationName }: Props) {
  const [dates, setDates] = useState(() => recent(module === 'usage' ? 7 : 1))
  const [model, setModel] = useState('')
  const [feature, setFeature] = useState('')
  const [scope, setScope] = useState('')
  const [applied, setApplied] = useState(() => parameters(dates, '', '', '')!.toString())
  const [validation, setValidation] = useState('')
  const query = useQuery({
    queryKey: ['model-statistics', module, contextKey, observationScope(api), applied],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams(applied)
      if (module === 'usage') return { usage: await api.clinicalAi.modelUsage(params, signal) }
      return { monitor: await api.clinicalAi.modelMonitor(params, signal) }
    },
    retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  })
  const apply = (range: DateRange, selectedModel: string, selectedFeature: string, selectedScope: string) => {
    const params = parameters(range, selectedModel, selectedFeature, selectedScope)
    if (!params) { setValidation('请选择 1 至 31 天的有效日期范围。'); return }
    setValidation('')
    if (applied === params.toString()) void query.refetch()
    else setApplied(params.toString())
  }
  const result = !query.isFetching && !query.isError ? query.data : undefined
  const ctx = (result?.usage ?? result?.monitor)?.context
  const errorCode = query.error && 'code' in query.error ? String(query.error.code) : ''
  const denied = ['AI_STATISTICS_MODULE_FORBIDDEN', 'AI_STATISTICS_TENANT_FORBIDDEN', 'AI_STATISTICS_ORGANIZATION_FORBIDDEN',
    'AI_STATISTICS_CONTEXT_REQUIRED', 'ACCESS_DENIED', 'HTTP_403'].includes(errorCode)
  const historical = ctx?.historyStatus === 'NOT_STARTED' || ctx?.historyStatus === 'BEFORE_COLLECTION'
  const empty = result?.usage ? !result.usage.summary?.calls
    : result?.monitor ? !result.monitor.summary?.requests && !result.monitor.summary?.completed : false
  const scopeName = ctx?.scope === 'TENANT' ? '平台 · 本租户全部机构' : `本机构 · ${organizationName || ctx?.organizationId || '当前工作机构'}`
  return <ListPage title={module === 'usage' ? '大模型用量分析' : '大模型运行监控'}
    description={ctx ? `${scopeName} · ${formatTime(ctx.from)} 至 ${formatTime(ctx.to)}（止点不含，Asia/Shanghai）` : undefined}
    feedback={validation ? <Alert placement="inline">{validation}</Alert> : query.isError ? <Alert placement="inline">
      {denied ? '无权访问所选统计模块或数据范围。' : `统计查询失败。 ${errorMessage(query.error)}`}
      {!denied && <Button size="sm" variant="secondary" onClick={() => void query.refetch()}>重试</Button>}
    </Alert> : undefined}
    filters={<>
      <FormField label="统计日期"><DateRangePicker value={dates} onChange={setDates} presets={presets} /></FormField>
      {ctx?.canViewTenant && <FormField label="范围"><Select aria-label="统计范围" value={scope || ctx.scope}
        onChange={setScope} options={[{ value: 'TENANT', label: '本租户全部机构' }, { value: 'ORGANIZATION', label: '当前工作机构' }]} /></FormField>}
      <FormField label="模型"><input value={model} placeholder="全部模型" onChange={event => setModel(event.target.value)} /></FormField>
      <FormField label="业务功能"><input value={feature} placeholder="全部业务功能" onChange={event => setFeature(event.target.value)} /></FormField>
      <div className="ui-query-filters__actions"><Button variant="secondary" onClick={() => {
        const initial = recent(module === 'usage' ? 7 : 1)
        setDates(initial); setModel(''); setFeature(''); setScope(''); apply(initial, '', '', '')
      }}>重置</Button><Button onClick={() => apply(dates, model, feature, scope)}>查询</Button></div>
    </>}>
    {query.isFetching && <LoadingState label="正在查询统计数据…" />}
    {query.isError && <EmptyState title={denied ? '无权限' : '暂未取得统计结果'} />}
    {ctx?.historyStatus === 'PARTIAL' && <Alert tone="warning" placement="inline">仅展示采集启用后可查询的数据。采集起点 {formatTime(ctx.collectionStartedAt)}。</Alert>}
    {!!ctx?.gapCount && <Alert tone="warning" placement="inline">所选范围有 {ctx.gapCount} 次调用的完整统计未能保存，以下汇总仅包含已记录的数据。</Alert>}
    {result && (historical ? <EmptyState title="所选历史范围尚无可查询统计" copy="请调整日期，选择已启用采集的时段。" />
      : empty ? <EmptyState title={ctx?.gapCount ? '所选范围缺少完整调用记录' : '所选条件下暂无调用记录'} copy="请调整日期、模型或业务功能后查询。" />
      : result.usage ? <UsageResult data={result.usage} /> : result.monitor ? <MonitorResult data={result.monitor} /> : null)}
  </ListPage>
}
