import { execFileSync } from 'node:child_process'
import { promises as fs, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ChangedFile, Changes, DiffLine, FileDiff } from '@shared/files'
import type { Workspace } from '@shared/types'
import { allFiles, changes, diff, listDir, parseDiff, searchText } from './files'

let tmp: string
beforeAll(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'stag-files-')))
})
afterAll(() => fs.rm(tmp, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const put = async (dir: string, files: Record<string, string | Buffer>): Promise<void> => {
  for (const [rel, text] of Object.entries(files)) {
    await fs.mkdir(dirname(join(dir, rel)), { recursive: true })
    await fs.writeFile(join(dir, rel), text)
  }
}
let n = 0
const wsAt = (path: string): Workspace => ({ id: `w${++n}`, name: 'w', path, vaultPath: join(path, 'mem'), createdAt: '' })
const repo = async (name: string, files: Record<string, string | Buffer>, commit = true): Promise<string> => {
  const dir = join(tmp, name)
  await put(dir, files)
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'core.autocrlf', 'false')
  if (commit) {
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'x')
  }
  return dir
}
const ok = (c: Changes): Extract<Changes, { status: 'ok' }> => {
  if (c.status !== 'ok') throw new Error(c.status)
  return c
}
const short = (f: ChangedFile): string => `${f.status} ${f.from ? `${f.from} > ` : ''}${f.rel} +${f.add} -${f.del}`
const text = (d: FileDiff): string[] => (d.status === 'ok' ? d.lines.map((l: DiffLine) => `${l.t}${l.a ?? ''}:${l.b ?? ''} ${l.s}`) : [d.status])

const TEN = Array.from({ length: 10 }, (_, i) => `dòng ${i + 1}`).join('\n') + '\n'

describe('thay đổi so với HEAD', () => {
  it('sửa, thêm, xoá, đổi tên, chưa theo dõi, nhị phân; tên có dấu và [ ]', async () => {
    const dir = await repo('main', { 'app/[id].tsx': TEN, 'cũ.txt': TEN, 'gone/deep/a.txt': 'a\nb\n', 'logo.bin': Buffer.from([0, 1, 2]), 'same.txt': 'x\n', 'moved.txt': TEN.toUpperCase(), 'crlf.txt': 'x\r\ny\r\n', '.gitignore': 'tmp/\n*.log\n' })
    await put(dir, { 'app/[id].tsx': TEN.replace('dòng 5', 'dòng năm'), 'app/i.tsx': 'x\n', 'thư mục/mới.txt': 'một\nhai', 'logo.bin': Buffer.from([0, 9]), 'tmp/x': 'x', 'app/[a].log': 'x', 'added.txt': '1\n', 'crlf.txt': 'x\r\nz\r\n' })
    await fs.rm(join(dir, 'gone'), { recursive: true })
    git(dir, 'mv', 'cũ.txt', 'mới.txt')
    // Đổi tên chưa `git add` phần xoá: status thấy "thêm + xoá", diff HEAD thấy đổi tên.
    await fs.rename(join(dir, 'moved.txt'), join(dir, 'moved2.txt'))
    git(dir, 'add', 'added.txt', 'moved2.txt')
    const later = new Date(Date.now() + 9000)
    await fs.utimes(join(dir, 'same.txt'), later, later)
    const index = await fs.readFile(join(dir, '.git/index'))

    const ws = wsAt(dir)
    const c = ok(await changes(ws, ''))
    expect(c).toMatchObject({ branch: 'main', more: false })
    expect(c.files.map(short).sort()).toEqual(
      ['modified app/[id].tsx +1 -1', 'untracked app/i.tsx +1 -null', 'untracked thư mục/mới.txt +2 -null', 'modified logo.bin +null -null', 'added added.txt +1 -0', 'deleted gone/deep/a.txt +0 -2', 'renamed cũ.txt > mới.txt +0 -0', 'renamed moved.txt > moved2.txt +0 -0', 'modified crlf.txt +1 -1'].sort()
    )
    const d = (rel: string): Promise<FileDiff> => diff(ws, c.files.find((f) => f.rel === rel)!)
    expect(text(await d('app/[id].tsx'))).toEqual(['@2:2 dòng 1', ' 2:2 dòng 2', ' 3:3 dòng 3', ' 4:4 dòng 4', '-5: dòng 5', '+:5 dòng năm', ' 6:6 dòng 6', ' 7:7 dòng 7', ' 8:8 dòng 8'])
    expect(text(await d('thư mục/mới.txt'))).toEqual(['+:1 một', '+:2 hai'])
    expect(text(await d('added.txt'))).toEqual(['+:1 1'])
    expect(text(await d('gone/deep/a.txt'))).toEqual(['-1: a', '-2: b'])
    expect(text(await d('mới.txt'))).toEqual([])
    expect(text(await d('logo.bin'))).toEqual(['binary'])
    expect(text(await d('crlf.txt'))).toEqual(['@1:1 ', ' 1:1 x', '-2: y', '+:2 z'])
    expect(await diff(ws, { rel: 'không có', status: 'untracked' })).toEqual({ status: 'missing' })
    // Chỉ đọc: index của repo không bị ghi lại.
    expect((await fs.readFile(join(dir, '.git/index'))).equals(index)).toBe(true)

    // Chỉ phần dưới thư mục con, đường dẫn vẫn tính từ gốc workspace.
    expect(ok(await changes(ws, 'app')).files.map((f) => f.rel)).toEqual(['app/[id].tsx', 'app/i.tsx'])
    // Workspace nằm trong repo (gốc repo ở trên).
    const sub = wsAt(join(dir, 'app'))
    const s = ok(await changes(sub, ''))
    expect(s.files.map(short)).toEqual(['modified [id].tsx +1 -1', 'untracked i.tsx +1 -null'])
    expect(text(await diff(sub, s.files[0]))).toHaveLength(9)
    expect((await allFiles(sub, '')).files).toEqual(['[id].tsx', 'i.tsx'])
    expect((await listDir(ws, '')).map((e) => `${e.name}${e.dir ? '/' : ''}${e.ignored ? ' !' : ''}`).slice(0, 4)).toEqual(['app/', 'thư mục/', 'tmp/ !', '.gitignore'])

    expect(await listDir(ws, 'app')).toEqual([{ name: '[a].log', dir: false, ignored: true }, { name: '[id].tsx', dir: false }, { name: 'i.tsx', dir: false }])

    git(dir, 'checkout', '-q', '--detach')
    expect(ok(await changes(ws, '')).branch).toMatch(/^[0-9a-f]{7,}$/)
  })

  it('chưa có commit nào; không phải repo; không có git', async () => {
    const dir = await repo('fresh', { 'a.txt': '1\n2\n', 'b.txt': 'b\n' }, false)
    git(dir, 'add', 'a.txt')
    const ws = wsAt(dir)
    const c = ok(await changes(ws, ''))
    expect(c.branch).toBe('main')
    expect(c.files.map(short)).toEqual(['added a.txt +2 -0', 'untracked b.txt +1 -null'])
    expect(text(await diff(ws, c.files[0]))).toEqual(['+:1 1', '+:2 2'])

    await put(join(tmp, 'plain'), { 'x.txt': 'x' })
    expect(await changes(wsAt(join(tmp, 'plain')), '')).toEqual({ status: 'noRepo' })
    const path = process.env.PATH
    process.env.PATH = join(tmp, 'plain')
    try {
      expect(await changes(ws, '')).toEqual({ status: 'noGit' })
      expect((await listDir(ws, '')).map((e) => e.name)).toEqual(['a.txt', 'b.txt'])
      expect((await searchText(ws, '', '2')).hits).toEqual([{ rel: 'a.txt', line: 2, text: '2', at: 0, len: 1 }])
    } finally {
      process.env.PATH = path
    }
  })

  it('xung đột khi gộp', async () => {
    const dir = await repo('merge', { 'a.txt': 'gốc\n' })
    git(dir, 'checkout', '-qb', 'other')
    await put(dir, { 'a.txt': 'kia\n' })
    git(dir, 'commit', '-qam', 'o')
    git(dir, 'checkout', '-q', 'main')
    await put(dir, { 'a.txt': 'này\n' })
    git(dir, 'commit', '-qam', 'm')
    expect(() => git(dir, 'merge', 'other')).toThrow()
    const ws = wsAt(dir)
    const c = ok(await changes(ws, ''))
    expect(c.files).toMatchObject([{ rel: 'a.txt', status: 'conflict' }])
    expect(text(await diff(ws, c.files[0])).filter((l) => l.startsWith('+'))).toContain('+:4 kia')
  })

  it('repo lạ không chạy được chương trình qua cấu hình', async () => {
    const dir = await repo('evil', { 'a.txt': 'a\n', '.gitattributes': '*.txt filter=x=y diff=z\n' })
    const mark = join(tmp, 'ran').replaceAll('\\', '/')
    for (const k of ['filter.x=y.clean', 'filter.x=y.process', 'diff.z.textconv', 'diff.z.command', 'diff.external', 'core.fsmonitor']) git(dir, 'config', k, `sh -c "echo ${k} >> '${mark}'; cat"`)
    git(dir, 'config', 'filter.x=y.required', 'true')
    await put(dir, { 'a.txt': 'b\n' })
    // git.exe giả trong workspace: không được gọi.
    if (process.platform === 'win32') await fs.copyFile(join(process.env.SystemRoot!, 'System32', 'where.exe'), join(dir, 'git.exe'))
    const ws = wsAt(dir)
    const c = ok(await changes(ws, ''))
    expect(c.files.find((f) => f.rel === 'a.txt')).toMatchObject({ status: 'modified', add: 1, del: 1 })
    expect(text(await diff(ws, { rel: 'a.txt', status: 'modified' }))).toEqual(['@1:1 ', '-1: a', '+:1 b'])
    expect(() => statSync(mark)).toThrow()
  })

  it('repo lạ không chạy được chương trình qua phần mở rộng của Git LFS', async () => {
    const dir = await repo('evil-lfs', { 'a.bin': 'a\n', 'b.dat': 'a\n' })
    const mark = join(tmp, 'ran-lfs').replaceAll('\\', '/')
    git(dir, 'config', 'lfs.extension.x.clean', `sh -c "echo x >> '${mark}'; cat"`)
    git(dir, 'config', 'lfs.extension.x.smudge', 'cat')
    git(dir, 'config', 'lfs.extension.x.priority', '0')
    // Bộ lọc tên khác nhưng gọi đúng lệnh chuẩn của git-lfs: vẫn chạy phần mở rộng.
    git(dir, 'config', 'filter.foo.clean', 'git-lfs clean -- %f')
    await put(dir, { '.gitattributes': '*.bin filter=lfs\n*.dat filter=foo\n', 'a.bin': 'bb\n', 'b.dat': 'bb\n' })
    const ws = wsAt(dir)
    const c = ok(await changes(ws, ''))
    for (const rel of ['a.bin', 'b.dat']) {
      expect(c.files.find((f) => f.rel === rel)).toMatchObject({ status: 'modified', add: 1, del: 1 })
      expect(text(await diff(ws, { rel, status: 'modified' }))).toEqual(['@1:1 ', '-1: a', '+:1 bb'])
    }
    expect(() => statSync(mark)).toThrow()
  })
})

describe('đường dẫn ra ngoài workspace', () => {
  it('trong repo git: không đi theo junction ra ngoài hay vòng lại thư mục cha', async () => {
    const dir = await repo('linked', { 'src/a.txt': 'kim ở trong\n' })
    await put(tmp, { 'far/deep/o.txt': 'kim ở ngoài\n' })
    await put(dir, { 'src/new.txt': 'kim mới\n' })
    await fs.symlink(join(tmp, 'far'), join(dir, 'link'), 'junction')
    await fs.symlink(dir, join(dir, 'src', 'loop'), 'junction')
    const ws = wsAt(dir)
    expect(await allFiles(ws, '')).toEqual({ files: ['src/a.txt', 'src/new.txt'], more: false })
    expect((await searchText(ws, '', 'kim')).hits.map((h) => h.rel)).toEqual(['src/a.txt', 'src/new.txt'])
    expect(ok(await changes(ws, '')).files.map((f) => f.rel)).toEqual(['src/new.txt'])
    // Đứng ở thư mục con: đường dẫn git trả về tính từ đó.
    expect((await searchText(ws, 'src', 'kim')).hits.map((h) => h.rel)).toEqual(['src/a.txt', 'src/new.txt'])
    expect(ok(await changes(ws, 'src')).files.map((f) => f.rel)).toEqual(['src/new.txt'])
  })

  it('chặn .., tuyệt đối, junction', async () => {
    const dir = join(tmp, 'jail')
    await put(tmp, { 'outside/secret.txt': 'bí mật' })
    await put(dir, { 'in/a.txt': 'a' })
    await fs.symlink(join(tmp, 'outside'), join(dir, 'link'), 'junction')
    await fs.symlink(join(dir, 'in'), join(dir, 'inner'), 'junction')
    const ws = wsAt(dir)
    for (const p of ['..', '../outside', 'in/../../outside', join(tmp, 'outside'), 'link']) {
      await expect(listDir(ws, p)).rejects.toMatchObject({ code: 'OUTSIDE' })
      await expect(allFiles(ws, p)).rejects.toMatchObject({ code: 'OUTSIDE' })
      await expect(searchText(ws, p, 'mật')).rejects.toMatchObject({ code: 'OUTSIDE' })
      await expect(changes(ws, p)).rejects.toMatchObject({ code: 'OUTSIDE' })
      for (const status of ['untracked', 'modified'] as const) await expect(diff(ws, { rel: `${p}/secret.txt`, status })).rejects.toMatchObject({ code: 'OUTSIDE' })
      await expect(diff(ws, { rel: 'a', from: `${p}/secret.txt`, status: 'renamed' })).rejects.toMatchObject({ code: 'OUTSIDE' })
    }
    // Junction trỏ ra ngoài không hiện; trỏ vào trong thì hiện nhưng không duyệt hai lần.
    expect((await listDir(ws, '')).map((e) => e.name)).toEqual(['in', 'inner'])
    expect((await allFiles(ws, '')).files).toEqual(['in/a.txt'])
    expect((await searchText(ws, '', 'mật')).hits).toEqual([])
    expect(await listDir(ws, 'khong-co')).toEqual([])
  })
})

describe('tìm theo tên và nội dung', () => {
  it('trong repo: file mới, repo lồng, bỏ file bị ignore; tiếng Việt và tiếng Anh không phân biệt hoa thường', async () => {
    const dir = await repo('search', { 'src/a.ts': '// ĐƯỜNG dẫn\nconst Hello = "đường"\n', '.gitignore': 'out/\n', 'del.txt': 'hello' })
    await repo('search/nested', { 'b.ts': 'hello from nested\n' })
    await put(dir, { 'mới.md': `${'x'.repeat(500)}Xin Đường nhé${'y'.repeat(500)}\n`, 'out/c.ts': 'hello', 'node_modules/p/i.js': 'hello', 'many.txt': 'hello\n'.repeat(30), 'bin.dat': Buffer.from('\0hello') })
    await fs.rm(join(dir, 'del.txt'))
    const ws = wsAt(dir)
    expect((await allFiles(ws, '')).files).toEqual(['.gitignore', 'bin.dat', 'many.txt', 'mới.md', 'nested/b.ts', 'src/a.ts'])
    expect((await allFiles(ws, 'src')).files).toEqual(['src/a.ts'])

    const vi = await searchText(ws, '', 'đường')
    expect(vi.hits.map((h) => [h.rel, h.line, h.text.slice(h.at, h.at + h.len)])).toEqual([['mới.md', 1, 'Đường'], ['src/a.ts', 1, 'ĐƯỜNG'], ['src/a.ts', 2, 'đường']])
    expect(vi.hits[0].text.length).toBeLessThan(250)
    const en = await searchText(ws, '', 'HELLO')
    expect(en.more).toBe(true)
    expect(en.hits.filter((h) => h.rel === 'many.txt')).toHaveLength(20)
    expect(en.hits.filter((h) => h.rel !== 'many.txt').map((h) => `${h.rel}:${h.line}:${h.at}`)).toEqual(['src/a.ts:2:6', 'nested/b.ts:1:0'])
    // Không phải regex, không phải tuỳ chọn của git.
    expect((await searchText(ws, '', '--help')).hits).toEqual([])
    expect((await searchText(ws, '', 'H.llo')).hits).toEqual([])
    expect((await searchText(ws, 'src', 'const')).hits.map((h) => h.rel)).toEqual(['src/a.ts'])

    // Lượt mới thay lượt cũ.
    const [old, now] = await Promise.all([searchText(ws, '', 'hello'), searchText(ws, '', 'đường')])
    expect(old.hits.length).toBeLessThan(23)
    expect(now.hits).toHaveLength(3)
  })

  it('file một dòng rất dài: không treo tiến trình, vẫn đúng chỗ khớp', async () => {
    const big = Buffer.alloc(40 * 1024 * 1024, 'x')
    const dir = await repo('oneline', { 'big.json': Buffer.concat([big, Buffer.from('é Kim đây'), Buffer.from('y'.repeat(5000)), Buffer.from('\nkim ngắn\n')]) }, false)
    const ws = wsAt(dir)
    await allFiles(ws, '')
    let last = performance.now()
    let stall = 0
    const beat = (): void => {
      stall = Math.max(stall, performance.now() - last)
      last = performance.now()
    }
    const timer = setInterval(beat, 5)
    const { hits } = await searchText(ws, '', 'kim')
    beat()
    clearInterval(timer)
    expect(hits.map((h) => [h.line, h.text.slice(h.at, h.at + h.len)])).toEqual([[1, 'Kim'], [2, 'kim']])
    expect(hits[0].text).toMatch(/^…x{58}é Kim đâyy+…$/)
    // Bản cũ nối lại cả dòng ở mỗi khúc: treo vài giây.
    expect(stall).toBeLessThan(1000)
  }, 30_000)

  it('ngoài repo: duyệt thư mục, repo con theo .gitignore của nó', async () => {
    const dir = join(tmp, 'loose')
    await put(dir, { 'ghi chú.md': 'a\nXin ĐƯỜNG (đi)\nđường', 'node_modules/x.js': 'đường' })
    await repo('loose/site', { 'i.html': '<p>đường</p>', '.gitignore': 'secret/\n' })
    await put(dir, { 'site/secret/k': 'đường' })
    const ws = wsAt(dir)
    expect((await allFiles(ws, '')).files).toEqual(['ghi chú.md', 'site/.gitignore', 'site/i.html'])
    expect((await searchText(ws, '', 'đường')).hits).toEqual([
      { rel: 'site/i.html', line: 1, text: '<p>đường</p>', at: 3, len: 5 },
      { rel: 'ghi chú.md', line: 2, text: 'Xin ĐƯỜNG (đi)', at: 4, len: 5 },
      { rel: 'ghi chú.md', line: 3, text: 'đường', at: 0, len: 5 }
    ])
    expect((await searchText(ws, '', '(ĐI)')).hits).toHaveLength(1)
  })
})

describe('parseDiff', () => {
  it('dòng nội dung trông như đầu diff, chữ của hàm, "No newline", cắt khi quá dài', () => {
    const d = parseDiff('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@ function f() {\n--- a/y\n+++ b/y\n @@ -1 +1 @@\n\\ No newline at end of file\n')
    expect(text(d)).toEqual(['@1:1 function f() {', '-1: -- a/y', '+:1 ++ b/y', ' 2:2 @@ -1 +1 @@'])
    const big = parseDiff(`@@ -0,0 +1,6000 @@\n${'+a\n'.repeat(6000)}`)
    expect(big).toMatchObject({ status: 'ok', truncated: true })
    expect(text(big)).toHaveLength(5000)
  })
})
