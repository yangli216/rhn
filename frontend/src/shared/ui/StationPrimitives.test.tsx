import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { FilterToolbar, Input, StatusFooterBar, ToolbarSlot, UnitNumberInput } from './index'
import { StationWorkspacePage } from './templates/PageTemplates'

describe('StationPrimitives & Input sm variants', () => {
  it('renders Input with md and sm classes cleanly', () => {
    const { rerender } = render(<Input aria-label="执行说明" placeholder="请输入" />)
    expect(screen.getByLabelText('执行说明')).toHaveClass('ui-input')
    expect(screen.getByLabelText('执行说明')).not.toHaveClass('ui-input--sm')

    rerender(<Input size="sm" aria-label="执行说明" placeholder="请输入" />)
    expect(screen.getByLabelText('执行说明')).toHaveClass('ui-input', 'ui-input--sm')
  })

  it('renders UnitNumberInput with sm modifier when size="sm"', () => {
    render(<UnitNumberInput size="sm" aria-label="剂量" value="0.5" unit="g" units={['g', 'mg']} />)
    expect(screen.getByTestId('unit-number-input')).toHaveClass('ui-unit-number-input', 'ui-unit-number-input--sm')
  })

  it('renders FilterToolbar, ToolbarSlot, StatusFooterBar and StationWorkspacePage', () => {
    render(
      <StationWorkspacePage
        title="工作站壳层"
        tabs={<div>主切换</div>}
        actions={<button type="button">操作</button>}
        toolbar={(
          <FilterToolbar
            label="筛选工具"
            left={<ToolbarSlot width="sm"><span>左侧筛选</span></ToolbarSlot>}
            right={<ToolbarSlot width="md"><span>右侧搜索</span></ToolbarSlot>}
          />
        )}
        footer={(
          <StatusFooterBar
            label="底部统计"
            items={[
              { label: '在床', value: 12 },
              { label: '欠费', value: 2, tone: 'danger', separatorBefore: true },
            ]}
          />
        )}
      >
        <div>画布正文</div>
      </StationWorkspacePage>,
    )

    expect(screen.getByRole('region', { name: '工作站壳层' })).toBeInTheDocument()
    expect(screen.getByRole('toolbar', { name: '筛选工具' })).toBeInTheDocument()
    const footer = screen.getByRole('region', { name: '底部统计' })
    expect(footer).toHaveTextContent('在床 12')
    expect(footer).toHaveTextContent('欠费 2')
    expect(footer.querySelector('.is-danger')).toBeInTheDocument()
  })
})
