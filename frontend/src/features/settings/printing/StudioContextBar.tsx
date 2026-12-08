import {
  IconAlignCenter,
  IconAlignLeft,
  IconAlignRight,
  IconBold,
  IconBorderAll,
} from '@tabler/icons-react'
import { Button, IconActionButton, IconActionGroup, Tooltip } from '../../../shared/ui'
import type { AlignDirection, DistributeDirection, SizeMatchMode } from './canvasAlign'
import { CanvasArrangeToolbar } from './CanvasArrangeToolbar'
import type { LayoutRecord } from './layoutModel'

export function StudioContextBar({
  layoutMode,
  editable,
  selectedIndices,
  selectedCanvasElement,
  selectedFlowBlock,
  showGrid,
  snapEnabled,
  onToggleGrid,
  onToggleSnap,
  onAlign,
  onDistribute,
  onMatchSize,
  onPackVertically,
  onArrangeGrid,
  onPatchCanvasElement,
  onPatchFlowBlock,
}: {
  layoutMode: 'FLOW' | 'CANVAS'
  editable: boolean
  selectedIndices: number[]
  selectedCanvasElement: LayoutRecord | null | undefined
  selectedFlowBlock: LayoutRecord | null | undefined
  showGrid: boolean
  snapEnabled: boolean
  onToggleGrid: () => void
  onToggleSnap: () => void
  onAlign: (direction: AlignDirection) => void
  onDistribute: (direction: DistributeDirection) => void
  onMatchSize: (mode: SizeMatchMode) => void
  onPackVertically: () => void
  onArrangeGrid: (columns: 2 | 3) => void
  onPatchCanvasElement: (patch: LayoutRecord) => void
  onPatchFlowBlock: (patch: LayoutRecord) => void
}) {
  if (layoutMode === 'CANVAS') {
    const isSingleText = selectedCanvasElement?.type === 'text'
    const fontSize = Number(selectedCanvasElement?.fontSize ?? 9)
    const align = String(selectedCanvasElement?.align ?? 'LEFT')

    return (
      <div className="print-studio-contextbar">
        {isSingleText && (
          <>
            <IconActionGroup>
              <Button size="sm" variant="text" disabled={!editable || fontSize <= 6} aria-label="减小字号"
                onClick={() => onPatchCanvasElement({ fontSize: Math.max(6, fontSize - 1) })}>A-</Button>
              <span className="print-contextbar-chip">{fontSize}pt</span>
              <Button size="sm" variant="text" disabled={!editable || fontSize >= 48} aria-label="增大字号"
                onClick={() => onPatchCanvasElement({ fontSize: Math.min(48, fontSize + 1) })}>A+</Button>
            </IconActionGroup>
            <span className="print-toolbar-divider" aria-hidden="true" />
            <IconActionGroup>
              <Tooltip content="粗体">
                <Button size="sm" variant={selectedCanvasElement?.bold ? 'soft' : 'text'} disabled={!editable} aria-label="快捷粗体"
                  onClick={() => onPatchCanvasElement({ bold: !selectedCanvasElement?.bold })}>
                  <IconBold size={15} />
                </Button>
              </Tooltip>
              <Tooltip content="边框">
                <Button size="sm" variant={selectedCanvasElement?.border ? 'soft' : 'text'} disabled={!editable} aria-label="快捷边框"
                  onClick={() => onPatchCanvasElement({ border: !selectedCanvasElement?.border })}>
                  <IconBorderAll size={15} />
                </Button>
              </Tooltip>
              <IconActionButton label="文字左对齐" icon={<IconAlignLeft size={15} />} disabled={!editable}
                onClick={() => onPatchCanvasElement({ align: 'LEFT' })} />
              <IconActionButton label="文字居中" icon={<IconAlignCenter size={15} />} disabled={!editable}
                onClick={() => onPatchCanvasElement({ align: 'CENTER' })} />
              <IconActionButton label="文字右对齐" icon={<IconAlignRight size={15} />} disabled={!editable}
                onClick={() => onPatchCanvasElement({ align: 'RIGHT' })} />
            </IconActionGroup>
            {align && <span className="visually-hidden">{align}</span>}
          </>
        )}

        <CanvasArrangeToolbar
          selectedCount={selectedIndices.length}
          disabled={!editable}
          showGrid={showGrid}
          snapEnabled={snapEnabled}
          onToggleGrid={onToggleGrid}
          onToggleSnap={onToggleSnap}
          onAlign={onAlign}
          onDistribute={onDistribute}
          onMatchSize={onMatchSize}
          onPackVertically={onPackVertically}
          onArrangeGrid={onArrangeGrid}
        />

        <span className="print-toolbar-meta">
          {selectedIndices.length > 0 ? `已选 ${selectedIndices.length} 项` : '从左侧拖入字段/组件，双击文字可直改'}
        </span>
      </div>
    )
  }

  const blockType = String(selectedFlowBlock?.type ?? '')
  return (
    <div className="print-studio-contextbar">
      {blockType === 'fieldGrid' ? (
        <div className="print-flow-context-controls">
          <span>信息栅格列数：</span>
          {([1, 2, 3, 4] as const).map((cols) => (
            <Button
              key={cols}
              size="sm"
              variant={Number(selectedFlowBlock?.columns ?? 2) === cols ? 'soft' : 'text'}
              disabled={!editable}
              onClick={() => onPatchFlowBlock({ columns: cols })}
            >
              {cols}列
            </Button>
          ))}
          <span className="print-toolbar-divider" aria-hidden="true" />
          <span>框线：</span>
          {([
            ['GRID', '全框线'],
            ['UNDERLINE', '下划线'],
            ['NONE', '无框线'],
          ] as const).map(([code, label]) => (
            <Button
              key={code}
              size="sm"
              variant={String(selectedFlowBlock?.borderStyle ?? 'GRID').toUpperCase() === code ? 'soft' : 'text'}
              disabled={!editable}
              onClick={() => onPatchFlowBlock({ borderStyle: code })}
            >
              {label}
            </Button>
          ))}
        </div>
      ) : blockType === 'table' ? (
        <div className="print-flow-context-controls">
          <span>表格风格：</span>
          {([
            ['GRID', '全框线'],
            ['HORIZONTAL', '三线表'],
            ['NONE', '无框线'],
          ] as const).map(([code, label]) => (
            <Button
              key={code}
              size="sm"
              variant={String(selectedFlowBlock?.borderStyle ?? 'GRID').toUpperCase() === code ? 'soft' : 'text'}
              disabled={!editable}
              onClick={() => onPatchFlowBlock({ borderStyle: code })}
            >
              {label}
            </Button>
          ))}
          <span className="print-toolbar-divider" aria-hidden="true" />
          <Button
            size="sm"
            variant={selectedFlowBlock?.repeatHeader !== false ? 'soft' : 'text'}
            disabled={!editable}
            onClick={() => onPatchFlowBlock({ repeatHeader: selectedFlowBlock?.repeatHeader === false })}
          >
            跨页表头
          </Button>
          <Button
            size="sm"
            variant={selectedFlowBlock?.showRowIndex ? 'soft' : 'text'}
            disabled={!editable}
            onClick={() => onPatchFlowBlock({ showRowIndex: !selectedFlowBlock?.showRowIndex })}
          >
            序号列
          </Button>
        </div>
      ) : (
        <span className="print-toolbar-hint">
          支持从左侧拖拽字段/组件到纸张区块间插入 · 选中信息栅格后点击数据项可直接落入该栅格
        </span>
      )}
    </div>
  )
}
