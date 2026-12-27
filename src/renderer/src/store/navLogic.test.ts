import { describe, expect, it } from 'vitest'
import { nextAt, visit, type History, type Place } from './navLogic'

const p = (o: Partial<Place> = {}): Place => ({ ws: 'w', tab: 'agents', settings: null, agent: null, ...o })
const run = (...ps: Place[]): History => ps.reduce(visit, { list: [], at: -1 })
const all = (): boolean => true

describe('lùi / tiến', () => {
  it('ghi từng chỗ, trùng chỗ đang đứng thì bỏ qua', () => {
    const h = run(p({ agent: 'a' }), p({ agent: 'a' }), p({ agent: 'b' }), p({ tab: 'vault' }))
    expect(h.list.map((x) => x.agent ?? x.tab)).toEqual(['a', 'b', 'vault'])
    expect(nextAt(h, -1, all)).toBe(1)
    expect(nextAt(h, 1, all)).toBe(-1)
  })
  it('agent nạp xong sau khi mở workspace: bổ sung, không thành bước mới', () => {
    expect(run(p(), p({ agent: 'a' })).list).toEqual([p({ agent: 'a' })])
  })
  it('đi chỗ mới khi đang ở giữa: bỏ phần tiến', () => {
    const h = visit({ ...run(p({ agent: 'a' }), p({ agent: 'b' }), p({ agent: 'c' })), at: 0 }, p({ tab: 'log' }))
    expect(h).toEqual({ list: [p({ agent: 'a' }), p({ tab: 'log' })], at: 1 })
  })
  it('bỏ qua agent đã xoá, và chỗ giống hệt chỗ đang đứng', () => {
    const h = run(p({ agent: 'a' }), p({ agent: 'x' }), p({ agent: 'a' }), p({ agent: 'x' }), p({ agent: 'b' }))
    expect(nextAt(h, -1, (q) => q.agent !== 'x')).toBe(2)
    expect(nextAt({ ...h, at: 2 }, -1, (q) => q.agent !== 'x')).toBe(-1)
  })
  it('giữ tối đa 60 chỗ', () => {
    const h = run(...Array.from({ length: 80 }, (_, i) => p({ agent: `a${i}` })))
    expect([h.list.length, h.at, h.list[59].agent]).toEqual([60, 59, 'a79'])
  })
})
