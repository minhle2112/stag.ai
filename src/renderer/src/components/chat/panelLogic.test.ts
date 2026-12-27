import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ChatContextUsage, ChatItem, ChatTask } from '@shared/chat'
import { getLocale, setLocale } from '@shared/i18n'
import { contextRows, detailGroups, detailName, lastSentAt, pctText, taskDoing, taskElapsed, tasksView } from './panelLogic'

const before = getLocale()
beforeAll(() => setLocale('vi'))
afterAll(() => setLocale(before))

// Số thật từ /context của Claude Code 2.1.358.
const usage: ChatContextUsage = {
  totalTokens: 37419,
  maxTokens: 400000,
  percentage: 9,
  autoCompactAt: 367000,
  categories: [
    { name: 'System prompt', tokens: 3585, kind: 'used' },
    { name: 'System tools', tokens: 18705, kind: 'used' },
    { name: 'System tools (deferred)', tokens: 17713, kind: 'deferred' },
    { name: 'Custom agents', tokens: 1380, kind: 'used' },
    { name: 'Memory files', tokens: 96, kind: 'used' },
    { name: 'Skills', tokens: 9967, kind: 'used' },
    { name: 'Messages', tokens: 3686, kind: 'used' },
    { name: 'Autocompact buffer', tokens: 33000, kind: 'buffer' },
    { name: 'Free space', tokens: 329581, kind: 'free' }
  ],
  details: []
}

describe('contextRows', () => {
  it('xếp đang dùng → trống → chừa để nén → chưa nạp, tổng phần dùng khớp', () => {
    const v = contextRows(usage)
    expect(v.rows.map((r) => r.kind)).toEqual(['used', 'used', 'used', 'used', 'used', 'used', 'free', 'buffer', 'deferred'])
    expect(v.rows.filter((r) => r.kind === 'used').reduce((n, r) => n + r.tokens, 0)).toBe(37419)
    expect(v.rows.find((r) => r.kind === 'free')?.tokens).toBe(329581)
    expect(v.autoAt).toEqual({ tokens: 367000, pct: 91.75 })
    expect(new Set(v.rows.filter((r) => r.kind === 'used').map((r) => r.color)).size).toBe(6)
  })
  it('nhận ra nhóm chỉ theo tên khi CLI không gửi kind; nhóm lạ giữ nguyên tên', () => {
    const v = contextRows({
      ...usage,
      autoCompactAt: undefined,
      categories: [
        { name: 'MCP tools (deferred)', tokens: 500, deferred: true },
        { name: 'Something new', tokens: 10 },
        { name: 'Skills', tokens: 0 },
        { name: 'Compact buffer', tokens: 3000 },
        { name: 'Free space', tokens: 1 }
      ]
    })
    expect(v.rows.map((r) => [r.label, r.kind])).toEqual([
      ['Something new', 'used'],
      ['Còn trống', 'free'],
      ['Chừa để tự nén', 'buffer'],
      ['Tool MCP', 'deferred']
    ])
    expect(v.autoAt).toBeNull()
  })
  it('không biết cỡ cửa sổ / dùng quá cỡ thì không chia cho 0, không có chỗ trống âm', () => {
    expect(contextRows({ ...usage, maxTokens: 0 })).toMatchObject({ pct: 9, autoAt: null })
    const over = contextRows({ ...usage, totalTokens: 500000 })
    expect(over.pct).toBe(100)
    expect(over.rows.some((r) => r.kind === 'free')).toBe(false)
  })
})

describe('chi tiết', () => {
  it('gom theo nhóm, nhiều → ít, bỏ nhóm trống', () => {
    const g = detailGroups([
      { group: 'skills', name: 'a', tokens: 1 },
      { group: 'skills', name: 'b', tokens: 5 },
      { group: 'memory', name: 'm', tokens: 2 }
    ])
    expect(g.map((x) => [x.group, x.items.map((i) => i.name)])).toEqual([
      ['memory', ['m']],
      ['skills', ['b', 'a']]
    ])
  })
  it('rút gọn tên', () => {
    expect(detailName('memory', 'C:\\Users\\me\\.claude\\CLAUDE.md')).toBe('…/.claude/CLAUDE.md')
    expect(detailName('mcp', 'mcp__stag__task_start')).toBe('stag · task_start')
    expect(detailName('skills', 'a/b/c/d')).toBe('a/b/c/d')
  })
  it('phần trăm', () => {
    expect([pctText(0), pctText(0.02), pctText(9.35), pctText(42.3)]).toEqual(['0%', '<0,1%', '9,4%', '42%'])
  })
})

const task = (id: string, p: Partial<ChatTask> = {}): ChatTask => ({ id, kind: 'agent', description: id, background: true, status: 'running', startedAt: 1000, ...p })
const none: ReadonlySet<string> = new Set()

describe('tasksView', () => {
  it('chỉ có agent con trong lượt thì không hiện thanh', () => {
    expect(tasksView(undefined, 0, none)).toBeNull()
    expect(tasksView([task('a', { background: false })], 0, none)).toBeNull()
  })
  it('đại diện là tác vụ nền mới nhất đang chạy; tác vụ trong lượt để riêng', () => {
    const v = tasksView([task('a'), task('f', { background: false }), task('b'), task('c', { status: 'completed', endedAt: 9000 })], 0, none)
    expect(v?.running.map((x) => x.id)).toEqual(['a', 'b'])
    expect(v?.foreground.map((x) => x.id)).toEqual(['f'])
    expect(v?.lead?.id).toBe('b')
  })
  it('tác vụ xong biến mất khi có tin mới hoặc đã ẩn', () => {
    const done = [task('a', { status: 'completed', endedAt: 5000 }), task('b', { status: 'failed', endedAt: 7000 })]
    expect(tasksView(done, 0, none)?.finished.map((x) => x.id)).toEqual(['b', 'a'])
    expect(tasksView(done, 6000, none)?.finished.map((x) => x.id)).toEqual(['b'])
    expect(tasksView(done, 6000, new Set(['b']))).toBeNull()
  })
  it('mốc tin gần nhất lấy từ mục user cuối', () => {
    const items = [
      { kind: 'user', id: '1', at: '2026-01-01T00:00:00.000Z', text: 'a', origin: 'user' },
      { kind: 'user', id: '2', at: '2026-01-02T00:00:00.000Z', text: 'b', origin: 'user' },
      { kind: 'notice', id: '3', at: '2026-01-03T00:00:00.000Z', level: 'info', text: '' }
    ] as ChatItem[]
    expect(lastSentAt(items)).toBe(Date.parse('2026-01-02T00:00:00.000Z'))
    expect(lastSentAt(undefined)).toBe(0)
  })
  it('thời gian và việc đang làm', () => {
    expect(taskElapsed(task('a'), 4000)).toBe(3000)
    expect(taskElapsed(task('a', { status: 'stopped', endedAt: 1663 }), 99999)).toBe(663)
    expect(taskElapsed(task('a'), 500)).toBe(0)
    expect(taskDoing(task('a', { activity: 'Reading note.txt' }))).toBe('Reading note.txt')
    expect(taskDoing(task('a', { activity: 'Reading note.txt', status: 'completed' }))).toBe('a')
  })
})
