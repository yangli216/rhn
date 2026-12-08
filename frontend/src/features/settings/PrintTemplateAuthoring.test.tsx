import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type {
  PrintAdministrationCatalog,
  PrintAiGenerationResult,
  PrintApplyCandidateResult,
  PrintAuthoringCandidate,
  PrintAuthoringContext,
  PrintDocumentDefinition,
  PrintMediaProfile,
  PrintTemplateDraft,
  PrintValidationReport,
  RhnApi,
} from '../../shared/rhnApi'
import { PrintConfigurationPage } from './PrintConfigurationPage'
import { PrintTemplateManagement } from './PrintTemplateManagement'

const rxDefinition: PrintDocumentDefinition = {
  id: 'def-rx',
  documentType: 'OUTPATIENT_PRESCRIPTION',
  documentName: '门诊处方笺',
  category: 'PRESCRIPTION',
  layoutMode: 'FLOW',
  dataSchema: 'RHN.PRINT.OUTPATIENT_PRESCRIPTION.V1',
  sourceType: 'PrescriptionOrder',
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
  revision: 1,
  active: true,
}

const catalog: PrintAdministrationCatalog = {
  documentDefinitions: [rxDefinition],
  mediaProfiles: [a5Media],
}

const initialV2Config = {
  schemaVersion: '2.0',
  header: { title: '门诊处方笺', subtitle: 'NO.{{prescriptionNo}}' },
  blocks: [
    { id: 'blk_patient', type: 'section', title: '患者姓名', path: 'patientName', style: 'BOX' },
    {
      id: 'blk_rx_table',
      type: 'table',
      title: '处方明细',
      path: 'items',
      repeatHeader: true,
      columns: [{ id: 'col_1', label: '药品名称', path: 'drugName', width: 2 }],
    },
  ],
  footer: { text: '第{{pageNumber}}页 / 共{{pageCount}}页' },
}

function makeDraft(revision = 1, config = initialV2Config): PrintTemplateDraft {
  return {
    id: 'draft-rx-1',
    revision,
    templateId: null,
    publishedVersionId: null,
    templateCode: 'OP_RX_V2',
    templateName: '门诊处方 V2 草稿',
    status: 'DRAFT',
    layoutSchema: 'RHN_PRINT_FLOW_V2',
    configJson: JSON.stringify(config),
    documentDefinition: rxDefinition,
    mediaProfile: a5Media,
    updatedAt: '2026-12-04T08:00:00Z',
    updatedBy: 'admin',
  }
}

const serverContractContext: PrintAuthoringContext = {
  documentDefinitionId: rxDefinition.id,
  documentName: rxDefinition.documentName,
  contract: {
    documentType: 'OUTPATIENT_PRESCRIPTION',
    taskCode: 'OUTPATIENT_PRESCRIPTION',
    payloadSchema: 'RHN.PRINT.OUTPATIENT_PRESCRIPTION.V1',
    schemaVersion: 1,
    sourceEntity: 'PrescriptionOrder',
    layoutMode: 'FLOW',
    contractHash: 'sha256-rx-contract',
    fields: [
      {
        path: 'patientName',
        label: '患者姓名',
        group: '患者信息',
        dataType: 'STRING',
        nullable: false,
        requiredInTemplate: true,
        allowedFormats: ['NONE'],
        description: '患者姓名',
        itemFields: [],
      },
      {
        path: 'customClinicLabel',
        label: '服务端权威字段_专病门诊',
        group: '处方信息',
        dataType: 'STRING',
        nullable: true,
        requiredInTemplate: false,
        allowedFormats: ['NONE'],
        description: '契约下发字段',
        itemFields: [],
      },
      {
        path: 'items',
        label: '药品明细列表',
        group: '处方明细',
        dataType: 'LIST',
        nullable: false,
        requiredInTemplate: true,
        allowedFormats: ['NONE'],
        description: '处方明细列表',
        itemFields: [
          {
            path: 'drugName',
            label: '药品名称',
            group: '明细',
            dataType: 'STRING',
            nullable: false,
            requiredInTemplate: true,
            allowedFormats: [],
            description: '通用名',
            itemFields: [],
          },
          {
            path: 'qty',
            label: '发药数量',
            group: '明细',
            dataType: 'STRING',
            nullable: true,
            requiredInTemplate: false,
            allowedFormats: [],
            description: '数量',
            itemFields: [],
          },
        ],
      },
    ],
    samples: [
      {
        key: 'WESTERN',
        label: '西成药示例',
        description: '西成药处方样本',
        data: {
          patientName: '张晓宁',
          customClinicLabel: '呼吸专病门诊',
          prescriptionNo: 'CF20261204001',
          items: [{ drugName: '阿莫西林胶囊', qty: '2盒' }],
        },
      },
    ],
    starterLayoutSchema: 'RHN_PRINT_FLOW_V2',
    starterConfig: initialV2Config,
  },
  capabilities: {
    version: '2.0',
    supportedLayoutSchemas: ['RHN_PRINT_FLOW_V2', 'RHN_PRINT_CANVAS_V2'],
    flowBlockTypes: ['section', 'fieldGrid', 'table', 'qrcode', 'signature', 'divider', 'text'],
    canvasElementTypes: ['text', 'barcode', 'qrcode', 'line', 'box', 'repeatGrid'],
    formatters: ['DATE', 'AMOUNT_2', 'GENDER'],
    conditionOperators: ['NOT_EMPTY', 'EQ'],
    fonts: ['NotoSansSC-Regular', 'NotoSansSC-Bold'],
    limits: { maxNestingDepth: 12 },
  },
  mediaProfiles: [
    {
      id: a5Media.id,
      mediaCode: a5Media.mediaCode,
      mediaName: a5Media.mediaName,
      mediaKind: a5Media.mediaKind,
      widthMm: a5Media.widthMm,
      heightMm: a5Media.heightMm,
      orientation: a5Media.orientation,
      marginTopMm: a5Media.marginTopMm,
      marginRightMm: a5Media.marginRightMm,
      marginBottomMm: a5Media.marginBottomMm,
      marginLeftMm: a5Media.marginLeftMm,
      dpi: a5Media.dpi,
    },
  ],
  currentDraftId: 'draft-rx-1',
  currentDraftRevision: 1,
  currentConfigHash: 'hash-v1',
  currentLayoutSchema: 'RHN_PRINT_FLOW_V2',
  currentConfig: initialV2Config,
}

function makeCandidate(overrides: Partial<PrintAuthoringCandidate> = {}): PrintAuthoringCandidate {
  const report: PrintValidationReport = {
    valid: true,
    pageCount: 1,
    normalizedConfigJson: JSON.stringify(initialV2Config),
    configHash: 'cand-hash-1',
    issues: [],
  }
  return {
    id: 'cand-1',
    revision: 0,
    documentDefinitionId: rxDefinition.id,
    mediaProfileId: a5Media.id,
    baselineDraftId: 'draft-rx-1',
    appliedDraftId: null,
    taskCode: 'OUTPATIENT_PRESCRIPTION',
    documentType: 'OUTPATIENT_PRESCRIPTION',
    sourceKind: 'EXTERNAL_AGENT',
    sourceTool: 'claude-code',
    artifactVersion: '1.0',
    artifactId: 'art-1',
    contractHash: 'sha256-rx-contract',
    configHash: 'cand-hash-1',
    baselineRevision: 1,
    baselineHash: 'hash-v1',
    suggestedTemplateName: '外部智能体导入处方模板',
    suggestedTemplateCode: 'OP_RX_AGENT',
    layoutSchema: 'RHN_PRINT_FLOW_V2',
    artifactJson: '{}',
    validationReport: report,
    candidateStatus: 'VALIDATED',
    createdAt: '2026-12-04T08:05:00Z',
    updatedAt: '2026-12-04T08:05:00Z',
    ...overrides,
  }
}

function setupAuthoringManagement(configuration = false) {
  let currentDraft = makeDraft()
  let tenantMedia: PrintMediaProfile[] = []

  const updateTemplateDraft = vi.fn(async (_id: string, value: { expectedRevision: number; templateName: string; configJson: string }) => {
    currentDraft = { ...currentDraft, revision: currentDraft.revision + 1, templateName: value.templateName, configJson: value.configJson }
    return currentDraft
  })

  const validateSnapshot = vi.fn(async (): Promise<PrintValidationReport> => ({
    valid: false,
    pageCount: 1,
    normalizedConfigJson: currentDraft.configJson,
    configHash: 'hash-v1',
    issues: [
      {
        severity: 'ERROR',
        code: 'TEXT_OVERFLOW',
        elementId: 'blk_rx_table',
        jsonPath: '$.blocks[1]',
        message: '处方明细表格内容接近页边距',
      },
    ],
  }))

  const previewSnapshot = vi.fn(async () => ({
    pdfBase64: btoa('%PDF-split-preview'),
    pageCount: 1,
    configHash: 'hash-v1',
    sampleKey: 'WESTERN',
    report: { valid: true, pageCount: 1, normalizedConfigJson: currentDraft.configJson, configHash: 'hash-v1', issues: [] },
  }))

  const preflightCandidate = vi.fn(async () => makeCandidate())

  const applyCandidate = vi.fn(async (): Promise<PrintApplyCandidateResult> => {
    currentDraft = makeDraft(currentDraft.revision + 1)
    return {
      candidateId: 'cand-1',
      draftId: currentDraft.id,
      draftRevision: currentDraft.revision,
      templateCode: currentDraft.templateCode,
      templateName: '智能体应用后的处方模板',
      draftState: 'DRAFT',
      replayed: false,
    }
  })

  const aiGenerate = vi.fn(async (): Promise<PrintAiGenerationResult> => ({
    aiRunId: 'run-gen-1',
    promptVersion: 'v2',
    candidate: makeCandidate({ id: 'cand-ai-gen', sourceKind: 'BUILTIN_AI_TEXT', sourceTool: 'builtin-ai' }),
    diffs: [{ kind: 'ADD', elementId: 'blk_rx_table', summary: '新增处方明细表格' }],
    unresolvedMappings: [],
    selfRepaired: true,
  }))

  const aiPatch = vi.fn(async (): Promise<PrintAiGenerationResult> => ({
    aiRunId: 'run-patch-1',
    promptVersion: 'v2',
    candidate: makeCandidate({ id: 'cand-ai-patch', sourceKind: 'BUILTIN_AI_PATCH', sourceTool: 'builtin-ai' }),
    diffs: [{ kind: 'UPDATE', elementId: 'blk_rx_table', summary: '调整列宽与重复表头' }],
    unresolvedMappings: [],
    selfRepaired: false,
  }))

  const createMediaProfile = vi.fn(async (body: Record<string, unknown>): Promise<PrintMediaProfile> => {
    const created: PrintMediaProfile = {
      ...a5Media,
      id: 'media-tenant-1',
      scope: 'TENANT',
      mediaCode: String(body.mediaCode),
      mediaName: String(body.mediaName),
      revision: 1,
      active: true,
    }
    tenantMedia = [created]
    return created
  })

  const api = {
    printing: {
      administrationCatalog: vi.fn().mockResolvedValue(catalog),
      templateDrafts: vi.fn(async () => [currentDraft]),
      templates: vi.fn().mockResolvedValue([]),
      createTemplateDraft: vi.fn(),
      updateTemplateDraft,
      transitionTemplateDraft: vi.fn(),
      clonePublishedTemplate: vi.fn(),
      previewTemplateDraft: vi.fn(),
      previewPublishedTemplate: vi.fn(),
      clinicalPrintDeviceManagement: vi.fn().mockResolvedValue({ devices: [], bindings: [] }),
      createClinicalPrintDevice: vi.fn(),
      updateClinicalPrintDevice: vi.fn(),
      bindClinicalPrintDevice: vi.fn(),
      authoringContext: vi.fn().mockResolvedValue(serverContractContext),
      validateSnapshot,
      previewSnapshot,
      preflightCandidate,
      previewCandidatePdf: vi.fn().mockResolvedValue(new Blob(['%PDF-cand'], { type: 'application/pdf' })),
      applyCandidate,
      aiStatus: vi.fn().mockResolvedValue({ textAvailable: true, visionAvailable: true, model: 'test-model', message: '内置 AI 模型已就绪' }),
      aiGenerate,
      aiPatch,
      aiFromImage: vi.fn(),
      printBusinessOverview: vi.fn().mockResolvedValue({ tasks: [], bindings: [], implementations: [] }),
      tenantMediaProfiles: vi.fn(async () => tenantMedia),
      createMediaProfile,
      updateMediaProfile: vi.fn(),
      exportDesignKit: vi.fn(),
      exportDraftArtifact: vi.fn(),
    },
  } as unknown as RhnApi

  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      {configuration ? <PrintConfigurationPage api={api} /> : <PrintTemplateManagement api={api} />}
    </QueryClientProvider>,
  )

  return {
    updateTemplateDraft,
    validateSnapshot,
    previewSnapshot,
    preflightCandidate,
    applyCandidate,
    aiGenerate,
    aiPatch,
    createMediaProfile,
  }
}

describe('PrintTemplateAuthoring', () => {
  it('opens studio from library, shows authoritative field readiness, edits V2 table columns, and supports undo/redo', async () => {
    const user = userEvent.setup()
    const { updateTemplateDraft } = setupAuthoringManagement()

    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    expect(await screen.findByRole('button', { name: '服务端权威字段_专病门诊' })).toBeInTheDocument()

    // Select the prescription table block in FlowDesigner
    await user.click(screen.getByRole('button', { name: /处方明细/ }))
    expect(await screen.findByText('表格列配置')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '加列' }))
    expect(screen.getByLabelText('列名 2')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '撤销' }))
    expect(screen.queryByLabelText('列名 2')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '重做' }))
    expect(screen.getByLabelText('列名 2')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updateTemplateDraft).toHaveBeenCalledTimes(1))
    const savedBlocks = JSON.parse(updateTemplateDraft.mock.calls[0][1].configJson).blocks as Array<{ columns?: unknown[] }>
    expect(savedBlocks[1].columns).toHaveLength(2)
  })

  it('runs live snapshot validation and locates the offending block when clicking an issue', async () => {
    const user = userEvent.setup()
    const { validateSnapshot } = setupAuthoringManagement()

    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    await user.click(await screen.findByRole('button', { name: /实时校验/ }))

    await waitFor(() => expect(validateSnapshot).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('校验未通过')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /\[TEXT_OVERFLOW\]/ }))
    expect(await screen.findByText(/内容块 · 明细表格 \(blk_rx_table\)/)).toBeInTheDocument()
  })

  it('preflights and applies an external .rhn-print.json artifact from the library', async () => {
    const user = userEvent.setup()
    const { preflightCandidate, applyCandidate } = setupAuthoringManagement()

    await screen.findByText('门诊处方 V2 草稿')
    await user.click(screen.getByRole('button', { name: '导入产物' }))

    const input = await screen.findByLabelText('产物 JSON 内容')
    fireEvent.change(input, {
      target: {
        value: JSON.stringify({
          artifactVersion: '1.0',
          taskCode: 'OUTPATIENT_PRESCRIPTION',
          layoutSchema: 'RHN_PRINT_FLOW_V2',
          config: initialV2Config,
        }),
      },
    })

    await user.click(screen.getByRole('button', { name: '执行预检' }))
    await waitFor(() => expect(preflightCandidate).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/预检通过/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '应用到草稿' }))
    await waitFor(() => expect(applyCandidate).toHaveBeenCalledTimes(1))
    expect(await screen.findByLabelText('打印模板设计工作台')).toBeInTheDocument()
  })

  it('generates and patches templates via built-in AI assistant drawer and applies to current draft', async () => {
    const user = userEvent.setup()
    const { aiGenerate, aiPatch, applyCandidate } = setupAuthoringManagement()

    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    await user.click(await screen.findByRole('button', { name: /处方明细/ }))
    await user.click(screen.getByRole('button', { name: 'AI 制表' }))

    expect(await screen.findByText('内置 AI 模型已就绪')).toBeInTheDocument()
    expect(screen.getByText('blk_rx_table')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('排版或修改要求'), {
      target: { value: '优化药品明细列宽并增加底部签字栏' },
    })

    await user.click(screen.getByRole('button', { name: '生成整版候选' }))
    await waitFor(() => expect(aiGenerate).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('已自动自修复')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '局部调整当前草稿' }))
    await waitFor(() => expect(aiPatch).toHaveBeenCalledWith(expect.objectContaining({
      draftId: 'draft-rx-1',
      selectedElementId: 'blk_rx_table',
    })))

    await user.click(screen.getByRole('button', { name: '应用到当前草稿' }))
    await waitFor(() => expect(applyCandidate).toHaveBeenCalledWith('cand-ai-patch', expect.objectContaining({
      mode: 'UPDATE_CURRENT',
      targetDraftId: 'draft-rx-1',
    })))
  })

  it('clones platform media profile and creates a custom tenant media profile', async () => {
    const user = userEvent.setup()
    const { createMediaProfile } = setupAuthoringManagement(true)

    await user.click(await screen.findByRole('tab', { name: '介质管理' }))
    expect(await screen.findByRole('heading', { name: 'A5 横向标准纸' })).toBeVisible()

    await user.click(screen.getByRole('button', { name: '复制为本院介质' }))
    const nameInput = screen.getByDisplayValue('A5 横向标准纸 (本院)')
    fireEvent.change(nameInput, { target: { value: '本院专用 A5 处方纸' } })

    await user.click(screen.getByRole('button', { name: '保存介质' }))
    await waitFor(() => expect(createMediaProfile).toHaveBeenCalledWith(expect.objectContaining({
      mediaCode: 'A5_LANDSCAPE_CUSTOM',
      mediaName: '本院专用 A5 处方纸',
    })))
    expect(await screen.findByText('自定义打印介质已创建')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '新增' }))
    await user.click(screen.getByRole('button', { name: '60×40 标签' }))
    expect(screen.getByRole('spinbutton', { name: /^宽度/ })).toHaveValue(60)
    expect(screen.getByRole('spinbutton', { name: /^高度/ })).toHaveValue(40)
  })

  it('supports canvas double-click inline edit, multi-select alignment, 2-column grid, and quiet published preview', async () => {
    const user = userEvent.setup()
    const cardDef: PrintDocumentDefinition = {
      id: 'def-card',
      documentType: 'ORAL_MEDICATION_CARD',
      documentName: '口服药卡',
      category: 'CARD',
      layoutMode: 'CANVAS',
      dataSchema: 'RHN.PRINT.ORAL_MEDICATION_CARD.V1',
      sourceType: 'MedicationExecutionTask',
      scope: 'PLATFORM',
    }
    const labelMedia: PrintMediaProfile = {
      ...a5Media,
      id: 'media-label',
      mediaCode: 'LABEL_80X55',
      mediaName: '80x55 标签',
      mediaKind: 'LABEL',
      widthMm: 80,
      heightMm: 55,
      marginTopMm: 2,
      marginRightMm: 2,
      marginBottomMm: 2,
      marginLeftMm: 2,
    }
    const cardDraft: PrintTemplateDraft = {
      id: 'draft-card-1',
      revision: 1,
      templateId: null,
      publishedVersionId: null,
      templateCode: 'CARD_ALIGN_TEST',
      templateName: '对齐测试药卡',
      status: 'DRAFT',
      layoutSchema: 'RHN_PRINT_CANVAS_V2',
      configJson: JSON.stringify({
        paper: { widthMm: 80, heightMm: 55 },
        elements: [
          { id: 'el_1', type: 'text', xMm: 10, yMm: 6, widthMm: 30, heightMm: 6, text: '标题一' },
          { id: 'el_2', type: 'text', xMm: 22, yMm: 20, widthMm: 40, heightMm: 6, text: '标题二' },
        ],
      }),
      documentDefinition: cardDef,
      mediaProfile: labelMedia,
      updatedAt: '2026-12-04T09:00:00Z',
      updatedBy: 'admin',
    }

    const previewPublishedTemplate = vi.fn(async () => new Blob(['%PDF-pub'], { type: 'application/pdf' }))
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:quiet-preview')
    const updateTemplateDraft = vi.fn(async (_id: string, value: { expectedRevision: number; templateName: string; configJson: string }) => ({
      ...cardDraft,
      revision: 2,
      configJson: value.configJson,
    }))

    const api = {
      printing: {
        administrationCatalog: vi.fn().mockResolvedValue({ documentDefinitions: [cardDef], mediaProfiles: [labelMedia] }),
        templateDrafts: vi.fn().mockResolvedValue([cardDraft]),
        templates: vi.fn().mockResolvedValue([{
          id: 'pub-1',
          templateCode: 'ORAL_CARD_STD',
          templateName: '口服药卡标准版',
          documentType: 'ORAL_MEDICATION_CARD',
          scope: 'PLATFORM',
          currentVersion: 1,
          layoutSchema: 'RHN_PRINT_CANVAS_V2',
        }]),
        createTemplateDraft: vi.fn(),
        updateTemplateDraft,
        transitionTemplateDraft: vi.fn(),
        clonePublishedTemplate: vi.fn(),
        previewTemplateDraft: vi.fn(),
        previewPublishedTemplate,
        clinicalPrintDeviceManagement: vi.fn().mockResolvedValue({ devices: [], bindings: [] }),
        createClinicalPrintDevice: vi.fn(),
        updateClinicalPrintDevice: vi.fn(),
        bindClinicalPrintDevice: vi.fn(),
      },
    } as unknown as RhnApi

    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(<QueryClientProvider client={client}><PrintTemplateManagement api={api} /></QueryClientProvider>)

    // Quiet published preview in Template Center
    await user.click(await screen.findByRole('button', { name: '预览已发布模板 口服药卡标准版' }))
    await waitFor(() => expect(previewPublishedTemplate).toHaveBeenCalledTimes(1))
    expect(await screen.findByTitle('已发布打印模板 PDF 预览')).toBeInTheDocument()
    expect(screen.queryByText('正在预览已发布的正式版本')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '关闭' }))

    // Enter Studio for CANVAS test
    await user.click(screen.getByRole('button', { name: '继续设计' }))
    const el1 = await screen.findByRole('button', { name: '标题一' })
    const el2 = screen.getByRole('button', { name: '标题二' })

    // Double-click inline text edit
    fireEvent.doubleClick(el1)
    const inlineInput = screen.getByLabelText('编辑画布文字')
    fireEvent.change(inlineInput, { target: { value: '改后标题一' } })
    fireEvent.keyDown(inlineInput, { key: 'Enter' })
    const savedLayout = () => JSON.parse((screen.getByLabelText('高级布局配置 JSON') as HTMLTextAreaElement).value) as {
      elements: Array<{ xMm: number; yMm: number; text?: string }>
    }
    expect(savedLayout().elements[0].text).toBe('改后标题一')

    // Multi-select & align / arrange grid
    fireEvent.pointerDown(screen.getByRole('button', { name: '改后标题一' }))
    fireEvent.pointerUp(screen.getByRole('button', { name: '改后标题一' }))
    fireEvent.pointerDown(el2, { shiftKey: true })
    fireEvent.pointerUp(el2)

    expect(await screen.findByText('批量排布 · 已选 2 项')).toBeInTheDocument()
    const arrangeToolbar = screen.getByRole('toolbar', { name: '画布对齐与排列' })
    await user.click(within(arrangeToolbar).getByRole('button', { name: '左对齐' }))
    expect(savedLayout().elements.map((e) => e.xMm)).toEqual([10, 10])

    await user.click(screen.getByRole('button', { name: '撤销' }))
    expect(savedLayout().elements.map((e) => e.xMm)).toEqual([10, 22])

    await user.click(within(arrangeToolbar).getByRole('button', { name: '排2列' }))
    expect(savedLayout().elements.map((e) => e.xMm)).toEqual([2, 41])
    createObjectUrl.mockRestore()
  })

  it('edits fieldGrid visually in FLOW studio and opens split real-PDF view', async () => {
    const user = userEvent.setup()
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:split-pdf')
    const { previewSnapshot, updateTemplateDraft } = setupAuthoringManagement()

    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    await user.click(await screen.findByRole('tab', { name: '布局组件' }))
    await user.click(screen.getByRole('button', { name: '信息栅格' }))

    expect(await screen.findByText('点击上方数据项可插入本栅格')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: '数据字段' }))
    await user.click(screen.getByRole('button', { name: '服务端权威字段_专病门诊' }))

    const contextBar = screen.getByRole('region', { name: '打印模板设计工作台' })
    await user.click(within(contextBar).getAllByRole('button', { name: '下划线' })[0])
    const spanBtns = screen.getAllByRole('button', { name: '调整 服务端权威字段_专病门诊 跨列' })
    await user.click(spanBtns[spanBtns.length - 1])

    const gridLayout = () => JSON.parse((screen.getByLabelText('高级布局配置 JSON') as HTMLTextAreaElement).value) as {
      blocks: Array<{ type: string; columns?: number; borderStyle?: string; fields?: Array<{ path: string; span?: number }> }>
    }
    const addedGrid = gridLayout().blocks.at(-1)!
    expect(addedGrid.type).toBe('fieldGrid')
    expect(addedGrid.columns).toBe(3)
    expect(addedGrid.borderStyle).toBe('UNDERLINE')
    expect(addedGrid.fields?.at(-1)).toMatchObject({ path: 'customClinicLabel', span: 2 })

    // Switch to split view to inspect live real PDF beside canvas
    await user.click(screen.getByRole('button', { name: '双屏对照' }))
    await waitFor(() => expect(previewSnapshot).toHaveBeenCalledTimes(1))
    expect(await screen.findByTitle('打印模板 PDF 预览')).toHaveAttribute('src', 'blob:split-pdf')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updateTemplateDraft).toHaveBeenCalledTimes(1))
    createObjectUrl.mockRestore()
  })
})
