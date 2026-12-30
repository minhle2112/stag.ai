import { create } from 'zustand'
import { emptyGrid } from '@shared/grid'
import { CHUNG, placeOf } from '@shared/projects'
import { agentKind, type Agent, type AgentRun, type CreateAgentRequest, type GridLayout, type GridMode } from '@shared/types'
import { chatKind } from '../kinds'
import { addCell, cells, findCell, leaves, reconcile, removeCell, setMode, swapCells, widgetKey } from '../layout'
import { bindPty, disposeTerminal, focusTerminal, onAgentExit, startTerminalBus, terminalSize, terminalText } from '../terminals'
import { dockNow, openPane, paneType } from './dock'
import { draftText, focusBox, setDraftText } from './drafts'
import { coalesce } from './sync'
import { useTrust } from './trust'
import { useUi } from './ui'
import { useWorkspaces } from './workspaces'
import { askMain, PANE } from '../paneWindow'

export interface WorkspaceAgents {
  /** Mọi agent của workspace (mọi project), theo thứ tự ở thanh bên. */
  agents: Agent[]
  /** Lưới ô của chỗ đang xem (`place`): tab Chung, hoặc tab của một project. */
  layout: GridLayout
  /** Chỗ đang xem: CHUNG hoặc id project. Workspace chưa có project luôn là CHUNG. */
  place: string
  /** Lưới ô của các chỗ khác (không gồm `place`), theo chỗ. */
  layouts: Record<string, GridLayout>
  running: Record<string, AgentRun>
  /** Agent đang khởi động (chờ main tạo tiến trình). */
  starting: Record<string, boolean>
  /** Agent vừa tạo / được agent khác mở: phiên sắp tự mở (xem autoStartSoon). */
  autoStart: Record<string, boolean>
  errors: Record<string, string>
  /** Mã ô đang chọn: id agent, hoặc widgetKey(...) với ô widget (xem layout.ts). */
  focused: string | null
}

/** Ô chọn sẵn khi ô đang chọn bị đóng: ưu tiên ô agent. */
const firstCell = (layout: GridLayout): string | null => leaves(layout)[0] ?? cells(layout)[0] ?? null

const empty = (): WorkspaceAgents => ({ agents: [], layout: emptyGrid(), place: CHUNG, layouts: {}, running: {}, starting: {}, autoStart: {}, errors: {}, focused: null })

const PLACE_KEY = 'stag.place'

/** Tab project lần trước của từng workspace (chỉ là tiện ích, không lưu được thì về Chung). */
function readPlaces(): Record<string, string> {
  try {
    return (JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null') as Record<string, string> | null) ?? {}
  } catch {
    return {}
  }
}

function writePlace(wsId: string, place: string): void {
  try {
    localStorage.setItem(PLACE_KEY, JSON.stringify({ ...readPlaces(), [wsId]: place }))
  } catch {
    // Không lưu được thì thôi.
  }
}

/** Workspace (bản mới nhất trong store workspace). */
const wsOf = (wsId: string) => useWorkspaces.getState().items.find((w) => w.id === wsId)

/** Chỗ còn tồn tại: project đã bị xoá → Chung. */
function validPlace(wsId: string, place: string | undefined): string {
  return place && place !== CHUNG && wsOf(wsId)?.projects?.some((p) => p.id === place) ? place : CHUNG
}

/** Chỗ của agent (project của nó, hoặc Chung). */
export function agentPlace(wsId: string, agent: Pick<Agent, 'projectId'>): string {
  return placeOf(wsOf(wsId), agent)
}

/**
 * Người dùng vừa mở / chọn ô `key` trong lúc một ô khác đang phóng to: phóng to ô này thay thế (không thì ô mới nằm
 * khuất sau ô phóng to). Việc agent khác làm qua Agent API thì không gọi, để không giật màn hình của người dùng.
 */
function userReveal(wsId: string, key: string): void {
  const ui = useUi.getState()
  const cur = ui.maxCell[wsId]
  if (cur && cur !== key) ui.setMaxCell(wsId, key)
}

/** Lưu lưới ô của một chỗ ở main. */
function persist(wsId: string, place: string, layout: GridLayout): void {
  // Lưới ô là của cửa sổ chính.
  if (PANE) return
  void window.stag.agent.saveLayout(wsId, layout, place === CHUNG ? null : place)
}

interface AgentsState {
  byWs: Record<string, WorkspaceAgents>
  load: (wsId: string) => Promise<void>
  /** Tạo agent ở chỗ đang xem (hoặc `req.projectId`); ô mới vào cuối lưới. */
  create: (req: CreateAgentRequest) => Promise<Agent>
  /** Terminal mới ở chỗ đang xem (sống ở khung bên, không có ô trên lưới); trả về id. */
  createTerminal: (wsId: string) => Promise<string>
  /** Agent mới do main tạo (tạo project, nhân bản): thêm vào danh sách và mở ô ở chỗ của nó; `show` = chuyển sang chỗ đó. */
  adopt: (wsId: string, agents: Agent[], opts?: { open?: boolean; show?: boolean }) => void
  /** `resume`: tiếp tục hội thoại trước nếu còn. `task`: việc gõ ở ô giao việc (chỉ adapter ngoài; ô chat gửi tin sau khi mở). */
  start: (wsId: string, agentId: string, resume: boolean, task?: string) => Promise<void>
  /**
   * Người dùng vừa đụng vào ô chat đang nghỉ (bấm, gõ, mở từ thanh bên): nối lại hội thoại trước. Không làm gì khi phiên đã
   * chạy, vừa mở lỗi, hay người dùng tự dừng nó (lúc đó gửi tin mới chạy lại).
   */
  wake: (wsId: string, agentId: string) => void
  /** `/new`: đóng phiên (nếu có) và quên hội thoại của ô ở main. false = không đóng được phiên cũ. */
  forgetSession: (wsId: string, agentId: string) => Promise<boolean>
  stop: (agentId: string) => Promise<void>
  remove: (wsId: string, agentId: string) => Promise<void>
  /** Project vừa bị xoá ở main: bỏ agent của nó khỏi danh sách (main đã dừng phiên) và lưới ô của nó. */
  dropProject: (wsId: string, projectId: string) => void
  /** Hiện ô của agent (đã đóng thì mở lại ở cuối lưới; khác tab thì chuyển tab) và chọn nó. */
  show: (wsId: string, agentId: string) => void
  /** Đóng ô của agent. Phiên (nếu có) vẫn chạy; agent vẫn ở thanh bên. */
  hide: (wsId: string, agentId: string) => void
  /** Chuyển tab (Chung / project) của workspace. */
  setPlace: (wsId: string, place: string) => void
  setLayout: (wsId: string, layout: GridLayout, persist?: boolean) => void
  /** Đổi kiểu xếp lưới của chỗ đang xem (không truyền = đổi sang kiểu còn lại). */
  setMode: (wsId: string, mode?: GridMode) => void
  /** Đổi chỗ hai ô (kéo đầu ô thả lên ô khác). */
  swap: (wsId: string, a: string, b: string) => void
  /** Chọn ô (mã ô: id agent hoặc widgetKey). */
  focus: (wsId: string, key: string) => void
  /** Mở widget plugin ("<id plugin>/<id slot>") ở cuối lưới; đã mở thì chọn ô đó. */
  openWidget: (wsId: string, widget: string) => void
  /** Đóng ô widget (chỉ bỏ ô khỏi lưới). */
  closeWidget: (wsId: string, widget: string) => void
  /** Đổi tên agent (main đổi tên luôn note bộ nhớ trong vault). Lỗi thì ném ra để hộp thoại hiện. */
  rename: (wsId: string, agentId: string, name: string) => Promise<void>
  /** Chuyển agent tới vị trí `index` trong danh sách của workspace (thanh bên). */
  moveAgent: (wsId: string, agentId: string, index: number) => void
}

/** Phiên thoát trong chừng này sau khi mở coi như mở không thành: trả lại việc đã gõ, hiện lời CLI in ra. */
const EARLY_EXIT_MS = 15_000

/** Lần mở phiên gần nhất của agent (kèm việc đã gửi); `stopped` = người dùng tự dừng. */
const launches = new Map<string, { at: number; task?: string; stopped?: boolean }>()

/** Ô chat không tự nối lại phiên khi bấm vào: người dùng đã dừng nó, hoặc lần mở trước thoát ngay. */
const parked = new Set<string>()

/** Chờ ô mới kịp gắn terminal tối đa chừng này rồi mở phiên. */
const PAINT_WAIT_MS = 300

/**
 * Gọi `fn` ở khung hình kế tiếp. Màn hình tắt / khoá, cửa sổ thu nhỏ, bị che hay nằm dưới khay thì Chromium không chạy
 * requestAnimationFrame cho tới khi người dùng quay lại, nên có hẹn giờ dự phòng.
 */
function soon(fn: () => void): void {
  let done = false
  const run = (): void => {
    if (done) return
    done = true
    fn()
  }
  requestAnimationFrame(run)
  setTimeout(run, PAINT_WAIT_MS)
}

/** Trả việc của lần mở vừa hỏng về bản nháp (trừ khi người dùng đã gõ chữ khác). */
function giveBack(agentId: string): void {
  const l = launches.get(agentId)
  if (!l?.task || draftText(agentId)) return
  setDraftText(agentId, l.task)
}

function errMsg(e: unknown): string {
  return String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export const useAgents = create<AgentsState>((set, get) => {
  const patch = (wsId: string, fn: (w: WorkspaceAgents) => Partial<WorkspaceAgents>): void =>
    set((s) => {
      const cur = s.byWs[wsId] ?? empty()
      return { byWs: { ...s.byWs, [wsId]: { ...cur, ...fn(cur) } } }
    })

  /** Lưới ô của chỗ `place`. */
  const layoutAt = (w: WorkspaceAgents, place: string): GridLayout => (place === w.place ? w.layout : (w.layouts[place] ?? emptyGrid()))

  /** Đặt lưới ô của chỗ `place` (chỗ đang xem → `layout`, chỗ khác → `layouts`) rồi lưu ở main. */
  const putLayout = (wsId: string, place: string, layout: GridLayout, save = true): void => {
    patch(wsId, (cur) => (place === cur.place ? { layout } : { layouts: { ...cur.layouts, [place]: layout } }))
    if (save) persist(wsId, place, layout)
  }

  /** Thêm ô agent vào cuối lưới của chỗ nó (không đổi tab). */
  const placeCell = (wsId: string, agent: Agent): void => {
    const w = get().byWs[wsId]
    if (!w || agentKind(agent) === 'terminal') return
    const place = agentPlace(wsId, agent)
    const cur = layoutAt(w, place)
    if (leaves(cur).includes(agent.id)) return
    putLayout(wsId, place, addCell(cur, { type: 'leaf', agentId: agent.id }))
  }

  /**
   * Terminal agent khác vừa tạo / mở (Agent API): chạy shell ngay, không chờ ai nhìn thấy (agent gõ lệnh vào liền sau đó),
   * và hiện ở khung bên nếu khung đang đóng hoặc đang xem terminal. Đang xem thứ khác (trang web, file) hay đang gõ trong
   * khung thì chỉ thêm tab. Không bao giờ giành con trỏ.
   */
  const openTerminalFor = (wsId: string, agentId: string): void => {
    void get().start(wsId, agentId, false)
    if (useWorkspaces.getState().activeId !== wsId) return
    if (useUi.getState().dockOpen()) {
      const { active } = dockNow(wsId)
      if ((active && paneType(active) !== 'term') || document.activeElement?.closest('[data-dock]')) return
    }
    openPane(wsId, `term:${agentId}`, true)
  }

  /**
   * Tự mở phiên cho agent đã đánh dấu `autoStart`. Nằm ở đây chứ không ở lưới ô: agent phải chạy cả khi workspace / tab
   * project của nó chưa ai mở, vì việc giao giữa các agent không được chờ người dùng. Ô chưa hiện thì terminal chạy với
   * cỡ đoán (terminalSize) và được canh lại lúc mở ô.
   */
  const autoStartSoon = (wsId: string, agentId: string): void =>
    soon(() => {
      // Ô chat: có việc đang chờ thì main mở phiên mới cho việc đó, không thì nối lại hội thoại trước.
      if (get().byWs[wsId]?.autoStart[agentId]) void get().start(wsId, agentId, true)
    })

  startTerminalBus()
  // Agent khác vừa tạo agent này (Agent API, người dùng đã xác nhận): thêm vào danh sách, thêm ô vào cuối lưới và tự
  // mở phiên (như tạo từ hộp thoại). Workspace chưa tải thì tải trước (snapshot đã có agent mới).
  window.stag.agent.onCreated(async ({ agent, open }) => {
    const wsId = agent.workspaceId
    if (!get().byWs[wsId]) {
      if (PANE) return
      await get().load(wsId)
    }
    const w = get().byWs[wsId]
    if (!w) return
    const agents = w.agents.some((a) => a.id === agent.id) ? w.agents : [...w.agents, agent]
    patch(wsId, () => ({ agents }))
    if (!open || PANE) return
    if (agentKind(agent) === 'terminal') return openTerminalFor(wsId, agent.id)
    placeCell(wsId, agent)
    patch(wsId, (cur) => ({ autoStart: { ...cur.autoStart, [agent.id]: true } }))
    autoStartSoon(wsId, agent.id)
  })
  // Agent khác làm thay người dùng (Agent API): đổi thông tin, mở ô + phiên, hoặc đã xoá agent ở main.
  window.stag.agent.onApiEvent(async (e) => {
    if (e.type === 'updated') {
      const wsId = e.agent.workspaceId
      // Workspace chưa tải: lần tải sau lấy bản mới từ main.
      if (get().byWs[wsId]) patch(wsId, (cur) => ({ agents: cur.agents.map((a) => (a.id === e.agent.id ? e.agent : a)) }))
      return
    }
    if (!get().byWs[e.workspaceId]) {
      if (PANE || e.type === 'started') return
      await get().load(e.workspaceId)
    }
    const w = get().byWs[e.workspaceId]
    if (!w) return
    if (e.type === 'started') {
      const { agentId, ptyId, mode } = e.run
      if (w.running[agentId]?.ptyId === ptyId) return
      const agent = w.agents.find((a) => a.id === agentId)
      if (mode === 'chat' || bindPty(agentId, ptyId, agent ? agentKind(agent) : 'terminal', true)) patch(e.workspaceId, (cur) => ({ running: { ...cur.running, [agentId]: e.run } }))
      return
    }
    // Mở ô và phiên là việc của cửa sổ chính.
    if (e.type === 'open' && PANE) return
    if (e.type === 'open') {
      const agent = w.agents.find((a) => a.id === e.agentId)
      if (!agent) return
      if (agentKind(agent) === 'terminal') return openTerminalFor(e.workspaceId, agent.id)
      const fresh = !w.running[e.agentId] && !w.starting[e.agentId]
      placeCell(e.workspaceId, agent)
      if (!fresh) return
      patch(e.workspaceId, (cur) => ({ autoStart: { ...cur.autoStart, [e.agentId]: true } }))
      autoStartSoon(e.workspaceId, e.agentId)
      return
    }
    // removed: như remove() nhưng main đã xoá xong.
    forget(e.workspaceId, [e.agentId])
  })
  /** Phiên vừa thoát: thoát ngay sau khi mở thì trả lại việc đã gõ. true = tự thoát sớm (không phải người dùng dừng). */
  const earlyExit = (agentId: string): boolean => {
    const l = launches.get(agentId)
    if (!l) return false
    const early = Date.now() - l.at < EARLY_EXIT_MS
    if (early) giveBack(agentId)
    launches.delete(agentId)
    return early && !l.stopped
  }
  /** Màn hình "đang dừng" che terminal: hiện mấy dòng cuối CLI in ra để biết vì sao phiên không lên. */
  const showExit = (agentId: string): void => {
    const last = terminalText(agentId, 60)
      .split('\n')
      .map((x) => x.trimEnd())
      .filter((x) => x.trim())
      .slice(-6)
      .join('\n')
    for (const [wsId, w] of Object.entries(get().byWs))
      if (last && w.agents.some((a) => a.id === agentId) && !w.running[agentId] && !w.starting[agentId]) patch(wsId, (cur) => ({ errors: { ...cur.errors, [agentId]: last } }))
  }
  // Ô chat không có pty nên không có sự kiện thoát của pty: tiến trình thoát thì main báo phase 'off'.
  window.stag.chat.onEvent((e) => {
    if (e.type !== 'state' || e.state.phase !== 'off') return
    if (earlyExit(e.agentId)) parked.add(e.agentId)
    for (const [wsId, w] of Object.entries(get().byWs)) {
      if (w.running[e.agentId]?.mode === 'chat') {
        patch(wsId, (cur) => {
          const running = { ...cur.running }
          delete running[e.agentId]
          return { running }
        })
      }
    }
  })
  onAgentExit((agentId, _ptyId, code) => {
    const isTerminal = Object.values(get().byWs).some((w) => w.agents.some((a) => a.id === agentId && agentKind(a) === 'terminal'))
    // Chờ xterm vẽ xong phần CLI vừa in.
    if (earlyExit(agentId) && code !== 0 && !isTerminal) setTimeout(() => showExit(agentId), 200)
    for (const [wsId, w] of Object.entries(get().byWs)) {
      if (w.running[agentId]) {
        patch(wsId, (cur) => {
          const running = { ...cur.running }
          delete running[agentId]
          return { running }
        })
      }
    }
  })

  // Workspace bị gỡ khỏi app: bỏ terminal (xterm + bộ đệm cuộn) và trạng thái agent của nó, không giữ tới lúc tắt app.
  useWorkspaces.subscribe((s, prev) => {
    if (s.items === prev.items) return
    for (const w of prev.items) {
      if (s.items.some((x) => x.id === w.id)) continue
      const cur = get().byWs[w.id]
      if (!cur) continue
      for (const a of cur.agents) disposeTerminal(a.id)
      set((st) => {
        const byWs = { ...st.byWs }
        delete byWs[w.id]
        return { byWs }
      })
    }
  })

  /** Bỏ agent khỏi mọi bảng và mọi lưới ô (đã xoá ở main). */
  function forget(wsId: string, ids: string[]): void {
    const gone = new Set(ids)
    for (const id of ids) disposeTerminal(id)
    const w = get().byWs[wsId]
    if (!w) return
    const without = <T>(rec: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(rec).filter(([k]) => !gone.has(k)))
    let layout = w.layout
    for (const id of ids) layout = removeCell(layout, id)
    const layouts: Record<string, GridLayout> = {}
    for (const [place, l] of Object.entries(w.layouts)) {
      let next = l
      for (const id of ids) next = removeCell(next, id)
      layouts[place] = next
      if (next !== l) persist(wsId, place, next)
    }
    patch(wsId, (cur) => ({
      agents: cur.agents.filter((a) => !gone.has(a.id)),
      layout,
      layouts,
      running: without(cur.running),
      starting: without(cur.starting),
      autoStart: without(cur.autoStart),
      errors: without(cur.errors),
      focused: cur.focused && gone.has(cur.focused) ? firstCell(layout) : cur.focused
    }))
    if (layout !== w.layout) persist(wsId, w.place, layout)
  }

  return {
    byWs: {},

    // Gộp lần nạp trùng lúc (thanh bên + lưới agent + StrictMode cùng gọi lúc khởi động): một snapshot, không để bản
    // về sau đè bản về trước.
    load: coalesce(async (wsId) => {
      const snap = await window.stag.agent.snapshot(wsId)
      const running: Record<string, AgentRun> = {}
      for (const r of snap.running) {
        const agent = snap.agents.find((a) => a.id === r.agentId)
        // Tiến trình vừa thoát trong lúc nạp: không coi là đang chạy.
        if (r.mode !== 'chat' && !bindPty(r.agentId, r.ptyId, agent ? agentKind(agent) : 'terminal', true)) continue
        running[r.agentId] = r
      }
      const ws = wsOf(wsId)
      // Lưới từng chỗ chỉ giữ ô của agent thuộc chỗ đó. Terminal sống ở khung bên: ô terminal của bản cũ được gỡ khỏi lưới.
      const idsAt = (place: string): string[] => snap.agents.filter((a) => agentKind(a) !== 'terminal' && placeOf(ws, a) === place).map((a) => a.id)
      const all: Record<string, GridLayout> = { [CHUNG]: reconcile(snap.layout, idsAt(CHUNG)) }
      if (all[CHUNG] !== snap.layout) persist(wsId, CHUNG, all[CHUNG])
      for (const p of ws?.projects ?? []) {
        const saved = snap.projectLayouts?.[p.id] ?? emptyGrid()
        all[p.id] = reconcile(saved, idsAt(p.id))
        if (snap.projectLayouts?.[p.id] && all[p.id] !== saved) persist(wsId, p.id, all[p.id])
      }
      const place = validPlace(wsId, get().byWs[wsId]?.place ?? readPlaces()[wsId])
      const { [place]: layout, ...layouts } = all
      patch(wsId, () => ({ agents: snap.agents, layout: layout ?? emptyGrid(), layouts, place, running, focused: firstCell(layout ?? emptyGrid()) }))
    }),

    async create(req) {
      if (req.kind === 'terminal') throw new Error('Terminals open in the side panel (createTerminal).')
      const wsId = req.workspaceId
      const cur = get().byWs[wsId]
      // Agent mới thuộc tab đang xem (trừ khi hộp thoại nói rõ project).
      const projectId = req.projectId ?? (cur && cur.place !== CHUNG ? cur.place : undefined)
      const agent = await window.stag.agent.create({ ...req, ...(projectId ? { projectId } : {}) })
      const place = agentPlace(wsId, agent)
      if (place !== get().byWs[wsId]?.place) get().setPlace(wsId, place)
      const layout = addCell(get().byWs[wsId]?.layout ?? emptyGrid(), { type: 'leaf', agentId: agent.id })
      patch(wsId, (c) => ({
        agents: [...c.agents, agent],
        layout,
        autoStart: { ...c.autoStart, [agent.id]: true },
        focused: agent.id
      }))
      persist(wsId, place, layout)
      userReveal(wsId, agent.id)
      autoStartSoon(wsId, agent.id)
      return agent
    },

    async createTerminal(wsId) {
      const cur = get().byWs[wsId]
      const taken = new Set((cur?.agents ?? []).map((a) => a.name.toLowerCase()))
      let n = 1
      while (taken.has(`terminal ${n}`)) n++
      const projectId = cur && cur.place !== CHUNG ? cur.place : undefined
      const agent = await window.stag.agent.create({ workspaceId: wsId, kind: 'terminal', name: `Terminal ${n}`, role: '', permissionMode: 'default', ...(projectId ? { projectId } : {}) })
      patch(wsId, (c) => ({ agents: c.agents.some((a) => a.id === agent.id) ? c.agents : [...c.agents, agent] }))
      return agent.id
    },

    adopt(wsId, list, opts = {}) {
      const w = get().byWs[wsId]
      if (!w) return
      const fresh = list.filter((a) => !w.agents.some((x) => x.id === a.id))
      patch(wsId, (cur) => ({ agents: [...cur.agents, ...fresh] }))
      if (opts.show && list[0]) get().setPlace(wsId, agentPlace(wsId, list[0]))
      if (opts.open === false) return
      for (const a of list) placeCell(wsId, a)
      const focused = list[0] && agentPlace(wsId, list[0]) === get().byWs[wsId]?.place ? list[0].id : undefined
      if (focused) {
        patch(wsId, () => ({ focused }))
        userReveal(wsId, focused)
      }
    },

    async start(wsId, agentId, resume, task) {
      const w = get().byWs[wsId]
      if (!w || w.running[agentId] || w.starting[agentId]) return
      patch(wsId, (cur) => {
        const autoStart = { ...cur.autoStart }
        delete autoStart[agentId]
        const errors = { ...cur.errors }
        delete errors[agentId]
        return { starting: { ...cur.starting, [agentId]: true }, autoStart, errors }
      })
      const chat = !!chatKind(agentKind(w.agents.find((a) => a.id === agentId) ?? {}))
      parked.delete(agentId)
      // Việc đã gửi đi thì bỏ khỏi bản nháp; phiên không mở được thì trả lại trước khi ô hiện lại.
      launches.set(agentId, { at: Date.now(), task })
      if (task) setDraftText(agentId, '')
      try {
        const run = await window.stag.agent.start({ agentId, resume, ...(task ? { task } : {}), ...terminalSize(agentId) })
        const agent = get().byWs[wsId]?.agents.find((a) => a.id === agentId)
        // Phiên thoát ngay (adapter sai, CLI lỗi lúc mở) trước khi nhận được kết quả mở: không để ô kẹt "đang chạy".
        const alive = run.mode === 'chat' || bindPty(agentId, run.ptyId, agent ? agentKind(agent) : 'terminal')
        patch(wsId, (cur) => ({
          ...(alive ? { running: { ...cur.running, [agentId]: run } } : {}),
          // Id để "tiếp tục phiên" do main giữ (Codex: thread id, biết sau qua sự kiện 'updated').
          agents: cur.agents.map((a) => (a.id === agentId && run.lastSessionId ? { ...a, lastSessionId: run.lastSessionId } : a))
        }))
      } catch (e) {
        giveBack(agentId)
        launches.delete(agentId)
        // Thư mục chưa tin: hỏi lại dù trước đó đã bấm "Để sau".
        if (chat && !wsOf(wsId)?.trusted) useTrust.getState().setLater(wsId, false)
        patch(wsId, (cur) => ({ errors: { ...cur.errors, [agentId]: errMsg(e) } }))
      } finally {
        patch(wsId, (cur) => {
          const starting = { ...cur.starting }
          delete starting[agentId]
          return { starting }
        })
      }
    },

    wake(wsId, agentId) {
      const w = get().byWs[wsId]
      const agent = w?.agents.find((a) => a.id === agentId)
      if (!w || !agent || !chatKind(agentKind(agent))) return
      if (w.running[agentId] || w.starting[agentId] || w.autoStart[agentId] || w.errors[agentId] || parked.has(agentId)) return
      void get().start(wsId, agentId, true)
    },

    async forgetSession(wsId, agentId) {
      const w = get().byWs[wsId]
      if (!w) return false
      const hold = (on: boolean): void =>
        patch(wsId, (cur) => {
          const starting = { ...cur.starting }
          const running = { ...cur.running }
          const errors = { ...cur.errors }
          delete errors[agentId]
          if (on) starting[agentId] = true
          else {
            delete starting[agentId]
            // Sự kiện thoát có thể tới sau câu trả lời: gỡ phiên cũ trước, không thì start() tưởng còn chạy.
            delete running[agentId]
          }
          return { starting, running, errors }
        })
      try {
        // "Đang mở" suốt lúc đổi: ô không nháy sang "đã dừng" giữa chừng.
        hold(true)
        // Phiên cũ thoát là do mình, không phải mở hỏng.
        launches.delete(agentId)
        await window.stag.agent.newSession(agentId)
        hold(false)
        return true
      } catch (e) {
        patch(wsId, (cur) => {
          const starting = { ...cur.starting }
          delete starting[agentId]
          return { starting, errors: { ...cur.errors, [agentId]: errMsg(e) } }
        })
        return false
      }
    },

    async stop(agentId) {
      const l = launches.get(agentId)
      if (l) l.stopped = true
      parked.add(agentId)
      await window.stag.agent.stop(agentId)
    },

    async remove(wsId, agentId) {
      await window.stag.agent.remove(agentId)
      // Terminal đã gỡ nên sự kiện thoát của phiên sẽ không tới đây: tự bỏ agent khỏi các bảng trạng thái.
      forget(wsId, [agentId])
    },

    dropProject(wsId, projectId) {
      const w = get().byWs[wsId]
      if (!w) return
      const ids = w.agents.filter((a) => a.projectId === projectId).map((a) => a.id)
      // Bỏ lưới của project TRƯỚC khi bỏ agent: forget() lưu lại lưới nào có ô bị gỡ, không được ghi lại lưới này.
      if (w.place === projectId) get().setPlace(wsId, CHUNG)
      patch(wsId, (cur) => {
        const layouts = { ...cur.layouts }
        delete layouts[projectId]
        return { layouts }
      })
      forget(wsId, ids)
    },

    setPlace(wsId, raw) {
      const w = get().byWs[wsId]
      const place = validPlace(wsId, raw)
      writePlace(wsId, place)
      if (!w || w.place === place) return
      const layouts = { ...w.layouts, [w.place]: w.layout }
      const layout = layouts[place] ?? emptyGrid()
      delete layouts[place]
      patch(wsId, () => ({ place, layout, layouts, focused: firstCell(layout) }))
      useUi.getState().setMaxCell(wsId, null)
    },

    show(wsId, agentId) {
      const w0 = get().byWs[wsId]
      const agent = w0?.agents.find((a) => a.id === agentId)
      if (!w0 || !agent) return
      if (agentKind(agent) === 'terminal') return openPane(wsId, `term:${agentId}`)
      // Agent ở tab khác: chuyển sang tab đó trước.
      const place = agentPlace(wsId, agent)
      if (place !== w0.place) get().setPlace(wsId, place)
      const w = get().byWs[wsId]!
      if (!leaves(w.layout).includes(agentId)) {
        const layout = addCell(w.layout, { type: 'leaf', agentId })
        patch(wsId, () => ({ layout }))
        persist(wsId, w.place, layout)
      }
      get().focus(wsId, agentId)
      userReveal(wsId, agentId)
    },

    hide(wsId, agentId) {
      const w = get().byWs[wsId]
      if (!w) return
      const agent = w.agents.find((a) => a.id === agentId)
      const place = agent ? agentPlace(wsId, agent) : w.place
      const cur = layoutAt(w, place)
      const layout = removeCell(cur, agentId)
      if (layout === cur) return
      putLayout(wsId, place, layout)
      if (place === w.place) patch(wsId, (c) => ({ focused: c.focused === agentId ? firstCell(layout) : c.focused }))
    },

    setLayout(wsId, layout, save = true) {
      const w = get().byWs[wsId]
      patch(wsId, () => ({ layout }))
      if (save) persist(wsId, w?.place ?? CHUNG, layout)
    },

    setMode(wsId, mode) {
      const w = get().byWs[wsId]
      if (!w) return
      const layout = setMode(w.layout, mode)
      if (layout !== w.layout) get().setLayout(wsId, layout)
    },

    swap(wsId, a, b) {
      const w = get().byWs[wsId]
      if (!w) return
      const layout = swapCells(w.layout, a, b)
      if (layout !== w.layout) get().setLayout(wsId, layout)
    },

    focus(wsId, key) {
      const w = get().byWs[wsId]
      if (!w || w.focused === key) return
      patch(wsId, () => ({ focused: key }))
    },

    openWidget(wsId, widget) {
      const w = get().byWs[wsId]
      if (!w) return
      const key = widgetKey(widget)
      // Mỗi widget chỉ một ô trong một tab.
      if (!findCell(w.layout, key)) {
        const layout = addCell(w.layout, { type: 'widget', widget })
        patch(wsId, () => ({ layout }))
        persist(wsId, w.place, layout)
      }
      get().focus(wsId, key)
      userReveal(wsId, key)
    },

    closeWidget(wsId, widget) {
      const w = get().byWs[wsId]
      if (!w) return
      const key = widgetKey(widget)
      const layout = removeCell(w.layout, key)
      patch(wsId, (cur) => ({ layout, focused: cur.focused === key ? firstCell(layout) : cur.focused }))
      persist(wsId, w.place, layout)
    },

    async rename(wsId, agentId, name) {
      let agent: Agent
      try {
        agent = await window.stag.agent.rename(agentId, name)
      } catch (e) {
        throw new Error(errMsg(e))
      }
      patch(wsId, (cur) => ({ agents: cur.agents.map((a) => (a.id === agentId ? { ...a, name: agent.name } : a)) }))
    },

    moveAgent(wsId, agentId, index) {
      const w = get().byWs[wsId]
      const from = w?.agents.findIndex((a) => a.id === agentId) ?? -1
      if (!w || from === -1) return
      const agents = [...w.agents]
      const [moved] = agents.splice(from, 1)
      agents.splice(Math.max(0, Math.min(index, agents.length)), 0, moved)
      if (agents.every((a, i) => a.id === w.agents[i].id)) return
      patch(wsId, () => ({ agents }))
      window.stag.agent.reorder(wsId, agents.map((a) => a.id))
    }
  }
})

/** Mở agent cho người dùng xem: chuyển workspace + tab Agents (+ tab project của agent), hiện ô, đặt con trỏ vào ô nhập và nối lại hội thoại trước. */
export function openAgent(wsId: string, agentId: string): void {
  if (PANE) return void askMain({ type: 'agent', wsId, agentId })
  useWorkspaces.getState().setActive(wsId)
  useUi.getState().setTab('agents')
  useAgents.getState().show(wsId, agentId)
  useAgents.getState().wake(wsId, agentId)
  setTimeout(() => focusBox(agentId) || focusTerminal(agentId), 0)
}
