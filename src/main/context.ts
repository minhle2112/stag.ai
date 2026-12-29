import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { ContextUsage } from '@shared/types'
import { exists, readText } from './fsutil'

/**
 * Độ dài context của phiên agent. Hai nguồn:
 * - statusLine của Claude Code (hub.ts): có cả kích thước cửa sổ (200k / 1M). Chạy lúc mở phiên, sau mỗi
 *   tin nhắn của assistant và sau /compact. `current_usage` là null trước lượt đầu và ngay sau /compact.
 * - transcript JSONL (transcript.ts): chỉ có số token. Để có số ngay khi tiếp tục phiên cũ, và khi
 *   statusLine của app không chạy (statusLine cấp managed, máy không phải Windows).
 * Tài liệu: https://code.claude.com/docs/en/statusline (JSON schema, "used_percentage … input tokens only").
 */

export interface StatusLineInfo {
  sessionId: string | null
  /** null = Claude Code chưa có số (trước lượt đầu / ngay sau /compact). */
  used: number | null
  size: number | null
}

const posNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

/** Đọc phần cần dùng trong JSON statusLine Claude Code gửi qua stdin. */
export function parseStatusLine(body: unknown): StatusLineInfo {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const cw = (b.context_window && typeof b.context_window === 'object' ? b.context_window : {}) as Record<string, unknown>
  const cu = cw.current_usage && typeof cw.current_usage === 'object' ? (cw.current_usage as Record<string, unknown>) : null
  const size = posNum(cw.context_window_size)
  let used: number | null = null
  if (cu) {
    used = (posNum(cu.input_tokens) ?? 0) + (posNum(cu.cache_creation_input_tokens) ?? 0) + (posNum(cu.cache_read_input_tokens) ?? 0)
  }
  return { sessionId: typeof b.session_id === 'string' ? b.session_id : null, used, size: size && size > 0 ? size : null }
}

/**
 * Gộp số đo mới vào số hiện có. `used` chỉ nhận số đo mới hơn (statusLine và transcript tới lệch nhau),
 * `size` giữ lại khi nguồn mới không có.
 */
export function mergeContext(
  cur: ContextUsage | undefined,
  next: { used?: number | null; size?: number | null; at: string }
): ContextUsage | undefined {
  const size = next.size ?? cur?.size ?? null
  const newer = next.used != null && (!cur || Date.parse(next.at) >= Date.parse(cur.at))
  if (newer) return { used: next.used!, size, at: next.at }
  if (!cur) return undefined
  return size === cur.size ? cur : { ...cur, size }
}

/** % cửa sổ context đã dùng (0–100), null nếu chưa biết kích thước. */
export function contextPercent(c: ContextUsage | undefined): number | null {
  if (!c || !c.size) return null
  return Math.min(100, (c.used / c.size) * 100)
}

/** Thư mục cấu hình người dùng của Claude Code (đổi được bằng CLAUDE_CONFIG_DIR). */
export function claudeConfigDir(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return env.CLAUDE_CONFIG_DIR || join(home, '.claude')
}

/**
 * File `.claude.json` của Claude Code: `<CLAUDE_CONFIG_DIR>/.claude.json` nếu đặt biến đó, không thì `~/.claude.json`
 * (nằm cạnh, không nằm trong, `~/.claude`).
 */
export function claudeJsonPath(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : join(home, '.claude.json')
}

/**
 * Người dùng đã bật "Claude in Chrome mặc định" (`/chrome` trong CLI → `claudeInChromeDefaultEnabled` ở `.claude.json`)?
 * `claude -p` (ô chat) bỏ qua cài đặt đó, phải truyền `--chrome` thì mới có tool; đọc ở đây để ô chat giống CLI.
 */
export async function claudeChromeDefault(env: NodeJS.ProcessEnv = process.env, home = homedir()): Promise<boolean> {
  try {
    const data = JSON.parse((await readText(claudeJsonPath(env, home))) || 'null') as { claudeInChromeDefaultEnabled?: unknown } | null
    return data?.claudeInChromeDefaultEnabled === true
  } catch {
    return false
  }
}

/**
 * Lệnh statusLine người dùng tự đặt (cấp local > dự án > user, theo thứ tự ưu tiên của Claude Code), null nếu
 * không có. `--settings` của app thắng cả ba, nên script statusLine của app chạy tiếp lệnh này với cùng stdin
 * và in ra kết quả của nó: statusLine của người dùng vẫn hiện như cũ trong phiên agent.
 * (statusLine cấp managed thì thắng `--settings`: app không nhận được số, chỉ còn nguồn transcript.)
 */
export async function userStatusLine(projectDir: string, configDir = claudeConfigDir()): Promise<string | null> {
  const files = [
    join(projectDir, '.claude', 'settings.local.json'),
    join(projectDir, '.claude', 'settings.json'),
    join(configDir, 'settings.json')
  ]
  for (const f of files) {
    const raw = await readText(f)
    if (!raw) continue
    try {
      const s = JSON.parse(raw) as { statusLine?: { type?: unknown; command?: unknown } }
      const sl = s?.statusLine
      if (sl && typeof sl === 'object') return sl.type === 'command' && typeof sl.command === 'string' && sl.command.trim() ? sl.command : null
    } catch {
      // File hỏng: Claude Code cũng không đọc được statusLine trong đó.
    }
  }
  return null
}

/** permissions.defaultMode của Claude Code (cục bộ → dự án → người dùng); null = không đặt. */
export async function userPermissionMode(projectDir: string, configDir = claudeConfigDir()): Promise<string | null> {
  for (const f of [join(projectDir, '.claude', 'settings.local.json'), join(projectDir, '.claude', 'settings.json'), join(configDir, 'settings.json')]) {
    try {
      const mode = (JSON.parse((await readText(f)) ?? '{}') as { permissions?: { defaultMode?: unknown } } | null)?.permissions?.defaultMode
      if (typeof mode === 'string' && mode) return mode
    } catch {
      // File hỏng: Claude Code cũng bỏ qua.
    }
  }
  return null
}

/**
 * Git Bash mà Claude Code dùng để chạy lệnh statusLine (không có thì Claude Code dùng PowerShell):
 * CLAUDE_CODE_GIT_BASH_PATH, rồi bash.exe cạnh git.exe trong PATH, rồi chỗ cài mặc định.
 */
export async function findGitBash(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const candidates: string[] = []
  if (env.CLAUDE_CODE_GIT_BASH_PATH) candidates.push(env.CLAUDE_CODE_GIT_BASH_PATH)
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) {
    if (await exists(join(dir, 'git.exe'))) candidates.push(join(dir, '..', 'bin', 'bash.exe'), join(dir, '..', '..', 'bin', 'bash.exe'))
  }
  for (const root of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')])
    if (root) candidates.push(join(root, 'Git', 'bin', 'bash.exe'))
  for (const c of candidates) if (await exists(c)) return c
  return null
}

/** Agent vừa hết lượt bao lâu thì mới gõ tin vào phiên của nó (người dùng có thể đang đọc rồi gõ tiếp). */
export const INPUT_SETTLE_MS = 3000
/** Người dùng gõ phím vào terminal gần đây thì chưa chen vào. */
export const INPUT_TYPING_MS = 8000
