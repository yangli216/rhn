import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VoiceMicrophoneSettings, preferredMicrophone } from './VoiceMicrophoneSettings'

afterEach(() => {
  vi.unstubAllGlobals()
  sessionStorage.removeItem('rhn.voice.microphone')
  localStorage.removeItem('rhn.voice.autoListen')
})

describe('voice microphone selection', () => {
  it('shows available inputs and remembers an explicit device without changing the system default', async () => {
    vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices: vi.fn().mockResolvedValue([
      { kind: 'audioinput', deviceId: 'internal', label: '内置麦克风' },
      { kind: 'audioinput', deviceId: 'line-in', label: '线路输入' },
      { kind: 'audiooutput', deviceId: 'speaker', label: '扬声器' },
    ]) } })
    const onChange = vi.fn()
    const onAutoListenChange = vi.fn()
    render(
      <VoiceMicrophoneSettings
        value=""
        onChange={onChange}
        active={false}
        getInputLevel={() => 0}
        autoListen={false}
        onAutoListenChange={onAutoListenChange}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '麦克风设置' }))
    await waitFor(() => expect(navigator.mediaDevices.enumerateDevices).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('switch', { name: '进入自动拾音' }))
    expect(onAutoListenChange).toHaveBeenCalledWith(true)
    fireEvent.click(screen.getByRole('combobox', { name: '音频输入设备' }))
    fireEvent.click(await screen.findByRole('option', { name: '内置麦克风' }))
    expect(onChange).toHaveBeenCalledWith('internal')
    expect(preferredMicrophone()).toBe('internal')
    expect(screen.queryByRole('option', { name: '扬声器' })).not.toBeInTheDocument()
    expect(screen.getByText('拾音未启动')).toBeInTheDocument()
  })
})
