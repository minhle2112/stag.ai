// Logic thuần của bảng context và thanh tác vụ (không DOM) để vitest chạy trong Node.
import type { ChatContextUsage, ChatItem, ChatTask } from '@shared/chat'
import { fmtNumber, t as tr, type PlainKey } from '@shared/i18n'

// ---------- context ----------

/** `used` nằm trong thanh; `buffer` = chừa sẵn để tự nén; `deferred` = chỉ nạp khi cần, chưa chiếm chỗ. */
export type CtxKind = 'used' | 'buffer' | 'free' | 'deferred'

export interface CtxRow {
  key: string
  label: string
  tokens: number
  /** % cửa sổ. */
  pct: number
  kind: CtxKind
  /** Màu nền (biến CSS của theme); buffer / free / deferred vẽ riêng. */
  color: string
}

export interface CtxView {
  total: number
  max: number
  pct: number
  rows: CtxRow[]
  /** % của ngưỡng tự nén trên thanh. */
  autoAt: { tokens: number; pct: number } | null
}

/**
 * Nhóm đã biết: nhãn + màu cố định theo nhóm (không theo thứ hạng, để mở lại vẫn cùng màu). Thứ tự màu chọn sao cho hai
 * đoạn cạnh nhau trên thanh vẫn phân biệt được khi mù màu, cả nền sáng lẫn tối.
 */
const KNOWN: Record<string, { label: PlainKey; color: string }> = {
  'system prompt': { label: 'chatPanels.cat.systemPrompt', color: 'var(--color-neutral)' },
  'system tools': { label: 'chatPanels.cat.systemTools', color: 'var(--color-code-num)' },
  'mcp tools': { label: 'chatPanels.cat.mcpTools', color: 'var(--color-info)' },
  'custom agents': { label: 'chatPanels.cat.agents', color: 'var(--color-p3)' },
  'memory files': { label: 'chatPanels.cat.memory', color: 'var(--color-wait)' },
  skills: { label: 'chatPanels.cat.skills', color: 'var(--color-p1)' },
  messages: { label: 'chatPanels.cat.messages', color: 'var(--color-accent)' }
}
const OTHER_COLOR = 'var(--color-fg)'

function kindOf(c: ChatContextUsage['categories'][number]): CtxKind {
  if (c.deferred || c.kind === 'deferred') return 'deferred'
  if (c.kind === 'free' || /^free space$/i.test(c.name)) return 'free'
  if (c.kind === 'buffer' || /compact buffer$/i.test(c.name)) return 'buffer'
  return 'used'
}

/** Bỏ đuôi "(deferred)" của CLI: phần đó hiện thành nhãn riêng. */
const baseName = (name: string): string => name.replace(/\s*\(deferred\)\s*$/i, '').trim()

export function contextRows(u: ChatContextUsage): CtxView {
  const max = u.maxTokens > 0 ? u.maxTokens : 0
  const share = (n: number): number => (max ? Math.min(100, (n / max) * 100) : 0)
  const rows: CtxRow[] = []
  let buffer = 0
  for (const [i, c] of u.categories.entries()) {
    if (!(c.tokens > 0)) continue
    const kind = kindOf(c)
    if (kind === 'free') continue
    if (kind === 'buffer') buffer += c.tokens
    const name = baseName(c.name)
    const known = KNOWN[name.toLowerCase()]
    rows.push({
      key: `${i}:${c.name}`,
      label: kind === 'buffer' ? tr('chatPanels.cat.buffer') : known ? tr(known.label) : name,
      tokens: c.tokens,
      pct: share(c.tokens),
      kind,
      color: known?.color ?? OTHER_COLOR
    })
  }
  // Chỗ trống tự tính: CLI có bản không gửi dòng này.
  const free = Math.max(0, max - u.totalTokens - buffer)
  if (free) rows.push({ key: 'free', label: tr('chatPanels.cat.free'), tokens: free, pct: share(free), kind: 'free', color: '' })
  // Đang dùng → chỗ trống → phần chừa để nén (nằm sát mép phải như ngưỡng thật) → phần chưa nạp.
  const order: CtxKind[] = ['used', 'free', 'buffer', 'deferred']
  rows.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
  const auto = u.autoCompactAt
  return {
    total: u.totalTokens,
    max,
    pct: max ? share(u.totalTokens) : u.percentage,
    rows,
    autoAt: auto && max && auto > 0 && auto < max ? { tokens: auto, pct: share(auto) } : null
  }
}

/** 9.35 → "9,4%", 42.3 → "42%", 0.02 → "<0,1%". */
export function pctText(pct: number): string {
  if (pct > 0 && pct < 0.1) return `<${fmtNumber(0.1)}%`
  return `${fmtNumber(pct, { maximumFractionDigits: pct < 10 ? 1 : 0 })}%`
}

export type DetailGroup = ChatContextUsage['details'][number]['group']

/** Các phần lớn nhất theo nhóm (nhiều → ít), bỏ nhóm trống. */
export function detailGroups(details: ChatContextUsage['details']): Array<{ group: DetailGroup; items: Array<{ name: string; tokens: number }> }> {
  const order: DetailGroup[] = ['memory', 'mcp', 'skills', 'agents']
  return order
    .map((group) => ({
      group,
      items: details.filter((d) => d.group === group && d.tokens > 0).sort((a, b) => b.tokens - a.tokens)
    }))
    .filter((g) => g.items.length > 0)
}

/** Tên gọn: đường dẫn giữ 2 đoạn cuối, tool MCP thành "server · tool". */
export function detailName(group: DetailGroup, name: string): string {
  if (group === 'mcp') {
    const m = /^mcp__(.+?)__(.+)$/.exec(name)
    return m ? `${m[1]} · ${m[2]}` : name
  }
  if (group !== 'memory') return name
  const parts = name.split(/[\\/]+/).filter(Boolean)
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : name
}

// ---------- tác vụ ----------

/** Lúc người dùng / agent khác gửi tin gần nhất (epoch ms, 0 = chưa có): tác vụ xong trước đó thuộc lượt cũ, không hiện nữa. */
export function lastSentAt(items: ChatItem[] | undefined): number {
  if (!items) return 0
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].kind === 'user') return Date.parse(items[i].at) || 0
  }
  return 0
}

export interface TasksView {
  /** Đang chạy nền, cũ → mới. */
  running: ChatTask[]
  /** Agent con đang chạy trong lượt (đã hiện trong hội thoại; chỉ có ở danh sách mở rộng). */
  foreground: ChatTask[]
  /** Tác vụ nền vừa xong, mới → cũ. */
  finished: ChatTask[]
  /** Tác vụ đại diện cho dòng thu gọn: mới nhất đang chạy, không thì vừa xong nhất. */
  lead: ChatTask | null
}

/** null = không có gì để hiện. */
export function tasksView(tasks: ChatTask[] | undefined, since: number, dismissed: ReadonlySet<string>): TasksView | null {
  if (!tasks?.length) return null
  const running = tasks.filter((x) => x.status === 'running' && x.background)
  const finished = tasks
    .filter((x) => x.status !== 'running' && x.background && !dismissed.has(x.id) && (x.endedAt ?? x.startedAt) >= since)
    .sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt))
  if (!running.length && !finished.length) return null
  return {
    running,
    foreground: tasks.filter((x) => x.status === 'running' && !x.background),
    finished,
    lead: running[running.length - 1] ?? finished[0] ?? null
  }
}

/** Thời gian chạy (ms): đang chạy tính tới `now`, xong rồi thì đứng yên. */
export function taskElapsed(task: ChatTask, now: number): number {
  return Math.max(0, (task.status === 'running' ? now : (task.endedAt ?? task.startedAt)) - task.startedAt)
}

/** Chữ sau dấu · ở dòng thu gọn: việc đang làm, không có thì mô tả. */
export function taskDoing(task: ChatTask): string {
  return (task.status === 'running' && task.activity) || task.description || task.agentType || ''
}
