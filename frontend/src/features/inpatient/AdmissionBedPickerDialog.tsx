import { useMemo } from 'react'
import type { InpatientBed } from '../../shared/api/inpatientApi'
import { genderLabel } from '../../shared/format'
import { formatAge } from '../../shared/utils/displayFormat'
import { Button, Dialog, EmptyState, StatChips, StatusBadge, Tag } from '../../shared/ui'
import {
  bedFeeText, bedGenderMismatchReason, bedTone, bedTypeLabel,
  roomOccupantGenderSummary, sortBeds,
} from './InpatientBedBoard'

/** 可视化病区床位板选床抽屉：展示空床/占用/待清洁/封床、正床/加床、床位费与同室已住患者性别。 */
export function AdmissionBedPickerDialog({
  wardName,
  beds,
  selectedBedId,
  residentGender,
  allowUnassigned = true,
  onSelect,
  onClose,
}: {
  wardName: string
  beds: InpatientBed[]
  selectedBedId?: string
  residentGender?: string
  allowUnassigned?: boolean
  onSelect: (bedId: string) => void
  onClose: () => void
}) {
  const sorted = useMemo(() => sortBeds(beds), [beds])
  const rooms = useMemo(() => Object.entries(sorted.reduce<Record<string, InpatientBed[]>>((acc, bed) => {
    const key = bed.roomName || '未分房间'
    ;(acc[key] ??= []).push(bed)
    return acc
  }, {})), [sorted])

  const counts = useMemo(() => ({
    available: sorted.filter((b) => b.displayStatus === 'AVAILABLE').length,
    occupied: sorted.filter((b) => b.displayStatus === 'OCCUPIED').length,
    cleaning: sorted.filter((b) => b.displayStatus === 'CLEANING').length,
    blocked: sorted.filter((b) => b.displayStatus === 'BLOCKED' || b.displayStatus === 'MAINTENANCE').length,
  }), [sorted])

  return <Dialog
    title={`可视化选床 · ${wardName || '当前病区'}`}
    eyebrow="病区床位板"
    description="可直观核对床位状态、正床/加床、床位费标准及同室已住患者性别，点击可用空床直接选中。"
    presentation="dialog"
    size="xwide"
    onClose={onClose}
    footer={<>
      {allowUnassigned && <Button variant="secondary" onClick={() => { onSelect(''); onClose() }}>暂不分床</Button>}
      <Button variant="secondary" onClick={onClose}>关闭</Button>
    </>}>
    <div className="inpatient-bed-picker__summary">
      <StatChips items={[
        { label: '空床', value: counts.available, tone: counts.available > 0 ? 'success' : 'warning' },
        { label: '占用', value: counts.occupied },
        { label: '待清洁', value: counts.cleaning, tone: counts.cleaning > 0 ? 'warning' : undefined },
        { label: '封床/维修', value: counts.blocked },
      ]} />
    </div>
    {rooms.length === 0 ? <EmptyState icon="clinical" title="当前病区暂无床位"
      copy="可选择暂不分床完成登记，待病区开放床位后再补分。" /> : (
      <div className="inpatient-bed-picker__rooms">
        {rooms.map(([roomName, roomBeds]) => <section className="inpatient-room" key={roomName}>
          <header className="inpatient-room__head">
            <h3>{roomName}</h3>
            <small>{roomOccupantGenderSummary(roomBeds)}</small>
          </header>
          <div className="inpatient-bed-grid">
            {roomBeds.map((bed) => {
              const isExtra = bed.bedType === 'EXTRA'
              const statusLabel = bed.displayStatusText || bed.displayStatus
              const mismatchReason = bed.displayStatus === 'AVAILABLE'
                ? bedGenderMismatchReason(bed, residentGender) : null
              const selectable = bed.displayStatus === 'AVAILABLE' && !mismatchReason
              const isSelected = Boolean(selectedBedId && selectedBedId === bed.id)
              const demographics = bed.displayStatus === 'OCCUPIED'
                ? [
                  bed.occupantGenderText || (bed.occupantGender ? genderLabel(bed.occupantGender) : ''),
                  bed.occupantBirthDate ? formatAge(bed.occupantBirthDate) : '',
                ].filter(Boolean).join(' · ')
                : ''
              const fee = bedFeeText(bed)
              return <article key={bed.id}
                className={`inpatient-bed inpatient-bed--${bed.displayStatus.toLowerCase()} ${isExtra ? 'inpatient-bed--extra' : ''} ${isSelected ? 'is-active' : ''}`}>
                <div className="inpatient-bed__head">
                  <div className="inpatient-bed__title">
                    <strong>{bed.bedNo}</strong>
                    <Tag>{bedTypeLabel(bed.bedType)}</Tag>
                  </div>
                  <StatusBadge tone={bedTone[bed.displayStatus]}>{statusLabel}</StatusBadge>
                </div>
                <div className="inpatient-bed__content">
                  {bed.displayStatus === 'OCCUPIED' ? <div className="inpatient-bed__patient">
                    <b>{bed.residentName ?? '已占用'}</b>
                    {demographics && <span className="inpatient-bed__demographics">{demographics}</span>}
                  </div> : <span className="inpatient-bed__vacant">
                    {mismatchReason || (bed.displayStatus === 'AVAILABLE' ? '可分配空床' : statusLabel)}
                  </span>}
                </div>
                <footer className="inpatient-bed__footer">
                  <small className="inpatient-bed__fee" title={fee}>{fee}</small>
                  <div className="inpatient-bed__actions">
                    <Button size="sm" variant={isSelected ? 'primary' : 'secondary'} disabled={!selectable}
                      aria-label={`选择 ${roomName} ${bed.bedNo}`}
                      onClick={() => { onSelect(bed.id); onClose() }}>
                      {isSelected ? '已选' : '选择'}
                    </Button>
                  </div>
                </footer>
              </article>
            })}
          </div>
        </section>)}
      </div>
    )}
  </Dialog>
}
