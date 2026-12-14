import { BUSINESS_TIME_ZONE, businessToday } from '../businessTime'

export interface DateRange {
  from: string
  to: string
}

export type PresetKey =
  | 'TODAY'
  | 'YESTERDAY'
  | 'LAST_3_DAYS'
  | 'LAST_7_DAYS'
  | 'THIS_WEEK'
  | 'LAST_WEEK'
  | 'THIS_MONTH'
  | 'LAST_MONTH'
  | 'LAST_30_DAYS'
  | 'LAST_31_DAYS'
  | 'NEXT_7_DAYS'
  | 'NEXT_WEEK'
  | 'NEXT_14_DAYS'
  | 'NEXT_28_DAYS'
  | 'NEXT_MONTH'

export interface PresetOption {
  key: PresetKey
  label: string
  getRange: () => DateRange
}

/** 业务时区“今天”对应的日历 Date（本地零点，年月日取自业务时区），供下方日历运算使用。 */
function businessCalendarNow(): Date {
  return parseDate(businessToday())
}

/** 格式化 Date 对象为 YYYY-MM-DD（采用本地年月日，避免时区偏移） */
export function formatDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 解析 YYYY-MM-DD 为本地 Date */
export function parseDate(str: string): Date {
  const [y, m, d] = str.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

/** 偏移天数 */
export function offsetDays(base: Date, days: number): Date {
  const next = new Date(base)
  next.setDate(next.getDate() + days)
  return next
}

/** 获取今天的日期字符串 */
export function getTodayStr(): string {
  return businessToday()
}

/** 获取昨天 */
export function getYesterdayRange(): DateRange {
  const now = businessCalendarNow()
  const y = offsetDays(now, -1)
  const dateStr = formatDate(y)
  return { from: dateStr, to: dateStr }
}

/** 获取今天 */
export function getTodayRange(): DateRange {
  const t = getTodayStr()
  return { from: t, to: t }
}

/** 近 3 天（包含今天，共 3 天） */
export function getLast3DaysRange(): DateRange {
  const now = businessCalendarNow()
  return {
    from: formatDate(offsetDays(now, -2)),
    to: formatDate(now),
  }
}

/** 近 7 天（包含今天，共 7 天） */
export function getLast7DaysRange(): DateRange {
  const now = businessCalendarNow()
  return {
    from: formatDate(offsetDays(now, -6)),
    to: formatDate(now),
  }
}

/** 近 30 天（包含今天，共 30 天） */
export function getLast30DaysRange(): DateRange {
  const now = businessCalendarNow()
  return {
    from: formatDate(offsetDays(now, -29)),
    to: formatDate(now),
  }
}

/** 未来 7 天（从今天开始，共 7 天） */
export function getNext7DaysRange(): DateRange {
  const now = businessCalendarNow()
  return {
    from: formatDate(now),
    to: formatDate(offsetDays(now, 6)),
  }
}

/** 本周（周一至周日） */
export function getThisWeekRange(): DateRange {
  const now = businessCalendarNow()
  const dayOfWeek = now.getDay() // 0 = 周日, 1 = 周一, ...
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
  const monday = offsetDays(now, diffToMonday)
  const sunday = offsetDays(monday, 6)
  return {
    from: formatDate(monday),
    to: formatDate(sunday),
  }
}

/** 上周（上周一至上周日） */
export function getLastWeekRange(): DateRange {
  const thisWeekMonday = parseDate(getThisWeekRange().from)
  const lastMonday = offsetDays(thisWeekMonday, -7)
  const lastSunday = offsetDays(lastMonday, 6)
  return {
    from: formatDate(lastMonday),
    to: formatDate(lastSunday),
  }
}

/** 下周（下周一至下周日） */
export function getNextWeekRange(): DateRange {
  const thisWeekMonday = parseDate(getThisWeekRange().from)
  const nextMonday = offsetDays(thisWeekMonday, 7)
  const nextSunday = offsetDays(nextMonday, 6)
  return {
    from: formatDate(nextMonday),
    to: formatDate(nextSunday),
  }
}

/** 本月（当月 1 号至当月最后一天） */
export function getThisMonthRange(): DateRange {
  const now = businessCalendarNow()
  const firstDay = new Date(now.getFullYear(), now.getMonth(), 1)
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  return {
    from: formatDate(firstDay),
    to: formatDate(lastDay),
  }
}

/** 上月（上月 1 号至上月最后一天） */
export function getLastMonthRange(): DateRange {
  const now = businessCalendarNow()
  const firstDay = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const lastDay = new Date(now.getFullYear(), now.getMonth(), 0)
  return {
    from: formatDate(firstDay),
    to: formatDate(lastDay),
  }
}

/** 默认查询预设全集 */
export const DEFAULT_QUERY_PRESETS: PresetOption[] = [
  { key: 'TODAY', label: '今天', getRange: getTodayRange },
  { key: 'THIS_WEEK', label: '本周', getRange: getThisWeekRange },
  { key: 'LAST_WEEK', label: '上周', getRange: getLastWeekRange },
  { key: 'THIS_MONTH', label: '本月', getRange: getThisMonthRange },
  { key: 'LAST_7_DAYS', label: '近7天', getRange: getLast7DaysRange },
  { key: 'LAST_30_DAYS', label: '近30天', getRange: getLast30DaysRange },
]

/** 药房业务查询预设（今日、近3天、近7天、近30天、本月） */
export const PHARMACY_QUERY_PRESETS: PresetOption[] = [
  { key: 'TODAY', label: '今日', getRange: getTodayRange },
  { key: 'LAST_3_DAYS', label: '近3天', getRange: getLast3DaysRange },
  { key: 'LAST_7_DAYS', label: '近7天', getRange: getLast7DaysRange },
  { key: 'LAST_30_DAYS', label: '近30天', getRange: getLast30DaysRange },
  { key: 'THIS_MONTH', label: '本月', getRange: getThisMonthRange },
]

/** 面向未来的业务（如排班/预约）快捷预设 */
export const FUTURE_QUERY_PRESETS: PresetOption[] = [
  { key: 'TODAY', label: '今天', getRange: getTodayRange },
  { key: 'THIS_WEEK', label: '本周', getRange: getThisWeekRange },
  { key: 'NEXT_WEEK', label: '下周', getRange: getNextWeekRange },
  { key: 'NEXT_7_DAYS', label: '未来7天', getRange: getNext7DaysRange },
  { key: 'THIS_MONTH', label: '本月', getRange: getThisMonthRange },
]

/** 排班生成只覆盖今天及未来；周、月的剩余区间不包含已过去日期。 */
export const SCHEDULING_DATE_PRESETS: PresetOption[] = [
  { key: 'TODAY', label: '今天', getRange: getTodayRange },
  { key: 'THIS_WEEK', label: '本周剩余', getRange: () => ({ from: getTodayStr(), to: getThisWeekRange().to }) },
  { key: 'NEXT_WEEK', label: '下周', getRange: getNextWeekRange },
  { key: 'NEXT_7_DAYS', label: '未来7天', getRange: getNext7DaysRange },
  { key: 'NEXT_14_DAYS', label: '未来14天', getRange: () => {
    const now = businessCalendarNow()
    return { from: formatDate(now), to: formatDate(offsetDays(now, 13)) }
  } },
  { key: 'NEXT_28_DAYS', label: '未来28天', getRange: () => {
    const now = businessCalendarNow()
    return { from: formatDate(now), to: formatDate(offsetDays(now, 27)) }
  } },
  { key: 'THIS_MONTH', label: '本月剩余', getRange: () => ({ from: getTodayStr(), to: getThisMonthRange().to }) },
  { key: 'NEXT_MONTH', label: '下月', getRange: () => {
    const now = businessCalendarNow()
    return {
      from: formatDate(new Date(now.getFullYear(), now.getMonth() + 1, 1)),
      to: formatDate(new Date(now.getFullYear(), now.getMonth() + 2, 0)),
    }
  } },
]

/** 匹配当前输入的日期范围是哪个预设（如有） */
export function findMatchingPreset(range: DateRange, presets: PresetOption[] = DEFAULT_QUERY_PRESETS): PresetKey | null {
  if (!range.from || !range.to) return null
  for (const preset of presets) {
    const candidate = preset.getRange()
    if (candidate.from === range.from && candidate.to === range.to) {
      return preset.key
    }
  }
  return null
}

/**
 * 业务日期键 YYYY-MM-DD。timeZone 不传时按业务时区（Asia/Shanghai）。
 */
export function formatDateKey(value: Date | number = new Date(), timeZone: string = BUSINESS_TIME_ZONE): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(value)
}
