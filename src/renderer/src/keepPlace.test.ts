import { describe, expect, it } from 'vitest'
import { lineChanges, movedLine, textChanges } from './keepPlace'

const L = (s: string): string[] => s.split('')

describe('movedLine', () => {
  it('follows a line when lines are added or removed above it', () => {
    expect(movedLine(lineChanges(L('abcde'), L('XYabcde')), 3)).toBe(5)
    expect(movedLine(lineChanges(L('abcde'), L('cde')), 3)).toBe(1)
    expect(movedLine(lineChanges(L('abcde'), L('abcdeZZ')), 3)).toBe(3)
  })
  it('handles several edits at once', () => {
    const c = lineChanges(L('abcdefgh'), L('aXbcefYgh'))
    expect([0, 1, 2, 4, 6].map((n) => movedLine(c, n))).toEqual([0, 2, 3, 4, 7])
  })
  it('stays in the replaced part when the line itself was rewritten or removed', () => {
    expect(movedLine(lineChanges(L('abcde'), L('abXYe')), 3)).toBe(3)
    expect(movedLine(lineChanges(L('abcde'), L('ae')), 2)).toBe(1)
    expect(movedLine(lineChanges(L('abc'), []), 2)).toBe(0)
  })
})

describe('textChanges', () => {
  const apply = (a: string, b: string): string => {
    let out = ''
    let at = 0
    for (const c of textChanges(a, b)) {
      out += a.slice(at, c.from) + c.insert
      at = c.to
    }
    return out + a.slice(at)
  }
  it('turns one text into the other', () => {
    for (const [a, b] of [['', 'x\ny'], ['x\ny', ''], ['a\nb\nc', 'a\nB\nc\nd\n'], ['a\nb\nc\n', 'z\na\nc'], ['a', 'a\n'], ['same\n', 'same\n']]) expect(apply(a, b)).toBe(b)
  })
  it('touches only the lines that differ', () => {
    expect(textChanges('a\nb\nc\nd', 'a\nX\nc\nd')).toEqual([{ from: 2, to: 4, insert: 'X\n' }])
  })
  it('is quick for a long file with one edit', () => {
    const a = Array.from({ length: 20000 }, (_, i) => `line ${i}`)
    const t = performance.now()
    expect(textChanges(a.join('\n'), ['new', ...a].join('\n'))).toHaveLength(1)
    expect(performance.now() - t).toBeLessThan(500)
  })
})
