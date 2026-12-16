import { describe, expect, it } from 'vitest'
import { planVoiceAnalysis, type VoiceHint } from './voiceAnalysis'
import type { VoiceDialogueTurn } from './voiceReceptionTypes'

const live = { source: 'LIVE' as const, since: 1000, changed: 2000 }
const turn = (id: string, text: string): VoiceDialogueTurn => ({ id, text, timestamp: '', speaker: 'UNKNOWN' })
const first = turn('1', '前天早上开始一直咳嗽，有时有痰，晚上比较严重，白天也会咳嗽，今天还是没有好转。')
const next = turn('2', '我想补充一下，之前来看的时候也有过这样的症状，当时大概一个星期左右慢慢好转。')
const hints = (type: VoiceHint) => new Map([['2', type]])

describe('live voice scheduling', () => {
  it('keeps the first analysis, merges a routine fact for a bounded time and flushes all remaining input at stop', () => {
    expect(planVoiceAnalysis(live, [first], 0, new Map([['1', 'NO_CHANGE']]), 3500)?.at).toBe(5500)
    expect(planVoiceAnalysis(live, [first, next], 1, hints('UPDATE_FACTS'), 3500)?.at).toBe(11000)
    expect(planVoiceAnalysis({ ...live, changed: 9800 }, [first, next], 1, new Map(), 3500)?.at).toBe(11000)
    expect(planVoiceAnalysis({ ...live, source: 'FINALIZE' }, [first, turn('2', '三天')], 1, hints('NO_CHANGE'), 3500)?.at).toBe(2500)
  })
  it('requires local corroboration to suppress a duplicate and defaults to regular scheduling on unknown or missing signals', () => {
    expect(planVoiceAnalysis(live, [first, turn('2', first.text)], 1, hints('NO_CHANGE'), 3500)).toBeNull()
    for (const signals of [hints('NO_CHANGE'), hints('UNCERTAIN'), new Map<string, VoiceHint>()]) {
      expect(planVoiceAnalysis(live, [first, next], 1, signals, 3500)?.at).toBe(5500)
    }
    expect(planVoiceAnalysis(live, [first, next, turn('3', '新情况')], 1, hints('UPDATE_FACTS'), 3500)?.at).toBe(5500)
  })
  it('bypasses the character threshold for urgent facts, semantic escalation and explicit corrections', () => {
    expect(planVoiceAnalysis(live, [turn('2', '有药物过敏吗？')], 0, new Map(), 3500)).toBeNull()
    expect(planVoiceAnalysis(live, [turn('2', '两天了')], 0, hints('REANALYZE'), 3500)).toBeNull()
    expect(planVoiceAnalysis(live, [first, turn('2', '青霉素过敏')], 1, hints('NO_CHANGE'), 3500)?.trigger).toBe('SAFETY')
    expect(planVoiceAnalysis(live, [first, turn('2', '不对')], 1, hints('SAFETY_REVIEW'), 3500)?.trigger).toBe('SAFETY')
    expect(planVoiceAnalysis(live, [first, turn('2', '昨天')], 1, hints('REANALYZE'), 3500)?.at).toBe(2000)
    expect(planVoiceAnalysis({ ...live, source: 'CORRECTION' }, [first], 1, new Map(), 3500)?.trigger).toBe('CORRECTION')
  })
})
