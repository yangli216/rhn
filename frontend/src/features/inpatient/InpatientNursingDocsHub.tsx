import { useEffect, useState } from 'react'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import type { RhnApi } from '../../shared/rhnApi'
import { ListItemButton, SelectableList, Tabs } from '../../shared/ui'
import { InpatientNursingWorkspace } from './InpatientNursingWorkspace'
import { InpatientTemperatureChartPanel } from './InpatientTemperatureChart'
import './inpatient-nursing.css'

type NursingDocKey = 'TEMPERATURE' | 'RECORD' | 'ASSESSMENT'

const DOC_LABELS: Record<NursingDocKey, string> = {
  TEMPERATURE: '成人体温单',
  RECORD: '一般护理记录单',
  ASSESSMENT: '入院与再评估',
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
  const [openDocs, setOpenDocs] = useState<NursingDocKey[]>(['TEMPERATURE', 'RECORD'])
  const [activeDoc, setActiveDoc] = useState<NursingDocKey>('TEMPERATURE')

  useEffect(() => {
    setOpenDocs(['TEMPERATURE', 'RECORD'])
    setActiveDoc('TEMPERATURE')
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
          <ListItemButton selected={activeDoc === 'TEMPERATURE'} onSelect={() => openDocument('TEMPERATURE')}
            title="成人体温单" meta="三测单与生命体征" />
          <ListItemButton selected={activeDoc === 'RECORD'} onSelect={() => openDocument('RECORD')}
            title="一般护理记录单" meta="纸质表格与出入量" />
          <ListItemButton selected={activeDoc === 'ASSESSMENT'} onSelect={() => openDocument('ASSESSMENT')}
            title="入院与再评估" meta="跌倒/压疮/自理" />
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
            label: DOC_LABELS[key],
            panelId: `nursing-doc-panel-${key.toLowerCase()}`,
          }))}
        />
      </div>
      <div className="inpatient-nursing-hub__body" id={`nursing-doc-panel-${activeDoc.toLowerCase()}`}>
        {activeDoc === 'TEMPERATURE' && (
          <InpatientTemperatureChartPanel
            api={api}
            episode={episode}
            organizationName={organizationName}
            readOnly={readOnly}
          />
        )}
        {activeDoc === 'RECORD' && (
          <InpatientNursingWorkspace
            api={api}
            episode={episode}
            organizationName={organizationName}
            readOnly={readOnly}
            initialTab="RECORD"
            hideDirectory
          />
        )}
        {activeDoc === 'ASSESSMENT' && (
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
