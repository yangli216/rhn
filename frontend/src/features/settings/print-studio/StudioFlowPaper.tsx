import { useState, type CSSProperties, type DragEvent } from 'react'
import {
  IconChevronDown,
  IconChevronUp,
  IconCopy,
  IconTrash,
} from '@tabler/icons-react'
import { Button, IconActionButton } from '../../../shared/ui'
import { buildBorderProps, buildRuleProps } from './borderPreview'
import {
  clearActiveStudioDrag,
  fontFamilyCss,
  normalizeGridBorderStyle,
  PRINT_MM_PX,
  ptToPreviewPx,
  readStudioDragFromEvent,
  renderPreviewText,
  resolveBorderConfig,
  resolveFormattedFieldValue,
  resolveRawPathValue,
  type DocConfig,
  type JsonRecord,
  type PaperMetrics,
  type PrintPreviewContentMode,
  type StudioDragPayload,
  type StudioSelection,
} from './studioModel'

const MM_PX = PRINT_MM_PX

interface StudioFlowPaperProps {
  config: DocConfig
  paper: PaperMetrics
  sampleData: JsonRecord
  contentMode: PrintPreviewContentMode
  zoom: number
  editable: boolean
  selection: StudioSelection
  onSelect: (selection: StudioSelection) => void
  onPatchHeader: (patch: JsonRecord) => void
  onPatchFooter: (patch: JsonRecord) => void
  onPatchBlock: (index: number, patch: JsonRecord) => void
  onMoveBlock: (index: number, delta: -1 | 1) => void
  onDuplicateBlock: (index: number) => void
  onRemoveBlock: (index: number) => void
  onDropAt: (payload: StudioDragPayload, insertIndex: number) => void
  onDropFieldIntoGrid: (payload: StudioDragPayload, blockIndex: number) => void
}

export function StudioFlowPaper({
  config,
  paper,
  sampleData,
  contentMode,
  zoom,
  editable,
  selection,
  onSelect,
  onPatchHeader,
  onPatchFooter,
  onPatchBlock,
  onMoveBlock,
  onDuplicateBlock,
  onRemoveBlock,
  onDropAt,
  onDropFieldIntoGrid,
}: StudioFlowPaperProps) {
  const [overSlot, setOverSlot] = useState<number | null>(null)
  const [overPaper, setOverPaper] = useState(false)
  const [overGridIdx, setOverGridIdx] = useState<number | null>(null)
  const [editingHeader, setEditingHeader] = useState(false)
  const [editingFooter, setEditingFooter] = useState(false)

  const blocks = config.blocks ?? []
  const paperFontFamily = fontFamilyCss(config.paper?.fontFamily)
  const basePt = Number(config.paper?.fontSize ?? 9)
  const headerFontFamily = config.header?.fontFamily ? fontFamilyCss(config.header.fontFamily) : paperFontFamily
  const headerOrgPt = Number(config.header?.orgFontSize ?? 11)
  const headerTitlePt = Number(config.header?.titleFontSize ?? 16)
  const headerOrgPath = String(config.header?.organizationPath ?? '')
  const headerTitle = String(config.header?.title ?? '医疗打印单据')
  const headerSub = String(config.header?.subtitle ?? '')
  const headerBorderProps = buildBorderProps(resolveBorderConfig(config.header, 'header'))
  const footerText = String(config.footer?.text ?? config.footer?.leftTemplate ?? '')
  const footerBorderProps = buildBorderProps(resolveBorderConfig(config.footer, 'footer'))

  const handleSlotDrop = (e: DragEvent<HTMLDivElement>, insertIdx: number) => {
    e.preventDefault()
    e.stopPropagation()
    setOverSlot(null)
    setOverPaper(false)
    setOverGridIdx(null)
    if (!editable) return
    const payload = readStudioDragFromEvent(e.dataTransfer)
    clearActiveStudioDrag()
    if (payload) onDropAt(payload, insertIdx)
  }

  const handlePaperDragOver = (e: DragEvent<HTMLElement>) => {
    if (!editable) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    if (!overPaper) setOverPaper(true)
  }

  const handlePaperDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault()
    setOverSlot(null)
    setOverPaper(false)
    setOverGridIdx(null)
    if (!editable) return
    const payload = readStudioDragFromEvent(e.dataTransfer)
    clearActiveStudioDrag()
    if (payload) onDropAt(payload, blocks.length)
  }

  const startResizeColumn = (blockIdx: number, columns: JsonRecord[], colIdx: number, startClientX: number) => {
    if (!editable) return
    const startW = Number(columns[colIdx]?.width ?? 1)
    const onMove = (ev: MouseEvent) => {
      const deltaMm = (ev.clientX - startClientX) / (MM_PX * zoom)
      const nextWeight = Math.max(0.5, Math.round((startW + deltaMm / 12) * 10) / 10)
      const nextCols = columns.map((c, idx) => (idx === colIdx ? { ...c, width: nextWeight } : c))
      onPatchBlock(blockIdx, { columns: nextCols })
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div className="pstudio-zoom-frame" style={{ transform: `scale(${zoom})` }}>
      <article
        className="pstudio-flow-paper"
        aria-label="打印模板流式纸张"
        style={{
          width: `${Math.round(paper.widthMm * MM_PX)}px`,
          minHeight: `${Math.round(paper.heightMm * MM_PX)}px`,
          padding: `${Math.round(paper.marginTopMm * MM_PX)}px ${Math.round(paper.marginRightMm * MM_PX)}px ${Math.round(paper.marginBottomMm * MM_PX)}px ${Math.round(paper.marginLeftMm * MM_PX)}px`,
          '--pstudio-paper-font': paperFontFamily,
        } as CSSProperties}
        onClick={(e) => {
          if (e.target === e.currentTarget) onSelect({ kind: 'page' })
        }}
        onDragOver={handlePaperDragOver}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setOverPaper(false)
            setOverSlot(null)
            setOverGridIdx(null)
          }
        }}
        onDrop={handlePaperDrop}
      >
        <div
          className={`pstudio-flow-header ${selection.kind === 'header' ? 'is-selected' : ''}`}
          style={{
            '--pstudio-header-font': headerFontFamily,
            '--pstudio-org-fs': `${ptToPreviewPx(headerOrgPt)}px`,
            '--pstudio-title-fs': `${ptToPreviewPx(headerTitlePt)}px`,
          } as CSSProperties}
          onClick={(e) => { e.stopPropagation(); onSelect({ kind: 'header' }) }}
          onDoubleClick={(e) => {
            e.stopPropagation()
            if (editable) setEditingHeader(true)
          }}
        >
          <div className={headerBorderProps.className} style={headerBorderProps.style}>
            {headerOrgPath && (
              <div className="pstudio-flow-header__org">
                {resolveFormattedFieldValue({ path: headerOrgPath }, sampleData, sampleData, contentMode, '医疗机构')}
              </div>
            )}
            {editingHeader ? (
              <input
                aria-label="编辑单据页眉标题"
                autoFocus
                className="pstudio-canvas-inline-input"
                value={headerTitle}
                onChange={(e) => onPatchHeader({ title: e.target.value })}
                onBlur={() => setEditingHeader(false)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') setEditingHeader(false) }}
              />
            ) : (
              <h3>{renderPreviewText(headerTitle, sampleData, contentMode)}</h3>
            )}
            {headerSub && <p>{renderPreviewText(headerSub, sampleData, contentMode)}</p>}
          </div>
        </div>

        <div
          className="pstudio-flow-body"
          onClick={(e) => {
            if (e.target === e.currentTarget) onSelect({ kind: 'page' })
          }}
        >
          <div
            className={`pstudio-drop-slot ${overSlot === 0 ? 'is-over' : ''}`}
            onDragOver={(e) => {
              if (!editable) return
              e.preventDefault()
              e.stopPropagation()
              setOverSlot(0)
            }}
            onDragLeave={() => setOverSlot(null)}
            onDrop={(e) => handleSlotDrop(e, 0)}
          />

          {blocks.map((block, index) => {
            const bType = String(block.type ?? 'section')
            const defaultBlockPt = (bType === 'fieldGrid' || bType === 'table')
              ? Number(config.paper?.fontSize ?? 8.5)
              : basePt
            const blockPt = Number(block.fontSize ?? defaultBlockPt)
            const blockFont = block.fontFamily ? fontFamilyCss(block.fontFamily) : paperFontFamily
            const blockCssVars = {
              '--pstudio-block-fs': `${ptToPreviewPx(blockPt)}px`,
              '--pstudio-block-font': blockFont,
            } as CSSProperties
            const isSelected = selection.kind === 'block' && selection.index === index
            const selectedCol = isSelected ? selection.colIndex : undefined
            const selectedField = isSelected ? selection.fieldIndex : undefined
            const blockBorderProps = bType === 'divider' || bType === 'pageBreak'
              ? {}
              : buildBorderProps(resolveBorderConfig(block, 'block'))

            const fieldCols = Math.min(4, Math.max(1, Number(block.columns ?? 3)))
            const borderStyle = normalizeGridBorderStyle(block.borderStyle).toLowerCase()

            const tableCols = Array.isArray(block.columns) ? (block.columns as JsonRecord[]) : []
            const rawRows = resolveRawPathValue(sampleData, String(block.path ?? 'items'))
            const sampleRows: JsonRecord[] = Array.isArray(rawRows) && rawRows.length > 0
              ? (rawRows as JsonRecord[]).slice(0, 3)
              : [{}, {}]

            return (
              <div key={String(block.id ?? index)}>
                <div
                  className={`pstudio-flow-block ${isSelected ? 'is-selected' : ''} ${overGridIdx === index ? 'is-drop-target' : ''}`}
                  style={blockCssVars}
                  onClick={(e) => { e.stopPropagation(); onSelect({ kind: 'block', index }) }}
                  onDragOver={editable ? (e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    e.dataTransfer.dropEffect = 'copy'
                    const active = readStudioDragFromEvent(e.dataTransfer)
                    if (bType === 'fieldGrid' && active?.kind === 'field') {
                      setOverGridIdx(index)
                      setOverSlot(null)
                    } else {
                      setOverGridIdx(null)
                      setOverSlot(index + 1)
                    }
                  } : undefined}
                  onDragLeave={() => {
                    if (overGridIdx === index) setOverGridIdx(null)
                  }}
                  onDrop={editable ? (e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setOverGridIdx(null)
                    setOverSlot(null)
                    setOverPaper(false)
                    const payload = readStudioDragFromEvent(e.dataTransfer)
                    clearActiveStudioDrag()
                    if (!payload) return
                    if (bType === 'fieldGrid' && payload.kind === 'field') {
                      onDropFieldIntoGrid(payload, index)
                    } else {
                      onDropAt(payload, index + 1)
                    }
                  } : undefined}
                >
                {editable && isSelected && (
                  <div className="pstudio-block-float-bar" onClick={(e) => e.stopPropagation()}>
                    <IconActionButton label="上移区块" icon={<IconChevronUp size={13} />} disabled={index === 0} onClick={() => onMoveBlock(index, -1)} />
                    <IconActionButton label="下移区块" icon={<IconChevronDown size={13} />} disabled={index === blocks.length - 1} onClick={() => onMoveBlock(index, 1)} />
                    <IconActionButton label="复制区块" icon={<IconCopy size={13} />} onClick={() => onDuplicateBlock(index)} />
                    <IconActionButton label="删除区块" icon={<IconTrash size={13} />} onClick={() => onRemoveBlock(index)} />
                  </div>
                )}

                <div {...blockBorderProps}>
                {bType === 'fieldGrid' && (
                  <div
                    className={`pstudio-field-grid is-border-${borderStyle}`}
                    style={{ gridTemplateColumns: `repeat(${fieldCols}, minmax(0, 1fr))` }}
                  >
                    {((block.fields as JsonRecord[]) ?? []).map((cell, cellIdx, list) => {
                      const span = Math.min(fieldCols, Math.max(1, Number(cell.span ?? 1)))
                      const nextSpan = span >= fieldCols ? 1 : span + 1
                      const labelStr = String(cell.label ?? '字段')
                      const alignCls = `is-align-${String(cell.align ?? 'LEFT').toLowerCase()}`
                      const displayVal = resolveFormattedFieldValue(cell, sampleData, sampleData, contentMode, '—')

                      return (
                        <div
                          key={String(cell.id ?? cellIdx)}
                          className={`pstudio-field-cell ${selectedField === cellIdx ? 'is-field-selected' : ''}`}
                          style={span > 1 ? { gridColumn: `span ${span}` } : undefined}
                          onClick={(e) => {
                            e.stopPropagation()
                            onSelect({ kind: 'block', index, fieldIndex: cellIdx })
                          }}
                        >
                          <span className="pstudio-field-cell__label">{`${labelStr}：`}</span>
                          <span className={`pstudio-field-cell__value ${alignCls} ${cell.bold ? 'is-bold' : ''}`}>
                            {displayVal}
                          </span>
                          {editable && isSelected && (
                            <div className="pstudio-cell-tools" onClick={(e) => e.stopPropagation()}>
                              {fieldCols > 1 && (
                                <Button
                                  size="sm"
                                  variant="text"
                                  aria-label={`调整 ${labelStr} 跨列`}
                                  onClick={() => {
                                    const next = list.map((item, idx) => (idx === cellIdx ? { ...item, span: nextSpan } : item))
                                    onPatchBlock(index, { fields: next })
                                  }}
                                >
                                  {`${span}列`}
                                </Button>
                              )}
                              {cellIdx > 0 && (
                                <Button
                                  size="sm"
                                  variant="text"
                                  aria-label={`前移 ${labelStr}`}
                                  onClick={() => {
                                    const next = [...list]
                                    const prev = next[cellIdx - 1]
                                    next[cellIdx - 1] = next[cellIdx]
                                    next[cellIdx] = prev
                                    onPatchBlock(index, { fields: next })
                                  }}
                                >
                                  ←
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="text"
                                aria-label={`移除 ${labelStr}`}
                                onClick={() => onPatchBlock(index, { fields: list.filter((_, idx) => idx !== cellIdx) })}
                              >
                                ×
                              </Button>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                {bType === 'table' && (() => {
                  const showTitle = block.showTitle !== false
                  const showHeader = block.showHeader !== false
                  const showIndex = Boolean(block.showRowIndex)
                  const headerShade = block.headerShade !== false
                  const striped = Boolean(block.striped)
                  const borderCls = String(block.borderStyle ?? 'HORIZONTAL').toLowerCase()
                  const densityCls = String(block.density ?? 'NORMAL').toLowerCase()
                  const visibleCols = tableCols.map((col, origIdx) => ({ col, origIdx })).filter(({ col }) => !col.hidden)
                  const renderCols = visibleCols.length ? visibleCols : tableCols.map((col, origIdx) => ({ col, origIdx }))
                  const colTemplate = `${showIndex ? '2.5rem ' : ''}${renderCols.length ? renderCols.map(({ col }) => `${Math.max(0.5, Number(col.width ?? 1))}fr`).join(' ') : '1fr'}`
                  const endMarker = String(block.endMarkerText ?? '').trim()
                  const summary = (block.summaryRow && typeof block.summaryRow === 'object') ? (block.summaryRow as JsonRecord) : null
                  const summaryAlign = String(summary?.align ?? 'RIGHT').toLowerCase()

                  return (
                    <div>
                      {showTitle && Boolean(block.title) && (
                        <p className="pstudio-flow-table-title">{String(block.title)}</p>
                      )}
                      <div className={`pstudio-mock-table is-border-${borderCls} is-density-${densityCls} ${striped ? 'is-striped' : ''}`}>
                        {showHeader && (
                          <div
                            className={`pstudio-mock-thead ${headerShade ? 'is-header-shade' : ''}`}
                            style={{ gridTemplateColumns: colTemplate }}
                          >
                            {showIndex && (
                              <div className="pstudio-mock-th is-align-center">
                                <span>{String(block.rowIndexLabel ?? '序号')}</span>
                              </div>
                            )}
                            {renderCols.map(({ col, origIdx }) => {
                              const alignCls = `is-align-${String(col.align ?? 'LEFT').toLowerCase()}`
                              return (
                                <div
                                  key={String(col.id ?? origIdx)}
                                  className={`pstudio-mock-th ${alignCls} ${selectedCol === origIdx ? 'is-col-selected' : ''}`}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    onSelect({ kind: 'block', index, colIndex: origIdx })
                                  }}
                                >
                                  <span>{String(col.label ?? '列')}</span>
                                  {editable && (
                                    <span
                                      className="pstudio-col-resizer"
                                      onMouseDown={(e) => {
                                        e.stopPropagation()
                                        startResizeColumn(index, tableCols, origIdx, e.clientX)
                                      }}
                                    />
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        )}
                        {sampleRows.map((row, rIdx) => (
                          <div
                            key={rIdx}
                            className="pstudio-mock-tr"
                            style={{ gridTemplateColumns: colTemplate }}
                          >
                            {showIndex && (
                              <div className="pstudio-mock-td is-align-center">
                                {rIdx + 1}
                              </div>
                            )}
                            {renderCols.map(({ col, origIdx }) => {
                              const resolvedCell = resolveFormattedFieldValue(col, row, sampleData, contentMode, '')
                              const val = resolvedCell || `${String(col.label ?? '示例')}${rIdx + 1}`
                              const alignCls = `is-align-${String(col.align ?? 'LEFT').toLowerCase()}`
                              return (
                                <div
                                  key={String(col.id ?? origIdx)}
                                  className={`pstudio-mock-td ${alignCls} ${col.bold ? 'is-bold' : ''} ${selectedCol === origIdx ? 'is-col-selected' : ''}`}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    onSelect({ kind: 'block', index, colIndex: origIdx })
                                  }}
                                >
                                  {val}
                                </div>
                              )
                            })}
                          </div>
                        ))}
                        {endMarker && <div className="pstudio-table-endmarker">{endMarker}</div>}
                        {summary && (
                          <div className={`pstudio-table-summary is-align-${summaryAlign}`}>
                            {`${String(summary.label ?? '合计')}：${resolveFormattedFieldValue(summary, sampleData, sampleData, contentMode, '—')}`}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })()}

                {(bType === 'section' || bType === 'text') && (() => {
                  const secStyle = String(block.style ?? 'PLAIN').toUpperCase()
                  const styleCls = secStyle === 'LABELED'
                    ? 'is-labeled'
                    : secStyle === 'INLINE'
                      ? 'is-inline'
                      : secStyle === 'HIGHLIGHT'
                        ? 'is-highlight'
                        : secStyle === 'BOX'
                          ? 'is-box'
                          : ''
                  const rawTitle = String(block.title ?? '')
                  const displayTitle = secStyle === 'LABELED' && rawTitle && !/[：:]$/.test(rawTitle)
                    ? `${rawTitle}：`
                    : rawTitle
                  return (
                    <div className={`pstudio-flow-section ${styleCls}`}>
                      {rawTitle && <h4>{displayTitle}</h4>}
                      <p>{resolveFormattedFieldValue(block, sampleData, sampleData, contentMode, '—')}</p>
                    </div>
                  )
                })()}

                {bType === 'signature' && (
                  <div className="pstudio-flow-signature">
                    {Array.isArray(block.items) && block.items.length > 0
                      ? (block.items as JsonRecord[]).map((sig, sIdx) => {
                          const sigLabel = String(sig.label ?? '签名')
                          const sigVal = resolveFormattedFieldValue(sig, sampleData, sampleData, contentMode, '')
                          return (
                            <span key={`${String(sig.id ?? sIdx)}`}>
                              {`${sigLabel}：${sigVal || '__________'}`}
                            </span>
                          )
                        })
                      : (
                        <>
                          <span>{String(block.leftLabel ?? '医师签名：__________')}</span>
                          <span>{String(block.rightLabel ?? '核对/药师：__________')}</span>
                        </>
                      )}
                  </div>
                )}

                {bType === 'qrcode' && (
                  <div className="pstudio-field-cell">
                    <span className="pstudio-field-cell__label">{`${String(block.title ?? '核验二维码')}：`}</span>
                    <span className="pstudio-field-cell__value">
                      {resolveFormattedFieldValue({ ...block, path: block.path ?? 'visitNo' }, sampleData, sampleData, contentMode, 'QR')}
                    </span>
                  </div>
                )}

                {bType === 'divider' && <div {...buildRuleProps(resolveBorderConfig(block, 'divider'))} />}
                {bType === 'pageBreak' && <div className="pstudio-flow-pagebreak">— 分页符（此处强制换页）—</div>}
                </div>
              </div>

              <div
                className={`pstudio-drop-slot ${overSlot === index + 1 ? 'is-over' : ''}`}
                onDragOver={(e) => {
                  if (!editable) return
                  e.preventDefault()
                  e.stopPropagation()
                  setOverSlot(index + 1)
                }}
                onDragLeave={() => setOverSlot(null)}
                onDrop={(e) => handleSlotDrop(e, index + 1)}
              />
            </div>
          )
        })}

        </div>

        <div
          className={`pstudio-flow-footer ${selection.kind === 'footer' ? 'is-selected' : ''}`}
          onClick={(e) => { e.stopPropagation(); onSelect({ kind: 'footer' }) }}
          onDoubleClick={(e) => {
            e.stopPropagation()
            if (editable) setEditingFooter(true)
          }}
        >
          <div className={footerBorderProps.className} style={footerBorderProps.style}>
            {editingFooter ? (
              <input
                aria-label="编辑单据页脚说明"
                autoFocus
                className="pstudio-canvas-inline-input"
                value={footerText}
                onChange={(e) => onPatchFooter({ text: e.target.value })}
                onBlur={() => setEditingFooter(false)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') setEditingFooter(false) }}
              />
            ) : (
              <p>{footerText ? renderPreviewText(footerText, sampleData, contentMode) : '（双击编辑页脚说明）'}</p>
            )}
          </div>
        </div>

        {paper.heightMm > 0 && (
          <div
            className="pstudio-page-guide"
            style={{ top: `${Math.round(paper.heightMm * MM_PX)}px` }}
            aria-hidden="true"
          >
            <span className="pstudio-page-guide__label">{`第 1 页参考底线 · ${paper.heightMm}mm`}</span>
          </div>
        )}
      </article>

      {editable && (
        <div
          className={`pstudio-flow-dropzone ${overPaper ? 'is-over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            e.stopPropagation()
            e.dataTransfer.dropEffect = 'copy'
            setOverPaper(true)
            setOverSlot(null)
          }}
          onDrop={handlePaperDrop}
        >
          {overPaper ? '松开鼠标，立即将组件 / 字段添加到此处' : '点击或拖拽左侧「布局组件 / 数据字段」放入正文区'}
        </div>
      )}
    </div>
  )
}
