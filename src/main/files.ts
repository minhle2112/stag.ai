// Khung bên (Files, Changes): đọc cây file, tìm theo tên / nội dung, thay đổi git chưa commit. Kiểu ở shared/files.ts,
// mọi đường dẫn vào / ra tính từ gốc workspace. Chỉ ĐỌC: không lệnh git nào ở đây ghi index hay giữ khoá, để agent đang
// chạy git không vướng; và repo lạ không chạy được chương trình qua cấu hình của nó (xem SAFE và filterGuard).
import { spawn } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import type { ChangedFile, Changes, ChangeStatus, DiffLine, DirEntry, FileDiff, FileList, TextHit, TextHits } from '@shared/files'
import type { Workspace } from '@shared/types'
import { isDir, isInside, realPathInside, relSlash } from './fsutil'

const MAX_FILES = 50_000
const LIST_TTL_MS = 3000
const MAX_HITS = 500
const MAX_HITS_PER_FILE = 20
const MAX_QUERY = 500
/** Dòng khớp dài hơn chừng này thì cắt quanh chỗ khớp. */
const HIT_TEXT = 240
/** Số byte giữ trước / sau chỗ khớp khi đọc git grep: dư cho HIT_TEXT ký tự và cả câu tìm dài nhất. */
const GREP_BEFORE = 1024
const GREP_AFTER = 4096
const SEARCH_TIMEOUT_MS = 20_000
/** Quét bằng JS: bỏ file lớn hơn chừng này. */
const SCAN_BYTES = 2 * 1024 * 1024
const MAX_CHANGES = 2000
/** File chưa theo dõi lớn hơn chừng này thì không đếm dòng. */
const COUNT_BYTES = 1024 * 1024
const MAX_DIFF_LINES = 5000
const DIFF_BYTES = 8 * 1024 * 1024
/** Dòng diff dài hơn (file nén một dòng) thì cắt, để không đẩy vài MB chữ sang giao diện. */
const DIFF_LINE = 2000
/** Thư mục bỏ qua khi duyệt ngoài git. */
const SKIP = new Set(['.git', 'node_modules', '.stag', '.sessions', '__pycache__', '.venv', 'venv', 'dist', 'build', 'coverage', '.next', '.nuxt', '.turbo', '.cache', '.parcel-cache', '.gradle'])

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare
const slash = (a: string, b: string): string => (a ? `${a}/${b}` : b)
const isBinary = (buf: Buffer): boolean => buf.subarray(0, 8000).includes(0)
const names = (out: Buffer): string[] => out.toString('utf8').split('\0').filter(Boolean)

/** Thư mục thật của `rel`; null = không có (vừa bị xoá). Ra ngoài workspace → ném lỗi. */
async function dirOf(ws: Workspace, rel: string): Promise<string | null> {
  try {
    const p = await realPathInside(ws.path, rel)
    return (await isDir(p)) ? p : null
  } catch (e) {
    if (['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) return null
    throw e
  }
}

/** Chạy `fn` cho từng mục, tối đa `n` việc cùng lúc. */
async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++])
    })
  )
}

// ---------------------------------------------------------------- git

class NoGit extends Error {}

let found: { path: string; exe: string; bins: string[] } | null = null

/**
 * git.exe theo đường dẫn tuyệt đối: để Windows tự tìm "git" thì nó tìm ở thư mục đang đứng TRƯỚC, repo lạ chỉ cần để sẵn
 * một git.exe là được chạy. `Git\cmd\git.exe` là vỏ bọc, giết nó thì git thật vẫn chạy tiếp → gọi thẳng git thật.
 */
function findGit(): { exe: string; bins: string[] } {
  const path = process.env.PATH ?? ''
  if (found?.path === path) return found
  const win = process.platform === 'win32'
  for (const raw of path.split(delimiter)) {
    const dir = raw.replace(/^"|"$/g, '')
    if (!isAbsolute(dir)) continue
    const exe = join(dir, win ? 'git.exe' : 'git')
    if (!existsSync(exe)) continue
    found = { path, exe, bins: [] }
    if (win && /^(cmd|bin)$/i.test(basename(dir)))
      for (const arch of ['mingw64', 'clangarm64', 'ucrt64', 'mingw32']) {
        const bin = join(dirname(dir), arch, 'bin')
        if (!existsSync(join(bin, 'git.exe'))) continue
        found = { path, exe: join(bin, 'git.exe'), bins: [bin, join(dirname(dir), 'usr', 'bin')] }
        break
      }
    return found
  }
  throw new NoGit('git not found')
}

/** Tên có `[` `*` (vd. `[id].tsx`) là tên thật, không phải mẫu. */
const LITERAL = '--literal-pathspecs'
const SAFE = [
  '--no-pager',
  '--no-optional-locks',
  ...['core.quotepath=false', 'color.ui=false', 'core.fsmonitor=false', 'core.hooksPath=/dev/null', 'diff.autoRefreshIndex=false', 'grep.fullName=false'].flatMap((c) => ['-c', c])
]

interface GitOptions {
  env?: Record<string, string>
  input?: string
  max?: number
  timeout?: number
  signal?: AbortSignal
  /** Nhận từng khúc thay vì gom lại; trả false = đủ rồi, dừng git. */
  onData?: (b: Buffer) => boolean
}

/** `cut`: bị dừng giữa chừng (quá lớn, quá giờ, bị huỷ) nên `out` có thể thiếu. */
interface GitResult {
  code: number | null
  out: Buffer
  cut: boolean
}

function git(cwd: string, args: string[], o: GitOptions = {}): Promise<GitResult> {
  const { exe, bins } = findGit()
  const env: NodeJS.ProcessEnv = {}
  // GIT_DIR, GIT_INDEX_FILE… thừa hưởng từ nơi mở app sẽ trỏ sang repo khác.
  for (const k in process.env) if (!/^(GIT_|LC_ALL$|PATH$)/i.test(k)) env[k] = process.env[k]
  env.PATH = [...bins, process.env.PATH ?? ''].join(delimiter)
  Object.assign(env, { LC_ALL: 'C.UTF-8', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' }, o.env)
  return new Promise((done, fail) => {
    if (o.signal?.aborted) return done({ code: null, out: Buffer.alloc(0), cut: true })
    const p = spawn(exe, [...SAFE, ...args], { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    const chunks: Buffer[] = []
    let size = 0
    let over = false
    const finish = (code: number | null, cut: boolean): void => {
      if (over) return
      over = true
      clearTimeout(timer)
      o.signal?.removeEventListener('abort', stop)
      done({ code, out: Buffer.concat(chunks), cut })
    }
    const stop = (): void => {
      p.kill()
      p.stdout.destroy()
      finish(null, true)
    }
    const timer = setTimeout(stop, o.timeout ?? 20_000)
    o.signal?.addEventListener('abort', stop)
    p.stdout.on('data', (b: Buffer) => {
      if (over) return
      if (o.onData) {
        if (!o.onData(b)) stop()
        return
      }
      chunks.push(b)
      size += b.length
      if (size > (o.max ?? 64 * 1024 * 1024)) stop()
    })
    p.on('error', (e) => {
      if (over) return
      over = true
      clearTimeout(timer)
      o.signal?.removeEventListener('abort', stop)
      fail(e)
    })
    p.on('close', (code) => finish(code, false))
    p.stdin.on('error', () => {}) // git thoát trước khi đọc hết
    p.stdin.end(o.input ?? '')
  })
}

/** Gốc repo chứa thư mục `dir` (đường dẫn thật); null = không nằm trong cây làm việc của repo nào / không có git. */
async function repoTop(dir: string): Promise<string | null> {
  const r = await git(dir, ['rev-parse', '--is-inside-work-tree', '--show-prefix'])
  const [inside, prefix = ''] = r.out.toString('utf8').split('\n')
  if (r.code !== 0 || inside !== 'true') return null
  // Đếm cấp thay vì lấy --show-toplevel: git có thể in đường dẫn kiểu khác (ổ subst, tên ngắn 8.3).
  return resolve(dir, ...prefix.split('/').slice(1).map(() => '..'))
}

const LFS = /^git-lfs (clean -- %f|smudge -- %f|filter-process)$/

/**
 * Cấu hình của chính repo có thể đặt filter.<tên>.clean / process: `git status` và `git diff` sẽ chạy lệnh đó khi so
 * file. Đè các filter này thành rỗng (trừ Git LFS); filter người dùng đặt ở cấu hình máy thì giữ. Repo đặt
 * lfs.extension.* thì chính git-lfs chạy lệnh trong đó: khi ấy đè mọi filter gọi git-lfs, kể cả filter lfs của máy.
 */
async function filterGuard(dir: string): Promise<Record<string, string>> {
  const r = await git(dir, ['config', '--includes', '--show-scope', '-z', '--get-regexp', '^(filter\\..*\\.(clean|smudge|process|required)|lfs\\..*)$'])
  const parts = r.out.toString('utf8').split('\0')
  const bad = new Set<string>()
  const lfs = new Set(['filter.lfs'])
  let extended = false
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [key, ...value] = parts[i + 1].split('\n')
    const own = /^(local|worktree)$/.test(parts[i])
    if (/^lfs\./i.test(key)) extended ||= own && /^lfs\.extension\./i.test(key)
    else if (key.endsWith('.required')) continue
    else if (LFS.test(value.join('\n'))) lfs.add(key.slice(0, key.lastIndexOf('.')))
    else if (own) bad.add(key.slice(0, key.lastIndexOf('.')))
  }
  if (extended) for (const f of lfs) bad.add(f)
  const env: Record<string, string> = {}
  let n = 0
  for (const f of bad)
    for (const [k, v] of [['clean', ''], ['smudge', ''], ['process', ''], ['required', 'false']]) {
      env[`GIT_CONFIG_KEY_${n}`] = `${f}.${k}`
      env[`GIT_CONFIG_VALUE_${n++}`] = v
    }
  return n ? { ...env, GIT_CONFIG_COUNT: String(n) } : {}
}

/** Mốc để so: HEAD, hoặc cây rỗng khi repo chưa có commit nào. */
async function baseline(dir: string): Promise<{ rev: string; sha: string | null }> {
  const head = await git(dir, ['rev-parse', '-q', '--verify', '--short', 'HEAD'])
  if (head.code === 0) return { rev: 'HEAD', sha: head.out.toString().trim() }
  return { rev: (await git(dir, ['hash-object', '-t', 'tree', '--stdin'])).out.toString().trim(), sha: null }
}

const DIFF = ['--no-ext-diff', '--no-textconv', '--no-relative', '--no-color', '--submodule=short', '--ignore-submodules=dirty']

// ---------------------------------------------------------------- Cây file

/** Các mục của một thư mục: thư mục trước, theo tên. Ẩn .git và link trỏ ra ngoài workspace (mở cũng bị chặn). */
export async function listDir(ws: Workspace, dir: string): Promise<DirEntry[]> {
  const full = await dirOf(ws, dir)
  if (!full) return []
  const root = await realPathInside(ws.path, '')
  const out: DirEntry[] = []
  await pool(await fs.readdir(full, { withFileTypes: true }), 16, async (d) => {
    if (d.name.toLowerCase() === '.git') return
    let folder = d.isDirectory()
    if (d.isSymbolicLink()) {
      const real = await fs.realpath(join(full, d.name)).catch(() => null)
      if (!real || !isInside(root, real)) return
      folder = await isDir(real)
    }
    out.push({ name: d.name, dir: folder })
  })
  const ignored = new Set(out.length ? await ignoredNames(full, out.map((e) => e.name)) : [])
  for (const e of out) if (ignored.has(e.name) || (e.dir && e.name === 'node_modules')) e.ignored = true
  return out.sort((a, b) => Number(b.dir) - Number(a.dir) || byName(a.name, b.name))
}

async function ignoredNames(dir: string, list: string[]): Promise<string[]> {
  try {
    // './': tên bắt đầu bằng ':' không bị hiểu là cú pháp của git (lệnh này không nhận --literal-pathspecs).
    const r = await git(dir, ['check-ignore', '--stdin', '-z'], { input: list.map((x) => `./${x}\0`).join(''), timeout: 5000 })
    return names(r.out).map((x) => x.slice(2))
  } catch {
    return [] // không có git: chỉ liệt kê
  }
}

/** Symlink / junction tới thư mục: `dirs` = link ngoài cùng, `under` = đường dẫn nằm dưới một link. */
interface Links {
  dirs: string[]
  under: (rel: string) => boolean
}

/**
 * Git trên Windows đi xuyên qua junction (ra ngoài workspace, hoặc vòng lại chính nó): tìm các link trong thư mục cha
 * của `files` (tính từ `dir`). Hỏi lstat chứ không so realpath: hoa / thường trong index lệch với đĩa sẽ mất file thật.
 */
async function findLinks(dir: string, files: string[]): Promise<Links> {
  const parents = new Set<string>()
  for (const f of files) for (let i = f.lastIndexOf('/'); i > 0 && !parents.has(f.slice(0, i)); i = f.lastIndexOf('/', i - 1)) parents.add(f.slice(0, i))
  const levels: string[][] = []
  for (const p of parents) (levels[p.split('/').length] ??= []).push(p)
  const linked = new Set<string>()
  const under = (rel: string): boolean => {
    if (linked.size) for (let i = rel.indexOf('/'); i !== -1; i = rel.indexOf('/', i + 1)) if (linked.has(rel.slice(0, i))) return true
    return false
  }
  // Từ ngoài vào trong: đã là link thì không hỏi các thư mục bên dưới.
  for (const level of levels)
    await pool((level ?? []).filter((p) => !under(p)), 16, async (p) => {
      if (await fs.lstat(join(dir, p)).then((s) => s.isSymbolicLink(), () => false)) linked.add(p)
    })
  return { dirs: [...linked], under }
}

/** Danh sách file dưới một thư mục, kèm chỗ để tìm nội dung: repo (git grep) và file lẻ ngoài repo (quét bằng JS). */
interface Listing {
  root: string
  files: string[]
  repos: { dir: string; links: Links }[]
  loose: string[]
  more: boolean
}

const listings = new Map<string, Promise<Listing | null>>()

/** Danh sách dùng chung trong vài giây: gõ từng chữ ở ô tìm không chạy lại git. */
function listing(ws: Workspace, base: string): Promise<Listing | null> {
  const key = `${ws.id}\0${ws.path}\0${base}`
  const old = listings.get(key)
  if (old) return old
  const p = collect(ws, base)
  listings.set(key, p)
  const drop = (): void => void listings.delete(key)
  p.then(() => setTimeout(drop, LIST_TTL_MS).unref(), drop)
  return p
}

async function collect(ws: Workspace, base: string): Promise<Listing | null> {
  const start = await dirOf(ws, base)
  if (!start) return null
  const root = await realPathInside(ws.path, '')
  const out: Listing = { root, files: [], repos: [], loose: [], more: false }
  const seen = new Set<string>()
  const add = (full: string, loose: boolean): boolean => {
    const rel = relSlash(root, full)
    if (seen.has(rel)) return true
    if (seen.size >= MAX_FILES) return !(out.more = true)
    seen.add(rel)
    if (loose) out.loose.push(rel)
    return true
  }

  /** File git biết + file mới chưa bị bỏ qua; repo lồng bên trong (submodule, repo chưa theo dõi) thì đọc tiếp. */
  const fromGit = async (dir: string, top: string): Promise<void> => {
    if (out.repos.some((r) => r.dir === dir)) return
    const repo = { dir, links: { dirs: [], under: () => false } as Links }
    out.repos.push(repo)
    const [all, gone, modules] = await Promise.all([
      git(dir, ['ls-files', '-co', '--exclude-standard', '-z']),
      git(dir, ['ls-files', '-d', '-z']),
      fs.readFile(join(top, '.gitmodules'), 'utf8').catch(() => '')
    ])
    if (all.cut) out.more = true
    const deleted = new Set(names(gone.out))
    const subs = new Set([...modules.matchAll(/^\s*path\s*=\s*"?(.+?)"?\s*$/gm)].map((m) => resolve(top, m[1])))
    const nested: string[] = []
    let list = names(all.out)
    // Bị cắt giữa chừng: tên cuối có thể dở dang.
    if (all.cut) list.pop()
    list = list.filter((f) => !deleted.has(f) && !/(^|\/)node_modules\//.test(f))
    repo.links = await findLinks(dir, list)
    for (const f of list) {
      if (repo.links.under(f)) continue
      const full = join(dir, f)
      if (f.endsWith('/') || (subs.size && subs.has(full))) nested.push(resolve(full))
      else if (!add(full, false)) return
    }
    for (const d of nested) {
      if (out.more) return
      const real = await fs.realpath(d).catch(() => null)
      if (real === d && (await repoTop(d)) === d) await fromGit(d, d)
    }
  }

  /** Ngoài git: duyệt thư mục, không đi theo symlink / junction; gặp repo thì để git liệt kê. */
  const walk = async (dir: string, useGit: boolean): Promise<void> => {
    const queue = [dir]
    for (let d = queue.shift(); d !== undefined && !out.more; d = queue.shift()) {
      const items = await fs.readdir(d, { withFileTypes: true }).catch(() => [])
      if (useGit && d !== dir && items.some((x) => x.name === '.git') && (await repoTop(d)) === d) {
        await fromGit(d, d)
        continue
      }
      for (const x of items) {
        if (x.isDirectory()) {
          if (!SKIP.has(x.name.toLowerCase())) queue.push(join(d, x.name))
        } else if (x.isFile() && !add(join(d, x.name), true)) return
      }
    }
  }

  try {
    const top = await repoTop(start)
    // Thư mục bị repo ngoài bỏ qua (vd. repo dotfiles ở thư mục người dùng): git không liệt kê gì ở đó.
    if (top && (top === start || (await git(start, ['check-ignore', '-q', '.'])).code !== 0)) await fromGit(start, top)
    else await walk(start, true)
  } catch (e) {
    if (!(e instanceof NoGit)) throw e
    await walk(start, false)
  }
  out.files = [...seen].sort()
  return out
}

/** Mọi file dưới `base`, để lọc theo tên. */
export async function allFiles(ws: Workspace, base: string): Promise<FileList> {
  const l = await listing(ws, base)
  return { files: l?.files ?? [], more: !!l?.more }
}

// ---------------------------------------------------------------- Tìm trong nội dung

/** Lượt tìm đang chạy theo workspace: lượt mới dừng lượt cũ. */
const searches = new Map<string, AbortController>()

/** Tìm chữ thường (không phải regex), không phân biệt hoa thường. Hết giờ / bị lượt mới thay: trả phần đã có. */
export async function searchText(ws: Workspace, base: string, query: string): Promise<TextHits> {
  searches.get(ws.id)?.abort()
  // git grep coi mỗi dòng là một mẫu riêng: chỉ lấy dòng đầu.
  const q = query.split(/[\r\n\0]/)[0].slice(0, MAX_QUERY)
  if (!q.trim()) return { hits: [], more: false }
  const ctl = new AbortController()
  searches.set(ws.id, ctl)
  const timer = setTimeout(() => ctl.abort(), SEARCH_TIMEOUT_MS)
  try {
    const l = await listing(ws, base)
    if (!l) return { hits: [], more: false }
    const hits = new Hits(q)
    for (const { dir, links } of l.repos) {
      if (hits.full || ctl.signal.aborted) break
      const rel = relSlash(l.root, dir)
      if (!(await grepRepo(dir, rel, q, links, hits, ctl.signal))) await scan(l.root, l.files.filter((f) => !rel || f.startsWith(`${rel}/`)), hits, ctl.signal)
    }
    await scan(l.root, l.loose, hits, ctl.signal)
    return { hits: hits.list, more: hits.more || ctl.signal.aborted }
  } finally {
    clearTimeout(timer)
    if (searches.get(ws.id) === ctl) searches.delete(ws.id)
  }
}

/** Gom kết quả: giới hạn tổng và mỗi file, cắt dòng dài quanh chỗ khớp. */
class Hits {
  list: TextHit[] = []
  more = false
  /** Đã quá giới hạn tổng: dừng tìm. */
  full = false
  private seen = new Set<string>()
  private perFile = new Map<string, number>()
  readonly re: RegExp
  constructor(private q: string) {
    // Cờ `u` để hoa / thường tiếng Việt khớp nhau mà vị trí vẫn đúng (đổi cả dòng sang chữ thường có thể lệch độ dài).
    this.re = new RegExp(q.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), 'giu')
  }

  /** false = file này (hoặc cả lượt tìm) đã đủ. */
  add(rel: string, line: number, raw: string, at: number): boolean {
    const id = `${line}:${rel}`
    if (this.seen.has(id)) return true
    const n = this.perFile.get(rel) ?? 0
    if (n >= MAX_HITS_PER_FILE || this.list.length >= MAX_HITS) {
      this.more = true
      if (this.list.length >= MAX_HITS) this.full = true
      return false
    }
    this.seen.add(id)
    this.perFile.set(rel, n + 1)
    this.re.lastIndex = at
    const m = this.re.exec(raw)
    const len = m?.index === at ? m[0].length : this.q.length
    this.list.push({ rel, line, ...clipHit(raw.replace(/\r$/, ''), at, len) })
    return true
  }
}

function clipHit(text: string, at: number, len: number): { text: string; at: number; len: number } {
  if (text.length <= HIT_TEXT) return { text, at, len }
  let from = Math.max(0, at - 60)
  let to = Math.min(text.length, from + HIT_TEXT)
  // Không cắt đôi một ký tự hai mã (emoji).
  if (/[\uDC00-\uDFFF]/.test(text[from])) from++
  if (to < text.length && /[\uDC00-\uDFFF]/.test(text[to])) to--
  const head = from > 0 ? '…' : ''
  return { text: head + text.slice(from, to) + (to < text.length ? '…' : ''), at: at - from + head.length, len: Math.min(len, to - at) }
}

/** `git grep` trong một repo (cả file mới). false = git không tìm được (bản quá cũ, repo hỏng): bên gọi tự quét. */
async function grepRepo(dir: string, prefix: string, q: string, links: Links, hits: Hits, signal: AbortSignal): Promise<boolean> {
  // Mỗi dòng: <file>\0<số dòng>\0<cột theo byte, từ 1>\0<chữ>\n
  // Dòng có thể dài hàng chục MB (file nén một dòng): chỉ giữ đoạn chữ quanh chỗ khớp, không gom cả dòng.
  let row: { file: string; line: number; col: number } | null = null
  /** Chưa đọc hết phần đầu dòng: phần đầu còn dở. Rồi: đoạn chữ được giữ. */
  let kept: Buffer = Buffer.alloc(0)
  /** Số byte chữ của dòng đã đi qua. */
  let pos = 0
  const take = (b: Buffer): void => {
    if (!row) {
      kept = kept.length ? Buffer.concat([kept, b]) : b
      const a = kept.indexOf(0)
      const c = kept.indexOf(0, a + 1)
      const d = kept.indexOf(0, c + 1)
      if (a <= 0 || c < 0 || d < 0) return
      row = { file: kept.subarray(0, a).toString('utf8'), line: Number(kept.subarray(a + 1, c).toString()), col: Number(kept.subarray(c + 1, d).toString()) - 1 }
      b = kept.subarray(d + 1)
      kept = b.subarray(0, 0)
      pos = 0
    }
    const near = b.subarray(Math.max(0, row.col - GREP_BEFORE - pos), Math.max(0, row.col + GREP_AFTER - pos))
    if (near.length) kept = kept.length ? Buffer.concat([kept, near]) : near
    pos += b.length
  }
  const onData = (b: Buffer): boolean => {
    let start = 0
    for (let nl = b.indexOf(10); nl !== -1; nl = b.indexOf(10, start)) {
      take(b.subarray(start, nl))
      start = nl + 1
      if (row && !links.under(row.file)) hits.add(slash(prefix, row.file), row.line, kept.toString('utf8'), kept.subarray(0, Math.min(row.col, GREP_BEFORE)).toString('utf8').length)
      row = null
      kept = b.subarray(0, 0)
      if (hits.full) return false
    }
    if (start < b.length) take(b.subarray(start))
    return true
  }
  const args = ['grep', '-n', '-I', '-F', '-i', '--untracked', '--no-recurse-submodules', '--no-color', '--column', '-z', '-e', q, '--', '.', ':(exclude,glob)**/node_modules/**']
  // Để git khỏi đọc qua link; quá nhiều thì dòng lệnh không chứa hết, phần còn lại đã lọc ở onData.
  args.push(...links.dirs.slice(0, 50).map((d) => `:(exclude,literal)${d}`))
  const r = await git(dir, args, { signal, onData, timeout: SEARCH_TIMEOUT_MS })
  // Hết giờ khi chưa đủ kết quả.
  if (r.cut && !hits.full) hits.more = true
  return r.cut || r.code === 0 || r.code === 1
}

async function scan(root: string, files: string[], hits: Hits, signal: AbortSignal): Promise<void> {
  // Từng lô: đọc song song nhưng kết quả giữ thứ tự file.
  for (let i = 0; i < files.length && !hits.full && !signal.aborted; i += 16) {
    const batch = files.slice(i, i + 16)
    const texts = await Promise.all(batch.map((f) => readForScan(join(root, f))))
    texts.forEach((text, k) => {
      if (text) scanText(batch[k], text, hits)
    })
  }
}

async function readForScan(file: string): Promise<string | null> {
  try {
    if ((await fs.stat(file)).size > SCAN_BYTES) return null
    const buf = await fs.readFile(file)
    return isBinary(buf) ? null : buf.toString('utf8')
  } catch {
    return null // vừa bị xoá / không đọc được
  }
}

function scanText(rel: string, text: string, hits: Hits): void {
  const re = new RegExp(hits.re.source, hits.re.flags)
  let line = 1
  let counted = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    for (let nl = text.indexOf('\n', counted); nl !== -1 && nl < m.index; nl = text.indexOf('\n', counted)) {
      line++
      counted = nl + 1
    }
    const nl = text.indexOf('\n', m.index)
    const end = nl === -1 ? text.length : nl
    if (!hits.add(rel, line, text.slice(counted, end), m.index - counted)) return
    // Mỗi dòng một kết quả, như git grep.
    re.lastIndex = end + 1
  }
}

// ---------------------------------------------------------------- Thay đổi chưa commit

const pending = new Map<string, Promise<Changes>>()

/** Thay đổi chưa commit của repo chứa `base`, chỉ phần dưới `base`. Gọi chồng lên nhau thì dùng chung một lượt. */
export function changes(ws: Workspace, base: string): Promise<Changes> {
  const key = `${ws.id}\0${ws.path}\0${base}`
  let p = pending.get(key)
  if (!p) {
    p = readChanges(ws, base).finally(() => pending.delete(key))
    pending.set(key, p)
  }
  return p
}

async function readChanges(ws: Workspace, base: string): Promise<Changes> {
  const dir = await dirOf(ws, base)
  if (!dir) return { status: 'noRepo' }
  try {
    const top = await repoTop(dir)
    if (!top) return { status: 'noRepo' }
    const root = await realPathInside(ws.path, '')
    const [env, { rev, sha }, name] = await Promise.all([filterGuard(dir), baseline(dir), git(dir, ['symbolic-ref', '-q', '--short', 'HEAD'])])
    const status = (untracked: string): Promise<GitResult> =>
      git(dir, [LITERAL, 'status', '--porcelain=v1', '-z', `--untracked-files=${untracked}`, '--find-renames', '--ignore-submodules=dirty', '--', '.'], { env })
    const [first, stat] = await Promise.all([status('all'), git(dir, [LITERAL, 'diff', ...DIFF, '--numstat', '-z', '-M', rev, '--', '.'], { env })])
    // Quá nhiều file mới (vd. node_modules chưa bị bỏ qua): ít nhất vẫn hiện file git đang theo dõi.
    const st = first.cut && !first.out.length ? await status('no') : first
    const all = mergeStats(parseStatus(st.out, st.cut), parseNumstat(stat.out))

    let files: ChangedFile[] = []
    for (const f of all) {
      const full = resolve(top, f.rel)
      if (!isInside(root, full)) continue
      const from = f.from === undefined ? undefined : resolve(top, f.from)
      files.push({ ...f, rel: relSlash(root, full), from: from && isInside(root, from) ? relSlash(root, from) : undefined })
    }
    const links = await findLinks(root, files.filter((f) => f.status === 'untracked').map((f) => f.rel))
    files = files.filter((f) => f.status !== 'untracked' || !links.under(f.rel))
    files.sort((a, b) => byName(a.rel, b.rel))
    const shown = files.slice(0, MAX_CHANGES)
    await pool(shown.filter((f) => f.status === 'untracked'), 8, async (f) => {
      f.add = await countLines(root, f.rel)
    })
    return { status: 'ok', branch: name.code === 0 ? name.out.toString('utf8').trim() : sha, files: shown, more: files.length > shown.length || first.cut }
  } catch (e) {
    if (e instanceof NoGit) return { status: 'noGit' }
    throw e
  }
}

/** `git status --porcelain=v1 -z` → danh sách so với HEAD (đường dẫn tính từ gốc repo), chưa có số dòng. */
export function parseStatus(out: Buffer, cut = false): ChangedFile[] {
  const parts = out.toString('utf8').split('\0')
  if (cut) parts.pop()
  const map = new Map<string, ChangedFile>()
  const put = (rel: string, status: ChangeStatus, from?: string): void => void map.set(rel, { rel, status, add: null, del: null, ...(from === undefined ? {} : { from }) })
  for (let i = 0; i < parts.length; i++) {
    const [x, y] = parts[i]
    const rel = parts[i].slice(3)
    // Đổi tên / chép: mục sau là tên cũ.
    const from = /[RC]/.test(parts[i].slice(0, 2)) ? parts[++i] : undefined
    // Kết thúc bằng '/' = repo lồng bên trong, có thay đổi riêng của nó.
    if (!rel || rel.endsWith('/')) continue
    if (x === '?') put(rel, 'untracked')
    else if (x === 'U' || y === 'U' || (x === y && (x === 'A' || x === 'D'))) put(rel, 'conflict')
    else if (x === 'R' || y === 'R') {
      // Đổi tên trong index rồi xoá trên đĩa: so với HEAD là xoá file cũ.
      if (y === 'D') put(from ?? rel, 'deleted')
      else put(rel, 'renamed', from)
    } else if (x === 'A' && y === 'D') continue
    else if (x === 'D' || y === 'D') put(rel, 'deleted')
    else put(rel, x === 'A' || y === 'A' || x === 'C' ? 'added' : 'modified')
  }
  return [...map.values()]
}

interface Stat {
  add: number | null
  del: number | null
  from?: string
}

/** `git diff --numstat -z`: `add\tdel\tfile\0`, đổi tên thì `add\tdel\t\0cũ\0mới\0`, file nhị phân là `-`. */
export function parseNumstat(out: Buffer): Map<string, Stat> {
  const parts = out.toString('utf8').split('\0')
  const map = new Map<string, Stat>()
  for (let i = 0; i < parts.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(parts[i])
    if (!m) continue
    const stat: Stat = { add: m[1] === '-' ? null : Number(m[1]), del: m[2] === '-' ? null : Number(m[2]) }
    if (m[3]) map.set(m[3], stat)
    else {
      const from = parts[++i]
      const to = parts[++i]
      if (to) map.set(to, { ...stat, from })
    }
  }
  return map
}

/** Ghép số dòng. `status` tìm đổi tên theo index, `diff HEAD` theo đĩa: hai bên lệch nhau thì theo cái nhìn thấy đổi tên. */
function mergeStats(files: ChangedFile[], stats: Map<string, Stat>): ChangedFile[] {
  const map = new Map(files.map((f) => [f.rel, f]))
  for (const f of files) {
    const s = stats.get(f.rel)
    if (f.status === 'untracked' || !s) continue
    f.add = s.add
    f.del = s.del
    if (s.from !== undefined && f.status === 'added' && map.get(s.from)?.status === 'deleted') {
      f.status = 'renamed'
      f.from = s.from
      map.delete(s.from)
    } else if (f.status === 'renamed' && s.from === undefined && f.from !== undefined) f.del = stats.get(f.from)?.del ?? s.del
  }
  return [...map.values()]
}

/** Số dòng của file chưa theo dõi, nhớ theo cỡ + giờ sửa: Changes tự làm mới liên tục, không đọc lại file cũ. */
const lineCounts = new Map<string, { key: string; n: number | null }>()

async function countLines(root: string, rel: string): Promise<number | null> {
  try {
    const st = await fs.lstat(join(root, rel))
    if (!st.isFile() || st.size > COUNT_BYTES) return null
    const id = join(root, rel)
    const key = `${st.size}:${st.mtimeMs}`
    const old = lineCounts.get(id)
    if (old?.key === key) return old.n
    const buf = await fs.readFile(await realPathInside(root, rel))
    let n: number | null = null
    if (!isBinary(buf)) {
      n = buf.length && buf[buf.length - 1] !== 10 ? 1 : 0
      for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) n++
    }
    if (lineCounts.size > 5000) lineCounts.clear()
    lineCounts.set(id, { key, n })
    return n
  } catch {
    return null // vừa bị xoá, hoặc nằm sau junction trỏ ra ngoài
  }
}

// ---------------------------------------------------------------- Diff một file

const clipLine = (s: string): string => {
  const x = s.endsWith('\r') ? s.slice(0, -1) : s
  return x.length > DIFF_LINE ? `${x.slice(0, DIFF_LINE)}…` : x
}

/** Diff của một file so với HEAD. */
export async function diff(ws: Workspace, file: Pick<ChangedFile, 'rel' | 'from' | 'status'>): Promise<FileDiff> {
  if (file.status === 'untracked') return wholeFile(ws, file.rel)
  const root = await realPathInside(ws.path, '')
  // Giải thư mục cha chứ không giải chính file: file là symlink thì git so chính cái link.
  const place = async (rel: string): Promise<string> => join(await realPathInside(root, dirname(rel), true), basename(rel))
  const full = await place(file.rel)
  const from = file.status === 'renamed' && file.from ? await place(file.from) : null
  if (full === root || !isInside(root, full)) return { status: 'missing' }
  // Thư mục chứa file có thể đã bị xoá theo: đứng ở thư mục cha gần nhất còn lại.
  let cwd = dirname(full)
  while (cwd !== root && !(await isDir(cwd))) cwd = dirname(cwd)
  try {
    if (!(await repoTop(cwd))) return { status: 'missing' }
    const [env, { rev }] = await Promise.all([filterGuard(cwd), baseline(cwd)])
    const paths = (from ? [from, full] : [full]).map((p) => relSlash(cwd, p))
    // -M01%: hai tên này đã biết là đổi tên, ghép cặp dù nội dung đổi nhiều.
    const r = await git(cwd, [LITERAL, 'diff', ...DIFF, '-U3', '--inter-hunk-context=0', from ? '-M01%' : '--no-renames', rev, '--', ...paths], { env, max: DIFF_BYTES })
    if (!r.cut && r.code !== 0) return { status: 'missing' }
    return parseDiff(r.out.toString('utf8'), r.cut)
  } catch (e) {
    if (e instanceof NoGit) return { status: 'missing' }
    throw e
  }
}

/** File chưa theo dõi: cả file là dòng thêm. */
async function wholeFile(ws: Workspace, rel: string): Promise<FileDiff> {
  let buf: Buffer
  let size: number
  try {
    const fh = await fs.open(await realPathInside(ws.path, rel), 'r')
    try {
      const st = await fh.stat()
      if (!st.isFile()) return { status: 'missing' }
      size = st.size
      buf = Buffer.alloc(Math.min(size, DIFF_BYTES))
      buf = buf.subarray(0, (await fh.read(buf, 0, buf.length, 0)).bytesRead)
    } finally {
      await fh.close()
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'OUTSIDE') throw e
    return { status: 'missing' }
  }
  if (isBinary(buf)) return { status: 'binary' }
  const rows = buf.toString('utf8').split('\n')
  if (rows[rows.length - 1] === '') rows.pop()
  return { status: 'ok', lines: rows.slice(0, MAX_DIFF_LINES).map((s, i) => ({ t: '+', b: i + 1, s: clipLine(s) })), truncated: rows.length > MAX_DIFF_LINES || size > buf.length }
}

/** Unified diff → từng dòng có số dòng hai bên. File mới / bị xoá không có dòng '@' (không bỏ qua đoạn nào). */
export function parseDiff(text: string, cut = false): FileDiff {
  const lines: DiffLine[] = []
  const rows = text.split('\n')
  if (cut) rows.pop()
  let a = 0
  let b = 0
  // Số dòng còn lại của đoạn: đếm theo đầu đoạn, để dòng nội dung trông như "--- a/x" hay "@@" không bị hiểu nhầm.
  let oldLeft = 0
  let newLeft = 0
  let binary = false
  for (const row of rows) {
    if (lines.length >= MAX_DIFF_LINES && (oldLeft > 0 || newLeft > 0 || row.startsWith('@@ '))) return { status: 'ok', lines, truncated: true }
    if (oldLeft > 0 || newLeft > 0) {
      const t = row[0]
      const s = clipLine(row.slice(1))
      if (t === '\\') continue
      if (t === '+') {
        lines.push({ t, b: b++, s })
        newLeft--
      } else if (t === '-') {
        lines.push({ t, a: a++, s })
        oldLeft--
      } else {
        lines.push({ t: ' ', a: a++, b: b++, s })
        oldLeft--
        newLeft--
      }
      continue
    }
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?([\s\S]*)$/.exec(row)
    if (h) {
      a = Number(h[1])
      b = Number(h[3])
      oldLeft = Number(h[2] ?? 1)
      newLeft = Number(h[4] ?? 1)
      if (oldLeft && newLeft) lines.push({ t: '@', a, b, s: clipLine(h[5]) })
    } else if (/^Binary files .* differ$/.test(row)) binary = true
  }
  if (binary && !lines.length) return { status: 'binary' }
  return { status: 'ok', lines, truncated: cut }
}
