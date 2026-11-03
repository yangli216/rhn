import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RhnApi } from '../../../shared/rhnApi'
import { useBailianRealtimeSpeech } from './useBailianRealtimeSpeech'
class FakeAudioContext { static processor: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; onaudioprocess?: (event: unknown) => void }; sampleRate = 16000; destination = {}; createMediaStreamSource() { return { connect: vi.fn() } }; createScriptProcessor() { FakeAudioContext.processor = { connect: vi.fn(), disconnect: vi.fn() }; return FakeAudioContext.processor }; close() { return Promise.resolve() } }
afterEach(() => { vi.unstubAllGlobals() })
describe('百炼实时语音', () => {
  it('streams microphone PCM, displays results, and finishes', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    const stop = vi.fn()
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) } })
    const realtimeSpeechAudio = vi.fn().mockResolvedValueOnce({ events: [{ type: 'ready', text: '', sentenceEnd: false }], closed: false })
      .mockResolvedValueOnce({ events: [{ type: 'text', text: '咳嗽', sentenceEnd: true }], closed: false })
      .mockResolvedValue({ events: [{ type: 'finished', text: '', sentenceEnd: true }], closed: true })
    const api = { clinicalAi: { startRealtimeSpeech: vi.fn().mockResolvedValue({ sessionId: 's' }),
      realtimeSpeechAudio, cancelRealtimeSpeech: vi.fn().mockResolvedValue(undefined) } } as unknown as RhnApi
    const onText = vi.fn()
    const { result } = renderHook(() => useBailianRealtimeSpeech(api, '1', onText, vi.fn()))
    await act(async () => { await result.current.toggle() })
    await waitFor(() => expect(result.current.state).toBe('recording'))
    act(() => FakeAudioContext.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array([0, 0.5, -0.5]) } }))
    await waitFor(() => expect(onText).toHaveBeenCalledWith('咳嗽', true))
    expect(realtimeSpeechAudio.mock.calls[1][2]).not.toBe('')
    await act(async () => { await result.current.toggle() })
    await waitFor(() => expect(result.current.state).toBe('idle'))
    expect(realtimeSpeechAudio.mock.calls.at(-1)?.[3]).toBe(true)
    expect(stop).toHaveBeenCalled()
  })
  it('closes the session and discards a late response after changing encounter', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } })
    let resolve!: (value: { events: { type: string; text: string; sentenceEnd: boolean }[]; closed: boolean }) => void
    const realtimeSpeechAudio = vi.fn().mockReturnValue(new Promise((done) => { resolve = done }))
    const cancelRealtimeSpeech = vi.fn().mockResolvedValue(undefined)
    const api = { clinicalAi: { startRealtimeSpeech: vi.fn().mockResolvedValue({ sessionId: 'session' }), realtimeSpeechAudio, cancelRealtimeSpeech } } as unknown as RhnApi
    const onText = vi.fn()
    const { result, rerender } = renderHook(({ id }) => useBailianRealtimeSpeech(api, id, onText, vi.fn()), { initialProps: { id: '1' } })
    await act(async () => { await result.current.toggle() })
    await waitFor(() => expect(realtimeSpeechAudio).toHaveBeenCalled())
    rerender({ id: '2' })
    await act(async () => { resolve({ events: [{ type: 'text', text: '旧患者', sentenceEnd: true }], closed: false }) })
    expect(onText).not.toHaveBeenCalled()
    expect(cancelRealtimeSpeech).toHaveBeenCalledWith('1', 'session')
  })
  it('reports upstream disconnect and closes the session', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } })
    const cancelRealtimeSpeech = vi.fn().mockResolvedValue(undefined)
    const api = { clinicalAi: { startRealtimeSpeech: vi.fn().mockResolvedValue({ sessionId: 's' }),
      realtimeSpeechAudio: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')), cancelRealtimeSpeech } } as unknown as RhnApi
    const onError = vi.fn()
    const { result } = renderHook(() => useBailianRealtimeSpeech(api, '1', vi.fn(), onError))
    await act(async () => { await result.current.toggle() })
    await waitFor(() => expect(onError).toHaveBeenCalledWith('实时语音连接中断，请检查网络后重试。'))
    expect(cancelRealtimeSpeech).toHaveBeenCalledWith('1', 's')
    expect(result.current.state).toBe('idle')
  })
})
