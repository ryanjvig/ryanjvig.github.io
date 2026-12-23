import { isIntegerPower } from './complex'
import type { Complex } from './complex'
import type { FunctionName, Node } from './ast'

/**
 * Turns an expression tree into straight-line JavaScript computing f and f' together, by carrying each
 * value alongside its derivative (forward-mode differentiation). Source is only ever built from the tree's
 * numbers and names chosen here, never from the text the user typed.
 */

/** A real quantity: a known number, or the name of a variable in the generated code. */
export type Scalar = number | string
/** One value as its components: two for complex numbers, four for quaternions. */
export type Value = readonly Scalar[]

const part = (value: Value, index: number): Scalar => value[index] as Scalar

/** Emits real arithmetic, folding known numbers and dropping additions of 0 and multiplications by 0 or 1. */
export class Emitter {
  readonly lines: string[] = []
  private count = 0

  let (expression: string): string {
    const name = `t${this.count++}`
    this.lines.push(`const ${name} = ${expression}`)
    return name
  }

  text (a: Scalar): string {
    return typeof a === 'number' && (a < 0 || Object.is(a, -0)) ? `(${a})` : String(a)
  }

  add (a: Scalar, b: Scalar): Scalar {
    if (typeof a === 'number' && typeof b === 'number') return a + b
    if (a === 0) return b
    if (b === 0) return a
    return this.let(`${this.text(a)} + ${this.text(b)}`)
  }

  sub (a: Scalar, b: Scalar): Scalar {
    if (typeof a === 'number' && typeof b === 'number') return a - b
    if (b === 0) return a
    return this.let(`${this.text(a)} - ${this.text(b)}`)
  }

  mul (a: Scalar, b: Scalar): Scalar {
    if (typeof a === 'number' && typeof b === 'number') return a * b
    if (a === 0 || b === 0) return 0
    if (a === 1) return b
    if (b === 1) return a
    return this.let(`${this.text(a)} * ${this.text(b)}`)
  }

  div (a: Scalar, b: Scalar): Scalar {
    if (a === 0) return 0
    if (b === 1) return a
    return this.let(`${this.text(a)} / ${this.text(b)}`)
  }

  call (name: string, ...args: Scalar[]): Scalar {
    return this.let(`${name}(${args.join(', ')})`)
  }
}

type Pair = readonly [Scalar, Scalar]

/** Number system the generated code works in. */
export abstract class Algebra {
  constructor (readonly emit: Emitter) {}

  abstract constant (c: Complex): Value
  abstract mul (a: Value, b: Value): Value
  /** Applies complex functions of (real part, imaginary part) to a value. */
  abstract apply (a: Value, fn: (x: Scalar, y: Scalar) => Pair[]): Value[]
  protected abstract conjugate (a: Value): Value

  add (a: Value, b: Value): Value {
    return a.map((x, i) => this.emit.add(x, part(b, i)))
  }

  sub (a: Value, b: Value): Value {
    return a.map((x, i) => this.emit.sub(x, part(b, i)))
  }

  scale (a: Value, factor: Scalar): Value {
    return a.map((x) => this.emit.mul(x, factor))
  }

  normSquared (a: Value): Scalar {
    return a.reduce<Scalar>((sum, x) => this.emit.add(sum, this.emit.mul(x, x)), 0)
  }

  /** a times the inverse of b. */
  div (a: Value, b: Value): Value {
    const n = this.normSquared(b)
    return this.mul(a, this.conjugate(b)).map((x) => this.emit.div(x, n))
  }
}

export class ComplexAlgebra extends Algebra {
  constant (c: Complex): Value {
    return [c.re, c.im]
  }

  mul (a: Value, b: Value): Value {
    const e = this.emit
    const [ar, ai, br, bi] = [part(a, 0), part(a, 1), part(b, 0), part(b, 1)]
    if (a === b) return [e.sub(e.mul(ar, ar), e.mul(ai, ai)), e.mul(2, e.mul(ar, ai))]
    return [e.sub(e.mul(ar, br), e.mul(ai, bi)), e.add(e.mul(ar, bi), e.mul(ai, br))]
  }

  apply (a: Value, fn: (x: Scalar, y: Scalar) => Pair[]): Value[] {
    return fn(part(a, 0), part(a, 1))
  }

  protected conjugate (a: Value): Value {
    return [part(a, 0), this.emit.sub(0, part(a, 1))]
  }
}

export class QuaternionAlgebra extends Algebra {
  constant (c: Complex): Value {
    return [c.re, c.im, 0, 0]
  }

  /** Hamilton product. */
  mul (p: Value, q: Value): Value {
    const e = this.emit
    const term = (i: number, j: number): Scalar => e.mul(part(p, i), part(q, j))
    return [
      e.sub(e.sub(e.sub(term(0, 0), term(1, 1)), term(2, 2)), term(3, 3)),
      e.sub(e.add(e.add(term(0, 1), term(1, 0)), term(2, 3)), term(3, 2)),
      e.add(e.add(e.sub(term(0, 2), term(1, 3)), term(2, 0)), term(3, 1)),
      e.add(e.sub(e.add(term(0, 3), term(1, 2)), term(2, 1)), term(3, 0))
    ]
  }

  /**
   * a + v behaves like the complex number a + |v|i with the unit vector v/|v| playing the part of i.
   * A real input has no direction of its own, so it uses i.
   */
  apply (q: Value, fn: (x: Scalar, y: Scalar) => Pair[]): Value[] {
    const e = this.emit
    const [a, b, c, d] = [part(q, 0), part(q, 1), part(q, 2), part(q, 3)]
    const length = e.call('Math.sqrt', this.normSquared([b, c, d]))
    const unit = [
      e.let(`${length} > 0 ? ${b} / ${length} : 1`),
      e.let(`${length} > 0 ? ${c} / ${length} : 0`),
      e.let(`${length} > 0 ? ${d} / ${length} : 0`)
    ]
    return fn(a, length).map(([re, im]) => [re, ...unit.map((u) => e.mul(im, u))])
  }

  protected conjugate (q: Value): Value {
    return q.map((x, i) => i === 0 ? x : this.emit.sub(0, x))
  }
}

/** A value and its derivative with respect to z. */
export interface Dual {
  readonly value: Value
  readonly slope: Value
}

/** Functions the generated code relies on. They match the reference versions in complex.ts. */
export const runtime = `
function sqrtRe (x, y) {
  const m = Math.sqrt(x * x + y * y)
  if (m === 0) return 0
  return x >= 0 ? Math.sqrt((m + x) / 2) : Math.abs(y) / (2 * Math.sqrt((m - x) / 2))
}
function sqrtIm (x, y) {
  const m = Math.sqrt(x * x + y * y)
  if (m === 0) return 0
  if (x >= 0) return y / (2 * Math.sqrt((m + x) / 2))
  const im = Math.sqrt((m - x) / 2)
  return y < 0 ? -im : im
}
function tanRe (x, y) {
  return Math.abs(y) > 20 ? 0 : Math.sin(2 * x) / (Math.cos(2 * x) + Math.cosh(2 * y))
}
function tanIm (x, y) {
  return Math.abs(y) > 20 ? Math.sign(y) : Math.sinh(2 * y) / (Math.cos(2 * x) + Math.cosh(2 * y))
}
`

export function differentiate (algebra: Algebra, root: Node, z: Value): Dual {
  const e = algebra.emit
  const one = algebra.constant({ re: 1, im: 0 })
  const zero = algebra.constant({ re: 0, im: 0 })

  const exp = (x: Scalar, y: Scalar): Pair => {
    const m = typeof x === 'number' ? Math.exp(x) : e.call('Math.exp', x)
    return y === 0 ? [m, 0] : [e.mul(m, e.call('Math.cos', y)), e.mul(m, e.call('Math.sin', y))]
  }
  const log = (x: Scalar, y: Scalar): Pair =>
    [e.mul(0.5, e.call('Math.log', e.add(e.mul(x, x), e.mul(y, y)))), e.call('Math.atan2', y, x)]
  const applyOne = (u: Value, fn: (x: Scalar, y: Scalar) => Pair): Value =>
    algebra.apply(u, (x, y) => [fn(x, y)])[0] as Value

  /** u^n for a whole number n >= 0, by repeated squaring. */
  function integerPower (u: Value, n: number): Value {
    let result: Value | null = null
    let square = u
    while (n > 0) {
      if (n % 2 === 1) result = result === null ? square : algebra.mul(result, square)
      n = Math.floor(n / 2)
      if (n > 0) square = algebra.mul(square, square)
    }
    return result ?? one
  }

  function power (left: Node, right: Node): Dual {
    if (right.kind === 'const' && isIntegerPower(right.value)) {
      const n = Math.abs(right.value.re)
      if (n === 0) return { value: one, slope: zero }
      const base = visit(left)
      const lower = integerPower(base.value, n - 1)
      const value = n === 1 ? base.value : algebra.mul(lower, base.value)
      const slope = algebra.scale(algebra.mul(lower, base.slope), n)
      if (right.value.re > 0) return { value, slope }
      const inverse = algebra.div(one, value)
      return { value: inverse, slope: algebra.scale(algebra.mul(algebra.mul(inverse, slope), inverse), -1) }
    }
    if (right.kind === 'const') {
      const base = visit(left)
      const exponent = algebra.constant(right.value)
      const value = applyOne(algebra.mul(exponent, applyOne(base.value, log)), exp)
      return {
        value,
        slope: algebra.mul(algebra.mul(exponent, algebra.div(value, base.value)), base.slope)
      }
    }
    const exponent = visit(right)
    if (left.kind === 'const') {
      const { re, im } = left.value
      // e^z should not pick up a rounding error from log(e)
      const logBase = algebra.constant(
        im === 0 && re === Math.E ? { re: 1, im: 0 } : { re: Math.log(Math.hypot(re, im)), im: Math.atan2(im, re) })
      const value = applyOne(algebra.mul(exponent.value, logBase), exp)
      return { value, slope: algebra.mul(value, algebra.mul(exponent.slope, logBase)) }
    }
    const base = visit(left)
    const logBase = applyOne(base.value, log)
    const value = applyOne(algebra.mul(exponent.value, logBase), exp)
    return {
      value,
      slope: algebra.mul(value, algebra.add(
        algebra.mul(exponent.slope, logBase),
        algebra.mul(exponent.value, algebra.div(base.slope, base.value))))
    }
  }

  function call (name: FunctionName, u: Dual): Dual {
    const chain = (value: Value, outer: Value): Dual => ({ value, slope: algebra.mul(outer, u.slope) })
    switch (name) {
      case 'exp': {
        const value = applyOne(u.value, exp)
        return chain(value, value)
      }
      case 'log':
        return { value: applyOne(u.value, log), slope: algebra.div(u.slope, u.value) }
      case 'sqrt': {
        const value = applyOne(u.value, (x, y) => [e.call('sqrtRe', x, y), e.call('sqrtIm', x, y)])
        return { value, slope: algebra.div(u.slope, algebra.scale(value, 2)) }
      }
      case 'sin':
      case 'cos': {
        const [sin, cos] = algebra.apply(u.value, (x, y) => {
          const [s, c] = [e.call('Math.sin', x), e.call('Math.cos', x)]
          const [sh, ch] = [e.call('Math.sinh', y), e.call('Math.cosh', y)]
          return [[e.mul(s, ch), e.mul(c, sh)], [e.mul(c, ch), e.sub(0, e.mul(s, sh))]]
        }) as [Value, Value]
        return name === 'sin' ? chain(sin, cos) : chain(cos, algebra.scale(sin, -1))
      }
      case 'sinh':
      case 'cosh': {
        const [sinh, cosh] = algebra.apply(u.value, (x, y) => {
          const [s, c] = [e.call('Math.sin', y), e.call('Math.cos', y)]
          const [sh, ch] = [e.call('Math.sinh', x), e.call('Math.cosh', x)]
          return [[e.mul(sh, c), e.mul(ch, s)], [e.mul(ch, c), e.mul(sh, s)]]
        }) as [Value, Value]
        return name === 'sinh' ? chain(sinh, cosh) : chain(cosh, sinh)
      }
      case 'tan': {
        const value = applyOne(u.value, (x, y) => [e.call('tanRe', x, y), e.call('tanIm', x, y)])
        return chain(value, algebra.add(one, algebra.mul(value, value)))
      }
      case 'tanh': {
        // tanh(w) = -i tan(iw)
        const value = applyOne(u.value, (x, y) => [
          e.call('tanIm', e.sub(0, y), x), e.sub(0, e.call('tanRe', e.sub(0, y), x))])
        return chain(value, algebra.sub(one, algebra.mul(value, value)))
      }
    }
  }

  function visit (node: Node): Dual {
    switch (node.kind) {
      case 'const': return { value: algebra.constant(node.value), slope: zero }
      case 'z': return { value: z, slope: one }
      case 'neg': {
        const { value, slope } = visit(node.arg)
        return { value: algebra.scale(value, -1), slope: algebra.scale(slope, -1) }
      }
      case 'call': return call(node.name, visit(node.arg))
      case 'binary': break
    }
    if (node.op === '^') return power(node.left, node.right)
    const a = visit(node.left)
    const b = visit(node.right)
    switch (node.op) {
      case '+': return { value: algebra.add(a.value, b.value), slope: algebra.add(a.slope, b.slope) }
      case '-': return { value: algebra.sub(a.value, b.value), slope: algebra.sub(a.slope, b.slope) }
      case '*': return {
        value: algebra.mul(a.value, b.value),
        slope: algebra.add(algebra.mul(a.slope, b.value), algebra.mul(a.value, b.slope))
      }
      case '/': {
        const value = algebra.div(a.value, b.value)
        return { value, slope: algebra.div(algebra.sub(a.slope, algebra.mul(value, b.slope)), b.value) }
      }
    }
  }

  return visit(root)
}
