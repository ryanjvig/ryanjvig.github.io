import * as C from './complex'
import type { Complex } from './complex'

export type FunctionName =
  'exp' | 'log' | 'sqrt' | 'sin' | 'cos' | 'tan' | 'sinh' | 'cosh' | 'tanh'
export type BinaryOp = '+' | '-' | '*' | '/' | '^'

export type Node =
  | { readonly kind: 'const', readonly value: Complex }
  | { readonly kind: 'z' }
  | { readonly kind: 'neg', readonly arg: Node }
  | { readonly kind: 'binary', readonly op: BinaryOp, readonly left: Node, readonly right: Node }
  | { readonly kind: 'call', readonly name: FunctionName, readonly arg: Node }

export const constant = (value: Complex): Node => ({ kind: 'const', value })

const binaryOps: Record<BinaryOp, (a: Complex, b: Complex) => Complex> = {
  '+': C.add, '-': C.sub, '*': C.mul, '/': C.div, '^': C.pow
}

/** Evaluates an expression directly. Slow but simple: the reference the generated kernels are tested against. */
export function evaluate (node: Node, z: Complex): Complex {
  switch (node.kind) {
    case 'const': return node.value
    case 'z': return z
    case 'neg': return C.neg(evaluate(node.arg, z))
    case 'binary': return binaryOps[node.op](evaluate(node.left, z), evaluate(node.right, z))
    case 'call': return C[node.name](evaluate(node.arg, z))
  }
}

/** Collapses every subtree that does not contain z into a constant. */
export function foldConstants (node: Node): Node {
  const fold = (candidate: Node, ...children: Node[]): Node =>
    children.every((child) => child.kind === 'const')
      ? constant(evaluate(candidate, C.complex(0)))
      : candidate
  switch (node.kind) {
    case 'const':
    case 'z':
      return node
    case 'neg': {
      const arg = foldConstants(node.arg)
      return fold({ kind: 'neg', arg }, arg)
    }
    case 'call': {
      const arg = foldConstants(node.arg)
      return fold({ kind: 'call', name: node.name, arg }, arg)
    }
    case 'binary': {
      const left = foldConstants(node.left)
      const right = foldConstants(node.right)
      return fold({ kind: 'binary', op: node.op, left, right }, left, right)
    }
  }
}

export function someNode (node: Node, test: (node: Node) => boolean): boolean {
  if (test(node)) return true
  switch (node.kind) {
    case 'const':
    case 'z':
      return false
    case 'neg':
    case 'call':
      return someNode(node.arg, test)
    case 'binary':
      return someNode(node.left, test) || someNode(node.right, test)
  }
}

/**
 * Whether a folded expression only involves real constants. Such a function maps each complex slice of the
 * quaternions to itself, so quaternion iteration reduces to complex iteration.
 */
export function hasRealCoefficients (node: Node): boolean {
  return !someNode(node, (n) =>
    (n.kind === 'const' && n.value.im !== 0) ||
    // a negative base with a varying exponent brings in log(negative), which is not real
    (n.kind === 'binary' && n.op === '^' && n.left.kind === 'const' && n.left.value.re < 0))
}
