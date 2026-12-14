import { useQuery } from '@tanstack/react-query'
import type { InpatientOrder } from '../../shared/api/inpatientApi'
import type { RhnApi } from '../../shared/rhnApi'
import { Alert, Button, LoadingState } from '../../shared/ui'

export type DoctorOrderFilter = 'ALL' | 'DRAFT' | 'SIGNED' | 'ACTIVE'

export function doctorOrderFilters(orders: InpatientOrder[]) {
  return [
    { value: 'ALL', label: '全部', meta: orders.length },
    { value: 'DRAFT', label: '待签署', meta: orders.filter((order) => order.status === 'DRAFT').length },
    { value: 'SIGNED', label: '待护士核对', meta: orders.filter((order) => order.status === 'SIGNED').length },
    { value: 'ACTIVE', label: '执行中', meta: orders.filter((order) => order.status === 'ACTIVE').length },
  ] satisfies { value: DoctorOrderFilter; label: string; meta: number }[]
}

export function useDoctorOrders(api: RhnApi, episodeId: string) {
  return useQuery({
    queryKey: ['inpatient-orders', episodeId],
    queryFn: () => api.inpatient.doctorOrderWorklist(episodeId, 'ALL'),
  })
}

export function InpatientOrderProgress({ api, episodeId, onOpen }: {
  api: RhnApi; episodeId: string; onOpen: (filter: DoctorOrderFilter) => void
}) {
  const query = useDoctorOrders(api, episodeId)
  if (query.isPending) return <LoadingState label="正在读取医嘱进度…" />
  if (query.isError) return <Alert placement="inline">医嘱进度加载失败
    <Button size="sm" variant="text" onClick={() => void query.refetch()}>重试</Button></Alert>
  return <div className="ui-query-filters" role="group" aria-label="医嘱进度">
    {doctorOrderFilters(query.data.orders).map(({ value, label, meta }) => <Button key={value} size="sm"
      variant={value === 'DRAFT' && meta > 0 ? 'primary' : 'secondary'} onClick={() => onOpen(value)}>
      {value === 'ALL' ? '全部医嘱' : label} {meta}
    </Button>)}
  </div>
}
