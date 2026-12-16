export interface ClinicalTempChartPatientInfo {
  patientId: string
  name: string
  organizationName?: string
  gender?: string
  age?: string
  department: string
  bedNo: string
  admissionNo: string
  admissionDate: string
  admissionTime?: string
}

export interface ClinicalTempChartVital {
  time: string
  temp?: number
  tempType?: 'axillary' | 'oral' | 'rectal'
  coolingTemp?: number
  pulse?: number
  heartRate?: number
  respiration?: number | string
  event?: string
}

export interface ClinicalTempChartDailyRecord {
  bloodPressure?: string
  oxygenSaturation?: string
  weight?: string
  totalInput?: string
  totalOutput?: string
  [key: string]: string | number | undefined
}

export interface ClinicalTempChartData {
  patientInfo: ClinicalTempChartPatientInfo
  config: {
    timeAxisType: '2-6-10' | '3-7-11' | '4-8-12'
    startDate: string
    currentWeek?: number
  }
  vitals: ClinicalTempChartVital[]
  dailyRecords: Record<string, ClinicalTempChartDailyRecord>
}

export interface ClinicalTempChartBottomField {
  id: string
  name: string
  type: 'bp' | 'text'
}

export interface ClinicalTempChartOptions {
  showWeekControls?: boolean
  onWeekChange?: (weekNum: number) => void
  onPointClick?: (pointData: unknown) => void
  onPointHover?: (pointData: unknown, event: Event) => void
  onRenderSuccess?: (instance: ClinicalTempChart, metadata: unknown) => void
  onPrintBefore?: (instance: ClinicalTempChart) => void
  onPrintAfter?: (instance: ClinicalTempChart) => void
  theme?: Partial<{
    primaryColor: string
    dangerColor: string
    textColor: string
    gridLineThinColor: string
    gridLineThickColor: string
    gridLineDayColor: string
    tempColor: string
    pulseColor: string
  }>
}

declare class ClinicalTempChart {
  constructor(container: HTMLElement, options?: ClinicalTempChartOptions)
  update(patient: ClinicalTempChartData, bottomFields?: ClinicalTempChartBottomField[]): void
  print(): void
  exportSVG(filename?: string): void
  exportPNG(filename?: string): Promise<string>
  destroy(): void
}

export default ClinicalTempChart
