import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  errorMessage,
  type PrintMediaProfile,
  type RhnApi,
  type SavePrintMediaProfile,
} from '../../../shared/api'
import { Alert, Button, DescriptionList, EmptyState, FormField, Icon, ListItemButton, LoadingState, PanelHead, Select, SelectableList, StatusBadge, Switch } from '../../../shared/ui'
import { WorkspaceColumns, WorkspacePane } from '../../../shared/ui/templates/PageTemplates'

const EMPTY_MEDIA: SavePrintMediaProfile = {
  mediaCode: '',
  mediaName: '',
  mediaKind: 'LABEL',
  widthMm: 70,
  heightMm: 50,
  orientation: 'LANDSCAPE',
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  horizontalGapMm: 2,
  verticalGapMm: 2,
  columns: 1,
  rows: 1,
  dpi: 203,
  sensorMode: 'GAP',
  active: true,
}

const MEDIA_PRESETS = [
  { label: 'A5 横向', widthMm: 210, heightMm: 148, mediaKind: 'SHEET', orientation: 'LANDSCAPE' },
  { label: 'A4 纵向', widthMm: 210, heightMm: 297, mediaKind: 'SHEET', orientation: 'PORTRAIT' },
  { label: '80mm 热敏', widthMm: 80, heightMm: null, mediaKind: 'CONTINUOUS', orientation: 'PORTRAIT' },
  { label: '60×40 标签', widthMm: 60, heightMm: 40, mediaKind: 'LABEL', orientation: 'LANDSCAPE' },
] as const

export function PrintMediaManagement({
  api,
  platformMedia,
}: {
  api: RhnApi
  platformMedia: PrintMediaProfile[]
}) {
  const queryClient = useQueryClient()
  const tenantMedia = useQuery({
    queryKey: ['print-tenant-media'],
    queryFn: () => api.printing.tenantMediaProfiles(),
  })

  const [editingId, setEditingId] = useState<string | null>()
  const [form, setForm] = useState<SavePrintMediaProfile>(EMPTY_MEDIA)
  const [feedback, setFeedback] = useState('')

  const allItems = useMemo(
    () => [...(tenantMedia.data ?? []), ...platformMedia.filter((m) => m.scope === 'PLATFORM')],
    [platformMedia, tenantMedia.data],
  )
  const selected = editingId === undefined ? allItems[0] : allItems.find((item) => item.id === editingId)
  const selectedId = selected?.id
  const isPlatformSelected = selected?.scope === 'PLATFORM'
  const loadedKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (!selected) {
      loadedKeyRef.current = null
      return
    }
    const key = `${selected.id}:${selected.revision ?? 0}`
    if (loadedKeyRef.current === key) return
    loadedKeyRef.current = key
    setForm({
      expectedRevision: selected.revision ?? 0,
      mediaCode: selected.mediaCode,
      mediaName: selected.mediaName,
      mediaKind: selected.mediaKind,
      widthMm: selected.widthMm,
      heightMm: selected.heightMm ?? null,
      orientation: selected.orientation,
      marginTopMm: selected.marginTopMm,
      marginRightMm: selected.marginRightMm,
      marginBottomMm: selected.marginBottomMm,
      marginLeftMm: selected.marginLeftMm,
      horizontalGapMm: selected.horizontalGapMm,
      verticalGapMm: selected.verticalGapMm,
      columns: selected.columns,
      rows: selected.rows,
      dpi: selected.dpi,
      sensorMode: selected.sensorMode,
      active: selected.active ?? true,
    })
  }, [selected])

  const save = useMutation({
    mutationFn: () => {
      const payload = form.mediaKind === 'CONTINUOUS' ? { ...form, heightMm: null } : form
      return selectedId && !isPlatformSelected
        ? api.printing.updateMediaProfile(selectedId, payload)
        : api.printing.createMediaProfile(payload)
    },
    onSuccess: async (saved) => {
      setEditingId(saved.id)
      setFeedback(selectedId && !isPlatformSelected ? '打印介质已更新' : '自定义打印介质已创建')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['print-tenant-media'] }),
        queryClient.invalidateQueries({ queryKey: ['print-administration-catalog'] }),
      ])
    },
  })

  const cloneSelected = (source: PrintMediaProfile) => {
    selectMedia(null)
    setForm({
      mediaCode: `${source.mediaCode}_CUSTOM`,
      mediaName: `${source.mediaName} (本院)`,
      mediaKind: source.mediaKind,
      widthMm: source.widthMm,
      heightMm: source.heightMm ?? null,
      orientation: source.orientation,
      marginTopMm: source.marginTopMm,
      marginRightMm: source.marginRightMm,
      marginBottomMm: source.marginBottomMm,
      marginLeftMm: source.marginLeftMm,
      horizontalGapMm: source.horizontalGapMm,
      verticalGapMm: source.verticalGapMm,
      columns: source.columns,
      rows: source.rows,
      dpi: source.dpi,
      sensorMode: source.sensorMode,
      active: true,
    })
  }

  function selectMedia(id: string | null) {
    setEditingId(id)
    if (id === null) setForm(EMPTY_MEDIA)
    setFeedback('')
    save.reset()
  }

  if (tenantMedia.isPending && !allItems.length) return <LoadingState label="正在加载打印介质…" />
  const locked = isPlatformSelected || save.isPending
  const sheetHeightRequired = form.mediaKind !== 'CONTINUOUS'

  return (
    <WorkspaceColumns className="print-config-workspace" columns="var(--print-config-directory-width) minmax(0, 1fr)" label="介质管理工作区">
      <WorkspacePane label="打印介质列表" header={<PanelHead title="打印介质" meta={`${allItems.length} 项`} actions={
        <Button size="sm" variant="text" disabled={save.isPending} onClick={() => selectMedia(null)}><Icon name="add" /> 新增</Button>
      } />}>
        {tenantMedia.error && <Alert tone="error">{errorMessage(tenantMedia.error)}</Alert>}
        {allItems.length ? <SelectableList label="打印介质" className="print-config-directory">
          {allItems.map((item) => (
            <ListItemButton plain key={item.id} title={item.mediaName} selected={selectedId === item.id}
              meta={item.heightMm == null ? `${item.widthMm} mm 连续纸` : `${item.widthMm} × ${item.heightMm} mm`} hint={item.mediaName}
              badge={item.scope === 'PLATFORM' ? <StatusBadge tone="info">平台</StatusBadge>
                : item.active === false ? <StatusBadge tone="neutral">停用</StatusBadge> : <StatusBadge tone="success">本院</StatusBadge>}
              disabled={save.isPending} onSelect={() => { if (item.id !== selectedId) selectMedia(item.id) }} />
          ))}
        </SelectableList> : <EmptyState title="暂无打印介质" />}
      </WorkspacePane>

      <WorkspacePane label="介质参数设置" resetScrollKey={selectedId ?? 'new'}
        header={<PanelHead title={selected?.mediaName ?? '新增介质'}
          meta={isPlatformSelected && <StatusBadge tone="info">平台只读</StatusBadge>}
          actions={isPlatformSelected && selected && (
            <Button size="sm" variant="secondary" onClick={() => cloneSelected(selected)}>
              <Icon name="copy" /> 复制为本院介质
            </Button>
          )} />}
        footer={!isPlatformSelected && (
          <div className="print-config-actions ui-form-actions">
            <Button busy={save.isPending} disabled={!form.mediaCode.trim() || !form.mediaName.trim()
              || form.widthMm < 20 || (sheetHeightRequired && (form.heightMm ?? 0) < 20)} onClick={() => save.mutate()}>
              <Icon name="check" /> 保存介质
            </Button>
          </div>
        )}>
        <div className="print-config-stack print-config-measure print-config-measure--media">
          {save.error && <Alert tone="error">{errorMessage(save.error)}</Alert>}
          {feedback && <Alert tone="success" onDismiss={() => setFeedback('')}>{feedback}</Alert>}
          {!selected && (
            <div className="print-media-presets" role="group" aria-label="常用介质尺寸">
              {MEDIA_PRESETS.map(({ label, ...preset }) => (
                <Button key={label} size="sm" variant="secondary" disabled={save.isPending} onClick={() => setForm({
                  ...form, ...preset,
                  dpi: preset.mediaKind === 'SHEET' ? 300 : 203,
                  sensorMode: preset.mediaKind === 'LABEL' ? 'GAP' : 'NONE',
                })}>{label}</Button>
              ))}
            </div>
          )}
          {!isPlatformSelected && (
            <div className="print-config-grid">
              <FormField label="介质名称" required>
                <input value={form.mediaName} disabled={save.isPending} placeholder="如 本院瓶签"
                  onChange={(e) => setForm({ ...form, mediaName: e.target.value })} />
              </FormField>
              {selectedId ? (
                <FormField label="启用状态"><Switch checked={form.active !== false} checkedText="启用" uncheckedText="停用"
                  disabled={save.isPending} onChange={(checked) => setForm({ ...form, active: checked })} /></FormField>
              ) : (
                <FormField label="介质编码" required>
                  <input value={form.mediaCode} disabled={save.isPending}
                    onChange={(e) => setForm({ ...form, mediaCode: e.target.value.toUpperCase() })} />
                </FormField>
              )}
            </div>
          )}

          <section className="print-config-stack" aria-label="尺寸与页面">
            <PanelHead title="尺寸与页面" level="section" className="print-config-subhead" />
            <div className="print-config-grid print-config-grid--media">
              <FormField label="介质类型"><Select value={form.mediaKind} disabled={locked} clearable={false} searchable={false}
                options={[{ value: 'SHEET', label: '标准单张纸' }, { value: 'LABEL', label: '不干胶标签' },
                  { value: 'CONTINUOUS', label: '热敏连续纸' }]}
                onChange={(value) => setForm({ ...form, mediaKind: value as SavePrintMediaProfile['mediaKind'] })} /></FormField>
              <FormField label="打印方向"><Select value={form.orientation} disabled={locked} clearable={false} searchable={false}
                options={[{ value: 'PORTRAIT', label: '纵向' }, { value: 'LANDSCAPE', label: '横向' }]}
                onChange={(value) => setForm({ ...form, orientation: value as SavePrintMediaProfile['orientation'] })} /></FormField>
              <FormField label="宽度 (mm)" required>
                <input type="number" min="20" max="500" step="0.5" value={form.widthMm} disabled={locked}
                  onChange={(e) => setForm({ ...form, widthMm: Number(e.target.value) })} />
              </FormField>
              <FormField label="高度 (mm)" required={sheetHeightRequired}>
                <input type="number" min="20" max="500" step="0.5" value={sheetHeightRequired ? (form.heightMm ?? '') : ''}
                  disabled={locked || !sheetHeightRequired} placeholder={!sheetHeightRequired ? '连续纸' : undefined}
                  onChange={(e) => setForm({ ...form, heightMm: e.target.value ? Number(e.target.value) : null })} />
              </FormField>
            </div>
          </section>

          <section className="print-config-stack" aria-label="边距">
            <PanelHead title="边距 (mm)" level="section" className="print-config-subhead" />
            <div className="print-config-grid print-config-grid--media">
              {([
                ['marginTopMm', '上边距'], ['marginBottomMm', '下边距'], ['marginLeftMm', '左边距'], ['marginRightMm', '右边距'],
              ] as const).map(([key, label]) => (
                <FormField key={key} label={label}><input type="number" min="0" step="0.5" value={form[key]} disabled={locked}
                  onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })} /></FormField>
              ))}
            </div>
          </section>

          <section className="print-config-stack" aria-label="排版与打印参数">
            <PanelHead title="排版与打印参数" level="section" className="print-config-subhead" />
            <div className="print-config-grid print-config-grid--media">
              {([
                ['columns', '排版列数', 1, 20, 1], ['rows', '排版行数', 1, 50, 1],
                ['horizontalGapMm', '横向间距 (mm)', 0, undefined, 0.5], ['verticalGapMm', '纵向间距 (mm)', 0, undefined, 0.5],
                ['dpi', 'DPI', 72, 1200, 1],
              ] as const).map(([key, label, min, max, step]) => (
                <FormField key={key} label={label}><input type="number" min={min} max={max} step={step} value={form[key]} disabled={locked}
                  onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })} /></FormField>
              ))}
              <FormField label="传感模式"><Select value={form.sensorMode} disabled={locked} clearable={false} searchable={false}
                options={[{ value: 'NONE', label: '无传感' }, { value: 'GAP', label: '间隙纸' }, { value: 'BLACK_MARK', label: '黑标纸' }]}
                onChange={(value) => setForm({ ...form, sensorMode: value as SavePrintMediaProfile['sensorMode'] })} /></FormField>
            </div>
          </section>
          {selectedId && (
            <details className="print-config-details" key={selectedId}>
              <summary>技术信息</summary>
              <DescriptionList variant="plain" items={[{ label: '介质编码', value: form.mediaCode }]} />
            </details>
          )}
        </div>
      </WorkspacePane>
    </WorkspaceColumns>
  )
}
