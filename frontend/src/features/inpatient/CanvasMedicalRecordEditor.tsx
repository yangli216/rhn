import { useEffect, useRef, useState } from 'react'
import type { IEditorData, ITemplateSchema } from '@yangl/canvas-editor'
import { Alert, Button, LoadingState } from '../../shared/ui'

export interface CanvasEditorSnapshot {
  editorVersion: string
  editorData: IEditorData
  plainText: string
  structuredValues: Record<string, unknown>
  validationErrors: Array<{ fieldId: string; label?: string; message: string }>
  changed: boolean
}

const PAGE_WIDTH = 794
const MIN_PAGE_SCALE = 0.7
/** 视口左右内边距（各 16px）加纵向滚动条（约 16px），其余为画布可用宽度。 */
const VIEWPORT_SLACK = 48

/** 按视口宽度适配页面缩放：可用宽度 / 页宽，限制在 0.7–1；保留两位小数避免抖动重绘。 */
export function fitPageScale(viewportWidth: number) {
  if (!(viewportWidth > 0)) return 1
  const scale = (viewportWidth - VIEWPORT_SLACK) / PAGE_WIDTH
  return Math.round(Math.min(1, Math.max(MIN_PAGE_SCALE, scale)) * 100) / 100
}

export function prefetchCanvasEditor() {
  if (typeof window !== 'undefined') {
    void import('@yangl/canvas-editor/dist/canvas-editor.es.js')
  }
}

export function CanvasMedicalRecordEditor({ template, initialData, readOnly, onSnapshot }: {
  template: ITemplateSchema
  initialData?: IEditorData
  readOnly: boolean
  onSnapshot: (snapshot: CanvasEditorSnapshot) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const onSnapshotRef = useRef(onSnapshot)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)

  useEffect(() => { onSnapshotRef.current = onSnapshot }, [onSnapshot])

  useEffect(() => {
    let disposed = false
    let destroy: (() => void) | undefined
    setLoading(true)
    setError('')
    void import('@yangl/canvas-editor/dist/canvas-editor.es.js').then((module) => {
      if (disposed || !container.current) return
      const editorData = initialData ?? module.compileTemplate(template)
      const editor = new module.default(container.current, editorData, {
        mode: readOnly ? module.EditorMode.READONLY : module.EditorMode.FORM,
        locale: 'zh-CN',
        defaultFont: 'SimSun',
        defaultSize: 14,
        pageMode: module.PageMode.CONTINUITY,
        width: PAGE_WIDTH,
        margins: [70, 88, 70, 88],
        pageGap: 12,
        scrollContainerSelector: '.inpatient-record-editor__viewport',
        control: { prefix: '', postfix: '' },
      })
      const templateRuntime = module.createTemplateRuntime(editor, template)
      const snapshot = (changed: boolean) => {
        const result = editor.command.getValue()
        const text = editor.command.getText()
        const structured = templateRuntime.extract()
        onSnapshotRef.current({
          editorVersion: result.version,
          editorData: result.data,
          plainText: [text.header, text.main, text.footer].filter(Boolean).join('\n').trim(),
          structuredValues: structured.structured,
          validationErrors: structured.errors,
          changed,
        })
      }
      editor.listener.contentChange = () => snapshot(true)
      // 页面缩放只改变显示，不触发内容变更，不影响快照、纯文本与必填校验。
      const fit = () => {
        const width = viewport.current?.clientWidth ?? 0
        if (width > 0) editor.command.executePageScale(fitPageScale(width))
      }
      fit()
      const observer = typeof ResizeObserver === 'undefined' || !viewport.current
        ? undefined : new ResizeObserver(fit)
      if (observer && viewport.current) observer.observe(viewport.current)
      snapshot(false)
      destroy = () => { observer?.disconnect(); editor.destroy() }
      setLoading(false)
    }).catch(() => {
      if (!disposed) {
        setError('病历编辑器加载失败，请刷新后重试。')
        setLoading(false)
      }
    })
    return () => {
      disposed = true
      destroy?.()
      if (container.current) container.current.replaceChildren()
    }
  }, [initialData, loadAttempt, readOnly, template])

  return <div className={`inpatient-record-editor ${readOnly ? 'is-readonly' : ''}`}>
    {loading && <LoadingState label="正在加载病历编辑器…" />}
    {error && <Alert>{error}<Button size="sm" variant="secondary"
      onClick={() => setLoadAttempt((value) => value + 1)}>重新加载编辑器</Button></Alert>}
    <div ref={viewport} className="inpatient-record-editor__viewport">
      <div ref={container} className="inpatient-record-editor__canvas" aria-label="电子病历编辑区" />
    </div>
  </div>
}
