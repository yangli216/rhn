import { expect, test, type Page } from '@playwright/test'

// 入院登记页(/ui-samples.html?sample=inpatient-admission,虚构数据)。入院时间与年龄依赖当前时间,所以冻结时钟。
const widths = [1280, 1440]

async function open(page: Page, width: number) {
  await page.clock.install({ time: new Date('2026-10-29T09:00:00+08:00') })
  await page.setViewportSize({ width, height: 900 })
  await page.goto('/ui-samples.html?sample=inpatient-admission')
  await expect(page.getByRole('heading', { name: '入院登记', exact: true })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
}

async function pick(page: Page, label: string, option: string) {
  await page.getByLabel(label, { exact: true }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

async function expectNoOverflow(page: Page) {
  // 没有整页滚动、没有横向溢出:滚动只发生在表单区内部
  const overflow = await page.evaluate(() => ({
    page: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    horizontal: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }))
  expect.soft(overflow).toEqual({ page: 0, horizontal: 0 })
}

for (const width of widths) {
  test(`入院登记初始空表单 ${width}px`, async ({ page }) => {
    await open(page, width)
    await expect(page.getByLabel('患者姓名、证件或卡号')).toBeVisible()
    await expectNoOverflow(page)
    await expect.soft(page).toHaveScreenshot(`inpatient-admission-empty-${width}.png`)
  })

  test(`入院登记已选患者含医保付费方式 ${width}px`, async ({ page }) => {
    await open(page, width)
    await page.getByLabel('患者姓名、证件或卡号').fill('330102196204121234')
    await page.getByRole('button', { name: '查询', exact: true }).click()
    await expect(page.getByRole('button', { name: '重新选择' })).toBeVisible()
    for (const [label, option] of [['入院类型', '一般入院'], ['入院来源', '门诊建议入院'], ['入院方式', '步行'],
      ['入院病情', '一般'], ['入院科室', '内科'], ['入院病区', '内一病区'], ['床位', '301 · 2床'],
      ['护理级别', '二级护理'], ['付费方式', '基本医疗保险']]) await pick(page, label, option)
    await page.getByRole('textbox', { name: '快捷预交金（选填）' }).fill('2000')
    await expect(page.getByRole('button', { name: '确认入院登记' })).toBeEnabled()
    await expectNoOverflow(page)
    await expect.soft(page).toHaveScreenshot(`inpatient-admission-insurance-${width}.png`)
  })
}

test('入院登记结果页医保登记失败 1280px', async ({ page }) => {
  await open(page, 1280)
  await page.getByLabel('患者姓名、证件或卡号').fill('330102196204121234')
  await page.getByRole('button', { name: '查询', exact: true }).click()
  for (const [label, option] of [['入院类型', '一般入院'], ['入院来源', '门诊建议入院'], ['入院方式', '步行'],
    ['入院病情', '一般'], ['入院科室', '内科'], ['入院病区', '内一病区'], ['护理级别', '二级护理'], ['付费方式', '基本医疗保险']]) {
    await pick(page, label, option)
  }
  await page.getByRole('button', { name: '确认入院登记' }).click()
  await expect(page.getByRole('button', { name: '重试医保登记' })).toBeVisible()
  await expectNoOverflow(page)
  await expect.soft(page).toHaveScreenshot('inpatient-admission-result-1280.png')
})
