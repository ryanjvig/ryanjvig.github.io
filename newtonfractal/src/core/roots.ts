import type { Complex } from './complex'

export const MAX_ROOTS = 4096

/** Match distance for a convergence tolerance. Repeated roots and small step scalars stop further away. */
export function matchRadius (tolerance: number, scalarSize = 1): number {
  return Math.min(1e-4, Math.max(1e-7, 10 * tolerance * Math.max(1, 1 / scalarSize)))
}

/** Groups the points iteration ended at into distinct roots, by distance rather than by rounded digits. */
export class RootTable {
  readonly roots: Complex[] = []
  private readonly cells = new Map<string, number[]>()
  private last = -1

  /** `refine` continues iterating a point that matched nothing, or returns null if it does not settle. */
  constructor (
    private readonly radius: number,
    private readonly refine: (point: Complex) => Complex | null = () => null
  ) {}

  /** Index of the root at this point, adding it if it is new. */
  indexOf (re: number, im: number): number {
    // neighboring pixels usually share a root, so try the previous answer before searching
    const last = this.roots[this.last]
    if (last !== undefined && Math.abs(last.re - re) + Math.abs(last.im - im) <= this.radius) return this.last
    this.last = this.search(re, im)
    return this.last
  }

  private search (re: number, im: number): number {
    const known = this.find(re, im)
    if (known !== -1) return known
    const refined = this.refine({ re, im })
    if (refined === null) return this.insert({ re, im })
    const match = this.find(refined.re, refined.im)
    return match !== -1 ? match : this.insert(refined)
  }

  private cell (value: number): number {
    return Math.floor(value / this.radius)
  }

  private find (re: number, im: number): number {
    const cellRe = this.cell(re)
    const cellIm = this.cell(im)
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const index of this.cells.get(`${cellRe + i},${cellIm + j}`) ?? []) {
          const root = this.roots[index] as Complex
          if (Math.hypot(root.re - re, root.im - im) <= this.radius) return index
        }
      }
    }
    return -1
  }

  private insert (point: Complex): number {
    // functions like sin(z) have endless roots; past the limit they share the last entry
    if (this.roots.length >= MAX_ROOTS) return MAX_ROOTS - 1
    const index = this.roots.push(point) - 1
    const key = `${this.cell(point.re)},${this.cell(point.im)}`
    const cell = this.cells.get(key)
    if (cell === undefined) this.cells.set(key, [index])
    else cell.push(index)
    return index
  }
}
