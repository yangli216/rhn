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
import type { PrintDraftStatus } from '../../../shared/api'
import { Button, IconActionButton, IconActionGroup, SegmentedControl, StatusBadge } from '../../../shared/ui'
import { draftStatusMeta } from './studioModel'

export type StudioViewMode = 'DESIGN' | 'SPLIT' | 'PDF'
export type StudioInspectorTab = 'PROPS' | 'VALIDATION' | 'AI'

interface StudioHeaderBarProps {
  templateName: string
  mediaSummary: string
  status: PrintDraftStatus
  dirty: boolean
  saving: boolean
  transitioning: boolean
  canUndo: boolean
  canRedo: boolean
  zoom: number
  viewMode: StudioViewMode
  inspectorTab: StudioInspectorTab
  issueCount: number
  hasBlockingIssues: boolean
  canImport: boolean
  onBack: () => void
  onNameChange: (name: string) => void
  onSelectPage: () => void
  onUndo: () => void
  onRedo: () => void
  onZoomChange: (zoom: number) => void
  onViewModeChange: (mode: StudioViewMode) => void
  onInspectorTabChange: (tab: StudioInspectorTab) => void
  onExportKit: () => void
  onExportArtifact: () => void
  onOpenImport: () => void
  onSave: () => void
  onTransition: (action: 'submit' | 'reject' | 'publish') => void
}

export function StudioHeaderBar({
  templateName,
  mediaSummary,
  status,
  dirty,
  saving,
  transitioning,
  canUndo,
  canRedo,
  zoom,
  viewMode,
  inspectorTab,
  issueCount,
  hasBlockingIssues,
  canImport,
  onBack,
  onNameChange,
  onSelectPage,
  onUndo,
  onRedo,
  onZoomChange,
  onViewModeChange,
  onInspectorTabChange,
  onExportKit,
  onExportArtifact,
  onOpenImport,
  onSave,
  onTransition,
}: StudioHeaderBarProps) {
  const badge = draftStatusMeta(status)
  const canEdit = status === 'DRAFT' || status === 'REJECTED'

  return (
    <header className="pstudio-topbar" aria-label="打印设计器工具栏">
      <div className="pstudio-topbar__left">
        <IconActionButton label="返回模板中心" icon={<IconArrowLeft size={18} />} onClick={onBack} />
        <span className="pstudio-topbar__divider" aria-hidden="true" />
        <div className="pstudio-topbar__name-box">
          <input
            className="pstudio-topbar__name-input"
            aria-label="模板名称"
            value={templateName}
            disabled={!canEdit}
            onChange={(e) => onNameChange(e.target.value)}
          />
        </div>
        <Button size="sm" variant="secondary" onClick={onSelectPage}>
          {mediaSummary}
        </Button>
        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
        {dirty && <span className="pstudio-dirty-flag">未保存</span>}
      </div>

      <div className="pstudio-topbar__center">
        <IconActionGroup>
          <IconActionButton label="撤销" icon={<IconArrowBackUp size={17} />} disabled={!canUndo} onClick={onUndo} />
          <IconActionButton label="重做" icon={<IconArrowForwardUp size={17} />} disabled={!canRedo} onClick={onRedo} />
        </IconActionGroup>
        <span className="pstudio-topbar__divider" aria-hidden="true" />
        <IconActionButton
          label="缩小画布"
          icon={<IconZoomOut size={16} />}
          disabled={zoom <= 0.6}
          onClick={() => onZoomChange(Math.max(0.6, Math.round((zoom - 0.1) * 10) / 10))}
        />
        <Button size="sm" variant="text" aria-label="重置缩放" onClick={() => onZoomChange(1)}>
          <span className="pstudio-zoom-label">{`${Math.round(zoom * 100)}%`}</span>
        </Button>
        <IconActionButton
          label="放大画布"
          icon={<IconZoomIn size={16} />}
          disabled={zoom >= 1.6}
          onClick={() => onZoomChange(Math.min(1.6, Math.round((zoom + 0.1) * 10) / 10))}
        />
        <span className="pstudio-topbar__divider" aria-hidden="true" />
        <SegmentedControl
          label="工作台视图模式"
          value={viewMode}
          onChange={onViewModeChange}
          items={[
            { value: 'DESIGN', label: '画布' },
            { value: 'SPLIT', label: '双屏对照' },
            { value: 'PDF', label: '真 PDF' },
          ]}
        />
      </div>

      <div className="pstudio-topbar__right">
        {issueCount > 0 ? (
          <Button
            size="sm"
            variant="secondary"
            aria-label={`版式校验（${issueCount} 项待处理）`}
            title={`版式校验：${issueCount} 项待处理`}
            className={`pstudio-validate-btn ${hasBlockingIssues ? 'is-danger' : 'is-warning'} ${inspectorTab === 'VALIDATION' ? 'is-active' : ''}`}
            onClick={() => onInspectorTabChange(inspectorTab === 'VALIDATION' ? 'PROPS' : 'VALIDATION')}
          >
            <IconShieldCheck size={15} />
            <span className="pstudio-validate-btn__count">{issueCount}</span>
          </Button>
        ) : (
          <IconActionButton
            label="版式校验"
            icon={<IconShieldCheck size={17} />}
            onClick={() => onInspectorTabChange(inspectorTab === 'VALIDATION' ? 'PROPS' : 'VALIDATION')}
          />
        )}
        <IconActionGroup>
          <IconActionButton
            label="AI 改稿助手"
            icon={<IconSparkles size={17} />}
            onClick={() => onInspectorTabChange(inspectorTab === 'AI' ? 'PROPS' : 'AI')}
          />
          <IconActionButton label="导出设计包" icon={<IconPackageExport size={17} />} onClick={onExportKit} />
          <IconActionButton label="导出产物 JSON" icon={<IconFileExport size={17} />} onClick={onExportArtifact} />
          {canImport && (
            <IconActionButton label="导入产物 JSON" icon={<IconFileImport size={17} />} onClick={onOpenImport} />
          )}
        </IconActionGroup>

        <span className="pstudio-topbar__divider" aria-hidden="true" />

        {canEdit && (
          <>
            <Button size="sm" variant="secondary" busy={saving} onClick={onSave}>
              <IconDeviceFloppy size={15} /> 保存
            </Button>
            <Button
              size="sm"
              busy={transitioning}
              disabled={hasBlockingIssues}
              onClick={() => onTransition('submit')}
            >
              提交审核
            </Button>
          </>
        )}
        {status === 'IN_REVIEW' && (
          <>
            <Button size="sm" variant="secondary" busy={transitioning} onClick={() => onTransition('reject')}>
              驳回修改
            </Button>
            <Button size="sm" busy={transitioning} onClick={() => onTransition('publish')}>
              审核并发布
            </Button>
          </>
        )}
      </div>
    </header>
  )
}
