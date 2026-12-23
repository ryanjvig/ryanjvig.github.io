import { expect, test } from '@playwright/test'

for (const path of ['fractal.html', 'fractalusage.html']) {
  test(`${path} loads without script errors`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(path)
    await expect(page.locator('h1')).toBeVisible()
    expect(errors).toEqual([])
  })
}
