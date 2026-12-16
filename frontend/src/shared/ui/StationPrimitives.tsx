import { Fragment, type ReactNode } from 'react'

export type ToolbarSlotWidth = 'xs' | 'sm' | 'md' | 'lg' | 'auto'

/** 工具栏控件定宽槽位，防止 Select / SearchField / Input 默认 `width: 100%` 在弹性行中撑爆换行。 */
export function ToolbarSlot({ width = 'auto', className = '', children }: {
  width?: ToolbarSlotWidth
  className?: string
  children: ReactNode
}) {
  return (
    <div className={`ui-toolbar-slot ${width !== 'auto' ? `ui-toolbar-slot--${width}` : ''} ${className}`.trim()}>
      {children}
    </div>
  )
}

/** 统一单行紧凑工具栏：左放筛选条件，右放搜索/定宽下拉/视图切换。 */
export function FilterToolbar({ left, right, label, className = '' }: {
  left?: ReactNode
  right?: ReactNode
  label?: string
  className?: string
}) {
  return (
    <div
      className={`ui-filter-toolbar ${className}`.trim()}
      role={label ? 'toolbar' : undefined}
      aria-label={label}
    >
      {left && <div className="ui-filter-toolbar__left">{left}</div>}
      {right && <div className="ui-filter-toolbar__right">{right}</div>}
    </div>
  )
}

export interface StatusFooterItem {
  label: string
  value: ReactNode
  tone?: 'default' | 'warning' | 'danger' | 'info'
  separatorBefore?: boolean
}

/** 底部常驻实时统计条：固定 32px 紧凑白底条，统一等宽数字与右侧扩展操作槽位。 */
export function StatusFooterBar({ items, actions, label, className = '' }: {
  items: StatusFooterItem[]
  actions?: ReactNode
  label: string
  className?: string
}) {
  return (
    <footer role="region" aria-label={label} className={`ui-status-footer ${className}`.trim()}>
      <div className="ui-status-footer__items">
        {items.map((item, index) => (
          <Fragment key={`${index}-${item.label}`}>
            {item.separatorBefore && <span className="ui-status-footer__sep" aria-hidden="true">|</span>}
            <span className={`ui-status-footer__item ${item.tone && item.tone !== 'default' ? `is-${item.tone}` : ''}`.trim()}>
              {item.label} <b>{item.value}</b>
            </span>
          </Fragment>
        ))}
      </div>
      {actions && <div className="ui-status-footer__actions">{actions}</div>}
    </footer>
  )
}
