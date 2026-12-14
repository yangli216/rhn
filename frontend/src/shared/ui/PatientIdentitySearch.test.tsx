import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import type { Resident } from '../model'
import { PatientIdentitySearch, type PatientIdentityMethod } from './PatientIdentitySearch'

const resident: Resident = {
  id: 'resident-1', healthRecordNo: 'HR0001', fullName: '张三', maskedNationalId: '3301********1234',
  gender: '1', birthDate: '1990-01-01', deceased: false, createdAt: '2026-08-29T01:00:00Z',
  status: 'ACTIVE', version: 0, identifiers: [],
}

function renderSearch(props: Partial<ComponentProps<typeof PatientIdentitySearch>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const search = vi.fn().mockResolvedValue([resident])
  const onSelect = vi.fn()
  render(<QueryClientProvider client={client}><PatientIdentitySearch queryKey="test" search={search}
    onSelect={onSelect} {...props} /></QueryClientProvider>)
  return { search, onSelect }
}

describe('PatientIdentitySearch', () => {
  it('does not display identity channels that have no connected adapter', () => {
    renderSearch()

    expect(screen.queryByRole('button', { name: /读卡/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /人脸/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /电子凭证/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '查询' })).toBeInTheDocument()
  })

  it('keeps name results as candidates until the user confirms one', async () => {
    const { onSelect } = renderSearch()
    await userEvent.type(screen.getByLabelText('患者姓名、证件或卡号'), '张三')
    await userEvent.click(screen.getByRole('button', { name: '查询' }))

    expect(await screen.findByText('1 条候选记录')).toBeInTheDocument()
    expect(onSelect).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: /张三/ }))
    expect(onSelect).toHaveBeenCalledWith(resident)
  })

  it('automatically fills a single resident found by a unique identity number', async () => {
    const { search, onSelect } = renderSearch()
    await userEvent.type(screen.getByLabelText('患者姓名、证件或卡号'), '330102199001011234')
    await userEvent.click(screen.getByRole('button', { name: '查询' }))

    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(resident))
    expect(search).toHaveBeenCalledWith('330102199001011234')
    expect(screen.queryByText('1 条候选记录')).not.toBeInTheDocument()
  })

  it('lets an available external identity adapter return a resident directly', async () => {
    const identify = vi.fn().mockResolvedValue(resident)
    const methods: PatientIdentityMethod[] = [{ id: 'CARD', label: '读卡', icon: 'card', identify }]
    const { onSelect } = renderSearch({ methods })

    await userEvent.click(screen.getByRole('button', { name: /读卡/ }))
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(resident))
    expect(identify).toHaveBeenCalledOnce()
  })

  it('selects the active candidate with Enter key after typing and searching without mouse', async () => {
    const { onSelect } = renderSearch()
    const input = screen.getByLabelText('患者姓名、证件或卡号')
    await userEvent.type(input, '张三{enter}')

    expect(await screen.findByText('1 条候选记录')).toBeInTheDocument()
    expect(onSelect).not.toHaveBeenCalled()

    // Press Enter again to confirm candidate
    await userEvent.type(input, '{enter}')
    expect(onSelect).toHaveBeenCalledWith(resident)
  })

  it('navigates candidates using ArrowDown and ArrowUp and selects with Enter', async () => {
    const resident2: Resident = { ...resident, id: 'resident-2', fullName: '张三丰' }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const search = vi.fn().mockResolvedValue([resident, resident2])
    const onSelect = vi.fn()
    render(<QueryClientProvider client={client}><PatientIdentitySearch queryKey="multi-test" search={search}
      onSelect={onSelect} /></QueryClientProvider>)

    const input = screen.getByLabelText('患者姓名、证件或卡号')
    await userEvent.type(input, '张三{enter}')

    expect(await screen.findByText('2 条候选记录')).toBeInTheDocument()
    // First candidate is active by default (张三)
    const btn1 = screen.getByRole('button', { name: /张三(?!丰)/ })
    const btn2 = screen.getByRole('button', { name: /张三丰/ })
    expect(btn1).toHaveClass('is-keyboard-focused')

    // Arrow down moves focus to second candidate (张三丰)
    await userEvent.type(input, '{arrowdown}')
    expect(btn2).toHaveClass('is-keyboard-focused')

    // Enter confirms second candidate
    await userEvent.type(input, '{enter}')
    expect(onSelect).toHaveBeenCalledWith(resident2)
  })
})

it('discards stale empty actions and ignores late identity responses after editing', async () => {
  let resolveLate!: (value: Resident[]) => void
  const search = vi.fn().mockResolvedValueOnce([]).mockReturnValueOnce(new Promise<Resident[]>(resolve => { resolveLate = resolve }))
  const { onSelect } = renderSearch({ search, emptyAction: query => `新建${query}` })
  const input = screen.getByLabelText('患者姓名、证件或卡号')
  await userEvent.type(input, '模拟{Enter}')
  expect(await screen.findByText('新建模拟')).toBeVisible()
  await userEvent.type(input, '甲')
  expect(screen.queryByText('新建模拟')).toBeNull()
  await userEvent.clear(input)
  await userEvent.type(input, 'HR12345678{Enter}9')
  resolveLate([resident])
  await screen.findByText(/请按回车重新查询/)
  expect(onSelect).not.toHaveBeenCalled()
  expect(screen.queryByText('张三')).toBeNull()
})
