import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RhnApi } from '../../../shared/rhnApi'
import { isVoiceReplayEnabled, useBailianRealtimeSpeech } from './useBailianRealtimeSpeech'
class FakeAudioContext { static processor: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; onaudioprocess?: (event: unknown) => void }; sampleRate = 16000; destination = {}; createMediaStreamSource() { return { connect: vi.fn() } }; createScriptProcessor() { FakeAudioContext.processor = { connect: vi.fn(), disconnect: vi.fn() }; return FakeAudioContext.processor }; close() { return Promise.resolve() } }
beforeEach(() => { vi.stubGlobal('WebSocket', undefined) })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks() })
describe('百炼实时语音', () => {
  it('replays at real time, pauses at an exact sample, resumes and drains the final PCM without microphone capture', async () => {
    vi.useFakeTimers()
    vi.spyOn(performance, 'now').mockImplementation(() => Date.now())
    const getUserMedia = vi.fn()
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    const realtimeSpeechAudio = vi.fn().mockImplementation(async (_encounter, _id, _pcm, finish) => ({
      events: [{ type: 'ready' }], closed: finish,
    }))
    const startRealtimeSpeech = vi.fn().mockResolvedValue({ sessionId: 's' })
    const api = { clinicalAi: { startRealtimeSpeech, realtimeSpeechAudio,
      cancelRealtimeSpeech: vi.fn().mockResolvedValue(undefined) } } as unknown as RhnApi
    const onError = vi.fn()
    const audio = Int16Array.from({ length: 16037 }, (_, i) => i - 8000)
    const { result, unmount } = renderHook(() => useBailianRealtimeSpeech(api, '1', vi.fn(), onError))
    await act(async () => { await result.current.startReplay(audio); await vi.advanceTimersByTimeAsync(400) })
    const pausedAt = result.current.getReplayPosition()
    expect(pausedAt).toBe(0.4)
    await act(async () => { result.current.pause(); await vi.advanceTimersByTimeAsync(800) })
    expect(result.current.state).toBe('idle')
    expect(result.current.getReplayPosition()).toBe(pausedAt)
    await act(async () => { await result.current.startReplay(audio, pausedAt); await vi.advanceTimersByTimeAsync(1200) })
    const samples = realtimeSpeechAudio.mock.calls.flatMap(call => {
      const bytes = Uint8Array.from(atob(call[2] as string), char => char.charCodeAt(0))
      expect(bytes.length).toBeLessThanOrEqual(32000)
      return [...new Int16Array(bytes.buffer)]
    })
    expect(samples).toEqual([...audio])
    expect(result.current.state).toBe('idle')
    expect(result.current.getReplayPosition()).toBe(audio.length / 16000)
    expect(startRealtimeSpeech).toHaveBeenCalledTimes(2)
    expect(realtimeSpeechAudio.mock.calls.filter(call => call[3])).toHaveLength(2)
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    unmount()
  })
  it('restarting cancels the previous replay and ignores its late transcript', async () => {
    let resolve!: (value: unknown) => void
    const realtimeSpeechAudio = vi.fn().mockReturnValueOnce(new Promise(done => { resolve = done }))
      .mockResolvedValue({ events: [{ type: 'ready' }], closed: false })
    const cancelRealtimeSpeech = vi.fn().mockResolvedValue(undefined)
    const api = { clinicalAi: { startRealtimeSpeech: vi.fn().mockResolvedValueOnce({ sessionId: 'old' })
      .mockResolvedValue({ sessionId: 'new' }), realtimeSpeechAudio, cancelRealtimeSpeech } } as unknown as RhnApi
    const onText = vi.fn()
    const { result, unmount } = renderHook(() => useBailianRealtimeSpeech(api, '1', onText, vi.fn()))
    await act(async () => { await result.current.startReplay(new Int16Array(16000), 0.5) })
    await act(async () => { await result.current.startReplay(new Int16Array(16000), 0) })
    await act(async () => { resolve({ events: [{ type: 'text', text: '旧回放', sentenceEnd: true }], closed: false }) })
    expect(cancelRealtimeSpeech).toHaveBeenCalledWith('1', 'old')
    expect(result.current.getReplayPosition()).toBe(0)
    expect(onText).not.toHaveBeenCalledWith('旧回放', true)
    unmount()
  })
  it('captures the explicitly selected microphone and reports real input level', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] })
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    const api = { clinicalAi: { startRealtimeSpeech: vi.fn().mockResolvedValue({ sessionId: 's' }),
      realtimeSpeechAudio: vi.fn().mockResolvedValue({ events: [{ type: 'ready' }], closed: false }),
      cancelRealtimeSpeech: vi.fn().mockResolvedValue(undefined) } } as unknown as RhnApi
    const { result, unmount } = renderHook(() => useBailianRealtimeSpeech(api, '1', vi.fn(), vi.fn(), 'internal-microphone'))
    await act(async () => { await result.current.toggle() })
    await waitFor(() => expect(result.current.state).toBe('recording'))
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'internal-microphone' } } })
    act(() => FakeAudioContext.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array([0, 0.25, -0.5]) } }))
    expect(result.current.getInputLevel()).toBe(0.5)
    await act(async () => { await result.current.toggle() })
    expect(result.current.getInputLevel()).toBe(0)
    unmount()
  })
  it('batches queued audio within the server limit and preserves PCM order while draining', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('AudioContext', FakeAudioContext)
      vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } })
      const realtimeSpeechAudio = vi.fn().mockResolvedValueOnce({ events: [{ type: 'ready' }], closed: false })
        .mockResolvedValue({ events: [], closed: false })
      const api = { clinicalAi: { startRealtimeSpeech: vi.fn().mockResolvedValue({ sessionId: 's' }), realtimeSpeechAudio,
        cancelRealtimeSpeech: vi.fn().mockResolvedValue(undefined) } } as unknown as RhnApi
      const onError = vi.fn()
      const { result, unmount } = renderHook(() => useBailianRealtimeSpeech(api, '1', vi.fn(), onError))
      await act(async () => { await result.current.toggle() })
      expect(result.current.state).toBe('recording')
      act(() => {
        for (const value of [0.25, 0.5, -0.5, -0.25, 0.75]) {
          FakeAudioContext.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(4096).fill(value) } })
        }
      })
      await act(async () => { await result.current.toggle(); await vi.advanceTimersByTimeAsync(500) })
      const chunks = realtimeSpeechAudio.mock.calls.map(call => Uint8Array.from(atob(call[2] as string), char => char.charCodeAt(0)))
        .filter(bytes => bytes.length > 0)
      expect(chunks.map(chunk => chunk.length)).toEqual([32000, 8960])
      const samples = chunks.flatMap(chunk => [...new Int16Array(chunk.buffer)])
      expect(samples).toHaveLength(4096 * 5)
      expect([samples[0], samples[4096], samples[8192], samples[12288], samples[16384]])
        .toEqual([8191, 16383, -16384, -8192, 24575])
      expect(realtimeSpeechAudio.mock.calls.some(call => call[3] === true)).toBe(true)
      expect(onError).not.toHaveBeenCalled()
      unmount()
    } finally { vi.useRealTimers() }
  })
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
  it('stops replay immediately, cancels ASR session, and resets replay position', async () => {
    vi.useFakeTimers()
    vi.spyOn(performance, 'now').mockImplementation(() => Date.now())
    const cancelRealtimeSpeech = vi.fn().mockResolvedValue(undefined)
    const api = { clinicalAi: {
      startRealtimeSpeech: vi.fn().mockResolvedValue({ sessionId: 's-stop' }),
      realtimeSpeechAudio: vi.fn().mockResolvedValue({ events: [{ type: 'ready' }], closed: false }),
      cancelRealtimeSpeech,
    } } as unknown as RhnApi
    const audio = Int16Array.from({ length: 16000 }, (_, i) => i)
    const { result, unmount } = renderHook(() => useBailianRealtimeSpeech(api, '1', vi.fn(), vi.fn()))
    await act(async () => { await result.current.startReplay(audio); await vi.advanceTimersByTimeAsync(400) })
    expect(result.current.state).toBe('recording')
    expect(result.current.getReplayPosition()).toBe(0.4)
    act(() => { result.current.stop() })
    expect(result.current.state).toBe('idle')
    expect(result.current.getReplayPosition()).toBe(0)
    expect(cancelRealtimeSpeech).toHaveBeenCalledWith('1', 's-stop')
    unmount()
  })
  it('plays audio via Web Audio during replay, supports mute toggle, and stops audio on pause/stop', async () => {
    const startSource = vi.fn()
    const stopSource = vi.fn()
    const disconnectSource = vi.fn()
    const disconnectGain = vi.fn()
    const gainNode = { gain: { value: 1 }, connect: vi.fn(), disconnect: disconnectGain }
    const sourceNode = { buffer: null as unknown, connect: vi.fn(), start: startSource, stop: stopSource, disconnect: disconnectSource }
    const channel = new Float32Array(16000)
    vi.stubGlobal('AudioContext', class {
      state = 'running'
      destination = {}
      resume = vi.fn().mockResolvedValue(undefined)
      close = vi.fn().mockResolvedValue(undefined)
      createBuffer = vi.fn().mockReturnValue({ getChannelData: () => channel })
      createGain = vi.fn().mockReturnValue(gainNode)
      createBufferSource = vi.fn().mockReturnValue(sourceNode)
    })
    const api = { clinicalAi: {
      startRealtimeSpeech: vi.fn().mockResolvedValue({ sessionId: 's-audio' }),
      realtimeSpeechAudio: vi.fn().mockResolvedValue({ events: [{ type: 'ready' }], closed: false }),
      cancelRealtimeSpeech: vi.fn().mockResolvedValue(undefined),
    } } as unknown as RhnApi
    const audio = Int16Array.from({ length: 16000 }, (_, i) => (i % 2 === 0 ? 16384 : -16384))
    const { result, unmount } = renderHook(() => useBailianRealtimeSpeech(api, '1', vi.fn(), vi.fn()))
    await act(async () => { await result.current.startReplay(audio) })
    await waitFor(() => expect(startSource).toHaveBeenCalledWith(0))
    expect(channel[0]).toBeCloseTo(0.5, 4)
    expect(gainNode.gain.value).toBe(1)

    act(() => { result.current.toggleReplayMute() })
    expect(result.current.replayMuted).toBe(true)
    expect(gainNode.gain.value).toBe(0)

    act(() => { result.current.toggleReplayMute() })
    expect(result.current.replayMuted).toBe(false)
    expect(gainNode.gain.value).toBe(1)

    act(() => { result.current.stop() })
    expect(stopSource).toHaveBeenCalledOnce()
    expect(disconnectSource).toHaveBeenCalledOnce()
    expect(disconnectGain).toHaveBeenCalledOnce()
    unmount()
  })

  it('streams binary PCM16 frames over a single WebSocket connection without HTTP /audio polling', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('AudioContext', FakeAudioContext)
      vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } })

      const sentPayloads: Array<ArrayBuffer | string> = []
      class FakeWebSocket {
        static OPEN = 1
        static instance: FakeWebSocket | null = null
        readyState = 0
        binaryType = 'blob'
        url: string
        onopen: (() => void) | null = null
        onmessage: ((ev: { data: string }) => void) | null = null
        onerror: (() => void) | null = null
        onclose: (() => void) | null = null
        close = vi.fn(() => { this.readyState = 3 })
        send = vi.fn((data: ArrayBuffer | string) => { sentPayloads.push(data) })
        constructor(url: string) {
          this.url = url
          FakeWebSocket.instance = this
        }
      }
      vi.stubGlobal('WebSocket', FakeWebSocket)

      const realtimeSpeechAudio = vi.fn()
      const api = {
        clinicalAi: {
          startRealtimeSpeech: vi.fn().mockResolvedValue({ sessionId: 'ws-session-1' }),
          realtimeSpeechAudio,
          cancelRealtimeSpeech: vi.fn().mockResolvedValue(undefined),
        },
      } as unknown as RhnApi
      const onText = vi.fn()
      const onError = vi.fn()
      const { result, unmount } = renderHook(() => useBailianRealtimeSpeech(api, '42', onText, onError))

      await act(async () => { await result.current.toggle() })
      const ws = FakeWebSocket.instance!
      expect(ws.url).toContain('/api/ai/clinical-assistant/encounters/42/realtime-speech/ws-session-1/ws')
      expect(ws.binaryType).toBe('arraybuffer')

      await act(async () => {
        ws.readyState = FakeWebSocket.OPEN
        ws.onopen?.()
        ws.onmessage?.({ data: JSON.stringify({ events: [{ type: 'ready', text: '', sentenceEnd: false }], closed: false }) })
        await Promise.resolve()
      })
      expect(result.current.state).toBe('recording')

      act(() => {
        FakeAudioContext.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(2560).fill(0.5) } })
      })
      await act(async () => { await vi.advanceTimersByTimeAsync(200) })

      // 验证直接发送二进制 ArrayBuffer，完全没有触发 HTTP /audio 请求
      expect(realtimeSpeechAudio).not.toHaveBeenCalled()
      const binaryFrames = sentPayloads.filter((p): p is ArrayBuffer => p instanceof ArrayBuffer)
      expect(binaryFrames.length).toBeGreaterThanOrEqual(1)
      expect(binaryFrames[0].byteLength).toBe(2560 * 2)

      // 验证服务端实时推送字幕与收尾
      await act(async () => {
        ws.onmessage?.({ data: JSON.stringify({ events: [{ type: 'text', text: '咳嗽三天', sentenceEnd: true }], closed: false }) })
      })
      expect(onText).toHaveBeenCalledWith('咳嗽三天', true)

      await act(async () => {
        await result.current.toggle()
        await vi.advanceTimersByTimeAsync(200)
      })
      expect(sentPayloads.some((p) => p === JSON.stringify({ action: 'finish' }))).toBe(true)

      await act(async () => {
        ws.onmessage?.({ data: JSON.stringify({ events: [{ type: 'finished', text: '', sentenceEnd: true }], closed: true }) })
      })
      expect(result.current.state).toBe('idle')
      expect(onError).not.toHaveBeenCalled()
      unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('falls back seamlessly to HTTP /audio when WebSocket handshake fails', async () => {
    class FailingWebSocket {
      static OPEN = 1
      readyState = 0
      binaryType = 'blob'
      onopen: (() => void) | null = null
      onmessage: ((ev: { data: string }) => void) | null = null
      onerror: (() => void) | null = null
      onclose: (() => void) | null = null
      close = vi.fn()
      constructor() {
        queueMicrotask(() => { this.onerror?.(); this.onclose?.() })
      }
    }
    vi.stubGlobal('WebSocket', FailingWebSocket)
    vi.stubGlobal('AudioContext', FakeAudioContext)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } })

    const realtimeSpeechAudio = vi.fn().mockResolvedValue({ events: [{ type: 'ready', text: '', sentenceEnd: false }], closed: false })
    const api = {
      clinicalAi: {
        startRealtimeSpeech: vi.fn().mockResolvedValue({ sessionId: 'fb-1' }),
        realtimeSpeechAudio,
        cancelRealtimeSpeech: vi.fn().mockResolvedValue(undefined),
      },
    } as unknown as RhnApi
    const onError = vi.fn()
    const { result, unmount } = renderHook(() => useBailianRealtimeSpeech(api, '1', vi.fn(), onError))
    await act(async () => { await result.current.toggle() })
    await waitFor(() => expect(result.current.state).toBe('recording'))
    expect(realtimeSpeechAudio).toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    unmount()
  })

  it('enables voice replay in dev, via explicit env flag, or on the 34 demo host', () => {
    try {
      vi.stubEnv('DEV', false)
      vi.stubEnv('VITE_VOICE_REPLAY_ENABLED', '')
      expect(isVoiceReplayEnabled('prod.hospital.local')).toBe(false)
      expect(isVoiceReplayEnabled('10.19.16.34')).toBe(true)

      vi.stubEnv('VITE_VOICE_REPLAY_ENABLED', 'true')
      expect(isVoiceReplayEnabled('prod.hospital.local')).toBe(true)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
