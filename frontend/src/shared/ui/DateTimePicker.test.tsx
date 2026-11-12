import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DateTimePicker, parseFlexibleTime } from './DateTimePicker'
import { FormField } from './index'

function Controlled(props: { initial?: string, min?: string, max?: string, onChange?: (v: string) => void, clearable?: boolean }) {
  const [value, setValue] = useState(props.initial ?? '')
  return <DateTimePicker aria-label="入院时间" value={value} min={props.min} max={props.max} clearable={props.clearable}
    onChange={(v) => { setValue(v); props.onChange?.(v) }} />
}

describe('parseFlexibleTime', () => {
  it('normalizes common time inputs', () => {
    expect(parseFlexibleTime('0930')).toBe('09:30')
    expect(parseFlexibleTime('9:5')).toBe('09:05')
    expect(parseFlexibleTime('23:59')).toBe('23:59')
    expect(parseFlexibleTime('24:00')).toBeNull()
    expect(parseFlexibleTime('12:60')).toBeNull()
    expect(parseFlexibleTime('x')).toBeNull()
  })
})

describe('DateTimePicker', () => {
  it('shows the controlled value split into date and time', () => {
    render(<DateTimePicker aria-label="入院时间" value="2026-04-08T09:30" />)
    expect(screen.getByLabelText('入院时间')).toHaveValue('2026-04-08')
    expect(screen.getByLabelText('入院时间（时分）')).toHaveValue('09:30')
  })

  it('emits a combined value when the time is typed', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Controlled initial="2026-04-08T09:30" onChange={onChange} />)
    const time = screen.getByLabelText('入院时间（时分）')
    await user.clear(time)
    await user.type(time, '1415')
    await user.tab()
    expect(onChange).toHaveBeenLastCalledWith('2026-04-08T14:15')
    expect(time).toHaveValue('14:15')
  })

  it('steps the time with arrow keys', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Controlled initial="2026-04-08T09:30" onChange={onChange} />)
    await user.click(screen.getByLabelText('入院时间（时分）'))
    await user.keyboard('{ArrowUp}')
    expect(onChange).toHaveBeenLastCalledWith('2026-04-08T09:31')
    await user.keyboard('{PageDown}')
    expect(onChange).toHaveBeenLastCalledWith('2026-04-08T08:31')
  })

  it('keeps the time when a calendar day is chosen', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Controlled initial="2026-04-08T09:30" onChange={onChange} />)
    await user.click(screen.getByLabelText('入院时间'))
    await user.click(screen.getByRole('button', { name: '2026-04-15' }))
    expect(onChange).toHaveBeenLastCalledWith('2026-04-15T09:30')
  })

  it('accepts a typed date and defaults the time to 00:00', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Controlled onChange={onChange} />)
    await user.type(screen.getByLabelText('入院时间'), '20260408')
    expect(onChange).toHaveBeenLastCalledWith('2026-04-08T00:00')
  })

  it('rejects out-of-range typed times with aria-invalid and no onChange', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Controlled initial="2026-04-08T09:30" max="2026-04-08T10:00" onChange={onChange} />)
    const time = screen.getByLabelText('入院时间（时分）')
    await user.clear(time)
    await user.type(time, '10:30')
    expect(onChange).not.toHaveBeenCalled()
    expect(time).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('入院时间')).toHaveAttribute('aria-invalid', 'true')
  })

  it('clamps a chosen day to min/max and disables days outside the date range', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Controlled initial="2026-04-08T09:30" min="2026-04-08T08:00" max="2026-04-10T09:00" onChange={onChange} />)
    await user.click(screen.getByLabelText('入院时间'))
    expect(screen.getByRole('button', { name: '2026-04-11' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '2026-04-10' }))
    expect(onChange).toHaveBeenLastCalledWith('2026-04-10T09:00')
  })

  it('clears both date and time', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Controlled initial="2026-04-08T09:30" onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: '清空日期' }))
    expect(onChange).toHaveBeenLastCalledWith('')
    expect(screen.getByLabelText('入院时间（时分）')).toHaveValue('')
  })

  it('is inert when disabled', () => {
    render(<DateTimePicker aria-label="入院时间" value="2026-04-08T09:30" disabled />)
    expect(screen.getByLabelText('入院时间')).toBeDisabled()
    expect(screen.getByLabelText('入院时间（时分）')).toBeDisabled()
  })

  it('is associated with a FormField label and gets required/invalid state', () => {
    render(<FormField label="入院时间" required error="必填"><DateTimePicker value="" /></FormField>)
    const input = screen.getByLabelText(/入院时间/, { selector: 'input.ui-date-picker__input' })
    expect(input).toHaveAttribute('aria-required', 'true')
    expect(input).toHaveAttribute('aria-invalid', 'true')
  })
})
