import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentStatus } from '@shared/types'

// Store thật của "chưa đọc"; các store khác chỉ cần getState / subscribe.
const st = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>
  const mem = new Map<string, string>()
  g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
  const s = { focus: true, mem }
  g.document = { hasFocus: () => s.focus }
  const on = new Map<string, () => void>()
  g.window = { addEventListener: (n: string, f: () => void) => void on.set(n, f), removeEventListener: (n: string) => void on.delete(n) }
  return { ...s, on, setFocus: (v: boolean) => ((s.focus = v), on.get(v ? 'focus' : 'blur')?.()) }
})
vi.mock('./agents', async () => ({ useAgents: (await import('zustand')).create(() => ({ byWs: { w: { focused: 'a', layout: { mode: 'main', cells: [] } } } })) }))
vi.mock('./board', async () => ({ useBoard: (await import('zustand')).create(() => ({ byWs: {} })) }))
vi.mock('./ui', async () => ({ useUi: (await import('zustand')).create(() => ({ tab: 'agents' })) }))
vi.mock('./workspaces', async () => ({ useWorkspaces: (await import('zustand')).create(() => ({ activeId: 'w' })) }))
vi.mock('../layout', () => ({ leaves: () => ['a', 'b'] }))

import { useAgents } from './agents'
import { useBoard } from './board'
import { startUnread, unreadChange, useUnread } from './unread'

const s = (activity: AgentStatus['activity'], reason?: AgentStatus['reason'], since = '1', agentId = 'b'): AgentStatus => ({ agentId, activity, reason, since })
const board = (...statuses: AgentStatus[]): void => useBoard.setState({ byWs: { w: { statuses, tasks: [], scopeAsks: [] } } } as never)
const select = (focused: string): void => useAgents.setState({ byWs: { w: { focused, layout: {} } } } as never)
const unread = (): string[] => Object.keys(useUnread.getState().ids)

describe('unreadChange', () => {
  it('xong lượt → chưa đọc; làm tiếp → bỏ cờ', () => {
    expect(unreadChange(s('working'), s('waiting', 'turn', '2'))).toBe(true)
    expect(unreadChange(s('waiting', 'permission'), s('waiting', 'turn'))).toBe(true)
    expect(unreadChange(s('waiting', 'turn', '1'), s('waiting', 'turn', '2'))).toBe(true)
    expect(unreadChange(s('waiting', 'turn'), s('working'))).toBe(false)
  })
  it('mở / nối lại phiên, bị ngắt, xin quyền, chờ lâu → không đổi', () => {
    expect(unreadChange(undefined, s('waiting', 'turn'))).toBeNull()
    expect(unreadChange(s('stopped'), s('waiting', 'turn', '2'))).toBeNull()
    expect(unreadChange(s('working'), s('waiting', 'interrupted', '2'))).toBeNull()
    expect(unreadChange(s('working'), s('waiting', 'permission', '2'))).toBeNull()
    expect(unreadChange(s('waiting', 'turn'), s('waiting', 'idle'))).toBeNull()
    expect(unreadChange(s('waiting', 'turn'), s('stopped', undefined, '2'))).toBeNull()
  })
})

describe('startUnread', () => {
  let stop = (): void => {}
  beforeEach(() => {
    stop()
    useUnread.setState({ ids: {} })
    st.setFocus(true)
    select('a')
    board(s('working', undefined, '1', 'a'), s('working'))
    stop = startUnread()
  })

  it('agent khác ô đang chọn xong lượt → chưa đọc, chọn ô thì hết; agent đang xem thì không', () => {
    board(s('waiting', 'turn', '2', 'a'), s('waiting', 'turn', '2'))
    expect(unread()).toEqual(['b'])
    expect(st.mem.get('stag.unread')).toBe('["b"]')
    select('b')
    expect(unread()).toEqual([])
  })

  it('cửa sổ không có focus: ô đang chọn cũng là chưa đọc, quay lại cửa sổ thì hết', () => {
    st.setFocus(false)
    board(s('waiting', 'turn', '2', 'a'), s('working'))
    expect(unread()).toEqual(['a'])
    st.setFocus(true)
    expect(unread()).toEqual([])
  })

  it('tự đánh dấu chưa đọc ô đang chọn: không bị xoá ngay', () => {
    useUnread.getState().mark('a', true)
    board(s('working', undefined, '1', 'a'), s('waiting', 'turn', '2'))
    expect(unread()).toEqual(['a', 'b'])
  })
})
