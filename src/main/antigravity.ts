import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { AdapterModel, AdapterStatus, PermissionMode } from '@shared/types'
import { t } from '@shared/i18n'
import type { HookPayload } from './board'
import { exists, readText } from './fsutil'

/**
 * Agent chạy Google Antigravity CLI (`agy`, đã kiểm với 1.5.1). Khác Claude Code / Codex:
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

/** Mức suy nghĩ `--effort` (theo `agy --help`, 1.5.1). */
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

/** Cờ model / mức suy nghĩ ('' = không thêm cờ, agy dùng settings.json của người dùng). */
export function agyModelArgs(m: { model: string; effort: string }): string[] {
  const out: string[] = []
  if (m.model) out.push('--model', m.model)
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

/**
 * Payload hook của agy → dạng Claude Code mà board / khoá phạm vi / Sản phẩm dùng. Tool sửa file → `Write` +
 * `file_path`, lệnh shell → `Bash` + `command`, xem file → `Read`. Stop vì người dùng huỷ (Esc) → `Interrupt`.
 * Không chuyển transcriptPath: transcript của agy khác định dạng Claude (TranscriptWatcher không đọc được).
 */
export function agyHookPayload(event: AgyHookEvent, raw: unknown): HookPayload {
  const b = obj(raw)
  const ws = Array.isArray(b.workspacePaths) ? b.workspacePaths.find((p): p is string => typeof p === 'string' && !!p) : undefined
  const out: HookPayload = {
    hook_event_name: event === 'PreInvocation' ? 'UserPromptSubmit' : event === 'Stop' && b.terminationReason === 'USER_CANCELED' ? 'Interrupt' : event,
    ...(str(b.conversationId) ? { session_id: str(b.conversationId) } : {}),
    ...(ws ? { cwd: ws } : {})
  }
  if (event === 'PreToolUse' || event === 'PostToolUse') {
    const call = obj(b.toolCall)
    const name = str(call.name) ?? ''
    const args = obj(call.args)
    if (typeof b.stepIdx === 'number' || typeof b.stepIdx === 'string') out.tool_use_id = `${out.session_id ?? ''}:${b.stepIdx}`
    if (AGY_EDIT_TOOLS.has(name)) {
      const f = pathArg(args)
      out.tool_name = 'Write'
      out.tool_input = { ...args, ...(f ? { file_path: f } : {}) }
    } else if (AGY_SHELL_TOOLS.has(name)) {
      out.tool_name = 'Bash'
      const cmd = str(args.CommandLine) ?? str(args.Command) ?? str(args.command)
      out.tool_input = { ...args, ...(cmd ? { command: cmd } : {}) }
      const cwd = str(args.Cwd) ?? str(args.cwd)
      if (cwd) out.cwd = cwd
    } else if (AGY_READ_TOOLS.has(name)) {
      const f = pathArg(args)
      out.tool_name = 'Read'
      out.tool_input = { ...args, ...(f ? { file_path: f } : {}) }
    } else if (name === 'ask_question') {
      out.tool_name = 'AskUserQuestion'
      out.tool_input = args
    } else if (name === 'call_mcp_tool' && str(args.ServerName) && str(args.ToolName)) {
      // Tool MCP: agy bọc trong call_mcp_tool {ServerName, ToolName, Arguments} → tên kiểu Claude `mcp__<server>__<tool>`.
      out.tool_name = `mcp__${str(args.ServerName)}__${str(args.ToolName)}`
      out.tool_input = obj(args.Arguments)
    } else {
      out.tool_name = name
      out.tool_input = args
    }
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

/** Máy chủ dạng Claude (claudeServers: type stdio / http, url) → dạng mcp_config.json của agy (serverUrl). */
export function agyServersFromClaude(servers: Record<string, unknown>): Record<string, Loose> {
  const out: Record<string, Loose> = {}
  for (const [name, raw] of Object.entries(servers)) {
    const s = obj(raw)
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

/**
 * Danh sách model từ `agy models` (cần đăng nhập). Định dạng chưa chốt nên đọc rộng: dòng bảng / gạch đầu dòng, cột
 * đầu là slug, phần còn lại là tên hiển thị; bỏ dòng tiêu đề, dòng "Fetching…", dòng lỗi. JSON (mảng / {models}) cũng nhận.
 */
export function parseAgyModels(output: string): AdapterModel[] {
  const trimmed = output.trim()
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const raw = JSON.parse(trimmed) as unknown
      const list = Array.isArray(raw) ? raw : (obj(raw).models as unknown[])
      if (Array.isArray(list))
        return list.flatMap((m) => {
          const o = obj(m)
          const id = typeof m === 'string' ? m : (str(o.slug) ?? str(o.id) ?? str(o.name))
          if (!id) return []
          const name = str(o.displayName) ?? str(o.display_name) ?? str(o.label)
          return [{ id, label: name && name !== id ? `${name} (${id})` : id, efforts: AGY_EFFORTS }]
        })
    } catch {
      /* đọc như chữ thường */
    }
  }
  const out: AdapterModel[] = []
  const seen = new Set<string>()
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
    if (!id || HEADER.test(id) || !MODEL_ID.test(id) || seen.has(id)) continue
    seen.add(id)
    const name = rest.join(' ').replace(/\s*\((default|current)\)$/i, '').trim()
    out.push({ id, label: name && name.toLowerCase() !== id.toLowerCase() ? `${name} (${id})` : id, efforts: AGY_EFFORTS })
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

/** Thư mục `.gemini` thật của người dùng (agy theo USERPROFILE). */
export function realGeminiDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.USERPROFILE || homedir(), '.gemini')
}

export const agySettingsFile = (env: NodeJS.ProcessEnv = process.env): string => join(realGeminiDir(env), 'antigravity-cli', 'settings.json')

// ---- home riêng của phiên ----

export interface AgyHomeOptions {
  /** Luật phiên (agent/rules.md đã điền biến + skill). */
  rules: string
  /** Máy chủ thêm vào mcp_config.json (stag + connector), dạng agy. */
  servers: Record<string, Loose>
  /** Máy chủ của người dùng tắt cho agent này (Cài đặt → Connector, khoá `antigravity:<tên>`). */
  deniedServers?: string[]
  hookUrl: string
  /** Mức quyền của agent: toàn quyền (turbo) đi qua file --settings của phiên, xem sessionSettings. */
  permissionMode?: PermissionMode
}

export interface AgyHome {
  /** Thư mục dùng làm USERPROFILE của phiên. */
  home: string
  /** Biến môi trường cho phiên agy. */
  env: Record<string, string>
  /** Cảnh báo (file của người dùng đọc không được…), đã ghi log. */
  warnings: string[]
}

/** Thư mục / file của `.gemini` thật mà app thay bằng bản của phiên. */
/** Thư mục trạng thái của agy (hội thoại ở antigravity/conversations, cài đặt + log ở antigravity-cli): luôn trỏ về chỗ thật. */
const SHARED_DIRS = ['antigravity', 'antigravity-cli']
const OWN_GEMINI = new Set([...SHARED_DIRS, 'config', 'gemini.md'])
const OWN_CONFIG = new Set(['mcp_config.json', 'hooks.json'])

/**
 * Home riêng của từng phiên agy: userData/antigravity-sessions/<phiên>/.gemini/…
 * - `antigravity-cli` → junction về bản thật (hội thoại để tiếp tục phiên, settings.json, trạng thái).
 * - `config/` → thư mục thật của phiên: mcp_config.json + hooks.json đã ghép; thư mục con của config thật → junction,
 *   file → bản chép (chỉ đọc trong phiên).
 * - `GEMINI.md` → luật phiên + GEMINI.md của người dùng (luật chung của họ vẫn áp dụng).
 * - mục khác trong `.gemini` thật → junction (thư mục) / bản chép (file).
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
    for (const e of await entries(real)) if (!OWN_GEMINI.has(e.name.toLowerCase())) await mirror(join(real, e.name), join(gem, e.name), e.isDirectory())
    for (const e of await entries(join(real, 'config')))
      if (!OWN_CONFIG.has(e.name.toLowerCase())) await mirror(join(real, 'config', e.name), join(cfg, e.name), e.isDirectory())

    const userRules = await readText(join(real, 'GEMINI.md'))
    const rules = userRules?.trim() ? `${o.rules.trimEnd()}\n\n---\n\n<!-- The user's own global rules (~/.gemini/GEMINI.md) -->\n\n${userRules}` : o.rules
    await fs.writeFile(join(gem, 'GEMINI.md'), rules, 'utf8')

    const mcp = mergeMcpConfig(await readText(join(real, 'config', 'mcp_config.json')), o.servers, o.deniedServers)
    if (mcp.error) warnings.push(`~/.gemini/config/mcp_config.json: ${mcp.error}`)
    await fs.writeFile(join(cfg, 'mcp_config.json'), mcp.json, 'utf8')
    const hooks = mergeHooks(await readText(join(real, 'config', 'hooks.json')), agyHooks(o.hookUrl))
    if (hooks.error) warnings.push(`~/.gemini/config/hooks.json: ${hooks.error}`)
    await fs.writeFile(join(cfg, 'hooks.json'), hooks.json, 'utf8')
    await fs.writeFile(join(home, 'stag-settings.json'), sessionSettings(await readText(join(real, 'antigravity-cli', 'settings.json')), o.permissionMode), 'utf8')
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
 */
export function sessionSettings(userText: string | null | undefined, mode: PermissionMode = 'default'): string {
  let user: Loose = {}
  try {
    if (userText?.trim()) user = obj(parseJsonc(userText))
  } catch {
    // settings.json của người dùng hỏng: chỉ dùng quyền của app.
  }
  const perms = obj(user.permissions)
  const allow = Array.isArray(perms.allow) ? perms.allow.filter((x): x is string => typeof x === 'string') : []
  const own = `mcp(${AGY_STAG_SERVER}/*)`
  const turbo = mode === 'fullAccess' ? { agentMode: '', toolPermission: 'always-proceed' } : {}
  return JSON.stringify({ ...turbo, permissions: { ...perms, allow: allow.includes(own) ? allow : [...allow, own] } }, null, 2)
}

async function entries(dir: string): Promise<import('node:fs').Dirent[]> {
  return fs.readdir(dir, { withFileTypes: true }).catch(() => [])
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
