import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  PrintAiGenerationResult,
  PrintApplyCandidateResult,
  PrintAuthoringCandidate,
  PrintAuthoringContext,
  PrintBusinessOverview,
  PrintDocumentDefinition,
  PrintMediaProfile,
  PrintTemplateDraft,
  PrintValidationReport,
  PublishedPrintTemplate,
  RhnApi,
} from '../../../shared/api'
import { PrintStudioPage } from './PrintStudioPage'

afterEach(() => {
  cleanup()
})

const rxDef: PrintDocumentDefinition = {
  id: 'def-rx-1',
  documentType: 'OUTPATIENT_PRESCRIPTION',
  documentName: '门诊处方单',
  category: 'CLINICAL',
  layoutMode: 'FLOW',
  dataSchema: 'RHN.PRINT.OUTPATIENT_PRESCRIPTION.V1',
  sourceType: 'SYSTEM_PROVIDER',
  scope: 'PLATFORM',
}

const labelDef: PrintDocumentDefinition = {
  id: 'def-lbl-1',
  documentType: 'INFUSION_LABEL',
  documentName: '输液瓶签',
  category: 'PHARMACY',
  layoutMode: 'CANVAS',
  dataSchema: 'RHN.PRINT.INFUSION_LABEL.V1',
  sourceType: 'SYSTEM_PROVIDER',
  scope: 'PLATFORM',
}

const a5Media: PrintMediaProfile = {
  id: 'media-a5',
  mediaCode: 'A5_LANDSCAPE',
  mediaName: 'A5 横向标准纸',
  mediaKind: 'SHEET',
  widthMm: 210,
  heightMm: 148,
  orientation: 'LANDSCAPE',
  marginTopMm: 8,
  marginRightMm: 8,
  marginBottomMm: 8,
  marginLeftMm: 8,
  horizontalGapMm: 0,
  verticalGapMm: 0,
  columns: 1,
  rows: 1,
  dpi: 300,
  sensorMode: 'NONE',
  scope: 'PLATFORM',
}

const labelMedia: PrintMediaProfile = {
  id: 'media-80x50',
  mediaCode: 'LABEL_80X50',
  mediaName: '80×50 热敏瓶签',
  mediaKind: 'LABEL',
  widthMm: 80,
  heightMm: 50,
  orientation: 'LANDSCAPE',
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  horizontalGapMm: 0,
  verticalGapMm: 0,
  columns: 1,
  rows: 1,
  dpi: 203,
  sensorMode: 'GAP',
  scope: 'PLATFORM',
}

const initialFlowConfig = {
  schemaVersion: '2.0',
  header: { title: '{{hospitalName}}门诊处方笺', subtitle: 'NO.{{prescriptionNo}}' },
  blocks: [
    { id: 'blk_patient', type: 'section', title: '临床诊断', path: 'diagnosis', style: 'PLAIN' },
    {
      id: 'blk_rx_table',
      type: 'table',
      title: '处方明细',
      path: 'items',
      repeatHeader: true,
      columns: [{ id: 'col_1', label: '药品名称', path: 'drugName', width: 2, align: 'LEFT' }],
    },
  ],
  footer: { text: '第{{pageNumber}}页 / 共{{pageCount}}页' },
}

const initialCanvasConfig = {
  schemaVersion: '2.0',
  paper: { widthMm: 80, heightMm: 50, marginTopMm: 2, marginRightMm: 2, marginBottomMm: 2, marginLeftMm: 2 },
  elements: [
    { id: 'el_name', type: 'text', xMm: 10, yMm: 6, widthMm: 30, heightMm: 7, template: '患者：{{patientName}}', fontSize: 10, bold: true, align: 'LEFT' },
    { id: 'el_bed', type: 'text', xMm: 26, yMm: 16, widthMm: 24, heightMm: 6, template: '床号：{{bedNo}}', fontSize: 9, bold: false, align: 'LEFT' },
  ],
}

function makeFlowDraft(overrides: Partial<PrintTemplateDraft> = {}): PrintTemplateDraft {
  return {
    id: 'draft-flow-1',
    revision: 1,
    templateId: null,
    publishedVersionId: null,
    templateCode: 'STUDIO_RX_1',
    templateName: '新版门诊处方草稿',
    status: 'DRAFT',
    layoutSchema: 'RHN_PRINT_FLOW_V2',
    configJson: JSON.stringify(initialFlowConfig, null, 2),
    documentDefinition: rxDef,
    mediaProfile: a5Media,
    updatedAt: '2026-12-04T09:00:00Z',
    updatedBy: 'admin',
    ...overrides,
  }
}

function makeCanvasDraft(): PrintTemplateDraft {
  return {
    id: 'draft-canvas-1',
    revision: 1,
    templateId: null,
    publishedVersionId: null,
    templateCode: 'STUDIO_LBL_1',
    templateName: '输液瓶签定制版',
    status: 'DRAFT',
    layoutSchema: 'RHN_PRINT_CANVAS_V2',
    configJson: JSON.stringify(initialCanvasConfig, null, 2),
    documentDefinition: labelDef,
    mediaProfile: labelMedia,
    updatedAt: '2026-12-04T09:05:00Z',
    updatedBy: 'admin',
  }
}

function setupStudioTest(
  initialDrafts: PrintTemplateDraft[] = [makeFlowDraft()],
  sampleDataOverrides: Record<string, unknown> = {},
) {
  let drafts = [...initialDrafts]
  let tenantMedia: PrintMediaProfile[] = []

  const contractContext: PrintAuthoringContext = {
    documentDefinitionId: rxDef.id,
    documentName: rxDef.documentName,
    contract: {
      documentType: 'OUTPATIENT_PRESCRIPTION',
      taskCode: 'OUTPATIENT_PRESCRIPTION',
      payloadSchema: 'RHN.PRINT.OUTPATIENT_PRESCRIPTION.V1',
      schemaVersion: 1,
      sourceEntity: 'PrescriptionOrder',
      layoutMode: 'FLOW',
      contractHash: 'sha256-rx',
      fields: [
        { path: 'hospitalName', label: '医疗机构', group: '抬头', dataType: 'STRING', nullable: false, requiredInTemplate: true, allowedFormats: ['NONE'], description: '医院名', itemFields: [] },
        { path: 'patientName', label: '患者姓名', group: '患者信息', dataType: 'STRING', nullable: false, requiredInTemplate: true, allowedFormats: ['NONE'], description: '姓名', itemFields: [] },
        { path: 'specialtyClinic', label: '专病门诊', group: '处方信息', dataType: 'STRING', nullable: true, requiredInTemplate: false, allowedFormats: ['NONE'], description: '专病', itemFields: [] },
        { path: 'items', label: '药品明细', group: '明细', dataType: 'LIST', nullable: false, requiredInTemplate: true, allowedFormats: [], description: '明细', itemFields: [{ path: 'drugName', label: '药品名称', group: '明细', dataType: 'STRING', nullable: false, requiredInTemplate: false, allowedFormats: [], description: '', itemFields: [] }] },
      ],
      samples: [
        {
          key: 'WESTERN',
          label: '西成药样本',
          description: '默认西药样本',
          data: {
            hospitalName: '仁和医院',
            patientName: '张晓宁',
            prescriptionNo: 'CF001',
            diagnosis: '急性支气管炎',
            specialtyClinic: '呼吸专病',
            items: [{ drugName: '阿莫西林胶囊' }],
            ...sampleDataOverrides,
          },
        },
      ],
      starterLayoutSchema: 'RHN_PRINT_FLOW_V2',
      starterConfig: initialFlowConfig,
    },
    capabilities: {
      version: '2.0',
      supportedLayoutSchemas: ['RHN_PRINT_FLOW_V2', 'RHN_PRINT_CANVAS_V2'],
      flowBlockTypes: ['fieldGrid', 'table', 'section', 'signature', 'divider', 'qrcode', 'pageBreak'],
      canvasElementTypes: ['text', 'barcode', 'qrcode', 'line', 'box'],
      formatters: ['NONE'],
      conditionOperators: ['NOT_EMPTY'],
      fonts: ['NotoSansSC'],
      limits: { maxNestingDepth: 12 },
    },
    mediaProfiles: [],
    currentDraftId: 'draft-flow-1',
    currentDraftRevision: 1,
    currentConfigHash: 'h1',
    currentLayoutSchema: 'RHN_PRINT_FLOW_V2',
    currentConfig: initialFlowConfig,
  }

  const candidate: PrintAuthoringCandidate = {
    id: 'cand-1',
    revision: 1,
    documentDefinitionId: rxDef.id,
    mediaProfileId: a5Media.id,
    taskCode: 'OUTPATIENT_PRESCRIPTION',
    documentType: 'OUTPATIENT_PRESCRIPTION',
    sourceKind: 'BUILTIN_AI_PATCH',
    sourceTool: 'builtin-ai',
    artifactVersion: '2.0',
    artifactId: 'art-1',
    contractHash: 'sha256-rx',
    configHash: 'h2',
    suggestedTemplateName: 'AI 优化处方草稿',
    layoutSchema: 'RHN_PRINT_FLOW_V2',
    artifactJson: JSON.stringify({
      artifactVersion: '1.0',
      artifactId: 'art-1',
      layoutSchema: 'RHN_PRINT_FLOW_V2',
      layout: { ...initialFlowConfig, header: { title: 'AI 居中处方笺', subtitle: 'NO.{{prescriptionNo}}' } },
    }, null, 2),
    validationReport: { valid: true, pageCount: 1, normalizedConfigJson: JSON.stringify(initialFlowConfig), configHash: 'h2', issues: [] },
    candidateStatus: 'VALIDATED',
    createdAt: '2026-12-04T09:10:00Z',
    updatedAt: '2026-12-04T09:10:00Z',
  }

  const published: PublishedPrintTemplate[] = [
    { id: 'pub-rx-1', templateCode: 'OP_RX_STD', templateName: '门诊处方标准模板', documentType: 'OUTPATIENT_PRESCRIPTION', scope: 'PLATFORM', currentVersion: 2, layoutSchema: 'RHN_PRINT_FLOW_V2' },
    { id: 'pub-lbl-1', templateCode: 'INF_LBL_STD', templateName: '输液瓶签标准模板', documentType: 'INFUSION_LABEL', scope: 'PLATFORM', currentVersion: 1, layoutSchema: 'RHN_PRINT_CANVAS_V1' },
  ]

  const updateTemplateDraft = vi.fn(async (draftId: string, body: { expectedRevision: number; templateName: string; configJson: string }) => {
    drafts = drafts.map((d) => (d.id === draftId ? { ...d, revision: d.revision + 1, templateName: body.templateName, configJson: body.configJson } : d))
    return drafts.find((d) => d.id === draftId)!
  })

  const previewPublishedTemplate = vi.fn(async () => new Blob(['%PDF-pub'], { type: 'application/pdf' }))
  const previewSnapshot = vi.fn(async () => ({
    pdfBase64: btoa('%PDF-snapshot'),
    pageCount: 1,
    configHash: 'h1',
    sampleKey: 'WESTERN',
    report: { valid: true, pageCount: 1, normalizedConfigJson: JSON.stringify(initialFlowConfig), configHash: 'h1', issues: [] },
  }))
  const validateSnapshot = vi.fn(async (): Promise<PrintValidationReport> => ({
    valid: false,
    pageCount: 1,
    normalizedConfigJson: JSON.stringify(initialFlowConfig),
    configHash: 'h1',
    issues: [{ severity: 'WARNING', code: 'TABLE_WIDE', elementId: 'blk_rx_table', jsonPath: '$.blocks[1]', message: '处方明细列宽建议微调' }],
  }))
  const preflightCandidate = vi.fn(async () => candidate)
  const applyCandidate = vi.fn(async (): Promise<PrintApplyCandidateResult> => ({
    candidateId: candidate.id,
    draftId: drafts[0].id,
    draftRevision: 2,
    templateCode: drafts[0].templateCode,
    templateName: drafts[0].templateName,
    draftState: 'DRAFT',
    replayed: false,
  }))
  const aiPatch = vi.fn(async (): Promise<PrintAiGenerationResult> => ({
    aiRunId: 'ai-run-1',
    promptVersion: 'v2',
    candidate,
    diffs: [{ kind: 'HEADER', elementId: 'header', summary: '优化处方抬头居中标题' }],
    unresolvedMappings: [],
    selfRepaired: false,
  }))

  const businessOverview: PrintBusinessOverview = {
    tasks: [{ id: 'task-1', revision: 1, taskCode: 'OUTPATIENT_PRESCRIPTION', taskName: '门诊处方打印', category: 'CLINICAL', sourceType: 'SYSTEM', dataProviderCode: 'RX', payloadSchema: 'RHN.PRINT.OUTPATIENT_PRESCRIPTION.V1', schemaVersion: 1, allowedPurposes: ['PATIENT_COPY'], batchSupported: false, status: 'ACTIVE' }],
    implementations: [{ id: 'impl-1', revision: 1, implementationCode: 'IMPL_RX', implementationName: '标准门诊处方', rendererType: 'INTERNAL_TEMPLATE', adapterCode: 'PDF', templateId: 'pub-rx-1', templateCode: 'OP_RX_STD', templateName: '门诊处方标准模板', payloadSchema: 'RHN.PRINT.OUTPATIENT_PRESCRIPTION.V1', outputFormat: 'PDF', scope: 'PLATFORM', status: 'ACTIVE' }],
    bindings: [{ id: 'bind-1', revision: 1, taskDefinitionId: 'task-1', purpose: '*', implementationId: 'impl-1', scopeType: 'TENANT', ownerName: '本院', fallbackPolicy: 'PLATFORM_DEFAULT', validFrom: '2026-01-01T00:00:00Z', status: 'ACTIVE' }],
    tenantId: 't1',
    organizationId: 'o1',
    departmentId: 'd1',
    organizationName: '仁和医院',
  }

  const createTemplateDraft = vi.fn(async (body: { documentDefinitionId: string; mediaProfileId: string; templateCode: string; templateName: string; layoutSchema: string; configJson: string }) => {
    const def = [rxDef, labelDef].find((d) => d.id === body.documentDefinitionId) ?? rxDef
    const media = [a5Media, labelMedia, ...tenantMedia].find((m) => m.id === body.mediaProfileId) ?? a5Media
    const created = makeFlowDraft({
      id: `draft-created-${drafts.length + 1}`,
      templateCode: body.templateCode,
      templateName: body.templateName,
      layoutSchema: body.layoutSchema as PrintTemplateDraft['layoutSchema'],
      configJson: body.configJson,
      documentDefinition: def,
      mediaProfile: media,
    })
    drafts = [created, ...drafts]
    return created
  })

  const api = {
    printing: {
      administrationCatalog: vi.fn(async () => ({ documentDefinitions: [rxDef, labelDef], mediaProfiles: [a5Media, labelMedia, ...tenantMedia] })),
      templateDrafts: vi.fn(async () => drafts),
      templates: vi.fn(async () => published),
      createTemplateDraft,
      clonePublishedTemplate: vi.fn(async () => {
        const cloned = makeFlowDraft({ id: 'draft-cloned-1', templateName: '门诊处方标准模板 (本院定制)' })
        drafts = [cloned, ...drafts]
        return cloned
      }),
      authoringContext: vi.fn(async () => contractContext),
      validateSnapshot,
      previewSnapshot,
      previewPublishedTemplate,
      previewTemplateDraft: vi.fn(async () => new Blob(['%PDF-draft'], { type: 'application/pdf' })),
      updateTemplateDraft,
      deleteTemplateDraft: vi.fn(async (id: string) => {
        drafts = drafts.filter((d) => d.id !== id)
      }),
      transitionTemplateDraft: vi.fn(async (id: string) => ({ ...drafts.find((d) => d.id === id)!, status: 'IN_REVIEW' as const })),
      preflightCandidate,
      applyCandidate,
      previewCandidatePdf: vi.fn(async () => new Blob(['%PDF-cand'], { type: 'application/pdf' })),
      aiStatus: vi.fn(async () => ({ textAvailable: true, visionAvailable: false, model: 'gemini', message: '就绪' })),
      aiGenerate: vi.fn(async () => ({ aiRunId: 'g1', promptVersion: 'v2', candidate, diffs: [], unresolvedMappings: [], selfRepaired: false })),
      aiPatch,
      aiFromImage: vi.fn(async () => ({ aiRunId: 'v1', promptVersion: 'v2', candidate, diffs: [], unresolvedMappings: [], selfRepaired: false })),
      exportDesignKit: vi.fn(async () => new Blob(['zip'], { type: 'application/zip' })),
      exportDraftArtifact: vi.fn(async () => new Blob(['{}'], { type: 'application/json' })),
      tenantMediaProfiles: vi.fn(async () => [a5Media, labelMedia, ...tenantMedia]),
      createMediaProfile: vi.fn(async (val: Record<string, unknown>) => {
        const created: PrintMediaProfile = { ...a5Media, id: 'media-custom', mediaCode: String(val.mediaCode), mediaName: String(val.mediaName), scope: 'TENANT' }
        tenantMedia = [...tenantMedia, created]
        return created
      }),
      printBusinessOverview: vi.fn(async () => businessOverview),
      bindPrintImplementation: vi.fn(async () => businessOverview.bindings[0]),
    },
  } as unknown as RhnApi

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const onOpenConfiguration = vi.fn()
  render(
    <QueryClientProvider client={qc}>
      <PrintStudioPage api={api} onOpenConfiguration={onOpenConfiguration} />
    </QueryClientProvider>,
  )

  return { updateTemplateDraft, previewPublishedTemplate, previewSnapshot, validateSnapshot, preflightCandidate, applyCandidate, aiPatch, api, onOpenConfiguration }
}

describe('PrintStudioPage', () => {
  it('filters hub templates and previews published templates quietly without toast spam', async () => {
    const user = userEvent.setup()
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:quiet-pub-pdf')
    const { previewPublishedTemplate } = setupStudioTest()

    expect(await screen.findByText('新版门诊处方草稿')).toBeInTheDocument()
    expect(screen.getByText('门诊处方标准模板')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: '药品输液' }))
    expect(screen.queryByText('门诊处方标准模板')).not.toBeInTheDocument()
    expect(screen.getByText('输液瓶签标准模板')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: '全部' }))
    await user.click(screen.getByRole('button', { name: '预览 门诊处方标准模板 真 PDF' }))

    await waitFor(() => expect(previewPublishedTemplate).toHaveBeenCalledTimes(1))
    expect(await screen.findByTitle('正式模板 PDF 样张预览')).toHaveAttribute('src', 'blob:quiet-pub-pdf')
    expect(screen.queryByText(/预览成功/)).not.toBeInTheDocument()
    createObjectUrl.mockRestore()
  })

  it('edits FLOW fieldGrid, toggles sample vs field view, inspects split real PDF and runs AI patch', async () => {
    const user = userEvent.setup()
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:studio-pdf')
    const { previewSnapshot, aiPatch, updateTemplateDraft } = setupStudioTest()

    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    expect(await screen.findByText('仁和医院门诊处方笺')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: '字段名' }))
    expect(screen.getByText('{{hospitalName}}门诊处方笺')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: '示例值' }))

    await user.click(screen.getByRole('tab', { name: '布局组件' }))
    await user.click(screen.getByRole('button', { name: '信息栅格' }))

    const toolbar = screen.getByRole('region', { name: '画布格式工具条' })
    await user.click(within(toolbar).getByRole('radio', { name: '方框' }))

    await user.click(screen.getByRole('tab', { name: '数据字段' }))
    await user.click(screen.getByRole('button', { name: '专病门诊' }))

    const spanButtons = screen.getAllByRole('button', { name: '调整 专病门诊 跨列' })
    await user.click(spanButtons[spanButtons.length - 1])

    // 验证校验角标与点击问题定位
    await waitFor(() => expect(screen.getByRole('button', { name: /版式校验/ })).toBeInTheDocument())

    // 验证 AI 改稿一键应用到当前画布（可读作用域、快捷指令填入与作用域切换）
    await user.click(screen.getByRole('button', { name: 'AI 改稿助手' }))
    const scopeCard = screen.getByRole('region', { name: 'AI 修改范围设置' })
    expect(within(scopeCard).getByText('信息栅格')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '调整为 3 列下划线紧凑排布' }))
    expect(screen.getByLabelText('AI 修改指令')).toHaveValue('调整为 3 列下划线紧凑排布')
    await user.click(within(scopeCard).getByRole('radio', { name: '整份模板' }))
    await user.click(screen.getByRole('button', { name: '生成修改方案' }))
    await waitFor(() => expect(aiPatch).toHaveBeenCalledTimes(1))
    expect(aiPatch).toHaveBeenCalledWith(expect.objectContaining({
      selectedElementId: undefined,
      instruction: '调整为 3 列下划线紧凑排布',
    }))
    const patchPayload = (aiPatch.mock.calls[0] as unknown as Array<{ currentConfigJson?: string }>)[0]
    const liveSent = JSON.parse(patchPayload.currentConfigJson!) as Record<string, unknown>
    expect(liveSent.schemaVersion).toBeUndefined()
    expect(liveSent.elements).toBeUndefined()
    await user.click(await screen.findByRole('button', { name: '应用到当前画布' }))
    expect(await screen.findByText('AI 居中处方笺')).toBeInTheDocument()
    expect(within(screen.getByLabelText('打印模板流式纸张')).getByText('处方明细')).toBeInTheDocument()

    // 验证双屏对照真 PDF 与保存
    await user.click(screen.getByRole('radio', { name: '双屏对照' }))
    await waitFor(() => expect(previewSnapshot).toHaveBeenCalledTimes(1))
    expect(await screen.findByTitle('设计器真 PDF 预览')).toHaveAttribute('src', 'blob:studio-pdf')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updateTemplateDraft).toHaveBeenCalledTimes(1))
    const savedConfig = JSON.parse(updateTemplateDraft.mock.calls[0][1].configJson) as Record<string, unknown>
    expect(savedConfig.schemaVersion).toBeUndefined()
    expect(savedConfig.elements).toBeUndefined()
    createObjectUrl.mockRestore()
  })

  it('supports CANVAS inline double-click edit, multi-select align and undo/redo', async () => {
    const user = userEvent.setup()
    setupStudioTest([makeCanvasDraft()])

    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    const nameEl = await screen.findByText('患者：张晓宁')

    await user.dblClick(nameEl)
    const inlineInput = screen.getByLabelText('编辑画布文本内容')
    await user.clear(inlineInput)
    await user.paste('姓名：{{patientName}}')
    await user.keyboard('{Enter}')
    expect(screen.getByText('姓名：张晓宁')).toBeInTheDocument()

    const firstNode = screen.getByText('姓名：张晓宁')
    const secondNode = screen.getByText('床号：[bedNo]')
    await user.click(firstNode)
    await user.keyboard('{Shift>}')
    await user.click(secondNode)
    await user.keyboard('{/Shift}')

    const toolbar = screen.getByRole('region', { name: '画布格式工具条' })
    await user.click(within(toolbar).getByRole('button', { name: '左对齐' }))

    const readX = () => {
      const jsonArea = screen.getByLabelText('高级布局配置 JSON') as HTMLTextAreaElement
      return (JSON.parse(jsonArea.value) as { elements: Array<{ xMm: number }> }).elements.map((e) => e.xMm)
    }
    expect(readX()).toEqual([10, 10])

    await user.click(screen.getByRole('button', { name: '撤销' }))
    expect(readX()).toEqual([10, 26])

    await user.click(within(toolbar).getByRole('button', { name: '排2列' }))
    expect(readX()).toEqual([2, 41])
  })

  it('restores canvas field binding, overflow and visibility controls', async () => {
    const user = userEvent.setup()
    const { updateTemplateDraft } = setupStudioTest([makeCanvasDraft()])
    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    await user.click(await screen.findByText('患者：张晓宁'))
    await user.click(screen.getByRole('combobox', { name: '绑定数据项' }))
    await user.click(await screen.findByRole('option', { name: /专病门诊/ }))
    await user.click(screen.getByRole('combobox', { name: '溢出策略' }))
    await user.click(await screen.findByRole('option', { name: '缩小字号' }))
    await user.click(screen.getByText('显示条件', { selector: 'summary' }))
    await user.click(screen.getByRole('combobox', { name: '条件判断' }))
    await user.click(await screen.findByRole('option', { name: '字段非空时显示' }))
    await user.click(screen.getByRole('combobox', { name: '条件字段' }))
    await user.click(await screen.findByRole('option', { name: /专病门诊/ }))
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updateTemplateDraft).toHaveBeenCalledTimes(1))
    const { elements } = JSON.parse(updateTemplateDraft.mock.calls[0][1].configJson)
    expect(elements[0]).toMatchObject({ path: 'specialtyClinic', overflow: 'SHRINK', visibleWhen: { op: 'NOT_EMPTY', path: 'specialtyClinic' } })
  })

  it('links to print configuration and imports external artifacts in the design center', async () => {
    const user = userEvent.setup()
    const { preflightCandidate, applyCandidate, onOpenConfiguration } = setupStudioTest()

    await user.click(await screen.findByRole('button', { name: '打印配置' }))
    expect(onOpenConfiguration).toHaveBeenCalledOnce()

    await user.click(screen.getByRole('button', { name: '导入模板产物' }))
    const jsonBox = screen.getByLabelText('模板产物 JSON 内容')
    await user.click(jsonBox)
    await user.paste('{"schemaVersion":"2.0","blocks":[]}')
    await user.click(screen.getByRole('button', { name: '预检并解析' }))
    await waitFor(() => expect(preflightCandidate).toHaveBeenCalledTimes(1))
    await user.click(await screen.findByRole('button', { name: '导入为新草稿' }))
    await waitFor(() => expect(applyCandidate).toHaveBeenCalledTimes(1))
  })

  it('supports dragging widgets onto flow paper blank area and clicking entire widget card once', async () => {
    const user = userEvent.setup()
    setupStudioTest()

    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    await user.click(await screen.findByRole('tab', { name: '布局组件' }))

    const sigCard = screen.getByRole('button', { name: '签字栏' }).closest('.pstudio-widget-card')!
    fireEvent.click(sigCard)
    expect(await screen.findByText('医师签名：__________')).toBeInTheDocument()
    expect(screen.getAllByText('医师签名：__________')).toHaveLength(1)

    const divCard = screen.getByRole('button', { name: '分割线' }).closest('.pstudio-widget-card')!
    const paper = screen.getByLabelText('打印模板流式纸张')
    fireEvent.dragStart(divCard, { dataTransfer: { setData: vi.fn(), getData: () => '', effectAllowed: 'copy' } })
    fireEvent.dragOver(paper, { dataTransfer: { dropEffect: 'copy' } })
    fireEvent.drop(paper, { dataTransfer: { getData: () => '' } })

    const parsed = JSON.parse((screen.getByLabelText('高级布局配置 JSON') as HTMLTextAreaElement).value) as {
      blocks: Array<{ type: string }>
    }
    expect(parsed.blocks.map((b) => b.type)).toContain('signature')
    expect(parsed.blocks.map((b) => b.type)).toContain('divider')
  })

  it('configures table visibility (title/header/columns), styles, index column and summary row', async () => {
    const user = userEvent.setup()
    setupStudioTest()

    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    await user.click(screen.getByText('处方明细'))

    const paper = screen.getByLabelText('打印模板流式纸张')
    expect(within(paper).getByText('处方明细')).toBeInTheDocument()
    expect(within(paper).getByText('药品名称')).toBeInTheDocument()

    // 隐藏标题与隐藏表头（关闭表头时"分页重复表头"置灰禁用）
    await user.click(screen.getByRole('switch', { name: '显示标题' }))
    expect(within(paper).queryByText('处方明细')).not.toBeInTheDocument()
    await user.click(screen.getByRole('switch', { name: '显示表头' }))
    expect(within(paper).queryByText('药品名称')).not.toBeInTheDocument()
    expect(screen.getByRole('switch', { name: '分页重复表头' })).toBeDisabled()

    // 开启序号列、斑马纹与合计行，通过顶部分段器切换全框线与紧凑行高，增加一列并隐藏其中一列
    await user.click(screen.getByRole('switch', { name: '自动序号列' }))
    await user.click(screen.getByRole('switch', { name: '隔行斑马纹' }))
    await user.click(screen.getByRole('switch', { name: '底部合计行' }))
    const toolbar = screen.getByRole('region', { name: '画布格式工具条' })
    await user.click(within(toolbar).getByRole('radio', { name: '全框线' }))
    await user.click(within(toolbar).getByRole('radio', { name: '紧凑' }))
    await user.click(within(toolbar).getByRole('button', { name: '新增列' }))
    const colDetail = screen.getByRole('region', { name: '当前列属性详情' })
    await user.click(within(colDetail).getByRole('radio', { name: '右' }))
    await user.click(within(colDetail).getByRole('switch', { name: '列文字加粗突出' }))
    await user.click(screen.getByRole('button', { name: '隐藏 新增列' }))

    const parsed = JSON.parse((screen.getByLabelText('高级布局配置 JSON') as HTMLTextAreaElement).value) as {
      blocks: Array<{
        type: string
        showTitle?: boolean
        showHeader?: boolean
        showRowIndex?: boolean
        striped?: boolean
        borderStyle?: string
        density?: string
        summaryRow?: { label?: string }
        columns?: Array<{ label?: string; hidden?: boolean; align?: string; bold?: boolean }>
      }>
    }
    const tbl = parsed.blocks.find((b) => b.type === 'table')!
    expect(tbl.showTitle).toBe(false)
    expect(tbl.showHeader).toBe(false)
    expect(tbl.showRowIndex).toBe(true)
    expect(tbl.striped).toBe(true)
    expect(tbl.borderStyle).toBe('GRID')
    expect(tbl.density).toBe('COMPACT')
    expect(tbl.summaryRow?.label).toBe('合计')
    expect(tbl.columns?.[0].align).toBe('RIGHT')
    expect(tbl.columns?.[0].bold).toBe(true)
    expect(tbl.columns?.[1].hidden).toBe(true)
  })

  it('deletes an unpublished draft with Popconfirm confirmation from studio hub', async () => {
    const user = userEvent.setup()
    const { api } = setupStudioTest()

    expect(await screen.findByText('新版门诊处方草稿')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '删除草稿 新版门诊处方草稿' }))
    await user.click(await screen.findByRole('button', { name: '确认删除' }))

    await waitFor(() => expect(api.printing.deleteTemplateDraft).toHaveBeenCalledWith('draft-flow-1'))
    await waitFor(() => expect(screen.queryByText('新版门诊处方草稿')).not.toBeInTheDocument())
  })

  it('renders formatted AGE/DATETIME in fieldGrid and edits individual field properties in inspector', async () => {
    const user = userEvent.setup()
    const gridDraft = makeFlowDraft({
      configJson: JSON.stringify({
        header: { title: '{{hospitalName}}门诊处方笺' },
        blocks: [
          {
            id: 'pat_grid',
            type: 'fieldGrid',
            columns: 3,
            borderStyle: 'GRID',
            fields: [
              { id: 'f_age', label: '年龄', path: 'resident.birthDate', format: 'AGE', span: 1 },
              { id: 'f_time', label: '开方时间', path: 'authoredAt', format: 'DATETIME', span: 1 },
            ],
          },
        ],
        footer: { text: '' },
      }),
    })
    const { updateTemplateDraft } = setupStudioTest([gridDraft], {
      resident: { birthDate: '1992-07-08', gender: '1' },
      authoredAt: '2026-12-04T03:10:00Z',
    })

    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    const paper = screen.getByLabelText('打印模板流式纸张')
    expect(within(paper).getByText('34岁')).toBeInTheDocument()
    expect(within(paper).getByText('2026-12-04 11:10')).toBeInTheDocument()

    // 点击单个字段“开方时间”，在右侧属性卡片修改标签、显示格式、跨列数并开启加粗
    await user.click(within(paper).getByText('2026-12-04 11:10'))
    const detail = screen.getByRole('region', { name: '当前字段属性详情' })
    const labelInput = within(detail).getByLabelText('栅格字段标签')
    await user.clear(labelInput)
    await user.type(labelInput, '开方日期')

    await user.click(within(detail).getByLabelText('栅格字段显示格式'))
    await user.click(await screen.findByRole('option', { name: '日期 (YYYY-MM-DD)' }))
    await user.click(within(detail).getByRole('radio', { name: '2列' }))
    await user.click(within(detail).getByRole('switch', { name: '字段值加粗突出' }))

    expect(within(paper).getByText('开方日期：')).toBeInTheDocument()
    expect(within(paper).getByText('2026-12-04')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updateTemplateDraft).toHaveBeenCalledTimes(1))
    const saved = JSON.parse(updateTemplateDraft.mock.calls[0][1].configJson) as {
      blocks: Array<{ fields: Array<{ label: string; format?: string; span?: number; bold?: boolean }> }>
    }
    expect(saved.blocks[0].fields[1]).toMatchObject({
      label: '开方日期',
      format: 'DATE',
      span: 2,
      bold: true,
    })
  })

  it('provides unified create dialog supporting standard starter, AI text and reference image modes', async () => {
    const user = userEvent.setup()
    const { api } = setupStudioTest()

    await screen.findByText('新版门诊处方草稿')
    expect(screen.queryByRole('button', { name: 'AI 智能创建' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '新建模板' }))
    const dialog = await screen.findByRole('dialog', { name: '新建打印模板' })
    expect(within(dialog).getByRole('radio', { name: '标准起手式' })).toBeChecked()
    expect(within(dialog).getByLabelText('模板名称')).toHaveValue('门诊处方单 自定义版')
    expect(within(dialog).getByRole('button', { name: '创建并进入设计' })).toBeEnabled()

    await user.click(within(dialog).getByRole('radio', { name: 'AI 文字生成' }))
    expect(within(dialog).getByRole('button', { name: '经典 A5 处方单' })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: '经典 A5 处方单' }))
    expect((within(dialog).getByLabelText('版式描述与字段需求') as HTMLTextAreaElement).value).toContain('经典 A5 横版处方')

    await user.click(within(dialog).getByRole('radio', { name: '参考图复刻' }))
    expect(within(dialog).getByText('拖拽或粘贴医院原纸质单据照片 / 样张截图')).toBeInTheDocument()
    const generateBtn = within(dialog).getByRole('button', { name: '生成候选模板' })
    expect(generateBtn).toBeDisabled()

    const fileInput = within(dialog).getByLabelText('选择参考单据照片或样张截图') as HTMLInputElement
    const pngFile = new File(['fake-png-bytes'], 'rx-sample.png', { type: 'image/png' })
    Object.defineProperty(pngFile, 'arrayBuffer', {
      value: async () => new Uint8Array([137, 80, 78, 71]).buffer,
    })
    fireEvent.change(fileInput, { target: { files: [pngFile] } })

    await waitFor(() => expect(within(dialog).getByText('rx-sample.png')).toBeInTheDocument())
    expect(generateBtn).toBeEnabled()
    await user.click(generateBtn)

    await waitFor(() => expect(api.printing.aiFromImage).toHaveBeenCalledTimes(1))
    expect(await within(dialog).findByRole('button', { name: '采用并进入设计工作台' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '预览真 PDF' })).toBeInTheDocument()

    await user.click(within(dialog).getByRole('radio', { name: '标准起手式' }))
    await user.click(within(dialog).getByRole('button', { name: '创建并进入设计' }))
    await waitFor(() => expect(api.printing.createTemplateDraft).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('仁和医院门诊处方笺')).toBeInTheDocument()
  })

  it('renders header organizationPath, LABELED sections and signature items in flow preview', async () => {
    const user = userEvent.setup()
    const labeledDraft = makeFlowDraft({
      configJson: JSON.stringify({
        header: { organizationPath: 'hospitalName', title: '门诊病历' },
        blocks: [
          { id: 'sec_cc', type: 'section', title: '主诉', path: 'diagnosis', style: 'LABELED' },
          { id: 'sig_1', type: 'signature', items: [{ id: 's_doc', label: '接诊医师', path: 'signedByName' }] },
        ],
        footer: { text: '' },
      }),
    })
    setupStudioTest([labeledDraft], { signedByName: '陈立明' })

    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    const paper = screen.getByLabelText('打印模板流式纸张')
    expect(within(paper).getByText('仁和医院')).toBeInTheDocument()
    expect(within(paper).getByText('主诉：')).toBeInTheDocument()
    expect(within(paper).getByText('接诊医师：陈立明')).toBeInTheDocument()
  })

  it('configures default page font family and font size and updates live canvas preview', async () => {
    const user = userEvent.setup()
    const { updateTemplateDraft } = setupStudioTest()

    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    const paper = screen.getByLabelText('打印模板流式纸张')

    await user.click(screen.getByLabelText('模板默认字体'))
    await user.click(await screen.findByRole('option', { name: '宋体（传统病历）' }))

    const sizeInput = screen.getByLabelText('模板默认字号') as HTMLInputElement
    fireEvent.change(sizeInput, { target: { value: '11' } })
    fireEvent.blur(sizeInput)

    expect(paper.style.getPropertyValue('--pstudio-paper-font')).toContain('Noto Serif SC')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updateTemplateDraft).toHaveBeenCalledTimes(1))
    const saved = JSON.parse(updateTemplateDraft.mock.calls[0][1].configJson) as {
      paper?: { fontFamily?: string; fontSize?: number }
    }
    expect(saved.paper?.fontFamily).toBe('SONG')
    expect(saved.paper?.fontSize).toBe(11)
  })

  it('saves custom borders and lines on the free canvas', async () => {
    const user = userEvent.setup()
    const { updateTemplateDraft } = setupStudioTest([{
      ...makeCanvasDraft(),
      configJson: JSON.stringify({
        ...initialCanvasConfig,
        elements: [
          { ...initialCanvasConfig.elements[0], border: true },
          { id: 'box', type: 'box', xMm: 10, yMm: 17, widthMm: 20, heightMm: 6 },
          { id: 'line', type: 'line', xMm: 10, yMm: 28, widthMm: 25, heightMm: 2 },
        ],
      }),
    }])
    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    const paper = screen.getByLabelText('打印标签自由画布')
    const [text, box, line] = paper.querySelectorAll('.pstudio-canvas-node')

    expect(text.querySelector('.pstudio-canvas-border')).toHaveClass('has-bt', 'has-br', 'has-bb', 'has-bl')
    await user.click(box as HTMLElement)
    await user.click(screen.getByRole('button', { name: '无框线' }))
    expect(box.querySelector('.pstudio-canvas-border')).toBeNull()

    await user.click(text as HTMLElement)
    await user.click(screen.getByText('线条样式'))
    await user.click(screen.getByRole('button', { name: '点线' }))
    const color = screen.getByRole('textbox', { name: '颜色 HEX' })
    await user.clear(color)
    const customHex = `#${(0x123456).toString(16)}`
    await user.type(color, `${customHex}{Enter}`)
    await user.click(line as HTMLElement)
    const linePanel = screen.getByRole('region', { name: '线条设置' })
    expect(within(linePanel).queryByRole('button', { name: '外侧框线' })).toBeNull()
    const lineStyle = within(linePanel).getByText('线条样式')
    expect(lineStyle.closest('details')).not.toHaveAttribute('open')
    await user.click(lineStyle)
    await user.click(within(linePanel).getByRole('button', { name: '双线' }))
    const width = within(linePanel).getByRole('spinbutton', { name: '线宽 (pt)' })
    await user.clear(width)
    await user.type(width, '1.35{Enter}')
    expect(line.querySelector('.pstudio-canvas-rule')).toHaveClass('is-divider-double')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updateTemplateDraft).toHaveBeenCalledTimes(1))
    const saved = JSON.parse(updateTemplateDraft.mock.calls[0][1].configJson)
    expect(saved.elements[0].border).toMatchObject({ top: true, color: customHex, style: 'DOTTED' })
    expect(saved.elements[1].border).toMatchObject({ top: false, right: false, bottom: false, left: false })
    expect(saved.elements[2].border).toMatchObject({ style: 'DOUBLE', widthPt: 1.35 })
  })

  it('configures Word-style universal borders across header, section, footer and divider blocks', async () => {
    const user = userEvent.setup()
    const borderDraft = makeFlowDraft({
      configJson: JSON.stringify({
        header: { organizationPath: 'hospitalName', title: '门诊病历', showDivider: true },
        blocks: [
          { id: 'div_1', type: 'divider', style: 'SOLID', thicknessMm: 2 },
          { id: 'sec_cc', type: 'section', title: '主诉', path: 'diagnosis', style: 'LABELED' },
        ],
        footer: { text: '青禾镇中心卫生院' },
      }),
    })
    setupStudioTest([borderDraft])

    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    const paper = screen.getByLabelText('打印模板流式纸张')
    expect(paper.querySelector('.pstudio-border-box.has-bb')).not.toBeNull()

    // 1. 选中页眉 -> 点击「无框线」去除底线，再点击「外侧框线」+ 切双线
    await user.click(within(paper).getByText('门诊病历'))
    const borderPanel = await screen.findByRole('region', { name: '边框设置' })
    const borderStyle = within(borderPanel).getByText('线条样式')
    const borderStyleDetails = borderStyle.closest('details')
    expect(borderStyleDetails).not.toHaveAttribute('open')
    await user.click(within(borderPanel).getByRole('button', { name: '无框线' }))
    expect(paper.querySelector('.pstudio-flow-header .pstudio-border-box.has-bb')).toBeNull()

    await user.click(within(borderPanel).getByRole('button', { name: '外侧框线' }))
    const headerBorderBox = paper.querySelector('.pstudio-flow-header .pstudio-border-box')!
    expect(headerBorderBox).toHaveClass('has-bt', 'has-br', 'has-bb', 'has-bl')
    expect(borderStyleDetails).not.toHaveAttribute('open')
    await user.click(borderStyle)
    expect(borderStyleDetails).toHaveAttribute('open')
    await user.click(within(borderPanel).getByRole('button', { name: '双线' }))
    expect(headerBorderBox).toHaveClass('is-bstyle-double')
    await user.click(within(borderPanel).getByRole('button', { name: '深黑' }))
    expect(headerBorderBox).toHaveClass('is-bcolor-ink')
    await user.click(within(borderPanel).getByRole('button', { name: '粗细 2pt' }))
    await user.click(borderStyle)
    expect(borderStyleDetails).not.toHaveAttribute('open')
    expect(within(borderPanel).getByText('双线 · 2 pt')).toBeVisible()

    // 2. 选中正文段落 -> 通过通用「边框设置」开启「下框线」
    await user.click(within(paper).getByText('主诉：'))
    const secBorderPanel = await screen.findByRole('region', { name: '边框设置' })
    await user.click(within(secBorderPanel).getByRole('button', { name: '下框线' }))

    // 3. 选中页脚 -> 通过通用「边框设置」开启「上框线」
    await user.click(within(paper).getByText('青禾镇中心卫生院'))
    const footerBorderPanel = await screen.findByRole('region', { name: '边框设置' })
    await user.click(within(footerBorderPanel).getByRole('button', { name: '上框线' }))
    expect(paper.querySelector('.pstudio-flow-footer .pstudio-border-box')).toHaveClass('has-bt')

    // 4. 选中独立分割线并修改为虚线
    const divEl = paper.querySelector('.pstudio-flow-divider')!
    await user.click(divEl)
    const linePanel = screen.getByRole('region', { name: '线条设置' })
    await user.click(within(linePanel).getByText('线条样式'))
    await user.click(within(linePanel).getByRole('button', { name: '虚线' }))
    expect(paper.querySelector('.pstudio-flow-divider')).toHaveClass('is-divider-dashed')

    const parsed = JSON.parse((screen.getByLabelText('高级布局配置 JSON') as HTMLTextAreaElement).value) as {
      header?: { border?: { top?: boolean; bottom?: boolean; style?: string; color?: string; widthPt?: number }; showDivider?: boolean }
      footer?: { border?: { top?: boolean } }
      blocks: Array<{ type: string; style?: string; border?: { bottom?: boolean } }>
    }
    expect(parsed.header?.border?.top).toBe(true)
    expect(parsed.header?.border?.bottom).toBe(true)
    expect(parsed.header?.border?.style).toBe('DOUBLE')
    expect(parsed.header?.border?.color).toBe('INK')
    expect(parsed.header?.border?.widthPt).toBe(2)
    expect(parsed.header?.showDivider).toBeUndefined()
    expect(parsed.blocks.find((b) => b.type === 'section')?.border?.bottom).toBe(true)
    expect(parsed.footer?.border?.top).toBe(true)
    expect(parsed.blocks.find((b) => b.type === 'divider')?.border).toMatchObject({ style: 'DASHED', widthPt: 5.669 })
  })
})
