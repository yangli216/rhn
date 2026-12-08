import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconArrowLeft,
  IconDeviceFloppy,
  IconFileExport,
  IconFileImport,
  IconPackageExport,
  IconShieldCheck,
  IconSparkles,
  IconZoomIn,
  IconZoomOut,
} from '@tabler/icons-react'
import { Button, IconActionButton, IconActionGroup, StatusBadge } from '../../../shared/ui'
import type { PrintTemplateDraft } from '../../../shared/api/printingApi'
import { draftStatusMeta } from './printSamples'

export type StudioViewMode = 'DESIGN' | 'SPLIT' | 'PDF'
export type StudioRightMode = 'PROPS' | 'AI' | 'VALIDATION'

export function StudioTopBar({
  templateName,
  onRename,
  mediaSummary,
  status,
  dirty,
  editable,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  zoom,
  onZoomChange,
  viewMode,
  onViewModeChange,
  rightMode,
  onRightModeChange,
  onValidate,
  validationIssueCount,
  onBack,
  canImport,
  canExportKit,
  canExportArtifact,
  onOpenImport,
  onExportKit,
  onExportArtifact,
  onSave,
  savePending,
  onTransition,
  transitionPending,
}: {
  templateName: string
  onRename: (name: string) => void
  mediaSummary: string
  status: PrintTemplateDraft['status']
  dirty: boolean
  editable: boolean
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  zoom: number
  onZoomChange: (next: number) => void
  viewMode: StudioViewMode
  onViewModeChange: (mode: StudioViewMode) => void
  rightMode: StudioRightMode
  onRightModeChange: (mode: StudioRightMode) => void
  onValidate?: () => void
  validationIssueCount: number
  onBack: () => void
  canImport: boolean
  canExportKit: boolean
  canExportArtifact: boolean
  onOpenImport: () => void
  onExportKit: () => void
  onExportArtifact: () => void
  onSave: () => void
  savePending: boolean
  onTransition: (action: 'submit' | 'reject' | 'publish') => void
  transitionPending: boolean
}) {
  const statusInfo = draftStatusMeta(status)

  return (
    <header className="print-studio-topbar">
      <div className="print-studio-topbar__left">
        <IconActionButton label="返回模板中心" title="返回模板列表" icon={<IconArrowLeft size={18} />} onClick={onBack} />
        <span className="print-toolbar-divider" aria-hidden="true" />
        <input
          className="print-studio-name-input"
          aria-label="模板名称"
          value={templateName}
          disabled={!editable}
          onChange={(e) => onRename(e.target.value)}
        />
        <span className="print-studio-media-pill">{mediaSummary}</span>
        <StatusBadge tone={statusInfo.tone}>{statusInfo.label}</StatusBadge>
        {dirty && <span className="print-studio-dirty-tag">未保存</span>}
      </div>

      <div className="print-studio-topbar__center">
        <IconActionGroup>
          <IconActionButton label="撤销" title="撤销（Ctrl/Cmd + Z）" icon={<IconArrowBackUp size={16} />}
            disabled={!editable || !canUndo} onClick={onUndo} />
          <IconActionButton label="重做" title="重做（Ctrl/Cmd + Shift + Z）" icon={<IconArrowForwardUp size={16} />}
            disabled={!editable || !canRedo} onClick={onRedo} />
        </IconActionGroup>
        <span className="print-toolbar-divider" aria-hidden="true" />
        <IconActionGroup>
          <IconActionButton label="缩小画布" icon={<IconZoomOut size={16} />}
            disabled={zoom <= 0.6} onClick={() => onZoomChange(Math.max(0.6, Math.round((zoom - 0.1) * 10) / 10))} />
          <Button size="sm" variant="text" aria-label="重置缩放" onClick={() => onZoomChange(1)}>
            {Math.round(zoom * 100)}%
          </Button>
          <IconActionButton label="放大画布" icon={<IconZoomIn size={16} />}
            disabled={zoom >= 1.6} onClick={() => onZoomChange(Math.min(1.6, Math.round((zoom + 0.1) * 10) / 10))} />
        </IconActionGroup>
        <span className="print-toolbar-divider" aria-hidden="true" />
        <div className="print-studio-view-switch" role="group" aria-label="画布视图切换">
          <Button size="sm" variant={viewMode === 'DESIGN' ? 'soft' : 'text'} onClick={() => onViewModeChange('DESIGN')}>画布</Button>
          <Button size="sm" variant={viewMode === 'SPLIT' ? 'soft' : 'text'} onClick={() => onViewModeChange('SPLIT')}>双屏对照</Button>
          <Button size="sm" variant={viewMode === 'PDF' ? 'soft' : 'text'} onClick={() => onViewModeChange('PDF')}>真PDF</Button>
        </div>
      </div>

      <div className="print-studio-topbar__right">
        <Button
          size="sm"
          variant={rightMode === 'AI' ? 'soft' : 'text'}
          onClick={() => onRightModeChange(rightMode === 'AI' ? 'PROPS' : 'AI')}
        >
          <IconSparkles size={15} /> AI 制表
        </Button>
        {onValidate && (
          <Button
            size="sm"
            variant={rightMode === 'VALIDATION' ? 'soft' : 'text'}
            onClick={onValidate}
          >
            <IconShieldCheck size={15} /> 实时校验{validationIssueCount > 0 ? ` (${validationIssueCount})` : ''}
          </Button>
        )}
        <IconActionGroup>
          {canImport && (
            <IconActionButton label="导入产物" title="导入外部智能体 .rhn-print.json"
              icon={<IconFileImport size={16} />} onClick={onOpenImport} />
          )}
          {canExportKit && (
            <IconActionButton label="导出资料包" title="导出给外部智能体制作的资料包"
              icon={<IconPackageExport size={16} />} onClick={onExportKit} />
          )}
          {canExportArtifact && (
            <IconActionButton label="导出产物" title="导出当前 .rhn-print.json"
              icon={<IconFileExport size={16} />} onClick={onExportArtifact} />
          )}
        </IconActionGroup>
        <Button size="sm" disabled={!editable || !dirty} busy={savePending} onClick={onSave}>
          <IconDeviceFloppy size={15} /> 保存
        </Button>
        {editable && (
          <Button size="sm" variant="secondary" disabled={dirty} busy={transitionPending} onClick={() => onTransition('submit')}>
            提交审核
          </Button>
        )}
        {status === 'IN_REVIEW' && (
          <>
            <Button size="sm" variant="secondary" busy={transitionPending} onClick={() => onTransition('reject')}>退回</Button>
            <Button size="sm" busy={transitionPending} onClick={() => onTransition('publish')}>发布版本</Button>
          </>
        )}
      </div>
    </header>
  )
}
