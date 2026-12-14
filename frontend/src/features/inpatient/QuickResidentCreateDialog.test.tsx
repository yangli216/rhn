import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import type { RhnApi } from '../../shared/rhnApi'
import { QuickResidentCreateDialog } from './QuickResidentCreateDialog'

const id = '990000199001010017'
const resident = { id: 'r1', fullName: '模拟甲', birthDate: '1990-01-01', status: 'ACTIVE', healthRecordNo: 'HR001', gender: '1' }
function setup() {
  const page = vi.fn().mockResolvedValue({ content: [], last: true })
  const search = vi.fn().mockResolvedValue([])
  const create = vi.fn().mockResolvedValue({ ...resident, id: 'r2' })
  const api = { residents: { search, page, create }, dictionaries: { resolve: vi.fn().mockResolvedValue([]), applicable: vi.fn().mockResolvedValue([]) } } as unknown as RhnApi
  const onSuccess = vi.fn()
  const onClose = vi.fn()
  render(<QueryClientProvider client={new QueryClient()}>
    <QuickResidentCreateDialog api={api} initialQuery="模拟甲" onSuccess={onSuccess} onClose={onClose} />
  </QueryClientProvider>)
  return { search, page, create, onSuccess, onClose, card: screen.getByLabelText('身份证号'),
    birth: screen.getByLabelText('出生日期'), save: () => userEvent.click(screen.getByText('确认建档并选中')) }
}

it('clears parsed values, preserves manual dates and blocks conflicting identity data', async () => {
  const { card, birth, save, create } = setup()
  await userEvent.type(card, id)
  expect(birth).toHaveValue('1990-01-01')
  await userEvent.clear(card)
  expect(birth).toHaveValue('')
  expect(screen.getByText('未知的性别')).toBeVisible()
  await userEvent.type(birth, '1991-01-01{Tab}')
  await userEvent.type(card, id)
  await save()
  expect(screen.getByText(/出生日期与证件不符/)).toBeVisible()
  expect(create).not.toHaveBeenCalled()
  await userEvent.clear(card)
  expect(birth).toHaveValue('1991-01-01')
})

it('checks later pages and only creates after explicit confirmation of a different person', async () => {
  const { page, create, birth, save, onSuccess } = setup()
  page.mockResolvedValueOnce({ content: [{ ...resident, birthDate: '1989-01-01' }], last: false })
    .mockResolvedValueOnce({ content: [resident], last: true })
  await userEvent.type(birth, '1990-01-01{Tab}')
  await save()
  const confirm = await screen.findByText('确认非本人，继续建档')
  expect(create).not.toHaveBeenCalled()
  await userEvent.click(confirm)
  await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'r2' })))
  expect(create).toHaveBeenCalledTimes(1)
})

it('recovers from concurrent duplicate by code and selects an existing record without retrying creation', async () => {
  const { search, create, card, save, onSuccess } = setup()
  search.mockResolvedValueOnce([]).mockResolvedValueOnce([resident])
  create.mockRejectedValueOnce({ code: 'RESIDENT_DUPLICATE' })
  await userEvent.type(card, id)
  await save()
  await userEvent.click(await screen.findByText('确认并选用'))
  expect(onSuccess).toHaveBeenCalledWith(resident)
  expect(create).toHaveBeenCalledTimes(1)
})

it('blocks unavailable matches and protects unsaved edits on escape', async () => {
  const { card, search, save, create, onClose } = setup()
  search.mockResolvedValue([{ ...resident, deceased: true }])
  await userEvent.type(card, id)
  await save()
  expect(await screen.findByRole('button', { name: '档案不可用' })).toBeDisabled()
  expect(screen.queryByText('确认非本人，继续建档')).toBeNull()
  expect(create).not.toHaveBeenCalled()
  await userEvent.click(screen.getByText('返回修改'))
  await userEvent.keyboard('{Escape}')
  await userEvent.click(await screen.findByText('继续填写'))
  expect(card).toHaveValue(id)
  await userEvent.click(screen.getByText('取消'))
  await userEvent.click(screen.getByText('放弃修改'))
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('marks missing coverage fields and prevents submission', async () => {
  const { card, save, create } = setup()
  await userEvent.type(card, id)
  await userEvent.click(screen.getByText('补充医保 / 保障信息'))
  await save()
  expect(screen.getByText('请选择保障类型')).toBeVisible()
  expect(screen.getByText('请填写支付方名称')).toBeVisible()
  expect(create).not.toHaveBeenCalled()
})
