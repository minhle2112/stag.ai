import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentApiEvent, AgentCreatedEvent } from '@shared/agentApi'
import type { Agent } from '@shared/types'

// Store thật; chỉ giả cầu nối Electron và terminal (xterm cần DOM). requestAnimationFrame KHÔNG bao giờ gọi lại: giống
// lúc màn hình tắt / khoá, cửa sổ thu nhỏ hay nằm dưới khay.
const st = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>
  const mem = new Map<string, string>()
  g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
  const s = {
    raf: 0,
    started: [] as string[],
    agents: [] as unknown[],
    running: [] as unknown[],
    onApi: null as null | ((e: unknown) => Promise<void>),
    onCreated: null as null | ((e: unknown) => Promise<void>)
  }
  g.requestAnimationFrame = () => ++s.raf
  g.window = {
    stag: {
      agent: {
        onCreated: (cb: never) => void (s.onCreated = cb),
        onApiEvent: (cb: never) => void (s.onApi = cb),
        saveLayout: async () => {},
        snapshot: async () => ({ agents: s.agents, running: s.running, layout: { mode: 'main', cells: [] }, projectLayouts: {} }),
        start: async (r: { agentId: string }) => (s.started.push(r.agentId), { agentId: r.agentId, ptyId: `p-${r.agentId}`, sessionId: 's', startedAt: '' })
      },
      chat: { onEvent: () => {} }
    }
  }
  return s
})
vi.mock('../terminals', () => ({
  bindPty: () => true,
  disposeTerminal: () => {},
  focusTerminal: () => {},
  onAgentExit: () => {},
  startTerminalBus: () => {},
  terminalSize: () => ({ cols: 120, rows: 32 }),
  terminalText: () => ''
}))
vi.mock('./dock', () => ({ dockNow: () => ({ keys: [], active: null }), openPane: () => {}, paneType: () => 'term' }))
vi.mock('./drafts', () => ({ drafts: new Map(), draftText: () => '', focusStopped: () => {}, setDraftImages: () => {}, setDraftText: () => {} }))
vi.mock('./ui', () => ({ useUi: { getState: () => ({ maxCell: {}, setMaxCell: () => {}, dockOpen: () => false }) } }))
// Người dùng đang xem workspace khác (hoặc chưa mở workspace nào kể từ lúc bật app).
vi.mock('./workspaces', () => ({ useWorkspaces: { getState: () => ({ activeId: 'other', items: [{ id: 'w', projects: [{ id: 'p1', name: 'P1', folder: 'p1' }] }] }), subscribe: () => {} } }))

import { useAgents } from './agents'

const agent = (id: string, projectId?: string): Agent => ({ id, workspaceId: 'w', kind: 'codex', name: id, role: '', permissionMode: 'default', createdAt: '', ...(projectId ? { projectId } : {}) }) as Agent
const open = (agentId: string): Promise<void> => st.onApi!({ type: 'open', workspaceId: 'w', agentId, nearAgentId: null } satisfies AgentApiEvent)

beforeEach(() => {
  vi.useFakeTimers()
  useAgents.setState({ byWs: {} })
  st.started = []
  st.running = []
  st.agents = [agent('astra'), agent('dev', 'p1')]
})

describe('agent khác mở / tạo agent: phiên tự chạy', () => {
  it('workspace chưa mở lần nào, màn hình không vẽ', async () => {
    await open('astra')
    await vi.advanceTimersByTimeAsync(1000)
    expect(st.started).toEqual(['astra'])
    const w = useAgents.getState().byWs.w
    expect(w.running.astra).toBeTruthy()
    expect(w.autoStart).toEqual({})
  })

  it('agent của tab project đang không xem', async () => {
    await open('dev')
    await vi.advanceTimersByTimeAsync(1000)
    expect(useAgents.getState().byWs.w.place).not.toBe('p1')
    expect(st.started).toEqual(['dev'])
  })

  it('agent vừa tạo', async () => {
    const made = agent('moi')
    await useAgents.getState().load('w')
    await st.onCreated!({ agent: made, nearAgentId: null, open: true } satisfies AgentCreatedEvent)
    await vi.advanceTimersByTimeAsync(1000)
    expect(st.started).toEqual(['moi'])
  })

  it('mở hai lần liền: một phiên; đang chạy rồi thì thôi', async () => {
    await open('astra')
    await open('astra')
    await vi.advanceTimersByTimeAsync(1000)
    await open('astra')
    await vi.advanceTimersByTimeAsync(1000)
    expect(st.started).toEqual(['astra'])
  })

  it('bị xoá trước khi kịp mở: không chạy', async () => {
    await open('astra')
    await st.onApi!({ type: 'removed', workspaceId: 'w', agentId: 'astra' } satisfies AgentApiEvent)
    await vi.advanceTimersByTimeAsync(1000)
    expect(st.started).toEqual([])
  })
})
