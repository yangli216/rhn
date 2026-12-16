import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, renderHook, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { InpatientEpisode, InpatientStationPatientSummary } from '../../shared/api/inpatientApi'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { RhnApi } from '../../shared/rhnApi'
import {
  InpatientStationPatientWorkspace,
  PatientContextBar,
  useInpatientStationSummaries,
} from './InpatientStationShared'

const context = {
  organization: { id: 'org-1', name: '仁和医院' },
  department: { id: 'dept-1', name: '呼吸内科' },
} as ClinicalContext

const episodes: InpatientEpisode[] = [
  {
    id: 'ep-1',
    revision: 1,
    episodeNo: 'ZY20261201',
    status: 'ADMITTED',
    residentId: 'res-1',
    residentName: '张三',
    healthRecordNo: 'HR0001',
    gender: '1',
    genderText: '男',
    birthDate: '1960-05-01',
    organizationId: 'org-1',
    departmentId: 'dept-1',
    departmentName: '综合病区',
    encounterId: 'enc-1',
    encounterNo: 'ENC001',
    wardName: '一病区',
    roomName: '101室',
    bedNo: '01床',
    conditionCode: 'URGENT',
    nursingLevelCodeText: '一级护理',
    paymentMethodCodeText: '居民医保',
    dietCodeText: '低盐低脂',
    primaryPractitionerName: '王医生',
    admittedAt: '2026-12-10T08:00:00+08:00',
  },
  {
    id: 'ep-2',
    revision: 1,
    episodeNo: 'ZY20261202',
    status: 'ADMITTED',
    residentId: 'res-2',
    residentName: '李四',
    healthRecordNo: 'HR0002',
    gender: '2',
    genderText: '女',
    birthDate: '1978-08-10',
    organizationId: 'org-1',
    departmentId: 'dept-1',
    departmentName: '综合病区',
    encounterId: 'enc-2',
    encounterNo: 'ENC002',
    wardName: '一病区',
    bedNo: '02床',
    primaryPractitionerName: '陈医生',
    admittedAt: '2026-12-12T09:00:00+08:00',
  },
]

const summaries = new Map<string, InpatientStationPatientSummary>([
  ['ep-1', {
    episodeId: 'ep-1',
    encounterId: 'enc-1',
    residentId: 'res-1',
    residentPhone: '13800138000',
    responsibleNurseId: 'nurse-1',
    responsibleNurseName: '刘护士',
    primaryDiagnosisCode: 'J44.900',
    primaryDiagnosisDisplay: '慢性阻塞性肺疾病',
    allergyStatus: 'ALLERGY',
    allergySubstances: ['青霉素', '头孢曲松'],
    fallRiskLevel: 'HIGH',
    pressureInjuryRiskLevel: 'LOW',
    riskFlags: ['跌倒高风险'],
    depositAmount: 1000,
    totalChargeAmount: 1450,
    balanceAmount: -450,
    arrears: true,
    latestWeightKg: 66.5,
    draftOrderCount: 3,
    pendingVerificationOrderCount: 2,
    pendingTaskCount: 4,
    overdueTaskCount: 1,
  }],
  ['ep-2', {
    episodeId: 'ep-2',
    encounterId: 'enc-2',
    residentId: 'res-2',
    allergyStatus: 'NO_KNOWN',
    allergySubstances: [],
    riskFlags: [],
    depositAmount: 3000,
    totalChargeAmount: 600,
    balanceAmount: 2400,
    arrears: false,
    draftOrderCount: 0,
    pendingVerificationOrderCount: 0,
    pendingTaskCount: 0,
    overdueTaskCount: 0,
  }],
])

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('住院工作站双行患者条与角色速切栏', () => {
  it('renders two-line patient context bar with diagnosis, specific drug allergies, risks and arrears', () => {
    wrap(<PatientContextBar episode={episodes[0]} summary={summaries.get('ep-1')} onBack={vi.fn()} />)

    expect(screen.getByText('慢性阻塞性肺疾病')).toBeInTheDocument()
    expect(screen.getByText('过敏：青霉素、头孢曲松')).toBeInTheDocument()
    expect(screen.getByText('跌倒高风险')).toBeInTheDocument()

    const strip = screen.getByLabelText('住院管理与财务摘要')
    expect(strip).toHaveTextContent('ZY20261201')
    expect(strip).toHaveTextContent('HR0001')
    expect(strip).toHaveTextContent('王医生')
    expect(strip).toHaveTextContent('刘护士')
    expect(strip).toHaveTextContent('13800138000')
    expect(strip).toHaveTextContent('低盐低脂')
    expect(strip).toHaveTextContent('66.5kg')
    expect(strip).toHaveTextContent('预交 ¥1,000.00')
    expect(strip).toHaveTextContent('总费 ¥1,450.00')
    expect(strip).toHaveTextContent('余额 -¥450.00')
    expect(strip).toHaveTextContent('欠费')
  })

  it('highlights patients needing verification in nurse station rail and shows footer summary', () => {
    const { container } = wrap(
      <InpatientStationPatientWorkspace
        title="病区护士站"
        episodes={episodes}
        selected={episodes[0]}
        selectedId="ep-1"
        keyword=""
        loading={false}
        stationRole="NURSE"
        summariesByEpisode={summaries}
        onKeywordChange={vi.fn()}
        onSearch={vi.fn()}
        onSelect={vi.fn()}
        onBack={vi.fn()}
      >
        <div>工作区内容</div>
      </InpatientStationPatientWorkspace>,
    )

    expect(container.querySelectorAll('.inpatient-rail-entry.is-attention')).toHaveLength(1)
    expect(screen.getByText('待复核 2')).toBeInTheDocument()
    expect(screen.getByText('逾期 1')).toBeInTheDocument()
    const footer = screen.getByLabelText('病区速切提醒汇总')
    expect(footer).toHaveTextContent('待复核 1 人')
    expect(footer).toHaveTextContent('逾期 1 人')
  })

  it('shows draft count and arrears badges in doctor station rail', () => {
    wrap(
      <InpatientStationPatientWorkspace
        title="住院医生站"
        episodes={episodes}
        selected={episodes[1]}
        selectedId="ep-2"
        keyword=""
        loading={false}
        stationRole="DOCTOR"
        summariesByEpisode={summaries}
        onKeywordChange={vi.fn()}
        onSearch={vi.fn()}
        onSelect={vi.fn()}
        onBack={vi.fn()}
      >
        <div>工作区内容</div>
      </InpatientStationPatientWorkspace>,
    )

    expect(screen.getByText('草稿 3')).toBeInTheDocument()
    expect(screen.getByText('欠费')).toBeInTheDocument()
    const footer = screen.getByLabelText('病区速切提醒汇总')
    expect(footer).toHaveTextContent('待签署 1 人')
    expect(footer).toHaveTextContent('欠费 1 人')
  })

  it('degrades gracefully when stationSummaries endpoint fails or is omitted', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const api = {
      inpatient: {
        stationSummaries: vi.fn().mockRejectedValue(new Error('500')),
      },
    } as unknown as RhnApi

    const { result } = renderHook(
      () => useInpatientStationSummaries(api, context),
      {
        wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
      },
    )

    await waitFor(() => expect(api.inpatient.stationSummaries).toHaveBeenCalledWith('ACTIVE'))
    expect(result.current.size).toBe(0)
  })
})
