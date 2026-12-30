import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { renameRetry } from './jsonFile'

/**
 * Ghi file nằm trong thư mục dự án (note của vault, tasks.json, index.json của Inspect).
 *
 * File đã có thì ghi THẲNG vào nó, không ghi file tạm rồi đổi tên đè: Google Drive coi đổi tên đè là thay file, tách nội
 * dung cũ thành một file mới. File do tài khoản Google khác làm chủ (thư mục được chia sẻ) thì bản cũ đó hiện ra ở ngoài
 * cùng My Drive, mỗi lần lưu một bản (xem vault "Learnings").
 *
 * Ghi thẳng thì tắt máy giữa chừng để lại file dở, nên trước khi ghi app cất bản cũ + bản mới vào một nhật ký trong
 * userData, ghi xong thì xoá. Lần mở sau còn nhật ký và file đúng là đang dở → ghi nốt bản mới.
 */

interface Journal {
  file: string
  at: number
  /** base64 */
  old: string
  next: string
}

/** Nhật ký của file chưa với tới được (ổ Drive chưa gắn…) giữ tối đa chừng này. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000
const BUSY = ['EPERM', 'EBUSY', 'EACCES']

let journalDir: string | null = null
/** Lần ghi dở chưa xử lý được: đường dẫn file (chữ thường) → file nhật ký. */
const pending = new Map<string, string>()

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const keyOf = (file: string): string => resolve(file).toLowerCase()
const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? ''

/** Gọi một lần lúc mở app, trước khi đọc file nào của workspace: nhớ chỗ để nhật ký và ghi nốt các lần ghi dở. */
export async function initSafeWrite(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
  journalDir = dir
  pending.clear()
  for (const name of await fs.readdir(dir)) {
    if (!name.endsWith('.json')) continue
    const path = join(dir, name)
    const j = await readJournal(path)
    // Nhật ký dở: app tắt trước khi đụng tới file thật.
    if (!j) await fs.rm(path, { force: true }).catch(() => {})
    else {
      pending.set(keyOf(j.file), path)
      await recoverFile(j.file).catch((e) => console.error('[safeWrite] could not recover', j.file, (e as Error).message))
    }
  }
}

/** Ghi nốt lần ghi dở của `file` (nếu có). Gọi trước khi đọc để sửa file. */
export async function recoverFile(file: string): Promise<void> {
  if (!pending.size) return
  const target = await fs.realpath(file).catch(() => file)
  const path = pending.get(keyOf(target))
  if (!path) return
  const done = async (): Promise<void> => {
    pending.delete(keyOf(target))
    await fs.rm(path, { force: true }).catch(() => {})
  }
  const j = await readJournal(path)
  if (!j) return done()
  let live: Buffer
  try {
    live = await fs.readFile(target)
  } catch (e) {
    // Thư mục còn mà file mất = người dùng đã xoá / chuyển nó. Cả thư mục không thấy = ổ chưa gắn: để lần sau.
    const deleted = codeOf(e) === 'ENOENT' && (await fs.stat(dirname(target)).then(() => true, () => false))
    if (deleted || Date.now() - j.at > KEEP_MS) await done()
    return
  }
  const next = Buffer.from(j.next, 'base64')
  if (isTorn(live, Buffer.from(j.old, 'base64'), next)) {
    await overwrite(target, next)
    console.warn('[safeWrite] finished an interrupted write', target)
  }
  await done()
}

/**
 * `live` là bản ghi dở từ `old` sang `next`? Ghi đè từ đầu file rồi mới cắt đuôi, nên mỗi byte phải là của bản mới, bản
 * cũ, hoặc 0 (mất điện: đĩa có chỗ mà chưa có dữ liệu). Khác thế = có người đã sửa file sau đó → không đụng vào.
 */
export function isTorn(live: Buffer, old: Buffer, next: Buffer): boolean {
  if (live.equals(next) || live.equals(old)) return false
  if (!live.length) return true
  if (live.length > Math.max(old.length, next.length)) return false
  if (live.length < old.length && live.length !== next.length) return false
  for (let i = 0; i < live.length; i++) if (live[i] !== next[i] && live[i] !== old[i] && live[i] !== 0) return false
  return true
}

/** Ghi `text` vào `file` (tạo cả thư mục nếu thiếu). `file` là symlink thì ghi vào file thật nó trỏ tới. */
export async function writeFileSafe(file: string, text: string): Promise<void> {
  const target = await fs.realpath(file).catch(() => file)
  const next = Buffer.from(text, 'utf8')
  let old: Buffer
  try {
    old = await fs.readFile(target)
  } catch (e) {
    if (codeOf(e) !== 'ENOENT') throw e
    return create(target, next)
  }
  if (old.equals(next)) return
  const path = await writeJournal({ file: target, at: Date.now(), old: old.toString('base64'), next: next.toString('base64') })
  try {
    await overwrite(target, next)
  } catch (e) {
    // Lỗi giữa chừng (đầy đĩa, mất ổ…): trả lại bản cũ. Không trả được thì giữ nhật ký cho lần sau.
    const restored = await restore(target, old)
    if (path && restored) await fs.rm(path, { force: true }).catch(() => {})
    else if (path) pending.set(keyOf(target), path)
    throw e
  }
  if (path) await fs.rm(path, { force: true }).catch(() => {})
}

async function restore(target: string, old: Buffer): Promise<boolean> {
  try {
    if (!(await fs.readFile(target)).equals(old)) await overwrite(target, old)
    return true
  } catch {
    return false
  }
}

/** File chưa có: ghi file tạm ẩn cùng thư mục rồi đổi tên (không đè lên gì nên Drive không tách bản cũ). */
async function create(target: string, data: Buffer): Promise<void> {
  await fs.mkdir(dirname(target), { recursive: true })
  const tmp = join(dirname(target), `.${basename(target)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`)
  try {
    await fs.writeFile(tmp, data)
    await renameRetry(tmp, target)
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {})
    throw e
  }
}

/** Ghi đè tại chỗ: không cắt file về 0 trước, để trình khác đọc giữa chừng không thấy file rỗng. */
async function overwrite(target: string, data: Buffer): Promise<void> {
  const h = await openRetry(target)
  try {
    await h.writeFile(data)
    await h.truncate(data.length)
    await h.sync()
  } finally {
    await h.close()
  }
}

/** Windows: file có thể vướng tạm (trình diệt virus, Drive đang tải lên) → thử lại vài lần. */
async function openRetry(target: string): Promise<fs.FileHandle> {
  for (let i = 0; ; i++) {
    try {
      return await fs.open(target, 'r+')
    } catch (e) {
      if (i >= 4 || !BUSY.includes(codeOf(e))) throw e
      await sleep(40 * (i + 1))
    }
  }
}

async function writeJournal(j: Journal): Promise<string | null> {
  if (!journalDir) return null
  const path = join(journalDir, `${Date.now()}-${randomBytes(4).toString('hex')}.json`)
  const h = await fs.open(path, 'wx')
  try {
    await h.writeFile(JSON.stringify(j), 'utf8')
    // Phải xuống đĩa trước khi đụng tới file thật.
    await h.sync()
  } finally {
    await h.close()
  }
  return path
}

async function readJournal(path: string): Promise<Journal | null> {
  try {
    const j = JSON.parse(await fs.readFile(path, 'utf8')) as Partial<Journal>
    return typeof j.file === 'string' && typeof j.old === 'string' && typeof j.next === 'string' ? { file: j.file, at: j.at ?? 0, old: j.old, next: j.next } : null
  } catch {
    return null
  }
}

/**
 * Đọc một file JSON của dự án; null = không có file. Không phải JSON thì đọc lại vài lần trước khi trả về bản hỏng: bản
 * app khác có thể đang ghi thẳng vào nó.
 */
export async function readJsonSettled(file: string): Promise<string | null> {
  await recoverFile(file).catch(() => {})
  for (let i = 0; ; i++) {
    const raw = await fs.readFile(file, 'utf8').catch(() => null)
    if (raw === null) return null
    try {
      JSON.parse(raw)
      return raw
    } catch {
      if (i >= 3) return raw
      await sleep(50 * (i + 1))
    }
  }
}
