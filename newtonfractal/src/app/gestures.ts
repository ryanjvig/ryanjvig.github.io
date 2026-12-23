import { pixelToPlane, zoomAt } from '../core/view'
import type { Size, View } from '../core/view'

export interface GestureTarget {
  getView: () => View
  /** Size in CSS pixels. */
  getSize: () => Size
  setView: (view: View) => void
}

interface Point { readonly x: number, readonly y: number }

const TAP_DISTANCE = 10
const DOUBLE_TAP_MILLISECONDS = 350
const DOUBLE_TAP_DISTANCE = 30
const PAN_FRACTION = 0.1

export const fitBox = (view: View, size: Size, a: Point, b: Point): View => {
  const center = pixelToPlane(view, size, (a.x + b.x) / 2, (a.y + b.y) / 2)
  const share = Math.max(Math.abs(a.x - b.x) / size.width, Math.abs(a.y - b.y) / size.height)
  return { center, width: view.width * share }
}

/** Moves and scales a view so that the plane point that was under `from` is now under `to`. */
export function follow (view: View, size: Size, from: Point, to: Point, factor: number): View {
  const zoomed = zoomAt(view, size, from.x, from.y, factor)
  const scale = zoomed.width / size.width
  return {
    center: {
      re: zoomed.center.re - (to.x - from.x) * scale,
      im: zoomed.center.im + (to.y - from.y) * scale
    },
    width: zoomed.width
  }
}

/** Drag, pinch, wheel, double-tap, Shift+drag and keyboard control of the view. */
export function attachGestures (canvas: HTMLElement, box: HTMLElement, target: GestureTarget): void {
  const pointers = new Map<number, Point>()
  let startView = target.getView()
  let startMiddle: Point = { x: 0, y: 0 }
  let startSpread = 0
  let boxStart: Point | null = null
  let downAt: Point = { x: 0, y: 0 }
  let moved = false
  let lastTap = { time: -Infinity, x: 0, y: 0 }

  const locate = (event: MouseEvent): Point => {
    const rect = canvas.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }
  const measure = (): { middle: Point, spread: number } => {
    const [a, b] = [...pointers.values()] as [Point, Point?]
    return b === undefined
      ? { middle: a, spread: 0 }
      : { middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, spread: Math.hypot(a.x - b.x, a.y - b.y) }
  }
  // each time a finger is added or lifted, continue from the current view
  const restart = (): void => {
    if (pointers.size === 0) return
    startView = target.getView()
    const { middle, spread } = measure()
    startMiddle = middle
    startSpread = spread
  }
  const closeBox = (): void => {
    boxStart = null
    box.hidden = true
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || pointers.size >= 2) return
    if (event.isTrusted) canvas.setPointerCapture(event.pointerId)
    const point = locate(event)
    pointers.set(event.pointerId, point)
    if (pointers.size === 1) {
      downAt = point
      moved = false
      if (event.shiftKey) boxStart = point
    } else {
      moved = true
      closeBox()
    }
    restart()
  })

  canvas.addEventListener('pointermove', (event) => {
    if (!pointers.has(event.pointerId)) return
    const point = locate(event)
    pointers.set(event.pointerId, point)
    if (!moved && Math.hypot(point.x - downAt.x, point.y - downAt.y) < TAP_DISTANCE) return
    moved = true
    if (boxStart !== null) {
      box.hidden = false
      box.style.left = `${Math.min(boxStart.x, point.x)}px`
      box.style.top = `${Math.min(boxStart.y, point.y)}px`
      box.style.width = `${Math.abs(boxStart.x - point.x)}px`
      box.style.height = `${Math.abs(boxStart.y - point.y)}px`
      return
    }
    const { middle, spread } = measure()
    const factor = startSpread > 0 && spread > 0 ? startSpread / spread : 1
    target.setView(follow(startView, target.getSize(), startMiddle, middle, factor))
  })

  const release = (event: PointerEvent): void => {
    if (!pointers.delete(event.pointerId)) return
    restart()
    const point = locate(event)
    const cancelled = event.type === 'pointercancel'
    if (boxStart !== null && moved && !cancelled) {
      target.setView(fitBox(target.getView(), target.getSize(), boxStart, point))
    } else if (!moved && !cancelled) {
      const isDouble = event.timeStamp - lastTap.time < DOUBLE_TAP_MILLISECONDS &&
        Math.hypot(point.x - lastTap.x, point.y - lastTap.y) < DOUBLE_TAP_DISTANCE
      if (isDouble) {
        target.setView(zoomAt(target.getView(), target.getSize(), point.x, point.y, event.shiftKey ? 2 : 0.5))
      }
      lastTap = { time: isDouble ? -Infinity : event.timeStamp, ...point }
    }
    closeBox()
  }
  canvas.addEventListener('pointerup', release)
  canvas.addEventListener('pointercancel', release)

  canvas.addEventListener('wheel', (event) => {
    event.preventDefault()
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1)
    // browsers report a trackpad pinch as a wheel event with Ctrl held, using much smaller steps
    const amount = Math.max(-200, Math.min(200, pixels)) * (event.ctrlKey ? 0.01 : 0.002)
    const point = locate(event)
    target.setView(zoomAt(target.getView(), target.getSize(), point.x, point.y, Math.exp(amount)))
  }, { passive: false })

  canvas.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const size = target.getSize()
    const view = target.getView()
    const from = { x: size.width / 2, y: size.height / 2 }
    const step = PAN_FRACTION * Math.min(size.width, size.height)
    const pan = (dx: number, dy: number): View =>
      follow(view, size, from, { x: from.x - dx * step, y: from.y - dy * step }, 1)
    const actions: Record<string, () => View> = {
      ArrowLeft: () => pan(-1, 0),
      ArrowRight: () => pan(1, 0),
      ArrowUp: () => pan(0, -1),
      ArrowDown: () => pan(0, 1),
      '+': () => zoomAt(view, size, from.x, from.y, 0.5),
      '=': () => zoomAt(view, size, from.x, from.y, 0.5),
      '-': () => zoomAt(view, size, from.x, from.y, 2)
    }
    const action = actions[event.key]
    if (action === undefined) return
    event.preventDefault()
    target.setView(action())
  })
}
