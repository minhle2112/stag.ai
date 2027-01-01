import { beforeEach, describe, expect, it, vi } from 'vitest'

// Store thật kéo theo cầu nối Electron: chỉ giả phần dock.ts dùng.
const st = vi.hoisted(() => {
  const mem = new Map<string, string>()
  const g = globalThis as Record<string, unknown>
  g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
  const s = { web: { tabs: [] as Array<{ id: string; opener?: string }>, activeTabId: null as string | null }, agents: [] as Array<{ id: string; kind: string }>, running: {} as Record<string, boolean>, open: false, calls: [] as string[], drop: { to: null, at: { x: 7, y: 8 } } as { to: null | 'new' | { panel: string }; at: object } }
  g.window = {
    stag: {
      chat: { sideClose: async (id: string) => void s.calls.push(`sideClose ${id}`) },
      pane: { drop: async () => s.drop, open: async (p: { id: string; rect: object }) => void s.calls.push(`open ${p.id} ${Object.values(p.rect).join()}`), focus: (_w: string, id: string | null) => void s.calls.push(`focus ${id}`) },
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
vi.mock('../terminals', () => ({ leaveTerminal: () => {}, focusTerminal: () => {} }))
vi.mock('./workspaces', () => ({ useWorkspaces: { getState: () => ({ activeId: 'w' }) } }))

import { closeHalf, closePane, closePanes, closeWindow, dockNow, dropTab, halfOf, keepTab, movePane, moveToHalf, openFile, openFiles, openPane, openSide, openTabs, openType, panelsNow, pickFile, popIn, popOut, readDock, readSizes, reopenHalf, selectHalf, separateFiles, setFile, setFileTree, setSplitRatio, sideOf, SIZE_DEFAULT, sizeOf, slotOf, splitFiles, swapHalves, toggleType, useDock, wantsFocus } from './dock'

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  useDock.setState({ byWs: {} })
  st.web = { tabs: [], activeTabId: null }
  st.agents = [{ id: 'a1', kind: 'claude' }]
  st.running = {}
  st.open = false
  st.calls = []
})

describe('cửa sổ riêng', () => {
  const at = () => panelsNow('w').map((v) => `${v.id === 'side' ? 'side' : 'win'}: ${v.keys.join(' ')} [${v.active}]`)
  const rect = { x: 1, y: 2, width: 3, height: 4 } as DOMRect
  const win = (): string => panelsNow('w').at(-1)!.id

  it('tách tab: khung bên sang tab cạnh; tách tab cuối thì khung bên đóng', () => {
    openFile('w', 'a.ts')
    openPane('w', 'changes')
    popOut('w', 'changes', rect)
    expect(at()).toEqual(['side: files:1 [files:1]', 'win: changes [changes]'])
    expect(st.calls).toEqual([`open ${win()} 1,2,3,4`])
    expect(st.open).toBe(true)
    popOut('w', 'files:1', rect)
    expect(at()[0]).toBe('side:  [null]')
    expect(st.open).toBe(false)
  })

  it('mở tab đang ở cửa sổ riêng: đưa cửa sổ đó lên, không mở khung bên; máy tự mở thì chỉ chọn tab', () => {
    openFile('w', 'a.ts')
    popOut('w', 'files:1', rect)
    openPane('w', 'changes')
    st.open = false
    st.calls = []
    openFile('w', 'A.ts', 9)
    expect([st.calls, st.open]).toEqual([[`focus ${win()}`], false])
    st.calls = []
    openPane('w', 'files:1', true)
    expect(st.calls).toEqual([])
    // Tab mới vẫn vào khung bên.
    openPane('w', 'computer')
    expect(at()).toEqual(['side: changes computer [computer]', 'win: files:1 [files:1]'])
  })

  it('bấm trong cây một file đang mở ở cửa sổ riêng: sang cửa sổ đó, không mở bản thứ hai', () => {
    openFile('w', 'a.ts')
    popOut('w', 'files:1', rect)
    openType('w', 'files')
    const mine = panelsNow('w')[0].active!
    st.calls = []
    pickFile('w', mine, 'A.ts')
    expect(st.calls).toEqual([`focus ${win()}`])
    expect(useDock.getState().byWs.w.files[mine].rel).toBeNull()
  })

  it('kéo tab ra: cửa sổ mới, sang cửa sổ riêng đang có, hoặc thả tại chỗ thì thôi', async () => {
    openFile('w', 'a.ts')
    openPane('w', 'changes')
    openPane('w', 'computer')
    st.drop.to = null
    await dropTab('w', 'changes', rect)
    expect(panelsNow('w')).toHaveLength(1)
    st.drop.to = 'new'
    await dropTab('w', 'changes', rect)
    const id = win()
    expect(st.calls.at(-1)).toMatch(/^open w/)
    st.drop.to = { panel: id }
    await dropTab('w', 'computer', rect)
    expect(at()).toEqual(['side: files:1 [files:1]', 'win: changes computer [computer]'])
    expect(st.calls.at(-1)).toBe(`focus ${id}`)
  })

  it('đóng cửa sổ riêng: đóng hết tab trong đó; terminal đang chạy thì hỏi một lần, thôi thì giữ nguyên', async () => {
    st.agents.push({ id: 't1', kind: 'terminal' })
    st.running = { t1: true }
    openFile('w', 'a.ts')
    openPane('w', 'changes')
    popOut('w', 'changes', rect)
    const id = win()
    st.drop.to = { panel: id }
    openPane('w', 'term:t1')
    await dropTab('w', 'term:t1', rect)
    const ask = vi.fn(() => false)
    ;(globalThis as unknown as { window: { confirm: () => boolean } }).window.confirm = ask
    expect(await closeWindow('w', id)).toBe(false)
    expect(at()[1]).toBe('win: changes term:t1 [term:t1]')
    ask.mockReturnValue(true)
    expect(await closeWindow('w', id)).toBe(true)
    expect(ask).toHaveBeenCalledTimes(2)
    expect(st.agents.map((a) => a.id)).toEqual(['a1'])
    popIn('w', id)
    expect(at()).toEqual(['side: files:1 [files:1]'])
  })

  it('tab Files trống ở cửa sổ riêng không hứng file mở từ cửa sổ chính', () => {
    openType('w', 'files')
    popOut('w', panelsNow('w')[0].active!, rect)
    openFile('w', 'b.ts')
    expect(at()[0]).toMatch(/^side: files:\d \[/)
    expect(Object.values(useDock.getState().byWs.w.files).map((f) => f.rel)).toEqual([null, 'b.ts'])
  })

  it('trả tab về: giữ tab đang xem ở khung bên, hoặc chuyển sang tab vừa về; gọi lại không sao', () => {
    openPane('w', 'changes')
    openPane('w', 'computer')
    popOut('w', 'computer', rect)
    const id = win()
    popIn('w', id)
    expect(at()).toEqual(['side: changes computer [changes]'])
    popIn('w', id)
    popOut('w', 'computer', rect)
    popIn('w', win(), true)
    expect(at()).toEqual(['side: changes computer [computer]'])
  })

  it('trang web: mở từ trang nào thì cùng khung với trang đó, trang agent mở vào khung bên', async () => {
    st.web = { tabs: [{ id: '1' }, { id: '2' }], activeTabId: '1' }
    openPane('w', 'web:1')
    popOut('w', 'web:2', rect)
    expect(st.web.activeTabId).toBe('2')
    st.web.tabs.push({ id: '3', opener: '2' }, { id: '4' })
    st.web.activeTabId = '3'
    expect(at()).toEqual(['side: web:1 web:4 [web:1]', 'win: web:2 web:3 [web:3]'])
    await closePane('w', 'web:2')
    await closePane('w', 'web:3')
    expect(at()).toEqual(['side: web:1 web:4 [web:1]'])
  })

  it('tab cửa sổ này chưa biết thì giữ lại, không ghi đè mất', () => {
    openPane('w', 'changes')
    useDock.setState((s) => ({ byWs: { w: { ...s.byWs.w, panels: [...s.byWs.w.panels, { id: 'w1', order: ['term:moi'], active: 'term:moi' }] } } }))
    openPane('w', 'computer')
    expect(useDock.getState().byWs.w.panels[1]).toEqual({ id: 'w1', order: ['term:moi'], active: 'term:moi' })
    st.agents.push({ id: 'moi', kind: 'terminal' })
    expect(at()[1]).toBe('win: term:moi [term:moi]')
  })

  it('đọc bản lưu: bản một khung, bản có cửa sổ riêng (tab về khung bên), bản hỏng', () => {
    const files = { 'files:1': { rel: 'a' } }
    expect(readDock(JSON.stringify({ w: { order: ['changes', 'side:a1', 'web:1'], active: 'side:a1', files } })).w).toEqual({ panels: [{ id: 'side', order: ['changes'], active: null }], files })
    const two = { panels: [{ id: 'side', order: ['changes'], active: 'changes' }, { id: 'w1', order: ['files:1', 'web:1'], active: 'files:1' }], files }
    expect(readDock(JSON.stringify({ w: two })).w.panels).toEqual([{ id: 'side', order: ['changes', 'files:1'], active: 'changes' }])
    expect(readDock('{')).toEqual({})
  })
})

describe('tab xem tạm', () => {
  const files = () => useDock.getState().byWs.w.files

  it('bấm file tiếp theo thì thay tại chỗ; giữ lại rồi thì mở tab tạm mới ngay cạnh', async () => {
    await openType('w', 'files')
    openPane('w', 'changes')
    pickFile('w', 'files:1', 'a.ts')
    pickFile('w', 'files:1', 'b.ts')
    expect(files()['files:1']).toEqual({ rel: 'b.ts', preview: true })
    keepTab('w', 'files:1')
    pickFile('w', 'files:1', 'c.ts')
    expect(dockNow('w')).toEqual({ keys: ['files:1', 'files:2', 'changes'], active: 'files:2' })
    // Từ tab đã giữ: vào đúng tab tạm đang có.
    pickFile('w', 'files:1', 'd.ts', 4)
    expect([files()['files:2'].rel, files()['files:2'].goto?.line, files()['files:2'].preview]).toEqual(['d.ts', 4, true])
    // File đang mở ở tab khác: sang tab đó.
    pickFile('w', 'files:2', 'B.ts')
    expect([dockNow('w').active, files()['files:2'].rel]).toEqual(['files:1', 'd.ts'])
  })

  it('mở từ hội thoại, chia đôi: không còn là tab tạm', async () => {
    await openType('w', 'files')
    pickFile('w', 'files:1', 'a.ts')
    openFile('w', 'a.ts')
    expect(files()['files:1'].preview).toBeUndefined()
    pickFile('w', 'files:1', 'b.ts')
    splitFiles('w', 'files:2')
    expect(files()['files:2'].preview).toBeUndefined()
    pickFile('w', 'files:2', 'c.ts')
    expect([files()['files:2'].rel, files()['files:2'].split?.rel]).toEqual(['b.ts', 'c.ts'])
  })

  it('đóng nhiều tab: từ chối đóng terminal đang chạy thì dừng', async () => {
    st.agents.push({ id: 't1', kind: 'terminal' })
    st.running = { t1: true }
    Object.assign(globalThis.window, { confirm: () => false })
    openPane('w', 'changes')
    openPane('w', 'computer')
    movePane('w', 'computer', 9)
    await closePanes('w', ['changes', 'term:t1', 'computer'])
    expect(dockNow('w').keys).toEqual(['term:t1', 'computer'])
  })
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
    expect(tab()).toEqual({ rel: 'b.ts', flip: true })
    splitFiles('w', 'files:1')
    closeHalf('w', 'files:1', 1)
    expect(tab()).toEqual({ rel: 'b.ts', flip: true })
  })

  describe('hai thẻ dính nhau', () => {
    const files = () => useDock.getState().byWs.w.files
    /** File ở từng ngăn: nửa không bị đụng tới phải ở nguyên ngăn, không thì nội dung của nó dựng lại. */
    const slots = (key = 'files:1') => {
      const t = files()[key]
      const out: Array<string | null | undefined> = [undefined, undefined]
      for (const side of [0, 1] as const) if (!side || t.split) out[slotOf(t, side)] = halfOf(t, side)!.rel
      return out
    }
    const pair = (key = 'files:1') => [files()[key].rel, files()[key].split?.rel, sideOf(files()[key])]

    beforeEach(() => {
      openFile('w', 'a.ts')
      openFiles('w')
      setFile('w', 'files:2', 'b.ts')
      openPane('w', 'changes')
      openPane('w', 'files:1')
    })

    /** Chia đôi files:1, dời files:2 vào nửa trống, rồi chọn lại nửa đầu. */
    const join = (): void => {
      splitFiles('w', 'files:1')
      moveToHalf('w', 'files:1', 1, 'files:2')
      selectHalf('w', 'files:1', 0)
    }

    it('nửa trống: liệt kê file đang mở ở tab khác theo thứ tự hàng tab, bấm thì tab đó dời vào', () => {
      openFiles('w')
      setFile('w', 'files:3', 'src/c.ts')
      splitFiles('w', 'files:3')
      openFiles('w')
      splitFiles('w', 'files:1')
      // Không có: file của chính nó, tab chia đôi khác, tab chưa có file, tab không phải file.
      expect(openTabs('w', 'files:1')).toEqual([{ key: 'files:2', rel: 'b.ts' }])
      moveToHalf('w', 'files:1', 1, 'files:2')
      expect([pair(), slots(), files()['files:2'], dockNow('w').keys]).toEqual([['a.ts', 'b.ts', 1], ['a.ts', 'b.ts'], undefined, ['files:1', 'changes', 'files:3', 'files:4']])
      expect(openTabs('w', 'files:1')).toEqual([])
    })

    it('dời vào nửa đầu: dòng cần nhảy tới của file cũ không còn', () => {
      openFile('w', 'a.ts', 9)
      splitFiles('w', 'files:1')
      moveToHalf('w', 'files:1', 0, 'files:2')
      expect(files()['files:1']).toEqual({ rel: 'b.ts', split: { rel: null }, side: 0, preview: undefined })
    })

    it('đổi chỗ: file, nửa đang chọn và độ rộng đi theo, ngăn không đổi; đổi hai lần về như cũ', () => {
      join()
      setSplitRatio('w', 'files:1', 0.3)
      const before = files()['files:1']
      swapHalves('w', 'files:1')
      expect([pair(), files()['files:1'].ratio, slots()]).toEqual([['b.ts', 'a.ts', 1], 0.7, ['a.ts', 'b.ts']])
      swapHalves('w', 'files:1')
      expect({ ...files()['files:1'], ratio: 0.3 }).toEqual(before)
    })

    it('tách ra: nửa đang chọn giữ tab, nửa kia thành tab cạnh nó đúng bên', () => {
      join()
      expect(separateFiles('w', 'files:1')).toBe('files:2')
      expect([files()['files:1'], files()['files:2'], dockNow('w')]).toEqual([{ rel: 'a.ts' }, { rel: 'b.ts' }, { keys: ['files:1', 'files:2', 'changes'], active: 'files:1' }])
      join()
      swapHalves('w', 'files:1')
      separateFiles('w', 'files:1')
      expect(dockNow('w').keys).toEqual(['files:2', 'files:1', 'changes'])
    })

    it('tách khi một nửa còn trống: chỉ còn một tab, kể cả khi đang chọn nửa trống', () => {
      splitFiles('w', 'files:1')
      expect(separateFiles('w', 'files:1')).toBeNull()
      expect([files()['files:1'], dockNow('w').keys]).toEqual([{ rel: 'a.ts' }, ['files:1', 'files:2', 'changes']])
    })

    it('đóng: phím đóng tab chỉ đóng nửa đang chọn và mở lại được; "đóng tất cả" đóng cả cặp', async () => {
      join()
      await closePane('w', 'files:1')
      expect([pair(), slots()]).toEqual([['b.ts', undefined, 0], [undefined, 'b.ts']])
      reopenHalf()
      expect([pair(), slots(), useDock.getState().closed]).toEqual([['a.ts', 'b.ts', 0], ['a.ts', 'b.ts'], null])
      await closePanes('w', ['files:1'])
      expect(dockNow('w').keys).toEqual(['changes'])
    })
  })

  it('cây file của tab mở trống: giữ nguyên khi chọn file, bỏ thì theo lựa chọn chung', () => {
    openFile('w', 'a.ts')
    setFileTree('w', 'files:1', true)
    setFile('w', 'files:1', 'b.ts')
    expect(useDock.getState().byWs.w.files['files:1']).toEqual({ rel: 'b.ts', tree: true })
    setFileTree('w', 'files:1', undefined)
    expect(useDock.getState().byWs.w.files['files:1']).toEqual({ rel: 'b.ts' })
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

describe('độ rộng khung bên', () => {
  it('mỗi workspace nhớ riêng, workspace chưa kéo theo cỡ chung; chỉ lưu khi thả chuột', () => {
    const { setSize } = useDock.getState()
    const size = (id: string): number => sizeOf(useDock.getState(), id)
    setSize('a', 0.6, true)
    setSize('b', 0.3)
    expect([size('a'), size('b'), size('c')]).toEqual([0.6, 0.3, SIZE_DEFAULT])
    expect(readSizes(localStorage.getItem('stag.dockSizes'))).toEqual({ a: 0.6 })
  })

  it('bản lưu hỏng thì bỏ qua', () => {
    expect(readSizes('{ hong')).toEqual({})
    expect(readSizes(null)).toEqual({})
    expect(readSizes('{"a":0.5,"b":7,"c":"x"}')).toEqual({ a: 0.5 })
  })
})
