import type { Complex } from '../core/complex'
import type { Node } from '../core/ast'
import type { IterationSettings } from '../core/kernel'
import { ParseError, parseComplex, parseFunction } from '../core/parser'
import type { Size, View } from '../core/view'
import type { ColorScheme } from '../render/color'
import type { Computation } from '../render/tile'

export const MIN_WIDTH = 1e-14
export const MAX_WIDTH = 1e6
export const MAX_COORDINATE = 1e6

/** Text fields, exactly as typed. */
export const textFields = [
  'function', 'center', 'width', 'iterations', 'tolerance', 'scalar', 'offset', 'quaternionC', 'quaternionD'
] as const
export type TextField = typeof textFields[number]
export type RawSettings = Readonly<Record<TextField, string>> & {
  readonly novaColoring: string
}

export const defaults: RawSettings = {
  function: 'z^3-1',
  center: '0',
  width: '15',
  iterations: '50',
  tolerance: '5',
  scalar: '1',
  offset: '0',
  quaternionC: '0',
  quaternionD: '0',
  novaColoring: 'convergence'
}
export const defaultView: View = { center: { re: 0, im: 0 }, width: 15 }

export interface FieldError {
  readonly message: string
  /** Range of the input the message is about. */
  readonly start: number
  readonly end: number
}
export type FieldErrors = Partial<Record<TextField, FieldError>>

export interface ValidSettings {
  readonly computation: Computation
  readonly center: Complex
  readonly width: number
}
export type Validation =
  | { readonly ok: true, readonly value: ValidSettings }
  | { readonly ok: false, readonly errors: FieldErrors }

export function parseColorScheme (value: string): ColorScheme {
  return value === 'grayscale' || value === 'boundary' || value === 'pureBoundary' ? value : 'color'
}

/** Checks every field, so that all problems can be shown at once. */
export function validate (raw: RawSettings): Validation {
  const errors: FieldErrors = {}
  const read = <T>(field: TextField, parse: (text: string) => T, fallback: T): T => {
    try {
      return parse(raw[field])
    } catch (error) {
      if (!(error instanceof ParseError)) throw error
      errors[field] = { message: error.message, start: error.start, end: error.end }
      return fallback
    }
  }
  const check = (text: string, valid: boolean, message: string): void => {
    if (!valid) throw new ParseError(message, 0, text.length)
  }
  const complexWithin = (limit: number) => (text: string): Complex => {
    const value = parseComplex(text)
    check(text, Math.abs(value.re) <= limit && Math.abs(value.im) <= limit,
      `Use values between -${limit} and ${limit}`)
    return value
  }
  const realWithin = (min: number, max: number) => (text: string): number => {
    const value = parseComplex(text)
    check(text, value.im === 0, 'Enter a real number')
    check(text, value.re >= min && value.re <= max, `Use a number from ${min} to ${max}`)
    return value.re
  }
  const wholeWithin = (min: number, max: number) => (text: string): number => {
    const value = parseComplex(text)
    check(text, value.im === 0 && Number.isInteger(value.re) && value.re >= min && value.re <= max,
      `Use a whole number from ${min} to ${max}`)
    return value.re
  }

  const fn = read<Node>('function', parseFunction, { kind: 'z' })
  const center = read('center', complexWithin(MAX_COORDINATE), defaultView.center)
  const width = read('width', realWithin(MIN_WIDTH, MAX_WIDTH), defaultView.width)
  const maxIterations = read('iterations', wholeWithin(1, 10000), 50)
  const digits = read('tolerance', wholeWithin(1, 14), 5)
  const scalar = read('scalar', (text) => {
    const value = complexWithin(1000)(text)
    check(text, value.re !== 0 || value.im !== 0, 'This can\'t be 0, or points would never move')
    return value
  }, { re: 1, im: 0 })
  const offset = read('offset', complexWithin(1000), { re: 0, im: 0 })
  const c = read('quaternionC', realWithin(-1000, 1000), 0)
  const d = read('quaternionD', realWithin(-1000, 1000), 0)
  if (Object.keys(errors).length > 0) return { ok: false, errors }

  const nova = offset.re !== 0 || offset.im !== 0
  const settings: IterationSettings = {
    maxIterations,
    tolerance: Number(`1e-${digits}`),
    scalar,
    offset,
    stopOn: nova && raw.novaColoring === 'escape' ? 'escape' : 'convergence',
    escapeRadius: Number(`1e${digits}`),
    quaternion: { c, d }
  }
  return { ok: true, value: { computation: { key: JSON.stringify([fn, settings]), fn, settings }, center, width } }
}

const trimNumber = (text: string): string => text.includes('.') ? text.replace(/\.?0+$/, '') : text

/** Writes a view's center and width with enough digits to come back to the same pixels. */
export function formatView ({ center, width }: View): { center: string, width: string } {
  const decimals = Math.min(17, Math.max(0, 5 - Math.floor(Math.log10(width))))
  const re = trimNumber(center.re.toFixed(decimals)).replace(/^-0$/, '0')
  const im = trimNumber(center.im.toFixed(decimals)).replace(/^-0$/, '0')
  const text = im === '0' ? re : re === '0' ? `${im}i` : `${re}${im.startsWith('-') ? '' : '+'}${im}i`
  return { center: text, width: String(Number(width.toPrecision(6))) }
}

/** Smallest width at which neighboring pixels are still different numbers. */
export function precisionLimit ({ center }: View, size: Size): number {
  const magnitude = Math.max(Math.abs(center.re), Math.abs(center.im))
  return Math.max(MIN_WIDTH, magnitude * Number.EPSILON * size.width * 2)
}

/** Keeps panning and zooming within the supported range. A zoom that would go too far does nothing. */
export function limitView (next: View, current: View, size: Size): View {
  const zoomingIn = next.width < current.width
  if ((zoomingIn && next.width < precisionLimit(next, size)) || next.width > MAX_WIDTH) return current
  const clamp = (value: number): number => Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, value))
  return { center: { re: clamp(next.center.re), im: clamp(next.center.im) }, width: next.width }
}
