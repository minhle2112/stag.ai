/**
 * Hạn mức của tài khoản Codex và Antigravity (thanh trạng thái, cạnh mục "Claude").
 * Main hỏi chính CLI, không gọi model: Codex qua `codex app-server` (`account/read` + `account/rateLimits/read`),
 * Antigravity qua `agy usage --output-format json`. CLI tự giữ đăng nhập, app không đọc token.
 */
import { t } from './i18n'
import { clampPct, formatDuration, formatReset, msBeforeReset, SESSION_MS, WEEK_MS, type UsageWarning, type UsageWindow } from './claudeUsage'

export const CLI_USAGE_IDS = ['codex', 'antigravity'] as const
export type CliUsageId = (typeof CLI_USAGE_IDS)[number]

/** Một giới hạn kèm độ dài cửa sổ (ms): 5 giờ, tuần, hoặc dài hơn (gói miễn phí). */
export interface CliWindow extends UsageWindow {
  ms: number
}

/** Nhóm model dùng chung giới hạn. Codex thường có một nhóm; Antigravity tách Gemini với Claude + GPT. */
export interface CliUsageGroup {
  id: string
  /** Tên do CLI trả về ('' = nhóm chính, không cần tên). */
  name: string
  /** Ngắn trước, dài sau. */
  windows: CliWindow[]
}

export type CliUsageStatus =
  /** Tắt trong Cài đặt. */
  | 'off'
  /** Không có gì để hiện: máy chưa cài CLI, hoặc tài khoản không có hạn mức theo gói (API key). */
  | 'hidden'
  | 'loading'
  | 'ok'
  | 'signedOut'
  /** Lỗi khi hỏi; lần trước có số thì vẫn giữ 'ok' + `error`. */
  | 'error'

export interface CliUsageState {
  status: CliUsageStatus
  groups: CliUsageGroup[]
  email: string
  plan: string
  fetchedAt: number | null
  error?: string
}

/** Kết quả một lần hỏi. */
export type CliUsageRead = { status: 'ok'; groups: CliUsageGroup[]; email: string; plan: string } | { status: 'hidden' | 'signedOut' }

export const emptyCliUsage = (status: CliUsageStatus): CliUsageState => ({ status, groups: [], email: '', plan: '', fetchedAt: null })

type Loose = Record<string, unknown>
const obj = (v: unknown): Loose | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const text = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 60) : '')
const byLength = (a: CliWindow, b: CliWindow): number => a.ms - b.ms

function codexWindow(v: unknown): CliWindow | null {
  const o = obj(v)
  const p = o && num(o.usedPercent)
  if (!o || p === null) return null
  const mins = num(o.windowDurationMins)
  const at = num(o.resetsAt)
  // Giờ reset tính bằng giây.
  return { percent: clampPct(p), resetsAt: at === null ? null : at * 1000, locked: false, ms: mins && mins > 0 ? mins * 60_000 : WEEK_MS }
}

function codexGroup(v: unknown, main: boolean): CliUsageGroup | null {
  const o = obj(v)
  if (!o) return null
  const windows = [codexWindow(o.primary), codexWindow(o.secondary)].filter((w): w is CliWindow => !!w).sort(byLength)
  if (!windows.length) return null
  return { id: text(o.limitId) || 'codex', name: main ? '' : text(o.limitName) || text(o.limitId), windows }
}

/** Kết quả `account/rateLimits/read`: `rateLimits` = hạn mức chính, `rateLimitsByLimitId` = thêm hạn mức riêng một số model. Không đọc được → null. */
export function parseCodexUsage(raw: unknown): CliUsageGroup[] | null {
  const r = obj(raw)
  const main = r && codexGroup(r.rateLimits, true)
  if (!r || !main) return null
  const extra = Object.values(obj(r.rateLimitsByLimitId) ?? {})
    .map((v) => codexGroup(v, false))
    .filter((g): g is CliUsageGroup => !!g && g.id !== main.id)
  return [main, ...extra]
}

/** `planType` của Codex → nhãn: "team" → "Team"; không rõ → ''. */
export function codexPlan(v: unknown): string {
  const s = text(v).toLowerCase()
  if (!s || s === 'unknown') return ''
  return s
    .split(/[_\s-]+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

/** `window` của agy: "5h", "weekly", "daily"…; lạ → null. */
function agyWindowMs(v: unknown): number | null {
  const s = text(v).toLowerCase()
  if (s === 'weekly') return WEEK_MS
  if (s === 'daily') return WEEK_MS / 7
  if (s === 'monthly') return (WEEK_MS / 7) * 30
  const m = /^(\d+)\s*([hd])$/.exec(s)
  return m && Number(m[1]) > 0 ? Number(m[1]) * (m[2] === 'h' ? 3600_000 : 24 * 3600_000) : null
}

/**
 * JSON của `agy usage --output-format json` (agy 1.6.4): `command.data.groups[].buckets[]` =
 * `{ window: '5h' | 'weekly', remaining_fraction, reset_time? }`. Bucket thiếu số thì bỏ (không đoán là 0). Nhóm Gemini đứng đầu.
 */
export function parseAgyUsage(raw: unknown): CliUsageGroup[] | null {
  const data = obj(obj(obj(raw)?.command)?.data)
  if (!data || !Array.isArray(data.groups)) return null
  const groups: CliUsageGroup[] = []
  for (const g of data.groups.map(obj)) {
    if (!g || !Array.isArray(g.buckets)) continue
    const windows: CliWindow[] = []
    for (const b of g.buckets.map(obj)) {
      const left = b && num(b.remaining_fraction)
      const ms = b && agyWindowMs(b.window)
      if (!b || left === null || !ms) continue
      const at = typeof b.reset_time === 'string' ? Date.parse(b.reset_time) : NaN
      windows.push({ percent: clampPct((1 - left) * 100), resetsAt: Number.isFinite(at) ? at : null, locked: false, ms })
    }
    const name = text(g.name)
    if (windows.length) groups.push({ id: name.toLowerCase(), name, windows: windows.sort(byLength) })
  }
  if (!groups.length) return null
  const gemini = (g: CliUsageGroup): number => (g.id.includes('gemini') ? 0 : 1)
  return groups.sort((a, b) => gemini(a) - gemini(b))
}

/** Tên cửa sổ trong bảng chi tiết và cảnh báo. */
export function windowName(ms: number): string {
  if (ms === SESSION_MS) return t('usage.item.fiveHours')
  if (ms === WEEK_MS) return t('usage.item.week')
  return formatDuration(ms)
}

/** Nhãn nhỏ cạnh vòng %. */
export function windowShort(ms: number): string {
  if (ms === SESSION_MS) return t('usage.item.ringSession')
  if (ms === WEEK_MS) return t('usage.item.ringWeek')
  return formatDuration(ms)
}

/** Cảnh báo đầu bảng: đã chạm giới hạn (đỏ), hoặc từ 70% mà đang dùng nhanh hơn nhịp (hổ phách). */
export function cliUsageWarning(groups: CliUsageGroup[], now: number): UsageWarning | null {
  const label = (g: CliUsageGroup, w: CliWindow): string => (g.name ? `${g.name} · ${windowName(w.ms)}` : windowName(w.ms))
  const all = groups.flatMap((g) => g.windows.map((w) => ({ g, w })))
  const hit = all.find(({ w }) => w.percent >= 100 || w.locked)
  if (hit) {
    const when = formatReset(hit.w.resetsAt, now)
    return { tone: 'danger', text: t('usage.warn.cliHit', { name: label(hit.g, hit.w), reset: when ? t('usage.reset.suffix', { when }) : '' }) }
  }
  for (const { g, w } of all) {
    if (w.percent < 70) continue
    const early = msBeforeReset(w, w.ms, now)
    if (early !== null && early >= 60_000) return { tone: 'amber', text: t('usage.warn.ahead', { name: label(g, w), duration: formatDuration(early) }) }
  }
  return null
}
