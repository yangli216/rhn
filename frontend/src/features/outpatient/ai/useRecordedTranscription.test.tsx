import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RhnApi } from '../../../shared/rhnApi'
import { useRecordedTranscription } from './useRecordedTranscription'

// Recording length is driven by this fake clock (performance.now), so tests never wait in real time.
let clock = 0
class FakeRecorder {
  static current: FakeRecorder
  static durationMs = 3000
  static isTypeSupported() { return true }
  state: RecordingState = 'inactive'
  mimeType = 'audio/webm'
  ondataavailable?: (event: { data: Blob }) => void
  onstop?: () => void
  onerror?: () => void
  constructor() { FakeRecorder.current = this }
  start() { this.state = 'recording' }
  stop() {
    clock += FakeRecorder.durationMs
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['sound'], { type: this.mimeType }) })
    this.onstop?.()
  }
}

beforeEach(() => {
  clock = 0
  FakeRecorder.durationMs = 3000
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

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

  const setup = (transcribe: ReturnType<typeof vi.fn>, id = '123') => {
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } })
    const onText = vi.fn()
    const onError = vi.fn()
    const api = { clinicalAi: { transcribe } } as unknown as RhnApi
    const hook = renderHook(({ id: current }) => useRecordedTranscription(api, current, onText, onError), { initialProps: { id } })
    return { ...hook, onText, onError }
  }
  const recordOnce = async (result: { current: ReturnType<typeof useRecordedTranscription> }) => {
    await act(async () => { await result.current.toggle() })
    await act(async () => { await result.current.toggle() })
  }

  it('keeps the recording after a network failure and retries with the same audio', async () => {
    const transcribe = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce({ text: '重试成功' })
    const { result, onText, onError } = setup(transcribe)
    await recordOnce(result)
    await waitFor(() => expect(result.current.canRetry).toBe(true))
    expect(onError).toHaveBeenCalledWith('网络连接失败，请检查网络后重试')
    await act(async () => { result.current.retry() })
    await waitFor(() => expect(onText).toHaveBeenCalledWith('重试成功'))
    expect(transcribe).toHaveBeenCalledTimes(2)
    expect(transcribe.mock.calls[1][1]).toBe(transcribe.mock.calls[0][1])
    expect(result.current.canRetry).toBe(false)
  })

  it('keeps server error messages and still allows retry', async () => {
    const transcribe = vi.fn().mockRejectedValue({ code: 'AI_SPEECH_PROVIDER_UNAVAILABLE', message: '语音转写暂时不可用', correlationId: 'c1' })
    const { result, onError } = setup(transcribe)
    await recordOnce(result)
    await waitFor(() => expect(result.current.canRetry).toBe(true))
    expect(onError).toHaveBeenCalledWith('语音转写暂时不可用（关联号：c1）')
  })

  it('drops the retained recording when the encounter changes', async () => {
    const transcribe = vi.fn().mockRejectedValue(new TypeError('offline'))
    const { result, rerender } = setup(transcribe)
    await recordOnce(result)
    await waitFor(() => expect(result.current.canRetry).toBe(true))
    rerender({ id: '456' })
    await waitFor(() => expect(result.current.canRetry).toBe(false))
    await act(async () => { result.current.retry() })
    expect(transcribe).toHaveBeenCalledTimes(1)
  })

  it('does not upload a too-short recording, tells the doctor and keeps nothing to retry', async () => {
    FakeRecorder.durationMs = 400
    const transcribe = vi.fn()
    const { result, onText, onError } = setup(transcribe)
    await recordOnce(result)
    expect(onError).toHaveBeenCalledWith('录音时间太短，请说完整后再试')
    expect(transcribe).not.toHaveBeenCalled()
    expect(onText).not.toHaveBeenCalled()
    expect(result.current.canRetry).toBe(false)
    expect(result.current.state).toBe('idle')
    // The next, long enough recording works as usual.
    FakeRecorder.durationMs = 2500
    transcribe.mockResolvedValue({ text: '再来一次' })
    await recordOnce(result)
    await waitFor(() => expect(onText).toHaveBeenCalledWith('再来一次'))
  })

  it('uploads a recording that is exactly at the minimum length', async () => {
    FakeRecorder.durationMs = 1000
    const transcribe = vi.fn().mockResolvedValue({ text: '刚好一秒' })
    const { result, onText } = setup(transcribe)
    await recordOnce(result)
    await waitFor(() => expect(onText).toHaveBeenCalledWith('刚好一秒'))
  })
})
