import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatEvent } from '@shared/chat'
import type { Agent } from '@shared/types'

// Ô chat nhìn từ người dùng: bấm / gõ là chạy, `/new` bỏ hội thoại cũ. Store thật, cầu nối Electron giả.
const st = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>
  g.localStorage = { getItem: () => null, setItem: () => {} }
  const s = { calls: [] as string[], failStart: false, failNew: false, events: [] as Array<(e: unknown) => void> }
  const start = async (r: { agentId: string; resume: boolean }): Promise<unknown> => {
    s.calls.push(`start ${r.resume}`)
    if (s.failStart) throw new Error('chưa đăng nhập')
    return { agentId: r.agentId, ptyId: 'chat:s', sessionId: 's', startedAt: '', mode: 'chat' }
  }
  g.window = {
    stag: {
      agent: {
        onCreated: () => {},
        onApiEvent: () => {},
        saveLayout: async () => {},
        start,
        stop: async () => void s.calls.push('stop'),
        newSession: async () => {
          s.calls.push('new')
          if (s.failNew) throw new Error('chưa thoát')
        }
      },
      chat: {
        onEvent: (cb: (e: unknown) => void) => void s.events.push(cb),
        send: async (r: { text: string }) => {
          s.calls.push(`send ${r.text}`)
          if (s.failStart) throw new Error('chưa đăng nhập')
        }
      }
    }
  }
  return s
})
vi.mock('../terminals', () => ({ bindPty: () => true, disposeTerminal: () => {}, focusTerminal: () => {}, onAgentExit: () => {}, startTerminalBus: () => {}, terminalSize: () => ({ cols: 120, rows: 32 }), terminalText: () => '' }))
vi.mock('./dock', () => ({ dockNow: () => ({ keys: [], active: null }), openPane: () => {}, paneType: () => 'term' }))
vi.mock('./ui', () => ({ useUi: { getState: () => ({ maxCell: {}, setMaxCell: () => {}, dockOpen: () => false }) } }))
vi.mock('./workspaces', () => ({ useWorkspaces: { getState: () => ({ activeId: 'w', items: [{ id: 'w', projects: [], trusted: true }] }), subscribe: () => {} } }))
vi.mock('./board', () => ({ useBoard: { getState: () => ({ byWs: {} }) } }))

import { useAgents } from './agents'
import { useChat } from './chat'
import { newSession, say, useNewSession } from './session'

const w = () => useAgents.getState().byWs.w
const wake = (id = 'a'): void => useAgents.getState().wake('w', id)
const emit = (e: ChatEvent): void => st.events.forEach((cb) => cb(e))
const settle = (): Promise<unknown> => new Promise((r) => setTimeout(r, 0))
const old = { id: 'u1', kind: 'user', text: 'cũ', at: '' } as never

beforeEach(() => {
  vi.useRealTimers()
  Object.assign(st, { calls: [], failStart: false, failNew: false })
  const agent = (id: string, kind: string): Agent => ({ id, workspaceId: 'w', kind, name: id, role: '', permissionMode: 'default', createdAt: '' }) as Agent
  useAgents.setState({ byWs: { w: { agents: [agent('a', 'claude'), agent('x', 'external')], running: {}, starting: {}, autoStart: {}, errors: {}, layouts: {} } as never } })
  useChat.setState({ byAgent: { a: { items: [old], state: { phase: 'off' }, loaded: true, queued: [] } } })
  useNewSession.setState({ ask: null })
})

describe('bấm vào ô đang nghỉ', () => {
  it('nối lại phiên trước, một lần; adapter ngoài thì không', async () => {
    wake()
    wake()
    wake('x')
    await settle()
    wake()
    expect(st.calls).toEqual(['start true'])
  })
  it('người dùng đã dừng phiên: bấm không chạy lại, gửi tin thì chạy', async () => {
    wake()
    await settle()
    await useAgents.getState().stop('a')
    emit({ type: 'state', agentId: 'a', state: { phase: 'off' } })
    expect(w().running.a).toBeUndefined()
    wake()
    expect(st.calls).toEqual(['start true', 'stop'])
    expect(await say('w', 'a', 'tiếp')).toBe(true)
    expect(st.calls.slice(2)).toEqual(['start true', 'send tiếp'])
  })
  it('mở lỗi hoặc phiên thoát ngay: không thử lại mỗi lần bấm', async () => {
    st.failStart = true
    wake()
    await settle()
    expect(w().errors.a).toBe('chưa đăng nhập')
    wake()
    expect(st.calls).toEqual(['start true'])
    st.failStart = false
    await useAgents.getState().start('w', 'a', true)
    emit({ type: 'state', agentId: 'a', state: { phase: 'off' } })
    wake()
    expect(st.calls).toHaveLength(2)
  })
})

describe('gửi tin', () => {
  it('ô đang nghỉ: mở phiên rồi gửi ngay sau đó, tin nằm ở hàng chờ tới khi main nhận', async () => {
    const sent = say('w', 'a', 'chào')
    expect(useChat.getState().byAgent.a.queued).toEqual(['chào'])
    expect(await sent).toBe(true)
    expect(st.calls).toEqual(['start true', 'send chào'])
  })
  it('mở lỗi: báo không gửi được, lý do chỉ hiện một lần (ở ô)', async () => {
    st.failStart = true
    expect(await say('w', 'a', 'chào')).toBe(false)
    expect(w().errors.a).toBe('chưa đăng nhập')
    expect(useChat.getState().byAgent.a).toMatchObject({ error: undefined, queued: [] })
  })
})

describe('/new', () => {
  const live = (phase: string, tasks: unknown[] = []): void => {
    useAgents.setState({ byWs: { w: { ...w(), running: { a: { mode: 'chat' } as never } } } })
    useChat.setState({ byAgent: { a: { items: [old], state: { phase, tasks } as never, loaded: true, queued: [] } } })
  }
  it('đang rảnh: quên hội thoại, xoá trắng ô, mở phiên mới', async () => {
    live('idle')
    await newSession('w', 'a')
    expect(st.calls).toEqual(['new', 'start true'])
    expect(useChat.getState().byAgent.a.items).toEqual([])
  })
  it('kèm việc: việc đó là tin đầu', async () => {
    await newSession('w', 'a', { text: 'sửa lỗi', images: [], docs: [] })
    expect(st.calls).toEqual(['new', 'start true', 'send sửa lỗi'])
  })
  it('đang làm dở hoặc còn việc chạy nền: hỏi trước', async () => {
    live('busy')
    await newSession('w', 'a')
    expect(useNewSession.getState().ask).toMatchObject({ agentId: 'a', background: 0 })
    live('idle', [{ background: true, status: 'running' }, { background: true, status: 'completed' }])
    await newSession('w', 'a')
    expect(useNewSession.getState().ask).toMatchObject({ background: 1 })
    expect(st.calls).toEqual([])
    await newSession('w', 'a', undefined, true)
    expect(st.calls).toEqual(['new', 'start true'])
  })
  it('phiên cũ không thoát: giữ hội thoại, trả lại tin', async () => {
    st.failNew = true
    const failed = vi.fn()
    await newSession('w', 'a', { text: 'x', images: [], docs: [], failed })
    expect(failed).toHaveBeenCalledOnce()
    expect(useChat.getState().byAgent.a.items).toEqual([old])
    expect(w()).toMatchObject({ errors: { a: 'chưa thoát' }, starting: {} })
  })
})
