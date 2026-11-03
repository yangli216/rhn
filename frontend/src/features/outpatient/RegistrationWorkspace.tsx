import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTabVisible } from '../../shared/hooks/focusLayout'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import type { ClinicalContext } from '../../shared/clinical/workContext'
import type { ChsPersonInfoResponse, RegistrationBillingIntent, Settlement } from '../../shared/api/billingApi'
import { systemEnumItemName, systemEnumItems, type SystemEnumDefinition } from '../../shared/api/dictionaryApi'
import type { Appointment } from '../../shared/api/appointmentsApi'
import type { CancelEncounterResult } from '../../shared/api/encountersApi'
import type { ResidentCoverageInput } from '../../shared/api/residentsApi'
import { SCHEDULING_SYSTEM_ENUM, type ReceptionQueueItem, type ScheduleDayPart, type ServiceSchedule } from '../../shared/api/schedulingApi'
import { age, formatDateTimeParts } from '../../shared/format'
import type { Encounter, Resident } from '../../shared/model'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { SettlementPaymentPanel, type SettlementPaymentCommand } from '../../shared/billing/SettlementPaymentPanel'
import { useCashierPaymentMethods } from '../../shared/billing/useCashierPaymentMethods'
import { CashierPanel } from '../../shared/billing/CashierPanel'
import { CashPaymentCalculator, PaymentAmountReadonlyRow, getCashPresets } from '../../shared/billing/CashPaymentCalculator'
import { PaymentMethodSelector } from '../../shared/billing/PaymentMethodSelector'
import { Alert, Button, DataTable, DatePicker, Dialog, DictionarySelect, SearchField, tableCellClass, EmptyState, FormField, Icon, type IconName, LoadingState, PageHeader, Panel, PanelHead,
  PatientIdentitySearch, type PatientIntakeChannel, type PatientIntakeMeta, SegmentedControl, Select, StatusBadge } from '../../shared/ui'
import { pinyinInitials } from '../../shared/ui/pinyinInitials'
import { parseChineseResidentId } from '../../shared/validation/businessValidation'
import { requireCoverageFacts } from '../../shared/validation/coverageFacts'
import { InsuranceInfoPopover, useRegistrationInsuranceSettlement, useRegistrationInsuranceTiming } from './registrationInsurance'
import { InsuranceMediaButtons, useInsuranceMediaReader, type InsuranceMediaRead } from '../../shared/billing/insuranceMedia'
import { printReceipt } from '../../shared/desktop/desktopPrintDelivery'
import '../../styles/features/scheduling-registration.css'
import { formatDateKey } from '../../shared/utils/dateRange'

export { getCashPresets }
export type { PatientIntakeChannel, PatientIntakeMeta }

const businessDate = (value = new Date()) => formatDateKey(value, 'Asia/Shanghai')

function clock(value: string, includeSeconds = false) {
  return formatDateTimeParts(new Date(value), { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit',
    second: includeSeconds ? '2-digit' : undefined, hour12: false })
}

function availableSchedules(schedules: ServiceSchedule[]) {
  return schedules.filter((item) => item.sdStatus === 'PUBLISHED' && item.availableCount > 0)
}

interface RegistrationSuccess {
  encounter: Encounter
  receipt?: ReceptionQueueItem
}

type ActiveMedicalCoverage = ResidentCoverageInput & { id: string }

const PINYIN_LOOKUP: Record<string, string[]> = {
  '全科': ['qk', 'qkmz', 'qkylk', 'quanke', 'general', 'gp'],
  '内科': ['nk', 'nkmz', 'neike', 'internal', 'im'],
  '心血管': ['xxg', 'xnk', 'xinxueguan'],
  '消化': ['xhnk', 'xiaohua'],
  '呼吸': ['hxnk', 'huxi'],
  '内分泌': ['nfm', 'neifenmi'],
  '外科': ['wk', 'wkmz', 'waike', 'surgery'],
  '普外': ['pwk', 'puwai'],
  '骨科': ['gk', 'guke', 'orthopedics'],
  '儿科': ['ek', 'erke', 'ekmz', 'pediatrics', 'er'],
  '妇产': ['fck', 'fuchan', 'obgyn'],
  '妇科': ['fk', 'fuke', 'gynecology'],
  '产科': ['ck', 'chanke', 'obstetrics'],
  '中医': ['zyk', 'zhongyi', 'tcm'],
  '针灸': ['zjtn', 'zhenjiu'],
  '推拿': ['tn', 'tuina'],
  '眼科': ['yk', 'yanke', 'eye'],
  '耳鼻喉': ['ebhk', 'erbihou', 'ent'],
  '口腔': ['kqk', 'kouqiang', 'dental'],
  '皮肤': ['pfk', 'pifu', 'derma'],
  '急诊': ['jzk', 'jizhen', 'emergency', 'er'],
  '发热': ['frmz', 'fare'],
  '康复': ['kfk', 'kangfu', 'rehab'],
}

const CLINIC_TYPE_OPTIONS: Array<{ key: string; label: string; icon?: IconName }> = [
  { key: 'ALL', label: '全部号源' },
  { key: 'REGULAR', label: '普通门诊' },
  { key: 'EXPERT', label: '专家/名医号' },
]

export function getSmartDayPart(schedules: ServiceSchedule[], now = Date.now()): 'ALL' | ScheduleDayPart {
  const currentDayParts = new Set(availableSchedules(schedules)
    .filter((item) => Date.parse(item.startAt) <= now && now < Date.parse(item.endAt))
    .map((item) => item.sdDayPart))
  return currentDayParts.size === 1 ? [...currentDayParts][0] : 'ALL'
}

function isExpertSchedule(item?: ServiceSchedule) {
  if (!item) return false
  const text = (item.serviceName + ' ' + (item.practitionerName ?? '') + ' ' + (item.serviceCode ?? '')).toLowerCase()
  return text.includes('专家') || text.includes('名医') || text.includes('名老中医')
    || text.includes('主任医师') || text.includes('副主任医师') || text.includes('tcm-exp') || text.includes('im-exp')
}

function getClinicTypeBadge(item: ServiceSchedule) {
  const text = (item.serviceName + ' ' + (item.practitionerName ?? '') + ' ' + (item.serviceCode ?? '')).toLowerCase()
  if (text.includes('名老中医') || text.includes('名医')) return { label: '名老中医', tone: 'gold' as const }
  if (text.includes('主任医师') || text.includes('专家')) return { label: '专家门诊', tone: 'expert' as const }
  if (text.includes('副主任医师')) return { label: '副高专家', tone: 'expert' as const }
  return { label: '普通门诊', tone: 'regular' as const }
}

function getScheduleBaseFee(item?: ServiceSchedule, visitType?: string) {
  void visitType
  if (!item || !item.feeConfigured) return 0
  return item.registrationFee ?? 0
}

export function queueItemStatusLabel(
  item: ReceptionQueueItem | ReceptionQueueItem['status'] | string,
  receptionStatuses?: SystemEnumDefinition,
): string {
  const isObject = typeof item === 'object' && item !== null
  const status = isObject ? item.status : item
  const registrationStatus = isObject ? item.registrationStatus : undefined

  if (registrationStatus === 'CANCELLED' || status === 'CANCELLED') {
    return '已退号'
  }

  if (isObject && item.statusText) return item.statusText
  return receptionStatuses
    ? systemEnumItemName([receptionStatuses], SCHEDULING_SYSTEM_ENUM.receptionStatus, status)
    : status
}

export function queueItemStatusTone(
  item: ReceptionQueueItem | ReceptionQueueItem['status'] | string,
): 'info' | 'success' | 'warning' | 'danger' | 'neutral' {
  const isObject = typeof item === 'object' && item !== null
  const status = isObject ? item.status : item
  const registrationStatus = isObject ? item.registrationStatus : undefined

  if (registrationStatus === 'CANCELLED' || status === 'CANCELLED') return 'neutral'
  if (status === 'WAITING' || status === 'SUSPENDED' || status === 'MISSED') return 'warning'
  if (status === 'CALLED' || status === 'SERVING' || status === 'IN_PROGRESS') return 'info'
  if (status === 'COMPLETED') return 'success'
  return 'neutral'
}

function statusTone(item: ReceptionQueueItem | ReceptionQueueItem['status'] | string) {
  return queueItemStatusTone(item)
}

function statusLabel(
  item: ReceptionQueueItem | ReceptionQueueItem['status'] | string,
  receptionStatuses?: SystemEnumDefinition,
) {
  return queueItemStatusLabel(item, receptionStatuses)
}

function QuickResidentCreateDialog({ api, onClose, onSuccess }: {
  api: RhnApi
  onClose: () => void
  onSuccess: (resident: Resident) => void
}) {
  const [fullName, setFullName] = useState('')
  const [nationalId, setNationalId] = useState('')
  const [gender, setGender] = useState<Resident['gender']>('0')
  const [birthDate, setBirthDate] = useState('')
  const [phone, setPhone] = useState('')
  const [coverage, setCoverage] = useState<ResidentCoverageInput | null>(null)
  const [error, setError] = useState<unknown>(null)
  const fullNameRef = useRef<HTMLInputElement>(null)

  const handleIdChange = (val: string) => {
    setNationalId(val.toUpperCase())
    const parsed = parseChineseResidentId(val)
    if (parsed) {
      setBirthDate(parsed.birthDate)
      setGender(parsed.gender)
    }
  }

  const createMutation = useMutation({
    mutationFn: () => {
      const cleanNationalId = nationalId.trim().toUpperCase()
      const coverages = coverage ? [{ ...coverage, payerName: coverage.payerName.trim(), memberNo: coverage.memberNo?.trim() || undefined }] : []
      requireCoverageFacts(coverages)
      return api.residents.create({
        fullName: fullName.trim(),
        nationalId: cleanNationalId || undefined,
        gender,
        birthDate,
        phone: phone.trim() || undefined,
        identifiers: cleanNationalId ? [{ system: '1', value: cleanNationalId, useType: 'OFFICIAL' }] : [],
        coverages,
      })
    },
    onSuccess: (created) => {
      onSuccess(created)
      onClose()
    },
    onError: (err) => setError(err),
  })

  return <Dialog title="30秒极速建档" eyebrow="窗口临时/快速办卡" size="wide" onClose={onClose}
    initialFocusRef={fullNameRef}
    footer={<><Button variant="secondary" onClick={onClose}>取消</Button>
      <Button busy={createMutation.isPending} disabled={!fullName || !birthDate || Boolean(nationalId && !parseChineseResidentId(nationalId))}
        onClick={() => createMutation.mutate()}>确认建档并挂号</Button></>}>
    {Boolean(error) && <Alert tone="error">{errorMessage(error)}</Alert>}
    <form className="quick-resident-form" onSubmit={(e) => { e.preventDefault(); createMutation.mutate() }}>
      <div className="ui-form-row">
        <FormField label="患者姓名" required><input ref={fullNameRef} value={fullName} onChange={(e) => setFullName(e.target.value)} required placeholder="如 张三" /></FormField>
        <FormField label="身份证号"><input value={nationalId} onChange={(e) => handleIdChange(e.target.value)}
          placeholder="18位身份证号（未携带将自动分配临时就诊卡）" maxLength={18} pattern="[0-9]{17}[0-9Xx]"
          title="请输入18位有效身份证号" /></FormField>
      </div>
      <div className="ui-form-row">
        <FormField label="性别" required><Select value={gender} onChange={(v) => setGender(v as typeof gender)} options={[{ value: '1', label: '男' }, { value: '2', label: '女' }, { value: '0', label: '未知的性别' }, { value: '9', label: '未说明的性别' }]} /></FormField>
        <FormField label="出生日期" required><input type="date" value={birthDate} max={businessDate()} onChange={(e) => setBirthDate(e.target.value)} required /></FormField>
        <FormField label="联系电话"><input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="手机号码" maxLength={20} /></FormField>
      </div>
      {coverage ? <>
        <div className="ui-form-row">
          <FormField label="保障类型" required><DictionarySelect api={api.dictionaries} dictionaryCode="INS_COVERAGE_TYPE"
            value={coverage.sdCoverageType} onChange={(value) => setCoverage({ ...coverage, sdCoverageType: value })} /></FormField>
          <FormField label="支付方名称" required><input value={coverage.payerName} placeholder="按实际保障资料填写" required
            onChange={(e) => setCoverage({ ...coverage, payerName: e.target.value })} /></FormField>
          <FormField label="个人编号/卡号"><input value={coverage.memberNo ?? ''}
            onChange={(e) => setCoverage({ ...coverage, memberNo: e.target.value })} /></FormField>
        </div>
        <div className="ui-form-row">
          <FormField label="保障生效日期" required><DatePicker value={coverage.validFrom} required showShortcuts={false}
            onChange={(value) => setCoverage({ ...coverage, validFrom: value })} /></FormField>
          <FormField label="保障失效日期"><DatePicker value={coverage.validTo ?? ''} showShortcuts={false}
            onChange={(value) => setCoverage({ ...coverage, validTo: value || undefined })} /></FormField>
        </div>
        <Button variant="text" onClick={() => { setCoverage(null); setError(null) }}>移除保障信息</Button>
      </> : <Button variant="text" onClick={() => setCoverage({ sdCoverageType: '', payerName: '', primary: true, validFrom: '' })}>
        补充保障信息
      </Button>}
    </form>
  </Dialog>
}


function ThermalReceiptModal({
  api,
  receipt,
  organizationName,
  departmentName,
  locationName,
  feeBreakdown,
  paymentMethodName,
  cashTendered,
  cashChange,
  feeDeferred,
  onClose,
}: {
  api?: RhnApi
  receipt: ReceptionQueueItem
  organizationName: string
  departmentName: string
  locationName?: string
  feeBreakdown?: { baseFee: number; seniorDiscount: number; insuranceDeduction: number; payableAmount: number }
  paymentMethodName?: string
  cashTendered?: number
  cashChange?: number
  /** 医保诊间统一结算：挂号费并入后续门诊统一结算，挂号时未收款。 */
  feeDeferred?: boolean
  onClose: () => void
}) {
  const breakdown = feeBreakdown ?? { baseFee: 0, seniorDiscount: 0, insuranceDeduction: 0, payableAmount: 0 }
  const validUntilText = receipt.validUntil && Number.isFinite(Date.parse(receipt.validUntil))
    ? `${businessDate(new Date(receipt.validUntil))} ${clock(receipt.validUntil, true)}前`
    : '未提供'
  const [isPrinting, setIsPrinting] = useState(false)
  const [printFeedback, setPrintFeedback] = useState<string | null>(null)
  const [printError, setPrintError] = useState<string | null>(null)

  const handlePrint = useCallback(async () => {
    if (isPrinting) return
    setIsPrinting(true)
    setPrintFeedback(null)
    setPrintError(null)
    try {
      if (!api?.printing?.registrationTicket) {
        throw new Error('系统受控打印服务未就绪，请联系管理员检查打印配置')
      }
      if (!receipt.registrationId) {
        throw new Error('当前挂号记录缺少有效登记标识，无法调起受控打印任务')
      }
      setPrintFeedback('正在向统一受控打印平台提交凭条生成任务...')
      const result = await api.printing.registrationTicket(receipt.registrationId, receipt.encounterId)
      if (!result?.downloadUrl) {
        throw new Error('受控打印平台未返回有效凭条输出文档，请重试')
      }
      setPrintFeedback(`已生成受控热敏凭条 (版本 V${result.templateVersion || 1})，调起打印...`)
      if (result.delivery?.channel === 'DESKTOP_LINK') {
        const outcome = await printReceipt(api.printing, result)
        if (outcome.kind === 'desktop') {
          setPrintFeedback(outcome.settlement.kind === 'submitted'
            ? `凭条已提交到 ${outcome.printerName} 的打印队列。`
            : null)
          if (outcome.settlement.kind !== 'submitted') {
            setPrintError(outcome.settlement.kind === 'uncertain'
              ? `凭条打印结果不确定，可能已进入 ${outcome.printerName} 的打印队列，请先核对出纸，勿重复打印。`
              : `工作站未执行凭条打印，请核对打印设备 ${outcome.printerName} 后重试。`)
          }
        }
      } else if (api.printing.printPdf) {
        await api.printing.printPdf(result.downloadUrl)
      } else {
        await api.printing.download(result)
      }
    } catch (err) {
      setPrintFeedback(null)
      setPrintError(errorMessage(err) || '受控小票打印任务失败，请检查打印服务或配置')
    } finally {
      setIsPrinting(false)
    }
  }, [api, isPrinting, receipt.encounterId, receipt.registrationId])

  useEffect(() => {
    const handleModalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        void handlePrint()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'p' || e.key === 'P')) {
        e.preventDefault()
        void handlePrint()
      }
    }
    window.addEventListener('keydown', handleModalKeyDown)
    return () => window.removeEventListener('keydown', handleModalKeyDown)
  }, [handlePrint, onClose])

  return <Dialog title="门诊挂号热敏凭条" eyebrow="小票打印预览" size="wide" className="thermal-receipt-dialog" onClose={onClose}
    footer={<>
      {printFeedback && <span className="thermal-receipt-feedback">{printFeedback}</span>}
      <Button variant="secondary" onClick={onClose}>关闭 (Esc)</Button>
      <Button busy={isPrinting} onClick={() => void handlePrint()}>
        <Icon name="print" />
        {printError ? '重试打印 (Enter)' : '立即打印小票 (Enter)'}
      </Button>
    </>}>
    {Boolean(printError) && (
      <Alert tone="error">
        {printError}
      </Alert>
    )}
    <div className="thermal-receipt-container">
      <article id="registration-receipt-printable" className="thermal-receipt-paper" aria-label="热敏就诊凭条">
        <header>
          <h3>{organizationName}</h3>
          <p>门诊挂号就诊凭条（热敏存根）</p>
        </header>

        <section className="thermal-receipt-queue-section">
          <span>候诊排队序号</span>
          <strong>{receipt.ticketNo}</strong>
        </section>

        <dl className="thermal-receipt-dl">
          <dt>挂号单号</dt><dd>{receipt.registrationNo}</dd>
          <dt>患者姓名</dt><dd>{receipt.residentName}</dd>
          <dt>健康档案</dt><dd>{receipt.healthRecordNo}</dd>
          <dt>就诊科室</dt><dd>{departmentName}</dd>
          <dt>诊室地址</dt><dd><strong>{locationName?.trim() || '未记录'}</strong></dd>
          <dt>接诊医生</dt><dd>{receipt.practitionerName || '普通门诊'}</dd>
          <dt>诊疗项目</dt><dd>{receipt.serviceName}</dd>
          <dt>就诊时段</dt><dd>{receipt.sdDayPartText || '当日出诊'}</dd>
          <dt>门诊诊查费</dt><dd>¥{breakdown.baseFee.toFixed(2)}</dd>
          {breakdown.insuranceDeduction > 0 && <><dt>医保基金抵扣</dt><dd>-¥{breakdown.insuranceDeduction.toFixed(2)}</dd></>}
          {breakdown.seniorDiscount > 0 && <><dt>优待政策减免</dt><dd>-¥{breakdown.seniorDiscount.toFixed(2)}</dd></>}
          {feeDeferred
            ? <><dt>挂号费</dt><dd>¥{breakdown.payableAmount.toFixed(2)}，并入诊间统一结算，挂号时未收款</dd></>
            : <><dt>自费实收金额</dt><dd>¥{breakdown.payableAmount.toFixed(2)} ({paymentMethodName || '现金/移动支付'})</dd></>}
          {!feeDeferred && cashTendered !== undefined && cashTendered >= breakdown.payableAmount && (
            <>
              <dt>实收现金</dt><dd>¥{cashTendered.toFixed(2)}</dd>
              <dt>现金找零</dt><dd style={{ color: 'var(--color-success)', fontWeight: 700 }}>¥{(cashChange ?? 0).toFixed(2)}</dd>
            </>
          )}
          <dt>挂号时间</dt><dd>{clock(receipt.registeredAt)}</dd>
          <dt>效期截止</dt><dd><strong>{validUntilText}</strong></dd>
        </dl>

        <footer className="thermal-receipt-guidance">
          <p>请使用打印凭条上的条码办理业务</p>
          <p>请凭本凭条前往候诊区，关注大屏幕叫号</p>
          <p>祝您早日康复</p>
        </footer>
      </article>
    </div>
  </Dialog>
}

function CancelRegistrationModal({ item, onClose, onConfirm, isPending }: {
  item: ReceptionQueueItem
  onClose: () => void
  onConfirm: (reason: string) => void
  isPending: boolean
}) {
  const [reason, setReason] = useState('')
  return <Dialog title="办理退号与退款" eyebrow="门诊挂号撤销" size="wide" onClose={onClose}
    footer={<><Button variant="secondary" onClick={onClose}>取消</Button>
      <Button variant="danger" busy={isPending} disabled={!reason} onClick={() => onConfirm(reason)}>确认退号并退费</Button></>}>
    <p style={{ margin: '0 0 var(--space-3)' }}>
      即将为患者 <strong>{item.residentName}</strong>（候诊号 <strong>{item.ticketNo}</strong> / 单号 {item.registrationNo}）办理退号。
      退号后号源将自动释放回号源池，挂号费用将原路退回。
    </p>
    <FormField label="退号原因" required>
      <Select value={reason} placeholder="请选择实际退号原因" onChange={(v) => setReason(v)} options={[
        { value: '患者主动要求退号', label: '患者主动要求退号' },
        { value: '挂错科室或医生', label: '挂错科室或医生' },
        { value: '等待时间过长', label: '等待时间过长' },
        { value: '医生临时停诊/外出', label: '医生临时停诊/外出' },
        { value: '其他原因', label: '其他原因' },
      ]} />
    </FormField>
  </Dialog>
}

export function OutpatientRegistrationWorkspace({ api, clinicalContext, onNavigate }: {
  api: RhnApi
  clinicalContext: ClinicalContext
  onNavigate: (path: string) => void
}) {
  const [searchParams] = useSearchParams()
  const queryClient = useQueryClient()
  const [today, setToday] = useState(businessDate)
  useEffect(() => {
    const updateDay = () => setToday(businessDate())
    const timer = window.setInterval(updateDay, 60_000)
    window.addEventListener('focus', updateDay)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', updateDay)
    }
  }, [])
  const [selected, setSelected] = useState<Resident | null>(null)
  const [scheduleId, setScheduleId] = useState('')
  const [visitType, setVisitType] = useState<'GENERAL' | 'FOLLOW_UP' | 'EMERGENCY'>('GENERAL')
  const [coverageSelection, setCoverageSelection] = useState('SELF_PAY')
  const [coverageTouched, setCoverageTouched] = useState(false)
  const [insurancePerson, setInsurancePerson] = useState<ChsPersonInfoResponse | null>(null)
  const [success, setSuccess] = useState<RegistrationSuccess | null>(null)
  const [intentId, setIntentId] = useState('')
  const [showQuickCreate, setShowQuickCreate] = useState(false)
  const [showReceiptModal, setShowReceiptModal] = useState(false)
  const [activeReceiptItem, setActiveReceiptItem] = useState<ReceptionQueueItem | null>(null)
  // 本次会话中按诊间统一结算办理的挂号（就诊 ID），用于凭条不显示已收款。
  const [visitUnifiedEncounterIds, setVisitUnifiedEncounterIds] = useState<ReadonlySet<string>>(new Set())
  const [cancellingItem, setCancellingItem] = useState<ReceptionQueueItem | null>(null)
  const [cancellationResult, setCancellationResult] = useState<CancelEncounterResult | null>(null)
  const [deptSearch, setDeptSearch] = useState('')
  const [selectedClinicType, setSelectedClinicType] = useState('ALL')
  const [selectedDayPart, setSelectedDayPart] = useState<'ALL' | ScheduleDayPart>('ALL')
  const [dayPartManuallyChanged, setDayPartManuallyChanged] = useState(false)
  const [manualAppointmentId, setManualAppointmentId] = useState<string | null>(null)
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState('')
  const [cashTendered, setCashTendered] = useState('')
  const [intakeChannel, setIntakeChannel] = useState<PatientIntakeChannel>('MANUAL')
  const [smartDecisionReason, setSmartDecisionReason] = useState<string | null>(null)
  const [autoPrintTicket, setAutoPrintTicket] = useState(true)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [autoSettling, setAutoSettling] = useState(false)
  const completedEncounterIdRef = useRef<string | null>(null)

  const deptSearchInputRef = useRef<HTMLInputElement>(null)
  const patientSearchInputRef = useRef<HTMLInputElement>(null)
  const confirmButtonRef = useRef<HTMLButtonElement>(null)
  const scheduleCardRefs = useRef<Array<HTMLButtonElement | null>>([])

  const selectPatient = useCallback((resident: Resident, meta?: PatientIntakeMeta) => {
    setSelected(resident)
    completedEncounterIdRef.current = null
    setIntakeChannel(meta?.channel ?? 'MANUAL')
    setSuccess(null)
    setManualAppointmentId(null)
    setCoverageTouched(false)
    setTimeout(() => {
      deptSearchInputRef.current?.focus()
      deptSearchInputRef.current?.select()
    }, 60)
  }, [])

  const linkedResidentId = searchParams.get('residentId')
  const linkedAppointmentId = searchParams.get('appointmentId')
  const effectiveAppointmentId = manualAppointmentId ?? linkedAppointmentId
  const linkedTriageId = searchParams.get('triageId')
  const linkedDeptId = searchParams.get('deptId')
  const linkedTriageLevel = searchParams.get('level')
  const linkedResident = useQuery({
    queryKey: ['registration-resident-deep-link', linkedResidentId],
    queryFn: () => api.residents.get(linkedResidentId!),
    enabled: Boolean(linkedResidentId),
  })
  const linkedAppointment = useQuery({
    queryKey: ['registration-appointment-deep-link', effectiveAppointmentId],
    queryFn: () => (api.appointments?.get ? api.appointments.get(effectiveAppointmentId!) : Promise.resolve(null as unknown as Appointment)),
    enabled: Boolean(effectiveAppointmentId),
  })

  useEffect(() => {
    if (linkedAppointment.data) {
      setIntakeChannel('APPOINTMENT')
    } else if (linkedTriageId) {
      setIntakeChannel('TRIAGE')
    }
  }, [linkedAppointment.data, linkedTriageId])

  useEffect(() => {
    if (linkedTriageLevel === '1' || linkedTriageLevel === '2') {
      setVisitType('EMERGENCY')
    }
  }, [linkedTriageLevel])

  useEffect(() => {
    if (!linkedResidentId) {
      patientSearchInputRef.current?.focus()
    }
  }, [linkedResidentId])
  const residentTodayAppointments = useQuery({
    queryKey: ['registration-resident-today-appointments', selected?.id, today],
    queryFn: () => (api.appointments?.list
      ? api.appointments.list({ dateFrom: today, dateTo: today, status: 'BOOKED', query: selected!.healthRecordNo || selected!.fullName })
      : Promise.resolve([])),
    enabled: Boolean(selected && !effectiveAppointmentId && !intentId),
  })
  const pendingTodayAppointment = useMemo(() => {
    if (!residentTodayAppointments.data || !selected) return null
    return residentTodayAppointments.data.find(
      (item) => String(item.residentId) === String(selected.id) && item.sdStatus === 'BOOKED' && item.serviceDate === today,
    ) ?? null
  }, [residentTodayAppointments.data, selected, today])
  const residentProfile = useQuery({
    queryKey: ['registration-resident-profile', selected?.id],
    queryFn: () => api.residents.profile(selected!.id),
    enabled: Boolean(selected),
  })
  const schedules = useQuery({
    queryKey: ['registration-schedules', clinicalContext.department.id, today],
    queryFn: () => api.scheduling.schedules(today, today),
  })
  const todayQueue = useQuery({
    queryKey: ['outpatient-reception-queue', 'REGISTERED_BY_ME', clinicalContext.organization.id, clinicalContext.department.id, today],
    queryFn: () => api.scheduling.receptionQueue(today, undefined, 'REGISTERED_BY_ME'),
  })
  const visitTypes = useQuery({
    queryKey: ['system-enum', SCHEDULING_SYSTEM_ENUM.visitType],
    queryFn: () => api.dictionaries.systemEnum(SCHEDULING_SYSTEM_ENUM.visitType),
  })
  const receptionStatuses = useQuery({
    queryKey: ['system-enum', SCHEDULING_SYSTEM_ENUM.receptionStatus],
    queryFn: () => api.dictionaries.systemEnum(SCHEDULING_SYSTEM_ENUM.receptionStatus),
  })
  const paymentMethods = useCashierPaymentMethods(api, clinicalContext)
  const tabVisible = useTabVisible()
  const intent = useQuery({
    queryKey: ['registration-billing-intent', intentId],
    queryFn: () => api.billing.registrationIntent(intentId), enabled: Boolean(intentId),
    refetchInterval: (query) => ['PAYMENT_PENDING', 'PAID', 'COMPLETING'].includes(
      (query.state.data as RegistrationBillingIntent | undefined)?.status ?? '') && tabVisible ? 2500 : false,
  })
  const intentSettlement = useQuery({
    queryKey: ['registration-settlement', intent.data?.settlementId],
    queryFn: () => api.billing.settlement(intent.data!.settlementId!),
    enabled: Boolean(intent.data?.settlementId),
    refetchInterval: (query) => tabVisible && intent.data?.settlementMode === 'MEDICAL_INSURANCE'
      && query.state.data && !insuranceSettlementReady(query.state.data as Settlement) ? 2500 : false,
  })
  const paymentOrders = useQuery({
    queryKey: ['registration-payment-orders', intent.data?.patientAccountId],
    queryFn: () => api.billing.paymentOrders(intent.data!.patientAccountId!),
    enabled: Boolean(intent.data?.patientAccountId),
    refetchInterval: (query) => tabVisible && (query.state.data ?? []).some((value) =>
      ['CREATED', 'PENDING', 'PROCESSING', 'PARTIAL'].includes(value.status)) ? 2500 : false,
  })

  const allAvailable = useMemo(() => availableSchedules(schedules.data ?? []), [schedules.data])
  const dayPartOptions = useMemo(() => {
    const names = new Map<ScheduleDayPart, string>()
    for (const item of [...(schedules.data ?? []), ...(linkedAppointment.data ? [linkedAppointment.data] : [])]) {
      names.set(item.sdDayPart, item.sdDayPartText?.trim() || item.sdDayPart)
    }
    return [{ key: 'ALL' as const, label: '全天' }, ...Array.from(names, ([key, label]) => ({ key, label }))]
  }, [schedules.data, linkedAppointment.data])
  useEffect(() => {
    if (linkedDeptId && allAvailable.length > 0 && !scheduleId) {
      const match = allAvailable.find((item) => item.departmentId === linkedDeptId)
      if (match) {
        setScheduleId(match.id)
      }
    }
  }, [linkedDeptId, allAvailable, scheduleId])
  
  // Filter schedules by department, clinic type, daypart, and search text.
  const filteredSchedules = useMemo(() => {
    let result = allAvailable
    const q = deptSearch.trim().toLowerCase()
    if (q) {
      result = result.filter((item) => {
        const texts = [
          item.serviceName,
          item.practitionerName,
          item.departmentName,
          item.locationName,
          item.serviceCode,
        ].filter(Boolean) as string[]

        if (texts.some((t) => t.toLowerCase().includes(q))) return true
        if (texts.some((t) => pinyinInitials(t).includes(q))) return true

        const combined = texts.join(' ')
        for (const [dept, aliases] of Object.entries(PINYIN_LOOKUP)) {
          if (combined.includes(dept) && aliases.some((a) => a.startsWith(q) || a === q)) {
            return true
          }
        }
        return false
      })
    }
    if (selectedClinicType !== 'ALL') {
      if (selectedClinicType === 'EXPERT') {
        result = result.filter(isExpertSchedule)
      } else if (selectedClinicType === 'REGULAR') {
        result = result.filter((item) => !isExpertSchedule(item))
      }
    }
    if (selectedDayPart !== 'ALL') {
      result = result.filter((item) => item.sdDayPart === selectedDayPart)
    }
    return result
  }, [allAvailable, deptSearch, selectedClinicType, selectedDayPart])

  const linkedSchedule = linkedAppointment.data
    ? (schedules.data ?? []).find((item) => item.id === linkedAppointment.data?.scheduleId) : undefined
  const canUseDirect = !effectiveAppointmentId && (allAvailable.length === 0 || visitType === 'EMERGENCY')
  const selectedSchedule = linkedSchedule ?? allAvailable.find((item) => item.id === scheduleId)
  const targetDepartmentName = selectedSchedule
    ? selectedSchedule.departmentName?.trim() || '未提供接诊科室'
    : clinicalContext.department.name
  const visitTypeOptions = systemEnumItems(visitTypes.data ? [visitTypes.data] : undefined,
    SCHEDULING_SYSTEM_ENUM.visitType).map((item) => ({ value: item.code, label: item.name }))
  const activeMedicalCoverages = useMemo(() => (residentProfile.data?.coverages ?? [])
    .filter((value) => isActiveMedicalCoverage(value, today)), [residentProfile.data?.coverages, today])
  const coverageOptions = useMemo(() => [
    { value: 'SELF_PAY', label: '自费', secondaryText: '患者个人承担' },
    ...activeMedicalCoverages.map((value) => ({ value: `COVERAGE:${value.id}`,
      label: value.sdCoverageTypeText ?? medicalCoverageLabel(value.sdCoverageType),
      secondaryText: `${value.payerName}${value.primary ? ' · 主要保障' : ''}` })),
  ], [activeMedicalCoverages])
  const selectedCoverage = activeMedicalCoverages.find((value) => `COVERAGE:${value.id}` === coverageSelection)
  const insuranceTiming = useRegistrationInsuranceTiming(api, clinicalContext.organization.id,
    selectedSchedule?.departmentId || clinicalContext.department.id, Boolean(selectedCoverage))
  // 医保身份挂号的前置条件：结算时机已确认；挂号时结算的机构还须先完成参保鉴权（1101）。
  const insuranceBlock = !selectedCoverage ? null
    : insuranceTiming.isError ? `无法确认本院医保挂号结算方式：${errorMessage(insuranceTiming.error)}`
    : !insuranceTiming.data ? '正在确认本院医保挂号结算方式…'
    : insuranceTiming.data.timing === 'REGISTRATION' && insurancePerson && insurancePerson.status !== 'NORMAL' ? '参保状态异常，不能办理医保挂号结算。'
    : null
  const needsPaymentAtCreate = !selectedCoverage
  useEffect(() => { setInsurancePerson(null) }, [coverageSelection, selected?.id])

  // 读卡/医保码已完成 1101（正式读证或 mock 人员），待患者与费用类别稳定后再回填鉴权结果（上面的清理会随费用类别变化触发）。
  const [mediaRead, setMediaRead] = useState<InsuranceMediaRead | null>(null)
  const insuranceReader = useInsuranceMediaReader(api, (value) => {
    selectPatient(value.resident, { channel: value.media === 'CARD' ? 'INSURANCE_CARD' : 'INSURANCE_CODE', identifier: value.person.certno })
    setMediaRead(value)
    return undefined
  })
  useEffect(() => {
    if (!mediaRead) return
    if (selected?.id !== mediaRead.resident.id) { setMediaRead(null); return }
    setInsurancePerson(mediaRead.person)
    if (coverageSelection.startsWith('COVERAGE:')) setMediaRead(null)
  }, [coverageSelection, selected?.id, mediaRead])

  // 选号阶段只展示目录有效价；医保支付与减免以正式结算结果为准。
  const feeBreakdown = useMemo(() => {
    const baseFee = getScheduleBaseFee(selectedSchedule, visitType)
    const isExpert = isExpertSchedule(selectedSchedule)
    return {
      baseFee,
      seniorDiscount: 0,
      insuranceDeduction: 0,
      payableAmount: baseFee,
      isExpert,
      feeConfigured: !selectedSchedule || selectedSchedule.feeConfigured,
    }
  }, [selectedSchedule, visitType])

  // 医保诊间统一结算：挂号时不收款、不建结算单，挂号费随后续门诊统一医保结算。
  const isVisitUnified = Boolean(selectedCoverage) && insuranceTiming.data?.timing === 'VISIT_UNIFIED'
  const showPaymentShortcuts = !isVisitUnified && Boolean(selected) && Boolean(scheduleId) && feeBreakdown.feeConfigured && feeBreakdown.payableAmount > 0

  useEffect(() => {
    if (!paymentMethods.options.some((item) => item.code === selectedPaymentMethod)) {
      setSelectedPaymentMethod([...paymentMethods.options]
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0]?.code ?? '')
    }
  }, [paymentMethods.options, selectedPaymentMethod])
  // Cash change and scan-pay handling follow the method's tender type, not its code.
  const selectedMethodOption = paymentMethods.options.find((item) => item.code === selectedPaymentMethod)
  const isCashMethod = selectedMethodOption?.tenderType === 'CASH'
  const isScanMethod = selectedMethodOption?.tenderType === 'DIGITAL'
  const selectedMethodName = selectedMethodOption?.name ?? selectedPaymentMethod

  useEffect(() => {
    setCashTendered(isCashMethod && feeBreakdown.payableAmount > 0
      ? String(feeBreakdown.payableAmount) : '')
  }, [feeBreakdown.payableAmount, isCashMethod, scheduleId, selected?.id, selectedPaymentMethod])

  const paymentMethodAvailable = paymentMethods.status === 'ready'
    && paymentMethods.options.some((item) => item.code === selectedPaymentMethod)

  const numericTendered = Number(cashTendered)
  const cashChange = numericTendered >= feeBreakdown.payableAmount ? numericTendered - feeBreakdown.payableAmount : 0
  const isCashShort = isCashMethod && needsPaymentAtCreate && feeBreakdown.payableAmount > 0 && (!cashTendered || !Number.isFinite(numericTendered) || numericTendered < feeBreakdown.payableAmount)

  useEffect(() => {
    if (linkedResident.data) setSelected(linkedResident.data)
  }, [linkedResident.data])

  useEffect(() => {
    if (linkedAppointment.data) {
      setScheduleId(linkedAppointment.data.scheduleId)
      setSelectedDayPart(linkedAppointment.data.sdDayPart)
    }
  }, [linkedAppointment.data])

  useEffect(() => {
    if (dayPartManuallyChanged || effectiveAppointmentId || !schedules.data) return
    setSelectedDayPart(getSmartDayPart(schedules.data))
  }, [dayPartManuallyChanged, effectiveAppointmentId, schedules.data])

  useEffect(() => {
    setCoverageTouched(false)
    setValidationError(null)
  }, [selected?.id])

  useEffect(() => {
    setValidationError(null)
  }, [coverageSelection, selectedPaymentMethod])

  // 智能决策 Hook：结合患者档案与就诊凭证途径判定费用类别
  useEffect(() => {
    if (!selected || residentProfile.isPending || coverageTouched) return
    const preferred = activeMedicalCoverages.find((value) => value.primary) ?? activeMedicalCoverages[0]

    if (intakeChannel === 'INSURANCE_CODE' || intakeChannel === 'INSURANCE_CARD') {
      if (preferred?.id) {
        setCoverageSelection(`COVERAGE:${preferred.id}`)
        setSmartDecisionReason(intakeChannel === 'INSURANCE_CODE' ? '已通过【电子医保码】智能识别为医保' : '已通过【医保卡】智能识别为医保')
      } else {
        setCoverageSelection('SELF_PAY')
        setSmartDecisionReason('出示医保介质，但档案未登记有效医保，已设为自费')
      }
    } else {
      // 普通途径：姓名、拼音、手机号、二代身份证、就诊卡、预约/分诊带入
      // 遵循门诊标准：未核验证照介质，智能识别为「自费」，避免因接口未通报警阻断，直接可回车出单
      setCoverageSelection('SELF_PAY')
      if (preferred?.id) {
        setSmartDecisionReason(`患者档案有【${preferred.sdCoverageTypeText ?? medicalCoverageLabel(preferred.sdCoverageType)}】，本次未出示医保介质默认自费`)
      } else {
        setSmartDecisionReason(null)
      }
    }
  }, [activeMedicalCoverages, coverageTouched, intakeChannel, residentProfile.isPending, selected])

  useEffect(() => {
    if (linkedAppointment.data) return
    if (scheduleId && ((scheduleId === 'DIRECT' && canUseDirect)
      || filteredSchedules.some((item) => item.id === scheduleId))) return
    setScheduleId(filteredSchedules[0]?.id ?? (canUseDirect ? 'DIRECT' : ''))
  }, [canUseDirect, filteredSchedules, linkedAppointment.data, scheduleId])

  useEffect(() => {
    setSelected(null)
    setSuccess(null)
    setIntentId('')
    completedEncounterIdRef.current = null
  }, [clinicalContext.department.id])

  const createIntent = useMutation({
    mutationFn: () => {
      if (!selected || !scheduleId || !feeBreakdown.feeConfigured || isCashShort
        || (needsPaymentAtCreate && feeBreakdown.payableAmount > 0 && !paymentMethodAvailable)) {
        throw new Error('请确认号源、支付方式与实收金额后再挂号')
      }
      if (insuranceBlock) throw new Error(insuranceBlock)
      if (isScanMethod && !selectedCoverage) {
        throw new Error('当前结算接口未对接，请选择已支持的支付方式')
      }
      return api.billing.createRegistrationIntent({
        residentId: selected!.id,
        appointmentId: effectiveAppointmentId || undefined,
        scheduleId: scheduleId === 'DIRECT' ? undefined : scheduleId,
        organizationId: clinicalContext.organization.id,
        departmentId: selectedSchedule?.departmentId || clinicalContext.department.id,
        idempotencyCode: `REG-INTENT-${crypto.randomUUID()}`,
        registrationSource: scheduleId === 'DIRECT' ? (visitType === 'EMERGENCY' ? 'EMERGENCY' : 'DIRECT') : 'WINDOW',
        visitType,
        settlementMode: selectedCoverage ? 'MEDICAL_INSURANCE' : 'SELF_PAY',
        coverageId: selectedCoverage?.id,
      })
    },
    onSuccess: async (value) => {
      await queryClient.invalidateQueries({ queryKey: ['registration-schedules'] })
      const canAutoPay = Boolean(
        value.settlementId && value.feeAmount > 0 && (isCashMethod || selectedMethodOption?.tenderType === 'BANK_CARD') && value.settlementMode === 'SELF_PAY'
        && paymentMethodAvailable
        && (!isCashMethod || (cashTendered.trim() !== '' && Number.isFinite(numericTendered) && numericTendered >= value.feeAmount))
      )

      if (value.status === 'COMPLETED' && value.encounterId) {
        await finishRegistration(value)
        return
      }

      if (canAutoPay && value.settlementId) {
        setAutoSettling(true)
        try {
          await api.billing.createPaymentOrder(value.settlementId, {
            idempotencyKey: `REG-PAY-${crypto.randomUUID()}`,
            businessScene: 'REGISTRATION',
            paymentSceneCode: 'CASHIER',
            paymentMethodCode: selectedPaymentMethod,
            amount: value.feeAmount,
            correlationId: `REGISTRATION-${value.id}`,
            terminalCode: 'REGISTRATION-WINDOW-WEB',
            expiresAt: value.expiresAt,
          })
          const completed = await api.billing.registrationIntent(value.id)
          queryClient.setQueryData(['registration-billing-intent', value.id], completed)
          if (completed.status === 'COMPLETED' && completed.encounterId) {
            await finishRegistration(completed)
          } else {
            setIntentId(value.id)
          }
        } catch (error) {
          setIntentId(value.id)
          setValidationError(`挂号已出单，收款结果待核实：${errorMessage(error)}。请核实支付结果后继续办理。`)
        } finally {
          setAutoSettling(false)
        }
        return
      }

      setIntentId(value.id)
    },
  })

  // 挂号时结算的医保身份：点击确认时按患者档案自动鉴权（1101）；读卡/医保码已带回鉴权结果的直接复用。
  const [insuranceAuthBusy, setInsuranceAuthBusy] = useState(false)
  const authenticateThenCreate = async () => {
    if (selectedCoverage && insuranceTiming.data?.timing === 'REGISTRATION' && !insurancePerson && selected) {
      setInsuranceAuthBusy(true)
      try {
        const person = await api.billing.authenticateInsuranceByResident(selected.id)
        if (person.status !== 'NORMAL') {
          setInsurancePerson(person)
          setValidationError('医保鉴权未通过：参保状态异常，不能办理医保挂号结算。')
          return
        }
        setInsurancePerson(person)
      } catch (error) {
        setValidationError(`医保鉴权未通过：${errorMessage(error)}`)
        return
      } finally {
        setInsuranceAuthBusy(false)
      }
    }
    createIntent.mutate()
  }

  const cancelRegistration = useMutation({
    mutationFn: ({ item, reason }: { item: ReceptionQueueItem; reason: string }) =>
      api.encounters.cancel(item.encounterId, {
        commandCode: `REG-CANCEL-${item.encounterId}`,
        reason, terminalCode: 'REGISTRATION-WINDOW-WEB',
      }),
    onSuccess: async (result) => {
      setCancellationResult(result)
      setCancellingItem(null)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['outpatient-reception-queue'] }),
        queryClient.invalidateQueries({ queryKey: ['registration-schedules'] }),
        queryClient.invalidateQueries({ queryKey: ['outpatient-registrations'] }),
      ])
    },
  })

  const createPaymentOrder = useMutation({
    mutationFn: (command: SettlementPaymentCommand) => api.billing.createPaymentOrder(command.settlementId, {
      idempotencyKey: command.idempotencyKey, businessScene: 'REGISTRATION', paymentSceneCode: 'CASHIER',
      paymentMethodCode: command.paymentMethodCode, amount: command.amount,
      roundingAdjustment: command.roundingAdjustment,
      correlationId: `REGISTRATION-${intentId}`, terminalCode: 'REGISTRATION-WINDOW-WEB',
      expiresAt: intent.data?.expiresAt,
    }),
    onSuccess: async () => {
      await Promise.all([intent.refetch(), paymentOrders.refetch(),
        queryClient.invalidateQueries({ queryKey: ['registration-schedules'] })])
    },
  })

  const retryCompletion = useMutation({
    mutationFn: () => api.billing.retryRegistrationCompletion(intentId),
    onSuccess: async () => { await intent.refetch() },
  })
  const cancelIntent = useMutation({
    mutationFn: () => api.billing.cancelRegistrationIntent(intentId),
    onSuccess: async () => {
      setIntentId('')
      await queryClient.invalidateQueries({ queryKey: ['registration-schedules'] })
      setTimeout(() => confirmButtonRef.current?.focus(), 80)
    },
  })
  const finishRegistration = useCallback(async (value: RegistrationBillingIntent) => {
    if (!value.encounterId) return
    if (completedEncounterIdRef.current === value.encounterId) return
    completedEncounterIdRef.current = value.encounterId

    const [queue, encounters] = await Promise.all([
      api.scheduling.receptionQueue(today, undefined, 'ORGANIZATION'), api.encounters.byResident(value.residentId),
    ])
    const encounter = encounters.find((item) => item.id === value.encounterId)
      ?? ({ id: value.encounterId, encounterNo: `ENC-${value.encounterId}`, residentId: value.residentId, status: 'REGISTERED' } as Encounter)
    const receiptItem = queue.find((item) => item.encounterId === value.encounterId)
    if (value.insuranceTiming === 'VISIT_UNIFIED') {
      setVisitUnifiedEncounterIds((previous) => new Set(previous).add(value.encounterId!))
    }
    setSuccess({ encounter, receipt: receiptItem })
    setActiveReceiptItem(receiptItem ?? null)
    setIntentId('')
    setSelected(null)
    setVisitType('GENERAL')
    if (autoPrintTicket && receiptItem) {
      setShowReceiptModal(true)
    } else {
      setTimeout(() => {
        patientSearchInputRef.current?.focus()
      }, 100)
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['outpatient-reception-queue'] }),
      queryClient.invalidateQueries({ queryKey: ['portal-summary'] }),
      queryClient.invalidateQueries({ queryKey: ['registration-schedules'] }),
      queryClient.invalidateQueries({ queryKey: ['appointments'] }),
      queryClient.invalidateQueries({ queryKey: ['outpatient-registrations'] }),
    ])
  }, [api.encounters, api.scheduling, autoPrintTicket, queryClient, today])

  useEffect(() => {
    if (intent.data?.status === 'COMPLETED' && intent.data.encounterId) void finishRegistration(intent.data)
  }, [finishRegistration, intent.data])

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (showQuickCreate || showReceiptModal || cancellingItem) {
        if (e.key === 'Escape') {
          setShowQuickCreate(false)
          setShowReceiptModal(false)
          setCancellingItem(null)
          setTimeout(() => patientSearchInputRef.current?.focus(), 50)
        }
        return
      }

      const activeTag = document.activeElement?.tagName || ''
      const isInputFocused = ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeTag)

      if (e.key === 'F1' || (e.altKey && e.key === '1')) {
        e.preventDefault()
        patientSearchInputRef.current?.focus()
        patientSearchInputRef.current?.select()
      } else if (e.key === 'F2' || (e.altKey && e.key === '2')) {
        e.preventDefault()
        setShowQuickCreate(true)
      } else if (e.altKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault()
        deptSearchInputRef.current?.focus()
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        if (selected && scheduleId && !createIntent.isPending && !autoSettling) {
          e.preventDefault()
          confirmButtonRef.current?.click()
        }
      } else if (e.key === 'F8' || (e.altKey && (e.key === 's' || e.key === 'S'))) {
        if (selected && scheduleId && !createIntent.isPending && !autoSettling) {
          e.preventDefault()
          confirmButtonRef.current?.click()
        }
      } else if (e.key === 'Escape') {
        setSelected(null)
        setSuccess(null)
        setTimeout(() => patientSearchInputRef.current?.focus(), 50)
      } else if (!isInputFocused && showPaymentShortcuts) {
        const sorted = [...paymentMethods.options]
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
        const keyIdx = ['1', '2', '3', '4'].indexOf(e.key)
        if (keyIdx >= 0 && sorted[keyIdx]) {
          e.preventDefault()
          setSelectedPaymentMethod(sorted[keyIdx].code)
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [autoSettling, cancellingItem, createIntent, scheduleId, selected, showPaymentShortcuts, showQuickCreate, showReceiptModal, paymentMethods.options])

  const displayedSchedules = linkedSchedule ? [linkedSchedule] : filteredSchedules
  const remainingSlots = displayedSchedules.reduce((total, item) => total + item.availableCount, 0)
  const currentIntent = intent.data
  const currentSettlement = intentSettlement.data
  const insuranceSettlement = useRegistrationInsuranceSettlement(api, currentIntent, currentSettlement,
    (command) => createPaymentOrder.mutateAsync(command),
    async () => { await Promise.all([intent.refetch(), intentSettlement.refetch(), paymentOrders.refetch(),
      queryClient.invalidateQueries({ queryKey: ['registration-schedules'] })]) })
  // 医保挂号（挂号时结算）出单后立即自动发起医保试算，收费员无需再点一次。
  const autoPreSettledIntentRef = useRef<string | null>(null)
  const autoPreSettleIntentId = currentIntent?.id
  const autoPreSettleSettlementId = currentIntent?.settlementId
  const autoPreSettleReady = currentIntent?.settlementMode === 'MEDICAL_INSURANCE'
    && currentIntent.insuranceTiming === 'REGISTRATION' && currentIntent.status === 'PAYMENT_PENDING'
    && Boolean(currentSettlement) && !insuranceSettlement.claim && !insuranceSettlement.preSettle.isPending
  useEffect(() => {
    if (!autoPreSettleReady || !autoPreSettleIntentId || !autoPreSettleSettlementId) return
    if (autoPreSettledIntentRef.current === autoPreSettleIntentId) return
    autoPreSettledIntentRef.current = autoPreSettleIntentId
    insuranceSettlement.preSettle.mutateAsync(autoPreSettleSettlementId).catch(() => undefined)
  }, [autoPreSettleReady, autoPreSettleIntentId, autoPreSettleSettlementId, insuranceSettlement.preSettle])
  const pageError = linkedResident.error || linkedAppointment.error || residentProfile.error || schedules.error
    || visitTypes.error || paymentMethods.error || intent.error || paymentOrders.error
    || intentSettlement.error || createIntent.error || createPaymentOrder.error || retryCompletion.error || cancelIntent.error
    || insuranceSettlement.preSettle.error || insuranceSettlement.submit.error
  const settlementOptions = currentIntent?.settlementId ? [{ id: currentIntent.settlementId,
    code: currentIntent.itemName ? `${currentIntent.itemName}挂号结算` : '挂号费结算',
    outstandingAmount: currentSettlement?.outstandingAmount ?? currentIntent.feeAmount,
    currencyCode: currentIntent.currencyCode,
    insuranceReady: currentSettlement ? insuranceSettlementReady(currentSettlement) : false,
    insurancePreparationAllowed: false,
    insuranceAmount: currentSettlement?.insuranceAmount,
    personalAccountAmount: currentSettlement?.tenders.filter((value) => value.tenderType === 'PERSONAL_ACCOUNT')
      .reduce((sum, value) => sum + value.amount, 0),
    otherFundAmount: currentSettlement?.otherAmount }] : []

  const todayRecords = (todayQueue.data ?? []).filter((item) =>
    Number.isFinite(Date.parse(item.registeredAt)) && businessDate(new Date(item.registeredAt)) === today)
  const todayList = [...todayRecords].sort((left, right) => {
    const leftRegisteredAt = Date.parse(left.registeredAt)
    const rightRegisteredAt = Date.parse(right.registeredAt)
    const timeDifference = (Number.isNaN(rightRegisteredAt) ? 0 : rightRegisteredAt)
      - (Number.isNaN(leftRegisteredAt) ? 0 : leftRegisteredAt)
    return timeDifference || right.registrationId.localeCompare(left.registrationId, 'zh-CN', { numeric: true })
  }).slice(0, 3)
  const todayEncounterIds = todayList.map((item) => item.encounterId).filter(Boolean)
  const todaySettlementModes = useQuery({
    queryKey: ['registration-settlement-modes', todayEncounterIds],
    queryFn: () => api.billing.registrationSettlementModes(todayEncounterIds),
    enabled: todayEncounterIds.length > 0,
  })
  const timingEncounterIds = [...new Set([...todayEncounterIds, activeReceiptItem?.encounterId].filter((id): id is string => Boolean(id)))]
  const insuranceTimingsByEncounter = useQuery({
    queryKey: ['registration-insurance-timings', timingEncounterIds],
    queryFn: () => api.billing.registrationInsuranceTimings(timingEncounterIds),
    enabled: timingEncounterIds.length > 0,
  })
  const todayWaitingCount = todayRecords.filter((item) =>
    item.status === 'WAITING' && item.registrationStatus !== 'CANCELLED').length

  return <>
    <PageHeader compact eyebrow="门诊医疗 · 窗口业务" title="门诊挂号"
      description="检索居民、选择今日排班并确认挂号；成功后自动生成候诊号并进入接诊队列。"
      actions={<><Button variant="secondary" onClick={() => setShowQuickCreate(true)}><Icon name="add" />快速建档 (F2)</Button>
        <Button variant="secondary" onClick={() => onNavigate('/outpatient/triage')}>预检分诊</Button>
        <Button variant="secondary" onClick={() => onNavigate('/outpatient/registration-query')}>挂号查询</Button>
        <Button variant="secondary" onClick={() => onNavigate('/outpatient/appointments')}>预约管理</Button>
        <Button variant="secondary" onClick={() => onNavigate('/outpatient/scheduling')}>排班与号源</Button>
        <Button variant="secondary" onClick={() => void Promise.all([schedules.refetch(), todayQueue.refetch()])}>
          <Icon name="refresh" />刷新</Button></>} />

    {linkedTriageId && <Alert className="ui-page-feedback" tone="info">
      已成功关联门诊预检分诊记录（{linkedTriageLevel ? `分诊级别 P${linkedTriageLevel}` : ''}），已智能建议挂号科室与就诊类型。
    </Alert>}
    {pageError && <Alert className="ui-page-feedback">{errorMessage(pageError)}</Alert>}
    {cancellationResult && <Alert className="ui-page-feedback"
      tone={cancellationResult.completed ? 'success' : 'info'}>{cancellationResult.message}
      {cancellationResult.refundStatus ? `（退款状态：${cancellationResult.refundStatus}）` : ''}</Alert>}
    {success && <Alert className="ui-page-feedback" tone="success">
      挂号成功：{success.receipt ? `挂号单 ${success.receipt.registrationNo}，候诊号 ${success.receipt.ticketNo}`
        : `就诊号 ${success.encounter.encounterNo}`}
    </Alert>}

    {insuranceReader.dialog}
    {showQuickCreate && <QuickResidentCreateDialog api={api} onClose={() => setShowQuickCreate(false)}
      onSuccess={selectPatient} />}

    {showReceiptModal && activeReceiptItem && (() => {
      const activeSchedule = (schedules.data ?? []).find((s) => s.id === activeReceiptItem.scheduleId)
      const activeDept = activeReceiptItem.departmentName || targetDepartmentName || clinicalContext.department.name
      const activeLocation = activeReceiptItem.locationName?.trim() || activeSchedule?.locationName?.trim()
      return <ThermalReceiptModal
        api={api}
        receipt={activeReceiptItem}
        organizationName={clinicalContext.organization.name}
        departmentName={activeDept}
        locationName={activeLocation}
        feeBreakdown={feeBreakdown}
        paymentMethodName={paymentMethods.options.find((item) => item.code === selectedPaymentMethod)?.name || '自费/医保'}
        feeDeferred={visitUnifiedEncounterIds.has(activeReceiptItem.encounterId)
          || insuranceTimingsByEncounter.data?.[activeReceiptItem.encounterId] === 'VISIT_UNIFIED'}
        cashTendered={isCashMethod && cashTendered ? numericTendered : undefined}
        cashChange={isCashMethod ? cashChange : undefined}
        onClose={() => {
          setShowReceiptModal(false)
          setSelected(null)
          setTimeout(() => patientSearchInputRef.current?.focus(), 80)
        }} />
    })()}

    {cancellingItem && <CancelRegistrationModal
      item={cancellingItem}
      isPending={cancelRegistration.isPending}
      onClose={() => setCancellingItem(null)}
      onConfirm={(reason) => cancelRegistration.mutate({ item: cancellingItem, reason })} />}

    <section className="registration-workspace-layout">
      <div className={`registration-intake-strip ${selected ? 'has-patient' : ''}`}>
        {selected ? (
          <div className="registration-intake-strip__identity">
            <div className="registration-patient-identity">
              <span className={`resident-avatar registration-patient-identity__avatar ${selected.gender === '1' ? 'male' : selected.gender === '2' ? 'female' : ''}`}>
                {selected.fullName.slice(-1)}
              </span>
              <div className="registration-patient-identity__content">
                <div className="registration-patient-identity__header">
                  <strong className="registration-patient-identity__name">{selected.fullName}</strong>
                  <span className="registration-patient-identity__tag">
                    {selected.genderText ?? '未知'} · {age(selected.birthDate)} 岁
                  </span>
                </div>
                <div className="registration-patient-identity__meta">
                  <span><small>身份证：</small><code>{selected.maskedNationalId || '未登记'}</code></span>
                  <span><small>健康档案号：</small><code>{selected.healthRecordNo}</code></span>
                  <span><small>电话：</small><code>{selected.phone || '未登记'}</code></span>
                  <span className="registration-patient-channel-meta">
                    <small>就诊介质：</small>
                    <button
                      type="button"
                      className={`registration-channel-tag ${['INSURANCE_CODE', 'INSURANCE_CARD'].includes(intakeChannel) ? 'is-insurance' : ''}`}
                      title="点击轮换/切换当前就诊介质"
                      onClick={() => {
                        const channelCycle: PatientIntakeChannel[] = ['INSURANCE_CODE', 'INSURANCE_CARD', 'ID_CARD', 'MANUAL']
                        const curIdx = channelCycle.indexOf(intakeChannel)
                        const next = channelCycle[(curIdx + 1) % channelCycle.length]
                        setIntakeChannel(next)
                        setCoverageTouched(false)
                      }}
                    >
                      <Icon name={intakeChannel === 'INSURANCE_CODE' ? 'credential' : intakeChannel === 'INSURANCE_CARD' ? 'card' : intakeChannel === 'ID_CARD' ? 'residents' : 'search'} />
                      <span>{channelLabel(intakeChannel)}</span>
                      <small className="registration-channel-toggle-hint">切换</small>
                    </button>
                  </span>
                </div>
              </div>
              <Button
                className="registration-patient-reset"
                size="sm"
                variant="secondary"
                disabled={Boolean(intentId)}
                onClick={() => {
                  setSelected(null)
                  setTimeout(() => {
                    patientSearchInputRef.current?.focus()
                    patientSearchInputRef.current?.select()
                  }, 50)
                }}
              >
                <Icon name="refresh" />
                <span>重新选择</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="registration-intake-strip__search">
            <section className="registration-intake-search">
              <PatientIdentitySearch className="registration-patient-search" queryKey="outpatient-registration"
                inputRef={patientSearchInputRef}
                search={api.residents.search} selected={selected} disabled={Boolean(intentId)} compact
                showInitialEmpty={false} showSelectedSummary={false} hideResultsWhenSelected
                onSelect={selectPatient}
                onSelectWithMeta={(resident, meta) => selectPatient(resident, meta)}
                onClear={() => {
                  setSelected(null)
                  setTimeout(() => patientSearchInputRef.current?.focus(), 50)
                }}
                emptyCopy="输入姓名/拼音/卡号快速检索，或按 F2 快速建档。" />
              <InsuranceMediaButtons disabled={Boolean(intentId)} onRead={insuranceReader.open} />
              {linkedResidentId && linkedResident.isPending && <LoadingState label="正在加载居民…" />}
            </section>
          </div>
        )}

        <div className="registration-params-section">
          <Select aria-label="就诊类型" aria-required value={visitType} options={visitTypeOptions} disabled={Boolean(intentId)}
            onChange={(value) => setVisitType(value as typeof visitType)} />
          <div className="registration-coverage-select-wrap">
            <Select aria-label="费用类别" aria-required value={coverageSelection} options={coverageOptions}
              disabled={Boolean(intentId) || residentProfile.isPending}
              onChange={(value) => { setCoverageSelection(value); setCoverageTouched(true) }} />
            {selectedCoverage
              ? <InsuranceInfoPopover coverage={selectedCoverage} person={insurancePerson}
                coverageLabel={selectedCoverage.sdCoverageTypeText ?? medicalCoverageLabel(selectedCoverage.sdCoverageType)} />
              : smartDecisionReason && (
                <span className="registration-smart-badge is-self-pay" title={smartDecisionReason}>
                  <Icon name="info" />
                  <span>智能识别自费</span>
                </span>
              )}
          </div>
        </div>
      </div>

      {activeMedicalCoverages.length > 0 && coverageSelection === 'SELF_PAY' && (
        <Alert tone="info" className="registration-insurance-recommend-alert">
          <div className="registration-insurance-recommend-content">
            <div className="registration-insurance-recommend-text">
              <Icon name="sparkles" />
              <span>
                <strong>医保档案提示：</strong>该患者登记有在保医保
                <strong>【{activeMedicalCoverages[0]?.sdCoverageTypeText ?? medicalCoverageLabel(activeMedicalCoverages[0]?.sdCoverageType)}】</strong>
                （本次调入未出示医保介质，智能识别为自费）。若患者持实体医保卡或出示电子医保码就医：
              </span>
            </div>
            <Button size="sm" variant="secondary" onClick={() => {
              setIntakeChannel('INSURANCE_CODE')
              setCoverageSelection(`COVERAGE:${activeMedicalCoverages[0].id}`)
              setCoverageTouched(true)
            }}>
              一键切换为医保
            </Button>
          </div>
        </Alert>
      )}

      {pendingTodayAppointment && !effectiveAppointmentId && (
        <Alert tone="warning" className="registration-pending-appointment-banner">
          <div className="registration-pending-appointment-content">
            <div className="registration-pending-appointment-text">
              <Icon name="sparkles" />
              <span>
                <strong>检测到该患者今日有待取号预约：</strong>
                {pendingTodayAppointment.appointmentNo} · {pendingTodayAppointment.serviceName}
                {pendingTodayAppointment.practitionerName ? `（${pendingTodayAppointment.practitionerName}）` : ''} ·
                {pendingTodayAppointment.sdDayPartText} ({clock(pendingTodayAppointment.startAt)}–{clock(pendingTodayAppointment.endAt)})
              </span>
            </div>
            <Button size="sm" variant="primary" onClick={() => {
              setManualAppointmentId(pendingTodayAppointment.id)
              setScheduleId(pendingTodayAppointment.scheduleId)
              setSelectedDayPart(pendingTodayAppointment.sdDayPart)
            }}>
              一键带入预约取号
            </Button>
          </div>
        </Alert>
      )}

      {linkedAppointment.data && (
        <Alert tone="info" className="registration-linked-appointment">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
            <span>正在办理预约 <strong>{linkedAppointment.data.appointmentNo}</strong> 到院取号（{linkedAppointment.data.serviceName} · {linkedAppointment.data.practitionerName || '普通号'} · {linkedAppointment.data.sdDayPartText}）；已占号源不重复扣除。</span>
            {manualAppointmentId && !intentId && (
              <Button size="sm" variant="secondary" onClick={() => setManualAppointmentId(null)}>
                取消关联预约
              </Button>
            )}
          </div>
        </Alert>
      )}

      <div className="registration-workbench">
        <CashierPanel className="registration-cashier" title="挂号收银"
          amountLabel={isVisitUnified ? '挂号时实收' : feeBreakdown.isExpert ? '专家门诊应收' : '普通门诊应收'}
          amount={!feeBreakdown.feeConfigured ? '未配置' : isVisitUnified ? '¥0.00' : `¥${feeBreakdown.payableAmount.toFixed(2)}`}
          amountAction={currentIntent && currentIntent.status === 'PAYMENT_PENDING' && !currentIntent.paymentOrderId ? <Button
            size="sm" variant="text" busy={cancelIntent.isPending} onClick={() => cancelIntent.mutate()}>取消挂号并释放号源</Button> : undefined}
          footer={<div className="registration-settlement-options">
                <label>
                  <input type="checkbox" checked={autoPrintTicket} onChange={(e) => setAutoPrintTicket(e.target.checked)} />
                  <span>自动弹出打印凭条</span>
                </label>
              </div>}
          meta={selectedSchedule ? `${targetDepartmentName} · ${selectedSchedule.practitionerName || '普通门诊'}` : '待选择号源'}>

          <div className="registration-settlement-section">
            {(feeBreakdown.insuranceDeduction > 0 || feeBreakdown.seniorDiscount > 0) &&
            <div className="registration-fee-card">
              {feeBreakdown.insuranceDeduction > 0 && <div className="registration-fee-row">
                <span>医保统筹基金抵扣</span>
                <strong className="registration-fee-value">-¥{feeBreakdown.insuranceDeduction.toFixed(2)}</strong>
              </div>}
              {feeBreakdown.seniorDiscount > 0 && <div className="registration-fee-row">
                <span>优待政策减免</span>
                <strong className="registration-fee-value">-¥{feeBreakdown.seniorDiscount.toFixed(2)}</strong>
              </div>}
            </div>}
            {selectedSchedule && !feeBreakdown.feeConfigured && <Alert tone="warning">该挂号项目尚未配置当前有效价格，请先在“排班与号源”的挂号费维护中定价。</Alert>}

            {/* 建单后由下方 SettlementPaymentPanel 的“缴款信息”接管，避免重复的支付方式卡片。 */}
            {!intentId && !currentIntent && !isVisitUnified && !(selectedCoverage && insuranceTiming.data?.timing === 'REGISTRATION') && <div className="registration-pay-card settlement-payment-panel__pay-card settlement-payment-panel__grid">
              <FormField className="settlement-payment-panel__inline-field" label="支付方式">
                <PaymentMethodSelector
                  value={selectedPaymentMethod}
                  onChange={setSelectedPaymentMethod}
                  methods={paymentMethods.options}
                  status={paymentMethods.status}
                  onRetry={() => { void paymentMethods.refetch() }}
                  showShortcuts={showPaymentShortcuts}
                />
              </FormField>
              {isCashMethod && !selectedCoverage && feeBreakdown.payableAmount > 0 && (
                <CashPaymentCalculator
                  className="cash-payment-calc--embedded"
                  payableAmount={feeBreakdown.payableAmount}
                  tendered={cashTendered}
                  onTenderedChange={setCashTendered}
                  onEnter={() => confirmButtonRef.current?.click()}
                />
              )}
              {!isCashMethod && !selectedCoverage && feeBreakdown.payableAmount > 0 && (
                <PaymentAmountReadonlyRow className="cash-payment-calc--embedded" amount={feeBreakdown.payableAmount} />
              )}
            </div>}

            {isVisitUnified && (
              <Alert tone="info">
                本院医保挂号费并入诊间统一结算：挂号费 ¥{feeBreakdown.payableAmount.toFixed(2)} 挂号时不收款，不做医保交易，挂号成功后挂号费随本次门诊费用一并办理医保结算。
              </Alert>
            )}
            {selectedCoverage && insuranceTiming.isError && (
              <Alert tone="error">{insuranceBlock}</Alert>
            )}

            {isScanMethod && (
              <Alert tone="error">
                【{selectedMethodName}接口未对接】当前系统未配置在线商户支付网关，无法发起在线扫码收款。请改用现金或银行卡收款。
              </Alert>
            )}


            {validationError && (
              <Alert tone="error">
                {validationError}
              </Alert>
            )}

            {!intentId && !currentIntent && <div className="registration-submit-area">
              <Button ref={confirmButtonRef} className="registration-confirm-button"
                busy={createIntent.isPending || insuranceAuthBusy || autoSettling}
                busyLabel={insuranceAuthBusy ? '正在医保鉴权' : autoSettling ? '正在出单与打印凭条…' : '正在核价并出单'}
                disabled={!selected || !scheduleId || !feeBreakdown.feeConfigured || isCashShort || autoSettling || (needsPaymentAtCreate && feeBreakdown.payableAmount > 0 && !paymentMethodAvailable)}
                onClick={() => {
                  if (insuranceBlock) {
                    setValidationError(insuranceBlock)
                    return
                  }
                  if (isScanMethod && !selectedCoverage) {
                    setValidationError(`【${selectedMethodName}接口未对接】当前系统未配置在线商户支付网关，无法发起在线扫码收款。请切换为现金或银行卡。`)
                    return
                  }
                  setValidationError(null)
                  void authenticateThenCreate()
                }}>
                <Icon name="add" />
                {isCashShort
                  ? `实收缴款不足，还差 ¥${(feeBreakdown.payableAmount - numericTendered).toFixed(2)}`
                  : selectedCoverage && insuranceTiming.data?.timing === 'REGISTRATION' ? '确认挂号并医保试算 (Ctrl+Enter)' : '确认挂号并出单 (Ctrl+Enter)'}
              </Button>
              <div className="registration-selection-hint">
                {!selected ? '请先检索患者 (F1) 或快速建卡 (F2)'
                  : selectedSchedule
                    ? `已选: ${targetDepartmentName} · ${selectedSchedule.practitionerName ? `${selectedSchedule.practitionerName} · ` : ''}${selectedSchedule.serviceName}`
                    : '请在右侧选择今日号源'}
              </div>
            </div>}

            {success && success.receipt && <div className="registration-receipt-card">
              <div className="registration-receipt-header">
                <strong>挂号就诊凭条</strong>
                <span>已入队候诊</span>
              </div>
              <div className="registration-receipt-ticket">候诊号 {success.receipt.ticketNo}</div>
              <div className="registration-receipt-detail">
                <div>就诊科室：{targetDepartmentName}</div>
                <div>接诊医生：{success.receipt.practitionerName}</div>
                <div>患者姓名：{success.receipt.residentName}</div>
                <div>单号：{success.receipt.registrationNo}</div>
              </div>
              <div className="registration-receipt-actions">
                <Button size="sm" variant="secondary" onClick={() => { setActiveReceiptItem(success.receipt!); setShowReceiptModal(true) }}>
                  <Icon name="print" />查看凭条 / 补打</Button>
              </div>
            </div>}

            {intentId && intent.isPending && <LoadingState label="正在加载挂号结算信息…" />}
            {currentIntent && currentIntent.status !== 'COMPLETED' && <div className="registration-payment-step">
              {currentIntent.status === 'COMPLETION_FAILED' && <Alert tone="error">
                {`费用已处理，但挂号落地失败：${currentIntent.lastErrorMessage ?? '请重试业务完成'}`}
              </Alert>}
              {currentIntent.status === 'COMPLETION_FAILED' && <Button variant="secondary"
                busy={retryCompletion.isPending} onClick={() => retryCompletion.mutate()}>重试完成挂号</Button>}
              {currentIntent.feeAmount > 0 && ['PAYMENT_PENDING', 'PAID'].includes(currentIntent.status)
                && <SettlementPaymentPanel settlements={settlementOptions}
                  methods={paymentMethods.options}
                  methodsStatus={paymentMethods.status}
                  onReloadMethods={() => { void paymentMethods.refetch() }}
                  orders={paymentOrders.data ?? []} busy={createPaymentOrder.isPending} sceneLabel="挂号费收款"
                  settlementModeCode={currentIntent.settlementMode}
                  insuranceIntegrated={currentIntent.settlementMode === 'MEDICAL_INSURANCE'}
                  insuranceClaimView={insuranceSettlement.claim}
                  onPreSettleInsurance={currentIntent.settlementMode === 'MEDICAL_INSURANCE'
                    ? (settlementId) => insuranceSettlement.preSettle.mutateAsync(settlementId) : undefined}
                  isPreSettlingInsurance={insuranceSettlement.preSettle.isPending}
                  submitShortcut
                  defaultCashToPayable
                  onSubmit={(command) => currentIntent.settlementMode === 'MEDICAL_INSURANCE'
                    ? insuranceSettlement.submit.mutateAsync(command) : createPaymentOrder.mutateAsync(command)} />}
            </div>}
          </div>
        </CashierPanel>

        <div className="registration-col-schedules">
        <Panel className="registration-schedule-panel">
          <PanelHead title="全院选科与今日出诊号源" meta={`${displayedSchedules.length} 个班次 · 剩余 ${remainingSlots} 个号源`} />
          <div className="registration-dept-filter-bar">
            <div className="registration-filter-search-row">
              <SearchField inputRef={deptSearchInputRef} className="registration-dept-search" label="科室或医生"
                placeholder="输入科室/医生名称或拼音 (Alt+K 如: NK、EK、李医生、王专家)"
                value={deptSearch} onChange={setDeptSearch}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    if (displayedSchedules.length > 0) {
                      e.preventDefault()
                      const currentIdx = displayedSchedules.findIndex((s) => s.id === scheduleId)
                      const effectiveIdx = currentIdx >= 0 ? currentIdx : 0
                      let targetIdx = effectiveIdx

                      // Dynamically calculate column count of schedule grid
                      const cards = scheduleCardRefs.current.filter((c): c is HTMLButtonElement => Boolean(c))
                      let cols = 1
                      if (cards.length > 1) {
                        const firstTop = cards[0].offsetTop
                        let count = 0
                        for (const card of cards) {
                          if (Math.abs(card.offsetTop - firstTop) < 6) count++
                          else break
                        }
                        cols = Math.max(1, count)
                      }

                      if (e.key === 'ArrowRight') {
                        targetIdx = (effectiveIdx + 1) % displayedSchedules.length
                      } else if (e.key === 'ArrowLeft') {
                        targetIdx = (effectiveIdx - 1 + displayedSchedules.length) % displayedSchedules.length
                      } else if (e.key === 'ArrowDown') {
                        targetIdx = Math.min(displayedSchedules.length - 1, effectiveIdx + cols)
                      } else if (e.key === 'ArrowUp') {
                        targetIdx = Math.max(0, effectiveIdx - cols)
                      }

                      const nextSchedule = displayedSchedules[targetIdx]
                      if (nextSchedule) {
                        setScheduleId(nextSchedule.id)
                        scheduleCardRefs.current[targetIdx]?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
                      }
                    }
                  } else if (e.key === 'Enter') {
                    e.preventDefault()
                    if (displayedSchedules.length > 0) {
                      const target = displayedSchedules.find((s) => s.id === scheduleId) ?? displayedSchedules[0]
                      setScheduleId(target.id)
                      setTimeout(() => confirmButtonRef.current?.focus(), 50)
                    } else if (canUseDirect) {
                      setScheduleId('DIRECT')
                      setTimeout(() => confirmButtonRef.current?.focus(), 50)
                    }
                  }
                }} />
              <div className="registration-filter-track">
                <SegmentedControl label="号源类型" value={selectedClinicType} onChange={setSelectedClinicType}
                  items={CLINIC_TYPE_OPTIONS.map((opt) => ({ value: opt.key, label: opt.label }))} />
                <SegmentedControl label="出诊时段" value={selectedDayPart}
                  onChange={(value) => {
                    setDayPartManuallyChanged(true)
                    setSelectedDayPart(value)
                  }}
                  items={dayPartOptions.map((dp) => ({ value: dp.key, label: dp.label }))} />
              </div>
            </div>
          </div>

          {schedules.isPending ? <LoadingState label="正在加载全院号源…" /> : <div className="registration-schedule-grid-pro">
            {displayedSchedules.map((item, idx) => {
              const isExpert = isExpertSchedule(item)
              const badge = getClinicTypeBadge(item)
              const cardBaseFee = getScheduleBaseFee(item, visitType)
              const isSelected = scheduleId === item.id

              return (
                <button key={item.id} type="button"
                  ref={(el) => { scheduleCardRefs.current[idx] = el }}
                  className={`registration-schedule-card-compact ${isExpert ? 'is-expert' : 'is-regular'} ${isSelected ? 'is-selected' : ''}`}
                  aria-pressed={isSelected} disabled={Boolean(intentId) || Boolean(effectiveAppointmentId)}
                  onClick={() => {
                    setScheduleId(item.id)
                    setTimeout(() => confirmButtonRef.current?.focus(), 50)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                      e.preventDefault()
                      const next = (idx + 1) % displayedSchedules.length
                      scheduleCardRefs.current[next]?.focus()
                    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                      e.preventDefault()
                      if (idx === 0) {
                        deptSearchInputRef.current?.focus()
                      } else {
                        const prev = (idx - 1 + displayedSchedules.length) % displayedSchedules.length
                        scheduleCardRefs.current[prev]?.focus()
                      }
                    } else if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setScheduleId(item.id)
                      setTimeout(() => confirmButtonRef.current?.focus(), 50)
                    }
                  }}>
                  
                  {/* Card Header: Title (Doctor for expert, Dept for regular) & Badges */}
                  <div className="schedule-card-compact__header">
                    <strong className="schedule-card-compact__title">
                      {isExpert ? (item.practitionerName || item.serviceName) : item.serviceName}
                    </strong>
                    <div className="schedule-card-compact__badges">
                      <span className="schedule-badge-daypart">{item.sdDayPartText}</span>
                      <span className={`schedule-badge-clinic is-${badge.tone}`}>
                        {isExpert ? badge.label : '普通号'}
                      </span>
                    </div>
                  </div>

                  {/* Sub-row for Expert: Specialty department */}
                  {isExpert && (
                    <div className="schedule-card-compact__sub">
                      {item.serviceName}
                    </div>
                  )}

                  {/* Card Footer: Time, Price, Remaining Slots */}
                  <div className="schedule-card-compact__footer">
                    <span className="schedule-card-compact__time">
                      <Icon name="clinical" />{clock(item.startAt)}–{clock(item.endAt)}
                    </span>
                    <div className="schedule-card-compact__metrics">
                      <strong className="schedule-card-compact__price">{item.feeConfigured ? `¥${cardBaseFee.toFixed(2)}` : '未定价'}</strong>
                      <span className={`schedule-badge-slots ${item.availableCount <= 3 ? 'is-urgent' : 'is-ample'}`}>
                        余 {item.availableCount}
                      </span>
                    </div>
                  </div>

                  {isSelected && (
                    <div className="schedule-card-compact__selected-marker">
                      <Icon name="check" />
                    </div>
                  )}
                </button>
              )
            })}

            {canUseDirect && (
              <button type="button"
                className={`registration-schedule-card-compact is-direct ${scheduleId === 'DIRECT' ? 'is-selected' : ''}`}
                aria-pressed={scheduleId === 'DIRECT'} disabled={Boolean(intentId)} onClick={() => setScheduleId('DIRECT')}>
                <div className="schedule-card-compact__header">
                  <strong className="schedule-card-compact__title">{clinicalContext.department.name}</strong>
                  <div className="schedule-card-compact__badges">
                    <span className="schedule-badge-direct">绿色通道</span>
                  </div>
                </div>
                <div className="schedule-card-compact__sub">
                  即时急诊 / 临时接诊
                </div>
                <div className="schedule-card-compact__footer">
                  <span className="schedule-card-compact__time">
                    <Icon name="clinical" />实时
                  </span>
                  <div className="schedule-card-compact__metrics">
                    <strong className="schedule-card-compact__price">¥0.00</strong>
                    <span className="schedule-badge-slots is-ample">余 不限</span>
                  </div>
                </div>
                {scheduleId === 'DIRECT' && (
                  <div className="schedule-card-compact__selected-marker">
                    <Icon name="check" />
                  </div>
                )}
              </button>
            )}
          </div>}
          {!schedules.isPending && displayedSchedules.length === 0 && !canUseDirect
            && <EmptyState icon="clinical" title="未找到匹配的号源" copy="请调整科室检索条件，或前往排班管理确认出诊安排。" />}
        </Panel>
        </div>
      </div>

      <details className="registration-history-panel" open>
        <summary>
          <span className="registration-history-summary-main">
            <strong>本人今日挂号流水（最近 3 条）</strong> · 今日已挂号 {todayRecords.length} 人 · {todayWaitingCount} 人候诊中
          </span>
          <span className="registration-history-summary-actions">
            <Button size="sm" variant="text" onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              void todayQueue.refetch()
            }}>
              <Icon name="refresh" />刷新流水
            </Button>
            <span className="registration-history-toggle">查看 / 补打 <Icon name="chevron-down" /></span>
          </span>
        </summary>
        <div className="registration-history-content">
          {todayQueue.isPending ? <LoadingState label="正在加载挂号流水…" />
            : todayQueue.isError ? <Alert tone="error">挂号流水加载失败，请刷新重试。</Alert>
            : todayList.length === 0 ? (
            <div className="registration-history-empty">
              今日尚无本人办理的挂号记录。
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <DataTable compact aria-label="今日挂号记录">
                <thead>
                  <tr>
                    <th>候诊序号</th>
                    <th>挂号单号</th>
                    <th>患者姓名</th>
                    <th>档案号</th>
                    <th>费用类别</th>
                    <th>科室 / 医生</th>
                    <th>就诊时段</th>
                    <th>挂号时间</th>
                    <th className={tableCellClass('status')}>当前状态</th>
                    <th className={tableCellClass('actions')}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {todayList.map((item) => (
                    <tr key={item.registrationId}>
                      <td><strong style={{ color: 'var(--color-brand-primary)' }}>{item.ticketNo}</strong></td>
                      <td>{item.registrationNo}</td>
                      <td><strong>{item.residentName}</strong></td>
                      <td>{item.healthRecordNo}</td>
                      <td>{(() => {
                        const mode = todaySettlementModes.data?.[item.encounterId]
                        return mode ? <StatusBadge tone={mode === 'MEDICAL_INSURANCE' ? 'info' : 'neutral'}>
                          {mode === 'MEDICAL_INSURANCE' ? '医保' : '自费'}</StatusBadge> : '—'
                      })()}</td>
                      <td>{item.serviceName} · {item.practitionerName || '普通门诊'}</td>
                      <td>{item.sdDayPartText || '当日'}</td>
                      <td>{businessDate(new Date(item.registeredAt))} {clock(item.registeredAt)}</td>
                      <td className={tableCellClass('status')}><StatusBadge tone={statusTone(item)}>{statusLabel(item, receptionStatuses.data)}</StatusBadge></td>
                      <td className={tableCellClass('actions')}>
                        <div style={{ display: 'inline-flex', gap: 'var(--space-1)' }}>
                          <Button size="sm" variant="text" onClick={() => { setActiveReceiptItem(item); setShowReceiptModal(true) }}>
                            补打凭条
                          </Button>
                          {item.registrationStatus !== 'CANCELLED' && ['WAITING', 'CALLED', 'MISSED'].includes(item.status) && (
                            <Button size="sm" variant="text" style={{ color: 'var(--color-danger)' }}
                              onClick={() => setCancellingItem(item)}>
                              退号
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </div>
          )}
        </div>
      </details>
    </section>
  </>
}

function isActiveMedicalCoverage(value: ResidentCoverageInput, today: string): value is ActiveMedicalCoverage {
  if (!value.id || ['07', '05', '99', 'SELF_PAY', 'COMMERCIAL', 'OTHER'].includes(value.sdCoverageType)) return false
  return value.validFrom <= today && (!value.validTo || value.validTo >= today)
}

function medicalCoverageLabel(code: string) {
  return ({
    '01': '城镇职工基本医疗保险',
    '0101': '本市城镇职工基本医疗保险',
    '0102': '外埠城镇职工基本医疗保险',
    '02': '城镇居民基本医疗保险',
    '0201': '本市城乡居民基本医疗保险',
    '0202': '外埠城镇居民基本医疗保险',
    '03': '新型农村合作医疗',
    EMPLOYEE_BASIC: '职工基本医疗保险',
    RESIDENT_BASIC: '城乡居民基本医疗保险',
    BASIC: '基本医疗保险',
  } as Record<string, string>)[code] ?? '医疗保险'
}

function channelLabel(channel: PatientIntakeChannel): string {
  switch (channel) {
    case 'INSURANCE_CODE': return '电子医保码'
    case 'INSURANCE_CARD': return '实体医保卡'
    case 'ID_CARD': return '二代身份证'
    case 'HEALTH_CARD': return '电子健康卡'
    case 'APPOINTMENT': return '预约带入'
    case 'TRIAGE': return '分诊带入'
    case 'MANUAL':
    default:
      return '普通/就诊卡'
  }
}

function insuranceSettlementReady(settlement: Settlement) {
  const latestInsuranceEvent = [...settlement.events]
    .filter((value) => value.commandCode.startsWith('INSURANCE-'))
    .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt))[0]
  if (latestInsuranceEvent) return latestInsuranceEvent.eventType !== 'REVERSE_COMPLETE'
  return settlement.insuranceAmount > 0 || settlement.tenders.some((value) => Boolean(value.claimResponseId))
}
