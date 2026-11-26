import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { RhnApi } from '../rhnApi'
import { ClinicalResourceSearch } from './ClinicalResourceSearch'

describe('ClinicalResourceSearch', () => {
  const mockApi = {
    encounters: {
      orderableMedications: vi.fn(),
    },
    masterData: {
      diseases: vi.fn(),
      medications: vi.fn(),
      services: vi.fn(),
      itemGroups: vi.fn().mockResolvedValue([]),
    },
    outpatientPlanTemplates: { list: vi.fn().mockResolvedValue([]) },
  } as unknown as RhnApi

  it('renders clinical order items with manufacturer, unit price, stock and clinical tags without duplicate pharmacy tag', async () => {
    const user = userEvent.setup()
    const mockMedication = {
      id: 'med-1',
      code: 'MED-001',
      name: '对乙酰氨基酚片',
      preparationSpec: '0.5g',
      preparationUnit: '片',
      sdMedicationType: 'WESTERN',
      sdMedicationTypeText: '西药',
      sdDoseForm: 'TABLET',
      sdDoseFormText: '片剂',
      prescriptionDrug: true,
      essentialDrug: true,
      skinTestRequired: true,
      antimicrobial: false,
      chronicDiseaseDrug: false,
      stockSiteId: 'stock-1',
      stockSiteName: '门诊药房',
      availablePackageQuantity: 49,
      packageUnitName: '盒',
      products: [
        {
          id: 'prod-1',
          code: 'PROD-001',
          name: '对乙酰氨基酚片（泰诺林）',
          manufacturerName: '中美天津史克制药有限公司',
          unitCode: '片', sdStatus: 'ACTIVE', validFrom: '2020-01-01',
          packages: [
            {
              id: 'pkg-1',
              packageSpec: '0.5g*20片/盒',
              unitName: '盒',
              quantityFactor: 20, sdStatus: 'ACTIVE', validFrom: '2020-01-01',
            },
          ],
          prices: [
            {
              id: 'price-1', organizationId: null, sdPriceType: 'SALE', currencyCode: 'CNY', validFrom: '2020-01-01',
              packageId: 'pkg-1',
              price: 15.6,
              sdStatus: 'ACTIVE',
            },
          ],
        },
      ],
    }

    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValueOnce([mockMedication] as never)

    render(
      <ClinicalResourceSearch
        id="test-med-search"
        api={mockApi}
        resource="medication"
        encounterId="enc-101"
        defaultOpen
        onChange={vi.fn()}
      />
    )

    const searchInput = screen.getByPlaceholderText('输入通用名、编码或别名')
    await user.type(searchInput, '对乙')

    const option = await screen.findByRole('option', { name: /对乙酰氨基酚片/ })
    expect(option).toBeInTheDocument()

    // 验证第一行通用信息：药品通用名、制剂规格、剂型、类型及属性标签
    expect(option.textContent).toContain('对乙酰氨基酚片 (0.5g) · 片剂')
    expect(option.textContent).toContain('西药')
    expect(option.textContent).toContain('处方药')
    expect(option.textContent).toContain('基药')
    expect(option.textContent).toContain('需皮试')

    // 验证第二行产品信息：厂家、单价、包装、药房库存（直接显示纯内容，无 label 前缀）
    expect(option.textContent).toContain('中美天津史克制药有限公司')
    expect(option.textContent).toContain('¥15.60/盒')
    expect(option.textContent).toContain('0.5g*20片/盒')
    expect(option.textContent).toContain('门诊药房 (可用: 49盒)')
    expect(option.textContent).not.toContain('厂家:')
    expect(option.textContent).not.toContain('单价:')
    expect(option.textContent).not.toContain('包装:')
    expect(option.textContent).not.toContain('药房:')

    // 重点验证：消除重复！门诊药房绝不能出现在 tags 徽标中
    const tagsContainer = option.querySelector('.ui-remote-search__tags')
    expect(tagsContainer).toBeInTheDocument()
    const tagsText = Array.from(tagsContainer?.querySelectorAll('.ui-remote-search__tag') ?? []).map(
      (el) => el.textContent
    )
    expect(tagsText).toEqual(['西药', '基药', '处方药', '需皮试'])
    expect(tagsText).not.toContain('门诊药房')
  })

  it('displays out-of-stock badge when available quantity is 0', async () => {
    const user = userEvent.setup()
    const outOfStockMed = {
      id: 'med-2',
      code: 'MED-002',
      name: '阿莫西林胶囊',
      preparationSpec: '0.25g',
      sdDoseFormText: '胶囊剂',
      prescriptionDrug: true,
      stockSiteName: '门诊药房',
      availablePackageQuantity: 0,
      packageUnitName: '盒',
      products: [],
    }

    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValueOnce([outOfStockMed] as never)

    render(
      <ClinicalResourceSearch
        id="test-med-search-2"
        api={mockApi}
        resource="medication"
        encounterId="enc-102"
        defaultOpen
        onChange={vi.fn()}
      />
    )

    const searchInput = screen.getByPlaceholderText('输入通用名、编码或别名')
    await user.type(searchInput, '阿莫')

    const option = await screen.findByRole('option', { name: /阿莫西林胶囊/ })
    expect(option.textContent).toContain('门诊药房 (缺药)')
    expect(option.textContent).not.toContain('药房:')
  })

  it('renders service items with the subtype label, unit price and tags', async () => {
    const user = userEvent.setup()
    const mockService = {
      id: 'srv-1', sdStatus: 'ACTIVE', validFrom: '2020-01-01',
      code: 'SRV-001',
      name: '血常规五分类',
      unitCode: '次',
      sdServiceTypeText: '检验',
      serviceSubtype: 'HEMATOLOGY', serviceSubtypeText: '血液体液检测',
      medicalTechnology: true,
      prices: [
        {
          id: 'p-1', organizationId: null, sdPriceType: 'SALE', currencyCode: 'CNY', validFrom: '2020-01-01',
          price: 20.0,
          sdStatus: 'ACTIVE',
        },
      ],
    }

    vi.mocked(mockApi.masterData.services).mockResolvedValueOnce([mockService] as never)

    render(
      <ClinicalResourceSearch
        id="test-srv-search"
        api={mockApi}
        resource="service"
        defaultOpen
        onChange={vi.fn()}
      />
    )

    const searchInput = screen.getByPlaceholderText('输入项目名称、编码或项目类型')
    await user.type(searchInput, '血常规')

    const option = await screen.findByRole('option', { name: /血常规五分类/ })
    // The subtype is a code; doctors see the server-provided label, never the raw code.
    expect(option.textContent).toContain('检验 · 血液体液检测 · 单价：¥20.00/次')
    expect(option.textContent).not.toContain('HEMATOLOGY')
    expect(option.textContent).not.toContain('单价:')
    expect(option.textContent).not.toContain('单位:')
    expect(option.textContent).toContain('医疗技术')
  })

  it('supports pinyin initials search for medications like dyx matching 对乙酰氨基酚片', async () => {
    const user = userEvent.setup()
    const mockMedication = {
      id: 'med-pinyin-1',
      code: 'MED-001',
      name: '对乙酰氨基酚片',
      preparationSpec: '0.5g',
      preparationUnit: '片',
      sdMedicationType: 'WESTERN',
      sdMedicationTypeText: '西药',
      sdDoseFormText: '片剂',
      prescriptionDrug: true,
      stockSiteName: '门诊药房',
      availablePackageQuantity: 10,
      packageUnitName: '盒',
      products: [
        {
          id: 'prod-1',
          name: '对乙酰氨基酚片',
          manufacturerName: '安康制药有限公司',
        },
      ],
    }

    // 当输入拼音 dyx 时，后端带 query 返回空，触发前端候选池拼音匹配
    vi.mocked(mockApi.encounters.orderableMedications)
      .mockResolvedValueOnce([] as never) // query = 'dyx' 返回空
      .mockResolvedValueOnce([mockMedication] as never) // 全量 pool 拉取返回药品

    render(
      <ClinicalResourceSearch
        id="test-pinyin-search"
        api={mockApi}
        resource="medication"
        encounterId="enc-pinyin-1"
        defaultOpen
        onChange={vi.fn()}
      />
    )

    const searchInput = screen.getByPlaceholderText('输入通用名、编码或别名')
    await user.type(searchInput, 'dyx')

    const option = await screen.findByRole('option', { name: /对乙酰氨基酚片/ })
    expect(option).toBeInTheDocument()
    expect(option.textContent).toContain('安康制药有限公司')
  })

  it('supports pinyin initials search in mixed mode for services like xcg matching 血常规五分类', async () => {
    const user = userEvent.setup()
    const mockService = {
      id: 'srv-pinyin-1',
      code: 'SRV-001',
      name: '血常规五分类',
      unitCode: '次',
      sdServiceTypeText: '检验',
      prices: [{ price: 18.0, sdStatus: 'ACTIVE' }],
    }

    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([] as never)
    vi.mocked(mockApi.masterData.services)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([mockService] as never)

    render(
      <ClinicalResourceSearch
        id="test-mixed-pinyin-search"
        api={mockApi}
        resource="mixed"
        encounterId="enc-pinyin-2"
        defaultOpen
        onChange={vi.fn()}
      />
    )

    const searchInput = screen.getByPlaceholderText('输入通用名、编码或别名')
    await user.type(searchInput, 'xcg')

    const option = await screen.findByRole('option', { name: /血常规五分类/ })
    expect(option).toBeInTheDocument()
  })

  it('ranks left-matched items ahead of middle, alias and spec matches in mixed smart mode (AC 1, 2, 4, 7, 10)', async () => {
    const user = userEvent.setup()
    const nonLeftMed = {
      id: 'med-nacl',
      code: 'MED-999',
      name: '复方氯化钠注射液',
      aliasName: '盐水yl',
      preparationSpec: '250ml',
      sdMedicationType: 'WESTERN',
      sdDoseFormText: '注射剂',
      products: [{ id: 'p-nacl', code: 'P-999', name: '复方氯化钠注射液', manufacturerName: '示范制药有限公司', unitCode: '瓶', packages: [], prices: [] }],
    }
    const leftMed = {
      id: 'med-yl',
      code: 'MED-001',
      name: '依替米星氯化钠注射液',
      preparationSpec: '100ml',
      sdMedicationType: 'WESTERN',
      sdDoseFormText: '注射剂',
      products: [],
    }
    const leftService = {
      id: 'srv-yl',
      code: 'SRV-001',
      name: '引流管冲洗',
      unitCode: '次',
      sdServiceType: 'TREATMENT',
      sdServiceTypeText: '治疗',
      prices: [],
    }
    const middleService = {
      id: 'srv-mid',
      code: 'SRV-002',
      name: '胸腔引流管拔除',
      unitCode: '次',
      sdServiceType: 'TREATMENT',
      sdServiceTypeText: '治疗',
      prices: [],
    }
    const leftTemplate = {
      id: 'tpl-yl',
      revision: 1,
      templateKind: 'ORDER_SET',
      scopeType: 'PERSONAL',
      name: '引流护理组套',
      status: 'ACTIVE',
      medications: [],
      services: [],
    }

    vi.mocked(mockApi.encounters.orderableMedications).mockResolvedValue([nonLeftMed, leftMed] as never)
    vi.mocked(mockApi.masterData.services).mockResolvedValue([middleService, leftService] as never)
    vi.mocked(mockApi.masterData.itemGroups).mockResolvedValue([] as never)
    vi.mocked(mockApi.outpatientPlanTemplates.list).mockResolvedValue([leftTemplate] as never)

    render(
      <ClinicalResourceSearch
        id="test-mixed-left-match"
        api={mockApi}
        resource="mixed"
        encounterId="enc-left-1"
        defaultOpen
        onChange={vi.fn()}
      />
    )

    const searchInput = screen.getByPlaceholderText('输入通用名、编码或别名')
    await user.type(searchInput, '  yl  ')

    const options = await screen.findAllByRole('option')
    // 总数保持一致，不丢失条目（AC 7）
    expect(options).toHaveLength(5)
    // 第一层：主名称拼音首字母以 yl 开头（引流管冲洗、引流护理组套）；第二层：别名左匹配（复方氯化钠注射液 alias=盐水yl？不，盐水yl 为中间包含->第三层！）；第三层：非左匹配保持各自顺序
    expect(options.map((el) => el.querySelector('strong')?.textContent)).toEqual([
      '引流管冲洗',
      '引流护理组套',
      '复方氯化钠注射液 (250ml) · 注射剂',
      '依替米星氯化钠注射液 (100ml) · 注射剂',
      '胸腔引流管拔除',
    ])
  })

  it('supports full pinyin left-match, Chinese prefix, single char m vs 250ml spec, case/space invariance, and empty state (AC 2-6, 8, 9)', async () => {
    const user = userEvent.setup()
    const medSpecOnly = {
      id: 'med-spec-m',
      code: 'MED-250',
      name: '复方氯化钠注射液',
      preparationSpec: '250ml',
      sdMedicationType: 'WESTERN',
      products: [],
    }
    const medLeftM = {
      id: 'med-left-m',
      code: 'MED-M',
      name: '吗丁啉',
      preparationSpec: '10mg',
      sdMedicationType: 'WESTERN',
      products: [],
    }
    const srvMiddleYinliu = { id: 'srv-mid-yl', code: 'S-2', name: '中心引流管冲洗', unitCode: '次', prices: [] }
    const srvLeftYinliu = { id: 'srv-left-yl', code: 'S-1', name: '引流管冲洗', unitCode: '次', prices: [] }

    vi.mocked(mockApi.encounters.orderableMedications).mockImplementation(async (_enc, q) => {
      if (q === 'm' || q === 'M') return [medSpecOnly, medLeftM] as never
      return [] as never
    })
    vi.mocked(mockApi.masterData.services).mockImplementation(async (q) => {
      if (q === 'yinliu') return [] as never
      if (q === '引流') return [srvMiddleYinliu, srvLeftYinliu] as never
      if (q === '') return [srvMiddleYinliu, srvLeftYinliu] as never
      return [] as never
    })
    vi.mocked(mockApi.masterData.itemGroups).mockResolvedValue([] as never)
    vi.mocked(mockApi.outpatientPlanTemplates.list).mockResolvedValue([] as never)

    render(
      <ClinicalResourceSearch
        id="test-ac-matrix"
        api={mockApi}
        resource="mixed"
        encounterId="enc-left-2"
        defaultOpen
        onChange={vi.fn()}
      />
    )

    const searchInput = screen.getByPlaceholderText('输入通用名、编码或别名')

    // AC 4 & 5: 单字符 m 与 M 均把 吗丁啉 排在 250ml 之前且顺序一致
    await user.type(searchInput, 'm')
    const lowerOptions = (await screen.findAllByRole('option')).map((el) => el.querySelector('strong')?.textContent)
    expect(lowerOptions).toEqual(['吗丁啉 (10mg)', '复方氯化钠注射液 (250ml)'])

    await user.clear(searchInput)
    await user.type(searchInput, 'M')
    const upperOptions = (await screen.findAllByRole('option')).map((el) => el.querySelector('strong')?.textContent)
    expect(upperOptions).toEqual(lowerOptions)

    // AC 2: 全拼 yinliu 通过兜底检索同样左匹配优先
    await user.clear(searchInput)
    await user.type(searchInput, 'yinliu')
    const fullPinyinOptions = (await screen.findAllByRole('option')).map((el) => el.querySelector('strong')?.textContent)
    expect(fullPinyinOptions).toEqual(['引流管冲洗', '中心引流管冲洗'])

    // AC 3: 中文前缀 引流
    await user.clear(searchInput)
    await user.type(searchInput, '引流')
    const zhOptions = (await screen.findAllByRole('option')).map((el) => el.querySelector('strong')?.textContent)
    expect(zhOptions).toEqual(['引流管冲洗', '中心引流管冲洗'])

    // AC 9: 无匹配项时显示空状态，不残留上次结果
    await user.clear(searchInput)
    await user.type(searchInput, 'zzzznotfound')
    expect(await screen.findByText('未找到匹配结果')).toBeInTheDocument()
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
  })

  it('preserves diagnosis search ordering without client-side left-match reordering (AC 11)', async () => {
    const user = userEvent.setup()
    vi.mocked(mockApi.masterData.diseases).mockResolvedValue([
      { id: 'd-1', code: 'J00', display: '急性鼻咽炎（普通感冒）' },
      { id: 'd-2', code: 'A00', display: '感冒伴发热' },
    ] as never)

    render(
      <ClinicalResourceSearch
        id="test-diag-search"
        api={mockApi}
        resource="diagnosis"
        defaultOpen
        onChange={vi.fn()}
      />
    )

    const searchInput = screen.getByPlaceholderText('输入诊断名称、编码或拼音码')
    await user.type(searchInput, '感冒')

    const options = await screen.findAllByRole('option')
    expect(options.map((el) => el.querySelector('strong')?.textContent)).toEqual([
      '急性鼻咽炎（普通感冒）',
      '感冒伴发热',
    ])
  })
})
