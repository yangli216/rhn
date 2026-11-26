import { describe, expect, it } from 'vitest'
import { fullPinyin, isLeftMatch, leftMatchTier, matchesPinyinOrText, normalizeSearchText, pinyinInitials } from './pinyinInitials'

describe('pinyinInitials & leftMatchTier', () => {
  it('normalizes query case and surrounding whitespace (AC 5, AC 6)', () => {
    expect(normalizeSearchText('  YL  ')).toBe('yl')
    expect(normalizeSearchText('M')).toBe('m')
    expect(normalizeSearchText('  yin  LIU  ')).toBe('yin liu')
  })

  it('extracts both pinyin initials and full pinyin accurately for medical terms (AC 1, AC 2)', () => {
    expect(pinyinInitials('引流管冲洗')).toBe('ylgcx')
    expect(fullPinyin('引流管冲洗')).toBe('yinliuguanchongxi')
    expect(pinyinInitials('复方氯化钠注射液')).toBe('fflhnzsy')
    expect(fullPinyin('复方氯化钠注射液')).toBe('fufanglvhuanazhusheye')
    expect(fullPinyin('游离前列腺特异性抗原测定(FPSA)')).toBe('youliqianliexianteyixingkangyuancedingfpsa')
  })

  it('matches initials, full pinyin and Chinese text with left-match tiering (AC 1-4)', () => {
    expect(matchesPinyinOrText('引流管冲洗', 'yinliu')).toBe(true)
    expect(matchesPinyinOrText('引流管冲洗', 'yl')).toBe(true)
    expect(isLeftMatch('引流管冲洗', 'yl')).toBe(true)
    expect(isLeftMatch('引流管冲洗', 'yinliu')).toBe(true)
    expect(isLeftMatch('引流管冲洗', '引流')).toBe(true)
    expect(isLeftMatch('中心引流管', '引流')).toBe(false)

    expect(leftMatchTier('yl', ['引流管冲洗'], [])).toBe(1)
    expect(leftMatchTier('yl', ['复方氯化钠注射液'], ['引流液'])).toBe(2)
    expect(leftMatchTier('yl', ['中心引流管'], [])).toBe(3)
    expect(leftMatchTier('m', ['吗丁啉'], [])).toBe(1)
    expect(leftMatchTier('M', ['复方氯化钠注射液'], ['MED-001'])).toBe(2)
    expect(leftMatchTier('m', ['复方氯化钠注射液'], ['ABC-001'])).toBe(3)
  })
})
