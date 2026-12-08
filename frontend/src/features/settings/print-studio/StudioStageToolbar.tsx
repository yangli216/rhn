import {
  IconAlignCenter,
  IconAlignLeft,
  IconAlignRight,
  IconArrowsHorizontal,
  IconArrowsVertical,
  IconBold,
  IconColumns2,
  IconColumns3,
  IconLayoutAlignBottom,
  IconLayoutAlignCenter,
  IconLayoutAlignLeft,
  IconLayoutAlignMiddle,
  IconLayoutAlignRight,
  IconLayoutAlignTop,
  IconLayoutDistributeHorizontal,
  IconLayoutDistributeVertical,
  IconPlus,
  IconLayoutRows,
} from '@tabler/icons-react'
import type { PrintLayoutMode } from '../../../shared/api'
import { Button, IconActionButton, IconActionGroup, SegmentedControl, Switch } from '../../../shared/ui'
import {
  normalizeGridBorderStyle,
  type AlignDirection,
  type DistributeAxis,
  type JsonRecord,
  type PaperMetrics,
  type PrintPreviewContentMode,
  type SizeMatchMode,
  type StudioSelection,
} from './studioModel'

interface StudioStageToolbarProps {
  layoutMode: PrintLayoutMode
  editable: boolean
  paper: PaperMetrics
  selection: StudioSelection
  selectedBlock?: JsonRecord
  selectedNodes: JsonRecord[]
  contentMode: PrintPreviewContentMode
  showGrid: boolean
  snapEnabled: boolean
  onContentModeChange: (mode: PrintPreviewContentMode) => void
  onToggleGrid: () => void
  onToggleSnap: () => void
  onPatchBlock: (patch: JsonRecord) => void
  onAddTableColumn: () => void
  onPatchLeadNode: (patch: JsonRecord) => void
  onAlignNodes: (dir: AlignDirection) => void
  onDistributeNodes: (axis: DistributeAxis) => void
  onPackVertically: () => void
  onArrangeGrid: (cols: 2 | 3) => void
  onMatchSize: (mode: SizeMatchMode) => void
}

export function StudioStageToolbar({
  layoutMode,
  editable,
  paper,
  selection,
  selectedBlock,
  selectedNodes,
  contentMode,
  showGrid,
  snapEnabled,
  onContentModeChange,
  onToggleGrid,
  onToggleSnap,
  onPatchBlock,
  onAddTableColumn,
  onPatchLeadNode,
  onAlignNodes,
  onDistributeNodes,
  onPackVertically,
  onArrangeGrid,
  onMatchSize,
}: StudioStageToolbarProps) {
  const leadNode = selectedNodes[0]

  return (
    <div className="pstudio-context-bar" role="region" aria-label="画布格式工具条">
      <div className="pstudio-context-group">
        {layoutMode === 'FLOW' && selection.kind === 'block' && selectedBlock?.type === 'fieldGrid' && editable && (
          <>
            <span className="pstudio-context-badge">信息栅格</span>
            <SegmentedControl
              label="信息栅格列数"
              value={String(selectedBlock.columns ?? 3)}
              onChange={(v) => onPatchBlock({ columns: Number(v) })}
              items={[1, 2, 3, 4].map((cols) => ({ value: String(cols), label: `${cols}列` }))}
            />
            <span className="pstudio-topbar__divider" aria-hidden="true" />
            <SegmentedControl
              label="信息栅格边框"
              value={normalizeGridBorderStyle(selectedBlock.borderStyle)}
              onChange={(v) => onPatchBlock({ borderStyle: v })}
              items={[
                { value: 'NONE', label: '无边框' },
                { value: 'UNDERLINE', label: '下划线' },
                { value: 'DIVIDER', label: '细分隔' },
                { value: 'BOX', label: '方框' },
              ]}
            />
          </>
        )}

        {layoutMode === 'FLOW' && selection.kind === 'block' && selectedBlock?.type === 'table' && editable && (
          <>
            <span className="pstudio-context-badge">明细表格</span>
            <SegmentedControl
              label="表格边框风格"
              value={String(selectedBlock.borderStyle ?? 'HORIZONTAL')}
              onChange={(v) => onPatchBlock({ borderStyle: v })}
              items={[
                { value: 'HORIZONTAL', label: '三线表' },
                { value: 'GRID', label: '全框线' },
                { value: 'NONE', label: '无边框' },
              ]}
            />
            <span className="pstudio-topbar__divider" aria-hidden="true" />
            <SegmentedControl
              label="表格行高密度"
              value={String(selectedBlock.density ?? 'NORMAL')}
              onChange={(v) => onPatchBlock({ density: v })}
              items={[
                { value: 'COMPACT', label: '紧凑' },
                { value: 'NORMAL', label: '标准' },
                { value: 'COMFORTABLE', label: '舒适' },
              ]}
            />
            <span className="pstudio-topbar__divider" aria-hidden="true" />
            <Button size="sm" variant="secondary" onClick={onAddTableColumn}>
              <IconPlus size={14} /> 新增列
            </Button>
          </>
        )}

        {layoutMode === 'CANVAS' && selectedNodes.length === 1 && leadNode && editable && (
          <>
            {leadNode.type === 'text' && (
              <>
                <Button
                  size="sm"
                  variant="text"
                  aria-label="减小字号"
                  onClick={() => onPatchLeadNode({ fontSize: Math.max(6, Number(leadNode.fontSize ?? 9) - 1) })}
                >
                  A-
                </Button>
                <span className="pstudio-zoom-label">{`${Number(leadNode.fontSize ?? 9)}pt`}</span>
                <Button
                  size="sm"
                  variant="text"
                  aria-label="增大字号"
                  onClick={() => onPatchLeadNode({ fontSize: Math.min(28, Number(leadNode.fontSize ?? 9) + 1) })}
                >
                  A+
                </Button>
                <IconActionButton
                  label="粗体"
                  icon={<IconBold size={15} />}
                  onClick={() => onPatchLeadNode({ bold: !leadNode.bold })}
                />
                <IconActionGroup>
                  <IconActionButton label="文字左对齐" icon={<IconAlignLeft size={15} />} onClick={() => onPatchLeadNode({ align: 'LEFT' })} />
                  <IconActionButton label="文字居中" icon={<IconAlignCenter size={15} />} onClick={() => onPatchLeadNode({ align: 'CENTER' })} />
                  <IconActionButton label="文字右对齐" icon={<IconAlignRight size={15} />} onClick={() => onPatchLeadNode({ align: 'RIGHT' })} />
                </IconActionGroup>
              </>
            )}
          </>
        )}

        {layoutMode === 'CANVAS' && selectedNodes.length > 0 && editable && (
          <>
            <IconActionGroup>
              <IconActionButton label="左对齐" icon={<IconLayoutAlignLeft size={15} />} onClick={() => onAlignNodes('LEFT')} />
              <IconActionButton label={selectedNodes.length === 1 ? '相对纸张水平居中' : '水平居中对齐'} icon={<IconLayoutAlignCenter size={15} />} onClick={() => onAlignNodes('CENTER_X')} />
              <IconActionButton label="右对齐" icon={<IconLayoutAlignRight size={15} />} onClick={() => onAlignNodes('RIGHT')} />
              <IconActionButton label="顶对齐" icon={<IconLayoutAlignTop size={15} />} onClick={() => onAlignNodes('TOP')} />
              <IconActionButton label="垂直居中对齐" icon={<IconLayoutAlignMiddle size={15} />} onClick={() => onAlignNodes('CENTER_Y')} />
              <IconActionButton label="底对齐" icon={<IconLayoutAlignBottom size={15} />} onClick={() => onAlignNodes('BOTTOM')} />
            </IconActionGroup>
            {selectedNodes.length >= 3 && (
              <IconActionGroup>
                <IconActionButton label="水平等距分布" icon={<IconLayoutDistributeHorizontal size={15} />} onClick={() => onDistributeNodes('H')} />
                <IconActionButton label="垂直等距分布" icon={<IconLayoutDistributeVertical size={15} />} onClick={() => onDistributeNodes('V')} />
              </IconActionGroup>
            )}
            {selectedNodes.length >= 2 && <>
              <IconActionButton label="纵向紧排" icon={<IconLayoutRows size={15} />} onClick={onPackVertically} />
              <Button size="sm" variant="secondary" onClick={() => onArrangeGrid(2)}>
                <IconColumns2 size={14} /> 排2列
              </Button>
              <Button size="sm" variant="secondary" onClick={() => onArrangeGrid(3)}>
                <IconColumns3 size={14} /> 排3列
              </Button>
              <IconActionGroup>
                <IconActionButton label="等宽" icon={<IconArrowsHorizontal size={15} />} onClick={() => onMatchSize('WIDTH')} />
                <IconActionButton label="等高" icon={<IconArrowsVertical size={15} />} onClick={() => onMatchSize('HEIGHT')} />
              </IconActionGroup>
            </>}
            <Button size="sm" variant="text" onClick={() => onMatchSize('FULL_WIDTH')}>通栏</Button>
          </>
        )}

        {((layoutMode === 'FLOW' && (selection.kind !== 'block' || (selectedBlock?.type !== 'fieldGrid' && selectedBlock?.type !== 'table')))
          || (layoutMode === 'CANVAS' && selectedNodes.length === 0)) && (
          <span className="pstudio-context-hint">
            {`${paper.mediaName} · ${paper.widthMm}×${paper.continuous ? '连续' : paper.heightMm}mm（安全边距 上${paper.marginTopMm}/右${paper.marginRightMm}/下${paper.marginBottomMm}/左${paper.marginLeftMm}）`}
          </span>
        )}
      </div>

      <div className="pstudio-context-group">
        {layoutMode === 'CANVAS' && (
          <>
            <Switch size="sm" label="网格" checked={showGrid} onChange={() => onToggleGrid()} />
            <Switch size="sm" label="磁吸" checked={snapEnabled} onChange={() => onToggleSnap()} />
          </>
        )}
        <SegmentedControl
          label="内容预览模式"
          value={contentMode}
          onChange={onContentModeChange}
          items={[
            { value: 'SAMPLE', label: '示例值' },
            { value: 'FIELD', label: '字段名' },
          ]}
        />
      </div>
    </div>
  )
}
