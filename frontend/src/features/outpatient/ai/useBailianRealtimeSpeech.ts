import { useCallback, useEffect, useRef, useState } from 'react'
import type { RhnApi } from '../../../shared/rhnApi'
import { errorMessage } from '../../../shared/rhnApi'

type Session = { encounter: string; id?: string; cancelled: boolean; finishing: boolean; stream?: MediaStream; context?: AudioContext; processor?: ScriptProcessorNode; timer?: number; queue: Int16Array[]; queued: number }

/** Keeps capture and late network events scoped to the encounter that started them. */
export function useBailianRealtimeSpeech(api: RhnApi, encounter: string,
  onText: (text: string, final: boolean) => void, onError: (message: string) => void) {
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'finishing'>('idle')
  const current = useRef<Session | null>(null)
  const callbacks = useRef({ onText, onError })
  callbacks.current = { onText, onError }
  const latestEncounter = useRef(encounter)
  latestEncounter.current = encounter
  const owns = (s: Session) => current.current === s && !s.cancelled && latestEncounter.current === s.encounter
  const releaseCapture = useCallback((s: Session) => {
    s.processor?.disconnect(); s.processor = undefined
    s.stream?.getTracks().forEach((track) => track.stop()); s.stream = undefined
    if (s.context) { void s.context.close().catch(() => undefined); s.context = undefined }
  }, [])
  const cancel = useCallback((s: Session) => {
    if (s.cancelled) return
    s.cancelled = true
    if (s.timer) window.clearTimeout(s.timer)
    releaseCapture(s)
    if (s.id) void api.clinicalAi.cancelRealtimeSpeech(s.encounter, s.id).catch(() => undefined)
    if (current.current === s) { current.current = null; setState('idle') }
  }, [api, releaseCapture])
  useEffect(() => () => { const s = current.current; if (s) cancel(s) }, [encounter, cancel])

  const toggle = async () => {
    const existing = current.current
    if (existing) {
      if (existing.finishing) return
      existing.finishing = true; releaseCapture(existing); setState('finishing')
      return
    }
    const s: Session = { encounter, cancelled: false, finishing: false, queue: [], queued: 0 }
    current.current = s; setState('starting')
    try {
      const started = await api.clinicalAi.startRealtimeSpeech(encounter)
      s.id = started.sessionId
      if (!owns(s)) { void api.clinicalAi.cancelRealtimeSpeech(encounter, s.id).catch(() => undefined); return }
      let ready = false
      const startedAt = Date.now()
      let finishStartedAt = 0
      const pump = async () => {
        if (!owns(s) || !s.id) return
        try {
          if (!ready && Date.now() - startedAt > 15000) throw new Error('实时语音启动超时，请重试。')
          if (s.finishing && !finishStartedAt) finishStartedAt = Date.now()
          if (finishStartedAt && Date.now() - finishStartedAt > 15000) throw new Error('实时语音结束超时，请重试。')
          const chunk = s.queue.shift()
          if (chunk) s.queued -= chunk.length
          let binary = ''
          if (chunk) { const bytes = new Uint8Array(chunk.buffer); for (const b of bytes) binary += String.fromCharCode(b) }
          const finish = s.finishing && s.queue.length === 0 && !chunk
          const response = await api.clinicalAi.realtimeSpeechAudio(s.encounter, s.id, btoa(binary), finish)
          if (!owns(s)) return
          for (const event of response.events) {
            if (event.type === 'ready') ready = true
            else if (event.type === 'text') callbacks.current.onText(event.text, event.sentenceEnd)
            else if (event.type === 'error') throw new Error(event.text)
          }
          if (response.closed) { callbacks.current.onText('', false); releaseCapture(s); current.current = null; setState('idle'); return }
          if (ready && !s.context && !s.finishing) {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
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
              samples.forEach((v, i) => { pcm[i] = v < 0 ? v * 32768 : v * 32767 })
              s.queue.push(pcm); s.queued += pcm.length
              if (s.queued > 16000 * 4) { callbacks.current.onError('网络延迟过高，实时语音已停止。'); cancel(s) }
            }
            source.connect(processor); processor.connect(context.destination)
            setState('recording')
          }
          if (owns(s)) s.timer = window.setTimeout(() => { void pump() }, s.queue.length ? 0 : 200)
        } catch (error) {
          if (owns(s)) {
            callbacks.current.onError(error instanceof TypeError ? '实时语音连接中断，请检查网络后重试。' : errorMessage(error))
            cancel(s)
          }
        }
      }
      void pump()
    } catch (error) {
      if (owns(s)) {
        callbacks.current.onError(error instanceof TypeError ? '实时语音连接中断，请检查网络后重试。' : errorMessage(error))
        cancel(s)
      }
    }
  }
  return { state, toggle, supported: typeof AudioContext !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) }
}
