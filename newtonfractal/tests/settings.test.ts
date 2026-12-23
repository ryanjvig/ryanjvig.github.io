import { expect, test } from 'vitest'
import { defaults, defaultView, formatView, limitView, validate } from '../src/app/settings'
import type { RawSettings, TextField } from '../src/app/settings'
import { fitBox, follow } from '../src/app/gestures'
import { parseComplex } from '../src/core/parser'
import { pixelToPlane, unitsPerPixel } from '../src/core/view'

const errorsFor = (changes: Partial<RawSettings>): string[] => {
  const result = validate({ ...defaults, ...changes })
  return result.ok ? [] : Object.keys(result.errors)
}

test('the defaults are valid', () => {
  const result = validate(defaults)
  expect(result.ok && result.value.computation.settings).toMatchObject({ tolerance: 1e-5, stopOn: 'convergence' })
})

const bad: Array<[TextField, string]> = [
  ['function', 'z^3-'], ['function', '5'], ['center', ''], ['center', 'foo'], ['center', '1e9'],
  ['width', 'abc'], ['width', '0'], ['width', '-5'], ['width', '1e-20'], ['width', '2i'],
  ['iterations', 'abc'], ['iterations', '0'], ['iterations', '2.5'], ['iterations', '1000000'],
  ['tolerance', ''], ['tolerance', '0'], ['tolerance', '15'], ['scalar', '0'], ['scalar', '1e5'],
  ['offset', '1+'], ['quaternionC', 'i'], ['quaternionD', '1/0']
]
test.each(bad)('%s rejects "%s"', (field, value) => {
  expect(errorsFor({ [field]: value })).toEqual([field])
})

test('every problem is reported at once', () => {
  expect(errorsFor({ function: 'x', width: '-1', tolerance: 'a' })).toEqual(['function', 'width', 'tolerance'])
})

test('the computation key ignores spelling but not meaning', () => {
  const key = (changes: Partial<RawSettings>): string => {
    const result = validate({ ...defaults, ...changes })
    if (!result.ok) throw new Error('invalid')
    return result.value.computation.key
  }
  expect(key({ function: ' z³ − 1' })).toBe(key({}))
  expect(key({ width: '3' })).toBe(key({}))
  expect(key({ novaColoring: 'escape' })).toBe(key({}))
  expect(key({ novaColoring: 'escape', offset: '1' })).not.toBe(key({ offset: '1' }))
  expect(key({ iterations: '60' })).not.toBe(key({}))
})

test('a view survives being written to the fields and read back', () => {
  expect(formatView(defaultView)).toEqual({ center: '0', width: '15' })
  const view = { center: { re: -0.123456789012345, im: -1.98765432109876 }, width: 3.2e-9 }
  const text = formatView(view)
  const center = parseComplex(text.center)
  const pixel = view.width / 2000
  expect(Math.abs(center.re - view.center.re)).toBeLessThan(pixel)
  expect(Math.abs(center.im - view.center.im)).toBeLessThan(pixel)
  expect(Number(text.width)).toBeCloseTo(view.width, 14)
})

const size = { width: 400, height: 800 }
const view = { center: { re: 1, im: 1 }, width: 4 }

test('zoom stops at the precision limit and at the largest view', () => {
  expect(limitView({ ...view, width: 1e-15 }, view, size)).toBe(view)
  expect(limitView({ ...view, width: 1e7 }, view, size)).toBe(view)
  expect(limitView({ ...view, width: 2 }, view, size).width).toBe(2)
  expect(limitView({ ...view, center: { re: 1e9, im: 0 } }, view, size).center.re).toBe(1e6)
})

test('a pinch keeps the plane point under the fingers', () => {
  const from = { x: 100, y: 650 }
  const to = { x: 180, y: 500 }
  const next = follow(view, size, from, to, 0.4)
  const before = pixelToPlane(view, size, from.x, from.y)
  const after = pixelToPlane(next, size, to.x, to.y)
  expect(after.re).toBeCloseTo(before.re, 12)
  expect(after.im).toBeCloseTo(before.im, 12)
  expect(next.width).toBeCloseTo(1.6, 12)
})

test('box zoom shows the whole box', () => {
  const next = fitBox(view, size, { x: 300, y: 100 }, { x: 200, y: 500 })
  expect(next.center).toEqual(pixelToPlane(view, size, 250, 300))
  expect(unitsPerPixel(next, size) * size.height).toBeCloseTo(400 * unitsPerPixel(view, size), 12)
})
