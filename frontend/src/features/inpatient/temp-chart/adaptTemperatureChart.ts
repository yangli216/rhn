import type {
  InpatientEpisode,
  InpatientTemperatureChart,
  InpatientTemperatureSite,
} from '../../../shared/api/inpatientApi'
import { isoToBusinessWallTime } from '../../../shared/businessTime'
import { genderLabel } from '../../../shared/format'
import { formatAge } from '../../../shared/utils/displayFormat'
import type {
  ClinicalTempChartBottomField,
  ClinicalTempChartDailyRecord,
  ClinicalTempChartData,
  ClinicalTempChartVital,
} from './clinicalTempChart'

export const RHN_TEMP_CHART_BOTTOM_FIELDS: ClinicalTempChartBottomField[] = [
  { id: 'bloodPressure', name: '血压 (mmHg)', type: 'bp' },
  { id: 'oxygenSaturation', name: 'SpO₂ (%)', type: 'text' },
  { id: 'weight', name: '体重 (kg)', type: 'text' },
  { id: 'totalInput', name: '入量 (ml)', type: 'text' },
  { id: 'totalOutput', name: '出量 (ml)', type: 'text' },
]

function mapTempType(site?: InpatientTemperatureSite): 'axillary' | 'oral' | 'rectal' {
  if (site === 'ORAL') return 'oral'
  if (site === 'RECTAL') return 'rectal'
  return 'axillary'
}

function toChartTime(iso: string) {
  const wall = isoToBusinessWallTime(iso)
  return `${wall.slice(0, 10)} ${wall.slice(11, 16)}`
}

export function adaptRhnTemperatureChart(
  chart: InpatientTemperatureChart,
  weekStart: string,
  episode?: InpatientEpisode,
  organizationName?: string,
): ClinicalTempChartData {
  const admittedWall = episode?.admittedAt ? isoToBusinessWallTime(episode.admittedAt) : `${weekStart}T08:00`
  const admissionDate = admittedWall.slice(0, 10)
  const admissionTime = admittedWall.slice(11, 16)

  const vitals: ClinicalTempChartVital[] = []
  const dailyRecords: Record<string, ClinicalTempChartDailyRecord> = {}
  const bpByDate = new Map<string, string[]>()

  const ensureDay = (date: string) => {
    if (!dailyRecords[date]) dailyRecords[date] = {}
    return dailyRecords[date]
  }

  for (const summary of chart.dailySummaries ?? []) {
    const rec = ensureDay(summary.date)
    if (summary.bloodPressure) rec.bloodPressure = summary.bloodPressure
    if (summary.oxygenSaturation != null) rec.oxygenSaturation = String(summary.oxygenSaturation)
    if (summary.bodyWeightKg != null) rec.weight = String(summary.bodyWeightKg)
    if (summary.intakeVolumeMl != null) rec.totalInput = String(summary.intakeVolumeMl)
    if (summary.outputVolumeMl != null) rec.totalOutput = String(summary.outputVolumeMl)
  }

  for (const obs of chart.observations ?? []) {
    const time = toChartTime(obs.observedAt)
    const date = time.slice(0, 10)
    const vital: ClinicalTempChartVital = { time }
    if (obs.temperatureCelsius != null) {
      vital.temp = obs.temperatureCelsius
      vital.tempType = mapTempType(obs.temperatureSite)
    }
    if (obs.coolingTemperatureCelsius != null) {
      vital.coolingTemp = obs.coolingTemperatureCelsius
    }
    if (obs.pulseRate != null) vital.pulse = obs.pulseRate
    if (obs.respiratoryRate != null) vital.respiration = obs.respiratoryRate
    if (vital.temp != null || vital.pulse != null || vital.respiration != null || vital.coolingTemp != null) {
      vitals.push(vital)
    }

    const rec = ensureDay(date)
    if (obs.systolicBloodPressure != null && obs.diastolicBloodPressure != null) {
      const pair = `${obs.systolicBloodPressure}/${obs.diastolicBloodPressure}`
      const list = bpByDate.get(date) ?? []
      list.push(pair)
      bpByDate.set(date, list)
      rec.bloodPressure = list.slice(-2).join('|')
    }
    if (obs.oxygenSaturation != null) rec.oxygenSaturation = String(obs.oxygenSaturation)
    if (obs.bodyWeightKg != null) rec.weight = String(obs.bodyWeightKg)
    if (obs.intakeVolumeMl != null) rec.totalInput = String(obs.intakeVolumeMl)
    if (obs.outputVolumeMl != null) rec.totalOutput = String(obs.outputVolumeMl)
  }

  for (const evt of chart.events ?? []) {
    vitals.push({
      time: toChartTime(evt.occurredAt),
      event: evt.displayText,
    })
  }

  const gender = episode ? (episode.genderText || genderLabel(episode.gender)) : undefined
  const age = episode?.birthDate ? formatAge(episode.birthDate) : undefined

  return {
    patientInfo: {
      patientId: episode?.residentId ?? chart.episodeId,
      name: episode?.residentName ?? '在院患者',
      organizationName: organizationName?.trim() || undefined,
      gender: gender && gender !== '未填写' ? gender : undefined,
      age: age && age !== '—' ? age : undefined,
      department: episode?.wardName ?? episode?.departmentName ?? '综合病区',
      bedNo: episode?.bedNo ?? '未分床',
      admissionNo: episode?.episodeNo ?? chart.episodeId,
      admissionDate,
      admissionTime,
    },
    config: {
      timeAxisType: '2-6-10',
      startDate: weekStart,
      currentWeek: 1,
    },
    vitals,
    dailyRecords,
  }
}
