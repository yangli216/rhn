import { useEffect, useState } from 'react'
import type {
  InpatientEpisode,
  InpatientOrder,
  InpatientOrderDurationType,
  InpatientOrderPriorityCode,
} from '../../shared/api/inpatientApi'
import type { AllergyIntolerance } from '../../shared/api/residentsApi'
import type { RhnApi } from '../../shared/rhnApi'
import {
  Alert,
  Button,
  DateTimePicker,
  Icon,
  IconActionButton,
  Input,
  Select,
  StatusBadge,
  Tag,
  UnitNumberInput,
  tableCellClass,
} from '../../shared/ui'
import type { RemoteSearchOption } from '../../shared/ui/RemoteSearchSelect'
import { businessWallTimeToIso } from '../../shared/businessTime'
import { resolveDispensableProduct } from '../outpatient/orders/dispensableOptions'
import { InpatientSmartOrderSearch, type InpatientSmartOrderSelection } from './InpatientSmartOrderSearch'
import type { PendingInpatientOrderDraft } from './inpatientOrderDraftQueue'
import {
  advanceOnEnter,
  focusInpatientControlAfterSelection,
  focusInpatientSmartSearch,
  inpatientOrderFieldId,
} from './inpatientOrderKeyboard'

const COMPOSER_ROW_ID = 'composer'

export function InpatientInlineComposerRow({
  api,
  episode,
  columnCount,
  leadingEmptyCell = false,
  orders,
  pendingDrafts,
  allergies,
  routes,
  routeOptions,
  frequencyOptions,
  routesLoading,
  frequenciesLoading,
  busy,
  durationType,
  onDurationChange,
  priorityCode,
  onPriorityChange,
  appendGroupTarget,
  onFinishAppendGroup,
  onCommitDraft,
  onImportBundle,
  onCancel,
  onDirtyChange,
  onInspectMedication,
}: {
  api: RhnApi
  episode: InpatientEpisode
  columnCount: number
  leadingEmptyCell?: boolean
  orders: InpatientOrder[]
  pendingDrafts: PendingInpatientOrderDraft[]
  allergies: AllergyIntolerance[]
  routes: Array<{ code: string; name: string; executionType?: string }>
  routeOptions: Array<{ value: string; label: string; secondaryText?: string; searchKeywords?: string[] }>
  frequencyOptions: Array<{ value: string; label: string; secondaryText?: string; searchKeywords?: string[] }>
  routesLoading: boolean
  frequenciesLoading: boolean
  busy: boolean
  durationType: InpatientOrderDurationType
  onDurationChange: (next: InpatientOrderDurationType) => void
  priorityCode: InpatientOrderPriorityCode
  onPriorityChange: (next: InpatientOrderPriorityCode) => void
  appendGroupTarget?: {
    groupId: string
    itemName: string
    durationType: InpatientOrderDurationType
    routeCode?: string
    frequencyCode?: string
  }
  onFinishAppendGroup?: () => void
  onCommitDraft: (draft: PendingInpatientOrderDraft) => void
  onImportBundle?: (drafts: PendingInpatientOrderDraft[], notice: string) => void
  onCancel: () => void
  onDirtyChange?: (dirty: boolean) => void
  onInspectMedication?: (medicationName: string) => void
}) {
  const [selected, setSelected] = useState<RemoteSearchOption<InpatientSmartOrderSelection>>()
  const [dosage, setDosage] = useState('')
  const [dosageUnit, setDosageUnit] = useState('')
  const [doseUnits, setDoseUnits] = useState<string[]>([])
  const [route, setRoute] = useState('')
  const [frequency, setFrequency] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [selfProvided, setSelfProvided] = useState(false)
  const [firstDayTimes, setFirstDayTimes] = useState('')
  const [instructions, setInstructions] = useState('')
  const [plannedStartAt, setPlannedStartAt] = useState('')
  const [infusionGroup, setInfusionGroup] = useState('')
  const [infusionRate, setInfusionRate] = useState('')
  const [validation, setValidation] = useState('')

  const effectiveDuration = appendGroupTarget?.durationType ?? durationType
  const selection = selected?.raw
  const dirty = Boolean(selection || dosage || route || frequency || instructions || plannedStartAt || firstDayTimes || selfProvided)

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  useEffect(() => {
    if (!appendGroupTarget) return
    setSelected(undefined)
    setDosage('')
    setDosageUnit('')
    setDoseUnits([])
    setRoute(appendGroupTarget.routeCode ?? '')
    setFrequency(appendGroupTarget.frequencyCode ?? '')
    setInfusionGroup(`existing:${appendGroupTarget.groupId}`)
    setInfusionRate('')
    setValidation('')
    focusInpatientSmartSearch(true)
  }, [appendGroupTarget])

  const resetRow = (refocusSearch: boolean) => {
    setSelected(undefined)
    setDosage('')
    setDosageUnit('')
    setDoseUnits([])
    setQuantity('1')
    setSelfProvided(false)
    setFirstDayTimes('')
    setInstructions('')
    setPlannedStartAt('')
    setInfusionRate('')
    setValidation('')
    if (appendGroupTarget) {
      setRoute(appendGroupTarget.routeCode ?? '')
      setFrequency(appendGroupTarget.frequencyCode ?? '')
      setInfusionGroup(`existing:${appendGroupTarget.groupId}`)
    } else {
      setRoute('')
      setFrequency('')
      setInfusionGroup('')
    }
    if (refocusSearch) {
      focusInpatientSmartSearch(true)
    }
  }

  const importItemGroup = (group: Extract<InpatientSmartOrderSelection, { kind: 'ITEM_GROUP' }>['group']) => {
    const members = [...(group.members ?? [])].sort((a, b) => a.sortOrder - b.sortOrder)
    if (members.length === 0) {
      setValidation(`组合「${group.name}」暂无可用成员项目。`)
      return
    }
    const defaultDuration: InpatientOrderDurationType =
      group.groupType === 'LIS' || group.groupType === 'PACS' ? 'TEMPORARY' : effectiveDuration
    const drafts: PendingInpatientOrderDraft[] = members.map((member) => ({
      localId: `pending-${crypto.randomUUID()}`,
      orderCategory: 'SERVICE',
      durationType: defaultDuration,
      priorityCode,
      catalogItemId: member.catalogItemId,
      itemName: member.itemName,
      itemCode: member.itemCode,
      quantity: member.quantity > 0 ? member.quantity : 1,
      instructions: member.memberDescription?.trim() || undefined,
      infusionGroupMode: 'NONE',
    }))
    if (onImportBundle) {
      onImportBundle(drafts, `已导入「${group.name}」：新增 ${drafts.length} 条待保存医嘱。`)
    } else {
      drafts.forEach(onCommitDraft)
    }
    resetRow(true)
  }

  const importOrderSetTemplate = async (
    template: Extract<InpatientSmartOrderSelection, { kind: 'ORDER_SET_TEMPLATE' }>['template'],
  ) => {
    const drafts: PendingInpatientOrderDraft[] = []
    let skippedCount = 0

    for (const med of template.medications ?? []) {
      if (med.defaultSelected === false) continue
      if (med.editorMode === 'herbal') {
        skippedCount += 1
        continue
      }
      try {
        const candidates = typeof api.masterData?.medications === 'function'
          ? await api.masterData.medications(med.medicationCode || med.medicationName, '', 'ACTIVE', episode.organizationId)
          : []
        const knowledge = (Array.isArray(candidates) ? candidates : []).find((item) => item.id === med.medicationId)
          ?? (Array.isArray(candidates) ? candidates : []).find((item) => item.code === med.medicationCode)
        const dispensable = knowledge ? resolveDispensableProduct(knowledge, episode.organizationId) : undefined
        if (!knowledge || !dispensable) {
          skippedCount += 1
          continue
        }
        drafts.push({
          localId: `pending-${crypto.randomUUID()}`,
          orderCategory: 'MEDICATION',
          durationType: effectiveDuration,
          priorityCode,
          catalogItemId: dispensable.product.id,
          itemName: knowledge.name,
          itemCode: knowledge.code,
          spec: dispensable.itemPackage.packageSpec || knowledge.preparationSpec || med.preparationSpec || undefined,
          manufacturerName: dispensable.product.manufacturerName || undefined,
          dosageAmount: med.doseValue ?? knowledge.defaultDose ?? 1,
          dosageUnit: med.doseUnit ?? knowledge.defaultDoseUnit ?? knowledge.preparationUnit ?? '',
          routeCode: med.routeCode ?? knowledge.defaultRoute ?? '',
          frequencyCode: med.frequencyCode ?? knowledge.defaultFrequency ?? undefined,
          infusionGroupMode: 'NONE',
        })
      } catch {
        skippedCount += 1
      }
    }

    for (const svc of template.services ?? []) {
      if (svc.defaultSelected === false) continue
      const svcDuration: InpatientOrderDurationType =
        svc.serviceType === 'LABORATORY' || svc.serviceType === 'EXAMINATION' ? 'TEMPORARY' : effectiveDuration
      drafts.push({
        localId: `pending-${crypto.randomUUID()}`,
        orderCategory: 'SERVICE',
        durationType: svcDuration,
        priorityCode,
        catalogItemId: svc.catalogItemId,
        itemName: svc.itemName,
        itemCode: svc.itemCode,
        quantity: svc.quantity && svc.quantity > 0 ? svc.quantity : 1,
        instructions: svc.clinicalDescription?.trim() || svc.reason?.trim() || undefined,
        infusionGroupMode: 'NONE',
      })
    }

    if (drafts.length === 0) {
      setValidation(`组套「${template.name}」在当前机构暂无可导入的医嘱项目。`)
      return
    }
    const skipNote = skippedCount > 0 ? `，已跳过 ${skippedCount} 项当前机构不可开立项目` : ''
    if (onImportBundle) {
      onImportBundle(drafts, `已导入组套「${template.name}」：新增 ${drafts.length} 条待保存医嘱${skipNote}。`)
    } else {
      drafts.forEach(onCommitDraft)
    }
    resetRow(true)
  }

  const handleSelectOption = (option: RemoteSearchOption<InpatientSmartOrderSelection>) => {
    const raw = option.raw
    if (!raw) return
    setValidation('')
    if (raw.kind === 'ITEM_GROUP') {
      importItemGroup(raw.group)
      return
    }
    if (raw.kind === 'ORDER_SET_TEMPLATE') {
      void importOrderSetTemplate(raw.template)
      return
    }
    setSelected(option)
    if (raw.kind === 'MEDICATION') {
      const med = raw.medication
      const units = [...new Set([med.defaultDoseUnit, med.preparationUnit, med.strengthUnit]
        .filter((value): value is string => Boolean(value)))]
      setDosage(med.defaultDose ? String(med.defaultDose) : '')
      setDosageUnit(med.defaultDoseUnit ?? med.preparationUnit ?? '')
      setDoseUnits(units)
      setSelfProvided(false)
      setFirstDayTimes('')
      setInstructions('')
      if (appendGroupTarget) {
        setRoute(appendGroupTarget.routeCode ?? med.defaultRoute ?? '')
        setFrequency(appendGroupTarget.frequencyCode ?? med.defaultFrequency ?? '')
        setInfusionGroup(`existing:${appendGroupTarget.groupId}`)
      } else {
        setRoute(med.defaultRoute ?? '')
        setFrequency(med.defaultFrequency ?? '')
        setInfusionGroup('')
        setInfusionRate('')
      }
      focusInpatientControlAfterSelection(inpatientOrderFieldId(COMPOSER_ROW_ID, 'dose'))
      return
    }
    if (raw.kind === 'SERVICE') {
      setQuantity('1')
      setFrequency('')
      setFirstDayTimes('')
      setInstructions('')
      focusInpatientControlAfterSelection(inpatientOrderFieldId(COMPOSER_ROW_ID, 'qty'))
      return
    }
    if (raw.durationType && !appendGroupTarget) {
      onDurationChange(raw.durationType)
    }
    setFrequency(raw.frequencyCode ?? '')
    setFirstDayTimes('')
    setInstructions(raw.instructions ?? '')
    focusInpatientControlAfterSelection(inpatientOrderFieldId(COMPOSER_ROW_ID, 'instructions'))
  }

  const isInfusion = selection?.kind === 'MEDICATION'
    && routes.some((item) => item.code === route && item.executionType === 'INFUSION')

  const draftGroups = orders.filter((order) => order.id === order.infusionGroupId && order.status === 'DRAFT'
    && order.durationType === effectiveDuration && (order.frequencyCode ?? '') === frequency
    && orders.filter((member) => member.infusionGroupId === order.id).every((member) => member.status === 'DRAFT'))
  const localPendingGroups = pendingDrafts.filter((item) =>
    item.infusionGroupMode === 'NEW'
    && item.durationType === effectiveDuration
    && (item.frequencyCode ?? '') === frequency)
  const infusionGroupOptions = [
    { value: '', label: '不成组' },
    { value: 'NEW', label: '新建输液组' },
    ...localPendingGroups.map((item) => ({ value: `local:${item.localId}`, label: `同组 · ${item.itemName}` })),
    ...draftGroups.map((order) => ({ value: `existing:${order.id}`, label: `加入 · ${order.itemName}` })),
  ]

  const matchedAllergies = selection?.kind === 'MEDICATION'
    ? allergies.filter((value) => value.assertionType === 'ALLERGY' && value.categoryCode === 'DRUG'
      && value.substanceCode?.toLowerCase() === selection.medication.code.toLowerCase())
    : []

  const commitCurrent = (refocusSearch = true) => {
    if (busy || !selection) return
    let parsedFirstDay: number | undefined
    if (effectiveDuration === 'LONG_TERM' && firstDayTimes.trim()) {
      const value = Number(firstDayTimes)
      if (!Number.isInteger(value) || value < 1 || value > 24) {
        setValidation('首日次数须为 1–24 之间的整数。')
        return
      }
      parsedFirstDay = value
    }

    const plannedStartIso = plannedStartAt.trim() ? businessWallTimeToIso(plannedStartAt.trim()) : undefined
    const localId = `pending-${crypto.randomUUID()}`

    if (selection.kind === 'MEDICATION') {
      const knowledge = selection.medication
      const product = resolveDispensableProduct(knowledge, episode.organizationId)
      if (!product) {
        setValidation(`「${knowledge.name}」在当前机构暂无可开立药品产品。`)
        return
      }
      if (!dosage || Number(dosage) <= 0 || !dosageUnit.trim()) {
        setValidation('请填写有效剂量和单位。')
        focusInpatientControlAfterSelection(inpatientOrderFieldId(COMPOSER_ROW_ID, 'dose'))
        return
      }
      if (!route) {
        setValidation('请选择给药途径。')
        focusInpatientControlAfterSelection(inpatientOrderFieldId(COMPOSER_ROW_ID, 'route'))
        return
      }
      const infusionGroupMode = !isInfusion || !infusionGroup
        ? 'NONE'
        : infusionGroup === 'NEW'
          ? 'NEW'
          : infusionGroup.startsWith('local:')
            ? 'LOCAL'
            : 'EXISTING'
      onCommitDraft({
        localId,
        orderCategory: 'MEDICATION',
        durationType: effectiveDuration,
        priorityCode,
        catalogItemId: product.product.id,
        itemCode: knowledge.code,
        itemName: knowledge.name,
        spec: selection.fullSpec || product.itemPackage.packageSpec || knowledge.preparationSpec,
        manufacturerName: selection.manufacturerName || product.product.manufacturerName,
        unitCode: product.product.unitCode ?? knowledge.preparationUnit,
        unitPrice: selection.unitPrice,
        dosageAmount: Number(dosage),
        dosageUnit: dosageUnit.trim(),
        doseUnits,
        routeCode: route,
        routeName: routes.find((item) => item.code === route)?.name,
        frequencyCode: frequency || undefined,
        selfProvided,
        plannedStartAt: plannedStartIso,
        firstDayTimes: parsedFirstDay,
        instructions: instructions.trim() || undefined,
        infusionGroupMode,
        localInfusionGroupId: infusionGroupMode === 'LOCAL' ? infusionGroup.slice('local:'.length) : undefined,
        existingInfusionGroupId: infusionGroupMode === 'EXISTING' ? infusionGroup.slice('existing:'.length) : undefined,
        infusionRateText: infusionGroupMode === 'NEW' ? infusionRate.trim() || undefined : undefined,
        skinTestRequired: knowledge.skinTestRequired,
        antimicrobialLevel: knowledge.sdAntimicrobialLevel,
      })
      resetRow(refocusSearch)
      return
    }

    if (selection.kind === 'SERVICE') {
      const qty = Number(quantity)
      if (!quantity || Number.isNaN(qty) || qty <= 0) {
        setValidation('诊疗项目数量必须大于 0。')
        focusInpatientControlAfterSelection(inpatientOrderFieldId(COMPOSER_ROW_ID, 'qty'))
        return
      }
      onCommitDraft({
        localId,
        orderCategory: 'SERVICE',
        durationType: effectiveDuration,
        priorityCode,
        catalogItemId: selection.service.id,
        itemCode: selection.service.code,
        itemName: selection.service.name,
        unitCode: selection.service.unitCode,
        quantity: qty,
        frequencyCode: frequency || undefined,
        plannedStartAt: plannedStartIso,
        firstDayTimes: parsedFirstDay,
        instructions: instructions.trim() || undefined,
        infusionGroupMode: 'NONE',
      })
      resetRow(refocusSearch)
      return
    }

    if (selection.kind !== 'NURSING') return

    onCommitDraft({
      localId,
      orderCategory: 'NURSING',
      durationType: effectiveDuration,
      priorityCode,
      itemCode: selection.code || 'NURSING',
      itemName: selection.name,
      frequencyCode: frequency || undefined,
      plannedStartAt: plannedStartIso,
      firstDayTimes: parsedFirstDay,
      instructions: instructions.trim() || undefined,
      infusionGroupMode: 'NONE',
    })
    resetRow(refocusSearch)
  }

  const handleEscape = () => {
    if (selection) {
      resetRow(true)
    } else {
      onCancel()
    }
  }

  const hasSubrow = Boolean(appendGroupTarget || validation || matchedAllergies.length > 0)

  return (
    <>
      <tr className="inpatient-inline-composer-row" aria-label="新开医嘱" inert={busy || undefined}>
        {leadingEmptyCell && <td />}
        <td>
          <div className="inpatient-inline-type-row">
            <Select size="sm" aria-label="医嘱时效" value={effectiveDuration}
              clearable={false} searchable={false} disabled={Boolean(appendGroupTarget)}
              options={[{ value: 'TEMPORARY', label: '临时' }, { value: 'LONG_TERM', label: '长期' }]}
              onChange={(value) => {
                const next = value as InpatientOrderDurationType
                onDurationChange(next)
                if (next !== 'LONG_TERM') setFirstDayTimes('')
                setInfusionGroup('')
                setInfusionRate('')
              }} />
            <Select size="sm" aria-label="医嘱紧急程度" value={priorityCode}
              clearable={false} searchable={false}
              options={[{ value: 'ROUTINE', label: '常规' }, { value: 'URGENT', label: '加急' }, { value: 'STAT', label: 'ST' }]}
              onChange={(value) => onPriorityChange(value as InpatientOrderPriorityCode)} />
          </div>
        </td>
        <td>
          <div className="inpatient-inline-item-cell">
            <div className="inpatient-inline-item-search">
              <InpatientSmartOrderSearch
                api={api}
                organizationId={episode.organizationId}
                value={selected}
                disabled={busy}
                medicationOnly={Boolean(appendGroupTarget)}
                onSelect={handleSelectOption}
                onClear={() => resetRow(false)}
              />
              {selection?.kind === 'MEDICATION' && selection.medication.skinTestRequired && <Tag tone="warning">皮试</Tag>}
              {selection?.kind === 'MEDICATION' && selection.medication.antimicrobial && (
                <Tag tone={selection.medication.sdAntimicrobialLevel === 'SPECIAL' ? 'danger' : 'warning'}>抗菌</Tag>
              )}
              {selection?.kind === 'MEDICATION' && onInspectMedication && (
                <IconActionButton icon={<Icon name="book-open" />} label={`查看 ${selection.medication.name} 说明书`}
                  onClick={() => onInspectMedication(selection.medication.name)} />
              )}
            </div>
          </div>
        </td>
        {!selection ? (
          <td colSpan={columnCount - (leadingEmptyCell ? 4 : 3)} />
        ) : (
          <>
            <td>
              {selection.kind === 'MEDICATION' ? (
                <div className="inpatient-inline-directions-stack">
                  <div className="inpatient-inline-directions-row">
                    <div className="inpatient-inline-field--dose">
                      <UnitNumberInput id={inpatientOrderFieldId(COMPOSER_ROW_ID, 'dose')} size="sm"
                        aria-label="住院医嘱剂量" value={dosage} unit={dosageUnit} units={doseUnits}
                        min="0.01" step="0.01" placeholder="剂量"
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') { event.preventDefault(); handleEscape(); return }
                          advanceOnEnter(event, { type: 'control', id: inpatientOrderFieldId(COMPOSER_ROW_ID, 'route') })
                        }}
                        onValueChange={setDosage} onUnitChange={setDosageUnit} />
                    </div>
                    <div className="inpatient-inline-field--route">
                      <Select id={inpatientOrderFieldId(COMPOSER_ROW_ID, 'route')} size="sm"
                        aria-label="住院医嘱给药途径" value={route} showValue loading={routesLoading}
                        placeholder="途径" options={routeOptions}
                        onChange={(value) => {
                          setRoute(value)
                          if (!appendGroupTarget) setInfusionGroup('')
                          setInfusionRate('')
                          if (value) focusInpatientControlAfterSelection(inpatientOrderFieldId(COMPOSER_ROW_ID, 'freq'))
                        }} />
                    </div>
                    <div className="inpatient-inline-field--freq">
                      <Select id={inpatientOrderFieldId(COMPOSER_ROW_ID, 'freq')} size="sm"
                        aria-label="住院医嘱频次" value={frequency} showValue loading={frequenciesLoading}
                        placeholder="频次" popoverMinWidth={240} options={frequencyOptions}
                        onChange={(value) => {
                          setFrequency(value)
                          if (!appendGroupTarget) setInfusionGroup('')
                          setInfusionRate('')
                          if (value) {
                            focusInpatientControlAfterSelection(inpatientOrderFieldId(
                              COMPOSER_ROW_ID,
                              effectiveDuration === 'LONG_TERM' ? 'firstDay' : 'instructions',
                            ))
                          }
                        }} />
                    </div>
                    <label className="inpatient-inline-check" title="患者自备药品">
                      <input type="checkbox" checked={selfProvided} onChange={(event) => setSelfProvided(event.target.checked)} />
                      <span>自备</span>
                    </label>
                    {effectiveDuration === 'LONG_TERM' && (
                      <div className="inpatient-inline-field--first-day">
                        <Input id={inpatientOrderFieldId(COMPOSER_ROW_ID, 'firstDay')} size="sm" type="number" min={1} max={24} step={1}
                          aria-label="首日次数" value={firstDayTimes} placeholder="首日"
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') { event.preventDefault(); handleEscape(); return }
                            advanceOnEnter(event, { type: 'control', id: inpatientOrderFieldId(COMPOSER_ROW_ID, 'instructions') })
                          }}
                          onChange={(event) => setFirstDayTimes(event.target.value)} />
                      </div>
                    )}
                  </div>
                  {isInfusion && (
                    <div className="inpatient-inline-infusion-row">
                      <div className="inpatient-inline-field--group">
                        <Select size="sm" aria-label="住院输液组" value={infusionGroup}
                          options={infusionGroupOptions} clearable={false}
                          onChange={(value) => { setInfusionGroup(value); setInfusionRate('') }} />
                      </div>
                      {infusionGroup === 'NEW' && (
                        <div className="inpatient-inline-field--rate">
                          <Input size="sm" aria-label="医嘱滴速" value={infusionRate} placeholder="滴速如40滴/分" maxLength={80}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' && !event.nativeEvent?.isComposing) {
                                event.preventDefault(); commitCurrent(true)
                              }
                            }}
                            onChange={(event) => setInfusionRate(event.target.value)} />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="inpatient-inline-nonmed-row">
                  {selection.kind === 'SERVICE' && (
                    <div className="inpatient-inline-field--qty">
                      <Input id={inpatientOrderFieldId(COMPOSER_ROW_ID, 'qty')} size="sm" type="number" min={1} step={1}
                        aria-label="诊疗医嘱数量" value={quantity} placeholder="数量"
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') { event.preventDefault(); handleEscape(); return }
                          advanceOnEnter(event, { type: 'control', id: inpatientOrderFieldId(COMPOSER_ROW_ID, 'freq') })
                        }}
                        onChange={(event) => setQuantity(event.target.value)} />
                    </div>
                  )}
                  <div className="inpatient-inline-field--freq">
                    <Select id={inpatientOrderFieldId(COMPOSER_ROW_ID, 'freq')} size="sm"
                      aria-label="住院医嘱频次" value={frequency} showValue loading={frequenciesLoading}
                      placeholder="频次" popoverMinWidth={240} options={frequencyOptions}
                      onChange={(value) => {
                        setFrequency(value)
                        if (value) {
                          focusInpatientControlAfterSelection(inpatientOrderFieldId(
                            COMPOSER_ROW_ID,
                            effectiveDuration === 'LONG_TERM' ? 'firstDay' : 'instructions',
                          ))
                        }
                      }} />
                  </div>
                  {effectiveDuration === 'LONG_TERM' && (
                    <div className="inpatient-inline-field--first-day">
                      <Input id={inpatientOrderFieldId(COMPOSER_ROW_ID, 'firstDay')} size="sm" type="number" min={1} max={24} step={1}
                        aria-label="首日次数" value={firstDayTimes} placeholder="首日"
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') { event.preventDefault(); handleEscape(); return }
                          advanceOnEnter(event, { type: 'control', id: inpatientOrderFieldId(COMPOSER_ROW_ID, 'instructions') })
                        }}
                        onChange={(event) => setFirstDayTimes(event.target.value)} />
                    </div>
                  )}
                </div>
              )}
            </td>
            <td>
              <Input id={inpatientOrderFieldId(COMPOSER_ROW_ID, 'instructions')} size="sm"
                aria-label="住院医嘱执行说明" value={instructions} maxLength={2000} placeholder="嘱托/说明"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') { event.preventDefault(); handleEscape(); return }
                  if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !event.nativeEvent?.isComposing) {
                    event.preventDefault()
                    commitCurrent(true)
                  }
                }}
                onChange={(event) => setInstructions(event.target.value)} />
            </td>
            <td>
              <DateTimePicker aria-label="医嘱开始时间" value={plannedStartAt}
                onChange={setPlannedStartAt} placeholder="立即开始" />
            </td>
            <td className={tableCellClass('status')}>
              <StatusBadge tone="neutral">新开</StatusBadge>
            </td>
          </>
        )}
        <td className={tableCellClass('actions')}>
          <span className="inpatient-row-actions">
            {selection && (
              <IconActionButton icon={<Icon name="check" />} label="确认加入待保存" disabled={busy}
                onClick={() => commitCurrent(true)} />
            )}
            <IconActionButton icon={<Icon name="close" />} label={selection ? '清空当前行' : '收起录入行'} disabled={busy}
              onClick={handleEscape} />
          </span>
        </td>
      </tr>
      {hasSubrow && (
        <tr className="inpatient-inline-composer-subrow">
          <td colSpan={columnCount}>
            <div className="inpatient-inline-composer-alerts">
              {appendGroupTarget && (
                <div className="inpatient-grouping-banner" role="status">
                  <span>正在向输液组「{appendGroupTarget.itemName}」追加同组药品</span>
                  {onFinishAppendGroup && (
                    <Button type="button" size="sm" variant="secondary" onClick={onFinishAppendGroup}>结束成组</Button>
                  )}
                </div>
              )}
              {matchedAllergies.length > 0 && (
                <Alert tone="error" placement="inline">
                  过敏高危提醒：患者对「{matchedAllergies.map((item) => item.substanceDisplay).join('、')}」过敏，请谨慎开立并在签署时核实覆盖原因。
                </Alert>
              )}
              {validation && <Alert tone="error" placement="inline">{validation}</Alert>}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}
