import { expect, test } from '@playwright/test'

// 住院医嘱面板(/ui-samples.html?sample=inpatient-orders,虚构数据)。时间显示依赖当前时间,所以冻结时钟。
const widths = [1280, 1440]
const views = [
  ['doctor', '医生医嘱', '患者医嘱'],
  ['nurse', '护士执行', '执行任务'],
  ['medication', '药品交接', '病区药品交接'],
] as const

for (const [view, name, anchor] of views) {
  for (const width of widths) {
    test(`住院医嘱${name} ${width}px`, async ({ page }) => {
      await page.clock.install({ time: new Date('2026-10-28T09:00:00+08:00') })
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`/ui-samples.html?sample=inpatient-orders&view=${view}`)
      await expect(page.getByRole('heading', { name: anchor, exact: true })).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      // 没有整页滚动、没有横向溢出:滚动只发生在面板内部
      const overflow = await page.evaluate(() => ({
        page: document.documentElement.scrollHeight - document.documentElement.clientHeight,
        horizontal: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }))
      expect.soft(overflow).toEqual({ page: 0, horizontal: 0 })
      await expect.soft(page).toHaveScreenshot(`inpatient-orders-${view}-${width}.png`)
    })
  }
}

test('住院医嘱开立医嘱表单 1280px', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-28T09:00:00+08:00') })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/ui-samples.html?sample=inpatient-orders&view=doctor')
  await page.getByRole('button', { name: '开立医嘱' }).click()
  await expect(page.getByRole('form', { name: '新开医嘱' })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await expect.soft(page).toHaveScreenshot('inpatient-orders-composer-1280.png')
})
