import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { type RhnApi } from '../../shared/rhnApi'
import { LoadingState, PageHeader, Tabs } from '../../shared/ui'
import { PrintBusinessMapping } from './PrintBusinessMapping'
import { PrintDeviceManagement } from './PrintDeviceManagement'
import { PrintMediaManagement } from './printing/PrintMediaManagement'
import { PrintTemplateLibrary } from './printing/PrintTemplateLibrary'
import { PrintTemplateStudio } from './printing/PrintTemplateStudio'
import '../../styles/features/print-template-management.css'

export function PrintTemplateManagement({ api }: { api: RhnApi }) {
  const queryClient = useQueryClient()
  const catalog = useQuery({ queryKey: ['print-administration-catalog'], queryFn: api.printing.administrationCatalog })
  const drafts = useQuery({ queryKey: ['print-template-drafts'], queryFn: api.printing.templateDrafts })
  const templates = useQuery({ queryKey: ['published-print-templates'], queryFn: api.printing.templates })

  const [workspace, setWorkspace] = useState<'BUSINESS' | 'TEMPLATES' | 'MEDIA' | 'DEVICES'>('TEMPLATES')
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null)

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['print-template-drafts'] }),
      queryClient.invalidateQueries({ queryKey: ['published-print-templates'] }),
    ])
  }

  const workspaceTabs = (
    <Tabs
      value={workspace}
      onChange={(next) => {
        setWorkspace(next)
        if (next !== 'TEMPLATES') setActiveDraftId(null)
      }}
      label="打印管理分类"
      variant="workspace"
      className="print-management-tabs"
      items={[
        { value: 'BUSINESS', label: '业务映射' },
        { value: 'TEMPLATES', label: '模板设计' },
        { value: 'MEDIA', label: '介质管理' },
        { value: 'DEVICES', label: '设备与路由' },
      ]}
    />
  )

  if (catalog.isLoading || drafts.isLoading || templates.isLoading) {
    return <LoadingState label="正在加载打印模板工作台…" />
  }

  const activeDraft = activeDraftId ? drafts.data?.find((d) => d.id === activeDraftId) ?? null : null

  if (workspace === 'TEMPLATES' && activeDraft && catalog.data) {
    return (
      <main className="print-template-page">
        <PrintTemplateStudio
          api={api}
          draft={activeDraft}
          definitions={catalog.data.documentDefinitions}
          mediaProfiles={catalog.data.mediaProfiles}
          onBack={() => setActiveDraftId(null)}
          onRefresh={refresh}
          onOpenDraft={setActiveDraftId}
        />
      </main>
    )
  }

  if (workspace === 'BUSINESS') {
    return (
      <main className="print-template-page">
        <PageHeader compact eyebrow="系统配置 · 标准打印" title="打印业务映射" actions={workspaceTabs} />
        <PrintBusinessMapping api={api} />
      </main>
    )
  }

  if (workspace === 'MEDIA') {
    return (
      <main className="print-template-page">
        <PageHeader compact eyebrow="系统配置 · 纸张与标签" title="打印介质管理" actions={workspaceTabs} />
        <PrintMediaManagement api={api} platformMedia={catalog.data?.mediaProfiles ?? []} />
      </main>
    )
  }

  if (workspace === 'DEVICES' && catalog.data) {
    return (
      <main className="print-template-page">
        <PageHeader compact eyebrow="系统配置 · 受控打印" title="打印设备与路由" actions={workspaceTabs} />
        <PrintDeviceManagement api={api} catalog={catalog.data} />
      </main>
    )
  }

  return (
    <main className="print-template-page">
      <PageHeader compact eyebrow="系统配置 · 受控打印" title="打印模板管理" actions={workspaceTabs} />
      <PrintTemplateLibrary
        api={api}
        definitions={catalog.data?.documentDefinitions ?? []}
        mediaProfiles={catalog.data?.mediaProfiles ?? []}
        drafts={drafts.data ?? []}
        published={templates.data ?? []}
        onOpenDraft={setActiveDraftId}
        onRefresh={refresh}
      />
    </main>
  )
}
