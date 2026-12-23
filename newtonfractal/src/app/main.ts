/*
 * Newton fractal visualizer.
 * Based on Christian Stigen Larsen's Mandelbrot set visualizer: https://github.com/cslarsen/mandelbrot-js
 *
 * Copyright (C) 2023-2026 Ryan Vig
 * Copyright (C) 2012, 2018 Christian Stigen Larsen
 *
 * Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in
 * compliance with the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under the License is
 * distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and limitations under the License.
 */
import { zoomAt } from '../core/view'
import type { Size, View } from '../core/view'
import { Palette, parsePalette } from '../render/color'
import type { WorkerLike } from '../render/engine'
import { FractalCanvas } from './canvas'
import type { Display } from './canvas'
import { button, element, input, isTyping, select } from './dom'
import { renderLarge } from './export'
import { attachGestures } from './gestures'
import { startPanel } from './panel'
import { buildGallery } from './presets'
import {
  defaults, defaultView, formatView, limitView, parseColorScheme, precisionLimit, textFields, validate
} from './settings'
import type { FieldError, RawSettings, TextField, ValidSettings } from './settings'
import { decodeState, defaultState, encodeState, exactView, History } from './state'
import type { AppState } from './state'

const TYPING_DELAY = 300
/** Enough for sharp phone and laptop screens without making a 5K display compute every pixel. */
const MAX_PIXELS = 6e6
/** How long things must be still before they become an undo step and a link. */
const SETTLE_DELAY = 400

export function startApp (scriptUrl: string): void {
  const stage = element('stage', HTMLElement)
  const canvas = element('canvas', HTMLCanvasElement)
  const form = element('settings', HTMLFormElement)
  const status = element('status', HTMLElement)
  const announcement = element('announcement', HTMLElement)
  const scheme = select('colorScheme')
  const palette = select('palette')
  const novaColoring = select('novaColoring')
  const dimension = element('dimension', HTMLOutputElement)

  let view: View = defaultView
  /** What the center and width fields say for the current view. */
  let writtenView = formatView(view)
  /** The last valid settings, and the text they came from. */
  let current: ValidSettings | null = null
  let currentText: RawSettings = defaults
  let seed = defaultState.seed
  const history = new History()
  let settling = 0
  let exporting: AbortController | null = null
  let saveWhenDone = false
  let frameRequest = 0
  let typing = 0
  let announcing = 0

  // the same file runs as page script and as worker, so the two can never be different versions
  const createWorker = (): WorkerLike => new Worker(scriptUrl, { type: 'module' }) as WorkerLike
  const workers = Math.min(10, Math.max(2, (navigator.hardwareConcurrency || 4) - 1))

  const fractal = new FractalCanvas(
    canvas,
    element('markers', HTMLCanvasElement),
    createWorker,
    workers,
    {
      onProgress: (fraction) => {
        if (fraction < 1 && exporting === null) status.textContent = `Rendering… ${Math.floor(fraction * 100)}%`
      },
      onDone: ({ milliseconds, pixels, roots }) => {
        const speed = (pixels / milliseconds / 1000).toPrecision(2)
        const timing = `${(milliseconds / 1000).toFixed(2)} s · ${speed} M pixels/s`
        const escaping = current?.computation.settings.stopOn === 'escape'
        report(roots === 0
          ? `No point ${escaping ? 'escaped' : 'converged'}. Try more iterations or a different view.`
          : view.width < precisionLimit(view, pixelSize())
            ? 'This is past the limit of number precision, so the image will look blocky.'
            : escaping ? timing : `${roots} ${roots === 1 ? 'root' : 'roots'} · ${timing}`)
        button('calcDimension').disabled = false
        canvas.dataset.state = 'done'
        if (saveWhenDone) void saveScreen()
      },
      onError: (message) => {
        report(`Rendering failed: ${message}. Change a setting or reload the page to try again.`)
        canvas.dataset.state = 'error'
        saveWhenDone = false
      }
    })

  /** Shows a result, and reads it out once things have been still for a moment. */
  function report (text: string): void {
    status.textContent = text
    clearTimeout(announcing)
    announcing = window.setTimeout(() => { announcement.textContent = text }, 800)
  }

  function cssSize (): Size {
    const width = Math.max(1, stage.clientWidth)
    const height = Math.max(1, stage.clientHeight)
    if (!input('isSquare').checked) return { width, height }
    const side = Math.min(width, height)
    return { width: side, height: side }
  }

  function pixelSize (): Size {
    const { width, height } = cssSize()
    const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / (width * height)))
    return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) }
  }

  /** Draws on the next animation frame, so fast gestures don't queue up work. */
  function redraw (): void {
    if (current === null) return
    canvas.dataset.state = 'rendering'
    dimension.value = ''
    button('calcDimension').disabled = true
    if (frameRequest !== 0) return
    frameRequest = requestAnimationFrame(() => {
      frameRequest = 0
      if (current === null) return
      const { width, height } = cssSize()
      for (const layer of [canvas, element('markers', HTMLCanvasElement)]) {
        layer.style.width = `${width}px`
        layer.style.height = `${height}px`
      }
      status.textContent = 'Rendering…'
      fractal.show(current.computation, view, pixelSize())
    })
  }

  function writeView (): void {
    writtenView = formatView(view)
    input('center').value = writtenView.center
    input('width').value = writtenView.width
    showError('center', undefined)
    showError('width', undefined)
  }

  function setView (next: View): void {
    // a pending edit would otherwise overwrite this view when its delay runs out
    applyPendingEdit()
    view = limitView(next, view, pixelSize())
    writeView()
    changed()
    redraw()
  }

  function readFields (): RawSettings {
    const texts = Object.fromEntries(textFields.map((field) => [field, input(field).value]))
    return { ...texts as Record<TextField, string>, novaColoring: novaColoring.value }
  }

  function showError (field: TextField, error: FieldError | undefined): void {
    const control = input(field)
    const output = element(`${field}Error`, HTMLElement)
    control.setAttribute('aria-invalid', String(error !== undefined))
    output.replaceChildren()
    if (error === undefined) return
    output.append(error.message)
    const text = control.value
    // point at the problem when it is only part of what was typed
    if (error.end > error.start && error.end - error.start < text.trim().length) {
      const excerpt = document.createElement('code')
      const mark = document.createElement('mark')
      mark.textContent = text.slice(error.start, error.end)
      const before = text.slice(Math.max(0, error.start - 12), error.start)
      excerpt.append(before, mark, text.slice(error.end, error.end + 12))
      output.append(' ', excerpt)
    }
  }

  /** Reads the form. If anything is wrong, shows what and leaves the last good image alone. */
  function apply (): void {
    clearTimeout(typing)
    typing = 0
    const result = validate(readFields())
    for (const field of textFields) showError(field, result.ok ? undefined : result.errors[field])
    if (!result.ok) return
    const before = current
    current = result.value
    currentText = readFields()
    // the fields show rounded values, so only replace the exact ones if they were edited
    const centerEdited = input('center').value !== writtenView.center
    const widthEdited = input('width').value !== writtenView.width
    if (centerEdited || widthEdited) {
      view = {
        center: centerEdited ? current.center : view.center,
        width: widthEdited ? current.width : view.width
      }
      writtenView = { center: input('center').value, width: input('width').value }
    } else if (before?.computation.key === current.computation.key) {
      return
    }
    changed()
    redraw()
  }

  function applyPendingEdit (): void {
    if (typing !== 0) apply()
  }

  /** What is being shown, which leaves out any fields that currently have mistakes in them. */
  function readState (): AppState {
    return {
      ...currentText,
      ...exactView(view),
      scheme: parseColorScheme(scheme.value),
      palette: parsePalette(palette.value),
      seed,
      smooth: input('smooth').checked,
      markRoots: input('markRoots').checked,
      square: input('isSquare').checked
    }
  }

  function load (state: AppState): void {
    clearTimeout(typing)
    typing = 0
    for (const field of textFields) input(field).value = state[field]
    const result = validate(state)
    for (const field of textFields) showError(field, result.ok ? undefined : result.errors[field])
    if (result.ok) {
      current = result.value
      currentText = state
      view = { center: current.center, width: current.width }
      writeView()
      // recording is left out for a broken link, which would otherwise vanish from the address bar
      changed()
    } else if (current === null) {
      // it still gets a picture behind its error messages
      const fallback = validate(defaults)
      if (fallback.ok) current = fallback.value
    } else {
      return
    }
    novaColoring.value = state.novaColoring
    scheme.value = state.scheme
    palette.value = state.palette
    seed = state.seed
    input('smooth').checked = state.smooth
    input('markRoots').checked = state.markRoots
    input('isSquare').checked = state.square
    fractal.setDisplay(readDisplay())
    redraw()
  }

  function readDisplay (): Display {
    const state = readState()
    return {
      scheme: state.scheme,
      palette: new Palette(state.palette, state.seed),
      smooth: state.smooth,
      markRoots: state.markRoots
    }
  }

  function showDisplay (): void {
    fractal.setDisplay(readDisplay())
    changed()
  }

  /** Records the state as an undo step and in the address bar, once things have settled. */
  function changed (): void {
    clearTimeout(settling)
    settling = window.setTimeout(record, SETTLE_DELAY)
  }

  /** Makes sure recent changes can be undone, before something else replaces them. */
  function flush (writeLink = true): void {
    applyPendingEdit()
    if (settling !== 0) record(writeLink)
  }

  function record (writeLink = true): void {
    clearTimeout(settling)
    settling = 0
    const link = encodeState(readState())
    history.push(link)
    showHistory()
    if (!writeLink) return
    window.history.replaceState(null, '', link === '' ? location.pathname + location.search : `#${link}`)
  }

  function showHistory (): void {
    // not the disabled attribute, which would drop keyboard focus when the last step is used up
    button('undo').setAttribute('aria-disabled', String(!history.canUndo))
    button('redo').setAttribute('aria-disabled', String(!history.canRedo))
  }

  function travel (direction: 'undo' | 'redo'): void {
    flush()
    const link = history[direction]()
    if (link !== undefined) load(decodeState(link))
    showHistory()
  }

  /** Offers a canvas as a download, then releases its memory, which phones are short of. */
  async function save (source: HTMLCanvasElement): Promise<void> {
    const blob = await new Promise<Blob | null>((resolve) => { source.toBlob(resolve) })
    source.width = source.height = 0
    if (blob === null) throw new Error('the browser could not write the file')
    const link = document.createElement('a')
    link.download = 'fractal.png'
    link.href = URL.createObjectURL(blob)
    link.click()
    setTimeout(() => { URL.revokeObjectURL(link.href) }, 60000)
  }

  async function saveScreen (): Promise<void> {
    saveWhenDone = false
    try {
      await save(fractal.compose())
    } catch (error) {
      report(`The image could not be saved: ${(error as Error).message}.`)
    }
  }

  async function saveLarge (): Promise<void> {
    applyPendingEdit()
    if (current === null) return
    const snapshot = { computation: current.computation, view, size: pixelSize(), display: readDisplay() }
    exporting = new AbortController()
    button('saveLarge').textContent = 'Cancel'
    try {
      const image = await renderLarge(snapshot, createWorker, workers, (fraction) => {
        status.textContent = `Drawing the large image… ${Math.floor(fraction * 100)}%`
      }, exporting.signal)
      await save(image)
      report('Large image saved.')
    } catch (error) {
      report(exporting.signal.aborted ? 'Large image cancelled.' : `The large image failed: ${(error as Error).message}`)
    } finally {
      exporting = null
      button('saveLarge').textContent = 'Save large PNG'
    }
  }

  form.addEventListener('input', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'text') {
      clearTimeout(typing)
      typing = window.setTimeout(apply, TYPING_DELAY)
    }
  })
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    apply()
    // put away the on-screen keyboard
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
  })

  for (const control of [scheme, palette, input('smooth'), input('markRoots')]) {
    control.addEventListener('change', showDisplay)
  }
  novaColoring.addEventListener('change', apply)
  input('isSquare').addEventListener('change', () => {
    changed()
    redraw()
  })
  button('newColors').addEventListener('click', () => {
    palette.value = 'random'
    seed = Math.floor(Math.random() * 1e6)
    showDisplay()
  })
  buildGallery(element('gallery', HTMLElement), (preset) => {
    flush()
    // keep the appearance someone has chosen, which they may need to tell regions apart
    const { scheme, palette, seed, markRoots, square, smooth } = readState()
    load({ ...decodeState(preset.link), scheme, palette, seed, markRoots, square, smooth })
  })

  button('calcDimension').addEventListener('click', () => {
    const estimate = fractal.dimension()
    dimension.value = estimate === null
      ? 'There is no boundary in this view to measure'
      : `About ${estimate.dimension.toFixed(3)}, from ${estimate.scales} box sizes`
  })

  button('resetButton').addEventListener('click', () => {
    flush()
    load(defaultState)
  })
  button('undo').addEventListener('click', () => { travel('undo') })
  button('redo').addEventListener('click', () => { travel('redo') })
  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || isTyping(event)) return
    const key = event.key.toLowerCase()
    if (key !== 'z' && key !== 'y') return
    event.preventDefault()
    travel(key === 'y' || event.shiftKey ? 'redo' : 'undo')
  })

  button('copyLink').addEventListener('click', () => {
    applyPendingEdit()
    record()
    navigator.clipboard.writeText(location.href).then(
      () => { report('Link copied.') },
      () => { report('Copying was blocked. The address bar has the same link.') })
  })
  button('savePNG').addEventListener('click', () => {
    applyPendingEdit()
    if (canvas.dataset.state === 'rendering') saveWhenDone = true
    else void saveScreen()
  })
  button('saveLarge').addEventListener('click', () => {
    if (exporting === null) void saveLarge()
    else exporting.abort()
  })

  const zoomCenter = (factor: number): void => {
    const size = cssSize()
    setView(zoomAt(view, size, size.width / 2, size.height / 2, factor))
  }
  button('zoomIn').addEventListener('click', () => { zoomCenter(0.5) })
  button('zoomOut').addEventListener('click', () => { zoomCenter(2) })
  button('zoomReset').addEventListener('click', () => { setView(defaultView) })
  attachGestures(canvas, element('selection', HTMLElement), {
    getView: () => view, getSize: cssSize, setView
  })

  startPanel()
  new ResizeObserver(redraw).observe(stage)
  window.addEventListener('hashchange', () => {
    // the address bar already holds the new link
    flush(false)
    load(decodeState(location.hash.slice(1)))
  })
  load(decodeState(location.hash.slice(1)))
}
