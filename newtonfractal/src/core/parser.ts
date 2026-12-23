import * as C from './complex'
import type { Complex } from './complex'
import { constant, foldConstants, someNode } from './ast'
import type { BinaryOp, FunctionName, Node } from './ast'

/** A problem with what the user typed. `start` and `end` give the offending range of the input. */
export class ParseError extends Error {
  constructor (message: string, readonly start: number, readonly end: number) {
    super(message)
    this.name = 'ParseError'
  }
}

export const MAX_LENGTH = 500
const MAX_DEPTH = 60

const functions: Readonly<Record<string, FunctionName>> = {
  exp: 'exp', log: 'log', ln: 'log', sqrt: 'sqrt',
  sin: 'sin', cos: 'cos', tan: 'tan', sinh: 'sinh', cosh: 'cosh', tanh: 'tanh'
}
const constants: Readonly<Record<string, Complex>> = {
  i: C.complex(0, 1), e: C.complex(Math.E), pi: C.complex(Math.PI), 'π': C.complex(Math.PI)
}
const notDifferentiable = ['conj', 'abs', 'arg', 're', 'im']
// longest first, so that "sinh" is not read as "sin" followed by "h"
const names = [...Object.keys(functions), ...Object.keys(constants), ...notDifferentiable, 'z']
  .sort((a, b) => b.length - a.length)

type Token = { readonly start: number, readonly end: number } & (
  | { readonly kind: 'number', readonly value: number }
  | { readonly kind: 'name', readonly name: string }
  | { readonly kind: 'op', readonly op: BinaryOp }
  | { readonly kind: '(' | ')' | 'end' }
)

const operators: Readonly<Record<string, BinaryOp>> = {
  '+': '+', '-': '-', '−': '-', '–': '-', '*': '*', '·': '*', '×': '*', '/': '/', '÷': '/', '^': '^'
}
const superscripts = '⁰¹²³⁴⁵⁶⁷⁸⁹'
// an exponent needs a digit, so "2e^z" is still 2 times e^z
const numberPattern = /(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy

function tokenize (source: string): Token[] {
  const tokens: Token[] = []
  let at = 0
  while (at < source.length) {
    const start = at
    const char = source[at] as string
    if (/\s/.test(char)) {
      at++
      continue
    }
    numberPattern.lastIndex = at
    const number = numberPattern.exec(source)
    if (number !== null) {
      at += number[0].length
      const value = Number(number[0])
      if (!Number.isFinite(value)) throw new ParseError('This number is too large', start, at)
      tokens.push({ kind: 'number', value, start, end: at })
    } else if (source.startsWith('**', at)) {
      at += 2
      tokens.push({ kind: 'op', op: '^', start, end: at })
    } else if (operators[char] !== undefined) {
      at++
      tokens.push({ kind: 'op', op: operators[char], start, end: at })
    } else if (superscripts.includes(char)) {
      let digits = ''
      while (at < source.length && superscripts.includes(source[at] as string)) {
        digits += superscripts.indexOf(source[at++] as string)
      }
      tokens.push({ kind: 'op', op: '^', start, end: at })
      tokens.push({ kind: 'number', value: Number(digits), start, end: at })
    } else if (char === '(' || char === ')') {
      at++
      tokens.push({ kind: char, start, end: at })
    } else if (/\p{L}/u.test(char)) {
      const rest = source.slice(at).toLowerCase()
      const name = names.find((candidate) => rest.startsWith(candidate))
      if (name === undefined) {
        const word = /^\p{L}+/u.exec(source.slice(at))?.[0] ?? char
        throw new ParseError(
          word.length === 1 ? `Unknown variable "${word}". Use z` : `Unknown name "${word}"`,
          start, at + word.length)
      }
      at += name.length
      tokens.push({ kind: 'name', name, start, end: at })
    } else {
      const symbol = String.fromCodePoint(source.codePointAt(at) as number)
      throw new ParseError(`Unexpected "${symbol}"`, start, at + symbol.length)
    }
  }
  tokens.push({ kind: 'end', start: source.length, end: source.length })
  return tokens
}

/*
 * Grammar, loosest binding first. Implicit multiplication binds like *, so 1/2z is (1/2)z and e^2z is (e^2)z.
 *   sum     = product (('+' | '-') product)*
 *   product = unary (('*' | '/') unary | power)*
 *   unary   = ('+' | '-') unary | power
 *   power   = primary ('^' unary)?
 */
class Parser {
  private at = 0
  private depth = 0
  private readonly tokens: Token[]

  constructor (source: string) {
    this.tokens = tokenize(source)
  }

  parse (): Node {
    const node = this.sum()
    const token = this.peek()
    if (token.kind !== 'end') throw new ParseError('Unmatched ")"', token.start, token.end)
    return node
  }

  private peek (): Token {
    return this.tokens[this.at] as Token
  }

  private takeOp (...ops: BinaryOp[]): BinaryOp | null {
    const token = this.peek()
    if (token.kind !== 'op' || !ops.includes(token.op)) return null
    this.at++
    return token.op
  }

  private sum (): Node {
    let left = this.product()
    for (let op = this.takeOp('+', '-'); op !== null; op = this.takeOp('+', '-')) {
      left = { kind: 'binary', op, left, right: this.product() }
    }
    return left
  }

  private product (): Node {
    let left = this.unary()
    while (true) {
      const op = this.takeOp('*', '/')
      if (op !== null) {
        left = { kind: 'binary', op, left, right: this.unary() }
      } else if (['number', 'name', '('].includes(this.peek().kind)) {
        left = { kind: 'binary', op: '*', left, right: this.power() }
      } else {
        return left
      }
    }
  }

  private unary (): Node {
    const token = this.peek()
    if (++this.depth > MAX_DEPTH) {
      throw new ParseError('This is nested too deeply', token.start, token.end)
    }
    const sign = this.takeOp('+', '-')
    const node: Node = sign === null
      ? this.power()
      : sign === '-' ? { kind: 'neg', arg: this.unary() } : this.unary()
    this.depth--
    return node
  }

  private power (): Node {
    const left = this.primary()
    if (this.takeOp('^') === null) return left
    return { kind: 'binary', op: '^', left, right: this.unary() }
  }

  private primary (): Node {
    const token = this.peek()
    switch (token.kind) {
      case 'number':
        this.at++
        return constant(C.complex(token.value))
      case '(':
        return this.group()
      case 'name': {
        this.at++
        if (token.name === 'z') return { kind: 'z' }
        const value = constants[token.name]
        if (value !== undefined) return constant(value)
        const name = functions[token.name]
        if (name === undefined) {
          throw new ParseError(
            `${token.name} has no complex derivative, so Newton's method can't use it`, token.start, token.end)
        }
        if (this.peek().kind !== '(') {
          throw new ParseError(
            `Put parentheses after ${token.name}, as in ${token.name}(z)`, token.start, token.end)
        }
        return { kind: 'call', name, arg: this.group() }
      }
      case 'op':
        throw new ParseError('Something is missing before this operator', token.start, token.end)
      case ')':
        throw new ParseError('Something is missing before ")"', token.start, token.end)
      case 'end':
        throw new ParseError('The expression is incomplete', token.start, token.end)
    }
  }

  private group (): Node {
    const open = this.peek()
    this.at++
    const node = this.sum()
    if (this.peek().kind !== ')') throw new ParseError('This "(" is never closed', open.start, open.end)
    this.at++
    return node
  }
}

function parse (source: string, emptyMessage: string): Node {
  if (source.trim() === '') throw new ParseError(emptyMessage, 0, source.length)
  if (source.length > MAX_LENGTH) {
    throw new ParseError(`Use at most ${MAX_LENGTH} characters`, MAX_LENGTH, source.length)
  }
  const node = foldConstants(new Parser(source).parse())
  if (someNode(node, (n) => n.kind === 'const' && !C.isFinite(n.value))) {
    throw new ParseError('Part of this is undefined or too large', 0, source.length)
  }
  return node
}

/** Parses a function of z. */
export function parseFunction (source: string): Node {
  const node = parse(source, 'Enter a function of z')
  if (node.kind === 'const') {
    throw new ParseError('The function must contain z', 0, source.length)
  }
  return node
}

/** Parses a complex constant such as "-1+2i" or "sqrt(2)/2". */
export function parseComplex (source: string): Complex {
  const node = parse(source, 'Enter a number')
  if (node.kind !== 'const') {
    throw new ParseError('Enter a number, without z', 0, source.length)
  }
  return node.value
}
