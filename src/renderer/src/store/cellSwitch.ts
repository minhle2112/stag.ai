import { create } from 'zustand'
import { agentKind, type Agent, type AgentCell } from '@shared/types'
import { chatKind } from '../kinds'
import { useAgents } from './agents'
import { useBoard } from './board'
import { useChat } from './chat'

// Đổi giao diện ô (CLI ↔ Chat) bằng một nút, không phải tự dừng phiên. Hai giao diện là hai tiến trình khác nhau của cùng một
// CLI, nên app đóng cái này rồi mở cái kia với đúng hội thoại đó. Agent đang làm dở thì chờ hết lượt mới đổi.

interface CellSwitch {
  /** Agent đang chờ hết lượt để đổi → giao diện sẽ đổi sang. */
  waiting: Record<string, AgentCell>
  /** Ô chat còn lệnh / agent con chạy nền: hỏi trước, vì chúng dừng theo tiến trình cũ. */
  confirm: { wsId: string; agentId: string; count: number } | null
}

export const useCellSwitch = create<CellSwitch>(() => ({ waiting: {}, confirm: null }))

/** Giữa hai lượt (tin xếp hàng, hook tới muộn) trạng thái có thể rảnh trong chốc lát: rảnh chừng này mới đổi. */
const SETTLE_MS = 700

const find = (wsId: string, agentId: string): Agent | undefined => useAgents.getState().byWs[wsId]?.agents.find((a) => a.id === agentId)

export const otherCell = (a: Pick<Agent, 'cell'>): AgentCell => (a.cell === 'chat' ? 'cli' : 'chat')

/** Agent đang mở phiên, đang làm, hoặc đang chờ người dùng trả lời một câu hỏi / thẻ xin quyền. */
export function isBusy(wsId: string, agentId: string): boolean {
  const w = useAgents.getState().byWs[wsId]
  if (w?.starting[agentId]) return true
  if (!w?.running[agentId]) return false
  if (find(wsId, agentId)?.cell === 'chat') {
    const c = useChat.getState().byAgent[agentId]
    if (c && (c.state.phase !== 'idle' || c.queued.length > 0)) return true
  }
  const st = useBoard.getState().byWs[wsId]?.statuses.find((x) => x.agentId === agentId)
  return st?.activity === 'starting' || st?.activity === 'working' || (st?.activity === 'waiting' && (st.reason === 'permission' || st.reason === 'question'))
}

function setWaiting(agentId: string, to: AgentCell | null): void {
  useCellSwitch.setState((s) => {
    const waiting = { ...s.waiting }
    if (to) waiting[agentId] = to
    else delete waiting[agentId]
    return { waiting }
  })
}

const watchers = new Map<string, () => void>()

function unwatch(agentId: string): void {
  watchers.get(agentId)?.()
  watchers.delete(agentId)
  setWaiting(agentId, null)
}

/** Chờ agent rảnh rồi đổi. */
function watch(wsId: string, agentId: string, to: AgentCell): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const check = (): void => {
    const agent = find(wsId, agentId)
    // Đã xoá, hoặc đã đổi bằng cách khác.
    if (!agent || otherCell(agent) !== to) return unwatch(agentId)
    if (isBusy(wsId, agentId)) {
      clearTimeout(timer)
      timer = undefined
    } else
      timer ??= setTimeout(() => {
        unwatch(agentId)
        void useAgents.getState().switchCell(wsId, agentId, to)
      }, SETTLE_MS)
  }
  const offs = [useAgents.subscribe(check), useBoard.subscribe(check), useChat.subscribe(check)]
  watchers.set(agentId, () => {
    clearTimeout(timer)
    offs.forEach((off) => off())
  })
  setWaiting(agentId, to)
  check()
}

/** Nút đổi giao diện. Đang chờ đổi thì bấm lần nữa là thôi. `sure` = đã hỏi về việc chạy nền. */
export function toggleCell(wsId: string, agentId: string, sure = false): void {
  if (watchers.has(agentId)) return unwatch(agentId)
  const agent = find(wsId, agentId)
  if (!agent || !chatKind(agentKind(agent))) return
  const live = !!useAgents.getState().byWs[wsId]?.running[agentId]
  const count = live && agent.cell === 'chat' ? (useChat.getState().byAgent[agentId]?.state.tasks ?? []).filter((x) => x.background && x.status === 'running').length : 0
  if (count && !sure) return useCellSwitch.setState({ confirm: { wsId, agentId, count } })
  if (isBusy(wsId, agentId)) return watch(wsId, agentId, otherCell(agent))
  void useAgents.getState().switchCell(wsId, agentId, otherCell(agent))
}
