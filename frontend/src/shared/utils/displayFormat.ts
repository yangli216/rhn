import { age, formatDateTimeParts } from '../format'

/** 安全格式化年龄；缺失或无效出生日期返回“—”，避免出现 NaN 岁。 */
export function formatAge(birthDate?: string | null) {
  if (!birthDate) return '—'
  const years = age(birthDate)
  return Number.isFinite(years) && years >= 0 ? `${years} 岁` : '—'
}

/** 含完整年份的日期时间（YYYY-MM-DD HH:mm，业务时区）。 */
export function formatDateTime(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return formatDateTimeParts(date, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).replace(/\//g, '-')
}
