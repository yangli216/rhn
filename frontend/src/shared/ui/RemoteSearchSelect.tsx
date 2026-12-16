import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'
import { Button } from './index'
import { errorMessage } from '../api/httpClient'
import { useTabVisible } from '../hooks/focusLayout'

export interface RemoteSearchOption<T = unknown> {
  value: string
  label: string
  code: string
  description?: string
  tags?: string[]
  raw?: T
  disabled?: boolean
}

export interface RemoteSearchSelectProps<T = unknown> {
  id?: string
  name?: string
  className?: string
  size?: 'sm' | 'md'
  value?: RemoteSearchOption<T>
  onChange: (option?: RemoteSearchOption<T>) => void
  loadOptions: (query: string) => Promise<RemoteSearchOption<T>[]>
  placeholder?: string
  searchPlaceholder?: string
  minChars?: number
  debounceMs?: number
  resultLimit?: number
  cacheResults?: boolean
  disabled?: boolean
  clearable?: boolean
  showCode?: boolean
  emptyText?: string
  popoverMinWidth?: number
  open?: boolean
  onOpenChange?: (open: boolean) => void
  defaultOpen?: boolean
  autoFocus?: boolean
  openOnFocus?: boolean
  popoverHeader?: ReactNode
  'aria-label'?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean | 'false' | 'true'
  'aria-required'?: boolean | 'false' | 'true'
}

interface PopoverPosition {
  top?: number
  bottom?: number
  left: number
  width: number
  maxHeight: number
  placement: 'top' | 'bottom'
}

export function RemoteSearchSelect<T>({
  id,
  name,
  className = '',
  size = 'md',
  value,
  onChange,
  loadOptions,
  placeholder = '输入关键字检索',
  searchPlaceholder = '输入名称、编码或拼音码',
  minChars = 1,
  debounceMs = 250,
  resultLimit = 30,
  cacheResults = true,
  disabled = false,
  clearable = true,
  showCode = true,
  emptyText = '未找到匹配结果',
  popoverMinWidth = 540,
  open: controlledOpen,
  onOpenChange,
  defaultOpen = false,
  autoFocus = false,
  openOnFocus = true,
  popoverHeader,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  'aria-required': ariaRequired,
}: RemoteSearchSelectProps<T>) {
  const generatedId = useId()
  const controlId = id ?? generatedId
  const listboxId = `${controlId}-listbox`
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const pointerInteractingRef = useRef(false)
  const justClosedRef = useRef(false)
  const requestSequence = useRef(0)
  const cacheRef = useRef(new Map<string, RemoteSearchOption<T>[]>() )
  const isControlledOpen = controlledOpen !== undefined
  const [internalOpen, setInternalOpen] = useState(defaultOpen && !value)
  const open = isControlledOpen ? Boolean(controlledOpen) : internalOpen
  const tabVisible = useTabVisible()

  const setOpen = useCallback((nextOpen: boolean) => {
    if (!isControlledOpen) {
      setInternalOpen(nextOpen)
    }
    onOpenChange?.(nextOpen)
  }, [isControlledOpen, onOpenChange])

  useEffect(() => {
    if (!tabVisible && open) setOpen(false)
  }, [tabVisible, open, setOpen])

  const prevValueRef = useRef(value)
  useEffect(() => {
    if (value && value !== prevValueRef.current) {
      setOpen(false)
    }
    prevValueRef.current = value
  }, [value, setOpen])
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState<RemoteSearchOption<T>[]>([])
  const [activeIndex, setActiveIndex] = useState(-1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [retryAttempt, setRetryAttempt] = useState(0)
  const [popoverPosition, setPopoverPosition] = useState<PopoverPosition>()
  const normalizedQuery = query.trim()

  useEffect(() => {
    cacheRef.current.clear()
    requestSequence.current += 1
  }, [loadOptions, cacheResults])

  useEffect(() => {
    if (!open || disabled || normalizedQuery.length < minChars) {
      requestSequence.current += 1
      setOptions([])
      setLoading(false)
      setError('')
      setActiveIndex(-1)
      return
    }
    const sequence = ++requestSequence.current
    const cached = cacheResults ? cacheRef.current.get(normalizedQuery) : undefined
    if (cached) {
      setOptions(cached)
      setActiveIndex(firstEnabledIndex(cached))
      setLoading(false)
      setError('')
      return
    }
    setOptions([])
    setActiveIndex(-1)
    setLoading(true)
    setError('')
    const timer = window.setTimeout(() => {
      Promise.resolve().then(() => loadOptions(normalizedQuery))
        .then((items) => {
          if (sequence !== requestSequence.current) return
          const next = items.slice(0, resultLimit)
          if (cacheResults) cacheRef.current.set(normalizedQuery, next)
          setOptions(next)
          setActiveIndex(firstEnabledIndex(next))
        })
        .catch((error) => {
          if (sequence !== requestSequence.current) return
          setOptions([])
          setActiveIndex(-1)
          setError(`检索失败：${errorMessage(error)}`)
        })
        .finally(() => {
          if (sequence === requestSequence.current) setLoading(false)
        })
    }, debounceMs)
    return () => {
      window.clearTimeout(timer)
      if (sequence === requestSequence.current) requestSequence.current += 1
    }
  }, [cacheResults, debounceMs, disabled, loadOptions, minChars, normalizedQuery, open, resultLimit, retryAttempt])

  useEffect(() => {
    if (!open) return
    function closeFromOutside(event: PointerEvent) {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !popoverRef.current?.contains(target)) {
        justClosedRef.current = true
        setOpen(false)
        window.requestAnimationFrame(() => { justClosedRef.current = false })
      }
    }
    document.addEventListener('pointerdown', closeFromOutside)
    return () => document.removeEventListener('pointerdown', closeFromOutside)
  }, [open])

  useLayoutEffect(() => {
    if (!open) return
    function updatePosition() {
      const trigger = triggerRef.current
      if (!trigger) return
      const rect = trigger.getBoundingClientRect()
      const margin = 12
      const gap = 4
      const availableBelow = window.innerHeight - rect.bottom - gap - margin
      const availableAbove = rect.top - gap - margin
      const placement = availableBelow < 300 && availableAbove > availableBelow ? 'top' : 'bottom'
      const availableHeight = placement === 'bottom' ? availableBelow : availableAbove
      const width = Math.min(Math.max(rect.width, popoverMinWidth), Math.max(0, window.innerWidth - margin * 2))
      const left = Math.min(Math.max(margin, rect.left), Math.max(margin, window.innerWidth - width - margin))
      setPopoverPosition({
        left,
        width,
        maxHeight: Math.max(160, Math.min(420, availableHeight)),
        top: placement === 'bottom' ? rect.bottom + gap : undefined,
        bottom: placement === 'top' ? window.innerHeight - rect.top + gap : undefined,
        placement,
      })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open])

  useEffect(() => {
    if (open && popoverPosition) searchRef.current?.focus()
  }, [open, popoverPosition])

  useEffect(() => {
    if (autoFocus && !defaultOpen) triggerRef.current?.focus()
  }, [autoFocus, defaultOpen])

  useEffect(() => {
    if (!open) {
      requestSequence.current += 1
      setQuery('')
      setOptions([])
      setActiveIndex(-1)
      setLoading(false)
      setError('')
      setPopoverPosition(undefined)
    }
  }, [open])

  function select(option: RemoteSearchOption<T>) {
    if (disabled || loading || error || option.disabled) return
    justClosedRef.current = true
    setOpen(false)
    window.requestAnimationFrame(() => { justClosedRef.current = false })
    onChange(option)
    window.requestAnimationFrame(() => {
      if (document.activeElement === searchRef.current) {
        triggerRef.current?.focus()
      }
    })
  }

  function moveActive(direction: 1 | -1) {
    const next = nextEnabledIndex(activeIndex, direction, options)
    if (next >= 0) setActiveIndex(next)
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      moveActive(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      const active = options[activeIndex]
      if (active && !active.disabled) {
        event.preventDefault()
        select(active)
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      justClosedRef.current = true
      setOpen(false)
      window.setTimeout(() => {
        justClosedRef.current = false
      }, 150)
      triggerRef.current?.focus()
    }
  }

  function handleTriggerFocus(event: React.FocusEvent<HTMLButtonElement>) {
    if (disabled || open || pointerInteractingRef.current || justClosedRef.current) return
    const relatedTarget = event.relatedTarget as Node | null
    const fromInside = Boolean(
      (relatedTarget && rootRef.current?.contains(relatedTarget)) ||
      (relatedTarget && popoverRef.current?.contains(relatedTarget))
    )
    if (!fromInside && (openOnFocus || !value)) {
      setOpen(true)
    }
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      setOpen(true)
      return
    }
    // 当在触发器按键时直接打字（拼音首字母、数字等），转入搜索框并打开
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      setQuery(event.key)
      setOpen(true)
    }
  }

  const prompt = normalizedQuery.length < minChars
    ? `请输入至少 ${minChars} 个字符开始检索`
    : loading ? '正在检索…'
      : error || (options.length === 0 ? emptyText : '')

  return <div className={`ui-remote-search ${size === 'sm' ? 'ui-remote-search--sm' : ''} ${open ? 'is-open' : ''}`} ref={rootRef}>
    {name && <input type="hidden" name={name} value={value?.value ?? ''} disabled={disabled} />}
    <button
      ref={triggerRef}
      id={controlId}
      type="button"
      role="combobox"
      className={`ui-remote-search__trigger ${value ? '' : 'is-placeholder'} ${className}`}
      aria-label={ariaLabel}
      aria-controls={listboxId}
      aria-describedby={ariaDescribedBy}
      aria-expanded={open}
      aria-haspopup="listbox"
      aria-invalid={ariaInvalid}
      aria-required={ariaRequired}
      disabled={disabled}
      onPointerDown={() => {
        pointerInteractingRef.current = true
      }}
      onPointerUp={() => {
        window.requestAnimationFrame(() => {
          pointerInteractingRef.current = false
        })
      }}
      onFocus={handleTriggerFocus}
      onClick={() => {
        pointerInteractingRef.current = false
        if (!open) setOpen(true)
        else searchRef.current?.focus()
      }}
      onKeyDown={handleTriggerKeyDown}
    >
      <span className="ui-remote-search__value">{value?.label ?? placeholder}</span>
      {value && showCode && <code>{value.code}</code>}
      <Icon name="search" />
    </button>
    {open && tabVisible && !disabled && popoverPosition && createPortal(<div
      ref={popoverRef}
      className="ui-remote-search__popover"
      data-placement={popoverPosition.placement}
      style={{ top: popoverPosition.top, bottom: popoverPosition.bottom, left: popoverPosition.left,
        width: popoverPosition.width, maxHeight: popoverPosition.maxHeight }}
    >
      {popoverHeader}
      <label className="ui-remote-search__search">
        <span className="visually-hidden">远程检索</span>
        <Icon name="search" />
        <input
          ref={(el) => {
            searchRef.current = el
            if (el && open && document.activeElement !== el) {
              el.focus()
            }
          }}
          value={query}
          placeholder={searchPlaceholder}
          autoComplete="off"
          aria-controls={listboxId}
          aria-activedescendant={activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined}
          aria-autocomplete="list"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleSearchKeyDown}
        />
        {loading ? <span className="ui-spinner" aria-hidden="true" /> : query && <button type="button"
          aria-label="清除检索内容" onClick={() => { setQuery(''); searchRef.current?.focus() }}>
          <Icon name="close" />
        </button>}
      </label>
      <div id={listboxId} className="ui-remote-search__list" role="listbox">
        {prompt && <div className={`ui-remote-search__empty ${error ? 'is-error' : ''}`} role={error ? 'alert' : 'status'}>
          {prompt}
          {error && <Button size="sm" variant="secondary" onClick={() => {
            cacheRef.current.delete(normalizedQuery)
            setRetryAttempt(attempt => attempt + 1)
          }}>重新检索</Button>}
        </div>}
        {options.map((option, index) => <button
          key={option.value}
          id={`${listboxId}-option-${index}`}
          type="button"
          role="option"
          className={`ui-remote-search__option ${index === activeIndex ? 'is-active' : ''} ${value?.value === option.value ? 'is-selected' : ''}`}
          aria-selected={value?.value === option.value}
          disabled={option.disabled}
          onClick={() => {
            select(option)
          }}
          onMouseMove={() => { if (!option.disabled && activeIndex !== index) setActiveIndex(index) }}
        >
          <span className="ui-remote-search__option-main" title={option.description}>
            <span className="ui-remote-search__option-head">
              <strong>{option.label}</strong>
              {option.tags && option.tags.length > 0 && (
                <span className="ui-remote-search__tags">
                  {option.tags.map((tag) => (
                    <span
                      key={tag}
                      className={`ui-remote-search__tag ${
                        tag === '医嘱组套' || tag === '组套'
                          ? 'is-orderset'
                          : tag === '西药'
                          ? 'is-type is-med'
                          : tag === '中成药'
                          ? 'is-type is-patent'
                          : tag === '草药'
                          ? 'is-type is-herbal'
                          : tag === '检验'
                          ? 'is-type is-lab'
                          : tag === '检查'
                          ? 'is-type is-exam'
                          : tag === '治疗'
                          ? 'is-type is-treatment'
                          : tag === '需皮试' || tag === '孕妇慎用'
                          ? 'is-danger'
                          : tag === '基药'
                          ? 'is-success'
                          : tag === '处方药'
                          ? 'is-rx'
                          : ''
                      }`}
                      title={tag}
                    >
                      {tag}
                    </span>
                  ))}
                </span>
              )}
            </span>
            {option.description && <small className="ui-remote-search__desc">{option.description}</small>}
          </span>
          <span className="ui-remote-search__option-code">{showCode && <code>{option.code}</code>}
            {value?.value === option.value && <Icon name="check" />}</span>
        </button>)}
      </div>
      {clearable && value && <button className="ui-remote-search__clear" type="button" onClick={() => {
        onChange(undefined)
        setOpen(false)
        triggerRef.current?.focus()
      }}>清空选择</button>}
    </div>, document.body)}
  </div>
}

function firstEnabledIndex(options: RemoteSearchOption[]) {
  return options.findIndex((option) => !option.disabled)
}

function nextEnabledIndex(current: number, direction: 1 | -1, options: RemoteSearchOption[]) {
  let index = current + direction
  if (current < 0 && direction === -1) index = options.length - 1
  while (index >= 0 && index < options.length) {
    if (!options[index].disabled) return index
    index += direction
  }
  return -1
}
