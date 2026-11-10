import { useSyncExternalStore } from 'react'

/**
 * 发布新版本后，旧页面引用的带 hash 静态资源会被服务器清理，懒加载模块或样式随之加载失败。
 * 这里只记录“页面版本已过期”这一事实供界面提示；是否刷新、何时刷新由用户决定，绝不自动刷新，
 * 以免打断或丢失未保存的工作。
 */
const CHUNK_ERROR_PATTERNS = [
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
  /Unable to preload CSS/i,
  /Loading (CSS )?chunk [\w-]+ failed/i,
]

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '')
  return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(message))
}

let stale = false
let dismissed = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())

export function markAssetsStale() {
  if (stale && !dismissed) return
  stale = true
  dismissed = false
  emit()
}

export function dismissStaleNotice() {
  if (dismissed) return
  dismissed = true
  emit()
}

export function resetStaleAssetsForTest() {
  stale = false
  dismissed = false
  emit()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** 是否需要显示全局“版本已更新”提示条。 */
export function useStaleNoticeVisible() {
  return useSyncExternalStore(subscribe, () => stale && !dismissed, () => false)
}

/** 监听 Vite 的预加载失败事件。不 preventDefault：保持原有失败行为，仅追加提示。 */
export function installStaleAssetListener(target: Window = window) {
  const handler = () => markAssetsStale()
  target.addEventListener('vite:preloadError', handler)
  return () => target.removeEventListener('vite:preloadError', handler)
}
