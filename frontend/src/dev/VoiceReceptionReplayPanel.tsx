import { useEffect, useRef, useState } from 'react'
import {
  IconFileMusic,
  IconHeadphones,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerStop,
  IconUpload,
  IconVolume,
  IconVolumeOff,
} from '@tabler/icons-react'
import { Alert, Button, DescriptionList, Dialog, IconActionButton, IconActionGroup, StatusBadge } from '../shared/ui'
import { replayAudioToPcm, SPEECH_SAMPLE_RATE } from '../features/outpatient/ai/realtimeSpeechPcm'
import { formatElapsedDuration } from '../features/outpatient/reception/ReceptionElapsedBadge'

const exampleUrl = new URL('./fixtures/voice-reception-consultation.wav', import.meta.url).href

export default function VoiceReceptionReplayPanel({
  state,
  source,
  disabled,
  onStart,
  onPause,
  onStop,
  getPosition,
  resetSignal,
  muted,
  onToggleMute,
}: {
  state: 'idle' | 'starting' | 'recording' | 'finishing'
  source: 'microphone' | 'replay' | null
  disabled: boolean
  onStart: (audio: Int16Array, seconds?: number) => Promise<void>
  onPause: () => void
  onStop?: () => void
  getPosition: () => number
  resetSignal?: number
  muted?: boolean
  onToggleMute?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [clip, setClip] = useState<{ name: string; audio: Int16Array } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [started, setStarted] = useState(false)
  const [position, setPosition] = useState(0)
  const [dragging, setDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const generation = useRef(0)
  const replaying = source === 'replay' && state !== 'idle'
  useEffect(() => () => { generation.current += 1 }, [])
  useEffect(() => {
    if (!replaying) return
    const timer = window.setInterval(() => setPosition(getPosition()), 200)
    return () => window.clearInterval(timer)
  }, [replaying, getPosition])
  useEffect(() => {
    if (state === 'idle' && started) {
      setPosition(getPosition())
    }
  }, [state, started, getPosition])
  useEffect(() => {
    if (resetSignal && resetSignal > 0) {
      setStarted(false)
      setPosition(0)
    }
  }, [resetSignal])
  const load = async (name: string, read: () => Promise<ArrayBuffer>) => {
    const request = ++generation.current
    setLoading(true); setError('')
    const context = new AudioContext()
    try {
      const buffer = await context.decodeAudioData(await read())
      if (generation.current !== request) return
      const audio = replayAudioToPcm(buffer)
      if (!audio.length) throw new Error('录音文件没有音频内容。')
      setClip({ name, audio }); setStarted(false); setPosition(0)
    } catch {
      if (generation.current === request) setError('无法读取这段录音，请选择有效的 WAV 或浏览器支持的音频文件。')
    } finally {
      await context.close().catch(() => undefined)
      if (generation.current === request) setLoading(false)
    }
  }
  const loadFile = (file: File) => {
    void load(file.name, () => file.arrayBuffer())
  }
  const blocked = disabled || loading || source === 'microphone' || state === 'starting' || state === 'finishing'
  const duration = clip ? clip.audio.length / SPEECH_SAMPLE_RATE : 0
  const finished = started && position >= duration && !replaying
  const paused = Boolean(clip) && started && !replaying && !finished
  const progressPct = duration > 0 ? Math.min(100, (position / duration) * 100) : 0
  const start = (restart = false) => {
    if (!clip) return
    const offset = restart || finished || !started ? 0 : getPosition()
    setStarted(true); setPosition(offset); setOpen(false); void onStart(clip.audio, offset)
  }
  const handleStop = () => {
    onStop?.()
    setStarted(false)
    setPosition(0)
  }
  const statusTone = replaying ? 'info' : finished ? 'success' : 'neutral'
  const statusText = loading
    ? '正在读取录音…'
    : state === 'finishing'
      ? '收齐转写中'
      : replaying
        ? '回放进行中'
        : finished
          ? '回放完成'
          : clip
            ? '已就绪'
            : '待加载音源'

  return <>
    {replaying || paused ? (
      <div className="voice-replay-player" data-testid="voice-replay-inline" role="group" aria-label="录音回放控制器">
        <IconActionButton
          label={replaying ? '暂停' : '继续'}
          title={replaying ? '暂停回放并收齐当前转写' : '继续回放'}
          icon={replaying ? <IconPlayerPause size={16} stroke={1.9} /> : <IconPlayerPlay size={16} stroke={1.9} />}
          disabled={blocked || !clip}
          onClick={() => replaying ? onPause() : start(false)}
        />
        <div className="voice-replay-player__track">
          <div className="voice-replay-player__bar" aria-hidden="true">
            <span
              className={`voice-replay-player__fill ${state === 'finishing' ? 'is-finishing' : ''}`.trim()}
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span className="voice-replay-player__time">
            {state === 'finishing'
              ? '收齐中'
              : `${formatElapsedDuration(Math.floor(position))}/${formatElapsedDuration(Math.floor(duration))}`}
          </span>
        </div>
        <IconActionGroup>
          {onToggleMute && (
            <IconActionButton
              label={muted ? '取消静音' : '静音'}
              title={muted ? '取消静音' : '静音'}
              icon={muted ? <IconVolumeOff size={16} stroke={1.8} /> : <IconVolume size={16} stroke={1.8} />}
              onClick={onToggleMute}
            />
          )}
          <IconActionButton
            label="终止"
            title="立即终止回放"
            icon={<IconPlayerStop size={16} stroke={1.9} />}
            disabled={disabled || loading}
            onClick={handleStop}
          />
          <IconActionButton
            label="录音回放（开发）"
            title="切换测试音源或查看回放详情"
            icon={<IconFileMusic size={16} stroke={1.8} />}
            onClick={() => setOpen(true)}
          />
        </IconActionGroup>
      </div>
    ) : (
      <IconActionButton
        label="录音回放（开发）"
        title="打开录音回放（开发）"
        icon={<IconHeadphones size={18} stroke={1.8} />}
        onClick={() => setOpen(true)}
      />
    )}
    {open && (
      <Dialog
        title="录音回放（开发）"
        eyebrow="开发演示工具 · 仅本地环境可见"
        description="支持 WAV 或浏览器可解码的音频文件，按原速送入实时 ASR 且不启用麦克风；再次播放会追加转写，刷新后需重新选择文件。"
        onClose={() => setOpen(false)}
        footer={<>
          <Button variant="secondary" onClick={() => setOpen(false)}>关闭</Button>
          {(replaying || paused) && (
            <Button variant="secondary" disabled={disabled || loading} onClick={handleStop}>终止回放</Button>
          )}
          <Button variant="secondary" disabled={blocked || !clip} onClick={() => start(true)}>重新播放</Button>
          <Button disabled={blocked || !clip} onClick={() => replaying ? onPause() : start()}>
            {replaying ? '暂停回放' : started && !finished ? '继续回放' : '开始回放'}
          </Button>
        </>}
      >
        <div className="voice-replay-dialog">
          {error && <Alert tone="warning" placement="inline" onDismiss={() => setError('')}>{error}</Alert>}
          <div className="voice-replay-upload">
            <input
              ref={fileInputRef}
              className="voice-replay-upload__input"
              type="file"
              accept="audio/*"
              aria-label="测试录音文件"
              disabled={blocked || replaying}
              onChange={event => {
                const file = event.target.files?.[0]
                if (file) loadFile(file)
                event.target.value = ''
              }}
            />
            <div
              className={`voice-replay-upload__zone ${dragging ? 'is-dragging' : ''} ${blocked || replaying ? 'is-disabled' : ''}`.trim()}
              onDragOver={event => {
                event.preventDefault()
                if (!blocked && !replaying) setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={event => {
                event.preventDefault()
                setDragging(false)
                if (blocked || replaying) return
                const file = event.dataTransfer.files?.[0]
                if (file) loadFile(file)
              }}
            >
              <div className="voice-replay-upload__icon" aria-hidden="true">
                {clip ? <IconFileMusic size={20} stroke={1.8} /> : <IconUpload size={20} stroke={1.8} />}
              </div>
              <div className="voice-replay-upload__meta">
                <strong>{clip ? clip.name : '选择或拖拽音频文件'}</strong>
                <span className="voice-replay-upload__hint">
                  {clip
                    ? `时长 ${formatElapsedDuration(Math.floor(duration))} · 16 kHz 单声道已就绪`
                    : '支持 WAV、MP3、M4A 等浏览器可解码格式'}
                </span>
              </div>
              <div className="voice-replay-upload__actions">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={blocked || replaying}
                  onClick={() => fileInputRef.current?.click()}
                >
                  选择文件
                </Button>
                <Button
                  size="sm"
                  variant="text"
                  disabled={blocked || replaying}
                  onClick={() => void load('门诊对话示例.wav', async () => {
                    const response = await fetch(exampleUrl)
                    if (!response.ok) throw new Error('示例加载失败')
                    return response.arrayBuffer()
                  })}
                >
                  使用门诊示例
                </Button>
              </div>
            </div>
          </div>
          <DescriptionList
            columns={3}
            variant="bordered"
            items={[
              { label: '当前音源', value: clip ? clip.name : '未加载' },
              { label: '回放状态', value: <StatusBadge tone={statusTone}>{statusText}</StatusBadge> },
              {
                label: '播放进度',
                value: clip
                  ? `${formatElapsedDuration(Math.floor(position))} / ${formatElapsedDuration(Math.floor(duration))}`
                  : '—',
              },
            ]}
          />
        </div>
      </Dialog>
    )}
  </>
}
