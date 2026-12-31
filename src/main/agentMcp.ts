import type { AgentMcpServer, AgentMcpStatus, CliAdapterId, InheritedServer } from '@shared/types'

// Danh sách máy chủ MCP của một agent cho bảng Session info. Phiên Claude đang chạy tự khai (control request `mcp_status`);
// phiên đóng / đang ngủ thì dùng danh sách thấy gần nhất ở thư mục đó, chưa thấy lần nào thì đọc file cấu hình.

export interface SeenServer {
  name: string
  source: InheritedServer['source']
}
export interface LiveServer extends SeenServer {
  status: AgentMcpStatus
}

/** Máy chủ app tự gắn vào phiên: không phải của người dùng, không tắt được ở đây. */
const APP_SERVERS = new Set(['stag', 'computer'])
const STATUS: Record<string, AgentMcpStatus> = { connected: 'connected', pending: 'pending', failed: 'failed', 'needs-auth': 'needsAuth', disabled: 'disabled' }
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)

export function sourceOf(runtime: CliAdapterId, name: string, scope?: unknown): InheritedServer['source'] {
  if (runtime !== 'claude') return runtime
  if (name.startsWith('claude.ai ')) return 'claude.ai'
  if (name.startsWith('plugin:')) return 'plugin'
  return scope === 'local' || scope === 'project' ? scope : 'user'
}

/** Trả lời `mcp_status` của Claude Code. */
export function readLive(raw: unknown): LiveServer[] {
  const list = isObj(raw) && Array.isArray(raw.mcpServers) ? raw.mcpServers : []
  return list.flatMap((x) => {
    if (!isObj(x) || typeof x.name !== 'string' || !x.name || APP_SERVERS.has(x.name)) return []
    return [{ name: x.name, source: sourceOf('claude', x.name, x.scope), status: STATUS[String(x.status)] ?? 'pending' }]
  })
}

/**
 * Danh sách đã thấy sau khi phiên khai `live`. Máy chủ bị tắt từ lúc mở phiên thì Claude không nhắc tới, nên giữ lại;
 * máy chủ khác mà phiên không có nữa thì bỏ (`complete` = phiên chạy đủ lâu để đã nạp hết, connector claude.ai tới muộn).
 */
export function mergeSeen(prev: SeenServer[], live: SeenServer[], deniedAtStart: string[], complete: boolean): SeenServer[] {
  const now = new Set(live.map((x) => x.name))
  return [...live.map(({ name, source }) => ({ name, source })), ...prev.filter((x) => !now.has(x.name) && (!complete || deniedAtStart.includes(x.name)))]
}

/** Các dòng có sẵn của CLI để hiện: đã thấy + đang tắt ở đâu đó (để bật lại được), kèm trạng thái của phiên nếu có. */
export function mcpRows(runtime: CliAdapterId, seen: SeenServer[], denied: string[], live: LiveServer[] = [], own: string[] = []): AgentMcpServer[] {
  const rows = new Map<string, SeenServer>()
  for (const s of seen) rows.set(s.name, s)
  for (const name of denied) if (!rows.has(name)) rows.set(name, { name, source: sourceOf(runtime, name) })
  for (const id of own) rows.delete(id)
  const status = new Map(live.map((x) => [x.name, x.status]))
  return [...rows.values()]
    .map((s) => ({ key: `${runtime}:${s.name}`, name: s.name, source: s.source, ...(status.has(s.name) ? { status: status.get(s.name) } : {}) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export type SeenFile = Record<string, SeenServer[]>
export const isSeenFile = (x: unknown): x is SeenFile =>
  isObj(x) && Object.values(x).every((l) => Array.isArray(l) && l.every((s) => isObj(s) && typeof s.name === 'string' && typeof s.source === 'string'))
