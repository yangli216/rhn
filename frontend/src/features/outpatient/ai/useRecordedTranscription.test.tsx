import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RhnApi } from '../../../shared/rhnApi'
import { useRecordedTranscription } from './useRecordedTranscription'

class FakeRecorder {
  static current: FakeRecorder
  static isTypeSupported() { return true }
  state: RecordingState = 'inactive'
  mimeType = 'audio/webm'
  ondataavailable?: (event: { data: Blob }) => void
  onstop?: () => void
  onerror?: () => void
  constructor() { FakeRecorder.current = this }
  start() { this.state = 'recording' }
  stop() {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['sound'], { type: this.mimeType }) })
    this.onstop?.()
  }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('recorded transcription', () => {
  it('uploads the recording for its encounter and releases the microphone', async () => {
    const stop = vi.fn()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) } })
    const transcribe = vi.fn().mockResolvedValue({ text: '咳嗽三天' })
    const onText = vi.fn()
    const api = { clinicalAi: { transcribe } } as unknown as RhnApi
    const { result } = renderHook(() => useRecordedTranscription(api, '123', onText, vi.fn()))
    await act(async () => { await result.current.toggle() })
    expect(result.current.state).toBe('recording')
    await act(async () => { await result.current.toggle() })
    await waitFor(() => expect(onText).toHaveBeenCalledWith('咳嗽三天'))
    expect(transcribe).toHaveBeenCalledWith('123', expect.any(Blob))
    expect(stop).toHaveBeenCalled()
    expect(result.current.state).toBe('idle')
  })

  it('reports a denied microphone without uploading audio', async () => {
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockRejectedValue(new Error('denied')) } })
    const transcribe = vi.fn()
    const onError = vi.fn()
    const api = { clinicalAi: { transcribe } } as unknown as RhnApi
    const { result } = renderHook(() => useRecordedTranscription(api, '123', vi.fn(), onError))
    await act(async () => { await result.current.toggle() })
    expect(onError).toHaveBeenCalledWith('无法启动录音，请检查麦克风权限及浏览器支持。')
    expect(transcribe).not.toHaveBeenCalled()
    expect(result.current.state).toBe('idle')
  })

  it('discards a late transcription after the encounter changes', async () => {
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } })
    let resolve!: (value: { text: string }) => void
    const transcribe = vi.fn().mockReturnValue(new Promise((done) => { resolve = done }))
    const onText = vi.fn()
    const api = { clinicalAi: { transcribe } } as unknown as RhnApi
    const { result, rerender } = renderHook(({ id }) => useRecordedTranscription(api, id, onText, vi.fn()), { initialProps: { id: '123' } })
    await act(async () => { await result.current.toggle(); await result.current.toggle() })
    rerender({ id: '456' })
    await act(async () => { resolve({ text: '旧患者' }) })
    expect(onText).not.toHaveBeenCalled()
  })
})
