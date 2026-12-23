import { compileKernel, createRefiner, createSamples } from '../core/kernel'
import type { Complex } from '../core/complex'
import type { IterationSettings, Kernel, Samples } from '../core/kernel'
import type { Node } from '../core/ast'
import { matchRadius, MAX_ROOTS, RootTable } from '../core/roots'
import { pixelToPlane, unitsPerPixel } from '../core/view'
import type { Size, View } from '../core/view'

/** Stored in place of a root index when a point never settled, or has not been computed yet. */
export const UNSETTLED = 65535
export const PENDING = 65534

/** Everything that decides where a point ends up. Two computations with the same key give the same results. */
export interface Computation {
  readonly key: string
  readonly fn: Node
  readonly settings: IterationSettings
}

const rootTableFor = (c: Computation, refine = false): RootTable => new RootTable(
  matchRadius(c.settings.tolerance, Math.hypot(c.settings.scalar.re, c.settings.scalar.im)),
  refine ? createRefiner(c.fn, c.settings) : undefined)

/** A band of rows to compute, on a grid that samples every `step` pixels of the full image. */
export interface TileRequest {
  readonly job: number
  /** Changes whenever the computation does, telling workers to start a new list of roots. */
  readonly generation: number
  readonly computation: Computation
  readonly view: View
  readonly size: Size
  readonly step: number
  readonly top: number
  readonly rows: number
}

export interface TileReply {
  /** Index into this worker's own list of roots, or UNSETTLED. */
  readonly index: Uint16Array<ArrayBuffer>
  readonly iterations: Uint16Array<ArrayBuffer>
  readonly fraction: Uint8Array<ArrayBuffer>
  /** Roots this worker found since its last reply, as re, im pairs. */
  readonly newRoots: number[]
  readonly milliseconds: number
}

export interface TileFailure { readonly error: string }

const REFERENCE_SIZE = { width: 64, height: 64 }
const REFERENCE_VIEW: View = { center: { re: 0, im: 0 }, width: 15 }

/** Roots found from a fixed coarse grid around 0, in a fixed order. */
function referenceRoots ({ key, fn, settings }: Computation): number[] {
  // points that escape are all reported as reaching 0
  if (settings.stopOn === 'escape') return [0, 0]
  return createTileHandler()({
    job: 0,
    generation: 0,
    // this runs on the page itself, so keep slow settings from holding it up
    computation: { key, fn, settings: { ...settings, maxIterations: Math.min(settings.maxIterations, 100) } },
    view: REFERENCE_VIEW,
    size: REFERENCE_SIZE,
    step: 1,
    top: 0,
    rows: REFERENCE_SIZE.height
  }).newRoots
}

/** A whole number from 0 to 2^31 - 1 that depends only on a position, to the nearest thousandth. */
function positionHash (re: number, im: number): number {
  let x = Math.imul(Math.round(re * 1000), 0x9e3779b1) ^ Math.imul(Math.round(im * 1000), 0x85ebca77)
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d)
  return (x ^ (x >>> 13)) >>> 1
}

/**
 * Numbers the roots of a computation, and gives each a key to pick its color by. Numbers depend on the order
 * roots are found in. Keys don't, so a shared link shows the same colors whatever its sender looked at first:
 * roots near 0 are counted in a fixed order, and any others go by their position.
 */
export class RootRegistry {
  readonly colorKeys: number[] = []
  private readonly table: RootTable
  private readonly references: number

  constructor (computation: Computation) {
    this.table = rootTableFor(computation)
    const found = referenceRoots(computation)
    this.references = found.length / 2
    this.addAll(found)
  }

  get roots (): readonly Complex[] {
    return this.table.roots
  }

  /** Numbers of the roots in a list of re, im pairs, adding those that are new. */
  addAll (pairs: readonly number[]): number[] {
    const numbers: number[] = []
    for (let i = 0; i < pairs.length; i += 2) {
      const [re, im] = [pairs[i] as number, pairs[i + 1] as number]
      const number = this.table.indexOf(re, im)
      if (number === this.colorKeys.length) {
        this.colorKeys.push(number < this.references ? number : MAX_ROOTS + positionHash(re, im))
      }
      numbers.push(number)
    }
    return numbers
  }
}

export const gridSize = (size: Size, step: number): Size =>
  ({ width: Math.ceil(size.width / step), height: Math.ceil(size.height / step) })

/** Computes tiles, keeping the compiled function and its roots between calls. */
export function createTileHandler (): (request: TileRequest) => TileReply {
  let generation = -1
  let kernel: Kernel
  let table: RootTable
  let reported = 0
  let samples: Samples = createSamples(0)

  return ({ generation: wanted, computation, view, size, step, top, rows }) => {
    const start = performance.now()
    if (wanted !== generation) {
      kernel = compileKernel(computation.fn, computation.settings)
      table = rootTableFor(computation, true)
      reported = 0
      generation = wanted
    }
    const { width } = gridSize(size, step)
    const length = width * rows
    if (samples.re.length < length) samples = createSamples(length)
    const spacing = unitsPerPixel(view, size) * step
    for (let row = 0; row < rows; row++) {
      const first = pixelToPlane(view, size, step / 2, (top + row + 0.5) * step)
      kernel(first.re, spacing, first.im, width, samples, row * width)
    }

    const index = new Uint16Array(length)
    const escaping = computation.settings.stopOn === 'escape'
    for (let i = 0; i < length; i++) {
      if (samples.iterations[i] === 0) index[i] = UNSETTLED
      // points that escape share a single color
      else if (escaping) index[i] = table.indexOf(0, 0)
      else index[i] = table.indexOf(samples.re[i] as number, samples.im[i] as number)
    }
    const newRoots = table.roots.slice(reported).flatMap((root) => [root.re, root.im])
    reported = table.roots.length
    return {
      index,
      iterations: samples.iterations.slice(0, length),
      fraction: samples.fraction.slice(0, length),
      newRoots,
      milliseconds: performance.now() - start
    }
  }
}
