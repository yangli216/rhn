import type { DiagnosticExecutionTask, DiagnosticTaskStatus, LocalDiagnosticReportInput } from '../../../shared/api/diagnosticsApi'
import { requireDiagnosticReports } from '../../../shared/clinical/diagnosticResults'
import type { RhnApi } from '../../../shared/rhnApi'
import { diagnosticTaskStatusPresentation } from '../../../shared/presentation'
import { addDaysToDateKey, businessDayStartIso, businessToday } from '../../../shared/businessTime'

export type DiagnosticForm = { input: LocalDiagnosticReportInput; dirty: boolean; correction: boolean }
export type DiagnosticView = 'work' | 'specimens' | 'reports' | 'request' | 'images'

export function diagnosticStatusOptions(laboratory: boolean) {
  const statuses: DiagnosticTaskStatus[] = ['READY', ...(laboratory ? ['COLLECTED' as const] : []),
    'IN_PROGRESS', 'COMPLETED', 'EXCEPTION', 'WAITING_SETTLEMENT', 'CANCELLED']
  return [{ value: '', label: '全部状态' }, ...statuses.map((value) => ({ value, label: diagnosticTaskStatusPresentation(value, laboratory).label }))]
}

// Date pickers use the business-zone (Asia/Shanghai) day; the API uses an exclusive instant boundary.
/** Default application-date window: the last 7 days including today, in business time. */
export function defaultDiagnosticDates(days = 7, now = new Date()) {
  const to = businessToday(now)
  return { from: addDaysToDateKey(to, -(days - 1)), to }
}

export function diagnosticDateBoundary(value: string, nextDay = false) {
  if (!value) return undefined
  return businessDayStartIso(nextDay ? addDaysToDateKey(value, 1) : value)
}

export async function loadTaskReports(api: RhnApi, task: DiagnosticExecutionTask) {
  const values = requireDiagnosticReports(await api.diagnostics.reportsByRequest(task.requestId), task)
  if (task.status === 'COMPLETED' && !values.some((report) => report.id === task.reportId))
    throw new Error('未查询到对应报告，请核对任务完成记录。')
  return values
}
