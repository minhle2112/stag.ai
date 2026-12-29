// Từ khoá "ultracode" và dữ liệu thẻ dynamic workflow. Thuần logic → test được trong Node.
import type { ChatItem, ChatTask, ChatWorkflow, ChatWorkflowAgent } from '@shared/chat'

/** Đoạn nằm trong nháy / ngoặc: Claude Code không coi từ khoá ở đó là yêu cầu. */
const QUOTED = /`[^`]*`|"[^"]*"|<[^>]*>|\{[^}]*\}|\[[^\]]*\]|\([^)]*\)|(?<!\w)'[^']*'(?!\w)/g

/**
 * Vị trí từ khoá "ultracode" mà Claude Code sẽ nhận trong một tin (đã thử với 2.1.358). Chỉ tô những chỗ này, để chữ sáng
 * lên luôn đồng nghĩa với "lượt này chạy được workflow": không nhận trong nháy / ngoặc, trong đường dẫn, tên có gạch nối, tên
 * file, khi có "?" theo sau, và trong lệnh `/`.
 */
export function ultracodeSpans(text: string): Array<[number, number]> {
  if (!/ultracode/i.test(text) || text.trimStart().startsWith('/')) return []
  const quoted = [...text.matchAll(QUOTED)].map((m): [number, number] => [m.index, m.index + m[0].length])
  const out: Array<[number, number]> = []
  for (const m of text.matchAll(/(?<![\w/\\-])ultracode(?![\w/\\?-]|\.\w)/gi)) {
    const [s, e] = [m.index, m.index + m[0].length]
    if (!quoted.some(([a, b]) => s >= a && e <= b)) out.push([s, e])
  }
  return out
}

/** Cắt chữ thành đoạn thường / đoạn từ khoá. */
export function ultracodeParts(text: string): Array<{ text: string; hit: boolean }> {
  const out: Array<{ text: string; hit: boolean }> = []
  let at = 0
  for (const [s, e] of ultracodeSpans(text)) {
    if (s > at) out.push({ text: text.slice(at, s), hit: false })
    out.push({ text: text.slice(s, e), hit: true })
    at = e
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false })
  return out
}

/** Tên, mô tả, giai đoạn khai ở đầu script (`export const meta = {…}`): để hiện khi chưa có tiến độ (vừa gọi, hoặc phiên mở lại). */
export function workflowMeta(input: unknown): { name: string; description: string; phases: string[]; script: string } {
  const i = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const s = (v: unknown): string => (typeof v === 'string' ? v : '')
  const script = s(i.script)
  const head = script.slice(0, /^\}/m.exec(script)?.index ?? 6000)
  const field = (src: string, key: string): string => new RegExp(`\\b${key}\\s*:\\s*(['"\`])((?:\\\\.|(?!\\1).)*)\\1`, 's').exec(src)?.[2].replace(/\\(.)/g, '$1') ?? ''
  const at = head.search(/\bphases\s*:/)
  const phases = at < 0 ? [] : [...head.slice(at).matchAll(/\btitle\s*:\s*(['"`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2])
  const top = at < 0 ? head : head.slice(0, at)
  return { name: field(top, 'name') || s(i.name) || s(i.scriptPath).split(/[\\/]/).pop()!, description: field(top, 'description'), phases, script }
}

export interface PhaseView {
  title: string
  agents: ChatWorkflowAgent[]
  done: number
  state: 'waiting' | 'running' | 'done' | 'failed' | 'stopped'
}

/** Giai đoạn kèm agent của nó; agent ngoài mọi giai đoạn gom vào một nhóm không tên ở cuối. */
export function workflowPhases(w: Pick<ChatWorkflow, 'phases' | 'agents' | 'status'>): PhaseView[] {
  const view = (title: string, agents: ChatWorkflowAgent[]): PhaseView => {
    const has = (s: ChatWorkflowAgent['state']): boolean => agents.some((a) => a.state === s)
    const state = !agents.length ? 'waiting' : has('running') || has('queued') ? 'running' : has('failed') ? 'failed' : has('stopped') ? 'stopped' : 'done'
    return { title, agents, done: agents.filter((a) => a.state === 'done').length, state }
  }
  const loose = w.agents.filter((a) => a.phase < 0)
  return [...w.phases.map((title, i) => view(title, w.agents.filter((a) => a.phase === i))), ...(loose.length ? [view('', loose)] : [])]
}

export function agentCounts(agents: ChatWorkflowAgent[]): Record<ChatWorkflowAgent['state'], number> {
  const c = { queued: 0, running: 0, done: 0, failed: 0, stopped: 0 }
  for (const a of agents) c[a.state]++
  return c
}

/** Tiến độ của một tác vụ nền loại workflow: nằm ở tool đã mở nó trong hội thoại (tìm từ cuối lên). */
export function workflowOfTask(items: ChatItem[] | undefined, task: Pick<ChatTask, 'id' | 'kind' | 'toolUseId'>): ChatWorkflow | undefined {
  if (!items || task.kind !== 'workflow') return undefined
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind !== 'assistant') continue
    for (const b of it.blocks) if (b.type === 'tool' && b.workflow && (b.taskId === task.id || (!!task.toolUseId && b.toolUseId === task.toolUseId))) return b.workflow
  }
  return undefined
}
