import { Component, type ReactNode } from 'react'
import { Alert, Button } from '.'
import { isChunkLoadError, markAssetsStale } from '../runtime/staleAssets'

/**
 * 包住单个标签页的懒加载内容：仅处理“页面资源已过期”的加载失败，
 * 让失败局限在该标签页，其他标签页及其未保存内容不受影响；其余错误继续交给上层。
 */
export class ChunkLoadBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  componentDidCatch(error: unknown) {
    if (isChunkLoadError(error)) markAssetsStale()
  }

  render() {
    const { error } = this.state
    if (error === null) return this.props.children
    if (!isChunkLoadError(error)) throw error
    return <div className="chunk-load-fallback">
      <Alert tone="warning" placement="inline">
        该功能页面需要更新：系统已发布新版本，当前页面的部分资源已失效。其他标签页不受影响，请先保存各标签页中未保存的内容，再手动刷新页面。
      </Alert>
      <Button onClick={() => window.location.reload()}>刷新页面</Button>
    </div>
  }
}
