import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentStatus } from '@shared/types'
import {
  claudeChromeDefault,
  claudeConfigDir,
  contextPercent,
  userPermissionMode,
  userStatusLine,
  mergeContext,
  parseStatusLine
} from './context'

describe('parseStatusLine', () => {
  // Rút gọn theo schema trong docs statusline của Claude Code.
  const body = {
    session_id: 's1',
    model: { id: 'claude-opus-5-5', display_name: 'Opus' },
    context_window: {
      total_input_tokens: 85382,
      context_window_size: 1000000,
      used_percentage: 8,
      current_usage: { input_tokens: 2, output_tokens: 1289, cache_creation_input_tokens: 4560, cache_read_input_tokens: 80820 }
    }
  }

  it('lấy kích thước cửa sổ và token đầu vào (không tính output)', () => {
    expect(parseStatusLine(body)).toEqual({ sessionId: 's1', used: 85382, size: 1000000 })
  })

  it('current_usage null (trước lượt đầu / sau /compact): chỉ có kích thước', () => {
    const b = { ...body, context_window: { context_window_size: 200000, current_usage: null } }
    expect(parseStatusLine(b)).toEqual({ sessionId: 's1', used: null, size: 200000 })
  })

  it('dữ liệu lạ không làm hỏng', () => {
    expect(parseStatusLine(null)).toEqual({ sessionId: null, used: null, size: null })
    expect(parseStatusLine({ context_window: { context_window_size: 'x' } })).toEqual({ sessionId: null, used: null, size: null })
  })
})

describe('mergeContext / contextPercent', () => {
  it('nhận số đo mới hơn, giữ kích thước khi nguồn mới không có', () => {
    const a = mergeContext(undefined, { size: 1000000, used: null, at: '2026-10-08T10:00:00Z' })
    expect(a).toBeUndefined() // chưa có số token thì chưa có gì để hiện
    const b = mergeContext(undefined, { used: 5000, at: '2026-10-08T10:00:00Z' })
    expect(b).toEqual({ used: 5000, size: null, at: '2026-10-08T10:00:00Z' })
    const c = mergeContext(b, { size: 200000, used: null, at: '2026-10-08T10:00:05Z' })
    expect(c).toEqual({ used: 5000, size: 200000, at: '2026-10-08T10:00:00Z' })
    const d = mergeContext(c, { used: 9000, at: '2026-10-08T10:00:06Z' })
    expect(d).toEqual({ used: 9000, size: 200000, at: '2026-10-08T10:00:06Z' })
  })

  it('bỏ số đo cũ hơn số đang có (nguồn tới lệch nhau)', () => {
    const cur = { used: 9000, size: 200000, at: '2026-10-08T10:00:06Z' }
    expect(mergeContext(cur, { used: 100, at: '2026-10-08T09:00:00Z' })).toBe(cur)
  })

  it('% theo kích thước cửa sổ', () => {
    expect(contextPercent({ used: 50000, size: 200000, at: '' })).toBe(25)
    expect(contextPercent({ used: 50000, size: null, at: '' })).toBeNull()
    expect(contextPercent(undefined)).toBeNull()
    expect(contextPercent({ used: 300000, size: 200000, at: '' })).toBe(100)
  })
})

describe('userStatusLine', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), 'stag-ctx-'))
    await fs.mkdir(join(dir, 'home'), { recursive: true })
    await fs.mkdir(join(dir, 'proj', '.claude'), { recursive: true })
  })
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('không file nào có statusLine → null; file hỏng bỏ qua', async () => {
    await fs.writeFile(join(dir, 'home', 'settings.json'), '{"model":"opus"}')
    await fs.writeFile(join(dir, 'proj', '.claude', 'settings.json'), '{hỏng')
    expect(await userStatusLine(join(dir, 'proj'), join(dir, 'home'))).toBeNull()
  })

  it('lấy lệnh theo thứ tự ưu tiên local > dự án > user', async () => {
    const sl = (command: string): string => JSON.stringify({ statusLine: { type: 'command', command } })
    await fs.writeFile(join(dir, 'home', 'settings.json'), sl('user'))
    expect(await userStatusLine(join(dir, 'proj'), join(dir, 'home'))).toBe('user')
    await fs.writeFile(join(dir, 'proj', '.claude', 'settings.json'), sl('project'))
    expect(await userStatusLine(join(dir, 'proj'), join(dir, 'home'))).toBe('project')
    await fs.writeFile(join(dir, 'proj', '.claude', 'settings.local.json'), sl('local'))
    expect(await userStatusLine(join(dir, 'proj'), join(dir, 'home'))).toBe('local')
  })

  it('permissions.defaultMode: cùng thứ tự, file hỏng bỏ qua', async () => {
    const at = (): Promise<string | null> => userPermissionMode(join(dir, 'proj'), join(dir, 'home'))
    expect(await at()).toBeNull()
    await fs.writeFile(join(dir, 'home', 'settings.json'), '{"permissions":{"defaultMode":"acceptEdits"}}')
    await fs.writeFile(join(dir, 'proj', '.claude', 'settings.json'), '{hỏng')
    expect(await at()).toBe('acceptEdits')
    await fs.writeFile(join(dir, 'proj', '.claude', 'settings.local.json'), '{"permissions":{"defaultMode":"plan"}}')
    expect(await at()).toBe('plan')
  })

  it('CLAUDE_CONFIG_DIR đổi thư mục cấu hình', () => {
    expect(claudeConfigDir({ CLAUDE_CONFIG_DIR: 'D:\\cfg' }, 'C:\\home')).toBe('D:\\cfg')
    expect(claudeConfigDir({}, 'C:\\home')).toBe(join('C:\\home', '.claude'))
  })
})

describe('claudeChromeDefault', () => {
  let home: string
  beforeEach(async () => {
    home = await fs.mkdtemp(join(tmpdir(), 'stag-chrome-'))
  })
  afterEach(async () => {
    await fs.rm(home, { recursive: true, force: true })
  })
  const write = (text: string, dir = home): Promise<void> => fs.writeFile(join(dir, '.claude.json'), text)

  it('chỉ bật khi người dùng đã bật mặc định', async () => {
    await write('{"claudeInChromeDefaultEnabled":true}')
    expect(await claudeChromeDefault({}, home)).toBe(true)
    await write('{"claudeInChromeDefaultEnabled":false}')
    expect(await claudeChromeDefault({}, home)).toBe(false)
    await write('{"cachedChromeExtensionInstalled":true}')
    expect(await claudeChromeDefault({}, home)).toBe(false)
  })

  it('thiếu file / file hỏng → tắt', async () => {
    expect(await claudeChromeDefault({}, home)).toBe(false)
    await write('{hỏng')
    expect(await claudeChromeDefault({}, home)).toBe(false)
    await write('null')
    expect(await claudeChromeDefault({}, home)).toBe(false)
  })

  it('đọc ở CLAUDE_CONFIG_DIR khi đặt biến đó', async () => {
    const dir = join(home, 'cfg')
    await fs.mkdir(dir)
    await write('{"claudeInChromeDefaultEnabled":true}', dir)
    expect(await claudeChromeDefault({ CLAUDE_CONFIG_DIR: dir }, home)).toBe(true)
  })
})
