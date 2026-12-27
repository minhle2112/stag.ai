import { beforeEach, describe, expect, it, vi } from 'vitest'

// Store thật kéo theo cầu nối Electron: chỉ giả phần dock.ts dùng.
const st = vi.hoisted(() => {
  const mem = new Map<string, string>()
  const g = globalThis as Record<string, unknown>
  g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
  const s = { web: { tabs: [] as Array<{ id: string }>, activeTabId: null as string | null }, agents: [] as Array<{ id: string; kind: string }>, running: {} as Record<string, boolean>, open: false, calls: [] as string[] }
  g.window = {
    stag: {
      chat: { sideClose: async (id: string) => void s.calls.push(`sideClose ${id}`) },
      browser: {
        activate: (_w: string, id: string) => (s.calls.push(`activate ${id}`), (s.web.activeTabId = id)),
        closeTab: async (_w: string, id: string) => void (s.web.tabs = s.web.tabs.filter((t) => t.id !== id)),
        newTab: async () => (s.web.tabs.push({ id: 'new' }), void (s.web.activeTabId = 'new'))
      }
    }
  }
  return s
})
vi.mock('./agents', () => ({
  useAgents: {
    getState: () => ({
      byWs: { w: { agents: st.agents, running: st.running } },
      createTerminal: async () => (st.agents.push({ id: 't9', kind: 'terminal' }), 't9'),
      remove: async (_w: string, id: string) => void (st.agents = st.agents.filter((a) => a.id !== id))
    })
  }
}))
vi.mock('./browser', () => ({ useBrowser: { getState: () => ({ byWs: { w: st.web }, load: async () => {} }) } }))
vi.mock('./ui', () => ({ useUi: { getState: () => ({ setDockOpen: (o: boolean) => void (st.open = o), dockOpen: () => st.open }) } }))
vi.mock('./chat', () => ({ useChat: { getState: () => ({ ensure: () => {}, clearError: () => {}, send: async (id: string, text: string) => void st.calls.push(`send ${id} ${text}`) }) } }))
vi.mock('./workspaces', () => ({ useWorkspaces: { getState: () => ({ activeId: 'w' }) } }))

import { closeHalf, closePane, dockNow, movePane, openFile, openPane, openSide, openType, setFile, setSplitRatio, sideOf, splitFiles, toggleType, useDock, wantsFocus } from './dock'

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  useDock.setState({ byWs: {} })
  st.web = { tabs: [], activeTabId: null }
  st.agents = [{ id: 'a1', kind: 'claude' }]
  st.running = {}
  st.open = false
  st.calls = []
})

describe('khung bên', () => {
  it('trống lúc đầu; mở tab nào thì xem tab đó và mở khung', () => {
    expect(dockNow('w')).toEqual({ keys: [], active: null })
    openPane('w', 'changes')
    expect(dockNow('w')).toEqual({ keys: ['changes'], active: 'changes' })
    expect(st.open).toBe(true)
  })

  it('side chat: một tab mỗi agent, đóng tab là bỏ nhánh, agent bị xoá thì tab mất theo', async () => {
    openSide('w', 'a1')
    openPane('w', 'changes')
    openSide('w', 'a1', { text: 'vì sao?' })
    expect(dockNow('w')).toEqual({ keys: ['side:a1', 'changes'], active: 'side:a1' })
    expect(st.calls).toEqual(['send side:a1 vì sao?'])
    await closePane('w', 'side:a1')
    expect(st.calls.at(-1)).toBe('sideClose a1')
    expect(dockNow('w')).toEqual({ keys: ['changes'], active: 'changes' })
    openSide('w', 'a1')
    st.agents = []
    expect(dockNow('w').keys).toEqual(['changes'])
  })

  it('tab giữ thứ tự mở, tab web / terminal mới vào cuối', async () => {
    st.web = { tabs: [{ id: '1' }], activeTabId: '1' }
    openPane('w', 'changes')
    await openType('w', 'term')
    openFile('w', 'src/a.ts')
    expect(dockNow('w').keys).toEqual(['web:1', 'changes', 'term:t9', 'files:1'])
  })

  it('mở file: tab đang có file đó → tab Files trống → tab mới', async () => {
    await openType('w', 'files')
    openFile('w', 'a.ts')
    openFile('w', 'b.ts', 7)
    expect(dockNow('w')).toEqual({ keys: ['files:1', 'files:2'], active: 'files:2' })
    expect(useDock.getState().byWs.w.files['files:2'].goto?.line).toBe(7)
    openFile('w', 'A.ts')
    expect(dockNow('w').active).toBe('files:1')
  })

  it('chia đôi: file bấm vào nửa đang chọn, đóng nửa nào thì nửa kia ở lại', () => {
    const tab = () => useDock.getState().byWs.w.files['files:1']
    openFile('w', 'a.ts', 3)
    splitFiles('w', 'files:1')
    expect([sideOf(tab()), tab().split]).toEqual([1, { rel: null }])
    // Mở từ hội thoại: vào nửa trống, không mở tab mới.
    openFile('w', 'b.ts')
    expect([tab().rel, tab().split?.rel, dockNow('w').keys]).toEqual(['a.ts', 'b.ts', ['files:1']])
    // File đang có ở nửa đầu: chọn nửa đó.
    openFile('w', 'A.ts')
    expect([sideOf(tab()), tab().split?.rel]).toEqual([0, 'b.ts'])
    setFile('w', 'files:1', 'c.ts')
    expect([tab().rel, tab().goto, tab().split?.rel]).toEqual(['c.ts', undefined, 'b.ts'])
    setSplitRatio('w', 'files:1', 0.95)
    expect(tab().ratio).toBe(0.8)
    closeHalf('w', 'files:1', 0)
    expect(tab()).toEqual({ rel: 'b.ts' })
    splitFiles('w', 'files:1')
    closeHalf('w', 'files:1', 1)
    expect(tab()).toEqual({ rel: 'b.ts' })
  })

  it('kéo đổi thứ tự tab: tab đang xem không đổi, web và terminal kéo được như file', () => {
    st.web = { tabs: [{ id: '1' }], activeTabId: '1' }
    openPane('w', 'changes')
    openFile('w', 'a.ts')
    expect(dockNow('w').keys).toEqual(['web:1', 'changes', 'files:1'])
    movePane('w', 'web:1', 2)
    expect(dockNow('w')).toEqual({ keys: ['changes', 'files:1', 'web:1'], active: 'files:1' })
    movePane('w', 'files:1', 0)
    movePane('w', 'khong-co', 0)
    expect(dockNow('w').keys).toEqual(['files:1', 'changes', 'web:1'])
  })

  it('web: theo tab đang hoạt động ở main; agent đổi trang thì tab sáng đổi theo', () => {
    st.web = { tabs: [{ id: '1' }, { id: '2' }], activeTabId: '1' }
    openPane('w', 'web:2')
    expect(st.calls).toEqual(['activate 2'])
    expect(dockNow('w').active).toBe('web:2')
    st.web.activeTabId = '1'
    expect(dockNow('w').active).toBe('web:1')
  })

  it('đóng tab đang xem → tab bên cạnh; đóng tab khác thì không đổi', async () => {
    st.web = { tabs: [{ id: '1' }], activeTabId: '1' }
    openPane('w', 'changes')
    openPane('w', 'files:1')
    openPane('w', 'changes')
    await closePane('w', 'changes')
    expect(dockNow('w')).toEqual({ keys: ['web:1', 'files:1'], active: 'files:1' })
    await closePane('w', 'web:1')
    expect(dockNow('w').active).toBe('files:1')
    await closePane('w', 'files:1')
    expect(dockNow('w')).toEqual({ keys: [], active: null })
  })

  it('phím tắt: mở, bấm lại thì đóng khung, dùng lại terminal đang có', async () => {
    toggleType('term')
    await tick()
    expect(dockNow('w').active).toBe('term:t9')
    toggleType('changes')
    toggleType('term')
    await tick()
    expect(dockNow('w').keys.filter((k) => k.startsWith('term:'))).toHaveLength(1)
    toggleType('term')
    expect(st.open).toBe(false)
  })

  it('tab đã nhớ không còn: không tự rơi vào terminal (hiện tab đó là mở shell)', () => {
    st.agents.push({ id: 't1', kind: 'terminal' })
    openPane('w', 'web')
    expect(dockNow('w')).toEqual({ keys: ['term:t1'], active: null })
    openPane('w', 'changes')
    openPane('w', 'web')
    expect(dockNow('w').active).toBe('changes')
  })

  it('chỉ lấy con trỏ khi người dùng chọn terminal', () => {
    openPane('w', 'term:t1', true)
    expect(wantsFocus('t1')).toBe(false)
    openPane('w', 'term:t1')
    expect(wantsFocus('t1')).toBe(true)
    expect(wantsFocus('t2')).toBe(false)
  })

  it('đóng terminal đang chạy thì hỏi trước', async () => {
    st.agents.push({ id: 't1', kind: 'terminal' })
    st.running = { t1: true }
    const confirm = vi.fn(() => false)
    Object.assign(globalThis.window, { confirm })
    openPane('w', 'term:t1')
    await closePane('w', 'term:t1')
    expect(dockNow('w').keys).toEqual(['term:t1'])
    confirm.mockReturnValue(true)
    await closePane('w', 'term:t1')
    expect(dockNow('w').keys).toEqual([])
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('mở Browser khi chưa có trang nào thì tạo trang mới', async () => {
    await openType('w', 'web')
    expect(dockNow('w')).toEqual({ keys: ['web:new'], active: 'web:new' })
  })
})
