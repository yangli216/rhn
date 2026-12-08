import { useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { errorMessage, type RhnApi } from '../../shared/api'
import { Alert, LoadingState, PageHeader, Tabs } from '../../shared/ui'
import { PrintBusinessMapping } from './PrintBusinessMapping'
import { PrintDeviceManagement } from './PrintDeviceManagement'
import { PrintMediaManagement } from './printing/PrintMediaManagement'
import '../../styles/features/print-configuration.css'

const WORKSPACES = [
  { value: 'BUSINESS', label: '业务映射' },
  { value: 'MEDIA', label: '介质管理' },
  { value: 'DEVICES', label: '设备与路由' },
] as const

type Workspace = typeof WORKSPACES[number]['value']

export function PrintConfigurationPage({ api }: { api: RhnApi }) {
  const id = useId()
  const [workspace, setWorkspace] = useState<Workspace>('BUSINESS')
  const [visited, setVisited] = useState<ReadonlySet<Workspace>>(() => new Set(['BUSINESS']))
  const catalog = useQuery({
    queryKey: ['print-administration-catalog'],
    queryFn: api.printing.administrationCatalog,
    enabled: visited.size > 1,
  })
  const items = WORKSPACES.map((item) => ({
    ...item, tabId: `${id}-${item.value}-tab`, panelId: `${id}-${item.value}-panel`,
  }))

  function renderWorkspace(value: Workspace) {
    if (value === 'BUSINESS') return <PrintBusinessMapping api={api} />
    // Keep the active editor mounted while a catalog refresh is in progress.
    if (!catalog.data) return catalog.error ? <Alert tone="error">{errorMessage(catalog.error)}</Alert>
      : <LoadingState label="正在加载打印目录…" />
    return value === 'MEDIA'
      ? <PrintMediaManagement api={api} platformMedia={catalog.data.mediaProfiles} />
      : <PrintDeviceManagement api={api} catalog={catalog.data} />
  }

  return (
    <section className="ui-page-template" aria-label="打印配置">
      <PageHeader compact title="打印配置" />
      <Tabs value={workspace} onChange={(value) => {
        setWorkspace(value)
        setVisited((current) => current.has(value) ? current : new Set([...current, value]))
      }} label="打印配置分类" variant="workspace" items={items} />
      {items.map(({ value, tabId, panelId }) => (
        <div key={value} id={panelId} role="tabpanel" aria-labelledby={tabId} hidden={workspace !== value}
          className="ui-page-template__results print-config-body">
          {visited.has(value) && renderWorkspace(value)}
        </div>
      ))}
    </section>
  )
}
