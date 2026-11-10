import { render, screen, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Suspense, lazy } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isChunkLoadError, resetStaleAssetsForTest } from '../runtime/staleAssets'
import { ChunkLoadBoundary } from './ChunkLoadBoundary'
import { StaleAssetsNotice } from './StaleAssetsNotice'

afterEach(() => { act(() => resetStaleAssetsForTest()); vi.restoreAllMocks() })

describe('stale asset notice', () => {
  it('recognises chunk load failures only', () => {
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/a.css'))).toBe(true)
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: x.js'))).toBe(true)
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false)
  })

  it('shows a dismissible banner on vite:preloadError without reloading', async () => {
    render(<StaleAssetsNotice />)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    act(() => { window.dispatchEvent(new Event('vite:preloadError')) })
    expect(screen.getByRole('alert')).toHaveTextContent('先保存正在编辑的内容')

    await userEvent.click(screen.getByRole('button', { name: '稍后处理' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('confines a failed lazy chunk to its own tab and leaves refresh to the user', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const Broken = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module: x.js')))
    render(<><StaleAssetsNotice />
      <div>其他标签页内容</div>
      <ChunkLoadBoundary><Suspense fallback="加载中"><Broken /></Suspense></ChunkLoadBoundary></>)

    expect(await screen.findByText(/该功能页面需要更新/)).toBeInTheDocument()
    expect(screen.getByText('其他标签页内容')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '刷新页面' }).length).toBeGreaterThan(0)
  })
})
