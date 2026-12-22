import { agentKind, type Agent, type Task } from '@shared/types'

const at = (t: Task): string => t.doneAt ?? t.createdAt

/**
 * Việc gần nhất của phiên sắp được tiếp tục. Claude: id phiên của app = id hội thoại nên chỉ lấy việc của đúng hội thoại
 * đó. Codex / Antigravity có id riêng, không đối chiếu được → việc gần nhất của agent.
 */
export function lastTaskOf(tasks: Task[] | undefined, agent: Pick<Agent, 'id' | 'kind' | 'lastSessionId'>): Task | undefined {
  const exact = agentKind(agent) === 'claude'
  let best: Task | undefined
  for (const t of tasks ?? []) {
    if (t.agentId !== agent.id || (exact && t.sessionId !== agent.lastSessionId)) continue
    if (!best || at(t) >= at(best)) best = t
  }
  return best
}
