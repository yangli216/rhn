import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { RhnApi } from '../../../shared/rhnApi'
import { Alert, Button, EmptyState, Icon, LoadingState, StatusBadge } from '../../../shared/ui'
import type { EnhancedQueueItem, VitalsSummary } from './queueTypes'

export interface PreEncounterBriefingCardProps {
  item: EnhancedQueueItem
  onClose: () => void
  onEnter: () => void
  busy?: boolean
  canEdit?: boolean
  api?: RhnApi
}

interface DisplayAllergy {
  name: string
  isHighRisk: boolean
}

export function PreEncounterBriefingCard({
  item,
  onClose,
  onEnter,
  busy = false,
  canEdit = true,
  api,
}: PreEncounterBriefingCardProps) {
  const isCritical = item.triageLevel === 'LEVEL_1_CRITICAL'
  const isUrgent = item.triageLevel === 'LEVEL_2_URGENT'

  // 1. 分诊记录按需查询
  const triageQuery = useQuery({
    queryKey: ['briefing-triage', item.encounterId],
    queryFn: async () => {
      if (!api || !item.encounterId) return null
      return api.outpatientTriage.getByEncounter(item.encounterId)
    },
    enabled: Boolean(api && item.encounterId),
    staleTime: 60 * 1000,
  })

  // 2. 过敏史按需查询
  const allergiesQuery = useQuery({
    queryKey: ['briefing-allergies', item.residentId],
    queryFn: async () => {
      if (!api || !item.residentId) return []
      return api.residents.allergies(item.residentId)
    },
    enabled: Boolean(api && item.residentId),
    staleTime: 60 * 1000,
  })

  // 3. 既往就诊历程按需查询
  const encountersQuery = useQuery({
    queryKey: ['briefing-encounters', item.residentId],
    queryFn: async () => {
      if (!api || !item.residentId) return []
      return api.encounters.byResident(item.residentId)
    },
    enabled: Boolean(api && item.residentId),
    staleTime: 60 * 1000,
  })

  const isLoading = Boolean(
    api && (
      (Boolean(item.encounterId) && triageQuery.isLoading) ||
      (Boolean(item.residentId) && allergiesQuery.isLoading) ||
      (Boolean(item.residentId) && encountersQuery.isLoading)
    )
  )

  const isError = Boolean(
    api && !isLoading && (
      (Boolean(item.encounterId) && triageQuery.isError) ||
      (Boolean(item.residentId) && allergiesQuery.isError) ||
      (Boolean(item.residentId) && encountersQuery.isError)
    )
  )

  // 合并分诊生命体征
  const effectiveVitals = useMemo<VitalsSummary | undefined>(() => {
    if (triageQuery.data) {
      const rec = triageQuery.data
      return {
        systolic: rec.systolic ?? item.vitals?.systolic,
        diastolic: rec.diastolic ?? item.vitals?.diastolic,
        temperature: rec.temperature ?? item.vitals?.temperature,
        pulseRate: rec.pulseRate ?? item.vitals?.pulseRate,
        spo2: rec.oxygenSaturation ?? item.vitals?.spo2,
        measuredAt: rec.triageTime ?? item.vitals?.measuredAt,
      }
    }
    return item.vitals
  }, [triageQuery.data, item.vitals])

  const hasVitals = Boolean(
    effectiveVitals && (
      effectiveVitals.systolic != null ||
      effectiveVitals.diastolic != null ||
      effectiveVitals.temperature != null ||
      effectiveVitals.pulseRate != null ||
      effectiveVitals.spo2 != null
    )
  )

  const effectiveTriageReason = useMemo(() => {
    return item.triageReason ?? triageQuery.data?.chiefComplaint ?? triageQuery.data?.symptoms
  }, [item.triageReason, triageQuery.data])

  // 合并药物过敏信息
  const effectiveAllergies = useMemo<DisplayAllergy[]>(() => {
    if (allergiesQuery.data && allergiesQuery.data.length > 0) {
      return allergiesQuery.data
        .filter((a) => a.clinicalStatus === 'ACTIVE' && a.assertionType === 'ALLERGY')
        .map((a) => ({
          name: a.substanceDisplay || a.reactionText || '未命名致敏物',
          isHighRisk: a.criticalityCode === 'HIGH' || a.reactionSeverity === 'SEVERE',
        }))
    }
    if (item.allergies && item.allergies.length > 0) {
      return item.allergies.map((name) => ({
        name,
        isHighRisk: false,
      }))
    }
    return []
  }, [allergiesQuery.data, item.allergies])

  const effectivePastConditions = item.pastConditions ?? []
  const effectiveMedications = item.currentMedications ?? []

  // 合并既往就诊历程（取最近 3 条门诊记录）
  const effectiveRecentVisits = useMemo<string[]>(() => {
    if (encountersQuery.data && encountersQuery.data.length > 0) {
      const past = encountersQuery.data
        .filter((e) => e.id !== item.encounterId && e.status !== 'CANCELLED')
        .sort((a, b) => (b.registeredAt || '').localeCompare(a.registeredAt || ''))
        .slice(0, 3)

      if (past.length > 0) {
        return past.map((e) => {
          const datePart = e.registeredAt ? e.registeredAt.slice(0, 10) : '近期'
          const diagPart = e.diagnoses && e.diagnoses.length > 0
            ? e.diagnoses.map((d) => d.display).filter(Boolean).join('、')
            : '门诊就诊'
          return `${datePart} · ${diagPart}`
        })
      }
    }
    return item.recentVisits ?? []
  }, [encountersQuery.data, item.encounterId, item.recentVisits])

  const hasAnyClinicalData = Boolean(
    hasVitals ||
    effectiveAllergies.length > 0 ||
    item.aiPreConsultation ||
    effectivePastConditions.length > 0 ||
    effectiveMedications.length > 0 ||
    item.reportSummary ||
    effectiveRecentVisits.length > 0
  )

  return (
    <div className="briefing-overlay" role="dialog" aria-modal="true" aria-labelledby="briefing-title">
      <div className="briefing-card">
        <header className="briefing-header">
          <div className="briefing-header__title">
            <span className="briefing-ticket">{item.ticketNo}</span>
            <div>
              <h3 id="briefing-title">
                {item.residentName}
                <small className="briefing-meta">
                  {item.genderText ?? '未知'} ·{' '}
                  {item.birthDate ? `${new Date().getFullYear() - parseInt(item.birthDate.slice(0, 4), 10)} 岁` : ''} ·{' '}
                  {item.healthRecordNo}
                </small>
              </h3>
              <div className="briefing-tags">
                <StatusBadge tone={isCritical ? 'danger' : isUrgent ? 'warning' : 'neutral'}>
                  {isCritical ? '🔴 危急抢救' : isUrgent ? '🟡 重点关注' : '🟢 常规候诊'}
                </StatusBadge>
                {item.publicHealthTags?.chronicLabel && (
                  <span className="briefing-tag briefing-tag--chronic">
                    🩺 {item.publicHealthTags.chronicLabel}
                  </span>
                )}
                {item.queueCategory === 'RETURN_VISIT' && (
                  <span className="briefing-tag briefing-tag--return">
                    🟣 回诊看报告
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="briefing-close-btn"
            onClick={onClose}
            aria-label="关闭临床画像卡"
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="briefing-body">
          {isLoading ? (
            <div className="briefing-loading-state" role="status" aria-live="polite">
              <LoadingState label="正在调阅患者临床画像…" />
              <div className="briefing-skeleton-group">
                <div className="briefing-skeleton-block" />
                <div className="briefing-skeleton-block" />
                <div className="briefing-skeleton-block" />
              </div>
            </div>
          ) : (
            <>
              {isError && (
                <Alert tone="error" placement="inline">
                  <div className="briefing-error-content">
                    <span>部分临床数据调阅失败，请检查网络或稍后重试</span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        if (triageQuery.isError) void triageQuery.refetch()
                        if (allergiesQuery.isError) void allergiesQuery.refetch()
                        if (encountersQuery.isError) void encountersQuery.refetch()
                      }}
                    >
                      重新调阅
                    </Button>
                  </div>
                </Alert>
              )}

              {/* 分诊生命体征 */}
              <section className="briefing-section briefing-vitals">
                <h4 className="briefing-section__title">
                  <Icon name="clinical" /> 分诊生命体征
                  {effectiveTriageReason && <span className="briefing-alert-text">（{effectiveTriageReason}）</span>}
                </h4>
                {hasVitals ? (
                  <div className="briefing-vitals-grid">
                    <div className={`vitals-item ${effectiveVitals?.systolic && effectiveVitals.systolic >= 140 ? 'is-abnormal' : ''}`}>
                      <span>血压</span>
                      <strong>{effectiveVitals?.systolic ?? '--'}/{effectiveVitals?.diastolic ?? '--'} <small>mmHg</small></strong>
                    </div>
                    <div className={`vitals-item ${effectiveVitals?.pulseRate && (effectiveVitals.pulseRate > 100 || effectiveVitals.pulseRate < 60) ? 'is-abnormal' : ''}`}>
                      <span>脉搏</span>
                      <strong>{effectiveVitals?.pulseRate ?? '--'} <small>次/分</small></strong>
                    </div>
                    <div className={`vitals-item ${effectiveVitals?.temperature && effectiveVitals.temperature >= 37.3 ? 'is-abnormal' : ''}`}>
                      <span>体温</span>
                      <strong>{effectiveVitals?.temperature ?? '--'} <small>℃</small></strong>
                    </div>
                    <div className="vitals-item">
                      <span>血氧 (SpO2)</span>
                      <strong>{effectiveVitals?.spo2 ?? '--'} <small>%</small></strong>
                    </div>
                  </div>
                ) : (
                  <p className="briefing-empty-text">本次就诊未录入分诊体征</p>
                )}
              </section>

              {/* AI 预问诊主诉与现病史 */}
              {item.aiPreConsultation && (
                <section className="briefing-section briefing-ai">
                  <h4 className="briefing-section__title">
                    <Icon name="sparkles" /> AI 预问诊画像提炼
                  </h4>
                  <div className="briefing-ai-summary">
                    <div className="briefing-ai-quote">
                      <strong>一句话主诉：</strong>
                      <span>{item.aiPreConsultation.chiefComplaintSummary}</span>
                    </div>
                    <p className="briefing-ai-draft">
                      <strong>现病史草稿：</strong>{item.aiPreConsultation.presentIllnessDraft}
                    </p>
                    {item.aiPreConsultation.symptomTags?.length > 0 && (
                      <div className="briefing-symptoms">
                        {item.aiPreConsultation.symptomTags.map((tag) => (
                          <span key={tag} className="symptom-chip">#{tag}</span>
                        ))}
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* 高危警示与过敏史 */}
              <section className="briefing-section briefing-alerts">
                <h4 className="briefing-section__title">
                  <Icon name="warning" /> ⚠️ 临床高危警示 & 过敏史
                </h4>
                <div className="briefing-alert-box">
                  {effectiveAllergies.length > 0 ? (
                    <ul className="briefing-list briefing-list--danger">
                      {effectiveAllergies.map((allergy, idx) => (
                        <li key={idx}>
                          <strong>药物过敏：</strong>{allergy.name}
                          {allergy.isHighRisk && <span className="risk-badge risk-badge--inline">高危</span>}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="briefing-empty-text">未登记明确药物过敏史</p>
                  )}
                  {item.aiPreConsultation?.riskFlags && item.aiPreConsultation.riskFlags.length > 0 && (
                    <div className="briefing-risks">
                      {item.aiPreConsultation.riskFlags.map((flag, idx) => (
                        <span key={idx} className="risk-badge">🚨 {flag}</span>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              {/* 既往慢性病与长期用药 */}
              <div className="briefing-two-columns">
                <section className="briefing-section">
                  <h4 className="briefing-section__title">
                    <Icon name="tasks" /> 既往慢性病史
                  </h4>
                  {effectivePastConditions.length > 0 ? (
                    <ul className="briefing-list">
                      {effectivePastConditions.map((cond, idx) => (
                        <li key={idx}>{cond}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="briefing-empty-text">暂无既往病史记录</p>
                  )}
                </section>

                <section className="briefing-section">
                  <h4 className="briefing-section__title">
                    <Icon name="pill" /> 长期/近期用药
                  </h4>
                  {effectiveMedications.length > 0 ? (
                    <ul className="briefing-list">
                      {effectiveMedications.map((med, idx) => (
                        <li key={idx}>{med}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="briefing-empty-text">无长期用药处方记录</p>
                  )}
                </section>
              </div>

              {/* 检验检查就绪度 */}
              {item.reportSummary && (
                <section className="briefing-section briefing-reports">
                  <h4 className="briefing-section__title">
                    <Icon name="clinical" /> 检验检查报告回传统计 ({item.reportSummary.totalCompleted}/{item.reportSummary.totalRequested} 就绪)
                  </h4>
                  {item.reportSummary.items && (
                    <div className="briefing-report-items">
                      {item.reportSummary.items.map((rep) => (
                        <div key={rep.id} className={`report-pill ${rep.abnormal ? 'is-abnormal' : ''}`}>
                          <span className="report-name">{rep.name}</span>
                          <span className="report-summary">{rep.summary}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* 近期就诊历程 */}
              {effectiveRecentVisits.length > 0 && (
                <section className="briefing-section">
                  <h4 className="briefing-section__title">
                    <Icon name="calendar" /> 近期就诊足迹
                  </h4>
                  <ul className="briefing-list briefing-list--timeline">
                    {effectiveRecentVisits.map((visit, idx) => (
                      <li key={idx}>{visit}</li>
                    ))}
                  </ul>
                </section>
              )}

              {/* 居中引导说明：当没有任何前置分诊与既往临床记录时 */}
              {!hasAnyClinicalData && (
                <EmptyState icon="info" title="暂无前置分诊与既往病史记录" size="inline" />
              )}
            </>
          )}
        </div>

        <footer className="briefing-footer">
          <Button variant="secondary" onClick={onClose}>
            关闭画像
          </Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!canEdit}
            title={canEdit ? `接诊 ${item.residentName}` : '当前账号无病历编辑权限'}
            onClick={() => {
              onClose()
              onEnter()
            }}
          >
            <Icon name="clinical" /> {item.aiPreConsultation ? '立即接诊并代入预问诊' : '立即接诊'}
          </Button>
        </footer>
      </div>
    </div>
  )
}
