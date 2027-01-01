import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { importServers, looksSecret, slugify, type EffectiveConnectors, type ParsedImport } from '@shared/connectors'
import type { CliAdapterId, Connector, ConnectorTestResult, InheritedScan, InheritedServer } from '@shared/types'
import { codexHome, tomlString } from './codex'
import { resolveCommand } from './externalAdapters'
import { agyServersFromClaude, parseJsonc, realGeminiDir, type AgyPermissions } from './antigravity'
import { claudeConfigDir, claudeJsonPath } from './context'
import { readText, setJsonKey } from './fsutil'
import { renameRetry } from './jsonFile'
import { t } from '@shared/i18n'

/**
 * Connector (máy chủ MCP) cho phiên agent: dịch sang cấu hình từng CLI, đưa bí mật qua biến môi trường,
 * quét máy chủ có sẵn của Claude Code / Codex / Antigravity, thử kết nối.
 *
 * Bí mật không nằm trong file cấu hình; dòng lệnh chỉ có tên biến, trừ hai chỗ (xem dưới):
 * - stdio: biến `KEY` của máy chủ được đặt thẳng vào môi trường phiên; Claude nhận `"KEY": "${KEY}"`,
 *   Codex nhận `env_vars = ["KEY"]` (chuyển tiếp từ môi trường).
 * - http: bí mật vào biến `STAG_SECRET_<TÊN>`; Claude nhận header `${STAG_SECRET_<TÊN>}`, Codex nhận
 *   `bearer_token_env_var` / `env_http_headers`.
 * - Antigravity không thay biến trong mcp_config.json: giá trị thật được viết vào file trong home riêng của phiên (agyConnectorServers).
 * Giới hạn còn lại: Codex không thay biến trong `url`, nên URL chứa token (urlSecret) vẫn đi trên dòng lệnh Codex.
 * Môi trường phiên mang bí mật: lệnh shell của Codex không thấy (shell_environment_policy.set, xem codexConnectorArgs);
 * lệnh shell của Claude Code thì vẫn kế thừa (Claude cần biến trong môi trường của chính nó để thay `${…}`).
 */

export const secretEnvName = (name: string): string => `STAG_SECRET_${name.toUpperCase()}`
/** Biến chứa cả giá trị header (tiền tố + bí mật, vd. `Token token=…`): Codex `env_http_headers` lấy nguyên giá trị từ biến. */
export const urlEnvName = (id: string): string => `STAG_URL_${id.toUpperCase().replace(/[^A-Z0-9_]+/g, '_')}`
export const headerEnvName = (id: string, header: string): string => `STAG_HDR_${`${id}_${header}`.toUpperCase().replace(/[^A-Z0-9_]+/g, '_')}`

/** Chương trình .cmd/.bat (npx, npm, pnpm…): Claude Code và Codex không tự chạy được trên Windows → `cmd /c`. */
export async function windowsCommand(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): Promise<{ command: string; args: string[] }> {
  if (platform !== 'win32') return { command, args }
  const batch = /\.(cmd|bat)$/i.test(command) || /\.(cmd|bat)$/i.test((await resolveCommand(command, cwd, env)) ?? '')
  return batch ? { command: 'cmd', args: ['/c', command, ...args] } : { command, args }
}

/** Biến môi trường mang bí mật cho phiên. Thiếu bí mật / hai connector dùng cùng biến khác giá trị → lỗi. */
export function connectorEnv(servers: Connector[], getSecret: (name: string) => string | undefined): Record<string, string> {
  const env: Record<string, string> = {}
  const owner: Record<string, string> = {}
  const need = (c: Connector, name: string): string => {
    const v = getSecret(name)
    if (v === undefined) throw new Error(t('connectors.env.missingSecret', { id: c.id, name }))
    return v
  }
  const put = (c: Connector, key: string, value: string): void => {
    if (key in env && env[key] !== value)
      throw new Error(t('connectors.env.conflict', { a: owner[key], b: c.id, key }))
    env[key] = value
    owner[key] = c.id
  }
  for (const c of servers) {
    if (c.transport === 'stdio') {
      for (const [k, v] of Object.entries(c.env)) if ('secret' in v) put(c, k, need(c, v.secret))
    } else {
      if (c.urlSecret) put(c, urlEnvName(c.id), need(c, c.urlSecret))
      if (c.bearerSecret) put(c, secretEnvName(c.bearerSecret), need(c, c.bearerSecret))
      for (const [h, v] of Object.entries(c.headers)) if ('secret' in v) put(c, headerEnvName(c.id, h), (v.prefix ?? '') + need(c, v.secret))
    }
  }
  return env
}

/** Lệnh đã bọc `cmd /c` của từng connector stdio (tính trước vì tìm trong PATH là việc async). */
export type Commands = Record<string, { command: string; args: string[] }>

export async function resolveCommands(servers: Connector[], cwd: string): Promise<Commands> {
  const out: Commands = {}
  for (const c of servers) if (c.transport === 'stdio') out[c.id] = await windowsCommand(c.command, c.args, cwd)
  return out
}

/** `mcpServers` kiểu Claude (file `--mcp-config`, cũng dùng cho adapter ngoài). */
export function claudeServers(servers: Connector[], cmds: Commands): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const c of servers) {
    if (c.transport === 'stdio') {
      const cmd = cmds[c.id] ?? { command: c.command, args: c.args }
      const env = Object.fromEntries(Object.entries(c.env).map(([k, v]) => [k, 'secret' in v ? `\${${k}}` : v.value]))
      out[c.id] = { type: 'stdio', command: cmd.command, args: cmd.args, ...(Object.keys(env).length ? { env } : {}) }
    } else {
      const headers: Record<string, string> = {}
      for (const [k, v] of Object.entries(c.headers)) headers[k] = 'secret' in v ? `\${${headerEnvName(c.id, k)}}` : v.value
      if (c.bearerSecret) headers.Authorization = `Bearer \${${secretEnvName(c.bearerSecret)}}`
      out[c.id] = { type: 'http', url: c.urlSecret ? `\${${urlEnvName(c.id)}}` : c.url, ...(Object.keys(headers).length ? { headers } : {}) }
    }
  }
  return out
}

/**
 * Connector cho mcp_config.json của phiên Antigravity: giá trị thật (`env` = connectorEnv), tool mức "Chặn" vào
 * `disabledTools` (agy không đưa tool đó cho model, cả ô CLI lẫn chat; đã thử với 1.6.4).
 */
export function agyConnectorServers(servers: Connector[], cmds: Commands, env: Record<string, string>): Record<string, Loose> {
  const out = agyServersFromClaude(claudeServers(servers, cmds), env)
  for (const c of servers) {
    const off = Object.entries(c.toolPolicy).filter(([, p]) => p === 'block').map(([tool]) => tool)
    if (out[c.id] && off.length) out[c.id].disabledTools = off
  }
  return out
}

/** Quyền tool connector cho `--settings` của phiên Antigravity (ô CLI), cùng nghĩa với claudeSettingsExtra. */
export function agyConnectorPermissions(servers: Connector[]): AgyPermissions {
  const allow: string[] = []
  const ask: string[] = []
  for (const c of servers) {
    if (c.approval === 'allow') allow.push(`mcp(${c.id}/*)`)
    for (const [tool, p] of Object.entries(c.toolPolicy)) {
      if (p === 'allow' && c.approval !== 'allow') allow.push(`mcp(${c.id}/${tool})`)
      else if (p === 'ask' && c.approval === 'allow') ask.push(`mcp(${c.id}/${tool})`)
    }
  }
  return { allow, ask }
}

/** Phần thêm vào file `--settings` của phiên Claude: quyền tool + tắt máy chủ có sẵn. */
export function claudeSettingsExtra(eff: EffectiveConnectors): { allow: string[]; ask: string[]; deny: string[]; deniedMcpServers: Array<{ serverName: string }> } {
  const allow: string[] = []
  const ask: string[] = []
  const deny: string[] = []
  for (const c of eff.servers) {
    if (c.approval === 'allow') allow.push(`mcp__${c.id}`)
    for (const [tool, p] of Object.entries(c.toolPolicy)) {
      const rule = `mcp__${c.id}__${tool}`
      if (p === 'block') deny.push(rule)
      else if (p === 'allow' && c.approval !== 'allow') allow.push(rule)
      else if (p === 'ask' && c.approval === 'allow') ask.push(rule)
    }
  }
  return { allow, ask, deny, deniedMcpServers: eff.denied.claude.map((serverName) => ({ serverName })) }
}

/** Khoá TOML trong đường dẫn `-c a.b.c`: chỉ nhận tên đơn giản (tên lạ thì bỏ qua thay vì làm hỏng cả tham số). */
const TOML_KEY = /^[A-Za-z0-9_-]+$/
const tomlArray = (a: string[]): string => `[${a.map(tomlString).join(',')}]`
const tomlTable = (m: Record<string, string>): string =>
  `{${Object.entries(m)
    .map(([k, v]) => `${tomlString(k)}=${tomlString(v)}`)
    .join(',')}}`

/** Tên máy chủ MCP khai báo trong config.toml của Codex (bảng `[mcp_servers.<tên>]` / `[mcp_servers.<tên>.env]`…). */
export function codexServerNames(toml: string): string[] {
  const out = new Set<string>()
  for (const m of toml.matchAll(/^\s*\[\s*mcp_servers\s*\.\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+))/gm)) out.add(m[1] ?? m[2] ?? m[3])
  return [...out]
}

/** Máy chủ Codex sẽ nạp cho thư mục này: ~/.codex/config.toml + .codex/config.toml của dự án. */
export async function codexConfiguredServers(cwd: string): Promise<Set<string>> {
  const names = new Set<string>()
  for (const f of [join(codexHome(), 'config.toml'), join(cwd, '.codex', 'config.toml')]) for (const n of codexServerNames((await readText(f)) ?? '')) names.add(n)
  return names
}

/**
 * Tham số `-c mcp_servers.*` cho Codex: connector bật + tắt máy chủ có sẵn. `existing` = máy chủ đang có trong
 * config.toml: chỉ tắt những máy chủ đó (đặt `enabled=false` cho tên không có thì Codex coi là máy chủ mới
 * thiếu transport và không chạy được: "invalid transport").
 */
export function codexConnectorArgs(eff: EffectiveConnectors, cmds: Commands, existing: Set<string> = new Set(), env: Record<string, string> = {}): string[] {
  const out: string[] = []
  const set = (id: string, key: string, value: string): void => {
    out.push('-c', `mcp_servers.${id}.${key}=${value}`)
  }
  for (const c of eff.servers) {
    if (c.transport === 'stdio') {
      const cmd = cmds[c.id] ?? { command: c.command, args: c.args }
      set(c.id, 'command', tomlString(cmd.command))
      set(c.id, 'args', tomlArray(cmd.args))
      const literal: Record<string, string> = {}
      const forward: string[] = []
      for (const [k, v] of Object.entries(c.env)) if ('secret' in v) forward.push(k)
      else literal[k] = v.value
      if (Object.keys(literal).length) set(c.id, 'env', tomlTable(literal))
      if (forward.length) set(c.id, 'env_vars', tomlArray(forward))
    } else {
      // Codex không thay biến trong url: URL có token (urlSecret) phải nằm trên dòng lệnh (không ghi ra file nào).
      set(c.id, 'url', tomlString(c.urlSecret ? (env[urlEnvName(c.id)] ?? '') : c.url))
      if (c.bearerSecret) set(c.id, 'bearer_token_env_var', tomlString(secretEnvName(c.bearerSecret)))
      const literal: Record<string, string> = {}
      const fromEnv: Record<string, string> = {}
      for (const [k, v] of Object.entries(c.headers)) if ('secret' in v) fromEnv[k] = headerEnvName(c.id, k)
      else literal[k] = v.value
      if (Object.keys(literal).length) set(c.id, 'http_headers', tomlTable(literal))
      if (Object.keys(fromEnv).length) set(c.id, 'env_http_headers', tomlTable(fromEnv))
    }
    if (c.approval === 'allow') set(c.id, 'default_tools_approval_mode', '"approve"')
    const blocked = Object.entries(c.toolPolicy)
      .filter(([, p]) => p === 'block')
      .map(([t]) => t)
    if (blocked.length) set(c.id, 'disabled_tools', tomlArray(blocked))
    for (const [tool, p] of Object.entries(c.toolPolicy)) {
      if (!TOML_KEY.test(tool) || p === 'block' || p === c.approval) continue
      set(c.id, `tools.${tool}.approval_mode`, p === 'allow' ? '"approve"' : '"prompt"')
    }
  }
  for (const name of eff.denied.codex) if (TOML_KEY.test(name) && existing.has(name)) set(name, 'enabled', 'false')
  // Bí mật phải nằm trong môi trường của tiến trình Codex (Codex chuyển cho máy chủ MCP qua env_vars /
  // bearer_token_env_var), nhưng lệnh shell agent chạy (npm script, postinstall của gói lạ…) thì không được thấy:
  // đặt rỗng qua shell_environment_policy.set (từng khoá một, không đè danh sách exclude của người dùng).
  for (const k of Object.keys(env)) if (TOML_KEY.test(k)) out.push('-c', `shell_environment_policy.set.${k}=""`)
  return out
}

// ---- máy chủ có sẵn của Claude Code / Codex / Antigravity ----

interface RunResult {
  ok: boolean
  out: string
  err: string
}

function run(exe: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeout: number): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(exe, args, { cwd, env, timeout, windowsHide: true, maxBuffer: 4 << 20 }, (error, stdout, stderr) =>
      resolve({ ok: !error, out: String(stdout), err: String(stderr) || (error ? error.message : '') })
    )
  })
}

type Loose = Record<string, unknown>
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {})
/** So khớp đường dẫn dự án trong ~/.claude.json (dấu '/', không phân biệt hoa thường trên Windows). */
const samePath = (a: string, b: string): boolean => a.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === b.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

/** Cấu hình máy chủ của Claude Code theo phạm vi: user (~/.claude.json), local (dự án trong ~/.claude.json), project (.mcp.json). */
export async function claudeConfigs(cwd: string, home = homedir(), env: NodeJS.ProcessEnv = process.env): Promise<Record<'user' | 'local' | 'project', Loose>> {
  let j: Loose = {}
  try {
    j = obj(JSON.parse((await readText(claudeJsonPath(env, home))) ?? '{}'))
  } catch {
    /* file hỏng: coi như trống */
  }
  const proj = Object.entries(obj(j.projects)).find(([p]) => samePath(p, cwd))?.[1]
  let mcpJson: Loose = {}
  try {
    mcpJson = obj(JSON.parse((await readText(join(cwd, '.mcp.json'))) ?? '{}'))
  } catch {
    /* bỏ qua */
  }
  return { user: obj(j.mcpServers), local: obj(obj(proj).mcpServers), project: obj(mcpJson.mcpServers) }
}

/** Đọc đầu ra `claude mcp list`: mỗi dòng `tên: lệnh/URL - ✔ Connected`. */
export function parseClaudeMcpList(out: string, configs: Record<'user' | 'local' | 'project', Loose>): InheritedServer[] {
  const servers: InheritedServer[] = []
  for (const raw of out.split(/\r?\n/)) {
    const line = raw.trim()
    const colon = line.indexOf(': ')
    const dash = line.lastIndexOf(' - ')
    if (colon <= 0 || dash <= colon) continue
    const name = line.slice(0, colon)
    const source: InheritedServer['source'] = name.startsWith('claude.ai ')
      ? 'claude.ai'
      : name.startsWith('plugin:')
        ? 'plugin'
        : name in configs.local
          ? 'local'
          : name in configs.project
            ? 'project'
            : 'user'
    servers.push({
      key: `claude:${name}`,
      runtime: 'claude',
      name,
      source,
      target: line.slice(colon + 2, dash),
      status: line.slice(dash + 3).replace(/^[^\p{L}\p{N}]+/u, ''),
      copyable: source === 'user' || source === 'local' || source === 'project'
    })
  }
  return servers
}

interface CodexListItem {
  name: string
  enabled: boolean
  transport: Loose
}

export function parseCodexMcpList(out: string): InheritedServer[] {
  let list: CodexListItem[] = []
  try {
    const j = JSON.parse(out)
    list = Array.isArray(j) ? j : []
  } catch {
    return []
  }
  return list
    .filter((s) => typeof s?.name === 'string')
    .map((s) => {
      const tr = obj(s.transport)
      const target = typeof tr.url === 'string' ? tr.url : [tr.command, ...(Array.isArray(tr.args) ? tr.args : [])].filter((x) => typeof x === 'string').join(' ')
      return {
        key: `codex:${s.name}`,
        runtime: 'codex' as const,
        name: s.name,
        source: 'codex' as const,
        target,
        status: s.enabled === false ? t('connectors.inherited.codexOff') : t('connectors.inherited.codexOn'),
        copyable: true
      }
    })
}

/** Địa chỉ để hiện: bỏ user:pass và phần sau `?` / `#` (hay chứa khoá). */
function publicUrl(url: string): string {
  try {
    const u = new URL(url)
    return `${u.origin}${u.pathname}${u.search ? '?…' : ''}`
  } catch {
    return url.replace(/[?#].*$/, '?…')
  }
}

const HIDDEN = '•••'
/** Tên tham số chứa khoá (`--path` khớp nhầm chữ PAT trong looksSecret). */
const secretArg = (name: string): boolean => looksSecret(name) && !/path/i.test(name)
/** Giá trị trông như khoá của các dịch vụ hay gặp. */
const KEYISH = /^(sk-|gh[pousr]_|github_pat_|xox[abprs]-|AIza|eyJ|glpat-|ntn_|secret_|Bearer\s)/i

/** Lệnh để hiện: che giá trị của tham số trông như khoá (`--api-key x`, `TOKEN=x`, `Authorization: x`). */
function publicCommand(command: string, args: string[]): string {
  const out = [command]
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    const kv = /^([^=:\s]+)\s*([=:])(?!\/\/)/.exec(a)
    if (/^https?:\/\//i.test(a)) out.push(publicUrl(a))
    else if (kv && kv[1].length > 1 && secretArg(kv[1])) out.push(`${kv[1]}${kv[2]}${HIDDEN}`)
    else if (KEYISH.test(a)) out.push(HIDDEN)
    else {
      out.push(a)
      if (/^--?[\w-]+$/.test(a) && secretArg(a) && i + 1 < args.length && !args[i + 1].startsWith('-')) {
        out.push(HIDDEN)
        i++
      }
    }
  }
  return out.join(' ')
}

/** Máy chủ trong mcp_config.json của agy (chỉ có mức người dùng: agy không đọc file nào trong dự án, đã thử với 1.6.4). */
export function parseAgyMcpConfig(text: string): InheritedServer[] {
  return Object.entries(obj(obj(parseJsonc(text)).mcpServers)).flatMap(([name, raw]) => {
    const s = agyServer(raw)
    if (!s) return []
    return [
      {
        key: `antigravity:${name}`,
        runtime: 'antigravity' as const,
        name,
        source: 'antigravity' as const,
        target: s.type === 'http' ? publicUrl(s.url) : publicCommand(s.command, s.args),
        status: obj(raw).disabled === true ? t('connectors.inherited.agyOff') : t('connectors.inherited.agyOn'),
        copyable: true
      }
    ]
  })
}

type AgyServer = { type: 'http'; url: string; headers: Loose } | { type: 'stdio'; command: string; args: string[]; env: Loose }

/** Một mục mcpServers của agy (`url` hoặc tên cũ `serverUrl`; `command` + `args` + `env`) → cấu hình kiểu Claude. */
function agyServer(raw: unknown): AgyServer | null {
  const s = obj(raw)
  const url = s.serverUrl ?? s.url
  if (typeof url === 'string' && url) return { type: 'http', url, headers: obj(s.headers) }
  if (typeof s.command !== 'string' || !s.command) return null
  return { type: 'stdio', command: s.command, args: Array.isArray(s.args) ? s.args.filter((a): a is string => typeof a === 'string') : [], env: obj(s.env) }
}

const agyMcpFile = (env: NodeJS.ProcessEnv): string => join(realGeminiDir(env), 'config', 'mcp_config.json')

/** Quét máy chủ MCP có sẵn. Antigravity: đọc file (không chạy máy chủ nào, `exe` bỏ qua). Claude: `claude mcp list` (có kiểm tra sức khoẻ, mất vài giây); Codex: `codex mcp list --json`. */
export async function scanInherited(runtime: CliAdapterId, exe: string, cwd: string, env: NodeJS.ProcessEnv): Promise<InheritedScan> {
  const scan: InheritedScan = { runtime, cwd, servers: [], error: null, scannedAt: new Date().toISOString() }
  if (runtime === 'antigravity') {
    try {
      const text = await readText(agyMcpFile(env))
      if (text?.trim()) scan.servers = parseAgyMcpConfig(text).map((s) => ({ ...s, removal: 'config' as const }))
    } catch (e) {
      scan.error = `~/.gemini/config/mcp_config.json: ${(e as Error).message}`
    }
    return scan
  }
  const r = await run(exe, runtime === 'claude' ? ['mcp', 'list'] : ['mcp', 'list', '--json'], cwd, env, runtime === 'claude' ? 120_000 : 30_000)
  if (!r.ok && !r.out.trim()) {
    scan.error = t('connectors.inherited.scanFailed', { command: `${runtime} mcp list`, error: r.err.trim().split(/\r?\n/)[0] || t('common.unknown') })
    return scan
  }
  const servers = runtime === 'claude' ? parseClaudeMcpList(r.out, await claudeConfigs(cwd, homedir(), env)) : parseCodexMcpList(r.out)
  scan.servers = await Promise.all(
    servers.map(async (s) => {
      const how = await removalOf(runtime, s.name, cwd, env)
      return how ? { ...s, removal: how.type } : s
    })
  )
  return scan
}

/** Máy chủ Claude Code tự kèm: chạy trong phiên nhưng không nằm trong cấu hình hay `claude mcp list`. */
const CLAUDE_BUILT_IN = new Set(['claude-in-chrome', 'computer-use', 'ide'])

/**
 * Trong `names`, máy chủ nào chắc chắn không còn trên máy, để bỏ công tắc cũ của nó. Quét không thấy là chưa đủ: lần quét
 * chỉ tính cho một thư mục, máy chủ có thể thuộc thư mục khác. `listed` = tên quét được (null = chưa quét: không kết luận gì về connector
 * claude.ai); `cwds` = mọi thư mục agent mở phiên. File cấu hình hỏng, hoặc có
 * thư mục không mở được (ổ mạng đang ngắt) → không kết luận.
 */
export async function goneInherited(runtime: CliAdapterId, names: string[], listed: string[] | null, cwds: string[], env: NodeJS.ProcessEnv): Promise<string[]> {
  const missing = names.filter((n) => !listed?.includes(n))
  if (!missing.length) return []
  // Antigravity chỉ có một file cấu hình, lần quét đã đọc trọn.
  if (runtime === 'antigravity') return listed ? missing : []
  try {
    await Promise.all(cwds.map((d) => fs.access(d)))
    if (runtime === 'codex') {
      if (!listed) return []
      const files = [join(codexHome(env), 'config.toml'), ...cwds.map((d) => join(d, '.codex', 'config.toml'))]
      const kept = new Set((await Promise.all(files.map(readText))).flatMap((text) => codexServerNames(text ?? '')))
      return missing.filter((n) => !kept.has(n))
    }
    const text = await readText(claudeJsonPath(env, homedir()))
    if (!text?.trim()) return []
    const j = obj(JSON.parse(text))
    const kept = new Set([...CLAUDE_BUILT_IN, ...Object.keys(obj(j.mcpServers))])
    for (const p of Object.values(obj(j.projects))) for (const n of Object.keys(obj(obj(p).mcpServers))) kept.add(n)
    for (const own of await Promise.all(cwds.map((d) => readText(join(d, '.mcp.json'))))) for (const n of Object.keys(obj(obj(JSON.parse(own?.trim() || '{}')).mcpServers))) kept.add(n)
    const plugins = missing.some((n) => n.startsWith('plugin:'))
      ? Object.keys(obj(obj(JSON.parse((await readText(join(claudeConfigDir(env), 'plugins', 'installed_plugins.json')))?.trim() || '{}')).plugins)).map((id) => id.slice(0, id.lastIndexOf('@')))
      : []
    // Mất mạng / chưa đăng nhập thì mọi connector claude.ai cùng vắng: phải thấy ít nhất một cái mới tin danh sách.
    const account = !!listed?.some((n) => n.startsWith('claude.ai '))
    return missing.filter((n) => !kept.has(n) && (n.startsWith('claude.ai ') ? account : n.startsWith('plugin:') ? !plugins.includes(n.split(':')[1]) : true))
  } catch {
    return []
  }
}

// ---- gỡ khỏi máy ----

export type Removal = { type: 'config'; scope?: 'user' | 'local' | 'project' } | { type: 'plugin'; id: string; scope: string; dir?: string } | { type: 'account' }

/** Plugin Claude Code chứa máy chủ `plugin:<plugin>:<máy chủ>` (null = không thấy, hoặc hai kho cùng có plugin tên này). */
async function pluginOf(name: string, cwd: string, env: NodeJS.ProcessEnv): Promise<Extract<Removal, { type: 'plugin' }> | null> {
  const plugin = name.split(':')[1]
  let all: Loose = {}
  try {
    all = obj(obj(JSON.parse((await readText(join(claudeConfigDir(env), 'plugins', 'installed_plugins.json'))) ?? '{}')).plugins)
  } catch {
    return null
  }
  const found = Object.entries(all).flatMap(([id, places]) =>
    id.slice(0, id.lastIndexOf('@')) === plugin && Array.isArray(places)
      ? places.map(obj).flatMap((p) => (typeof p.scope === 'string' && (typeof p.projectPath !== 'string' || samePath(p.projectPath, cwd)) ? [{ id, scope: p.scope, dir: typeof p.projectPath === 'string' ? p.projectPath : undefined }] : []))
      : []
  )
  return found.length === 1 ? { type: 'plugin', ...found[0] } : null
}

/** Máy chủ này gỡ được bằng cách nào; đọc từ cấu hình thật, không theo lời giao diện. null = không gỡ được từ đây. */
export async function removalOf(runtime: CliAdapterId, name: string, cwd: string, env: NodeJS.ProcessEnv): Promise<Removal | null> {
  if (runtime === 'antigravity') {
    try {
      return Object.hasOwn(obj(obj(parseJsonc((await readText(agyMcpFile(env))) || '{}')).mcpServers), name) ? { type: 'config' } : null
    } catch {
      return null
    }
  }
  // `codex mcp remove` chỉ sửa ~/.codex/config.toml; máy chủ của plugin Codex / của dự án không nằm ở đó.
  if (runtime === 'codex') return codexServerNames((await readText(join(codexHome(env), 'config.toml'))) ?? '').includes(name) ? { type: 'config' } : null
  if (name.startsWith('claude.ai ')) return { type: 'account' }
  if (name.startsWith('plugin:')) return pluginOf(name, cwd, env)
  const c = await claudeConfigs(cwd, homedir(), env)
  // Trùng tên ở nhiều phạm vi: gỡ cái Claude Code đang dùng.
  const scope = (['local', 'project', 'user'] as const).find((x) => Object.hasOwn(c[x], name))
  return scope ? { type: 'config', scope } : null
}

/** Gỡ hẳn một máy chủ có sẵn bằng lệnh của chính CLI đó. Xong mà nó vẫn còn trong cấu hình thì báo lỗi. */
export async function removeInherited(runtime: CliAdapterId, name: string, exe: string, cwd: string, env: NodeJS.ProcessEnv): Promise<Removal> {
  const how = await removalOf(runtime, name, cwd, env)
  if (!how || how.type === 'account') throw new Error(t('connectors.uninstall.cannot', { name }))
  if (runtime === 'antigravity') await removeAgyServer(agyMcpFile(env), name)
  else {
    const args =
      how.type === 'plugin'
        ? // Giữ thư mục dữ liệu của plugin: cài lại thì dùng tiếp được.
          ['plugin', 'uninstall', how.id, '--scope', how.scope, '--keep-data']
        : ['mcp', 'remove', ...(how.scope ? ['--scope', how.scope] : []), '--', name]
    const r = await run(exe, args, how.type === 'plugin' ? (how.dir ?? cwd) : cwd, env, 60_000)
    if (!r.ok) throw new Error(t('connectors.inherited.scanFailed', { command: `${runtime} ${args.slice(0, 2).join(' ')}`, error: (r.err.trim() || r.out.trim()).split(/\r?\n/)[0] || t('common.unknown') }))
  }
  const left = await removalOf(runtime, name, cwd, env)
  if (left && JSON.stringify(left) === JSON.stringify(how)) throw new Error(t('connectors.uninstall.still', { name }))
  return how
}

async function removeAgyServer(file: string, name: string): Promise<void> {
  const text = (await readText(file)) ?? ''
  let root: Loose
  try {
    root = obj(JSON.parse(text))
  } catch {
    // Có ghi chú / dấu phẩy thừa: ghi lại sẽ mất ghi chú của người dùng.
    throw new Error(t('connectors.uninstall.comments', { file }))
  }
  const servers = { ...obj(root.mcpServers) }
  delete servers[name]
  const tmp = `${file}.stag-tmp`
  await fs.writeFile(tmp, setJsonKey(text, 'mcpServers', servers), 'utf8')
  await renameRetry(tmp, file)
}

/** Cấu hình kiểu Claude của một máy chủ có sẵn để chép thành connector (giá trị giống token → bí mật). */
export async function inheritedConfig(runtime: CliAdapterId, name: string, exe: string, cwd: string, env: NodeJS.ProcessEnv): Promise<Loose | null> {
  if (runtime === 'claude') {
    const c = await claudeConfigs(cwd, homedir(), env)
    const found = c.local[name] ?? c.project[name] ?? c.user[name]
    return found ? obj(found) : null
  }
  if (runtime === 'antigravity') {
    try {
      const servers = obj(obj(parseJsonc((await readText(agyMcpFile(env))) || '{}')).mcpServers)
      return Object.hasOwn(servers, name) ? agyServer(servers[name]) : null
    } catch {
      return null
    }
  }
  const r = await run(exe, ['mcp', 'list', '--json'], cwd, env, 30_000)
  let list: CodexListItem[] = []
  try {
    list = JSON.parse(r.out)
  } catch {
    return null
  }
  const t = obj(list.find((s) => s?.name === name)?.transport)
  if (typeof t.url === 'string') {
    const headers: Record<string, string> = { ...(obj(t.http_headers) as Record<string, string>) }
    for (const [k, v] of Object.entries(obj(t.env_http_headers))) if (typeof v === 'string' && process.env[v]) headers[k] = process.env[v]!
    const bearer = typeof t.bearer_token_env_var === 'string' ? process.env[t.bearer_token_env_var] : undefined
    if (bearer) headers.Authorization = `Bearer ${bearer}`
    return { type: 'http', url: t.url, headers }
  }
  if (typeof t.command !== 'string') return null
  const e: Record<string, string> = { ...(obj(t.env) as Record<string, string>) }
  for (const v of Array.isArray(t.env_vars) ? t.env_vars : []) if (typeof v === 'string' && process.env[v]) e[v] = process.env[v]!
  return { command: t.command, args: Array.isArray(t.args) ? t.args : [], env: e }
}

/**
 * Chép một máy chủ có sẵn thành connector. Tên gốc tính là đã dùng (bản chép thành `<tên>-2`): trùng tên thì
 * CLI gộp hai cấu hình làm một, và tắt bản có sẵn sẽ tắt luôn bản chép.
 */
export function importInherited(name: string, config: Loose, taken: string[]): ParsedImport {
  const base = name.replace(/^plugin:/, '')
  return importServers({ [base]: config }, [...taken, slugify(base)])
}

// ---- thử kết nối ----

const TEST_TIMEOUT = 60_000

/** Nối thử tới máy chủ, lấy danh sách tool rồi đóng. Không gọi tool nào. */
export async function testConnector(
  c: Connector,
  getSecret: (name: string) => string | undefined,
  cwd: string,
  baseEnv: NodeJS.ProcessEnv
): Promise<ConnectorTestResult> {
  const started = Date.now()
  const result = (r: Partial<ConnectorTestResult>): ConnectorTestResult => ({ ok: false, server: '', tools: [], error: null, ms: Date.now() - started, ...r })
  let env: Record<string, string>
  try {
    env = connectorEnv([c], getSecret)
  } catch (e) {
    return result({ error: (e as Error).message })
  }
  const client = new Client({ name: 'stag.ai', version: '0.1.0' })
  let stderr = ''
  let transport: StdioClientTransport | StreamableHTTPClientTransport
  if (c.transport === 'stdio') {
    const literal = Object.fromEntries(Object.entries(c.env).flatMap(([k, v]) => ('secret' in v ? [] : [[k, v.value]])))
    const t = new StdioClientTransport({
      command: c.command,
      args: c.args,
      cwd,
      env: { ...(Object.fromEntries(Object.entries(baseEnv).filter(([, v]) => v !== undefined)) as Record<string, string>), ...literal, ...env },
      stderr: 'pipe'
    })
    t.stderr?.on('data', (d: Buffer) => {
      if (stderr.length < 4000) stderr += d.toString()
    })
    transport = t
  } else {
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(c.headers)) headers[k] = 'secret' in v ? env[headerEnvName(c.id, k)] : v.value
    if (c.bearerSecret) headers.Authorization = `Bearer ${env[secretEnvName(c.bearerSecret)]}`
    transport = new StreamableHTTPClientTransport(new URL(c.urlSecret ? env[urlEnvName(c.id)] : c.url), { requestInit: { headers } })
  }
  let timer: NodeJS.Timeout | undefined
  try {
    const work = (async () => {
      await client.connect(transport)
      const tools: ConnectorTestResult['tools'] = []
      let cursor: string | undefined
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined)
        for (const t of page.tools) tools.push({ name: t.name, description: (t.description ?? '').trim().split(/\r?\n/)[0].slice(0, 300) })
        cursor = page.nextCursor
      } while (cursor && tools.length < 500)
      const v = client.getServerVersion()
      return result({ ok: true, server: v ? `${v.name} ${v.version}` : '', tools })
    })()
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(t('connectors.test.timeout', { seconds: TEST_TIMEOUT / 1000 }))), TEST_TIMEOUT)
    })
    return await Promise.race([work, timeout])
  } catch (e) {
    return result({ error: explain(e as Error, stderr) })
  } finally {
    clearTimeout(timer)
    await client.close().catch(() => {})
  }
}

function explain(e: Error, stderr: string): string {
  const msg = e.message || String(e)
  const tail = stderr.trim().split(/\r?\n/).slice(-3).join(' · ')
  if (/\b401\b|unauthorized/i.test(msg)) return t('connectors.test.unauthorized', { message: msg })
  if (/ENOENT/.test(msg)) return t('connectors.test.notFound', { message: msg })
  if (/Connection closed/i.test(msg) && tail) return t('connectors.test.exited', { output: tail })
  return tail ? `${msg} — ${tail}` : msg
}
