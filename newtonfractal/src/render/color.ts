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

/**
 * Okabe and Ito's colors, chosen to stay distinct with the common forms of color blindness.
 * https://jfly.uni-koeln.de/color/
 */
const colorBlindSafe: readonly Rgb[] = [
  [0, 114, 178], [230, 159, 0], [0, 158, 115], [204, 121, 167], [86, 180, 233], [213, 94, 0], [240, 228, 66]
]

const pastel: readonly Rgb[] = [
  [141, 211, 199], [251, 128, 114], [190, 186, 218], [253, 180, 98], [128, 177, 211], [179, 222, 105],
  [252, 205, 229], [255, 255, 179], [188, 128, 189], [204, 235, 197]
]

const fixedColors = { contrast: highContrast, safe: colorBlindSafe, pastel, spectrum: [], random: [] }
export type PaletteName = keyof typeof fixedColors

const isPaletteName = (name: string): name is PaletteName => Object.hasOwn(fixedColors, name)
export const parsePalette = (name: string): PaletteName => isPaletteName(name) ? name : 'contrast'

function fromHue (hue: number, saturation: number, lightness: number): Rgb {
  const channel = (n: number): number => {
    const k = (n + hue * 12) % 12
    const spread = saturation * Math.min(lightness, 1 - lightness)
    return Math.round(255 * (lightness - spread * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [channel(0), channel(8), channel(4)]
}

/** A well-mixed number in [0, 1) for each pair of whole numbers (the splitmix32 finalizer). */
function noise (seed: number, n: number): number {
  let x = (seed + Math.imul(n + 1, 0x9e3779b9)) | 0
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad)
  x = Math.imul(x ^ (x >>> 15), 0x735a2d97)
  return ((x ^ (x >>> 15)) >>> 0) / 2 ** 32
}

/** Turns color keys into colors. The same name, seed and key always give the same color. */
export class Palette {
  private readonly colors = new Map<number, Rgb>()

  constructor (readonly name: PaletteName, readonly seed: number) {}

  colorOf (key: number): Rgb {
    let color = this.colors.get(key)
    if (color === undefined) this.colors.set(key, color = this.make(key))
    return color
  }

  private make (n: number): Rgb {
    if (this.name === 'random') {
      const channel = (k: number): number => Math.floor(noise(this.seed, 3 * n + k) * 256)
      return [channel(0), channel(1), channel(2)]
    }
    // steps of the golden ratio keep hues apart however many roots there are
    return fixedColors[this.name][n] ?? fromHue((n * 0.618034) % 1, 0.7, 0.55)
  }
}

export interface Coloring {
  readonly scheme: ColorScheme
  readonly palette: Palette
  /** Shade continuously instead of in steps of one iteration. */
  readonly smooth: boolean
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
  frame: Frame, top: number, rows: number, { scheme, palette, smooth }: Coloring, maxIterations: number,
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
        const back = smooth ? 1 - (frame.fraction[at] as number) / 255 : 0
        const shade = 1 - ((frame.iterations[at] as number) - back) / maxIterations
        if (scheme === 'grayscale') {
          r = g = b = 255 * shade
        } else {
          const color = palette.colorOf(frame.colorKeys[root] as number)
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
