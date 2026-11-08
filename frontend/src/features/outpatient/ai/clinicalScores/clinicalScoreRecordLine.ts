export const CLINICAL_SCORE_LINE_PREFIX = '【临床评分】'

/** Scale display name of a backend record line: “【临床评分】CHA2DS2-VA 3分…” → “CHA2DS2-VA”. */
export function scoreLineScaleName(line: string) {
  if (!line.startsWith(CLINICAL_SCORE_LINE_PREFIX)) return null
  const rest = line.slice(CLINICAL_SCORE_LINE_PREFIX.length)
  const end = rest.search(/\s/)
  const name = end < 0 ? rest : rest.slice(0, end)
  return name || null
}

/**
 * Writes one scale line into the record text: replaces the whole line that starts with
 * “【临床评分】<scaleName>” (followed by whitespace or the line end), otherwise appends it as a new last line.
 * Every other character of the doctor's text is kept unchanged, so several scales coexist.
 */
export function mergeScoreLine(text: string, scaleName: string, line: string) {
  const marker = `${CLINICAL_SCORE_LINE_PREFIX}${scaleName}`
  const value = line.replace(/[\r\n]+/g, ' ').trim()
  const lines = (text ?? '').split('\n')
  const matches = (candidate: string) => {
    const content = candidate.replace(/\r$/, '')
    return content.startsWith(marker) && (content.length === marker.length || /\s/.test(content[marker.length]))
  }
  const index = lines.findIndex(matches)
  if (index >= 0) {
    const carriageReturn = lines[index].endsWith('\r') ? '\r' : ''
    // Older duplicates of the same scale are removed so the record keeps exactly one current line.
    return lines.flatMap((candidate, position) => position === index ? [`${value}${carriageReturn}`]
      : matches(candidate) ? [] : [candidate]).join('\n')
  }
  if (!text) return value
  return text.endsWith('\n') ? `${text}${value}` : `${text}\n${value}`
}
