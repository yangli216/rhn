import { describe, expect, it } from 'vitest'
import { replayAudioToPcm } from './realtimeSpeechPcm'

describe('recording file PCM conversion', () => {
  it('downmixes stereo and resamples 48 kHz into the 16 kHz mono ASR format', () => {
    const channels = [new Float32Array([1, 0, 0, -1, 0, 0]), new Float32Array([0, 0, 0, -1, 0, 0])]
    expect([...replayAudioToPcm({ length: 6, sampleRate: 48000, numberOfChannels: 2,
      getChannelData: index => channels[index] })]).toEqual([16383, -32768])
  })
  it('preserves the last sample and clamps out-of-range audio', () => {
    expect([...replayAudioToPcm({ length: 5, sampleRate: 16000, numberOfChannels: 1,
      getChannelData: () => new Float32Array([-2, -0.5, 0, 0.5, 2]) })]).toEqual([-32768, -16384, 0, 16383, 32767])
  })
})
