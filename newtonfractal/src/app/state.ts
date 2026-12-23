import type { View } from '../core/view'
import { parsePalette } from '../render/color'
import type { ColorScheme, PaletteName } from '../render/color'
import { defaults, parseColorScheme } from './settings'
import type { RawSettings } from './settings'

/** Everything a link, a preset or an undo step restores. */
export interface AppState extends RawSettings {
  readonly scheme: ColorScheme
  readonly palette: PaletteName
  /** Picks the colors of the random palette. */
  readonly seed: number
  readonly smooth: boolean
  readonly markRoots: boolean
  readonly square: boolean
}

export const defaultState: AppState = {
  ...defaults, scheme: 'color', palette: 'contrast', seed: 1, smooth: false, markRoots: false, square: false
}

/** Names used in links. Changing one breaks links people have already shared. */
const linkNames: Readonly<Record<keyof AppState, string>> = {
  function: 'f',
  center: 'c',
  width: 'w',
  iterations: 'n',
  tolerance: 'tol',
  scalar: 'a',
  offset: 'nova',
  novaColoring: 'novacolor',
  quaternionC: 'qc',
  quaternionD: 'qd',
  scheme: 'scheme',
  palette: 'palette',
  seed: 'seed',
  smooth: 'smooth',
  markRoots: 'roots',
  square: 'square'
}

/** Writes a state as URL parameters, leaving out everything at its default. */
export function encodeState (state: AppState): string {
  const parameters = new URLSearchParams()
  for (const key of Object.keys(linkNames) as Array<keyof AppState>) {
    if (state[key] === defaultState[key] || (key === 'seed' && state.palette !== 'random')) continue
    const value = state[key]
    parameters.set(linkNames[key], typeof value === 'boolean' ? '1' : String(value))
  }
  return parameters.toString()
}

/** Reads URL parameters. Text fields are kept as they are, to be checked like anything typed in. */
export function decodeState (text: string): AppState {
  const parameters = new URLSearchParams(text)
  const read = (key: keyof AppState): string => parameters.get(linkNames[key]) ?? String(defaultState[key])
  const flag = (key: keyof AppState): boolean => parameters.get(linkNames[key]) === '1'
  const seed = Number(read('seed'))
  return {
    function: read('function'),
    center: read('center'),
    width: read('width'),
    iterations: read('iterations'),
    tolerance: read('tolerance'),
    scalar: read('scalar'),
    offset: read('offset'),
    novaColoring: read('novaColoring') === 'escape' ? 'escape' : 'convergence',
    quaternionC: read('quaternionC'),
    quaternionD: read('quaternionD'),
    scheme: parseColorScheme(read('scheme')),
    palette: parsePalette(read('palette')),
    seed: Number.isSafeInteger(seed) && seed >= 0 ? seed : defaultState.seed,
    smooth: flag('smooth'),
    markRoots: flag('markRoots'),
    square: flag('square')
  }
}

/** Writes a view without any rounding. */
export function exactView ({ center: { re, im }, width }: View): { center: string, width: string } {
  const imaginary = im === 0 ? '' : `${im}i`
  const real = re === 0 && im !== 0 ? '' : String(re)
  return { center: real + (real !== '' && im > 0 ? '+' : '') + imaginary, width: String(width) }
}

/** Undo and redo over encoded states. */
export class History {
  private readonly entries: string[] = []
  private at = -1

  get canUndo (): boolean { return this.at > 0 }
  get canRedo (): boolean { return this.at < this.entries.length - 1 }

  push (entry: string): void {
    if (entry === this.entries[this.at]) return
    this.entries.splice(this.at + 1, Infinity, entry)
    if (this.entries.length > 200) this.entries.shift()
    this.at = this.entries.length - 1
  }

  undo (): string | undefined {
    return this.canUndo ? this.entries[--this.at] : undefined
  }

  redo (): string | undefined {
    return this.canRedo ? this.entries[++this.at] : undefined
  }
}
