import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { genderLabel } from '../format'
import { formatAge } from '../utils/displayFormat'
import type { Resident } from '../model'
import { Icon, type IconName } from './Icon'

export type PatientIdentityMethodId = 'CARD' | 'FACE' | 'ELECTRONIC_CREDENTIAL' | string

export type PatientIntakeChannel =
  | 'INSURANCE_CODE'      // 电子医保码 / 医保电子凭证扫码
  | 'INSURANCE_CARD'      // 医保卡 / 社保卡读卡
  | 'ID_CARD'             // 二代身份证
  | 'HEALTH_CARD'         // 电子健康卡 / 居民健康卡
  | 'MANUAL'              // 手工检索 (姓名/拼音/电话/病历号)
  | 'APPOINTMENT'         // 预约带入
  | 'TRIAGE'              // 分诊带入

export interface PatientIntakeMeta {
  channel: PatientIntakeChannel
  identifier?: string
}

export interface PatientIdentityMethod {
  id: PatientIdentityMethodId
  label: string
  icon?: IconName
  description?: string
  unavailableReason?: string
  channel?: PatientIntakeChannel
  identify?: () => Promise<Resident | null>
}

export interface PatientIdentitySearchProps {
  search: (query: string) => Promise<Resident[]>
  queryKey: string
  selected?: Resident | null
  onSelect: (resident: Resident) => void
  onSelectWithMeta?: (resident: Resident, meta: PatientIntakeMeta) => void
  onClear?: () => void
  methods?: PatientIdentityMethod[]
  placeholder?: string
  emptyTitle?: string
  emptyCopy?: string
  minimumQueryLength?: number
  autoFocus?: boolean
  disabled?: boolean
  compact?: boolean
  showInitialEmpty?: boolean
  showSelectedSummary?: boolean
  hideResultsWhenSelected?: boolean
  className?: string
  getOptionDisabledReason?: (resident: Resident) => string | undefined
  /** 候选行附加状态标签（如已在院标示）。 */
  renderOptionBadge?: (resident: Resident) => ReactNode
  /** 无匹配结果时的空态操作按钮（如快捷建档入口）。 */
  candidateAction?: (query: string) => ReactNode
  emptyAction?: (query: string) => ReactNode
  inputRef?: React.Ref<HTMLInputElement>
}

export const unavailablePatientIdentityMethods: PatientIdentityMethod[] = [
  { id: 'CARD', label: '读卡', icon: 'card', unavailableReason: '读卡设备接口尚未配置', channel: 'INSURANCE_CARD' },
  { id: 'FACE', label: '人脸', icon: 'face', unavailableReason: '人脸识别接口尚未配置', channel: 'MANUAL' },
  { id: 'ELECTRONIC_CREDENTIAL', label: '电子凭证', icon: 'credential', unavailableReason: '电子凭证接口尚未配置', channel: 'INSURANCE_CODE' },
]

export function inferIntakeChannel(query?: string): PatientIntakeChannel {
  if (!query) return 'MANUAL'
  const trimmed = query.trim()
  // 18位或15位居民身份证
  if (/^\d{17}[\dXx]$/.test(trimmed) || /^\d{15}$/.test(trimmed)) {
    return 'ID_CARD'
  }
  // 医保电子凭证特征：常见为20~28位纯数字，或者以特定医保前缀开头
  if (/^\d{20,28}$/.test(trimmed) || /^INS_|^YBM_|^EC\d{10,}/i.test(trimmed)) {
    return 'INSURANCE_CODE'
  }
  // 社保卡特征：包含 SSC 或特定卡标识
  if (/^SSC[\d\w]+/i.test(trimmed)) {
    return 'INSURANCE_CARD'
  }
  return 'MANUAL'
}

function errorText(error: unknown) {
  if (error instanceof Error && error.message) return error.message
  return '患者识别失败，请稍后重试'
}

function uniqueIdentityKind(query: string) {
  if (/^\d{17}[\dXx]$/.test(query) || /^\d{15}$/.test(query)) return '身份证'
  if (/^(?=.*\d)[A-Za-z0-9-]{8,}$/.test(query)) return '证件号或卡号'
  return null
}

export function PatientIdentitySearch({
  search,
  queryKey,
  selected,
  onSelect,
  onSelectWithMeta,
  onClear,
  methods = unavailablePatientIdentityMethods,
  placeholder = '输入姓名、身份证、卡号或健康档案号',
  emptyTitle = '查找患者',
  emptyCopy = '输入姓名等要素后，从候选列表中确认患者。',
  minimumQueryLength = 2,
  autoFocus = false,
  disabled = false,
  compact = false,
  showInitialEmpty = true,
  showSelectedSummary = true,
  hideResultsWhenSelected = false,
  className = '',
  getOptionDisabledReason,
  renderOptionBadge,
  candidateAction,
  emptyAction,
  inputRef,
}: PatientIdentitySearchProps) {
  const [query, setQuery] = useState('')
  const [submitted, setSubmitted] = useState('')
  const [lookupKind, setLookupKind] = useState<string | null>(null)
  const [autoResolvedQuery, setAutoResolvedQuery] = useState('')
  const [methodBusy, setMethodBusy] = useState('')
  const [methodError, setMethodError] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [shortQueryAttempted, setShortQueryAttempted] = useState(false)
  const [needsSearch, setNeedsSearch] = useState(false)
  const normalized = query.trim()
  const residents = useQuery({
    queryKey: ['patient-identity-search', queryKey, submitted],
    queryFn: () => search(submitted),
    enabled: submitted.length >= minimumQueryLength,
  })
  const candidates = residents.data ?? []
  const availableMethods = methods.filter((method) => Boolean(method.identify))
  const selectableCandidates = useMemo(() => candidates.filter((resident) =>
    !getOptionDisabledReason?.(resident)), [candidates, getOptionDisabledReason])

  const dispatchSelect = useCallback((resident: Resident, meta: PatientIntakeMeta) => {
    onSelect(resident)
    onSelectWithMeta?.(resident, meta)
  }, [onSelect, onSelectWithMeta])

  useEffect(() => {
    setActiveIndex(0)
  }, [submitted, candidates.length])

  useEffect(() => {
    if (!lookupKind || !submitted || residents.isError || residents.isFetching || selectableCandidates.length !== 1) return
    const match = selectableCandidates[0]
    if (selected?.id !== match.id) {
      const channel = inferIntakeChannel(submitted)
      dispatchSelect(match, { channel, identifier: submitted })
    }
    setAutoResolvedQuery(submitted)
  }, [dispatchSelect, lookupKind, residents.isError, residents.isFetching, selectableCandidates, selected?.id, submitted])

  function submit() {
    if (normalized.length < minimumQueryLength) {
      if (normalized.length > 0) setShortQueryAttempted(true)
      return
    }
    setLookupKind(uniqueIdentityKind(normalized))
    setAutoResolvedQuery('')
    setMethodError('')
    setShortQueryAttempted(false)
    setNeedsSearch(false)
    setSubmitted(normalized)
    setActiveIndex(0)
  }

  async function identify(method: PatientIdentityMethod) {
    if (!method.identify || disabled) return
    setMethodBusy(method.id)
    setMethodError('')
    try {
      const resident = await method.identify()
      if (!resident) {
        setMethodError(`${method.label}未识别到有效患者记录`)
        return
      }
      const disabledReason = getOptionDisabledReason?.(resident)
      if (disabledReason) {
        setMethodError(`${resident.fullName}：${disabledReason}`)
        return
      }
      setQuery('')
      setSubmitted('')
      setLookupKind(method.label)
      setAutoResolvedQuery(method.id)
      const channel = method.channel ?? (method.id === 'CARD' ? 'INSURANCE_CARD' : method.id === 'ELECTRONIC_CREDENTIAL' ? 'INSURANCE_CODE' : 'MANUAL')
      dispatchSelect(resident, { channel, identifier: method.id })
    } catch (error) {
      setMethodError(errorText(error))
    } finally {
      setMethodBusy('')
    }
  }

  const showCandidates = submitted && autoResolvedQuery !== submitted && !residents.isFetching && !residents.isError
    && !(hideResultsWhenSelected && selected)
  const hasDuplicateUniqueMatches = Boolean(lookupKind && candidates.length > 1)

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (showCandidates && selectableCandidates.length > 0) {
        setActiveIndex((prev) => (prev + 1) % selectableCandidates.length)
      } else if (normalized.length >= minimumQueryLength) {
        submit()
      }
      return
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (showCandidates && selectableCandidates.length > 0) {
        setActiveIndex((prev) => (prev - 1 + selectableCandidates.length) % selectableCandidates.length)
      }
      return
    }

    if (event.key === 'Enter') {
      event.preventDefault()
      if (showCandidates && selectableCandidates.length > 0 && query.trim() === submitted) {
        const target = selectableCandidates[activeIndex >= 0 && activeIndex < selectableCandidates.length ? activeIndex : 0]
        if (target) {
          const channel = inferIntakeChannel(submitted || query)
          dispatchSelect(target, { channel, identifier: submitted || query })
          return
        }
      }
      submit()
      return
    }

    if (event.key === 'Escape') {
      if (showCandidates) {
        event.preventDefault()
        setSubmitted('')
        setAutoResolvedQuery('')
      }
    }
  }

  function clearSearchInput() {
    setQuery('')
    setNeedsSearch(false)
    setSubmitted('')
    setAutoResolvedQuery('')
    setLookupKind(null)
    setShortQueryAttempted(false)
    setMethodError('')
    setActiveIndex(0)
  }

  return <div className={`ui-patient-search ${compact ? 'is-compact' : ''} ${className}`}>
    <div className="ui-patient-search__toolbar">
      {availableMethods.length > 0 && <div className="ui-patient-search__methods" aria-label="患者识别方式">
        {availableMethods.map((method) => {
        const busy = methodBusy === method.id
        return <button key={method.id} type="button" disabled={disabled || Boolean(methodBusy)}
          title={method.description} onClick={() => void identify(method)}>
          <Icon name={method.icon ?? 'residents'} /><strong>{method.label}</strong>
          <small>{busy ? '识别中…' : '识别'}</small>
        </button>
        })}
      </div>}

      <div className="ui-patient-search__form">
        <label className="visually-hidden" htmlFor={`${queryKey}-patient-search`}>患者姓名、证件或卡号</label>
        <div className="ui-patient-search__input-wrap">
          <Icon name="search" className="ui-patient-search__search-icon" />
          <input ref={inputRef} id={`${queryKey}-patient-search`} value={query} disabled={disabled} autoFocus={autoFocus}
            onChange={(event) => {
              const nextValue = event.target.value
              setQuery(nextValue)
              if (shortQueryAttempted) setShortQueryAttempted(false)
              if (submitted && nextValue.trim() !== submitted) {
                setNeedsSearch(true)
                setSubmitted('')
                setAutoResolvedQuery('')
                setLookupKind(null)
              }
            }} placeholder={placeholder}
            onKeyDown={handleInputKeyDown} />
          {query.length > 0 && !disabled && <button type="button" className="ui-patient-search__input-clear"
            aria-label="清空检索" title="清空检索" onClick={clearSearchInput}>
            <Icon name="close" />
          </button>}

          {normalized.length > 0 && normalized.length < minimumQueryLength && (
            <p className={`ui-patient-search__message ${shortQueryAttempted ? 'is-error' : 'is-warning'}`}
              role={shortQueryAttempted ? 'alert' : 'status'}>
              至少输入 {minimumQueryLength} 个字符后检索
            </p>
          )}
          {needsSearch && normalized.length >= minimumQueryLength && <p className="ui-patient-search__message" role="status">
            检索条件已更改，请按回车重新查询
          </p>}
          {(methodError || residents.error) && <p className="ui-patient-search__message is-error" role="alert">
            {methodError || errorText(residents.error)}
          </p>}
          {hasDuplicateUniqueMatches && showCandidates && <p className="ui-patient-search__message is-warning">
            该唯一标识返回多条记录，请人工确认并检查主索引数据。
          </p>}

          {submitted && residents.isFetching && <div className="ui-patient-search__loading" role="status">
            <span className="ui-spinner" aria-hidden="true" />正在检索患者…
          </div>}

          {showCandidates && (candidates.length ? <div className="ui-patient-search__results" aria-label="患者候选列表">
            <header>
              <strong>请选择并确认患者</strong>
              <span>{candidates.length} 条候选记录</span>
            </header>
            <div>{candidates.map((resident) => {
              const disabledReason = getOptionDisabledReason?.(resident)
              const optionBadge = renderOptionBadge?.(resident)
              const selectableIdx = selectableCandidates.findIndex((r) => r.id === resident.id)
              const isFocused = selectableIdx >= 0 && selectableIdx === activeIndex
              return <button key={resident.id} type="button" disabled={disabled || Boolean(disabledReason)}
                className={`${selected?.id === resident.id ? 'is-selected' : ''} ${isFocused ? 'is-keyboard-focused' : ''}`}
                aria-selected={isFocused}
                onMouseEnter={() => { if (selectableIdx >= 0) setActiveIndex(selectableIdx) }}
                onClick={() => {
                  const channel = inferIntakeChannel(submitted || query)
                  dispatchSelect(resident, { channel, identifier: submitted || query })
                }}>
                <span className={`resident-avatar ${resident.gender.toLowerCase()}`}>{resident.fullName.slice(-1)}</span>
                <span>
                  <span className="ui-patient-search__candidate-title">
                    <strong>{resident.fullName}</strong>
                    <small>{resident.genderText || genderLabel(resident.gender)} · {formatAge(resident.birthDate)}</small>
                    {optionBadge}
                  </span>
                  <span className="ui-patient-search__candidate-meta">
                    <small>档案号: {resident.healthRecordNo}</small>
                    <small>手机: {resident.phone || '未登记'}</small>
                    <small>身份证: {resident.maskedNationalId || '未登记'}</small>
                  </span>
                </span>
                {disabledReason ? <small className="ui-patient-search__disabled-reason">{disabledReason}</small>
                  : <Icon name={selected?.id === resident.id ? 'check' : 'chevron-right'} />}
              </button>
            })}</div>
            {!lookupKind && candidateAction?.(submitted)}
          </div> : <div className="ui-patient-search__empty">
            <Icon name="residents" />
            <div>
              <strong>{emptyTitle}</strong>
              <span>未找到匹配记录，可核对条件后重试。</span>
            </div>
            {emptyAction && <div className="ui-patient-search__empty-action">{emptyAction(submitted)}</div>}
          </div>)}
        </div>
        <button className="ui-button ui-button--secondary ui-button--md" type="button" onClick={submit}
          disabled={disabled || normalized.length < minimumQueryLength || residents.isFetching}>
          {residents.isFetching && <span className="ui-spinner" aria-hidden="true" style={{ width: '0.875rem', height: '0.875rem' }} />}
          <span className="ui-button__label">{residents.isFetching ? '查询中…' : '查询'}</span>
        </button>
      </div>
    </div>

    {selected && showSelectedSummary && <div className="ui-patient-search__selected" aria-live="polite">
      <span className={`resident-avatar ${selected.gender.toLowerCase()}`}>{selected.fullName.slice(-1)}</span>
      <div><small>{autoResolvedQuery ? `${lookupKind || '唯一身份'}识别并自动回填` : '已确认患者'}</small>
        <strong>{selected.fullName}</strong><span>{selected.genderText || genderLabel(selected.gender)} · {formatAge(selected.birthDate)} · 档案号: {selected.healthRecordNo}{selected.maskedNationalId ? ` · 身份证: ${selected.maskedNationalId}` : ''}</span></div>
      <span className="ui-badge ui-badge--success"><Icon name="check" />已回填</span>
      {onClear && <button type="button" className="ui-patient-search__clear" disabled={disabled}
        onClick={() => { setAutoResolvedQuery(''); onClear() }}>重新选择</button>}
    </div>}

    {!compact && !submitted && residents.isFetching && <div className="ui-patient-search__loading" role="status">
      <span className="ui-spinner" aria-hidden="true" />正在检索患者…
    </div>}
    {showInitialEmpty && !submitted && !selected && <div className="ui-patient-search__empty"><Icon name="residents" /><div>
      <strong>{emptyTitle}</strong><span>{emptyCopy}</span></div></div>}
  </div>
}
