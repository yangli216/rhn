import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { IconCopy, IconPlus } from '@tabler/icons-react'
import {
  errorMessage,
  type PrintImplementationScope,
  type PrintMediaProfile,
  type PublishedPrintTemplate,
  type RhnApi,
  type SavePrintMediaProfile,
} from '../../../shared/api'
import {
  Alert,
  Button,
  CellStack,
  DataTable,
  Dialog,
  EmptyState,
  FormField,
  LoadingState,
  Select,
  StatusBadge,
  TableShell,
  Tabs,
  tableCellClass,
} from '../../../shared/ui'

interface StudioOperationsDrawerProps {
  api: RhnApi
  templates: PublishedPrintTemplate[]
  onClose: () => void
  onCatalogRefresh: () => Promise<void>
}

type MediaPresetKey = 'A5_LANDSCAPE' | 'A4_PORTRAIT' | 'THERMAL_80' | 'LABEL_60_40'

const MEDIA_PRESET_LIST: ReadonlyArray<{ key: MediaPresetKey; label: string }> = [
  { key: 'A5_LANDSCAPE', label: 'A5 横向' },
  { key: 'A4_PORTRAIT', label: 'A4 纵向' },
  { key: 'THERMAL_80', label: '80mm 热敏' },
  { key: 'LABEL_60_40', label: '60×40 标签' },
]

function mediaKindLabel(kind: PrintMediaProfile['mediaKind']): string {
  switch (kind) {
    case 'CONTINUOUS':
      return '连续热敏纸'
    case 'LABEL':
      return '热敏标签纸'
    default:
      return '标准单页纸'
  }
}

export function StudioOperationsDrawer({
  api,
  templates,
  onClose,
  onCatalogRefresh,
}: StudioOperationsDrawerProps) {
  const [tab, setTab] = useState<'MEDIA' | 'BINDINGS'>('MEDIA')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [newMediaName, setNewMediaName] = useState('')
  const [newMediaCode, setNewMediaCode] = useState('')
  const [newMediaKind, setNewMediaKind] = useState<'SHEET' | 'CONTINUOUS' | 'LABEL'>('SHEET')
  const [newWidthMm, setNewWidthMm] = useState('210')
  const [newHeightMm, setNewHeightMm] = useState('148')
  const [newOrientation, setNewOrientation] = useState<'PORTRAIT' | 'LANDSCAPE'>('LANDSCAPE')
  const [selectedImplByTask, setSelectedImplByTask] = useState<Record<string, string>>({})

  const mediaQuery = useQuery({
    queryKey: ['print-studio-media-profiles'],
    queryFn: () => api.printing.tenantMediaProfiles(),
    enabled: typeof api.printing.tenantMediaProfiles === 'function',
  })

  const businessQuery = useQuery({
    queryKey: ['print-studio-business-overview'],
    queryFn: () => api.printing.printBusinessOverview(),
    enabled: typeof api.printing.printBusinessOverview === 'function',
  })

  const createMedia = useMutation({
    mutationFn: (payload: SavePrintMediaProfile) => api.printing.createMediaProfile(payload),
    onSuccess: async (created) => {
      setError('')
      setNotice(`已添加本院纸张介质：${created.mediaName}`)
      setNewMediaName('')
      setNewMediaCode('')
      await mediaQuery.refetch()
      await onCatalogRefresh()
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const saveBinding = useMutation({
    mutationFn: async (taskId: string) => {
      const overview = businessQuery.data
      if (!overview) throw new Error('尚未加载业务路由信息')
      const existing = overview.bindings.find((b) => b.taskDefinitionId === taskId)
      const implId = selectedImplByTask[taskId] ?? existing?.implementationId
      if (!implId) throw new Error('请选择要绑定的打印实现')
      const scope: Exclude<PrintImplementationScope, 'PLATFORM'> = existing?.scopeType === 'DEPARTMENT'
        ? 'DEPARTMENT'
        : existing?.scopeType === 'ORGANIZATION'
          ? 'ORGANIZATION'
          : 'TENANT'
      return api.printing.bindPrintImplementation({
        expectedRevision: existing?.revision ?? 0,
        taskDefinitionId: taskId,
        scopeType: scope,
        purpose: existing?.purpose ?? '*',
        implementationId: implId,
        fallbackPolicy: existing?.fallbackPolicy ?? 'PLATFORM_DEFAULT',
      })
    },
    onSuccess: async (_, taskId) => {
      setError('')
      setNotice('业务打印绑定已更新')
      setSelectedImplByTask((prev) => {
        if (!(taskId in prev)) return prev
        const next = { ...prev }
        delete next[taskId]
        return next
      })
      await businessQuery.refetch()
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const applyMediaPreset = (preset: MediaPresetKey) => {
    switch (preset) {
      case 'A5_LANDSCAPE':
        setNewMediaKind('SHEET')
        setNewOrientation('LANDSCAPE')
        setNewWidthMm('210')
        setNewHeightMm('148')
        break
      case 'A4_PORTRAIT':
        setNewMediaKind('SHEET')
        setNewOrientation('PORTRAIT')
        setNewWidthMm('210')
        setNewHeightMm('297')
        break
      case 'THERMAL_80':
        setNewMediaKind('CONTINUOUS')
        setNewOrientation('PORTRAIT')
        setNewWidthMm('80')
        setNewHeightMm('')
        break
      case 'LABEL_60_40':
        setNewMediaKind('LABEL')
        setNewOrientation('LANDSCAPE')
        setNewWidthMm('60')
        setNewHeightMm('40')
        break
    }
  }

  const handleClonePlatformMedia = (profile: PrintMediaProfile) => {
    createMedia.mutate({
      mediaCode: `${profile.mediaCode}_TENANT_${String(Date.now()).slice(-4)}`,
      mediaName: `${profile.mediaName} (本院微调)`,
      mediaKind: profile.mediaKind,
      widthMm: profile.widthMm,
      heightMm: profile.heightMm ?? null,
      orientation: profile.orientation,
      marginTopMm: profile.marginTopMm,
      marginRightMm: profile.marginRightMm,
      marginBottomMm: profile.marginBottomMm,
      marginLeftMm: profile.marginLeftMm,
      horizontalGapMm: profile.horizontalGapMm,
      verticalGapMm: profile.verticalGapMm,
      columns: profile.columns,
      rows: profile.rows,
      dpi: profile.dpi,
      sensorMode: profile.sensorMode,
      active: true,
    })
  }

  const handleCreateMedia = () => {
    const code = (newMediaCode.trim() || `CUSTOM_${String(Date.now()).slice(-5)}`).toUpperCase()
    const widthMm = Math.max(30, Number(newWidthMm) || 80)
    const heightMm = newMediaKind === 'CONTINUOUS' ? null : Math.max(20, Number(newHeightMm) || 50)
    createMedia.mutate({
      mediaCode: code,
      mediaName: newMediaName.trim() || `${widthMm}×${heightMm ?? '连续'}mm 介质`,
      mediaKind: newMediaKind,
      widthMm,
      heightMm,
      orientation: newOrientation,
      marginTopMm: newMediaKind === 'SHEET' ? 8 : 3,
      marginRightMm: newMediaKind === 'SHEET' ? 8 : 3,
      marginBottomMm: newMediaKind === 'SHEET' ? 8 : 3,
      marginLeftMm: newMediaKind === 'SHEET' ? 8 : 3,
      horizontalGapMm: 0,
      verticalGapMm: 0,
      columns: 1,
      rows: 1,
      dpi: newMediaKind === 'SHEET' ? 300 : 203,
      sensorMode: newMediaKind === 'LABEL' ? 'GAP' : 'NONE',
      active: true,
    })
  }

  const mediaList = mediaQuery.data ?? []
  const platformMediaCount = mediaList.filter((m) => m.scope === 'PLATFORM').length
  const tenantMediaCount = mediaList.length - platformMediaCount
  const previewWidthLabel = newWidthMm.trim() || '80'
  const previewHeightLabel = newMediaKind === 'CONTINUOUS' ? '连续' : (newHeightMm.trim() || '50')
  const previewOrientationLabel = newOrientation === 'LANDSCAPE' ? '横向' : '纵向'
  const previewPrintSpec = newMediaKind === 'SHEET' ? '300 DPI · 边距 8mm' : '203 DPI · 边距 3mm'

  return (
    <Dialog
      onClose={onClose}
      size="xwide"
      className="pstudio-ops-dialog"
      title="纸张介质与业务路由绑定"
      description="统一维护本院物理纸张/标签规格，并将已发布正式模板绑定到临床单据打印任务"
      footer={
        <div className="pstudio-dialog-footer pstudio-dialog-footer--split">
          <span className="pstudio-ops-footnote">
            {tab === 'MEDIA'
              ? '本院自定义纸张规格保存后，可在模板设计工作台的纸张下拉中直接选用'
              : '修改绑定实现后点击对应行「保存绑定」即时生效于临床打印任务'}
          </span>
          <Button variant="secondary" onClick={onClose}>关闭</Button>
        </div>
      }
    >
      <div className="pstudio-dialog-stack">
        <div className="pstudio-ops-topbar">
          <Tabs
            variant="segmented"
            label="介质与路由配置"
            value={tab}
            onChange={setTab}
            items={[
              { value: 'MEDIA', label: '纸张与标签介质', meta: String(mediaList.length) },
              { value: 'BINDINGS', label: '单据打印绑定', meta: String(businessQuery.data?.tasks.length ?? 0) },
            ]}
          />
          <span className="pstudio-ops-summary">
            {tab === 'MEDIA'
              ? `平台内置 ${platformMediaCount} · 本院自定义 ${tenantMediaCount}`
              : `已发布可用模板 ${templates.length} 份`}
          </span>
        </div>

        {error && <Alert tone="error">{error}</Alert>}
        {notice && <Alert tone="success">{notice}</Alert>}

        {tab === 'MEDIA' && (
          <div className="pstudio-dialog-stack">
            <div className="pstudio-ops-card">
              <div className="pstudio-ops-card__head">
                <p className="pstudio-ops-card__title">新增本院自定义纸张 / 标签</p>
                <div className="pstudio-ops-presets">
                  {MEDIA_PRESET_LIST.map((preset) => (
                    <Button
                      key={preset.key}
                      size="sm"
                      variant="secondary"
                      onClick={() => applyMediaPreset(preset.key)}
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="pstudio-ops-grid-3">
                <FormField label="介质名称" required>
                  <input
                    aria-label="介质名称"
                    placeholder="如 本院特需处方 A5"
                    value={newMediaName}
                    onChange={(e) => setNewMediaName(e.target.value)}
                  />
                </FormField>
                <FormField label="介质编码">
                  <input
                    aria-label="介质编码"
                    placeholder="留空自动生成"
                    value={newMediaCode}
                    onChange={(e) => setNewMediaCode(e.target.value)}
                  />
                </FormField>
                <FormField label="介质类型">
                  <Select
                    value={newMediaKind}
                    clearable={false}
                    options={[
                      { value: 'SHEET', label: '标准单页纸' },
                      { value: 'LABEL', label: '热敏标签纸' },
                      { value: 'CONTINUOUS', label: '连续热敏纸' },
                    ]}
                    onChange={(v) => setNewMediaKind(v as 'SHEET' | 'CONTINUOUS' | 'LABEL')}
                  />
                </FormField>
                <FormField label="纸张方向">
                  <Select
                    value={newOrientation}
                    clearable={false}
                    options={[
                      { value: 'PORTRAIT', label: '纵向（PORTRAIT）' },
                      { value: 'LANDSCAPE', label: '横向（LANDSCAPE）' },
                    ]}
                    onChange={(v) => setNewOrientation(v as 'PORTRAIT' | 'LANDSCAPE')}
                  />
                </FormField>
                <FormField label="宽度 (mm)">
                  <input
                    aria-label="宽度 (mm)"
                    type="number"
                    value={newWidthMm}
                    onChange={(e) => setNewWidthMm(e.target.value)}
                  />
                </FormField>
                {newMediaKind !== 'CONTINUOUS' && (
                  <FormField label="高度 (mm)">
                    <input
                      aria-label="高度 (mm)"
                      type="number"
                      value={newHeightMm}
                      onChange={(e) => setNewHeightMm(e.target.value)}
                    />
                  </FormField>
                )}
              </div>
              <div className="pstudio-ops-card__footer">
                <span className="pstudio-ops-summary">
                  {`当前规格：${previewWidthLabel} × ${previewHeightLabel} mm · ${previewOrientationLabel} · ${previewPrintSpec}`}
                </span>
                <Button busy={createMedia.isPending} onClick={handleCreateMedia}>
                  <IconPlus size={15} /> 新建介质规格
                </Button>
              </div>
            </div>

            {mediaQuery.isLoading ? (
              <LoadingState label="正在加载介质目录…" />
            ) : !mediaList.length ? (
              <EmptyState title="暂无纸张介质" copy="可直接在上方创建本院自定义尺寸纸张或热敏标签规格。" />
            ) : (
              <TableShell scrollLabel="纸张介质列表">
                <DataTable>
                  <thead>
                    <tr>
                      <th>介质名称</th>
                      <th>类型与方向</th>
                      <th className={tableCellClass('numeric')}>物理尺寸</th>
                      <th className={tableCellClass('status')}>来源</th>
                      <th className={tableCellClass('actions')}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mediaList.map((m) => (
                      <tr key={m.id}>
                        <td><CellStack primary={m.mediaName} secondary={m.mediaCode} mono /></td>
                        <td>{`${mediaKindLabel(m.mediaKind)} · ${m.orientation === 'LANDSCAPE' ? '横向' : '纵向'}`}</td>
                        <td className={tableCellClass('numeric')}>{`${m.widthMm}×${m.heightMm ?? '连续'} mm`}</td>
                        <td className={tableCellClass('status')}>
                          <StatusBadge tone={m.scope === 'PLATFORM' ? 'info' : 'success'}>
                            {m.scope === 'PLATFORM' ? '平台内置' : '本院自定义'}
                          </StatusBadge>
                        </td>
                        <td className={tableCellClass('actions')}>
                          {m.scope === 'PLATFORM' ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={createMedia.isPending}
                              onClick={() => handleClonePlatformMedia(m)}
                            >
                              <IconCopy size={14} /> 复制为本院规格
                            </Button>
                          ) : (
                            <span className="pstudio-ops-muted">本院生效</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              </TableShell>
            )}
          </div>
        )}

        {tab === 'BINDINGS' && (
          businessQuery.isLoading ? (
            <LoadingState label="正在加载业务打印任务…" />
          ) : !businessQuery.data?.tasks.length ? (
            <EmptyState
              title="暂无可绑定业务任务"
              copy={`当前已发布可用模板 ${templates.length} 份，业务任务将在目录加载完成后展示。`}
            />
          ) : (
            <TableShell scrollLabel="业务打印绑定表">
              <DataTable>
                <thead>
                  <tr>
                    <th>业务打印任务</th>
                    <th>绑定的模板实现</th>
                    <th className={tableCellClass('status')}>状态</th>
                    <th className={tableCellClass('actions')}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {businessQuery.data.tasks.map((task) => {
                    const binding = businessQuery.data?.bindings.find((b) => b.taskDefinitionId === task.id)
                    const candidates = (businessQuery.data?.implementations ?? []).filter(
                      (impl) => impl.payloadSchema === task.payloadSchema && impl.status === 'ACTIVE',
                    )
                    const savedImplId = binding?.implementationId ?? ''
                    const currentImplId = selectedImplByTask[task.id] ?? savedImplId
                    const isDirty = Boolean(
                      selectedImplByTask[task.id] && selectedImplByTask[task.id] !== savedImplId,
                    )
                    const isSavingRow = saveBinding.isPending && saveBinding.variables === task.id
                    return (
                      <tr key={task.id}>
                        <td><CellStack primary={task.taskName} secondary={task.taskCode} mono /></td>
                        <td className={tableCellClass('control')}>
                          <Select
                            size="sm"
                            aria-label={`${task.taskName} 实现选择`}
                            value={currentImplId}
                            options={candidates.map((c) => ({
                              value: c.id,
                              label: c.templateName ?? c.implementationName,
                              secondaryText: c.implementationCode,
                            }))}
                            onChange={(val) => setSelectedImplByTask((prev) => ({ ...prev, [task.id]: val }))}
                          />
                        </td>
                        <td className={tableCellClass('status')}>
                          <StatusBadge tone={task.status === 'ACTIVE' ? 'success' : 'neutral'}>
                            {task.status === 'ACTIVE' ? '启用' : '停用'}
                          </StatusBadge>
                        </td>
                        <td className={tableCellClass('actions')}>
                          <Button
                            size="sm"
                            variant={isDirty ? 'primary' : 'secondary'}
                            busy={isSavingRow}
                            disabled={!currentImplId || (saveBinding.isPending && !isSavingRow)}
                            onClick={() => saveBinding.mutate(task.id)}
                          >
                            保存绑定
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </DataTable>
            </TableShell>
          )
        )}
      </div>
    </Dialog>
  )
}
