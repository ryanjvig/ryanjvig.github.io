import type { Complex } from '../core/complex'
import type { RootTable } from '../core/roots'
import type { Size, View } from '../core/view'
import { gridSize, PENDING, referenceRoots, rootTableFor, UNSETTLED } from './tile'
import type { Computation, TileFailure, TileReply, TileRequest } from './tile'

/** Results for a grid of points, kept so that colors can change without computing anything again. */
export interface Frame {
  readonly size: Size
  /** Which root each point reached, or UNSETTLED or PENDING. */
  readonly index: Uint16Array
  readonly iterations: Uint16Array
  /** Position within the last iteration, from 0 to 255. */
  readonly fraction: Uint8Array
}

export interface RenderStats {
  readonly milliseconds: number
  readonly pixels: number
  /** How many different roots points in this image reached. */
  readonly roots: number
}

export interface EngineListener {
  /** A coarse version of the whole image, sampled every `step` pixels. */
  onPreview: (frame: Frame, step: number) => void
  onTile: (frame: Frame, top: number, rows: number, progress: number) => void
  onDone: (frame: Frame, stats: RenderStats) => void
  onError: (message: string) => void
}

/** The parts of a Worker the engine uses. */
export interface WorkerLike {
  onmessage: ((event: MessageEvent<TileReply | TileFailure>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  postMessage: (message: TileRequest) => void
  terminate: () => void
}

interface Slot {
  worker: WorkerLike
  request: TileRequest | null
  generation: number
  /** This worker's root numbers, translated to ours. */
  roots: number[]
  /** Failed too often to restart right away. The next render tries again. */
  dead: boolean
}

const PREVIEW_STEP = 8
const TILE_MILLISECONDS = 20
const MAX_FAILURES = 3
/** How long a worker may keep going on an abandoned tile before it is replaced. */
const STALE_MILLISECONDS = 400

/** Splits each image into tiles for a pool of workers. Starting a new render abandons the current one. */
export class Engine {
  private readonly slots: Slot[]
  private readonly held: Array<{ slot: Slot, request: TileRequest, reply: TileReply }> = []
  private queue: TileRequest[] = []
  private job = 0
  private generation = 0
  private computation: Computation | null = null
  private table: RootTable | null = null
  private preview: Frame | null = null
  private frame: Frame | null = null
  private remaining = 0
  private failures = 0
  private startedAt = 0
  private readonly seen = new Set<number>()
  private completedRows = 0

  constructor (
    private readonly createWorker: () => WorkerLike,
    workers: number,
    private readonly listener: EngineListener
  ) {
    this.slots = Array.from({ length: workers }, () => this.connect(
      { worker: createWorker(), request: null, generation: -1, roots: [], dead: false }))
  }

  /** Every root found so far, in the order of the numbers used in frames. */
  get roots (): readonly Complex[] {
    return this.table?.roots ?? []
  }

  /** Stops all work for good. */
  destroy (): void {
    this.cancel()
    for (const slot of this.slots) {
      slot.worker.onmessage = null
      slot.worker.onerror = null
      slot.worker.terminate()
      slot.request = null
    }
  }

  /** `knownRoots` fixes the numbers of roots found by an earlier render of the same computation. */
  render (computation: Computation, view: View, size: Size, knownRoots?: readonly Complex[]): void {
    this.cancel()
    if (computation.key !== this.computation?.key) {
      this.generation++
      this.table = rootTableFor(computation)
      for (const root of knownRoots ?? referenceRoots(computation)) this.table.indexOf(root.re, root.im)
    }
    this.computation = computation
    this.failures = 0
    this.seen.clear()
    this.startedAt = performance.now()
    const grid = gridSize(size, PREVIEW_STEP)
    this.preview = createFrame(grid)
    this.addTiles(view, size, PREVIEW_STEP, Math.max(1, Math.ceil(grid.height / (this.slots.length * 3))))
    this.dispatch()
  }

  cancel (): void {
    this.queue = []
    this.remaining = 0
    this.job++
    // finish recording roots from replies that were waiting, since those workers won't report them again
    for (const { slot, reply } of this.held.splice(0)) this.recordRoots(slot, reply)
    for (const slot of this.slots) {
      const { request } = slot
      if (request === null) continue
      setTimeout(() => {
        if (slot.request === request) {
          this.replace(slot)
          this.dispatch()
        }
      }, STALE_MILLISECONDS)
    }
  }

  private addTiles (view: View, size: Size, step: number, rows: number): void {
    const { height } = gridSize(size, step)
    const { job, generation, computation } = this
    if (computation === null) return
    for (let top = 0; top < height; top += rows) {
      this.queue.push({
        job, generation, computation, view, size, step, top, rows: Math.min(rows, height - top)
      })
    }
    this.remaining = this.queue.length
  }

  private dispatch (): void {
    for (const slot of this.slots) {
      if (slot.request !== null) continue
      const request = this.queue.shift()
      if (request === undefined) return
      if (slot.dead) this.replace(slot)
      if (slot.generation !== request.generation) {
        slot.generation = request.generation
        slot.roots = []
      }
      slot.request = request
      slot.worker.postMessage(request)
    }
  }

  private connect (slot: Slot): Slot {
    slot.worker.onmessage = ({ data }) => {
      if ('error' in data) this.fail(slot, data.error)
      else this.receive(slot, data)
    }
    slot.worker.onerror = (event) => {
      this.fail(slot, event.message || 'The renderer could not start')
    }
    return slot
  }

  private replace (slot: Slot): void {
    slot.worker.onmessage = null
    slot.worker.onerror = null
    slot.worker.terminate()
    slot.worker = this.createWorker()
    slot.request = null
    slot.generation = -1
    slot.dead = false
    this.connect(slot)
  }

  private fail (slot: Slot, message: string): void {
    const { request } = slot
    // replies already waiting from this worker refer to its current numbering, so record them first
    for (const held of this.held) {
      if (held.slot === slot) this.recordRoots(slot, held.reply)
    }
    if (++this.failures > MAX_FAILURES) {
      slot.request = null
      slot.dead = true
      if (this.remaining > 0) {
        this.cancel()
        this.listener.onError(message)
      }
      return
    }
    const roots = slot.roots
    this.replace(slot)
    // keep the old numbering reachable for replies that are still held
    for (const held of this.held) {
      if (held.slot === slot) held.slot = { ...slot, roots }
    }
    if (request !== null && request.job === this.job) this.queue.unshift(request)
    this.dispatch()
  }

  private receive (slot: Slot, reply: TileReply): void {
    const { request } = slot
    slot.request = null
    if (request === null) return
    if (request.job !== this.job) {
      this.recordRoots(slot, reply)
    } else if (request.step === PREVIEW_STEP) {
      // roots get their colors in the order found, so wait and go top to bottom to make that repeatable
      this.held.push({ slot, request, reply })
      if (--this.remaining === 0) this.finishPreview()
    } else {
      this.recordRoots(slot, reply)
      this.finishTile(slot, request, reply)
    }
    this.dispatch()
  }

  private recordRoots (slot: Slot, reply: TileReply): void {
    if (slot.generation !== this.generation || this.table === null) return
    const found = reply.newRoots.splice(0)
    for (let i = 0; i < found.length; i += 2) {
      slot.roots.push(this.table.indexOf(found[i] as number, found[i + 1] as number))
    }
  }

  private store (frame: Frame, slot: Slot, request: TileRequest, reply: TileReply): void {
    const start = request.top * frame.size.width
    for (const local of new Set(reply.index)) {
      if (local !== UNSETTLED) this.seen.add(slot.roots[local] as number)
    }
    for (let i = 0; i < reply.index.length; i++) {
      const local = reply.index[i] as number
      frame.index[start + i] = local === UNSETTLED ? UNSETTLED : slot.roots[local] as number
    }
    frame.iterations.set(reply.iterations, start)
    frame.fraction.set(reply.fraction, start)
  }

  private finishPreview (): void {
    const preview = this.preview as Frame
    const held = this.held.splice(0).sort((a, b) => a.request.top - b.request.top)
    let milliseconds = 0
    for (const { slot, request, reply } of held) {
      this.recordRoots(slot, reply)
      this.store(preview, slot, request, reply)
      milliseconds += reply.milliseconds
    }
    this.listener.onPreview(preview, PREVIEW_STEP)

    const { view, size } = (held[0] as { request: TileRequest }).request
    if (this.frame?.size.width !== size.width || this.frame.size.height !== size.height) {
      this.frame = createFrame(size)
    } else {
      this.frame.index.fill(PENDING)
    }
    const pixelsPerMillisecond = preview.index.length / Math.max(milliseconds, 0.1)
    const rows = Math.round(TILE_MILLISECONDS * pixelsPerMillisecond / size.width)
    this.completedRows = 0
    this.addTiles(view, size, 1, Math.min(64, Math.max(1, rows)))
    // sharpen from the middle outwards
    const distance = (r: TileRequest): number => Math.abs(r.top + r.rows / 2 - size.height / 2)
    this.queue.sort((a, b) => distance(a) - distance(b))
  }

  private finishTile (slot: Slot, request: TileRequest, reply: TileReply): void {
    const frame = this.frame as Frame
    this.store(frame, slot, request, reply)
    const { size } = frame
    this.remaining--
    this.completedRows += request.rows
    this.listener.onTile(frame, request.top, request.rows, this.completedRows / size.height)
    if (this.remaining > 0) return
    this.listener.onDone(frame, {
      milliseconds: performance.now() - this.startedAt,
      pixels: size.width * size.height,
      roots: this.seen.size
    })
  }
}

function createFrame (size: Size): Frame {
  const length = size.width * size.height
  return { size, index: new Uint16Array(length).fill(PENDING), iterations: new Uint16Array(length), fraction: new Uint8Array(length) }
}
