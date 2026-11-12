import { useCallback, useEffect, useRef, useState } from 'react'
import type { RhnApi } from '../../../shared/rhnApi'
import { errorMessage } from '../../../shared/rhnApi'

const NETWORK_ERROR_MESSAGE = '网络连接失败，请检查网络后重试'
/** Clips this short carry no usable speech (the speech service rejects them), so they are never uploaded. */
const MIN_RECORDING_MS = 1000
const TOO_SHORT_MESSAGE = '录音时间太短，请说完整后再试'

/** Server rejections arrive as plain ApiError objects with a code; anything else never got an HTTP response. */
function transcriptionErrorMessage(error: unknown): string {
  const isApiError = typeof error === 'object' && error !== null && 'code' in error
  return isApiError ? errorMessage(error) : NETWORK_ERROR_MESSAGE
}

type Session = { encounterId: string; stream?: MediaStream; recorder?: MediaRecorder; timer?: number; startedAt?: number }

/** A recording belongs to the encounter that started it, including while upload is pending. */
export function useRecordedTranscription(api: RhnApi, encounterId: string,
  onText: (text: string) => void, onError: (message: string) => void) {
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'transcribing'>('idle')
  const session = useRef<Session | null>(null)
  // Failed recording kept in memory only, for retry on this encounter; never persisted.
  const retained = useRef<{ encounterId: string; audio: Blob } | null>(null)
  const [canRetry, setCanRetry] = useState(false)
  const discardRetained = useCallback(() => { retained.current = null; setCanRetry(false) }, [])
  const latestEncounter = useRef(encounterId)
  latestEncounter.current = encounterId
  const callbacks = useRef({ onText, onError })
  callbacks.current = { onText, onError }
  const cancel = useCallback(() => {
    discardRetained()
    const current = session.current
    session.current = null
    if (!current) return
    if (current.timer) window.clearTimeout(current.timer)
    if (current.recorder && current.recorder.state !== 'inactive') current.recorder.stop()
    current.stream?.getTracks().forEach((track) => track.stop())
  }, [discardRetained])
  useEffect(() => {
    setState('idle')
    return cancel
  }, [encounterId, cancel])

  const upload = (next: Session, audio: Blob) => {
    setState('transcribing')
    void api.clinicalAi.transcribe(next.encounterId, audio).then((result) => {
      if (session.current === next && latestEncounter.current === next.encounterId) {
        discardRetained()
        callbacks.current.onText(result.text)
      }
    }).catch((error: unknown) => {
      if (session.current === next && latestEncounter.current === next.encounterId) {
        retained.current = { encounterId: next.encounterId, audio }
        setCanRetry(true)
        callbacks.current.onError(transcriptionErrorMessage(error))
      }
    }).finally(() => {
      if (session.current === next) { session.current = null; setState('idle') }
    })
  }

  const retry = () => {
    const saved = retained.current
    if (!saved || session.current || saved.encounterId !== latestEncounter.current) return
    const next: Session = { encounterId: saved.encounterId }
    session.current = next
    upload(next, saved.audio)
  }

  const toggle = async () => {
    const current = session.current
    if (current?.recorder && current.recorder.state === 'recording') {
      current.recorder.stop()
      return
    }
    if (current) return
    discardRetained()
    const next: Session = { encounterId }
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
        if (performance.now() - (next.startedAt ?? 0) < MIN_RECORDING_MS) {
          session.current = null; setState('idle'); callbacks.current.onError(TOO_SHORT_MESSAGE)
          return
        }
        const audio = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
        upload(next, audio)
      }
      recorder.start()
      next.startedAt = performance.now()
      setState('recording')
      next.timer = window.setTimeout(() => { if (recorder.state === 'recording') recorder.stop() }, 5 * 60 * 1000)
    } catch {
      if (session.current === next) {
        cancel(); setState('idle'); callbacks.current.onError('无法启动录音，请检查麦克风权限及浏览器支持。')
      }
    }
  }
  return { state, toggle, cancel, retry, canRetry, supported: typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) }
}
