import { describe, expect, it } from 'vitest'
import type { WorkContextOption } from '../shared/rhnApi'
import { canAccessDiagnosticWorkspace, NAVIGATION_NODES, selectableWarehouseContexts, selectableWorkContexts, tabForPath, THEME_OPTIONS, workContextTypeForPath } from './AppShell'

describe('AppShell work context routing', () => {
  it('places institution payment configuration under system settings with its dedicated permission', () => {
    const settings = NAVIGATION_NODES.find(node => node.label === '系统设置')
    expect(settings?.children?.find(node => node.id === 'payment-channels')).toMatchObject({
      label: '支付渠道', to: '/settings/payment-channels', requiredAuthority: 'PAYMENT_CONFIGURATION.MANAGE',
    })
    expect(tabForPath('/settings/payment-channels')).toMatchObject({ title: '支付渠道', icon: 'settings' })
    const orgOps = NAVIGATION_NODES.find(node => node.id === 'organization-operations')
    expect(orgOps?.children?.find(node => node.id === 'ward-beds')).toMatchObject({
      label: '病区床位维护', to: '/settings/ward-beds', requiredAuthority: 'INPATIENT.BED_ARCHIVE.MANAGE',
    })
    expect(tabForPath('/settings/ward-beds')).toMatchObject({ title: '病区床位维护', icon: 'bed' })
  })
  it('groups laboratory, examination, skin tests, treatments and clinical printing under medtech-services', () => {
    const medtech = NAVIGATION_NODES.find((node) => node.id === 'medtech-services')
    expect(medtech).toBeDefined()
    expect(medtech?.label).toBe('医技管理')
    const children = medtech?.children?.map((child) => child.id) ?? []
    expect(children).toEqual(['laboratory', 'laboratory-reports', 'examination', 'examination-reports', 'skin-tests', 'treatments', 'clinical-printing'])
    expect(children).not.toContain('diagnostics')

    const outpatient = NAVIGATION_NODES.find((node) => node.id === 'outpatient-services')
    expect(outpatient).toBeDefined()
    const outpatientChildren = outpatient?.children?.map((child) => child.id) ?? []
    expect(outpatientChildren).not.toContain('laboratory')
    expect(outpatientChildren).not.toContain('examination')
    expect(outpatientChildren).not.toContain('skin-tests')
    expect(outpatientChildren).not.toContain('treatments')
    expect(outpatientChildren).not.toContain('clinical-printing')
  })

  it('matches diagnostic workbench menus exactly so report queries do not select both entries', () => {
    const nodes = NAVIGATION_NODES.find(node => node.id === 'medtech-services')!.children!
    for (const category of ['laboratory', 'examination']) {
      expect(nodes.find(node => node.id === category)).toMatchObject({ to: `/diagnostics/${category}`, end: true })
    }
  })

  it('keeps menu groups cohesive: front desk vs clinic, billing owns inpatient fees, settings merged', () => {
    const ids = (gid: string) => NAVIGATION_NODES.find((node) => node.id === gid)?.children?.map((c) => c.id) ?? []
    expect(ids('outpatient-front')).toEqual(['outpatient-triage', 'outpatient-flow', 'outpatient-registration',
      'outpatient-registration-query', 'outpatient-appointments', 'outpatient-scheduling'])
    expect(ids('outpatient-services')).toEqual(['outpatient-reception', 'outpatient-encounter-query', 'outpatient-plan-templates'])
    expect(ids('inpatient-services')).not.toContain('inpatient-deposits')
    expect(ids('billing-management')).toEqual(expect.arrayContaining(['inpatient-deposits', 'inpatient-billing']))
    expect(NAVIGATION_NODES.find((node) => node.id === 'business-config')).toBeUndefined()
    expect(ids('system-settings')).toEqual(expect.arrayContaining(['payment-channels', 'business-parameters', 'access-control', 'dictionaries']))
    const leafIds = NAVIGATION_NODES.flatMap((node) => node.children?.map((c) => c.id) ?? [node.id])
    expect(new Set(leafIds).size).toBe(leafIds.length)
  })

  it('requires category rights for medical technology menus and retained tab paths', () => {
    const lab = new Set(['DIAGNOSTICS.ACCESS', 'DIAGNOSTICS.LABORATORY.VIEW'])
    expect(canAccessDiagnosticWorkspace('/diagnostics/laboratory?encounterId=e1', lab)).toBe(true)
    expect(canAccessDiagnosticWorkspace('/diagnostics/examination', lab)).toBe(false)
    expect(canAccessDiagnosticWorkspace('/diagnostics/laboratory/reports', lab)).toBe(true)
    expect(canAccessDiagnosticWorkspace('/diagnostics/examination/reports', lab)).toBe(false)
    expect(tabForPath('/diagnostics/laboratory/reports')).toMatchObject({ title: '检验报告查询' })
    expect(tabForPath('/diagnostics/examination/reports')).toMatchObject({ title: '检查报告查询' })
    expect(canAccessDiagnosticWorkspace('/diagnostics/laboratory', new Set(['DIAGNOSTICS.ACCESS']))).toBe(false)
    expect(canAccessDiagnosticWorkspace('/diagnostics/examination', new Set(['DIAGNOSTICS.EXAMINATION.SIGN']))).toBe(true)
  })
  it('routes inpatient workspaces to the ward context independently from outpatient clinics', () => {
    expect(workContextTypeForPath('/inpatient')).toBe('NURSING')
    expect(workContextTypeForPath('/inpatient/orders?episodeId=1')).toBe('NURSING')
    expect(workContextTypeForPath('/outpatient/reception')).toBe('CLINICAL')
    expect(workContextTypeForPath('/billing/settlement')).toBe('CLINICAL')
    expect(workContextTypeForPath('/billing/query')).toBe('CLINICAL')
  })

  it('routes medical technology workspaces to the MEDTECH context independently from outpatient clinics', () => {
    expect(workContextTypeForPath('/diagnostics/laboratory')).toBe('MEDTECH')
    expect(workContextTypeForPath('/diagnostics/examination')).toBe('MEDTECH')
    expect(workContextTypeForPath('/diagnostics/laboratory?status=READY')).toBe('MEDTECH')
    expect(workContextTypeForPath('/skin-tests')).toBe('MEDTECH')
    expect(workContextTypeForPath('/treatments')).toBe('MEDTECH')
    expect(workContextTypeForPath('/printing/batches')).toBe('MEDTECH')
  })

  it('keeps the four pharmacy functions in the pharmacy context while warehouse remains independent', () => {
    expect(workContextTypeForPath('/pharmacy')).toBe('PHARMACY')
    expect(workContextTypeForPath('/pharmacy/returns')).toBe('PHARMACY')
    expect(workContextTypeForPath('/pharmacy/query')).toBe('PHARMACY')
    expect(workContextTypeForPath('/pharmacy/ward-delivery')).toBe('PHARMACY')
    expect(workContextTypeForPath('/pharmacy/warehouse')).toBe('INVENTORY')
  })

  it('keeps only department-scoped contexts selectable by a business workspace', () => {
    const contexts = [
      {
        organizationId: null,
        departmentId: null,
        organizationName: null,
        departmentName: null,
        workContextType: 'GENERAL',
        dataScopeType: 'TENANT',
        roleCodes: ['PRESENCE_ADMIN'],
      },
      {
        organizationId: 'org-1',
        departmentId: 'ward-1',
        organizationName: '青禾镇中心卫生院',
        departmentName: '综合病区',
        workContextType: 'GENERAL',
        dataScopeType: 'DEPARTMENT',
        roleCodes: ['PORTAL_OPERATOR'],
      },
    ] as unknown as WorkContextOption[]

    expect(selectableWorkContexts(contexts, 'GENERAL')).toEqual([contexts[1]])
  })

  it('allows selecting both INVENTORY and PHARMACY departments in warehouse management', () => {
    const contexts = [
      {
        organizationId: 'org-1',
        departmentId: 'wh-1',
        departmentName: '中心药库',
        workContextType: 'INVENTORY',
      },
      {
        organizationId: 'org-1',
        departmentId: 'ph-1',
        departmentName: '门诊药房',
        workContextType: 'PHARMACY',
      },
      {
        organizationId: 'org-1',
        departmentId: 'ph-2',
        departmentName: '住院药房',
        workContextType: 'PHARMACY',
      },
      {
        organizationId: 'org-1',
        departmentId: 'clinic-1',
        departmentName: '全科门诊',
        workContextType: 'CLINICAL',
      },
    ] as unknown as WorkContextOption[]

    const warehouseContexts = selectableWarehouseContexts(contexts)
    expect(warehouseContexts.map((c) => c.departmentName)).toEqual([
      '中心药库',
      '门诊药房',
      '住院药房',
    ])
  })

  it('filters selectable departments specifically for MEDTECH workspaces', () => {
    const contexts = [
      {
        organizationId: 'org-1',
        departmentId: 'lab-1',
        departmentName: '医学检验科',
        workContextType: 'MEDTECH',
      },
      {
        organizationId: 'org-1',
        departmentId: 'pac-1',
        departmentName: '医学影像科',
        workContextType: 'MEDTECH',
      },
      {
        organizationId: 'org-1',
        departmentId: 'clinic-1',
        departmentName: '全科门诊',
        workContextType: 'CLINICAL',
      },
    ] as unknown as WorkContextOption[]

    const medtechContexts = selectableWorkContexts(contexts, 'MEDTECH')
    expect(medtechContexts.map((c) => c.departmentName)).toEqual([
      '医学检验科',
      '医学影像科',
    ])
  })

  it('opens every in-app navigation entry in a workspace tab', () => {
    type Node = (typeof NAVIGATION_NODES)[number] & { children?: Node[]; fullPageNavigation?: boolean }
    const leaves = (nodes: Node[]): Node[] => nodes.flatMap((node) => node.children ? leaves(node.children) : [node])
    const missing = leaves(NAVIGATION_NODES as Node[])
      .filter((node) => node.to && !node.fullPageNavigation && tabForPath(node.to)?.path !== node.to)
      .map((node) => node.to)
    expect(missing).toEqual([])
    expect(tabForPath('/billing/relief-policies')).toMatchObject({ title: '惠民政策', closeable: true })
    expect(tabForPath('/billing/relief-roster')).toMatchObject({ title: '惠民资格名单', closeable: true })
  })

  it('opens design and configuration in separate print workspace tabs', () => {
    expect(tabForPath('/settings/print-config')).toMatchObject({
      path: '/settings/print-config',
      title: '打印配置',
      icon: 'print',
    })
    expect(tabForPath('/settings/print-studio')).toMatchObject({
      path: '/settings/print-studio',
      title: '打印设计',
      icon: 'print',
    })
  })

  it('opens resident center, medication rules and analytics in workspace tabs', () => {
    expect(tabForPath('/residents')).toMatchObject({
      path: '/residents',
      title: '居民中心',
      icon: 'residents',
    })
    expect(tabForPath('/quality/medication-rules')).toMatchObject({
      path: '/quality/medication-rules',
      title: '合理用药规则',
      icon: 'clinical',
    })
    expect(tabForPath('/analytics/registration')).toMatchObject({
      path: '/analytics/registration',
      title: '门诊挂号统计',
      icon: 'residents',
    })
    expect(tabForPath('/analytics/workload')).toMatchObject({
      path: '/analytics/workload',
      title: '门诊就诊工作量',
      icon: 'clinical',
    })
  })

  it('assigns distinctive healthcare icons to doctor stations, nurse stations, diagnostics, and master data', () => {
    expect(tabForPath('/outpatient/reception')).toMatchObject({
      title: '门诊医生站',
      icon: 'stethoscope',
    })
    expect(tabForPath('/inpatient/doctor-station')).toMatchObject({
      title: '住院医生站',
      icon: 'stethoscope',
    })
    expect(tabForPath('/inpatient/nurse-station')).toMatchObject({
      title: '病区护士站',
      icon: 'bed',
    })
    expect(tabForPath('/diagnostics/laboratory')).toMatchObject({
      title: '检验工作台',
      icon: 'flask',
    })
    expect(tabForPath('/diagnostics/examination')).toMatchObject({
      title: '检查工作台',
      icon: 'clinical',
    })
    expect(tabForPath('/skin-tests')).toMatchObject({
      title: '皮试管理',
      icon: 'syringe',
    })
    expect(tabForPath('/treatments')).toMatchObject({
      title: '治疗执行',
      icon: 'syringe',
    })
    expect(tabForPath('/settings/master-data')).toMatchObject({
      title: '基础数据中心',
      icon: 'database',
    })
    expect(tabForPath('/settings/medications')).toMatchObject({
      title: '药品知识与目录',
      icon: 'pill',
    })
    expect(tabForPath('/settings/services')).toMatchObject({
      title: '诊疗服务目录',
      icon: 'clinical',
    })
    expect(tabForPath('/settings/standard-mappings')).toMatchObject({
      title: '标准映射管理',
      icon: 'roadmap',
    })
    expect(tabForPath('/settings/diseases')).toMatchObject({
      title: '疾病与诊断标准',
      icon: 'database',
    })
    expect(tabForPath('/settings/operations')).toMatchObject({
      title: '耗材与运营主数据',
      icon: 'card',
    })
  })

  it('configures ocean-blue (科技海蓝) as the first and primary theme option', () => {
    expect(THEME_OPTIONS[0]).toEqual({
      id: 'ocean-blue',
      label: '科技海蓝',
      desc: 'Element 经典蓝',
    })
    expect(THEME_OPTIONS.map((t) => t.id)).toEqual(['ocean-blue', 'emerald', 'cobalt-indigo', 'forest-pine'])
  })
})
