// Đường dẫn file trong chữ (terminal, hội thoại) → mở ở tab Files của khung bên. Phần nhận diện / quy về gốc workspace là
// hàm thuần (test được trong Node). Store chỉ nạp lúc dùng: store/agents.ts import terminals.ts, terminals.ts import file này.
import { createContext } from 'react'
import { agentFolder } from '@shared/projects'

export interface ParsedPath {
  path: string
  line?: number
}

/** Một đường dẫn trong dòng chữ: [start, end) gồm cả phần số dòng. */
export interface PathHit extends ParsedPath {
  start: number
  end: number
}

// ---------- nhận diện ----------

/** Đuôi quen thuộc, cho tên file đứng một mình (không có thư mục): "package.json" là file, "console.log" thì không. */
const BARE_EXT =
  /\.(tsx?|jsx?|[mc]js|[mc]ts|jsonc?|json5|md|mdx|txt|html?|s?css|less|py|ipynb|rs|go|java|kts?|swift|c|h|cc|cpp|hpp|cs|php|rb|lua|dart|vue|svelte|astro|sh|bash|ps1|bat|cmd|sql|prisma|graphql|proto|ya?ml|toml|ini|xml|csv|tsv|lock|png|jpe?g|gif|webp|svg|ico|pdf|docx?|xlsx?|pptx?|zip|mp3|mp4|wav|webm)$/i

/** File không đuôi / file chấm hay gặp. */
const NAMED = /^(makefile|dockerfile|license|readme|changelog|procfile|gemfile|\.(git(ignore|attributes|modules)|env(\.\w+)*|npmrc|nvmrc|yarnrc|editorconfig|dockerignore|prettierrc|prettierignore|eslintrc|babelrc))$/i

const HOST = /^(www\.|([\w-]+\.)+(com|org|net|io|dev)$)/i

/** Chữ này có dáng một đường dẫn file không ("and/or", "@scope/x", "1.2/3.4", "12/10/2026" → không). */
function looksLikeFile(path: string): boolean {
  const segs = path.split(/[\\/]+/)
  const last = segs[segs.length - 1]
  if (!last || /^\.+$/.test(last)) return false
  if (NAMED.test(last)) return true
  if (segs.length === 1) return BARE_EXT.test(last) && !/^\.[^.]+$/.test(last)
  if (/^([a-z]:|\.{1,2})$/i.test(segs[0])) return true
  if (HOST.test(segs[0])) return false
  const ext = /[^.]\.([a-z0-9]{1,12})$/i.exec(last)?.[1]
  return !!ext && /[a-z]/i.test(ext)
}

/** Ký tự thường trong một đoạn của đường dẫn: trừ khoảng trắng, dấu ngăn, ngoặc, nháy, mũi tên, nét khung của TUI. */
const PLAIN = '[^\\s\\\\/:"\'`<>|*?,;=()\\[\\]{}#\\u2018-\\u201f\\u2022\\u2026\\u00ab\\u00bb\\u2190-\\u21ff\\u2300-\\u23ff\\u2500-\\u259f]'
// Cả cặp ngoặc nằm trong một đoạn: thư mục kiểu Next.js "(auth)", "[id]". "(12)" cuối đường dẫn là số dòng.
const SEG = `(?:${PLAIN}|#(?!L\\d)|\\((?!\\d+\\)(?![\\w.-]))[^\\s()\\\\/,]*\\)|\\[[^\\s\\[\\]\\\\/,]*\\])+`
const token = (): RegExp => new RegExp(`(?:(?<![A-Za-z0-9])[A-Za-z]:[\\\\/]+|[\\\\/]+)?${SEG}(?:[\\\\/]+${SEG})*`, 'g')

/** Số dòng ngay sau đường dẫn: ":12", ":12:5", ":12-20", "(12,5)", "#L12", hoặc `", line 12` của Python. */
const SUFFIX = /:(\d+)(?::\d+)?(?:-\d+)?(?!\w)|\((\d+)(?:[,:]\s?\d+)?\)|#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?|["'], line (\d+)/y

const lineOf = (m: RegExpExecArray): number => Number(m.slice(1).find((x) => x !== undefined))

const URL_LIKE = /\b(?!file:)[a-z][a-z0-9+.-]{1,20}:\/\/[^\s"'`<>]*/gi
const FILE_URL = 'file:///'

function decode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** Dòng dài hơn (JSON nén, base64…) chỉ xem phần đầu, và tối đa chừng này đường dẫn. */
const LINE_MAX = 4000
const HITS_MAX = 40

/**
 * Mọi chỗ trong dòng trông như đường dẫn file. Có thể chồng nhau (đoạn trong nháy có khoảng trắng, rồi từng từ trong đó):
 * bên gọi lấy cái đầu tiên có thật. `root` = thư mục workspace, để nhận đường dẫn tuyệt đối khi chính nó có khoảng trắng.
 */
export function findPaths(line: string, root = ''): PathHit[] {
  const hits: PathHit[] = []
  let s = line.slice(0, LINE_MAX).replace(URL_LIKE, (m) => ' '.repeat(m.length))
  s = s.replace(/file:\/\/\//gi, (m) => ' '.repeat(m.length))

  if (/\s/.test(root)) {
    // Khoảng trắng trong đường dẫn gốc tạm thành \u0001 (cùng độ dài nên vị trí không đổi).
    const re = new RegExp(root.split(/[\\/]+/).filter(Boolean).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]+'), 'gi')
    s = s.replace(re, (m) => m.replace(/\s/g, '\u0001'))
  }

  for (const q of ['"', "'", '`'])
    for (const m of s.matchAll(new RegExp(`${q}([^${q}]{1,400})${q}`, 'g'))) {
      if (!/\s/.test(m[1])) continue
      const p = parsePath(m[1].replace(/\u0001/g, ' '))
      if (p) hits.push({ ...p, start: m.index + 1, end: m.index + 1 + m[1].length })
    }

  const re = token()
  for (let m = re.exec(s); m && hits.length < HITS_MAX; m = re.exec(s)) {
    let start = m.index
    let text = m[0].replace(/[.!]+$/, '')
    if (text.startsWith('@')) {
      // "@src/a.ts": cách nhắc file của Claude Code.
      start++
      text = text.slice(1)
    }
    if (!looksLikeFile(text)) {
      // "docs/a.md#muc", "Read(a.ts)", "[a.ts]": bỏ phần thừa rồi xem lại phần bên trong.
      const bare = text.replace(/#[^\\/]*$/, '')
      const open = m[0].search(/[([]/)
      if (bare !== text && looksLikeFile(bare)) text = bare
      else {
        if (open >= 0) re.lastIndex = m.index + open + 1
        continue
      }
    }
    let end = start + text.length
    SUFFIX.lastIndex = end
    const x = SUFFIX.exec(s)
    if (x) end += x[0].length
    const isUrl = line.slice(Math.max(0, start - FILE_URL.length), start).toLowerCase() === FILE_URL
    const path = text.replace(/\u0001/g, ' ')
    hits.push({ path: isUrl ? decode(path) : path, ...(x ? { line: lineOf(x) } : {}), start, end })
    re.lastIndex = Math.max(end, re.lastIndex)
  }
  return hits
}

/** Cả đoạn chữ là MỘT đường dẫn (code trong dòng, link, chữ trong nháy): được có khoảng trắng. null = không phải. */
export function parsePath(text: string): ParsedPath | null {
  let s = text.trim().replace(/^file:\/\/\//i, '')
  if (!s || s.length > 400 || s.startsWith('-')) return null
  if (s.startsWith('@')) s = s.slice(1)
  let line: number | undefined
  const m = /(?::(\d+)(?::\d+)?(?:-\d+)?|\((\d+)(?:[,:]\s?\d+)?\)|#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/.exec(s)
  if (m && m.index > 0) {
    line = lineOf(m)
    s = s.slice(0, m.index)
  } else if (!looksLikeFile(s)) s = s.replace(/#[^\\/]*$/, '')
  if (/[\r\n\t<>|*?"`;,={}]/.test(s) || s.slice(2).includes(':') || (s[1] === ':' && !/^[a-z]:[\\/]/i.test(s)) || !looksLikeFile(s)) return null
  return line === undefined ? { path: s } : { path: s, line }
}

/** Link http(s) trong dòng (bỏ dấu câu và ngoặc đóng thừa ở cuối). */
export function findUrls(line: string): Array<{ url: string; start: number; end: number }> {
  const out: Array<{ url: string; start: number; end: number }> = []
  for (const m of line.slice(0, LINE_MAX).matchAll(/\bhttps?:\/\/[^\s"'`<>\u2018-\u201f\u2026\u2500-\u259f]+/gi)) {
    let url = m[0]
    for (;;) {
      const last = url[url.length - 1]
      const pair = last === ')' ? '(' : last === ']' ? '[' : ''
      if (/[.,;:!?*]/.test(last) || (pair && url.split(last).length > url.split(pair).length)) url = url.slice(0, -1)
      else break
    }
    if (/^https?:\/\/./i.test(url)) out.push({ url, start: m.index, end: m.index + url.length })
  }
  return out
}

// ---------- quy về gốc workspace ----------

/** Giải "." và ".."; null = ra ngoài gốc. */
function clean(segs: string[]): string | null {
  const out: string[] = []
  for (const s of segs) {
    if (!s || s === '.') continue
    if (s !== '..') out.push(s)
    else if (!out.pop()) return null
  }
  return out.length && !out.some((s) => s.includes(':')) ? out.join('/') : null
}

/**
 * Các đường dẫn '/' từ gốc workspace mà `path` có thể chỉ tới, theo thứ tự nên thử: tính từ thư mục của agent (`folder`),
 * rồi từ gốc. Ngoài workspace → [].
 */
export function resolvePath(path: string, root: string, folder = ''): string[] {
  let p = path.trim().replace(/\\/g, '/')
  const base = root.replace(/\\/g, '/').replace(/\/+$/, '')
  // Git Bash viết C:\x thành /c/x.
  if (/^[a-z]:/i.test(base)) p = p.replace(/^\/([a-z])\//i, '$1:/')
  if (p.startsWith('~')) return []
  if (/^[a-z]:/i.test(p) || (p.startsWith('//') && base.startsWith('//')) || (p.startsWith('/') && base.startsWith('/'))) {
    const full = p.replace(/(?!^)\/{2,}/g, '/')
    if (!full.toLowerCase().startsWith(`${base.toLowerCase()}/`)) return []
    const rel = clean(full.slice(base.length + 1).split('/'))
    return rel ? [rel] : []
  }
  const out: string[] = []
  const add = (rel: string | null): void => {
    if (rel && !out.some((x) => x.toLowerCase() === rel.toLowerCase())) out.push(rel)
  }
  const segs = p.split('/')
  add(clean([...folder.split('/'), ...segs]))
  add(clean(segs))
  // "a/src/x.ts", "b/src/x.ts" của git diff.
  if (/^[ab]$/.test(segs[0])) {
    add(clean([...folder.split('/'), ...segs.slice(1)]))
    add(clean(segs.slice(1)))
  }
  return out
}

// ---------- chữ của terminal ----------

export interface TermCell {
  chars: string
  /** 2 = ký tự rộng, 0 = nửa sau của nó. */
  width: number
}

/** Ô của từng ký tự trong chữ đã ghép (tính từ 0). */
export interface TermPos {
  x: number
  y: number
  w: number
}

/** Ghép các hàng của một dòng bị bẻ thành một chuỗi, kèm vị trí ô của từng ký tự. */
export function joinCells(rows: TermCell[][]): { text: string; at: TermPos[] } {
  let text = ''
  const at: TermPos[] = []
  rows.forEach((row, y) =>
    row.forEach((c, x) => {
      if (c.width === 0) return
      // Ký tự rộng không vừa ô cuối nên xuống hàng: ô trống đó không phải khoảng trắng.
      if (!c.chars && x === row.length - 1 && rows[y + 1]?.[0]?.width === 2) return
      const chars = c.chars || ' '
      text += chars
      for (let i = 0; i < chars.length; i++) at.push({ x, y, w: c.width })
    })
  )
  return { text, at }
}

// ---------- mở file ----------

/** Hội thoại đang vẽ thuộc workspace / agent nào (Markdown và thẻ tool cần để mở file). null = không bấm được. */
export const PathScope = createContext<{ wsId: string; agentId: string } | null>(null)

interface Stores {
  dock: typeof import('./store/dock')
  agents: typeof import('./store/agents')
  workspaces: typeof import('./store/workspaces')
}

let stores: Stores | null = null

async function loadStores(): Promise<Stores> {
  if (!stores) {
    const [dock, agents, workspaces] = await Promise.all([import('./store/dock'), import('./store/agents'), import('./store/workspaces')])
    stores = { dock, agents, workspaces }
  }
  return stores
}

export interface PathHome {
  wsId: string
  /** Thư mục workspace (tuyệt đối). */
  root: string
  /** Thư mục của agent, từ gốc workspace. */
  folder: string
}

function homeIn(s: Stores, wsId: string | null, agentId: string | null): PathHome | null {
  const byWs = s.agents.useAgents.getState().byWs
  const id = wsId ?? Object.keys(byWs).find((k) => byWs[k].agents.some((a) => a.id === agentId))
  const ws = s.workspaces.useWorkspaces.getState().items.find((w) => w.id === id)
  if (!ws) return null
  const agent = byWs[ws.id]?.agents.find((a) => a.id === agentId)
  return { wsId: ws.id, root: ws.path, folder: agent ? agentFolder(ws, agent) : '' }
}

/** Workspace và thư mục của agent. Trả ngay (không qua Promise) khi store đã nạp, để terminal không nháy gạch chân. */
export function homeOf(agentId: string): PathHome | null | Promise<PathHome | null> {
  return stores ? homeIn(stores, null, agentId) : loadStores().then((s) => homeIn(s, null, agentId))
}

const STAT_TTL_MS = 4000
const statCache = new Map<string, { at: number; ok: boolean }>()

/** File nào trong `rels` có thật (nhớ vài giây). Trả ngay khi đã biết hết. */
export function existing(wsId: string, rels: string[]): Set<string> | Promise<Set<string>> {
  const now = Date.now()
  const known = (rel: string): { at: number; ok: boolean } | undefined => statCache.get(`${wsId}|${rel}`)
  const pick = (): Set<string> => new Set(rels.filter((r) => known(r)?.ok))
  const ask = rels.filter((r) => now - (known(r)?.at ?? 0) > STAT_TTL_MS)
  if (!ask.length) return pick()
  return window.stag.artifacts.stat(wsId, ask).then(
    (st) => {
      const out = new Set(rels.filter((r) => (r in st ? !!st[r] : known(r)?.ok)))
      if (statCache.size > 500) statCache.clear()
      for (const r of ask) statCache.set(`${wsId}|${r}`, { at: Date.now(), ok: !!st[r] })
      return out
    },
    () => new Set<string>()
  )
}

/** Mở file đã biết chắc (đường dẫn từ gốc workspace). */
export async function openRel(wsId: string, rel: string, line?: number): Promise<void> {
  const s = await loadStores()
  s.dock.openFile(wsId, rel, line)
}

/** Bấm nhanh hai đường dẫn: chỉ lần bấm sau được mở. */
let openSeq = 0

async function openFirst(wsId: string, agentId: string | null, wanted: (root: string) => ParsedPath[]): Promise<boolean> {
  const seq = ++openSeq
  const s = await loadStores()
  const home = homeIn(s, wsId, agentId)
  if (!home) return false
  const targets = wanted(home.root).flatMap((p) => resolvePath(p.path, home.root, home.folder).map((rel) => ({ rel, line: p.line })))
  if (!targets.length) return false
  const st = await window.stag.artifacts.stat(wsId, [...new Set(targets.map((x) => x.rel))]).catch((): Record<string, null> => ({}))
  const hit = targets.find((x) => st[x.rel])
  if (!hit) return false
  if (seq === openSeq) s.dock.openFile(wsId, hit.rel, hit.line)
  return true
}

/** Mở đường dẫn trong một đoạn chữ ở tab Files. false = không có file nào như vậy trong workspace. */
export function openPath(wsId: string, agentId: string | null, text: string): Promise<boolean> {
  return openFirst(wsId, agentId, (root) => {
    const whole = parsePath(text)
    // `npx vitest run src/a.test.ts`: cả đoạn không phải file thì lấy đường dẫn bên trong.
    return whole ? [whole, ...findPaths(text, root)] : findPaths(text, root)
  })
}

/** Như openPath, cho đường dẫn đã biết là đường dẫn (tham số của tool): giữ nguyên mọi ký tự. */
export function openFilePath(wsId: string, agentId: string | null, path: string, line?: number): Promise<boolean> {
  return openFirst(wsId, agentId, () => [{ path, line }])
}
