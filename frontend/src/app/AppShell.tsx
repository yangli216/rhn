import { ChunkLoadBoundary } from '../shared/ui/ChunkLoadBoundary'
import { FontSizeControl } from '../shared/ui/FontSizeControl'
import { useFontSizePreference } from '../shared/preferences/useFontSizePreference'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ModuleSearch } from './ModuleSearch'
import { LoginScreen, type SecondFactorStep } from '../features/auth/LoginScreen'
import { CaCertificateDialog } from '../features/auth/CaCertificateDialog'
import { Dashboard } from '../features/dashboard/Dashboard'
import { requirePortalSummary } from '../features/dashboard/portalSummary'
import { requirePortalNotifications } from './portalNotificationTruth'
import type { Department, Session } from '../shared/model'
import { createRhnApi, createRhnSessionApi, errorMessage, type Credentials, type RhnApi, type WorkContextOption, type WorkContextType } from '../shared/rhnApi'
import { Alert, Button, Dialog, EmptyState, Icon, IconButton, LoadingState, PlannedPage, StatusBadge, type IconName } from '../shared/ui'
import { useWorkspaceUnsavedPrompt } from './useWorkspaceUnsavedPrompt'
import { BillingExceptionMonitor, BillingExceptionNavBadge } from '../features/billing/settlementExceptions'
import { SESSION_ENDED_EVENT, type SessionEndedDetail } from '../shared/api/httpClient'
import { formatTime } from '../shared/format'
import { RealtimeBridge } from '../shared/realtime/RealtimeBridge'
import { CriticalValueCenter } from '../shared/realtime/CriticalValueCenter'
import { AnnouncementCenter } from '../shared/realtime/AnnouncementCenter'
import { FocusLayoutContext } from '../shared/hooks/focusLayout'

const analyticsEntryEnabled = import.meta.env.VITE_ANALYTICS_ENABLED === 'true'
const AnalyticsEntry = lazy(() => import('../features/analytics/AnalyticsEntry')
  .then((module) => ({ default: module.AnalyticsEntry })))
const OutpatientRegistrationReport = lazy(() => import('../features/analytics/OutpatientRegistrationReport')
  .then((module) => ({ default: module.OutpatientRegistrationReport })))
const OutpatientWorkloadReport = lazy(() => import('../features/analytics/OutpatientWorkloadReport')
  .then((module) => ({ default: module.OutpatientWorkloadReport })))
const MedicationWorkbench = lazy(() => import('../features/quality/MedicationWorkbench')
  .then((module) => ({ default: module.MedicationWorkbench })))

const DoctorWorkstation = lazy(() => import('../features/outpatient/DoctorWorkstation')
  .then((module) => ({ default: module.DoctorWorkstation })))
const ResidentCenterWorkspace = lazy(() => import('../features/residents/ResidentCenterWorkspace')
  .then((module) => ({ default: module.ResidentCenterWorkspace })))
const DictionaryManagement = lazy(() => import('../features/settings/DictionaryManagement')
  .then((module) => ({ default: module.DictionaryManagement })))
const DictionaryAttributeManagement = lazy(() => import('../features/settings/DictionaryAttributeManagement')
  .then((module) => ({ default: module.DictionaryAttributeManagement })))
const AccessControlManagement = lazy(() => import('../features/settings/AccessControlManagement')
  .then((module) => ({ default: module.AccessControlManagement })))
const BusinessMaintenance = lazy(() => import('../features/settings/maintenance/BusinessMaintenance')
  .then((module) => ({ default: module.BusinessMaintenance })))
const BusinessNumberManagement = lazy(() => import('../features/settings/BusinessNumberManagement')
  .then((module) => ({ default: module.BusinessNumberManagement })))
const ParameterManagement = lazy(() => import('../features/settings/ParameterManagement')
  .then((module) => ({ default: module.ParameterManagement })))
const InsuranceOnboardingWizard = lazy(() => import('../features/settings/InsuranceOnboardingWizard')
  .then((module) => ({ default: module.InsuranceOnboardingWizard })))
const InsuranceDebugPage = lazy(() => import('../features/settings/InsuranceDebugConsole')
  .then((module) => ({ default: module.InsuranceDebugPage })))
const PaymentChannelManagement = lazy(() => import('../features/settings/PaymentChannelManagement')
  .then((module) => ({ default: module.PaymentChannelManagement })))
const ModelStatisticsPage = lazy(() => import('../features/settings/model-statistics/ModelStatisticsPage'))
const AiConfigurationManagement = lazy(() => import('../features/settings/AiConfigurationManagement')
  .then((module) => ({ default: module.AiConfigurationManagement })))
const PrintConfigurationPage = lazy(() => import('../features/settings/PrintConfigurationPage')
  .then((module) => ({ default: module.PrintConfigurationPage })))
const PrintStudioPage = lazy(() => import('../features/settings/print-studio/PrintStudioPage')
  .then((module) => ({ default: module.PrintStudioPage })))
const OrganizationsPage = lazy(() => import('../features/settings/organizations/OrganizationsPage')
  .then((module) => ({ default: module.OrganizationsPage })))
const PersonnelPage = lazy(() => import('../features/settings/personnel/PersonnelPage')
  .then((module) => ({ default: module.PersonnelPage })))
const BasicDataManagement = lazy(() => import('../features/settings/BasicDataManagement')
  .then((module) => ({ default: module.BasicDataManagement })))
const StandardMappingWorkspace = lazy(() => import('../features/settings/StandardMappingWorkspace'))
const ItemAttributeWorkspace = lazy(() => import('../features/settings/ItemAttributeWorkspace'))
const OrganizationCatalogManagement = lazy(() => import('../features/settings/OrganizationCatalogManagement')
  .then((module) => ({ default: module.OrganizationCatalogManagement })))
const GridAddressManagement = lazy(() => import('../features/settings/GridAddressManagement')
  .then((module) => ({ default: module.GridAddressManagement })))
const BusinessPartnerManagement = lazy(() => import('../features/settings/BusinessPartnerManagement')
  .then((module) => ({ default: module.BusinessPartnerManagement })))
const TasksWorkspace = lazy(() => import('../features/tasks/TasksWorkspace')
  .then((module) => ({ default: module.TasksWorkspace })))
const PharmacyWorkspace = lazy(() => import('../features/pharmacy/PharmacyWorkspace')
  .then((module) => ({ default: module.PharmacyWorkspace })))
const WarehouseManagement = lazy(() => import('../features/pharmacy/WarehouseManagement')
  .then((module) => ({ default: module.WarehouseManagement })))
const BillingWorkspace = lazy(() => import('../features/billing/BillingWorkspace')
  .then((module) => ({ default: module.BillingWorkspace })))
const SettlementExceptionWorkspace = lazy(() => import('../features/billing/SettlementExceptionWorkspace')
  .then((module) => ({ default: module.SettlementExceptionWorkspace })))
const BillingQueryWorkspace = lazy(() => import('../features/billing/BillingQueryWorkspace')
  .then((module) => ({ default: module.BillingQueryWorkspace })))
const RefundManagementWorkspace = lazy(() => import('../features/billing/RefundManagementWorkspace')
  .then((module) => ({ default: module.RefundManagementWorkspace })))
const PaymentReconciliationWorkspace = lazy(() => import('../features/billing/PaymentReconciliationWorkspace').then(module => ({ default: module.PaymentReconciliationWorkspace })))
const CashierCloseWorkspace = lazy(() => import('../features/billing/CashierCloseWorkspace')
  .then((module) => ({ default: module.CashierCloseWorkspace })))
const ReliefPolicyManagement = lazy(() => import('../features/billing/relief/ReliefPolicyManagement')
  .then((module) => ({ default: module.ReliefPolicyManagement })))
const ReliefRosterManagement = lazy(() => import('../features/billing/relief/ReliefRosterManagement')
  .then((module) => ({ default: module.ReliefRosterManagement })))
const ReliefRecordQuery = lazy(() => import('../features/billing/relief/ReliefRecordQuery')
  .then((module) => ({ default: module.ReliefRecordQuery })))
const DiagnosticReportQuery = lazy(() => import('../features/diagnostics/shared/DiagnosticReportQuery')
  .then((module) => ({ default: module.DiagnosticReportQuery })))
const LaboratoryWorkspace = lazy(() => import('../features/diagnostics/laboratory/LaboratoryWorkspace')
  .then((module) => ({ default: module.LaboratoryWorkspace })))
const ExaminationWorkspace = lazy(() => import('../features/diagnostics/examination/ExaminationWorkspace')
  .then((module) => ({ default: module.ExaminationWorkspace })))
const TreatmentExecutionWorkspace = lazy(() => import('../features/treatment/TreatmentExecutionWorkspace')
  .then((module) => ({ default: module.TreatmentExecutionWorkspace })))
const ClinicalPrintingWorkspace = lazy(() => import('../features/treatment/ClinicalPrintingWorkspace')
  .then((module) => ({ default: module.ClinicalPrintingWorkspace })))
const SkinTestManagementWorkspace = lazy(() => import('../features/treatment/SkinTestManagementWorkspace')
  .then((module) => ({ default: module.SkinTestManagementWorkspace })))
const CareManagementWorkspace = lazy(() => import('../features/care/CareManagementWorkspace')
  .then((module) => ({ default: module.CareManagementWorkspace })))
const SchedulingWorkspace = lazy(() => import('../features/outpatient/SchedulingWorkspace')
  .then((module) => ({ default: module.SchedulingWorkspace })))
const OutpatientTriageWorkspace = lazy(() => import('../features/outpatient/triage/OutpatientTriageWorkspace')
  .then((module) => ({ default: module.OutpatientTriageWorkspace })))
const OutpatientRegistrationWorkspace = lazy(() => import('../features/outpatient/RegistrationWorkspace')
  .then((module) => ({ default: module.OutpatientRegistrationWorkspace })))
const RegistrationQueryWorkspace = lazy(() => import('../features/outpatient/RegistrationQueryWorkspace')
  .then((module) => ({ default: module.RegistrationQueryWorkspace })))
const EncounterQueryWorkspace = lazy(() => import('../features/outpatient/EncounterQueryWorkspace')
  .then((module) => ({ default: module.EncounterQueryWorkspace })))
const AppointmentManagementWorkspace = lazy(() => import('../features/outpatient/AppointmentManagementWorkspace')
  .then((module) => ({ default: module.AppointmentManagementWorkspace })))
const OutpatientFlowWorkspace = lazy(() => import('../features/outpatient/OutpatientFlowWorkspace')
  .then((module) => ({ default: module.OutpatientFlowWorkspace })))
const OutpatientPlanTemplatesWorkspace = lazy(() => import('../features/outpatient/templates/OutpatientPlanTemplatesWorkspace')
  .then((module) => ({ default: module.OutpatientPlanTemplatesWorkspace })))
const InpatientAdmissionWorkspace = lazy(() => import('../features/inpatient/InpatientWorkspace')
  .then((module) => ({ default: module.InpatientAdmissionWorkspace })))
const InpatientAdmissionQueryWorkspace = lazy(() => import('../features/inpatient/InpatientWorkspace')
  .then((module) => ({ default: module.InpatientAdmissionQueryWorkspace })))
const InpatientNurseStation = lazy(() => import('../features/inpatient/InpatientNurseStation')
  .then((module) => ({ default: module.InpatientNurseStation })))
const InpatientDoctorStation = lazy(() => import('../features/inpatient/InpatientDoctorStation')
  .then((module) => ({ default: module.InpatientDoctorStation })))
const InpatientBillingWorkspace = lazy(() => import('../features/inpatient/InpatientBillingWorkspace')
  .then((module) => ({ default: module.InpatientBillingWorkspace })))
const InpatientDepositWorkspace = lazy(() => import('../features/inpatient/InpatientDepositWorkspace')
  .then((module) => ({ default: module.InpatientDepositWorkspace })))
const AnnouncementManagement = lazy(() => import('../features/settings/AnnouncementManagement')
  .then((module) => ({ default: module.AnnouncementManagement })))
const PresenceManagement = lazy(() => import('../features/settings/PresenceManagement')
  .then((module) => ({ default: module.PresenceManagement })))
const DispenseRouteSettings = lazy(() => import('../features/settings/DispenseRouteSettings')
  .then((module) => ({ default: module.DispenseRouteSettings })))
const WardBedManagement = lazy(() => import('../features/settings/ward-beds/WardBedManagement')
  .then((module) => ({ default: module.WardBedManagement })))

export type { ClinicalContext } from '../shared/clinical/workContext'
import type { ClinicalContext } from '../shared/clinical/workContext'

export type ThemeColor = 'emerald' | 'ocean-blue' | 'cobalt-indigo' | 'forest-pine'

export const THEME_OPTIONS: Array<{ id: ThemeColor; label: string; desc: string }> = [
  { id: 'ocean-blue', label: '科技海蓝', desc: 'Element 经典蓝' },
  { id: 'emerald', label: '松石翡翠', desc: '经典临床' },
  { id: 'cobalt-indigo', label: '深黛钴蓝', desc: '专科严谨' },
  { id: 'forest-pine', label: '苍林雅绿', desc: '康复照护' },
]

interface AuthenticatedState {
  session: Session
  api: RhnApi
  activeContexts: Partial<Record<WorkContextType, WorkContextSlot>>
}

interface WorkContextSlot {
  option: WorkContextOption
  api: RhnApi
  clinicalContext: ClinicalContext
}

interface WorkspaceTab {
  id: string
  path: string
  title: string
  icon: IconName
  closeable: boolean
}

interface NavigationNodeBase {
  id: string
  label: string
  icon?: IconName
  badge?: string
  muted?: boolean
  sectionBreak?: boolean
  requiredAuthority?: string
}

interface NavigationItem extends NavigationNodeBase {
  to: string
  end?: boolean
  fullPageNavigation?: boolean
  children?: never
}

interface NavigationDirectory extends NavigationNodeBase {
  to?: never
  end?: never
  children: NavigationItem[]
}

type NavigationNode = NavigationItem | NavigationDirectory

type WorkspaceTabAction = 'close-active' | 'close-left' | 'close-right' | 'close-others' | 'close-all'

const HOME_TAB: WorkspaceTab = { id: '/', path: '/', title: '工作台', icon: 'home', closeable: false }

const WORK_CONTEXT_LABELS: Record<WorkContextType, string> = {
  CLINICAL: '诊疗',
  NURSING: '护理',
  PHARMACY: '药房',
  INVENTORY: '库房',
  MEDTECH: '医技',
  GENERAL: '综合',
}

const REFRESH_LOGIN_TENANT_KEY = 'rhn.refresh-login.tenant-id'

export function workContextTypeForPath(path: string): WorkContextType {
  const pathname = path.split(/[?#]/, 1)[0]
  if (pathname === '/pharmacy/warehouse') return 'INVENTORY'
  if (pathname.startsWith('/pharmacy')) return 'PHARMACY'
  if (pathname.startsWith('/inpatient')) return 'NURSING'
  if (pathname.startsWith('/diagnostics') || pathname === '/skin-tests' || pathname === '/treatments' || pathname === '/printing/batches') return 'MEDTECH'
  if (pathname.startsWith('/outpatient/') || pathname === '/residents' || pathname === '/care-management'
    || pathname.startsWith('/billing') || pathname.startsWith('/analytics')) return 'CLINICAL'
  return 'CLINICAL'
}

export function selectableWorkContexts(contexts: WorkContextOption[], contextType: WorkContextType) {
  return contexts.filter((context) => context.workContextType === contextType
    && Boolean(context.organizationId) && Boolean(context.departmentId))
}

export function selectableWarehouseContexts(contexts: WorkContextOption[]) {
  const warehouseContexts = contexts.filter((context) =>
    (context.workContextType === 'INVENTORY' || context.workContextType === 'PHARMACY')
    && Boolean(context.organizationId) && Boolean(context.departmentId))
  return warehouseContexts.sort((a, b) => {
    if (a.workContextType === 'INVENTORY' && b.workContextType !== 'INVENTORY') return -1
    if (b.workContextType === 'INVENTORY' && a.workContextType !== 'INVENTORY') return 1
    return 0
  })
}

function workContextKey(context: Pick<WorkContextOption, 'organizationId' | 'departmentId'>) {
  return `${context.organizationId}:${context.departmentId ?? ''}`
}

const DEFAULT_EXPANDED_DIRECTORIES = ['outpatient-front', 'outpatient-services', 'medtech-services', 'inpatient-services', 'billing-management', 'analytics-management', 'platform-ops']

export const NAVIGATION_NODES: NavigationNode[] = [
  { id: 'home', label: '工作台', icon: 'home', to: '/', end: true, requiredAuthority: 'PORTAL.ACCESS' },
  { id: 'tasks', label: '任务中心', icon: 'tasks', to: '/tasks', requiredAuthority: 'TASK.READ' },
  {
    id: 'outpatient-front', label: '门诊前台', icon: 'calendar', sectionBreak: true, children: [
      { id: 'outpatient-triage', label: '预检分诊', icon: 'emergency', to: '/outpatient/triage', requiredAuthority: 'OUTPATIENT_REGISTRATION.ACCESS' },
      { id: 'outpatient-flow', label: '门诊流转', icon: 'refresh', to: '/outpatient/flow', requiredAuthority: 'OUTPATIENT_RECEPTION.ACCESS' },
      { id: 'outpatient-registration', label: '门诊挂号', icon: 'residents', to: '/outpatient/registration', requiredAuthority: 'OUTPATIENT_REGISTRATION.ACCESS' },
      { id: 'outpatient-registration-query', label: '挂号查询', icon: 'search', to: '/outpatient/registration-query', requiredAuthority: 'OUTPATIENT_REGISTRATION.ACCESS' },
      { id: 'outpatient-appointments', label: '预约管理', icon: 'tasks', to: '/outpatient/appointments', requiredAuthority: 'OUTPATIENT_REGISTRATION.ACCESS' },
      { id: 'outpatient-scheduling', label: '排班与号源', icon: 'tasks', to: '/outpatient/scheduling', requiredAuthority: 'OUTPATIENT_SCHEDULING.ACCESS' },
    ],
  },
  {
    id: 'outpatient-services', label: '门诊诊疗', icon: 'stethoscope', children: [
      { id: 'outpatient-reception', label: '门诊医生站', icon: 'stethoscope', to: '/outpatient/reception', requiredAuthority: 'OUTPATIENT_RECEPTION.ACCESS' },
      { id: 'outpatient-encounter-query', label: '就诊查询', icon: 'search', to: '/outpatient/encounter-query', requiredAuthority: 'OUTPATIENT_RECEPTION.ACCESS' },
      { id: 'outpatient-plan-templates', label: '临床模板库', icon: 'sparkles', to: '/outpatient/plan-templates', requiredAuthority: 'OUTPATIENT_RECEPTION.ACCESS' },
    ],
  },
  {
    id: 'medtech-services', label: '医技管理', icon: 'flask', children: [
      { id: 'laboratory', label: '检验工作台', icon: 'flask', to: '/diagnostics/laboratory', end: true, requiredAuthority: 'DIAGNOSTICS.ACCESS' },
      { id: 'laboratory-reports', label: '检验报告查询', icon: 'flask', to: '/diagnostics/laboratory/reports', requiredAuthority: 'DIAGNOSTICS.ACCESS' },
      { id: 'examination', label: '检查工作台', icon: 'clinical', to: '/diagnostics/examination', end: true, requiredAuthority: 'DIAGNOSTICS.ACCESS' },
      { id: 'examination-reports', label: '检查报告查询', icon: 'clinical', to: '/diagnostics/examination/reports', requiredAuthority: 'DIAGNOSTICS.ACCESS' },
      { id: 'skin-tests', label: '皮试管理', icon: 'syringe', to: '/skin-tests', requiredAuthority: 'TREATMENT.ACCESS' },
      { id: 'treatments', label: '治疗执行', icon: 'syringe', to: '/treatments', requiredAuthority: 'TREATMENT.ACCESS' },
      { id: 'clinical-printing', label: '临床打印', icon: 'print', to: '/printing/batches', requiredAuthority: 'TREATMENT.ACCESS' },
    ],
  },
  {
    id: 'inpatient-services', label: '住院医疗', icon: 'hospital', children: [
      { id: 'inpatient-admissions', label: '入院登记', icon: 'residents', to: '/inpatient/admissions', requiredAuthority: 'INPATIENT.ACCESS' },
      { id: 'inpatient-admission-query', label: '入院登记查询', icon: 'search', to: '/inpatient/admission-query', requiredAuthority: 'INPATIENT.ACCESS' },
      { id: 'inpatient-nurse-station', label: '病区护士站', icon: 'bed', to: '/inpatient/nurse-station', requiredAuthority: 'INPATIENT.ACCESS' },
      { id: 'inpatient-doctor-station', label: '住院医生站', icon: 'stethoscope', to: '/inpatient/doctor-station', requiredAuthority: 'INPATIENT.ACCESS' },
    ],
  },
  {
    id: 'billing-management', label: '收费管理', icon: 'billing', sectionBreak: true, children: [
      { id: 'billing-settlement', label: '收费结算', icon: 'billing', to: '/billing/settlement', requiredAuthority: 'BILLING.ACCESS' },
      { id: 'billing-exceptions', label: '异常待处理', icon: 'warning', to: '/billing/exceptions', requiredAuthority: 'BILLING.ACCESS' },
      { id: 'billing-query', label: '收费查询', icon: 'search', to: '/billing/query', requiredAuthority: 'BILLING.ACCESS' },
      { id: 'billing-refunds', label: '退费管理', icon: 'billing', to: '/billing/refunds', requiredAuthority: 'BILLING.ACCESS' },
      { id: 'payment-reconciliation', label: '支付对账', icon: 'billing', to: '/billing/payment-reconciliation', requiredAuthority: 'PAYMENT_RECONCILIATION.READ' },
      { id: 'billing-close', label: '日终结账', icon: 'billing', to: '/billing/daily-close', requiredAuthority: 'BILLING.ACCESS' },
      { id: 'inpatient-deposits', label: '住院预交金', icon: 'card', to: '/inpatient/deposits', requiredAuthority: 'INPATIENT.ACCESS' },
      { id: 'inpatient-billing', label: '住院费用结算', icon: 'billing', to: '/inpatient/billing', requiredAuthority: 'INPATIENT.ACCESS' },
      { id: 'billing-relief-policies', label: '惠民政策', icon: 'settings', to: '/billing/relief-policies', requiredAuthority: 'BILLING_RELIEF.MANAGE' },
      { id: 'billing-relief-roster', label: '惠民资格名单', icon: 'residents', to: '/billing/relief-roster', requiredAuthority: 'BILLING_RELIEF.ROSTER' },
      { id: 'billing-relief-records', label: '惠民减免查询', icon: 'search', to: '/billing/relief-records', requiredAuthority: 'BILLING_RELIEF.QUERY' },
    ],
  },
  {
    id: 'patient-services', label: '患者服务', icon: 'residents', children: [
      { id: 'residents', label: '居民中心', icon: 'residents', to: '/residents', requiredAuthority: 'RESIDENT.ACCESS' },
      { id: 'care-management', label: '连续照护', icon: 'clinical', to: '/care-management', requiredAuthority: 'CARE_MANAGEMENT.ACCESS' },
    ],
  },
  {
    id: 'pharmacy-management', label: '药事管理', icon: 'pill', children: [
      { id: 'pharmacy', label: '门诊发药', icon: 'pharmacy', to: '/pharmacy', end: true, requiredAuthority: 'PHARMACY.ACCESS' },
      { id: 'pharmacy-cancel-dispense', label: '取消发药', icon: 'pharmacy', to: '/pharmacy/cancel-dispense', requiredAuthority: 'PHARMACY.ACCESS' },
      { id: 'pharmacy-review', label: '处方审方', icon: 'pharmacy', to: '/pharmacy/review', requiredAuthority: 'PHARMACY.ACCESS' },
      { id: 'pharmacy-returns', label: '退药管理', icon: 'pharmacy', to: '/pharmacy/returns', requiredAuthority: 'PHARMACY.ACCESS' },
      { id: 'pharmacy-query', label: '发药查询', icon: 'search', to: '/pharmacy/query', requiredAuthority: 'PHARMACY.ACCESS' },
      { id: 'pharmacy-ward-delivery', label: '病区配送', icon: 'pharmacy', to: '/pharmacy/ward-delivery', requiredAuthority: 'PHARMACY.ACCESS' },
      { id: 'warehouse', label: '库房管理', icon: 'pharmacy', to: '/pharmacy/warehouse', requiredAuthority: 'PHARMACY_WAREHOUSE.ACCESS' },
    ],
  },
  {
    id: 'analytics-management', label: '统计分析', icon: 'file-text', children: [
      { id: 'analytics-registration', label: '门诊挂号统计', icon: 'residents', to: '/analytics/registration', requiredAuthority: 'PORTAL.ACCESS' },
      { id: 'analytics-workload', label: '门诊就诊工作量', icon: 'clinical', to: '/analytics/workload', requiredAuthority: 'PORTAL.ACCESS' },
      { id: 'analytics-explore', label: 'AI 智能探索分析', icon: 'sparkles', to: '/analytics/explore', requiredAuthority: 'PORTAL.ACCESS' },
    ],
  },
  {
    id: 'center-master-data', label: '中心主数据', icon: 'database', sectionBreak: true, children: [
      { id: 'medications', label: '药品知识与目录', icon: 'pill', to: '/settings/medications', requiredAuthority: 'MASTER_DATA.MANAGE' },
      { id: 'services', label: '诊疗服务目录', icon: 'clinical', to: '/settings/services', requiredAuthority: 'MASTER_DATA.MANAGE' },
      { id: 'standard-mappings', label: '标准映射管理', icon: 'roadmap', to: '/settings/standard-mappings', requiredAuthority: 'MASTER_DATA.MANAGE' },
      { id: 'insurance-onboarding', label: '医保接入向导', icon: 'card', to: '/settings/insurance-onboarding', requiredAuthority: 'MASTER_DATA.MANAGE' },
      { id: 'diseases', label: '疾病与诊断标准', icon: 'database', to: '/settings/diseases', requiredAuthority: 'MASTER_DATA.MANAGE' },
      { id: 'operations', label: '耗材与运营主数据', icon: 'card', to: '/settings/operations', requiredAuthority: 'MASTER_DATA.MANAGE' },
      { id: 'business-partners', label: '厂商与供应商', icon: 'pharmacy', to: '/settings/partners', requiredAuthority: 'BUSINESS_PARTNER.ACCESS' },
      { id: 'medication-workbench', label: '合理用药规则', icon: 'pill', to: '/quality/medication-rules', requiredAuthority: 'MASTER_DATA.MANAGE' },
    ],
  },
  {
    id: 'organization-operations', label: '机构运营维护', icon: 'organization', children: [
      { id: 'organization-catalog', label: '机构项目管理', icon: 'card', to: '/settings/organization-catalog', requiredAuthority: 'ORG_CATALOG.ACCESS' },
      { id: 'organizations', label: '机构与科室', icon: 'organization', to: '/settings/organizations', requiredAuthority: 'ORGANIZATION.ACCESS' },
      { id: 'personnel', label: '人员管理', icon: 'residents', to: '/settings/personnel', requiredAuthority: 'ORGANIZATION.ACCESS' },
      { id: 'dispense-routes', label: '发药药房设置', icon: 'pharmacy', to: '/settings/dispense-routes', requiredAuthority: 'PHARMACY_ROUTE.READ' },
      { id: 'ward-beds', label: '病区床位维护', icon: 'bed', to: '/settings/ward-beds', requiredAuthority: 'INPATIENT.BED_ARCHIVE.MANAGE' },
      { id: 'grid-addresses', label: '网格地址', icon: 'roadmap', to: '/settings/grid-addresses', requiredAuthority: 'GRID_ADDRESS.ACCESS' },
    ],
  },
  {
    id: 'system-settings', label: '系统设置', icon: 'settings', children: [
      { id: 'payment-channels', label: '支付渠道', icon: 'card', to: '/settings/payment-channels', requiredAuthority: 'PAYMENT_CONFIGURATION.MANAGE' },
      { id: 'business-parameters', label: '业务参数配置', icon: 'settings', to: '/settings/business-parameters', requiredAuthority: 'CONFIGURATION.ACCESS' },
      { id: 'business-numbering', label: '业务编码管理', icon: 'tasks', to: '/settings/business-numbering', requiredAuthority: 'CONFIGURATION.ACCESS' },
      { id: 'print-studio', label: '打印设计', icon: 'print', to: '/settings/print-studio', requiredAuthority: 'CONFIGURATION.ACCESS' },
      { id: 'print-config', label: '打印配置', icon: 'print', to: '/settings/print-config', requiredAuthority: 'CONFIGURATION.ACCESS' },
      { id: 'access-control', label: '角色与权限', icon: 'user', to: '/settings/access-control', requiredAuthority: 'IAM.MANAGE' },
      { id: 'announcements', label: '系统公告', icon: 'roadmap', to: '/settings/announcements', requiredAuthority: 'ANNOUNCEMENT.MANAGE' },
      { id: 'dictionaries', label: '字典管理', icon: 'database', to: '/settings/dictionaries', requiredAuthority: 'DICTIONARY.ACCESS' },
      { id: 'dictionary-attributes', label: '字典扩展配置', icon: 'database', to: '/settings/dictionary-attributes', requiredAuthority: 'DICTIONARY_ATTRIBUTE.ACCESS' },
      { id: 'item-attributes', label: '主数据扩展配置', icon: 'database', to: '/settings/item-attributes', requiredAuthority: 'CONFIGURATION.ACCESS' },
    ],
  },
  {
    id: 'platform-ops', label: '系统运维', icon: 'sparkles', children: [
      ...(import.meta.env.DEV ? [{
        id: 'schema-workbench', label: '数据设计工作台', icon: 'database' as const,
        to: '/schema-workbench.html', requiredAuthority: 'PORTAL.ACCESS', fullPageNavigation: true,
      }] : []),
      { id: 'insurance-debug', label: '医保调试控制台', icon: 'card', to: '/settings/insurance-debug', requiredAuthority: 'INSURANCE_DEBUG.VIEW' },
      { id: 'ai-assistant', label: 'AI助理配置', icon: 'sparkles', to: '/settings/ai-assistant', requiredAuthority: 'AI_CONFIGURATION.MANAGE' },
      { id: 'ai-usage', label: '大模型用量分析', icon: 'sparkles', to: '/settings/ai-usage', requiredAuthority: 'AI_USAGE.VIEW' },
      { id: 'ai-monitor', label: '大模型运行监控', icon: 'clinical', to: '/settings/ai-monitor', requiredAuthority: 'AI_MONITOR.VIEW' },
      { id: 'system-parameters', label: '系统运行参数', icon: 'sparkles', to: '/settings/system-parameters', requiredAuthority: 'AI_CONFIGURATION.MANAGE' },
      { id: 'business-maintenance', label: '业务初始化与清理', icon: 'refresh', to: '/settings/business-maintenance', requiredAuthority: 'MAINTENANCE.VIEW' },
      { id: 'presence', label: '在线用户', icon: 'user', to: '/settings/presence', requiredAuthority: 'PRESENCE.USER.READ' },
    ],
  },
]

export function canAccessDiagnosticWorkspace(path: string, authorities: Set<string>) {
  const pathname = path.split('?')[0]
  if (!pathname.startsWith('/diagnostics')) return true
  const categories = pathname.startsWith('/diagnostics/laboratory') ? ['LABORATORY']
    : pathname.startsWith('/diagnostics/examination') ? ['EXAMINATION'] : ['LABORATORY', 'EXAMINATION']
  return authorities.has('ROLE_ADMIN') || categories.some((category) =>
    ['VIEW', 'EXECUTE', 'EDIT', 'SIGN'].some((action) => authorities.has(`DIAGNOSTICS.${category}.${action}`)))
}
function filterNavigation(nodes: NavigationNode[], authorities: Set<string>): NavigationNode[] {
  const result: NavigationNode[] = []
  for (const node of nodes) {
    if (node.children) {
      const children = filterNavigation(node.children, authorities) as NavigationItem[]
      if (children.length) result.push({ ...node, children } as NavigationDirectory)
    } else if ((!node.requiredAuthority || authorities.has(node.requiredAuthority)) && canAccessDiagnosticWorkspace(node.to, authorities)) {
      result.push(node)
    }
  }
  return result
}

function requiredAuthorityForPath(nodes: NavigationNode[], pathname: string): string | undefined {
  for (const node of nodes) {
    if (node.to && navigationNodeMatchesPath(node, pathname)) return node.requiredAuthority
    const child = node.children ? requiredAuthorityForPath(node.children, pathname) : undefined
    if (child) return child
  }
  return undefined
}

const NAVIGATION_DIRECTORY_IDS = new Set(
  NAVIGATION_NODES.filter((node) => node.children?.length).map((node) => node.id),
)

function initialExpandedDirectories() {
  const stored = localStorage.getItem('rhn.navigation.expanded')
  if (!stored) return new Set(DEFAULT_EXPANDED_DIRECTORIES)
  try {
    const ids = JSON.parse(stored)
    if (!Array.isArray(ids)) return new Set(DEFAULT_EXPANDED_DIRECTORIES)
    const validIds = ids.filter((id): id is string => typeof id === 'string' && NAVIGATION_DIRECTORY_IDS.has(id))
    return new Set(validIds.length > 0 ? validIds : DEFAULT_EXPANDED_DIRECTORIES)
  } catch {
    return new Set(DEFAULT_EXPANDED_DIRECTORIES)
  }
}

function navigationNodeMatchesPath(node: NavigationNode, pathname: string): boolean {
  if (node.to) return node.end ? pathname === node.to : pathname === node.to || pathname.startsWith(`${node.to}/`)
  return node.children?.some((child) => navigationNodeMatchesPath(child, pathname)) ?? false
}

/** 把当前激活的菜单项滚动到侧栏可视区；目录刚展开时等动画结束后再定位。 */
function scrollActiveNavigationIntoView(root: HTMLElement | null) {
  const active = root?.querySelector<HTMLElement>('.nav-item[aria-current="page"]')
  if (!root || !active) return
  const rootBounds = root.getBoundingClientRect()
  const bounds = active.getBoundingClientRect()
  if (bounds.top >= rootBounds.top && bounds.bottom <= rootBounds.bottom) return
  active.scrollIntoView({ block: 'center' })
}

function navigationAncestorsForPath(nodes: NavigationNode[], pathname: string, ancestors: string[] = []): string[] | null {
  for (const node of nodes) {
    if (node.to && navigationNodeMatchesPath(node, pathname)) return ancestors
    if (node.children) {
      const match = navigationAncestorsForPath(node.children, pathname, [...ancestors, node.id])
      if (match) return match
    }
  }
  return null
}

export function tabForPath(pathname: string): WorkspaceTab | null {
  if (pathname === '/') return HOME_TAB
  if (pathname === '/residents') return { id: pathname, path: pathname, title: '居民中心', icon: 'residents', closeable: true }
  if (pathname === '/quality/medication-rules') return { id: pathname, path: pathname, title: '合理用药规则', icon: 'clinical', closeable: true }
  if (pathname === '/analytics/registration') return { id: pathname, path: pathname, title: '门诊挂号统计', icon: 'residents', closeable: true }
  if (pathname === '/analytics/workload') return { id: pathname, path: pathname, title: '门诊就诊工作量', icon: 'clinical', closeable: true }
  if (pathname === '/analytics/explore') return { id: pathname, path: pathname, title: 'AI 智能探索分析', icon: 'sparkles', closeable: true }
  if (pathname === '/analytics' && analyticsEntryEnabled) return { id: pathname, path: pathname, title: '智能统计分析', icon: 'roadmap', closeable: true }
  if (pathname === '/tasks') return { id: pathname, path: pathname, title: '任务中心', icon: 'tasks', closeable: true }
  if (pathname === '/pharmacy') return { id: pathname, path: pathname, title: '门诊发药', icon: 'pharmacy', closeable: true }
  if (pathname === '/pharmacy/cancel-dispense') return { id: pathname, path: pathname, title: '取消发药', icon: 'pharmacy', closeable: true }
  if (pathname === '/pharmacy/review') return { id: pathname, path: pathname, title: '处方审方', icon: 'pharmacy', closeable: true }
  if (pathname === '/pharmacy/returns') return { id: pathname, path: pathname, title: '退药管理', icon: 'pharmacy', closeable: true }
  if (pathname === '/pharmacy/query') return { id: pathname, path: pathname, title: '发药查询', icon: 'search', closeable: true }
  if (pathname === '/pharmacy/ward-delivery') return { id: pathname, path: pathname, title: '病区配送', icon: 'pharmacy', closeable: true }
  if (pathname === '/pharmacy/warehouse') return { id: pathname, path: pathname, title: '库房管理', icon: 'pharmacy', closeable: true }
  if (pathname === '/billing') return { id: pathname, path: pathname, title: '费用结算', icon: 'billing', closeable: true }
  if (pathname === '/billing/settlement') return { id: pathname, path: pathname, title: '收费结算', icon: 'billing', closeable: true }
  if (pathname === '/billing/exceptions') return { id: pathname, path: pathname, title: '异常待处理', icon: 'warning', closeable: true }
  if (pathname === '/billing/query') return { id: pathname, path: pathname, title: '收费查询', icon: 'search', closeable: true }
  if (pathname === '/billing/refunds') return { id: pathname, path: pathname, title: '退费管理', icon: 'billing', closeable: true }
  if (pathname === '/billing/payment-reconciliation') return { id: pathname, path: pathname, title: '支付对账', icon: 'billing', closeable: true }
  if (pathname === '/billing/daily-close') return { id: pathname, path: pathname, title: '日终结账', icon: 'billing', closeable: true }
  if (pathname === '/billing/relief-policies') return { id: pathname, path: pathname, title: '惠民政策', icon: 'settings', closeable: true }
  if (pathname === '/billing/relief-roster') return { id: pathname, path: pathname, title: '惠民资格名单', icon: 'residents', closeable: true }
  if (pathname === '/billing/relief-records') return { id: pathname, path: pathname, title: '惠民减免查询', icon: 'search', closeable: true }
  if (pathname === '/diagnostics/laboratory/reports') return { id: pathname, path: pathname, title: '检验报告查询', icon: 'flask', closeable: true }
  if (pathname === '/diagnostics/examination/reports') return { id: pathname, path: pathname, title: '检查报告查询', icon: 'clinical', closeable: true }
  if (pathname === '/diagnostics/laboratory') return { id: pathname, path: pathname, title: '检验工作台', icon: 'flask', closeable: true }
  if (pathname === '/diagnostics/examination') return { id: pathname, path: pathname, title: '检查工作台', icon: 'clinical', closeable: true }
  if (pathname === '/skin-tests') return { id: pathname, path: pathname, title: '皮试管理', icon: 'syringe', closeable: true }
  if (pathname === '/treatments') return { id: pathname, path: pathname, title: '治疗执行', icon: 'syringe', closeable: true }
  if (pathname === '/printing/batches') return { id: pathname, path: pathname, title: '临床打印', icon: 'print', closeable: true }
  if (pathname === '/care-management') return { id: pathname, path: pathname, title: '连续照护', icon: 'clinical', closeable: true }
  if (pathname === '/outpatient/triage') return { id: pathname, path: pathname, title: '预检分诊', icon: 'emergency', closeable: true }
  if (pathname === '/outpatient/registration') return { id: pathname, path: pathname, title: '门诊挂号', icon: 'residents', closeable: true }
  if (pathname === '/outpatient/registration-query') return { id: pathname, path: pathname, title: '挂号查询', icon: 'search', closeable: true }
  if (pathname === '/outpatient/encounter-query') return { id: pathname, path: pathname, title: '就诊查询', icon: 'search', closeable: true }
  if (pathname === '/outpatient/flow') return { id: pathname, path: pathname, title: '门诊流转', icon: 'refresh', closeable: true }
  if (pathname === '/outpatient/appointments') return { id: pathname, path: pathname, title: '预约管理', icon: 'tasks', closeable: true }
  if (pathname === '/outpatient/scheduling') return { id: pathname, path: pathname, title: '排班与号源', icon: 'tasks', closeable: true }
  if (pathname === '/outpatient/reception') return { id: pathname, path: pathname, title: '门诊医生站', icon: 'stethoscope', closeable: true }
  if (pathname === '/outpatient/plan-templates') return { id: pathname, path: pathname, title: '临床模板库', icon: 'sparkles', closeable: true }
  if (pathname === '/inpatient') return { id: '/inpatient/admissions', path: '/inpatient/admissions', title: '入院登记', icon: 'residents', closeable: true }
  if (pathname === '/inpatient/admissions') return { id: pathname, path: pathname, title: '入院登记', icon: 'residents', closeable: true }
  if (pathname === '/inpatient/admission-query') return { id: pathname, path: pathname, title: '入院登记查询', icon: 'search', closeable: true }
  if (pathname === '/inpatient/nurse-station') return { id: pathname, path: pathname, title: '病区护士站', icon: 'bed', closeable: true }
  if (pathname === '/inpatient/doctor-station') return { id: pathname, path: pathname, title: '住院医生站', icon: 'stethoscope', closeable: true }
  if (pathname === '/inpatient/deposits') return { id: pathname, path: pathname, title: '住院预交金', icon: 'billing', closeable: true }
  if (pathname === '/inpatient/billing') return { id: pathname, path: pathname, title: '住院费用结算', icon: 'billing', closeable: true }
  if (pathname === '/settings/master-data') return { id: pathname, path: pathname, title: '基础数据中心', icon: 'database', closeable: true }
  if (pathname === '/settings/medications') return { id: pathname, path: pathname, title: '药品知识与目录', icon: 'pill', closeable: true }
  if (pathname === '/settings/services') return { id: pathname, path: pathname, title: '诊疗服务目录', icon: 'clinical', closeable: true }
  if (pathname === '/settings/insurance-onboarding') return { id: pathname, path: pathname, title: '医保接入向导', icon: 'card', closeable: true }
  if (pathname === '/settings/insurance-debug') return { id: pathname, path: pathname, title: '医保调试控制台', icon: 'card', closeable: true }
  if (pathname === '/settings/standard-mappings') return { id: pathname, path: pathname, title: '标准映射管理', icon: 'roadmap', closeable: true }
  if (pathname === '/settings/item-attributes') return { id: pathname, path: pathname, title: '扩展属性管理', icon: 'settings', closeable: true }
  if (pathname === '/settings/diseases') return { id: pathname, path: pathname, title: '疾病与诊断标准', icon: 'database', closeable: true }
  if (pathname === '/settings/operations') return { id: pathname, path: pathname, title: '耗材与运营主数据', icon: 'card', closeable: true }
  if (pathname === '/settings/organization-catalog') return { id: pathname, path: pathname, title: '机构项目管理', icon: 'card', closeable: true }
  if (pathname === '/settings/partners') return { id: pathname, path: pathname, title: '厂商与供应商', icon: 'pharmacy', closeable: true }
  if (pathname === '/settings/organizations') return { id: pathname, path: pathname, title: '机构与科室', icon: 'organization', closeable: true }
  if (pathname === '/settings/personnel') return { id: pathname, path: pathname, title: '人员管理', icon: 'residents', closeable: true }
  if (pathname === '/settings/grid-addresses') return { id: pathname, path: pathname, title: '网格地址', icon: 'roadmap', closeable: true }
  if (pathname === '/settings/dispense-routes') return { id: pathname, path: pathname, title: '发药药房设置', icon: 'pharmacy', closeable: true }
  if (pathname === '/settings/ward-beds') return { id: pathname, path: pathname, title: '病区床位维护', icon: 'bed', closeable: true }
  if (pathname === '/settings/business-maintenance') return { id: pathname, path: pathname, title: '业务初始化与清理', icon: 'settings', closeable: true }
  if (pathname === '/settings/business-numbering') return { id: pathname, path: pathname, title: '业务编码管理', icon: 'settings', closeable: true }
  if (pathname === '/settings/business-parameters') return { id: pathname, path: pathname, title: '业务参数配置', icon: 'settings', closeable: true }
  if (pathname === '/settings/system-parameters') return { id: pathname, path: pathname, title: '系统运行参数', icon: 'settings', closeable: true }
  if (pathname === '/settings/parameters') return { id: pathname, path: pathname, title: '参数管理', icon: 'settings', closeable: true }
  if (pathname === '/settings/print-config') return { id: pathname, path: pathname, title: '打印配置', icon: 'print', closeable: true }
  if (pathname === '/settings/print-studio') return { id: pathname, path: pathname, title: '打印设计', icon: 'print', closeable: true }
  if (pathname === '/settings/payment-channels') return { id: pathname, path: pathname, title: '支付渠道', icon: 'settings', closeable: true }
  if (pathname === '/settings/ai-usage') return { id: pathname, path: pathname, title: '大模型用量分析', icon: 'sparkles', closeable: true }
  if (pathname === '/settings/ai-monitor') return { id: pathname, path: pathname, title: '大模型运行监控', icon: 'clinical', closeable: true }
  if (pathname === '/settings/ai-assistant') return { id: pathname, path: pathname, title: 'AI助理配置', icon: 'sparkles', closeable: true }
  if (pathname === '/settings/dictionaries') return { id: pathname, path: pathname, title: '字典管理', icon: 'settings', closeable: true }
  if (pathname === '/settings/dictionary-attributes') return { id: pathname, path: pathname, title: '字典扩展配置', icon: 'settings', closeable: true }
  if (pathname === '/settings/announcements') return { id: pathname, path: pathname, title: '系统公告', icon: 'roadmap', closeable: true }
  if (pathname === '/settings/presence') return { id: pathname, path: pathname, title: '在线用户', icon: 'user', closeable: true }
  if (pathname === '/settings/access-control') return { id: pathname, path: pathname, title: '角色与权限', icon: 'settings', closeable: true }
  if (pathname.startsWith('/roadmap/')) {
    const module = pathname.slice('/roadmap/'.length)
    const modules: Record<string, { title: string; icon: IconName }> = {
      pharmacy: { title: '药事管理', icon: 'pharmacy' },
      billing: { title: '费用结算', icon: 'billing' },
    }
    const metadata = modules[module] ?? { title: '后续业务模块', icon: 'roadmap' as IconName }
    return { id: pathname, path: pathname, ...metadata, closeable: true }
  }
  return null
}

async function loadAuthenticatedState(api: RhnApi, session: Session): Promise<AuthenticatedState> {
  if (!session.workContexts.length) throw { message: '当前账号没有有效的机构与科室工作上下文' }
  const organizations = await api.organization.list()
  const departmentCache = new Map<string, Department[]>()
  let currentWorkContexts = session.workContexts

  if (!currentWorkContexts.some((c) => c.workContextType === 'MEDTECH')) {
    const defaultOrgId = currentWorkContexts[0]?.organizationId
    if (defaultOrgId) {
      let departments = departmentCache.get(defaultOrgId)
      if (!departments) {
        departments = await api.organization.departments(defaultOrgId)
        departmentCache.set(defaultOrgId, departments)
      }
      const medtechDepts = departments
        .filter((d) => d.sdDepartmentProperty === 'MEDICAL_TECHNOLOGY'
          || ['LABORATORY', 'IMAGING', 'ULTRASOUND', 'ECG'].includes(d.code))
        .sort((a, b) => {
          if (a.code === 'LABORATORY') return -1
          if (b.code === 'LABORATORY') return 1
          return 0
        })
      if (medtechDepts.length > 0) {
        const org = organizations.find((o) => o.id === defaultOrgId)
        const medtechOptions: WorkContextOption[] = medtechDepts.map((d) => ({
          organizationId: defaultOrgId,
          organizationName: org?.name ?? currentWorkContexts[0]?.organizationName ?? '',
          departmentId: d.id,
          departmentName: d.name,
          workContextType: 'MEDTECH',
          dataScopeType: 'DEPARTMENT',
          roleCodes: currentWorkContexts[0]?.roleCodes ?? [],
          authorities: currentWorkContexts[0]?.authorities ?? [],
        }))
        currentWorkContexts = [...currentWorkContexts, ...medtechOptions]
      }
    }
  }

  const activeContexts: Partial<Record<WorkContextType, WorkContextSlot>> = {}
  for (const contextType of Object.keys(WORK_CONTEXT_LABELS) as WorkContextType[]) {
    const available = contextType === 'INVENTORY'
      ? selectableWarehouseContexts(currentWorkContexts)
      : selectableWorkContexts(currentWorkContexts, contextType)
    if (!available.length) continue
    const storedKey = localStorage.getItem(`rhn.work-context.${contextType}`)
    const selected = available.find((context) => workContextKey(context) === storedKey) ?? available[0]
    const organization = organizations.find((item) => item.id === selected.organizationId)
    if (!organization) continue
    let departments = departmentCache.get(organization.id)
    if (!departments) {
      departments = await api.organization.departments(organization.id)
      departmentCache.set(organization.id, departments)
    }
    const department = departments.find((item) => item.id === selected.departmentId)
    if (!department) continue
    activeContexts[contextType] = {
      option: selected,
      api: api.withWorkContext(selected),
      clinicalContext: { organization, department },
    }
  }
  if (!Object.keys(activeContexts).length) throw { message: '当前账号没有可用的科室工作上下文' }
  return { session: { ...session, workContexts: currentWorkContexts }, api, activeContexts }
}

export function AppShell() {
  useFontSizePreference()
  const [authenticated, setAuthenticated] = useState<AuthenticatedState | null>(null)
  const [restoringSession, setRestoringSession] = useState(true)
  const [loginError, setLoginError] = useState('')
  const [secondFactor, setSecondFactor] = useState<Credentials | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [mobileLayout, setMobileLayout] = useState(() => window.matchMedia('(max-width: 760px)').matches)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('rhn.sidebar.collapsed') === 'true')
  /** Tabs whose workspace asked for room (e.g. an open patient chart); the doctor's manual toggle wins until they leave. */
  const [focusTabs, setFocusTabs] = useState<ReadonlySet<string>>(() => new Set())
  const [focusOverride, setFocusOverride] = useState<boolean | null>(null)
  const setTabFocus = useCallback((tabId: string, active: boolean) => setFocusTabs((current) => {
    if (current.has(tabId) === active) return current
    const next = new Set(current)
    if (active) next.add(tabId)
    else next.delete(tabId)
    return next
  }), [])
  const [expandedDirectories, setExpandedDirectories] = useState(initialExpandedDirectories)
  const [hoveredNavigation, setHoveredNavigation] = useState<{ node: NavigationNode; top: number } | null>(null)
  const [collapsedDirectory, setCollapsedDirectory] = useState<{ node: NavigationNode; top: number } | null>(null)
  const [themeColor, setThemeColor] = useState<ThemeColor>(() => {
    const saved = localStorage.getItem('rhn.theme.color') as ThemeColor | null
    return saved && THEME_OPTIONS.some((t) => t.id === saved) ? saved : 'ocean-blue'
  })

  useEffect(() => {
    document.documentElement.dataset.themeColor = themeColor
    localStorage.setItem('rhn.theme.color', themeColor)
  }, [themeColor])
  const navigationHoverOpenTimer = useRef<number | null>(null)
  const sidebarNavigationRef = useRef<HTMLElement>(null)
  const navigationHoverCloseTimer = useRef<number | null>(null)
  const [tabs, setTabs] = useState<WorkspaceTab[]>([HOME_TAB])
  const { markDirty, confirmDiscard, prompt: unsavedPrompt } = useWorkspaceUnsavedPrompt()
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const clearAuthentication = useCallback((notice = '') => {
    localStorage.removeItem(REFRESH_LOGIN_TENANT_KEY)
    queryClient.clear()
    setTabs([HOME_TAB])
    setAuthenticated(null)
    setLoginError(notice)
    navigate('/')
  }, [navigate, queryClient])
  const endTerminatedSession = useCallback(() => clearAuthentication('当前会话已被管理员下线，请重新登录'),
    [clearAuthentication])

  const logout = useCallback(() => {
    if (authenticated?.session.refreshLoginEnabled) {
      void authenticated.api.session.logout().catch(() => undefined)
    }
    clearAuthentication()
  }, [authenticated, clearAuthentication])

  // Only a signed-in workspace reacts; a rejected login attempt reports its own error on the login screen.
  const signedIn = authenticated !== null
  useEffect(() => {
    if (!signedIn) return
    let ended = false
    const handleSessionEnded = (event: Event) => {
      if (ended) return
      ended = true
      const { code, message } = (event as CustomEvent<SessionEndedDetail>).detail
      clearAuthentication(code === 'AUTHENTICATION_REQUIRED' ? '登录已超时或失效，请重新登录' : message)
    }
    window.addEventListener(SESSION_ENDED_EVENT, handleSessionEnded)
    return () => window.removeEventListener(SESSION_ENDED_EVENT, handleSessionEnded)
  }, [clearAuthentication, signedIn])

  useEffect(() => {
    const tenantId = localStorage.getItem(REFRESH_LOGIN_TENANT_KEY)
    if (!tenantId) {
      setRestoringSession(false)
      return
    }
    let cancelled = false
    const api = createRhnSessionApi(tenantId)
    void api.session.current()
      .then(async (session) => {
        if (!session.refreshLoginEnabled) throw { message: '刷新保持登录已关闭' }
        const state = await loadAuthenticatedState(api, session)
        if (!cancelled) setAuthenticated(state)
      })
      .catch(() => localStorage.removeItem(REFRESH_LOGIN_TENANT_KEY))
      .finally(() => { if (!cancelled) setRestoringSession(false) })
    return () => { cancelled = true }
  }, [])

  const activeTab = tabForPath(location.pathname)
  const activeTabId = activeTab?.id ?? HOME_TAB.id

  useEffect(() => {
    localStorage.setItem('rhn.sidebar.collapsed', String(sidebarCollapsed))
  }, [sidebarCollapsed])

  const focusLayout = focusTabs.has(activeTabId) && !mobileLayout
  // Entering or leaving a focus workspace drops the manual override, so the next chart collapses again.
  useEffect(() => { setFocusOverride(null) }, [focusLayout])
  const navigationCollapsed = focusLayout ? focusOverride ?? true : sidebarCollapsed

  useEffect(() => {
    localStorage.setItem('rhn.navigation.expanded', JSON.stringify([...expandedDirectories]))
  }, [expandedDirectories])

  useEffect(() => {
    const ancestors = navigationAncestorsForPath(NAVIGATION_NODES, location.pathname)
    if (!ancestors?.length) return
    setExpandedDirectories((current) => {
      const next = new Set(current)
      ancestors.forEach((id) => next.add(id))
      return next.size === current.size ? current : next
    })
  }, [location.pathname])

  // 切换页签/路由或登录完成后，侧栏自动定位到当前页对应的菜单项（等目录展开动画结束）。
  useEffect(() => {
    if (!authenticated) return
    const timer = window.setTimeout(() => scrollActiveNavigationIntoView(sidebarNavigationRef.current), 320)
    return () => window.clearTimeout(timer)
  }, [location.pathname, authenticated, navigationCollapsed, mobileLayout, sidebarOpen])

  useEffect(() => {
    if (navigationCollapsed && !mobileLayout) return
    if (navigationHoverOpenTimer.current) window.clearTimeout(navigationHoverOpenTimer.current)
    if (navigationHoverCloseTimer.current) window.clearTimeout(navigationHoverCloseTimer.current)
    setHoveredNavigation(null)
    setCollapsedDirectory(null)
  }, [mobileLayout, navigationCollapsed])

  useEffect(() => () => {
    if (navigationHoverOpenTimer.current) window.clearTimeout(navigationHoverOpenTimer.current)
    if (navigationHoverCloseTimer.current) window.clearTimeout(navigationHoverCloseTimer.current)
  }, [])

  useEffect(() => {
    if (navigationHoverOpenTimer.current) window.clearTimeout(navigationHoverOpenTimer.current)
    if (navigationHoverCloseTimer.current) window.clearTimeout(navigationHoverCloseTimer.current)
    setCollapsedDirectory(null)
    setHoveredNavigation(null)
  }, [location.pathname])

  useEffect(() => {
    if (!collapsedDirectory) return
    const closeFlyout = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return
      if (!event.target.closest('.collapsed-nav-flyout') && !event.target.closest('.sidebar')) setCollapsedDirectory(null)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCollapsedDirectory(null)
    }
    document.addEventListener('pointerdown', closeFlyout)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeFlyout)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [collapsedDirectory])

  useEffect(() => {
    if (!authenticated) return
    if (location.pathname === '/settings/print-templates') {
      navigate('/settings/print-studio', { replace: true })
      return
    }
    if (location.pathname === '/settings') {
      navigate('/settings/business-parameters', { replace: true })
      return
    }
    const nextTab = tabForPath(location.pathname)
    if (!nextTab) {
      navigate('/', { replace: true })
      return
    }
    const currentPath = `${location.pathname}${location.search}${location.hash}`
    setTabs((current) => {
      const existing = current.find((tab) => tab.id === nextTab.id)
      if (existing) return current.map((tab) => tab.id === nextTab.id ? { ...tab, path: currentPath } : tab)
      return [...current, { ...nextTab, path: currentPath }]
    })
  }, [authenticated, location.hash, location.pathname, location.search, navigate])

  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)')
    const updateLayout = (event: MediaQueryListEvent | MediaQueryList) => {
      setMobileLayout(event.matches)
      if (!event.matches) setSidebarOpen(false)
    }
    updateLayout(media)
    media.addEventListener('change', updateLayout)
    return () => media.removeEventListener('change', updateLayout)
  }, [])

  useEffect(() => {
    if (!sidebarOpen) return
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const navigation = document.getElementById('primary-navigation')
    const visibleNavigationItems = () => Array.from(
      navigation?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? [],
    ).filter((item) => item.getClientRects().length > 0 && !item.closest('[inert]'))
    visibleNavigationItems()[0]?.focus()
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setSidebarOpen(false)
      }
      const navigationItems = visibleNavigationItems()
      if (event.key === 'Tab' && navigationItems.length > 0) {
        const first = navigationItems[0]
        const last = navigationItems[navigationItems.length - 1]
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('keydown', closeOnEscape)
      document.body.style.overflow = previousOverflow
      previouslyFocused?.focus()
    }
  }, [sidebarOpen])

  /** 扫码、证书登录或第二步认证确认后，服务端已写入会话 Cookie，改用会话客户端加载工作台。 */
  async function completeSessionLogin(tenantId: string) {
    setLoginError('')
    try {
      const api = createRhnSessionApi(tenantId)
      const session = await api.session.current()
      localStorage.setItem(REFRESH_LOGIN_TENANT_KEY, tenantId)
      setSecondFactor(null)
      setAuthenticated(await loadAuthenticatedState(api, session))
      navigate('/')
    } catch (error) {
      localStorage.removeItem(REFRESH_LOGIN_TENANT_KEY)
      setLoginError(errorMessage(error))
    }
  }

  async function login(credentials: Credentials) {
    const passwordApi = createRhnApi(credentials)
    setLoginError('')
    try {
      const session = await passwordApi.session.current()
      let api = passwordApi
      if (session.refreshLoginEnabled) {
        localStorage.setItem(REFRESH_LOGIN_TENANT_KEY, credentials.tenantId)
        api = createRhnSessionApi(credentials.tenantId)
      } else {
        localStorage.removeItem(REFRESH_LOGIN_TENANT_KEY)
      }
      setAuthenticated(await loadAuthenticatedState(api, session))
      navigate('/')
    } catch (error) {
      localStorage.removeItem(REFRESH_LOGIN_TENANT_KEY)
      if ((error as { code?: string })?.code === 'SECOND_FACTOR_REQUIRED') {
        setSecondFactor(credentials)
        return
      }
      setLoginError(errorMessage(error))
    }
  }

  // 第二步沿用口令凭据的客户端；按凭据记忆，避免重新渲染打断扫码轮询。
  const secondFactorApi = useMemo(() => secondFactor ? createRhnApi(secondFactor).caLogin : null, [secondFactor])
  const caLoginForTenant = useCallback((tenantId: string) => createRhnSessionApi(tenantId).caLogin, [])
  const secondFactorStep: SecondFactorStep | null = secondFactor && secondFactorApi ? {
    username: secondFactor.username,
    api: secondFactorApi,
    onConfirmed: () => completeSessionLogin(secondFactor.tenantId),
    onCancel: () => { setSecondFactor(null); setLoginError('') },
  } : null

  async function switchWorkContext(contextType: WorkContextType, contextKey: string) {
    if (!authenticated) return
    const selected = authenticated.session.workContexts.find((context) =>
      (contextType === 'INVENTORY'
        ? (context.workContextType === 'INVENTORY' || context.workContextType === 'PHARMACY')
        : context.workContextType === contextType)
      && workContextKey(context) === contextKey)
    if (!selected) return
    if (!await confirmDiscard(tabs.filter((tab) => workContextTypeForPath(tab.path) === contextType).map((tab) => tab.id))) return
    const organizations = await authenticated.api.organization.list()
    const organization = organizations.find((item) => item.id === selected.organizationId)
    if (!organization) return
    const departments = await authenticated.api.organization.departments(organization.id)
    const department = departments.find((item) => item.id === selected.departmentId)
    if (!department) return
    localStorage.setItem(`rhn.work-context.${contextType}`, contextKey)
    setAuthenticated((current) => current ? {
      ...current,
      activeContexts: {
        ...current.activeContexts,
        [contextType]: {
          option: selected,
          api: current.api.withWorkContext(selected),
          clinicalContext: { organization, department },
        },
      },
    } : current)
    await queryClient.invalidateQueries({ refetchType: 'active' })
  }

  async function closeTab(tabId: string) {
    const index = tabs.findIndex((tab) => tab.id === tabId)
    if (index < 0 || !tabs[index].closeable) return
    if (!await confirmDiscard([tabId])) return
    const remaining = tabs.filter((tab) => tab.id !== tabId)
    setTabs(remaining)
    if (tabId === activeTabId) {
      navigate((remaining[index] ?? remaining[index - 1] ?? HOME_TAB).path)
    }
  }

  async function manageTabs(action: WorkspaceTabAction, targetTabId = activeTabId) {
    if (action === 'close-active') {
      await closeTab(targetTabId)
      return
    }
    const targetIndex = tabs.findIndex((tab) => tab.id === targetTabId)
    if (targetIndex < 0) return
    const remaining = tabs.filter((tab, index) => {
      if (!tab.closeable) return true
      if (action === 'close-left') return index >= targetIndex
      if (action === 'close-right') return index <= targetIndex
      if (action === 'close-others') return tab.id === targetTabId
      return false
    })
    if (!await confirmDiscard(tabs.filter((tab) => !remaining.some((kept) => kept.id === tab.id)).map((tab) => tab.id))) return
    setTabs(remaining)
    if (!remaining.some((tab) => tab.id === activeTabId)) {
      navigate(remaining.find((tab) => tab.id === targetTabId)?.path ?? HOME_TAB.path)
    }
  }

  function toggleDirectory(directoryId: string) {
    setExpandedDirectories((current) => {
      const next = new Set(current)
      if (next.has(directoryId)) next.delete(directoryId)
      else next.add(directoryId)
      return next
    })
  }

  function openCollapsedDirectory(node: NavigationNode, element: HTMLElement) {
    const bounds = element.getBoundingClientRect()
    const top = Math.max(8, Math.min(bounds.top, window.innerHeight - 320))
    if (navigationHoverOpenTimer.current) window.clearTimeout(navigationHoverOpenTimer.current)
    if (navigationHoverCloseTimer.current) window.clearTimeout(navigationHoverCloseTimer.current)
    setHoveredNavigation(null)
    setCollapsedDirectory({ node, top })
  }

  function handleCollapsedNavigationHover(node: NavigationNode, element: HTMLElement) {
    if (!collapsedNavigation) return
    if (navigationHoverOpenTimer.current) window.clearTimeout(navigationHoverOpenTimer.current)
    if (navigationHoverCloseTimer.current) window.clearTimeout(navigationHoverCloseTimer.current)
    const bounds = element.getBoundingClientRect()
    const top = Math.max(8, Math.min(bounds.top, window.innerHeight - 48))
    if (node.children?.length) {
      setHoveredNavigation(null)
      if (collapsedDirectory?.node.id === node.id) return
      navigationHoverOpenTimer.current = window.setTimeout(() => {
        setCollapsedDirectory({ node, top: Math.max(8, Math.min(bounds.top, window.innerHeight - 320)) })
      }, 140)
      return
    }
    setCollapsedDirectory(null)
    setHoveredNavigation({ node, top })
  }

  function handleCollapsedNavigationHoverEnd(node: NavigationNode) {
    if (navigationHoverOpenTimer.current) window.clearTimeout(navigationHoverOpenTimer.current)
    if (!node.children?.length) {
      navigationHoverCloseTimer.current = window.setTimeout(() => setHoveredNavigation(null), 160)
      return
    }
    if (collapsedDirectory?.node.id !== node.id) return
    navigationHoverCloseTimer.current = window.setTimeout(() => setCollapsedDirectory(null), 220)
  }

  function keepCollapsedDirectoryOpen() {
    if (navigationHoverCloseTimer.current) window.clearTimeout(navigationHoverCloseTimer.current)
  }

  function scheduleCollapsedDirectoryClose() {
    if (navigationHoverCloseTimer.current) window.clearTimeout(navigationHoverCloseTimer.current)
    navigationHoverCloseTimer.current = window.setTimeout(() => setCollapsedDirectory(null), 220)
  }

  function scheduleCollapsedNavigationPreviewClose() {
    if (navigationHoverCloseTimer.current) window.clearTimeout(navigationHoverCloseTimer.current)
    navigationHoverCloseTimer.current = window.setTimeout(() => setHoveredNavigation(null), 160)
  }

  function closeNavigationAfterNavigate() {
    if (navigationHoverOpenTimer.current) window.clearTimeout(navigationHoverOpenTimer.current)
    if (navigationHoverCloseTimer.current) window.clearTimeout(navigationHoverCloseTimer.current)
    setSidebarOpen(false)
    setCollapsedDirectory(null)
    setHoveredNavigation(null)
  }

  function toggleNavigation() {
    if (mobileLayout) setSidebarOpen((open) => !open)
    else if (focusLayout) setFocusOverride(!navigationCollapsed)
    else setSidebarCollapsed((collapsed) => !collapsed)
  }

  if (restoringSession) return <LoadingState label="正在恢复登录状态…" />
  if (!authenticated) return <LoginScreen onLogin={login} error={loginError} secondFactor={secondFactorStep}
    caLogin={caLoginForTenant} onCaLoginConfirmed={completeSessionLogin} />
  const { session, activeContexts } = authenticated
  const fallbackSlot = Object.values(activeContexts)[0]
  if (!fallbackSlot) return <LoginScreen onLogin={login} error="当前账号没有可用工作上下文" />
  const activeContextType = workContextTypeForPath(location.pathname)
  const activeSlot = activeContexts[activeContextType] ?? fallbackSlot
  const availableForActiveType = activeContextType === 'INVENTORY'
    ? selectableWarehouseContexts(session.workContexts)
    : selectableWorkContexts(session.workContexts, activeSlot.option.workContextType)
  const collapsedNavigation = navigationCollapsed && !mobileLayout
  const activeAuthorities = new Set([...session.authorities, ...(activeSlot.option.authorities ?? [])])
  const visibleNavigation = filterNavigation(NAVIGATION_NODES, activeAuthorities)
  const activeContextKey = `${activeSlot.option.workContextType}:${workContextKey(activeSlot.option)}`
  const schedulingDepartmentOptions = Array.from(new Map(
    selectableWorkContexts(session.workContexts, 'CLINICAL')
      .filter((context) => session.authorities.includes('OUTPATIENT_SCHEDULING.ACCESS')
        || (context.authorities ?? []).includes('OUTPATIENT_SCHEDULING.ACCESS'))
      .filter((context) => context.departmentId && context.departmentName)
      .map((context) => [`${context.organizationId}:${context.departmentId}`, {
        organizationId: context.organizationId,
        organizationName: context.organizationName,
        departmentId: context.departmentId!,
        departmentName: context.departmentName!,
      }]),
  ).values())

  return (
    <div className={`app-shell ${collapsedNavigation ? 'is-sidebar-collapsed' : ''}`}>
      <BillingExceptionMonitor api={activeSlot.api} contextKey={activeContextKey}
        enabled={activeContextType === 'CLINICAL' && activeAuthorities.has('BILLING.ACCESS')} />
      <RealtimeBridge api={activeSlot.api} contextKey={activeContextKey}
        organizationId={activeSlot.option.organizationId} onSessionTerminated={endTerminatedSession} />
      {sidebarOpen && <button className="sidebar-backdrop" type="button" aria-label="关闭主导航"
        onClick={() => setSidebarOpen(false)} />}
      <aside id="primary-navigation" aria-label="主导航" aria-hidden={mobileLayout && !sidebarOpen || undefined}
        inert={mobileLayout && !sidebarOpen || undefined} className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="brand"><div className="brand-mark">R</div><div><strong>健域智枢</strong><span>Regional Health Nexus</span></div></div>
        <nav className="sidebar-navigation" aria-label="功能菜单" ref={sidebarNavigationRef}>
          <NavigationTree nodes={visibleNavigation} pathname={location.pathname} collapsed={collapsedNavigation}
            expandedDirectories={expandedDirectories} onToggleDirectory={toggleDirectory}
            onCollapsedDirectory={openCollapsedDirectory} onNavigate={closeNavigationAfterNavigate}
            openCollapsedDirectoryId={collapsedDirectory?.node.id}
            onHover={handleCollapsedNavigationHover} onHoverEnd={handleCollapsedNavigationHoverEnd} />
        </nav>
        <div className="sidebar-foot" title="Foundation 1.2 · 工作门户底座"><span className="status-dot" aria-hidden="true" /><div><strong>Foundation 1.2</strong><span>工作门户底座</span></div></div>
      </aside>

      {collapsedNavigation && hoveredNavigation && !collapsedDirectory && hoveredNavigation.node.to && createPortal(
        <NavLink className="collapsed-nav-preview" to={hoveredNavigation.node.to}
          style={{ top: hoveredNavigation.top }} onMouseEnter={keepCollapsedDirectoryOpen}
          onMouseLeave={scheduleCollapsedNavigationPreviewClose} onClick={closeNavigationAfterNavigate}>
          {hoveredNavigation.node.label}
        </NavLink>,
        document.body,
      )}
      {collapsedNavigation && collapsedDirectory && createPortal(
        <CollapsedNavigationFlyout node={collapsedDirectory.node} top={collapsedDirectory.top}
          pathname={location.pathname} expandedDirectories={expandedDirectories}
          onToggleDirectory={toggleDirectory} onNavigate={closeNavigationAfterNavigate}
          onMouseEnter={keepCollapsedDirectoryOpen} onMouseLeave={scheduleCollapsedDirectoryClose} />,
        document.body,
      )}

      <main className="main-area" inert={mobileLayout && sidebarOpen || undefined}>
        <header className="topbar">
          <IconButton className="menu-button" icon={mobileLayout ? 'menu' : navigationCollapsed ? 'chevron-right' : 'chevron-left'}
            label={mobileLayout ? sidebarOpen ? '关闭主导航' : '打开主导航' : navigationCollapsed ? '展开菜单栏' : '收缩菜单栏'}
            aria-controls="primary-navigation" aria-expanded={mobileLayout ? sidebarOpen : !navigationCollapsed}
            onClick={toggleNavigation} />
          <WorkContextSwitcher
            activeOption={activeSlot.option}
            availableContexts={availableForActiveType}
            onSwitch={(type, key) => void switchWorkContext(activeContextType === 'INVENTORY' ? 'INVENTORY' : type, key)}
          />
          <WorkspaceTabs tabs={tabs} activeTabId={activeTabId} onActivate={(path) => navigate(path)}
            onClose={closeTab} onManage={manageTabs} />
          <div className="top-actions">
            <ModuleSearch nodes={visibleNavigation} onNavigate={(path) => { closeNavigationAfterNavigate(); navigate(path) }} />
            <span className="top-actions__divider" aria-hidden="true" />
            <div className="top-actions__group">
              <CriticalValueCenter api={activeSlot.api} contextKey={activeContextKey}
                workContextType={activeSlot.option.workContextType}
                onNavigate={(path) => navigate(path)} />
              {activeAuthorities.has('ANNOUNCEMENT.READ') && <AnnouncementCenter api={activeSlot.api}
                contextKey={activeContextKey} />}
              <NotificationCenter api={activeSlot.api} contextKey={activeContextKey}
                onNavigate={(path) => navigate(path)} />
            </div>
            <span className="top-actions__divider" aria-hidden="true" />
            <FullscreenButton />
            <UserAccountMenu api={activeSlot.api} session={session} activeContexts={activeContexts}
              activeContextType={activeSlot.option.workContextType}
              themeColor={themeColor} onThemeChange={setThemeColor}
              onSwitchWorkContext={switchWorkContext} onNavigate={(path) => navigate(path)} onLogout={logout} />
          </div>
        </header>
        <div className="workspace-content">
          {tabs.map((tab) => {
            const requestedType = workContextTypeForPath(tab.path)
            const tabSlot = activeContexts[requestedType] ?? fallbackSlot
            const slotKey = tab.path === '/outpatient/scheduling'
              ? tab.id
              : `${tab.id}:${tabSlot.option.workContextType}:${workContextKey(tabSlot.option)}`
            const tabAuthorities = new Set([...session.authorities, ...(tabSlot.option.authorities ?? [])])
            const requiredAuthority = tab.path === '/billing' ? 'BILLING.ACCESS'
              : requiredAuthorityForPath(NAVIGATION_NODES, tab.path)
            const authorized = (!requiredAuthority || tabAuthorities.has(requiredAuthority)) && canAccessDiagnosticWorkspace(tab.path, tabAuthorities)
            return <div id={`workspace-panel-${encodeURIComponent(tab.id)}`} key={tab.id}
              className="workspace-panel" role="tabpanel" aria-labelledby={`workspace-tab-${encodeURIComponent(tab.id)}`}
              hidden={tab.id !== activeTabId}>
              <FocusLayoutContext.Provider value={{ tabId: tab.id, visible: tab.id === activeTabId, setFocus: setTabFocus }}>
              <div className="page" key={slotKey}>
                {!authorized ? <EmptyState icon="error" title="无权访问该功能"
                  copy={`当前工作上下文缺少权限：${requiredAuthority}`} /> :
                <ChunkLoadBoundary><Suspense fallback={<LoadingState label="正在加载功能…" />}><Routes location={tab.path}>
                  <Route path="/" element={<Dashboard api={tabSlot.api} contextKey={`${tabSlot.option.workContextType}:${workContextKey(tabSlot.option)}`} onStart={() => navigate('/outpatient/registration')}
                    onOpenTasks={() => navigate('/tasks')}
                    onNavigate={(path) => navigate(path)} />} />
                  <Route path="/residents" element={<ResidentCenterWorkspace api={tabSlot.api} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/tasks" element={<TasksWorkspace api={tabSlot.api} contextKey={`${tabSlot.option.workContextType}:${workContextKey(tabSlot.option)}`} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/pharmacy" element={<PharmacyWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/pharmacy/cancel-dispense" element={<PharmacyWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} mode="cancel-dispense" />} />
                  <Route path="/pharmacy/review" element={<PharmacyWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} mode="review" />} />
                  <Route path="/pharmacy/returns" element={<PharmacyWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} mode="returns" />} />
                  <Route path="/pharmacy/query" element={<PharmacyWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} mode="query" />} />
                  <Route path="/pharmacy/ward-delivery" element={<PharmacyWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} mode="ward" />} />
                  <Route path="/pharmacy/warehouse" element={<WarehouseManagement api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/billing" element={<BillingWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} authorities={[...tabAuthorities]} username={session.username} />} />
                  <Route path="/billing/settlement" element={<BillingWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} authorities={[...tabAuthorities]} username={session.username} />} />
                  <Route path="/billing/exceptions" element={<SettlementExceptionWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/billing/query" element={<BillingQueryWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/billing/refunds" element={<RefundManagementWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/billing/payment-reconciliation" element={<PaymentReconciliationWorkspace api={tabSlot.api}
                    contextKey={JSON.stringify([session.tenantId, session.userId, tabSlot.clinicalContext, [...tabAuthorities].sort()])}
                    organizationId={tabSlot.clinicalContext.organization.id} organizationName={tabSlot.clinicalContext.organization.name}
                    authorities={[...tabAuthorities]} />} />
                  <Route path="/billing/daily-close" element={<CashierCloseWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/billing/relief-policies" element={<ReliefPolicyManagement api={tabSlot.api}
                    canManage={tabAuthorities.has('BILLING_RELIEF.MANAGE')} />} />
                  <Route path="/billing/relief-roster" element={<ReliefRosterManagement api={tabSlot.api}
                    canEdit={tabAuthorities.has('BILLING_RELIEF.ROSTER')} />} />
                  <Route path="/billing/relief-records" element={<ReliefRecordQuery api={tabSlot.api} />} />
                  <Route path="/diagnostics/laboratory/reports" element={<DiagnosticReportQuery api={tabSlot.api}
                    requestType="LABORATORY" clinicalContext={tabSlot.clinicalContext} authorities={[...tabAuthorities]} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/diagnostics/examination/reports" element={<DiagnosticReportQuery api={tabSlot.api}
                    requestType="EXAMINATION" clinicalContext={tabSlot.clinicalContext} authorities={[...tabAuthorities]} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/diagnostics/laboratory" element={<LaboratoryWorkspace api={tabSlot.api}
                    authorities={[...tabAuthorities]}
                    clinicalContext={tabSlot.clinicalContext} onDirtyChange={(value) => markDirty(tab.id, value)}
                    onNavigate={(path) => navigate(path)} />} />
                  <Route path="/diagnostics/examination" element={<ExaminationWorkspace api={tabSlot.api}
                    authorities={[...tabAuthorities]}
                    clinicalContext={tabSlot.clinicalContext} onDirtyChange={(value) => markDirty(tab.id, value)}
                    onNavigate={(path) => navigate(path)} />} />
                  <Route path="/skin-tests" element={<SkinTestManagementWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/treatments" element={<TreatmentExecutionWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/printing/batches" element={<ClinicalPrintingWorkspace api={tabSlot.api} />} />
                  <Route path="/care-management" element={<CareManagementWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/outpatient/scheduling" element={<SchedulingWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} departmentOptions={schedulingDepartmentOptions} />} />
                  <Route path="/outpatient/triage" element={<OutpatientTriageWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/outpatient/registration" element={<OutpatientRegistrationWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/outpatient/registration-query" element={<RegistrationQueryWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/outpatient/encounter-query" element={<EncounterQueryWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/outpatient/appointments" element={<AppointmentManagementWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/outpatient/flow" element={<OutpatientFlowWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/outpatient/reception" element={<DoctorWorkstation api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext}
                    canEdit={tabAuthorities.has('OUTPATIENT_RECEPTION.ACCESS') || tabAuthorities.has('ROLE_ADMIN')} />} />
                  <Route path="/outpatient/plan-templates" element={<OutpatientPlanTemplatesWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/inpatient" element={<Navigate to="/inpatient/admissions" replace />} />
                  <Route path="/inpatient/admissions" element={<InpatientAdmissionWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/inpatient/admission-query" element={<InpatientAdmissionQueryWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/inpatient/nurse-station" element={<InpatientNurseStation api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/inpatient/doctor-station" element={<InpatientDoctorStation api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/inpatient/deposits" element={<InpatientDepositWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/inpatient/billing" element={<InpatientBillingWorkspace api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/settings" element={<Navigate to="/settings/parameters" replace />} />
                  <Route path="/settings/organizations" element={<OrganizationsPage api={tabSlot.api} canManage={tabAuthorities.has('IAM.MANAGE')} />} />
                  <Route path="/settings/personnel" element={<PersonnelPage api={tabSlot.api} canManage={tabAuthorities.has('IAM.MANAGE')} />} />
                  <Route path="/settings/organization" element={<Navigate to="/settings/organizations" replace />} />
                  <Route path="/settings/grid-addresses" element={<GridAddressManagement api={tabSlot.api} />} />
                  <Route path="/settings/dispense-routes" element={<DispenseRouteSettings api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/settings/ward-beds" element={<WardBedManagement api={tabSlot.api}
                    organizationId={tabSlot.clinicalContext.organization.id}
                    canManage={tabAuthorities.has('ROLE_ADMIN') || tabAuthorities.has('INPATIENT.BED_ARCHIVE.MANAGE')} />} />
                   <Route path="/settings/medications" element={<BasicDataManagement api={tabSlot.api} scope="medication"
                    organization={tabSlot.clinicalContext.organization} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/settings/services" element={<BasicDataManagement api={tabSlot.api} scope="service"
                    organization={tabSlot.clinicalContext.organization} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/settings/standard-mappings" element={<StandardMappingWorkspace api={tabSlot.api}
                    organization={tabSlot.clinicalContext.organization} />} />
                  <Route path="/settings/insurance-onboarding" element={<InsuranceOnboardingWizard api={tabSlot.api}
                    contextKey={JSON.stringify([session.tenantId, session.userId, tabSlot.clinicalContext])}
                    canProbe={tabAuthorities.has('INSURANCE_PROBE.EXECUTE')} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/settings/insurance-debug" element={<InsuranceDebugPage api={tabSlot.api}
                    canReverse={tabAuthorities.has('ROLE_ADMIN') || tabAuthorities.has('INSURANCE_DEBUG.REVERSE')}
                    canConfigure={tabAuthorities.has('ROLE_ADMIN') || tabAuthorities.has('INSURANCE_DEBUG.CONFIGURE')}
                    canViewRaw={tabAuthorities.has('INSURANCE_DEBUG.RAW')} />} />
                  <Route path="/settings/item-attributes" element={<ItemAttributeWorkspace api={tabSlot.api}
                    onNavigate={(path) => navigate(path)} />} />
                  <Route path="/settings/diseases" element={<BasicDataManagement api={tabSlot.api} scope="disease"
                    organization={tabSlot.clinicalContext.organization} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/settings/operations" element={<BasicDataManagement api={tabSlot.api} scope="operations"
                    organization={tabSlot.clinicalContext.organization} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/settings/master-data" element={<BasicDataManagement api={tabSlot.api} scope="all"
                    organization={tabSlot.clinicalContext.organization} onNavigate={(path) => navigate(path)} />} />
                  <Route path="/settings/organization-catalog" element={<OrganizationCatalogManagement
                    api={tabSlot.api} organization={tabSlot.clinicalContext.organization}
                    canManage={tabAuthorities.has('ORG_CATALOG.MANAGE') || tabAuthorities.has('ROLE_ADMIN')} />} />
                  <Route path="/settings/partners" element={<BusinessPartnerManagement api={tabSlot.api}
                    organization={tabSlot.clinicalContext.organization} />} />
                  <Route path="/settings/business-maintenance" element={<BusinessMaintenance api={tabSlot.api} tenantId={session.tenantId} context={tabSlot.clinicalContext} authorities={session.authorities} />} />
                  <Route path="/settings/business-numbering" element={<BusinessNumberManagement api={tabSlot.api} tenantId={session.tenantId} context={tabSlot.clinicalContext} />} />
                  <Route path="/settings/business-parameters" element={<ParameterManagement api={tabSlot.api} fixedConfigType="BUSINESS" context={{
                    tenantId: session.tenantId,
                    organization: tabSlot.clinicalContext.organization, department: tabSlot.clinicalContext.department,
                    userId: session.userId,
                  }} />} />
                  <Route path="/settings/system-parameters" element={<ParameterManagement api={tabSlot.api} fixedConfigType="SYSTEM" context={{
                    tenantId: session.tenantId,
                    organization: tabSlot.clinicalContext.organization, department: tabSlot.clinicalContext.department,
                    userId: session.userId,
                  }} />} />
                  <Route path="/settings/parameters" element={<ParameterManagement api={tabSlot.api} context={{
                    tenantId: session.tenantId,
                    organization: tabSlot.clinicalContext.organization, department: tabSlot.clinicalContext.department,
                    userId: session.userId,
                  }} />} />
                  <Route path="/settings/print-config" element={<PrintConfigurationPage api={tabSlot.api} />} />
                  <Route path="/settings/print-studio" element={<PrintStudioPage api={tabSlot.api}
                    onOpenConfiguration={() => navigate('/settings/print-config')} />} />
                  <Route path="/settings/payment-channels" element={<PaymentChannelManagement api={tabSlot.api}
                    contextKey={JSON.stringify([session.tenantId, session.userId, tabSlot.clinicalContext, [...tabAuthorities].sort()])}
                    preferredOrganizationId={tabSlot.clinicalContext.organization.id}
                    canManage={tabAuthorities.has('PAYMENT_CONFIGURATION.MANAGE') || tabAuthorities.has('ROLE_ADMIN')} reconciliationAuthorities={[...tabAuthorities]} />} />
                  {(['usage', 'monitor'] as const).map((module) => {
                    const identity = JSON.stringify([session.tenantId, session.userId, workContextKey(tabSlot.option), [...tabAuthorities].sort()])
                    return <Route key={module} path={`/settings/ai-${module}`} element={<ModelStatisticsPage
                      key={identity} api={tabSlot.api} module={module} organizationName={tabSlot.option.organizationName}
                      contextKey={identity} />} />
                  })}
                  <Route path="/settings/ai-assistant" element={<AiConfigurationManagement api={tabSlot.api} />} />
                  <Route path="/settings/dictionaries" element={<DictionaryManagement api={tabSlot.api}
                    onOpenAttributeConfiguration={(dictionaryId) => navigate(`/settings/dictionary-attributes?dictionaryId=${dictionaryId}`)} />} />
                  <Route path="/settings/dictionary-attributes" element={<DictionaryAttributeManagement api={tabSlot.api}
                    context={{ tenantId: session.tenantId, organization: tabSlot.clinicalContext.organization,
                      department: tabSlot.clinicalContext.department }}
                    onNavigate={(path) => navigate(path)} />} />
                  <Route path="/settings/announcements" element={<AnnouncementManagement api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext} />} />
                  <Route path="/settings/presence" element={<PresenceManagement api={tabSlot.api}
                    clinicalContext={tabSlot.clinicalContext}
                    canReadTrend={tabAuthorities.has('PRESENCE.TREND.READ') || tabAuthorities.has('ROLE_ADMIN')}
                    canTerminate={tabAuthorities.has('PRESENCE.SESSION.TERMINATE') || tabAuthorities.has('ROLE_ADMIN')} />} />
                  <Route path="/settings/access-control" element={<AccessControlManagement api={tabSlot.api}
                    context={tabSlot.clinicalContext} />} />
                  <Route path="/quality/medication-rules" element={<MedicationWorkbench api={tabSlot.api} />} />
                  <Route path="/analytics/registration" element={<OutpatientRegistrationReport api={tabSlot.api} />} />
                  <Route path="/analytics/workload" element={<OutpatientWorkloadReport api={tabSlot.api} />} />
                  <Route path="/analytics/explore" element={<AnalyticsEntry api={tabSlot.api} />} />
                  {analyticsEntryEnabled ? (
                    <Route path="/analytics" element={<AnalyticsEntry api={tabSlot.api} />} />
                  ) : (
                    <Route path="/analytics" element={<Navigate to="/analytics/registration" replace />} />
                  )}
                  <Route path="/roadmap/:module" element={<PlannedPage title="后续业务模块" copy="该模块将在门诊主链后按业务优先级接入共享底座。" />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes></Suspense></ChunkLoadBoundary>}
              </div>
              </FocusLayoutContext.Provider>
            </div>
          })}
          {unsavedPrompt}
        </div>
      </main>
    </div>
  )
}

function AccountContextSelect({
  workContextType,
  currentKey,
  options,
  disabled,
  onSelect,
}: {
  workContextType: WorkContextType
  currentKey: string
  options: WorkContextOption[]
  disabled?: boolean
  onSelect: (key: string) => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const selectedOption = options.find((opt) => workContextKey(opt) === currentKey) ?? options[0]

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        rootRef.current?.querySelector<HTMLButtonElement>('.account-context-select__trigger')?.focus()
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const label = selectedOption
    ? `${selectedOption.organizationName}${selectedOption.departmentName ? ` · ${selectedOption.departmentName}` : ''}`
    : '请选择工作科室'

  return (
    <div className="account-context-select" ref={rootRef}>
      <button
        type="button"
        disabled={disabled || options.length === 0}
        className={`account-context-select__trigger ${open ? 'is-open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        title={`${label}（点击切换/查看）`}
      >
        <span className="account-context-select__tag">
          {WORK_CONTEXT_LABELS[workContextType]}
        </span>
        <span className="account-context-select__value">{label}</span>
        {options.length > 1 && <Icon name="chevron-down" className="account-context-select__arrow" />}
      </button>

      {open && (
        <div className="account-context-select__popover" role="listbox" aria-label={`选择${WORK_CONTEXT_LABELS[workContextType]}工作科室`}>
          <div className="account-context-select__list">
            {options.map((option) => {
              const key = workContextKey(option)
              const isSelected = key === currentKey
              return (
                <button
                  key={key}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`account-context-select__option ${isSelected ? 'is-selected' : ''}`}
                  onClick={() => {
                    setOpen(false)
                    onSelect(key)
                  }}
                >
                  <div className="account-context-select__option-main">
                    <strong className="account-context-select__option-dept">
                      {option.departmentName ?? option.organizationName}
                    </strong>
                    {option.organizationName && option.departmentName && (
                      <span className="account-context-select__option-org">{option.organizationName}</span>
                    )}
                  </div>
                  {isSelected && <Icon name="check" className="account-context-select__option-check" />}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

function UserAccountMenu({ api, session, activeContexts, activeContextType, themeColor, onThemeChange, onSwitchWorkContext, onNavigate, onLogout }: {
  api: RhnApi
  session: Session
  activeContexts: Partial<Record<WorkContextType, WorkContextSlot>>
  activeContextType: WorkContextType
  themeColor: ThemeColor
  onThemeChange: (theme: ThemeColor) => void
  onSwitchWorkContext: (contextType: WorkContextType, contextKey: string) => Promise<void>
  onNavigate: (path: string) => void
  onLogout: () => void
}) {
  const [open, setOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [switchingContext, setSwitchingContext] = useState(false)
  const [caCertificatesOpen, setCaCertificatesOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement))
  const menuRef = useRef<HTMLDivElement>(null)
  const queryClient = useQueryClient()

  const availableTypes = (Object.keys(WORK_CONTEXT_LABELS) as WorkContextType[])
    .filter((type) => session.workContexts.some((c) => c.workContextType === type))

  const [selectedType, setSelectedType] = useState<WorkContextType>(() => {
    if (availableTypes.includes(activeContextType)) return activeContextType
    return availableTypes[0] ?? 'GENERAL'
  })

  useEffect(() => {
    if (availableTypes.includes(activeContextType)) {
      setSelectedType(activeContextType)
    }
  }, [activeContextType])

  const fallbackSlot = Object.values(activeContexts)[0]
  const currentActiveSlot = (activeContexts[activeContextType] ?? fallbackSlot)!
  const targetSlot = activeContexts[selectedType]
  const availableForSelectedType = selectableWorkContexts(session.workContexts, selectedType)
  const selectedSlotKey = targetSlot?.option
    ? workContextKey(targetSlot.option)
    : availableForSelectedType[0] ? workContextKey(availableForSelectedType[0]) : ''

  useEffect(() => {
    const updateFullscreen = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', updateFullscreen)
    return () => document.removeEventListener('fullscreenchange', updateFullscreen)
  }, [])

  useEffect(() => {
    if (!open) return
    const closeOnPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      menuRef.current?.querySelector<HTMLButtonElement>('.profile-trigger')?.focus()
    }
    document.addEventListener('pointerdown', closeOnPointerDown)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointerDown)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  function navigateFromMenu(path: string) {
    setOpen(false)
    onNavigate(path)
  }

  async function refreshWorkspace() {
    setRefreshing(true)
    try {
      await queryClient.invalidateQueries({ refetchType: 'active' })
    } finally {
      setRefreshing(false)
    }
  }

  async function toggleFullscreen() {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  }

  async function changeWorkContext(type: WorkContextType, nextContextKey: string) {
    if (nextContextKey === selectedSlotKey) return
    setSwitchingContext(true)
    try {
      await onSwitchWorkContext(type, nextContextKey)
    } finally {
      setSwitchingContext(false)
    }
  }

  return <div className="account-menu" ref={menuRef}>
    <button type="button" className="profile-trigger" aria-expanded={open}
      aria-controls="account-menu-panel" onClick={() => setOpen((current) => !current)}>
      <span className="avatar" aria-hidden="true">{session.username.slice(0, 1).toUpperCase()}</span>
      <span className="profile-copy"><strong>{session.username}</strong><span>{currentActiveSlot.clinicalContext.department.name}</span></span>
      <Icon name={open ? 'chevron-up' : 'chevron-down'} />
    </button>
    {open && <section id="account-menu-panel" className="account-panel" role="region" aria-label="用户与账户">
      <header className="account-panel__header">
        <span className="avatar" aria-hidden="true">{session.username.slice(0, 1).toUpperCase()}</span>
        <strong title={session.username}>{session.username}</strong>
      </header>

      <div className="account-panel__context">
        <div className="account-panel__section-label">工作科室</div>

        <div className="account-panel__context-group">
          {availableTypes.length > 1 && (
            <div className="account-panel__group-tabs" role="tablist" aria-label="业务类型选择">
              {availableTypes.map((type) => {
                const isSelected = type === selectedType
                return (
                  <button
                    key={type}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`account-panel__group-tab ${isSelected ? 'is-active' : ''}`}
                    onClick={() => setSelectedType(type)}
                  >
                    {WORK_CONTEXT_LABELS[type]}
                  </button>
                )
              })}
            </div>
          )}

          <div className="account-panel__group-body">
            <AccountContextSelect
              workContextType={selectedType}
              currentKey={selectedSlotKey}
              options={availableForSelectedType}
              disabled={switchingContext}
              onSelect={(nextKey) => void changeWorkContext(selectedType, nextKey)}
            />
          </div>
        </div>
      </div>

      <div className="account-panel__font-section"><FontSizeControl /></div>

      <div className="account-panel__theme-section">
        <div className="account-panel__section-label">主题颜色</div>
        <div className="account-panel__theme-grid" role="radiogroup" aria-label="系统主色调选择">
          {THEME_OPTIONS.map((theme) => (
            <button key={theme.id} type="button" role="radio" aria-checked={themeColor === theme.id}
              className={`account-panel__theme-btn ${themeColor === theme.id ? 'is-active' : ''}`}
              title={theme.desc} onClick={() => onThemeChange(theme.id)}>
              <span className={`account-panel__theme-dot is-${theme.id}`} aria-hidden="true" />
              <span>{theme.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="account-panel__shortcuts" aria-label="快捷操作">
        <button type="button" onClick={() => navigateFromMenu('/')}>
          <Icon name="home" /><span>工作台</span>
        </button>
        <button type="button" onClick={() => navigateFromMenu('/tasks')}>
          <Icon name="tasks" /><span>我的任务</span>
        </button>
        <button type="button" disabled={refreshing} onClick={() => void refreshWorkspace()}>
          <Icon name="refresh" /><span>{refreshing ? '正在刷新' : '刷新数据'}</span>
        </button>
        <button type="button" onClick={() => void toggleFullscreen()}>
          <Icon name="fullscreen" /><span>{fullscreen ? '退出全屏' : '全屏显示'}</span>
        </button>
      </div>

      <div className="account-panel__links">
        <button type="button" onClick={() => navigateFromMenu('/settings/personnel')}>
          <Icon name="user" /><span>人员管理</span><Icon name="chevron-right" />
        </button>
        <button type="button" onClick={() => navigateFromMenu('/settings/parameters')}>
          <Icon name="settings" /><span>常用参数设置</span><Icon name="chevron-right" />
        </button>
        <button type="button" onClick={() => { setOpen(false); setCaCertificatesOpen(true) }}>
          <Icon name="lock" /><span>我的 CA 证书</span><Icon name="chevron-right" />
        </button>
      </div>

      <footer className="account-panel__footer">
        <span title={session.tenantId}>租户 {session.tenantId}</span>
        <button type="button" onClick={onLogout}><Icon name="logout" />退出登录</button>
      </footer>
    </section>}
    {caCertificatesOpen && <CaCertificateDialog api={api} onClose={() => setCaCertificatesOpen(false)} />}
  </div>
}

export function NotificationCenter({ api, contextKey, onNavigate }: {
  api: RhnApi; contextKey: string; onNavigate: (path: string) => void
}) {
  const [open, setOpen] = useState(false)
  const queryClient = useQueryClient()
  const summaryKey = ['portal-summary', contextKey]
  const notificationKey = ['portal-notifications', contextKey]
  const summary = useQuery({ queryKey: summaryKey, queryFn: async () => requirePortalSummary(await api.portal.summary()), refetchInterval: 60_000 })
  const notifications = useQuery({ queryKey: notificationKey, queryFn: async () => requirePortalNotifications(await api.portal.notifications.list()), enabled: open })
  const markRead = useMutation({
    mutationFn: api.portal.notifications.markRead,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: notificationKey })
      void queryClient.invalidateQueries({ queryKey: summaryKey })
    },
  })
  const archive = useMutation({
    mutationFn: api.portal.notifications.archive,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: notificationKey })
      void queryClient.invalidateQueries({ queryKey: summaryKey })
    },
  })

  function openNotification(id: string, routePath?: string | null) {
    markRead.mutate(id)
    if (routePath) onNavigate(routePath)
    setOpen(false)
  }

  const unread = summary.isSuccess && !summary.isFetching ? summary.data.notifications.unread : undefined
  const unreadDescription = unread !== undefined ? `${unread} 条未读消息`
    : summary.isError ? '未读消息数加载失败' : '正在加载未读消息数…'
  const inboxReady = notifications.isSuccess && !notifications.isFetching
  return <div className="notification-button">
    <IconButton icon="notification" label={unread !== undefined ? `消息，${unread} 条未读` : `消息，${unreadDescription}`}
      onClick={() => setOpen(true)} />
    {unread !== undefined && unread > 0 && <span className="notice"><span className="visually-hidden">有新消息</span></span>}
    {open && <Dialog title="消息中心" eyebrow="工作门户" description={unreadDescription} onClose={() => setOpen(false)}>
      {summary.isError && <EmptyState icon="notification" title="未读数暂不可用" copy={errorMessage(summary.error)}
        action={<Button variant="secondary" onClick={() => void summary.refetch()}>重新加载未读数</Button>} />}
      {(notifications.isPending || notifications.isFetching) && <LoadingState label="正在加载消息…" />}
      {notifications.isError && <EmptyState icon="notification" title="消息列表加载失败" copy={errorMessage(notifications.error)}
        action={<Button variant="secondary" onClick={() => void notifications.refetch()}>重新加载消息</Button>} />}
      {(markRead.error || archive.error) && <Alert duration={null}>{errorMessage(markRead.error || archive.error)}</Alert>}
      {inboxReady && notifications.data.length === 0 && <EmptyState icon="notification"
        title="暂无消息" copy="任务变化和业务事件会在这里形成可追踪通知。" />}
      {inboxReady && notifications.data.length > 0 && <div className="notification-list">
        {notifications.data.map((notification) => <article className={`notification-item ${notification.status === 'UNREAD' ? 'is-unread' : ''}`}
          key={notification.id}>
          <button type="button" className="notification-item__main"
            onClick={() => openNotification(notification.id, notification.routePath)}>
            <span><strong>{notification.title}</strong>
              {notification.status === 'UNREAD' ? <StatusBadge tone="info">未读</StatusBadge> : <StatusBadge tone="neutral">已读</StatusBadge>}</span>
            <p>{notification.message}</p><small>{formatTime(notification.createdAt)}</small>
          </button>
          <Button variant="text" size="sm" busy={archive.isPending} onClick={() => archive.mutate(notification.id)}>归档</Button>
        </article>)}
      </div>}
    </Dialog>}
  </div>
}

function WorkContextSwitcher({
  activeOption,
  availableContexts,
  onSwitch,
}: {
  activeOption: WorkContextOption
  availableContexts: WorkContextOption[]
  onSwitch: (workContextType: WorkContextType, key: string) => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const activeKey = workContextKey(activeOption)
  const currentLabel = `${WORK_CONTEXT_LABELS[activeOption.workContextType]} · ${activeOption.departmentName ?? activeOption.organizationName}`

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        rootRef.current?.querySelector<HTMLButtonElement>('.context-switcher__trigger')?.focus()
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  return (
    <div className="context context-switcher" ref={rootRef}>
      <button
        type="button"
        className={`context-switcher__trigger ${open ? 'is-open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`切换工作科室，当前：${currentLabel}`}
        title={`${currentLabel}（点击切换）`}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="context-switcher__type-tag">
          {WORK_CONTEXT_LABELS[activeOption.workContextType]}
        </span>
        <strong className="context-switcher__title">
          {activeOption.departmentName ?? activeOption.organizationName}
        </strong>
        <Icon name="chevron-down" className="context-switcher__arrow" />
      </button>

      {open && (
        <div className="context-switcher__popover" role="listbox" aria-label="切换工作科室与机构">
          <div className="context-switcher__list">
            {availableContexts.map((context) => {
              const key = workContextKey(context)
              const isSelected = key === activeKey
              return (
                <button
                  key={key}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`context-switcher__option ${isSelected ? 'is-selected' : ''}`}
                  onClick={() => {
                    setOpen(false)
                    onSwitch(context.workContextType, key)
                  }}
                >
                  <div className="context-switcher__option-left">
                    <span className="context-switcher__option-tag">
                      {WORK_CONTEXT_LABELS[context.workContextType]}
                    </span>
                    <div className="context-switcher__option-text">
                      <strong className="context-switcher__option-dept">
                        {context.departmentName ?? context.organizationName}
                      </strong>
                      {context.organizationName && context.departmentName && (
                        <span className="context-switcher__option-org">{context.organizationName}</span>
                      )}
                    </div>
                  </div>
                  {isSelected && <Icon name="check" className="context-switcher__option-check" />}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

function FullscreenButton() {
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(typeof document !== 'undefined' && document.fullscreenElement))

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange)
  }, [])

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
      } else {
        await document.documentElement.requestFullscreen()
      }
    } catch {
      // ignore
    }
  }

  return <IconButton
    icon={isFullscreen ? 'minimize' : 'fullscreen'}
    label={isFullscreen ? '退出全屏' : '全屏显示'}
    onClick={() => void toggleFullscreen()}
  />
}

function WorkspaceTabs({ tabs, activeTabId, onActivate, onClose, onManage }: {
  tabs: WorkspaceTab[]
  activeTabId: string
  onActivate: (path: string) => void
  onClose: (id: string) => void
  onManage: (action: WorkspaceTabAction, targetTabId?: string) => void
}) {
  const [managementOpen, setManagementOpen] = useState(false)
  const [managementPosition, setManagementPosition] = useState<{ x: number; y: number } | null>(null)
  const [contextMenu, setContextMenu] = useState<{ tabId: string; x: number; y: number } | null>(null)
  const managementRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  const [canScrollRight, setCanScrollRight] = useState(false)

  const toggleManagement = () => {
    if (managementOpen) {
      setManagementOpen(false)
      return
    }
    const rect = managementRef.current?.getBoundingClientRect()
    if (rect) {
      const menuWidth = 190
      const margin = 8
      setManagementPosition({
        x: Math.max(margin, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - margin)),
        y: rect.bottom + 4,
      })
      setManagementOpen(true)
    }
  }

  const checkScroll = useCallback(() => {
    const el = trackRef.current
    if (!el) return
    const hasOverflow = el.scrollWidth > el.clientWidth + 8
    setCanScrollLeft(hasOverflow && el.scrollLeft > 4)
    setCanScrollRight(hasOverflow && el.scrollLeft < el.scrollWidth - el.clientWidth - 4)
  }, [])

  useEffect(() => {
    checkScroll()
    const el = trackRef.current
    if (!el) return
    const observer = new ResizeObserver(checkScroll)
    observer.observe(el)
    el.addEventListener('scroll', checkScroll, { passive: true })
    window.addEventListener('resize', checkScroll)
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', checkScroll)
      window.removeEventListener('resize', checkScroll)
    }
  }, [checkScroll, tabs.length])

  useEffect(() => {
    const activeEl = document.getElementById(`workspace-tab-${encodeURIComponent(activeTabId)}`)
    activeEl?.scrollIntoView({
      behavior: 'smooth', block: 'nearest', inline: 'nearest',
    })
    checkScroll()
  }, [activeTabId, checkScroll])

  const scrollBy = (offset: number) => {
    trackRef.current?.scrollBy({ left: offset, behavior: 'smooth' })
  }

  useEffect(() => {
    if (!managementOpen) return
    const updatePosition = () => {
      const rect = managementRef.current?.getBoundingClientRect()
      if (rect) {
        const menuWidth = 190
        const margin = 8
        setManagementPosition({
          x: Math.max(margin, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - margin)),
          y: rect.bottom + 4,
        })
      }
    }
    const closeOnPointerDown = (event: PointerEvent) => {
      if (
        !managementRef.current?.contains(event.target as Node) &&
        !(event.target as Element).closest?.('#workspace-tab-management-menu')
      ) {
        setManagementOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setManagementOpen(false)
      managementRef.current?.querySelector<HTMLButtonElement>('.workspace-tabs__management-trigger')?.focus()
    }
    document.addEventListener('pointerdown', closeOnPointerDown)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointerDown)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [managementOpen])

  useEffect(() => {
    if (!contextMenu) return
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(
      '#workspace-tab-context-menu button:not(:disabled)',
    )?.focus())
    const closeContextMenu = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.workspace-tab-context-menu')) setContextMenu(null)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      const targetTabId = contextMenu.tabId
      setContextMenu(null)
      document.getElementById(`workspace-tab-${encodeURIComponent(targetTabId)}`)?.focus()
    }
    const closeOnScroll = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('.workspace-tab-context-menu')) {
        return
      }
      setContextMenu(null)
    }
    const closeOnResize = () => setContextMenu(null)
    document.addEventListener('pointerdown', closeContextMenu)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('resize', closeOnResize)
    window.addEventListener('scroll', closeOnScroll, true)
    return () => {
      document.removeEventListener('pointerdown', closeContextMenu)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('resize', closeOnResize)
      window.removeEventListener('scroll', closeOnScroll, true)
    }
  }, [contextMenu])

  function runManagementAction(action: WorkspaceTabAction, targetTabId = activeTabId) {
    setManagementOpen(false)
    setContextMenu(null)
    onManage(action, targetTabId)
  }

  function openContextMenu(tabId: string, x: number, y: number) {
    const margin = 8
    const menuWidth = 200
    const estimatedHeight = Math.min(window.innerHeight - margin * 2, 190 + (tabs.length > 1 ? 40 + Math.min(tabs.length * 34, 224) : 0))
    setManagementOpen(false)
    setContextMenu({
      tabId,
      x: Math.max(margin, Math.min(x, window.innerWidth - menuWidth - margin)),
      y: Math.max(margin, Math.min(y, window.innerHeight - estimatedHeight - margin)),
    })
  }

  function handleTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number, tabId: string) {
    if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
      event.preventDefault()
      const bounds = event.currentTarget.getBoundingClientRect()
      openContextMenu(tabId, bounds.left + 24, bounds.bottom - 4)
      return
    }
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length : (index + 1) % tabs.length
    const nextTab = tabs[nextIndex]
    onActivate(nextTab.path)
    requestAnimationFrame(() => document.getElementById(`workspace-tab-${encodeURIComponent(nextTab.id)}`)?.focus())
  }

  return <nav className="workspace-tabs" aria-label="已打开页面">
    {canScrollLeft && (
      <IconButton
        className="workspace-tabs__scroll-btn workspace-tabs__scroll-btn--left"
        icon="chevron-left"
        label="向左滚动标签页"
        onClick={() => scrollBy(-200)}
      />
    )}

    <div ref={trackRef} className="workspace-tabs__track" role="tablist" aria-label="工作区标签页">
      {tabs.map((tab, index) => {
        const isPinned = !tab.closeable && tab.id === 'home'
        return <div
          className={`workspace-tab ${tab.id === activeTabId ? 'active' : ''} ${isPinned ? 'workspace-tab--pinned' : ''} ${contextMenu?.tabId === tab.id ? 'context-target' : ''}`}
          key={tab.id} onContextMenu={(event) => {
            event.preventDefault()
            openContextMenu(tab.id, event.clientX, event.clientY)
          }}>
          <button id={`workspace-tab-${encodeURIComponent(tab.id)}`} className="workspace-tab__main" type="button"
            role="tab" aria-selected={tab.id === activeTabId}
            aria-controls={`workspace-panel-${encodeURIComponent(tab.id)}`} tabIndex={tab.id === activeTabId ? 0 : -1}
            title={`${tab.title}（右键管理）`} onClick={() => onActivate(tab.path)}
            onKeyDown={(event) => handleTabKeyDown(event, index, tab.id)}
            onAuxClick={(event) => { if (event.button === 1 && tab.closeable) onClose(tab.id) }}>
            <Icon name={tab.icon} /><span>{tab.title}</span>
          </button>
          {tab.closeable && <IconButton className="workspace-tab__close" icon="close" label={`关闭${tab.title}`}
            onClick={() => onClose(tab.id)} />}
        </div>
      })}
    </div>

    {canScrollRight && (
      <IconButton
        className="workspace-tabs__scroll-btn workspace-tabs__scroll-btn--right"
        icon="chevron-right"
        label="向右滚动标签页"
        onClick={() => scrollBy(200)}
      />
    )}

    <div className="workspace-tabs__management" ref={managementRef}>
      <IconButton className="workspace-tabs__management-trigger" icon="chevron-down"
        label="管理标签页" aria-haspopup="menu" aria-expanded={managementOpen}
        aria-controls="workspace-tab-management-menu" onClick={toggleManagement} />
    </div>
    {managementOpen && managementPosition && createPortal(<WorkspaceTabManagementMenu id="workspace-tab-management-menu"
      className="workspace-tab-context-menu" tabs={tabs} targetTabId={activeTabId}
      style={{ left: managementPosition.x, top: managementPosition.y }}
      onAction={(action) => runManagementAction(action)}
      onActivate={(path) => { setManagementOpen(false); onActivate(path) }} />, document.body)}
    {contextMenu && createPortal(<WorkspaceTabManagementMenu id="workspace-tab-context-menu"
      className="workspace-tab-context-menu" tabs={tabs} targetTabId={contextMenu.tabId}
      style={{ left: contextMenu.x, top: contextMenu.y }}
      onAction={(action) => runManagementAction(action, contextMenu.tabId)}
      onActivate={(path) => { setContextMenu(null); onActivate(path) }} />, document.body)}
  </nav>
}

function WorkspaceTabManagementMenu({ id, className, tabs, targetTabId, style, onAction, onActivate }: {
  id: string
  className: string
  tabs: WorkspaceTab[]
  targetTabId: string
  style?: CSSProperties
  onAction: (action: WorkspaceTabAction) => void
  onActivate?: (path: string) => void
}) {
  const targetIndex = tabs.findIndex((tab) => tab.id === targetTabId)
  const canCloseTarget = tabs[targetIndex]?.closeable ?? false
  const canCloseLeft = tabs.slice(0, Math.max(targetIndex, 0)).some((tab) => tab.closeable)
  const canCloseRight = targetIndex >= 0 && tabs.slice(targetIndex + 1).some((tab) => tab.closeable)
  const canCloseOthers = tabs.some((tab) => tab.closeable && tab.id !== targetTabId)
  const canCloseAll = tabs.some((tab) => tab.closeable)

  return <div id={id} className={`workspace-tab-menu ${className}`} style={style} role="menu">
    <div className="workspace-tab-menu__section">
      <button type="button" role="menuitem" disabled={!canCloseTarget}
        onClick={() => onAction('close-active')}>关闭当前标签</button>
      <button type="button" role="menuitem" disabled={!canCloseOthers}
        onClick={() => onAction('close-others')}>关闭其他标签</button>
      <button type="button" role="menuitem" disabled={!canCloseLeft}
        onClick={() => onAction('close-left')}>关闭左侧标签</button>
      <button type="button" role="menuitem" disabled={!canCloseRight}
        onClick={() => onAction('close-right')}>关闭右侧标签</button>
      <button type="button" role="menuitem" disabled={!canCloseAll}
        onClick={() => onAction('close-all')}>关闭全部标签</button>
    </div>
    {onActivate && tabs.length > 1 && <div className="workspace-tab-menu__list-section">
      <div className="workspace-tab-menu__title">已打开页面 ({tabs.length})</div>
      <div className="workspace-tab-menu__tabs-list">
        {tabs.map((tab) => {
          const isActive = tab.id === targetTabId
          return <button
            key={tab.id}
            type="button"
            className={`workspace-tab-menu__tab-item ${isActive ? 'is-active' : ''}`}
            onClick={() => onActivate(tab.path)}
          >
            <Icon name={tab.icon} />
            <span>{tab.title}</span>
            {isActive && <Icon name="check" className="workspace-tab-menu__check" />}
          </button>
        })}
      </div>
    </div>}
  </div>
}

function NavigationTree({ nodes, pathname, collapsed, expandedDirectories, onToggleDirectory,
  onCollapsedDirectory, onNavigate, onHover, onHoverEnd, openCollapsedDirectoryId, depth = 0 }: {
  nodes: NavigationNode[]
  pathname: string
  collapsed: boolean
  expandedDirectories: Set<string>
  onToggleDirectory: (id: string) => void
  onCollapsedDirectory: (node: NavigationNode, element: HTMLElement) => void
  onNavigate: () => void
  onHover: (node: NavigationNode, element: HTMLElement) => void
  onHoverEnd: (node: NavigationNode) => void
  openCollapsedDirectoryId?: string
  depth?: number
}) {
  const depthClass = `nav-depth-${Math.min(depth, 2)}`

  return <>
    {nodes.map((node, index) => {
      const directory = Boolean(node.children?.length)
      const active = navigationNodeMatchesPath(node, pathname)
      const expanded = directory && expandedDirectories.has(node.id)
      const flyoutOpen = collapsed && openCollapsedDirectoryId === node.id
      const itemClass = `nav-item ${depthClass} ${active ? 'active' : ''} ${node.muted ? 'muted' : ''} ${flyoutOpen ? 'flyout-open' : ''}`
      const divider = depth === 0 && index > 0 && node.sectionBreak
        ? <div className="nav-section-divider" role="separator" /> : null
      const hoverProps = {
        onMouseEnter: (event: React.MouseEvent<HTMLElement>) => onHover(node, event.currentTarget),
        onMouseLeave: () => onHoverEnd(node),
        onFocus: (event: React.FocusEvent<HTMLElement>) => onHover(node, event.currentTarget),
        onBlur: () => onHoverEnd(node),
      }

      if (!directory && node.to) {
        const content = <>
          <NavigationGlyph node={node} />
          <span className="nav-label">{node.label}</span>
          {(node.id === 'billing-settlement' || node.id === 'billing-exceptions') && <BillingExceptionNavBadge />}
        </>
        return <Fragment key={node.id}>
          {divider}
          <div className="nav-node">
            {node.fullPageNavigation
              ? <a href={node.to} className={itemClass} aria-label={node.label}
                title={collapsed ? undefined : node.label} onClick={onNavigate} {...hoverProps}>{content}</a>
              : <NavLink to={node.to} end={node.end} className={itemClass} aria-label={node.label}
                title={collapsed ? undefined : node.label} onClick={onNavigate} {...hoverProps}>{content}</NavLink>}
          </div>
        </Fragment>
      }

      const childrenOpen = !collapsed && expanded
      return <Fragment key={node.id}>
        {divider}
        <div className="nav-node nav-directory">
          <button type="button" className={itemClass} aria-label={node.label}
            aria-expanded={collapsed ? flyoutOpen : childrenOpen}
            aria-controls={`navigation-directory-${node.id}`} title={collapsed ? undefined : node.label}
            onClick={(event) => collapsed ? onCollapsedDirectory(node, event.currentTarget) : onToggleDirectory(node.id)}
            {...hoverProps}>
            <NavigationGlyph node={node} />
            <span className="nav-label">{node.label}</span>
            <Icon className="nav-directory-chevron" name={childrenOpen ? 'chevron-down' : 'chevron-right'} />
          </button>
          <div id={`navigation-directory-${node.id}`} className={`nav-children ${childrenOpen ? 'open' : ''}`}
            aria-hidden={!childrenOpen}>
            <div className="nav-children__inner" inert={!childrenOpen || undefined}>
              <NavigationTree nodes={node.children ?? []} pathname={pathname} collapsed={collapsed}
                expandedDirectories={expandedDirectories} onToggleDirectory={onToggleDirectory}
                onCollapsedDirectory={onCollapsedDirectory} onNavigate={onNavigate}
                onHover={onHover} onHoverEnd={onHoverEnd} openCollapsedDirectoryId={openCollapsedDirectoryId}
                depth={depth + 1} />
            </div>
          </div>
        </div>
      </Fragment>
    })}
  </>
}

function NavigationGlyph({ node }: { node: NavigationNode }) {
  return <span className="nav-icon">
    {node.icon ? <Icon name={node.icon} /> : <span className="nav-fallback-glyph">{node.label.trim().charAt(0)}</span>}
  </span>
}

function CollapsedNavigationFlyout({ node, top, pathname, expandedDirectories, onToggleDirectory, onNavigate,
  onMouseEnter, onMouseLeave }: {
  node: NavigationNode
  top: number
  pathname: string
  expandedDirectories: Set<string>
  onToggleDirectory: (id: string) => void
  onNavigate: () => void
  onMouseEnter: () => void
  onMouseLeave: () => void
}) {
  return <section className="collapsed-nav-flyout" aria-label={`${node.label}子菜单`}
    style={{ top, maxHeight: `calc(100dvh - ${top + 8}px)` }} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
    <header className="collapsed-nav-flyout__header"><strong>{node.label}</strong></header>
    <nav className="collapsed-nav-flyout__body" aria-label={`${node.label}目录`}>
      <NavigationTree nodes={node.children ?? []} pathname={pathname} collapsed={false}
        expandedDirectories={expandedDirectories} onToggleDirectory={onToggleDirectory}
        onCollapsedDirectory={() => undefined} onNavigate={onNavigate}
        onHover={() => undefined} onHoverEnd={() => undefined} />
    </nav>
  </section>
}
