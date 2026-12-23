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
import type { WorkerLike } from '../render/engine'
import { FractalCanvas } from './canvas'
import { attachGestures } from './gestures'
import {
  defaults, defaultView, formatView, limitView, parseColorScheme, precisionLimit, textFields, validate
} from './settings'
import type { FieldError, RawSettings, TextField, ValidSettings } from './settings'

const TYPING_DELAY = 300
/** Enough for sharp phone and laptop screens without making a 5K display compute every pixel. */
const MAX_PIXELS = 6e6
const PHONE = '(max-width: 700px)'

function element <T extends HTMLElement> (id: string, type: new () => T): T {
  const found = document.getElementById(id)
  if (!(found instanceof type)) throw new Error(`Missing #${id}`)
  return found
}

const input = (id: string): HTMLInputElement => element(id, HTMLInputElement)
const button = (id: string): HTMLButtonElement => element(id, HTMLButtonElement)

export function startApp (scriptUrl: string): void {
  const stage = element('stage', HTMLElement)
  const canvas = element('canvas', HTMLCanvasElement)
  const form = element('settings', HTMLFormElement)
  const status = element('status', HTMLElement)
  const announcement = element('announcement', HTMLElement)
  const scheme = element('colorScheme', HTMLSelectElement)
  const novaColoring = element('novaColoring', HTMLSelectElement)
  const dimension = element('dimension', HTMLOutputElement)

  let view: View = defaultView
  /** What the center and width fields say for the current view. */
  let writtenView = formatView(view)
  let current: ValidSettings | null = null
  let frameRequest = 0
  let typing = 0
  let announcing = 0

  const fractal = new FractalCanvas(
    canvas,
    // the same file runs as page script and as worker, so the two can never be different versions
    () => new Worker(scriptUrl, { type: 'module' }) as WorkerLike,
    Math.min(10, Math.max(2, (navigator.hardwareConcurrency || 4) - 1)),
    {
      onProgress: (fraction) => {
        if (fraction < 1) status.textContent = `Rendering… ${Math.floor(fraction * 100)}%`
      },
      onDone: ({ milliseconds, pixels, roots, settled }) => {
        const speed = (pixels / milliseconds / 1000).toPrecision(2)
        const timing = `${(milliseconds / 1000).toFixed(2)} s · ${speed} M pixels/s`
        const escaping = current?.computation.settings.stopOn === 'escape'
        report(!settled
          ? `No point ${escaping ? 'escaped' : 'converged'}. Try more iterations or a different view.`
          : view.width < precisionLimit(view, pixelSize())
            ? 'This is past the limit of number precision, so the image will look blocky.'
            : escaping ? timing : `${roots} ${roots === 1 ? 'root' : 'roots'} · ${timing}`)
        button('calcDimension').disabled = false
        canvas.dataset.state = 'done'
      },
      onError: (message) => {
        report(`Rendering failed: ${message}. Change a setting or reload the page to try again.`)
        canvas.dataset.state = 'error'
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
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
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
    redraw()
  }

  function applyPendingEdit (): void {
    if (typing !== 0) apply()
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

  scheme.addEventListener('change', () => { fractal.setScheme(parseColorScheme(scheme.value)) })
  novaColoring.addEventListener('change', apply)
  input('fixedColors').addEventListener('change', () => { fractal.setFixedColors(input('fixedColors').checked) })
  input('isSquare').addEventListener('change', redraw)
  button('rerollColors').addEventListener('click', () => {
    input('fixedColors').checked = false
    fractal.setFixedColors(false)
  })

  button('calcDimension').addEventListener('click', () => {
    const estimate = fractal.dimension()
    dimension.value = estimate === null
      ? 'There is no boundary in this view to measure'
      : `About ${estimate.dimension.toFixed(3)}, from ${estimate.scales} box sizes`
  })

  button('resetButton').addEventListener('click', () => {
    for (const field of textFields) input(field).value = defaults[field]
    writtenView = formatView(defaultView)
    novaColoring.value = defaults.novaColoring
    scheme.value = 'color'
    input('fixedColors').checked = true
    input('isSquare').checked = false
    view = defaultView
    apply()
    fractal.setScheme('color')
    fractal.setFixedColors(true)
    redraw()
  })

  button('savePNG').addEventListener('click', () => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        report('The image could not be saved.')
        return
      }
      const link = document.createElement('a')
      link.download = 'fractal.png'
      link.href = URL.createObjectURL(blob)
      link.click()
      setTimeout(() => { URL.revokeObjectURL(link.href) }, 60000)
    })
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
  // browsers may restore edited fields on reload; start from what is actually shown
  fractal.setScheme(parseColorScheme(scheme.value))
  fractal.setFixedColors(input('fixedColors').checked)
  apply()
  if (current === null) {
    const fallback = validate(defaults)
    if (fallback.ok) current = fallback.value
    redraw()
  }
}

/** The settings are a side panel on wide screens and a bottom sheet on phones. */
function startPanel (): void {
  const toggle = button('panelToggle')
  const phone = window.matchMedia(PHONE)
  let open = true
  const setOpen = (next: boolean): void => {
    open = next
    document.body.classList.toggle('panel-open', open)
    toggle.setAttribute('aria-expanded', String(open))
    toggle.textContent = open ? 'Hide settings' : 'Settings'
  }
  const setDefault = (): void => { setOpen(!phone.matches && window.innerHeight > 500) }
  setDefault()
  phone.addEventListener('change', setDefault)

  let swipeStart: number | null = null
  let swiped = false
  const header = element('panelHeader', HTMLElement)
  header.addEventListener('pointerdown', (event) => {
    swiped = false
    swipeStart = phone.matches ? event.clientY : null
  })
  window.addEventListener('pointerup', (event) => {
    if (swipeStart !== null && Math.abs(event.clientY - swipeStart) > 24) {
      swiped = true
      setOpen(event.clientY < swipeStart)
    }
    swipeStart = null
  })
  toggle.addEventListener('click', () => {
    if (!swiped) setOpen(!open)
    swiped = false
  })
  document.addEventListener('keydown', (event) => {
    const isTyping = event.target instanceof HTMLInputElement && event.target.type === 'text'
    if (event.shiftKey && event.code === 'Space' && !isTyping) {
      event.preventDefault()
      setOpen(!open)
    }
  })
}
