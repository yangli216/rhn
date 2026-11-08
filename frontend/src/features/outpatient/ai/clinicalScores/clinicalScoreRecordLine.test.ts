import { describe, expect, it } from 'vitest'
import { mergeScoreLine, scoreLineScaleName } from './clinicalScoreRecordLine'

const cha = '【临床评分】CHA2DS2-VA 3分（高血压1、年龄65–74岁1、糖尿病1）：推荐口服抗凝（Ⅰ类）'
const chaUpdated = '【临床评分】CHA2DS2-VA 4分（高血压1、年龄≥75岁2、糖尿病1）：推荐口服抗凝（Ⅰ类）'
const crb = '【临床评分】CRB-65 1分（年龄≥65岁1）：建议评估住院'

describe('mergeScoreLine', () => {
  it('extracts the scale display name from a backend record line', () => {
    expect(scoreLineScaleName(cha)).toBe('CHA2DS2-VA')
    expect(scoreLineScaleName('【临床评分】改良Centor 3分：建议检测')).toBe('改良Centor')
    expect(scoreLineScaleName('普通文字')).toBeNull()
  })

  it('appends to empty text and as a new last line', () => {
    expect(mergeScoreLine('', 'CHA2DS2-VA', cha)).toBe(cha)
    expect(mergeScoreLine('心电图：房颤', 'CHA2DS2-VA', cha)).toBe(`心电图：房颤\n${cha}`)
    expect(mergeScoreLine('心电图：房颤\n', 'CHA2DS2-VA', cha)).toBe(`心电图：房颤\n${cha}`)
  })

  it('replaces the existing line of the same scale without duplicating it', () => {
    const text = `心电图：房颤\n${cha}\n血常规正常`
    const merged = mergeScoreLine(text, 'CHA2DS2-VA', chaUpdated)
    expect(merged).toBe(`心电图：房颤\n${chaUpdated}\n血常规正常`)
    expect(mergeScoreLine(merged, 'CHA2DS2-VA', chaUpdated)).toBe(merged)
    expect(merged.match(/【临床评分】CHA2DS2-VA/g)).toHaveLength(1)
  })

  it('keeps every other character of the doctor text unchanged', () => {
    const text = '  心电图：房颤  \n\n超声：EF 55%\t'
    expect(mergeScoreLine(text, 'CRB-65', crb)).toBe(`${text}\n${crb}`)
  })

  it('lets several scales coexist and only matches the exact scale name', () => {
    const both = mergeScoreLine(mergeScoreLine('检查：略', 'CHA2DS2-VA', cha), 'CRB-65', crb)
    expect(both).toBe(`检查：略\n${cha}\n${crb}`)
    expect(mergeScoreLine(both, 'CHA2DS2-VA', chaUpdated)).toBe(`检查：略\n${chaUpdated}\n${crb}`)
    const similar = '【临床评分】CHA2DS2-VASc 2分：旧量表'
    expect(mergeScoreLine(similar, 'CHA2DS2-VA', cha)).toBe(`${similar}\n${cha}`)
  })
})
