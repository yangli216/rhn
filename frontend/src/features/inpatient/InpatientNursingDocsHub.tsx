import { useEffect, useState } from 'react'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import type { RhnApi } from '../../shared/rhnApi'
import { ListItemButton, SelectableList, Tabs } from '../../shared/ui'
import { InpatientNursingWorkspace } from './InpatientNursingWorkspace'
import { InpatientTemperatureChartPanel } from './InpatientTemperatureChart'
import './inpatient-nursing.css'

type NursingDocKey = 'temperature' | 'record' | 'assessment'

const NURSING_DOC_ITEMS: ReadonlyArray<{ key: NursingDocKey; title: string; meta: string }> = [
  { key: 'temperature', title: '成人体温单', meta: '三测单与生命体征' },
  { key: 'record', title: '一般护理记录单', meta: '纸质表格与出入量' },
  { key: 'assessment', title: '入院与再评估', meta: '跌倒/压疮/自理' },
]

function nursingDocTitle(key: NursingDocKey): string {
  return NURSING_DOC_ITEMS.find((item) => item.key === key)?.title ?? ''
}

/**
 * 护理文书联合阅览工作壳（左侧目录树 + 右侧多文书 Tab）：
 * 默认供住院医生只读查阅患者体温单、纸质一般护理记录单及入院评估。
 */
export function InpatientNursingDocsHub({ api, episode, organizationName, readOnly = true }: {
  api: RhnApi
  episode: InpatientEpisode
  organizationName?: string
  readOnly?: boolean
}) {
  const [openDocs, setOpenDocs] = useState<NursingDocKey[]>(['temperature', 'record'])
  const [activeDoc, setActiveDoc] = useState<NursingDocKey>('temperature')

  useEffect(() => {
    setOpenDocs(['temperature', 'record'])
    setActiveDoc('temperature')
  }, [episode.id])

  const openDocument = (key: NursingDocKey) => {
    setOpenDocs((current) => (current.includes(key) ? current : [...current, key]))
    setActiveDoc(key)
  }

  return <div className="inpatient-nursing-hub" aria-label="护理文书只读阅览">
    <aside className="inpatient-nursing-tree" aria-label="护理文书目录">
      <div className="inpatient-nursing-tree__group">
        <strong className="inpatient-nursing-tree__heading">护理文书目录</strong>
        <SelectableList label="护理文书目录列表">
          {NURSING_DOC_ITEMS.map((item) => (
            <ListItemButton key={item.key} selected={activeDoc === item.key} onSelect={() => openDocument(item.key)}
              title={item.title} meta={item.meta} />
          ))}
        </SelectableList>
      </div>
    </aside>
    <div className="inpatient-nursing-hub__main">
      <div className="inpatient-nursing-hub__tabs">
        <Tabs<NursingDocKey>
          value={activeDoc}
          onChange={setActiveDoc}
          label="护理文书页签"
          variant="line"
          items={openDocs.map((key) => ({
            value: key,
            label: nursingDocTitle(key),
            panelId: `nursing-doc-panel-${key}`,
          }))}
        />
      </div>
      <div className="inpatient-nursing-hub__body" id={`nursing-doc-panel-${activeDoc}`}>
        {activeDoc === 'temperature' && (
          <InpatientTemperatureChartPanel
            api={api}
            episode={episode}
            organizationName={organizationName}
            readOnly={readOnly}
          />
        )}
        {activeDoc === 'record' && (
          <InpatientNursingWorkspace
            api={api}
            episode={episode}
            organizationName={organizationName}
            readOnly={readOnly}
            initialTab="RECORD"
            hideDirectory
          />
        )}
        {activeDoc === 'assessment' && (
          <InpatientNursingWorkspace
            api={api}
            episode={episode}
            organizationName={organizationName}
            readOnly={readOnly}
            initialTab="ASSESSMENT"
            hideDirectory
          />
        )}
      </div>
    </div>
  </div>
}
