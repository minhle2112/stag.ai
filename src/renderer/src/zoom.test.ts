import { describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  const mem = new Map([['stag.paneTextZoom', '125']])
  ;(globalThis as Record<string, unknown>).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
})
vi.mock('./store/settings', () => ({ useSettings: { getState: () => ({}) } }))

import { nextStep, stepper, usePaneZoom } from './zoom'

describe('nextStep', () => {
  it('goes to the neighbouring step and stops at both ends', () => {
    expect(nextStep(100, 1)).toBe(110)
    expect(nextStep(100, -1)).toBe(90)
    expect(nextStep(300, 1)).toBe(300)
    expect(nextStep(50, -1)).toBe(50)
  })
  it('snaps from a value between two steps', () => {
    expect(nextStep(105, 1)).toBe(110)
    expect(nextStep(105, -1)).toBe(100)
  })
})

describe('stepper', () => {
  it('counts a mouse notch as one step', () => {
    const step = stepper()
    expect([step(1), step(1), step(-1)]).toEqual([1, 1, -1])
  })
  it('collects small touchpad moves and drops them when the direction changes', () => {
    const step = stepper()
    expect([step(0.2), step(0.2), step(0.2)]).toEqual([0, 0, 1])
    expect([step(0.4), step(-0.2), step(-0.4)]).toEqual([0, 0, -1])
  })
})

it('restores the saved text size only, not the page size', () => {
  expect(usePaneZoom.getState()).toEqual({ text: 125, page: 100 })
})
