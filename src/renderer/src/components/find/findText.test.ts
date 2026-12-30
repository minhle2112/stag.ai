import { describe, expect, it } from 'vitest'
import { findAll, findRegex, nextIndex, replacements, type FindOpts } from './findText'

const opts = (o: Partial<FindOpts> = {}): FindOpts => ({ matchCase: false, word: false, regex: false, ...o })
const hits = (text: string, q: string, o?: Partial<FindOpts>): string[] => findAll(text, findRegex(q, opts(o))!).map((m) => text.slice(m.from, m.to))
const swap = (text: string, q: string, to: string, o?: Partial<FindOpts>, only?: number): string => {
  const f = opts(o)
  return replacements(text, findRegex(q, f)!, to, f.regex, only).reduceRight((s, r) => s.slice(0, r.from) + r.insert + s.slice(r.to), text)
}

describe('tìm', () => {
  it('chữ thường: dấu đặc biệt là chữ, không phân biệt hoa thường trừ khi bật', () => {
    expect(hits('a.b A.B axb', 'a.b')).toEqual(['a.b', 'A.B'])
    expect(hits('a.b A.B', 'A.B', { matchCase: true })).toEqual(['A.B'])
    expect(hits('x (1) [2] $3 \\n -', '[2]')).toEqual(['[2]'])
  })

  it('nguyên từ hiểu chữ có dấu', () => {
    expect(hits('ma má mà mang ma', 'ma', { word: true })).toEqual(['ma', 'ma'])
    expect(hits('đang đan', 'đan', { word: true })).toHaveLength(1)
  })

  it('tìm được cả chữ có dấu viết kiểu tổ hợp', () => {
    expect(hits('Tiếng Việt / ' + 'Tiếng Việt'.normalize('NFD'), 'việt')).toHaveLength(2)
  })

  it('regex; chưa đúng thì null; khớp rỗng thì bỏ', () => {
    expect(hits('a1 b22', '\\d+', { regex: true })).toEqual(['1', '22'])
    expect(hits('a-b', 'a\\-b', { regex: true })).toEqual(['a-b'])
    expect(hits('x\ny', '^y$', { regex: true })).toEqual(['y'])
    expect(findRegex('(', opts({ regex: true }))).toBeNull()
    expect(hits('baab', 'a*', { regex: true })).toEqual(['aa'])
  })

  it('giới hạn số kết quả; kết quả kế tiếp vòng về đầu', () => {
    expect(findAll('aaaa', /a/g, 3)).toHaveLength(3)
    const m = findAll('a..a..a', /a/g)
    expect([nextIndex(m, 0), nextIndex(m, 1), nextIndex(m, 7), nextIndex([], 0)]).toEqual([0, 1, 0, -1])
  })
})

describe('thay', () => {
  it('tìm thường chèn nguyên văn, regex hiểu nhóm', () => {
    expect(swap('a a', 'a', '$&\\n')).toBe('$&\\n $&\\n')
    expect(swap('k=v', '(\\w)=(\\w)', '$2:$1$$\\n[$&]$9', { regex: true })).toBe('v:k$\n[k=v]$9')
    expect(swap('ab', '(?<x>a)', '<$<x>>', { regex: true })).toBe('<a>b')
  })

  it('chỉ một chỗ', () => {
    expect(swap('a a a', 'a', 'b', {}, 2)).toBe('a b a')
  })
})
