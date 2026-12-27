import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Workspace } from '@shared/types'
import { keepFormat, readForEdit, writeEdit } from './fileEdit'

let ws: Workspace
beforeAll(async () => {
  const path = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'stag-edit-')))
  ws = { id: 'w', name: 'w', path, vaultPath: join(path, 'mem'), createdAt: '' }
})
afterAll(() => fs.rm(ws.path, { recursive: true, force: true }))
const at = (rel: string): string => join(ws.path, rel)

describe('keepFormat', () => {
  it('giữ CRLF và BOM', () => {
    expect(keepFormat('\uFEFFa\r\nb\r\n', 'a\nB\nc\n')).toBe('\uFEFFa\r\nB\r\nc\r\n')
  })
  it('file lẫn CRLF / LF: dòng không sửa giữ nguyên từng byte', () => {
    expect(keepFormat('a\r\nb\nc\r\nd', 'a\nX\nc\nd')).toBe('a\r\nX\r\nc\r\nd')
    expect(keepFormat('a\nb\r\nc\n', 'a\nb\nc\nd\n')).toBe('a\nb\r\nc\nd\n')
  })
  it('xoá hết, file rỗng, thêm / bỏ dòng trống cuối', () => {
    expect(keepFormat('a\r\nb', '')).toBe('')
    expect(keepFormat('', 'x\ny')).toBe('x\ny')
    expect(keepFormat('a\r\n', 'a')).toBe('a')
    expect(keepFormat('a\r\nb', 'a\nb\n')).toBe('a\r\nb\r\n')
  })
  it('dòng lặp lại không bị nhân đôi hay mất', () => {
    expect(keepFormat('x\nx\nx\n', 'x\nx\n')).toBe('x\nx\n')
    expect(keepFormat('x\nx\n', 'x\nx\nx\nx\n')).toBe('x\nx\nx\nx\n')
  })
})

describe('đọc và ghi file sửa tay', () => {
  it('đọc dạng \\n, lưu lại giữ CRLF, chữ Việt nguyên vẹn', async () => {
    await fs.writeFile(at('a.md'), '# Tiêu đề\r\nmột\r\n')
    expect(await readForEdit(ws, 'a.md')).toEqual({ status: 'ok', text: '# Tiêu đề\nmột\n' })
    expect(await writeEdit(ws, 'a.md', '# Tiêu đề\nhai\n', '# Tiêu đề\nmột\n')).toEqual({ status: 'saved' })
    expect(await fs.readFile(at('a.md'), 'utf8')).toBe('# Tiêu đề\r\nhai\r\n')
  })
  it('agent vừa sửa file: không ghi, trả bản trên đĩa; chọn giữ bản của mình thì ghi đè', async () => {
    await fs.writeFile(at('b.txt'), 'agent\n')
    expect(await writeEdit(ws, 'b.txt', 'mine\n', 'old\n')).toEqual({ status: 'conflict', disk: 'agent\n' })
    expect(await fs.readFile(at('b.txt'), 'utf8')).toBe('agent\n')
    expect(await writeEdit(ws, 'b.txt', 'mine\n', null)).toEqual({ status: 'saved' })
    expect(await fs.readFile(at('b.txt'), 'utf8')).toBe('mine\n')
  })
  it('file bị xoá lúc đang sửa → xung đột với disk null', async () => {
    expect(await writeEdit(ws, 'gone.txt', 'x', 'y')).toEqual({ status: 'conflict', disk: null })
    expect(await readForEdit(ws, 'gone.txt')).toEqual({ status: 'missing' })
  })
  it('không sửa file nhị phân, không phải UTF-8, quá lớn, trong .git, ngoài dự án', async () => {
    await fs.writeFile(at('bin'), Buffer.from([1, 0, 2]))
    await fs.writeFile(at('latin.txt'), Buffer.from([0x63, 0xe9, 0x0a]))
    await fs.writeFile(at('big.txt'), 'x'.repeat(2 * 1024 * 1024 + 1))
    expect((await readForEdit(ws, 'bin')).status).toBe('locked')
    expect((await readForEdit(ws, 'latin.txt')).status).toBe('locked')
    expect((await readForEdit(ws, 'big.txt')).status).toBe('tooBig')
    expect((await readForEdit(ws, '.git/config')).status).toBe('locked')
    await expect(writeEdit(ws, 'latin.txt', 'x', null)).rejects.toThrow()
    await expect(writeEdit(ws, '.git/config', 'x', null)).rejects.toThrow()
    await expect(writeEdit(ws, '../x.txt', 'x', null)).rejects.toThrow()
    await expect(readForEdit(ws, '../x.txt')).rejects.toThrow()
    expect([...(await fs.readFile(at('latin.txt')))]).toEqual([0x63, 0xe9, 0x0a])
  })
})
