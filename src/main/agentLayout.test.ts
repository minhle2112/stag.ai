import { describe, expect, it } from 'vitest'
import { DEFAULT_SPLIT, cellKey, emptyGrid } from '@shared/grid'
import type { GridLayout } from '@shared/types'
import { normalizeLayout, normalizeLegacyTree, treeToRects, type LegacyLayoutNode } from './agentLayout'

const leaf = (agentId: string): LegacyLayoutNode => ({ type: 'leaf', agentId })
const wid = (widget: string): LegacyLayoutNode => ({ type: 'widget', widget })
const split = (dir: 'row' | 'col', a: LegacyLayoutNode, b: LegacyLayoutNode, ratio = 0.5): LegacyLayoutNode => ({ type: 'split', dir, ratio, a, b })
const keys = (l: GridLayout): string[] => l.cells.map(cellKey)

describe('normalizeLegacyTree (lưới chia đôi cũ)', () => {
  it('giữ nguyên lưới hợp lệ có ô agent và ô widget', () => {
    const tree = split('row', leaf('a'), split('col', wid('stag.hello/board'), leaf('b'), 0.7), 0.3)
    expect(normalizeLegacyTree(structuredClone(tree))).toEqual(tree)
    expect(normalizeLegacyTree(null)).toBeNull()
  })

  it('bỏ ô hỏng, ô anh em chiếm chỗ; ô trùng chỉ giữ ô đầu; tỉ lệ hỏng được sửa', () => {
    expect(normalizeLegacyTree(split('row', leaf('a'), { type: 'leaf', agentId: '' }))).toEqual(leaf('a'))
    expect(normalizeLegacyTree(split('row', wid('p.x/w'), split('col', leaf('a'), wid('p.x/w'))))).toEqual(split('row', wid('p.x/w'), leaf('a')))
    expect(normalizeLegacyTree({ type: 'split', dir: 'xx', ratio: 'a', a: leaf('a'), b: leaf('b') })).toEqual(split('row', leaf('a'), leaf('b'), 0.5))
    expect(normalizeLegacyTree(split('col', leaf('a'), leaf('b'), 7))).toEqual(split('col', leaf('a'), leaf('b'), 0.95))
  })

  it('mã widget sai dạng → bỏ ô', () => {
    for (const w of ['stag.hello', 'stag.hello/', '/board', 'a.b/c/d', 'Stag/Board', 'stag.hello/bo ard', 42])
      expect(normalizeLegacyTree({ type: 'widget', widget: w })).toBeNull()
    expect(normalizeLegacyTree({ type: 'leaf', agentId: 'widget:stag.hello/board' })).toBeNull()
  })
})

describe('treeToRects', () => {
  it('ô chiếm đúng chỗ cũ trong vùng tham chiếu', () => {
    const rects = treeToRects(split('row', leaf('a'), split('col', leaf('b'), wid('p.x/w'))), { x: 0, y: 0, w: 1600, h: 900 })
    expect(rects).toEqual([
      { type: 'leaf', agentId: 'a', x: 0, y: 0, w: 800, h: 900 },
      { type: 'leaf', agentId: 'b', x: 800, y: 0, w: 800, h: 450 },
      { type: 'widget', widget: 'p.x/w', x: 800, y: 450, w: 800, h: 450 }
    ])
  })
})

describe('normalizeLayout', () => {
  it('rỗng / hỏng → lưới trống, kiểu "ô chính ở trên"', () => {
    for (const raw of [null, undefined, 42, { cells: 'x', closed: 3 }]) expect(normalizeLayout(raw)).toEqual(emptyGrid())
    expect(emptyGrid().mode).toBe('main')
  })

  it('cây chia đôi cũ → thứ tự đọc', () => {
    // a | (b trên c): a và b chung hàng trên, c xuống dưới.
    expect(keys(normalizeLayout(split('row', leaf('a'), split('col', leaf('b'), leaf('c')))))).toEqual(['a', 'b', 'c'])
    // (a | b) trên c
    expect(keys(normalizeLayout(split('col', split('row', leaf('a'), leaf('b')), leaf('c'))))).toEqual(['a', 'b', 'c'])
  })

  it('canvas tự do cũ → trên xuống, trái sang phải; không mất ô nào (kể cả toạ độ hỏng)', () => {
    const raw = {
      cells: [
        { type: 'leaf', agentId: 'c', x: 0, y: 500, w: 600, h: 400, z: 9 },
        { type: 'leaf', agentId: 'b', x: 700, y: 30, w: 600, h: 400, z: 1 },
        { type: 'leaf', agentId: 'a', x: 0, y: 0, w: 600, h: 400, z: 2 },
        { type: 'widget', widget: 'p.x/w', x: 700, y: 520, w: 380, h: 420, z: 3 },
        { type: 'leaf', agentId: 'd', x: 'bad', y: 0, w: 500, h: 300 },
        { type: 'leaf', agentId: 'a', x: 2000, y: 0, w: 500, h: 300 },
        { type: 'widget', widget: 'bad', x: 0, y: 0, w: 500, h: 300 }
      ],
      closed: { e: { x: 1, y: 2, w: 400, h: 300 } },
      view: { x: 5, y: 6, zoom: 1 }
    }
    expect(normalizeLayout(raw)).toEqual({ ...emptyGrid(), cells: [leaf('a'), leaf('b'), leaf('c'), wid('p.x/w'), leaf('d')] })
  })

  it('giữ lưới hợp lệ; sửa tỉ lệ hỏng; bỏ khoá fr lạ, chuẩn hoá tổng = 1', () => {
    const raw = {
      cells: [leaf('a'), { ...leaf('b'), x: 3 }, leaf('a'), { type: 'leaf', agentId: '' }, wid('p.x/w')],
      mode: 'even',
      split: { main: 0.7, even: 2 },
      fr: { 'even:1': [1, 3], 'even:0': [0, 1], 'main:2': [1], 'x': [1] }
    }
    expect(normalizeLayout(raw)).toEqual({
      cells: [leaf('a'), leaf('b'), wid('p.x/w')],
      mode: 'even',
      split: { main: 0.7, even: DEFAULT_SPLIT.even },
      fr: { 'even:1': [0.25, 0.75] }
    })
    expect(normalizeLayout({ cells: [], mode: 'weird' }).mode).toBe('main')
  })
})
