import { describe, expect, it } from 'vitest'
import { GAP, MIN_H, MIN_W, cellAt, emptyGrid, gridGeometry, normFractions, readingOrder, resizePair, rowSizes, rowsOf, splitAt } from './grid'
import type { CellRef, GridLayout } from './types'

const leaf = (agentId: string): CellRef => ({ type: 'leaf', agentId })
const grid = (n: number, patch: Partial<GridLayout> = {}): GridLayout => ({
  ...emptyGrid(),
  cells: Array.from({ length: n }, (_, i) => leaf(String.fromCharCode(97 + i))),
  ...patch
})

describe('rowSizes', () => {
  it('ô chính ở trên: 1 ô trên, còn lại dưới', () => {
    expect(rowSizes(0, 'main')).toEqual([])
    expect(rowSizes(1, 'main')).toEqual([1])
    expect(rowSizes(2, 'main')).toEqual([1, 1])
    expect(rowSizes(5, 'main')).toEqual([1, 4])
  })

  it('chia đều: lẻ thì hàng dưới nhiều hơn', () => {
    expect(rowSizes(1, 'even')).toEqual([1])
    expect(rowSizes(3, 'even')).toEqual([1, 2])
    expect(rowSizes(4, 'even')).toEqual([2, 2])
    expect(rowSizes(5, 'even')).toEqual([2, 3])
  })

  it('rowsOf theo thứ tự ô', () => {
    expect(rowsOf(grid(5, { mode: 'even' }))).toEqual([['a', 'b'], ['c', 'd', 'e']])
  })
})

describe('gridGeometry', () => {
  it('1 ô lấp kín vùng lưới, không có khe', () => {
    const g = gridGeometry(grid(1), { w: 1000, h: 600 })
    expect(g.rects).toEqual({ a: { x: 0, y: 0, w: 1000, h: 600 } })
    expect(g.dividers).toEqual([])
  })

  it('kiểu main: hàng trên cả bề rộng, hàng dưới chia đều; lấp kín không hở', () => {
    const g = gridGeometry(grid(3), { w: 1006, h: 606 })
    expect(g.rects.a).toEqual({ x: 0, y: 0, w: 1006, h: 360 })
    expect(g.rects.b).toEqual({ x: 0, y: 360 + GAP, w: 500, h: 240 })
    expect(g.rects.c).toEqual({ x: 500 + GAP, y: 360 + GAP, w: 500, h: 240 })
    expect(g.dividers.map((d) => d.kind)).toEqual(['row', 'col'])
  })

  it('kiểu even dùng tỉ lệ đã lưu của hàng; sai số ô thì chia đều', () => {
    const l = grid(4, { mode: 'even', fr: { 'even:0': [1, 3], 'even:1': [1, 1, 1] } })
    const g = gridGeometry(l, { w: 1006, h: 606 })
    expect(g.rects.a.w).toBe(250)
    expect(g.rects.b).toMatchObject({ x: 250 + GAP, w: 750 })
    expect(g.rects.c.w).toBe(500)
    expect(g.rects.d.w).toBe(500)
  })

  it('cellAt tìm ô dưới chuột, bỏ qua ô đang kéo', () => {
    const { rects } = gridGeometry(grid(3), { w: 1006, h: 606 })
    expect(cellAt(rects, 10, 10)).toBe('a')
    expect(cellAt(rects, 900, 500)).toBe('c')
    expect(cellAt(rects, 10, 10, 'a')).toBeNull()
  })
})

describe('kéo khe đổi cỡ', () => {
  it('splitAt giữ chiều cao tối thiểu cho cả hai hàng', () => {
    expect(splitAt(303, 606)).toBeCloseTo(0.5)
    expect(splitAt(0, 606) * (606 - GAP)).toBeCloseTo(MIN_H)
    expect(splitAt(9999, 606) * (606 - GAP)).toBeCloseTo(600 - MIN_H)
  })

  it('resizePair chỉ đổi hai ô kề khe, tổng giữ nguyên, giữ bề rộng tối thiểu', () => {
    const f = [1 / 3, 1 / 3, 1 / 3]
    const w = 3 * 300 + 2 * GAP
    const out = resizePair(f, 0, 400 + GAP / 2, w)
    expect(out[0] * 900).toBeCloseTo(400)
    expect(out[1] * 900).toBeCloseTo(200)
    expect(out[2]).toBe(f[2])
    expect(resizePair(f, 0, -50, w)[0] * 900).toBeCloseTo(MIN_W)
    expect(resizePair(f, 2, 10, w)).toBe(f)
  })

  it('normFractions chuẩn hoá tổng = 1, sai dạng thì chia đều', () => {
    expect(normFractions([1, 3], 2)).toEqual([0.25, 0.75])
    expect(normFractions([1, 3], 3)).toEqual([1 / 3, 1 / 3, 1 / 3])
    expect(normFractions([0, 1], 2)).toEqual([0.5, 0.5])
    expect(normFractions('x', 1)).toEqual([1])
  })
})

describe('readingOrder', () => {
  it('trên xuống, trái sang phải; lệch nhẹ theo chiều dọc vẫn chung hàng', () => {
    const r = (k: string, x: number, y: number) => ({ k, x, y, w: 400, h: 300 })
    const out = readingOrder([r('d', 500, 420), r('b', 500, 40), r('a', 0, 0), r('c', 0, 400)])
    expect(out.map((v) => v.k)).toEqual(['a', 'b', 'c', 'd'])
  })
})
