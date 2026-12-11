import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import documentTypesRaw from '../../../../backend/rhn-health-core/src/main/resources/clinical-documents/document-types.json?raw'
import type { ClinicalDocument, ClinicalDocumentType } from '../../shared/api/clinicalDocumentsApi'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import type { RhnApi } from '../../shared/rhnApi'
import { InpatientMedicalRecordWorkspace } from './InpatientMedicalRecordWorkspace'

const editorMock = vi.hoisted(() => ({ validationErrors: [] as Array<{ fieldId: string; label: string; message: string }> }))

vi.mock('./CanvasMedicalRecordEditor', async () => {
  const React = await import('react')
  return {
    CanvasMedicalRecordEditor: ({ readOnly, onSnapshot }: {
      readOnly: boolean
      onSnapshot: (value: unknown) => void
    }) => {
      React.useEffect(() => {
        onSnapshot({
          editorVersion: '0.9.133', editorData: { header: [], main: [], footer: [] },
          plainText: '病历正文', structuredValues: {}, validationErrors: editorMock.validationErrors, changed: false,
        })
      }, [])
      return React.createElement('div', { 'data-testid': 'medical-record-editor', 'data-readonly': readOnly }, '病历编辑器')
    },
  }
})

/** The catalog the backend serves, so the workspace is exercised against the real document types. */
const documentTypes = (JSON.parse(documentTypesRaw) as {
  types: ClinicalDocumentType[]
}).types

const episode: InpatientEpisode = {
  id: 'episode-1', revision: 1, episodeNo: 'ZY20260830001', status: 'ADMITTED', residentId: 'resident-1',
  residentName: '张三', healthRecordNo: 'HR001', gender: '1', birthDate: '1980-01-01',
  organizationId: 'org-1', departmentId: 'dept-1', departmentName: '综合病区', encounterId: 'encounter-1',
  encounterNo: 'E001', bedId: 'bed-1', bedNo: '01床', admittedAt: '2026-08-30T08:00:00+08:00',
}

function documentFixture(overrides: Partial<ClinicalDocument> = {}): ClinicalDocument {
  return {
    id: 'document-1', residentId: episode.residentId, encounterId: episode.encounterId,
    organizationId: episode.organizationId, departmentId: episode.departmentId,
    documentType: 'INPATIENT_ADMISSION_RECORD', instanceKey: 'DEFAULT', title: '张三 入院记录',
    status: 'DRAFT', currentVersion: 1, contentSchema: 'RHN.CANVAS_EDITOR_DOCUMENT.V1',
    content: {
      editorVersion: '0.9.133', templateId: 'rhn-inpatient-admission', templateVersion: '1.1.0',
      editorData: { header: [], main: [], footer: [] }, plainText: '病历正文', structuredValues: {},
    },
    createdBy: 'doctor-1', createdAt: '2026-08-30T08:10:00+08:00', updatedAt: '2026-08-30T08:10:00+08:00',
    history: [{
      version: 1, changeType: 'CREATE', changeReason: '创建病历', createdBy: 'doctor-1',
      createdAt: '2026-08-30T08:10:00+08:00',
    }],
    ...overrides,
  }
}

function mockApi(documents: ClinicalDocument[]) {
  const created = documentFixture({
    id: 'document-created', documentType: 'INPATIENT_DAILY_PROGRESS_NOTE', instanceKey: 'PROGRESS-new',
    title: '张三 日常病程',
  })
  return {
    clinicalDocuments: {
      types: vi.fn().mockResolvedValue(documentTypes),
      byEncounter: vi.fn().mockResolvedValue(documents),
      create: vi.fn().mockResolvedValue(created),
      updateDraft: vi.fn(),
      sign: vi.fn(),
      countersign: vi.fn().mockResolvedValue(documentFixture({ status: 'SIGNED' })),
      version: vi.fn(),
      amend: vi.fn().mockResolvedValue(documentFixture({ status: 'AMENDMENT_IN_PROGRESS', currentVersion: 2 })),
    },
  } as unknown as RhnApi
}

function renderWorkspace(api: RhnApi, value = episode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}>
    <InpatientMedicalRecordWorkspace api={api} episode={value} organizationName="基层医疗机构" />
  </QueryClientProvider>)
}

const catalogOf = () => screen.getByRole('region', { name: '文书目录内容' })
const entry = (name: RegExp | string) => within(catalogOf()).getByRole('button', { name })

describe('InpatientMedicalRecordWorkspace', () => {
  beforeEach(() => { editorMock.validationErrors = [] })

  it('groups every catalog document type under its category in the directory', async () => {
    renderWorkspace(mockApi([]))

    await within(await screen.findByRole('region', { name: '文书目录内容' })).findByRole('button', { name: /入院记录/ })
    const groups = within(catalogOf()).getAllByRole('region').map((group) => group.getAttribute('aria-label'))
    expect(groups).toEqual(['入院', '病程', '会诊与转科', '出院与死亡'])
    const selectableTypes = documentTypes.filter((item) => item.selectable !== false)
    // 单实例类型是目录条目，多实例类型是带“新建”按钮的类型行；历史兼容类型无文档时不展示。
    const singles = selectableTypes.filter((item) => !item.multiInstance)
    const multiples = selectableTypes.filter((item) => item.multiInstance)
    expect(within(catalogOf()).getAllByRole('button', { name: /未创建/ })).toHaveLength(singles.length)
    expect(within(catalogOf()).getAllByRole('button', { name: /^新建/ })).toHaveLength(multiples.length)
    expect(singles.length + multiples.length).toBe(selectableTypes.length)
    expect(documentTypes.length).toBe(18)
    expect(selectableTypes.length).toBe(17)
    expect(screen.getByText('已书写 0 份')).toBeInTheDocument()
  })

  it('opens the first created document by default and switches the detail when another entry is selected', async () => {
    const discharge = documentFixture({
      id: 'discharge-1', documentType: 'INPATIENT_DISCHARGE_RECORD', title: '张三 出院记录', status: 'SIGNED',
    })
    renderWorkspace(mockApi([discharge]))

    expect(await screen.findByRole('heading', { name: '出院记录' })).toBeInTheDocument()
    expect(screen.getByText('已书写 1 份')).toBeInTheDocument()
    expect(screen.getByTestId('medical-record-editor')).toHaveAttribute('data-readonly', 'true')
    await userEvent.click(entry(/^入院记录/))
    expect(screen.getByRole('heading', { name: '入院记录' })).toBeInTheDocument()
    expect(screen.getByTestId('medical-record-editor')).toHaveAttribute('data-readonly', 'false')
    expect(entry(/^入院记录/)).toHaveAttribute('aria-current', 'true')
  })

  it('lists multiple instances newest first, switches between them and creates a new one', async () => {
    const dailyMorning = documentFixture({
      id: 'daily-am', documentType: 'INPATIENT_DAILY_PROGRESS_NOTE', instanceKey: 'PROGRESS-AM',
      title: '上午病程', updatedAt: '2026-08-30T09:00:00+08:00', createdAt: '2026-08-30T09:00:00+08:00',
    })
    const dailyEvening = documentFixture({
      id: 'daily-pm', documentType: 'INPATIENT_DAILY_PROGRESS_NOTE', instanceKey: 'PROGRESS-PM',
      title: '下午病程', status: 'SIGNED', updatedAt: '2026-08-30T17:00:00+08:00',
      createdAt: '2026-08-30T17:00:00+08:00',
    })
    const api = mockApi([dailyMorning, dailyEvening])
    renderWorkspace(api)

    expect(await screen.findByRole('heading', { name: '日常病程' })).toBeInTheDocument()
    const instances = within(catalogOf()).getAllByRole('button', { name: /^第 \d+ 份/ })
    expect(instances).toHaveLength(2)
    expect(instances[0]).toHaveTextContent('第 2 份 · 08/30 17:00')
    expect(instances[0]).toHaveTextContent('已签署')
    expect(instances[1]).toHaveTextContent('第 1 份 · 08/30 09:00')
    expect(instances[1]).toHaveTextContent('草稿')
    expect(instances[0]).toHaveAttribute('aria-current', 'true')
    await userEvent.click(instances[1])
    expect(instances[1]).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId('medical-record-editor')).toHaveAttribute('data-readonly', 'false')

    await userEvent.click(screen.getByRole('button', { name: '新建日常病程' }))
    expect(within(catalogOf()).getByRole('button', { name: /新文书（未保存）/ })).toHaveAttribute('aria-current', 'true')
    await userEvent.click(await screen.findByRole('button', { name: '保存病历' }))
    await waitFor(() => expect(api.clinicalDocuments.create).toHaveBeenCalledWith(expect.objectContaining({
      documentType: 'INPATIENT_DAILY_PROGRESS_NOTE',
      instanceKey: expect.stringMatching(/^INST-/),
    })))
  })

  it('writes single-instance types without an instance key', async () => {
    const api = mockApi([])
    renderWorkspace(api)

    await userEvent.click(await within(await screen.findByRole('region', { name: '文书目录内容' }))
      .findByRole('button', { name: /死亡病例讨论记录/ }))
    await userEvent.click(await screen.findByRole('button', { name: '保存病历' }))
    await waitFor(() => expect(api.clinicalDocuments.create).toHaveBeenCalledWith(expect.objectContaining({
      documentType: 'INPATIENT_DEATH_DISCUSSION', instanceKey: undefined, title: '张三 死亡病例讨论记录',
    })))
  })

  it('requires a reason to start an amendment from signed content', async () => {
    const signed = documentFixture({
      status: 'SIGNED', currentVersion: 1,
      history: [{
        version: 1, changeType: 'CREATE', changeReason: '创建并完成入院记录', createdBy: 'doctor-1',
        createdAt: '2026-08-30T08:10:00+08:00', signedBy: 'doctor-1', signedAt: '2026-08-30T08:20:00+08:00',
        signatureMeaning: 'AUTHOR', signatureEvidenceId: 'evidence-1', integrityEvidenceId: 'integrity-1',
      }],
    })
    const api = mockApi([signed])
    renderWorkspace(api)

    expect(await screen.findByRole('button', { name: '版本记录（1）' })).toBeInTheDocument()
    expect(screen.getByTestId('medical-record-editor')).toHaveAttribute('data-readonly', 'true')
    await userEvent.click(screen.getByRole('button', { name: '发起修订' }))
    expect(screen.getByRole('button', { name: '创建修订版本' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText('修订原因'), '补充入院时查体')
    await userEvent.click(screen.getByRole('button', { name: '创建修订版本' }))

    await waitFor(() => expect(api.clinicalDocuments.amend).toHaveBeenCalledWith(signed.id, expect.objectContaining({
      expectedCurrentVersion: 1, changeReason: '补充入院时查体',
    })))
  })

  it('locks all authoring actions after discharge', async () => {
    const api = mockApi([documentFixture()])
    renderWorkspace(api, { ...episode, status: 'DISCHARGED', dischargedAt: '2026-08-31T10:00:00+08:00' })

    expect(await screen.findByText('该住院患者已出院，病历不能再新增或修改；已签署的病历仍可由上级医师审签。')).toBeInTheDocument()
    expect(screen.getByTestId('medical-record-editor')).toHaveAttribute('data-readonly', 'true')
    expect(screen.queryByRole('button', { name: '保存病历' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '签署' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新建日常病程' })).not.toBeInTheDocument()
  })

  it('shows missing required fields as a quiet inline hint on open, without an error toast', async () => {
    editorMock.validationErrors = [{ fieldId: 'chiefComplaint', label: '主诉', message: '主诉为必填项' }]
    renderWorkspace(mockApi([documentFixture()]))

    expect(await screen.findByText('草稿可以继续保存；签署前请完成：主诉。')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(document.querySelector('.ui-toast')).toBeNull()
    expect(screen.queryByText(/无法签署/)).not.toBeInTheDocument()
  })

  it('allows an incomplete draft to be saved but blocks signature with a prompt only when sign is clicked', async () => {
    editorMock.validationErrors = [{ fieldId: 'chiefComplaint', label: '主诉', message: '主诉为必填项' }]
    const api = mockApi([documentFixture()])
    renderWorkspace(api)

    await screen.findByText('草稿可以继续保存；签署前请完成：主诉。')
    await userEvent.click(screen.getByRole('button', { name: '签署' }))
    expect(await screen.findByText('无法签署，请先完成：主诉。')).toBeInTheDocument()
    expect(api.clinicalDocuments.sign).not.toHaveBeenCalled()
  })

  it('signs a complete draft as the author', async () => {
    const api = mockApi([documentFixture()])
    vi.mocked(api.clinicalDocuments.sign).mockResolvedValue(documentFixture({ status: 'SIGNED' }))
    renderWorkspace(api)

    await userEvent.click(await screen.findByRole('button', { name: '签署' }))
    await waitFor(() => expect(api.clinicalDocuments.sign).toHaveBeenCalledWith('document-1', 1, 'AUTHOR'))
  })

  it('lets a senior physician countersign a signed document that still awaits review', async () => {
    const author = {
      version: 1, meaning: 'AUTHOR', signedBy: 'doctor-1', sdProfessionalTitle: 'RESIDENT_PHYSICIAN', sdProfessionalTitleText: '住院医师',
      signedAt: '2026-08-30T08:20:00+08:00',
    }
    const history = [{
      version: 1, changeType: 'CREATE', changeReason: '创建入院记录', createdBy: 'doctor-1',
      createdAt: '2026-08-30T08:10:00+08:00', signedBy: 'doctor-1', signedAt: '2026-08-30T08:20:00+08:00',
    }]
    const pending = documentFixture({
      status: 'SIGNED', history, signatures: [author], review: { requiredLevel: 'ATTENDING', state: 'PENDING' },
    })
    const api = mockApi([pending])
    renderWorkspace(api, { ...episode, status: 'DISCHARGED', dischargedAt: '2026-08-31T10:00:00+08:00' })

    expect(await screen.findAllByText('待上级审签')).toHaveLength(2)
    expect(entry(/^入院记录/)).toHaveTextContent('待上级审签')
    await userEvent.click(screen.getByRole('button', { name: '上级审签' }))
    await waitFor(() => expect(api.clinicalDocuments.countersign).toHaveBeenCalledWith(pending.id, 1))
  })

  it('shows the signing chain in the version drawer and hides the countersign action once review is satisfied', async () => {
    const reviewed = documentFixture({
      status: 'SIGNED',
      history: [{
        version: 1, changeType: 'CREATE', changeReason: '创建入院记录', createdBy: 'doctor-1',
        createdAt: '2026-08-30T08:10:00+08:00', signedBy: 'doctor-1', signedAt: '2026-08-30T08:20:00+08:00',
      }],
      signatures: [
        { version: 1, meaning: 'AUTHOR', signedBy: 'doctor-1', signedAt: '2026-08-30T08:20:00+08:00' },
        { version: 1, meaning: 'ATTENDING_REVIEW', signedBy: 'doctor-2', sdProfessionalTitle: 'ATTENDING_PHYSICIAN', sdProfessionalTitleText: '主治医师',
          signedAt: '2026-08-30T10:00:00+08:00' },
      ],
      review: { requiredLevel: 'ATTENDING', state: 'SATISFIED' },
    })
    renderWorkspace(mockApi([reviewed]))

    expect(await screen.findByText('已审签')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '上级审签' })).not.toBeInTheDocument()
    expect(screen.queryByText(/书写签名/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '版本记录（1）' }))
    expect(screen.getByText(/书写签名 · doctor-1/)).toBeInTheDocument()
    expect(screen.getByText(/主治医师审签 · doctor-2\s*（主治医师）/)).toBeInTheDocument()
  })

  it('compares an amended version with the one it replaced inside the version drawer', async () => {
    const amended = documentFixture({
      status: 'SIGNED', currentVersion: 2,
      history: [
        { version: 1, changeType: 'CREATE', changeReason: '创建入院记录', createdBy: 'doctor-1', createdAt: '2026-08-30T08:10:00+08:00' },
        { version: 2, changeType: 'AMENDMENT', changeReason: '上级医师修改主诉', createdBy: 'doctor-2', createdAt: '2026-08-30T10:00:00+08:00' },
      ],
    })
    const api = mockApi([amended])
    const versionContent = (version: number, plainText: string) => ({
      version, changeType: 'CREATE', changeReason: '', createdBy: 'doctor-1', createdAt: '2026-08-30T08:10:00+08:00',
      contentSchema: 'RHN.CANVAS_EDITOR_DOCUMENT.V1', content: { plainText },
    })
    vi.mocked(api.clinicalDocuments.version).mockImplementation(async (_id, version) =>
      versionContent(version, version === 1 ? '主诉：咳嗽3天' : '主诉：咳嗽伴气促5天'))
    renderWorkspace(api)

    await userEvent.click(await screen.findByRole('button', { name: '版本记录（2）' }))
    await userEvent.click(screen.getByRole('button', { name: '对比上一版' }))
    const comparison = await screen.findByLabelText('v2 与上一版的差异')
    await waitFor(() => expect(comparison.querySelector('ins')).toHaveTextContent('伴气促'))
    expect(comparison.querySelector('del')).toHaveTextContent('3')
    expect(api.clinicalDocuments.version).toHaveBeenCalledWith(amended.id, 1)
  })

  it('filters the directory by document name', async () => {
    renderWorkspace(mockApi([]))

    await within(await screen.findByRole('region', { name: '文书目录内容' })).findByRole('button', { name: /入院记录/ })
    await userEvent.type(screen.getByRole('searchbox', { name: '搜索文书类型' }), '会诊')
    expect(within(catalogOf()).getByRole('button', { name: '新建会诊记录' })).toBeInTheDocument()
    expect(within(catalogOf()).queryByRole('button', { name: /^入院记录/ })).not.toBeInTheDocument()
    expect(within(catalogOf()).queryByRole('region', { name: '入院' })).not.toBeInTheDocument()
    await userEvent.type(screen.getByRole('searchbox', { name: '搜索文书类型' }), '不存在的文书')
    expect(screen.getByText('没有匹配的文书类型')).toBeInTheDocument()
  })

  it('collapses the directory to a narrow rail and expands it again', async () => {
    renderWorkspace(mockApi([documentFixture()]))

    await screen.findByRole('heading', { name: '入院记录' })
    await userEvent.click(screen.getByRole('button', { name: '折叠文书目录' }))
    expect(screen.queryByRole('region', { name: '文书目录内容' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '入院记录' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '展开文书目录' }))
    expect(screen.getByRole('region', { name: '文书目录内容' })).toBeInTheDocument()
  })

  it('offers a retry when the document catalog fails to load', async () => {
    const api = mockApi([])
    vi.mocked(api.clinicalDocuments.types).mockRejectedValueOnce(new Error('目录加载失败'))
    renderWorkspace(api)

    expect(await screen.findByText('目录加载失败')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重试' }))
    await within(await screen.findByRole('region', { name: '文书目录内容' })).findByRole('button', { name: /入院记录/ })
  })

  it('orders progress documents by business time in the timeline view and opens the chosen record', async () => {
    const transferOut = documentFixture({
      id: 'doc-transfer-out', documentType: 'INPATIENT_TRANSFER_OUT_NOTE', instanceKey: 'TO-1',
      title: '张三 转出记录', status: 'DRAFT',
      content: {
        editorVersion: '0.9.133', templateId: 'rhn-inpatient-transfer-out', templateVersion: '1.0.0',
        editorData: { header: [], main: [], footer: [] }, plainText: '转出记录',
        structuredValues: { recordedAt: '2026-09-02' },
      },
      createdAt: '2026-09-02T09:00:00+08:00', updatedAt: '2026-09-02T09:00:00+08:00',
    })
    const firstProgress = documentFixture({
      id: 'doc-first', documentType: 'INPATIENT_FIRST_PROGRESS_NOTE', instanceKey: 'DEFAULT',
      title: '张三 首次病程', status: 'SIGNED',
      content: {
        editorVersion: '0.9.133', templateId: 'rhn-inpatient-first-progress', templateVersion: '1.1.0',
        editorData: { header: [], main: [], footer: [] }, plainText: '首次病程',
        structuredValues: { recordedAt: '2026-08-30' },
      },
      createdAt: '2026-08-30T10:00:00+08:00', updatedAt: '2026-08-30T10:00:00+08:00',
    })
    const superiorRound = documentFixture({
      id: 'doc-round', documentType: 'INPATIENT_SUPERIOR_ROUND_NOTE', instanceKey: 'ROUND-1',
      title: '张三 上级医师查房记录', status: 'SIGNED',
      content: {
        editorVersion: '0.9.133', templateId: 'rhn-inpatient-superior-round', templateVersion: '1.0.0',
        editorData: { header: [], main: [], footer: [] }, plainText: '查房记录',
        structuredValues: { recordedAt: '2026-09-01' },
      },
      createdAt: '2026-09-01T11:00:00+08:00', updatedAt: '2026-09-01T11:00:00+08:00',
    })
    renderWorkspace(mockApi([transferOut, firstProgress, superiorRound]))

    await screen.findByRole('heading', { name: '首次病程' })
    await userEvent.click(screen.getByRole('radio', { name: /病程时间线/ }))
    const timelineItems = within(catalogOf()).getAllByRole('button')
    expect(timelineItems.map((item) => item.textContent)).toEqual([
      expect.stringContaining('首次病程'),
      expect.stringContaining('上级医师查房记录'),
      expect.stringContaining('转出记录'),
    ])
    expect(timelineItems[0]).toHaveTextContent('2026-08-30')
    expect(timelineItems[0]).toHaveTextContent('已签署')
    expect(timelineItems[2]).toHaveTextContent('草稿')

    await userEvent.click(timelineItems[1])
    expect(screen.getByRole('heading', { name: '上级医师查房记录' })).toBeInTheDocument()
    expect(screen.getByText('需主治及以上签署')).toBeInTheDocument()
  })

  it('marks death documents as required and allows completing death discussion after death discharge', async () => {
    const deathEpisode: InpatientEpisode = {
      ...episode, status: 'DISCHARGED', dischargeDispositionCode: 'DEATH', dischargedAt: '2026-09-03T15:00:00+08:00',
    }
    const deathRecord = documentFixture({
      id: 'doc-death', documentType: 'INPATIENT_DEATH_RECORD', instanceKey: 'DEFAULT',
      title: '张三 死亡记录', status: 'SIGNED',
    })
    const api = mockApi([deathRecord])
    renderWorkspace(api, deathEpisode)

    expect(await screen.findByRole('heading', { name: '死亡记录' })).toBeInTheDocument()
    expect(screen.getByText(/应写 1\/2/)).toBeInTheDocument()
    expect(entry(/^死亡记录/)).toHaveTextContent('应写')
    expect(entry(/^死亡病例讨论记录/)).toHaveTextContent('应写')

    await userEvent.click(entry(/^入院记录/))
    expect(screen.getByTestId('medical-record-editor')).toHaveAttribute('data-readonly', 'true')
    expect(screen.queryByRole('button', { name: '保存病历' })).not.toBeInTheDocument()

    await userEvent.click(entry(/^死亡病例讨论记录/))
    expect(screen.getByTestId('medical-record-editor')).toHaveAttribute('data-readonly', 'false')
    expect(screen.getByRole('button', { name: '保存病历' })).toBeEnabled()
  })
})
