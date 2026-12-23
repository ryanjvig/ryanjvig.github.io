import { compileKernel, createRefiner, createSamples } from '../core/kernel'
import type { IterationSettings, Kernel, Samples } from '../core/kernel'
import type { Node } from '../core/ast'
import { matchRadius, RootTable } from '../core/roots'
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

export const rootTableFor = (c: Computation, refine = false): RootTable => new RootTable(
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
  /** Roots this worker found since its last reply, as re, im pairs. */
  readonly newRoots: number[]
  readonly milliseconds: number
}

export interface TileFailure { readonly error: string }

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
      index, iterations: samples.iterations.slice(0, length), newRoots, milliseconds: performance.now() - start
    }
  }
}
