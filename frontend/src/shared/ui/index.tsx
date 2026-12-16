import {
  Children,
  cloneElement,
  createContext,
  useContext,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type PropsWithChildren,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import './query-filters.css'
import { Icon, type IconName } from './Icon'
import { Tooltip, type TooltipProps } from './Tooltip'
import type { SemanticTone } from '../presentation'

export { Icon, type IconName } from './Icon'
export { EditableTable, EditableRow, EditableCell, useEditableRowScope } from './EditableTable'
export { Popconfirm, type PopconfirmProps } from './Popconfirm'
export { ActionMenu, type ActionMenuItem } from './ActionMenu'
export { Tooltip, type TooltipProps }
export { Select, type SelectMultipleProps, type SelectOption, type SelectProps, type SelectSingleProps } from './Select'
export { DictionarySelect, type DictionarySelectProps } from './DictionarySelect'
export { useSystemEnum } from './useSystemEnum'
export { FormSelect } from './FormSelect'
export { TreePanel, type TreePanelMove, type TreePanelNode, type TreePanelProps } from './TreePanel'
export { RelationshipGraph, type RelationshipNode, type RelationshipEdge } from './RelationshipGraph'
export { GridAddressInput, type GridAddressInputProps, type GridAddressValue } from './GridAddressInput'
export { RemoteSearchSelect, type RemoteSearchOption, type RemoteSearchSelectProps } from './RemoteSearchSelect'
export {
  PatientIdentitySearch,
  unavailablePatientIdentityMethods,
  inferIntakeChannel,
  type PatientIdentityMethod,
  type PatientIdentityMethodId,
  type PatientIdentitySearchProps,
  type PatientIntakeChannel,
  type PatientIntakeMeta,
} from './PatientIdentitySearch'
export {
  ClinicalResourceSearch,
  type ClinicalResource,
  type ClinicalResourceOption,
  type ClinicalResourceSearchProps,
  type ClinicalResourceType,
  type OrderSearchMode,
} from './ClinicalResourceSearch'
export {
  DataTable,
  SearchField,
  SegmentedControl,
  SplitWorkspace,
  CellStack,
  ChoiceChip,
  DescriptionList,
  type DescriptionItem,
  ListItemButton,
  MetricStrip,
  type MetricItem,
  SelectableList,
  StatChips,
  type StatChipItem,
  Tag,
  tableCellClass,
  TableShell,
  Tabs,
  type TabItem,
  type TableColumnType,
  type TabsVariant,
} from './Workspace'

/** `soft`: lightweight brand action that looks like a hovered text button at rest. */
export type ButtonVariant = 'primary' | 'secondary' | 'text' | 'soft' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

export function Button({
  ref,
  variant = 'primary',
  size = 'md',
  busy = false,
  busyLabel = '处理中',
  children,
  disabled,
  className = '',
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  ref?: Ref<HTMLButtonElement>
  variant?: ButtonVariant
  size?: ButtonSize
  busy?: boolean
  busyLabel?: string
}) {
  return <button
    ref={ref}
    type={type}
    className={`ui-button ui-button--${variant} ui-button--${size} ${busy ? 'is-busy' : ''} ${className}`}
    disabled={disabled || busy}
    aria-busy={busy || undefined}
    {...props}
  >
    <span className="ui-button__label">{children}</span>
    {/* Spinner only, centred within the label's footprint; the text stays for assistive tech so short buttons never overflow. */}
    {busy && <span className="ui-button__busy" role="status"><span className="ui-spinner" aria-hidden="true" /><span className="visually-hidden">{busyLabel}</span></span>}
  </button>
}

export function IconButton({ icon, label, size = 'md', className = '', type = 'button', ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; /** `sm` is for dense table rows, where the default 40px target would stretch the row. */ size?: 'md' | 'sm' }) {
  return <button type={type} className={`ui-icon-button${size === 'sm' ? ' ui-icon-button--sm' : ''} ${className}`} aria-label={label} title={label} {...props}>
    <Icon name={icon} />
  </button>
}

/**
 * Standard icon action for title bars and group headers: compact text button (same height as other `sm` actions, so
 * the header does not grow), brand-coloured 20px icon, tight horizontal padding. Pass any icon node; its size and
 * stroke are normalised by `.ui-icon-action`. Use inside `IconActionGroup` when several sit side by side.
 */
export type IconActionButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> & {
  label: string
  icon: ReactNode
  count?: number
  busy?: boolean
  tooltip?: ReactNode | boolean
}

export function IconActionButton({ label, icon, count, title, tooltip = true, className = '', ...props }: IconActionButtonProps) {
  const tooltipContent = tooltip === true ? (title ?? label) : tooltip
  const button = (
    <Button size="sm" variant="text" className={`ui-icon-action ${className}`} aria-label={label}
      title={title ?? label} {...props}>{icon}
      {count != null && count > 0 && <span className="ui-icon-action__count" aria-hidden="true">{count}</span>}
    </Button>
  )
  if (!tooltipContent) return button
  return <Tooltip content={tooltipContent}>{button}</Tooltip>
}

export function IconActionGroup({ children, className = '' }: PropsWithChildren<{ className?: string }>) {
  return <div className={`ui-icon-action-group ${className}`}>{children}</div>
}

export function Panel({ children, className = '', embedded = false, ...props }: PropsWithChildren<HTMLAttributes<HTMLElement> & {
  /** 嵌入已提供外框的父级容器（如工作区详情面板）时，省略重复的外框、圆角与阴影。 */
  embedded?: boolean
}>) {
  return <section className={`ui-panel ${embedded ? 'ui-panel--embedded' : ''} ${className}`.trim()} {...props}>{children}</section>
}

export function PageHeader({ eyebrow, title, description, actions, compact = false }: {
  eyebrow?: string
  title: string
  description?: string
  actions?: ReactNode
  compact?: boolean
}) {
  return <header className={`ui-page-header ${compact ? 'is-compact' : ''} ${actions ? 'has-actions' : ''}`}>
    <div>
      {eyebrow && <span className="ui-eyebrow">{eyebrow}</span>}
      <h1>{title}</h1>
      {description && <p title={description}>{description}</p>}
    </div>
    {actions && <div className="ui-page-header__actions">{actions}</div>}
  </header>
}

export function PanelHead({ title, description, meta, actions, className = '', icon, level = 'panel' }: {
  title: ReactNode
  /** 标题下方的一行说明（次要色小字）。 */
  description?: ReactNode
  icon?: IconName
  meta?: ReactNode
  actions?: ReactNode
  className?: string
  /** panel 为面板主标题（16px）；section 为面板内的分区标题（14px，更矮），用于工具条式分区。 */
  level?: 'panel' | 'section'
}) {
  return <header className={`ui-panel__head ${level === 'section' ? 'ui-panel__head--section' : ''} ${actions ? 'has-actions' : ''} ${className}`}>
    {icon && <span className="ui-panel__icon" aria-hidden="true"><Icon name={icon} /></span>}
    {description ? <div className="ui-panel__titles"><h2>{title}</h2><small>{description}</small></div> : <h2>{title}</h2>}
    {meta && <span className="ui-panel__meta">{meta}</span>}
    {actions}
  </header>
}

export type PaginationMode = 'full' | 'compact' | 'simple' | 'mini'

export function Pagination({
  page,
  totalPages,
  onChange,
  total,
  pageSize,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50],
  label = '列表分页',
  left,
  mode = 'full',
  className = '',
}: {
  page: number
  totalPages: number
  onChange: (page: number) => void
  total?: number
  pageSize?: number
  onPageSizeChange?: (size: number) => void
  pageSizeOptions?: number[]
  label?: string
  left?: ReactNode
  mode?: PaginationMode
  className?: string
}) {
  if (totalPages <= 1 && total === undefined && pageSize === undefined && !left) return null
  const isMini = mode === 'mini'
  const isCompact = mode === 'compact'
  const showSize = (mode === 'full' || mode === 'compact') && pageSize !== undefined && Boolean(onPageSizeChange)
  const showTotal = !isMini && total !== undefined

  return <nav className={`ui-pagination ui-pagination--${mode} ${className}`.trim()} aria-label={label}>
    {left && !isMini && <div className="ui-pagination__left">{left}</div>}
    {showTotal && <span className="ui-pagination__total">共 {total} 条记录</span>}
    {showSize && onPageSizeChange && (
      <label className="ui-pagination__size">
        {!isCompact && <span>每页显示</span>}
        <select
          value={pageSize}
          onChange={(e) => onPageSizeChange(Number(e.target.value))}
          aria-label="每页显示条数"
        >
          {pageSizeOptions.map((opt) => (
            <option key={opt} value={opt}>
              {isCompact ? `${opt} 条/页` : `${opt} 条`}
            </option>
          ))}
        </select>
      </label>
    )}
    {totalPages > 0 && (
      <div className="ui-pagination__nav">
        <button
          type="button"
          disabled={page <= 0}
          onClick={() => onChange(page - 1)}
          aria-label="上一页"
          title="上一页"
        >
          {isMini ? '‹' : '上一页'}
        </button>
        <span className="ui-pagination__page-indicator">
          <strong>{page + 1}</strong> / {Math.max(1, totalPages)}
        </span>
        <button
          type="button"
          disabled={page >= totalPages - 1}
          onClick={() => onChange(page + 1)}
          aria-label="下一页"
          title="下一页"
        >
          {isMini ? '›' : '下一页'}
        </button>
      </div>
    )}
  </nav>
}

export type EmptyStateTone = 'brand' | 'neutral' | 'warning' | 'danger' | 'success'

export function EmptyState({ icon, glyph, title, copy, action, size = 'default', tone = 'brand' }: {
  icon?: IconName
  /** 无合适图标时用的单字符标记，如校验通过的“✓”。 */
  glyph?: string
  title: string
  copy?: string
  action?: ReactNode
  /** inline 为图标在左、文字在右的横排紧凑块，用于面板内的“已通过/无差异”等结论；compact 为无最小高度的小块提示，用于侧栏/卡片里的一两行说明。 */
  size?: 'default' | 'inline' | 'compact'
  /** 按业务场景区分图标语义色：brand 为当前焦点引导，neutral 为静默辅助/无数据，warning/danger/success 对应提示、错误与完成。 */
  tone?: EmptyStateTone
}) {
  const mark = icon ? <Icon name={icon} /> : glyph
  return <div className={`ui-empty-state ${size !== 'default' ? `ui-empty-state--${size}` : ''} ${tone !== 'brand' ? `ui-empty-state--${tone}` : ''}`.trim()}>
    {mark && <span className="ui-empty-state__icon" aria-hidden={glyph ? true : undefined}>{mark}</span>}
    {size !== 'default' ? <div><strong>{title}</strong>{copy && <p>{copy}</p>}</div> : <>
      <strong>{title}</strong>
      {copy && <p>{copy}</p>}
    </>}
    {action}
  </div>
}

export function LoadingState({ label = '正在加载…' }: { label?: string }) {
  return <div className="ui-loading-state" role="status" aria-live="polite">
    <span className="ui-spinner" aria-hidden="true" />
    <span>{label}</span>
  </div>
}

export type AlertTone = 'error' | 'warning' | 'success' | 'info'

const alertIcons: Record<AlertTone, IconName> = {
  error: 'error',
  warning: 'warning',
  success: 'success',
  info: 'info',
}

const defaultAlertDuration: Record<AlertTone, number> = {
  error: 8_000,
  warning: 8_000,
  success: 4_500,
  info: 5_000,
}

function alertText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(alertText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return alertText(node.props.children)
  return ''
}

function notificationViewport(host: Element) {
  const existing = Array.from(host.children).find((element) =>
    element instanceof HTMLElement && element.dataset.uiNotificationViewport === 'true')
  if (existing instanceof HTMLElement) return existing

  const viewport = document.createElement('div')
  viewport.className = 'ui-notification-viewport'
  viewport.dataset.uiNotificationViewport = 'true'
  viewport.setAttribute('aria-label', '系统提示')
  host.appendChild(viewport)
  return viewport
}

export function Alert({
  tone = 'error',
  placement = 'toast',
  children,
  className = '',
  duration,
  dismissible,
  onDismiss,
}: PropsWithChildren<{
  tone?: AlertTone
  /** 操作反馈用 toast；局部说明和警示用 inline，默认持续显示。 */
  placement?: 'toast' | 'inline'
  className?: string
  /** 自动关闭毫秒数；传 null 时持续显示，直到用户关闭或业务状态解除。 */
  duration?: number | null
  dismissible?: boolean
  onDismiss?: () => void
}>) {
  const assertive = tone === 'error' || tone === 'warning'
  const anchorRef = useRef<HTMLSpanElement>(null)
  const onDismissRef = useRef(onDismiss)
  const [target, setTarget] = useState<HTMLElement | null>(null)
  const [visible, setVisible] = useState(true)
  const isToast = placement === 'toast'
  const canDismiss = dismissible ?? isToast
  const messageKey = `${placement}:${tone}:${alertText(children)}`
  const resolvedDuration = duration === undefined ? (isToast ? defaultAlertDuration[tone] : null) : duration

  useLayoutEffect(() => {
    onDismissRef.current = onDismiss
  }, [onDismiss])

  useLayoutEffect(() => {
    if (!isToast || !anchorRef.current) { setTarget(null); return }
    const workspace = anchorRef.current.closest('.workspace-panel')
    setTarget(notificationViewport(workspace ?? document.body))
  }, [isToast])

  useEffect(() => {
    setVisible(true)
    if (resolvedDuration === null || resolvedDuration <= 0) return
    const timeout = window.setTimeout(() => {
      setVisible(false)
      onDismissRef.current?.()
    }, resolvedDuration)
    return () => window.clearTimeout(timeout)
  }, [messageKey, resolvedDuration])

  const dismiss = () => {
    setVisible(false)
    onDismissRef.current?.()
  }

  const notice = <div
    className={`ui-alert ui-alert--${tone} ${isToast ? 'ui-toast' : 'ui-alert--inline'} ${className}`}
    role={assertive ? 'alert' : 'status'}
    aria-live={assertive ? 'assertive' : 'polite'}
  >
    <Icon className="ui-alert__icon" name={alertIcons[tone]} />
    <div className="ui-alert__content">{children}</div>
    {canDismiss && <button className="ui-toast__close" type="button" aria-label="关闭提示" onClick={dismiss}>
      <Icon name="close" />
    </button>}
    {isToast && resolvedDuration !== null && resolvedDuration > 0 && <span className="ui-toast__timer" aria-hidden="true"
      style={{ '--ui-toast-duration': `${resolvedDuration}ms` } as CSSProperties} />}
  </div>

  if (!isToast) return visible ? notice : null
  return <>
    <span ref={anchorRef} className="ui-alert-anchor" aria-hidden="true" />
    {visible && target && createPortal(notice, target)}
  </>
}

function focusableElements(root: HTMLElement) {
  return Array.from(root.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )).filter((element) => !element.hasAttribute('hidden'))
}

const enterNavigableSelector = [
  'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"])',
  'select',
  'textarea',
  'button[role="combobox"]',
].join(', ')

function enterNavigableElements(form: HTMLFormElement) {
  return Array.from(form.querySelectorAll<HTMLElement>(enterNavigableSelector)).filter((element) => (
    !element.hasAttribute('disabled')
    && !element.hasAttribute('readonly')
    && !element.closest('[hidden]')
    && element.getAttribute('tabindex') !== '-1'
    && element.dataset.enterNavigation !== 'ignore'
  ))
}

function blocksEnterNavigation(control: HTMLElement) {
  const nativeControl = control as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  if (typeof nativeControl.checkValidity === 'function' && !nativeControl.checkValidity()) {
    nativeControl.reportValidity()
    return true
  }
  if (control.getAttribute('aria-invalid') === 'true' || control.closest('.ui-field')?.classList.contains('is-invalid')) {
    return true
  }
  return control.getAttribute('aria-required') === 'true' && control.classList.contains('is-placeholder')
}

function advanceDialogFormOnEnter(event: ReactKeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing
    || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return

  const target = event.target
  if (!(target instanceof HTMLElement) || target.matches('textarea, [contenteditable="true"]')
    || target.dataset.enterNavigation === 'ignore') return
  const control = target.closest<HTMLElement>(enterNavigableSelector)
  const form = control?.closest('form')
  if (!control || !form || !event.currentTarget.contains(form)) return

  if (blocksEnterNavigation(control)) {
    event.preventDefault()
    control.focus()
    return
  }

  const controls = enterNavigableElements(form)
  const next = controls[controls.indexOf(control) + 1]
  if (!next) return
  event.preventDefault()
  next.focus()
}

const DialogAncestors = createContext<string[]>([])

export function Dialog({
  title,
  eyebrow,
  description,
  onClose,
  children,
  footer,
  actions,
  closeOnBackdrop = true,
  size = 'default',
  className = '',
  style,
  initialFocusRef,
  enterNavigation = true,
  presentation = 'dialog',
  boundary,
}: PropsWithChildren<{
  title: string
  eyebrow?: string
  description?: string
  onClose: () => void
  footer?: ReactNode
  actions?: ReactNode
  closeOnBackdrop?: boolean
  size?: 'default' | 'wide' | 'xwide'
  className?: string
  style?: CSSProperties
  initialFocusRef?: RefObject<HTMLElement | null>
  enterNavigation?: boolean
  presentation?: 'dialog' | 'drawer' | 'panel'
  boundary?: HTMLElement | null
}>) {
  const ancestors = useContext(DialogAncestors)
  const dialogRef = useRef<HTMLDivElement>(null)
  const anchorRef = useRef<HTMLSpanElement>(null)
  const panelId = useId()
  const triggerRef = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null)
  const initialFocusTargetRef = useRef(initialFocusRef)
  const onCloseRef = useRef(onClose)
  const titleId = useId()
  const descriptionId = useId()
  const [drawerBounds, setDrawerBounds] = useState<CSSProperties | undefined>(() => {
    if (presentation === 'drawer' && boundary) {
      const { top, left, width, height } = boundary.getBoundingClientRect()
      return { top, left, width, height, right: 'auto', bottom: 'auto' }
    }
    return undefined
  })
  const [isPanelHidden, setIsPanelHidden] = useState(false)

  useLayoutEffect(() => {
    if (presentation !== 'drawer' || !boundary) return
    const measure = () => {
      const { top, left, width, height } = boundary.getBoundingClientRect()
      setDrawerBounds({ top, left, width, height, right: 'auto', bottom: 'auto' })
    }
    const checkVisibility = () => {
      const hidden = Boolean(
        (anchorRef.current && anchorRef.current.closest('[hidden]')) ||
        (boundary && boundary.closest('[hidden]'))
      )
      setIsPanelHidden(hidden)
      if (!hidden) measure()
    }
    measure()
    checkVisibility()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(boundary)

    const hostPanel = anchorRef.current?.closest('.workspace-panel') ?? document.getElementById('root')
    const mutationObserver = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(checkVisibility)
    if (hostPanel && mutationObserver) {
      mutationObserver.observe(hostPanel, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] })
      const appRoot = document.getElementById('root')
      if (appRoot && appRoot !== hostPanel) {
        mutationObserver.observe(appRoot, { attributes: true, attributeFilter: ['hidden'], subtree: true })
      }
    }

    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      observer?.disconnect()
      mutationObserver?.disconnect()
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [presentation, boundary])

  useLayoutEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const previouslyFocused = triggerRef.current
    const previousOverflow = document.body.style.overflow
    const applicationRoot = document.getElementById('root')
    const applicationWasInert = applicationRoot?.hasAttribute('inert') ?? false

    if (presentation === 'dialog') {
      document.body.style.overflow = 'hidden'
      applicationRoot?.setAttribute('inert', '')
    }

    const dialog = dialogRef.current
    if (presentation !== 'panel') {
      const focusable = dialog ? focusableElements(dialog) : []
      const autoFocusTarget = dialog?.querySelector<HTMLElement>('[autofocus]')
      const focusedInsideDialog = document.activeElement instanceof HTMLElement && dialog?.contains(document.activeElement)
        ? document.activeElement : null
      ;(initialFocusTargetRef.current?.current ?? focusedInsideDialog ?? autoFocusTarget ?? focusable[0] ?? dialog)?.focus({ preventScroll: true })
    }

    function handleKeyDown(event: KeyboardEvent) {
      const openDialogs = Array.from(document.querySelectorAll('[data-dialog-id]'))
      const topDialogs = openDialogs.filter(element => !openDialogs.some(other =>
        other.getAttribute('data-dialog-ancestors')?.split(' ').includes(element.getAttribute('data-dialog-id') ?? '')))
      if (topDialogs[topDialogs.length - 1] !== dialog) return
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab' || !dialog || presentation === 'panel') return
      const elements = focusableElements(dialog)
      if (elements.length === 0) {
        event.preventDefault()
        dialog.focus({ preventScroll: true })
        return
      }
      const first = elements[0]
      const last = elements[elements.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus({ preventScroll: true })
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus({ preventScroll: true })
      }
    }

    function handlePanelPointerDown(event: PointerEvent) {
      if (!closeOnBackdrop || !(event.target instanceof Node) || dialog?.contains(event.target)) return
      if (event.target instanceof Element) {
        const owner = event.target.closest('[data-dialog-owner]')?.getAttribute('data-dialog-owner')
        if (owner === panelId) return
        const targetDialog = event.target.closest('[data-dialog-id]')
          ?? Array.from(document.querySelectorAll('[data-dialog-id]')).find(element => element.getAttribute('data-dialog-id') === owner)
        if (targetDialog?.getAttribute('data-dialog-ancestors')?.split(' ').includes(panelId)) return
      }
      onCloseRef.current()
    }

    function handleAnotherPanelOpened(event: Event) {
      const openedId = (event as CustomEvent<string>).detail
      const openedDialog = Array.from(document.querySelectorAll('[data-dialog-id]')).find(element => element.getAttribute('data-dialog-id') === openedId)
      if (openedId !== panelId && !ancestors.includes(openedId) && !openedDialog?.getAttribute('data-dialog-ancestors')?.split(' ').includes(panelId)) onCloseRef.current()
    }

    document.addEventListener('keydown', handleKeyDown)
    if (presentation === 'panel') {
      document.addEventListener('pointerdown', handlePanelPointerDown, true)
      document.addEventListener('rhn:dialog-panel-opened', handleAnotherPanelOpened)
      document.dispatchEvent(new CustomEvent('rhn:dialog-panel-opened', { detail: panelId }))
    }
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('pointerdown', handlePanelPointerDown, true)
      document.removeEventListener('rhn:dialog-panel-opened', handleAnotherPanelOpened)
      if (presentation === 'dialog') {
        document.body.style.overflow = previousOverflow
        if (!applicationWasInert) applicationRoot?.removeAttribute('inert')
      }
      if (presentation !== 'panel' || dialog?.contains(document.activeElement)) {
        previouslyFocused?.focus({ preventScroll: true })
      }
    }
  }, [closeOnBackdrop, panelId, presentation])

  return <>
    <span ref={anchorRef} style={{ display: 'none' }} aria-hidden="true" />
    {createPortal(<div className={`ui-dialog-backdrop ${presentation !== 'dialog' ? `ui-dialog-backdrop--${presentation}` : ''}`}
      style={presentation === 'drawer' ? { ...drawerBounds, display: isPanelHidden ? 'none' : undefined } : undefined}
      onMouseDown={presentation !== 'panel' && closeOnBackdrop ? onClose : undefined}>
      <div
        ref={dialogRef}
        className={`ui-dialog ${presentation !== 'dialog' ? `ui-dialog--${presentation}` : ''} ${size !== 'default' ? `ui-dialog--${size}` : ''} ${className}`}
        style={style}
        role="dialog"
        data-dialog-id={panelId}
        data-dialog-ancestors={ancestors.join(' ')}
        aria-modal={presentation === 'dialog'}
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={enterNavigation ? advanceDialogFormOnEnter : undefined}
      >
        <div className="ui-dialog__head">
          <div className="ui-dialog__heading">
            {eyebrow && <span className="ui-eyebrow">{eyebrow}</span>}
            {eyebrow && <span className="ui-dialog__heading-sep" aria-hidden="true">·</span>}
            <h2 id={titleId}>{title}</h2>
          </div>
          {actions && <div className="ui-dialog__head-actions">{actions}</div>}
          <IconButton icon="close" label={presentation === 'dialog' ? '关闭弹窗' : presentation === 'drawer' ? '关闭抽屉' : '关闭面板'} onClick={onClose} />
        </div>
        {description && <p className="ui-dialog__description" id={descriptionId}>{description}</p>}
        <DialogAncestors.Provider value={[...ancestors, panelId]}>{children}</DialogAncestors.Provider>
        {footer && <div className="ui-form-actions">{footer}</div>}
      </div>
    </div>, document.body)}
  </>
}

type FormControlProps = {
  id?: string
  className?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean | 'false' | 'true'
  'aria-required'?: boolean | 'false' | 'true'
}

function FieldHint({ label, hint, hintId }: { label: ReactNode; hint: string; hintId: string }) {
  return <span className="ui-field__hint">
    <Tooltip content={hint} openDelayMs={80}>
      <button
        type="button"
        className="ui-field__hint-trigger"
        aria-label={typeof label === 'string' ? `查看${label}提示` : '查看字段提示'}
        aria-describedby={hintId}
      >
        <Icon name="info" />
      </button>
    </Tooltip>
    <span id={hintId} className="visually-hidden">{hint}</span>
  </span>
}

export function FormField({ label, error, hint, required = false, className = '', appearance = 'default', size = 'md', children }: {
  label: ReactNode
  error?: string
  hint?: string
  required?: boolean
  className?: string
  children: ReactElement<FormControlProps>
  appearance?: 'default' | 'document'
  /** sm 用于紧凑工具栏/行内编辑，与同行 size="sm" 的按钮、下拉同高；默认 md。 */
  size?: 'md' | 'sm'
}) {
  const generatedId = useId()
  const child = Children.only(children)
  const controlId = child.props.id ?? generatedId
  const hintId = `${controlId}-hint`
  const errorId = `${controlId}-error`
  const describedBy = [child.props['aria-describedby'], hint ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined
  const control = isValidElement<FormControlProps>(child) ? cloneElement(child, {
    id: controlId,
    className: `ui-field__control ${child.props.className ?? ''}`,
    'aria-invalid': error ? true : child.props['aria-invalid'],
    'aria-required': required ? true : child.props['aria-required'],
    'aria-describedby': describedBy,
  }) : child

  return <div className={`ui-field ${appearance === 'document' ? 'ui-field--document' : ''} ${size === 'sm' ? 'ui-field--sm' : ''} ${error ? 'is-invalid' : ''} ${className}`}>
    <div className="ui-field__label-row">
      <label className="ui-field__label" htmlFor={controlId}>{label}
        {required && <span className="ui-field__required" aria-hidden="true">*</span>}
      </label>
      {hint && <FieldHint label={label} hint={hint} hintId={hintId} />}
    </div>
    {control}
    {error && <small id={errorId} className="ui-field__message ui-field__error">{error}</small>}
  </div>
}

export type StatusTone = SemanticTone

export function StatusBadge({ tone = 'neutral', children, className = '' }: PropsWithChildren<{
  tone?: StatusTone
  className?: string
}>) {
  return <span className={`ui-badge ui-badge--${tone} ${className}`}>{children}</span>
}

export function ObjectContextBar({ avatar, eyebrow, title, description, identityStatus, facts, support, actions, compact = false, embedded = false }: {
  avatar: string
  eyebrow?: string
  title: string
  description: string
  identityStatus?: ReactNode
  facts?: Array<{ label: string; value: ReactNode }>
  support?: ReactNode
  actions?: ReactNode
  compact?: boolean
  embedded?: boolean
}) {
  const classes = ['ui-context-bar', compact ? 'ui-context-bar--compact' : '', embedded ? 'ui-context-bar--embedded' : '']
    .filter(Boolean).join(' ')
  return <section className={classes} aria-label={`${title}业务上下文`}>
    <div className="ui-context-bar__avatar" aria-hidden="true">{avatar}</div>
    <div className="ui-context-bar__identity">
      {eyebrow && <span className="ui-eyebrow">{eyebrow}</span>}
      {identityStatus ? <div className="ui-context-bar__identity-head"><h1>{title}</h1>{identityStatus}</div> : <h1>{title}</h1>}
      <p title={description}>{description}</p>
    </div>
    {facts && facts.length > 0 && <dl className="ui-context-bar__facts">
      {facts.map((fact) => <div className="ui-context-bar__fact" key={fact.label}>
        <dt>{fact.label}</dt><dd>{fact.value || '—'}</dd>
      </div>)}
    </dl>}
    {support && <div className="ui-context-bar__support">{support}</div>}
    {actions && <div className="ui-context-bar__actions">{actions}</div>}
  </section>
}

export function BackButton({ children, ...props }: PropsWithChildren<ButtonHTMLAttributes<HTMLButtonElement>>) {
  return <button type="button" className="ui-back-link" {...props}><Icon name="arrow-left" />{children}</button>
}

export function PlannedPage({ title, copy }: { title: string; copy: string }) {
  return <>
    <PageHeader eyebrow="产品能力地图" title={title} />
    <Panel className="planned-page">
      <Icon name="roadmap" />
      <h2>已纳入建设路线图</h2>
      <p>{copy}</p>
      <div className="planned-rule" aria-hidden="true"><i /><i /><i /></div>
    </Panel>
  </>
}

export * from './DateRangePicker'
export * from '../utils/dateRange'
export * from './Switch'
export * from './UnitNumberInput'
export { PasswordInput, type PasswordInputProps } from './PasswordInput'
export * from './BodySiteSelect'
export * from './DatePicker'
export * from './DateTimePicker'
export { TagInput, type TagInputProps } from './TagInput'
export { Input, type InputProps } from './Input'
export { FilterToolbar, ToolbarSlot, StatusFooterBar, type ToolbarSlotWidth, type StatusFooterItem } from './StationPrimitives'

export { AnchoredPanel } from './AnchoredPanel'
