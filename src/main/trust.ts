import { promises as fs, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { claudeJsonPath } from './context'
import { setJsonKey } from './fsutil'

/** Windows: Claude Code ghi đường dẫn bằng dấu / và không phân biệt hoa thường khi so sánh. */
const norm = (p: string): string => {
  const n = resolve(p).replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? n.toLowerCase() : n
}

/**
 * Claude Code đã được người dùng xác nhận tin cậy thư mục này chưa (hộp thoại "Do you trust the files in this folder?")?
 * Trạng thái nằm ở `projects[<đường dẫn>].hasTrustDialogAccepted` trong ~/.claude.json (hoặc
 * `<CLAUDE_CONFIG_DIR>/.claude.json`, `env` = biến môi trường của phiên Claude); thư mục con được tin theo thư
 * mục cha đã tin.
 *
 * Cần cho ô chat: `claude -p` bỏ qua hộp thoại này, nên nếu không kiểm trước thì mã trong `.claude/` của một repo lạ
 * (hook, MCP, settings) chạy mà người dùng chưa từng đồng ý.
 */
export async function isClaudeFolderTrusted(dir: string, home = homedir(), env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  let data: unknown
  try {
    data = JSON.parse(await fs.readFile(claudeJsonPath(env, home), 'utf8'))
  } catch {
    return false
  }
  const projects = typeof data === 'object' && data !== null ? (data as { projects?: unknown }).projects : undefined
  if (typeof projects !== 'object' || projects === null) return false
  const trusted = new Set<string>()
  for (const [key, value] of Object.entries(projects as Record<string, unknown>)) {
    if (typeof value === 'object' && value !== null && (value as { hasTrustDialogAccepted?: unknown }).hasTrustDialogAccepted === true) trusted.add(norm(key))
  }
  let cur = norm(dir)
  for (;;) {
    if (trusted.has(cur)) return true
    const parent = cur.replace(/\/[^/]*$/, '')
    if (!parent || parent === cur) return false
    cur = parent
  }
}

/**
 * Người dùng đã bấm "Tin cậy" cho workspace trong app: ghi vào ~/.claude.json như khi họ chọn "Yes, I trust this folder",
 * để ô CLI không hỏi lại. Không ghi cho thư mục nhà và gốc ổ đĩa (Claude Code cũng không nhớ chỗ đó: tin cả ổ là quá rộng),
 * và khi chưa có file (Claude Code chưa chạy lần nào). Trả về đã tin hay chưa.
 */
export async function trustClaudeFolder(dir: string, home = homedir(), env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (await isClaudeFolderTrusted(dir, home, env)) return true
  const path = resolve(dir)
  if (norm(path) === norm(home) || dirname(path) === path) return false
  const file = claudeJsonPath(env, home)
  const key = path.replace(/\\/g, '/')
  const tmp = `${file}.stag-trust-tmp`
  for (let i = 0; i < 5; i++) {
    try {
      // Claude Code ghi file này thường xuyên: đọc - sửa - đổi tên liền một mạch (đồng bộ), không ghi thẳng vào file đang dùng.
      const text = readFileSync(file, 'utf8')
      const all = (JSON.parse(text) as { projects?: unknown }).projects
      const projects = typeof all === 'object' && all !== null ? (all as Record<string, unknown>) : {}
      const cur = projects[key]
      writeFileSync(tmp, setJsonKey(text, 'projects', { ...projects, [key]: { ...(typeof cur === 'object' ? cur : {}), hasTrustDialogAccepted: true } }), 'utf8')
      renameSync(tmp, file)
      return true
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => {})
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false
      if (i === 4) console.warn('[trust] could not save folder trust for Claude Code', (e as Error).message)
      else await new Promise((r) => setTimeout(r, 80 * (i + 1)))
    }
  }
  return false
}
