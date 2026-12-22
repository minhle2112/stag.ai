import { describe, expect, it } from 'vitest'
import { clipHit, fold, groupHits, indexFiles, parentsUnder, pieces, rankFiles, resolveRel } from './fileSearch'

const FILES = [
  'src/renderer/src/App.tsx',
  'src/renderer/src/components/shell/CommandPalette.tsx',
  'src/renderer/src/components/chat/ChatCell.tsx',
  'src/renderer/src/components/chat/chatMarkdown.ts',
  'src/main/apply/patch.ts',
  'src/main/agents.ts',
  'docs/Kế hoạch.md',
  'docs/Đơn hàng.txt',
  'package.json'
]
const top = (q: string, n = 1, files = FILES): string[] => rankFiles(indexFiles(files), q, n).map((m) => m.file.rel)

describe('rankFiles', () => {
  it('prefers the file name over the path', () => {
    expect(top('app', 2)).toEqual(['src/renderer/src/App.tsx', 'src/main/apply/patch.ts'])
    expect(top('chat', 2).every((r) => r.includes('chat/'))).toBe(true)
    expect(top('agents')).toEqual(['src/main/agents.ts'])
  })

  it('prefers whole words and consecutive letters', () => {
    expect(top('cell', 3, ['a/excellent.ts', 'a/ChatCell.tsx', 'a/cxexlxl.ts'])).toEqual(['a/ChatCell.tsx', 'a/excellent.ts', 'a/cxexlxl.ts'])
    expect(top('index.ts', 2, ['a/index.tsx', 'a/index.ts'])).toEqual(['a/index.ts', 'a/index.tsx'])
  })

  it('matches initials and loose letters', () => {
    expect(top('cp')).toEqual(['src/renderer/src/components/shell/CommandPalette.tsx'])
    expect(top('cmdpal')).toEqual(['src/renderer/src/components/shell/CommandPalette.tsx'])
  })

  it('ignores case and Vietnamese diacritics, in both directions', () => {
    expect(top('ke hoach')).toEqual(['docs/Kế hoạch.md'])
    expect(top('KẾ')).toEqual(['docs/Kế hoạch.md'])
    expect(top('don hang')).toEqual(['docs/Đơn hàng.txt'])
    // Tên file dạng tách dấu (macOS) vẫn khớp và trả đúng đường dẫn gốc.
    const nfd = 'docs/Kế hoạch.md'.normalize('NFD')
    expect(top('kế hoạch', 1, [nfd])).toEqual([nfd])
  })

  it('matches paths with / or \\ and needs every word', () => {
    expect(top('chat/cell')).toEqual(['src/renderer/src/components/chat/ChatCell.tsx'])
    expect(top('chat\\chatc')).toEqual(['src/renderer/src/components/chat/ChatCell.tsx'])
    expect(top('main agents', 5)).toEqual(['src/main/agents.ts'])
    expect(top('zzz')).toEqual([])
    expect(top('  ')).toEqual([])
  })

  it('leaves the viewed folder out of matching but keeps the full path', () => {
    const files = indexFiles(['packages/web/src/a.ts'], 'packages/web')
    expect(rankFiles(files, 'web', 5)).toEqual([])
    expect(rankFiles(files, 'a.ts', 5)[0].file).toMatchObject({ rel: 'packages/web/src/a.ts', shown: 'src/a.ts' })
  })

  it('reports the matched letters', () => {
    const [m] = rankFiles(indexFiles(['a/CommandPalette.tsx']), 'cp', 1)
    expect(m.at.map((i) => m.file.shown[i]).join('')).toBe('CP')
    expect(pieces('CommandPalette', [0, 7])).toEqual([
      { s: 'C', on: true },
      { s: 'ommand', on: false },
      { s: 'P', on: true },
      { s: 'alette', on: false }
    ])
  })
})

describe('fold', () => {
  it('keeps the length', () => {
    for (const s of ['Đường Ấm', 'İstanbul', 'e\u0301', 'a😀b', 'abc']) expect(fold(s)).toHaveLength(s.length)
    expect(fold('Đường Ấm')).toBe('duong am')
  })
})

describe('helpers', () => {
  it('clips a content hit around the match', () => {
    expect(clipHit({ text: '    const a = 1', at: 10, len: 1 })).toEqual({ pre: 'const ', hit: 'a', post: ' = 1' })
    const far = clipHit({ text: `${'x'.repeat(60)}hit`, at: 60, len: 3 })
    expect(far.pre).toBe(`…${'x'.repeat(8)}`)
    expect(far.hit).toBe('hit')
    // Khớp ngay trong phần thụt đầu dòng.
    expect(clipHit({ text: '    x', at: 1, len: 2 })).toEqual({ pre: '', hit: '  ', post: ' x' })
  })

  it('groups hits by file', () => {
    const h = (rel: string, line: number) => ({ rel, line, text: 'x', at: 0, len: 1 })
    expect(groupHits([h('a', 1), h('b', 2), h('a', 3)]).map((g) => [g.rel, g.hits.map((x) => x.line)])).toEqual([
      ['a', [1, 3]],
      ['b', [2]]
    ])
  })

  it('lists parent folders below the base', () => {
    expect(parentsUnder('', 'a/b/c.ts')).toEqual(['a', 'a/b'])
    expect(parentsUnder('a', 'a/b/c.ts')).toEqual(['a/b'])
    expect(parentsUnder('', 'c.ts')).toEqual([])
    expect(parentsUnder('a', 'ab/c.ts')).toBeNull()
  })

  it('resolves relative links', () => {
    expect(resolveRel('docs/a.md', '../src/x.ts')).toBe('src/x.ts')
    expect(resolveRel('docs/a.md', './b.md')).toBe('docs/b.md')
    expect(resolveRel('docs/a.md', '/README.md')).toBe('README.md')
    expect(resolveRel('a.md', '../b.md')).toBeNull()
  })
})
