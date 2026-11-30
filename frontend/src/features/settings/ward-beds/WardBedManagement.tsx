import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { BedArchive, RoomArchive, WardArchive } from '../../../shared/api/inpatientApi'
import { dictionaryText, type SemanticTone } from '../../../shared/presentation'
import { errorMessage, type RhnApi } from '../../../shared/rhnApi'
import { formatAmount } from '../../../shared/utils/precision'
import {
  Alert,
  Button,
  CellStack,
  DataTable,
  EmptyState,
  Icon,
  IconActionButton,
  LoadingState,
  PanelHead,
  SearchField,
  Select,
  StatusBadge,
  Switch,
  tableCellClass,
  TableShell,
  Tabs,
  TreePanel,
  type TreePanelNode,
} from '../../../shared/ui'
import { MasterDetailPage } from '../../../shared/ui/templates/PageTemplates'
import { pinyinInitials } from '../../../shared/ui/pinyinInitials'
import '../../../styles/features/ward-beds.css'
import {
  apiErrorCode,
  ArchiveStatusDialog,
  type BatchCreateBedsSubmitValue,
  BatchCreateBedsDialog,
  BedFormDialog,
  type BedFormSubmitValue,
  RoomFormDialog,
  type RoomFormSubmitValue,
  WardDepartmentsDialog,
  WardFormDialog,
  type WardFormSubmitValue,
} from './WardBedDialogs'

type DetailTab = 'beds' | 'departments'
const ALL_ROOMS = '__ALL_ROOMS__'

type DialogState =
  | { kind: 'ward-create' }
  | { kind: 'ward-edit'; ward: WardArchive }
  | { kind: 'ward-departments'; ward: WardArchive }
  | { kind: 'ward-status'; ward: WardArchive; targetStatus: 'ACTIVE' | 'INACTIVE' }
  | { kind: 'room-create'; wardId: string }
  | { kind: 'room-edit'; room: RoomArchive }
  | { kind: 'room-status'; room: RoomArchive; targetStatus: 'ACTIVE' | 'INACTIVE' }
  | { kind: 'bed-create'; ward: WardArchive; initialBedType: BedArchive['bedType'] }
  | { kind: 'bed-edit'; ward: WardArchive; bed: BedArchive }
  | { kind: 'bed-status'; bed: BedArchive; targetStatus: 'ACTIVE' | 'INACTIVE' }
  | { kind: 'bed-batch'; ward: WardArchive }

const bedStatusTone: Record<BedArchive['displayStatus'], SemanticTone> = {
  AVAILABLE: 'success',
  OCCUPIED: 'info',
  CLEANING: 'warning',
  BLOCKED: 'neutral',
  MAINTENANCE: 'danger',
}

/**
 * 页面设计声明：
 * 设置中心目录维护 / MasterDetailPage / TreePanel+Tabs+TableShell+DataTable+Dialog+StatusBadge /
 * 页头新增病区、工具栏靠右新增病房/床位/临时加床/批量建床、弹窗底部唯一主提交 /
 * 左栏树区独立滚动 + 右侧 detailScroll="content" 由表格承接滚动 / 无规范例外。
 */
export function WardBedManagement({
  api,
  organizationId,
  canManage = false,
}: {
  api: RhnApi
  organizationId: string
  canManage?: boolean
}) {
  const queryClient = useQueryClient()
  const [selectedWardId, setSelectedWardId] = useState('')
  const [selectedRoomId, setSelectedRoomId] = useState('')
  const [activeTab, setActiveTab] = useState<DetailTab>('beds')
  const [showInactive, setShowInactive] = useState(false)
  const [bedKeyword, setBedKeyword] = useState('')
  const [feedback, setFeedback] = useState('')
  const [actionError, setActionError] = useState<unknown>(null)
  const [dialog, setDialog] = useState<DialogState>()
  const orgRef = useRef(organizationId)
  orgRef.current = organizationId

  useEffect(() => {
    setSelectedWardId('')
    setSelectedRoomId('')
    setActiveTab('beds')
    setBedKeyword('')
    setFeedback('')
    setActionError(null)
    setDialog(undefined)
  }, [organizationId])

  const directoryQuery = useQuery({
    queryKey: ['ward-beds-directory', organizationId],
    queryFn: () => api.inpatient.wardBeds.directory(),
    enabled: canManage,
  })

  const optionsQuery = useQuery({
    queryKey: ['ward-beds-options', organizationId],
    queryFn: () => api.inpatient.wardBeds.options(),
    enabled: canManage,
  })

  const allWards = useMemo(() => directoryQuery.data?.wards ?? [], [directoryQuery.data])
  const visibleWards = useMemo(
    () => (showInactive ? allWards : allWards.filter((w) => w.status === 'ACTIVE' || w.id === selectedWardId)),
    [allWards, selectedWardId, showInactive],
  )

  useEffect(() => {
    if (!visibleWards.length) {
      if (selectedWardId) setSelectedWardId('')
      return
    }
    if (!selectedWardId || !visibleWards.some((w) => w.id === selectedWardId)) {
      setSelectedWardId(visibleWards[0].id)
      setSelectedRoomId('')
    }
  }, [selectedWardId, visibleWards])

  const selectedWard = visibleWards.find((w) => w.id === selectedWardId)
  const visibleRooms = useMemo(() => {
    if (!selectedWard) return []
    return showInactive
      ? selectedWard.rooms
      : selectedWard.rooms.filter((r) => r.status === 'ACTIVE' || r.id === selectedRoomId)
  }, [selectedRoomId, selectedWard, showInactive])

  const selectedRoom = selectedRoomId
    ? selectedWard?.rooms.find((r) => r.id === selectedRoomId)
    : undefined

  const filteredBeds = useMemo(() => {
    if (!selectedWard) return []
    const kw = bedKeyword.trim().toLowerCase()
    return selectedWard.beds.filter((bed) => {
      if (!showInactive && bed.status !== 'ACTIVE' && !bed.occupied) return false
      if (selectedRoomId && bed.roomId !== selectedRoomId) return false
      if (!kw) return true
      return bed.bedNo.toLowerCase().includes(kw)
        || bed.roomNo.toLowerCase().includes(kw)
        || (bed.responsibleNurseName?.toLowerCase().includes(kw) ?? false)
        || (bed.chargeCatalogItemName?.toLowerCase().includes(kw) ?? false)
    })
  }, [bedKeyword, selectedRoomId, selectedWard, showInactive])

  const treeNodes = useMemo<TreePanelNode[]>(() => {
    const nodes: TreePanelNode[] = []
    for (const ward of visibleWards) {
      const missingClinical = ward.status === 'ACTIVE' && ward.clinicalDepartments.length === 0
      nodes.push({
        id: `ward:${ward.id}`,
        label: ward.name,
        secondaryText: missingClinical ? `${ward.totalBedCount}床 · 待配科室` : `${ward.totalBedCount}床`,
        inactive: ward.status !== 'ACTIVE',
        keywords: [ward.code, ward.name, pinyinInitials(ward.name)],
      })
      const wardRooms = showInactive ? ward.rooms : ward.rooms.filter((r) => r.status === 'ACTIVE')
      for (const room of wardRooms) {
        nodes.push({
          id: `room:${room.id}`,
          parentId: `ward:${ward.id}`,
          label: room.roomNo,
          secondaryText: `${room.totalBedCount}床`,
          inactive: room.status !== 'ACTIVE',
          keywords: [room.roomNo, room.code],
        })
      }
    }
    return nodes
  }, [showInactive, visibleWards])

  const selectedTreeId = selectedRoomId
    ? `room:${selectedRoomId}`
    : selectedWardId
      ? `ward:${selectedWardId}`
      : undefined

  async function refreshAll(message?: string) {
    if (orgRef.current !== organizationId) return
    setDialog(undefined)
    setActionError(null)
    if (message) setFeedback(message)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['ward-beds-directory', organizationId] }),
      queryClient.invalidateQueries({ queryKey: ['ward-beds-options', organizationId] }),
      queryClient.invalidateQueries({ queryKey: ['inpatient-bootstrap'] }),
      queryClient.invalidateQueries({ queryKey: ['inpatient-admission-options'] }),
    ])
  }

  async function reloadLatestKeepingContext() {
    await queryClient.invalidateQueries({ queryKey: ['ward-beds-directory', organizationId] })
    await queryClient.invalidateQueries({ queryKey: ['ward-beds-options', organizationId] })
    setDialog(undefined)
    setActionError(null)
    setFeedback('已刷新最新病区床位档案，请基于最新版本继续操作。')
  }

  const createWard = useMutation({
    mutationFn: (value: WardFormSubmitValue) => api.inpatient.wardBeds.createWard(value),
    onMutate: () => setFeedback(''),
    onSuccess: async (created) => {
      if (orgRef.current !== organizationId) return
      setSelectedWardId(created.id)
      setSelectedRoomId('')
      await refreshAll(`已新建病区“${created.name}”`)
    },
  })

  const updateWard = useMutation({
    mutationFn: ({ ward, value }: { ward: WardArchive; value: WardFormSubmitValue }) =>
      api.inpatient.wardBeds.updateWard(ward.id, { expectedRevision: ward.revision, ...value }),
    onMutate: () => setFeedback(''),
    onSuccess: async (updated) => refreshAll(`已保存病区“${updated.name}”`),
  })

  const saveWardDepartments = useMutation({
    mutationFn: ({ ward, departmentIds }: { ward: WardArchive; departmentIds: string[] }) =>
      api.inpatient.wardBeds.saveWardDepartments(ward.id, {
        expectedRevision: ward.revision,
        clinicalDepartmentIds: departmentIds,
      }),
    onMutate: () => {
      setFeedback('')
      setActionError(null)
    },
    onSuccess: async (updated) => refreshAll(`已更新“${updated.name}”的关联临床科室`),
    onError: (err) => {
      if (!dialog) setActionError(err)
    },
  })

  const changeWardStatus = useMutation({
    mutationFn: ({ ward, targetStatus }: { ward: WardArchive; targetStatus: 'ACTIVE' | 'INACTIVE' }) =>
      api.inpatient.wardBeds.changeWardStatus(ward.id, {
        expectedRevision: ward.revision,
        status: targetStatus,
      }),
    onMutate: () => setFeedback(''),
    onSuccess: async (updated) =>
      refreshAll(`病区“${updated.name}”已${updated.status === 'ACTIVE' ? '启用' : '停用'}`),
  })

  const createRoom = useMutation({
    mutationFn: (value: RoomFormSubmitValue) => api.inpatient.wardBeds.createRoom(value),
    onMutate: () => setFeedback(''),
    onSuccess: async (created) => {
      if (orgRef.current !== organizationId) return
      setSelectedRoomId(created.id)
      await refreshAll(`已新建病房“${created.roomNo}”`)
    },
  })

  const updateRoom = useMutation({
    mutationFn: ({ room, value }: { room: RoomArchive; value: RoomFormSubmitValue }) =>
      api.inpatient.wardBeds.updateRoom(room.id, {
        expectedLocationRevision: room.locationRevision,
        expectedProfileRevision: room.profileRevision,
        ...value,
      }),
    onMutate: () => setFeedback(''),
    onSuccess: async (updated) => refreshAll(`已保存病房“${updated.roomNo}”`),
  })

  const changeRoomStatus = useMutation({
    mutationFn: ({ room, targetStatus }: { room: RoomArchive; targetStatus: 'ACTIVE' | 'INACTIVE' }) =>
      api.inpatient.wardBeds.changeRoomStatus(room.id, {
        expectedLocationRevision: room.locationRevision,
        expectedProfileRevision: room.profileRevision,
        status: targetStatus,
      }),
    onMutate: () => setFeedback(''),
    onSuccess: async (updated) =>
      refreshAll(`病房“${updated.roomNo}”已${updated.status === 'ACTIVE' ? '启用' : '停用'}`),
  })

  const createBed = useMutation({
    mutationFn: (value: BedFormSubmitValue) => api.inpatient.wardBeds.createBed(value),
    onMutate: () => setFeedback(''),
    onSuccess: async (created) =>
      refreshAll(`已${created.bedType === 'EXTRA' ? '新增临时加床' : '新增床位'}“${created.bedNo}”`),
  })

  const updateBed = useMutation({
    mutationFn: ({ bed, value }: { bed: BedArchive; value: BedFormSubmitValue }) =>
      api.inpatient.wardBeds.updateBed(bed.id, {
        expectedLocationRevision: bed.locationRevision,
        expectedProfileRevision: bed.profileRevision,
        ...value,
      }),
    onMutate: () => setFeedback(''),
    onSuccess: async (updated) => refreshAll(`已保存床位“${updated.bedNo}”`),
  })

  const changeBedStatus = useMutation({
    mutationFn: ({ bed, targetStatus }: { bed: BedArchive; targetStatus: 'ACTIVE' | 'INACTIVE' }) =>
      api.inpatient.wardBeds.changeBedStatus(bed.id, {
        expectedLocationRevision: bed.locationRevision,
        expectedProfileRevision: bed.profileRevision,
        status: targetStatus,
      }),
    onMutate: () => setFeedback(''),
    onSuccess: async (updated) => {
      const actionText = updated.status === 'ACTIVE'
        ? '启用'
        : updated.bedType === 'EXTRA' ? '撤除' : '停用'
      await refreshAll(`床位“${updated.bedNo}”已${actionText}`)
    },
  })

  const batchCreateBeds = useMutation({
    mutationFn: (value: BatchCreateBedsSubmitValue) => api.inpatient.wardBeds.batchCreateBeds(value),
    onMutate: () => setFeedback(''),
    onSuccess: async (result) => refreshAll(`已批量生成 ${result.createdCount} 张床位`),
  })

  const busy = createWard.isPending
    || updateWard.isPending
    || saveWardDepartments.isPending
    || changeWardStatus.isPending
    || createRoom.isPending
    || updateRoom.isPending
    || changeRoomStatus.isPending
    || createBed.isPending
    || updateBed.isPending
    || changeBedStatus.isPending
    || batchCreateBeds.isPending

  function openDialog(next: DialogState) {
    createWard.reset()
    updateWard.reset()
    saveWardDepartments.reset()
    changeWardStatus.reset()
    createRoom.reset()
    updateRoom.reset()
    changeRoomStatus.reset()
    createBed.reset()
    updateBed.reset()
    changeBedStatus.reset()
    batchCreateBeds.reset()
    setActionError(null)
    setFeedback('')
    setDialog(next)
  }

  const directoryDenied = !canManage
    || (directoryQuery.isError
      && (apiErrorCode(directoryQuery.error) === 'INPATIENT_BED_ARCHIVE_DENIED'
        || apiErrorCode(directoryQuery.error) === 'HTTP_403'))

  const renderBedFeeCell = (bed: BedArchive) => {
    const primary = bed.chargeCatalogItemName || '未绑定床位费项目'
    let secondary: string
    if (bed.chargeItemValid && bed.chargeUnitPrice !== undefined) {
      secondary = `${formatAmount(bed.chargeUnitPrice, bed.chargeCurrencyCode || 'CNY')}/床日`
    } else if (bed.chargeCatalogItemName) {
      secondary = '收费项目已停用或缺少有效价格'
    } else {
      secondary = '请绑定收费目录项目'
    }
    return <CellStack primary={primary} secondary={secondary} />
  }

  const renderBedStatusCell = (bed: BedArchive) => {
    if (bed.status !== 'ACTIVE') {
      return (
        <CellStack
          primary={<StatusBadge tone="neutral">已停用</StatusBadge>}
          secondary={bed.occupied ? `在床：${bed.residentName ?? ''}` : undefined}
        />
      )
    }
    const label = dictionaryText(bed.displayStatusText, bed.displayStatus)
    return (
      <CellStack
        primary={<StatusBadge tone={bedStatusTone[bed.displayStatus]}>{label}</StatusBadge>}
        secondary={bed.occupied && bed.residentName ? `患者：${bed.residentName}` : undefined}
      />
    )
  }

  return (
    <MasterDetailPage
      title="病区床位维护"
      description="维护病区、病房、床位三级档案及临床收治科室关联；床位费价格以收费目录为准。"
      feedback={
        <>
          {feedback && <Alert tone="success" onDismiss={() => setFeedback('')}>{feedback}</Alert>}
          {actionError && <Alert tone="error" onDismiss={() => setActionError(null)}>{errorMessage(actionError)}</Alert>}
        </>
      }
      navigationLabel="病区与病房目录"
      navigationHeader={
        <PanelHead
          title="病区目录"
          actions={
            !directoryDenied ? (
              <div className="ward-bed-tree-toolbar">
                <Switch size="sm" checked={showInactive} onChange={setShowInactive} label="显示停用" />
                {canManage && (
                  <IconActionButton
                    label="新增病区"
                    icon={<Icon name="add" />}
                    disabled={busy || directoryQuery.isError}
                    onClick={() => openDialog({ kind: 'ward-create' })}
                  />
                )}
              </div>
            ) : undefined
          }
        />
      }
      navigation={
        directoryDenied ? (
          <EmptyState icon="settings" size="compact" title="无维护权限" copy="需要病区床位维护权限。" />
        ) : directoryQuery.isPending ? (
          <LoadingState label="正在加载病区目录…" />
        ) : directoryQuery.isError ? (
          <Alert tone="error" placement="inline">
            <span>目录加载失败：{errorMessage(directoryQuery.error)}</span>
            <Button size="sm" variant="secondary" onClick={() => void directoryQuery.refetch()}>重新加载</Button>
          </Alert>
        ) : (
          <TreePanel
            title="病区目录"
            hideTitle
            rootLabel="全部病区"
            rootMeta={`${visibleWards.length} 病区`}
            searchLabel="搜索病区或病房"
            searchPlaceholder="搜索病区名称、编码或房号"
            emptyText="暂无病区档案"
            nodes={treeNodes}
            selectedId={selectedTreeId}
            onSelect={(id) => {
              if (!id) {
                setSelectedRoomId('')
                return
              }
              if (id.startsWith('ward:')) {
                setSelectedWardId(id.slice('ward:'.length))
                setSelectedRoomId('')
              } else if (id.startsWith('room:')) {
                const roomId = id.slice('room:'.length)
                const owner = visibleWards.find((w) => w.rooms.some((r) => r.id === roomId))
                if (owner) setSelectedWardId(owner.id)
                setSelectedRoomId(roomId)
              }
            }}
          />
        )
      }
      detailLabel="病区与床位明细"
      detailScroll="content"
      detailResetScrollKey={`${selectedWard?.id ?? ''}:${activeTab}:${selectedRoomId}`}
      detailHeader={
        !directoryDenied && selectedWard ? (
          <div className="ward-bed-detail-head">
            <PanelHead
              title={selectedWard.name}
              meta={`${selectedWard.code} · ${selectedWard.nursingDepartmentName ?? '未指定护理单元'} · ${selectedWard.roomCount} 个病房 · ${selectedWard.totalBedCount} 张床位（在床 ${selectedWard.occupiedBedCount}）`}
              actions={
                <div className="ward-bed-detail-head__actions">
                  <StatusBadge tone={selectedWard.status === 'ACTIVE' ? 'success' : 'neutral'}>
                    {selectedWard.status === 'ACTIVE' ? '已启用' : '已停用'}
                  </StatusBadge>
                  {canManage && (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => openDialog({ kind: 'ward-edit', ward: selectedWard })}
                      >
                        编辑病区
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => openDialog({
                          kind: 'ward-status',
                          ward: selectedWard,
                          targetStatus: selectedWard.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                        })}
                      >
                        {selectedWard.status === 'ACTIVE' ? '停用病区' : '启用病区'}
                      </Button>
                    </>
                  )}
                </div>
              }
            />
            <Tabs
              label="病区维护页签"
              value={activeTab}
              onChange={setActiveTab}
              items={[
                { value: 'beds', label: '病房与床位', meta: `${selectedWard.totalBedCount}` },
                { value: 'departments', label: '关联科室', meta: `${selectedWard.clinicalDepartments.length}` },
              ]}
            />
          </div>
        ) : undefined
      }
    >
      {directoryDenied ? (
        <EmptyState
          icon="settings"
          title="无权访问病区床位维护"
          copy="当前账号缺少病区床位档案维护权限，请联系机构管理员授权后再试。"
        />
      ) : directoryQuery.isPending ? (
        <LoadingState label="正在加载病区床位档案…" />
      ) : directoryQuery.isError ? (
        <Alert tone="error" placement="inline">
          <span>病区床位档案加载失败：{errorMessage(directoryQuery.error)}</span>
          <Button size="sm" variant="secondary" onClick={() => void directoryQuery.refetch()}>重新加载</Button>
        </Alert>
      ) : !selectedWard ? (
        <EmptyState
          icon="bed"
          title="暂无病区档案"
          copy="机构尚未配置病区、病房和床位，可点击右上角新增首个病区。"
          action={canManage ? <Button onClick={() => openDialog({ kind: 'ward-create' })}>新增病区</Button> : undefined}
        />
      ) : activeTab === 'beds' ? (
        <>
          {selectedWard.status === 'ACTIVE' && selectedWard.clinicalDepartments.length === 0 && (
            <Alert tone="warning" placement="inline">
              <span>该病区尚未关联可收治的临床科室，入院登记与住院预约暂不可选。</span>
              {canManage && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => openDialog({ kind: 'ward-departments', ward: selectedWard })}
                >
                  立即关联科室
                </Button>
              )}
            </Alert>
          )}
          <div className="ward-bed-toolbar ui-query-filters">
            <div className="ward-bed-toolbar__filters ui-query-filters__group">
              <div className="ward-bed-toolbar__room-filter">
                <Select
                  aria-label="筛选病房"
                  value={selectedRoomId || ALL_ROOMS}
                  options={[
                    { value: ALL_ROOMS, label: '全部病房' },
                    ...visibleRooms.map((r) => ({
                      value: r.id,
                      label: `${r.roomNo}（${dictionaryText(r.roomTypeText, r.roomType)} · 限${dictionaryText(r.genderRestrictionText, r.genderRestriction)}）`,
                    })),
                  ]}
                  searchable={false}
                  clearable={false}
                  onChange={(value) => setSelectedRoomId(value === ALL_ROOMS ? '' : value)}
                />
              </div>
              <SearchField
                label="搜索床号或责任护士"
                placeholder="搜索床号、病房、护士或收费项目"
                value={bedKeyword}
                onChange={setBedKeyword}
              />
            </div>
            {canManage && (
              <div className="ui-query-filters__actions">
                <Button
                  variant="secondary"
                  disabled={busy || selectedWard.status !== 'ACTIVE'}
                  onClick={() => openDialog({ kind: 'room-create', wardId: selectedWard.id })}
                >
                  新增病房
                </Button>
                {selectedRoom && (
                  <>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => openDialog({ kind: 'room-edit', room: selectedRoom })}
                    >
                      编辑病房
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => openDialog({
                        kind: 'room-status',
                        room: selectedRoom,
                        targetStatus: selectedRoom.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                      })}
                    >
                      {selectedRoom.status === 'ACTIVE' ? '停用病房' : '启用病房'}
                    </Button>
                  </>
                )}
                <Button
                  variant="secondary"
                  disabled={busy || selectedWard.status !== 'ACTIVE' || !visibleRooms.some((r) => r.status === 'ACTIVE')}
                  onClick={() => openDialog({ kind: 'bed-create', ward: selectedWard, initialBedType: 'EXTRA' })}
                >
                  临时加床
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy || selectedWard.status !== 'ACTIVE' || !visibleRooms.some((r) => r.status === 'ACTIVE')}
                  onClick={() => openDialog({ kind: 'bed-batch', ward: selectedWard })}
                >
                  批量建床
                </Button>
                <Button
                  disabled={busy || selectedWard.status !== 'ACTIVE' || !visibleRooms.some((r) => r.status === 'ACTIVE')}
                  onClick={() => openDialog({ kind: 'bed-create', ward: selectedWard, initialBedType: 'PHYSICAL' })}
                >
                  新增床位
                </Button>
              </div>
            )}
          </div>
          {selectedWard.rooms.length === 0 ? (
            <EmptyState
              icon="bed"
              title="当前病区尚未维护病房"
              copy="请先为病区新增病房，再维护单个或批量床位。"
              action={
                canManage && selectedWard.status === 'ACTIVE'
                  ? <Button onClick={() => openDialog({ kind: 'room-create', wardId: selectedWard.id })}>新增病房</Button>
                  : undefined
              }
            />
          ) : filteredBeds.length === 0 ? (
            <EmptyState
              icon="search"
              title={bedKeyword.trim() ? '未找到匹配的床位' : '当前范围内暂无床位'}
              copy={bedKeyword.trim() ? '请尝试调整床号关键词或清除搜索条件。' : '可通过“新增床位”或“批量建床”快速建床。'}
            />
          ) : (
            <TableShell scrollLabel="病区床位列表">
              <DataTable aria-label="病区床位列表">
                <thead>
                  <tr>
                    <th>床号 / 病房</th>
                    <th>床位类型</th>
                    <th>性别限制</th>
                    <th>床位费项目</th>
                    <th>责任护士 / 护理组</th>
                    <th className={tableCellClass('status')}>状态</th>
                    <th className={tableCellClass('actions')}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredBeds.map((bed) => (
                    <tr key={bed.id}>
                      <td><CellStack primary={bed.bedNo} secondary={bed.roomNo} /></td>
                      <td>{dictionaryText(bed.bedTypeText, bed.bedType)}</td>
                      <td>{dictionaryText(bed.genderRestrictionText, bed.genderRestriction)}</td>
                      <td>{renderBedFeeCell(bed)}</td>
                      <td>
                        <CellStack
                          primary={bed.responsibleNurseName || '未指定'}
                          secondary={dictionaryText(bed.nursingGroupCodeText, bed.nursingGroupCode) || undefined}
                        />
                      </td>
                      <td className={tableCellClass('status')}>{renderBedStatusCell(bed)}</td>
                      <td className={tableCellClass('actions')}>
                        {canManage && (
                          <>
                            <Button
                              size="sm"
                              variant="text"
                              disabled={busy}
                              onClick={() => openDialog({ kind: 'bed-edit', ward: selectedWard, bed })}
                            >
                              编辑
                            </Button>
                            <Button
                              size="sm"
                              variant="text"
                              disabled={busy}
                              onClick={() => openDialog({
                                kind: 'bed-status',
                                bed,
                                targetStatus: bed.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                              })}
                            >
                              {bed.status === 'ACTIVE' ? (bed.bedType === 'EXTRA' ? '撤除' : '停用') : '启用'}
                            </Button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </TableShell>
          )}
        </>
      ) : (
        <>
          <PanelHead
            title="病区临床科室关联"
            meta="支持多对多收治关联；解除仍有在院患者的科室关联将被拒绝"
            actions={
              canManage ? (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => openDialog({ kind: 'ward-departments', ward: selectedWard })}
                >
                  调整关联科室
                </Button>
              ) : undefined
            }
          />
          {selectedWard.clinicalDepartments.length === 0 ? (
            <EmptyState
              icon="organization"
              title="尚未关联临床科室"
              copy="关联临床科室后，入院登记选择对应科室即可选中该病区。"
              action={
                canManage
                  ? <Button onClick={() => openDialog({ kind: 'ward-departments', ward: selectedWard })}>立即关联科室</Button>
                  : undefined
              }
            />
          ) : (
            <TableShell scrollLabel="病区关联临床科室">
              <DataTable aria-label="病区关联临床科室">
                <thead>
                  <tr>
                    <th>临床科室</th>
                    <th className={tableCellClass('numeric')}>当前病区在院人数</th>
                    <th className={tableCellClass('actions')}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedWard.clinicalDepartments.map((link) => (
                    <tr key={link.departmentId}>
                      <td><CellStack primary={link.departmentName} secondary={link.departmentCode} mono /></td>
                      <td className={tableCellClass('numeric')}>{`${link.activeInpatientCount} 人`}</td>
                      <td className={tableCellClass('actions')}>
                        {canManage && (
                          <Button
                            size="sm"
                            variant="text"
                            disabled={busy}
                            onClick={() => saveWardDepartments.mutate({
                              ward: selectedWard,
                              departmentIds: selectedWard.clinicalDepartments
                                .filter((item) => item.departmentId !== link.departmentId)
                                .map((item) => item.departmentId),
                            })}
                          >
                            解除关联
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </TableShell>
          )}
        </>
      )}

      {dialog?.kind === 'ward-create' && (
        <WardFormDialog
          mode="create"
          existingWards={allWards}
          options={optionsQuery.data}
          busy={createWard.isPending}
          error={createWard.error}
          onReloadLatest={() => void reloadLatestKeepingContext()}
          onClose={() => setDialog(undefined)}
          onSubmit={(value) => createWard.mutate(value)}
        />
      )}
      {dialog?.kind === 'ward-edit' && (
        <WardFormDialog
          mode="edit"
          ward={dialog.ward}
          options={optionsQuery.data}
          busy={updateWard.isPending}
          error={updateWard.error}
          onReloadLatest={() => void reloadLatestKeepingContext()}
          onClose={() => setDialog(undefined)}
          onSubmit={(value) => updateWard.mutate({ ward: dialog.ward, value })}
        />
      )}
      {dialog?.kind === 'ward-departments' && (
        <WardDepartmentsDialog
          ward={dialog.ward}
          options={optionsQuery.data}
          busy={saveWardDepartments.isPending}
          error={saveWardDepartments.error}
          onReloadLatest={() => void reloadLatestKeepingContext()}
          onClose={() => setDialog(undefined)}
          onSubmit={(departmentIds) => saveWardDepartments.mutate({ ward: dialog.ward, departmentIds })}
        />
      )}
      {dialog?.kind === 'ward-status' && (
        <ArchiveStatusDialog
          title={dialog.targetStatus === 'INACTIVE' ? '停用病区' : '启用病区'}
          description={
            dialog.targetStatus === 'INACTIVE'
              ? `确认停用病区“${dialog.ward.name}”吗？若病区下仍有在床患者，操作将被拒绝。`
              : `确认重新启用病区“${dialog.ward.name}”吗？`
          }
          confirmLabel={dialog.targetStatus === 'INACTIVE' ? '确认停用' : '确认启用'}
          danger={dialog.targetStatus === 'INACTIVE'}
          busy={changeWardStatus.isPending}
          error={changeWardStatus.error}
          onReloadLatest={() => void reloadLatestKeepingContext()}
          onClose={() => setDialog(undefined)}
          onConfirm={() => changeWardStatus.mutate({ ward: dialog.ward, targetStatus: dialog.targetStatus })}
        />
      )}
      {dialog?.kind === 'room-create' && (
        <RoomFormDialog
          api={api}
          mode="create"
          wardId={dialog.wardId}
          wards={allWards}
          busy={createRoom.isPending}
          error={createRoom.error}
          onReloadLatest={() => void reloadLatestKeepingContext()}
          onClose={() => setDialog(undefined)}
          onSubmit={(value) => createRoom.mutate(value)}
        />
      )}
      {dialog?.kind === 'room-edit' && (
        <RoomFormDialog
          api={api}
          mode="edit"
          wardId={dialog.room.wardId}
          wards={allWards}
          room={dialog.room}
          busy={updateRoom.isPending}
          error={updateRoom.error}
          onReloadLatest={() => void reloadLatestKeepingContext()}
          onClose={() => setDialog(undefined)}
          onSubmit={(value) => updateRoom.mutate({ room: dialog.room, value })}
        />
      )}
      {dialog?.kind === 'room-status' && (
        <ArchiveStatusDialog
          title={dialog.targetStatus === 'INACTIVE' ? '停用病房' : '启用病房'}
          description={
            dialog.targetStatus === 'INACTIVE'
              ? `确认停用病房“${dialog.room.roomNo}”吗？若病房内仍有患者占床，操作将被拒绝。`
              : `确认重新启用病房“${dialog.room.roomNo}”吗？`
          }
          confirmLabel={dialog.targetStatus === 'INACTIVE' ? '确认停用' : '确认启用'}
          danger={dialog.targetStatus === 'INACTIVE'}
          busy={changeRoomStatus.isPending}
          error={changeRoomStatus.error}
          onReloadLatest={() => void reloadLatestKeepingContext()}
          onClose={() => setDialog(undefined)}
          onConfirm={() => changeRoomStatus.mutate({ room: dialog.room, targetStatus: dialog.targetStatus })}
        />
      )}
      {dialog?.kind === 'bed-create' && (
        <BedFormDialog
          api={api}
          mode="create"
          ward={dialog.ward}
          initialRoomId={selectedRoomId || undefined}
          initialBedType={dialog.initialBedType}
          options={optionsQuery.data}
          busy={createBed.isPending}
          error={createBed.error}
          onReloadLatest={() => void reloadLatestKeepingContext()}
          onClose={() => setDialog(undefined)}
          onSubmit={(value) => createBed.mutate(value)}
        />
      )}
      {dialog?.kind === 'bed-edit' && (
        <BedFormDialog
          api={api}
          mode="edit"
          ward={dialog.ward}
          bed={dialog.bed}
          options={optionsQuery.data}
          busy={updateBed.isPending}
          error={updateBed.error}
          onReloadLatest={() => void reloadLatestKeepingContext()}
          onClose={() => setDialog(undefined)}
          onSubmit={(value) => updateBed.mutate({ bed: dialog.bed, value })}
        />
      )}
      {dialog?.kind === 'bed-status' && (
        <ArchiveStatusDialog
          title={
            dialog.targetStatus === 'ACTIVE'
              ? '启用床位'
              : dialog.bed.bedType === 'EXTRA' ? '撤除临时加床' : '停用床位'
          }
          description={
            dialog.targetStatus === 'INACTIVE'
              ? `确认${dialog.bed.bedType === 'EXTRA' ? '撤除临时加床' : '停用床位'}“${dialog.bed.bedNo}”吗？当前有患者占用的床位不能停用。`
              : `确认重新启用床位“${dialog.bed.bedNo}”吗？`
          }
          confirmLabel={
            dialog.targetStatus === 'ACTIVE'
              ? '确认启用'
              : dialog.bed.bedType === 'EXTRA' ? '确认撤除' : '确认停用'
          }
          danger={dialog.targetStatus === 'INACTIVE'}
          busy={changeBedStatus.isPending}
          error={changeBedStatus.error}
          onReloadLatest={() => void reloadLatestKeepingContext()}
          onClose={() => setDialog(undefined)}
          onConfirm={() => changeBedStatus.mutate({ bed: dialog.bed, targetStatus: dialog.targetStatus })}
        />
      )}
      {dialog?.kind === 'bed-batch' && (
        <BatchCreateBedsDialog
          api={api}
          ward={dialog.ward}
          initialRoomId={selectedRoomId || undefined}
          options={optionsQuery.data}
          busy={batchCreateBeds.isPending}
          error={batchCreateBeds.error}
          onClose={() => setDialog(undefined)}
          onSubmit={(value) => batchCreateBeds.mutate(value)}
        />
      )}
    </MasterDetailPage>
  )
}

export default WardBedManagement
