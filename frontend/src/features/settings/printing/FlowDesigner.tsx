import { useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Button, DataTable, Icon } from '../../../shared/ui'
import type { PaperMetrics } from './canvasAlign'
import { resolveSampleValue, resolveTableCellSample, type FieldOption, type LayoutConfig, type LayoutRecord } from './layoutModel'
import { decodeDragPayload, DRAG_MIME, type StudioDragPayload } from './printSamples'

function normalizeBorderStyle(value: unknown, fallback: string) {
  const s = String(value ?? '').toUpperCase()
  return s || fallback
}

export function FlowDesigner({
  config,
  paper,
  zoom = 1,
  sampleData,
  selected,
  editable,
  errorElementIds,
  onSelect,
  onPatchBlock,
  onMoveBlock,
  onDuplicateBlock,
  onRemoveBlock,
  onInteractionStart,
  onDropItemAt,
  onDropFieldIntoGrid,
}: {
  config: LayoutConfig
  paper?: PaperMetrics
  zoom?: number
  sampleData: Record<string, unknown>
  selected: number | null
  editable: boolean
  errorElementIds: Set<string>
  onSelect: (index: number) => void
  onPatchBlock?: (index: number, patch: LayoutRecord, recordHistory?: boolean) => void
  onMoveBlock?: (index: number, direction: -1 | 1) => void
  onDuplicateBlock?: (index: number) => void
  onRemoveBlock?: (index: number) => void
  onInteractionStart?: () => void
  onDropItemAt?: (payload: StudioDragPayload, insertIndex: number) => void
  onDropFieldIntoGrid?: (blockIndex: number, field: FieldOption) => void
}) {
  const blocks = config.blocks ?? []
  const header = (config.header as LayoutRecord | undefined) ?? {}
  const footer = typeof config.footer === 'object' && config.footer != null ? (config.footer as LayoutRecord) : null
  const watermark = (config.watermark as LayoutRecord | undefined) ?? {}
  const titleText = header.titlePath
    ? resolveSampleValue(sampleData, String(header.titlePath))
    : String(header.title ?? config.title ?? '临床单据')
  const orgText = header.organizationPath
    ? resolveSampleValue(sampleData, String(header.organizationPath))
    : String(header.organizationText ?? '')
  const subtitleText = String(header.subtitle ?? config.subtitle ?? '')
    .replace(/\{\{([A-Za-z0-9_.-]+)(?:\|[A-Z0-9_]+)?}}/g, (_, k: string) => resolveSampleValue(sampleData, k))

  const [dropInsertIdx, setDropInsertIdx] = useState<number | null>(null)
  const [dropGridIdx, setDropGridIdx] = useState<number | null>(null)
  const [editingBlockIdx, setEditingBlockIdx] = useState<number | null>(null)
  const [editingBlockText, setEditingBlockText] = useState('')

  const pxPerMm = 3.1 * zoom
  const sheetStyle: CSSProperties | undefined = paper
    ? {
      width: Math.round(paper.widthMm * pxPerMm),
      minHeight: Math.round(paper.heightMm * pxPerMm),
      paddingTop: Math.max(18, Math.round(paper.marginTopMm * pxPerMm)),
      paddingRight: Math.max(18, Math.round(paper.marginRightMm * pxPerMm)),
      paddingBottom: Math.max(18, Math.round(paper.marginBottomMm * pxPerMm)),
      paddingLeft: Math.max(18, Math.round(paper.marginLeftMm * pxPerMm)),
    }
    : undefined

  const colDrag = useRef<{
    blockIndex: number
    colIndex: number
    startX: number
    leftWeight: number
    rightWeight: number
    pxPerWeight: number
    historyRecorded: boolean
  } | null>(null)
  const [colRatioHint, setColRatioHint] = useState('')

  const startColResize = (
    event: ReactPointerEvent<HTMLSpanElement>,
    blockIndex: number,
    colIndex: number,
    columns: LayoutRecord[],
  ) => {
    event.stopPropagation()
    event.preventDefault()
    if (!editable || !onPatchBlock) return
    const th = event.currentTarget.parentElement
    const tableEl = th?.closest('table')
    const totalWeight = columns.reduce((sum, c) => sum + Math.max(0.3, Number(c.width ?? 1)), 0)
    const tableWidthPx = tableEl?.getBoundingClientRect().width || 560
    const leftW = Math.max(0.4, Number(columns[colIndex]?.width ?? 1))
    const rightW = Math.max(0.4, Number(columns[colIndex + 1]?.width ?? 1))
    try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* synthetic event */ }
    colDrag.current = {
      blockIndex,
      colIndex,
      startX: event.clientX,
      leftWeight: leftW,
      rightWeight: rightW,
      pxPerWeight: tableWidthPx / Math.max(1, totalWeight),
      historyRecorded: false,
    }
  }

  const moveColResize = (event: ReactPointerEvent<HTMLSpanElement>, columns: LayoutRecord[]) => {
    const active = colDrag.current
    if (!active || !onPatchBlock) return
    event.stopPropagation()
    event.preventDefault()
    const dxPx = event.clientX - active.startX
    if (!active.historyRecorded && Math.abs(dxPx) >= 2) {
      onInteractionStart?.()
      active.historyRecorded = true
    }
    if (!active.historyRecorded) return

    const pairSum = active.leftWeight + active.rightWeight
    const deltaW = dxPx / active.pxPerWeight
    const minW = 0.4
    const nextLeft = Math.round(Math.min(pairSum - minW, Math.max(minW, active.leftWeight + deltaW)) * 10) / 10
    const nextRight = Math.round((pairSum - nextLeft) * 10) / 10
    const nextColumns = columns.map((col, idx) => {
      if (idx === active.colIndex) return { ...col, width: nextLeft }
      if (idx === active.colIndex + 1) return { ...col, width: nextRight }
      return col
    })
    setColRatioHint(`列宽比例 ${nextLeft} : ${nextRight}`)
    onPatchBlock(active.blockIndex, { columns: nextColumns }, false)
  }

  const endColResize = (event: ReactPointerEvent<HTMLSpanElement>) => {
    event.stopPropagation()
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture?.(event.pointerId)
      }
    } catch { /* synthetic event */ }
    colDrag.current = null
    setColRatioHint('')
  }

  const commitBlockEdit = (index: number, block: LayoutRecord) => {
    if (onPatchBlock) {
      const type = String(block.type ?? 'section')
      if (type === 'section') {
        onPatchBlock(index, { title: editingBlockText })
      } else {
        onPatchBlock(index, block.template != null ? { template: editingBlockText } : { text: editingBlockText })
      }
    }
    setEditingBlockIdx(null)
  }

  const handleSheetDragOver = (event: ReactDragEvent<HTMLElement>) => {
    if (!editable || !onDropItemAt) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    if (blocks.length === 0) setDropInsertIdx(0)
  }

  const handleSheetDrop = (event: ReactDragEvent<HTMLElement>) => {
    event.preventDefault()
    const insertAt = dropInsertIdx ?? blocks.length
    setDropInsertIdx(null)
    setDropGridIdx(null)
    if (!editable || !onDropItemAt) return
    const payload = decodeDragPayload(event.dataTransfer.getData(DRAG_MIME))
    if (payload) onDropItemAt(payload, insertAt)
  }

  return (
    <article
      className="print-flow-sheet"
      style={sheetStyle}
      onDragOver={handleSheetDragOver}
      onDragLeave={() => { setDropInsertIdx(null); setDropGridIdx(null) }}
      onDrop={handleSheetDrop}
    >
      {Boolean(watermark.text) && (
        <div className="print-flow-watermark">水印：{String(watermark.text)}</div>
      )}
      {orgText && <div className="print-flow-org">{orgText}</div>}
      <h1>{titleText || '临床单据'}</h1>
      {(subtitleText || Boolean(header.badge)) && (
        <div className="print-flow-subheader">
          <span>{subtitleText}</span>
          {Boolean(header.badge) && <strong>【 {String(header.badge)} 】</strong>}
        </div>
      )}

      {blocks.map((block, index) => {
        const type = String(block.type ?? 'section')
        const blkId = String(block.id ?? '')
        const hasError = blkId !== '' && errorElementIds.has(blkId)
        const isSelected = selected === index
        const fieldCols = Math.min(4, Math.max(1, Number(block.columns ?? 2)))
        const gridBorder = normalizeBorderStyle(block.borderStyle, 'GRID').toLowerCase()
        const sectionStyle = normalizeBorderStyle(block.style, 'BOX').toLowerCase()

        return (
          <section
            key={blkId || index}
            className={`print-flow-block is-${type} is-style-${sectionStyle} ${isSelected ? 'is-selected' : ''} ${editable ? 'is-editable' : ''} ${hasError ? 'has-validation-error' : ''} ${dropInsertIdx === index ? 'is-drop-before' : ''} ${dropInsertIdx === index + 1 ? 'is-drop-after' : ''} ${dropGridIdx === index ? 'is-grid-drop-target' : ''}`}
            role={editable ? 'button' : undefined}
            tabIndex={editable ? 0 : undefined}
            onClick={() => editable && onSelect(index)}
            onDoubleClick={(e) => {
              if (!editable || !onPatchBlock || (type !== 'section' && type !== 'text')) return
              e.stopPropagation()
              setEditingBlockIdx(index)
              setEditingBlockText(type === 'section' ? String(block.title ?? '') : String(block.template ?? block.text ?? ''))
            }}
            onDragOver={(e) => {
              if (!editable) return
              e.preventDefault()
              e.stopPropagation()
              if (type === 'fieldGrid' && onDropFieldIntoGrid) {
                setDropGridIdx(index)
                setDropInsertIdx(null)
                return
              }
              const rect = e.currentTarget.getBoundingClientRect()
              const after = e.clientY > rect.top + rect.height / 2
              setDropGridIdx(null)
              setDropInsertIdx(after ? index + 1 : index)
            }}
            onDrop={(e) => {
              if (!editable) return
              e.preventDefault()
              e.stopPropagation()
              const payload = decodeDragPayload(e.dataTransfer.getData(DRAG_MIME))
              const targetIdx = dropInsertIdx ?? index
              const targetGrid = dropGridIdx
              setDropInsertIdx(null)
              setDropGridIdx(null)
              if (!payload) return
              if (targetGrid === index && payload.kind === 'field' && payload.field.dataType !== 'LIST' && payload.field.dataType !== 'IMAGE_LIST' && onDropFieldIntoGrid) {
                onDropFieldIntoGrid(index, payload.field)
              } else if (onDropItemAt) {
                onDropItemAt(payload, targetIdx)
              }
            }}
            onKeyDown={(event) => {
              if (editable && event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault()
                onSelect(index)
              }
            }}
          >
            {editable && isSelected && (onMoveBlock || onDuplicateBlock || onRemoveBlock) && (
              <div className="print-flow-block-actions" onClick={(e) => e.stopPropagation()}>
                {onMoveBlock && (
                  <Button size="sm" variant="text" disabled={index === 0} aria-label="上移块"
                    onClick={() => onMoveBlock(index, -1)}>
                    <Icon name="chevron-up" />
                  </Button>
                )}
                {onMoveBlock && (
                  <Button size="sm" variant="text" disabled={index >= blocks.length - 1} aria-label="下移块"
                    onClick={() => onMoveBlock(index, 1)}>
                    <Icon name="chevron-down" />
                  </Button>
                )}
                {onDuplicateBlock && (
                  <Button size="sm" variant="text" aria-label="复制块"
                    onClick={() => onDuplicateBlock(index)}>
                    <Icon name="copy" />
                  </Button>
                )}
                {onRemoveBlock && (
                  <Button size="sm" variant="text" aria-label="删除块"
                    onClick={() => onRemoveBlock(index)}>
                    <Icon name="close" />
                  </Button>
                )}
              </div>
            )}

            {Boolean(block.title) && (editingBlockIdx === index && type === 'section'
              ? <input className="print-flow-inline-input" aria-label="编辑区块标题" autoFocus value={editingBlockText} onChange={(e) => setEditingBlockText(e.target.value)} onBlur={() => commitBlockEdit(index, block)} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Enter') commitBlockEdit(index, block); if (e.key === 'Escape') setEditingBlockIdx(null) }} />
              : <h2>{String(block.title)}</h2>)}

            {type === 'fieldGrid' && (
              <>
                {editable && isSelected && onPatchBlock && (
                  <div className="print-flow-grid-bar" onClick={(e) => e.stopPropagation()}>
                    <div className="print-flow-grid-bar__group">
                      {([1, 2, 3, 4] as const).map((cols) => (
                        <Button
                          key={cols}
                          size="sm"
                          variant={fieldCols === cols ? 'secondary' : 'text'}
                          onClick={() => onPatchBlock(index, { columns: cols })}
                        >
                          {cols}列
                        </Button>
                      ))}
                    </div>
                    <div className="print-flow-grid-bar__group">
                      {([
                        ['GRID', '全框线'],
                        ['UNDERLINE', '下划线'],
                        ['NONE', '无框线'],
                      ] as const).map(([styleCode, label]) => (
                        <Button
                          key={styleCode}
                          size="sm"
                          variant={gridBorder === styleCode.toLowerCase() ? 'secondary' : 'text'}
                          onClick={() => onPatchBlock(index, { borderStyle: styleCode })}
                        >
                          {label}
                        </Button>
                      ))}
                    </div>
                    <span>点击上方数据项可插入本栅格</span>
                  </div>
                )}

                <div
                  className={`print-flow-fields is-border-${gridBorder}`}
                  style={{ gridTemplateColumns: `repeat(${fieldCols}, minmax(0, 1fr))` }}
                >
                  {((block.fields as LayoutRecord[]) ?? []).map((field, fieldIndex, list) => {
                    const span = Math.min(fieldCols, Math.max(1, Number(field.span ?? 1)))
                    const nextSpan = span >= fieldCols ? 1 : span + 1
                    const updateList = (nextFields: LayoutRecord[]) => onPatchBlock?.(index, { fields: nextFields })

                    return (
                      <div
                        key={String(field.id ?? fieldIndex)}
                        className="print-flow-field-cell"
                        style={span > 1 ? { gridColumn: `span ${span}` } : undefined}
                      >
                        <span>{String(field.label ?? '字段')}</span>
                        <strong>
                          {field.template
                            ? String(field.template).replace(/\{\{([A-Za-z0-9_.-]+)(?:\|[A-Z0-9_]+)?}}/g, (_, k: string) => resolveSampleValue(sampleData, k))
                            : resolveSampleValue(sampleData, String(field.path ?? '')) || '—'}
                        </strong>
                        {editable && isSelected && onPatchBlock && (
                          <div className="print-flow-cell-tools" onClick={(e) => e.stopPropagation()}>
                            {fieldCols > 1 && (
                              <Button
                                size="sm"
                                variant="text"
                                aria-label={`调整 ${String(field.label ?? '字段')} 跨列`}
                                onClick={() => {
                                  const next = [...list]
                                  next[fieldIndex] = { ...field, span: nextSpan }
                                  updateList(next)
                                }}
                              >
                                {span}列
                              </Button>
                            )}
                            {fieldIndex > 0 && (
                              <Button
                                size="sm"
                                variant="text"
                                aria-label={`前移 ${String(field.label ?? '字段')}`}
                                onClick={() => {
                                  const next = [...list]
                                  ;[next[fieldIndex - 1], next[fieldIndex]] = [next[fieldIndex], next[fieldIndex - 1]]
                                  updateList(next)
                                }}
                              >
                                ←
                              </Button>
                            )}
                            {fieldIndex < list.length - 1 && (
                              <Button
                                size="sm"
                                variant="text"
                                aria-label={`后移 ${String(field.label ?? '字段')}`}
                                onClick={() => {
                                  const next = [...list]
                                  ;[next[fieldIndex], next[fieldIndex + 1]] = [next[fieldIndex + 1], next[fieldIndex]]
                                  updateList(next)
                                }}
                              >
                                →
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="text"
                              aria-label={`移除 ${String(field.label ?? '字段')}`}
                              onClick={() => updateList(list.filter((_, idx) => idx !== fieldIndex))}
                            >
                              ×
                            </Button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </>
            )}

            {type === 'table' && (() => {
              const tableCols = (block.columns as LayoutRecord[]) ?? []
              const tableBorder = normalizeBorderStyle(block.borderStyle, 'GRID').toLowerCase()
              const totalW = tableCols.reduce((sum, col) => sum + Math.max(0.3, Number(col.width ?? 1)), 0)
              return (
                <div className={`print-flow-table-wrap is-border-${tableBorder}`}>
                  {editable && isSelected && onPatchBlock && (
                    <div className="print-flow-grid-bar" onClick={(e) => e.stopPropagation()}>
                      <div className="print-flow-grid-bar__group">
                        {([
                          ['GRID', '全框线'],
                          ['HORIZONTAL', '三线表'],
                          ['NONE', '无框线'],
                        ] as const).map(([styleCode, label]) => (
                          <Button
                            key={styleCode}
                            size="sm"
                            variant={tableBorder === styleCode.toLowerCase() ? 'secondary' : 'text'}
                            onClick={() => onPatchBlock(index, { borderStyle: styleCode })}
                          >
                            {label}
                          </Button>
                        ))}
                      </div>
                      <span>{colRatioHint || '拖拽表头右侧竖线可直接调整列宽比例'}</span>
                    </div>
                  )}
                  <DataTable>
                    <colgroup>
                      {Boolean(block.showRowIndex) && <col style={{ width: '44px' }} />}
                      {tableCols.map((col, ci) => {
                        const pct = (Math.max(0.3, Number(col.width ?? 1)) / Math.max(1, totalW)) * 100
                        return <col key={String(col.id ?? ci)} style={{ width: `${pct.toFixed(1)}%` }} />
                      })}
                    </colgroup>
                    <thead>
                      <tr>
                        {Boolean(block.showRowIndex) && <th>序号</th>}
                        {tableCols.map((column, columnIndex) => (
                          <th key={String(column.id ?? columnIndex)} className="print-flow-table-th">
                            <span>{String(column.label ?? '')}</span>
                            {editable && isSelected && columnIndex < tableCols.length - 1 && (
                              <span
                                role="presentation"
                                className="print-table-col-resizer"
                                onPointerDown={(e) => startColResize(e, index, columnIndex, tableCols)}
                                onPointerMove={(e) => moveColResize(e, tableCols)}
                                onPointerUp={endColResize}
                                onPointerCancel={endColResize}
                              />
                            )}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        {Boolean(block.showRowIndex) && <td>1</td>}
                        {tableCols.map((column, columnIndex) => (
                          <td key={String(column.id ?? columnIndex)}>
                            {resolveTableCellSample(
                              sampleData,
                              String(block.path ?? ''),
                              String(column.path ?? ''),
                              column.template ? String(column.template) : undefined,
                            )}
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </DataTable>
                </div>
              )
            })()}

            {type === 'repeatGrid' && (
              <div className="print-flow-repeat-grid" style={{ gridTemplateColumns: `repeat(${Math.min(4, Math.max(1, Number(block.columns ?? 3)))}, 1fr)` }}>
                {[0, 1, 2].map((cellIdx) => (
                  <div key={cellIdx} className="print-flow-repeat-cell">
                    {((block.lines as LayoutRecord[]) ?? []).map((ln, li) => (
                      <div key={li}>
                        {resolveTableCellSample(sampleData, String(block.path ?? ''), '', String(ln.template ?? '')) || '示例药材'}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}

            {type === 'section' && (
              <p>
                {block.template
                  ? String(block.template).replace(/\{\{([A-Za-z0-9_.-]+)(?:\|[A-Z0-9_]+)?}}/g, (_, k: string) => resolveSampleValue(sampleData, k))
                  : resolveSampleValue(sampleData, String(block.path ?? '')) || '示例内容'}
              </p>
            )}

            {type === 'text' && (editingBlockIdx === index
              ? <input className="print-flow-inline-input" aria-label="编辑文本内容" autoFocus value={editingBlockText} onChange={(e) => setEditingBlockText(e.target.value)} onBlur={() => commitBlockEdit(index, block)} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Enter') commitBlockEdit(index, block); if (e.key === 'Escape') setEditingBlockIdx(null) }} />
              : <p className={block.bold ? 'is-bold' : undefined}>
                {block.template
                  ? String(block.template).replace(/\{\{([A-Za-z0-9_.-]+)(?:\|[A-Z0-9_]+)?}}/g, (_, k: string) => resolveSampleValue(sampleData, k))
                  : String(block.text ?? (block.path ? resolveSampleValue(sampleData, String(block.path)) : ''))}
              </p>)}

            {type === 'divider' && <hr className="print-flow-divider" />}
            {type === 'pageBreak' && <div className="print-flow-pagebreak">— 强制分页符 —</div>}
            {type === 'qrcode' && <div className="print-flow-qr-preview">二维码（{String(block.path ?? block.template ?? '')}）</div>}
            {type === 'images' && (
              <p>关键图像区域（保持比例，最大高度 {String(block.maxHeightMm ?? 120)}mm）；正式输出读取报告版本的授权图像。</p>
            )}
            {type === 'signature' && (
              <div className="print-flow-signature">
                {Array.isArray(block.items) && block.items.length > 0
                  ? (block.items as LayoutRecord[]).map((item, si) => (
                    <span key={String(item.id ?? si)}>
                      {String(item.label ?? '签名')}：
                      {item.blankLine ? '________' : resolveSampleValue(sampleData, String(item.path ?? '')) || '________'}
                    </span>
                  ))
                  : <>
                    <span>{String(block.leftLabel ?? '签名')}：________</span>
                    <span>{String(block.rightLabel ?? '核对')}：________</span>
                  </>}
              </div>
            )}
          </section>
        )
      })}

      {footer && (
        <footer className="print-flow-footer">
          <span>{String(footer.leftTemplate ?? '')}</span>
          <span>{footer.showPageNumber !== false ? '第 1 / 1 页' : ''}</span>
        </footer>
      )}
    </article>
  )
}
