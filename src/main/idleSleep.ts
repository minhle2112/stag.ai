import type { AgentStatus } from '@shared/types'
import type { ChatState } from '@shared/chat'

// Cho agent rảnh "ngủ": đóng tiến trình của ô chat rảnh lâu nhất khi mở quá nhiều phiên hoặc máy sắp hết RAM. Hội thoại
// nằm trên đĩa nên bấm vào ô, gõ hay có tin gửi tới là app nối lại đúng chỗ cũ. Cùng cách với Claude Desktop (giới hạn
// theo RAM của máy, đóng phiên rảnh lâu nhất, không đụng phiên đang bận).

const GB = 1024 ** 3
/** Quá số phiên: chỉ đóng phiên đã rảnh ít nhất chừng này. */
export const SLEEP_IDLE_MS = 5 * 60_000
/** Sắp hết RAM: đóng cả phiên mới rảnh chừng này. */
export const SLEEP_IDLE_LOW_MS = 60_000
/** RAM trống dưới tỉ lệ này là sắp hết. */
export const LOW_MEMORY = 0.1
/** Chờ thêm sau giờ hẹn của ScheduleWakeup rồi mới coi là lỡ hẹn. */
const WAKEUP_SLACK_MS = 2 * 60_000

/** Số phiên chat giữ mở cùng lúc: mỗi 3 GB RAM một phiên, ít nhất 6. */
export function sleepCap(totalBytes: number): number {
  return Math.max(6, Math.floor(totalBytes / (3 * GB)))
}

/**
 * Phiên rảnh từ lúc nào (ms), null = đang bận nên không được đóng: đang làm, đang hỏi / xin quyền, còn agent con hay lệnh
 * chạy nền, đang nén, hoặc còn hẹn giờ (`holdUntil`: /loop, CronCreate chỉ sống trong tiến trình của phiên).
 */
export function idleSince(status: AgentStatus | undefined, state: ChatState, holdUntil: number, now: number): number | null {
  if (status?.activity !== 'waiting' || status.reason === 'permission' || status.reason === 'question') return null
  if (state.phase !== 'idle' || state.compacting || state.tasks?.some((x) => x.status === 'running')) return null
  if (now < holdUntil) return null
  const at = Date.parse(status.since)
  return Number.isFinite(at) ? at : null
}

/** Chọn một phiên để đóng lúc này, null = chưa cần. Mỗi lần một phiên, lần xét sau đo lại RAM rồi mới đóng tiếp. */
export function pickSleeper(o: { open: number; cap: number; freeRatio: number; now: number; idle: Array<{ id: string; since: number }> }): string | null {
  const low = o.freeRatio < LOW_MEMORY
  if (!low && o.open <= o.cap) return null
  const oldest = o.idle.reduce<{ id: string; since: number } | null>((a, b) => (!a || b.since < a.since ? b : a), null)
  return oldest && o.now - oldest.since >= (low ? SLEEP_IDLE_LOW_MS : SLEEP_IDLE_MS) ? oldest.id : null
}

/** Agent vừa dùng tool hẹn giờ: giữ phiên mở tới lúc nào (ms). Tool khác thì giữ nguyên `cur`. */
export function holdAfterTool(cur: number, tool: string | undefined, input: unknown, now: number): number {
  // Lịch lặp: không biết khi nào hết, giữ tới khi phiên đóng.
  if (tool === 'CronCreate') return Infinity
  if (tool !== 'ScheduleWakeup' || cur === Infinity) return cur
  const p = (input ?? {}) as { delaySeconds?: unknown; stop?: unknown }
  if (p.stop === true) return 0
  // Claude Code giới hạn 60 giây – 1 giờ.
  const s = typeof p.delaySeconds === 'number' ? Math.min(3600, Math.max(60, p.delaySeconds)) : 3600
  return now + s * 1000 + WAKEUP_SLACK_MS
}
