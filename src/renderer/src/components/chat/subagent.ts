// Agent con và tác vụ nền trong một bước tool: dòng trạng thái sống, đếm việc bên trong, làm sạch báo cáo trả về.
// Thuần logic → test được trong Node.
import type { ChatBlock, ChatTask } from '@shared/chat'
import { t as tr } from '@shared/i18n'
import { formatDuration, tokens } from './chatLogic'
import { describeTool } from './toolSummary'

type ToolBlock = Extract<ChatBlock, { type: 'tool' }>

/** Chữ cho tool đang chạy: lời tả (không có thì lệnh) của Bash, còn lại "Đọc file src/a.ts". */
export function runningText(b: ToolBlock, root?: string): string {
  const v = describeTool(b.name, b.input, { root })
  if (v.title) return v.title
  if (b.name === 'Bash' || b.name === 'PowerShell') return v.summary || v.label
  return [v.label, v.summary].filter(Boolean).join(' ')
}

export const isAgentTool = (name: string): boolean => name === 'Task' || name === 'Agent' || name === 'invoke_subagent'

/** Tác vụ do tool này mở (null = không có, hoặc main đã bỏ khỏi danh sách vì xong từ lâu). */
export function taskOf(tasks: readonly ChatTask[], b: ToolBlock): ChatTask | null {
  return tasks.find((x) => x.id === b.taskId || (!!x.toolUseId && x.toolUseId === b.toolUseId)) ?? null
}

/** Số lần gọi tool bên trong, gồm cả agent con lồng nhau. */
export function countTools(children: ChatBlock[] | undefined): number {
  return (children ?? []).reduce((n, b) => (b.type === 'tool' ? n + 1 + countTools(b.children) : n), 0)
}

export interface TaskLine {
  running: boolean
  /** Việc đang làm / trạng thái ('' = xong bình thường). */
  text: string
  tone: 'normal' | 'error'
  /** "3 lần gọi tool · 26k token · 12s" ('' = chưa có số). */
  stats: string
}

/** Việc mới nhất bên trong mà chưa xong (task_progress có thể tới chậm hơn). */
function lastActivity(children: ChatBlock[] | undefined, root?: string): string {
  for (let i = (children?.length ?? 0) - 1; i >= 0; i--) {
    const b = children![i]
    if (b.type === 'tool') return lastActivity(b.children, root) || (b.state === 'running' ? runningText(b, root) : '')
  }
  return ''
}

/** Dòng trạng thái dưới một bước mở agent con / chạy lệnh nền. null = bước thường, không có gì để nói thêm. */
export function taskLine(b: ToolBlock, task: ChatTask | null, root?: string): TaskLine | null {
  const agent = isAgentTool(b.name) || !!b.children?.length || task?.kind === 'agent'
  // Lệnh chạy bình thường (không nền) đã có output và dấu ✓ của nó.
  if (!agent && !task?.background) return null
  const running = task ? task.status === 'running' : b.state === 'running'
  const count = Math.max(task?.toolUses ?? 0, countTools(b.children))
  const stats = [
    count ? tr('chatView.agent.tools', { count }) : '',
    task?.tokens ? tr('chatView.agent.tokens', { n: tokens(task.tokens) }) : '',
    !running && task?.endedAt ? formatDuration(task.endedAt - task.startedAt) : ''
  ]
    .filter(Boolean)
    .join(' · ')
  let text = ''
  if (running) text = task?.activity || lastActivity(b.children, root) || tr(agent ? 'chatView.agent.working' : 'chatView.agent.background')
  else if (task?.status === 'failed') text = tr('chatView.agent.failed')
  else if (task?.status === 'stopped') text = tr('chatView.agent.stopped')
  if (!text && !stats) return null
  return { running, text, tone: task?.status === 'failed' ? 'error' : 'normal', stats }
}

/**
 * Báo cáo agent con trả về, bỏ phần khung CLI thêm cho model đọc (câu "[Subagent hand-back] …", dòng agentId, <usage>):
 * còn lại đúng chữ của agent con.
 */
export function agentReport(output: string): string {
  let s = output.replace(/\r\n/g, '\n')
  const frame = /\[Subagent hand-back\][^\n]*The report follows:\n/.exec(s)
  if (frame) s = s.slice(frame.index + frame[0].length)
  s = s.replace(/\n?<usage>[\s\S]*?<\/usage>\s*$/, '').replace(/\n?agentId: [^\n]*\s*$/, '')
  // CLI thụt đều mỗi dòng của báo cáo trong khung.
  if (frame) s = s.replace(/^ {2}/gm, '')
  return s.trim()
}
