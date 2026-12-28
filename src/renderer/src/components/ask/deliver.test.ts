import { describe, expect, it, vi } from 'vitest'
const mem = vi.hoisted(() => {
  const m = new Map<string, string>()
  ;(globalThis as Record<string, unknown>).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
  return m
})
vi.mock('../../terminals', () => ({ pasteIntoTerminal: () => true, onAgentExit: () => () => {} }))
vi.mock('../../store/agents', () => ({ useAgents: {} }))
vi.mock('../../store/board', () => ({ useBoard: {} }))
vi.mock('../../store/chat', () => ({ useChat: {} }))
import { askable, defaultAgent, lastAsked, pathFor, rememberAsked } from './deliver'
import { lineSpan } from './readSelection'

describe('hỏi agent từ đoạn bôi đen', () => {
  it('đường dẫn theo thư mục agent đứng', () => {
    expect(pathFor('apps/web/src/a.ts', 'C:\\proj', '')).toBe('apps/web/src/a.ts')
    expect(pathFor('apps/web/src/a.ts', 'C:\\proj', 'apps/web')).toBe('src/a.ts')
    expect(pathFor('docs/a.md', 'C:\\proj', 'apps/web')).toBe('C:\\proj\\docs\\a.md')
    expect(pathFor('D:/vault/a.md', 'C:\\proj', 'apps/web')).toBe('D:/vault/a.md')
  })
  it('chọn sẵn agent của ô đang chọn, không thì agent đang chạy; bỏ ô terminal', () => {
    const w = { agents: [{ id: 't', kind: 'terminal' }, { id: 'a', kind: 'claude' }, { id: 'b', kind: 'codex' }], running: { b: {} }, focused: 'a' } as never
    expect(askable(w).map((a) => a.id)).toEqual(['a', 'b'])
    expect(defaultAgent(w)?.id).toBe('a')
    expect(defaultAgent({ ...(w as object), focused: 't' } as never)?.id).toBe('b')
    expect(defaultAgent(undefined)).toBeUndefined()
  })
  it('nhớ agent đã hỏi theo từng workspace, dữ liệu hỏng thì coi như chưa hỏi', () => {
    expect(lastAsked('w1')).toBeNull()
    rememberAsked('w1', 'a')
    rememberAsked('w2', 'b')
    expect([lastAsked('w1'), lastAsked('w2')]).toEqual(['a', 'b'])
    mem.set('stag.askAgent', '{')
    expect(lastAsked('w1')).toBeNull()
  })
  it('kéo tới đầu dòng kế không tính thêm dòng', () => {
    expect([lineSpan('a'), lineSpan('a\n'), lineSpan('a\nb'), lineSpan('a\nb\n')]).toEqual([1, 1, 2, 2])
  })
})
