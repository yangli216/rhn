import { forwardRef, useEffect, useState, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { DatePicker, parseFlexibleDate } from './DatePicker'
import { businessToday } from '../businessTime'

export interface DateTimePickerProps {
  /** 业务墙钟 YYYY-MM-DDTHH:mm，与原生 datetime-local 取值一致；空串表示未填。不做时区换算。 */
  value?: string
  onChange?: (value: string) => void
  min?: string // 同格式
  max?: string // 同格式
  placeholder?: string
  disabled?: boolean
  readOnly?: boolean
  clearable?: boolean
  className?: string
  id?: string
  'aria-label'?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean | 'false' | 'true'
  'aria-required'?: boolean | 'false' | 'true'
}

const DEFAULT_TIME = '00:00'

function splitValue(value: string): { date: string, time: string } {
  const [date = '', rest = ''] = value.split('T')
  return { date, time: /^\d{2}:\d{2}/.test(rest) ? rest.slice(0, 5) : '' }
}

/** 接受 0930 / 930 / 9:30 / 09:30，返回 HH:mm；非法返回 null。 */
export function parseFlexibleTime(text: string): string | null {
  const t = text.trim()
  let h: number, m: number
  const colon = /^(\d{1,2})[:：.](\d{1,2})$/.exec(t)
  if (colon) { h = Number(colon[1]); m = Number(colon[2]) }
  else if (/^\d{3,4}$/.test(t)) { h = Number(t.slice(0, -2)); m = Number(t.slice(-2)) }
  else return null
  if (h > 23 || m > 59) return null
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function clampToRange(candidate: string, min?: string, max?: string): string {
  if (min && candidate < min) return min.slice(0, 16)
  if (max && candidate > max) return max.slice(0, 16)
  return candidate
}

/**
 * 日期 + 时分一体控件：日期部分直接复用 DatePicker（日历浮层、键入、键盘），
 * 时分为可键入的 HH:mm 输入（上下键 ±1 分钟，PageUp/PageDown ±1 小时）。
 * 点选日期会保留已有时间；点选后若越过 min/max 则收敛到边界。键入越界不触发 onChange 并呈现 aria-invalid。
 */
export const DateTimePicker = forwardRef<HTMLInputElement, DateTimePickerProps>(function DateTimePicker({
  value = '', onChange, min, max, placeholder = 'YYYY-MM-DD', disabled = false, readOnly = false, clearable = true,
  className = '', id, 'aria-label': ariaLabel, 'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid, 'aria-required': ariaRequired,
}, ref) {
  const parts = splitValue(value)
  const [timeText, setTimeText] = useState(parts.time)
  const [timeInvalid, setTimeInvalid] = useState(false)
  useEffect(() => { setTimeText(splitValue(value).time); setTimeInvalid(false) }, [value])

  const inRange = (v: string) => (!min || v >= min) && (!max || v <= max)
  const invalid = timeInvalid || ariaInvalid === true || ariaInvalid === 'true'

  const emit = (date: string, time: string): boolean => {
    const next = `${date}T${time}`
    if (!inRange(next)) { setTimeInvalid(true); return false }
    setTimeInvalid(false)
    onChange?.(next)
    return true
  }

  const handleDate = (date: string) => {
    if (!date) { setTimeText(''); setTimeInvalid(false); onChange?.(''); return }
    const time = parts.time || parseFlexibleTime(timeText) || DEFAULT_TIME
    const next = clampToRange(`${date}T${time}`, min, max)
    setTimeInvalid(false)
    setTimeText(next.slice(11, 16))
    onChange?.(next)
  }

  const commitTime = (raw: string): void => {
    if (!raw.trim()) { setTimeText(parts.time); return }
    const time = parseFlexibleTime(raw)
    if (!time) { setTimeText(parts.time); setTimeInvalid(false); return }
    setTimeText(time)
    // 尚未选日期时以业务今天补全
    const date = (parts.date && parseFlexibleDate(parts.date)) || businessToday()
    if (!emit(date, time)) setTimeText(time)
  }

  const step = (delta: number) => {
    const current = parseFlexibleTime(timeText) ?? parts.time ?? ''
    const [h, m] = (current || DEFAULT_TIME).split(':').map(Number)
    const total = Math.min(1439, Math.max(0, h * 60 + m + delta))
    commitTime(`${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`)
  }

  const handleTimeKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); step(e.key === 'ArrowUp' ? 1 : -1) }
    else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); step(e.key === 'PageUp' ? 60 : -60) }
    else if (e.key === 'Enter') commitTime(e.currentTarget.value)
  }

  const handleTimeChange = (raw: string) => {
    setTimeText(raw)
    if (/^\d{2}:\d{2}$/.test(raw) && parseFlexibleTime(raw)) commitTime(raw)
  }

  const handleTimeBlur = (e: FocusEvent<HTMLInputElement>) => commitTime(e.currentTarget.value)

  return <div
    className={`ui-date-time-picker ${disabled ? 'is-disabled' : ''} ${readOnly ? 'is-readonly' : ''} ${invalid ? 'is-invalid' : ''} ${className}`}
    data-testid="date-time-picker-wrapper"
  >
    <DatePicker
      ref={ref}
      className="ui-date-time-picker__date"
      id={id}
      value={parts.date}
      onChange={handleDate}
      min={min?.slice(0, 10)}
      max={max?.slice(0, 10)}
      placeholder={placeholder}
      disabled={disabled}
      readOnly={readOnly}
      clearable={clearable}
      showShortcuts={false}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      aria-invalid={invalid || undefined}
      aria-required={ariaRequired}
    />
    <input
      type="text"
      inputMode="numeric"
      autoComplete="off"
      className="ui-date-time-picker__time"
      value={timeText}
      placeholder="HH:mm"
      maxLength={5}
      disabled={disabled}
      readOnly={readOnly}
      aria-label={ariaLabel ? `${ariaLabel}（时分）` : '时分'}
      aria-invalid={invalid || undefined}
      onChange={(e) => handleTimeChange(e.target.value)}
      onBlur={handleTimeBlur}
      onKeyDown={handleTimeKey}
    />
  </div>
})
