import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type {
  PrintAdministrationCatalog, PrintTemplateDraft, PublishedPrintTemplate, RhnApi, SavePrintDraft,
} from '../../shared/rhnApi'
import { PrintStudioPage } from './print-studio/PrintStudioPage'
import { PrintConfigurationPage } from './PrintConfigurationPage'
import { PrintTemplateManagement } from './PrintTemplateManagement'

const definition = {
  id: 'definition-card', documentType: 'ORAL_MEDICATION_CARD', documentName: '口服药卡', category: 'CARD',
  layoutMode: 'CANVAS', dataSchema: 'RHN.PRINT.ORAL_MEDICATION_CARD.V1',
  sourceType: 'MedicationExecutionTask', scope: 'PLATFORM',
} as const

const media = {
  id: 'media-80', mediaCode: 'THERMAL_80_CONTINUOUS', mediaName: '80mm 热敏连续纸', mediaKind: 'CONTINUOUS',
  widthMm: 80, heightMm: null, orientation: 'PORTRAIT', marginTopMm: 2, marginRightMm: 2,
  marginBottomMm: 2, marginLeftMm: 2, horizontalGapMm: 0, verticalGapMm: 0,
  columns: 1, rows: 1, dpi: 203, sensorMode: 'NONE', scope: 'PLATFORM',
} as const

const catalog: PrintAdministrationCatalog = { documentDefinitions: [definition], mediaProfiles: [media] }

function draft(status: PrintTemplateDraft['status'] = 'DRAFT', revision = 1): PrintTemplateDraft {
  return {
    id: 'draft-1', revision, templateId: null, publishedVersionId: null,
    templateCode: 'ORAL_CARD_CUSTOM', templateName: '病区口服药卡', status,
    layoutSchema: 'RHN_PRINT_CANVAS_V1',
    configJson: JSON.stringify({ paper: { widthMm: 80, heightMm: 55 }, elements: [
      { type: 'text', xMm: 2, yMm: 2, widthMm: 76, heightMm: 7, text: '口服药卡', fontSize: 13 },
    ] }),
    documentDefinition: definition, mediaProfile: media, updatedAt: '2026-09-12T08:00:00Z', updatedBy: 'admin',
  }
}

const publishedTemplate: PublishedPrintTemplate = {
  id: 'template-1', templateCode: 'ORAL_MEDICATION_CARD_80', templateName: '口服药卡 80mm',
  documentType: 'ORAL_MEDICATION_CARD', scope: 'PLATFORM', currentVersion: 3,
  layoutSchema: 'RHN_PRINT_CANVAS_V1',
}

function renderManagement(initial = draft(), published: PublishedPrintTemplate[] = [], availableCatalog = catalog, page: 'LEGACY' | 'STUDIO' | 'CONFIG' = 'LEGACY') {
  let current = initial
  const updateTemplateDraft = vi.fn(async (_id: string, value: Omit<SavePrintDraft, 'templateCode'> & { expectedRevision: number }) => {
    current = { ...current, revision: current.revision + 1, templateName: value.templateName, configJson: value.configJson }
    return current
  })
  const transitionTemplateDraft = vi.fn(async (_id: string, action: 'submit' | 'reject' | 'publish') => {
    current = { ...current, revision: current.revision + 1,
      status: action === 'submit' ? 'IN_REVIEW' : action === 'reject' ? 'REJECTED' : 'PUBLISHED' }
    return current
  })
  const device = { id: 'device-1', revision: 2, deviceCode: 'NURSE-01', deviceName: '治疗室标签机',
    channel: 'LOCAL_BRIDGE', outputLanguage: 'PDF', queueName: 'Zebra-01', defaultDevice: false,
    lastSeenAt: new Date().toISOString(), status: 'ACTIVE', capabilitiesJson: '{}' } as const
  const updateClinicalPrintDevice = vi.fn(async (_id: string, value: Record<string, unknown>) => ({
    ...device, ...value, revision: 3,
  }))
  const previewPublishedTemplate = vi.fn(async () => new Blob(['%PDF-preview'], { type: 'application/pdf' }))
  const api = { printing: {
    administrationCatalog: vi.fn().mockResolvedValue(availableCatalog),
    templateDrafts: vi.fn(async () => [current]), templates: vi.fn().mockResolvedValue(published),
    createTemplateDraft: vi.fn(), updateTemplateDraft, transitionTemplateDraft,
    clonePublishedTemplate: vi.fn(), previewTemplateDraft: vi.fn(), previewPublishedTemplate,
    printBusinessOverview: vi.fn().mockResolvedValue({ tasks: [], bindings: [], implementations: [] }),
    clinicalPrintDeviceManagement: vi.fn().mockResolvedValue({ devices: [device], bindings: [] }),
    createClinicalPrintDevice: vi.fn(), updateClinicalPrintDevice, bindClinicalPrintDevice: vi.fn(),
  } } as unknown as RhnApi
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}>
    {page === 'CONFIG' ? <PrintConfigurationPage api={api} />
      : page === 'STUDIO' ? <PrintStudioPage api={api} onOpenConfiguration={vi.fn()} />
        : <PrintTemplateManagement api={api} />}
  </QueryClientProvider>)
  return { updateTemplateDraft, transitionTemplateDraft, updateClinicalPrintDevice, previewPublishedTemplate, api }
}

describe('PrintTemplateManagement', () => {
  it('gives a registration ticket enough continuous paper and preserves its length when changing rolls', async () => {
    const user = userEvent.setup()
    const ticketDefinition = { ...definition, id: 'definition-ticket', documentType: 'OUTPATIENT_REGISTRATION_TICKET', documentName: '门诊挂号凭条' }
    const narrowMedia = { ...media, id: 'media-58', mediaCode: 'THERMAL_58_CONTINUOUS', mediaName: '58mm 热敏连续纸', widthMm: 58 }
    const { updateTemplateDraft } = renderManagement(draft(), [], {
      documentDefinitions: [definition, ticketDefinition], mediaProfiles: [media, narrowMedia],
    }, 'STUDIO')
    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    await user.click(await screen.findByRole('combobox', { name: '单据类型' }))
    await user.click(await screen.findByRole('option', { name: /门诊挂号凭条/ }))
    await user.click(screen.getByRole('button', { name: '更换单据类型' }))
    const layout = () => JSON.parse((screen.getByLabelText('高级布局配置 JSON') as HTMLTextAreaElement).value)
    await waitFor(() => expect(layout().paper).toMatchObject({ widthMm: 80, heightMm: 140 }))
    expect(layout().elements.every((item: { yMm: number; heightMm: number }) => item.yMm + item.heightMm <= 140)).toBe(true)
    await user.click(screen.getByRole('combobox', { name: '纸张 / 标签介质' }))
    await user.click(await screen.findByRole('option', { name: /58mm 热敏连续纸/ }))
    expect(layout().paper).toMatchObject({ widthMm: 58, heightMm: 140 })
    // Return to the matching width before saving; a roll change must not shrink the canvas to 55mm.
    await user.click(screen.getByRole('combobox', { name: '纸张 / 标签介质' }))
    await user.click(await screen.findByRole('option', { name: /80mm 热敏连续纸/ }))
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updateTemplateDraft).toHaveBeenCalledTimes(1))
    expect(updateTemplateDraft.mock.calls[0][1].documentDefinitionId).toBe(ticketDefinition.id)
    expect(JSON.parse(updateTemplateDraft.mock.calls[0][1].configJson).paper.heightMm).toBe(140)
  })

  it('edits a canvas element, saves the validated layout, and submits the saved revision', async () => {
    const user = userEvent.setup()
    const { updateTemplateDraft, transitionTemplateDraft } = renderManagement()

    expect(await screen.findByText('病区口服药卡')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '继续设计' }))
    await user.click(await screen.findByRole('tab', { name: '布局组件' }))
    await user.click(await screen.findByRole('button', { name: '文字' }))
    const text = screen.getByDisplayValue('新文字')
    fireEvent.change(text, { target: { value: '患者：{{patientName}}' } })
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(updateTemplateDraft).toHaveBeenCalledTimes(1))
    const payload = updateTemplateDraft.mock.calls[0][1]
    expect(payload.expectedRevision).toBe(1)
    expect(JSON.parse(payload.configJson).elements.at(-1)).toMatchObject({
      type: 'text', text: '患者：{{patientName}}', xMm: 3, yMm: 3,
    })

    await screen.findByText('草稿已保存并通过布局校验')
    await user.click(screen.getByRole('button', { name: '提交审核' }))
    await waitFor(() => expect(transitionTemplateDraft).toHaveBeenCalledWith('draft-1', 'submit', 2))
    expect(await screen.findAllByText('待审核')).toHaveLength(1)
  })

  it('shows review actions only for an in-review draft', async () => {
    const user = userEvent.setup()
    renderManagement(draft('IN_REVIEW', 4))

    await user.click(await screen.findByRole('button', { name: '查看设计' }))
    expect(await screen.findByRole('button', { name: '发布版本' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '退回' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: '提交审核' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
  })

  it('adds a predefined business field and exposes common display formatting', async () => {
    const user = userEvent.setup()
    const { updateTemplateDraft } = renderManagement()

    await user.click(await screen.findByRole('button', { name: '继续设计' }))
    await user.click(await screen.findByRole('button', { name: '药品名称' }))
    expect(screen.getByDisplayValue('药品名称：{{medicationName}}')).toBeInTheDocument()
    await user.click(screen.getByRole('switch', { name: '粗体' }))
    await user.click(screen.getByRole('switch', { name: '边框' }))
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(updateTemplateDraft).toHaveBeenCalledTimes(1))
    expect(JSON.parse(updateTemplateDraft.mock.calls[0][1].configJson).elements.at(-1)).toMatchObject({
      type: 'text', template: '药品名称：{{medicationName}}', bold: true, border: true,
    })
  })

  it('previews an immutable published version from the published template list', async () => {
    const user = userEvent.setup()
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:published-preview')
    const { previewPublishedTemplate } = renderManagement(draft(), [publishedTemplate])

    await user.click(await screen.findByRole('button', { name: '预览已发布模板 口服药卡 80mm' }))
    await waitFor(() => expect(previewPublishedTemplate).toHaveBeenCalledWith('template-1', expect.objectContaining({ patientName: '张晓宁' })))
    expect(await screen.findByTitle('已发布打印模板 PDF 预览')).toHaveAttribute('src', 'blob:published-preview')
    createObjectUrl.mockRestore()
  })

  it('edits a local bridge device from print configuration without loading drafts', async () => {
    const user = userEvent.setup()
    const { updateClinicalPrintDevice, api } = renderManagement(draft(), [], catalog, 'CONFIG')

    expect(await screen.findByRole('heading', { name: '打印配置' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '业务映射' })).toHaveAttribute('aria-selected', 'true')
    expect(api.printing.templateDrafts).not.toHaveBeenCalled()
    await user.click(await screen.findByRole('tab', { name: '设备与路由' }))
    await user.click(await screen.findByRole('button', { name: /治疗室标签机/ }))
    expect(await screen.findByDisplayValue('治疗室标签机')).toBeInTheDocument()
    fireEvent.change(screen.getByDisplayValue('治疗室标签机'), { target: { value: '门诊治疗室标签机' } })
    await user.click(screen.getByRole('button', { name: '保存设备' }))

    await waitFor(() => expect(updateClinicalPrintDevice).toHaveBeenCalledWith('device-1', expect.objectContaining({
      expectedRevision: 2, deviceName: '门诊治疗室标签机', channel: 'LOCAL_BRIDGE', outputLanguage: 'PDF',
    })))
  })

  it('keeps a new device draft when other print configuration tabs are opened', async () => {
    const user = userEvent.setup()
    const { api } = renderManagement(draft(), [], catalog, 'CONFIG')

    await user.click(await screen.findByRole('tab', { name: '设备与路由' }))
    await user.click(await screen.findByRole('button', { name: '新增' }))
    expect(screen.getByRole('heading', { name: '新增设备' })).toBeVisible()
    const code = screen.getByRole('textbox', { name: /^设备编码/ })
    expect(code).toBeEnabled()
    await user.type(code, 'LAB_02')

    await user.click(screen.getByRole('tab', { name: '业务映射' }))
    await user.click(screen.getByRole('tab', { name: '设备与路由' }))
    expect(screen.getByRole('textbox', { name: /^设备编码/ })).toHaveValue('LAB_02')
    expect(api.printing.createClinicalPrintDevice).not.toHaveBeenCalled()
  })

  it('previews published prescription template with western and herbal sample data', async () => {
    const user = userEvent.setup()
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:rx-preview')
    const rxTemplate: PublishedPrintTemplate = {
      id: 'template-rx', templateCode: 'OUTPATIENT_PRESCRIPTION_A5', templateName: '门诊处方 A5 标准模板',
      documentType: 'OUTPATIENT_PRESCRIPTION', scope: 'PLATFORM', currentVersion: 1,
      layoutSchema: 'RHN_PRINT_LAYOUT_V1',
    }
    const { previewPublishedTemplate } = renderManagement(draft(), [rxTemplate])

    await user.click(await screen.findByRole('button', { name: '预览已发布模板 门诊处方 A5 标准模板' }))
    await waitFor(() => expect(previewPublishedTemplate).toHaveBeenCalledWith('template-rx', expect.objectContaining({
      medicationName: '阿莫西林胶囊',
    })))

    await user.click(await screen.findByRole('button', { name: '中药饮片处方预览（草药方）' }))
    await waitFor(() => expect(previewPublishedTemplate).toHaveBeenCalledWith('template-rx', expect.objectContaining({
      title: '中药饮片处方笺',
      categoryCode: 'HERBAL',
    })))
    createObjectUrl.mockRestore()
  })
})
