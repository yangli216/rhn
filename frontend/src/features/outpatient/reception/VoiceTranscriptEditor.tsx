import { useState } from 'react'
import { Button, Dialog, FormField, Select } from '../../../shared/ui'
import type { VoiceDialogueTurn, VoiceSpeaker } from './voiceReceptionTypes'

// Local correction choices: ASR does not supply a speaker dictionary or diarization.
const voiceSpeakerOptions: { value: VoiceSpeaker; label: string }[] = [
  { value: 'UNKNOWN', label: '未区分角色' },
  { value: 'PATIENT', label: '患者口述' },
  { value: 'DOCTOR', label: '接诊医师' },
]
export const voiceSpeakerLabel = (speaker: VoiceSpeaker) => voiceSpeakerOptions.find(option => option.value === speaker)?.label ?? '未区分角色'

export function VoiceTranscriptEditor({ turn, onSave, onClose }: {
  turn: VoiceDialogueTurn
  onSave: (text: string, speaker: VoiceSpeaker) => void
  onClose: () => void
}) {
  const [text, setText] = useState(turn.text)
  const [speaker, setSpeaker] = useState(turn.speaker)
  return <Dialog title="修订转写" onClose={onClose} footer={<>
    <Button variant="secondary" onClick={onClose}>取消</Button>
    <Button disabled={!text.trim()} onClick={() => onSave(text.trim(), speaker)}>保存修订</Button>
  </>}>
    <FormField label="说话角色">
      <Select value={speaker} options={voiceSpeakerOptions}
        onChange={value => setSpeaker(value as VoiceSpeaker)} />
    </FormField>
    <FormField label="转写内容">
      <textarea rows={5} value={text} onChange={event => setText(event.target.value)} />
    </FormField>
  </Dialog>
}
