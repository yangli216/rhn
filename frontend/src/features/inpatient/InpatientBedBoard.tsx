import { useMemo } from 'react'
import type { InpatientBed } from '../../shared/api/inpatientApi'
import { genderLabel } from '../../shared/format'
import { formatAge } from '../../shared/utils/displayFormat'
import { Button, EmptyState, LoadingState, Panel, PanelHead, StatusBadge, Tag } from '../../shared/ui'
import { formatAmount } from '../../shared/utils/precision'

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

/** 病区护士站床位板：修复费用与操作按钮重叠/截断，补齐患者性别年龄与加床标示，全部采用共享组件。 */
export function BedBoard({ beds, loading = false, busyBedId, selectedId, onSelectEpisode, onRelease, onBlock }: {
  beds: InpatientBed[]
  loading?: boolean
  busyBedId?: string
  selectedId?: string
  onSelectEpisode: (episodeId: string) => void
  onRelease?: (bed: InpatientBed) => void
  onBlock?: (bed: InpatientBed) => void
}) {
  const rooms = useMemo(() => Object.entries(sortBeds(beds).reduce<Record<string, InpatientBed[]>>((grouped, bed) => {
    const key = `${bed.wardName ?? '病区'} · ${bed.roomName ?? '未分房间'}`
    ;(grouped[key] ??= []).push(bed)
    return grouped
  }, {})), [beds])
  return <Panel className="inpatient-bed-board">
    <PanelHead title="病区床位板" meta="点击占用床位可定位患者" />
    <div className="inpatient-bed-board__body">
      {loading ? <LoadingState label="正在加载病区床位…" /> : rooms.length === 0 ? (
        <EmptyState icon="bed" size="compact" title="当前病区暂无床位" copy="请在病区床位维护中配置床位，或切换其他病区查看。" />
      ) : rooms.map(([room, values]) => <section className="inpatient-room" key={room}>
        <header className="inpatient-room__head">
          <h3>{room}</h3>
          <small>{roomOccupantGenderSummary(values)}</small>
        </header>
        <div className="inpatient-bed-grid">{values.map((bed) => {
          const isExtra = bed.bedType === 'EXTRA'
          const statusLabel = bed.displayStatusText || bed.displayStatus
          const demographics = bed.episodeId
            ? [
              bed.occupantGenderText || (bed.occupantGender ? genderLabel(bed.occupantGender) : ''),
              bed.occupantBirthDate ? formatAge(bed.occupantBirthDate) : '',
            ].filter(Boolean).join(' · ')
            : ''
          const fee = bedFeeText(bed)
          return <article key={bed.id}
            className={`inpatient-bed inpatient-bed--${bed.displayStatus.toLowerCase()} ${isExtra ? 'inpatient-bed--extra' : ''} ${selectedId && bed.episodeId === selectedId ? 'is-active' : ''}`}>
            <div className="inpatient-bed__head">
              <div className="inpatient-bed__title">
                <strong>{bed.bedNo}</strong>
                <Tag>{bedTypeLabel(bed.bedType)}</Tag>
              </div>
              <StatusBadge tone={bedTone[bed.displayStatus]}>{statusLabel}</StatusBadge>
            </div>
            <div className="inpatient-bed__content">
              {bed.episodeId ? <>
                <div className="inpatient-bed__patient">
                  <b>{bed.residentName ?? '在院患者'}</b>
                  {demographics && <span className="inpatient-bed__demographics">{demographics}</span>}
                </div>
              </> : <span className="inpatient-bed__vacant">{isExtra ? '加床待分配' : '空床待分配'}</span>}
            </div>
            <footer className="inpatient-bed__footer">
              <small className="inpatient-bed__fee" title={fee}>{fee}</small>
              <div className="inpatient-bed__actions">
                {bed.episodeId && <Button size="sm" variant="text"
                  aria-label={bedAriaLabel(bed)}
                  onClick={() => onSelectEpisode(bed.episodeId!)}>进入</Button>}
                {bed.displayStatus === 'CLEANING' && onRelease && <Button size="sm" variant="text"
                  busy={busyBedId === bed.id} disabled={Boolean(busyBedId)}
                  onClick={() => onRelease(bed)}>清洁完成</Button>}
                {['AVAILABLE', 'BLOCKED'].includes(bed.displayStatus) && onBlock && <Button size="sm" variant="text"
                  busy={busyBedId === bed.id} disabled={Boolean(busyBedId)}
                  onClick={() => onBlock(bed)}>{bed.displayStatus === 'BLOCKED' ? '恢复' : '封床'}</Button>}
              </div>
            </footer>
          </article>
        })}</div>
      </section>)}
    </div>
  </Panel>
}

function bedAriaLabel(bed: InpatientBed) {
  const bedName = /床$/.test(bed.bedNo) ? bed.bedNo : `${bed.bedNo}床`
  const state = bed.displayStatusText || bed.displayStatus
  return `${bedName} ${bed.residentName ?? ''} ${state}，进入患者工作区`.replace(/\s+/g, ' ')
}
