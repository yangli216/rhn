import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRhnSessionApi, type RhnApi } from '../shared/rhnApi'
import { AppShell } from './AppShell'

vi.mock('../shared/rhnApi', async importOriginal => ({
  ...await importOriginal<typeof import('../shared/rhnApi')>(), createRhnSessionApi: vi.fn(),
}))
vi.mock('../shared/realtime/RealtimeBridge', () => ({ RealtimeBridge: () => null }))
vi.mock('../shared/realtime/CriticalValueCenter', () => ({ CriticalValueCenter: () => null }))
vi.mock('../features/settings/model-statistics/ModelStatisticsPage', () => ({
  default: ({ module }: { module: string }) => <h1>{module === 'usage' ? '大模型用量分析' : '大模型运行监控'}</h1>,
}))

const links = { usage: '大模型用量分析', monitor: '大模型运行监控' }
function open(path: string, permission: string) {
  const option = { organizationId: '11', organizationName: '测试机构', departmentId: '12', departmentName: '测试科室',
    workContextType: 'CLINICAL', dataScopeType: 'DEPARTMENT', roleCodes: [], authorities: [permission] }
  const api = {
    session: { current: vi.fn().mockResolvedValue({ userId: '7', username: '测试账号', tenantId: '1', displayName: '测试账号',
      authorities: [], workContexts: [option], refreshLoginEnabled: true }) },
    organization: { list: vi.fn().mockResolvedValue([{ id: '11', name: '测试机构' }]),
      departments: vi.fn().mockResolvedValue([{ id: '12', name: '测试科室' }]) },
    portal: { notifications: { markRead: vi.fn(), archive: vi.fn() }, summary: vi.fn().mockResolvedValue({
      activeResidents: 0, registeredToday: 0, inProgress: 0, completedToday: 0,
      tasks: { ready: 0, inProgress: 0, overdue: 0, totalOpen: 0 }, notifications: { unread: 0, total: 0 },
    }) },
    withWorkContext() { return this },
  }
  vi.mocked(createRhnSessionApi).mockReturnValue(api as unknown as RhnApi)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  localStorage.setItem('rhn.refresh-login.tenant-id', '1')
  render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={client}><AppShell /></QueryClientProvider></MemoryRouter>)
}

describe('大模型统计的模块入口和直接访问权限', () => {
  const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  })
  afterEach(() => {
    localStorage.clear()
    vi.unstubAllGlobals()
    if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll)
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  })

  it.each([
    ['usage', 'AI_USAGE.VIEW', true],
    ['monitor', 'AI_USAGE.VIEW', false],
    ['monitor', 'AI_MONITOR.VIEW', true],
    ['usage', 'AI_MONITOR.VIEW', false],
  ] as const)('直接进入 %s，持有 %s 时允许=%s', async (module, grant, allowed) => {
    open(`/settings/ai-${module}`, grant)
    const panel = await screen.findByRole('tabpanel', { name: new RegExp(links[module]) })
    if (allowed) expect(await within(panel).findByRole('heading', { name: links[module] })).toBeVisible()
    else {
      expect(await within(panel).findByText('无权访问该功能')).toBeVisible()
      expect(within(panel).queryByRole('heading', { name: links[module] })).not.toBeInTheDocument()
    }
    const sidebar = screen.getByRole('navigation', { name: '功能菜单' })
    const grantedModule = grant === 'AI_USAGE.VIEW' ? 'usage' : 'monitor'
    expect(within(sidebar).getByRole('link', { name: links[grantedModule] })).toHaveAttribute('href', `/settings/ai-${grantedModule}`)
    expect(within(sidebar).queryByRole('link', { name: links[grantedModule === 'usage' ? 'monitor' : 'usage'] })).not.toBeInTheDocument()
  })
})
