import { useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { Icon } from './Icon'
import { Tag } from './Workspace'

export interface TagInputProps {
  /** 已录入的条目；每项为一条独立的自由文本。 */
  value: string[]
  onChange: (next: string[]) => void
  placeholder?: string
  /** 条目数上限；达到后不再接受新条目。 */
  maxItems?: number
  /** 单条字符数上限。 */
  maxLength?: number
  disabled?: boolean
  className?: string
  id?: string
  /** 移除按钮的可访问名称，默认“移除 <条目>”。 */
  removeLabel?: (item: string) => string
  'aria-label'?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean | 'false' | 'true'
  'aria-required'?: boolean | 'false' | 'true'
}

/** 粘贴时按中英文逗号、顿号、分号和换行拆成多条；手工键入的标点保留在条目内。 */
const PASTE_SEPARATORS = /[,，、;；\r\n]+/

/**
 * 自由文本条目输入：回车或失焦生成一条，Backspace 删除末条，粘贴带分隔符的文本自动拆分。
 * 条目去首尾空白并去重。字典值的多选用 DictionarySelect，不用本组件。
 */
export function TagInput({
  value, onChange, placeholder, maxItems, maxLength, disabled = false, className = '', id,
  removeLabel = (item) => `移除 ${item}`,
  'aria-label': ariaLabel, 'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid, 'aria-required': ariaRequired,
}: TagInputProps) {
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const full = maxItems !== undefined && value.length >= maxItems

  const add = (candidates: string[]) => {
    const next = [...value]
    for (const candidate of candidates) {
      const item = (maxLength ? candidate.trim().slice(0, maxLength) : candidate).trim()
      if (!item || next.includes(item)) continue
      if (maxItems !== undefined && next.length >= maxItems) break
      next.push(item)
    }
    if (next.length !== value.length) onChange(next)
  }
  const commitDraft = () => {
    if (!draft.trim()) { if (draft) setDraft(''); return }
    add([draft])
    setDraft('')
  }
  const remove = (item: string) => onChange(value.filter((current) => current !== item))

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      // 条目输入框内的回车只生成条目，不提交所在表单。
      event.preventDefault()
      commitDraft()
    } else if (event.key === 'Backspace' && !draft && value.length > 0) {
      event.preventDefault()
      onChange(value.slice(0, -1))
    }
  }
  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData('text')
    if (!PASTE_SEPARATORS.test(text)) return
    event.preventDefault()
    add(`${draft}${text}`.split(PASTE_SEPARATORS))
    setDraft('')
  }

  return <div
    className={`ui-tag-input ${disabled ? 'is-disabled' : ''} ${className}`.trim()}
    onMouseDown={(event) => {
      if (disabled || event.target !== event.currentTarget) return
      event.preventDefault()
      inputRef.current?.focus()
    }}
  >
    {value.map((item) => <Tag key={item} className="ui-tag-input__item" title={item}>
      <span className="ui-tag-input__text">{item}</span>
      {!disabled && <button type="button" className="ui-tag-input__remove" aria-label={removeLabel(item)}
        onClick={() => remove(item)}><Icon name="close" /></button>}
    </Tag>)}
    <input
      ref={inputRef}
      id={id}
      className="ui-tag-input__input"
      value={draft}
      maxLength={maxLength}
      disabled={disabled}
      readOnly={full}
      placeholder={value.length === 0 ? placeholder : undefined}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      aria-invalid={ariaInvalid}
      aria-required={ariaRequired}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      onBlur={commitDraft}
    />
  </div>
}
