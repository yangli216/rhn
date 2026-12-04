export const SPEECH_SAMPLE_RATE = 16000

export function speechPcmSample(value: number): number {
  const clamped = Math.max(-1, Math.min(1, value))
  return clamped < 0 ? clamped * 32768 : clamped * 32767
}

/** Replay files use the same 16 kHz mono PCM16 wire format as microphone capture. */
export function replayAudioToPcm(buffer: Pick<AudioBuffer, 'length' | 'sampleRate' | 'numberOfChannels' | 'getChannelData'>): Int16Array {
  const result = new Int16Array(Math.round(buffer.length * SPEECH_SAMPLE_RATE / buffer.sampleRate))
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index))
  for (let i = 0; i < result.length; i++) {
    const position = Math.min(buffer.length - 1, Math.floor(i * buffer.sampleRate / SPEECH_SAMPLE_RATE))
    const value = channels.reduce((sum, channel) => sum + channel[position], 0) / channels.length
    result[i] = speechPcmSample(value)
  }
  return result
}
