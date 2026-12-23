import type { Frame } from './engine'
import type { Size } from '../core/view'

export interface DimensionEstimate {
  readonly dimension: number
  /** Number of box sizes the line was fitted through. */
  readonly scales: number
}

const SMALLEST_BOX = 4
/** The largest box still fits this many times across the shorter side. */
const FEWEST_BOXES = 8

/**
 * Box-counting dimension of a set of pixels: the slope of log(boxes needed) against log(1 / box size).
 * Each box size is built by merging boxes of half that size, so the image is only read once.
 */
export function boxCountingDimension (mask: Uint8Array, size: Size): DimensionEstimate | null {
  let grid = mask
  let { width, height } = size
  const points: Array<[number, number]> = []
  const largest = Math.min(width, height) / FEWEST_BOXES
  for (let box = 1; box <= largest; box *= 2) {
    if (box >= SMALLEST_BOX) {
      const count = grid.reduce((sum, filled) => sum + filled, 0)
      if (count === 0) return null
      points.push([-Math.log(box), Math.log(count)])
    }
    const halfWidth = Math.ceil(width / 2)
    const merged = new Uint8Array(halfWidth * Math.ceil(height / 2))
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (grid[y * width + x] === 1) merged[(y >> 1) * halfWidth + (x >> 1)] = 1
      }
    }
    grid = merged
    width = halfWidth
    height = Math.ceil(height / 2)
  }
  if (points.length < 2) return null
  const mean = (k: 0 | 1): number => points.reduce((sum, p) => sum + p[k], 0) / points.length
  const [mx, my] = [mean(0), mean(1)]
  const slope = points.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0) /
    points.reduce((sum, [x]) => sum + (x - mx) ** 2, 0)
  return { dimension: slope, scales: points.length }
}

/** Estimates the dimension of the boundary between regions, or returns null if there is too little of it. */
export function fractalDimension (frame: Frame): DimensionEstimate | null {
  const { size: { width, height }, index } = frame
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // only look right and down: marking both sides would make a line two pixels wide, which can straddle boxes
      const at = y * width + x
      const differs = (x + 1 < width && index[at + 1] !== index[at]) ||
        (y + 1 < height && index[at + width] !== index[at])
      mask[at] = differs ? 1 : 0
    }
  }
  return boxCountingDimension(mask, frame.size)
}
