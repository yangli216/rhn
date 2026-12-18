import { useCallback, useState } from 'react'
import type { InpatientOrderDurationType } from '../../shared/api/inpatientApi'
import type { ItemGroup, MedicationKnowledge, ServiceCatalogItem } from '../../shared/api/masterDataApi'
import { outpatientPlanTemplateScopeLabel, type OutpatientPlanTemplate } from '../../shared/api/outpatientPlanTemplatesApi'
import type { RhnApi } from '../../shared/rhnApi'
import { Button, type OrderSearchMode } from '../../shared/ui'
import { RemoteSearchSelect, type RemoteSearchOption } from '../../shared/ui/RemoteSearchSelect'
import { matchesPinyinOrText } from '../../shared/ui/pinyinInitials'
import { resolveDispensableProduct, unitPriceText } from '../outpatient/orders/dispensableOptions'
import { INPATIENT_NURSING_PRESETS } from './inpatientOrderDraftQueue'
import { INPATIENT_SMART_SEARCH_ID } from './inpatientOrderKeyboard'

export type InpatientSmartOrderSelection =
  | {
    kind: 'MEDICATION'
    medication: MedicationKnowledge
    fullSpec?: string
    manufacturerName?: string
    unitPrice?: number
    currencyCode?: string
  }
  | { kind: 'SERVICE'; service: ServiceCatalogItem }
  | {
    kind: 'NURSING'
    code: string
    name: string
    durationType?: InpatientOrderDurationType
    frequencyCode?: string
    instructions?: string
  }
  | { kind: 'ITEM_GROUP'; group: ItemGroup }
  | { kind: 'ORDER_SET_TEMPLATE'; template: OutpatientPlanTemplate }

const SEARCH_MODE_STORAGE_KEY = 'rhn_inpatient_order_search_mode'

function readInitialSearchMode(): OrderSearchMode {
  try {
    const saved = localStorage.getItem(SEARCH_MODE_STORAGE_KEY)
    if (saved === 'prefix' || saved === 'smart') return saved
  } catch { /* ignore storage errors */ }
  return 'prefix'
}

function matchMedication(item: MedicationKnowledge, query: string): boolean {
  if (
    matchesPinyinOrText(item.name, query)
    || matchesPinyinOrText(item.aliasName, query)
    || matchesPinyinOrText(item.code, query)
    || matchesPinyinOrText(item.preparationSpec, query)
  ) {
    return true
  }
  return (item.products ?? []).some((product) =>
    matchesPinyinOrText(product.name, query)
    || matchesPinyinOrText(product.tradeName, query)
    || matchesPinyinOrText(product.code, query))
}

function matchService(item: ServiceCatalogItem, query: string): boolean {
  return (
    matchesPinyinOrText(item.name, query)
    || matchesPinyinOrText(item.code, query)
    || matchesPinyinOrText(item.sdServiceType, query)
  )
}

function matchItemGroup(item: ItemGroup, query: string): boolean {
  if (!query) return true
  return matchesPinyinOrText(item.name, query) || matchesPinyinOrText(item.code, query)
}

function matchOrderSetTemplate(item: OutpatientPlanTemplate, query: string): boolean {
  if (!query) return true
  return matchesPinyinOrText(item.name, query) || matchesPinyinOrText(item.description, query)
}

function serviceTypeLabel(type?: string): string {
  if (type === 'LABORATORY') return '检验'
  if (type === 'EXAMINATION') return '检查'
  if (type === 'TREATMENT') return '治疗'
  return '诊疗'
}

function itemGroupTypeLabel(groupType: ItemGroup['groupType']): string {
  if (groupType === 'LIS') return '检验组合'
  if (groupType === 'PACS') return '检查组合'
  if (groupType === 'PACKAGE') return '诊疗套餐'
  return '医嘱组套'
}

function previewNames(names: string[], total: number): string {
  if (total === 0) return '暂无成员项目'
  const head = names.slice(0, 3).join('、')
  return total > 3 ? `${total} 项：${head} 等` : `${total} 项：${head}`
}

function resolveOptionPrice(item: MedicationKnowledge, organizationId: string): {
  price?: number
  currency?: string
  text?: string
} {
  const dispensable = resolveDispensableProduct(item, organizationId)
  if (!dispensable) return {}
  const priceRecord = dispensable.product.prices?.find(
    (entry) => entry.sdPriceType === dispensable.priceType && entry.sdStatus === 'ACTIVE',
  ) ?? dispensable.product.prices?.[0]
  if (!priceRecord || typeof priceRecord.price !== 'number') return {}
  return {
    price: priceRecord.price,
    currency: priceRecord.currencyCode,
    text: unitPriceText(priceRecord.price, priceRecord.currencyCode),
  }
}

export function InpatientSmartOrderSearch({
  api,
  organizationId,
  value,
  disabled = false,
  autoFocus = false,
  medicationOnly = false,
  placeholder,
  onSelect,
  onClear,
}: {
  api: RhnApi
  organizationId: string
  value?: RemoteSearchOption<InpatientSmartOrderSelection>
  disabled?: boolean
  autoFocus?: boolean
  medicationOnly?: boolean
  placeholder?: string
  onSelect: (option: RemoteSearchOption<InpatientSmartOrderSelection>) => void
  onClear?: () => void
}) {
  const [searchMode, setSearchMode] = useState<OrderSearchMode>(readInitialSearchMode)

  const changeMode = (mode: OrderSearchMode) => {
    setSearchMode(mode)
    try {
      localStorage.setItem(SEARCH_MODE_STORAGE_KEY, mode)
    } catch { /* ignore storage errors */ }
  }

  const loadOptions = useCallback(async (rawQuery: string): Promise<RemoteSearchOption<InpatientSmartOrderSelection>[]> => {
    const trimmed = rawQuery.trim()
    // 空输入不发起任何医嘱查询，至少输入 1 个有效字符
    if (!trimmed) return []

    const isServicePrefix = !medicationOnly && trimmed.startsWith('.')
    const isNursingPrefix = !medicationOnly && trimmed.startsWith('@')
    const isGroupPrefix = !medicationOnly && trimmed.startsWith('/')
    const hasPrefix = isServicePrefix || isNursingPrefix || isGroupPrefix
    const query = hasPrefix ? trimmed.slice(1).trim() : trimmed

    // `.` 诊疗前缀需要至少 1 个有效字符才发起查询；`@`（本地护理预设）与 `/`（全部组合与组套）允许直接展示清单
    if (isServicePrefix && !query) return []

    const searchMed = medicationOnly
      ? Boolean(query)
      : !hasPrefix && Boolean(query)
    const searchSrv = !medicationOnly && Boolean(query) && (isServicePrefix || (searchMode === 'smart' && !hasPrefix))
    const searchNursing = !medicationOnly && (isNursingPrefix || (searchMode === 'smart' && !hasPrefix && Boolean(query)))
    const searchGroups = !medicationOnly && (isGroupPrefix || (searchMode === 'smart' && !hasPrefix && Boolean(query)))

    const results: RemoteSearchOption<InpatientSmartOrderSelection>[] = []
    const tasks: Promise<void>[] = []

    if (searchMed && typeof api.masterData?.medications === 'function' && query) {
      tasks.push(
        api.masterData.medications(query, '', 'ACTIVE', organizationId)
          .then(async (items) => {
            let list = Array.isArray(items) ? items : []
            if (list.length === 0 && /^[a-zA-Z0-9\s.]+$/.test(query)) {
              const all = await api.masterData.medications('', '', 'ACTIVE', organizationId)
              list = (Array.isArray(all) ? all : []).filter((item) => matchMedication(item, query))
            }
            for (const item of list) {
              // 严格过滤当前机构不可开立的药品，避免选中后报错
              const dispensable = resolveDispensableProduct(item, organizationId)
              if (!dispensable) continue
              const priceInfo = resolveOptionPrice(item, organizationId)
              const fullSpec = dispensable.itemPackage.packageSpec || item.preparationSpec || ''
              const manufacturerName = dispensable.product.manufacturerName || ''
              results.push({
                value: `med:${item.id}`,
                label: item.name,
                code: item.code,
                tags: [
                  '药品',
                  ...(item.skinTestRequired ? ['皮试'] : []),
                  ...(item.antimicrobial ? ['抗菌'] : []),
                ],
                description: [
                  fullSpec,
                  manufacturerName,
                  priceInfo.text,
                  item.defaultRoute,
                  item.defaultFrequency,
                ].filter(Boolean).join(' · '),
                raw: {
                  kind: 'MEDICATION',
                  medication: item,
                  fullSpec: fullSpec || undefined,
                  manufacturerName: manufacturerName || undefined,
                  unitPrice: priceInfo.price,
                  currencyCode: priceInfo.currency,
                },
              })
            }
          })
          .catch(() => undefined),
      )
    }

    if (searchSrv && typeof api.masterData?.services === 'function' && query) {
      tasks.push(
        api.masterData.services(query, '', 'ACTIVE', organizationId)
          .then(async (items) => {
            let list = Array.isArray(items) ? items : []
            if (list.length === 0 && /^[a-zA-Z0-9\s.]+$/.test(query)) {
              const all = await api.masterData.services('', '', 'ACTIVE', organizationId)
              list = (Array.isArray(all) ? all : []).filter((item) => matchService(item, query))
            }
            for (const item of list) {
              results.push({
                value: `svc:${item.id}`,
                label: item.name,
                code: item.code,
                tags: [serviceTypeLabel(item.sdServiceType)],
                description: item.unitCode ? `单位：${item.unitCode}` : undefined,
                raw: { kind: 'SERVICE', service: item },
              })
            }
          })
          .catch(() => undefined),
      )
    }

    if (searchGroups) {
      if (typeof api.masterData?.itemGroups === 'function') {
        tasks.push(
          api.masterData.itemGroups(query, '', 'ACTIVE')
            .then(async (items) => {
              let list = Array.isArray(items) ? items : []
              if (list.length === 0 && query && /^[a-zA-Z0-9\s.]+$/.test(query)) {
                const all = await api.masterData.itemGroups('', '', 'ACTIVE')
                list = (Array.isArray(all) ? all : []).filter((item) => matchItemGroup(item, query))
              }
              for (const item of list) {
                if (item.status !== 'ACTIVE') continue
                if (item.organizationId && item.organizationId !== organizationId) continue
                const members = Array.isArray(item.members) ? item.members : []
                if (members.length === 0) continue
                results.push({
                  value: `grp:${item.id}`,
                  label: item.name,
                  code: item.code,
                  tags: [itemGroupTypeLabel(item.groupType)],
                  description: previewNames(members.map((member) => member.itemName), members.length),
                  raw: { kind: 'ITEM_GROUP', group: item },
                })
              }
            })
            .catch(() => undefined),
        )
      }

      if (typeof api.outpatientPlanTemplates?.list === 'function') {
        tasks.push(
          api.outpatientPlanTemplates.list(query, 'ORDER_SET')
            .then(async (rows) => {
              let list = Array.isArray(rows) ? rows : []
              if (list.length === 0 && query && /^[a-zA-Z0-9\s.]+$/.test(query)) {
                const all = await api.outpatientPlanTemplates.list('', 'ORDER_SET')
                list = (Array.isArray(all) ? all : []).filter((item) => matchOrderSetTemplate(item, query))
              }
              for (const tpl of list) {
                if (tpl.status !== 'ACTIVE' || tpl.templateKind !== 'ORDER_SET') continue
                const medNames = (tpl.medications ?? []).map((med) => med.medicationName).filter(Boolean)
                const svcNames = (tpl.services ?? []).map((svc) => svc.itemName).filter(Boolean)
                const allNames = [...medNames, ...svcNames]
                if (allNames.length === 0) continue
                results.push({
                  value: `tpl:${tpl.id}`,
                  label: tpl.name,
                  code: tpl.id,
                  tags: ['医嘱组套', outpatientPlanTemplateScopeLabel(tpl.scopeType)],
                  description: previewNames(allNames, allNames.length),
                  raw: { kind: 'ORDER_SET_TEMPLATE', template: tpl },
                })
              }
            })
            .catch(() => undefined),
        )
      }
    }

    await Promise.all(tasks)

    if (searchNursing) {
      const matchedPresets = INPATIENT_NURSING_PRESETS.filter((preset) =>
        !query || matchesPinyinOrText(preset.name, query) || matchesPinyinOrText(preset.code, query))
      for (const preset of matchedPresets) {
        results.push({
          value: `nursing:${preset.code}`,
          label: preset.name,
          code: preset.code,
          tags: ['护理'],
          description: preset.instructions,
          raw: {
            kind: 'NURSING',
            code: preset.code,
            name: preset.name,
            durationType: preset.durationType,
            frequencyCode: preset.frequencyCode,
            instructions: preset.instructions,
          },
        })
      }

      const exactMatch = results.some((item) => item.label === query)
      if (query && !exactMatch) {
        results.push({
          value: `nursing-custom:${query}`,
          label: query,
          code: 'NURSING',
          tags: ['护理/嘱托'],
          description: '作为护理或嘱托医嘱录入',
          raw: { kind: 'NURSING', code: 'NURSING', name: query },
        })
      }
    }

    return results
  }, [api, medicationOnly, organizationId, searchMode])

  const popoverHeader = !medicationOnly ? (
    <div className="inpatient-smart-search-modebar" role="group" aria-label="医嘱检索模式">
      <Button size="sm" variant={searchMode === 'prefix' ? 'secondary' : 'text'}
        onClick={(event) => { event.preventDefault(); event.stopPropagation(); changeMode('prefix') }}>
        前缀模式（默认药品 · .诊疗 · @护理 · /组套）
      </Button>
      <Button size="sm" variant={searchMode === 'smart' ? 'secondary' : 'text'}
        onClick={(event) => { event.preventDefault(); event.stopPropagation(); changeMode('smart') }}>
        智能模式
      </Button>
    </div>
  ) : undefined

  return (
    <RemoteSearchSelect<InpatientSmartOrderSelection>
      id={INPATIENT_SMART_SEARCH_ID}
      size="sm"
      value={value}
      disabled={disabled}
      autoFocus={autoFocus}
      clearable={Boolean(value)}
      minChars={1}
      cacheResults={false}
      showCode={false}
      popoverMinWidth={460}
      popoverHeader={popoverHeader}
      aria-label="智能检索住院医嘱"
      placeholder={placeholder ?? (medicationOnly
        ? '搜索同组输液药品'
        : searchMode === 'prefix'
          ? '输药品名（.诊疗 / @护理 / /组套）'
          : '输入名称或拼音（.诊疗 / @护理 / /组套）')}
      searchPlaceholder={medicationOnly
        ? '输入药品通用名或拼音'
        : searchMode === 'prefix'
          ? '直接输药品名，或 .查诊疗 / @查护理 / /查组合组套'
          : '输入药品、诊疗、护理或 /查组合组套'}
      emptyText="当前机构未找到可开立项目"
      loadOptions={loadOptions}
      onChange={(option) => {
        if (option?.raw) onSelect(option)
        else onClear?.()
      }}
    />
  )
}
