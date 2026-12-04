import { useEffect, useRef, useState } from 'react'
import { IconInfoCircle, IconMicrophone, IconNotes } from '@tabler/icons-react'
import { AnchoredPanel, Button, Icon, IconActionButton, Panel, PanelHead } from '../../../shared/ui'
import './voice-reception.css'

/** 融合在患者信息标题栏内的「智能语音接诊」微缩图标入口：平常呈现为紧凑图标，悬浮/聚焦时平滑展开完整操作与说明。 */
export function ReceptionModeSwitcher({
  disabled,
  className = '',
  transcriptCount = 0,
  onEnterVoice,
  onOpenTranscript,
}: {
  disabled?: boolean
  className?: string
  transcriptCount?: number
  onEnterVoice: () => void
  onOpenTranscript?: () => void
}) {
  const [helpOpen, setHelpOpen] = useState(false)
  const helpAnchorRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (disabled) setHelpOpen(false)
  }, [disabled])

  return (
    <div
      className={`reception-mode-bar voice-mode-dock ${helpOpen ? 'is-help-open' : ''} ${className}`.trim()}
      data-testid="reception-mode-switcher"
    >
      <Button
        size="sm"
        variant="text"
        className="voice-mode-dock__trigger"
        aria-label="智能语音接诊"
        title="开启智能语音接诊（Alt + V）"
        disabled={disabled}
        onClick={onEnterVoice}
      >
        <span className="voice-mode-dock__content">
          <IconMicrophone size={15} stroke={1.9} className="voice-mode-dock__icon" aria-hidden="true" />
          <span className="voice-mode-dock__dot" aria-hidden="true" />
          <span className="voice-mode-dock__label">智能语音接诊</span>
        </span>
      </Button>
      {transcriptCount > 0 && onOpenTranscript && (
        <div className="voice-mode-dock__help">
          <IconActionButton
            label={`查看本次语音原文（${transcriptCount} 轮）`}
            icon={<IconNotes size={17} stroke={1.8} />}
            disabled={disabled}
            onClick={onOpenTranscript}
          />
        </div>
      )}
      <div ref={helpAnchorRef} className="voice-mode-dock__help">
        <IconActionButton
          label="接诊模式与快捷键说明"
          icon={<IconInfoCircle size={17} stroke={1.8} />}
          aria-pressed={helpOpen}
          disabled={disabled}
          onClick={() => setHelpOpen((prev) => !prev)}
        />
      </div>
      {helpOpen && (
        <AnchoredPanel
          className="reception-mode-help-portal"
          anchorRect={helpAnchorRef.current?.getBoundingClientRect() ?? null}
          anchorElement={helpAnchorRef.current}
          onClose={() => setHelpOpen(false)}
          label="智能语音接诊说明"
          width={380}
        >
          <Panel className="reception-mode-help">
            <PanelHead
              level="section"
              title="智能语音接诊说明（Alt + V）"
              actions={
                <Button variant="text" size="sm" aria-label="关闭说明" onClick={() => setHelpOpen(false)}>
                  <Icon name="close" />
                </Button>
              }
            />
            <div className="reception-mode-help__body">
              <p>点击「智能语音接诊」进入语音工作台后，系统根据实际医患口述实时识别生命体征、定位数字孪生部位并联动后台临床 AI 推理。</p>
              <p>进入语音模式后，可通过「返回标准病历」返回，或点击「结束并回填」直接将已采集病历、体征、诊断与待确认医嘱写入当前医生站。</p>
            </div>
          </Panel>
        </AnchoredPanel>
      )}
    </div>
  )
}
