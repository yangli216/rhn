import { useId, useMemo, useState } from 'react'
import type { ApiError } from '../../../shared/model'
import type {
  BedArchive,
  RoomArchive,
  WardArchive,
  WardBedMaintenanceOptions,
} from '../../../shared/api/inpatientApi'
import { errorMessage, type RhnApi } from '../../../shared/rhnApi'
import { formatAmount } from '../../../shared/utils/precision'
import { businessToday } from '../../../shared/businessTime'
import {
  Alert,
  Button,
  DatePicker,
  Dialog,
  DictionarySelect,
  FormField,
  Select,
  useSystemEnum,
} from '../../../shared/ui'

export function apiErrorCode(error: unknown): string | undefined {
  return (error as ApiError | undefined)?.code
}

const REVISION_CONFLICT_CODES = new Set([
  'INPATIENT_WARD_REVISION_CONFLICT',
  'INPATIENT_ROOM_REVISION_CONFLICT',
  'INPATIENT_BED_REVISION_CONFLICT',
])

function ErrorBanner({
  error,
  onReloadLatest,
}: {
  error: unknown
  onReloadLatest?: () => void
}) {
  if (!error) return null
  const code = apiErrorCode(error)
  const isConflict = Boolean(code && REVISION_CONFLICT_CODES.has(code))
  return (
    <Alert tone="error" placement="inline">
      <span>{errorMessage(error)}</span>
      {isConflict && onReloadLatest && (
        <Button size="sm" variant="secondary" onClick={onReloadLatest}>
          刷新最新档案
        </Button>
      )}
    </Alert>
  )
}

export interface WardFormSubmitValue {
  code: string
  name: string
  nursingDepartmentId: string
  clinicalDepartmentIds: string[]
  sortOrder: number
  status: 'ACTIVE' | 'INACTIVE'
  validFrom: string
  validTo?: string
}

function suggestWardCode(baseCode: string, existingWards: WardArchive[]): string {
  const normalized = baseCode.trim().slice(0, 64)
  if (!normalized) return ''
  const used = new Set(existingWards.map((item) => item.code.toUpperCase()))
  if (!used.has(normalized.toUpperCase())) return normalized
  for (let index = 2; index < 100; index += 1) {
    const suffix = `-${index}`
    const candidate = `${normalized.slice(0, 64 - suffix.length)}${suffix}`
    if (!used.has(candidate.toUpperCase())) return candidate
  }
  return normalized
}

export function WardFormDialog({
  mode,
  ward,
  existingWards = [],
  options,
  busy,
  error,
  onReloadLatest,
  onClose,
  onSubmit,
}: {
  mode: 'create' | 'edit'
  ward?: WardArchive
  existingWards?: WardArchive[]
  options?: WardBedMaintenanceOptions
  busy: boolean
  error: unknown
  onReloadLatest: () => void
  onClose: () => void
  onSubmit: (value: WardFormSubmitValue) => void
}) {
  const formId = useId()
  const [code, setCode] = useState(ward?.code ?? '')
  const [name, setName] = useState(ward?.name ?? '')
  const [autoCode, setAutoCode] = useState('')
  const [autoName, setAutoName] = useState('')
  const [nursingDepartmentId, setNursingDepartmentId] = useState(ward?.nursingDepartmentId ?? '')
  const [clinicalDepartmentIds, setClinicalDepartmentIds] = useState<string[]>(
    ward?.clinicalDepartments.map((item) => item.departmentId) ?? [],
  )
  const [sortOrder, setSortOrder] = useState(String(ward?.sortOrder ?? 10))
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE'>(ward?.status ?? 'ACTIVE')
  const [validFrom, setValidFrom] = useState(ward?.validFrom ?? businessToday())
  const [validTo, setValidTo] = useState(ward?.validTo ?? '')

  const codeErr = apiErrorCode(error)
  const nursingOptions = (options?.nursingDepartments ?? []).map((dept) => ({
    value: dept.id,
    label: dept.name,
  }))
  const clinicalOptions = (options?.clinicalDepartments ?? []).map((dept) => ({
    value: dept.id,
    label: dept.name,
  }))
  const canSubmit = Boolean(code.trim() && name.trim() && nursingDepartmentId && validFrom)

  function handleNursingDepartmentChange(nextId: string) {
    setNursingDepartmentId(nextId)
    if (mode !== 'create') return
    const dept = options?.nursingDepartments.find((item) => item.id === nextId)
    if (!dept) return
    const suggestedCode = suggestWardCode(dept.code, existingWards)
    const alreadyLinked = existingWards.some((item) => item.nursingDepartmentId === nextId)
    const suggestedName = alreadyLinked ? `${dept.name}-新病区` : dept.name
    if (!code.trim() || code === autoCode) {
      setCode(suggestedCode)
      setAutoCode(suggestedCode)
    }
    if (!name.trim() || name === autoName) {
      setName(suggestedName)
      setAutoName(suggestedName)
    }
  }

  return (
    <Dialog
      title={mode === 'create' ? '新增病区' : `编辑病区 · ${ward?.name ?? ''}`}
      size="wide"
      closeOnBackdrop={false}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button type="submit" form={formId} busy={busy} disabled={!canSubmit}>
            {mode === 'create' ? '保存病区' : '保存修改'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="ward-bed-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!canSubmit) return
          const parsedSort = Number(sortOrder)
          onSubmit({
            code: code.trim(),
            name: name.trim(),
            nursingDepartmentId,
            clinicalDepartmentIds,
            sortOrder: Number.isFinite(parsedSort) && parsedSort >= 0 ? Math.trunc(parsedSort) : 10,
            status,
            validFrom,
            validTo: validTo || undefined,
          })
        }}
      >
        <ErrorBanner error={error} onReloadLatest={onReloadLatest} />
        <div className="ward-bed-form__grid">
          <FormField
            label="护理单元"
            required
            hint={mode === 'create' ? '新建护理科室会自动生成默认病区；此处可为一护多区增设病区' : '换绑护理单元要求病区下无在床患者'}
            error={codeErr === 'INPATIENT_NURSING_UNIT_REQUIRED' ? errorMessage(error) : undefined}
          >
            <Select
              aria-label="护理单元"
              value={nursingDepartmentId}
              options={nursingOptions}
              searchable
              clearable={false}
              onChange={handleNursingDepartmentChange}
            />
          </FormField>
          <FormField label="状态" required>
            <Select
              aria-label="病区状态"
              value={status}
              options={[
                { value: 'ACTIVE', label: '启用' },
                { value: 'INACTIVE', label: '停用' },
              ]}
              searchable={false}
              clearable={false}
              onChange={(val) => setStatus(val as 'ACTIVE' | 'INACTIVE')}
            />
          </FormField>
          <FormField
            label="病区编码"
            required
            error={
              codeErr === 'INPATIENT_WARD_CODE_DUPLICATE' || codeErr === 'INPATIENT_WARD_CODE_REQUIRED'
                ? errorMessage(error)
                : undefined
            }
          >
            <input value={code} maxLength={64} placeholder="例如 WARD-SUR-01" onChange={(e) => setCode(e.target.value)} />
          </FormField>
          <FormField
            label="病区名称"
            required
            error={codeErr === 'INPATIENT_WARD_NAME_REQUIRED' ? errorMessage(error) : undefined}
          >
            <input value={name} maxLength={200} placeholder="例如 外科一病区" onChange={(e) => setName(e.target.value)} />
          </FormField>
          <FormField label="关联临床科室（多选）" className="ward-bed-form__wide" hint="支持一个病区收治多个临床科室患者">
            <Select
              aria-label="关联临床科室"
              multiple
              value={clinicalDepartmentIds}
              options={clinicalOptions}
              searchable
              placeholder="请选择关联临床科室"
              onChange={(values) => setClinicalDepartmentIds(values)}
            />
          </FormField>
          <FormField label="生效日期" required>
            <DatePicker aria-label="生效日期" value={validFrom} onChange={setValidFrom} clearable={false} />
          </FormField>
          <FormField label="失效日期" hint="留空表示长期有效">
            <DatePicker aria-label="失效日期" value={validTo} min={validFrom} onChange={setValidTo} clearable />
          </FormField>
          <FormField label="排序号">
            <input
              aria-label="排序号"
              type="number"
              min={0}
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
            />
          </FormField>
        </div>
      </form>
    </Dialog>
  )
}

export function WardDepartmentsDialog({
  ward,
  options,
  busy,
  error,
  onReloadLatest,
  onClose,
  onSubmit,
}: {
  ward: WardArchive
  options?: WardBedMaintenanceOptions
  busy: boolean
  error: unknown
  onReloadLatest: () => void
  onClose: () => void
  onSubmit: (clinicalDepartmentIds: string[]) => void
}) {
  const formId = useId()
  const [selectedIds, setSelectedIds] = useState<string[]>(
    ward.clinicalDepartments.map((item) => item.departmentId),
  )
  const clinicalOptions = (options?.clinicalDepartments ?? []).map((dept) => ({
    value: dept.id,
    label: dept.name,
  }))

  return (
    <Dialog
      title={`调整关联临床科室 · ${ward.name}`}
      closeOnBackdrop={false}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button type="submit" form={formId} busy={busy}>保存关联</Button>
        </>
      }
    >
      <form
        id={formId}
        className="ward-bed-form"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit(selectedIds)
        }}
      >
        <ErrorBanner error={error} onReloadLatest={onReloadLatest} />
        <FormField label="关联临床科室" hint="若解除的科室在本病区仍有在院患者，系统将拒绝解除">
          <Select
            aria-label="病区关联临床科室"
            multiple
            value={selectedIds}
            options={clinicalOptions}
            searchable
            placeholder="请选择关联临床科室"
            onChange={(values) => setSelectedIds(values)}
          />
        </FormField>
      </form>
    </Dialog>
  )
}

export interface RoomFormSubmitValue {
  wardId: string
  roomNo: string
  roomType: RoomArchive['roomType']
  genderRestriction: RoomArchive['genderRestriction']
  sortOrder: number
  status: 'ACTIVE' | 'INACTIVE'
  validFrom: string
  validTo?: string
}

export function RoomFormDialog({
  api,
  mode,
  wardId,
  wards,
  room,
  busy,
  error,
  onReloadLatest,
  onClose,
  onSubmit,
}: {
  api: RhnApi
  mode: 'create' | 'edit'
  wardId: string
  wards: WardArchive[]
  room?: RoomArchive
  busy: boolean
  error: unknown
  onReloadLatest: () => void
  onClose: () => void
  onSubmit: (value: RoomFormSubmitValue) => void
}) {
  const formId = useId()
  const roomTypes = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_ROOM_TYPE')
  const genderOptions = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_GENDER_RESTRICTION')
  const [targetWardId, setTargetWardId] = useState(room?.wardId ?? wardId)
  const [roomNo, setRoomNo] = useState(room?.roomNo ?? '')
  const [roomType, setRoomType] = useState<RoomArchive['roomType']>(room?.roomType ?? 'ORDINARY')
  const [genderRestriction, setGenderRestriction] = useState<RoomArchive['genderRestriction']>(
    room?.genderRestriction ?? 'ANY',
  )
  const [sortOrder, setSortOrder] = useState(String(room?.sortOrder ?? 10))
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE'>(room?.status ?? 'ACTIVE')
  const [validFrom, setValidFrom] = useState(room?.validFrom ?? businessToday())
  const [validTo, setValidTo] = useState(room?.validTo ?? '')

  const codeErr = apiErrorCode(error)
  const canSubmit = Boolean(targetWardId && roomNo.trim() && roomType && genderRestriction && validFrom)

  return (
    <Dialog
      title={mode === 'create' ? '新增病房' : `编辑病房 · ${room?.roomNo ?? ''}`}
      closeOnBackdrop={false}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button type="submit" form={formId} busy={busy} disabled={!canSubmit}>
            {mode === 'create' ? '保存病房' : '保存修改'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="ward-bed-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!canSubmit) return
          const parsedSort = Number(sortOrder)
          onSubmit({
            wardId: targetWardId,
            roomNo: roomNo.trim(),
            roomType,
            genderRestriction,
            sortOrder: Number.isFinite(parsedSort) && parsedSort >= 0 ? Math.trunc(parsedSort) : 10,
            status,
            validFrom,
            validTo: validTo || undefined,
          })
        }}
      >
        <ErrorBanner error={error} onReloadLatest={onReloadLatest} />
        <div className="ward-bed-form__grid">
          <FormField label="所属病区" required>
            <Select
              aria-label="所属病区"
              value={targetWardId}
              options={wards.map((item) => ({ value: item.id, label: item.name }))}
              searchable
              clearable={false}
              disabled={mode === 'create'}
              onChange={setTargetWardId}
            />
          </FormField>
          <FormField
            label="房间号"
            required
            error={
              codeErr === 'INPATIENT_ROOM_NAME_DUPLICATE' || codeErr === 'INPATIENT_ROOM_NO_REQUIRED'
                ? errorMessage(error)
                : undefined
            }
          >
            <input value={roomNo} maxLength={200} placeholder="例如 101病房" onChange={(e) => setRoomNo(e.target.value)} />
          </FormField>
          <FormField label="病房类型" required>
            <Select
              aria-label="病房类型"
              value={roomType}
              options={roomTypes.options}
              searchable={false}
              clearable={false}
              onChange={(val) => setRoomType(val as RoomArchive['roomType'])}
            />
          </FormField>
          <FormField label="性别限制" required>
            <Select
              aria-label="病房性别限制"
              value={genderRestriction}
              options={genderOptions.options}
              searchable={false}
              clearable={false}
              onChange={(val) => setGenderRestriction(val as RoomArchive['genderRestriction'])}
            />
          </FormField>
          <FormField label="状态" required>
            <Select
              aria-label="病房状态"
              value={status}
              options={[
                { value: 'ACTIVE', label: '启用' },
                { value: 'INACTIVE', label: '停用' },
              ]}
              searchable={false}
              clearable={false}
              onChange={(val) => setStatus(val as 'ACTIVE' | 'INACTIVE')}
            />
          </FormField>
          <FormField label="排序号">
            <input
              aria-label="病房排序号"
              type="number"
              min={0}
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
            />
          </FormField>
          <FormField label="生效日期" required>
            <DatePicker aria-label="病房生效日期" value={validFrom} onChange={setValidFrom} clearable={false} />
          </FormField>
          <FormField label="失效日期" hint="留空表示长期有效">
            <DatePicker aria-label="病房失效日期" value={validTo} min={validFrom} onChange={setValidTo} clearable />
          </FormField>
        </div>
      </form>
    </Dialog>
  )
}

export interface BedFormSubmitValue {
  roomId: string
  bedNo: string
  bedType: BedArchive['bedType']
  genderRestriction: BedArchive['genderRestriction']
  chargeCatalogItemId: string
  responsibleNurseId?: string
  nursingGroupCode?: string
  sortOrder: number
  status: 'ACTIVE' | 'INACTIVE'
  validFrom: string
  validTo?: string
}

export function BedFormDialog({
  api,
  mode,
  ward,
  initialRoomId,
  initialBedType = 'PHYSICAL',
  bed,
  options,
  busy,
  error,
  onReloadLatest,
  onClose,
  onSubmit,
}: {
  api: RhnApi
  mode: 'create' | 'edit'
  ward: WardArchive
  initialRoomId?: string
  initialBedType?: BedArchive['bedType']
  bed?: BedArchive
  options?: WardBedMaintenanceOptions
  busy: boolean
  error: unknown
  onReloadLatest: () => void
  onClose: () => void
  onSubmit: (value: BedFormSubmitValue) => void
}) {
  const formId = useId()
  const bedTypes = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_BED_TYPE')
  const genderOptions = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_GENDER_RESTRICTION')
  const activeRooms = ward.rooms.filter((r) => r.status === 'ACTIVE' || r.id === bed?.roomId)
  const [roomId, setRoomId] = useState(bed?.roomId ?? initialRoomId ?? activeRooms[0]?.id ?? '')
  const [bedNo, setBedNo] = useState(bed?.bedNo ?? '')
  const [bedType, setBedType] = useState<BedArchive['bedType']>(bed?.bedType ?? initialBedType)
  const [genderRestriction, setGenderRestriction] = useState<BedArchive['genderRestriction']>(
    bed?.genderRestriction ?? 'ANY',
  )
  const [chargeCatalogItemId, setChargeCatalogItemId] = useState(bed?.chargeCatalogItemId ?? '')
  const [responsibleNurseId, setResponsibleNurseId] = useState(bed?.responsibleNurseId ?? '')
  const [nursingGroupCode, setNursingGroupCode] = useState(bed?.nursingGroupCode ?? '')
  const [sortOrder, setSortOrder] = useState(String(bed?.sortOrder ?? 10))
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE'>(bed?.status ?? 'ACTIVE')
  const [validFrom, setValidFrom] = useState(bed?.validFrom ?? businessToday())
  const [validTo, setValidTo] = useState(bed?.validTo ?? '')

  const codeErr = apiErrorCode(error)
  // 产品评审29：床位费项目列表只展示中文名称与目录定价，不渲染英文编码。
  const chargeItemOptions = useMemo(() => {
    const items = (options?.chargeItems ?? []).map((item) => ({
      value: item.id,
      label: item.name,
      trailingText: `${formatAmount(item.unitPrice, item.currencyCode || 'CNY')} / ${item.unitCode}`,
    }))
    if (bed?.chargeCatalogItemId && !items.some((i) => i.value === bed.chargeCatalogItemId)) {
      items.unshift({
        value: bed.chargeCatalogItemId,
        label: bed.chargeCatalogItemName || '原床位费项目（已失效）',
        trailingText: bed.chargeUnitPrice !== undefined
          ? `${formatAmount(bed.chargeUnitPrice, bed.chargeCurrencyCode || 'CNY')} / 床日`
          : '已失效，请重新选择',
      })
    }
    return items
  }, [bed, options?.chargeItems])

  const nurseOptions = useMemo(
    () =>
      (options?.responsibleNurses ?? []).map((nurse) => ({
        value: nurse.practitionerId,
        label: nurse.name,
        trailingText: nurse.positionName ?? undefined,
      })),
    [options?.responsibleNurses],
  )

  const canSubmit = Boolean(roomId && bedNo.trim() && bedType && genderRestriction && chargeCatalogItemId && validFrom)

  return (
    <Dialog
      title={
        mode === 'edit'
          ? `编辑床位 · ${bed?.bedNo ?? ''}`
          : bedType === 'EXTRA'
            ? '新增临时加床'
            : '新增床位'
      }
      size="wide"
      closeOnBackdrop={false}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button type="submit" form={formId} busy={busy} disabled={!canSubmit}>
            {mode === 'create' ? '保存床位' : '保存修改'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="ward-bed-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!canSubmit) return
          const parsedSort = Number(sortOrder)
          onSubmit({
            roomId,
            bedNo: bedNo.trim(),
            bedType,
            genderRestriction,
            chargeCatalogItemId,
            responsibleNurseId: responsibleNurseId || undefined,
            nursingGroupCode: nursingGroupCode || undefined,
            sortOrder: Number.isFinite(parsedSort) && parsedSort >= 0 ? Math.trunc(parsedSort) : 10,
            status,
            validFrom,
            validTo: validTo || undefined,
          })
        }}
      >
        <ErrorBanner error={error} onReloadLatest={onReloadLatest} />
        <div className="ward-bed-form__grid">
          <FormField label="所属病房" required>
            <Select
              aria-label="所属病房"
              value={roomId}
              options={activeRooms.map((item) => ({ value: item.id, label: item.roomNo }))}
              searchable
              clearable={false}
              onChange={setRoomId}
            />
          </FormField>
          <FormField
            label="床号"
            required
            error={codeErr === 'INPATIENT_BED_NO_DUPLICATE' ? errorMessage(error) : undefined}
          >
            <input
              value={bedNo}
              maxLength={200}
              placeholder={bedType === 'EXTRA' ? '例如 加1床' : '例如 05床'}
              onChange={(e) => setBedNo(e.target.value)}
            />
          </FormField>
          <FormField label="床位类型" required>
            <Select
              aria-label="床位类型"
              value={bedType}
              options={bedTypes.options}
              searchable={false}
              clearable={false}
              onChange={(val) => setBedType(val as BedArchive['bedType'])}
            />
          </FormField>
          <FormField label="性别限制" required>
            <Select
              aria-label="床位性别限制"
              value={genderRestriction}
              options={genderOptions.options}
              searchable={false}
              clearable={false}
              onChange={(val) => setGenderRestriction(val as BedArchive['genderRestriction'])}
            />
          </FormField>
          <FormField
            label="床位费项目"
            required
            className="ward-bed-form__wide"
            hint="价格以收费目录为准；停用或缺少有效价格的项目不可保存"
            error={
              codeErr === 'INPATIENT_BED_CHARGE_ITEM_REQUIRED'
              || codeErr === 'INPATIENT_BED_CHARGE_ITEM_INACTIVE'
              || codeErr === 'INPATIENT_BED_CHARGE_PRICE_MISSING'
                ? errorMessage(error)
                : undefined
            }
          >
            <Select
              aria-label="床位费项目"
              value={chargeCatalogItemId}
              options={chargeItemOptions}
              searchable
              clearable={false}
              placeholder="请选择有效床位费项目"
              emptyText="暂无有效床位费收费项目"
              onChange={setChargeCatalogItemId}
            />
          </FormField>
          <FormField
            label="默认责任护士"
            error={codeErr === 'INPATIENT_BED_NURSE_INVALID' ? errorMessage(error) : undefined}
          >
            <Select
              aria-label="默认责任护士"
              value={responsibleNurseId}
              options={nurseOptions}
              searchable
              clearable
              placeholder="可选：默认责任护士"
              onChange={setResponsibleNurseId}
            />
          </FormField>
          <FormField
            label="护理组"
            error={codeErr === 'INPATIENT_BED_NURSING_GROUP_INVALID' ? errorMessage(error) : undefined}
          >
            <DictionarySelect
              aria-label="护理组"
              api={api.dictionaries}
              dictionaryCode="VIS_NURSING_GROUP"
              value={nursingGroupCode}
              clearable
              placeholder="可选：护理组"
              onChange={setNursingGroupCode}
            />
          </FormField>
          <FormField label="状态" required>
            <Select
              aria-label="床位状态"
              value={status}
              options={[
                { value: 'ACTIVE', label: '启用' },
                { value: 'INACTIVE', label: '停用' },
              ]}
              searchable={false}
              clearable={false}
              onChange={(val) => setStatus(val as 'ACTIVE' | 'INACTIVE')}
            />
          </FormField>
          <FormField label="排序号">
            <input
              aria-label="床位排序号"
              type="number"
              min={0}
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
            />
          </FormField>
          <FormField label="生效日期" required>
            <DatePicker aria-label="床位生效日期" value={validFrom} onChange={setValidFrom} clearable={false} />
          </FormField>
          <FormField label="失效日期" hint="留空表示长期有效">
            <DatePicker aria-label="床位失效日期" value={validTo} min={validFrom} onChange={setValidTo} clearable />
          </FormField>
        </div>
      </form>
    </Dialog>
  )
}

export interface BatchCreateBedsSubmitValue {
  roomId: string
  prefix?: string
  startNo: number
  endNo: number
  padWidth: number
  bedType: BedArchive['bedType']
  genderRestriction: BedArchive['genderRestriction']
  chargeCatalogItemId: string
  responsibleNurseId?: string
  nursingGroupCode?: string
  validFrom: string
  validTo?: string
}

export function BatchCreateBedsDialog({
  api,
  ward,
  initialRoomId,
  options,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  api: RhnApi
  ward: WardArchive
  initialRoomId?: string
  options?: WardBedMaintenanceOptions
  busy: boolean
  error: unknown
  onClose: () => void
  onSubmit: (value: BatchCreateBedsSubmitValue) => void
}) {
  const formId = useId()
  const bedTypes = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_BED_TYPE')
  const genderOptions = useSystemEnum(api.dictionaries, 'VIS_INPATIENT_GENDER_RESTRICTION')
  const activeRooms = ward.rooms.filter((r) => r.status === 'ACTIVE')
  const [roomId, setRoomId] = useState(initialRoomId ?? activeRooms[0]?.id ?? '')
  const [prefix, setPrefix] = useState('')
  const [startNo, setStartNo] = useState('1')
  const [endNo, setEndNo] = useState('20')
  const [padWidth, setPadWidth] = useState('2')
  const [bedType, setBedType] = useState<BedArchive['bedType']>('PHYSICAL')
  const [genderRestriction, setGenderRestriction] = useState<BedArchive['genderRestriction']>('ANY')
  const [chargeCatalogItemId, setChargeCatalogItemId] = useState(options?.chargeItems[0]?.id ?? '')
  const [responsibleNurseId, setResponsibleNurseId] = useState('')
  const [nursingGroupCode, setNursingGroupCode] = useState('')
  const [validFrom, setValidFrom] = useState(businessToday())
  const [validTo, setValidTo] = useState('')

  const startInt = Number.parseInt(startNo, 10)
  const endInt = Number.parseInt(endNo, 10)
  const padInt = Number.parseInt(padWidth, 10)
  const validRange = Number.isFinite(startInt) && Number.isFinite(endInt)
    && startInt >= 1 && endInt >= startInt && endInt - startInt + 1 <= 200
    && Number.isFinite(padInt) && padInt >= 1 && padInt <= 6
  const previewCount = validRange ? endInt - startInt + 1 : 0
  const firstLabel = validRange ? `${prefix.trim()}${String(startInt).padStart(padInt, '0')}` : ''
  const lastLabel = validRange ? `${prefix.trim()}${String(endInt).padStart(padInt, '0')}` : ''

  const chargeItemOptions = useMemo(
    () =>
      (options?.chargeItems ?? []).map((item) => ({
        value: item.id,
        label: item.name,
        trailingText: `${formatAmount(item.unitPrice, item.currencyCode || 'CNY')} / ${item.unitCode}`,
      })),
    [options?.chargeItems],
  )
  const nurseOptions = useMemo(
    () =>
      (options?.responsibleNurses ?? []).map((nurse) => ({
        value: nurse.practitionerId,
        label: nurse.name,
        trailingText: nurse.positionName ?? undefined,
      })),
    [options?.responsibleNurses],
  )

  const codeErr = apiErrorCode(error)
  const canSubmit = Boolean(roomId && validRange && chargeCatalogItemId && validFrom)

  return (
    <Dialog
      title="批量新增床位"
      size="wide"
      closeOnBackdrop={false}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button type="submit" form={formId} busy={busy} disabled={!canSubmit}>
            {previewCount > 0 ? `生成 ${previewCount} 张床位` : '批量生成'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="ward-bed-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!canSubmit) return
          onSubmit({
            roomId,
            prefix: prefix.trim() || undefined,
            startNo: startInt,
            endNo: endInt,
            padWidth: padInt,
            bedType,
            genderRestriction,
            chargeCatalogItemId,
            responsibleNurseId: responsibleNurseId || undefined,
            nursingGroupCode: nursingGroupCode || undefined,
            validFrom,
            validTo: validTo || undefined,
          })
        }}
      >
        <ErrorBanner error={error} />
        <Alert tone={validRange ? 'info' : 'warning'} placement="inline">
          {validRange
            ? `预计生成 ${previewCount} 张床位（范围：${firstLabel} ~ ${lastLabel}），若任一床号已存在则整批回滚。`
            : '请设置合法起止编号（1~200 张）与补零位数（1~6）。'}
        </Alert>
        <div className="ward-bed-form__grid">
          <FormField label="目标病房" required>
            <Select
              aria-label="目标病房"
              value={roomId}
              options={activeRooms.map((item) => ({ value: item.id, label: item.roomNo }))}
              searchable
              clearable={false}
              onChange={setRoomId}
            />
          </FormField>
          <FormField label="床号前缀" hint="可留空，如 A-">
            <input aria-label="床号前缀" value={prefix} maxLength={32} onChange={(e) => setPrefix(e.target.value)} />
          </FormField>
          <FormField label="起始编号" required>
            <input aria-label="起始编号" type="number" min={1} value={startNo} onChange={(e) => setStartNo(e.target.value)} />
          </FormField>
          <FormField label="结束编号" required>
            <input aria-label="结束编号" type="number" min={1} value={endNo} onChange={(e) => setEndNo(e.target.value)} />
          </FormField>
          <FormField label="补零位数" required>
            <input aria-label="补零位数" type="number" min={1} max={6} value={padWidth} onChange={(e) => setPadWidth(e.target.value)} />
          </FormField>
          <FormField label="床位类型" required>
            <Select
              aria-label="批量床位类型"
              value={bedType}
              options={bedTypes.options}
              searchable={false}
              clearable={false}
              onChange={(val) => setBedType(val as BedArchive['bedType'])}
            />
          </FormField>
          <FormField label="性别限制" required>
            <Select
              aria-label="批量性别限制"
              value={genderRestriction}
              options={genderOptions.options}
              searchable={false}
              clearable={false}
              onChange={(val) => setGenderRestriction(val as BedArchive['genderRestriction'])}
            />
          </FormField>
          <FormField
            label="床位费项目"
            required
            className="ward-bed-form__wide"
            error={
              codeErr === 'INPATIENT_BED_CHARGE_ITEM_REQUIRED'
              || codeErr === 'INPATIENT_BED_CHARGE_ITEM_INACTIVE'
              || codeErr === 'INPATIENT_BED_CHARGE_PRICE_MISSING'
                ? errorMessage(error)
                : undefined
            }
          >
            <Select
              aria-label="批量床位费项目"
              value={chargeCatalogItemId}
              options={chargeItemOptions}
              searchable
              clearable={false}
              placeholder="请选择有效床位费项目"
              onChange={setChargeCatalogItemId}
            />
          </FormField>
          <FormField
            label="默认责任护士"
            error={codeErr === 'INPATIENT_BED_NURSE_INVALID' ? errorMessage(error) : undefined}
          >
            <Select
              aria-label="批量责任护士"
              value={responsibleNurseId}
              options={nurseOptions}
              searchable
              clearable
              placeholder="可选：默认责任护士"
              onChange={setResponsibleNurseId}
            />
          </FormField>
          <FormField label="护理组">
            <DictionarySelect
              aria-label="批量护理组"
              api={api.dictionaries}
              dictionaryCode="VIS_NURSING_GROUP"
              value={nursingGroupCode}
              clearable
              placeholder="可选：护理组"
              onChange={setNursingGroupCode}
            />
          </FormField>
          <FormField label="生效日期" required>
            <DatePicker aria-label="批量生效日期" value={validFrom} onChange={setValidFrom} clearable={false} />
          </FormField>
          <FormField label="失效日期">
            <DatePicker aria-label="批量失效日期" value={validTo} min={validFrom} onChange={setValidTo} clearable />
          </FormField>
        </div>
      </form>
    </Dialog>
  )
}

export function ArchiveStatusDialog({
  title,
  description,
  confirmLabel,
  danger,
  busy,
  error,
  onReloadLatest,
  onClose,
  onConfirm,
}: {
  title: string
  description: string
  confirmLabel: string
  danger: boolean
  busy: boolean
  error: unknown
  onReloadLatest: () => void
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button variant={danger ? 'danger' : 'primary'} busy={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <ErrorBanner error={error} onReloadLatest={onReloadLatest} />
      <p>{description}</p>
    </Dialog>
  )
}
