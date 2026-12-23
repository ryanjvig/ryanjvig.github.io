import { expect, test, vi } from 'vitest'
import { parseFunction } from '../src/core/parser'
import { defaultIteration } from '../src/core/kernel'
import type { IterationSettings } from '../src/core/kernel'
import { colorRows, Palette } from '../src/render/color'
import type { ColorScheme, PaletteName } from '../src/render/color'
import { boxCountingDimension, fractalDimension } from '../src/render/dimension'
import { Engine } from '../src/render/engine'
import type { Frame, RenderStats, WorkerLike } from '../src/render/engine'
import type { View } from '../src/core/view'
import { createTileHandler, PENDING, UNSETTLED } from '../src/render/tile'
import type { Computation, TileRequest } from '../src/render/tile'

function computation (source: string, options: Partial<IterationSettings> = {}): Computation {
  return { key: source + JSON.stringify(options), fn: parseFunction(source), settings: { ...defaultIteration, ...options } }
}
const view = { center: { re: 0, im: 0 }, width: 4 }
const size = { width: 101, height: 67 }

/** Behaves like a Worker, replying after a varying delay so that tiles arrive out of order. */
class FakeWorker implements WorkerLike {
  onmessage: WorkerLike['onmessage'] = null
  onerror: WorkerLike['onerror'] = null
  terminated = false
  private readonly compute = createTileHandler()
  constructor (private readonly fault: () => 'none' | 'crash' | 'hang' = () => 'none') {}
  postMessage (request: TileRequest): void {
    setTimeout(() => {
      if (this.terminated) return
      const fault = this.fault()
      if (fault === 'crash') this.onerror?.({ message: 'crashed' } as ErrorEvent)
      else if (fault === 'none') this.onmessage?.({ data: this.compute(request) } as MessageEvent)
    }, (request.top * 7) % 5)
  }
  terminate (): void { this.terminated = true }
}

function setup (fault?: () => 'none' | 'crash' | 'hang', workers = 3) {
  const calls = { previews: 0, tiles: 0, errors: [] as string[] }
  let finish: (result: { frame: Frame, stats: RenderStats }) => void
  const create = vi.fn(() => new FakeWorker(fault))
  const engine = new Engine(create, workers, {
    onPreview: () => { calls.previews++ },
    onTile: () => { calls.tiles++ },
    onDone: (frame, stats) => { finish({ frame, stats }) },
    onError: (message) => { calls.errors.push(message) }
  })
  const done = async (): Promise<{ frame: Frame, stats: RenderStats }> =>
    await new Promise((resolve) => { finish = resolve })
  return { engine, calls, create, done }
}

test('a render covers every pixel, whatever order the tiles arrive in', async () => {
  const { engine, calls, done } = setup()
  engine.render(computation('z^3-1'), view, size)
  const { frame, stats } = await done()
  expect(calls.previews).toBe(1)
  expect(frame.index.includes(PENDING)).toBe(false)
  expect(stats).toMatchObject({ roots: 3, pixels: 101 * 67 })

  // the same image from one worker in one piece
  const whole = createTileHandler()({
    job: 0, generation: 0, computation: computation('z^3-1'), view, size, step: 1, top: 0, rows: size.height
  })
  const pairs = new Set([...frame.index].map((root, i) => `${root}:${whole.index[i]}`))
  expect(pairs.size).toBe(new Set(whole.index).size)
  expect([...frame.iterations]).toEqual([...whole.iterations])
})

test('root numbering is repeatable, and is kept when only the view changes', async () => {
  const runs = await Promise.all([1, 2].map(async () => {
    const { engine, done } = setup()
    engine.render(computation('z^5-1'), view, size)
    const first = Uint16Array.from((await done()).frame.index)
    engine.render(computation('z^5-1'), { ...view, width: 2 }, size)
    // abandoned straight away, and back to the start
    engine.render(computation('z^5-1'), view, size)
    const again = Uint16Array.from((await done()).frame.index)
    return [first, again] as const
  }))
  for (const [first, again] of runs) {
    expect(first).toEqual(runs[0]?.[0])
    expect(again).toEqual(first)
  }
})

test('switching functions back and forth never mixes up roots', async () => {
  const { engine, done } = setup()
  engine.render(computation('z^3-1'), view, size)
  const expected = Uint16Array.from((await done()).frame.index)
  for (const source of ['z^4-1', 'z^3-1', 'z^7-1', 'z^3-1']) {
    engine.render(computation(source), view, size)
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
  const { frame, stats } = await done()
  expect(stats.roots).toBe(3)
  expect(frame.index).toEqual(expected)
})

test('a crashed worker is replaced and its tile computed again', async () => {
  let crashes = 0
  const { engine, calls, create, done } = setup(() => Math.random() < 0.5 && crashes < 3 ? (crashes++, 'crash') : 'none')
  engine.render(computation('z^3-1'), view, size)
  const { frame, stats } = await done()
  expect(frame.index.includes(PENDING)).toBe(false)
  expect(stats.roots).toBe(3)
  expect(calls.errors).toEqual([])
  expect(create).toHaveBeenCalledTimes(3 + crashes)
})

test('repeated crashes are reported once, and the next render tries again', async () => {
  let broken = true
  const { engine, calls, done } = setup(() => broken ? 'crash' : 'none')
  engine.render(computation('z^3-1'), view, size)
  await vi.waitFor(() => { expect(calls.errors).toEqual(['crashed']) })
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(calls.errors).toHaveLength(1)
  broken = false
  engine.render(computation('z^3-1'), view, size)
  expect((await done()).stats.roots).toBe(3)
})

test('a worker stuck on an abandoned tile is replaced', async () => {
  let stuck = true
  const { engine, done } = setup(() => stuck ? 'hang' : 'none')
  engine.render(computation('z^3-1'), view, size)
  await new Promise((resolve) => setTimeout(resolve, 10))
  stuck = false
  engine.render(computation('z^4-1'), view, size)
  expect((await done()).stats.roots).toBe(4)
})

test('escaping points share one region, and a function without roots settles nowhere', async () => {
  const { engine, done } = setup()
  engine.render(computation('z^3-1', { stopOn: 'escape', offset: { re: 0.1, im: 0 } }), view, size)
  expect((await done()).stats.roots).toBeLessThanOrEqual(1)
  engine.render(computation('e^z'), view, size)
  expect((await done()).stats.roots).toBe(0)
})

test.each([['z^7-1', 0], ['sin(z)', 40], ['sin(z^2)-1', 6]])(
  'colors of %s around %f do not depend on where someone looked first', async (source, re) => {
    const target = { center: { re, im: 0 }, width: 12 }
    const keysAfter = async (...views: View[]): Promise<number[]> => {
      const { engine, done } = setup()
      for (const step of views) {
        engine.render(computation(source), step, size)
        await done()
      }
      engine.render(computation(source), target, size)
      const { frame } = await done()
      return [...frame.index].map((root) => frame.colorKeys[root] ?? -1)
    }
    const direct = await keysAfter()
    expect(new Set(direct).size).toBeGreaterThan(3)
    expect(await keysAfter({ center: { re: re - 8, im: 2 }, width: 6 }, { center: { re: 90, im: 0 }, width: 9 }))
      .toEqual(direct)
  })

test.each<[string, Partial<IterationSettings>]>([
  ['z^3-1', {}],
  ['z^3-1', { tolerance: 1e-12 }],
  ['z^3-1', { stopOn: 'escape', escapeRadius: 10, scalar: { re: -1, im: 0 }, offset: { re: 0.1, im: 0 } }]
])('smooth values of %s with %o are continuous where the iteration count jumps', (source, options) => {
  const width = 4000
  const reply = createTileHandler()({
    job: 0, generation: 0, computation: computation(source, options), size: { width, height: 1 }, step: 1, top: 0, rows: 1,
    view: { center: { re: 3, im: 0.5 }, width: 3 }
  })
  let steps = 0
  for (let i = 1; i < width; i++) {
    const value = (at: number): number =>
      (reply.iterations[at] as number) - 1 + (reply.fraction[at] as number) / 255
    if (reply.iterations[i] !== reply.iterations[i - 1]) steps++
    expect(Math.abs(value(i) - value(i - 1))).toBeLessThan(0.1)
  }
  expect(steps).toBeGreaterThan(0)
})

const frame: Frame = {
  size: { width: 3, height: 2 },
  colorKeys: [0, 1],
  index: Uint16Array.from([0, 0, 1, 0, UNSETTLED, UNSETTLED]),
  iterations: Uint16Array.from([1, 5, 5, 10, 0, 0]),
  fraction: Uint8Array.from([255, 0, 0, 0, 0, 0])
}
const paint = (scheme: ColorScheme, smooth = false): number[][] => {
  const out = new Uint8ClampedArray(24)
  colorRows(frame, 0, 2, { scheme, palette: new Palette('contrast', 0), smooth }, 10, out)
  return Array.from({ length: 6 }, (_, i) => [...out.slice(i * 4, i * 4 + 4)])
}

test('color schemes', () => {
  const color = paint('color')
  expect(color[0]).toEqual([174, 0, 29, 255])
  expect(color[4]).toEqual([0, 0, 0, 255])
  expect(paint('grayscale')[1]).toEqual([128, 128, 128, 255])
  expect(paint('grayscale', true)[0]).toEqual(paint('grayscale')[0])
  expect(paint('grayscale', true)[1]).toEqual([153, 153, 153, 255])
  const shades = (scheme: ColorScheme): number[] => paint(scheme).map((c) => c[0] as number)
  expect(shades('pureBoundary')).toEqual([255, 0, 0, 0, 0, 0])
  expect(shades('boundary')).toEqual([255, 0, 0, 0, 0, 0])
})

test('palettes depend only on name, seed and key', () => {
  const colors = (name: PaletteName, seed: number): string[] => {
    const palette = new Palette(name, seed)
    return Array.from({ length: 40 }, (_, i) => palette.colorOf(i).join())
  }
  for (const name of ['contrast', 'safe', 'pastel', 'spectrum', 'random'] as const) {
    expect(colors(name, 7)).toEqual(colors(name, 7))
    expect(new Set(colors(name, 7)).size).toBe(40)
  }
  expect(new Palette('contrast', 0).colorOf(1)).toEqual([166, 189, 215])
  expect(colors('random', 7)).not.toEqual(colors('random', 8))
})

test('box counting recovers known dimensions', () => {
  const side = 512
  const shape = (inside: (x: number, y: number) => boolean): Uint8Array =>
    Uint8Array.from({ length: side * side }, (_, i) => Number(inside(i % side, Math.floor(i / side))))
  const measure = (mask: Uint8Array): number =>
    boxCountingDimension(mask, { width: side, height: side })?.dimension ?? NaN
  expect(measure(shape(() => true))).toBeCloseTo(2, 5)
  expect(measure(shape((x, y) => x === y))).toBeCloseTo(1, 5)
  // Sierpinski triangle
  expect(measure(shape((x, y) => (x & y) === 0))).toBeCloseTo(Math.log2(3), 5)
  expect(measure(shape(() => false))).toBeNaN()
})

test.each([1000, 1280, 1366, 1920])('a straight boundary measures about 1 at width %i', async (width) => {
  const { engine, done } = setup()
  engine.render(computation('z^2-1'), { center: { re: 0, im: 0 }, width: 15 }, { width, height: 700 })
  const estimate = fractalDimension((await done()).frame)
  expect(Math.abs((estimate?.dimension ?? 0) - 1)).toBeLessThan(0.03)
})
