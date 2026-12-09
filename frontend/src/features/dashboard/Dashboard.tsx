import { useQuery } from '@tanstack/react-query'
import type { RhnApi } from '../../shared/rhnApi'
import { errorMessage } from '../../shared/rhnApi'
import { Button, EmptyState, Icon, type IconName, LoadingState, Panel, PanelHead, Tooltip } from '../../shared/ui'
import '../../styles/features/dashboard-analytics.css'
import { requirePortalSummary } from './portalSummary'
import { formatDateTimeParts } from '../../shared/format'
import { businessHour } from '../../shared/businessTime'

function greetingTime(): string {
  const hour = businessHour()
  if (hour < 6) return '夜深了'
  if (hour < 11) return '早上好'
  if (hour < 13) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

export function Dashboard({ api, contextKey, onStart, onOpenTasks, onNavigate }: {
  api: RhnApi
  contextKey: string
  onStart: () => void
  onOpenTasks: () => void
  onNavigate?: (path: string) => void
}) {
  const summary = useQuery({ queryKey: ['portal-summary', contextKey], queryFn: async () => requirePortalSummary(await api.portal.summary()), refetchInterval: 60_000 })
  const todayText = formatDateTimeParts(new Date(), { month: 'long', day: 'numeric', weekday: 'long' })
  const scopeTooltipContent = (
    <div className="portal-scope-tooltip">
      <p><strong>活跃居民：</strong>当前租户内启用的居民档案。</p>
      <p><strong>挂号与接诊：</strong>当前机构、科室的就诊记录；“今日”按机构时区统计，未单独设置时使用租户时区。</p>
      <p><strong>待办与通知：</strong>当前账号可见范围内的工作任务和消息。</p>
      <p>摘要每分钟刷新；待办处理结果请在对应业务中核实。</p>
    </div>
  )
  const completedCount = summary.data?.completedToday ?? 0
  const registeredCount = summary.data?.registeredToday ?? 0
  const completionRate = registeredCount > 0 ? Math.min(100, Math.round((completedCount / registeredCount) * 100)) : 0
  const totalNotifications = summary.data?.notifications.total ?? 0
  const unreadNotifications = summary.data?.notifications.unread ?? 0
  const readNotifications = Math.max(0, totalNotifications - unreadNotifications)
  const notificationReadRate = totalNotifications > 0 ? Math.min(100, Math.round((readNotifications / totalNotifications) * 100)) : 100

  return (
    <div className="dashboard-container">
      <section className="welcome-banner">
        <div className="welcome-banner__left">
          <div className="welcome-banner__meta">
            <span className="ui-eyebrow">个人工作门户</span>
            <span className="welcome-banner__divider" />
            <span className="welcome-banner__date">{todayText}</span>
          </div>
          <h1 className="welcome-banner__title">{greetingTime()}，开始今天的连续照护</h1>
          <p className="welcome-banner__desc">查看当前工作范围内的业务摘要、待办任务与通知，并进入相应业务处理。</p>
        </div>

        {summary.isSuccess && !summary.isFetching && (
          <div className="welcome-banner__quick-stats">
            <div className="welcome-banner__stat-pill">
              <span className="welcome-banner__stat-dot is-online" />
              <span>接诊中 <strong>{summary.data.inProgress}</strong> 人</span>
            </div>
            <div className="welcome-banner__stat-pill">
              <span className={`welcome-banner__stat-dot ${summary.data.tasks.overdue > 0 ? 'is-warning' : 'is-normal'}`} />
              <span>待处理 <strong>{summary.data.tasks.totalOpen}</strong> 项</span>
            </div>
          </div>
        )}

        <div className="welcome-banner__actions">
          <Button variant="primary" onClick={onStart}><Icon name="add" />办理门诊挂号</Button>
          <Button variant="secondary" onClick={onOpenTasks}><Icon name="tasks" />查看待办任务</Button>
        </div>
      </section>

      {(summary.isPending || summary.isFetching) && <LoadingState label="正在汇总工作台数据…" />}
      {summary.isError && <Panel><EmptyState icon="error" tone="danger" title="工作台摘要加载失败" copy={errorMessage(summary.error)}
        action={<Button variant="secondary" onClick={() => void summary.refetch()}>重新加载摘要</Button>} /></Panel>}
      {summary.isSuccess && !summary.isFetching && <>
        <section className="metric-grid" aria-label="今日业务摘要">
          <MetricCard tone="teal" icon="residents" label="活跃居民" value={summary.data.activeResidents} detail="统一居民主索引建档" />
          <MetricCard tone="blue" icon="clinical" label="今日挂号" value={summary.data.registeredToday} detail={`正在接诊 ${summary.data.inProgress} 人`} />
          <MetricCard tone="amber" icon="tasks" label="待办任务" value={summary.data.tasks.totalOpen}
            detail={summary.data.tasks.overdue > 0 ? `其中逾期 ${summary.data.tasks.overdue} 项` : '当前暂无逾期任务'}
            isUrgent={summary.data.tasks.overdue > 0}
            onClick={onOpenTasks} />
          <MetricCard tone="violet" icon="notification" label="未读消息" value={summary.data.notifications.unread}
            detail={`今日累计完成接诊 ${summary.data.completedToday} 人`} onClick={onOpenTasks} />
        </section>

        <section className="dashboard-grid">
          <Panel className="journey-panel">
            <PanelHead
              title="今日工作队列"
              meta={`${summary.data.tasks.totalOpen} 项待处理`}
              actions={
                <Tooltip content={scopeTooltipContent} openDelayMs={80}>
                  <Button variant="text" size="sm" className="portal-scope-trigger">
                    <Icon name="info" />统计范围
                  </Button>
                </Tooltip>
              }
            />
            <div className="journey-grid">
              <Button variant="secondary" className={`journey-card ${summary.data.tasks.ready > 0 ? 'is-active' : ''}`} onClick={onOpenTasks}>
                <div className="journey-card__header">
                  <span className="journey-card__tag">待认领工单</span>
                  <Icon name="chevron-right" />
                </div>
                <div className="journey-card__value">{summary.data.tasks.ready} <small>项</small></div>
                <div className="journey-card__desc">等待分派或认领处置</div>
              </Button>

              <Button variant="secondary" className={`journey-card ${summary.data.tasks.inProgress > 0 ? 'is-active' : ''}`} onClick={onOpenTasks}>
                <div className="journey-card__header">
                  <span className="journey-card__tag">正在处理中</span>
                  <Icon name="chevron-right" />
                </div>
                <div className="journey-card__value">{summary.data.tasks.inProgress} <small>项</small></div>
                <div className="journey-card__desc">当前正在推进跟进</div>
              </Button>

              <Button variant="secondary" className={`journey-card ${summary.data.tasks.overdue > 0 ? 'is-overdue' : ''}`} onClick={onOpenTasks}>
                <div className="journey-card__header">
                  <span className="journey-card__tag">已逾期任务</span>
                  <Icon name="chevron-right" />
                </div>
                <div className="journey-card__value">{summary.data.tasks.overdue} <small>项</small></div>
                <div className="journey-card__desc">{summary.data.tasks.overdue > 0 ? '需优先紧急处理' : '无逾期滞留任务'}</div>
              </Button>

              <Button variant="secondary" className={`journey-card ${summary.data.notifications.unread > 0 ? 'is-active' : ''}`} onClick={onOpenTasks}>
                <div className="journey-card__header">
                  <span className="journey-card__tag">未读通知消息</span>
                  <Icon name="chevron-right" />
                </div>
                <div className="journey-card__value">{summary.data.notifications.unread} <small>条</small></div>
                <div className="journey-card__desc">危急值与业务提醒</div>
              </Button>
            </div>
          </Panel>

          <Panel className="portal-progress-panel">
            <PanelHead title="今日运转进展" meta="每分钟自动刷新" />
            <div className="portal-progress-body">
              <div className="portal-progress-item">
                <div className="portal-progress-item__head">
                  <span>门诊接诊完结率</span>
                  <strong>{registeredCount > 0 ? `${completionRate}%` : '暂无挂号'}</strong>
                </div>
                <progress
                  className="portal-progress-bar"
                  value={completedCount}
                  max={Math.max(1, registeredCount)}
                  aria-label="门诊接诊完结率"
                />
                <small>已完成 {completedCount} / {registeredCount} 人次 · 正在接诊 {summary.data.inProgress} 人</small>
              </div>

              <div className="portal-progress-item">
                <div className="portal-progress-item__head">
                  <span>消息通知处理进度</span>
                  <strong>{totalNotifications > 0 ? `${notificationReadRate}%` : '暂无消息'}</strong>
                </div>
                <progress
                  className="portal-progress-bar portal-progress-bar--violet"
                  value={totalNotifications > 0 ? readNotifications : 1}
                  max={Math.max(1, totalNotifications)}
                  aria-label="消息通知处理进度"
                />
                <small>已读 {readNotifications} / {totalNotifications} 条 · 待处理通知 {unreadNotifications} 条</small>
              </div>

              <div className="portal-progress-foot">
                {summary.data.tasks.overdue > 0 ? (
                  <>
                    <span className="portal-progress-foot__alert">存在 {summary.data.tasks.overdue} 项逾期工单，建议立即跟进</span>
                    <Button variant="soft" size="sm" onClick={onOpenTasks}>优先处理</Button>
                  </>
                ) : (
                  <span className="portal-progress-foot__ok">今日各项队列运行平稳，按优先级有序处理待办</span>
                )}
              </div>
            </div>
          </Panel>
        </section>
      </>}

      <Panel className="capability-panel">
        <PanelHead title="业务快捷入口" />
        <div className="capabilities">
          <QuickAccessCard
            icon="stethoscope"
            name="门诊全科工作站"
            desc="排班挂号 · 医生接诊 · 病历处方"
            onClick={() => onNavigate?.('/outpatient/reception')}
          />
          <QuickAccessCard
            icon="hospital"
            name="住院病区工作站"
            desc="床位看板 · 医嘱流转 · 护理记录"
            onClick={() => onNavigate?.('/inpatient/doctor-station')}
          />
          <QuickAccessCard
            icon="pharmacy"
            name="药房调配与库存"
            desc="门诊发药 · 病区退药 · 进销存盘点"
            onClick={() => onNavigate?.('/pharmacy')}
          />
          <QuickAccessCard
            icon="user"
            name="居民健康档案"
            desc="居民资料查询与维护"
            onClick={() => onNavigate?.('/residents')}
          />
          <QuickAccessCard
            icon="billing"
            name="结算与预交金"
            desc="自费医保 · 预交金充值 · 出院结算"
            onClick={() => onNavigate?.('/billing')}
          />
        </div>
      </Panel>
    </div>
  )
}

function MetricCard({ tone, icon, label, value, detail, isUrgent, onClick }: {
  tone: string
  icon: IconName
  label: string
  value: string | number
  detail: string
  isUrgent?: boolean
  onClick?: () => void
}) {
  const content = (
    <>
      <div className={`metric-icon is-${tone}`}>
        <Icon name={icon} />
      </div>
      <div className="metric-info">
        <div className="metric-info__label-row">
          <span>{label}</span>
          {isUrgent && <span className="metric-info__urgent-dot" />}
        </div>
        <strong>{value}</strong>
        <small>{detail}</small>
      </div>
    </>
  )
  return onClick
    ? <button type="button" className={`metric-card metric-card--action ${isUrgent ? 'is-urgent' : ''}`} onClick={onClick}>{content}</button>
    : <div className="metric-card">{content}</div>
}

function QuickAccessCard({
  icon,
  name,
  desc,
  onClick,
}: {
  icon: IconName
  name: string
  desc: string
  onClick?: () => void
}) {
  return (
    <button type="button" className="quick-access-card" onClick={onClick}>
      <div className="quick-access-card__head">
        <div className="quick-access-card__icon">
          <Icon name={icon} />
        </div>

      </div>
      <div className="quick-access-card__body">
        <strong>{name}</strong>
        <p>{desc}</p>
      </div>
      <div className="quick-access-card__foot">
        <span className="quick-access-card__link">进入工作站</span>
        <Icon name="chevron-right" />
      </div>
    </button>
  )
}
