import { randomUUID } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import { extname } from 'node:path'
import { Readable } from 'node:stream'
import { t as tr } from '@shared/i18n'
import { projectRel } from '@shared/scope'
import type { Agent, FileStat, FileText, Workspace } from '@shared/types'
import type { HookPayload } from './board'
import { realPathInside } from './fsutil'
import { shellCommand } from './scopeGuard'

/** Lệnh shell: file nhắc tới trong lệnh và vừa đổi trong khoảng này mới tính là output của lệnh. */
const SHELL_RECENT_MS = 120_000
/** Đọc cả file (PDF, Office, zip, font…) để xem trước trong app: tối đa chừng này byte. */
export const MAX_BYTES = 150 * 1024 * 1024
/** Xem trước dạng chữ tối đa chừng này byte. */
const MAX_TEXT = 512 * 1024
/** Thư mục không bao giờ tính là output (ngoài các thư mục ẩn `.git`, `.stag`, `.sessions`…). */
const SKIP_SEGMENTS = new Set(['node_modules', '__pycache__'])

/** 'write' = tạo hoặc ghi đè cả file; 'edit' = sửa một phần; 'delete' = xoá. */
export type TouchKind = 'write' | 'edit' | 'delete'
export type Touch = { path: string; kind: TouchKind }

/**
 * File một lần gọi tool có thể vừa tạo / sửa / xoá (chưa lọc theo dự án). Claude: Write = ghi cả file,
 * Edit/MultiEdit/NotebookEdit = sửa. Codex: apply_patch (Add/Update/Delete File, Move to). Lệnh shell: mọi
 * chữ trông như đường dẫn file (có đuôi) — bên gọi kiểm lại trên đĩa (xem `shellTouches`).
 */
export function toolTouches(p: HookPayload): { touches: Touch[]; shell: string[] } {
  const input = p.tool_input ?? {}
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
  switch (p.tool_name) {
    case 'Write': {
      const f = str(input.file_path)
      return { touches: f ? [{ path: f, kind: 'write' }] : [], shell: [] }
    }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit': {
      const f = str(input.file_path) ?? str(input.notebook_path)
      return { touches: f ? [{ path: f, kind: 'edit' }] : [], shell: [] }
    }
    case 'apply_patch': {
      const patch = str(input.command) ?? str(input.patch) ?? ''
      const touches: Touch[] = []
      for (const m of patch.matchAll(/^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/gm)) {
        const path = m[2].trim()
        if (m[1] === 'Move to') {
          // "Update File: a" + "Move to: b": a không còn, b là file mới.
          const prev = touches[touches.length - 1]
          if (prev?.kind === 'edit') prev.kind = 'delete'
          touches.push({ path, kind: 'write' })
        } else touches.push({ path, kind: m[1] === 'Update File' ? 'edit' : m[1] === 'Delete File' ? 'delete' : 'write' })
      }
      return { touches, shell: [] }
    }
  }
  const cmd = shellCommand(p)
  return { touches: [], shell: cmd ? pathTokens(cmd) : [] }
}

/** Các chữ trong lệnh shell trông như đường dẫn file có đuôi (trong nháy, sau `=`, hoặc chữ liền). */
export function pathTokens(cmd: string): string[] {
  const out = new Set<string>()
  for (const m of cmd.matchAll(/'([^'\n]+)'|"([^"\n]+)"|([^\s'"`|;&<>(),]+)/g)) {
    let t = m[1] ?? m[2] ?? m[3]
    // --out=chart.png, -o:file.txt
    if (!m[1] && !m[2]) t = t.replace(/^-{1,2}[\w-]*[=:]/, '').replace(/^\w+=/, '')
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) continue
    if (/\.[A-Za-z0-9]{1,8}$/.test(t) && !/^\.+$/.test(t)) out.add(t)
    if (out.size >= 40) break
  }
  return [...out]
}

/** Đường dẫn tương đối so với dự án, giữ hoa thường của đường dẫn gốc khi được; null = không phải output. */
export function outputRel(path: string, ws: Workspace, cwd: string): string | null {
  const rel = projectRel(path, ws.path, cwd)
  if (!rel) return null
  const segs = rel.split('/')
  if (segs.some((s) => s.startsWith('.') || SKIP_SEGMENTS.has(s))) return null
  // Note của vault là bộ nhớ của agent, không phải output (xem ở mục Vault).
  const vault = projectRel(ws.vaultPath, ws.path)
  if (vault !== null && (vault === '' || rel === vault || rel.startsWith(`${vault}/`))) return null
  const norm = path.replace(/\\/g, '/')
  return norm.length >= rel.length && norm.slice(-rel.length).toLowerCase() === rel ? norm.slice(-rel.length) : rel
}

/** Đuôi file Windows chạy được khi mở bằng shell (chương trình, script, lối tắt). */
const RUNNABLE = /\.(exe|com|bat|cmd|ps1|psm1|psd1|vbs|vbe|js|jse|wsf|wsh|hta|msc|msi|msp|mst|scr|cpl|lnk|url|pif|reg|jar|appref-ms|application|gadget|inf|scf|settingcontent-ms|library-ms|search-ms|sys|dll)$/i

/**
 * File mở bằng shell sẽ chạy (không phải để xem). File do agent tạo: nút "Mở" không được chạy nó, kẻo agent bị
 * prompt-injection viết một `.cmd` rồi chờ người dùng bấm, lách bước duyệt lệnh Bash.
 */
export function isRunnableFile(path: string): boolean {
  return RUNNABLE.test(path.replace(/[\s.]+$/, ''))
}

/**
 * Đường dẫn thật của `rel` trong dự án (đã giải symlink / junction); chặn đường dẫn thoát ra ngoài, kể cả qua
 * junction trỏ ra ngoài. File chưa có: lỗi ENOENT, trừ khi `missingOk` (khi đó vẫn kiểm tra thư mục cha).
 */
export async function projectPath(ws: Workspace, rel: string, missingOk = false): Promise<string> {
  // Rỗng / "." = chính thư mục dự án, không phải file.
  if (!String(rel ?? '').split(/[\\/]+/).some((s) => s && s !== '.')) throw new Error(tr('preview.err.outside'))
  return realPathInside(ws.path, String(rel), missingOk)
}

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  pdf: 'application/pdf',
  css: 'text/css; charset=utf-8'
}

/**
 * Khoá của lần chạy này. Trang app phải đọc được điểm ảnh của video để chụp cảnh, tức là file phải trả về với CORS mở; mở cho
 * mọi yêu cầu thì trang plugin cũng đọc được file dự án. Chỉ URL mang khoá (trang app hỏi qua IPC) mới được mở.
 */
export const MEDIA_KEY = randomUUID()

/** `serveProjectFile` cho một URL `stag-file://…`: mở CORS khi có đúng khoá. */
export async function serveStagFile(ws: Workspace, url: URL, range: string | null): Promise<Response> {
  const res = await serveProjectFile(ws, decodeURIComponent(url.pathname.replace(/^\/+/, '')), range)
  if (url.searchParams.get('k') === MEDIA_KEY) res.headers.set('Access-Control-Allow-Origin', '*')
  return res
}

/**
 * Trả file của dự án cho giao thức `stag-file://<workspaceId>/<rel>` (ảnh / video ở khung bên).
 * Hỗ trợ Range để tua video. Chỉ file trong thư mục dự án; luôn kèm `nosniff` + CSP chặn script (SVG).
 */
export async function serveProjectFile(ws: Workspace, rel: string, range: string | null): Promise<Response> {
  let full: string
  try {
    full = await projectPath(ws, rel, true)
  } catch {
    return new Response('Forbidden', { status: 403 })
  }
  let size: number
  try {
    const st = await fs.stat(full)
    if (!st.isFile()) return new Response('Not found', { status: 404 })
    size = st.size
  } catch {
    return new Response('Not found', { status: 404 })
  }
  const headers: Record<string, string> = {
    'Content-Type': MIME[extname(full).slice(1).toLowerCase()] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'",
    'Cache-Control': 'no-cache'
  }
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim())
  if (m && (m[1] || m[2]) && size > 0) {
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
    let end = m[1] && m[2] ? Number(m[2]) : size - 1
    end = Math.min(end, size - 1)
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    start = Math.max(0, start)
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`
    headers['Content-Length'] = String(end - start + 1)
    return new Response(Readable.toWeb(createReadStream(full, { start, end })) as ReadableStream, { status: 206, headers })
  }
  headers['Content-Length'] = String(size)
  return new Response(Readable.toWeb(createReadStream(full)) as ReadableStream, { status: 200, headers })
}

/** Thông tin file trên đĩa (null = không còn, hoặc nằm ngoài dự án). */
export async function statFiles(ws: Workspace, rels: string[]): Promise<Record<string, FileStat | null>> {
  const out: Record<string, FileStat | null> = {}
  await Promise.all(
    rels.map(async (rel) => {
      try {
        const st = await fs.stat(await projectPath(ws, rel))
        out[rel] = st.isFile() ? { size: st.size, mtime: st.mtime.toISOString() } : null
      } catch {
        out[rel] = null
      }
    })
  )
  return out
}

/** Nội dung chữ để xem trước (tối đa `max` ≤ MAX_TEXT byte; có byte 0 trong đoạn đầu → coi là file nhị phân). */
export async function readFileText(ws: Workspace, rel: string, max = MAX_TEXT): Promise<FileText> {
  let handle: fs.FileHandle
  try {
    handle = await fs.open(await projectPath(ws, rel), 'r')
  } catch {
    return { status: 'missing' }
  }
  try {
    const { size } = await handle.stat()
    const buf = Buffer.alloc(Math.min(size, Math.max(1, Math.min(max, MAX_TEXT))))
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
    const data = buf.subarray(0, bytesRead)
    if (data.subarray(0, 8192).includes(0)) return { status: 'binary' }
    // Cắt giữa ký tự nhiều byte thì bỏ ký tự hỏng ở cuối.
    return { status: 'ok', text: data.toString('utf8').replace(/�+$/, ''), truncated: size > bytesRead }
  } finally {
    await handle.close()
  }
}

/** Cả nội dung file, để renderer tự hiện (PDF, Word, Excel, PowerPoint, zip, font). null = không còn file. */
export async function readFileBytes(ws: Workspace, rel: string): Promise<Uint8Array | null> {
  const full = await projectPath(ws, rel, true)
  let size: number
  try {
    size = (await fs.stat(full)).size
  } catch {
    return null
  }
  if (size > MAX_BYTES) throw new Error(tr('preview.err.tooLarge', { size: Math.round(size / 1024 / 1024), max: MAX_BYTES / 1024 / 1024 }))
  return new Uint8Array(await fs.readFile(full))
}

/**
 * File trong dự án mà một lần gọi tool vừa tạo / sửa / xoá (hook PostToolUse), cho sự kiện `artifact.written` của plugin.
 * Lệnh shell chỉ là đoán: file nhắc tới trong lệnh mà vừa được ghi (mtime mới), đủ cho `python gen.py --out a.png`,
 * `echo … > notes.txt`.
 */
export async function touchedFiles(ws: Workspace, p: HookPayload): Promise<Array<{ rel: string; kind: TouchKind }>> {
  const cwd = p.cwd ?? ws.path
  const { touches, shell } = toolTouches(p)
  const out: Array<{ rel: string; kind: TouchKind }> = []
  for (const t of touches) {
    const rel = outputRel(t.path, ws, cwd)
    if (rel) out.push({ rel, kind: t.kind })
  }
  const now = Date.now()
  for (const token of shell) {
    const rel = outputRel(token, ws, cwd)
    if (!rel || out.some((o) => o.rel.toLowerCase() === rel.toLowerCase())) continue
    try {
      const st = await fs.stat(await projectPath(ws, rel))
      if (st.isFile() && now - st.mtimeMs < SHELL_RECENT_MS && st.mtimeMs <= now + 5000) out.push({ rel, kind: 'write' })
    } catch {
      // Không có file đó, hoặc nằm ngoài dự án.
    }
  }
  return out
}

/** Báo từng file agent vừa tạo / sửa / xoá. */
export type OnTouched = (ws: Workspace, agent: Agent, files: Array<{ rel: string; kind: TouchKind }>) => void
