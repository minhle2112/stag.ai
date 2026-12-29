import { describe, expect, it } from 'vitest'
import { initials, lcsPairs } from './text'

const same = (a: string, b: string): boolean => a === b

describe('text', () => {
  it('initials: hai ký tự từ tên agent', () => {
    expect(initials('Dev Thực Chiến')).toBe('DT')
    expect(initials('Tester')).toBe('TE')
    expect(initials('  ')).toBe('?')
  })
  it('lcsPairs: ghép phần giống nhau theo thứ tự', () => {
    expect(lcsPairs(['a', 'b', 'c', 'd'], ['b', 'x', 'd'], same)).toEqual([[1, 0], [3, 2]])
    expect(lcsPairs([], ['a'], same)).toEqual([])
  })
  it('lcsPairs: dãy quá dài thì ghép tuần tự, vẫn giữ thứ tự', () => {
    expect(lcsPairs(['a', 'b', 'c'], ['a', 'c'], same, 1)).toEqual([[0, 0], [2, 1]])
  })
})
