import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  ClinicalPrintDevice, PrintAdministrationCatalog, RhnApi, RoutedPrintDocumentType, SaveClinicalPrintDevice,
} from '../../shared/rhnApi'
import { errorMessage } from '../../shared/rhnApi'
import { Alert, Button, DescriptionList, EmptyState, FormField, Icon, ListItemButton, LoadingState, PanelHead, Select, SelectableList, StatusBadge, Switch } from '../../shared/ui'
import { WorkspaceColumns, WorkspacePane } from '../../shared/ui/templates/PageTemplates'

const EMPTY_DEVICE: SaveClinicalPrintDevice = {
  expectedRevision: 0, deviceCode: '', deviceName: '', channel: 'LOCAL_BRIDGE', outputLanguage: 'PDF',
  queueName: '', capabilitiesJson: '{}', status: 'ACTIVE',
}

export function PrintDeviceManagement({ api, catalog }: { api: RhnApi; catalog: PrintAdministrationCatalog }) {
  const queryClient = useQueryClient()
  const management = useQuery({
    queryKey: ['clinical-print-device-management'], queryFn: api.printing.clinicalPrintDeviceManagement,
  })
  const [selectedId, setSelectedId] = useState<string | null>()
  const [form, setForm] = useState<SaveClinicalPrintDevice>(EMPTY_DEVICE)
  const [documentType, setDocumentType] = useState<RoutedPrintDocumentType>('INFUSION_LABEL')
  const [mediaProfileId, setMediaProfileId] = useState('')
  const [routeDeviceId, setRouteDeviceId] = useState('')
  const [deviceFeedback, setDeviceFeedback] = useState('')
  const [routeFeedback, setRouteFeedback] = useState('')

  const devices = management.data?.devices ?? []
  const bindings = management.data?.bindings ?? []
  const selected = selectedId === undefined ? devices[0] : devices.find((item) => item.id === selectedId)
  const editingId = selected?.id
  const desktop = form.channel === 'DESKTOP_LINK'
  const loadedKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (!selected) {
      loadedKeyRef.current = null
      return
    }
    const key = `${selected.id}:${selected.revision}`
    if (loadedKeyRef.current === key) return
    loadedKeyRef.current = key
    setForm({
      expectedRevision: selected.revision, deviceCode: selected.deviceCode, deviceName: selected.deviceName,
      channel: selected.channel, outputLanguage: selected.outputLanguage, queueName: selected.queueName ?? '',
      capabilitiesJson: selected.capabilitiesJson ?? '{}', status: selected.status ?? 'ACTIVE',
    })
  }, [selected])

  const documentOptions = useMemo(() => catalog.documentDefinitions
    .filter((value) => ['CLINICAL_DOCUMENT', 'PRESCRIPTION', 'APPLICATION', 'CARD', 'LABEL', 'LIST'].includes(value.category))
    .map((value) => ({ value: value.documentType, label: value.documentName })), [catalog])
  const mediaOptions = catalog.mediaProfiles.map((value) => ({ value: value.id, label: value.mediaName,
    secondaryText: value.heightMm == null ? `${value.widthMm} mm 连续纸` : `${value.widthMm} × ${value.heightMm} mm` }))
  const selectedMedia = catalog.mediaProfiles.find((value) => value.id === mediaProfileId)
  const activeDevices = devices.filter((value) => value.id && value.status !== 'INACTIVE'
    && supportsMedia(value, selectedMedia?.mediaCode))
  const route = bindings.find((value) => value.documentType === documentType
    && value.mediaProfileId === mediaProfileId)
  useEffect(() => {
    setRouteDeviceId(route?.deviceId ?? '')
  }, [route?.id, route?.revision, documentType, mediaProfileId])

  const refresh = async () => queryClient.invalidateQueries({ queryKey: ['clinical-print-device-management'] })
  const saveDevice = useMutation({
    mutationFn: () => editingId
      ? api.printing.updateClinicalPrintDevice(editingId, form)
      : api.printing.createClinicalPrintDevice(form),
    onSuccess: async (value) => {
      setSelectedId(value.id ?? null)
      setDeviceFeedback(editingId ? '设备配置已更新' : '打印设备已新增')
      await refresh()
    },
  })
  const saveRoute = useMutation({
    mutationFn: () => api.printing.bindClinicalPrintDevice({
      expectedRevision: route?.revision ?? 0, documentType, mediaProfileId, deviceId: routeDeviceId,
    }),
    onSuccess: async () => {
      setRouteFeedback('默认打印路由已生效')
      await refresh()
    },
  })
  function chooseDevice(id: string | null) {
    if (id === editingId) return
    setSelectedId(id)
    if (id === null) setForm(EMPTY_DEVICE)
    setDeviceFeedback('')
    saveDevice.reset()
  }

  function selectRoute(document: RoutedPrintDocumentType, mediaId: string) {
    setDocumentType(document)
    setMediaProfileId(mediaId)
    setRouteFeedback('')
    saveRoute.reset()
  }

  if (management.isPending) return <LoadingState label="正在加载打印设备与路由…" />
  if (management.error) return <Alert tone="error">{errorMessage(management.error)}</Alert>

  const statusField = (
    <FormField label="启用状态">
      <Switch checked={form.status === 'ACTIVE'} checkedText="启用" uncheckedText="停用"
        disabled={saveDevice.isPending} onChange={(checked) => setForm({ ...form, status: checked ? 'ACTIVE' : 'INACTIVE' })} />
    </FormField>
  )

  return (
    <WorkspaceColumns className="print-config-workspace" columns="var(--print-config-directory-width) minmax(0, 1.4fr) minmax(17rem, 1fr)" label="设备与路由工作区">
      <WorkspacePane label="打印设备列表" header={<PanelHead title="打印设备" meta={`${devices.length} 台`} actions={
        <Button size="sm" variant="text" disabled={saveDevice.isPending} onClick={() => chooseDevice(null)}>
          <Icon name="add" /> 新增
        </Button>
      } />}>
        {devices.length ? <SelectableList label="打印设备" className="print-config-directory">
          {devices.map((device) => (
            <ListItemButton plain key={device.id} title={device.deviceName}
              meta={channelLabel(device.channel)} hint={device.deviceName}
              selected={editingId === device.id} disabled={!device.id || saveDevice.isPending}
              badge={device.status === 'INACTIVE' ? <StatusBadge tone="neutral">停用</StatusBadge>
                : device.channel !== 'LOCAL_BRIDGE' ? <StatusBadge tone="success">可用</StatusBadge>
                  : isOnline(device) ? <StatusBadge tone="success">在线</StatusBadge> : <StatusBadge tone="warning">未连接</StatusBadge>}
              onSelect={() => chooseDevice(device.id ?? null)} />
          ))}
        </SelectableList> : <EmptyState icon="print" title="暂无打印设备" />}
      </WorkspacePane>

      <WorkspacePane label="设备配置" key={editingId ?? 'new'}
        header={<PanelHead title={editingId ? '设备配置' : '新增设备'} meta={selected?.deviceName} />}
        footer={<div className="print-config-actions ui-form-actions">
          <Button busy={saveDevice.isPending}
            disabled={!form.deviceCode.trim() || !form.deviceName.trim() || (desktop && !form.queueName?.trim())}
            onClick={() => saveDevice.mutate()}><Icon name="check" /> 保存设备</Button>
        </div>}>
        <div className="print-config-stack print-config-measure">
          {saveDevice.error && <Alert tone="error">{errorMessage(saveDevice.error)}</Alert>}
          {deviceFeedback && <Alert tone="success" onDismiss={() => setDeviceFeedback('')}>{deviceFeedback}</Alert>}
          <div className="print-config-grid">
            <FormField label="设备名称" required><input value={form.deviceName} disabled={saveDevice.isPending}
              onChange={(event) => setForm({ ...form, deviceName: event.target.value })} /></FormField>
            {editingId ? statusField : (
              <FormField label="设备编码" required><input value={form.deviceCode} disabled={saveDevice.isPending}
                onChange={(event) => setForm({ ...form, deviceCode: event.target.value.toUpperCase() })} /></FormField>
            )}
            <FormField label="连接通道"><Select value={form.channel} clearable={false} searchable={false} disabled={saveDevice.isPending}
              options={[{ value: 'BROWSER_PDF', label: '浏览器 PDF' }, { value: 'LOCAL_BRIDGE', label: '本地打印桥' },
                { value: 'DESKTOP_LINK', label: 'RHN Link 工作站' }]}
              onChange={(value) => setForm({ ...form, channel: value as SaveClinicalPrintDevice['channel'],
                outputLanguage: value === 'LOCAL_BRIDGE' ? form.outputLanguage : 'PDF' })} /></FormField>
            <FormField label="输出语言"><Select value={form.outputLanguage} clearable={false} searchable={false} disabled={saveDevice.isPending}
              options={['PDF', 'ZPL', 'TSPL', 'ESC_POS'].map((value) => ({ value, label: value }))}
              onChange={(value) => setForm({ ...form, outputLanguage: value as SaveClinicalPrintDevice['outputLanguage'] })} /></FormField>
            <FormField label={desktop ? '系统打印机名称' : '系统队列名'} required={desktop}
              hint={desktop ? '与工作站 Windows 打印机设置中的名称一致' : undefined}>
              <input value={form.queueName} placeholder={desktop ? '如 处方打印机' : '如 Zebra-ZD421'} maxLength={200}
                disabled={saveDevice.isPending} onChange={(event) => setForm({ ...form, queueName: event.target.value })} />
            </FormField>
            {!editingId && statusField}
          </div>
          <details className="print-config-details">
            <summary>高级设置</summary>
            <div className="print-config-stack">
              {editingId && <DescriptionList variant="plain" items={[{ label: '设备编码', value: form.deviceCode }]} />}
              <FormField label="设备能力 JSON"><textarea rows={5} spellCheck={false} value={form.capabilitiesJson}
                disabled={saveDevice.isPending} onChange={(event) => setForm({ ...form, capabilitiesJson: event.target.value })} /></FormField>
            </div>
          </details>
        </div>
      </WorkspacePane>

      <WorkspacePane label="默认打印路由"
        header={<PanelHead title="默认路由" />}
        footer={<div className="print-config-actions ui-form-actions">
          <Button busy={saveRoute.isPending} disabled={!mediaProfileId || !activeDevices.some((device) => device.id === routeDeviceId)}
            onClick={() => saveRoute.mutate()}><Icon name="check" /> 保存默认路由</Button>
        </div>}>
        <div className="print-config-stack">
          {saveRoute.error && <Alert tone="error">{errorMessage(saveRoute.error)}</Alert>}
          {routeFeedback && <Alert tone="success" onDismiss={() => setRouteFeedback('')}>{routeFeedback}</Alert>}
          <div className="print-config-grid">
            <FormField label="单据类型"><Select value={documentType} clearable={false} disabled={saveRoute.isPending}
              options={documentOptions} onChange={(value) => selectRoute(value as RoutedPrintDocumentType, mediaProfileId)} /></FormField>
            <FormField label="打印介质"><Select value={mediaProfileId} clearable={false} disabled={saveRoute.isPending}
              options={mediaOptions} onChange={(value) => selectRoute(documentType, value)} /></FormField>
          </div>
          <FormField label="默认设备"><Select value={routeDeviceId} clearable={false}
            disabled={saveRoute.isPending || !mediaProfileId || !activeDevices.length}
            placeholder={!mediaProfileId ? '先选择打印介质' : !activeDevices.length ? '暂无适配设备' : '选择设备'}
            options={activeDevices.map((value) => ({ value: value.id ?? '', label: value.deviceName,
              secondaryText: channelLabel(value.channel) }))} onChange={setRouteDeviceId} /></FormField>
          <div>
            <PanelHead title="已配置路由" level="section" className="print-config-subhead" meta={`${bindings.length} 项`} />
            {bindings.length ? <SelectableList label="已配置路由" className="print-config-directory">
              {bindings.map((binding) => {
                const document = catalog.documentDefinitions.find((value) => value.documentType === binding.documentType)
                const media = catalog.mediaProfiles.find((value) => value.id === binding.mediaProfileId)
                const device = devices.find((value) => value.id === binding.deviceId)
                const routeLabel = `${media?.mediaName ?? '未知介质'} → ${device?.deviceName ?? '未知设备'}`
                return <ListItemButton plain key={binding.id} title={document?.documentName ?? '未知单据'}
                  meta={routeLabel} hint={routeLabel}
                  selected={route?.id === binding.id} disabled={saveRoute.isPending}
                  onSelect={() => selectRoute(binding.documentType, binding.mediaProfileId)} />
              })}
            </SelectableList> : <EmptyState title="暂无默认路由" />}
          </div>
        </div>
      </WorkspacePane>
    </WorkspaceColumns>
  )
}

function channelLabel(value: ClinicalPrintDevice['channel']) {
  return value === 'LOCAL_BRIDGE' ? '本地打印桥' : value === 'DESKTOP_LINK' ? 'RHN Link 工作站' : '浏览器 PDF'
}

/** 只有本地打印桥有心跳；浏览器与工作站打印在操作员所在终端执行，不做在线判断。 */
function isOnline(value: ClinicalPrintDevice) {
  if (value.channel !== 'LOCAL_BRIDGE') return true
  if (!value.lastSeenAt) return false
  return Date.now() - new Date(value.lastSeenAt).getTime() < 120_000
}

function supportsMedia(value: ClinicalPrintDevice, mediaCode?: string) {
  if (!mediaCode) return true
  try {
    const codes = (JSON.parse(value.capabilitiesJson || '{}') as { mediaCodes?: unknown }).mediaCodes
    return !Array.isArray(codes) || codes.length === 0 || codes.includes(mediaCode)
  } catch {
    return false
  }
}
