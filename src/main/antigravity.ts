import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import type { AdapterModel, AdapterStatus, PermissionMode } from '@shared/types'
import { t } from '@shared/i18n'
import type { HookPayload } from './board'
import { exists, readText } from './fsutil'

/**
 * Agent chạy Google Antigravity CLI (`agy`, đã kiểm với 1.5.1 → 1.6.4). Khác Claude Code / Codex:
 * - Không có cờ system prompt, không có cờ trỏ tới file MCP / hook khác. `--settings` chỉ nhận khoá của settings.json
 *   (không có mcpServers / hooks / luật).
 * - agy đọc cấu hình chung ở `%USERPROFILE%\.gemini\` (luật `GEMINI.md`, `config\mcp_config.json`, `config\hooks.json`);
 *   đăng nhập nằm trong Windows Credential Manager (không theo USERPROFILE). Nên mỗi phiên agent có một "home" riêng
 *   của app (userData/antigravity-sessions/<phiên>, xem AgyHomes): luật phiên + MCP stag + hook của app ghép với bản
 *   của người dùng; `.gemini\antigravity-cli` (hội thoại, settings.json) và các thư mục khác trỏ về bản thật bằng
 *   junction. Không ghi gì vào repo hay vào `~/.gemini` thật. Phiên chạy với USERPROFILE = home đó, HOME = home thật
 *   (git, bash vẫn thấy cấu hình của người dùng).
 * - Hook chỉ có kiểu lệnh (chạy qua `cmd /c`), payload camelCase không mang tên sự kiện → tên sự kiện đi trong URL
 *   (`/hook?agy=<Sự kiện>`), hub đổi về dạng Claude (agyHookPayload) và đổi câu trả lời về dạng agy (agyHookReply).
 * - Tiếp tục phiên: `--conversation <id>`; id (conversationId) đến qua hook SessionStart.
 */

/** Mức suy nghĩ `--effort` (theo `agy --help`), từ thấp tới cao. Mỗi model chỉ nhận một phần, xem parseAgyModels. */
export const AGY_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

/** Sự kiện hook app dùng. PreInvocation (trước mỗi lần gọi model) thay cho UserPromptSubmit. */
export const AGY_HOOK_EVENTS = ['SessionStart', 'PreToolUse', 'PostToolUse', 'PreInvocation', 'Stop'] as const
export type AgyHookEvent = (typeof AGY_HOOK_EVENTS)[number]

/** Tên máy chủ MCP của app trong mcp_config.json của phiên. */
export const AGY_STAG_SERVER = 'stag'
/** Tên hook của app trong hooks.json của phiên (hooks.json là đối tượng tên hook → cấu hình). */
export const AGY_STAG_HOOK = 'stag-ai'

/** Chỗ cài của bộ cài chính thức (`irm https://antigravity.google/cli/install.ps1 | iex`): chỉ thêm vào PATH của User. */
export function agyDefaultExe(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe') : null
}

/**
 * Tìm agy.exe: PATH trước, rồi chỗ cài mặc định. Bộ cài chỉ sửa PATH của User trong registry, nên app đang chạy từ
 * trước lúc cài (và mọi tiến trình nó mở) không thấy agy trong PATH.
 */
export async function resolveAntigravity(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)
  for (const dir of dirs) if (await exists(join(dir, 'agy.exe'))) return join(dir, 'agy.exe')
  const def = agyDefaultExe(env)
  if (def && (await exists(def))) return def
  throw new Error(t('adapters.error.antigravityMissing'))
}

/** Mức quyền của app → cờ của agy. 'default' = theo cài đặt agy của người dùng (từ 1.6 mặc định là Auto). */
export function agyPermissionArgs(mode: PermissionMode): string[] {
  switch (mode) {
    case 'acceptEdits':
      return ['--mode', 'accept-edits']
    case 'auto':
      return ['--mode', 'auto']
    case 'plan':
      return ['--mode', 'plan']
    // 'fullAccess' (turbo) không có cờ --mode riêng: đi qua file --settings của phiên, xem sessionSettings.
    default:
      return []
  }
}

/** Id model của `agy models` có mức suy nghĩ ở đuôi (`gemini-4-carbon-low`) → model gốc + mức. */
export function agyModelParts(model: string): { base: string; effort: string } {
  const m = /^(.+)-(low|medium|high|xhigh|max)$/.exec(model)
  return m ? { base: m[1], effort: m[2] } : { base: model, effort: '' }
}

/**
 * Cờ model / mức suy nghĩ ('' = không thêm cờ, agy dùng settings.json của người dùng). Cài đặt lưu từ trước có thể là id
 * kèm mức (`…-low`): agy thoát ngay khi đuôi đó khác `--effort`, nên có chọn mức riêng thì gửi model gốc.
 */
export function agyModelArgs(m: { model: string; effort: string }): string[] {
  const out: string[] = []
  const model = m.effort ? agyModelParts(m.model).base : m.model
  if (model) out.push('--model', model)
  if (m.effort) out.push('--effort', m.effort)
  return out
}

export interface AgyLaunch {
  permissionMode: PermissionMode
  /** conversationId của phiên trước (tiếp tục phiên), hoặc undefined = phiên mới. */
  resumeId?: string
  /** Lời mở cho phiên mới (lượt đầu, phiên vẫn tương tác). */
  prompt?: string
  /** File cài đặt riêng của phiên (`--settings`, agy không lưu lại): quyền cho tool MCP của app, xem AgyHomes. */
  settingsFile?: string
  /** Model, mức suy nghĩ, tham số thêm người dùng chọn (Cài đặt → Adapter → Antigravity). */
  userArgs?: string[]
}

/** Tham số cho agy.exe (gọi thẳng exe, không qua cmd.exe). */
export function agyArgs(o: AgyLaunch): string[] {
  const args = o.resumeId ? ['--conversation', o.resumeId] : []
  if (o.settingsFile) args.push('--settings', o.settingsFile)
  args.push(...agyPermissionArgs(o.permissionMode), ...(o.userArgs ?? []))
  if (!o.resumeId && o.prompt) args.push('-i', o.prompt)
  return args
}

// ---- hook ----

/** PreToolUse có thể chờ người dùng trả lời trong app (khoá phạm vi) tới SCOPE_ASK_MS (280 giây). */
const AGY_REPLY_SECONDS = 300

/**
 * Lệnh hook: curl.exe gửi JSON từ stdin về StatusHub và in câu trả lời (JSON) ra stdout cho agy đọc.
 *
 * agy (Go) chạy hook bằng `cmd /c "<lệnh>"` và đổi mọi nháy kép trong lệnh thành `\"`: tham số có nháy tới curl kèm
 * cả dấu nháy (URL hỏng → curl thoát mã 3), và hook PreToolUse lỗi thì agy CHẶN mọi tool. Vì vậy lệnh không có nháy
 * và không có khoảng trắng trong tham số: token đi qua header `X-Stag-Token:%STAG_TOKEN%` (cmd thay `%VAR%`; hub
 * nhận header này thay cho `Authorization: Bearer …`), URL chỉ có `?agy=<Event>` (không có `&`). `|| exit 0`: app
 * không trả lời (đã tắt, quá giờ) thì không chặn tool của agy.
 */
export function agyHookCommand(hookUrl: string, event: AgyHookEvent): string {
  const wait = event === 'PreToolUse' ? AGY_REPLY_SECONDS : 5
  if (/[\s"&|<>^%]/.test(hookUrl)) throw new Error(`bad hook url: ${hookUrl}`)
  return (
    `curl.exe -s -m ${wait} -H X-Stag-Token:%STAG_TOKEN% -H X-Stag-Agent:%STAG_AGENT_ID% ` +
    `-H Content-Type:application/json --data-binary @- ${hookUrl}?agy=${event} || exit 0`
  )
}

/** Hook của app cho hooks.json: PreToolUse / PostToolUse cần nhóm `matcher` + `hooks`, các sự kiện khác là danh sách phẳng. */
export function agyHooks(hookUrl: string): Record<string, unknown> {
  const spec: Record<string, unknown> = {}
  for (const ev of AGY_HOOK_EVENTS) {
    const handler = { type: 'command', command: agyHookCommand(hookUrl, ev), timeout: ev === 'PreToolUse' ? AGY_REPLY_SECONDS + 10 : 10 }
    spec[ev] = ev === 'PreToolUse' || ev === 'PostToolUse' ? [{ matcher: '*', hooks: [handler] }] : [handler]
  }
  return spec
}

export const isAgyHookEvent = (s: string | null | undefined): s is AgyHookEvent => !!s && (AGY_HOOK_EVENTS as readonly string[]).includes(s)

/** Tool sửa file của agy (tên = loại bước viết thường) và tên tham số chứa đường dẫn. */
const AGY_EDIT_TOOLS = new Set(['write_file', 'edit_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content', 'code_action', 'file_change', 'edit_notebook', 'propose_code'])
const AGY_SHELL_TOOLS = new Set(['run_command', 'shell_exec'])
const AGY_READ_TOOLS = new Set(['read_file', 'view_file', 'read_notebook'])
const PATH_KEYS = ['TargetFile', 'AbsolutePath', 'FilePath', 'TargetPath', 'Path', 'file_path', 'path']

type Loose = Record<string, unknown>
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {})
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

function pathArg(args: Loose): string | undefined {
  for (const k of PATH_KEYS) {
    const v = str(args[k])
    if (v) return v.replace(/^file:\/\/\/?/i, '')
  }
  return undefined
}

/** agy bọc tool MCP trong call_mcp_tool {ServerName, ToolName, Arguments}. undefined = không phải tool MCP. */
export function agyMcpCall(name: string, rawArgs: unknown): { server: string; tool: string } | undefined {
  const args = obj(rawArgs)
  const server = str(args.ServerName)
  const tool = str(args.ToolName)
  return name === 'call_mcp_tool' && server && tool ? { server, tool } : undefined
}

/**
 * Tool của agy (tên + tham số trong hook, ACP, transcript đều như nhau) → tên + tham số theo quy ước Claude Code: tool sửa
 * file → `Write` + `file_path`, lệnh shell → `Bash` + `command`, xem file → `Read`, tool MCP → `mcp__<server>__<tool>`.
 */
export function agyTool(name: string, rawArgs: unknown): { name: string; input: Loose } {
  const args = obj(rawArgs)
  if (AGY_EDIT_TOOLS.has(name) || AGY_READ_TOOLS.has(name)) {
    const f = pathArg(args)
    return { name: AGY_EDIT_TOOLS.has(name) ? 'Write' : 'Read', input: { ...args, ...(f ? { file_path: f } : {}) } }
  }
  if (AGY_SHELL_TOOLS.has(name)) {
    const cmd = str(args.CommandLine) ?? str(args.Command) ?? str(args.command)
    return { name: 'Bash', input: { ...args, ...(cmd ? { command: cmd } : {}) } }
  }
  if (name === 'ask_question') return { name: 'AskUserQuestion', input: args }
  const mcp = agyMcpCall(name, args)
  if (mcp) return { name: `mcp__${mcp.server}__${mcp.tool}`, input: obj(args.Arguments) }
  return { name, input: args }
}

/**
 * Payload hook của agy → dạng Claude Code mà board / khoá phạm vi / Sản phẩm dùng. Tool sửa file → `Write` +
 * `file_path`, lệnh shell → `Bash` + `command`, xem file → `Read`. Stop vì người dùng huỷ (Esc) → `Interrupt`.
 * `transcript_path` là nhật ký của agy (transcript_full.jsonl), khác định dạng Claude: TranscriptWatcher theo nó bằng các
 * hàm đọc của agyTranscript.ts. Đường dẫn đi qua home của phiên (junction), mất khi phiên đóng → muốn giữ lâu thì dùng
 * agyTranscriptFile(conversationId).
 *
 * Agent con (invoke_subagent) bắn đủ bộ hook bằng conversationId của nó, kèm `rootConversationId` = hội thoại chính (đã thử
 * với 1.6.4): `session_id` giữ hội thoại chính, id của nó đi ở `agent_id`, bỏ nhật ký của nó, Stop → `SubagentStop`.
 */
export function agyHookPayload(event: AgyHookEvent, raw: unknown): HookPayload {
  const b = obj(raw)
  const ws = Array.isArray(b.workspacePaths) ? b.workspacePaths.find((p): p is string => typeof p === 'string' && !!p) : undefined
  const conv = str(b.conversationId)
  const root = str(b.rootConversationId)
  const child = !!conv && !!root && root !== conv
  const stop = child ? 'SubagentStop' : b.terminationReason === 'USER_CANCELED' ? 'Interrupt' : 'Stop'
  const out: HookPayload = {
    hook_event_name: event === 'PreInvocation' ? 'UserPromptSubmit' : event === 'Stop' ? stop : event,
    ...(conv ? { session_id: child ? root : conv } : {}),
    ...(child ? { agent_id: conv } : {}),
    ...(event === 'Stop' && typeof b.fullyIdle === 'boolean' ? { fully_idle: b.fullyIdle } : {}),
    ...(str(b.transcriptPath) && !child ? { transcript_path: str(b.transcriptPath) } : {}),
    ...(ws ? { cwd: ws } : {})
  }
  if (event === 'PreToolUse' || event === 'PostToolUse') {
    const call = obj(b.toolCall)
    const name = str(call.name) ?? ''
    const args = obj(call.args)
    if (typeof b.stepIdx === 'number' || typeof b.stepIdx === 'string') out.tool_use_id = `${conv ?? ''}:${b.stepIdx}`
    const tool = agyTool(name, args)
    out.tool_name = tool.name
    out.tool_input = tool.input
    const mcp = agyMcpCall(name, args)
    if (mcp) out.mcp_call = mcp
    const cwd = tool.name === 'Bash' ? (str(args.Cwd) ?? str(args.cwd)) : undefined
    if (cwd) out.cwd = cwd
  }
  return out
}

/**
 * Câu trả lời của app (dạng Claude: hookSpecificOutput.permissionDecision) → dạng agy. PreToolUse: `decision`
 * allow / deny / ask (agy hỏi người dùng trong terminal của nó, kèm lý do). PreInvocation: `injectSteps` khi có chữ cho model. Sự kiện khác: `{}`.
 *
 * PreToolUse mà app không có ý kiến → `null` = hook KHÔNG in gì: agy coi `{}` (thiếu `decision`) là từ chối và chặn
 * tool, còn stdout rỗng thì nó xử lý quyền như bình thường (đã thử với agy 1.5.2). Tool MCP của chính app không cần
 * `allow` ở đây (hook trả `allow`, kể cả kèm `permissionOverrides`, vẫn bị agy hỏi): quyền `mcp(stag/*)` đi qua
 * `--settings` của phiên, xem sessionSettings.
 */
export function agyHookReply(event: AgyHookEvent, out: unknown): Loose | null {
  const h = obj(obj(out).hookSpecificOutput)
  // Chữ đưa thêm cho model (cảnh báo khoá phạm vi): agy chỉ nhận ở PreInvocation, tức là trước lần gọi model kế tiếp.
  if (event === 'PreInvocation' && str(h.additionalContext)) return { injectSteps: [{ systemMessage: { systemMessage: str(h.additionalContext) } }] }
  if (event !== 'PreToolUse') return {}
  const d = h.permissionDecision
  if (d !== 'allow' && d !== 'deny' && d !== 'ask') return null
  return { decision: d, ...(str(h.permissionDecisionReason) ? { reason: str(h.permissionDecisionReason) } : {}) }
}

// ---- cấu hình của người dùng (JSON có ghi chú) ----

/** JSON có ghi chú `//`, `/* *\/` và dấu phẩy thừa (agy chấp nhận trong mcp_config.json) → JSON chuẩn. */
export function stripJsonc(text: string): string {
  let out = ''
  let i = 0
  const n = text.length
  while (i < n) {
    const c = text[i]
    if (c === '"') {
      let j = i + 1
      while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1
      out += text.slice(i, j + 1)
      i = j + 1
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? n : end + 2
    } else {
      out += c
      i++
    }
  }
  // Dấu phẩy thừa trước } / ] (chuỗi đã giữ nguyên ở trên nên chỉ còn dấu phẩy thật).
  return out.replace(/,(\s*[}\]])/g, '$1')
}

export function parseJsonc(text: string): unknown {
  return JSON.parse(stripJsonc(text.replace(/^﻿/, '')))
}

/** Thay `${TÊN}` bằng giá trị trong `values` ở mọi chuỗi; tên lạ giữ nguyên. Một lượt: giá trị có `${…}` không bị thay tiếp. */
function fillVars<T>(v: T, values: Record<string, string>): T {
  if (typeof v === 'string') return v.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all, k: string) => (Object.hasOwn(values, k) ? values[k] : all)) as T
  if (Array.isArray(v)) return v.map((x) => fillVars(x, values)) as T
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fillVars(x, values)])) as T
  return v
}

/**
 * Máy chủ dạng Claude (claudeServers: type stdio / http, url) → dạng mcp_config.json của agy (serverUrl). agy không thay
 * `${TÊN}` trong file này (đã thử với 1.5.2 và 1.6.4: máy chủ nhận nguyên chữ `${…}`), nên `values` (connectorEnv: bí mật
 * của connector) được viết thẳng vào; file nằm trong home riêng của phiên, xoá khi phiên đóng. Đừng ghi log kết quả.
 */
export function agyServersFromClaude(servers: Record<string, unknown>, values: Record<string, string> = {}): Record<string, Loose> {
  const out: Record<string, Loose> = {}
  for (const [name, raw] of Object.entries(servers)) {
    const s = obj(fillVars(raw, values))
    if (typeof s.url === 'string') out[name] = { serverUrl: s.url, ...(s.headers ? { headers: s.headers } : {}) }
    else if (typeof s.command === 'string') out[name] = { command: s.command, args: Array.isArray(s.args) ? s.args : [], ...(s.env ? { env: s.env } : {}) }
  }
  return out
}

export interface McpMerge {
  json: string
  /** Máy chủ của người dùng giữ lại (sau khi bỏ máy chủ tắt cho agent này). */
  userServers: string[]
  /** File của người dùng đọc không được (giữ bản của app, máy chủ của họ không có trong phiên). */
  error: string | null
}

/**
 * mcp_config.json của phiên: máy chủ của người dùng (trừ `denied`: tắt ở Cài đặt → Connector) + connector của stag.ai
 * + máy chủ `stag`. Trùng tên: bản của app thắng.
 */
export function mergeMcpConfig(userText: string | null, add: Record<string, Loose>, denied: string[] = []): McpMerge {
  let user: Loose = {}
  let error: string | null = null
  if (userText?.trim()) {
    try {
      user = obj(parseJsonc(userText))
    } catch (e) {
      error = (e as Error).message
    }
  }
  const off = new Set(denied)
  const servers: Record<string, unknown> = {}
  for (const [name, cfg] of Object.entries(obj(user.mcpServers))) if (!off.has(name)) servers[name] = cfg
  const userServers = Object.keys(servers).filter((n) => !(n in add))
  return { json: JSON.stringify({ ...user, mcpServers: { ...servers, ...add } }, null, 2), userServers, error }
}

/** hooks.json của phiên: hook của người dùng + hook của app (tên riêng, chạy sau hook của họ trong cùng sự kiện). */
export function mergeHooks(userText: string | null, stag: Record<string, unknown>): { json: string; error: string | null } {
  let user: Loose = {}
  let error: string | null = null
  if (userText?.trim()) {
    try {
      user = obj(parseJsonc(userText))
    } catch (e) {
      error = (e as Error).message
    }
  }
  return { json: JSON.stringify({ ...user, [AGY_STAG_HOOK]: stag }, null, 2), error }
}

/**
 * `config/skills.json` / `plugins.json` của phiên: thêm `exclude` (tên thư mục skill bị tắt) và đổi `~/` thành home thật
 * (trong phiên `~` là home riêng của app). `exclude` ở cấp đầu áp dụng cho `config/skills`, `~/.agents/skills`, thư mục
 * khai trong `entries` và `.agents/skills` của dự án (đã thử với 1.6.4). null = không cần ghi file.
 */
export function sessionManifest(userText: string | null, realHome: string, exclude: string[] = []): { json: string | null; error: string | null } {
  let user: Loose = {}
  let error: string | null = null
  if (userText?.trim()) {
    try {
      user = obj(parseJsonc(userText))
    } catch (e) {
      error = (e as Error).message
    }
  }
  if (!exclude.length && (error || !Object.keys(user).length)) return { json: null, error }
  const home = realHome.replace(/\\/g, '/').replace(/\/+$/, '')
  const out: Loose = { ...user }
  for (const k of ['entries', 'inherits']) {
    const list = user[k]
    if (!Array.isArray(list)) continue
    out[k] = list.map((e) => {
      const p = str(obj(e).path)
      return p && /^~[\\/]/.test(p) ? { ...obj(e), path: `${home}/${p.slice(2)}` } : e
    })
  }
  if (exclude.length) out.exclude = [...new Set([...(Array.isArray(user.exclude) ? user.exclude : []), ...exclude])]
  return { json: JSON.stringify(out, null, 2), error }
}

// ---- kiểm tra CLI (Cài đặt → Adapter) ----

/** Kết quả `agy models`: chưa đăng nhập → báo lỗi "Please sign in…". */
export function agyLogin(output: string, ok: boolean): AdapterStatus['login'] {
  if (/sign in|log in|login|not signed|authenticat/i.test(output) && !/signed in as/i.test(output)) return { state: 'out', detail: t('adapters.login.out') }
  if (ok && parseAgyModels(output).length) return { state: 'in', detail: t('adapters.login.in') }
  const first = output.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^fetching/i.test(l))
  return { state: 'unknown', detail: first || t('adapters.login.unknown') }
}

const MODEL_ID = /^[A-Za-z0-9][\w.:/-]*$/
const HEADER = /^(name|model|models|id|slug|available)$/i

/** Tên đã nói đủ id (hoặc ngược lại) chưa: so theo từng chữ, "Gemini 4 Argon (Medium)" ⇔ `gemini-4-argon-medium`. */
function modelLabel(name: string, id: string): string {
  if (!name) return id
  const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  const [n, i] = [words(name), words(id)]
  return n.every((w) => i.includes(w)) || i.every((w) => n.includes(w)) ? name : `${name} (${id})`
}

/**
 * Danh sách model từ `agy models` (cần đăng nhập). agy 1.6 in một dòng cho mỗi cặp model + mức suy nghĩ
 * (`gemini-4-carbon-low<tab>Gemini Carbon (Low)`), trong khi `--model` nhận id gốc kèm `--effort`: gộp lại thành một model
 * với các mức nó thật sự nhận. Định dạng từng đổi nên vẫn đọc rộng: bảng / gạch đầu dòng, cột đầu là slug, phần còn lại là
 * tên hiển thị; bỏ dòng tiêu đề, dòng "Fetching…", dòng lỗi. JSON (mảng / {models}) cũng nhận.
 */
export function parseAgyModels(output: string): AdapterModel[] {
  return groupModels(modelRows(output))
}

type ModelRow = { id: string; name: string }

function groupModels(rows: ModelRow[]): AdapterModel[] {
  // Danh sách không có đuôi mức nào = bản agy cũ / định dạng lạ: không rõ model nhận mức gì, cho chọn đủ.
  const suffixed = rows.some((r) => agyModelParts(r.id).effort)
  const out = new Map<string, { name: string; efforts: string[] }>()
  for (const r of rows) {
    const { base, effort } = agyModelParts(r.id)
    const m = out.get(base) ?? { name: effort ? r.name.replace(/\s*\((?:low|medium|high|x-?high|max)\)$/i, '') : r.name, efforts: [] }
    if (effort && !m.efforts.includes(effort)) m.efforts.push(effort)
    out.set(base, m)
  }
  return [...out].map(([id, m]) => {
    const efforts = suffixed ? AGY_EFFORTS.filter((e) => m.efforts.includes(e)) : AGY_EFFORTS
    return { id, label: modelLabel(m.name, id), efforts, ...(efforts.length ? {} : { noEffort: true }) }
  })
}

/** Mức cao nhất không vượt mức đã chọn trong các mức `offered` (đều cao hơn thì lấy mức thấp nhất). Mức lạ giữ nguyên. */
export function nearestAgyEffort(effort: string, offered: readonly string[]): string {
  const at = AGY_EFFORTS.indexOf(effort)
  const list = AGY_EFFORTS.filter((e) => offered.includes(e))
  if (at < 0 || !list.length || offered.includes(effort)) return effort
  return list.filter((e) => AGY_EFFORTS.indexOf(e) <= at).pop() ?? list[0]
}

/**
 * Mức suy nghĩ hợp với model: agy thoát ngay khi model không nhận mức đó (vd. `max` lưu từ trước, hay mức của cấp trên áp
 * cho model khác). Model không nhận mức nào → bỏ. Chưa biết danh sách → giữ. `configModel` = id model trong cài đặt agy của
 * người dùng (agyConfigModelId): phiên dùng nó khi không chọn model.
 */
export function fitAgyEffort(m: { model: string; effort: string }, models: AdapterModel[], configModel = ''): string {
  if (!m.effort || !models.length) return m.effort
  const known = models.find((x) => x.id === (m.model ? agyModelParts(m.model).base : configModel))
  if (known?.noEffort) return ''
  // Model lạ (người dùng tự gõ): để agy tự quyết. Không rõ model nào: mức phải có ở ít nhất một model.
  if (m.model && !known) return m.effort
  return nearestAgyEffort(m.effort, known ? known.efforts : AGY_EFFORTS.filter((e) => models.some((x) => x.efforts.includes(e))))
}

function modelRows(output: string): ModelRow[] {
  const trimmed = output.trim()
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const raw = JSON.parse(trimmed) as unknown
      const list = Array.isArray(raw) ? raw : (obj(raw).models as unknown[])
      if (Array.isArray(list))
        return list.flatMap((m) => {
          const o = obj(m)
          const id = typeof m === 'string' ? m : (str(o.slug) ?? str(o.id) ?? str(o.name))
          return id ? [{ id, name: str(o.displayName) ?? str(o.display_name) ?? str(o.label) ?? '' }] : []
        })
    } catch {
      /* đọc như chữ thường */
    }
  }
  const out: ModelRow[] = []
  for (const line of output.split(/\r?\n/)) {
    const l = line.replace(/^[\s*•>-]+/, '').trim()
    if (!l || /^(fetching|error|warning|please|usage)/i.test(l) || /^[-=─━\s|+]+$/.test(l)) continue
    const cells = l.includes('|') ? l.split('|').map((c) => c.trim()).filter(Boolean) : l.split(/\s{2,}|\t/).map((c) => c.trim()).filter(Boolean)
    let [id, ...rest] = cells
    // "slug Tên model" (một dấu cách) cũng được, miễn từ đầu trông như slug (có dấu - . / :).
    if (cells.length === 1 && / /.test(l)) {
      const sp = l.indexOf(' ')
      if (/[-.:/]/.test(l.slice(0, sp))) [id, rest] = [l.slice(0, sp), [l.slice(sp + 1).trim()]]
    }
    id = id?.replace(/\s*\((default|current)\)$/i, '').replace(/^\(|\)$/g, '')
    if (!id || HEADER.test(id) || !MODEL_ID.test(id) || out.some((r) => r.id === id)) continue
    out.push({ id, name: rest.join(' ').replace(/\s*\((default|current)\)$/i, '').trim() })
  }
  return out
}

/** Model trong `~/.gemini/antigravity-cli/settings.json` của người dùng (khoá `model`, chuỗi hoặc { name / id }). */
export function agyConfigModel(settingsText: string | null): string | null {
  if (!settingsText?.trim()) return null
  try {
    const m = obj(parseJsonc(settingsText)).model
    if (typeof m === 'string') return m || null
    const o = obj(m)
    return str(o.name) ?? str(o.id) ?? str(o.slug) ?? null
  } catch {
    return null
  }
}

/**
 * settings.json của agy ghi tên hiển thị ("Gemini 4 Neon (High)"), khác cả id (`gemini-4-neon`) lẫn tên trong `agy models`
 * ("Gemini Neon"): so theo từng chữ, không được thì bỏ số phiên bản và chỉ nhận khi còn đúng một model. null = không khớp.
 */
export function agyConfigModelId(name: string | null, models: AdapterModel[]): string | null {
  if (!name) return null
  const bare = name.replace(/\s*\((?:low|medium|high|x-?high|max)\)$/i, '')
  const id = agyModelParts(bare).base
  if (models.some((m) => m.id === id)) return id
  const words = (s: string, digits: boolean): string =>
    s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && (digits || !/^\d+$/.test(w))).sort().join(' ')
  for (const digits of [true, false]) {
    const want = words(bare, digits)
    const hits = want ? models.filter((m) => [m.id, m.label, m.label.replace(` (${m.id})`, '')].some((s) => words(s, digits) === want)) : []
    if (hits.length === 1) return hits[0].id
  }
  return null
}

/** Thư mục `.gemini` thật của người dùng (agy theo USERPROFILE). */
export function realGeminiDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.USERPROFILE || homedir(), '.gemini')
}

export const agySettingsFile = (env: NodeJS.ProcessEnv = process.env): string => join(realGeminiDir(env), 'antigravity-cli', 'settings.json')

/** Nhật ký hội thoại của agy (JSONL, một dòng mỗi bước, có số token): cùng file cho ô CLI và ô chat. null = id lạ. */
export function agyTranscriptFile(conversationId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!/^[A-Za-z0-9-]{1,80}$/.test(conversationId)) return null
  return join(realGeminiDir(env), 'antigravity-cli', 'brain', conversationId, '.system_generated', 'logs', 'transcript_full.jsonl')
}

// ---- home riêng của phiên ----

export interface AgyHomeOptions {
  /** Luật phiên (agent/rules.md đã điền biến + skill). */
  rules: string
  /** Máy chủ thêm vào mcp_config.json (stag + connector), dạng agy. */
  servers: Record<string, Loose>
  /** Máy chủ của người dùng tắt cho agent này (Cài đặt → Connector, khoá `antigravity:<tên>`). */
  deniedServers?: string[]
  /** Skill có sẵn của người dùng tắt cho agent này (tên thư mục; Cài đặt → Skill, khoá `antigravity:<tên>`). */
  deniedSkills?: string[]
  /** Quyền theo connector (agyConnectorPermissions): agy tự cho phép / hỏi tool MCP nào. */
  permissions?: AgyPermissions
  hookUrl: string
  /** Mức quyền của agent: toàn quyền (turbo) đi qua file --settings của phiên, xem sessionSettings. */
  permissionMode?: PermissionMode
  /** Side chat: không nạp máy chủ MCP nào của người dùng. */
  noUserServers?: boolean
}

export interface AgyHome {
  /** Thư mục dùng làm USERPROFILE của phiên. */
  home: string
  /** Biến môi trường cho phiên agy. */
  env: Record<string, string>
  /** Cảnh báo (file của người dùng đọc không được…), đã ghi log. */
  warnings: string[]
}

/** Thư mục trạng thái của agy (hội thoại ở antigravity/conversations, cài đặt + log ở antigravity-cli): luôn trỏ về chỗ thật. */
const SHARED_DIRS = ['antigravity', 'antigravity-cli']
/** Thư mục / file của `.gemini` thật mà app thay bằng bản của phiên. */
const OWN_GEMINI = new Set([...SHARED_DIRS, 'config', 'gemini.md', 'skills'])
const MANIFESTS = ['skills.json', 'plugins.json']
const OWN_CONFIG = new Set(['mcp_config.json', 'hooks.json', ...MANIFESTS])

/**
 * Home riêng của từng phiên agy: userData/antigravity-sessions/<phiên>/.gemini/…
 * - `antigravity-cli` → junction về bản thật (hội thoại để tiếp tục phiên, settings.json, trạng thái).
 * - `config/` → thư mục thật của phiên: mcp_config.json + hooks.json đã ghép; thư mục con của config thật → junction,
 *   file → bản chép (chỉ đọc trong phiên).
 * - `GEMINI.md` → luật phiên + GEMINI.md của người dùng (luật chung của họ vẫn áp dụng).
 * - `skills/` → junction, hoặc từng skill một khi có skill bị tắt; `config/skills.json` loại các skill tắt còn lại.
 * - mục khác trong `.gemini` thật → junction (thư mục) / bản chép (file).
 * - `.agents` ở home → junction về `~/.agents` thật (agy đọc `~/.agents/skills` theo USERPROFILE).
 * Dọn: gỡ junction trước (không bao giờ đi vào thư mục thật), rồi xoá phần còn lại.
 */
export class AgyHomes {
  private ops = new Map<string, Promise<unknown>>()

  constructor(
    private root: string,
    private realGemini: () => string = () => realGeminiDir(),
    private realHome: () => string = () => process.env.USERPROFILE || homedir()
  ) {}

  dir(sessionId: string): string {
    if (!/^[A-Za-z0-9-]{1,80}$/.test(sessionId)) throw new Error(`bad session id: ${sessionId}`)
    return join(this.root, sessionId)
  }

  /** File `--settings` của phiên (prepare ghi nó): cho phép sẵn tool MCP của app, cộng quyền người dùng đã cấp. */
  settingsFile(sessionId: string): string {
    return join(this.dir(sessionId), 'stag-settings.json')
  }

  prepare(sessionId: string, o: AgyHomeOptions): Promise<AgyHome> {
    return this.serial(sessionId, () => this.build(sessionId, o))
  }

  clean(sessionId: string): Promise<void> {
    return this.serial(sessionId, () => removeHome(this.dir(sessionId))).catch((e) => console.error('[antigravity] clean', e))
  }

  /** Lúc mở app: phiên cũ không còn chạy → bỏ hết home của phiên. */
  async cleanAll(): Promise<void> {
    const names = await fs.readdir(this.root).catch(() => [] as string[])
    for (const n of names) if (/^[A-Za-z0-9-]{1,80}$/.test(n)) await removeHome(join(this.root, n)).catch((e) => console.error('[antigravity] clean', e))
  }

  private async build(sessionId: string, o: AgyHomeOptions): Promise<AgyHome> {
    const home = this.dir(sessionId)
    await removeHome(home)
    const real = this.realGemini()
    const gem = join(home, '.gemini')
    const cfg = join(gem, 'config')
    await fs.mkdir(cfg, { recursive: true })
    const warnings: string[] = []

    // Hội thoại phải nằm ở chỗ thật: "tiếp tục phiên" (--conversation) và lịch sử của người dùng dùng chung.
    for (const d of SHARED_DIRS) {
      await fs.mkdir(join(real, d), { recursive: true })
      await link(join(real, d), join(gem, d))
    }
    await mirrorAll(real, gem, (n) => OWN_GEMINI.has(n.toLowerCase()))
    await mirrorAll(join(real, 'config'), cfg, (n) => OWN_CONFIG.has(n.toLowerCase()))
    const denied = o.deniedSkills ?? []
    const realHome = dirname(real)
    if (await isDir(join(real, 'skills'))) {
      if (denied.length) {
        await fs.mkdir(join(gem, 'skills'))
        await mirrorAll(join(real, 'skills'), join(gem, 'skills'), (n) => denied.includes(n))
      } else await mirror(join(real, 'skills'), join(gem, 'skills'), true)
    }
    if (await isDir(join(realHome, '.agents'))) await mirror(join(realHome, '.agents'), join(home, '.agents'), true)
    for (const f of MANIFESTS) {
      const text = await readText(join(real, 'config', f))
      const m = sessionManifest(text, realHome, f === 'skills.json' ? denied : [])
      if (m.error) warnings.push(`~/.gemini/config/${f}: ${m.error}`)
      const out = m.json ?? text
      if (out !== null) await fs.writeFile(join(cfg, f), out, 'utf8')
    }

    const userRules = await readText(join(real, 'GEMINI.md'))
    const own = o.rules + (await softOffNote(real, denied))
    const rules = userRules?.trim() ? `${own.trimEnd()}\n\n---\n\n<!-- The user's own global rules (~/.gemini/GEMINI.md) -->\n\n${userRules}` : own
    await fs.writeFile(join(gem, 'GEMINI.md'), rules, 'utf8')

    const mcp = mergeMcpConfig(o.noUserServers ? null : await readText(join(real, 'config', 'mcp_config.json')), o.servers, o.deniedServers)
    if (mcp.error) warnings.push(`~/.gemini/config/mcp_config.json: ${mcp.error}`)
    await fs.writeFile(join(cfg, 'mcp_config.json'), mcp.json, 'utf8')
    const hooks = mergeHooks(await readText(join(real, 'config', 'hooks.json')), agyHooks(o.hookUrl))
    if (hooks.error) warnings.push(`~/.gemini/config/hooks.json: ${hooks.error}`)
    await fs.writeFile(join(cfg, 'hooks.json'), hooks.json, 'utf8')
    await fs.writeFile(join(home, 'stag-settings.json'), sessionSettings(await readText(join(real, 'antigravity-cli', 'settings.json')), o.permissionMode, o.permissions), 'utf8')
    for (const w of warnings) console.warn('[antigravity]', w)

    return { home, env: { USERPROFILE: home, HOME: process.env.HOME || this.realHome() }, warnings }
  }

  /** Việc trên home của một phiên chạy lần lượt (dọn của lần trước xong rồi mới dựng lại cho lần tiếp tục phiên). */
  private serial<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const p = (this.ops.get(sessionId) ?? Promise.resolve()).then(fn)
    const tail = p.catch(() => {})
    this.ops.set(sessionId, tail)
    void tail.then(() => {
      if (this.ops.get(sessionId) === tail) this.ops.delete(sessionId)
    })
    return p
  }
}

/**
 * Cài đặt riêng của phiên cho `agy --settings`: `permissions.allow` thêm `mcp(stag/*)` để agy không hỏi "Allow calling
 * this tool?" cho từng tool của app (hook trả `allow` không đủ, đã thử với agy 1.5.2). `--settings` đè khoá cùng tên của
 * settings.json nên quyền người dùng đã cấp (`permissions` trong settings.json thật) được chép sang.
 *
 * Toàn quyền = "always-proceed (turbo)" của agy: `toolPermission` + `agentMode: ""` (tắt Auto, vì Auto chạy lệnh trong
 * sandbox và tự hỏi lại lệnh rủi ro; đã thử với agy 1.6.3). Luật `deny` / `ask` của người dùng vẫn được giữ.
 *
 * `extra` = quyền theo connector của stag.ai; `ask` cho một tool thắng `allow` cả máy chủ (đã thử với 1.6.4).
 * `agy acp` (ô chat) bỏ qua `--settings`: ở đó app tự trả lời câu xin quyền.
 */
export function sessionSettings(userText: string | null | undefined, mode: PermissionMode = 'default', extra: AgyPermissions = {}): string {
  let user: Loose = {}
  try {
    if (userText?.trim()) user = obj(parseJsonc(userText))
  } catch {
    // settings.json của người dùng hỏng: chỉ dùng quyền của app.
  }
  const perms = obj(user.permissions)
  const merged = (k: 'allow' | 'ask', add: string[]): string[] => {
    const cur = perms[k]
    return [...new Set([...(Array.isArray(cur) ? cur.filter((x): x is string => typeof x === 'string') : []), ...add])]
  }
  const ask = merged('ask', extra.ask ?? [])
  const turbo = mode === 'fullAccess' ? { agentMode: '', toolPermission: 'always-proceed' } : {}
  return JSON.stringify({ ...turbo, permissions: { ...perms, allow: merged('allow', [`mcp(${AGY_STAG_SERVER}/*)`, ...(extra.allow ?? [])]), ...(ask.length ? { ask } : {}) } }, null, 2)
}

/** Luật quyền của agy (`permissions` trong settings.json), dạng `mcp(<máy chủ>/<tool>)`. */
export interface AgyPermissions {
  allow?: string[]
  ask?: string[]
}

/**
 * Skill bị tắt mà agy vẫn đưa cho model: thư mục `antigravity-cli` phải trỏ nguyên về bản thật (hội thoại, sqlite,
 * settings.json agy ghi vào), và `exclude` của skills.json chỉ bỏ được lệnh `/<tên>` của nó (1.6.4). Còn cách dặn trong luật.
 */
async function softOffNote(real: string, denied: string[]): Promise<string> {
  const left: string[] = []
  for (const n of denied) if (await exists(join(real, 'antigravity-cli', 'skills', n, 'SKILL.md'))) left.push(n)
  if (!left.length) return ''
  return `\n\nThe user turned off these skills for you: ${left.join(', ')}. Do not open or follow them, even when they are listed or match the task.\n`
}

async function entries(dir: string): Promise<import('node:fs').Dirent[]> {
  return fs.readdir(dir, { withFileTypes: true }).catch(() => [])
}

const isDir = (p: string): Promise<boolean> =>
  fs.stat(p).then(
    (s) => s.isDirectory(),
    () => false
  )

/** Mọi mục của `src` (trừ `skip`) vào `dst`. Junction của người dùng (vd. skill cài bằng link) tính là thư mục. */
async function mirrorAll(src: string, dst: string, skip: (name: string) => boolean): Promise<void> {
  for (const e of await entries(src)) if (!skip(e.name)) await mirror(join(src, e.name), join(dst, e.name), e.isSymbolicLink() ? await isDir(join(src, e.name)) : e.isDirectory())
}

/** Junction (thư mục, không cần quyền admin) hoặc bản chép (file). */
async function mirror(src: string, dst: string, isDir: boolean): Promise<void> {
  try {
    if (isDir) await link(src, dst)
    else await fs.copyFile(src, dst)
  } catch (e) {
    console.warn('[antigravity] skip', src, (e as Error).message)
  }
}

async function link(target: string, path: string): Promise<void> {
  await fs.symlink(target, path, 'junction')
}

/**
 * Xoá home của một phiên mà không bao giờ đụng vào thư mục thật: mọi symlink / junction được gỡ (unlink) chứ không
 * đi vào; chỉ thư mục thật của home mới được duyệt tiếp.
 */
export async function removeHome(dir: string): Promise<void> {
  let st: import('node:fs').Stats
  try {
    st = await fs.lstat(dir)
  } catch {
    return
  }
  if (st.isSymbolicLink()) return unlinkLink(dir)
  if (!st.isDirectory()) return fs.rm(dir, { force: true })
  for (const name of await fs.readdir(dir)) await removeHome(join(dir, name))
  await fs.rmdir(dir).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e
  })
}

async function unlinkLink(p: string): Promise<void> {
  try {
    await fs.unlink(p)
  } catch {
    // Junction cũ có thể chỉ gỡ được bằng rmdir (không xoá gì bên trong đích).
    await fs.rmdir(p)
  }
}
