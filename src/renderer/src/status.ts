import type { AgentKind, AgentStatus } from '@shared/types'
import { t, type PlainKey } from '@shared/i18n'

/**
 * Dấu trạng thái như thanh bên Claude Desktop: `ok` = đang chạy (chấm xám mờ tỏ), `wa` = cần bạn (xin quyền / hỏi, chấm
 * vàng đứng yên), `un` = trả lời xong mà bạn chưa đọc (chấm xanh dương), `er` = phiên lỗi, `off` = rảnh / đã dừng (vòng
 * rỗng), `tm` = terminal thường.
 */
export type StatusMark = 'ok' | 'wa' | 'un' | 'er' | 'off' | 'tm'

export interface StatusView {
  /** Dấu trạng thái (xem StatusMark). */
  mark: StatusMark
  label: string
  /** Agent cần người dùng ngay (để đếm và tô màu). */
  waiting: boolean
}

const WAIT_LABEL: Record<NonNullable<AgentStatus['reason']>, PlainKey> = {
  turn: 'status.wait.turn',
  permission: 'status.wait.permission',
  question: 'status.wait.question',
  idle: 'status.wait.turn',
  interrupted: 'status.wait.interrupted'
}

/** Agent đang kẹt chờ người dùng: xin quyền hoặc hỏi. Xong lượt / bị ngắt thì chỉ là rảnh. */
export function needsYou(status: AgentStatus | undefined): boolean {
  return status?.activity === 'waiting' && (status.reason === 'permission' || status.reason === 'question')
}

/**
 * Trạng thái hiển thị của một agent. Thứ tự ưu tiên như Claude Desktop: lỗi / cần bạn → đang chạy → chưa đọc → rảnh.
 * `unread` = có câu trả lời chưa xem (store/unread.ts), `failed` = phiên không mở được.
 */
export function statusView(
  running: boolean,
  starting: boolean,
  status: AgentStatus | undefined,
  kind: AgentKind = 'claude',
  { unread = false, failed = false }: { unread?: boolean; failed?: boolean } = {}
): StatusView {
  // Terminal thường không có hook: chỉ biết đang mở hay đã đóng.
  if (kind === 'terminal') {
    if (starting) return { mark: 'off', label: t('status.terminal.opening'), waiting: false }
    if (!running) return { mark: 'off', label: t('status.terminal.closed'), waiting: false }
    return { mark: 'tm', label: t('status.terminal.open'), waiting: false }
  }
  const rest = (label: string): StatusView => (unread ? { mark: 'un', label: t('status.unread'), waiting: false } : { mark: 'off', label, waiting: false })
  if (starting) return { mark: 'ok', label: t('status.session.opening'), waiting: false }
  // Main đóng phiên để mở lại ngay (đổi MCP).
  if (!running && status?.activity === 'starting') return { mark: 'ok', label: t('status.session.opening'), waiting: false }
  if (!running) return failed ? { mark: 'er', label: t('status.session.failed'), waiting: false } : rest(t(status?.asleep ? 'status.session.asleep' : 'status.session.stopped'))
  // Adapter ngoài không có hook: chỉ biết phiên đang chạy.
  if (kind === 'external' && (!status || status.activity === 'starting')) return { mark: 'ok', label: t('status.session.running'), waiting: false }
  if (status?.activity === 'starting') return rest(t('status.session.starting'))
  if (status?.activity === 'waiting') {
    const label = t(WAIT_LABEL[status.reason ?? 'turn'])
    return needsYou(status) ? { mark: 'wa', label, waiting: true } : rest(label)
  }
  return {
    mark: 'ok',
    label: status?.tool ? t('status.session.runningTool', { tool: toolName(status.tool) }) : t('status.session.working'),
    waiting: false
  }
}

export interface ContextView {
  /** "42%" khi biết kích thước cửa sổ, không thì số token ("85k"). */
  text: string
  title: string
  /** 'warn' = còn dưới 10 điểm % nữa là tới ngưỡng (xem ctxLimit), 'full' = đã tới ngưỡng. */
  tone: 'normal' | 'warn' | 'full'
}

/** 85382 → "85k", 1000000 → "1M", 1250000 → "1.3M". */
export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`
  if (n >= 1000) return `${Math.round(n / 1000)}k`
  return String(Math.round(n))
}

/** Ngưỡng đỏ (% cửa sổ): ngưỡng tự nén nếu đặt nhỏ hơn cửa sổ, không thì 85%. */
export function ctxLimit(compact: number, size: number | null | undefined): number {
  return compact && size && compact < size ? (compact / size) * 100 : 85
}

/** Độ dài context của phiên để hiện trên ô terminal / thẻ kanban. `compact` = ngưỡng tự nén (0 = theo CLI). null = chưa có số. */
export function contextView(status: AgentStatus | undefined, compact: number): ContextView | null {
  const c = status?.context
  if (!c) return null
  if (!c.size) return { text: formatTokens(c.used), title: t('status.ctx.unknownSize', { used: c.used }), tone: 'normal' }
  const pct = Math.min(100, (c.used / c.size) * 100)
  const limit = ctxLimit(compact, c.size)
  const auto = compact ? ` · ${t('status.ctx.compactAt', { tokens: formatTokens(compact) })}` : ''
  return {
    text: `${Math.floor(pct)}%`,
    title: t('status.ctx.known', { used: c.used, size: formatTokens(c.size), percent: pct.toFixed(1) }) + auto,
    tone: pct >= limit ? 'full' : pct >= limit - 10 ? 'warn' : 'normal'
  }
}

/** "vừa xong", "5 phút", "2 giờ", "3 ngày" (theo ngôn ngữ giao diện). */
export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 45) return t('common.justNow')
  const m = Math.round(s / 60)
  if (m < 60) return t('status.ago.minutes', { count: m })
  const h = Math.round(m / 60)
  if (h < 24) return t('status.ago.hours', { count: h })
  return t('status.ago.days', { count: Math.round(h / 24) })
}

/** Ngày địa phương YYYY-MM-DD của một mốc thời gian ISO. */
export function localDay(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** "mcp__stag__task_done" → "stag · task_done". */
function toolName(tool: string): string {
  const m = /^mcp__(.+?)__(.+)$/.exec(tool)
  return m ? `${m[1]} · ${m[2]}` : tool
}
