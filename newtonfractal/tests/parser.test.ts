import { createRequire } from 'node:module'
import { describe, expect, test } from 'vitest'
import { evaluate } from '../src/core/ast'
import { ParseError, parseComplex, parseFunction } from '../src/core/parser'

// math.js is an independent oracle here; the Newton graph pages still ship this copy
const math = createRequire(import.meta.url)('../../newtongraph/imports/math.js')

const points = [{ re: 0.7, im: 0.4 }, { re: -1.3, im: 0.2 }, { re: 0.1, im: -2.1 }, { re: -0.6, im: -0.9 }]

function errorFor (source: string, parse: (s: string) => unknown = parseFunction): ParseError {
  try {
    parse(source)
  } catch (error) {
    if (error instanceof ParseError) return error
    throw error
  }
  throw new Error(`"${source}" was accepted`)
}

describe('functions agree with math.js', () => {
  test.each([
    'z^3-1', 'z^8-sin(z)+e^z-1', 'sin(z)-1', 'e^z-1', 'z^2.5-1', '(z-1)^2', 'z*sin(z)-1', '1/z+z', 'tan(z)',
    'z^3-i', 'z^-2+1', 'e^(2z)-1', '(1+2i)z^3-1', 'sin(z)^2-1', 'sin(2z)', '(z-1)*(z+2)', 'log(z)', 'exp(z)-1',
    'cosh(z)-sinh(2z)', 'tanh(z)', 'sqrt(z)-2', 'z^(1+2i)-1', 'z^z', '2^z-3', '-z^2', 'z^2^3', '1e-3z', '2e^z',
    'z - 3 - 4', 'z/2/3', '((z))'
  ])('%s', (source) => {
    const fn = parseFunction(source)
    for (const z of points) {
      const expected = math.complex(math.evaluate(source, { z: math.complex(z.re, z.im) }))
      const actual = evaluate(fn, z)
      const scale = 1 + Math.hypot(expected.re, expected.im)
      expect(Math.hypot(actual.re - expected.re, actual.im - expected.im) / scale).toBeLessThan(1e-12)
    }
  })
})

test.each([
  ['zsin(z)', 'z*sin(z)'], ['2zz', '2*z*z'], ['z(z+1)', 'z*(z+1)'], ['(z+1)(z-1)', 'z^2-1'],
  ['3iz', '3*i*z'], ['z³−1', 'z^3-1'], ['z**3 - 1', 'z^3-1'], ['ln(z)', 'log(z)'], ['πz', 'pi*z'],
  ['SIN(Z)', 'sin(z)'], ['z·2', '2z'], ['1/2z', 'z/2'], ['z^1/2', 'z/2'], ['e^2z', 'e*e*z'], ['z^12', 'z¹²']
])('%s means %s', (a, b) => {
  for (const z of points) {
    const [left, right] = [evaluate(parseFunction(a), z), evaluate(parseFunction(b), z)]
    expect(left.re).toBeCloseTo(right.re, 10)
    expect(left.im).toBeCloseTo(right.im, 10)
  }
})

test.each([
  ['-1', -1, 0], ['-1+2i', -1, 2], ['-i', 0, -1], ['1-i', 1, -1], ['1 + 2i', 1, 2], ['2i+1', 1, 2],
  ['1e-3', 0.001, 0], ['1/2', 0.5, 0], ['i', 0, 1], ['0', 0, 0], ['-0.5-0.25i', -0.5, -0.25]
])('complex number %s', (source, re, im) => {
  const value = parseComplex(source)
  expect(value.re).toBeCloseTo(re, 14)
  expect(value.im).toBeCloseTo(im, 14)
})

test.each([
  ['', /enter a function/i, 0, 0],
  ['   ', /enter a function/i, 0, 3],
  ['5', /must contain z/i, 0, 1],
  ['x^2-1', /unknown variable "x"/i, 0, 1],
  ['z^3-', /incomplete/i, 4, 4],
  ['z^*3', /before this operator/i, 2, 3],
  ['(z+1', /never closed/i, 0, 1],
  ['z+1)', /unmatched/i, 3, 4],
  ['z+()', /before "\)"/i, 3, 4],
  ['sin z', /parentheses after sin/i, 0, 3],
  ['z+foo(z)', /unknown name "foo"/i, 2, 5],
  ['conj(z)', /no complex derivative/i, 0, 4],
  ['z$2', /unexpected "\$"/i, 1, 2],
  ['z+1/0', /undefined/i, 0, 5],
  ['z+1e999', /too large/i, 2, 7]
])('rejects "%s"', (source, message, start, end) => {
  const error = errorFor(source)
  expect(error.message).toMatch(message)
  expect([error.start, error.end]).toEqual([start, end])
})

test('rejects numbers that are not constant, empty, or nonsense', () => {
  expect(errorFor('z', parseComplex).message).toMatch(/without z/)
  expect(errorFor('', parseComplex).message).toMatch(/enter a number/i)
  expect(errorFor('foo', parseComplex).message).toMatch(/unknown name/i)
})

test('limits length and nesting', () => {
  expect(errorFor('z+'.repeat(400) + 'z').message).toMatch(/at most 500/)
  expect(errorFor('('.repeat(200) + 'z' + ')'.repeat(200)).message).toMatch(/nested/)
  expect(errorFor('-'.repeat(400) + 'z').message).toMatch(/nested/)
  expect(() => parseFunction('z+'.repeat(249) + 'z')).not.toThrow()
})
