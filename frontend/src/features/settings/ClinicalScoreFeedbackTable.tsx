import type { ClinicalScoreFeedback } from '../../shared/api/clinicalAiApi'
import { clinicalScoreShortNames, noAnticoagulationReasonLabel } from '../../shared/presentation/clinicalScores'
import { labelOf, observationTime } from '../../shared/presentation/decisionObservation'
import { CellStack, DataTable, TableShell, tableCellClass } from '../../shared/ui'

interface SnapshotItem { key?: string; label?: string; source?: { type?: string; detail?: string } | null }
interface SnapshotCard { calculator?: string; items?: SnapshotItem[] }

/** Item labels and sources come from the run snapshot (assessment cards); feedback only stores final values. */
function snapshotItems(answers: unknown) {
  const cards = Array.isArray(answers) ? answers as SnapshotCard[] : []
  return new Map(cards.map(card => [card.calculator ?? '',
    new Map((card.items ?? []).map(item => [item.key ?? '', item]))]))
}

function valueText(value: unknown) {
  return value === true ? '有' : value === false ? '无' : typeof value === 'number' ? String(value) : '待确认'
}

export function ClinicalScoreFeedbackTable({ feedback, answers }: { feedback: ClinicalScoreFeedback[]; answers: unknown }) {
  const snapshot = snapshotItems(answers)
  return <TableShell scrollLabel="临床评分医生确认">
    <DataTable aria-label="临床评分医生确认">
      <thead><tr><th>时间／医生</th><th>量表</th><th>最终条目（值 · 来源）</th><th>医生修改</th>
        <th className={tableCellClass('numeric')}>最终分值</th><th className={tableCellClass('status')}>写入病历</th><th>未抗凝原因</th></tr></thead>
      <tbody>{feedback.map(item => {
        const items = snapshot.get(item.calculator ?? '')
        const label = (key: string) => items?.get(key)?.label ?? key
        return <tr key={item.id}>
          <td><CellStack primary={observationTime(item.time)} secondary={item.actor} /></td>
          <td>{labelOf(clinicalScoreShortNames, item.calculator)}</td>
          <td>{Object.entries(item.finalItems ?? {}).map(([key, value]) => {
            const source = items?.get(key)?.source
            const origin = source?.detail ?? ''
            return <div key={key}>{origin ? `${label(key)}：${valueText(value)} · ${origin}` : `${label(key)}：${valueText(value)}`}</div>
          })}</td>
          <td>{item.modifiedItems?.length ? item.modifiedItems.map(label).join('、') : '无'}</td>
          <td className={tableCellClass('numeric')}>{item.finalScore ?? '—'}</td>
          <td className={tableCellClass('status')}>{item.writtenToRecord ? '是' : '否'}</td>
          <td>{item.noAnticoagulationReason
            ? <CellStack primary={noAnticoagulationReasonLabel(item.noAnticoagulationReason)} secondary={item.reasonNote || undefined} />
            : '—'}</td>
        </tr>
      })}</tbody>
    </DataTable>
  </TableShell>
}
