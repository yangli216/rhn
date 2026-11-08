import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { RhnApi } from '../../shared/rhnApi'
import {
  DEFAULT_QUERY_PRESETS,
  formatDate,
  offsetDays,
  parseDate,
  type DateRange,
} from '../../shared/utils/dateRange'
import { Alert, Button, DateRangePicker, FormField, Icon, LoadingState, EmptyState, PageHeader, Select } from '../../shared/ui'
import { registrationData, registrationSpecs } from './registrationReportData'
import './analytics-reports.css'
import { formatNumber } from '../../shared/utils/precision'
import { businessToday } from '../../shared/businessTime'

interface DepartmentStat {
  deptId: string
  deptName: string
  regCount: number
  patientCount: number
  cancelCount: number
  cancelRate: number
  validCount: number
  shareRate: number
}

interface TrendPoint {
  date: string
  regCount: number
  cancelCount: number
  validCount: number
}

export function OutpatientRegistrationReport({ api }: { api: RhnApi }) {
  const navigate = useNavigate()

  // 查询条件：近 7 天预设
  const [dateRange, setDateRange] = useState<DateRange>(() => {
    const now = parseDate(businessToday())
    return {
      from: formatDate(offsetDays(now, -6)),
      to: formatDate(now),
    }
  })
  const [scope, setScope] = useState<'AUTHORIZED' | 'CURRENT'>('AUTHORIZED')
  const [viewType, setViewType] = useState<'trend' | 'department'>('trend')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // 统计数据状态
  const [trendData, setTrendData] = useState<TrendPoint[]>([])
  const [deptStats, setDeptStats] = useState<DepartmentStat[]>([])
  const [totalReg, setTotalReg] = useState(0)
  const [totalPat, setTotalPat] = useState(0)
  const [totalCancel, setTotalCancel] = useState(0)

  const requestVersion = useRef(0)

  // 执行统计查询
  const rangeIncomplete = !dateRange.from || !dateRange.to
  const loadData = async () => {
    const version = ++requestVersion.current
    setError('')
    // 统计周期被清空时不发起查询，提示补全日期，而不是当作服务异常。
    if (rangeIncomplete) {
      setTrendData([]); setDeptStats([]); setTotalReg(0); setTotalCancel(0); setTotalPat(0)
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const [trend, departments] = await Promise.all(
        registrationSpecs(dateRange, scope).map((spec) => api.analytics.queryPage(spec)),
      )
      const trendResult = registrationData(trend)
      const deptResult = registrationData(departments)
      if (version !== requestVersion.current) return
      setTotalReg(trendResult.totalReg)
      setTotalCancel(trendResult.totalCancel)
      setTotalPat(trendResult.totalPat)
      setTrendData(trendResult.points.map((p) => ({
        date: p.key, regCount: p.regCount, cancelCount: p.cancelCount,
        validCount: Math.max(0, p.regCount - p.cancelCount),
      })))
      setDeptStats(deptResult.points.map((p) => ({
        deptId: p.key, deptName: p.label, regCount: p.regCount, patientCount: p.patientCount,
        cancelCount: p.cancelCount,
        cancelRate: p.regCount > 0 ? Number((p.cancelCount / p.regCount * 100).toFixed(1)) : 0,
        validCount: Math.max(0, p.regCount - p.cancelCount),
        shareRate: deptResult.totalReg > 0 ? Number((p.regCount / deptResult.totalReg * 100).toFixed(1)) : 0,
      })).sort((a, b) => b.regCount - a.regCount || a.deptId.localeCompare(b.deptId)))
    } catch {
      if (version !== requestVersion.current) return
      setTrendData([])
      setDeptStats([])
      setTotalReg(0)
      setTotalCancel(0)
      setTotalPat(0)
      setError('统计分析服务响应异常，未展示统计结果，请刷新重试。')
    } finally {
      if (version === requestVersion.current) setLoading(false)
    }
  }

  useEffect(() => {
    void loadData()
    return () => { requestVersion.current += 1 }
  }, [dateRange, scope, api])

  // KPI 计算
  const validCount = Math.max(0, totalReg - totalCancel)
  const cancelRate = totalReg > 0 ? ((totalCancel / totalReg) * 100).toFixed(1) : '0.0'
  const validRate = totalReg > 0 ? ((validCount / totalReg) * 100).toFixed(1) : '0.0'

  // 最大挂号值（用于图表比例）
  const maxTrend = useMemo(() => Math.max(1, ...trendData.map((d) => d.regCount)), [trendData])
  const maxDept = useMemo(() => Math.max(1, ...deptStats.map((d) => d.regCount)), [deptStats])

  return (
    <section className="analytics-report-page" aria-label="门诊挂号统计报表">
      <PageHeader
        eyebrow="统计分析 · 固化业务报表"
        title="门诊挂号与号源统计"
        description="统计门诊各科室挂号总量、有效挂号人次、退号量与去重挂号患者数，支持按日趋势追踪及科室横向对比。"
        actions={
          <div className="analytics-page-actions">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                navigate('/analytics/explore')
              }}
              title="跳转至 AI 分析助手展开即席探索"
            >
              <Icon name="sparkles" /> AI 探索此数据
            </Button>
            <Button variant="secondary" size="sm" disabled={loading || Boolean(error)} onClick={() => window.print()} title="打印或导出此报表">
              <Icon name="print" /> 打印报表
            </Button>
            <Button size="sm" onClick={() => void loadData()} busy={loading} disabled={rangeIncomplete}>
              <Icon name="refresh" /> 刷新统计
            </Button>
          </div>
        }
      />

      {error && <Alert tone="warning">{error}</Alert>}

      {/* 顶部多维筛选工具条 */}
      <div className="analytics-filter-strip ui-query-filters">
        <FormField label="统计周期">
          <DateRangePicker
            value={dateRange}
            onChange={(nextRange: DateRange) => setDateRange(nextRange)}
            presets={DEFAULT_QUERY_PRESETS}
          />
        </FormField>

        <FormField label="机构与科室范围" className="ui-query-filter--wide">
          <Select
            value={scope}
            onChange={(value) => setScope(value as 'AUTHORIZED' | 'CURRENT')}
            aria-label="科室统计范围"
            clearable={false} searchable={false}
            options={[{ value: 'AUTHORIZED', label: '全院可访问科室（综合分析）' },
              { value: 'CURRENT', label: '当前登录科室' }]}
          />
        </FormField>

        <div className="analytics-filter-group analytics-filter-tabs">
          <button
            type="button"
            className={`analytics-view-tab ${viewType === 'trend' ? 'is-active' : ''}`}
            onClick={() => setViewType('trend')}
          >
            <Icon name="roadmap" /> 每日趋势视图
          </button>
          <button
            type="button"
            className={`analytics-view-tab ${viewType === 'department' ? 'is-active' : ''}`}
            onClick={() => setViewType('department')}
          >
            <Icon name="hospital" /> 科室分布对比
          </button>
        </div>
      </div>

      {/* 4 列高密度 KPI 概览看板 */}
      {!loading && !error && <div className="analytics-kpi-grid">
        <article className="analytics-kpi-card analytics-kpi-card--primary">
          <span className="analytics-kpi-label">挂号总人次</span>
          <div className="analytics-kpi-val-row">
            <strong>{formatNumber(totalReg)}</strong>
            <small>人次</small>
          </div>
          <p className="analytics-kpi-sub">
            按所选周期与可访问科室汇总挂号流水
          </p>
        </article>

        <article className="analytics-kpi-card analytics-kpi-card--success">
          <span className="analytics-kpi-label">有效挂号人次</span>
          <div className="analytics-kpi-val-row">
            <strong>{formatNumber(validCount)}</strong>
            <small>人次</small>
          </div>
          <p className="analytics-kpi-sub">
            有效挂号率 <span className="analytics-tag-accent">{validRate}%</span> · 挂号总量减退号量，非实际接诊量
          </p>
        </article>

        <article className="analytics-kpi-card analytics-kpi-card--warning">
          <span className="analytics-kpi-label">退号总量与退号率</span>
          <div className="analytics-kpi-val-row">
            <strong>{formatNumber(totalCancel)}</strong>
            <small>人次</small>
          </div>
          <p className="analytics-kpi-sub">
            综合退号率 <span className="analytics-tag-warn">{cancelRate}%</span> · 包含窗口及线上退号
          </p>
        </article>

        <article className="analytics-kpi-card analytics-kpi-card--info">
          <span className="analytics-kpi-label">去重挂号患者数</span>
          <div className="analytics-kpi-val-row">
            <strong>{formatNumber(totalPat)}</strong>
            <small>人</small>
          </div>
          <p className="analytics-kpi-sub">
            按所选周期对挂号患者去重，包含退号记录
          </p>
        </article>
      </div>}

      {!loading && !error && totalReg === 0 && (rangeIncomplete
        ? <EmptyState icon="tasks" title="请选择统计周期" copy="选择开始和结束日期后自动统计。" />
        : <EmptyState icon="tasks" title="所选范围内暂无挂号记录" copy="请调整统计周期或科室范围后重试。" />)}
      {loading && <LoadingState label="正在汇总各科室挂号业务数据..." />}

      {/* 主体分析内容区：PC 宽屏协同双栏或复合图表 */}
      {!loading && !error && totalReg > 0 && (
        <div className="analytics-report-content">
          {viewType === 'trend' ? (
            <div className="analytics-split-layout">
              {/* 左侧：每日挂号趋势图 */}
              <div className="analytics-chart-box">
                <div className="analytics-box-head">
                  <h3>
                    <Icon name="roadmap" /> 每日挂号与退号走势柱状图
                  </h3>
                  <span className="analytics-box-meta">单位：人次</span>
                </div>

                <div className="analytics-trend-chart-wrap">
                  <div className="analytics-bars-container">
                    {trendData.map((pt) => {
                      const regPct = Math.round((pt.regCount / maxTrend) * 100)
                      const cancelPct = Math.round((pt.cancelCount / maxTrend) * 100)
                      return (
                        <div key={pt.date} className="analytics-bar-col" title={`${pt.date}：挂号 ${pt.regCount}，退号 ${pt.cancelCount}`}>
                          <div className="analytics-bar-track">
                            <div className="analytics-bar-fill" style={{ height: `${regPct}%` }}>
                              <span className="analytics-bar-num">{pt.regCount}</span>
                            </div>
                            {pt.cancelCount > 0 && (
                              <div
                                className="analytics-bar-fill-cancel"
                                style={{ height: `${Math.max(4, cancelPct)}%` }}
                              />
                            )}
                          </div>
                          <span className="analytics-bar-date">{pt.date.slice(5)}</span>
                        </div>
                      )
                    })}
                  </div>
                  <div className="analytics-legend">
                    <span className="analytics-legend-item">
                      <i className="legend-box legend-box--reg" /> 挂号人次
                    </span>
                    <span className="analytics-legend-item">
                      <i className="legend-box legend-box--cancel" /> 退号人次
                    </span>
                  </div>
                </div>
              </div>

              {/* 右侧：每日挂号统计详表 */}
              <div className="analytics-table-box">
                <div className="analytics-box-head">
                  <h3>
                    <Icon name="tasks" /> 每日挂号流水明细
                  </h3>
                  <span className="analytics-box-meta">共 {trendData.length} 个自然日</span>
                </div>
                <div className="analytics-table-wrap">
                  <table className="analytics-data-table">
                    <thead>
                      <tr>
                        <th>日期</th>
                        <th style={{ textAlign: 'right' }}>挂号人次</th>
                        <th style={{ textAlign: 'right' }}>有效挂号</th>
                        <th style={{ textAlign: 'right' }}>退号人次</th>
                        <th style={{ textAlign: 'right' }}>有效挂号率</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trendData.map((pt) => {
                        const rate = pt.regCount > 0 ? ((pt.validCount / pt.regCount) * 100).toFixed(1) : '0.0'
                        return (
                          <tr key={pt.date}>
                            <td>
                              <strong>{pt.date}</strong>
                            </td>
                            <td style={{ textAlign: 'right' }}>{formatNumber(pt.regCount)}</td>
                            <td style={{ textAlign: 'right', color: 'var(--color-success)' }}>
                              {formatNumber(pt.validCount)}
                            </td>
                            <td style={{ textAlign: 'right', color: pt.cancelCount > 0 ? 'var(--color-warning)' : 'inherit' }}>
                              {pt.cancelCount}
                            </td>
                            <td style={{ textAlign: 'right' }}>{rate}%</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <div className="analytics-split-layout">
              {/* 左侧：科室排行柱形条 */}
              <div className="analytics-chart-box">
                <div className="analytics-box-head">
                  <h3>
                    <Icon name="hospital" /> 科室挂号量横向对比排行
                  </h3>
                  <span className="analytics-box-meta">按总量降序</span>
                </div>
                <div className="analytics-rank-list">
                  {deptStats.map((d, index) => {
                    const pct = Math.round((d.regCount / maxDept) * 100)
                    return (
                      <div key={d.deptId} className="analytics-rank-row">
                        <span className={`analytics-rank-badge ${index < 3 ? 'is-top' : ''}`}>
                          {index + 1}
                        </span>
                        <span className="analytics-rank-name" title={d.deptName}>
                          {d.deptName}
                        </span>
                        <div className="analytics-rank-bar-bg">
                          <div className="analytics-rank-bar-fill" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="analytics-rank-val">{formatNumber(d.regCount)} 人次</span>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* 右侧：科室汇总全景表 */}
              <div className="analytics-table-box">
                <div className="analytics-box-head">
                  <h3>
                    <Icon name="tasks" /> 各科室挂号与退号综合统计全景表
                  </h3>
                  <span className="analytics-box-meta">查询范围内 {deptStats.length} 个临床科室</span>
                </div>
                <div className="analytics-table-wrap">
                  <table className="analytics-data-table">
                    <thead>
                      <tr>
                        <th>排名</th>
                        <th>科室名称</th>
                        <th style={{ textAlign: 'right' }}>挂号总量</th>
                        <th style={{ textAlign: 'right' }}>去重挂号患者数</th>
                        <th style={{ textAlign: 'right' }}>退号人次</th>
                        <th style={{ textAlign: 'right' }}>退号率</th>
                        <th style={{ textAlign: 'right' }}>范围内占比</th>
                      </tr>
                    </thead>
                    <tbody>
                      {deptStats.map((d, index) => (
                        <tr key={d.deptId}>
                          <td>{index + 1}</td>
                          <td>
                            <strong>{d.deptName}</strong>
                          </td>
                          <td style={{ textAlign: 'right' }}>{formatNumber(d.regCount)}</td>
                          <td style={{ textAlign: 'right' }}>{formatNumber(d.patientCount)}</td>
                          <td style={{ textAlign: 'right', color: d.cancelCount > 0 ? 'var(--color-warning)' : 'inherit' }}>
                            {d.cancelCount}
                          </td>
                          <td style={{ textAlign: 'right' }}>{d.cancelRate}%</td>
                          <td style={{ textAlign: 'right' }}>{d.shareRate}%</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <th colSpan={2}>查询范围合计</th>
                        <th style={{ textAlign: 'right' }}>{formatNumber(totalReg)}</th>
                        <th style={{ textAlign: 'right' }}>{formatNumber(totalPat)}</th>
                        <th style={{ textAlign: 'right' }}>{formatNumber(totalCancel)}</th>
                        <th style={{ textAlign: 'right' }}>{cancelRate}%</th>
                        <th style={{ textAlign: 'right' }}>{totalReg > 0 ? '100.0%' : '—'}</th>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
