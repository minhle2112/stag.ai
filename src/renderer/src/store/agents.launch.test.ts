import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Agent } from '@shared/types'

// Việc gõ ở ô đang dừng: PDF và trích dẫn còn chờ ở ô soạn tin phải đi cùng, mở lỗi thì trả lại đủ. Store thật, cầu nối giả.
const st = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>
  g.localStorage = { getItem: () => null, setItem: () => {} }
  const s = { sent: [] as Array<Record<string, unknown>>, fail: false }
  g.window = {
    stag: {
      agent: {
        onCreated: () => {},
        onApiEvent: () => {},
        saveLayout: async () => {},
        start: async (r: Record<string, unknown>) => {
          s.sent.push(r)
          if (s.fail) throw new Error('hỏng')
          return { agentId: r.agentId, ptyId: 'chat:s', sessionId: 's', startedAt: '', mode: 'chat' }
        }
      },
      chat: { onEvent: () => {} }
    }
  }
  return s
})
vi.mock('../terminals', () => ({ bindPty: () => true, disposeTerminal: () => {}, focusTerminal: () => {}, onAgentExit: () => {}, startTerminalBus: () => {}, terminalSize: () => ({ cols: 120, rows: 32 }), terminalText: () => '' }))
vi.mock('./dock', () => ({ dockNow: () => ({ keys: [], active: null }), openPane: () => {}, paneType: () => 'term' }))
vi.mock('./ui', () => ({ useUi: { getState: () => ({ maxCell: {}, setMaxCell: () => {}, dockOpen: () => false }) } }))
vi.mock('./workspaces', () => ({ useWorkspaces: { getState: () => ({ activeId: 'w', items: [{ id: 'w', projects: [] }] }), subscribe: () => {} } }))

import { useAgents } from './agents'
import { useChatUi } from './chatUi'
import { drafts } from './drafts'

const doc = { name: 'spec.pdf', mediaType: 'application/pdf' as const, data: 'QUJD' }
const quotes = (): string[] => (useChatUi.getState().quotes.a ?? []).map((q) => q.text)

beforeEach(() => {
  st.sent = []
  st.fail = false
  drafts.clear()
  useChatUi.getState().clearQuotes('a')
  const agent = { id: 'a', workspaceId: 'w', kind: 'claude', cell: 'chat', name: 'a', role: '', permissionMode: 'default', createdAt: '' } as Agent
  useAgents.setState({ byWs: { w: { agents: [agent], running: {}, starting: {}, autoStart: {}, errors: {}, layouts: {} } as never } })
  drafts.set('a', { text: 'tóm tắt', images: [], docs: [doc] })
  useChatUi.getState().addQuote('a', 'đoạn cũ')
})

describe('mở phiên mới từ ô giao việc', () => {
  it('gửi kèm PDF và trích dẫn, xong thì hết chờ', async () => {
    await useAgents.getState().start('w', 'a', false, 'tóm tắt')
    expect(st.sent[0]).toMatchObject({ task: '> đoạn cũ\n\ntóm tắt', docs: [doc] })
    expect(drafts.get('a')).toBeUndefined()
    expect(quotes()).toEqual([])
  })

  it('việc là lệnh `/`: lệnh đứng đầu tin', async () => {
    await useAgents.getState().start('w', 'a', false, '/review nhanh')
    expect(st.sent[0].task).toBe('/review nhanh\n\n> đoạn cũ')
  })

  it('mở lỗi: trả lại đủ; phiên mới không kèm việc / tiếp tục phiên thì để nguyên', async () => {
    st.fail = true
    await useAgents.getState().start('w', 'a', false, 'tóm tắt')
    expect(drafts.get('a')).toMatchObject({ text: 'tóm tắt', docs: [doc] })
    expect(quotes()).toEqual(['đoạn cũ'])
    st.fail = false
    await useAgents.getState().start('w', 'a', true)
    expect(st.sent[1]).not.toHaveProperty('docs')
    expect(drafts.get('a')?.docs).toEqual([doc])
    expect(quotes()).toEqual(['đoạn cũ'])
  })
})
