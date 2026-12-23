import type { Complex } from '../core/complex'
import { pixelToPlane, planeToPixel, unitsPerPixel } from '../core/view'
import type { Size, View } from '../core/view'
import { colorRows, Palette } from '../render/color'
import type { Coloring } from '../render/color'
import { fractalDimension } from '../render/dimension'
import type { DimensionEstimate } from '../render/dimension'
import { Engine } from '../render/engine'
import type { Frame, RenderStats, WorkerLike } from '../render/engine'
import type { Computation } from '../render/tile'

export interface CanvasListener {
  onProgress: (fraction: number) => void
  onDone: (stats: RenderStats) => void
  onError: (message: string) => void
}

export interface Display extends Coloring {
  /** Draw a ring around each root. */
  readonly markRoots: boolean
}

/** One image and everything needed to draw it again at another size. */
export interface Shown { readonly computation: Computation, readonly view: View, readonly size: Size }

/** Draws renders to a canvas, reusing what is already on screen while a new view is computed. */
export class FractalCanvas {
  private readonly context: CanvasRenderingContext2D
  /** The last finished image, and a copy of whatever was on screen before the current render. */
  private readonly finished = document.createElement('canvas')
  private readonly previous = document.createElement('canvas')
  private readonly previewCanvas = document.createElement('canvas')
  private finishedAs: Shown | null = null
  private shown: Shown | null = null
  private painted = false
  private frame: Frame | null = null
  private display: Display = { scheme: 'color', palette: new Palette('contrast', 0), smooth: false, markRoots: false }
  private readonly engine: Engine

  constructor (
    private readonly canvas: HTMLCanvasElement,
    /** Drawn over the image, so that markers never end up in the pixels being reused. */
    private readonly markers: HTMLCanvasElement,
    createWorker: () => WorkerLike,
    workers: number,
    private readonly listener: CanvasListener
  ) {
    this.context = contextOf(canvas)
    this.engine = new Engine(createWorker, workers, {
      onPreview: (frame, step) => { this.drawPreview(frame, step) },
      onTile: (frame, top, rows, progress) => {
        this.drawRows(frame, top, rows)
        listener.onProgress(progress)
      },
      onDone: (frame, stats) => { this.finish(frame, stats) },
      onError: listener.onError
    })
  }

  show (computation: Computation, view: View, size: Size): void {
    const before = this.shown
    this.shown = { computation, view, size }
    this.frame = null
    const sameImage = before?.computation.key === computation.key
    if (!sameImage) this.finishedAs = null
    if (this.painted && before !== null) {
      copy(this.canvas, this.previous)
      this.resize(size)
      // a different function has nothing to do with the old view, so just leave its image up until the preview
      this.drawMoved(this.previous, sameImage ? before : { ...before, view })
      if (this.finishedAs !== null) this.drawMoved(this.finished, this.finishedAs)
    } else {
      this.resize(size)
    }
    this.engine.render(computation, view, size)
    this.drawMarkers()
  }

  setDisplay (display: Display): void {
    const { scheme, palette, smooth } = this.display
    const recolor = scheme !== display.scheme || smooth !== display.smooth ||
      palette.name !== display.palette.name || palette.seed !== display.palette.seed
    this.display = display
    if (recolor) this.recolor()
    this.drawMarkers()
  }

  /** The image being shown, with the roots found so far, or null before the first one. */
  get snapshot (): (Shown & { readonly display: Display, readonly roots: readonly Complex[] }) | null {
    return this.shown === null ? null : { ...this.shown, display: this.display, roots: [...this.engine.roots] }
  }

  /** The image with its markers, as a new canvas. */
  compose (): HTMLCanvasElement {
    const canvas = document.createElement('canvas')
    copy(this.canvas, canvas)
    contextOf(canvas).drawImage(this.markers, 0, 0)
    return canvas
  }

  dimension (): DimensionEstimate | null {
    return this.frame === null ? null : fractalDimension(this.frame)
  }

  /** Applies color changes without computing anything again, unless a render is still running. */
  private recolor (): void {
    this.finishedAs = null
    if (this.frame !== null) {
      this.drawRows(this.frame, 0, this.frame.size.height)
      this.keepFinished()
    } else if (this.shown !== null) {
      this.engine.render(this.shown.computation, this.shown.view, this.shown.size)
    }
  }

  private resize ({ width, height }: Size): void {
    if (this.canvas.width !== width) this.canvas.width = width
    if (this.canvas.height !== height) this.canvas.height = height
  }

  /** Draws an earlier image where it belongs in the current view. */
  private drawMoved (image: HTMLCanvasElement, from: Shown): void {
    const { view, size } = this.shown as Shown
    const corner = planeToPixel(view, size, pixelToPlane(from.view, from.size, 0, 0))
    const scale = unitsPerPixel(from.view, from.size) / unitsPerPixel(view, size)
    this.context.drawImage(image, corner.x, corner.y, from.size.width * scale, from.size.height * scale)
  }

  private drawPreview (frame: Frame, step: number): void {
    const { width, height } = frame.size
    this.previewCanvas.width = width
    this.previewCanvas.height = height
    const context = contextOf(this.previewCanvas)
    context.putImageData(this.colorBand(frame, 0, height), 0, 0)
    this.context.drawImage(this.previewCanvas, 0, 0, width * step, height * step)
    this.painted = true
    const { view, size } = this.shown as Shown
    const from = this.finishedAs
    // the last finished image is sharper than the preview unless we zoomed in a long way
    if (from !== null && unitsPerPixel(from.view, from.size) < step * unitsPerPixel(view, size)) {
      this.drawMoved(this.finished, from)
    }
  }

  private colorBand (frame: Frame, top: number, rows: number): ImageData {
    const image = new ImageData(frame.size.width, rows)
    const { maxIterations } = (this.shown as Shown).computation.settings
    colorRows(frame, top, rows, this.display, maxIterations, image.data)
    return image
  }

  private drawRows (frame: Frame, top: number, rows: number): void {
    this.context.putImageData(this.colorBand(frame, top, rows), 0, top)
  }

  private finish (frame: Frame, stats: RenderStats): void {
    this.frame = frame
    // boundary pixels depend on neighbors that may have been in a later tile
    if (isBoundary(this.display)) this.drawRows(frame, 0, frame.size.height)
    this.keepFinished()
    this.drawMarkers()
    this.listener.onDone(stats)
  }

  private drawMarkers (): void {
    if (this.shown === null) return
    const { size } = this.shown
    this.markers.width = size.width
    this.markers.height = size.height
    if (this.display.markRoots) markRoots(contextOf(this.markers), this.shown, this.engine.roots)
  }

  private keepFinished (): void {
    copy(this.canvas, this.finished)
    this.finishedAs = this.shown
  }
}

export const isBoundary = ({ scheme }: Coloring): boolean => scheme === 'boundary' || scheme === 'pureBoundary'

/** Rings the roots in view. Quaternion planes and escape coloring don't have root positions to mark. */
export function markRoots (
  context: CanvasRenderingContext2D, { computation, view, size }: Shown, roots: readonly Complex[]
): void {
  const { settings } = computation
  if (settings.stopOn === 'escape' || settings.quaternion.c !== 0 || settings.quaternion.d !== 0) return
  const radius = Math.max(4, Math.min(size.width, size.height) / 120)
  for (const root of roots) {
    const { x, y } = planeToPixel(view, size, root)
    if (x < -radius || y < -radius || x > size.width + radius || y > size.height + radius) continue
    context.beginPath()
    context.arc(x, y, radius, 0, 2 * Math.PI)
    context.lineWidth = radius * 0.9
    context.strokeStyle = '#000'
    context.stroke()
    context.lineWidth = radius * 0.4
    context.strokeStyle = '#fff'
    context.stroke()
  }
}

export function contextOf (canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d')
  if (context === null) throw new Error('This browser could not create a canvas')
  return context
}

function copy (from: HTMLCanvasElement, to: HTMLCanvasElement): void {
  to.width = from.width
  to.height = from.height
  contextOf(to).drawImage(from, 0, 0)
}
