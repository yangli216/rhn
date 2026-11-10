import { useEffect } from 'react'
import { Alert, Button } from '.'
import { dismissStaleNotice, installStaleAssetListener, useStaleNoticeVisible } from '../runtime/staleAssets'

/** 系统发布新版本后的顶部提示条：只提醒，由用户保存工作后自行刷新。 */
export function StaleAssetsNotice() {
  const visible = useStaleNoticeVisible()
  useEffect(() => installStaleAssetListener(), [])
  if (!visible) return null
  return <div className="stale-assets-notice">
    <Alert tone="warning" placement="inline">
      系统已发布新版本，部分页面资源加载失败。请先保存正在编辑的内容，再点击“刷新页面”；也可稍后自行刷新。
      <Button onClick={() => window.location.reload()}>刷新页面</Button>
      <Button variant="secondary" onClick={dismissStaleNotice}>稍后处理</Button>
    </Alert>
  </div>
}
