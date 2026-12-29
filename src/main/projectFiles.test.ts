import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Workspace } from '@shared/types'
import { isRunnableFile, MEDIA_KEY, outputRel, pathTokens, readFileBytes, readFileText, serveProjectFile, serveStagFile, statFiles, toolTouches, touchedFiles } from './projectFiles'

let root: string
let ws: Workspace

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'stag-files-'))
  ws = { id: 'ws1', name: 'demo', path: root, vaultPath: join(root, 'demo memory'), createdAt: '2026-01-01T00:00:00.000Z' }
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

describe('toolTouches', () => {
  it('Claude: Write = ghi, Edit/MultiEdit/NotebookEdit = sửa', () => {
    expect(toolTouches({ tool_name: 'Write', tool_input: { file_path: 'C:\\p\\a.png' } }).touches).toEqual([{ path: 'C:\\p\\a.png', kind: 'write' }])
    expect(toolTouches({ tool_name: 'Edit', tool_input: { file_path: 'src/a.ts' } }).touches).toEqual([{ path: 'src/a.ts', kind: 'edit' }])
    expect(toolTouches({ tool_name: 'NotebookEdit', tool_input: { notebook_path: 'n.ipynb' } }).touches).toEqual([{ path: 'n.ipynb', kind: 'edit' }])
    expect(toolTouches({ tool_name: 'Read', tool_input: { file_path: 'a.md' } })).toEqual({ touches: [], shell: [] })
  })

  it('Codex apply_patch: thêm / sửa / xoá / đổi tên', () => {
    const patch = [
      '*** Begin Patch',
      '*** Add File: docs/new.md',
      '+hi',
      '*** Update File: src/old.ts',
      '*** Move to: src/renamed.ts',
      '@@',
      '*** Update File: src/keep.ts',
      '*** Delete File: tmp.txt',
      '*** End Patch'
    ].join('\n')
    expect(toolTouches({ tool_name: 'apply_patch', tool_input: { command: patch } }).touches).toEqual([
      { path: 'docs/new.md', kind: 'write' },
      { path: 'src/old.ts', kind: 'delete' },
      { path: 'src/renamed.ts', kind: 'write' },
      { path: 'src/keep.ts', kind: 'edit' },
      { path: 'tmp.txt', kind: 'delete' }
    ])
  })

  it('lệnh shell: trả về các chữ trông như file', () => {
    expect(toolTouches({ tool_name: 'Bash', tool_input: { command: 'python gen.py --out=out/chart.png' } }).shell).toEqual(['gen.py', 'out/chart.png'])
  })
})

describe('pathTokens', () => {
  it('đọc chữ trong nháy, sau = và bỏ URL / chữ không có đuôi', () => {
    expect(pathTokens(`ffmpeg -i "my clip.mov" -o:final.mp4 https://x.com/a.png 'a b.txt' ls`)).toEqual(['my clip.mov', 'final.mp4', 'a b.txt'])
    expect(pathTokens('echo hi > notes.txt && cat ..')).toEqual(['notes.txt'])
  })
})

describe('outputRel', () => {
  it('giữ hoa thường, bỏ file ngoài dự án, thư mục ẩn, node_modules và vault', () => {
    expect(outputRel(join(root, 'Out', 'Chart.PNG'), ws, root)).toBe('Out/Chart.PNG')
    expect(outputRel('src/a.ts', ws, join(root, 'pkg'))).toBe('pkg/src/a.ts')
    expect(outputRel('C:\\elsewhere\\a.png', ws, root)).toBeNull()
    expect(outputRel('.stag/tasks.json', ws, root)).toBeNull()
    expect(outputRel('node_modules/x/index.js', ws, root)).toBeNull()
    expect(outputRel('demo memory/40 Log/a.md', ws, root)).toBeNull()
  })
})

describe('touchedFiles', () => {
  it('file agent tạo / sửa trong dự án; đọc file thì không tính', async () => {
    expect(await touchedFiles(ws, { tool_name: 'Write', tool_input: { file_path: join(root, 'out', 'a.png') } })).toEqual([{ rel: 'out/a.png', kind: 'write' }])
    expect(await touchedFiles(ws, { tool_name: 'Edit', tool_input: { file_path: 'out/a.png' }, cwd: root })).toEqual([{ rel: 'out/a.png', kind: 'edit' }])
    expect(await touchedFiles(ws, { tool_name: 'Read', tool_input: { file_path: join(root, 'x.md') } })).toEqual([])
    // Không còn ghi gì xuống .stag (dữ liệu cũ của người dùng để nguyên).
    await expect(fs.stat(join(root, '.stag'))).rejects.toThrow()
  })

  it('lệnh shell: chỉ tính file vừa được ghi', async () => {
    await fs.writeFile(join(root, 'chart.png'), 'x')
    await fs.writeFile(join(root, 'gen.py'), 'print(1)')
    const old = new Date(Date.now() - 10 * 60_000)
    await fs.utimes(join(root, 'gen.py'), old, old)
    expect(await touchedFiles(ws, { tool_name: 'Bash', tool_input: { command: 'python gen.py --out chart.png' }, cwd: root })).toEqual([{ rel: 'chart.png', kind: 'write' }])
    await fs.rm(join(root, 'chart.png'))
    expect(await touchedFiles(ws, { tool_name: 'PowerShell', tool_input: { command: 'Remove-Item chart.png' }, cwd: root })).toEqual([])
  })
})

describe('đọc file để xem', () => {
  it('đọc chữ, nhận ra file nhị phân, chặn đường dẫn ra ngoài dự án', async () => {
    await fs.writeFile(join(root, 'a.txt'), 'xin chào')
    await fs.writeFile(join(root, 'b.bin'), Buffer.from([1, 0, 2]))
    expect(await readFileText(ws, 'a.txt')).toEqual({ status: 'ok', text: 'xin chào', truncated: false })
    expect(await readFileText(ws, 'a.txt', 4)).toEqual({ status: 'ok', text: 'xin ', truncated: true })
    expect(await readFileText(ws, 'b.bin')).toEqual({ status: 'binary' })
    expect(await readFileText(ws, 'missing.txt')).toEqual({ status: 'missing' })
    expect(await readFileText(ws, '../outside.txt')).toEqual({ status: 'missing' })
    expect(await statFiles(ws, ['a.txt', 'missing.txt'])).toMatchObject({ 'a.txt': { size: 9 }, 'missing.txt': null })
  })
})

describe('serveProjectFile', () => {
  it('trả cả file hoặc một đoạn (Range), chặn đường dẫn ra ngoài', async () => {
    await fs.writeFile(join(root, 'v.mp4'), '0123456789')
    const full = await serveProjectFile(ws, 'v.mp4', null)
    expect(full.status).toBe(200)
    expect(full.headers.get('content-type')).toBe('video/mp4')
    expect(await full.text()).toBe('0123456789')

    const part = await serveProjectFile(ws, 'v.mp4', 'bytes=2-5')
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 2-5/10')
    expect(await part.text()).toBe('2345')

    expect((await serveProjectFile(ws, 'v.mp4', 'bytes=-3')).headers.get('content-range')).toBe('bytes 7-9/10')
    expect((await serveProjectFile(ws, 'v.mp4', 'bytes=20-')).status).toBe(416)
    expect((await serveProjectFile(ws, '../x.mp4', null)).status).toBe(403)
    expect((await serveProjectFile(ws, 'nope.png', null)).status).toBe(404)
    // Đọc điểm ảnh (CORS) chỉ mở cho URL có đúng khoá của lần chạy.
    const cors = async (q: string): Promise<string | null> => (await serveStagFile(ws, new URL(`stag-file://w/v.mp4${q}`), null)).headers.get('access-control-allow-origin')
    expect([await cors(''), await cors('?k=wrong'), await cors(`?v=1&k=${MEDIA_KEY}`)]).toEqual([null, null, '*'])
  })

  it('junction / symlink trong dự án trỏ ra ngoài → chặn (403), dù chuỗi đường dẫn nằm trong dự án', async () => {
    const outside = await fs.mkdtemp(join(tmpdir(), 'stag-outside-'))
    await fs.writeFile(join(outside, 'secret.png'), 'x')
    await fs.symlink(outside, join(root, 'link'), 'junction')
    expect((await serveProjectFile(ws, 'link/secret.png', null)).status).toBe(403)
    expect(await readFileText(ws, 'link/secret.png')).toEqual({ status: 'missing' })
    expect(await statFiles(ws, ['link/secret.png'])).toEqual({ 'link/secret.png': null })
    await expect(readFileBytes(ws, 'link/secret.png')).rejects.toThrow()
    await fs.rm(outside, { recursive: true, force: true })
  })
})

describe('isRunnableFile (nút "Mở" không chạy file agent tạo)', () => {
  it('nhận ra chương trình / script / lối tắt, kể cả viết hoa hay có dấu chấm cuối', () => {
    for (const f of ['setup.cmd', 'a.BAT', 'x.exe', 'run.ps1', 'note.vbs', 'tool.js', 'app.hta', 'link.lnk', 'site.url', 'x.msi', 'evil.cmd.', 'C:\p\y.scr'])
      expect(isRunnableFile(f), f).toBe(true)
  })
  it('file để xem thì mở bình thường', () => {
    for (const f of ['report.md', 'a.pdf', 'shot.png', 'data.csv', 'deck.pptx', 'index.html', 'notes.txt', 'cmd.md', 'exe'])
      expect(isRunnableFile(f), f).toBe(false)
  })
})
