import { describe, expect, it, vi } from 'vitest'

vi.mock('../../store/dock', () => ({ useDock: () => null }))
vi.mock('../../store/ui', () => ({ useDockOpen: () => false, useSidebarOpen: () => false, useUi: () => null }))

import { mainMin, ratioAt, widthOf } from './dockWidth'

const min = mainMin(false)

/** Tính giá trị CSS (px) với 100% = `full`. */
const px = (css: string, full: number): number => {
  const clamp = (a: number, b: number, c: number): number => Math.max(a, Math.min(b, c))
  const js = css.replace(/([\d.]+)%/g, (_, n) => `(${(Number(n) * full) / 100})`).replace(/([\d.]+)px/g, '$1')
  return new Function('clamp', 'max', `return ${js}`)(clamp, Math.max) as number
}

describe('độ rộng khung bên', () => {
  it('đúng tỉ lệ, giữ phần giữa không nhỏ hơn mức tối thiểu, khung không hẹp quá', () => {
    expect(px(widthOf(0.4, min), 1000)).toBe(400)
    expect(px(widthOf(0.9, min), 1000)).toBe(640)
    expect(px(widthOf(0.1, min), 1000)).toBe(380)
  })

  it('kéo mép: theo con trỏ, không vượt giới hạn', () => {
    const box = { left: 100, width: 1000 }
    expect(ratioAt(box, 700, min)).toBe(0.4)
    expect(ratioAt(box, 120, min)).toBe(0.64)
    expect(ratioAt(box, 1090, min)).toBe(0.38)
  })
})
