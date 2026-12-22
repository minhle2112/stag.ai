import type { AgentKind, AgentStatus } from '@shared/types'
import { t, type PlainKey } from '@shared/i18n'

/** Lý do chờ người dùng, dạng ngắn ("cần bạn duyệt quyền"). */
export function statusReason(reason: AgentStatus['reason'] | undefined): string {
  return t(WAIT_LABEL[reason ?? 'turn'])
}

/**
 * Dấu trạng thái kiểu Claude desktop (thanh bên): vòng xoay xanh lá = đang chạy,
 * chấm hổ phách = cần bạn, chấm xám = nghỉ / đã dừng, chấm xanh nhạt = terminal thường.
 */
export type StatusMark = 'ok' | 'wa' | 'off' | 'tm'

export interface StatusView {
  /** Dấu trạng thái ở thanh bên (xem StatusMark). */
  mark: StatusMark
  /** Lớp Tailwind cho chấm trạng thái. */
  dot: string
  label: string
  /** Agent đang chờ người dùng (để đếm và tô màu). */
  waiting: boolean
}

const WAIT_LABEL: Record<NonNullable<AgentStatus['reason']>, PlainKey> = {
  turn: 'status.wait.turn',
  permission: 'status.wait.permission',
  question: 'status.wait.question',
  idle: 'status.wait.idle',
  interrupted: 'status.wait.interrupted'
}

/** Trạng thái hiển thị của một agent, dùng chung cho ô terminal và kanban. */
export function statusView(running: boolean, starting: boolean, status: AgentStatus | undefined, kind: AgentKind = 'claude'): StatusView {
  // Terminal thường không có hook: chỉ biết đang mở hay đã đóng.
  if (kind === 'terminal') {
    if (starting) return { mark: 'off', dot: 'bg-muted animate-pulse', label: t('status.terminal.opening'), waiting: false }
    if (!running) return { mark: 'off', dot: 'bg-muted/50', label: t('status.terminal.closed'), waiting: false }
    return { mark: 'tm', dot: 'bg-info/70', label: t('status.terminal.open'), waiting: false }
  }
  if (starting) return { mark: 'off', dot: 'bg-muted animate-pulse', label: t('status.session.opening'), waiting: false }
  if (!running) return { mark: 'off', dot: 'bg-muted/50', label: t('status.session.stopped'), waiting: false }
  // Adapter ngoài không có hook: chỉ biết phiên đang chạy.
  if (kind === 'external' && (!status || status.activity === 'starting')) return { mark: 'ok', dot: 'bg-work/70', label: t('status.session.running'), waiting: false }
  if (status?.activity === 'starting') return { mark: 'off', dot: 'bg-muted animate-pulse', label: t('status.session.starting'), waiting: false }
  if (status?.activity === 'waiting')
    return { mark: 'wa', dot: 'bg-wait', label: t(WAIT_LABEL[status.reason ?? 'turn']), waiting: true }
  return {
    mark: 'ok',
    dot: 'bg-work animate-pulse',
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
