import { colorRows, Palette } from '../render/color'
import { createTileHandler, RootRegistry } from '../render/tile'
import { contextOf } from './canvas'
import { validate } from './settings'
import { decodeState } from './state'

export interface Preset {
  readonly name: string
  /** A state as written in links. */
  readonly link: string
}

export const presets: readonly Preset[] = [
  { name: 'Cube roots', link: 'f=z^3-1&w=4' },
  { name: 'Five petals', link: 'f=z^5-1&w=3' },
  { name: 'Black islands', link: 'f=z^3-2z%2B2&w=5' },
  { name: 'Eight ways', link: 'f=z^8%2B15z^4-16&w=5' },
  { name: 'Overshoot', link: 'f=z^4-1&w=3&a=1.7' },
  { name: 'Rational', link: 'f=(z^3-1)/(z^3%2B1)&w=4' },
  { name: 'Sine squared', link: 'f=sin(z^2)-1&w=6' },
  { name: 'Exponential', link: 'f=e^(z^2)-z&w=5' },
  { name: 'Nova', link: 'f=z^3-1&w=4&nova=0.5' }
]

const THUMBNAIL = { width: 144, height: 96 }

function drawThumbnail (canvas: HTMLCanvasElement, preset: Preset): void {
  const state = decodeState(preset.link)
  const result = validate(state)
  if (!result.ok) return
  const { computation, center, width } = result.value
  const reply = createTileHandler()({
    job: 0, generation: 0, computation, view: { center, width }, size: THUMBNAIL, step: 1, top: 0, rows: THUMBNAIL.height
  })
  // the same registry as the full picture, so that both get the same colors
  const registry = new RootRegistry(computation)
  const numbers = registry.addAll(reply.newRoots)
  const index = reply.index.map((root) => numbers[root] ?? root)
  const image = new ImageData(THUMBNAIL.width, THUMBNAIL.height)
  const coloring = { scheme: state.scheme, palette: new Palette(state.palette, state.seed), smooth: state.smooth }
  colorRows({ ...reply, index, colorKeys: registry.colorKeys, size: THUMBNAIL }, 0, THUMBNAIL.height, coloring, computation.settings.maxIterations, image.data)
  contextOf(canvas).putImageData(image, 0, 0)
}

/** Fills the gallery, drawing one thumbnail at a time once the section is actually on screen. */
export function buildGallery (gallery: HTMLElement, choose: (preset: Preset) => void): void {
  const waiting: Array<() => void> = []
  for (const preset of presets) {
    const item = document.createElement('button')
    item.type = 'button'
    const canvas = document.createElement('canvas')
    canvas.width = THUMBNAIL.width
    canvas.height = THUMBNAIL.height
    canvas.setAttribute('aria-hidden', 'true')
    item.append(canvas, preset.name)
    item.addEventListener('click', () => { choose(preset) })
    gallery.append(item)
    waiting.push(() => { drawThumbnail(canvas, preset) })
  }
  const drawNext = (): void => {
    waiting.shift()?.()
    if (waiting.length > 0) setTimeout(drawNext, 30)
  }
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return
    observer.disconnect()
    drawNext()
  })
  observer.observe(gallery)
}
