import type { Frame } from './engine'
import { PENDING, UNSETTLED } from './tile'

export type ColorScheme = 'color' | 'grayscale' | 'boundary' | 'pureBoundary'
type Rgb = readonly [number, number, number]

/**
 * Kelly's colors of maximum contrast, without white, black and gray.
 * https://eleanormaclure.files.wordpress.com/2011/03/colour-coding.pdf
 */
const highContrast: readonly Rgb[] = [
  [193, 0, 32], [166, 189, 215], [255, 179, 0], [128, 62, 117], [255, 104, 0], [206, 162, 98], [0, 125, 52],
  [246, 118, 142], [0, 83, 138], [255, 122, 92], [83, 55, 122], [255, 142, 0], [179, 40, 81], [244, 200, 0],
  [127, 24, 13], [147, 170, 0], [89, 51, 21], [241, 58, 19], [35, 44, 22]
]

/** Hands out a color for each root, and remembers it. */
export class Palette {
  private colors: Rgb[] = []

  private fixed = true

  constructor (private readonly random: () => number = Math.random) {}

  colorOf (root: number): Rgb {
    while (this.colors.length <= root) {
      const next = this.fixed ? highContrast[this.colors.length] : undefined
      this.colors.push(next ?? this.randomColor())
    }
    return this.colors[root] as Rgb
  }

  /** Starts over, using high contrast colors first if `fixed`. */
  reset (fixed: boolean): void {
    this.fixed = fixed
    this.colors = []
  }

  private randomColor (): Rgb {
    const channel = (): number => Math.floor(this.random() * 256)
    return [channel(), channel(), channel()]
  }
}

/** Whether a neighbor of this point ended up somewhere else. */
export function onBoundary ({ size: { width, height }, index }: Frame, x: number, y: number): boolean {
  const at = y * width + x
  const own = index[at]
  if (own === PENDING) return false
  const differs = (other: number): boolean => index[other] !== own && index[other] !== PENDING
  return (x > 0 && differs(at - 1)) || (x + 1 < width && differs(at + 1)) ||
    (y > 0 && differs(at - width)) || (y + 1 < height && differs(at + width))
}

/** Writes RGBA pixels for a band of rows. */
export function colorRows (
  frame: Frame, top: number, rows: number, scheme: ColorScheme, palette: Palette, maxIterations: number,
  out: Uint8ClampedArray
): void {
  const { width } = frame.size
  let o = 0
  for (let y = top; y < top + rows; y++) {
    for (let x = 0; x < width; x++, o += 4) {
      const at = y * width + x
      const root = frame.index[at] as number
      let r = 0
      let g = 0
      let b = 0
      if (scheme === 'boundary' || scheme === 'pureBoundary') {
        const black = (scheme === 'boundary' && root === UNSETTLED) || onBoundary(frame, x, y)
        r = g = b = black ? 0 : 255
      } else if (root < PENDING) {
        const shade = 1 - (frame.iterations[at] as number) / maxIterations
        if (scheme === 'grayscale') {
          r = g = b = 255 * shade
        } else {
          const color = palette.colorOf(root)
          r = color[0] * shade
          g = color[1] * shade
          b = color[2] * shade
        }
      }
      out[o] = r
      out[o + 1] = g
      out[o + 2] = b
      out[o + 3] = 255
    }
  }
}
