import { describe, expect, test } from 'vitest'
import * as C from '../src/core/complex'
import { evaluate } from '../src/core/ast'
import type { Node } from '../src/core/ast'
import { ComplexAlgebra, differentiate, Emitter, runtime } from '../src/core/codegen'
import {
  chooseArithmetic, compileKernel, createRefiner, createSamples, defaultIteration
} from '../src/core/kernel'
import type { Arithmetic, IterationSettings } from '../src/core/kernel'
import { parseFunction } from '../src/core/parser'
import { matchRadius, RootTable } from '../src/core/roots'

const functions = [
  'z^3-1', 'z^8-sin(z)+e^z-1', 'z^2.5-1', 'z*sin(z)-1', '1/z+z', 'tan(z)', 'tanh(2z)', 'log(z)', 'sqrt(z^2+1)',
  '(1+2i)z^3-i', 'z^-2+1', 'e^(2z)-1', 'cosh(z)-sinh(z/2)', 'cos(z)^3', 'z^(1+2i)', 'z^z', '2^z-3', '(-2)^z',
  '(z^2+1)/(z-3)', 'z^0+z', '-z^2', 'z^100', '5-z'
]
const points = [{ re: 0.7, im: 0.4 }, { re: -1.1, im: 0.2 }, { re: 0.1, im: -1.1 }, { re: -0.6, im: -0.9 }]

function compileDual (fn: Node): (re: number, im: number) => [number, number, number, number] {
  const emit = new Emitter()
  const { value, slope } = differentiate(new ComplexAlgebra(emit), fn, ['z0', 'z1'])
  return new Function('z0', 'z1',
    `${runtime}\n${emit.lines.join('\n')}\nreturn [${[...value, ...slope].join(', ')}]`) as never
}

describe('generated code', () => {
  test.each(functions)('%s: value matches direct evaluation, slope matches a difference quotient', (source) => {
    const fn = parseFunction(source)
    const dual = compileDual(fn)
    for (const z of points) {
      const [vr, vi, dr, di] = dual(z.re, z.im)
      const expected = evaluate(fn, z)
      expect(C.abs(C.sub(C.complex(vr, vi), expected)) / (1 + C.abs(expected))).toBeLessThan(1e-12)
      const h = 1e-5
      const slope = C.div(
        C.sub(evaluate(fn, C.complex(z.re + h, z.im)), evaluate(fn, C.complex(z.re - h, z.im))), C.complex(2 * h))
      expect(C.abs(C.sub(C.complex(dr, di), slope)) / (1 + C.abs(slope))).toBeLessThan(1e-6)
    }
  })
})

/** Iterates a grid over [-r, r]^2 and groups where the points end up. */
function solve (source: string, options: Partial<IterationSettings> = {}, r = 2, n = 120) {
  const fn = parseFunction(source)
  const settings = { ...defaultIteration, ...options }
  const kernel = compileKernel(fn, settings)
  const table = new RootTable(
    matchRadius(settings.tolerance, C.abs(settings.scalar)), createRefiner(fn, settings))
  const out = createSamples(n)
  let unsettled = 0
  for (let row = 0; row < n; row++) {
    const step = 2 * r / n
    kernel(-r + step * 0.37, step, -r + step * (row + 0.41), n, out, 0)
    for (let i = 0; i < n; i++) {
      if (out.iterations[i] === 0) unsettled++
      else table.indexOf(out.re[i] as number, out.im[i] as number)
    }
  }
  return { roots: table.roots, unsettled: unsettled / (n * n), fn }
}

describe('roots', () => {
  test.each([
    ['z^3-1', 3], ['z^5-1', 5], ['z^3-i', 3], ['z^3-3z+2', 2], ['(z-1)^2*(z+1)', 2], ['(z-1)^3', 1],
    ['z^2+1', 2], ['(z^2-1)/(z^2+4)', 2], ['z^4-2z^2+1', 2]
  ])('%s has %i', (source, count) => {
    const { roots, unsettled, fn } = solve(source, { maxIterations: 100 })
    expect(roots).toHaveLength(count)
    expect(unsettled).toBeLessThan(0.02)
    for (const root of roots) expect(C.abs(evaluate(fn, root))).toBeLessThan(1e-6)
  })

  test.each([1e-1, 1e-3, 1e-8, 1e-12])('z^3-1 has 3 at tolerance %f', (tolerance) => {
    expect(solve('z^3-1', { tolerance }).roots).toHaveLength(3)
  })

  test.each(['z^8-sin(z)+e^z-1', 'z^2.5-1', 'e^z-1', 'z*sin(z)-1'])('%s only finds true roots', (source) => {
    const { roots, fn } = solve(source)
    expect(roots.length).toBeGreaterThan(0)
    for (const root of roots) expect(C.abs(evaluate(fn, root))).toBeLessThan(1e-6)
  })
})

function run (source: string, z: C.Complex, options: Partial<IterationSettings> = {}, arithmetic?: Arithmetic) {
  const out = createSamples(1)
  const settings = { ...defaultIteration, ...options }
  compileKernel(parseFunction(source), settings, arithmetic)(z.re, 0, z.im, 1, out, 0)
  return { re: out.re[0] as number, im: out.im[0] as number, iterations: out.iterations[0] as number }
}

describe('stopping', () => {
  test('starting on a simple or repeated root converges', () => {
    expect(run('z^3-1', C.complex(1)).iterations).toBeGreaterThan(0)
    expect(run('(z-1)^2', C.complex(1))).toMatchObject({ re: 1, im: 0 })
    expect(run('(z-1)^2', C.complex(1)).iterations).toBeGreaterThan(0)
  })

  test('a zero derivative, a function without roots, and a nearby pole do not count as convergence', () => {
    expect(run('z^3-1', C.complex(0)).iterations).toBe(0)
    expect(run('e^z', C.complex(0.3, 0.2)).iterations).toBe(0)
    expect(run('1/z', C.complex(1e-9, 1e-9)).iterations).toBe(0)
  })

  test('huge powers do not overflow the step', () => {
    expect(run('z^100-1', C.complex(60, 1), { maxIterations: 1000 }).iterations).toBeGreaterThan(0)
  })

  test('Nova iteration settles on fixed points of the shifted map, or escapes', () => {
    const offset = C.complex(0.1, 0.05)
    const end = run('z^3-1', C.complex(1), { offset, maxIterations: 500 })
    expect(end.iterations).toBeGreaterThan(0)
    // at a fixed point, f(z)/f'(z) equals the offset
    const z = C.complex(end.re, end.im)
    const ratio = C.div(C.sub(C.pow(z, C.complex(3)), C.complex(1)), C.mul(C.complex(3), C.mul(z, z)))
    expect(C.abs(C.sub(ratio, offset))).toBeLessThan(1e-4)
    expect(run('z^3-1', C.complex(1e-4), { offset, stopOn: 'escape' }).iterations).toBeGreaterThan(0)
    expect(run('z^3-1', C.complex(1), { offset, stopOn: 'escape' }).iterations).toBe(0)
  })
})

describe('quaternion planes', () => {
  const quaternion = { c: 0.5, d: -0.3 }

  test('real coefficients use the faster slice, which agrees with full quaternion arithmetic', () => {
    for (const source of ['z^3-1', 'sin(z)-1/2', 'z^2.5-1', 'e^z-z^2', 'tanh(z)-z/2', 'sqrt(z)-z^2+2']) {
      expect(chooseArithmetic(parseFunction(source), { ...defaultIteration, quaternion })).toBe('slice')
      for (const z of points) {
        // compare early steps, before chaotic orbits amplify rounding
        const options = { quaternion, maxIterations: 3 }
        const slice = run(source, z, options, 'slice')
        const full = run(source, z, options, 'quaternion')
        expect(slice.re).toBeCloseTo(full.re, 7)
        expect(Math.abs(slice.im)).toBeCloseTo(Math.abs(full.im), 7)
      }
    }
  })

  test('imaginary constants use full quaternion arithmetic', () => {
    const settings = { ...defaultIteration, quaternion }
    expect(chooseArithmetic(parseFunction('z^3-i'), settings)).toBe('quaternion')
    expect(chooseArithmetic(parseFunction('(-2)^z'), settings)).toBe('quaternion')
    expect(chooseArithmetic(parseFunction('z^3-1'), { ...settings, scalar: C.complex(1, 1) })).toBe('quaternion')
  })

  test('full arithmetic reduces to the complex plane when c and d are 0', () => {
    for (const source of ['z^3-i', '(1+2i)z^2-sin(z)', 'z^(1+i)-2']) {
      for (const z of points) {
        const full = run(source, z, { maxIterations: 3 }, 'quaternion')
        const plain = run(source, z, { maxIterations: 3 }, 'complex')
        expect(full.re).toBeCloseTo(plain.re, 8)
        expect(full.im).toBeCloseTo(plain.im, 8)
      }
    }
  })
})
