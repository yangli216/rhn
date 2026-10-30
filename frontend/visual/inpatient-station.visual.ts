import { expect, test } from '@playwright/test'

// 住院站点外壳(/ui-samples.html?sample=inpatient,虚构数据)。年龄与住院天数依赖当前时间,所以冻结时钟。
const widths = [1280, 1440, 1920]
const views = [['pool', '患者池'], ['workspace', '工作区']] as const

for (const [view, name] of views) {
  for (const width of widths) {
    test(`住院站点${name} ${width}px`, async ({ page }) => {
      await page.clock.install({ time: new Date('2026-10-28T09:00:00+08:00') })
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`/ui-samples.html?sample=inpatient&view=${view}`)
      await expect(page.getByText('张建国').first()).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      await expect.soft(page).toHaveScreenshot(`inpatient-${view}-${width}.png`)
    })
  }
}
