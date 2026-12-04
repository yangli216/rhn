import { useState } from 'react'
import { IconArrowBackUp, IconPlayerPause, IconPlayerStop } from '@tabler/icons-react'
import { Button, Dialog, Icon, IconActionButton, Switch } from '../../../shared/ui'
import './voice-reception.css'

export interface VoiceReceptionHeaderSupportProps {
  listening: boolean
  anySpeechSupported: boolean
  speechBusy: boolean
  onToggleSpeech: () => void
  autoListen?: boolean
  onAutoListenChange?: (enabled: boolean) => void
  replaying?: boolean
  replayFinishing?: boolean
  onPauseReplay?: () => void
  onStopReplay?: () => void
}

export interface VoiceReceptionHeaderActionsProps {
  hasAnyCapturedData: boolean
  confirmDiscard?: boolean
  completing: boolean
  speechActive?: boolean
  busy?: boolean
  onExitToStandard: () => void
  onFinishAndWriteBack: () => void
}

/** 患者上下文栏右侧（语音模式）：拾音/回放控制与声波指示器。 */
export function VoiceReceptionHeaderSupport({
  listening,
  anySpeechSupported,
  speechBusy,
  onToggleSpeech,
  autoListen,
  onAutoListenChange,
  replaying,
  replayFinishing,
  onPauseReplay,
  onStopReplay,
}: VoiceReceptionHeaderSupportProps) {
  return (
    <div className="voice-header-support" data-testid="voice-header-support">
      {replaying ? (
        <>
          <Button
            size="sm"
            variant="secondary"
            disabled={Boolean(replayFinishing)}
            title="暂停当前录音回放并收齐已识别句"
            onClick={onPauseReplay}
          >
            <IconPlayerPause size={15} stroke={1.9} aria-hidden="true" />
            {replayFinishing ? '收齐中' : '暂停回放'}
          </Button>
          <Button
            size="sm"
            variant="text"
            title="立即终止当前录音回放"
            onClick={onStopReplay}
          >
            <IconPlayerStop size={15} stroke={1.9} aria-hidden="true" />
            终止回放
          </Button>
        </>
      ) : (
        <>
          {onAutoListenChange && (
            <Switch
              size="sm"
              className="voice-auto-listen-switch"
              checked={Boolean(autoListen)}
              onChange={onAutoListenChange}
              disabled={!anySpeechSupported}
              label="自动拾音"
              title="开启后，进入语音接诊模式将自动开始拾音"
            />
          )}
          <Button
            size="sm"
            variant={listening ? 'danger' : 'secondary'}
            aria-pressed={listening}
            disabled={!anySpeechSupported || speechBusy}
            title={anySpeechSupported ? '开启或暂停实时语音拾音识别' : '当前浏览器不支持麦克风拾音'}
            onClick={onToggleSpeech}
          >
            <Icon name="mic" />
            {listening ? '暂停拾音' : anySpeechSupported ? '开始拾音' : '无麦克风'}
          </Button>
        </>
      )}

      <div className={`voice-wave-indicator ${listening || replaying ? 'is-active' : ''}`} aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>
    </div>
  )
}

/** 患者上下文栏右侧操作组（语音模式）：主操作结束并回填，以及末尾返回标准病历图标按钮。 */
export function VoiceReceptionHeaderActions({
  hasAnyCapturedData,
  confirmDiscard = false,
  completing,
  speechActive,
  busy,
  onExitToStandard,
  onFinishAndWriteBack,
}: VoiceReceptionHeaderActionsProps) {
  const [confirmOpen, setConfirmOpen] = useState(false)

  return (
    <div className="doctor-context-actions__buttons voice-header-actions" data-testid="voice-header-actions">
      <Button
        size="sm"
        variant="primary"
        busy={completing}
        busyLabel="回填中"
        disabled={Boolean(busy) || completing || speechActive || !hasAnyCapturedData}
        title={speechActive ? '请先暂停拾音，等待末句识别完成后回填' : '结束语音问诊，并将病历、体征、诊断与待确认医嘱直接回填至医生站'}
        data-testid="voice-finish-writeback"
        onClick={onFinishAndWriteBack}
      >
        <Icon name="check" />
        结束并回填
      </Button>
      <span className="voice-header-divider" aria-hidden="true" />
      <IconActionButton
        label="返回标准病历"
        icon={<IconArrowBackUp size={18} stroke={1.8} />}
        disabled={completing}
        onClick={() => {
          if (confirmDiscard) {
            setConfirmOpen(true)
          } else {
            onExitToStandard()
          }
        }}
      />
      {confirmOpen && (
        <Dialog
          title="放弃本次语音接诊？"
          onClose={() => setConfirmOpen(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmOpen(false)}>
                继续接诊
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmOpen(false)
                  onExitToStandard()
                }}
              >
                放弃并返回
              </Button>
            </>
          }
        >
          <p className="voice-discard-confirm-copy">
            已识别的对话、病历草稿与 AI 建议将被清空，不会回填到病历。如需保留，请使用「结束并回填」。
          </p>
        </Dialog>
      )}
    </div>
  )
}
