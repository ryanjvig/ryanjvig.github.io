import { expect, test } from 'vitest'
import { exportSize } from '../src/app/export'
import { presets } from '../src/app/presets'
import { validate } from '../src/app/settings'
import { decodeState, defaultState, encodeState, exactView, History } from '../src/app/state'
import type { AppState } from '../src/app/state'

test('the default state is an empty link', () => {
  expect(encodeState(defaultState)).toBe('')
  expect(decodeState('')).toEqual(defaultState)
})

test('every setting survives a link', () => {
  const state: AppState = {
    function: '(1+2i)z^3 - e^z & "x" #%', center: '1e-7-2i', width: '3.2e-9', iterations: '80', tolerance: '7',
    scalar: '1+0.5i', offset: '0.2', novaColoring: 'escape', quaternionC: '0.5', quaternionD: '-1',
    scheme: 'boundary', palette: 'random', seed: 42, smooth: true, markRoots: true, square: true
  }
  for (const key of Object.keys(state) as Array<keyof AppState>) expect(state[key]).not.toBe(defaultState[key])
  expect(decodeState(encodeState(state))).toEqual(state)
})

test('nonsense in a link falls back to defaults or stays for validation', () => {
  const state = decodeState('scheme=nope&palette=toString&seed=-3&smooth=yes&f=%E0%A4%A&w=abc&other=1')
  expect(state).toMatchObject({ scheme: 'color', palette: 'contrast', seed: 1, smooth: false, width: 'abc' })
  expect(validate(state).ok).toBe(false)
})

test.each([[0, 0], [1.5, 0], [0, -2], [-1.25, 1e-7], [1e-9, -0.1], [0.1 + 0.2, 1 / 3]])('view at %f, %f is exact', (re, im) => {
  const result = validate({ ...defaultState, ...exactView({ center: { re, im }, width: 1 / 3e5 }) })
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  // adding 0 turns -0 into 0
  expect(result.value.center.re + 0).toBe(re)
  expect(result.value.center.im + 0).toBe(im)
  expect(result.value.width).toBe(1 / 3e5)
})

test.each(presets.map((preset) => [preset.name, preset.link]))('preset %s is valid', (_, link) => {
  expect(validate(decodeState(link)).ok).toBe(true)
  expect(decodeState(encodeState(decodeState(link)))).toEqual(decodeState(link))
})

test('undo and redo', () => {
  const history = new History()
  for (const entry of ['a', 'b', 'b', 'c']) history.push(entry)
  expect([history.undo(), history.undo(), history.undo()]).toEqual(['b', 'a', undefined])
  expect(history.redo()).toBe('b')
  history.push('d')
  expect(history.canRedo).toBe(false)
  expect(history.undo()).toBe('b')
})

test('large exports keep the aspect ratio', () => {
  expect(exportSize({ width: 393, height: 786 })).toEqual({ width: 2048, height: 4096 })
})
