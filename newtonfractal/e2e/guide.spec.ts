import { expect, test } from '@playwright/test'

test('every example in the guide opens without errors', async ({ page }) => {
  await page.goto('fractalusage.html')
  const links = await page.locator('.examples a').evaluateAll((all) =>
    all.map((a) => ({ href: (a as HTMLAnchorElement).href, text: a.textContent ?? '' })))
  expect(links.length).toBeGreaterThan(3)
  for (const { href, text } of links) {
    await page.goto('about:blank')
    await page.goto(href)
    await expect(page.locator('#canvas')).toHaveAttribute('data-state', 'done')
    await expect(page.locator('#status')).toContainText('root')
    expect(text).toContain(await page.inputValue('#function'))
  }
})

test('the functions the guide mentions are accepted, and only those it says are not are refused', async ({ page }) => {
  await page.goto('fractalusage.html')
  const accepted = await page.locator('#functions ~ table').first().locator('td code').allTextContents()
  expect(accepted.length).toBeGreaterThan(10)
  await page.goto('fractal.html')
  for (const source of [...accepted, '2z', 'z sin(z)', '(z+1)(z-1)', '1/(2z)', 'e^(2z)']) {
    // constants alone are refused, but only for lacking a z
    await page.fill('#function', `z+${source}`)
    await page.press('#function', 'Enter')
    await expect(page.locator('#functionError')).toBeEmpty()
  }
  for (const source of ['sin z', 'abs(z)', 'conj(z)', 're(z)', 'im(z)', 'arg(z)']) {
    await page.fill('#function', source)
    await page.press('#function', 'Enter')
    await expect(page.locator('#functionError')).not.toBeEmpty()
  }
})

test('the guide fits the screen, and its links and images work', async ({ page, request }) => {
  await page.goto('fractalusage.html')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  const addresses = await page.evaluate(() => [
    ...[...document.querySelectorAll('a')].map((a) => a.href), ...[...document.images].map((image) => image.src)])
  for (const address of new Set(addresses)) {
    const url = new URL(address)
    if (url.origin !== new URL(page.url()).origin) continue
    if (url.pathname.endsWith('/fractalusage.html') && url.hash !== '') {
      await expect(page.locator(url.hash)).toHaveCount(1)
    } else {
      expect((await request.get(address)).status(), address).toBe(200)
    }
  }
})
