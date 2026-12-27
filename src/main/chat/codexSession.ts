// Ô chat Codex: một tiến trình `codex app-server` (JSON-RPC 2.0 qua stdio, experimental, đã kiểm với codex-cli
// 0.162.0, đối chiếu lại schema với 0.177.4) sống suốt phiên. initialize → thread/start | thread/resume → turn/start
// (turn/steer khi đang chạy) / turn/interrupt. Đổi model / effort / quyền giữa phiên: gửi kèm turn/start kế tiếp (Codex
// giữ cho các lượt sau). /compact, /review và skill có yêu cầu riêng, không phải chữ gửi cho model. Thông báo + yêu cầu duyệt của Codex dịch sang ChatItem trong CodexChatModel (codexProtocol.ts).
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import type { ChatCommand, ChatControl, ChatImage, ChatItem, ChatModelInfo } from '@shared/chat'
import type { PermissionMode } from '@shared/types'
import { t } from '@shared/i18n'
import { codexHookTrustArgs, codexThreadPermission } from '../codex'
import { codexAnswer, CodexChatModel, type CodexAsk } from './codexProtocol'
import { ChatSessionBase, type ChatSendOptions, type ChatSessionOptions } from './session'

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

export interface CodexThreadParams {
  cwd: string
  /** Luật phiên của agent (thêm một tin developer, không thay system prompt). */
  developerInstructions: string
  sandbox?: string
  approvalPolicy?: string
  approvalsReviewer?: string
}

export interface CodexChatOptions extends ChatSessionOptions {
  /** Cấu hình `-c` đặt trước lệnh con `app-server` (MCP stag, hook, connector, skill, model…). */
  args: string[]
  thread: CodexThreadParams
  /** Thread id của phiên trước (tiếp tục phiên) — không có = thread mới. */
  resumeId?: string
  /** Chỉ tin cậy hook có lệnh chứa chuỗi này (URL hook của app). */
  hookUrl: string
  /** Biết thread id (để lần sau `thread/resume` / `codex resume`). */
  onSessionId?: (threadId: string) => void
  /** Side chat: thread tạm (không lưu) tách từ `from`; vắng `from` = thread tạm trống. Không có hook của app. */
  side?: { from?: string }
}

/** Hạn chờ một yêu cầu JSON-RPC của app (thread/start có thể chờ máy chủ MCP khởi động). */
const REQUEST_MS = 120_000
/** Hạn chờ app-server chạy thử để lấy hash hook. */
const TRUST_MS = 20_000

const CLIENT_INFO = { name: 'stag', title: 'stag.ai', version: '1' }
const CAPABILITIES = { experimentalApi: true, requestAttestation: false }

/** Hash hook đã lấy (cùng lệnh + tham số → cùng key / hash): không chạy thử lại mỗi phiên. */
const trustCache = new Map<string, Array<{ key: string; hash: string }>>()

/**
 * Hook trong `-c` của app-server không chạy cho tới khi được tin cậy (xem codexHookTrustArgs). Chạy thử một app-server
 * với đúng tham số đó, hỏi `hooks/list`, giữ key + hash của các hook nguồn "sessionFlags" có lệnh gọi về app (`hookUrl`).
 * Chỉ `initialize` + `hooks/list`: không mở thread, không gọi model.
 */
export function codexHookTrust(o: { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; hookUrl: string }): Promise<Array<{ key: string; hash: string }>> {
  const cacheKey = [o.command, o.cwd, ...o.args].join('\0')
  const hit = trustCache.get(cacheKey)
  if (hit) return Promise.resolve(hit)
  return new Promise((resolve, reject) => {
    const proc = spawn(o.command, [...o.args, 'app-server'], { cwd: o.cwd, env: o.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let buf = ''
    let stderr = ''
    let done = false
    const end = (err: Error | null, list?: Array<{ key: string; hash: string }>): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        proc.stdin.end()
      } catch {
        // đã đóng
      }
      proc.kill()
      if (err) reject(err)
      else {
        trustCache.set(cacheKey, list!)
        resolve(list!)
      }
    }
    const timer = setTimeout(() => end(new Error(t('chat.codex.trustTimeout'))), TRUST_MS)
    const send = (o2: unknown): void => {
      proc.stdin.write(JSON.stringify(o2) + '\n')
    }
    proc.stdin.on('error', () => undefined)
    proc.stderr.setEncoding('utf8')
    proc.stderr.on('data', (d: string) => (stderr = (stderr + d).slice(-2000)))
    proc.on('error', (e) => end(e))
    proc.on('exit', (code) =>
      end(new Error(`${t('chat.codex.trustExit', { code: String(code) })}${stderr.trim() ? `: ${stderr.trim().slice(-300)}` : ''}`))
    )
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (d: string) => {
      buf += d
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        let m: Json
        try {
          m = JSON.parse(line) as Json
        } catch {
          continue
        }
        if (m.id === 1) {
          if (m.error) return end(new Error(t('chat.codex.rpcError', { method: 'initialize', error: JSON.stringify(m.error) })))
          send({ jsonrpc: '2.0', method: 'initialized' })
          send({ jsonrpc: '2.0', id: 2, method: 'hooks/list', params: { cwds: [o.cwd] } })
        } else if (m.id === 2) {
          if (m.error || !isObj(m.result)) return end(new Error(t('chat.codex.rpcError', { method: 'hooks/list', error: JSON.stringify(m.error) })))
          const out: Array<{ key: string; hash: string }> = []
          for (const entry of Array.isArray(m.result.data) ? m.result.data : []) {
            if (!isObj(entry)) continue
            for (const h of Array.isArray(entry.hooks) ? entry.hooks : []) {
              if (!isObj(h) || h.source !== 'sessionFlags' || !str(h.command).includes(o.hookUrl)) continue
              if (str(h.key) && str(h.currentHash) && !out.some((x) => x.key === h.key)) out.push({ key: str(h.key), hash: str(h.currentHash) })
            }
          }
          end(null, out)
        }
      }
    })
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: CLIENT_INFO, capabilities: CAPABILITIES } })
  })
}

/** Quyền đổi được giữa phiên (turn/start: sandboxPolicy + approvalPolicy + approvalsReviewer). */
const PERMISSION_MODES: PermissionMode[] = ['default', 'acceptEdits', 'auto', 'plan', 'fullAccess']

/** Lệnh app-server có yêu cầu riêng. Mô tả lấy của chính Codex CLI (như lệnh của Claude, CLI chỉ có tiếng Anh). */
const BUILTIN_COMMANDS: ChatCommand[] = [
  { name: 'compact', description: 'Summarize conversation to prevent hitting the context limit', builtin: true },
  { name: 'review', description: 'Review my current changes and find issues', argumentHint: '[instructions]', builtin: true }
]

/** Ảnh trên đĩa lớn hơn chừng này thì không nạp vào hội thoại. */
const IMAGE_FILE_MAX = 8 * 1024 * 1024
const IMAGE_EXT: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

export interface CodexSkill {
  name: string
  path: string
  description: string
}

/** Lượt gửi cho Codex: tin nhắn, hoặc một lệnh có yêu cầu riêng. */
export type CodexOp = { kind: 'turn'; input: unknown[] } | { kind: 'compact' } | { kind: 'review'; target: Json }

/** Thiết lập cho lượt kế tiếp và các lượt sau (trường của turn/start). */
type Overrides = Json

/** Gộp thiết lập mới vào thiết lập đang chờ. Codex không nhận `sandboxPolicy` cùng `permissions`: bản mới có một thì bỏ cái kia. */
function mergeOverrides(old: Overrides, next: Overrides): Overrides {
  const out = { ...old, ...next }
  if (next.permissions) delete out.sandboxPolicy
  else if (next.sandboxPolicy) delete out.permissions
  return out
}

/**
 * Tin người dùng gõ → việc gửi Codex. `/compact`, `/review [yêu cầu]` thành yêu cầu riêng; `/tên-skill …` thành
 * `$tên-skill …` kèm mục skill (cách app-server gọi skill); `$tên-skill` gõ giữa câu cũng kèm mục skill. Còn lại là chữ.
 */
export function codexOp(text: string, images: ChatImage[] = [], skills: CodexSkill[] = []): CodexOp {
  const m = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim())
  const rest = m?.[2]?.trim() ?? ''
  if (m && !images.length) {
    if (m[1] === 'compact') return { kind: 'compact' }
    if (m[1] === 'review') return { kind: 'review', target: rest ? { type: 'custom', instructions: rest } : { type: 'uncommittedChanges' } }
  }
  const slash = m ? skills.find((s) => s.name === m[1]) : undefined
  const sent = slash ? `$${slash.name}${rest ? ` ${rest}` : ''}` : text
  const named = new Set([...sent.matchAll(/(?:^|\s)\$([\w:.-]+)/g)].map((x) => x[1].replace(/[.:-]+$/, '')))
  const input: unknown[] = images.map((im) => ({ type: 'image', url: `data:${im.mediaType};base64,${im.data}` }))
  input.push({ type: 'text', text: sent, text_elements: [] })
  for (const s of skills) if (named.has(s.name)) input.push({ type: 'skill', name: s.name, path: s.path })
  return { kind: 'turn', input }
}

/** Một trang `model/list` → danh sách model để chọn. */
export function codexModels(data: unknown): Array<ChatModelInfo & { defaultEffort?: string; isDefault?: boolean }> {
  return (Array.isArray(data) ? data : [])
    .filter(isObj)
    .filter((m) => m.hidden !== true && str(m.model))
    .map((m) => {
      const efforts = (Array.isArray(m.supportedReasoningEfforts) ? m.supportedReasoningEfforts : []).map((e) => (isObj(e) ? str(e.reasoningEffort) : str(e))).filter(Boolean)
      return {
        value: str(m.model),
        resolved: str(m.model),
        label: str(m.displayName) || str(m.model),
        ...(str(m.description) ? { description: str(m.description) } : {}),
        ...(efforts.length ? { efforts } : {}),
        ...(str(m.defaultReasoningEffort) ? { defaultEffort: str(m.defaultReasoningEffort) } : {}),
        ...(m.isDefault === true ? { isDefault: true } : {})
      }
    })
}

/** `skills/list` → skill đang bật (trùng tên thì giữ cái đầu). */
export function codexSkills(result: unknown): CodexSkill[] {
  const out: CodexSkill[] = []
  for (const entry of isObj(result) && Array.isArray(result.data) ? result.data : []) {
    for (const s of isObj(entry) && Array.isArray(entry.skills) ? entry.skills : []) {
      if (!isObj(s) || s.enabled === false || !str(s.name) || !str(s.path) || out.some((x) => x.name === s.name)) continue
      const short = isObj(s.interface) ? str(s.interface.shortDescription) : ''
      out.push({ name: str(s.name), path: str(s.path), description: short || str(s.shortDescription) || str(s.description) })
    }
  }
  return out
}

/** Quyền của app ứng với tham số mở thread (ngược của codexThreadPermission). */
export function codexModeOf(p: Pick<CodexThreadParams, 'sandbox' | 'approvalPolicy' | 'approvalsReviewer'>): PermissionMode {
  return (
    PERMISSION_MODES.find((m) => {
      const x = codexThreadPermission(m)
      return x.sandbox === p.sandbox && x.approvalPolicy === p.approvalPolicy && x.approvalsReviewer === p.approvalsReviewer
    }) ?? 'default'
  )
}

/** Tên sandbox trong cấu hình → SandboxPolicy của turn/start (vùng ghi thêm, mạng: theo cấu hình của người dùng). */
function sandboxPolicy(mode: string, config: Json): Json {
  if (mode === 'danger-full-access') return { type: 'dangerFullAccess' }
  if (mode !== 'workspace-write') return { type: 'readOnly', networkAccess: false }
  const w = isObj(config.sandbox_workspace_write) ? config.sandbox_workspace_write : {}
  return {
    type: 'workspaceWrite',
    writableRoots: Array.isArray(w.writable_roots) ? w.writable_roots : [],
    networkAccess: w.network_access === true,
    excludeTmpdirEnvVar: w.exclude_tmpdir_env_var === true,
    excludeSlashTmp: w.exclude_slash_tmp === true
  }
}

const normPath = (p: string): string => p.replace(/^\\\\\?\\/, '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

/**
 * Mức quyền → trường của turn/start. turn/start giữ thiết lập cho các lượt sau nên luôn ghi đủ ba phần (bỏ trống = giữ
 * mức cũ, đang "toàn quyền" mà về "mặc định" thì vẫn toàn quyền). `config` = kết quả config/read.
 */
export function codexTurnPermission(mode: PermissionMode, config: Json, cwd: string): Overrides {
  const p = codexThreadPermission(mode)
  if (p.sandbox) return { sandboxPolicy: sandboxPolicy(p.sandbox, config), approvalPolicy: p.approvalPolicy, approvalsReviewer: p.approvalsReviewer ?? 'user' }
  // Mặc định: theo config.toml. Chỗ người dùng không đặt thì theo mặc định của Codex, nghi ngờ thì chọn mức chặt hơn.
  const reviewer = str(config.approvals_reviewer) || 'user'
  const projects = isObj(config.projects) ? config.projects : {}
  const trust = Object.entries(projects).find(([k]) => normPath(k) === normPath(cwd))?.[1]
  const level = isObj(trust) ? str(trust.trust_level) : ''
  const approvalPolicy = config.approval_policy ?? (level === 'untrusted' ? 'untrusted' : 'on-request')
  if (!str(config.sandbox_mode) && str(config.default_permissions)) return { permissions: str(config.default_permissions), approvalPolicy, approvalsReviewer: reviewer }
  return { sandboxPolicy: sandboxPolicy(str(config.sandbox_mode) || (level === 'trusted' ? 'workspace-write' : 'read-only'), config), approvalPolicy, approvalsReviewer: reviewer }
}

export class CodexChatSession extends ChatSessionBase {
  readonly model = new CodexChatModel()
  private rpcSeq = 0
  private waits = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  /** requestId (thẻ) → yêu cầu của Codex đang chờ trả lời. */
  private asks = new Map<string, CodexAsk>()
  /** Lượt chờ gửi: thread chưa sẵn sàng, hoặc turn/start trước chưa có trả lời. */
  private outbox: Array<{ text: string; images?: ChatImage[] }> = []
  /** Thiết lập chờ gửi kèm turn/start kế tiếp. */
  private overrides: Overrides = {}
  /** Số lần đổi thiết lập đang làm dở: chờ xong mới gửi lượt (không thì lượt đó chạy bằng quyền / model cũ). */
  private controls = 0
  /** Quyền thật của phiên mở ở mức "mặc định" (thread/start báo): dùng khi chuyển về "mặc định". */
  private defaultPermission: Overrides | null = null
  private models: ReturnType<typeof codexModels> = []
  private skills: CodexSkill[] = []
  /** Đang nén / review: lượt này không nhận thêm lời, tin sau chờ nó xong. */
  private solo = false
  private ready = false
  /** app-server đã trả lời initialize (hỏi được config/read) hoặc đã thoát. */
  private onInited: () => void = () => undefined
  private readonly inited = new Promise<void>((resolve) => (this.onInited = resolve))
  private starting = false
  private interruptWanted = false

  constructor(private readonly codex: CodexChatOptions) {
    super(codex)
  }

  start(history: ChatItem[], _sessionId: string, resumed = false): void {
    this.model.patchState({ permissionMode: codexModeOf(this.codex.thread) })
    this.begin(history, this.codex.resumeId, 'starting', !resumed)
    this.model.askPrefix = `${randomUUID().slice(0, 8)}-`
    void this.boot().catch((e: Error) => {
      this.stderr = `${this.stderr}\n${e.message}`.trim()
      this.queue(this.model.addNotice('error', t('chat.codex.startFailed', { message: e.message })))
      if (this.proc && !this.exited) this.kill()
      else this.finish(null)
    })
  }

  send(text: string, opts: ChatSendOptions = {}): void {
    if (this.exited) throw new Error(t('chat.notRunning'))
    // UserInput của app-server chỉ có chữ, ảnh, âm thanh: PDF không gửi được.
    if (opts.docs?.length) throw new Error(t('chat.controlUnsupported'))
    this.outbox.push({ text, images: opts.images })
    this.lastSentAt = Date.now()
    this.queue(this.model.addUser(opts.display ?? text, opts.origin ?? 'user', { from: opts.from, imageData: opts.images }))
    for (const it of this.model.trimImages()) this.queue(it)
    this.model.beginTurn()
    this.stateDirty = true
    this.flushSoon()
    this.pump()
  }

  interrupt(): void {
    // Không có lượt nào đang chạy (và không đang mở phiên): không đánh dấu, lượt sau không bị coi là "đã ngắt".
    if (!this.alive || (this.model.state.phase === 'idle' && !this.starting && !this.solo)) return
    this.model.markInterrupt()
    // Thẻ còn chờ: báo Codex huỷ (không thì lượt treo chờ câu trả lời).
    for (const [requestId, ask] of this.asks) {
      this.respond(ask.rpcId, codexAnswer(ask, 'deny', false))
      this.asks.delete(requestId)
      const next = this.model.resolveAsk(requestId, 'cancelled')
      if (next) this.queue(next)
    }
    if (this.model.leaveWaiting()) this.stateDirty = true
    if (this.model.turnId) this.sendInterrupt()
    else if (this.starting || this.solo) this.interruptWanted = true
    this.flushSoon()
  }

  private sendInterrupt(): void {
    this.interruptWanted = false
    void this.request('turn/interrupt', { threadId: this.model.threadId, turnId: this.model.turnId }).catch(() => undefined)
  }

  /** Đổi model / effort / quyền từ lượt sau; dừng agent con hoặc lệnh chạy nền. */
  override async control(c: ChatControl): Promise<void> {
    // Side chat luôn chỉ đọc.
    if (this.codex.side) throw new Error(t('chat.controlUnsupported'))
    if (this.exited) throw new Error(t('chat.notRunning'))
    if (c.type === 'stopTask') await this.stopTask(c.taskId)
    else {
      this.controls++
      try {
        if (c.type === 'permission') {
          this.overrides = mergeOverrides(this.overrides, await this.permissionOverrides(c.mode))
          if (c.mode !== this.model.state.permissionMode && (this.model.turnId || this.starting)) this.notice('info', t('chat.codex.permissionNextTurn'))
          this.model.patchState({ permissionMode: c.mode })
        } else if (c.type === 'model') await this.setModel(c.model)
        else await this.setEffort(c.effort)
      } finally {
        this.controls--
        this.pump()
      }
    }
    this.stateDirty = true
    this.flushSoon()
  }

  /** '' / 'default' = theo config.toml, không có thì model mặc định của Codex. */
  private async setModel(want: string): Promise<void> {
    const model = want && want !== 'default' ? want : (await this.configValue('model')) || this.models.find((x) => x.isDefault)?.value
    if (!model) throw new Error(t('chat.controlUnsupported'))
    this.overrides.model = model
    const effort = this.model.state.effort
    this.model.patchState({ model })
    // Model mới không có mức suy nghĩ đang dùng: về mức mặc định của nó.
    const m = this.models.find((x) => x.value === model)
    if (effort && m?.efforts && m.defaultEffort && !m.efforts.includes(effort)) this.applyEffort(m.defaultEffort)
  }

  private async setEffort(want: string): Promise<void> {
    if (want && want !== 'default') return this.applyEffort(want)
    const m = this.models.find((x) => x.value === this.model.state.model)
    const own = await this.configValue('model_reasoning_effort')
    const effort = own && (!m?.efforts || m.efforts.includes(own)) ? own : m?.defaultEffort
    if (!effort) throw new Error(t('chat.controlUnsupported'))
    this.applyEffort(effort)
  }

  private applyEffort(effort: string): void {
    this.overrides.effort = effort
    this.model.patchState({ effort })
  }

  private async readConfig(): Promise<Json> {
    await this.inited
    // Bản cũ không có config/read → {}.
    const res = await this.request('config/read', { cwd: this.codex.cwd, includeLayers: true }).catch(() => null)
    return isObj(res) ? res : {}
  }

  /** Giá trị trong file cấu hình của người dùng, bỏ qua cờ `-c` app truyền lúc mở phiên (đó là lựa chọn cũ của agent). */
  private async configValue(key: string): Promise<string> {
    const { layers } = await this.readConfig()
    // Lớp ưu tiên cao đứng trước.
    for (const l of Array.isArray(layers) ? layers : []) {
      if (!isObj(l) || l.disabledReason || !isObj(l.config) || (isObj(l.name) && l.name.type === 'sessionFlags')) continue
      if (str(l.config[key])) return str(l.config[key])
    }
    return ''
  }

  private async permissionOverrides(mode: PermissionMode): Promise<Overrides> {
    if (mode === 'default' && this.defaultPermission) return this.defaultPermission
    const { config } = await this.readConfig()
    return codexTurnPermission(mode, isObj(config) ? config : {}, this.codex.cwd)
  }

  private async stopTask(id: string): Promise<void> {
    const processId = this.model.processOf(id)
    if (processId) {
      await this.request('thread/backgroundTerminals/terminate', { threadId: this.model.threadId, processId })
    } else {
      const turnId = this.model.kidTurn(id)
      if (!turnId) throw new Error(t('chat.controlUnsupported'))
      await this.request('turn/interrupt', { threadId: id, turnId })
    }
    this.model.endTask(id, 'stopped')
  }

  answer(requestId: string, behavior: 'allow' | 'deny', remember = false, updatedInput?: unknown): void {
    const ask = this.asks.get(requestId)
    if (!ask || !this.alive) return
    this.asks.delete(requestId)
    this.respond(ask.rpcId, codexAnswer(ask, behavior, remember, updatedInput))
    const it = this.model.resolveAsk(requestId, behavior === 'allow' ? 'allowed' : 'denied')
    if (it) this.queue(it)
    this.model.leaveWaiting()
    this.stateDirty = true
    this.flushSoon()
  }

  // ---- nội bộ ----

  private async boot(): Promise<void> {
    const o = this.codex
    let trust: Array<{ key: string; hash: string }> = []
    if (!o.side)
      try {
        trust = await codexHookTrust({ command: o.command, args: o.args, cwd: o.cwd, env: o.env, hookUrl: o.hookUrl })
      } catch (e) {
        console.error('[codex-chat] hooks/list', e)
      }
    // Người dùng dừng / xoá agent trong lúc chạy thử hook: không mở app-server nữa.
    if (this.killed || this.exited) return
    if (!trust.length && !o.side) this.queue(this.model.addNotice('warn', t('chat.codex.untrusted')))
    this.spawnProcess([...o.args, ...codexHookTrustArgs(trust), 'app-server'])
    await this.request('initialize', { clientInfo: CLIENT_INFO, capabilities: CAPABILITIES })
    this.notify('initialized')
    this.onInited()
    const params = { ...o.thread }
    let res: unknown
    if (o.side) res = o.side.from ? await this.request('thread/fork', { threadId: o.side.from, ...params, ephemeral: true, excludeTurns: true }) : await this.request('thread/start', { ...params, ephemeral: true })
    else if (o.resumeId) {
      try {
        res = await this.request('thread/resume', { threadId: o.resumeId, ...params, excludeTurns: true })
      } catch (e) {
        this.queue(this.model.addNotice('warn', t('chat.codex.resumeFailed', { id: o.resumeId, message: (e as Error).message })))
      }
    }
    const fresh = !res
    res ??= await this.request('thread/start', params)
    const r = isObj(res) ? res : {}
    const thread = isObj(r.thread) ? r.thread : {}
    const threadId = str(thread.id)
    if (!threadId) throw new Error(t('chat.codex.noThread'))
    this.model.threadId = threadId
    // Người dùng có thể đã đổi model / effort lúc phiên đang mở: giữ lựa chọn đó.
    this.model.patchState({
      sessionId: threadId,
      ...(str(r.model) && !this.overrides.model ? { model: str(r.model) } : {}),
      ...(str(r.reasoningEffort) && !this.overrides.effort ? { effort: str(r.reasoningEffort) } : {})
    })
    if (fresh && codexModeOf(o.thread) === 'default' && isObj(r.sandbox) && r.approvalPolicy)
      this.defaultPermission = { sandboxPolicy: r.sandbox, approvalPolicy: r.approvalPolicy, approvalsReviewer: str(r.approvalsReviewer) || 'user' }
    if (this.model.state.phase === 'starting') this.model.setPhase('idle')
    this.stateDirty = true
    this.ready = true
    this.codex.onSessionId?.(threadId)
    this.flushSoon()
    this.setCatalog({ commands: BUILTIN_COMMANDS, permissionModes: PERMISSION_MODES, canStopTask: true })
    // Phiên bị đóng giữa chừng: yêu cầu bị huỷ, không phải lỗi.
    void this.loadModels().catch((e) => !this.exited && console.error('[codex-chat] model/list', e))
    void this.loadSkills().catch((e) => !this.exited && console.error('[codex-chat] skills/list', e))
    this.pump()
  }

  private async loadModels(): Promise<void> {
    const list: typeof this.models = []
    let cursor: string | undefined
    // Danh sách chia trang; chặn vòng lặp nếu con trỏ không bao giờ hết.
    for (let page = 0; page < 10; page++) {
      const res = await this.request('model/list', cursor ? { cursor } : {})
      if (!isObj(res)) break
      list.push(...codexModels(res.data))
      cursor = str(res.nextCursor) || undefined
      if (!cursor) break
    }
    this.models = list
    if (list.length) this.setCatalog({ ...this.catalog, models: list.map(({ defaultEffort: _e, isDefault: _d, ...m }) => m) })
  }

  private async loadSkills(): Promise<void> {
    this.skills = codexSkills(await this.request('skills/list', { cwds: [this.codex.cwd] }))
    const own = new Set(BUILTIN_COMMANDS.map((c) => c.name))
    this.setCatalog({ ...this.catalog, commands: [...BUILTIN_COMMANDS, ...this.skills.filter((s) => !own.has(s.name)).map((s) => ({ name: s.name, description: s.description }))] })
  }

  /** Gửi lượt kế tiếp: thread sẵn sàng và không có turn/start nào đang chờ trả lời. */
  private pump(): void {
    if (!this.ready || this.starting || this.controls || this.solo || this.exited || !this.outbox.length) return
    const next = this.outbox[0]
    const op = codexOp(next.text, next.images, this.skills)
    const threadId = this.model.threadId
    const turnId = this.model.turnId
    // Nén / review không chen vào lượt đang chạy được: chờ lượt đó xong. Vừa đổi quyền cũng chờ: tin thêm vào lượt đang chạy
    // (steer) sẽ chạy bằng quyền cũ.
    if (turnId && (op.kind !== 'turn' || this.overrides.approvalPolicy)) return
    this.outbox.shift()
    this.starting = true
    if (!turnId) this.model.beginTurn()
    this.stateDirty = true
    const sent = this.overrides
    let req: Promise<unknown>
    // Lượt đang chạy: thêm vào lượt đó (steer), như gõ thêm khi Codex đang làm trong TUI.
    if (op.kind === 'turn' && turnId) req = this.request('turn/steer', { threadId, input: op.input, expectedTurnId: turnId })
    else {
      this.overrides = {}
      if (op.kind === 'turn') req = this.request('turn/start', { threadId, input: op.input, ...sent })
      else {
        this.solo = true
        this.model.manualCompact = op.kind === 'compact'
        // Hai yêu cầu này không nhận thiết lập: áp thiết lập đang chờ trước (lỗi thì không chạy, tránh chạy bằng quyền cũ).
        const settled = Object.keys(sent).length ? this.request('thread/settings/update', { threadId, ...sent }) : Promise.resolve()
        req = settled.then(() => (op.kind === 'compact' ? this.request('thread/compact/start', { threadId }) : this.request('review/start', { threadId, target: op.target })))
      }
    }
    req
      .then((res) => {
        const r = isObj(res) ? res : {}
        const id = isObj(r.turn) ? str(r.turn.id) : str(r.turnId)
        // Lượt hỏng ngay: cả turn/completed tới cùng một khối stdout, xử lý trước khi promise này chạy.
        if (id && id !== this.model.doneTurn) this.model.turnId = id
      })
      .catch((e: Error) => {
        if (turnId) {
          // Lượt vừa xong trước khi kịp steer: gửi thành lượt mới.
          if (this.model.turnId === turnId) this.model.turnId = undefined
          this.outbox.unshift(next)
          return
        }
        this.overrides = mergeOverrides(sent, this.overrides)
        this.solo = false
        this.model.manualCompact = false
        this.queue(this.model.addNotice('error', t('chat.codex.turnRejected', { message: e.message })))
        if (!this.outbox.length && this.model.state.phase === 'busy') this.model.abortTurn()
        this.stateDirty = true
        this.flushSoon()
      })
      .finally(() => {
        this.starting = false
        if (this.interruptWanted && this.model.turnId) this.sendInterrupt()
        this.pump()
      })
  }

  private request(method: string, params: unknown): Promise<unknown> {
    if (!this.proc || this.exited) return Promise.reject(new Error(t('chat.codex.stopped')))
    const id = ++this.rpcSeq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waits.delete(id)
        reject(new Error(t('chat.codex.timeout', { method })))
      }, REQUEST_MS)
      this.waits.set(id, { resolve, reject, timer })
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  private notify(method: string, params?: unknown): void {
    this.write({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) })
  }

  private respond(id: number | string, result: unknown): void {
    this.write({ jsonrpc: '2.0', id, result })
  }

  protected onLine(ev: unknown): void {
    if (!isObj(ev)) return
    // Câu trả lời cho yêu cầu của app.
    if (ev.id !== undefined && ev.id !== null && !ev.method) {
      const w = this.waits.get(ev.id as number)
      if (!w) return
      this.waits.delete(ev.id as number)
      clearTimeout(w.timer)
      if (ev.error) {
        const err = isObj(ev.error) ? ev.error : {}
        w.reject(new Error(str(err.message) || JSON.stringify(ev.error)))
      } else w.resolve(ev.result)
      return
    }
    const method = str(ev.method)
    const params = isObj(ev.params) ? ev.params : {}
    const main = !str(params.threadId) || str(params.threadId) === this.model.threadId
    const r = this.model.ingestCodex(ev)
    for (const it of r.changed) this.queue(it)
    if (r.stateChanged) this.stateDirty = true
    if (r.codexAsk) this.asks.set(r.codexAsk.item.requestId, r.codexAsk)
    if (r.reply) this.write({ jsonrpc: '2.0', id: r.reply.rpcId, ...(r.reply.error ? { error: { code: -32601, message: r.reply.error } } : { result: r.reply.result }) })
    // Codex tự đóng yêu cầu (serverRequest/resolved) hoặc hết lượt: bỏ thẻ khỏi danh sách chờ trả lời.
    for (const id of this.asks.keys()) {
      const cur = this.model.items.find((i) => i.kind === 'ask' && i.requestId === id)
      if (cur?.kind === 'ask' && cur.state !== 'pending') this.asks.delete(id)
    }
    switch (method) {
      case 'turn/started':
        // Nén không trả về id lượt: tới đây mới biết để ngắt.
        if (main && this.interruptWanted && !this.starting) this.sendInterrupt()
        break
      case 'turn/completed':
        if (!main) break
        this.solo = false
        this.interruptWanted = false
        if (this.model.openCommands.length) void this.findBackground()
        this.pump()
        break
      case 'thread/settings/updated': {
        // Thiết lập thật của thread; lựa chọn chưa gửi của người dùng thì giữ.
        const s = isObj(params.threadSettings) ? params.threadSettings : {}
        if (!main) break
        this.model.patchState({
          ...(str(s.model) && !this.overrides.model ? { model: str(s.model) } : {}),
          ...(str(s.effort) && !this.overrides.effort ? { effort: str(s.effort) } : {})
        })
        this.stateDirty = true
        break
      }
      case 'skills/changed':
        void this.loadSkills().catch(() => undefined)
        break
      case 'item/completed':
        if (main && isObj(params.item)) void this.loadItemImage(params.item)
        break
    }
  }

  /** Hết lượt mà còn lệnh chưa xong: hỏi Codex lệnh nào đang chạy nền. */
  private async findBackground(): Promise<void> {
    const asked = this.model.openCommands
    const res = await this.request('thread/backgroundTerminals/list', { threadId: this.model.threadId }).catch(() => null)
    const data = isObj(res) && Array.isArray(res.data) ? res.data.filter(isObj) : []
    for (const it of this.model.syncBackground(asked, new Set(data.map((d) => str(d.itemId))))) this.queue(it)
    this.stateDirty = true
    this.flushSoon()
  }

  /** Ảnh agent xem (view_image) hoặc vừa tạo mà app-server chỉ báo đường dẫn: đọc từ đĩa để hiện trong thẻ. */
  private async loadItemImage(item: Json): Promise<void> {
    const file = item.type === 'imageView' ? str(item.path) : item.type === 'imageGeneration' && !str(item.result) ? str(item.savedPath) : ''
    const mediaType = IMAGE_EXT[file.split('.').pop()?.toLowerCase() ?? '']
    if (!file || !mediaType) return
    try {
      if ((await fs.stat(file)).size > IMAGE_FILE_MAX) return
      const data = (await fs.readFile(file)).toString('base64')
      if (this.exited) return
      for (const it of this.model.attachImages(str(item.id), [{ mediaType, data }])) this.queue(it)
      this.flushSoon()
    } catch {
      // file đã xoá / không đọc được: thẻ vẫn còn đường dẫn
    }
  }

  protected override finish(code: number | null): void {
    for (const w of this.waits.values()) {
      clearTimeout(w.timer)
      w.reject(new Error(t('chat.codex.stopped')))
    }
    this.waits.clear()
    this.onInited()
    super.finish(code)
  }
}
