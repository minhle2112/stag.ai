import { describe, expect, it } from 'vitest'
import type { AgentStatus } from '@shared/types'
import { ago, contextView, formatTokens, localDay, needsYou, statusView } from './status'

const st = (s: Partial<AgentStatus>): AgentStatus => ({ agentId: 'a', activity: 'working', since: '2026-01-01T00:00:00.000Z', ...s })

describe('contextView / formatTokens', () => {
  const ctx = (used: number, size: number | null) => st({ context: { used, size, at: '' } })

  it('định dạng số token', () => {
    expect(formatTokens(950)).toBe('950')
    expect(formatTokens(85382)).toBe('85k')
    expect(formatTokens(1_000_000)).toBe('1M')
    expect(formatTokens(1_250_000)).toBe('1.3M')
  })

  it('chưa có số → không hiện', () => {
    expect(contextView(st({}), 0)).toBeNull()
    expect(contextView(undefined, 0)).toBeNull()
  })

  it('% theo cửa sổ, màu theo khoảng cách tới ngưỡng tự nén (không đặt: 85%)', () => {
    expect(contextView(ctx(100_000, 1_000_000), 0)).toMatchObject({ text: '10%', tone: 'normal' })
    expect(contextView(ctx(150_000, 200_000), 0)).toMatchObject({ text: '75%', tone: 'warn' })
    expect(contextView(ctx(171_000, 200_000), 0)).toMatchObject({ text: '85%', tone: 'full' })
    expect(contextView(ctx(150_000, 1_000_000), 200_000)).toMatchObject({ text: '15%', tone: 'warn' })
    expect(contextView(ctx(200_000, 1_000_000), 200_000)).toMatchObject({ text: '20%', tone: 'full' })
    expect(contextView(ctx(200_000, 1_000_000), 200_000)?.title).toContain('tự nén ở 200k')
    // Ngưỡng lớn hơn cửa sổ: CLI hạ xuống bằng cửa sổ, màu theo 85%.
    expect(contextView(ctx(100_000, 200_000), 500_000)).toMatchObject({ tone: 'normal' })
  })

  it('chưa biết kích thước cửa sổ → số token, không màu', () => {
    expect(contextView(ctx(85382, null), 200_000)).toMatchObject({ text: '85k', tone: 'normal' })
  })
})

describe('statusView', () => {
  it('terminal thường: chỉ đang mở / đã đóng, bỏ qua trạng thái hook', () => {
    expect(statusView(true, false, st({ activity: 'waiting', reason: 'turn' }), 'terminal')).toMatchObject({ label: 'terminal', waiting: false })
    expect(statusView(false, false, undefined, 'terminal').label).toBe('terminal đã đóng')
    expect(statusView(false, true, undefined, 'terminal').label).toBe('đang mở terminal')
  })

  it('đang mở phiên ưu tiên hơn mọi thứ', () => {
    expect(statusView(false, true, st({ activity: 'waiting' }))).toMatchObject({ label: 'đang mở phiên', waiting: false })
  })

  it('không chạy → phiên đã dừng (bỏ qua trạng thái cũ còn sót)', () => {
    expect(statusView(false, false, st({ activity: 'waiting', reason: 'turn' }))).toMatchObject({
      label: 'phiên đã dừng',
      waiting: false
    })
  })

  it('đang khởi động (chưa có hook)', () => {
    expect(statusView(true, false, st({ activity: 'starting' }))).toMatchObject({ label: 'đang khởi động', waiting: false })
  })

  it('đang chờ: nhãn theo lý do, mặc định là chờ trả lời', () => {
    expect(statusView(true, false, st({ activity: 'waiting', reason: 'turn' })).label).toBe('đang rảnh')
    expect(statusView(true, false, st({ activity: 'waiting', reason: 'permission' })).label).toBe('cần bạn duyệt quyền')
    expect(statusView(true, false, st({ activity: 'waiting', reason: 'question' })).label).toBe('đang hỏi bạn')
    expect(statusView(true, false, st({ activity: 'waiting', reason: 'idle' })).label).toBe('đang rảnh')
    expect(statusView(true, false, st({ activity: 'waiting' }))).toMatchObject({ label: 'đang rảnh', waiting: false })
  })

  it('chấm như Claude Desktop: chỉ xin quyền / hỏi mới vàng; xong lượt là chưa đọc (xanh dương) hoặc rảnh (vòng rỗng)', () => {
    const mark = (s: Partial<AgentStatus>, flags = {}): string => statusView(true, false, st(s), 'claude', flags).mark
    expect(mark({ activity: 'waiting', reason: 'permission' }, { unread: true })).toBe('wa')
    expect(mark({ activity: 'waiting', reason: 'question' })).toBe('wa')
    expect(mark({ activity: 'waiting', reason: 'turn' }, { unread: true })).toBe('un')
    expect(mark({ activity: 'waiting', reason: 'turn' })).toBe('off')
    expect(mark({ activity: 'waiting', reason: 'interrupted' })).toBe('off')
    expect(mark({ activity: 'working' }, { unread: true })).toBe('ok')
    // Phiên đã đóng: câu trả lời chưa đọc vẫn còn đó; phiên không mở được thì báo lỗi.
    expect(statusView(false, false, undefined, 'claude', { unread: true }).mark).toBe('un')
    expect(statusView(false, false, undefined, 'claude', { failed: true })).toMatchObject({ mark: 'er', label: 'phiên bị lỗi' })
    expect(statusView(false, false, undefined).mark).toBe('off')
    expect(needsYou(undefined)).toBe(false)
  })

  it('đang làm: có tên tool thì hiện, tool MCP rút gọn', () => {
    expect(statusView(true, false, undefined)).toMatchObject({ label: 'đang làm', waiting: false })
    expect(statusView(true, false, st({ tool: 'Bash' })).label).toBe('đang chạy Bash')
    expect(statusView(true, false, st({ tool: 'mcp__stag__task_done' })).label).toBe('đang chạy stag · task_done')
    expect(statusView(true, false, st({ tool: 'mcp__a__b__c' })).label).toBe('đang chạy a · b__c')
  })
})

describe('đang ngủ', () => {
  it('phiên app tự cho ngủ có nhãn riêng, không phải đã dừng', () => {
    expect(statusView(false, false, { ...st({}), activity: 'stopped', asleep: true })).toMatchObject({ mark: 'off', label: 'đang ngủ · bấm để nói tiếp' })
  })
})

describe('ago', () => {
  const now = Date.parse('2026-01-10T12:00:00.000Z')
  const before = (sec: number): string => new Date(now - sec * 1000).toISOString()

  it('các mốc', () => {
    expect(ago(before(0), now)).toBe('vừa xong')
    expect(ago(before(44), now)).toBe('vừa xong')
    expect(ago(before(45), now)).toBe('1 phút')
    expect(ago(before(5 * 60), now)).toBe('5 phút')
    expect(ago(before(2 * 3600), now)).toBe('2 giờ')
    expect(ago(before(3 * 86400), now)).toBe('3 ngày')
  })

  it('mốc ở tương lai (lệch đồng hồ) → vừa xong', () => {
    expect(ago(before(-600), now)).toBe('vừa xong')
  })
})

describe('localDay', () => {
  it('ngày theo giờ địa phương, nhận cả chuỗi ISO và Date', () => {
    const d = new Date(2026, 0, 5, 23, 59)
    expect(localDay(d)).toBe('2026-01-05')
    expect(localDay(d.toISOString())).toBe('2026-01-05')
  })
})
