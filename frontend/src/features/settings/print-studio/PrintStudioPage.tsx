import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { errorMessage, type RhnApi } from '../../../shared/api'
import { Alert, EmptyState, LoadingState } from '../../../shared/ui'
import '../../../styles/features/print-studio.css'
import { StudioHubView } from './StudioHubView'
import { StudioWorkbench } from './StudioWorkbench'

export function PrintStudioPage({ api, onOpenConfiguration }: { api: RhnApi; onOpenConfiguration: () => void }) {
  const queryClient = useQueryClient()
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null)

  const catalogQuery = useQuery({
    queryKey: ['print-administration-catalog'],
    queryFn: () => api.printing.administrationCatalog(),
  })

  const draftsQuery = useQuery({
    queryKey: ['print-template-drafts'],
    queryFn: () => api.printing.templateDrafts(),
  })

  const templatesQuery = useQuery({
    queryKey: ['published-print-templates'],
    queryFn: () => api.printing.templates(),
  })

  const refreshAll = async (published = false) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['print-administration-catalog'] }),
      queryClient.invalidateQueries({ queryKey: ['print-template-drafts'] }),
      queryClient.invalidateQueries({ queryKey: ['published-print-templates'] }),
      ...(published ? [
        queryClient.invalidateQueries({ queryKey: ['print-business-overview'] }),
        queryClient.invalidateQueries({ queryKey: ['print-task-resolution'] }),
      ] : []),
    ])
  }

  if (catalogQuery.isLoading || draftsQuery.isLoading || templatesQuery.isLoading) {
    return <LoadingState label="正在加载打印设计…" />
  }

  const loadErr = catalogQuery.error ?? draftsQuery.error ?? templatesQuery.error
  if (loadErr) {
    return <Alert tone="error">{errorMessage(loadErr)}</Alert>
  }

  const definitions = catalogQuery.data?.documentDefinitions ?? []
  const mediaProfiles = catalogQuery.data?.mediaProfiles ?? []
  const drafts = draftsQuery.data ?? []
  const templates = templatesQuery.data ?? []

  if (!definitions.length) {
    return <EmptyState title="尚未初始化单据契约目录" copy="请确认后端打印平台单据定义已就绪后再试。" />
  }

  const activeDraft = activeDraftId ? drafts.find((d) => d.id === activeDraftId) ?? null : null

  return (
    activeDraft ? (
      <StudioWorkbench
        api={api}
        draft={activeDraft}
        definitions={definitions}
        mediaProfiles={mediaProfiles}
        onBack={() => setActiveDraftId(null)}
        onDraftChanged={refreshAll}
      />
    ) : (
      <StudioHubView
        api={api}
        definitions={definitions}
        mediaProfiles={mediaProfiles}
        drafts={drafts}
        templates={templates}
        onOpenDraft={(id) => setActiveDraftId(id)}
        onOpenConfiguration={onOpenConfiguration}
        onRefresh={refreshAll}
      />
    )
  )
}
