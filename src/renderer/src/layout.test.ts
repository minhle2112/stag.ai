import { describe, expect, it } from 'vitest'
import { emptyGrid } from '@shared/grid'
import type { CellRef, GridLayout } from '@shared/types'
import { addCell, cells, findCell, leaves, reconcile, removeCell, setFractions, setMode, setSplit, swapCells, widgets } from './layout'

const leaf = (agentId: string): CellRef => ({ type: 'leaf', agentId })
const wid = (widget: string): CellRef => ({ type: 'widget', widget })
const grid = (...c: CellRef[]): GridLayout => ({ ...emptyGrid(), cells: c })

describe('đọc bố cục', () => {
  it('leaves / cells / widgets / findCell', () => {
    const l = grid(leaf('a'), wid('p.x/w'))
    expect(leaves(l)).toEqual(['a'])
    expect(cells(l)).toEqual(['a', 'widget:p.x/w'])
    expect(widgets(l)).toEqual(['p.x/w'])
    expect(findCell(l, 'widget:p.x/w')).toEqual(wid('p.x/w'))
    expect(findCell(l, 'zz')).toBeUndefined()
  })
})

describe('addCell / removeCell', () => {
  it('ô mới (hoặc mở lại) vào cuối lưới; đã có thì giữ nguyên', () => {
    const l = addCell(grid(leaf('a')), leaf('b'))
    expect(cells(l)).toEqual(['a', 'b'])
    expect(addCell(l, leaf('a'))).toBe(l)
    const back = addCell(removeCell(addCell(l, leaf('c')), 'a'), leaf('a'))
    expect(cells(back)).toEqual(['b', 'c', 'a'])
  })

  it('bỏ ô không có → giữ nguyên bố cục', () => {
    const l = grid(leaf('a'))
    expect(removeCell(l, 'zz')).toBe(l)
    expect(removeCell(l, 'a')).toEqual(grid())
  })
})

describe('swapCells', () => {
  it('đổi chỗ hai ô; ô không có / cùng ô → giữ nguyên', () => {
    const l = grid(leaf('a'), leaf('b'), leaf('c'))
    expect(cells(swapCells(l, 'c', 'a'))).toEqual(['c', 'b', 'a'])
    expect(swapCells(l, 'a', 'a')).toBe(l)
    expect(swapCells(l, 'a', 'zz')).toBe(l)
  })
})

describe('kiểu xếp và cỡ', () => {
  it('đổi kiểu qua lại; mỗi kiểu giữ tỉ lệ riêng', () => {
    let l = grid(leaf('a'), leaf('b'), leaf('c'))
    l = setSplit(l, 0.3)
    l = setFractions(l, 1, [0.2, 0.8])
    l = setMode(l)
    expect(l.mode).toBe('even')
    l = setSplit(l, 0.7)
    expect(l.split).toEqual({ main: 0.3, even: 0.7 })
    expect(l.fr).toEqual({ 'main:1': [0.2, 0.8] })
    expect(setMode(l, 'even')).toBe(l)
    expect(setMode(l).mode).toBe('main')
  })
})

describe('reconcile', () => {
  it('bỏ ô của agent đã xoá, giữ widget', () => {
    const l = grid(leaf('a'), leaf('gone'), wid('p.x/w'))
    const r = reconcile(l, ['a'])
    expect(cells(r)).toEqual(['a', 'widget:p.x/w'])
    expect(reconcile(r, ['a'])).toBe(r)
  })
})
