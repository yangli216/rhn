import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { highlightKnowledgeQuery, normalizeKnowledgeExcerpt } from './knowledgeSearchPresentation'
import { MedicalInsertViewerModal, type MedicalInsertTarget } from './MedicalInsertViewerModal'
import { errorMessage, type RhnApi } from '../../../shared/rhnApi'
import { Alert, Button, EmptyState, SearchField, StatusBadge } from '../../../shared/ui'
import './medical-knowledge-search.css'

export function MedicalKnowledgePanel({ encounterId, api }: { encounterId: string; api: RhnApi }) {
  const [query, setQuery] = useState('')
  const [detail, setDetail] = useState<MedicalInsertTarget | null>(null)
  const search = useMutation({ mutationFn: (term: string) => api.clinicalAi.searchKnowledge(encounterId, term) })
  const submit = () => {
    const term = query.trim()
    if (term && !search.isPending) search.mutate(term)
  }
  return <div className="doctor-ai-assistant__context-knowledge">
    <header><div><strong>查找医学知识</strong><small>检索疾病、药品或检查资料，结果附有来源供核对。</small></div></header>
    <div className="doctor-ai-assistant__knowledge-search">
      <SearchField label="医学知识关键词" placeholder="输入疾病、药品或检查名称" value={query}
        maxLength={500} disabled={search.isPending} onChange={setQuery} onSearch={(value) => { if (value.trim()) submit() }}
        onClear={() => search.reset()} />
      <Button onClick={submit} busy={search.isPending} disabled={!query.trim()}>检索</Button>
    </div>
    {search.isError && <Alert>{errorMessage(search.error)}</Alert>}
    {search.isSuccess && <div className="doctor-ai-assistant__knowledge-results" aria-live="polite">
      <small>“{search.variables}”的检索结果：{search.data.results.length} 条</small>
      {search.data.results.length ? search.data.results.map((item) => <article key={item.id}>
        <div className="doctor-ai-assistant__knowledge-title"><strong>{item.title}</strong>
          {item.score !== undefined && <StatusBadge tone="neutral">相关度 {Math.round(item.score * 100)}%</StatusBadge>}
        </div>
        {item.excerpt && <div className="medical-knowledge-excerpt"><ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[[highlightKnowledgeQuery, search.variables]]}>{normalizeKnowledgeExcerpt(item.excerpt)}</ReactMarkdown></div>}
        <small>来源：{item.sourceName}{item.publishYear ? ` · ${item.publishYear}` : ''}</small>
        {item.resourcePosition && <small className="medical-knowledge-location">位置：{item.resourcePosition}</small>}
        {item.resourcePosition?.endsWith('.md') ? <Button variant="text" size="sm"
          onClick={() => setDetail({ name: item.resourcePosition!.split('/').pop()!.replace(/\.md$/i, ''), type: item.resourcePosition!.startsWith('inserts/') ? 'medication' : undefined, expectedResourcePosition: item.resourcePosition })}>
          查看详情
        </Button> : <small>该结果暂未提供可核对的文档位置</small>}
      </article>) : <EmptyState icon="search" title="未找到相关结果" copy="试试更换疾病、药品或检查关键词。" />}
    </div>}
    {detail && <MedicalInsertViewerModal isOpen onClose={() => setDetail(null)} target={detail} api={api} />}
    {search.isIdle && <EmptyState icon="search" title="输入关键词开始检索" copy="可按疾病、药品或检查名称查找院内知识资料。" />}
  </div>
}
