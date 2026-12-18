import { useLayoutEffect, useRef, type ComponentProps, type FormEventHandler, type ReactNode } from 'react'
import { PageHeader, Panel, SplitWorkspace, TableShell } from '../index'
import './page-templates.css'

type PageProps = ComponentProps<typeof PageHeader> & { feedback?: ReactNode }

/** 固定头尾；pane 由正文滚动，content 将滚动交给内部 TableShell 等独立区域。 */
export function WorkspacePane({ label, header, footer, children, scroll = 'pane', resetScrollKey, embedded = false, className = '' }: {
  label: string
  header?: ReactNode
  footer?: ReactNode
  children: ReactNode
  scroll?: 'pane' | 'content'
  resetScrollKey?: string | number
  embedded?: boolean
  className?: string
}) {
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (body.current) { body.current.scrollTop = 0; body.current.scrollLeft = 0 }
  }, [resetScrollKey])
  return <Panel embedded={embedded} className={`ui-page-template__pane-frame ${embedded ? 'ui-workspace-pane--embedded' : ''} ${className}`.trim()} aria-label={label}>
    {header && <div className="ui-page-template__pane-header">{header}</div>}
    <div ref={body} className={`ui-page-template__pane-body ${scroll === 'content' ? 'is-content-scroll' : ''}`}
      role={scroll === 'pane' ? 'region' : undefined} aria-label={scroll === 'pane' ? `${label}内容` : undefined}
      tabIndex={scroll === 'pane' ? 0 : undefined}>{children}</div>
    {footer && <div className="ui-page-template__pane-footer">{footer}</div>}
  </Panel>
}

/** WorkbenchPage 主作业/辅助区的标准正文：模板留白与独立滚动；固定标题放在它之前。 */
export function PaneBody({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return <div className={`ui-page-template__pane-body ${className}`} role="region" aria-label={label} tabIndex={0}>{children}</div>
}

/**
 * 自定义列数的作业区：占满 PageHeader 以下的剩余高度，列之间用统一面板间距，滚动只发生在各列的 WorkspacePane 正文内。
 * 业务页不要自己写 grid + align-items: start，也不要自己设置内边距或视口高度。
 */
export function WorkspaceColumns({ columns, label, flush = false, children, className = '' }: {
  /** grid-template-columns 的值，例如 "19rem minmax(0, 1fr) 22rem"。 */
  columns: string
  label?: string
  /** 嵌入实体白卡内时平铺无外框，列间以 1px 竖线分隔。 */
  flush?: boolean
  children: ReactNode
  className?: string
}) {
  return <div className={`ui-workspace-columns ${flush ? 'ui-workspace-columns--flush' : ''} ${className}`.trim()} style={{ gridTemplateColumns: columns }} role={label ? 'group' : undefined} aria-label={label}>{children}</div>
}

function PageFrame({ children, feedback, compact = true, ...header }: PageProps & { children: ReactNode }) {
  return <section className="ui-page-template" aria-label={header.title}>
    <PageHeader {...header} compact={compact} />
    {feedback}
    {children}
  </section>
}

/** children 是 DataTable 或加载/空/失败状态；不要再包一层 TableShell。 */
export function ListPage({ filters, footer, resetScrollKey, children, ...page }: PageProps & {
  filters: ReactNode
  footer?: ReactNode
  resetScrollKey?: string | number
  children: ReactNode
}) {
  return <PageFrame {...page}>
    <div className="ui-page-template__toolbar ui-query-filters">{filters}</div>
    <Panel className="ui-page-template__results">
      <TableShell footer={footer} scrollLabel={`${page.title}结果`} resetScrollKey={resetScrollKey}>{children}</TableShell>
    </Panel>
  </PageFrame>
}

/** 筛选、上下文与分页放入固定插槽，正文默认各自滚动。 */
export function MasterDetailPage({ navigation, navigationLabel, navigationHeader, navigationFooter, navigationResetScrollKey,
  detailHeader, detailFooter, detailLabel = '详情', detailScroll = 'pane', detailResetScrollKey, children, ...page }: PageProps & {
  navigation: ReactNode
  navigationLabel: string
  navigationHeader?: ReactNode
  navigationFooter?: ReactNode
  navigationResetScrollKey?: string | number
  detailHeader?: ReactNode
  detailFooter?: ReactNode
  detailLabel?: string
  detailScroll?: 'pane' | 'content'
  detailResetScrollKey?: string | number
  children: ReactNode
}) {
  return <PageFrame {...page}>
    <SplitWorkspace className="ui-page-template__master-detail">
      <WorkspacePane label={navigationLabel} header={navigationHeader} footer={navigationFooter} resetScrollKey={navigationResetScrollKey}>{navigation}</WorkspacePane>
      <WorkspacePane label={detailLabel} header={detailHeader} footer={detailFooter} scroll={detailScroll} resetScrollKey={detailResetScrollKey}>{children}</WorkspacePane>
    </SplitWorkspace>
  </PageFrame>
}

/** 依据内容区可用宽度适配，避免浏览器宽度足够但 AppShell 侧栏挤压主作业区。 */
export function WorkbenchPage({ queue, queueLabel, queueHeader, queueFooter, context, reference, referenceLabel, children, ...page }: PageProps & {
  queue: ReactNode
  queueLabel: string
  queueHeader?: ReactNode
  queueFooter?: ReactNode
  context?: ReactNode
  reference: ReactNode
  referenceLabel: string
  children: ReactNode
}) {
  return <PageFrame {...page}>
    <div className="ui-page-template__workbench">
      <WorkspacePane label={queueLabel} header={queueHeader} footer={queueFooter}>{queue}</WorkspacePane>
      <div className="ui-page-template__clinical">
        <Panel className="ui-page-template__pane">
          {context}
          {children}
        </Panel>
        <Panel className="ui-page-template__pane" aria-label={referenceLabel}>{reference}</Panel>
      </div>
    </div>
  </PageFrame>
}

/** fields 用 ui-page-template__fields 分组；唯一主提交放在 footer。 */
export function FormPage({ children, footer, onSubmit, ...page }: Omit<PageProps, 'actions'> & {
  children: ReactNode
  footer: ReactNode
  onSubmit: FormEventHandler<HTMLFormElement>
}) {
  return <PageFrame {...page}>
    <form className="ui-page-template__form" onSubmit={onSubmit}>
      <div className="ui-page-template__form-body">{children}</div>
      <footer className="ui-page-template__footer">{footer}</footer>
    </form>
  </PageFrame>
}

/**
 * 工作站级页签外壳：固化两层表面体系（白底统一顶栏/筛选条 + L0 淡灰画布或满铺正文 + 底部统计条），
 * 顶栏与筛选工具栏共享同一 `16px` 左右内边距，确保 Tab、筛选栏、卡片与表格左边缘落在同一条垂直基准线上。
 */
export function StationWorkspacePage({
  title,
  tabs,
  actions,
  header,
  toolbar,
  feedback,
  footer,
  surface = 'canvas',
  className = '',
  children,
}: {
  title: string
  tabs?: ReactNode
  actions?: ReactNode
  header?: ReactNode
  toolbar?: ReactNode
  feedback?: ReactNode
  footer?: ReactNode
  surface?: 'canvas' | 'fill'
  className?: string
  children: ReactNode
}) {
  return (
    <section className={`ui-page-template ui-station-page ${className}`.trim()} aria-label={title}>
      {header}
      {(tabs || actions || toolbar) && (
        <header className="ui-station-page__header">
          {(tabs || actions) && (
            <div className="ui-station-page__topbar">
              <div className="ui-station-page__tabs">{tabs}</div>
              {actions && <div className="ui-station-page__actions">{actions}</div>}
            </div>
          )}
          {toolbar}
        </header>
      )}
      {feedback}
      <div className={`ui-station-page__body ${surface === 'fill' ? 'is-fill' : 'is-canvas'}`}>
        {children}
      </div>
      {footer}
    </section>
  )
}
