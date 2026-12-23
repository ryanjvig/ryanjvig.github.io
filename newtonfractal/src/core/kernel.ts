import { ComplexAlgebra, differentiate, Emitter, QuaternionAlgebra, runtime } from './codegen'
import type { Value } from './codegen'
import { hasRealCoefficients } from './ast'
import type { Node } from './ast'
import type { Complex } from './complex'

export interface IterationSettings {
  readonly maxIterations: number
  /** Converged once a step is shorter than this. */
  readonly tolerance: number
  /** The a in z - a f(z)/f'(z) + c. */
  readonly scalar: Complex
  /** The c in z - a f(z)/f'(z) + c. Nonzero values give Nova fractals. */
  readonly offset: Complex
  /** Color by convergence to a point, or by |f(z)| passing escapeRadius. */
  readonly stopOn: 'convergence' | 'escape'
  readonly escapeRadius: number
  /** Fixed c and d of the plane a+bi+cj+dk. */
  readonly quaternion: { readonly c: number, readonly d: number }
}

export const defaultIteration: IterationSettings = {
  maxIterations: 50,
  tolerance: 1e-5,
  scalar: { re: 1, im: 0 },
  offset: { re: 0, im: 0 },
  stopOn: 'convergence',
  escapeRadius: 1e5,
  quaternion: { c: 0, d: 0 }
}

/** Where a run of pixels ended up. */
export interface Samples {
  readonly re: Float64Array
  readonly im: Float64Array
  /** Iterations used, or 0 if the point never converged (or escaped). */
  readonly iterations: Uint16Array
  /**
   * How far through its last iteration a point crossed the limit, from 0 to 255. Shading by
   * iterations - 1 + fraction / 255 has no visible bands.
   */
  readonly fraction: Uint8Array
}

export const createSamples = (length: number): Samples => ({
  re: new Float64Array(length),
  im: new Float64Array(length),
  iterations: new Uint16Array(length),
  fraction: new Uint8Array(length)
})

/** Iterates `count` points starting at x0 + yi and spaced dx apart, writing from index `at`. */
export type Kernel = (x0: number, dx: number, y: number, count: number, out: Samples, at: number) => void

export type Arithmetic = 'complex' | 'slice' | 'quaternion'

/**
 * Quaternion planes normally reduce to complex iteration on the slice through each point. Only constants
 * with an imaginary part, which do not commute with j and k, need full quaternion arithmetic.
 */
export function chooseArithmetic (fn: Node, settings: IterationSettings): Arithmetic {
  if (settings.quaternion.c === 0 && settings.quaternion.d === 0) return 'complex'
  const real = hasRealCoefficients(fn) && settings.scalar.im === 0 && settings.offset.im === 0
  return real ? 'slice' : 'quaternion'
}

/** Where a quantity going from `before` to `after` passed `limit`, on a log scale. */
const crossing = `
function crossing (before, after, limit) {
  // over the limit from the very start, which is as far as the next iteration can begin
  if (before < 0) return 255
  const t = Math.log(before / limit) / Math.log(before / Math.max(after, 1e-300))
  return t > 0 ? Math.round(255 * Math.min(1, t)) : 0
}`

export function kernelSource (fn: Node, settings: IterationSettings, arithmetic: Arithmetic): string {
  const { maxIterations, tolerance, scalar, offset, stopOn, escapeRadius, quaternion } = settings
  const limit = stopOn === 'escape' ? escapeRadius * escapeRadius : tolerance * tolerance
  const emit = new Emitter()
  const algebra = arithmetic === 'quaternion' ? new QuaternionAlgebra(emit) : new ComplexAlgebra(emit)
  const z: Value = arithmetic === 'quaternion' ? ['z0', 'z1', 'z2', 'z3'] : ['z0', 'z1']
  const vectorSquared = quaternion.c * quaternion.c + quaternion.d * quaternion.d
  const start = {
    complex: ['x', 'y'],
    slice: ['x', `Math.sqrt(y * y + ${vectorSquared})`],
    quaternion: ['x', 'y', String(quaternion.c), String(quaternion.d)]
  }[arithmetic]

  const { value, slope } = differentiate(algebra, fn, z)
  const isZero = value.map((v) => `${v} === 0`).join(' && ')
  const escapeTest = stopOn === 'escape'
    ? `residual = ${algebra.normSquared(value)}
      if (!(residual <= ${limit})) { stopped = true; break }
      previous = residual`
    : ''
  const evaluateLines = emit.lines.splice(0)

  // dividing by the slope's size first keeps its square from overflowing or underflowing
  const size = emit.let(slope.map((s) => `Math.abs(${s})`).join(' + '))
  const quotient = algebra
    .div(algebra.scale(value, emit.let(`1 / ${size}`)), slope.map((s) => emit.div(s, size)))
    // landing exactly on a repeated root gives 0/0, but there is nowhere left to go
    .map((q) => emit.let(`${isZero} ? 0 : ${q}`))
  const change = algebra.sub(algebra.constant(offset), algebra.mul(algebra.constant(scalar), quotient))
  const moved = algebra.normSquared(change)
  // steps shrink towards a root but grow away from a pole, where they can also be tiny
  const convergeTest = stopOn === 'convergence'
    ? `if (residual < ${limit} && residual <= previous) { stopped = true; break }
      if (!(residual < Infinity)) break
      previous = residual`
    : ''

  const imaginary = {
    complex: 'z1',
    // roots are spheres around the real axis; like the complex plane, tell the two sides apart by b
    slice: 'z1 * y < 0 ? -Math.abs(z1) : Math.abs(z1)',
    quaternion: 'Math.sqrt(z1 * z1 + z2 * z2 + z3 * z3) * (z1 < 0 ? -1 : 1)'
  }[arithmetic]

  return `'use strict'
${runtime}
${crossing}
return function kernel (x0, dx, y, count, out, at) {
  const { re, im, iterations, fraction } = out
  for (let p = 0; p < count; p++) {
    const x = x0 + p * dx
    ${start.map((s, i) => `let z${i} = ${s}`).join('\n    ')}
    let residual = 0, previous = -1, n = 0, stopped = false
    while (n < ${maxIterations}) {
      n++
      ${evaluateLines.join('\n      ')}
      ${escapeTest}
      ${emit.lines.join('\n      ')}
      ${change.map((c, i) => `z${i} += ${c}`).join('\n      ')}
      ${stopOn === 'convergence' ? `residual = ${moved}` : ''}
      ${convergeTest}
    }
    re[at + p] = z0
    im[at + p] = ${imaginary}
    iterations[at + p] = stopped ? n : 0
    fraction[at + p] = stopped ? crossing(previous, residual, ${limit}) : 0
  }
}`
}

export function compileKernel (
  fn: Node,
  settings: IterationSettings,
  arithmetic: Arithmetic = chooseArithmetic(fn, settings)
): Kernel {
  return new Function(kernelSource(fn, settings, arithmetic))() as Kernel
}

/**
 * Continues iterating from a point near a root until it is known precisely. In quaternion planes the
 * result of a kernel is not itself a point on the plane, so there is nothing to continue from.
 */
export function createRefiner (fn: Node, settings: IterationSettings): (point: Complex) => Complex | null {
  if (chooseArithmetic(fn, settings) !== 'complex' || settings.stopOn === 'escape') return () => null
  const kernel = compileKernel(fn, {
    ...settings, maxIterations: 200, tolerance: Math.min(settings.tolerance, 1e-8)
  })
  const out = createSamples(1)
  return (point) => {
    kernel(point.re, 0, point.im, 1, out, 0)
    return out.iterations[0] === 0 ? null : { re: out.re[0] as number, im: out.im[0] as number }
  }
}
