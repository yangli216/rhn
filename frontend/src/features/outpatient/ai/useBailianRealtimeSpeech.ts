import { useCallback, useEffect, useRef, useState } from 'react'
import type { RhnApi } from '../../../shared/rhnApi'
import { errorMessage } from '../../../shared/rhnApi'
import { SPEECH_SAMPLE_RATE, speechPcmSample } from './realtimeSpeechPcm'

const MAX_CHUNK_SAMPLES = 16000
const WS_FLUSH_INTERVAL_MS = 160
const HTTP_BATCH_INTERVAL_MS = 260
const HTTP_BACKLOG_SAMPLES = 12800

type Session = {
  encounter: string
  id?: string
  cancelled: boolean
  finishing: boolean
  finishSent?: boolean
  capturing?: boolean
  ws?: WebSocket
  stream?: MediaStream
  context?: AudioContext
  processor?: ScriptProcessorNode
  replaySource?: AudioBufferSourceNode
  replayGain?: GainNode
  timer?: number
  producer?: number
  replay?: { audio: Int16Array; cursor: number }
  queue: Int16Array[]
  queued: number
}

function buildRealtimeSpeechWsUrl(encounter: string, sessionId: string): string | null {
  if (typeof WebSocket !== 'function' || typeof window === 'undefined') return null
  const { protocol, host } = window.location ?? {}
  if (!host || (protocol !== 'http:' && protocol !== 'https:')) return null
  const wsProto = protocol === 'https:' ? 'wss:' : 'ws:'
  return `${wsProto}//${host}/api/ai/clinical-assistant/encounters/${encodeURIComponent(encounter)}/realtime-speech/${encodeURIComponent(sessionId)}/ws`
}

function drainQueuedSamples(s: Session, maxSamples = MAX_CHUNK_SAMPLES): Int16Array | undefined {
  const sampleCount = Math.min(s.queued, maxSamples)
  if (!sampleCount) return undefined
  const chunk = new Int16Array(sampleCount)
  let written = 0
  while (written < sampleCount) {
    const head = s.queue[0]
    const count = Math.min(head.length, sampleCount - written)
    chunk.set(head.subarray(0, count), written)
    written += count
    if (count === head.length) s.queue.shift()
    else s.queue[0] = head.subarray(count)
  }
  s.queued -= chunk.length
  return chunk
}

/** Keeps capture and late network events scoped to the encounter that started them. */
const DEMO_REPLAY_HOSTS = new Set(['10.19.16.34'])

export function isVoiceReplayEnabled(
  hostname = typeof window !== 'undefined' ? window.location.hostname : '',
): boolean {
  if (import.meta.env.DEV || import.meta.env.VITE_VOICE_REPLAY_ENABLED === 'true') return true
  return DEMO_REPLAY_HOSTS.has(hostname)
}

export function useBailianRealtimeSpeech(api: RhnApi, encounter: string,
  onText: (text: string, final: boolean) => void, onError: (message: string) => void, deviceId?: string, traceId?: string) {
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'finishing'>('idle')
  const [replayMuted, setReplayMuted] = useState(false)
  const replayMutedRef = useRef(false)
  const current = useRef<Session | null>(null)
  const callbacks = useRef({ onText, onError })
  callbacks.current = { onText, onError }
  const latestEncounter = useRef(encounter)
  const inputLevel = useRef(0)
  const replayPosition = useRef(0)
  const getInputLevel = useCallback(() => inputLevel.current, [])
  const getReplayPosition = useCallback(() => replayPosition.current, [])
  latestEncounter.current = encounter
  const owns = (s: Session) => current.current === s && !s.cancelled && latestEncounter.current === s.encounter
  const releaseCapture = useCallback((s: Session) => {
    inputLevel.current = 0
    if (s.producer !== undefined) { window.clearInterval(s.producer); s.producer = undefined }
    if (s.replaySource) {
      try { s.replaySource.stop() } catch { /* already stopped */ }
      try { s.replaySource.disconnect() } catch { /* ignore */ }
      s.replaySource = undefined
    }
    if (s.replayGain) {
      try { s.replayGain.disconnect() } catch { /* ignore */ }
      s.replayGain = undefined
    }
    s.processor?.disconnect(); s.processor = undefined
    s.stream?.getTracks().forEach((track) => track.stop()); s.stream = undefined
    if (s.context) { void s.context.close().catch(() => undefined); s.context = undefined }
  }, [])
  const cancel = useCallback((s: Session) => {
    if (s.cancelled) return
    s.cancelled = true
    if (s.timer !== undefined) { window.clearTimeout(s.timer); s.timer = undefined }
    if (s.ws) {
      const ws = s.ws
      s.ws = undefined
      ws.onopen = null
      ws.onmessage = null
      ws.onerror = null
      ws.onclose = null
      try { ws.close() } catch { /* ignore */ }
    }
    releaseCapture(s)
    if (s.id) void api.clinicalAi.cancelRealtimeSpeech(s.encounter, s.id).catch(() => undefined)
    if (current.current === s) {
      current.current = null
      if (latestEncounter.current === s.encounter) callbacks.current.onText('', false)
      setState('idle')
    }
  }, [api, releaseCapture])
  useEffect(() => () => { const s = current.current; if (s) cancel(s) }, [encounter, cancel])

  const start = async (replay?: Session['replay']) => {
    const existing = current.current
    if (existing) cancel(existing)
    const s: Session = { encounter, cancelled: false, finishing: false, queue: [], queued: 0 }
    s.replay = replay
    if (replay) {
      replayPosition.current = replay.cursor / SPEECH_SAMPLE_RATE
      if (typeof AudioContext !== 'undefined') {
        try {
          const ctx = new AudioContext()
          s.context = ctx
          if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
        } catch {
          // Best-effort audio playback context; ASR replay continues silently.
        }
      }
    }
    current.current = s; setState('starting')
    try {
      const started = await api.clinicalAi.startRealtimeSpeech(encounter, traceId, replay ? 'REPLAY' : 'MICROPHONE')
      s.id = started.sessionId
      if (!owns(s)) { void api.clinicalAi.cancelRealtimeSpeech(encounter, s.id).catch(() => undefined); return }
      let ready = false
      const startedAt = Date.now()
      let finishStartedAt = 0

      const beginCapture = async () => {
        if (!owns(s) || s.capturing || s.finishing) return
        s.capturing = true
        if (s.replay) {
          const clip = s.replay
          const from = clip.cursor
          const replayStartMs = performance.now()
          const remaining = clip.audio.subarray(from)
          if (s.context && remaining.length > 0
            && typeof s.context.createBuffer === 'function'
            && typeof s.context.createBufferSource === 'function'
            && typeof s.context.createGain === 'function') {
            try {
              const ctx = s.context
              if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
              const buffer = ctx.createBuffer(1, remaining.length, SPEECH_SAMPLE_RATE)
              const channel = buffer.getChannelData(0)
              for (let i = 0; i < remaining.length; i += 1) channel[i] = remaining[i] / 32768
              const gain = ctx.createGain()
              gain.gain.value = replayMutedRef.current ? 0 : 1
              const sourceNode = ctx.createBufferSource()
              sourceNode.buffer = buffer
              sourceNode.connect(gain)
              gain.connect(ctx.destination)
              sourceNode.start(0)
              s.replayGain = gain
              s.replaySource = sourceNode
            } catch {
              // Audio playback is best-effort for demo; never interrupt ASR replay.
            }
          }
          // Real-time pacing; pause retains the exact last queued sample.
          s.producer = window.setInterval(() => {
            if (!owns(s) || s.finishing) return
            const end = Math.min(clip.audio.length, from + Math.floor((performance.now() - replayStartMs) * SPEECH_SAMPLE_RATE / 1000))
            const chunk = clip.audio.subarray(clip.cursor, end)
            if (chunk.length) {
              s.queue.push(chunk); s.queued += chunk.length
              clip.cursor = end
              replayPosition.current = end / SPEECH_SAMPLE_RATE
              let peak = 0
              for (const value of chunk) peak = Math.max(peak, Math.abs(value) / 32768)
              inputLevel.current = peak
            }
            if (s.queued > SPEECH_SAMPLE_RATE * 4) {
              callbacks.current.onError('网络延迟过高，录音回放已暂停，请重试。'); cancel(s)
            } else if (end === clip.audio.length) {
              s.finishing = true; releaseCapture(s); setState('finishing')
            }
          }, 40)
        } else {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true })
          if (!owns(s) || s.finishing) { stream.getTracks().forEach((track) => track.stop()); return }
          s.stream = stream
          const context = new AudioContext(); s.context = context
          if (context.state === 'suspended') await context.resume()
          if (!owns(s) || s.finishing) { releaseCapture(s); return }
          const source = context.createMediaStreamSource(stream)
          const processor = context.createScriptProcessor(4096, 1, 1); s.processor = processor
          let offset = 0
          processor.onaudioprocess = (event) => {
            if (!owns(s) || s.finishing) return
            const input = event.inputBuffer.getChannelData(0), samples: number[] = []
            const step = context.sampleRate / 16000
            while (offset < input.length) { samples.push(Math.max(-1, Math.min(1, input[Math.floor(offset)]))); offset += step }
            offset -= input.length
            const pcm = new Int16Array(samples.length)
            let peak = 0
            samples.forEach((v, i) => { pcm[i] = speechPcmSample(v); peak = Math.max(peak, Math.abs(v)) })
            inputLevel.current = peak
            s.queue.push(pcm); s.queued += pcm.length
            if (s.queued > 16000 * 4) { callbacks.current.onError('网络延迟过高，实时语音已停止。'); cancel(s) }
          }
          source.connect(processor); processor.connect(context.destination)
        }
        setState('recording')
      }

      const handleServerPayload = async (events: Array<{ type: string; text: string; sentenceEnd: boolean }>, closed: boolean) => {
        for (const event of events) {
          if (event.type === 'ready') ready = true
          else if (event.type === 'text') callbacks.current.onText(event.text, event.sentenceEnd)
          else if (event.type === 'error') throw new Error(event.text)
        }
        if (closed) {
          if (s.timer !== undefined) { window.clearTimeout(s.timer); s.timer = undefined }
          if (s.ws) {
            const ws = s.ws
            s.ws = undefined
            ws.onopen = null; ws.onmessage = null; ws.onerror = null; ws.onclose = null
            try { ws.close() } catch { /* ignore */ }
          }
          callbacks.current.onText('', false)
          releaseCapture(s)
          current.current = null
          setState('idle')
          return true
        }
        if (ready && !s.capturing && !s.finishing) {
          await beginCapture()
        }
        return false
      }

      // 降级路径：当 WebSocket 不可用或握手失败时自动切回节奏攒批 HTTP 轮询
      const startHttpPump = () => {
        let lastSentAt = 0
        const pump = async () => {
          if (!owns(s) || !s.id) return
          try {
            if (!ready && Date.now() - startedAt > 15000) throw new Error('实时语音启动超时，请重试。')
            if (s.finishing && !finishStartedAt) finishStartedAt = Date.now()
            if (finishStartedAt && Date.now() - finishStartedAt > 15000) throw new Error('实时语音结束超时，请重试。')
            const chunk = drainQueuedSamples(s, MAX_CHUNK_SAMPLES)
            let binary = ''
            if (chunk) { const bytes = new Uint8Array(chunk.buffer); for (const b of bytes) binary += String.fromCharCode(b) }
            const finish = s.finishing && s.queue.length === 0 && !chunk
            lastSentAt = Date.now()
            const response = await api.clinicalAi.realtimeSpeechAudio(s.encounter, s.id, btoa(binary), finish)
            if (!owns(s)) return
            const done = await handleServerPayload(response.events, response.closed)
            if (done) return
            if (owns(s)) {
              const urgent = s.finishing || s.queued >= HTTP_BACKLOG_SAMPLES
              const elapsed = Date.now() - lastSentAt
              const delay = urgent ? 0 : Math.max(0, HTTP_BATCH_INTERVAL_MS - elapsed)
              s.timer = window.setTimeout(() => { void pump() }, delay)
            }
          } catch (error) {
            if (owns(s)) {
              callbacks.current.onError(error instanceof TypeError ? '实时语音连接中断，请检查网络后重试。' : errorMessage(error))
              cancel(s)
            }
          }
        }
        void pump()
      }

      // 优先路径：单条双向 WebSocket 长连接，直接推送原始二进制 PCM16 帧、零轮询接收转写事件
      const wsUrl = buildRealtimeSpeechWsUrl(s.encounter, s.id)
      if (!wsUrl) {
        startHttpPump()
        return
      }

      let wsOpened = false
      let fellBackToHttp = false
      const fallbackToHttp = () => {
        if (fellBackToHttp || !owns(s)) return
        fellBackToHttp = true
        if (s.timer !== undefined) { window.clearTimeout(s.timer); s.timer = undefined }
        if (s.ws) {
          const prev = s.ws
          s.ws = undefined
          prev.onopen = null; prev.onmessage = null; prev.onerror = null; prev.onclose = null
          try { prev.close() } catch { /* ignore */ }
        }
        startHttpPump()
      }

      try {
        const ws = new WebSocket(wsUrl)
        ws.binaryType = 'arraybuffer'
        s.ws = ws

        // 防止网络代理静默丢弃 WebSocket 升级包导致长时间挂起，3 秒未握手成功自动降级 HTTP
        s.timer = window.setTimeout(() => {
          if (!wsOpened && owns(s) && s.ws === ws) {
            fallbackToHttp()
          }
        }, 3000)

        const pumpWs = () => {
          if (!owns(s) || s.ws !== ws) return
          try {
            if (!ready && Date.now() - startedAt > 15000) throw new Error('实时语音启动超时，请重试。')
            if (s.finishing && !finishStartedAt) finishStartedAt = Date.now()
            if (finishStartedAt && Date.now() - finishStartedAt > 15000) throw new Error('实时语音结束超时，请重试。')
            if (ws.readyState === WebSocket.OPEN && ready) {
              const chunk = drainQueuedSamples(s, MAX_CHUNK_SAMPLES)
              if (chunk) {
                ws.send(chunk.buffer)
              }
              if (s.finishing && s.queue.length === 0 && !s.finishSent) {
                s.finishSent = true
                ws.send(JSON.stringify({ action: 'finish' }))
              }
            }
            if (owns(s) && s.ws === ws) {
              const urgent = (s.finishing && s.queue.length > 0) || s.queued >= MAX_CHUNK_SAMPLES
              s.timer = window.setTimeout(pumpWs, urgent ? 0 : WS_FLUSH_INTERVAL_MS)
            }
          } catch (error) {
            if (owns(s)) {
              callbacks.current.onError(errorMessage(error))
              cancel(s)
            }
          }
        }

        ws.onopen = () => {
          if (!owns(s) || s.ws !== ws) { try { ws.close() } catch { /* ignore */ } return }
          wsOpened = true
          if (s.timer !== undefined) { window.clearTimeout(s.timer); s.timer = undefined }
          pumpWs()
        }

        ws.onmessage = (event) => {
          if (!owns(s) || s.ws !== ws || typeof event.data !== 'string') return
          void (async () => {
            try {
              const parsed = JSON.parse(event.data) as {
                events?: Array<{ type: string; text: string; sentenceEnd: boolean }>
                closed?: boolean
              }
              await handleServerPayload(parsed.events ?? [], Boolean(parsed.closed))
            } catch (error) {
              if (owns(s)) {
                callbacks.current.onError(errorMessage(error))
                cancel(s)
              }
            }
          })()
        }

        ws.onerror = () => {
          if (!owns(s)) return
          if (!wsOpened) {
            fallbackToHttp()
          }
        }

        ws.onclose = () => {
          if (!owns(s) || s.ws !== ws) return
          if (!wsOpened) {
            fallbackToHttp()
            return
          }
          callbacks.current.onError('实时语音连接中断，请检查网络后重试。')
          cancel(s)
        }
      } catch {
        fallbackToHttp()
      }
    } catch (error) {
      if (owns(s)) {
        callbacks.current.onError(error instanceof TypeError ? '实时语音连接中断，请检查网络后重试。' : errorMessage(error))
        cancel(s)
      }
    }
  }
  const pause = () => {
    const existing = current.current
    if (!existing || existing.finishing) return
    existing.finishing = true; releaseCapture(existing); setState('finishing')
  }
  const stop = () => {
    const existing = current.current
    if (existing) cancel(existing)
    replayPosition.current = 0
  }
  const toggleReplayMute = useCallback(() => {
    const next = !replayMutedRef.current
    replayMutedRef.current = next
    setReplayMuted(next)
    const gain = current.current?.replayGain
    if (gain) {
      gain.gain.value = next ? 0 : 1
    }
  }, [])
  const toggle = async () => { if (current.current) pause(); else await start() }
  const startReplay = async (audio: Int16Array, seconds = 0) => {
    if (!isVoiceReplayEnabled()) return
    if (!audio.length) { callbacks.current.onError('录音文件没有可回放的音频。'); return }
    await start({ audio, cursor: Math.min(audio.length, Math.max(0, Math.round(seconds * SPEECH_SAMPLE_RATE))) })
  }
  return { state, toggle, startReplay, pause, stop, getReplayPosition, getInputLevel, replayMuted, toggleReplayMute,
    source: current.current ? current.current.replay ? 'replay' as const : 'microphone' as const : null,
    supported: typeof AudioContext !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) }
}
