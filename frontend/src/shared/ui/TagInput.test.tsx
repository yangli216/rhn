import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { FormField } from './index'
import { TagInput } from './TagInput'

function Harness({ initial = [], onChange, ...props }: {
  initial?: string[]
  onChange?: (next: string[]) => void
  maxItems?: number
  maxLength?: number
  disabled?: boolean
}) {
  const [value, setValue] = useState(initial)
  return <FormField label="待办事项" size="sm">
    <TagInput value={value} placeholder="回车添加" {...props}
      onChange={(next) => { setValue(next); onChange?.(next) }} />
  </FormField>
}

describe('TagInput', () => {
  it('adds an item on Enter without submitting the surrounding form, and on blur', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault())
    const onChange = vi.fn()
    render(<form onSubmit={onSubmit}><Harness onChange={onChange} /><button type="submit">保存</button></form>)

    const input = screen.getByLabelText('待办事项')
    expect(input).toHaveAttribute('placeholder', '回车添加')
    await user.type(input, '  复测体温 {Enter}')
    expect(onChange).toHaveBeenLastCalledWith(['复测体温'])
    expect(onSubmit).not.toHaveBeenCalled()
    expect(input).toHaveValue('')
    expect(input).not.toHaveAttribute('placeholder')

    await user.type(input, '术前准备')
    await user.tab()
    expect(onChange).toHaveBeenLastCalledWith(['复测体温', '术前准备'])
  })

  it('trims, skips blanks and duplicates, and keeps typed punctuation inside one item', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness initial={['复测体温']} onChange={onChange} />)

    const input = screen.getByLabelText('待办事项')
    await user.type(input, '复测体温{Enter}')
    await user.type(input, '   {Enter}')
    expect(onChange).not.toHaveBeenCalled()
    await user.type(input, '22:00复测，必要时报告医生{Enter}')
    expect(onChange).toHaveBeenLastCalledWith(['复测体温', '22:00复测，必要时报告医生'])
  })

  it('splits pasted text on commas, enumeration commas, semicolons and line breaks', () => {
    const onChange = vi.fn()
    render(<Harness initial={['抢救车清点']} onChange={onChange} />)

    fireEvent.paste(screen.getByLabelText('待办事项'), {
      clipboardData: { getData: () => '夜班巡查, 抢救车清点、 冰箱温度；补充急救药;\n交接毒麻药\r\n' },
    })
    expect(onChange).toHaveBeenLastCalledWith(['抢救车清点', '夜班巡查', '冰箱温度', '补充急救药', '交接毒麻药'])
  })

  it('removes the last item with Backspace and any item with its remove button', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness initial={['甲', '乙', '丙']} onChange={onChange} />)

    await user.click(screen.getByRole('button', { name: '移除 甲' }))
    expect(onChange).toHaveBeenLastCalledWith(['乙', '丙'])
    await user.type(screen.getByLabelText('待办事项'), '{Backspace}')
    expect(onChange).toHaveBeenLastCalledWith(['乙'])
  })

  it('enforces maxItems and maxLength', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness initial={['甲']} maxItems={2} maxLength={4} onChange={onChange} />)

    const input = screen.getByLabelText('待办事项')
    expect(input).toHaveAttribute('maxlength', '4')
    fireEvent.paste(input, { clipboardData: { getData: () => '一二三四五六,丙' } })
    expect(onChange).toHaveBeenLastCalledWith(['甲', '一二三四'])
    expect(input).toHaveAttribute('readonly')
    onChange.mockClear()
    fireEvent.paste(input, { clipboardData: { getData: () => '丁,戊' } })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('disables input and hides remove buttons when disabled', () => {
    render(<Harness initial={['甲']} disabled />)
    expect(screen.getByLabelText('待办事项')).toBeDisabled()
    expect(screen.queryByRole('button', { name: '移除 甲' })).not.toBeInTheDocument()
    expect(screen.getByText('甲')).toBeInTheDocument()
  })
})
