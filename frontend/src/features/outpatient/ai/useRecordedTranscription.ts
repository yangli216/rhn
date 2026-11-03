import { useCallback, useEffect, useRef, useState } from 'react'
import type { RhnApi } from '../../../shared/rhnApi'
import { errorMessage } from '../../../shared/rhnApi'

/** A recording belongs to the encounter that started it, including while upload is pending. */
export function useRecordedTranscription(api: RhnApi, encounterId: string,
  onText: (text: string) => void, onError: (message: string) => void) {
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'transcribing'>('idle')
  const session = useRef<{ encounterId: string; stream?: MediaStream; recorder?: MediaRecorder; timer?: number } | null>(null)
  const latestEncounter = useRef(encounterId)
  latestEncounter.current = encounterId
  const callbacks = useRef({ onText, onError })
  callbacks.current = { onText, onError }
  const cancel = useCallback(() => {
    const current = session.current
    session.current = null
    if (!current) return
    if (current.timer) window.clearTimeout(current.timer)
    if (current.recorder && current.recorder.state !== 'inactive') current.recorder.stop()
    current.stream?.getTracks().forEach((track) => track.stop())
  }, [])
  useEffect(() => {
    setState('idle')
    return cancel
  }, [encounterId, cancel])

  const toggle = async () => {
    const current = session.current
    if (current?.recorder && current.recorder.state === 'recording') {
      current.recorder.stop()
      return
    }
    if (current) return
    const next: NonNullable<typeof session.current> = { encounterId }
    session.current = next
    setState('starting')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (session.current !== next) { stream.getTracks().forEach((track) => track.stop()); return }
      next.stream = stream
      const preferred = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm']
        .find((type) => MediaRecorder.isTypeSupported(type))
      const recorder = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined)
      next.recorder = recorder
      const chunks: Blob[] = []
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data) }
      recorder.onerror = () => {
        if (session.current !== next) return
        cancel(); setState('idle'); callbacks.current.onError('录音失败，请检查麦克风后重试。')
      }
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop())
        if (next.timer) window.clearTimeout(next.timer)
        if (session.current !== next) return
        const audio = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
        setState('transcribing')
        void api.clinicalAi.transcribe(next.encounterId, audio).then((result) => {
          if (session.current === next && latestEncounter.current === next.encounterId) callbacks.current.onText(result.text)
        }).catch((error: unknown) => {
          if (session.current === next && latestEncounter.current === next.encounterId) callbacks.current.onError(errorMessage(error))
        }).finally(() => {
          if (session.current === next) { session.current = null; setState('idle') }
        })
      }
      recorder.start()
      setState('recording')
      next.timer = window.setTimeout(() => { if (recorder.state === 'recording') recorder.stop() }, 5 * 60 * 1000)
    } catch {
      if (session.current === next) {
        cancel(); setState('idle'); callbacks.current.onError('无法启动录音，请检查麦克风权限及浏览器支持。')
      }
    }
  }
  return { state, toggle, cancel, supported: typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) }
}
