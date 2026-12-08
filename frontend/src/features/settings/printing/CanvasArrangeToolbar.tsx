import {
  IconArrowsHorizontal,
  IconArrowsMaximize,
  IconArrowsVertical,
  IconColumns2,
  IconColumns3,
  IconGridDots,
  IconLayoutAlignBottom,
  IconLayoutAlignCenter,
  IconLayoutAlignLeft,
  IconLayoutAlignMiddle,
  IconLayoutAlignRight,
  IconLayoutAlignTop,
  IconLayoutDistributeHorizontal,
  IconLayoutDistributeVertical,
  IconLayoutRows,
  IconMagnet,
} from '@tabler/icons-react'
import { Button, IconActionButton, IconActionGroup, Tooltip } from '../../../shared/ui'
import type { AlignDirection, DistributeDirection, SizeMatchMode } from './canvasAlign'

export function CanvasArrangeToolbar({
  selectedCount,
  disabled,
  showGrid,
  snapEnabled,
  onToggleGrid,
  onToggleSnap,
  onAlign,
  onDistribute,
  onMatchSize,
  onPackVertically,
  onArrangeGrid,
}: {
  selectedCount: number
  disabled: boolean
  showGrid: boolean
  snapEnabled: boolean
  onToggleGrid: () => void
  onToggleSnap: () => void
  onAlign: (direction: AlignDirection) => void
  onDistribute: (direction: DistributeDirection) => void
  onMatchSize: (mode: SizeMatchMode) => void
  onPackVertically: () => void
  onArrangeGrid: (columns: 2 | 3) => void
}) {
  const hasAny = selectedCount >= 1
  const hasMulti = selectedCount >= 2
  const hasThree = selectedCount >= 3
  const alignScope = selectedCount > 1 ? '按选中元素框' : '按纸张安全区'

  return (
    <div className="print-canvas-arrange-inline" role="toolbar" aria-label="画布对齐与排列">
      <span className="print-toolbar-divider" aria-hidden="true" />
      <IconActionGroup>
        <IconActionButton label="左对齐" title={`左对齐（${alignScope}）`} icon={<IconLayoutAlignLeft size={16} />}
          disabled={disabled || !hasAny} onClick={() => onAlign('left')} />
        <IconActionButton label="水平居中" title={`水平居中（${alignScope}）`} icon={<IconLayoutAlignCenter size={16} />}
          disabled={disabled || !hasAny} onClick={() => onAlign('centerX')} />
        <IconActionButton label="右对齐" title={`右对齐（${alignScope}）`} icon={<IconLayoutAlignRight size={16} />}
          disabled={disabled || !hasAny} onClick={() => onAlign('right')} />
        <IconActionButton label="顶对齐" title={`顶对齐（${alignScope}）`} icon={<IconLayoutAlignTop size={16} />}
          disabled={disabled || !hasAny} onClick={() => onAlign('top')} />
        <IconActionButton label="垂直居中" title={`垂直居中（${alignScope}）`} icon={<IconLayoutAlignMiddle size={16} />}
          disabled={disabled || !hasAny} onClick={() => onAlign('middleY')} />
        <IconActionButton label="底对齐" title={`底对齐（${alignScope}）`} icon={<IconLayoutAlignBottom size={16} />}
          disabled={disabled || !hasAny} onClick={() => onAlign('bottom')} />
      </IconActionGroup>

      <span className="print-toolbar-divider" aria-hidden="true" />
      <IconActionGroup>
        <IconActionButton label="水平等距" title="水平等距分布（需选中 3 项及以上）" icon={<IconLayoutDistributeHorizontal size={16} />}
          disabled={disabled || !hasThree} onClick={() => onDistribute('horizontal')} />
        <IconActionButton label="垂直等距" title="垂直等距分布（需选中 3 项及以上）" icon={<IconLayoutDistributeVertical size={16} />}
          disabled={disabled || !hasThree} onClick={() => onDistribute('vertical')} />
        <IconActionButton label="纵向紧排" title="纵向左对齐紧排（1.5mm 间距）" icon={<IconLayoutRows size={16} />}
          disabled={disabled || !hasMulti} onClick={onPackVertically} />
        <IconActionButton label="排2列" title="自动排布为等宽 2 列网格" icon={<IconColumns2 size={16} />}
          disabled={disabled || !hasMulti} onClick={() => onArrangeGrid(2)} />
        <IconActionButton label="排3列" title="自动排布为等宽 3 列网格" icon={<IconColumns3 size={16} />}
          disabled={disabled || !hasMulti} onClick={() => onArrangeGrid(3)} />
      </IconActionGroup>

      <span className="print-toolbar-divider" aria-hidden="true" />
      <IconActionGroup>
        <IconActionButton label="等宽" title="与首选元素等宽（需选中 2 项及以上）" icon={<IconArrowsHorizontal size={16} />}
          disabled={disabled || !hasMulti} onClick={() => onMatchSize('width')} />
        <IconActionButton label="等高" title="与首选元素等高（需选中 2 项及以上）" icon={<IconArrowsVertical size={16} />}
          disabled={disabled || !hasMulti} onClick={() => onMatchSize('height')} />
        <IconActionButton label="通栏宽" title="铺满左右安全边距宽度" icon={<IconArrowsMaximize size={16} />}
          disabled={disabled || !hasAny} onClick={() => onMatchSize('fullWidth')} />
      </IconActionGroup>

      <span className="print-toolbar-divider" aria-hidden="true" />
      <IconActionGroup>
        <Tooltip content="显示 / 隐藏 5mm 辅助网格">
          <Button size="sm" variant={showGrid ? 'soft' : 'text'} aria-label="网格" aria-pressed={showGrid}
            onClick={onToggleGrid}>
            <IconGridDots size={16} />
          </Button>
        </Tooltip>
        <Tooltip content="开启 / 关闭智能参考线对齐吸附">
          <Button size="sm" variant={snapEnabled ? 'soft' : 'text'} aria-label="磁吸" aria-pressed={snapEnabled}
            onClick={onToggleSnap}>
            <IconMagnet size={16} />
          </Button>
        </Tooltip>
      </IconActionGroup>
    </div>
  )
}

export function CanvasMultiSelectionPanel({
  count,
  disabled,
  onAlign,
  onDistribute,
  onMatchSize,
  onPackVertically,
  onArrangeGrid,
  onDeleteSelected,
}: {
  count: number
  disabled: boolean
  onAlign: (direction: AlignDirection) => void
  onDistribute: (direction: DistributeDirection) => void
  onMatchSize: (mode: SizeMatchMode) => void
  onPackVertically: () => void
  onArrangeGrid: (columns: 2 | 3) => void
  onDeleteSelected: () => void
}) {
  return (
    <fieldset className="print-element-properties">
      <legend>批量排布 · 已选 {count} 项</legend>
      <div className="print-multi-actions-grid">
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onAlign('left')}>左对齐</Button>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onAlign('centerX')}>水平居中</Button>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onAlign('right')}>右对齐</Button>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onAlign('top')}>顶对齐</Button>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onAlign('middleY')}>垂直居中</Button>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onAlign('bottom')}>底对齐</Button>
        <Button size="sm" variant="secondary" disabled={disabled || count < 3} onClick={() => onDistribute('horizontal')}>水平等距</Button>
        <Button size="sm" variant="secondary" disabled={disabled || count < 3} onClick={() => onDistribute('vertical')}>垂直等距</Button>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={onPackVertically}>纵向紧排</Button>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onMatchSize('width')}>统一宽度</Button>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onMatchSize('height')}>统一高度</Button>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onMatchSize('fullWidth')}>通栏宽</Button>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onArrangeGrid(2)}>排成 2 列</Button>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onArrangeGrid(3)}>排成 3 列</Button>
      </div>
      <Button size="sm" variant="danger" disabled={disabled} className="print-delete-element" onClick={onDeleteSelected}>
        批量删除所选 ({count})
      </Button>
    </fieldset>
  )
}
