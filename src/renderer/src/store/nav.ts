import { create } from 'zustand'
import { leaves } from '../layout'
import { agentPlace, useAgents } from './agents'
import { nextAt, visit, type History, type Place } from './navLogic'
import { useUi } from './ui'
import { useWorkspaces } from './workspaces'

/** Lịch sử màn hình cho nút Lùi / Tiến ở đầu cột trái (như Claude Desktop): workspace, màn hình, mục Cài đặt, agent đang chọn. */
export const useNavHistory = create<History>(() => ({ list: [], at: -1 }))

function here(): Place {
  const ws = useWorkspaces.getState().activeId
  const { tab, settings } = useUi.getState()
  const w = ws ? useAgents.getState().byWs[ws] : undefined
  const focused = w?.focused
  return { ws: ws ?? null, tab, settings, agent: !settings && tab === 'agents' && w?.agents.some((a) => a.id === focused) ? focused! : null }
}

/** Chỗ này còn mở được? (workspace, agent có thể đã bị xoá) */
export function placeOk(p: Place): boolean {
  if (p.ws && !useWorkspaces.getState().items.some((w) => w.id === p.ws)) return false
  return !p.agent || !!useAgents.getState().byWs[p.ws!]?.agents.some((a) => a.id === p.agent)
}

/** Đang đưa về một chỗ trong lịch sử: những thay đổi nó gây ra không phải bước mới. */
let moving = false

export function goNav(by: 1 | -1): void {
  const h = useNavHistory.getState()
  const at = nextAt(h, by, placeOk)
  if (at < 0) return
  const p = h.list[at]
  moving = true
  useNavHistory.setState({ at })
  if (p.ws && p.ws !== useWorkspaces.getState().activeId) useWorkspaces.getState().setActive(p.ws)
  if (p.settings) useUi.getState().openSettings(p.settings)
  else useUi.getState().setTab(p.tab)
  const w = p.ws && p.agent ? useAgents.getState().byWs[p.ws] : undefined
  const agent = w?.agents.find((a) => a.id === p.agent)
  if (w && agent) {
    const place = agentPlace(p.ws!, agent)
    if (place !== w.place) useAgents.getState().setPlace(p.ws!, place)
    // Ô người dùng đã đóng thì để yên, không mở lại.
    if (leaves(useAgents.getState().byWs[p.ws!]!.layout).includes(agent.id)) useAgents.getState().focus(p.ws!, agent.id)
  }
}

/** Theo dõi màn hình đang xem (gọi một lần ở App). */
export function startNavHistory(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  // Một cú bấm đổi nhiều store liền nhau (workspace → màn hình → ô): gộp thành một bước.
  const note = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const h = useNavHistory.getState()
      const p = here()
      if (moving) {
        moving = false
        return useNavHistory.setState({ list: h.list.map((x, i) => (i === h.at ? p : x)) })
      }
      const next = visit(h, p)
      if (next !== h) useNavHistory.setState(next)
    }, 60)
  }
  note()
  const off = [useUi.subscribe(note), useWorkspaces.subscribe(note), useAgents.subscribe(note)]
  return () => {
    clearTimeout(timer)
    off.forEach((f) => f())
  }
}
