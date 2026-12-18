import type { KeyboardEvent } from 'react'

export const INPATIENT_SMART_SEARCH_ID = 'inpatient-smart-order-search'

export type InpatientDraftField = 'name' | 'dose' | 'route' | 'freq' | 'qty' | 'firstDay' | 'instructions'

export function inpatientOrderFieldId(localId: string, field: InpatientDraftField): string {
  return `inpatient-draft-${localId}-${field}`
}

export function focusInpatientControl(id: string) {
  if (typeof document === 'undefined') return
  const apply = () => {
    const el = document.getElementById(id)
    if (!el) return
    el.focus()
    if (el instanceof HTMLInputElement) {
      el.select()
    }
  }
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(apply)
  } else {
    apply()
  }
}

export function focusInpatientControlAfterSelection(id: string) {
  globalThis.setTimeout(() => focusInpatientControl(id), 0)
}

/** 聚焦住院医嘱智能检索框；可选自动展开下拉搜索面板以便立即打字。 */
export function focusInpatientSmartSearch(openPopover = true) {
  if (typeof document === 'undefined') return
  const tryFocus = () => {
    const searchInput = document.querySelector<HTMLInputElement>(
      '.ui-remote-search__popover .ui-remote-search__search input',
    )
    if (searchInput) {
      searchInput.focus()
      return true
    }
    const trigger = document.getElementById(INPATIENT_SMART_SEARCH_ID)
    if (trigger) {
      trigger.focus()
      if (openPopover && trigger.getAttribute('aria-expanded') !== 'true') {
        trigger.click()
      }
      return true
    }
    return false
  }

  tryFocus()
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      tryFocus()
      if (openPopover) {
        globalThis.setTimeout(() => {
          const searchInput = document.querySelector<HTMLInputElement>(
            '.ui-remote-search__popover .ui-remote-search__search input',
          )
          if (searchInput && document.activeElement !== searchInput) {
            searchInput.focus()
          }
        }, 40)
      }
    })
  }
}

export function advanceOnEnter(
  event: KeyboardEvent<HTMLElement>,
  next: { type: 'control'; id: string } | { type: 'search'; openPopover?: boolean },
) {
  if (event.key !== 'Enter' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (event.nativeEvent?.isComposing) return
  event.preventDefault()
  if (next.type === 'control') {
    focusInpatientControl(next.id)
  } else {
    focusInpatientSmartSearch(next.openPopover ?? true)
  }
}
