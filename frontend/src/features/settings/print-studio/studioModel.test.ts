import { describe, expect, it } from 'vitest'
import {
  alignCanvasNodes,
  arrangeNodesAsGrid,
  blockTypeLabel,
  categoryLabel,
  computeFieldReadiness,
  createFlowBlock,
  distributeCanvasNodes,
  documentCategoryOf,
  draftStatusMeta,
  extractCandidateLayoutJson,
  extractPaperMetrics,
  fallbackSampleForDocument,
  fontFamilyCss,
  formatPrintValue,
  gridBorderLabel,
  hasAnyBorder,
  matchNodeSize,
  normalizeContractFields,
  normalizeGridBorderStyle,
  parseDocConfig,
  preferredMediaForDefinition,
  PRINT_MM_PX,
  printFontOptions,
  ptToPreviewPx,
  resolveBorderConfig,
  renderPreviewText,
  resolveFormattedFieldValue,
  resolvePathValue,
  resolveRawPathValue,
  sanitizeConfigJson,
  serializeDocConfig,
  snapNodePosition,
  upgradeToV2Schema,
} from './studioModel'

describe('studioModel', () => {
  it('parses configs and switches cleanly between SAMPLE and FIELD preview modes', () => {
    const { config, error } = parseDocConfig(JSON.stringify({
      header: { title: '{{hospitalName}}处方' },
      blocks: [{ id: 'g1', type: 'fieldGrid', fields: [{ label: '姓名', path: 'patientName' }] }],
    }), 'FLOW', null)

    expect(error).toBeNull()
    const sample = fallbackSampleForDocument('OUTPATIENT_PRESCRIPTION')
    expect(renderPreviewText(String(config.header?.title), sample, 'SAMPLE')).toBe('仁和医院处方')
    expect(renderPreviewText(String(config.header?.title), sample, 'FIELD')).toBe('{{hospitalName}}处方')
  })

  it('computes required field readiness and expands continuous paper height', () => {
    const fields = normalizeContractFields(null, 'OUTPATIENT_PRESCRIPTION')
    const { config } = parseDocConfig(JSON.stringify({
      paper: { widthMm: 80, heightMm: null },
      header: { title: '{{hospitalName}}' },
      elements: [{ id: 'e1', type: 'text', xMm: 2, yMm: 78, heightMm: 10, template: '{{patientName}}' }],
    }), 'CANVAS', null)

    const readiness = computeFieldReadiness(fields, config)
    expect(readiness.requiredTotal).toBeGreaterThanOrEqual(4)
    expect(readiness.boundSet.has('hospitalName')).toBe(true)
    expect(readiness.boundSet.has('patientName')).toBe(true)
    expect(readiness.missingRequired.some((f) => f.path === 'prescriptionNo')).toBe(true)

    const paper = extractPaperMetrics(config, null)
    expect(paper.continuous).toBe(true)
    expect(paper.heightMm).toBeGreaterThanOrEqual(96)
  })

  it('snaps, aligns, distributes, grids and resizes canvas elements with exact geometry', () => {
    const paper = {
      widthMm: 80,
      heightMm: 50,
      continuous: false,
      marginTopMm: 2,
      marginRightMm: 2,
      marginBottomMm: 2,
      marginLeftMm: 2,
      orientation: 'LANDSCAPE' as const,
      mediaName: '80×50',
    }
    const nodes = [
      { id: 'n1', type: 'text', xMm: 4, yMm: 6, widthMm: 20, heightMm: 6 },
      { id: 'n2', type: 'text', xMm: 28, yMm: 14, widthMm: 24, heightMm: 8 },
      { id: 'n3', type: 'text', xMm: 56, yMm: 24, widthMm: 16, heightMm: 6 },
    ]

    const snap = snapNodePosition(nodes, [1], 4.6, 15, paper, 1.2)
    expect(snap.xMm).toBe(4)
    expect(snap.guides.some((g) => g.axis === 'x' && g.posMm === 4)).toBe(true)

    const aligned = alignCanvasNodes(nodes, [0, 1], 'LEFT', paper)
    expect(aligned.slice(0, 2).map((n) => n.xMm)).toEqual([4, 4])

    const distributed = distributeCanvasNodes(nodes, [0, 1, 2], 'H')
    expect(Number(distributed[1].xMm)).toBe(28)

    const gridded = arrangeNodesAsGrid(nodes, [0, 1], 2, paper)
    expect(gridded.slice(0, 2).map((n) => n.xMm)).toEqual([2, 41])

    const full = matchNodeSize(nodes, [0], 'FULL_WIDTH', paper)
    expect(full[0].xMm).toBe(2)
    expect(full[0].widthMm).toBe(76)
  })

  it('creates flow blocks and maps categories, statuses and V2 schemas', () => {
    const fields = normalizeContractFields(null, 'OUTPATIENT_PRESCRIPTION')
    const grid = createFlowBlock('fieldGrid', [], fields)
    expect(grid.type).toBe('fieldGrid')
    expect((grid.fields as unknown[]).length).toBeGreaterThan(0)

    expect(upgradeToV2Schema('RHN_PRINT_FLOW_V1', 'FLOW')).toBe('RHN_PRINT_FLOW_V2')
    expect(documentCategoryOf('INFUSION_LABEL')).toBe('PHARMACY')
    expect(categoryLabel('OUTPATIENT')).toBe('门诊诊疗')
    expect(draftStatusMeta('IN_REVIEW').tone).toBe('warning')
    expect(blockTypeLabel('fieldGrid')).toBe('信息栅格')
    expect(gridBorderLabel('UNDERLINE')).toBe('下划线')
  })

  it('resolves nested HIS sample aliases for flat field paths', () => {
    const backendLikeSample = {
      organizationName: '青禾镇中心卫生院',
      resident: { fullName: '李思源', gender: '1', ageText: '34岁', healthRecordNo: 'HR001' },
    }
    expect(resolvePathValue(backendLikeSample, 'hospitalName')).toBe('青禾镇中心卫生院')
    expect(resolvePathValue(backendLikeSample, 'patientName')).toBe('李思源')
    expect(resolvePathValue(backendLikeSample, 'gender')).toBe('男')
    expect(resolvePathValue(backendLikeSample, 'age')).toBe('34岁')
    expect(resolvePathValue(backendLikeSample, 'healthRecordNo')).toBe('HR001')
  })

  it('unwraps backend artifact envelopes safely without blanking canvas layouts', () => {
    const wrapped = JSON.stringify({
      artifactVersion: '1.0',
      layoutSchema: 'RHN_PRINT_FLOW_V2',
      layout: {
        header: { title: '门诊处方笺' },
        blocks: [{ id: 't1', type: 'table', showHeader: false }],
      },
    })
    const unwrapped = JSON.parse(extractCandidateLayoutJson({ artifactJson: wrapped })!) as {
      header?: { title?: string }
      blocks?: Array<{ showHeader?: boolean }>
    }
    expect(unwrapped.header?.title).toBe('门诊处方笺')
    expect(unwrapped.blocks?.[0].showHeader).toBe(false)

    const direct = JSON.stringify({ blocks: [{ id: 'g1', type: 'fieldGrid' }] })
    expect(JSON.parse(extractCandidateLayoutJson({ artifactJson: direct })!)).toEqual({
      blocks: [{ id: 'g1', type: 'fieldGrid' }],
    })

    const fallback = extractCandidateLayoutJson({
      artifactJson: '{"artifactVersion":"1.0"}',
      validationReport: { normalizedConfigJson: JSON.stringify({ elements: [{ id: 'n1', type: 'text' }] }) },
    })
    expect(JSON.parse(fallback!)).toEqual({ elements: [{ id: 'n1', type: 'text' }] })

    expect(extractCandidateLayoutJson({ artifactJson: 'not-json', validationReport: null })).toBeNull()
  })

  it('strips unsupported schemaVersion and cross-mode keys when serializing', () => {
    const flowClean = JSON.parse(sanitizeConfigJson(JSON.stringify({
      schemaVersion: '2.0',
      header: { title: '门诊处方' },
      blocks: [],
      elements: [{ id: 'stale' }],
    }), 'FLOW')) as Record<string, unknown>
    expect(flowClean.schemaVersion).toBeUndefined()
    expect(flowClean.elements).toBeUndefined()
    expect(flowClean.blocks).toEqual([])

    const canvasClean = JSON.parse(serializeDocConfig({
      schemaVersion: '2.0',
      paper: { widthMm: 80, heightMm: 50 },
      header: { title: '不应存在' },
      blocks: [{ id: 'stale' }],
      elements: [{ id: 'n1', type: 'text' }],
    }, 'CANVAS')) as Record<string, unknown>
    expect(canvasClean.schemaVersion).toBeUndefined()
    expect(canvasClean.header).toBeUndefined()
    expect(canvasClean.blocks).toBeUndefined()
    expect(canvasClean.elements).toHaveLength(1)
  })

  it('formats AGE, DATETIME, DATE, JOIN_DIAGNOSES, AMOUNT_2, UNIT_CN, GENDER and normalizes GRID border', () => {
    const sample = {
      resident: { fullName: '李思源', birthDate: '1992-07-08', gender: '1' },
      authoredAt: '2026-12-04T03:10:00Z',
      totalAmount: '48.6',
      diagnoses: [{ code: 'J06.900', display: '急性上呼吸道感染' }],
    }

    expect(formatPrintValue('1992-07-08', 'AGE', sample)).toBe('34岁')
    expect(formatPrintValue('2026-12-04T03:10:00Z', 'DATETIME', sample)).toBe('2026-12-04 11:10')
    expect(formatPrintValue('2026-12-04T03:10:00Z', 'DATE', sample)).toBe('2026-12-04')
    expect(formatPrintValue('1', 'GENDER', sample)).toBe('男')
    expect(formatPrintValue('48.6', 'AMOUNT_2', sample)).toBe('48.60')
    expect(formatPrintValue('BOX', 'UNIT_CN', sample)).toBe('盒')
    expect(formatPrintValue(sample.diagnoses, 'JOIN_DIAGNOSES', sample)).toBe('急性上呼吸道感染（J06.900）')

    expect(renderPreviewText('¥{{totalAmount|AMOUNT_2}} · {{authoredAt|DATETIME}}', sample, 'SAMPLE')).toBe('¥48.60 · 2026-12-04 11:10')
    expect(renderPreviewText('个人史<br>婚育史<br/>备注', sample, 'SAMPLE')).toBe('个人史\n婚育史\n备注')
    expect(resolveFormattedFieldValue({ label: '年龄', path: 'resident.birthDate', format: 'AGE' }, sample, sample, 'SAMPLE')).toBe('34岁')
    expect(resolveFormattedFieldValue({ label: '年龄', path: 'resident.birthDate', format: 'AGE' }, sample, sample, 'FIELD')).toBe('{{resident.birthDate|AGE}}')
    expect(normalizeGridBorderStyle('GRID')).toBe('BOX')

    const sheetA5 = {
      id: 'm-a5',
      mediaCode: 'A5_PORTRAIT',
      mediaName: 'A5 竖版纸',
      mediaKind: 'SHEET' as const,
      widthMm: 148,
      heightMm: 210,
      orientation: 'PORTRAIT' as const,
      marginTopMm: 8,
      marginRightMm: 8,
      marginBottomMm: 8,
      marginLeftMm: 8,
      horizontalGapMm: 0,
      verticalGapMm: 0,
      columns: 1,
      rows: 1,
      dpi: 300,
      sensorMode: 'NONE' as const,
      scope: 'PLATFORM' as const,
    }
    const multiLabelSheet = {
      ...sheetA5,
      id: 'm-grid8',
      mediaCode: 'A4_LABEL_70X50_8',
      mediaName: 'A4 70x50 标签八联',
      widthMm: 210,
      heightMm: 297,
      columns: 2,
      rows: 4,
    }
    const examAppDef = {
      id: 'def-ex',
      documentType: 'EXAMINATION_APPLICATION',
      documentName: '检查申请单',
      category: 'CLINICAL',
      layoutMode: 'FLOW' as const,
      dataSchema: 'RHN.PRINT.EX.V1',
      sourceType: 'SYSTEM_PROVIDER',
      scope: 'PLATFORM' as const,
    }
    expect(preferredMediaForDefinition(examAppDef, [multiLabelSheet, sheetA5])?.id).toBe('m-a5')

    const nestedSample = {
      orders: {
        medications: [{ medicationName: '奥氮平片', quantity: 1 }],
        services: [{ itemName: '常规心电图' }],
      },
    }
    expect(resolveRawPathValue(nestedSample, 'orders.medications')).toEqual([{ medicationName: '奥氮平片', quantity: 1 }])
    expect(resolveRawPathValue(nestedSample, 'orders.services')).toEqual([{ itemName: '常规心电图' }])

    expect(printFontOptions().map((o) => o.value)).toEqual(['NOTO_SANS_SC', 'SONG', 'FANGSONG', 'KAITI'])
    expect(fontFamilyCss('SONG')).toContain('Noto Serif SC')
    expect(fontFamilyCss('FANGSONG')).toContain('FangSong')
    expect(ptToPreviewPx(9)).toBe(12)
    expect(Math.round(210 * PRINT_MM_PX)).toBe(794)
    expect(Math.round(148 * PRINT_MM_PX)).toBe(559)

    const legacyHeader = resolveBorderConfig({ title: '门诊病历' }, 'header')
    expect(legacyHeader.bottom).toBe(true)
    expect(hasAnyBorder(legacyHeader)).toBe(true)

    const clearedHeader = resolveBorderConfig({ border: { bottom: false } }, 'header')
    expect(clearedHeader.bottom).toBe(false)
    expect(hasAnyBorder(clearedHeader)).toBe(false)

    const customSection = resolveBorderConfig(
      { border: { top: true, bottom: true, style: 'DASHED', widthPt: 1.5, color: 'INK' } },
      'block',
    )
    expect(customSection).toEqual({
      top: true,
      right: false,
      bottom: true,
      left: false,
      style: 'DASHED',
      widthPt: 1.5,
      color: 'INK',
    })
  })
})
