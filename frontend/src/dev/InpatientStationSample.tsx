import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { inpatientSystemEnumSample, inpatientSystemEnumSampleName } from './inpatientSystemEnumSamples'
import { useFontSizePreference } from '../shared/preferences/useFontSizePreference'
import type { InpatientEpisode } from '../shared/api/inpatientApi'
import { InpatientPatientPool, InpatientStationPatientWorkspace, InpatientStationTabPanel } from '../features/inpatient/InpatientStationShared'
import { Button, DescriptionList, Tabs } from '../shared/ui'

// 虚构数据:覆盖危重/急症/一般、不同护理级别与付费方式,供住院站点外壳截图基线使用。
const episode = (index: number, patch: Partial<InpatientEpisode>): InpatientEpisode => ({
  id: `ep-${index}`, revision: 1, episodeNo: `ZY2026100${index}`, status: 'ADMITTED', residentId: `res-${index}`,
  residentName: `示例患者${index}`, healthRecordNo: `HR00${index}`, gender: '1', genderText: '男', birthDate: '1962-04-12',
  organizationId: 'org-1', departmentId: 'dept-1', departmentName: '内科', encounterId: `enc-${index}`, encounterNo: `E00${index}`,
  wardId: 'w1', wardName: '内科一病区', roomName: '301', bedNo: `${index}床`, admissionReason: '胸闷气促3天',
  conditionCode: 'GENERAL', paymentMethodCode: 'BASIC_MEDICAL_INSURANCE', nursingLevelCode: 'LEVEL_II',
  admittedAt: '2026-10-26T09:30:00+08:00', ...patch,
} as InpatientEpisode)

/** 模拟服务端翻译的 xxxText 字段与入院病情系统枚举缓存。 */
const withTexts = (value: InpatientEpisode): InpatientEpisode => ({ ...value, statusText: '在院',
  paymentMethodCodeText: inpatientSystemEnumSampleName('VIS_INPATIENT_PAYMENT_METHOD', value.paymentMethodCode),
  nursingLevelCodeText: inpatientSystemEnumSampleName('VIS_INPATIENT_NURSING_LEVEL', value.nursingLevelCode) })
const sampleQueryClient = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(['system-enum', 'VIS_INPATIENT_CONDITION'], inpatientSystemEnumSample('VIS_INPATIENT_CONDITION'))
  return client
}

const episodes: InpatientEpisode[] = [
  episode(1, { residentName: '张建国', conditionCode: 'CRITICAL', nursingLevelCode: 'SPECIAL' }),
  episode(2, { residentName: '李翠华', gender: '2', genderText: '女', birthDate: '1975-08-20', nursingLevelCode: 'LEVEL_I', conditionCode: 'URGENT' }),
  episode(3, { residentName: '王振华', paymentMethodCode: 'SELF_PAY' }),
  episode(4, { residentName: '赵秀兰', gender: '2', genderText: '女', birthDate: '1950-01-05', nursingLevelCode: 'LEVEL_III' }),
  episode(5, { residentName: '陈海涛', birthDate: '1988-11-02', admissionReason: '' }),
  episode(6, { residentName: '周玉梅', gender: '2', genderText: '女', bedNo: undefined }),
].map(withTexts)

/** 住院站点外壳演示页:只渲染外壳与上下文条,回调为空操作。?view=workspace 显示选中患者后的工作区。 */
export function InpatientStationSample() {
  useFontSizePreference()
  const [client] = useState(sampleQueryClient)
  const [keyword, setKeyword] = useState('')
  const [selectedId, setSelectedId] = useState('ep-2')
  const [area, setArea] = useState('ORDERS')
  const view = new URLSearchParams(location.search).get('view')
  const noop = () => undefined
  const selected = episodes.find(value => value.id === selectedId) ?? episodes[0]
  return <main className="waiting-sample"><QueryClientProvider client={client}>
    {view === 'workspace'
      ? <InpatientStationPatientWorkspace title="住院医生站" eyebrow="住院医疗 · 临床工作区" episodes={episodes} selected={selected}
        selectedId={selectedId} keyword={keyword} loading={false} onKeywordChange={setKeyword} onSearch={event => event.preventDefault()}
        onSelect={setSelectedId} onBack={noop} actions={<Button size="sm" variant="secondary">办理出院</Button>}
        tabs={<Tabs value={area} onChange={setArea} label="住院医生工作区" variant="workspace" items={[
          { value: 'OVERVIEW', label: '患者概览', panelId: 'p1' }, { value: 'DIAGNOSES', label: '诊断', panelId: 'p2' },
          { value: 'ORDERS', label: '医嘱', panelId: 'p3' }, { value: 'RESULTS', label: '检查检验', panelId: 'p4' },
          { value: 'RECORDS', label: '住院病历', panelId: 'p5' }]} />}>
        <InpatientStationTabPanel id="p3"><DescriptionList columns={2} items={[{ label: '示例', value: '医嘱面板内容区(占位)' }]} /></InpatientStationTabPanel>
      </InpatientStationPatientWorkspace>
      : <InpatientPatientPool title="住院医生站" eyebrow="住院医疗 · 临床工作区" description="点击患者进入诊疗工作区;危急和重点护理患者优先标识。"
        episodes={episodes} keyword={keyword} loading={false} onKeywordChange={setKeyword} onSearch={event => event.preventDefault()} onSelect={noop} />}
  </QueryClientProvider></main>
}
