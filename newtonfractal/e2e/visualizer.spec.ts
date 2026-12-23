import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const ready = async (page: Page): Promise<void> => {
  await expect(page.locator('#canvas')).toHaveAttribute('data-state', 'done', { timeout: 15000 })
}
const isPhone = (page: Page): boolean => (page.viewportSize()?.width ?? 0) <= 700

/** Distinct colors on a coarse grid of the canvas, and a fingerprint of the image. */
const image = async (page: Page): Promise<{ colors: number, print: string }> => {
  await ready(page)
  return await page.locator('#canvas').evaluate((node) => {
    const canvas = node as HTMLCanvasElement
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    const seen: string[] = []
    for (let y = 5; y < canvas.height; y += 23) {
      for (let x = 5; x < canvas.width; x += 23) {
        const at = (y * canvas.width + x) * 4
        seen.push(`${data[at]},${data[at + 1]},${data[at + 2]}`)
      }
    }
    return { colors: new Set(seen).size, print: seen.join(' ') }
  })
}
/** Whether a root marker is drawn around a point of the plane, given a view centered at 0. */
const isMarked = async (page: Page, re: number, im: number): Promise<boolean> => {
  const width = Number(await page.inputValue('#width'))
  return await page.locator('#markers').evaluate((node, { re, im, width }) => {
    const canvas = node as HTMLCanvasElement
    const x = Math.round(canvas.width / 2 + re * canvas.width / width)
    const y = Math.round(canvas.height / 2 - im * canvas.width / width)
    const radius = Math.max(4, Math.min(canvas.width, canvas.height) / 120)
    const context = canvas.getContext('2d')!
    const drawn = (dx: number, dy: number): boolean =>
      context.getImageData(Math.round(x + dx), Math.round(y + dy), 1, 1).data[3]! > 0
    return !drawn(0, 0) && drawn(radius, 0) && drawn(-radius, 0) && drawn(0, radius) && drawn(0, -radius)
  }, { re, im, width })
}
const openSettings = async (page: Page): Promise<void> => {
  const toggle = page.locator('#panelToggle')
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
  for (const section of await page.locator('details').all()) {
    if (await section.getAttribute('open') === null) await section.locator('summary').click()
  }
}

test.beforeEach(async ({ page }) => {
  await page.goto('fractal.html')
  await ready(page)
})

test('draws the default fractal at screen resolution', async ({ page }) => {
  expect((await image(page)).colors).toBeGreaterThan(10)
  await expect(page.locator('#status')).toContainText('3 roots')
  const { ratio, expected } = await page.locator('#canvas').evaluate((node) => ({
    ratio: (node as HTMLCanvasElement).width / node.getBoundingClientRect().width,
    expected: Math.min(2, devicePixelRatio)
  }))
  expect(ratio).toBeCloseTo(expected, 1)
})

test('typing a function redraws, and a mistake is explained without losing the image', async ({ page }) => {
  const before = await image(page)
  await page.fill('#function', 'z^4-1')
  await expect(page.locator('#status')).toContainText('4 roots')
  const after = await image(page)
  expect(after.print).not.toBe(before.print)

  await page.fill('#function', 'z^4-1+foo(z)')
  await expect(page.locator('#functionError')).toContainText('Unknown name "foo"')
  await expect(page.locator('#functionError mark')).toHaveText('foo')
  await expect(page.locator('#function')).toHaveAttribute('aria-invalid', 'true')
  expect((await image(page)).print).toBe(after.print)

  await page.fill('#function', 'z^2-1')
  await page.press('#function', 'Enter')
  // Enter applies at once and puts the phone keyboard away
  await expect(page.locator('#function')).not.toBeFocused()
  await expect(page.locator('#functionError')).toBeEmpty()
  await expect(page.locator('#status')).toContainText('2 roots')
})

test('every setting can be reached and changes the image', async ({ page }) => {
  await openSettings(page)
  let last = await image(page)
  const change = async (action: () => Promise<unknown>): Promise<void> => {
    await action()
    await expect.poll(async () => (await image(page)).print).not.toBe(last.print)
    last = await image(page)
  }
  await change(async () => await page.selectOption('#colorScheme', 'grayscale'))
  await change(async () => await page.selectOption('#colorScheme', 'boundary'))
  await change(async () => await page.selectOption('#colorScheme', 'color'))
  await change(async () => { await page.click('#newColors') })
  await expect(page.locator('#palette')).toHaveValue('random')
  await change(async () => { await page.click('#newColors') })
  await change(async () => await page.selectOption('#palette', 'safe'))
  await change(async () => { await page.check('#smooth') })
  await change(async () => { await page.fill('#center', '1-i') })
  await change(async () => { await page.fill('#width', '6') })
  await change(async () => { await page.fill('#iterations', '20') })
  await change(async () => { await page.fill('#tolerance', '1') })
  await change(async () => { await page.fill('#scalar', '1+0.3i') })
  await change(async () => { await page.fill('#offset', '0.2') })
  await change(async () => await page.selectOption('#novaColoring', 'escape'))
  await change(async () => await page.selectOption('#novaColoring', 'convergence'))
  await change(async () => { await page.fill('#quaternionC', '0.7') })
  await change(async () => { await page.fill('#quaternionD', '0.9') })
  await change(async () => { await page.check('#isSquare') })
  const box = await page.locator('#canvas').boundingBox()
  expect(box?.width).toBe(box?.height)
  await page.click('#resetButton')
  await expect(page.locator('#center')).toHaveValue('0')
  await expect(page.locator('#status')).toContainText('3 roots')
})

test('estimates the fractal dimension and saves a PNG', async ({ page }) => {
  await openSettings(page)
  await page.click('#calcDimension')
  await expect(page.locator('#dimension')).toHaveText(/About 1\.\d{3}, from \d box sizes/)
  const download = page.waitForEvent('download')
  await page.click('#savePNG')
  expect((await download).suggestedFilename()).toBe('fractal.png')
})

test('drag moves, double-tap and buttons zoom, and the view can be reset', async ({ page }) => {
  const box = (await page.locator('#canvas').boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 60, y + 40, { steps: 4 })
  await page.mouse.up()
  const unit = 15 / box.width
  const center = await page.inputValue('#center')
  const [, re, im] = /^(-?[\d.]+)([+-][\d.]+)i$/.exec(center)!
  expect(Number(re)).toBeCloseTo(-60 * unit, 3)
  expect(Number(im)).toBeCloseTo(40 * unit, 3)
  await ready(page)

  await page.mouse.dblclick(x, y)
  await expect(page.locator('#width')).toHaveValue('7.5')
  await page.click('#zoomIn')
  await expect(page.locator('#width')).toHaveValue('3.75')
  await page.click('#zoomOut')
  await expect(page.locator('#width')).toHaveValue('7.5')
  await page.click('#zoomReset')
  await expect(page.locator('#center')).toHaveValue('0')
  await expect(page.locator('#width')).toHaveValue('15')
  await ready(page)
})

test('pinch zooms', async ({ page }) => {
  await page.locator('#canvas').evaluate((canvas) => {
    const rect = canvas.getBoundingClientRect()
    const send = (type: string, pointerId: number, dx: number): void => {
      canvas.dispatchEvent(new PointerEvent(type, {
        pointerId, pointerType: 'touch', bubbles: true, button: type === 'pointermove' ? -1 : 0,
        clientX: rect.x + rect.width / 2 + dx, clientY: rect.y + rect.height / 2
      }))
    }
    send('pointerdown', 1, -40)
    send('pointerdown', 2, 40)
    for (const spread of [50, 60, 80]) {
      send('pointermove', 1, -spread)
      send('pointermove', 2, spread)
    }
    send('pointerup', 1, -80)
    send('pointerup', 2, 80)
  })
  await expect(page.locator('#width')).toHaveValue('7.5')
  await expect(page.locator('#center')).toHaveValue('0')
  await ready(page)
})

test('wheel, Shift+drag and keyboard work on desktop', async ({ page }) => {
  test.skip(isPhone(page))
  const box = (await page.locator('#canvas').boundingBox())!
  await page.mouse.move(box.x + 300, box.y + 200)
  await page.mouse.wheel(0, -120)
  await expect(page.locator('#width')).not.toHaveValue('15')
  await page.click('#zoomReset')

  await page.keyboard.down('Shift')
  await page.mouse.move(box.x + 100, box.y + 100)
  await page.mouse.down()
  await page.mouse.move(box.x + 100 + box.width / 4, box.y + 150, { steps: 3 })
  await expect(page.locator('#selection')).toBeVisible()
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await expect(page.locator('#selection')).toBeHidden()
  await expect(page.locator('#width')).toHaveValue('3.75')

  await page.click('#zoomReset')
  await page.focus('#canvas')
  await page.keyboard.press('+')
  await expect(page.locator('#width')).toHaveValue('7.5')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('#center')).not.toHaveValue('0')
  await page.keyboard.press('Shift+Space')
  await expect(page.locator('#panelToggle')).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('#function')).toBeHidden()
  await ready(page)
})

test('the phone sheet opens over the canvas and fits the screen', async ({ page }) => {
  test.skip(!isPhone(page))
  await expect(page.locator('#function')).toBeInViewport()
  await expect(page.locator('#savePNG')).toBeHidden()
  const before = await page.locator('#canvas').boundingBox()
  await page.click('#panelToggle')
  await openSettings(page)
  expect(await page.locator('#canvas').boundingBox()).toEqual(before)
  await page.locator('#savePNG').scrollIntoViewIfNeeded()
  await expect(page.locator('#savePNG')).toBeInViewport()
  const overflow = await page.locator('#panel').evaluate((panel) => panel.scrollWidth - panel.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  // comfortable touch targets
  for (const control of await page.locator('#settings :is(input[type=text], select, button, summary, .check)').all()) {
    if (await control.isVisible()) expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  }
})

test('a link restores exactly what was shared', async ({ page, context }) => {
  await openSettings(page)
  await page.fill('#function', 'z^4-1')
  await page.selectOption('#palette', 'pastel')
  await page.check('#markRoots')
  await page.click('#zoomIn')
  await expect(page).toHaveURL(/#f=z%5E4-1&w=7\.5&palette=pastel&roots=1$/)
  const shared = await image(page)
  for (const [re, im] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) expect(await isMarked(page, re, im)).toBe(true)
  expect(await isMarked(page, 0.5, 0.5)).toBe(false)

  const other = await context.newPage()
  await other.goto(page.url())
  expect((await image(other)).print).toBe(shared.print)
  await expect(other.locator('#function')).toHaveValue('z^4-1')
  await expect(other.locator('#markRoots')).toBeChecked()
})

test('a broken link explains itself over a working image', async ({ page }) => {
  await page.goto('about:blank')
  await page.goto('fractal.html#f=z^3-&w=5')
  await expect(page.locator('#functionError')).toContainText('incomplete')
  expect((await image(page)).colors).toBeGreaterThan(10)
  // longer than it takes to record a change
  await page.waitForTimeout(700)
  await expect(page).toHaveURL(/#f=z\^3-&w=5$/)

  await page.fill('#function', 'z^4-1')
  await expect(page).toHaveURL(/#f=z%5E4-1&w=5$/)
  const good = await image(page)
  await page.evaluate(() => { location.hash = 'f=z^6-1&n=99999&palette=safe' })
  await expect(page.locator('#iterationsError')).not.toBeEmpty()
  await page.waitForTimeout(700)
  await expect(page).toHaveURL(/n=99999/)
  expect((await image(page)).print).toBe(good.print)
})

test('an example chosen right after an edit can be undone back to that edit', async ({ page }) => {
  await openSettings(page)
  await page.click('#zoomIn')
  await page.fill('#function', 'z^6-1')
  await page.getByRole('button', { name: 'Five petals' }).click()
  if (isPhone(page)) await page.click('#panelToggle')
  await page.click('#undo')
  await expect(page.locator('#function')).toHaveValue('z^6-1')
  await expect(page.locator('#width')).toHaveValue('7.5')
  // using up the last step must not drop keyboard focus
  await page.focus('#undo')
  while (await page.getAttribute('#undo', 'aria-disabled') === 'false') await page.keyboard.press('Enter')
  await expect(page.locator('#undo')).toBeFocused()
})

test('saving right after typing saves what was typed', async ({ page }) => {
  await openSettings(page)
  await ready(page)
  await page.fill('#function', 'z^9-1')
  const download = page.waitForEvent('download')
  await page.click('#savePNG')
  await download
  await expect(page.locator('#status')).toContainText('9 roots')
})

test('all view buttons can be reached on a small phone held sideways', async ({ page }) => {
  for (const size of [{ width: 667, height: 325 }, { width: 568, height: 270 }]) {
    await page.setViewportSize(size)
    if (await page.getAttribute('#panelToggle', 'aria-expanded') === 'true') await page.click('#panelToggle')
    for (const id of ['zoomIn', 'zoomOut', 'zoomReset', 'undo', 'redo']) {
      expect(await page.locator(`#${id}`).evaluate((node) => {
        const box = node.getBoundingClientRect()
        return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      }), `${id} at ${size.width}x${size.height}`).toBe(true)
    }
  }
})

test('examples, undo, redo and reset', async ({ page }) => {
  await openSettings(page)
  await page.selectOption('#palette', 'safe')
  await page.getByRole('button', { name: 'Five petals' }).click()
  await expect(page.locator('#function')).toHaveValue('z^5-1')
  await expect(page.locator('#palette')).toHaveValue('safe')
  await expect(page.locator('#status')).toContainText('5 roots')
  await expect(page).toHaveURL(/z%5E5-1/)
  await page.click('#resetButton')
  await expect(page.locator('#function')).toHaveValue('z^3-1')
  // the phone sheet covers the lower zoom buttons
  if (isPhone(page)) await page.click('#panelToggle')
  await page.click('#undo')
  await expect(page.locator('#function')).toHaveValue('z^5-1')
  await expect(page.locator('#width')).toHaveValue('3')
  await page.click('#redo')
  await expect(page.locator('#function')).toHaveValue('z^3-1')
  await expect(page.locator('#redo')).toBeDisabled()
  await ready(page)
})

test('saves a large PNG in the same colors, and can cancel it', async ({ page }) => {
  await openSettings(page)
  await page.selectOption('#palette', 'random')
  await ready(page)
  const download = page.waitForEvent('download', { timeout: process.env.CI ? 60000 : 15000 })
  await page.click('#saveLarge')
  const path = await (await download).path()
  const { readFile } = await import('node:fs/promises')
  const png = (await readFile(path)).toString('base64')
  const compared = await page.locator('#canvas').evaluate(async (node, data) => {
    const picture = new Image()
    picture.src = `data:image/png;base64,${data}`
    await picture.decode()
    const screen = node as HTMLCanvasElement
    const small = document.createElement('canvas')
    small.width = screen.width
    small.height = screen.height
    small.getContext('2d')!.drawImage(picture, 0, 0, small.width, small.height)
    const read = (c: HTMLCanvasElement): Uint8ClampedArray =>
      c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    const [a, b] = [read(screen), read(small)]
    let same = 0
    for (let i = 0; i < a.length; i += 4) {
      if (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!) < 24) same++
    }
    return { longest: Math.max(picture.naturalWidth, picture.naturalHeight), same: same / (a.length / 4) }
  }, png)
  expect(compared.longest).toBe(4096)
  expect(compared.same).toBeGreaterThan(0.85)

  await page.fill('#iterations', '5000')
  await page.fill('#function', 'e^z')
  await page.click('#saveLarge')
  await expect(page.locator('#saveLarge')).toHaveText('Cancel')
  await page.click('#saveLarge')
  await expect(page.locator('#saveLarge')).toHaveText('Save large PNG')
})
