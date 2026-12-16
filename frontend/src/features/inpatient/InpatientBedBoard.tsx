import { useMemo, useState, type ReactNode } from 'react'
import { IconLayoutGrid } from '@tabler/icons-react'
import type { InpatientBed, InpatientStationPatientSummary } from '../../shared/api/inpatientApi'
import { genderLabel } from '../../shared/format'
import { formatAge } from '../../shared/utils/displayFormat'
import {
  Button, EmptyState, Icon, IconActionButton, IconActionGroup, LoadingState, Panel, PanelHead, SegmentedControl, StatusBadge,
} from '../../shared/ui'
import { formatAmount } from '../../shared/utils/precision'
import {
  ClinicalBedCard,
  ClinicalBedCardGrid,
  ClinicalCardBadge,
  type ClinicalBedCardTone,
  patientAvatarKind,
} from './ClinicalBedCard'

export const bedTone: Record<InpatientBed['displayStatus'], 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = {
  AVAILABLE: 'success', OCCUPIED: 'info', CLEANING: 'warning', BLOCKED: 'neutral', MAINTENANCE: 'danger',
}

export function bedTypeLabel(bedType?: InpatientBed['bedType']) {
  switch (bedType) {
    case 'EXTRA': return '加床'
    case 'VIRTUAL': return '虚拟床'
    case 'HOME': return '家庭病床'
    default: return '正床'
  }
}

export function formatMoney(value: number) {
  return formatAmount(value, 'CNY', { minimumFractionDigits: 2 })
}

export function bedFeeText(bed: InpatientBed) {
  if (bed.chargeCatalogItemName) {
    return bed.chargeUnitPrice === undefined
      ? bed.chargeCatalogItemName
      : `${bed.chargeCatalogItemName} ${formatMoney(bed.chargeUnitPrice)}/日`
  }
  if (bed.chargeUnitPrice !== undefined) {
    return `床位费 ${formatMoney(bed.chargeUnitPrice)}/日`
  }
  return bed.code
}

const naturalCompare = (left = '', right = '') => left.localeCompare(right, 'zh-CN', { numeric: true })

/** 按病区、病房、床号的自然序排列（“2床”在“10床”之前）。 */
export function sortBeds(beds: InpatientBed[]) {
  return [...beds].sort((left, right) => naturalCompare(left.wardName, right.wardName)
    || naturalCompare(left.roomName, right.roomName) || naturalCompare(left.bedNo, right.bedNo))
}

/** 病区内可分配的空床；床位及所属病房的性别限制须同时满足患者性别。 */
export function assignableBeds(beds: InpatientBed[], wardId: string, gender?: string, excludeBedId?: string) {
  return sortBeds(beds.filter((bed) => bed.wardId === wardId && bed.displayStatus === 'AVAILABLE' && bed.id !== excludeBedId
    && (bed.genderRestriction === 'ANY' || !gender || bed.genderRestriction === gender)
    && (!bed.roomGenderRestriction || bed.roomGenderRestriction === 'ANY' || !gender || bed.roomGenderRestriction === gender)))
}

/** 下拉床位标签：透出病房、床号、正床/加床与床位费标准。 */
export function bedOptionLabel(bed: InpatientBed) {
  const location = [bed.roomName, bed.bedNo].filter(Boolean).join(' · ')
  const typeText = bedTypeLabel(bed.bedType)
  const fee = bed.chargeUnitPrice !== undefined
    ? `${formatMoney(bed.chargeUnitPrice)}/日`
    : (bed.chargeCatalogItemName ?? '')
  return [location, typeText, fee].filter(Boolean).join(' · ')
}

export function bedGenderMismatchReason(bed: InpatientBed, residentGender?: string) {
  if (!residentGender) return null
  if (bed.roomGenderRestriction && bed.roomGenderRestriction !== 'ANY' && bed.roomGenderRestriction !== residentGender) {
    return `仅限${genderLabel(bed.roomGenderRestriction)}病房`
  }
  if (bed.genderRestriction !== 'ANY' && bed.genderRestriction !== residentGender) {
    return `仅限${genderLabel(bed.genderRestriction)}床位`
  }
  return null
}

/** 统计同病房内已住患者性别分布，供可视化选床参考。 */
export function roomOccupantGenderSummary(roomBeds: InpatientBed[]) {
  const occupied = roomBeds.filter((item) => item.displayStatus === 'OCCUPIED')
  if (occupied.length === 0) return '同室暂无已住患者'
  let male = 0
  let female = 0
  let other = 0
  occupied.forEach((item) => {
    if (item.occupantGender === '1') male += 1
    else if (item.occupantGender === '2') female += 1
    else other += 1
  })
  const parts = [
    male > 0 ? `男 ${male} 人` : '',
    female > 0 ? `女 ${female} 人` : '',
    other > 0 ? `其他 ${other} 人` : '',
  ].filter(Boolean)
  return `同室已住：${parts.join('、')}`
}

type BedBoardFilter = 'ALL' | 'OCCUPIED' | 'AVAILABLE' | 'CLEANING' | 'BLOCKED'

/** 病区护士站床位板：支持状态筛选、患者诊断/风险/欠费摘要、空床分床与单床腕带床头卡打印。 */
export function BedBoard({ beds, loading = false, busyBedId, selectedId, summariesByEpisode, unassignedCount = 0,
  headerActions, onSelectEpisode, onRelease, onBlock, onAssignToBed, onPrintIdentity }: {
  beds: InpatientBed[]
  loading?: boolean
  busyBedId?: string
  selectedId?: string
  summariesByEpisode?: Map<string, InpatientStationPatientSummary>
  unassignedCount?: number
  headerActions?: ReactNode
  onSelectEpisode: (episodeId: string) => void
  onRelease?: (bed: InpatientBed) => void
  onBlock?: (bed: InpatientBed) => void
  onAssignToBed?: (bed: InpatientBed) => void
  onPrintIdentity?: (episodeId: string) => void
}) {
  const [statusFilter, setStatusFilter] = useState<BedBoardFilter>('ALL')
  const occupiedCount = useMemo(() => beds.filter((b) => b.displayStatus === 'OCCUPIED').length, [beds])
  const availableCount = useMemo(() => beds.filter((b) => b.displayStatus === 'AVAILABLE').length, [beds])
  const cleaningCount = useMemo(() => beds.filter((b) => b.displayStatus === 'CLEANING').length, [beds])
  const blockedCount = useMemo(() => beds.filter((b) => b.displayStatus === 'BLOCKED').length, [beds])
  const filteredBeds = useMemo(() => statusFilter === 'ALL'
    ? beds
    : beds.filter((bed) => bed.displayStatus === statusFilter), [beds, statusFilter])
  const rooms = useMemo(() => Object.entries(sortBeds(filteredBeds).reduce<Record<string, InpatientBed[]>>((grouped, bed) => {
    const key = `${bed.wardName ?? '病区'} · ${bed.roomName ?? '未分房间'}`
    ;(grouped[key] ??= []).push(bed)
    return grouped
  }, {})), [filteredBeds])
  return <Panel className="inpatient-bed-board">
    <PanelHead title="病区床位板" meta="点击占用床位可定位患者" actions={headerActions} />
    {!loading && beds.length > 0 && <div className="inpatient-bed-board__filters">
      <SegmentedControl<BedBoardFilter> label="床位状态筛选" value={statusFilter} onChange={setStatusFilter} items={[
        { value: 'ALL', label: `全部 (${beds.length})` },
        { value: 'OCCUPIED', label: `在院 (${occupiedCount})` },
        { value: 'AVAILABLE', label: `空床 (${availableCount})` },
        { value: 'CLEANING', label: `待清洁 (${cleaningCount})` },
        { value: 'BLOCKED', label: `封床 (${blockedCount})` },
      ]} />
    </div>}
    <div className="inpatient-bed-board__body">
      {loading ? <LoadingState label="正在加载病区床位…" /> : beds.length === 0 ? (
        <EmptyState icon="bed" size="compact" title="当前病区暂无床位" copy="请在病区床位维护中配置床位，或切换其他病区查看。" />
      ) : rooms.length === 0 ? (
        <EmptyState icon="bed" size="compact" title="当前筛选下暂无床位"
          action={<Button size="sm" variant="secondary" onClick={() => setStatusFilter('ALL')}>查看全部床位</Button>} />
      ) : rooms.map(([room, values]) => <section className="inpatient-room" key={room}>
        <header className="inpatient-room__head">
          <h3>{room}</h3>
          <small>{roomOccupantGenderSummary(values)}</small>
        </header>
        <ClinicalBedCardGrid>{values.map((bed) => {
          const isExtra = bed.bedType === 'EXTRA'
          const statusLabel = bed.displayStatusText || bed.displayStatus
          const demographics = bed.episodeId
            ? [
              bed.occupantGenderText || (bed.occupantGender ? genderLabel(bed.occupantGender) : ''),
              bed.occupantBirthDate ? formatAge(bed.occupantBirthDate) : '',
            ].filter(Boolean).join(' · ')
            : ''
          const summary = bed.episodeId ? summariesByEpisode?.get(bed.episodeId) : undefined
          const fee = bedFeeText(bed)
          const cardTone: ClinicalBedCardTone = bed.displayStatus === 'AVAILABLE' ? 'available'
            : bed.displayStatus === 'CLEANING' ? 'cleaning'
              : bed.displayStatus === 'BLOCKED' ? 'blocked'
                : bed.displayStatus === 'MAINTENANCE' ? 'maintenance'
                  : 'default'
          return (
            <ClinicalBedCard
              key={bed.id}
              avatar={bed.episodeId ? patientAvatarKind(bed.occupantGender, bed.occupantGenderText) : 'empty'}
              bedNo={bed.bedNo}
              bedMeta={bedTypeLabel(bed.bedType)}
              title={bed.episodeId ? (bed.residentName ?? '在院患者') : (isExtra ? '加床待分配' : '空床待分配')}
              subtitle={bed.episodeId ? (demographics || '在院患者') : undefined}
              tone={cardTone}
              extra={isExtra}
              active={Boolean(selectedId && bed.episodeId === selectedId)}
              fields={bed.episodeId ? [
                { label: '诊断', value: summary?.primaryDiagnosisDisplay || '待登记', title: summary?.primaryDiagnosisDisplay },
                { label: '床费', value: fee, title: fee },
              ] : [
                { label: '状态', value: <StatusBadge tone={bedTone[bed.displayStatus]}>{statusLabel}</StatusBadge> },
                { label: '床费', value: fee, title: fee },
              ]}
              badges={bed.episodeId ? <>
                <ClinicalCardBadge symbol="在" tone="info" label={statusLabel} />
                {summary?.arrears && <ClinicalCardBadge symbol="欠" tone="violet" label="费用欠费" />}
                {summary?.allergyStatus === 'ALLERGY' && (
                  <ClinicalCardBadge
                    symbol="敏"
                    tone="danger"
                    label={summary.allergySubstances.length > 0 ? `已知过敏：${summary.allergySubstances.join('、')}` : '存在过敏史'}
                  />
                )}
                {summary && summary.riskFlags.length > 0 && (
                  <ClinicalCardBadge symbol={<Icon name="warning" />} tone="danger" label={`风险提示：${summary.riskFlags.join('、')}`} />
                )}
              </> : undefined}
              actions={bed.episodeId ? (
                <IconActionGroup>
                  {onPrintIdentity && (
                    <IconActionButton
                      label={`打印腕带与床头卡 ${bed.bedNo}`}
                      title="打印腕带与床头卡"
                      icon={<Icon name="print" aria-hidden="true" />}
                      onClick={() => onPrintIdentity(bed.episodeId!)}
                    />
                  )}
                  <IconActionButton
                    label={bedAriaLabel(bed)}
                    title="进入患者工作区"
                    icon={<IconLayoutGrid aria-hidden="true" />}
                    onClick={() => onSelectEpisode(bed.episodeId!)}
                  />
                </IconActionGroup>
              ) : <>
                {bed.displayStatus === 'AVAILABLE' && onAssignToBed && unassignedCount > 0 && (
                  <Button size="sm" variant="text" onClick={() => onAssignToBed(bed)}>分床</Button>
                )}
                {bed.displayStatus === 'CLEANING' && onRelease && <Button size="sm" variant="text"
                  busy={busyBedId === bed.id} disabled={Boolean(busyBedId)}
                  onClick={() => onRelease(bed)}>清洁完成</Button>}
                {['AVAILABLE', 'BLOCKED'].includes(bed.displayStatus) && onBlock && <Button size="sm" variant="text"
                  busy={busyBedId === bed.id} disabled={Boolean(busyBedId)}
                  onClick={() => onBlock(bed)}>{bed.displayStatus === 'BLOCKED' ? '恢复' : '封床'}</Button>}
              </>}
            />
          )
        })}</ClinicalBedCardGrid>
      </section>)}
    </div>
  </Panel>
}

function bedAriaLabel(bed: InpatientBed) {
  const bedName = /床$/.test(bed.bedNo) ? bed.bedNo : `${bed.bedNo}床`
  const state = bed.displayStatusText || bed.displayStatus
  return `${bedName} ${bed.residentName ?? ''} ${state}，进入患者工作区`.replace(/\s+/g, ' ')
}
