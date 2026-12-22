// Tìm file theo tên (cây file của tab Files và Ctrl+K): chấm điểm mờ, vị trí chữ khớp để tô. Thuần logic → test trong Node.
import type { TextHit } from '@shared/files'

export interface IndexedFile {
  rel: string
  /** `rel` (bỏ thư mục đang xem) dạng NFC để hiện; mọi vị trí khớp tính trên chuỗi này. */
  shown: string
  /** `shown` bỏ dấu, chữ thường, CÙNG độ dài. */
  key: string
  /** Vị trí bắt đầu của tên file trong `shown`. */
  name: number
}

export interface FileMatch {
  file: IndexedFile
  score: number
  /** Vị trí chữ khớp trong `file.shown`, tăng dần. */
  at: number[]
}

const ASCII = /^[\x20-\x7e]*$/
const MARKS = /[\u0300-\u036f]/g

/** Bỏ dấu + chữ thường mà giữ nguyên độ dài (một đơn vị UTF-16 ra đúng một) để vị trí khớp dùng được trên chữ gốc. */
export function fold(s: string): string {
  if (ASCII.test(s)) return s.toLowerCase()
  let out = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    out += c === '\u0111' || c === '\u0110' ? 'd' : (c.normalize('NFD').replace(MARKS, '').toLowerCase()[0] ?? c)
  }
  return out
}

/** `base`: thư mục đang xem; bỏ khỏi `shown` để tên thư mục đó không khớp với mọi file. */
export function indexFiles(files: readonly string[], base = ''): IndexedFile[] {
  const skip = base ? base.length + 1 : 0
  return files.map((rel) => {
    const path = rel.slice(skip)
    const shown = ASCII.test(path) ? path : path.normalize('NFC')
    return { rel, shown, key: fold(shown), name: shown.lastIndexOf('/') + 1 }
  })
}

const isUpper = (c: string): boolean => c >= 'A' && c <= 'Z'
const isWord = (c: string): boolean => (c >= 'a' && c <= 'z') || isUpper(c) || (c >= '0' && c <= '9') || (c > '\x7f' && /[\p{L}\p{N}]/u.test(c))

/** Đầu một từ: sau dấu ngăn cách, hoặc chữ hoa sau chữ thường (camelCase). */
function boundary(s: string, i: number): boolean {
  if (i === 0) return true
  return !isWord(s[i - 1]) || (isUpper(s[i]) && !isUpper(s[i - 1]))
}

/** Đủ các chữ cái theo thứ tự, mỗi chữ hoặc liền chữ trước hoặc ở đầu từ ("cpal" → CommandPalette). */
function initials(f: IndexedFile, tok: string, from: number): number[] | null {
  const at: number[] = []
  for (let i = from; i < f.key.length && at.length < tok.length; i++) if (f.key[i] === tok[at.length] && (at.at(-1) === i - 1 || boundary(f.shown, i))) at.push(i)
  return at.length === tok.length ? at : null
}

/** Đủ các chữ cái theo thứ tự: tìm điểm kết thúc sớm nhất rồi dò ngược để đoạn khớp ngắn nhất. */
function loose(key: string, tok: string, from: number): number[] | null {
  let i = from - 1
  for (const c of tok) {
    i = key.indexOf(c, i + 1)
    if (i < 0) return null
  }
  const at = new Array<number>(tok.length)
  for (let k = tok.length - 1; k >= 0; k--, i--) {
    i = key.lastIndexOf(tok[k], i)
    at[k] = i
  }
  return at
}

function runs(at: readonly number[]): number {
  let n = 1
  for (let i = 1; i < at.length; i++) if (at[i] !== at[i - 1] + 1) n++
  return n
}

const span = (from: number, len: number): number[] => Array.from({ length: len }, (_, i) => from + i)

/** Vị trí `tok` trong key từ `from`, ưu tiên chỗ đầu từ. -1 = không có. */
function find(f: IndexedFile, tok: string, from: number): number {
  const first = f.key.indexOf(tok, from)
  for (let i = first, n = 0; i >= 0 && n < 8; i = f.key.indexOf(tok, i + 1), n++) if (boundary(f.shown, i)) return i
  return first
}

/** Một từ của câu tìm: khớp trong tên file luôn trên khớp trong đường dẫn, liền chữ luôn trên rời rạc. */
function matchToken(f: IndexedFile, tok: string): { score: number; at: number[] } | null {
  const inPath = tok.includes('/')
  if (!inPath) {
    const i = find(f, tok, f.name)
    if (i >= 0) {
      const at = span(i, tok.length)
      const end = i + tok.length
      if (i === f.name) return { score: end === f.key.length ? 1000 : f.key[end] === '.' ? 950 : 850, at }
      return { score: boundary(f.shown, i) ? 750 : 650, at }
    }
    const caps = initials(f, tok, f.name)
    if (caps) return { score: 600 - runs(caps) * 10, at: caps }
    const at = loose(f.key, tok, f.name)
    if (at) return { score: Math.max(400, 550 - runs(at) * 20 - (at[at.length - 1] - at[0] - tok.length)), at }
  }
  const i = find(f, tok, 0)
  if (i >= 0) return { score: (inPath ? 700 : 300) + (boundary(f.shown, i) ? 50 : 0) + (i + tok.length > f.name ? 20 : 0), at: span(i, tok.length) }
  // Rời rạc trên cả đường dẫn với 1-2 chữ thì file nào cũng khớp.
  if (tok.length < 3) return null
  const at = initials(f, tok, 0) ?? loose(f.key, tok, 0)
  return at && { score: Math.max(10, 200 - runs(at) * 20 - (at[at.length - 1] - at[0] - tok.length)), at }
}

export function matchFile(f: IndexedFile, tokens: readonly string[]): FileMatch | null {
  let score = 0
  const at: number[] = []
  for (const tok of tokens) {
    const m = matchToken(f, tok)
    if (!m) return null
    score += m.score
    at.push(...m.at)
  }
  return { file: f, score, at: tokens.length > 1 ? [...new Set(at)].sort((a, b) => a - b) : at }
}

/** Các file khớp nhất. `query` không phân biệt hoa thường / dấu; nhiều từ cách nhau bằng khoảng trắng thì phải khớp hết. */
export function rankFiles(files: readonly IndexedFile[], query: string, limit: number): FileMatch[] {
  const tokens = fold(query.normalize('NFC').replace(/\\/g, '/')).split(/\s+/).filter(Boolean)
  if (!tokens.length) return []
  let out: FileMatch[] = []
  const cmp = (a: FileMatch, b: FileMatch): number =>
    b.score - a.score || a.file.shown.length - b.file.shown.length || (a.file.shown < b.file.shown ? -1 : a.file.shown > b.file.shown ? 1 : 0)
  // Cắt bớt dọc đường: gõ một chữ thì cả chục nghìn file khớp, không cần xếp hết.
  let floor = -Infinity
  for (const f of files) {
    const m = matchFile(f, tokens)
    if (!m || m.score < floor) continue
    out.push(m)
    if (out.length < limit * 8 + 256) continue
    out = out.sort(cmp).slice(0, limit)
    floor = out.length === limit ? out[limit - 1].score : floor
  }
  return out.sort(cmp).slice(0, limit)
}

export interface Piece {
  s: string
  on: boolean
}

/** Cắt đoạn [from, to) của `s` thành mẩu thường / mẩu khớp để tô. */
export function pieces(s: string, at: readonly number[], from = 0, to = s.length): Piece[] {
  const out: Piece[] = []
  const hit = new Set(at)
  for (let i = from; i < to; i++) {
    const on = hit.has(i)
    const last = out.at(-1)
    if (last && last.on === on) last.s += s[i]
    else out.push({ s: s[i], on })
  }
  return out
}

/** Dòng khớp gọn cho cột hẹp: bỏ thụt đầu dòng, chỗ khớp ở xa thì cắt bớt phía trước. */
export function clipHit(h: Pick<TextHit, 'text' | 'at' | 'len'>, before = 8): { pre: string; hit: string; post: string } {
  const lead = Math.min(h.at, h.text.length - h.text.trimStart().length)
  const cut = h.at - lead > before
  const from = cut ? h.at - before : lead
  return { pre: (cut ? '…' : '') + h.text.slice(from, h.at), hit: h.text.slice(h.at, h.at + h.len), post: h.text.slice(h.at + h.len, h.at + h.len + 200) }
}

/** Gom kết quả tìm nội dung theo file, giữ thứ tự. */
export function groupHits(hits: readonly TextHit[]): Array<{ rel: string; hits: TextHit[] }> {
  const by = new Map<string, TextHit[]>()
  for (const h of hits) {
    const g = by.get(h.rel)
    if (g) g.push(h)
    else by.set(h.rel, [h])
  }
  return [...by].map(([rel, list]) => ({ rel, hits: list }))
}

/** Thư mục cha của `rel` nằm dưới `base`, ngoài vào trong (không gồm `base`). null = `rel` không nằm dưới `base`. */
export function parentsUnder(base: string, rel: string): string[] | null {
  if (base && !rel.toLowerCase().startsWith(`${base.toLowerCase()}/`)) return null
  const out: string[] = []
  for (let i = rel.indexOf('/', base ? base.length + 1 : 0); i > 0; i = rel.indexOf('/', i + 1)) out.push(rel.slice(0, i))
  return out
}

/** Link tương đối trong file markdown → đường dẫn từ gốc workspace; null = ra ngoài gốc. */
export function resolveRel(from: string, target: string): string | null {
  const t = target.replace(/\\/g, '/')
  const out = t.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const seg of t.split('/')) {
    if (seg === '..') {
      if (!out.length) return null
      out.pop()
    } else if (seg && seg !== '.') out.push(seg)
  }
  return out.join('/')
}
