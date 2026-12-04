import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import VoiceReceptionReplayPanel from './VoiceReceptionReplayPanel'

afterEach(() => { vi.unstubAllGlobals() })

it('loads the bundled audio, auto-closes dialog on start, and supports inline pause, continue, restart, and stop', async () => {
  const close = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('AudioContext', class {
    close = close
    decodeAudioData = vi.fn().mockResolvedValue({ length: 32000, sampleRate: 16000, numberOfChannels: 1,
      getChannelData: () => new Float32Array(32000).fill(0.25) })
  })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }))
  let pos = 0.8
  const onStart = vi.fn().mockResolvedValue(undefined), onPause = vi.fn(), onStop = vi.fn(), onToggleMute = vi.fn(), getPosition = () => pos
  const props = { state: 'idle' as const, source: null, disabled: false, onStart, onPause, onStop, getPosition, muted: false, onToggleMute }
  const { rerender } = render(<VoiceReceptionReplayPanel {...props} />)
  fireEvent.click(screen.getByRole('button', { name: '录音回放（开发）' }))
  expect(screen.getByRole('dialog', { name: '录音回放（开发）' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '使用门诊示例' }))
  await waitFor(() => expect(screen.getByRole('button', { name: '开始回放' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: '开始回放' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(onStart.mock.calls[0][0]).toEqual(new Int16Array(32000).fill(8191))
  expect(onStart.mock.calls[0][1]).toBe(0)
  rerender(<VoiceReceptionReplayPanel {...props} state="recording" source="replay" />)
  expect(screen.getByTestId('voice-replay-inline')).toBeInTheDocument()
  expect(screen.getByText('00:00/00:02')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '静音' }))
  expect(onToggleMute).toHaveBeenCalledOnce()
  rerender(<VoiceReceptionReplayPanel {...props} state="recording" source="replay" muted />)
  expect(screen.getByRole('button', { name: '取消静音' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '暂停' }))
  expect(onPause).toHaveBeenCalledOnce()
  rerender(<VoiceReceptionReplayPanel {...props} state="finishing" source="replay" />)
  expect(screen.getByRole('button', { name: '暂停' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '终止' })).toBeEnabled()
  rerender(<VoiceReceptionReplayPanel {...props} />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '继续' })) })
  expect(onStart.mock.calls[1][1]).toBe(0.8)
  rerender(<VoiceReceptionReplayPanel {...props} state="recording" source="replay" />)
  fireEvent.click(screen.getByRole('button', { name: '终止' }))
  expect(onStop).toHaveBeenCalledOnce()
  rerender(<VoiceReceptionReplayPanel {...props} />)
  expect(screen.queryByTestId('voice-replay-inline')).toBeNull()
  pos = 0
  fireEvent.click(screen.getByRole('button', { name: '录音回放（开发）' }))
  expect(screen.getByText('00:00 / 00:02')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '重新播放' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(onStart.mock.calls[2][1]).toBe(0)
  expect(close).toHaveBeenCalledOnce()
})

it('supports uploading an audio file from the styled upload zone', async () => {
  const close = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('AudioContext', class {
    close = close
    decodeAudioData = vi.fn().mockResolvedValue({ length: 16000, sampleRate: 16000, numberOfChannels: 1,
      getChannelData: () => new Float32Array(16000).fill(0.1) })
  })
  render(<VoiceReceptionReplayPanel state="idle" source={null} disabled={false} onStart={vi.fn().mockResolvedValue(undefined)} onPause={vi.fn()} getPosition={() => 0} />)
  fireEvent.click(screen.getByRole('button', { name: '录音回放（开发）' }))
  fireEvent.change(screen.getByLabelText('测试录音文件'), { target: { files: [new File(['wav'], 'patient-visit.wav', { type: 'audio/wav' })] } })
  expect((await screen.findAllByText('patient-visit.wav')).length).toBeGreaterThanOrEqual(1)
  expect(screen.getByRole('button', { name: '开始回放' })).toBeEnabled()
})

it('keeps a decode failure recoverable without starting ASR', async () => {
  vi.stubGlobal('AudioContext', class {
    close = vi.fn().mockResolvedValue(undefined)
    decodeAudioData = vi.fn().mockRejectedValue(new Error('invalid file'))
  })
  const onStart = vi.fn()
  render(<VoiceReceptionReplayPanel state="idle" source={null} disabled={false} onStart={onStart} onPause={vi.fn()} getPosition={() => 0} />)
  fireEvent.click(screen.getByRole('button', { name: '录音回放（开发）' }))
  fireEvent.change(screen.getByLabelText('测试录音文件'), { target: { files: [new File(['invalid'], 'invalid.wav')] } })
  expect(await screen.findByText('无法读取这段录音，请选择有效的 WAV 或浏览器支持的音频文件。')).toBeVisible()
  expect(screen.getByRole('button', { name: '开始回放' })).toBeDisabled()
  expect(onStart).not.toHaveBeenCalled()
})
