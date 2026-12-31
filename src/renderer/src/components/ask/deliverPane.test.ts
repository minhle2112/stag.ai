import { beforeEach, describe, expect, it, vi } from 'vitest'
const h = vi.hoisted(() => {
  const mem = new Map<string, string>()
  ;(globalThis as Record<string, unknown>).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
  return { mem, asked: [] as unknown[], answer: 'added' as unknown }
})
// Như BroadcastChannel: gói được sao chép trước khi sang cửa sổ khác, có hàm bên trong là lỗi.
vi.mock('../../paneWindow', () => ({ PANE: { wsId: 'w1', id: 'p' }, askMain: async (ask: unknown) => (h.asked.push(structuredClone(ask)), h.answer) }))
vi.mock('../../terminals', () => ({ pasteIntoTerminal: () => true, onAgentExit: () => () => {} }))
vi.mock('../../store/agents', () => ({ useAgents: {} }))
vi.mock('../../store/board', () => ({ useBoard: {} }))
vi.mock('../../store/chat', () => ({ useChat: {} }))
import { defaultAgent, deliver } from './deliver'

const ws = { id: 'w1', path: 'C:\\proj' } as never
const agent = { id: 'a', kind: 'claude' } as never

describe('hỏi agent từ cửa sổ riêng', () => {
  beforeEach(() => void (h.asked.length = 0))
  it('vùng chọn mang theo hàm vẫn gửi được sang cửa sổ chính', async () => {
    const found = { text: 'x', rel: 'a.ts', from: 1, to: 2, rect: {}, ranges: [() => 0], measure: () => null, alive: () => true }
    expect(await deliver(ws, agent, found, 'hỏi', true)).toBe('added')
    expect(h.asked).toEqual([{ type: 'deliver', wsId: 'w1', agentId: 'a', args: [{ text: 'x', rel: 'a.ts', from: 1, to: 2 }, 'hỏi', true] }])
  })
  it('cửa sổ chính không trả lời thì báo không đưa vào được', async () => {
    h.answer = undefined
    expect(await deliver(ws, agent, { text: 'x' }, '', false)).toBe('failed')
  })
  it('chọn sẵn agent của ô đang chọn ở cửa sổ chính, không phải ô đầu của lưới', () => {
    const w = { agents: [{ id: 'a', kind: 'claude' }, { id: 'b', kind: 'claude' }], running: {}, focused: 'a' } as never
    h.mem.set('stag.focusedAgents', JSON.stringify({ w1: 'b' }))
    expect(defaultAgent(w)?.id).toBe('b')
    h.mem.delete('stag.focusedAgents')
    expect(defaultAgent(w)?.id).toBe('a')
  })
})
