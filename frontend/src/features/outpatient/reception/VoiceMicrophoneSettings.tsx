import { useEffect, useState } from 'react'
import { Button, Dialog, FormField, Select, StatusBadge, Switch } from '../../../shared/ui'

export const MICROPHONE_STORAGE_KEY = 'rhn.voice.microphone'
export const AUTO_LISTEN_STORAGE_KEY = 'rhn.voice.autoListen'

export function preferredMicrophone(): string {
  try { return sessionStorage.getItem(MICROPHONE_STORAGE_KEY) ?? '' } catch { return '' }
}

export function preferredAutoListen(): boolean {
  try { return localStorage.getItem(AUTO_LISTEN_STORAGE_KEY) === '1' } catch { return false }
}

export function saveAutoListenPreference(enabled: boolean): void {
  try { localStorage.setItem(AUTO_LISTEN_STORAGE_KEY, enabled ? '1' : '0') } catch { /* Still kept in component state. */ }
}

export function VoiceMicrophoneSettings({
  value,
  onChange,
  active,
  getInputLevel,
  autoListen,
  onAutoListenChange,
}: {
  value: string
  onChange: (value: string) => void
  active: boolean
  getInputLevel: () => number
  autoListen?: boolean
  onAutoListenChange?: (enabled: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [level, setLevel] = useState(0)
  useEffect(() => {
    if (!open) return
    let cancelled = false
    void navigator.mediaDevices?.enumerateDevices().then(items => {
      if (!cancelled) setDevices(items.filter(item => item.kind === 'audioinput'))
    }).catch(() => { if (!cancelled) setDevices([]) })
    const timer = window.setInterval(() => setLevel(Math.round(getInputLevel() * 100)), 200)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [open, getInputLevel])
  return <>
    <Button size="sm" variant="text" onClick={() => setOpen(true)}>麦克风设置</Button>
    {open && <Dialog title="麦克风设置" onClose={() => setOpen(false)} footer={<Button onClick={() => setOpen(false)}>完成</Button>}>
      <FormField label="音频输入设备" hint={active ? '暂停拾音后可切换设备。' : '选定设备后点击顶部“开始拾音”。'}>
        <Select value={value} disabled={active} options={[
          { value: '', label: '使用系统默认麦克风' },
          ...devices.filter(device => device.deviceId !== 'default').map((device, index) => ({
            value: device.deviceId, label: device.label || `麦克风 ${index + 1}`,
          })),
        ]} onChange={device => {
          onChange(device)
          try { sessionStorage.setItem(MICROPHONE_STORAGE_KEY, device) } catch { /* Still selected for this capture. */ }
        }} />
      </FormField>
      {onAutoListenChange && (
        <FormField label="默认拾音" hint="开启后，每次进入语音接诊模式将自动开始拾音。">
          <Switch
            size="sm"
            checked={Boolean(autoListen)}
            onChange={onAutoListenChange}
            label="进入自动拾音"
          />
        </FormField>
      )}
      <StatusBadge tone={active ? 'info' : 'neutral'}>{active ? `输入电平 ${level}%` : '拾音未启动'}</StatusBadge>
    </Dialog>}
  </>
}
