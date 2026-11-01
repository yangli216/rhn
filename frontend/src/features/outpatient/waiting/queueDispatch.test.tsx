import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { ClinicalContext } from '../../../shared/clinical/workContext'
import type { ReceptionQueueItem } from '../../../shared/api/schedulingApi'
import type { Encounter, Resident } from '../../../shared/model'
import type { RhnApi } from '../../../shared/rhnApi'
import { DoctorWorkstation } from '../DoctorWorkstation'
import { DedicatedWaitingWorkspace } from './DedicatedWaitingWorkspace'
import { PreEncounterBriefingCard } from './PreEncounterBriefingCard'
import { QueueCapsuleBar } from './QueueCapsuleBar'
import { QueuePeekDrawer } from './QueuePeekDrawer'
import { enhanceQueueItem, enhanceQueueList } from './queueDataEnhancer'
import {
  DEFAULT_DISPATCH_RULES,
  announceQueueCall,
  determineNextCallCandidate,
  filterQueueItems,
} from './queueDispatchService'

const mockItem1: ReceptionQueueItem = {
  registrationId: 'reg-1',
  encounterId: 'enc-1',
  residentId: 'res-1',
  healthRecordNo: 'HR001',
  residentName: '张建国',
  gender: '1',
  birthDate: '1970-01-01',
  registrationNo: 'REG001',
  ticketNo: 'A001',
  sequenceNo: 1,
  priority: 0,
  registrationSource: 'DIRECT',
  visitType: 'GENERAL',
  registrationStatus: 'REGISTERED',
  status: 'WAITING',
  practitionerName: '测试医生',
  serviceName: '普通全科门诊',
  locationName: '1号诊室',
  registeredAt: '2026-09-05T08:00:00Z',
}

const mockItem2: ReceptionQueueItem = {
  registrationId: 'reg-2',
  encounterId: 'enc-2',
  residentId: 'res-2',
  healthRecordNo: 'HR002',
  residentName: '李翠华',
  gender: '2',
  birthDate: '1978-05-12',
  registrationNo: 'REG002',
  ticketNo: 'A002',
  sequenceNo: 2,
  priority: 0,
  registrationSource: 'DIRECT',
  visitType: 'FOLLOW_UP',
  registrationStatus: 'REGISTERED',
  status: 'WAITING',
  practitionerName: '测试医生',
  serviceName: '普通全科门诊',
  locationName: '1号诊室',
  registeredAt: '2026-09-05T08:05:00Z',
}

const mockItem3: ReceptionQueueItem = {
  registrationId: 'reg-3',
  encounterId: 'enc-3',
  residentId: 'res-3',
  healthRecordNo: 'HR003',
  residentName: '王振华',
  gender: '1',
  birthDate: '1942-03-20',
  registrationNo: 'REG003',
  ticketNo: 'A003',
  sequenceNo: 3,
  priority: 2,
  registrationSource: 'EMERGENCY',
  visitType: 'EMERGENCY',
  registrationStatus: 'REGISTERED',
  status: 'WAITING',
  practitionerName: '测试医生',
  serviceName: '全科急诊',
  locationName: '1号诊室',
  registeredAt: '2026-09-05T08:10:00Z',
}

describe('queueDispatchService & queueDataEnhancer', () => {
  it('adds queue dispatch metadata without inventing clinical facts', () => {
    const enhanced = enhanceQueueList([mockItem1, mockItem2, mockItem3])
    expect(enhanced).toHaveLength(3)

    const priorityItem = enhanced.find((i) => i.registrationId === 'reg-3')!
    expect(priorityItem.queueCategory).toBe('PRIORITY')
    expect(priorityItem.triageLevel).toBe('LEVEL_1_CRITICAL')

    const returnItem = enhanced.find((i) => i.registrationId === 'reg-2')!
    expect(returnItem.queueCategory).toBe('RETURN_VISIT')
    expect(returnItem.reportSummary).toBeUndefined()
    expect(returnItem.vitals).toBeUndefined()
    expect(returnItem.aiPreConsultation).toBeUndefined()
    expect(returnItem.allergies).toBeUndefined()
    expect(returnItem.pastConditions).toBeUndefined()
    expect(returnItem.currentMedications).toBeUndefined()
    expect(returnItem.recentVisits).toBeUndefined()
  })

  it('filters queue items by tabs and search queries', () => {
    const completed = { ...mockItem1, registrationId: 'reg-completed', status: 'COMPLETED' as const,
      completedAt: '2026-09-05T09:30:00Z' }
    const completedEarlier = { ...mockItem2, registrationId: 'reg-completed-earlier', status: 'COMPLETED' as const,
      completedAt: '2026-09-05T09:00:00Z' }
    const enhanced = enhanceQueueList([mockItem1, mockItem2, mockItem3, completedEarlier, completed])

    // Filter by RETURN_VISIT tab
    const returnList = filterQueueItems(enhanced, 'RETURN_VISIT')
    expect(returnList.every((i) => i.queueCategory === 'RETURN_VISIT')).toBe(true)

    // Filter by search query "李翠华"
    const searched = filterQueueItems(enhanced, 'ALL', '李翠华')
    expect(searched).toHaveLength(1)
    expect(searched[0].residentName).toBe('李翠华')

    expect(filterQueueItems(enhanced, 'ALL').some((item) => item.status === 'COMPLETED')).toBe(false)
    expect(filterQueueItems(enhanced, 'COMPLETED').map((item) => item.registrationId)).toEqual([
      'reg-completed', 'reg-completed-earlier',
    ])
  })

  it('prioritizes critical emergency patients over standard queue', () => {
    const enhanced = enhanceQueueList([mockItem1, mockItem2, mockItem3])
    const candidate = determineNextCallCandidate(enhanced, DEFAULT_DISPATCH_RULES, 0)
    expect(candidate.slotType).toBe('PRIORITY')
    expect(candidate.candidate?.registrationId).toBe('reg-3')
  })

  it('alternates return visits after consecutive initial calls ratio', () => {
    const enhanced = enhanceQueueList([mockItem1, mockItem2]).map((item) => item.registrationId === 'reg-2'
      ? {
          ...item,
          reportSummary: {
            totalRequested: 1,
            totalCompleted: 1,
            hasCriticalValue: false,
            hasAbnormalValue: false,
            allReportsReady: true,
          },
        }
      : item)

    // With 0 consecutive initial calls, candidate is initial
    const candidate0 = determineNextCallCandidate(enhanced, { ...DEFAULT_DISPATCH_RULES, initialToReturnRatio: 2 }, 0)
    expect(candidate0.candidate?.registrationId).toBe('reg-1')

    // With 2 consecutive initial calls, candidate should be return visit
    const candidate2 = determineNextCallCandidate(enhanced, { ...DEFAULT_DISPATCH_RULES, initialToReturnRatio: 2 }, 2)
    expect(candidate2.slotType).toBe('RETURN_VISIT')
    expect(candidate2.candidate?.registrationId).toBe('reg-2')
  })

  it('safely handles speech synthesis announcement', () => {
    const speakMock = vi.fn()
    window.speechSynthesis = {
      cancel: vi.fn(),
      speak: speakMock,
      getVoices: vi.fn().mockReturnValue([]),
    } as unknown as SpeechSynthesis
    // @ts-expect-error Mock class for test environment
    globalThis.SpeechSynthesisUtterance = class {
      text = ''
      lang = ''
      rate = 1
      pitch = 1
      volume = 1
      voice = null
      constructor(text: string) {
        this.text = text
      }
    }

    announceQueueCall('A001', '张建国', '1号诊室', { enabled: true })
    expect(speakMock).toHaveBeenCalled()
  })
})

describe('PreEncounterBriefingCard', () => {
  const renderWithClient = (ui: React.ReactElement) => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
      },
    })
    return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
  }

  it('does not present unavailable clinical data as patient facts', async () => {
    const user = userEvent.setup()
    const item = enhanceQueueItem(mockItem1)
    const onEnterSpy = vi.fn()
    const onCloseSpy = vi.fn()

    renderWithClient(
      <PreEncounterBriefingCard
        item={item}
        onEnter={onEnterSpy}
        onClose={onCloseSpy}
        canEdit
      />
    )

    expect(screen.getByText('张建国')).toBeInTheDocument()
    expect(screen.getByText('本次就诊未录入分诊体征')).toBeInTheDocument()
    expect(screen.getByText('未登记明确药物过敏史')).toBeInTheDocument()
    expect(screen.getByText('暂无既往病史记录')).toBeInTheDocument()
    expect(screen.getByText('暂无前置分诊与既往病史记录')).toBeInTheDocument()
    expect(screen.queryByText(/AI 预问诊画像提炼/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '立即接诊' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '立即接诊' }))
    expect(onEnterSpy).toHaveBeenCalled()
  })

  it('renders loading state and skeleton while fetching clinical briefing data (Criteria 1)', () => {
    const item = enhanceQueueItem(mockItem1)
    const api = {
      outpatientTriage: { getByEncounter: () => new Promise(() => {}) },
      residents: { allergies: () => new Promise(() => {}) },
      encounters: { byResident: () => new Promise(() => {}) },
    } as unknown as RhnApi

    renderWithClient(
      <PreEncounterBriefingCard
        item={item}
        api={api}
        onEnter={vi.fn()}
        onClose={vi.fn()}
      />
    )

    expect(screen.getByText('正在调阅患者临床画像…')).toBeInTheDocument()
  })

  it('renders triage vitals, abnormal highlights and high-risk allergy list (Criteria 2)', async () => {
    const item = enhanceQueueItem({ ...mockItem1, encounterId: 'enc-1', residentId: 'res-1' })
    const api = {
      outpatientTriage: {
        getByEncounter: vi.fn().mockResolvedValue({
          systolic: 150,
          diastolic: 95,
          temperature: 38.5,
          pulseRate: 105,
          oxygenSaturation: 97,
          chiefComplaint: '发热伴咳嗽2天',
        }),
      },
      residents: {
        allergies: vi.fn().mockResolvedValue([
          {
            id: 'alg-1',
            clinicalStatus: 'ACTIVE',
            assertionType: 'ALLERGY',
            substanceDisplay: '青霉素',
            criticalityCode: 'HIGH',
          },
        ]),
      },
      encounters: {
        byResident: vi.fn().mockResolvedValue([
          {
            id: 'enc-old',
            registeredAt: '2026-10-15T09:00:00Z',
            status: 'COMPLETED',
            diagnoses: [{ display: '急性上呼吸道感染', code: 'J06.9', type: 'PRIMARY' }] as unknown as Encounter['diagnoses'],
          },
        ]),
      },
    } as unknown as RhnApi

    renderWithClient(
      <PreEncounterBriefingCard
        item={item}
        api={api}
        onEnter={vi.fn()}
        onClose={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('150/95')).toBeInTheDocument()
    })
    expect(screen.getByText('105')).toBeInTheDocument()
    expect(screen.getByText('38.5')).toBeInTheDocument()
    expect(screen.getByText('（发热伴咳嗽2天）')).toBeInTheDocument()
    expect(screen.getByText('青霉素')).toBeInTheDocument()
    expect(screen.getByText('高危')).toBeInTheDocument()
    expect(screen.getByText(/2026-10-15/)).toBeInTheDocument()
    expect(screen.getByText(/急性上呼吸道感染/)).toBeInTheDocument()
  })

  it('renders standardized empty state texts and guide for first-visit patients (Criteria 3)', async () => {
    const user = userEvent.setup()
    const item = enhanceQueueItem(mockItem1)
    const onEnterSpy = vi.fn()
    const api = {
      outpatientTriage: { getByEncounter: vi.fn().mockResolvedValue(null) },
      residents: { allergies: vi.fn().mockResolvedValue([]) },
      encounters: { byResident: vi.fn().mockResolvedValue([]) },
    } as unknown as RhnApi

    renderWithClient(
      <PreEncounterBriefingCard
        item={item}
        api={api}
        onEnter={onEnterSpy}
        onClose={vi.fn()}
        canEdit
      />
    )

    await waitFor(() => {
      expect(screen.getByText('本次就诊未录入分诊体征')).toBeInTheDocument()
    })
    expect(screen.getByText('未登记明确药物过敏史')).toBeInTheDocument()
    expect(screen.getByText('暂无既往病史记录')).toBeInTheDocument()
    expect(screen.getByText('暂无前置分诊与既往病史记录')).toBeInTheDocument()

    const enterBtn = screen.getByRole('button', { name: '立即接诊' })
    expect(enterBtn).toBeInTheDocument()
    await user.click(enterBtn)
    expect(onEnterSpy).toHaveBeenCalled()
  })

  it('handles network failure with retry banner and preserves enter continuity (Criteria 4)', async () => {
    const user = userEvent.setup()
    const item = enhanceQueueItem({ ...mockItem1, encounterId: 'enc-err', residentId: 'res-err' })
    const onEnterSpy = vi.fn()
    const triageMock = vi.fn().mockRejectedValue(new Error('Network error'))
    const api = {
      outpatientTriage: { getByEncounter: triageMock },
      residents: { allergies: vi.fn().mockResolvedValue([]) },
      encounters: { byResident: vi.fn().mockResolvedValue([]) },
    } as unknown as RhnApi

    renderWithClient(
      <PreEncounterBriefingCard
        item={item}
        api={api}
        onEnter={onEnterSpy}
        onClose={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(screen.getByText(/部分临床数据调阅失败，请检查网络或稍后重试/)).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: '重新调阅' })).toBeInTheDocument()

    const enterBtn = screen.getByRole('button', { name: '立即接诊' })
    expect(enterBtn).toBeInTheDocument()
    await user.click(enterBtn)
    expect(onEnterSpy).toHaveBeenCalled()
  })
})

describe('QueueCapsuleBar & QueuePeekDrawer', () => {
  it('renders mini capsule bar and opens floating action pod on F8 shortcut', async () => {
    const user = userEvent.setup()
    const enhanced = enhanceQueueList([mockItem1, mockItem2])
    const callNextSpy = vi.fn()
    const openDrawerSpy = vi.fn()

    render(
      <QueueCapsuleBar
        items={enhanced}
        currentEncounterId="enc-1"
        currentResidentName="张建国"
        canEdit
        onCallAndEnterNext={callNextSpy}
        onRecallCurrent={vi.fn()}
        onSkipAndPostpone={vi.fn()}
        onSuspendCurrent={vi.fn()}
        onOpenPeekDrawer={openDrawerSpy}
      />
    )

    // Capsule pill is visible
    expect(screen.getByLabelText(/候诊协同胶囊/)).toBeInTheDocument()

    // Press F8 to toggle pod
    fireEvent.keyDown(window, { key: 'F8' })
    expect(await screen.findByText('候诊协同控制岛')).toBeInTheDocument()
    expect(screen.getByText(/快捷键 F8/)).toBeInTheDocument()

    // Click trigger to open peek drawer
    const drawerTrigger = screen.getByRole('button', { name: /展开侧拉透视抽屉/ })
    await user.click(drawerTrigger)
    expect(openDrawerSpy).toHaveBeenCalled()
  })

  it('renders queue peek drawer and allows patient selection', async () => {
    const user = userEvent.setup()
    const enhanced = enhanceQueueList([mockItem1, mockItem2])
    const selectSpy = vi.fn()
    const closeSpy = vi.fn()

    render(
      <QueuePeekDrawer
        open
        onClose={closeSpy}
        items={enhanced}
        currentEncounterId="enc-1"
        canEdit
        onSelectPatient={selectSpy}
      />
    )

    expect(screen.getByText('门诊候诊全景透视')).toBeInTheDocument()
    expect(screen.getByText('张建国')).toBeInTheDocument()
    expect(screen.getByText('李翠华')).toBeInTheDocument()

    // Click "切换接诊" on 李翠华
    const switchBtns = screen.getAllByRole('button', { name: '切换接诊' })
    expect(switchBtns.length).toBeGreaterThan(0)
    await user.click(switchBtns[0])
    expect(selectSpy).toHaveBeenCalled()
  })
})

describe('DedicatedWaitingWorkspace interactive features', () => {
  it('switches queue tabs and filters cards accordingly', async () => {
    const user = userEvent.setup()
    const enhanced = enhanceQueueList([mockItem1, mockItem2, mockItem3])
    const enterSpy = vi.fn()
    const viewSpy = vi.fn()

    render(
      <DedicatedWaitingWorkspace
        items={enhanced}
        clinicalContext={{ organization: { id: 'org-1', name: '社区卫生中心' }, department: { id: 'dept-1', name: '全科医疗科' } } as ClinicalContext}
        canEdit
        busy={false}
        onEnter={enterSpy}
        onView={viewSpy}
        onRefresh={vi.fn()}
        onCallItem={vi.fn().mockResolvedValue(undefined)}
        onMissItem={vi.fn().mockResolvedValue(undefined)}
        onRequeueItem={vi.fn().mockResolvedValue(undefined)}
      />
    )

    // 状态标签只保留待诊、暂挂、过号、已接诊；初诊、回诊、绿通不再作为独立标签
    expect(screen.getByRole('tab', { name: /待诊/ })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /初诊|回诊|绿通/ })).not.toBeInTheDocument()
    expect(screen.getByText('张建国')).toBeInTheDocument()
    expect(screen.getByText('李翠华')).toBeInTheDocument()
    expect(screen.getByText('王振华')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /已接诊/ }))
    expect(screen.queryByRole('button', { name: '查看 张建国' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: /待诊/ }))

    // Open settings and change ratio
    await user.click(screen.getByRole('button', { name: '呼叫与调度规则设置' }))
    expect(await screen.findByText('叫号与智能排队设置')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '3:1' }))
    await user.click(screen.getByRole('button', { name: '关闭设置' }))
  })

  it('searches only after Enter across all visible items and statuses', async () => {
    const user = userEvent.setup()
    const onSearchChange = vi.fn()
    const current = enhanceQueueList([mockItem1])
    const everywhere = enhanceQueueList([mockItem1, { ...mockItem2, status: 'COMPLETED' as const }])
    render(
      <DedicatedWaitingWorkspace
        items={current}
        searchItems={everywhere}
        onSearchChange={onSearchChange}
        clinicalContext={{ organization: { id: 'org-1', name: '社区卫生中心' }, department: { id: 'dept-1', name: '全科医疗科' } } as ClinicalContext}
        canEdit
        busy={false}
        onEnter={vi.fn()}
        onView={vi.fn()}
        onRefresh={vi.fn()}
        onCallItem={vi.fn().mockResolvedValue(undefined)}
        onMissItem={vi.fn().mockResolvedValue(undefined)}
        onRequeueItem={vi.fn().mockResolvedValue(undefined)}
      />
    )

    const input = screen.getByLabelText('搜索门诊患者')
    await user.type(input, '李翠华')
    expect(onSearchChange).not.toHaveBeenCalled()
    expect(screen.queryByText('李翠华')).not.toBeInTheDocument()

    await user.type(input, '{Enter}')
    expect(onSearchChange).toHaveBeenCalledWith('李翠华')
    expect(screen.getByText('李翠华')).toBeInTheDocument()
    expect(screen.queryByText('张建国')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('共 1 条')

    await user.click(screen.getByRole('button', { name: '清除搜索' }))
    expect(onSearchChange).toHaveBeenLastCalledWith('')
    expect(screen.getByText('张建国')).toBeInTheDocument()
  })

  it('treats the query button as refresh when nothing is typed', async () => {
    const user = userEvent.setup()
    const onRefresh = vi.fn()
    render(
      <DedicatedWaitingWorkspace
        items={enhanceQueueList([mockItem1])}
        clinicalContext={{ organization: { id: 'org-1', name: '社区卫生中心' }, department: { id: 'dept-1', name: '全科医疗科' } } as ClinicalContext}
        canEdit
        busy={false}
        onEnter={vi.fn()}
        onView={vi.fn()}
        onRefresh={onRefresh}
        onCallItem={vi.fn().mockResolvedValue(undefined)}
        onMissItem={vi.fn().mockResolvedValue(undefined)}
        onRequeueItem={vi.fn().mockResolvedValue(undefined)}
      />
    )
    const query = screen.getByRole('button', { name: '查询' })
    expect(query).toBeEnabled()
    await user.click(query)
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it('hides calling controls and enters directly when queue calling is disabled', async () => {
    const user = userEvent.setup()
    const enterSpy = vi.fn()
    const calledItem = enhanceQueueItem({ ...mockItem1, status: 'CALLED', callCount: 1 })
    render(
      <DedicatedWaitingWorkspace
        items={[calledItem, enhanceQueueItem(mockItem2)]}
        clinicalContext={{ organization: { id: 'org-1', name: '社区卫生中心' }, department: { id: 'dept-1', name: '全科医疗科' } } as ClinicalContext}
        canEdit
        busy={false}
        callingEnabled={false}
        onEnter={enterSpy}
        onView={vi.fn()}
        onRefresh={vi.fn()}
        onCallItem={vi.fn().mockResolvedValue(undefined)}
        onMissItem={vi.fn().mockResolvedValue(undefined)}
        onRequeueItem={vi.fn().mockResolvedValue(undefined)}
      />
    )

    expect(screen.queryByRole('region', { name: '门诊全局叫号控制中枢' })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /过号/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^(呼叫|重呼) / })).not.toBeInTheDocument()
    expect(screen.queryByText(/叫号 \d+ 次/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '接诊 李翠华' }))
    expect(enterSpy).toHaveBeenCalledTimes(1)
  })

  it('renders called count badge in header badge group instead of stretching ticket column', () => {
    const calledItem = enhanceQueueItem({
      ...mockItem1,
      status: 'CALLED',
      callCount: 2,
    })

    const { container } = render(
      <DedicatedWaitingWorkspace
        items={[calledItem]}
        clinicalContext={{ organization: { id: 'org-1', name: '社区卫生中心' }, department: { id: 'dept-1', name: '全科医疗科' } } as ClinicalContext}
        canEdit
        busy={false}
        onEnter={vi.fn()}
        onView={vi.fn()}
        onRefresh={vi.fn()}
        onCallItem={vi.fn().mockResolvedValue(undefined)}
        onMissItem={vi.fn().mockResolvedValue(undefined)}
        onRequeueItem={vi.fn().mockResolvedValue(undefined)}
      />
    )

    // Check that called count pill badge exists in card-badge-group
    const calledBadge = screen.getByText('叫号 2 次')
    expect(calledBadge).toBeInTheDocument()
    expect(calledBadge).toHaveClass('category-pill--called')

    // Confirm that ticket column only contains ticketNo (no seq, no called-count)
    const ticketCol = container.querySelector('.waiting-card__ticket-col')
    expect(ticketCol).toBeInTheDocument()
    expect(ticketCol?.querySelector('.waiting-card__called-count')).toBeNull()
    expect(ticketCol?.textContent).toContain('A001')
    expect(ticketCol?.textContent).not.toContain('第 1 号')
    expect(ticketCol?.textContent).not.toContain('叫号')
  })

  it('shows completed encounters in a read-only completed tab', async () => {
    const user = userEvent.setup()
    const completedItem = enhanceQueueItem({
      ...mockItem1,
      status: 'COMPLETED',
      clinicianName: '李医生',
      completedAt: '2026-09-05T09:30:00Z',
    })
    const viewSpy = vi.fn()

    render(
      <DedicatedWaitingWorkspace
        items={[completedItem]}
        clinicalContext={{ organization: { id: 'org-1', name: '社区卫生中心' }, department: { id: 'dept-1', name: '全科医疗科' } } as ClinicalContext}
        canEdit
        busy={false}
        onEnter={vi.fn()}
        onView={viewSpy}
        onRefresh={vi.fn()}
        onCallItem={vi.fn().mockResolvedValue(undefined)}
        onMissItem={vi.fn().mockResolvedValue(undefined)}
        onRequeueItem={vi.fn().mockResolvedValue(undefined)}
      />
    )

    expect(screen.queryByText('张建国')).not.toBeInTheDocument()
    await user.click(screen.getByText('已接诊'))
    expect(screen.getByText('张建国')).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '李医生' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /接诊 张建国/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /呼叫 张建国/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /查看画像 张建国/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '查看病历 张建国' }))
    expect(viewSpy).toHaveBeenCalledWith(completedItem)
  })

  it('only shows loading state on the clicked patient button while disabling other rows', () => {
    const enhanced = enhanceQueueList([mockItem1, mockItem2, mockItem3])

    const { rerender } = render(
      <DedicatedWaitingWorkspace
        items={enhanced}
        clinicalContext={{ organization: { id: 'org-1', name: '社区卫生中心' }, department: { id: 'dept-1', name: '全科医疗科' } } as ClinicalContext}
        canEdit
        busy={true}
        activeItemKey={mockItem1.registrationId}
        onEnter={vi.fn()}
        onView={vi.fn()}
        onRefresh={vi.fn()}
        onCallItem={vi.fn().mockResolvedValue(undefined)}
        onMissItem={vi.fn().mockResolvedValue(undefined)}
        onRequeueItem={vi.fn().mockResolvedValue(undefined)}
      />
    )

    const btn1 = screen.getByRole('button', { name: `接诊 ${mockItem1.residentName}` })
    const btn2 = screen.getByRole('button', { name: `接诊 ${mockItem2.residentName}` })
    const btn3 = screen.getByRole('button', { name: `接诊 ${mockItem3.residentName}` })

    expect(btn1).toHaveClass('is-busy')
    expect(btn1).toHaveAttribute('aria-busy', 'true')

    expect(btn2).not.toHaveClass('is-busy')
    expect(btn2).not.toHaveAttribute('aria-busy')
    expect(btn2).toBeDisabled()

    expect(btn3).not.toHaveClass('is-busy')
    expect(btn3).not.toHaveAttribute('aria-busy')
    expect(btn3).toBeDisabled()

    rerender(
      <DedicatedWaitingWorkspace
        items={enhanced}
        clinicalContext={{ organization: { id: 'org-1', name: '社区卫生中心' }, department: { id: 'dept-1', name: '全科医疗科' } } as ClinicalContext}
        canEdit
        busy={false}
        activeItemKey={null}
        onEnter={vi.fn()}
        onView={vi.fn()}
        onRefresh={vi.fn()}
        onCallItem={vi.fn().mockResolvedValue(undefined)}
        onMissItem={vi.fn().mockResolvedValue(undefined)}
        onRequeueItem={vi.fn().mockResolvedValue(undefined)}
      />
    )

    expect(btn1).not.toHaveClass('is-busy')
    expect(btn1).toBeEnabled()
    expect(btn2).not.toHaveClass('is-busy')
    expect(btn2).toBeEnabled()
    expect(btn3).not.toHaveClass('is-busy')
    expect(btn3).toBeEnabled()
  })

  it('passes api to PreEncounterBriefingCard and opens briefing modal upon clicking briefing button', async () => {
    const user = userEvent.setup()
    const enhanced = enhanceQueueList([mockItem1])
    const mockTriage = vi.fn().mockResolvedValue({
      systolic: 125,
      diastolic: 80,
      temperature: 36.6,
      pulseRate: 72,
    })
    const api = {
      outpatientTriage: { getByEncounter: mockTriage },
      residents: { allergies: vi.fn().mockResolvedValue([]) },
      encounters: { byResident: vi.fn().mockResolvedValue([]) },
    } as unknown as RhnApi

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <DedicatedWaitingWorkspace
          items={enhanced}
          clinicalContext={{ organization: { id: 'org-1', name: '社区卫生中心' }, department: { id: 'dept-1', name: '全科医疗科' } } as ClinicalContext}
          canEdit
          busy={false}
          api={api}
          onEnter={vi.fn()}
          onView={vi.fn()}
          onRefresh={vi.fn()}
          onCallItem={vi.fn().mockResolvedValue(undefined)}
          onMissItem={vi.fn().mockResolvedValue(undefined)}
          onRequeueItem={vi.fn().mockResolvedValue(undefined)}
        />
      </QueryClientProvider>
    )

    const briefingBtn = screen.getByRole('button', { name: `查看画像 ${mockItem1.residentName}` })
    await user.click(briefingBtn)

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await waitFor(() => {
      expect(mockTriage).toHaveBeenCalledWith(mockItem1.encounterId)
    })
    expect(await screen.findByText('125/80')).toBeInTheDocument()
  })
})

describe('AI Pre-consultation data boundary in DoctorWorkstation', () => {
  it('does not expose or apply an AI draft when the queue has no pre-consultation source', async () => {
    const user = userEvent.setup()
    const mockResident: Resident = {
      id: 'res-1',
      fullName: '张建国',
      gender: '1',
      birthDate: '1975-06-15',
      healthRecordNo: 'HR001',
      status: 'ACTIVE',
    } as unknown as Resident

    const mockEncounter: Encounter = {
      id: 'enc-1',
      encounterNo: 'ENC001',
      residentId: 'res-1',
      status: 'REGISTERED',
      visitType: 'GENERAL',
      chiefComplaint: '',
      presentIllness: '',
      medicalHistory: '',
      physicalExam: '',
      treatmentPlan: '',
      diagnoses: [],
    } as unknown as Encounter

    const api = {
      clinicalAi: {
        capabilities: vi.fn().mockResolvedValue({ available: false, mode: 'DISABLED', provider: 'test', features: [] }),
        history: vi.fn().mockResolvedValue([]),
        recommendPlans: vi.fn().mockResolvedValue([]),
      },
      clinicalSafety: {
        vitalSignRules: vi.fn().mockResolvedValue({ rules: [] }),
      },
      scheduling: {
        receptionQueue: vi.fn().mockResolvedValue([mockItem1]),
      },
      outpatientReferrals: { inbox: vi.fn().mockResolvedValue([]) },
      residents: {
        get: vi.fn().mockResolvedValue(mockResident),
        allergies: vi.fn().mockResolvedValue([]),
        conditions: vi.fn().mockResolvedValue([]),
        medications: vi.fn().mockResolvedValue([]),
      },
      encounters: {
        byResident: vi.fn().mockResolvedValue([mockEncounter]),
        start: vi.fn().mockResolvedValue({ ...mockEncounter, status: 'IN_PROGRESS' }),
        complete: vi.fn(),
        suspend: vi.fn(),
        resume: vi.fn(),
      },
      clinicalDocuments: {
        byEncounter: vi.fn().mockResolvedValue([]),
        activeTemplates: vi.fn().mockResolvedValue([]),
      },
      outpatientNoteForms: { list: vi.fn().mockResolvedValue([]) },
      outpatientNoteTemplates: { list: vi.fn().mockResolvedValue([]), use: vi.fn() },
      unifiedOrders: { list: vi.fn().mockResolvedValue([]), serviceDefinitions: vi.fn().mockResolvedValue([]) },
      prescriptions: { byEncounter: vi.fn().mockResolvedValue([]) },
      treatmentTasks: { byEncounter: vi.fn().mockResolvedValue([]) },
      diagnostics: { byEncounter: vi.fn().mockResolvedValue([]) },
      followUp: { byEncounter: vi.fn().mockResolvedValue([]) },
      dictionaries: { systemEnum: vi.fn().mockResolvedValue({ code: 'TEST', name: '测试', items: [] }) },
    } as unknown as RhnApi

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/outpatient/reception']}>
          <DoctorWorkstation api={api} clinicalContext={{ organization: { id: 'org-1', name: '基层中心' }, department: { id: 'dept-1', name: '全科医疗科' } } as ClinicalContext} canEdit />
        </MemoryRouter>
      </QueryClientProvider>
    )

    // Click "接诊 张建国"
    await user.click(await screen.findByRole('button', { name: '接诊 张建国' }))

    expect(await screen.findByPlaceholderText('症状、持续时间及本次就诊原因')).toBeInTheDocument()
    expect(screen.queryByText(/AI 预问诊已提炼主诉与现病史草稿/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /一键采纳预问诊草稿/ })).not.toBeInTheDocument()
    expect((screen.getByPlaceholderText('症状、持续时间及本次就诊原因') as HTMLTextAreaElement).value).toBe('')
    expect((screen.getByPlaceholderText('起病、演变、伴随症状及诊治经过') as HTMLTextAreaElement).value).toBe('')
  })
})
