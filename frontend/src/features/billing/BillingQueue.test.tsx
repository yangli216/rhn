import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { BillingWorkItem } from '../../shared/api/billingApi'
import {
  BillingQueue,
  formatBillingQueueSubtitle,
  formatRegistrationTime,
} from './BillingShared'

function mockItem(partial: Partial<BillingWorkItem>): BillingWorkItem {
  return {
    encounterId: 'enc-default',
    residentId: 'res-default',
    residentName: '默认患者',
    healthRecordNo: 'HRN-0001',
    gender: '1',
    birthDate: '1990-01-01',
    encounterNo: 'MZ0001',
    status: 'PENDING_CHARGE',
    sourceEventCount: 1,
    chargedEventCount: 0,
    latestSourceNo: 'SRC0001',
    latestOccurredAt: '2026-10-30T10:00:00Z',
    chargeAmount: 100,
    accountBalance: 0,
    ...partial,
  }
}

describe('formatRegistrationTime & formatBillingQueueSubtitle', () => {
  const ref2026 = new Date('2026-10-30T12:00:00+08:00')

  it('精简当年时间格式为 MM/DD HH:mm', () => {
    const formatted = formatRegistrationTime('2026-10-27T20:39:00+08:00', ref2026)
    expect(formatted).toBe('10/27 20:39')
  })

  it('跨年时间保留完整 YYYY/MM/DD HH:mm', () => {
    const formatted = formatRegistrationTime('2025-12-31T23:59:00+08:00', ref2026)
    expect(formatted).toBe('2025/12/31 23:59')
  })

  it('时间缺失或无效时返回空字符串', () => {
    expect(formatRegistrationTime(undefined, ref2026)).toBe('')
    expect(formatRegistrationTime('invalid-date', ref2026)).toBe('')
  })

  it('完整就诊信息正确拼接为两行次行文本', () => {
    const item = mockItem({
      encounterId: 'enc-1',
      residentName: '陈明远',
      genderText: '男',
      birthDate: '2020-05-01',
      departmentName: '全科门诊',
      registeredAt: '2026-10-27T20:39:00+08:00',
      status: 'PENDING_CHARGE',
      statusText: '待收费',
    })
    const subtitle = formatBillingQueueSubtitle(item, ref2026)
    expect(subtitle).toBe('男 · 6岁 · 全科门诊 · 10/27 20:39')
  })

  it('部分字段缺失时智能衔接分隔符，杜绝多余点号', () => {
    // 缺失科室
    const noDept = mockItem({
      encounterId: 'enc-2',
      residentName: '王小二',
      genderText: '女',
      birthDate: '2016-01-01',
      registeredAt: '2026-10-27T20:39:00+08:00',
    })
    expect(formatBillingQueueSubtitle(noDept, ref2026)).toBe('女 · 10岁 · 10/27 20:39')

    // 缺失人口学信息，仅科室和时间
    const onlyDeptAndTime = mockItem({
      encounterId: 'enc-3',
      residentName: '李四',
      genderText: undefined,
      birthDate: '',
      departmentName: '内科门诊',
      registeredAt: '2026-10-27T20:39:00+08:00',
    })
    expect(formatBillingQueueSubtitle(onlyDeptAndTime, ref2026)).toBe('内科门诊 · 10/27 20:39')

    // 仅科室
    const onlyDept = mockItem({
      encounterId: 'enc-4',
      residentName: '赵六',
      genderText: undefined,
      birthDate: '',
      departmentName: '外科门诊',
      registeredAt: undefined,
    })
    expect(formatBillingQueueSubtitle(onlyDept, ref2026)).toBe('外科门诊')

    // 全部缺失
    const emptyItem = mockItem({
      encounterId: 'enc-5',
      residentName: '无名',
      genderText: undefined,
      birthDate: '',
      departmentName: undefined,
      registeredAt: undefined,
    })
    expect(formatBillingQueueSubtitle(emptyItem, ref2026)).toBe('')
  })
})

describe('BillingQueue 两行卡片渲染与交互规格', () => {
  const sampleItems: BillingWorkItem[] = [
    mockItem({
      encounterId: 'enc-1',
      residentName: '陈明远',
      genderText: '男',
      birthDate: '2020-05-01',
      departmentName: '全科门诊',
      registeredAt: '2026-10-27T20:39:00+08:00',
      status: 'PENDING_CHARGE',
      statusText: '待结算',
    }),
    mockItem({
      encounterId: 'enc-2',
      residentName: '超长患者姓名测试超长字符截断显示',
      genderText: undefined,
      birthDate: '',
      departmentName: undefined,
      registeredAt: undefined,
      status: 'PENDING_PAYMENT',
      statusText: '待收款',
    }),
  ]

  it('卡片严格按 2 行排布，不再出现第 3 行', () => {
    const handleSelect = vi.fn()
    const { container } = render(
      <BillingQueue
        title="待收费患者 (2)"
        items={sampleItems}
        selectedId="enc-1"
        onSelect={handleSelect}
        emptyTitle="暂无患者"
        emptyCopy="无"
      />,
    )

    // 标题展示动态计数
    expect(screen.getByText('待收费患者 (2)')).toBeInTheDocument()

    const buttons = container.querySelectorAll<HTMLButtonElement>('.billing-queue-list > button')
    expect(buttons).toHaveLength(2)

    // 验证每个 button 内部只有 2 个直接子元素：第 1 行与第 2 行
    buttons.forEach((btn) => {
      expect(btn.children).toHaveLength(2)
      expect(btn.children[0]).toHaveClass('billing-queue-item__row')
      expect(btn.children[1]).toHaveClass('billing-queue-item__meta')
    })

    // 绝无第 3 行 registration 元素
    expect(container.querySelector('.billing-queue-item__registration')).toBeNull()

    // 第 1 行包含姓名和状态徽章
    const firstCard = buttons[0]
    expect(firstCard.querySelector('strong')?.textContent).toBe('陈明远')
    expect(firstCard.querySelector('.ui-badge')?.textContent).toBe('待结算')

    // 第 2 行字段智能拼接
    expect(firstCard.querySelector('.billing-queue-item__meta')?.textContent).toContain('全科门诊')

    // 第 2 个卡片信息缺失时显示兜底
    const secondCard = buttons[1]
    expect(secondCard.querySelector('strong')?.textContent).toBe('超长患者姓名测试超长字符截断显示')
    expect(secondCard.querySelector('.billing-queue-item__meta')?.textContent).toBe('暂无就诊信息')
  })

  it('支持双击与回车载入患者，且键盘切换高亮', async () => {
    const user = userEvent.setup()
    const handleSelect = vi.fn()
    const { container } = render(
      <BillingQueue
        title="待收费患者 (2)"
        items={sampleItems}
        selectedId=""
        onSelect={handleSelect}
        emptyTitle="暂无患者"
        emptyCopy="无"
        openOnDoubleClick
      />,
    )

    const buttons = container.querySelectorAll<HTMLButtonElement>('.billing-queue-list > button')
    // 单击只高亮，不触发 onSelect
    await user.click(buttons[0])
    expect(handleSelect).not.toHaveBeenCalled()
    expect(buttons[0]).toHaveClass('is-highlighted')

    // 双击触发 onSelect
    await user.dblClick(buttons[0])
    expect(handleSelect).toHaveBeenCalledWith('enc-1')

    // 键盘下箭头移动高亮到第 2 项，并按 Enter 载入
    await user.keyboard('{ArrowDown}')
    expect(buttons[1]).toHaveClass('is-highlighted')
    await user.keyboard('{Enter}')
    expect(handleSelect).toHaveBeenCalledWith('enc-2')
  })
})

