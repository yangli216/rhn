import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { RhnApi } from '../../../shared/rhnApi'
import { MedicalKnowledgePanel } from './MedicalKnowledgePanel'

describe('MedicalKnowledgePanel', () => {
  it('renders highlighted Markdown, opens the matching document and clears results', async () => {
    const searchKnowledge = vi.fn().mockResolvedValue({ results: [{ id: '1', title: '高血压指南', sourceName: '院内知识库', excerpt: '## 推荐\n\n- **参考内容**：【高血压】及高血压（保留【注意事项】）\n- **截断内容...', resourcePosition: 'entities/高血压.md' }] })
    const getWikiDoc = vi.fn().mockResolvedValue({ title: '高血压指南', type: 'GUIDELINE', relPath: 'entities/高血压.md', markdown: '## 完整内容\n\n详细建议' })
    const api = { clinicalAi: { searchKnowledge, getWikiDoc } } as unknown as RhnApi
    const user = userEvent.setup()
    render(<QueryClientProvider client={new QueryClient()}><MedicalKnowledgePanel encounterId="visit-1" api={api} /></QueryClientProvider>)
    await user.type(screen.getByRole('searchbox', { name: '医学知识关键词' }), '高血压{Enter}')
    expect(await screen.findByText('高血压指南')).toBeInTheDocument()
    expect(screen.getByText(/来源：院内知识库/)).toBeInTheDocument()
    expect(searchKnowledge).toHaveBeenCalledWith('visit-1', '高血压')
    expect(screen.getByRole('heading', { name: '推荐' })).toBeInTheDocument()
    expect(screen.getByText('参考内容').tagName).toBe('STRONG')
    expect([...document.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['高血压', '高血压'])
    expect(screen.getByText(/保留【注意事项】/)).toBeInTheDocument()
    expect(screen.getByText('截断内容...')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '查看详情' }))
    expect(await screen.findByText('详细建议')).toBeInTheDocument()
    expect(getWikiDoc).toHaveBeenCalledWith(expect.objectContaining({ name: '高血压' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: '清空医学知识关键词' }))
    expect(screen.queryByText('高血压指南')).not.toBeInTheDocument()
    expect(searchKnowledge).toHaveBeenCalledTimes(1)
  })
})
