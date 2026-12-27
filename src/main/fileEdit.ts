// Sửa file chữ bằng tay ở khung bên: đọc bản để sửa, ghi lại mà không đè lên thay đổi của agent. Đường dẫn tính từ gốc workspace.
import { promises as fs } from 'node:fs'
import type { FileEdit } from '@shared/files'
import type { NoteWriteResult, Workspace } from '@shared/types'
import { t } from '@shared/i18n'
import { realPathInside } from './fsutil'
import { noteWriter } from './workLog'

/** File lớn hơn thì chỉ xem: trình soạn trong app sẽ ì. */
export const EDIT_MAX = 2 * 1024 * 1024
const BOM = '\uFEFF'

/** Chữ thật của file; null = không phải UTF-8 (đọc rồi ghi lại sẽ hỏng chữ). */
function decode(buf: Buffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf)
  } catch {
    return null
  }
}

/** Dạng trong trình soạn: không BOM, xuống dòng bằng \n. */
const plain = (raw: string): string => raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')

/**
 * Chữ đã sửa → chữ ghi ra đĩa, giữ BOM và kiểu xuống dòng của `raw`. Dòng không đổi ở đầu và cuối file giữ nguyên từng byte
 * (file lẫn CRLF / LF không bị đổi cả file chỉ vì sửa một dòng); dòng mới theo kiểu xuống dòng có nhiều nhất trong file.
 */
export function keepFormat(raw: string, text: string): string {
  const bom = raw.startsWith(BOM) ? BOM : ''
  const old = raw.slice(bom.length).split(/(?<=\r\n|\n|\r(?!\n))/)
  const next = text.split(/(?<=\n)/)
  const same = (a: string, b: string): boolean => plain(a) === b
  let head = 0
  while (head < old.length && head < next.length && same(old[head], next[head])) head++
  let tail = 0
  while (tail < old.length - head && tail < next.length - head && same(old[old.length - 1 - tail], next[next.length - 1 - tail])) tail++
  const crlf = (raw.match(/\r\n/g) ?? []).length
  const eol = crlf > (raw.match(/\n/g) ?? []).length - crlf ? '\r\n' : '\n'
  const mid = next.slice(head, next.length - tail).map((l) => l.replace(/\n$/, eol))
  return bom + [...old.slice(0, head), ...mid, ...old.slice(old.length - tail)].join('')
}

/** File không sửa bằng tay ở đây được: dữ liệu bên trong của git. */
const isGit = (rel: string): boolean => rel.split(/[\\/]+/).some((s) => s.toLowerCase() === '.git')

export async function readForEdit(ws: Workspace, rel: string): Promise<FileEdit> {
  if (isGit(rel)) return { status: 'locked' }
  try {
    const full = await realPathInside(ws.path, rel)
    if ((await fs.stat(full)).size > EDIT_MAX) return { status: 'tooBig' }
    const buf = await fs.readFile(full)
    const text = buf.subarray(0, 8000).includes(0) ? null : decode(buf)
    return text === null ? { status: 'locked' } : { status: 'ok', text: plain(text) }
  } catch (e) {
    if (['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) return { status: 'missing' }
    throw e
  }
}

/**
 * Lưu bản người dùng sửa. `base` = chữ lúc bắt đầu sửa (dạng trong trình soạn): file trên đĩa đã khác thì không ghi, trả
 * 'conflict'; null = ghi đè luôn (người dùng đã chọn giữ bản của mình).
 */
export async function writeEdit(ws: Workspace, rel: string, text: string, base: string | null): Promise<NoteWriteResult> {
  if (isGit(rel) || Buffer.byteLength(text) > 2 * EDIT_MAX) throw new Error(t('files.notEditable'))
  const full = await realPathInside(ws.path, rel, true)
  // Qua chuỗi ghi chung: file có thể là note của vault mà agent / nhật ký việc đang ghi.
  return noteWriter.exclusive([full], async () => {
    const buf = await fs.readFile(full).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null
      throw e
    })
    const raw = buf && decode(buf)
    if (buf && raw === null) throw new Error(t('files.notEditable'))
    const disk = raw === null ? null : plain(raw)
    if (base !== null && disk !== base) return { status: 'conflict', disk }
    // Ghi thẳng vào file (không ghi file tạm rồi đổi tên): giữ quyền, liên kết cứng, và trình theo dõi của dev server.
    if (disk !== text) await fs.writeFile(full, raw === null ? text : keepFormat(raw, text), 'utf8')
    return { status: 'saved' }
  })
}
