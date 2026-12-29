import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const st = vi.hoisted(() => {
  const subs = new Set<() => void>()
  const store = (get: () => unknown) => ({ getState: get, subscribe: (fn: () => void) => (subs.add(fn), () => void subs.delete(fn)) })
  const s = { cell: 'chat' as 'chat' | undefined, running: true, phase: 'idle', queued: [] as string[], tasks: [] as unknown[], status: { agentId: 'a', activity: 'waiting', reason: 'turn' }, switched: [] as string[], subs, store }
  return s
})
vi.mock('../kinds', () => ({ chatKind: (k: string) => (k === 'terminal' ? null : k) }))
vi.mock('./agents', () => ({
  useAgents: st.store(() => ({
    byWs: { w: { agents: [{ id: 'a', kind: 'claude', cell: st.cell }], running: st.running ? { a: {} } : {}, starting: {} } },
    switchCell: async (_w: string, _a: string, to: string) => void st.switched.push(to)
  }))
}))
vi.mock('./board', () => ({ useBoard: st.store(() => ({ byWs: { w: { statuses: [st.status] } } })) }))
vi.mock('./chat', () => ({ useChat: st.store(() => ({ byAgent: { a: { state: { phase: st.phase, tasks: st.tasks }, queued: st.queued } } })) }))

import { toggleCell, useCellSwitch } from './cellSwitch'

const changed = (): void => [...st.subs].forEach((fn) => fn())

describe('toggleCell', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Object.assign(st, { cell: 'chat', running: true, phase: 'idle', queued: [], tasks: [], status: { agentId: 'a', activity: 'waiting', reason: 'turn' }, switched: [] })
  })
  afterEach(() => vi.useRealTimers())

  it('switches at once when the agent is idle or stopped', () => {
    toggleCell('w', 'a')
    Object.assign(st, { cell: undefined, running: false })
    toggleCell('w', 'a')
    expect(st.switched).toEqual(['cli', 'chat'])
  })
  it('waits for the end of the turn, also when a queued message starts the next one', () => {
    st.phase = 'busy'
    toggleCell('w', 'a')
    expect(useCellSwitch.getState().waiting).toEqual({ a: 'cli' })
    st.phase = 'idle'
    changed()
    vi.advanceTimersByTime(300)
    st.phase = 'busy'
    changed()
    vi.advanceTimersByTime(5000)
    expect(st.switched).toEqual([])
    st.phase = 'idle'
    changed()
    vi.advanceTimersByTime(800)
    expect(st.switched).toEqual(['cli'])
    expect(useCellSwitch.getState().waiting).toEqual({})
    expect(st.subs.size).toBe(0)
  })
  it('a second click cancels; a permission question counts as busy', () => {
    st.status = { agentId: 'a', activity: 'waiting', reason: 'permission' }
    toggleCell('w', 'a')
    toggleCell('w', 'a')
    st.status = { agentId: 'a', activity: 'waiting', reason: 'turn' }
    changed()
    vi.advanceTimersByTime(2000)
    expect(st.switched).toEqual([])
  })
  it('asks first when background work would stop', () => {
    st.tasks = [{ background: true, status: 'running' }, { background: true, status: 'completed' }]
    toggleCell('w', 'a')
    expect(useCellSwitch.getState().confirm).toEqual({ wsId: 'w', agentId: 'a', count: 1 })
    expect(st.switched).toEqual([])
    toggleCell('w', 'a', true)
    expect(st.switched).toEqual(['cli'])
  })
})
