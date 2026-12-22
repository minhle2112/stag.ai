import { afterEach, describe, expect, it, vi } from 'vitest'
import { existing, findPaths, findUrls, joinCells, parsePath, resolvePath, type TermCell } from './pathLinks'

const found = (line: string, root?: string): string[] => findPaths(line, root).map((h) => (h.line ? `${h.path}@${h.line}` : h.path))

describe('findPaths', () => {
  it('đường dẫn tương đối và tuyệt đối, kèm số dòng', () => {
    expect(found('xem src/a/b.ts và src\\c\\d.tsx.')).toEqual(['src/a/b.ts', 'src\\c\\d.tsx'])
    expect(found('src/a.ts:12: lỗi, src/b.ts:12:5 - error')).toEqual(['src/a.ts@12', 'src/b.ts@12'])
    expect(found('src/a.ts(12,5): error TS2304')).toEqual(['src/a.ts@12'])
    expect(found('src/a.ts(7) docs/x.md#L30-L40')).toEqual(['src/a.ts@7', 'docs/x.md@30'])
    expect(found('at fn (C:\\dev\\app\\src\\x.ts:10:5)')).toEqual(['C:\\dev\\app\\src\\x.ts@10'])
    expect(found('at file:///C:/dev/my%20app/x.mjs:3:1')).toEqual(['C:/dev/my app/x.mjs@3'])
    expect(found('./run ../x/Makefile .github/workflows/ci.yml')).toEqual(['./run', '../x/Makefile', '.github/workflows/ci.yml'])
  })

  it('vị trí gồm cả số dòng', () => {
    const s = '● Read(src/a.ts:12) xong'
    const [h] = findPaths(s)
    expect(s.slice(h.start, h.end)).toBe('src/a.ts:12')
  })

  it('trong nháy có khoảng trắng; Python', () => {
    expect(found('mở "my docs/a b.md" nhé')).toContain('my docs/a b.md')
    expect(found('  File "src/a.py", line 12, in <module>')).toEqual(['src/a.py@12'])
  })

  it('gốc workspace có khoảng trắng', () => {
    expect(found('C:\\Users\\John Doe\\app\\src\\a.ts:4', 'C:\\Users\\John Doe\\app')).toEqual(['C:\\Users\\John Doe\\app\\src\\a.ts@4'])
  })

  it('ngoặc, dấu @, khung của TUI, git diff', () => {
    expect(found('app/(auth)/[id]/page.tsx')).toEqual(['app/(auth)/[id]/page.tsx'])
    expect(found('Update(package.json) [a.ts] (README.md)')).toEqual(['package.json', 'a.ts', 'README.md'])
    expect(found('@src/a.ts')).toEqual(['src/a.ts'])
    expect(found('│src/a.ts│ **src/b.ts**')).toEqual(['src/a.ts', 'src/b.ts'])
    expect(found('docs/a.md#cai-dat')).toEqual(['docs/a.md'])
  })

  it('không nhận nhầm', () => {
    for (const s of ['and/or', '@scope/x', '@xterm/xterm@6.0.0', 'v1.2/3.4', '12/10/2026', '2026-10-14', 'https://x.dev/src/a.ts', 'github.com/a/b.ts', 'console.log', 'a / b', '10:30', 'src/**/*.ts', 'TCP/IP.'])
      expect(found(s), s).toEqual([])
  })

  it('dòng dài không treo', () => {
    const t = Date.now()
    for (const c of ['a', '(', '[a', '/', 'a/', 'a.', '"a ', ':1', 'a:/']) findPaths(c.repeat(8000))
    expect(Date.now() - t).toBeLessThan(500)
  })
})

describe('parsePath', () => {
  it('cả đoạn là một đường dẫn', () => {
    expect(parsePath('src/a/b.ts:12')).toEqual({ path: 'src/a/b.ts', line: 12 })
    expect(parsePath('stag.ai memory/_INDEX.md')).toEqual({ path: 'stag.ai memory/_INDEX.md' })
    expect(parsePath('C:\\a b\\c.ts(3,4)')).toEqual({ path: 'C:\\a b\\c.ts', line: 3 })
    expect(parsePath('docs/a.md#x')).toEqual({ path: 'docs/a.md' })
    expect(parsePath('package.json')).toEqual({ path: 'package.json' })
  })

  it('không phải đường dẫn', () => {
    for (const s of ['', 'and/or', 'console.log', 'res.json()', 'https://x.dev/a.ts', 'javascript:alert(1)', '--out=dist/a.js', 'a/b.ts, c/d.ts', 'x/<b>.ts', 'src/*.ts', 'const a = b/c.d']) expect(parsePath(s), s).toBeNull()
  })
})

describe('resolvePath', () => {
  const root = 'C:\\dev\\App'

  it('tương đối: thư mục agent trước, rồi gốc', () => {
    expect(resolvePath('src\\a.ts', root, 'apps/web')).toEqual(['apps/web/src/a.ts', 'src/a.ts'])
    expect(resolvePath('./src/a.ts', root)).toEqual(['src/a.ts'])
    expect(resolvePath('../api/a.ts', root, 'apps/web')).toEqual(['apps/api/a.ts'])
    expect(resolvePath('b/src/a.ts', root)).toEqual(['b/src/a.ts', 'src/a.ts'])
  })

  it('tuyệt đối trong workspace, không phân biệt hoa thường và kiểu dấu', () => {
    expect(resolvePath('c:/dev/app/src/A.ts', root)).toEqual(['src/A.ts'])
    expect(resolvePath('C:\\\\dev\\\\App\\\\x.ts', root)).toEqual(['x.ts'])
    expect(resolvePath('/c/dev/App/x.ts', root)).toEqual(['x.ts'])
  })

  it('chặn mọi thứ ngoài workspace', () => {
    for (const p of ['../x.ts', 'src/../../x.ts', 'C:/dev/App2/x.ts', 'C:/dev/App/../x.ts', 'D:/x.ts', '~/x.ts', 'C:/dev/App', 'a.ts:s/x.ts']) expect(resolvePath(p, root), p).toEqual([])
    expect(resolvePath('/etc/x.conf', '/home/me/app')).toEqual([])
    expect(resolvePath('\\\\srv\\x\\a.ts', '\\\\srv\\app')).toEqual([])
  })
})

describe('findUrls', () => {
  it('bỏ dấu câu và ngoặc thừa ở cuối', () => {
    expect(findUrls('(xem https://x.dev/a_(b).) và http://localhost:5173/, hết').map((u) => u.url)).toEqual(['https://x.dev/a_(b)', 'http://localhost:5173/'])
    expect(findUrls('https:// ftp://x')).toEqual([])
  })
})

describe('joinCells', () => {
  const row = (s: string): TermCell[] => [...s].map((c) => ({ chars: c, width: 1 }))

  it('ghép hàng bị bẻ, giữ vị trí ô', () => {
    const { text, at } = joinCells([row('src/a'), row('b.ts ')])
    expect(text).toBe('src/ab.ts ')
    expect(at[5]).toEqual({ x: 0, y: 1, w: 1 })
  })

  it('ký tự rộng chiếm hai ô; ô trống cuối hàng vì ký tự rộng bị bỏ', () => {
    const wide: TermCell[] = [{ chars: '文', width: 2 }, { chars: '', width: 0 }]
    const { text, at } = joinCells([[...wide, ...row('/'), { chars: '', width: 1 }], [...wide, ...row('.t')]])
    expect(text).toBe('文/文.t')
    expect(at.map((p) => [p.x, p.y, p.w])).toEqual([[0, 0, 2], [2, 0, 1], [0, 1, 2], [2, 1, 1], [3, 1, 1]])
  })
})

describe('existing', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('nhớ kết quả vài giây, lần sau trả ngay', async () => {
    const stat = vi.fn(async (_ws: string, rels: string[]) => Object.fromEntries(rels.map((r) => [r, r === 'a.ts' ? { size: 1, mtime: '' } : null])))
    vi.stubGlobal('window', { stag: { artifacts: { stat } } })
    expect(await existing('w', ['a.ts', 'b.ts'])).toEqual(new Set(['a.ts']))
    expect(existing('w', ['a.ts', 'b.ts'])).toEqual(new Set(['a.ts']))
    expect(stat).toHaveBeenCalledTimes(1)
  })
})
