import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  addDaysToDateKey, businessDayStartIso, businessHour, businessNowWallTime, businessToday, businessWallTimeToIso,
  dateKeyWeekday, isoToBusinessWallTime, BUSINESS_TIME_ZONE,
} from './businessTime'

// vitest.config.ts 把进程 TZ 固定为 Asia/Shanghai，这里在运行期显式切换 TZ 以证明结果与浏览器时区无关。
afterAll(() => { vi.unstubAllEnvs() })

describe.each(['America/Los_Angeles', 'UTC', 'Asia/Shanghai', 'Pacific/Auckland'])('businessTime（进程 TZ=%s）', (tz) => {
  beforeAll(() => { vi.stubEnv('TZ', tz) })

  it('墙钟 -> instant 固定 +08:00', () => {
    expect(BUSINESS_TIME_ZONE).toBe('Asia/Shanghai')
    expect(businessWallTimeToIso('2026-03-05T08:30')).toBe('2026-03-05T00:30:00.000Z')
    expect(businessWallTimeToIso('2026-03-05T08:30:15')).toBe('2026-03-05T00:30:15.000Z')
    expect(businessWallTimeToIso('2026-03-05')).toBe('2026-03-04T16:00:00.000Z')
  })
  it('instant -> 墙钟', () => {
    expect(isoToBusinessWallTime('2026-03-04T16:00:00Z')).toBe('2026-03-05T00:00')
    expect(isoToBusinessWallTime(new Date('2026-12-31T16:30:45Z'), 'second')).toBe('2027-01-01T00:30:45')
  })
  it('互逆', () => {
    expect(isoToBusinessWallTime(businessWallTimeToIso('2026-07-01T23:59'))).toBe('2026-07-01T23:59')
  })
  it('非法输入返回空串', () => {
    for (const v of ['', 'abc', '2026-02-30T10:00', '2026-13-01', '2026-01-01T25:00', '2026-01-01T10:00:00Z']) {
      expect(businessWallTimeToIso(v)).toBe('')
    }
    expect(isoToBusinessWallTime('nope')).toBe('')
  })
  it('businessToday / now 跨日边界', () => {
    const t = Date.parse('2026-03-04T16:30:00Z') // 业务时区已是 03-05 00:30
    expect(businessToday(t)).toBe('2026-03-05')
    expect(businessNowWallTime('minute', t)).toBe('2026-03-05T00:30')
    expect(businessHour(t)).toBe(0)
  })
  it('日期键运算', () => {
    expect(addDaysToDateKey('2026-02-28', 1)).toBe('2026-03-01')
    expect(addDaysToDateKey('2026-01-01', -1)).toBe('2025-12-31')
    expect(dateKeyWeekday('2026-03-05')).toBe(4)
    expect(businessDayStartIso('2026-03-05')).toBe('2026-03-04T16:00:00.000Z')
  })
})
