/**
 * 业务时区工具：后端以 Asia/Shanghai 为唯一业务时区，前端所有业务墙钟时间的展示与解释都必须走这里，
 * 不得依赖浏览器本地时区。
 *
 * 约定：无法解析的输入，businessWallTimeToIso / isoToBusinessWallTime 统一返回空字符串 ''（不抛异常），
 * 方便直接用于表单默认值与提交前校验（调用方按 '' 判断即可）。
 */
export const BUSINESS_TIME_ZONE = 'Asia/Shanghai'

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TIME_ZONE, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

interface WallParts { year: number; month: number; day: number; hour: number; minute: number; second: number }

function wallPartsOf(ms: number): WallParts {
  const map: Record<string, number> = {}
  for (const part of partsFormatter.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') map[part.type] = Number(part.value)
  }
  return { year: map.year, month: map.month, day: map.day, hour: map.hour % 24, minute: map.minute, second: map.second }
}

/** 业务时区在 instant（毫秒）处相对 UTC 的偏移（毫秒）。 */
function zoneOffsetMs(ms: number): number {
  const p = wallPartsOf(ms)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return asUtc - Math.floor(ms / 1000) * 1000
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0')

/** 当前业务日期 YYYY-MM-DD。 */
export function businessToday(now: Date | number = new Date()): string {
  const p = wallPartsOf(new Date(now).getTime())
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`
}

const WALL_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/

/**
 * 业务时区墙钟时间 -> ISO instant（UTC，toISOString 格式）。
 * 支持 YYYY-MM-DD（按当天 00:00）、YYYY-MM-DDTHH:mm、YYYY-MM-DDTHH:mm:ss[.SSS]。
 * 已带 Z/偏移的字符串不属于墙钟，返回 ''。非法输入（含不存在的日期）返回 ''。
 */
export function businessWallTimeToIso(value: string): string {
  const m = WALL_RE.exec((value ?? '').trim())
  if (!m) return ''
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  const h = Number(m[4] ?? 0), mi = Number(m[5] ?? 0), s = Number(m[6] ?? 0)
  const ms = m[7] ? Number(m[7].padEnd(3, '0')) : 0
  if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return ''
  const naive = Date.UTC(y, mo - 1, d, h, mi, s, ms)
  const check = new Date(naive)
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return ''
  // 两次迭代以覆盖带 DST 时区的偏移变化（Asia/Shanghai 无 DST，一次即收敛）。
  let guess = naive - zoneOffsetMs(naive)
  guess = naive - zoneOffsetMs(guess)
  return new Date(guess).toISOString()
}

/** ISO instant / Date -> 业务时区墙钟 YYYY-MM-DDTHH:mm（precision='second' 时为 THH:mm:ss）。无效输入返回 ''。 */
export function isoToBusinessWallTime(iso: string | Date, precision: 'minute' | 'second' = 'minute'): string {
  const ms = iso instanceof Date ? iso.getTime() : new Date(iso).getTime()
  if (!Number.isFinite(ms)) return ''
  const p = wallPartsOf(ms)
  const base = `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`
  return precision === 'second' ? `${base}:${pad(p.second)}` : base
}

/** 当前业务时间的 datetime-local 默认值（YYYY-MM-DDTHH:mm）。 */
export function businessNowWallTime(precision: 'minute' | 'second' = 'minute', now: Date | number = new Date()): string {
  return isoToBusinessWallTime(new Date(now), precision)
}

/** 日期键（YYYY-MM-DD）加减天数，纯日历运算，与时区无关。 */
export function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days))
  return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`
}

/** 日期键对应的星期（0=周日 … 6=周六），纯日历运算。 */
export function dateKeyWeekday(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay()
}

/** 业务日期 00:00（业务时区）对应的 ISO instant。 */
export function businessDayStartIso(dateKey: string): string {
  return businessWallTimeToIso(`${dateKey}T00:00:00`)
}

/** 业务时区的当前小时（0-23）。 */
export function businessHour(now: Date | number = new Date()): number {
  return wallPartsOf(new Date(now).getTime()).hour
}
