import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initSafeWrite, isTorn, readJsonSettled, recoverFile, writeFileSafe } from './safeWrite'

let root: string
let journal: string
let file: string

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'stag-safewrite-'))
  journal = join(root, 'journal')
  file = join(root, 'vault', 'n.md')
  await fs.mkdir(join(root, 'vault'))
  await initSafeWrite(journal)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(root, { recursive: true, force: true })
})

const b64 = (s: string): string => Buffer.from(s).toString('base64')
const leave = (old: string, next: string, at = Date.now(), target = file): Promise<void> =>
  fs.writeFile(join(journal, 'x.json'), JSON.stringify({ file: target, at, old: b64(old), next: b64(next) }))

describe('writeFileSafe', () => {
  it('ghi đè tại chỗ, dài hơn lẫn ngắn hơn, không gọi rename, không để lại nhật ký', async () => {
    await fs.writeFile(file, 'một hai ba')
    const ino = (await fs.stat(file, { bigint: true })).ino
    const rename = vi.spyOn(fs, 'rename')
    for (const text of ['một hai ba bốn năm', 'ngắn', '']) {
      await writeFileSafe(file, text)
      expect(await fs.readFile(file, 'utf8')).toBe(text)
    }
    expect(rename).not.toHaveBeenCalled()
    expect((await fs.stat(file, { bigint: true })).ino).toBe(ino)
    expect(await fs.readdir(journal)).toEqual([])
    expect(await fs.readdir(join(root, 'vault'))).toEqual(['n.md'])
  })

  it('cất nhật ký trước khi mở file thật; mở không được → báo lỗi, file còn nguyên, xoá nhật ký', async () => {
    await fs.writeFile(file, 'cũ')
    const open = fs.open.bind(fs)
    let seen: string[] = []
    vi.spyOn(fs, 'open').mockImplementation(async (p, flags, mode) => {
      if (flags !== 'r+') return open(p, flags, mode)
      seen = await fs.readdir(journal)
      throw Object.assign(new Error('disk'), { code: 'EIO' })
    })
    await expect(writeFileSafe(file, 'mới')).rejects.toThrow('disk')
    expect(seen).toHaveLength(1)
    expect(await fs.readFile(file, 'utf8')).toBe('cũ')
    expect(await fs.readdir(journal)).toEqual([])
  })

  it('file vướng tạm (EBUSY) → thử lại', async () => {
    await fs.writeFile(file, 'cũ')
    const open = fs.open.bind(fs)
    let n = 0
    vi.spyOn(fs, 'open').mockImplementation(async (p, flags, mode) => {
      if (flags === 'r+' && n++ < 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      return open(p, flags, mode)
    })
    await writeFileSafe(file, 'mới')
    expect(n).toBe(3)
    expect(await fs.readFile(file, 'utf8')).toBe('mới')
  })
})

describe('khôi phục lần ghi dở', () => {
  it.each([
    ['nửa mới nửa cũ', 'aaaaaaaa', 'bbbbbbbb', 'bbbaaaaa'],
    ['đã ghi hết, chưa cắt đuôi', 'aaaaaaaa', 'bbb', 'bbbaaaaa'],
    ['đang nối dài', 'aa', 'aabbbbbb', 'aabbb'],
    ['mất điện để lại byte 0', 'aa', 'aabbbb', 'aab\0\0\0'],
    ['rỗng', 'aa', 'bb', '']
  ])('%s → ghi nốt bản mới lúc mở app', async (_l, old, next, live) => {
    await fs.writeFile(file, live)
    await leave(old, next)
    await initSafeWrite(journal)
    expect(await fs.readFile(file, 'utf8')).toBe(next)
    expect(await fs.readdir(journal)).toEqual([])
  })

  it('file đã được người khác sửa, hoặc còn nguyên bản cũ → không đụng vào', async () => {
    for (const live of ['aa\nsửa tay\n', 'aa\n', 'a']) {
      await fs.writeFile(file, live)
      await leave('aa\n', 'aa\nbb\n')
      await initSafeWrite(journal)
      expect(await fs.readFile(file, 'utf8')).toBe(live)
      expect(await fs.readdir(journal)).toEqual([])
    }
  })

  it('ổ chưa gắn → giữ nhật ký, ghi nốt khi file hiện ra; file đã bị xoá hoặc nhật ký quá cũ → bỏ', async () => {
    const away = join(root, 'drive', 'n.md')
    await leave('aaaa', 'bbbb', Date.now(), away)
    await initSafeWrite(journal)
    expect(await fs.readdir(journal)).toEqual(['x.json'])
    await fs.mkdir(join(root, 'drive'))
    await fs.writeFile(away, 'bbaa')
    await recoverFile(away)
    expect(await fs.readFile(away, 'utf8')).toBe('bbbb')
    expect(await fs.readdir(journal)).toEqual([])

    await leave('a', 'b')
    await initSafeWrite(journal)
    expect(await fs.readdir(journal)).toEqual([])
    await leave('a', 'b', 1, join(root, 'gone', 'n.md'))
    await initSafeWrite(journal)
    expect(await fs.readdir(journal)).toEqual([])
  })

  it('nhật ký dở (tắt máy trước khi đụng tới file) → bỏ', async () => {
    await fs.writeFile(file, 'cũ')
    await fs.writeFile(join(journal, 'x.json'), '{"file":')
    await initSafeWrite(journal)
    expect(await fs.readdir(journal)).toEqual([])
    expect(await fs.readFile(file, 'utf8')).toBe('cũ')
  })

  it('isTorn: bản cũ / bản mới nguyên vẹn không phải là dở', () => {
    const b = Buffer.from
    expect(isTorn(b('aa'), b('aa'), b('bb'))).toBe(false)
    expect(isTorn(b('bb'), b('aa'), b('bb'))).toBe(false)
    expect(isTorn(b('ba'), b('aa'), b('bb'))).toBe(true)
  })
})

it('readJsonSettled: đọc trúng lúc đang ghi dở → đọc lại tới khi là JSON', async () => {
  await fs.writeFile(file, '{"a":')
  setTimeout(() => void fs.writeFile(file, '{"a":1}'), 60)
  expect(await readJsonSettled(file)).toBe('{"a":1}')
  expect(await readJsonSettled(join(root, 'none.json'))).toBeNull()
})
