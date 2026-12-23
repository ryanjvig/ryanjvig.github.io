import { expect, test } from 'vitest'
import { pixelToPlane, planeToPixel, zoomAt } from '../src/core/view'
import { RootTable } from '../src/core/roots'

const view = { center: { re: 1, im: -2 }, width: 15 }
const phone = { width: 390, height: 844 }

test('the imaginary axis points up and pixels are square in portrait', () => {
  const middle = pixelToPlane(view, phone, 195, 422)
  expect(middle).toEqual(view.center)
  expect(pixelToPlane(view, phone, 195, 0).im).toBeGreaterThan(middle.im)
  const right = pixelToPlane(view, phone, 196, 422).re - middle.re
  const up = pixelToPlane(view, phone, 195, 421).im - middle.im
  expect(up).toBeCloseTo(right, 12)
  expect(pixelToPlane(view, phone, 390, 0).re - pixelToPlane(view, phone, 0, 0).re).toBeCloseTo(15, 12)
})

test('planeToPixel undoes pixelToPlane', () => {
  const pixel = planeToPixel(view, phone, pixelToPlane(view, phone, 33, 712))
  expect(pixel.x).toBeCloseTo(33, 9)
  expect(pixel.y).toBeCloseTo(712, 9)
})

test('zooming keeps the point under the cursor in place', () => {
  const before = pixelToPlane(view, phone, 50, 600)
  const after = pixelToPlane(zoomAt(view, phone, 50, 600, 0.25), phone, 50, 600)
  expect(after.re).toBeCloseTo(before.re, 12)
  expect(after.im).toBeCloseTo(before.im, 12)
})

test('root matching works across cell edges and keeps nearby roots apart', () => {
  const table = new RootTable(1e-4)
  expect(table.indexOf(0.00009999, 0)).toBe(0)
  expect(table.indexOf(0.00010001, -1e-9)).toBe(0)
  expect(table.indexOf(0.01, 0)).toBe(1)
  expect(table.roots).toHaveLength(2)
})
