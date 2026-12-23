import type { Complex } from '../core/complex'
import type { Size } from '../core/view'
import { colorRows } from '../render/color'
import { Engine } from '../render/engine'
import type { Frame, WorkerLike } from '../render/engine'
import { contextOf, isBoundary, markRoots } from './canvas'
import type { Display, Shown } from './canvas'

/** Longest side of a large export. Browsers on phones refuse canvases much bigger than 4096 x 4096. */
export const EXPORT_SIDE = 4096
const BAND = 256

export function exportSize ({ width, height }: Size): Size {
  const scale = EXPORT_SIDE / Math.max(width, height)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

export interface Snapshot extends Shown {
  readonly display: Display
  readonly roots: readonly Complex[]
}

/** Renders an image again at a larger size, away from the screen. Rejects if stopped through `signal`. */
export async function renderLarge (
  snapshot: Snapshot, createWorker: () => WorkerLike, workers: number,
  onProgress: (fraction: number) => void, signal: AbortSignal
): Promise<HTMLCanvasElement> {
  const { computation, view, display, roots } = snapshot
  const size = exportSize(snapshot.size)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const context = contextOf(canvas)
  const paint = (frame: Frame, from: number, to: number): void => {
    for (let top = from; top < to; top += BAND) {
      const rows = Math.min(BAND, to - top)
      const image = new ImageData(size.width, rows)
      colorRows(frame, top, rows, display, computation.settings.maxIterations, image.data)
      context.putImageData(image, 0, top)
    }
  }
  let engine: Engine | null = null
  try {
    await new Promise<void>((resolve, reject) => {
      signal.throwIfAborted()
      signal.addEventListener('abort', () => { reject(signal.reason as Error) })
      engine = new Engine(createWorker, workers, {
        onPreview: () => {},
        onTile: (frame, top, rows, progress) => {
          if (!isBoundary(display)) paint(frame, top, top + rows)
          onProgress(progress)
        },
        onDone: (frame) => {
          // boundary pixels depend on their neighbors, so those wait until everything is there
          if (isBoundary(display)) paint(frame, 0, size.height)
          if (display.markRoots) markRoots(context, { computation, view, size }, (engine as Engine).roots)
          resolve()
        },
        onError: (message) => { reject(new Error(message)) }
      })
      // the same root numbers give the same colors as on screen
      engine.render(computation, view, size, roots)
    })
  } finally {
    (engine as Engine | null)?.destroy()
  }
  return canvas
}
