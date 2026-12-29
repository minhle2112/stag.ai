// Logic thuần của ô soạn tin (không DOM, không window): menu lệnh `/`, nhắc file bằng `@`, đính kèm, menu model · quyền,
// ghép tin gửi đi. Tách riêng để vitest chạy trong Node.
import type { ChatCommand, ChatDoc, ChatModelInfo } from '@shared/chat'
import { fold, rankFiles, type IndexedFile } from '../dock/fileSearch'
import { withQuotes, type Quoted } from './quotes'
import { IMAGE_TYPES, shortModel } from './chatLogic'
import { bareEffort, EFFORT_TAIL } from '../../adapterModels'

// ---------- lệnh / ----------

/** Chữ đang gõ sau `/` ở ĐẦU tin, khi con trỏ đứng ngay cuối tên lệnh. null = không phải đang gõ tên lệnh. */
export function slashQuery(value: string, caret: number): string | null {
  const m = /^\/([^\s/]*)(?=\s|$)/.exec(value)
  return m && caret === m[0].length ? m[1] : null
}

export interface CommandMatch {
  cmd: ChatCommand
  /** Tên phụ đã khớp (hiện cạnh tên chính để biết vì sao có dòng này). */
  alias?: string
}

/** Đầu một phần của tên: sau `:` (plugin), `-`, `_`. */
const partStart = (key: string, q: string): boolean => [':', '-', '_'].some((sep) => key.includes(sep + q))

/** Lệnh khớp chữ gõ, không phân biệt hoa thường / dấu: tên trước, rồi tên phụ, rồi mô tả; đầu chữ trước giữa chữ. */
export function filterCommands(commands: readonly ChatCommand[], query: string): CommandMatch[] {
  const q = fold(query.normalize('NFC').trim())
  // Lệnh có sẵn của CLI (ít, hay dùng) đứng trước hàng trăm skill / plugin ở cùng mức khớp.
  const rank = (c: ChatCommand): number => (c.builtin ? 0 : 1)
  if (!q) return [...commands].sort((a, b) => rank(a) - rank(b)).map((cmd) => ({ cmd }))
  const out: Array<{ m: CommandMatch; score: number; i: number }> = []
  commands.forEach((cmd, i) => {
    const name = fold(cmd.name.normalize('NFC'))
    const alias = cmd.aliases?.find((a) => fold(a) === q) ?? cmd.aliases?.find((a) => fold(a).startsWith(q))
    let score = -1
    if (name === q) score = 0
    else if (alias && fold(alias) === q) score = 1
    else if (name.startsWith(q)) score = 2
    else if (alias) score = 3
    else if (partStart(name, q)) score = 4
    else if (name.includes(q)) score = 5
    // Một hai chữ thì mô tả nào cũng có: chỉ tìm trong mô tả khi đã gõ đủ dài.
    else if (q.length > 2 && fold(cmd.description.normalize('NFC')).includes(q)) score = 6
    if (score >= 0) out.push({ m: score === 1 || score === 3 ? { cmd, alias } : { cmd }, score, i })
  })
  return out.sort((a, b) => a.score - b.score || rank(a.m.cmd) - rank(b.m.cmd) || a.i - b.i).map((x) => x.m)
}

/** Lệnh có tên (hoặc tên phụ) đúng bằng `name`. */
export function commandNamed(commands: readonly ChatCommand[] | undefined, name: string): ChatCommand | undefined {
  if (!name) return undefined
  return commands?.find((c) => c.name === name) ?? commands?.find((c) => c.aliases?.includes(name))
}

/** Lệnh đứng đầu tin ("/compact giữ phần API" → compact); undefined = chữ thường hoặc lệnh lạ. */
export function leadingCommand(commands: readonly ChatCommand[] | undefined, text: string): ChatCommand | undefined {
  const m = /^\/(\S+)/.exec(text)
  return m ? commandNamed(commands, m[1]) : undefined
}

/** `/btw câu hỏi` → câu hỏi ('' = chỉ mở side chat); tin khác → null. */
export function sideQuestionOf(text: string): string | null {
  const m = /^\/btw(?:\s+([\s\S]*))?$/i.exec(text.trim())
  return m ? (m[1] ?? '').trim() : null
}

/** `/new việc` (và `/clear`, `/reset` như Claude Code) → việc cho phiên mới ('' = chỉ mở phiên mới); tin khác → null. */
export function newSessionOf(text: string): string | null {
  const m = /^\/(?:new|clear|reset)(?:\s+([\s\S]*))?$/i.exec(text.trim())
  return m ? (m[1] ?? '').trim() : null
}

/** Lệnh do app làm cho mọi loại agent: đứng đầu, thay lệnh trùng tên (hoặc tên phụ) của CLI. */
export function withAppCommands(own: readonly ChatCommand[], listed: readonly ChatCommand[]): ChatCommand[] {
  const taken = new Set(own.flatMap((c) => [c.name, ...(c.aliases ?? [])]))
  return [...own, ...listed.filter((c) => !taken.has(c.name))]
}

/** Lệnh agy hay dùng, theo thứ tự hiện. */
const AGY_FIRST = ['compact', 'usage', 'plan', 'goal']

/** agy gửi lệnh không theo thứ tự nào: đưa lệnh hay dùng lên đầu, còn lại giữ nguyên thứ tự. */
export function agyOrder(commands: readonly ChatCommand[]): ChatCommand[] {
  const at = (c: ChatCommand): number => (AGY_FIRST.indexOf(c.name) + 1 || AGY_FIRST.length + 1)
  return [...commands].sort((a, b) => at(a) - at(b))
}

/** Thay tên lệnh đang gõ bằng lệnh đã chọn, giữ phần chữ phía sau; con trỏ đứng sau dấu cách để gõ tham số. */
export function completeCommand(value: string, name: string): { text: string; caret: number } {
  const rest = value.replace(/^\/[^\s/]*/, '').replace(/^ +/, '')
  const head = `/${name} `
  return { text: head + rest, caret: head.length }
}

// ---------- @ file ----------

/**
 * Chữ chèn để nhắc một file. Có dấu cách hoặc ký tự lạ thì bọc ngoặc kép: Claude nhận `@"a b.md"`, còn không bọc thì
 * đường dẫn bị cắt ở dấu cách.
 */
export function mentionText(path: string): string {
  const p = path.replace(/\\/g, '/')
  return /^[\w./:~+@-]+$/.test(p) ? `@${p}` : `@"${p}"`
}

/** Đường dẫn thật của file kéo vào → tương đối với thư mục làm việc của phiên; nằm ngoài thì giữ đường dẫn đầy đủ. */
export function relativeTo(root: string, abs: string): string {
  const r = root.replace(/\\/g, '/').replace(/\/+$/, '')
  const p = abs.replace(/\\/g, '/').replace(/\/+$/, '')
  // Windows không phân biệt hoa thường.
  return p.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? p.slice(r.length + 1) : p
}

/** Chèn `add` thay cho đoạn [from, to): tự thêm dấu cách hai bên khi thiếu; con trỏ đứng sau dấu cách. */
export function insertAt(value: string, from: number, to: number, add: string): { text: string; caret: number } {
  const before = value.slice(0, from)
  const after = value.slice(to).replace(/^ /, '')
  const lead = before && !/\s$/.test(before) ? ' ' : ''
  const text = `${before}${lead}${add} `
  return { text: text + after, caret: text.length }
}

export const MAX_FILE_ROWS = 8
/** Mới gõ `@` thì chỉ gợi ý vài file để nhóm cửa sổ bên dưới còn thấy được. */
const EMPTY_FILE_ROWS = 5

/** File gợi ý cho chữ sau `@`; chưa gõ gì thì vài file nằm nông nhất (README, package.json…). */
export function mentionFiles(files: readonly IndexedFile[], query: string): IndexedFile[] {
  if (query.trim()) return rankFiles(files, query, MAX_FILE_ROWS).map((m) => m.file)
  const top: IndexedFile[] = []
  for (const f of files) {
    if (f.name === 0 && !f.shown.startsWith('.')) top.push(f)
    if (top.length >= EMPTY_FILE_ROWS) return top
  }
  return top.length ? top : files.slice(0, EMPTY_FILE_ROWS)
}

// ---------- đính kèm ----------

/** Tổng dung lượng PDF của một tin. */
export const MAX_DOC_BYTES = 20 * 1024 * 1024

export type AttachKind = 'image' | 'pdf' | 'mention' | 'none'

/** Một file thả / dán / chọn từ máy đi đường nào: ảnh, PDF gửi kèm (`pdf` = CLI nhận được), hay chèn đường dẫn `@`. */
export function attachKind(file: { type: string; name: string }, opts: { pdf: boolean; hasPath: boolean }): AttachKind {
  if ((IMAGE_TYPES as readonly string[]).includes(file.type)) return 'image'
  if (opts.pdf && (file.type === 'application/pdf' || /\.pdf$/i.test(file.name))) return 'pdf'
  return opts.hasPath ? 'mention' : 'none'
}

/** Số byte thật của tài liệu (base64 dài hơn 4/3). */
export const docBytes = (d: Pick<ChatDoc, 'data'>): number => Math.floor((d.data.length * 3) / 4)

/** "820 KB", "3.4 MB". */
export function fileSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** "data:application/pdf;base64,AAAA" → phần base64 ('' = không đọc được). */
export const dataUrlBody = (url: string): string => /^data:[^,]*;base64,(.*)$/s.exec(url)?.[1] ?? ''

// ---------- gửi ----------

/**
 * Ghép chữ gửi đi: trích dẫn, dòng ngữ cảnh cửa sổ, rồi chữ gõ. Tin là một lệnh `/` thì lệnh phải đứng đầu (CLI chỉ nhận
 * lệnh ở đầu tin), phần còn lại thành tham số phía sau.
 */
export function composeBody(o: { typed: string; quotes: ReadonlyArray<string | Quoted>; context: string; command: boolean }): string {
  const typed = o.typed.trim()
  if (o.command) return [typed, withQuotes(o.quotes, o.context)].filter(Boolean).join('\n\n')
  return withQuotes(o.quotes, [o.context.trim(), typed].filter(Boolean).join('\n\n'))
}

// ---------- model · effort ----------

const bare = (s: string): string => s.replace(/\[[^\]]*\]/g, '')

/**
 * Mục đang dùng trong danh sách model. Nhiều mục có thể trỏ cùng một model ("default" và "opus"): lấy mục đúng với
 * cài đặt của agent (`hint`), không có cài đặt thì mục "default".
 */
export function currentModel(models: readonly ChatModelInfo[], model: string | undefined, hint?: string): ChatModelInfo | undefined {
  const want = hint || 'default'
  const byHint = models.find((m) => m.value === want) ?? models.find((m) => m.value === bareEffort(want))
  if (!model) return byHint
  for (const norm of [(s: string) => s, bare, bareEffort]) {
    const hits = models.filter((m) => norm(m.value) === norm(model) || (!!m.resolved && norm(m.resolved) === norm(model)))
    if (hits.length) return hits.find((m) => m === byHint) ?? hits.find((m) => m.value === model) ?? hits[0]
  }
  return undefined
}

/** Tên ngắn trên nút model: nhãn trong danh mục (bỏ qua mục "default" vì nhãn của nó không nói model nào). */
export function modelLabel(models: readonly ChatModelInfo[] | undefined, model: string | undefined, hint?: string): string {
  if (models && model && !model.includes('[')) {
    const named = (id: string): ChatModelInfo | undefined => models.find((m) => m.value !== 'default' && (m.resolved === id || m.value === id))
    const hit = named(model) ?? named(bareEffort(model))
    if (hit) return hit.label
  }
  return shortModel(model) || shortModel(hint)
}

/** Mức effort chọn được: của model đang dùng; không rõ model nào thì gộp của mọi model. */
export function effortsOf(models: readonly ChatModelInfo[], current: ChatModelInfo | undefined): string[] {
  return current ? (current.efforts ?? []) : [...new Set(models.flatMap((m) => m.efforts ?? []))]
}

/** Mức suy nghĩ nằm trong tên model ("gemini-4-neon-high" của mục "gemini-4-neon"); '' = tên không mang mức nào. */
export function effortInModel(current: ChatModelInfo | undefined, model: string | undefined): string {
  return current && model && model !== current.value && bareEffort(model) === current.value ? (EFFORT_TAIL.exec(model)?.[1] ?? '') : ''
}

/** Mức suy nghĩ hiện trên nút: model đang dùng không có mức đó (hoặc không có mức nào) thì thôi. */
export function shownEffort(current: ChatModelInfo | undefined, effort: string | undefined): string {
  return effort && (!current || current.efforts?.includes(effort)) ? effort : ''
}

// ---------- menu chọn ----------

/** Phím 1-9 trong menu đang mở → vị trí (từ 0) trong `count` mục; null = không phải phím chọn. */
export function digitIndex(k: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean }, count: number): number | null {
  if (k.ctrlKey || k.altKey || k.metaKey || !/^[1-9]$/.test(k.key)) return null
  const i = Number(k.key) - 1
  return i < count ? i : null
}

/** Đi lên / xuống một mục, vòng lại ở hai đầu. */
export const stepIndex = (i: number, by: 1 | -1, count: number): number => (count ? (i + by + count) % count : 0)
