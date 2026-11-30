import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { TreePanel, type TreePanelNode } from './TreePanel'

const sampleNodes: TreePanelNode[] = [
  { id: 'ward-1', label: '综合病区', secondaryText: '4床' },
  { id: 'room-1', parentId: 'ward-1', label: '101病房', secondaryText: '4床' },
]

describe('TreePanel', () => {
  it('indents top-level children one level deeper than the root and supports root collapse', async () => {
    const onSelect = vi.fn()
    render(
      <TreePanel
        title="病区目录"
        rootLabel="全部病区"
        rootMeta="1 病区"
        nodes={sampleNodes}
        selectedId="ward-1"
        onSelect={onSelect}
      />,
    )

    const rootItem = screen.getByRole('treeitem', { name: /全部病区/ })
    const wardItem = screen.getByRole('treeitem', { name: /综合病区/ })
    const roomItem = screen.getByRole('treeitem', { name: /101病房/ })

    expect(rootItem).toHaveAttribute('aria-level', '1')
    expect(rootItem).toHaveAttribute('aria-expanded', 'true')
    expect(wardItem).toHaveAttribute('aria-level', '2')
    expect(wardItem.style.getPropertyValue('--tree-depth')).toBe('1')
    expect(roomItem).toHaveAttribute('aria-level', '3')
    expect(roomItem.style.getPropertyValue('--tree-depth')).toBe('2')
    expect(screen.getByText('1 病区')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '收起全部病区' }))
    expect(rootItem).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('treeitem', { name: /综合病区/ })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '展开全部病区' }))
    expect(screen.getByRole('treeitem', { name: /综合病区/ })).toBeInTheDocument()
  })

  it('omits root toggle chevron when the tree has no nodes', () => {
    render(<TreePanel title="病区目录" rootLabel="全部病区" nodes={[]} />)
    expect(screen.getByRole('treeitem', { name: /全部病区/ })).not.toHaveAttribute('aria-expanded')
    expect(screen.queryByRole('button', { name: /全部病区/ })).not.toBeInTheDocument()
  })
})
