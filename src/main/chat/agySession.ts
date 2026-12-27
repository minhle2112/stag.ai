// Ô chat Antigravity: một tiến trình `agy acp` (Agent Client Protocol v1, JSON-RPC 2.0 qua stdio, đã kiểm với agy 1.6.4) sống
// suốt phiên. initialize → session/new | session/resume → session/set_config_option (model, mức suy nghĩ, quyền) →
// session/prompt / session/cancel. Luật phiên, máy chủ MCP và hook của app đi qua home riêng của phiên (AgyHomes): acp đọc
// chúng như CLI, nhưng bỏ qua --settings nên hỏi quyền cả tool của app → app tự trả lời. Cập nhật của agy dịch sang ChatItem
// trong AgyChatModel (agyProtocol.ts).
import { randomUUID } from 'node:crypto'
import type { ChatControl, ChatDoc, ChatImage, ChatItem } from '@shared/chat'
import type { PermissionMode } from '@shared/types'
import { t } from '@shared/i18n'
import { agyMcpCall, agyTranscriptFile, nearestAgyEffort } from '../antigravity'
import { agyLastContext } from './agyHistory'
import { agyCard, AgyChatModel, agyCommands, agyConfig, agyModelId, agyModels, agyModeOf, agySlash, isStagCall, permissionOfAgy, rememberKey, type AgyConfig, type AgyTurnEnd } from './agyProtocol'
import { ChatSessionBase, type ChatSendOptions, type ChatSessionOptions } from './session'

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

export interface AgyChatOptions extends ChatSessionOptions {
  /** Tham số người dùng thêm, đặt sau `acp` (đã lọc cờ acp không nhận, xem agyAcpUserArgs). */
  args: string[]
  permissionMode: PermissionMode
  /** '' = theo cài đặt agy của người dùng. */
  model: string
  effort: string
  /** conversationId của phiên trước (tiếp tục phiên). */
  resumeId?: string
  /** Mức của một tool MCP: 'allow' = trả lời thay người dùng, 'deny' = từ chối, 'ask' / vắng = hiện thẻ. */
  toolPolicy?: (server: string, tool: string) => 'allow' | 'ask' | 'deny' | undefined
  /** Side chat: nhánh tách từ `from` (vắng = phiên trống), chỉ dùng được tool `allows` cho phép và không bao giờ hỏi. */
  side?: { from?: string; allows: (tool: string) => boolean }
}

/** Cờ `agy acp --help` (1.6.4) nhận mà không phá home riêng của phiên. true = có giá trị đi kèm. */
const ACP_FLAGS: Record<string, boolean> = { 'add-dir': true, agent: true, sandbox: false, 'disable-telemetry': false, disable_telemetry: false }

/**
 * Tham số thêm của người dùng → phần `agy acp` nhận được (acp không có --settings, --mode, --model…; cờ lạ làm acp thoát
 * ngay). `--dangerously-skip-permissions` cũng bỏ: mức quyền của agent quyết định, không phải một cờ bị quên.
 */
export function agyAcpUserArgs(args: string[]): { args: string[]; dropped: string[] } {
  const keep: string[] = []
  const dropped: string[] = []
  for (let i = 0; i < args.length; i++) {
    const m = /^--?([\w-]+)(=[\s\S]*)?$/.exec(args[i])
    const takes = m && Object.hasOwn(ACP_FLAGS, m[1]) ? ACP_FLAGS[m[1]] : undefined
    const next = i + 1 < args.length && !args[i + 1].startsWith('-') ? args[i + 1] : undefined
    if (takes === undefined) dropped.push(args[i])
    else if (m![2] || !takes) keep.push(args[i])
    else if (next !== undefined) {
      keep.push(args[i], next)
      i++
    } else dropped.push(args[i])
  }
  return { args: keep, dropped }
}

/** Hạn chờ một yêu cầu (session/new chờ máy chủ MCP khởi động). session/prompt không có hạn: lượt có thể chạy hàng giờ. */
const REQUEST_MS = 120_000

/** Mức quyền hiện trong ô soạn. */
const PERMISSION_MODES: PermissionMode[] = ['default', 'acceptEdits', 'auto', 'plan', 'fullAccess']

export class AgyRpcError extends Error {
  constructor(
    message: string,
    readonly code?: number
  ) {
    super(message)
  }
}

/** Chưa đăng nhập: mã auth_required của ACP (-32000), hoặc câu báo của agy. */
export function isAgyAuthError(e: unknown): boolean {
  if (e instanceof AgyRpcError && e.code === -32000) return true
  return /auth_required|authentication required|not (?:signed|logged) in\b|please sign in/i.test(e instanceof Error ? e.message : '')
}

interface Outgoing {
  /** Thứ tự người dùng gửi. */
  seq: number
  text: string
  images?: ChatImage[]
  docs?: ChatDoc[]
}

export class AgyChatSession extends ChatSessionBase {
  readonly model = new AgyChatModel()
  private rpcSeq = 0
  private waits = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: ReturnType<typeof setTimeout> }>()
  /** requestId (thẻ) → yêu cầu xin quyền đang chờ. */
  private asks = new Map<string, { rpcId: number | string; options: Json[]; key: string }>()
  /** Điều người dùng đã chọn "luôn cho phép" (xem rememberKey). Chỉ trong phiên này. */
  private remembered = new Set<string>()
  private outbox: Outgoing[] = []
  private sendSeq = 0
  /** session/prompt chưa có kết quả. Gửi thêm giữa lượt thì agy đóng yêu cầu cũ ngay và làm tiếp cả hai: hết lượt = không còn yêu cầu nào. */
  private prompts = 0
  /** Lượt này không nhận thêm tin (đang nén, lệnh chạy tại chỗ, đang huỷ, agy vừa từ chối tin gửi giữa lượt). */
  private solo = false
  /** Số việc đang đổi thiết lập: chờ xong mới gửi lượt, không thì lượt đó chạy bằng quyền / model cũ. */
  private controls = 0
  /** Các việc đó chạy lần lượt: chạy chồng nhau thì việc bấm trước có thể xong sau và đè lên lựa chọn cuối của người dùng. */
  private chain: Promise<unknown> = Promise.resolve()
  private ready = false
  private failed = false
  private onBooted: () => void = () => undefined
  /** Mở phiên xong (hoặc tiến trình đã thoát). */
  private readonly booted = new Promise<void>((r) => (this.onBooted = r))
  private config: AgyConfig | null = null
  /** Thiết lập agy tự chọn lúc mở phiên = cài đặt của người dùng; "mặc định" là quay về đây. */
  private own: AgyConfig | null = null
  /** Toàn quyền: trả lời "cho phép" mọi yêu cầu. Khoá phạm vi vẫn giữ vì đi qua hook. */
  private full = false
  private takesDocs = true
  private folders: string[] = []

  constructor(private readonly agy: AgyChatOptions) {
    super(agy)
  }

  start(history: ChatItem[], _sessionId: string, resumed = false): void {
    this.begin(history, this.agy.resumeId, 'starting', !resumed)
    this.model.patchState({ permissionMode: this.agy.permissionMode })
    this.model.askPrefix = `${randomUUID().slice(0, 8)}-`
    this.spawnProcess(['acp', ...this.agy.args])
    void this.boot().catch((e: Error) => {
      if (this.exited) return
      this.fail(e)
      this.kill()
    })
  }

  send(text: string, opts: ChatSendOptions = {}): void {
    if (this.exited) throw new Error(t('chat.notRunning'))
    if (opts.docs?.length && !this.takesDocs) throw new Error(t('chat.controlUnsupported'))
    this.outbox.push({ seq: ++this.sendSeq, text, images: opts.images, docs: opts.docs })
    this.lastSentAt = Date.now()
    this.queue(this.model.addUser(opts.display ?? text, opts.origin ?? 'user', { from: opts.from, imageData: opts.images, docs: opts.docs?.map((d) => d.name) }))
    this.model.beginTurn()
    this.touch()
    this.pump()
  }

  interrupt(): void {
    // Không có lượt nào: không gửi gì (lượt sau không bị huỷ oan).
    if (!this.alive || !this.model.inTurn) return
    for (const [requestId, ask] of this.asks) {
      this.respond(ask.rpcId, { outcome: { outcome: 'cancelled' } })
      const it = this.model.resolveAsk(requestId, 'cancelled')
      if (it) this.queue(it)
    }
    this.asks.clear()
    this.model.leaveWaiting()
    if (this.prompts) {
      // agy từ chối tin gửi trong lúc đang huỷ: để dành tới khi lượt này đóng.
      this.solo = true
      this.notify('session/cancel', { sessionId: this.model.state.sessionId })
    } else {
      // Phiên chưa mở xong: chưa có gì để huỷ bên agy, bỏ tin đang chờ là đủ.
      this.outbox = []
      this.endTurn({ stopReason: 'cancelled', usedModel: false })
    }
    this.touch()
  }

  answer(requestId: string, behavior: 'allow' | 'deny', remember = false): void {
    const ask = this.asks.get(requestId)
    if (!ask || !this.alive) return
    this.asks.delete(requestId)
    if (behavior === 'allow' && remember) this.remembered.add(ask.key)
    this.respondAsk(ask.rpcId, ask.options, behavior)
    const it = this.model.resolveAsk(requestId, behavior === 'allow' ? 'allowed' : 'denied')
    if (it) this.queue(it)
    this.model.leaveWaiting()
    this.touch()
    // Tin gõ lúc thẻ còn chờ: agy không nhận khi đang hỏi quyền.
    this.pump()
  }

  override async control(c: ChatControl): Promise<void> {
    if (c.type === 'stopTask' || this.agy.side) throw new Error(t('chat.controlUnsupported'))
    // Rời toàn quyền: thôi tự trả lời ngay, không đợi tới lượt mình.
    if (c.type === 'permission' && c.mode !== 'fullAccess') this.dropFull()
    await this.queued(async () => {
      if (c.type === 'model') await this.setModel(c.model)
      else if (c.type === 'effort') await this.setEffort(c.effort)
      else await this.setPermission(c.mode)
    })
  }

  private async queued(run: () => Promise<void>): Promise<void> {
    this.controls++
    const mine = this.chain.then(async () => {
      await this.booted
      if (!this.alive) throw new Error(t('chat.notRunning'))
      await run()
    })
    this.chain = mine.catch(() => undefined)
    try {
      await mine
    } finally {
      this.controls--
      this.pump()
    }
  }

  /** Mở lại chính phiên này kèm thư mục thêm (agy giữ nguyên model, quyền). Giữa lượt thì agy huỷ lượt đang chạy, nên phải chờ. */
  override async addFolder(dir: string): Promise<void> {
    if (this.folders.includes(dir)) return
    if (!this.ready || !this.alive) throw new Error(t('chat.notRunning'))
    if (this.model.inTurn) throw new Error(t('chat.agy.folderBusy'))
    await this.queued(async () => {
      const folders = [...new Set([...this.folders, dir])]
      await this.request('session/resume', { ...this.sessionParams(folders), sessionId: this.model.state.sessionId })
      this.folders = folders
    })
  }

  // ---------- thiết lập ----------

  /** '' / 'default' = model trong cài đặt agy của người dùng. */
  private async setModel(want: string): Promise<void> {
    const own = !want || want === 'default'
    const id = own ? { model: this.own?.model ?? '', effort: this.own?.effort ?? '' } : agyModelId(want, this.config?.models.map((m) => m.id) ?? [])
    if (!id.model) throw new Error(t('chat.controlUnsupported'))
    await this.setOption('model', id.model)
    const effort = this.fitEffort(id.effort)
    if (effort && this.config?.effort !== effort) await this.setOption('thought_level', effort)
  }

  /** Mức gần nhất model đang dùng nhận (như fitAgyEffort của ô CLI); '' = model không có mức nào. */
  private fitEffort(effort: string): string {
    if (!this.config) return effort
    return this.config.efforts.length ? nearestAgyEffort(effort, this.config.efforts) : ''
  }

  private async setEffort(want: string): Promise<void> {
    const effort = want && want !== 'default' ? want : (this.own?.effort ?? '')
    if (!effort) throw new Error(t('chat.controlUnsupported'))
    await this.setOption('thought_level', effort)
  }

  private dropFull(): void {
    if (!this.full) return
    this.full = false
    this.showConfig()
  }

  /** 'default' = chế độ trong cài đặt agy của người dùng. */
  private async setPermission(mode: PermissionMode): Promise<void> {
    const want = mode === 'default' ? this.own?.mode || 'default' : agyModeOf(mode)
    if (mode !== 'fullAccess') this.dropFull()
    if (this.config?.mode !== want) await this.setOption('mode', want)
    // agy có thể nhận yêu cầu mà không đổi (chế độ Auto không dùng được trên máy này…).
    if (this.config?.mode !== want) throw new Error(t('chat.agy.modeUnavailable', { mode: want, now: this.config?.mode ?? '' }))
    if (mode === 'fullAccess') this.full = true
    this.showConfig()
  }

  private async setOption(configId: string, value: string): Promise<void> {
    const res = await this.request('session/set_config_option', { sessionId: this.model.state.sessionId, configId, value })
    this.applyConfig(isObj(res) ? res.configOptions : null)
  }

  private applyConfig(options: unknown): void {
    const next = agyConfig(options)
    if (!next) return
    this.config = next
    this.showConfig()
  }

  private showConfig(): void {
    const c = this.config
    if (!c) return
    // Đang toàn quyền mà agy tự sang Plan (lệnh /plan): hiện đúng Plan; về lại "default" thì vẫn là toàn quyền.
    const mode = this.full && c.mode === 'default' ? 'fullAccess' : permissionOfAgy(c.mode)
    this.model.patchState({ model: c.model, effort: c.effort, ...(mode ? { permissionMode: mode } : {}) })
    this.touch()
  }

  // ---------- mở phiên ----------

  /** Thư mục thêm lúc này thay cho danh sách cũ nên gửi kèm cả `--add-dir` của dòng lệnh. */
  private sessionParams(folders: string[] = this.folders): Json {
    const cli = this.agy.args.flatMap((a, i, all) => (/^--?add-dir$/.test(a) && all[i + 1] ? [all[i + 1]] : /^--?add-dir=/.test(a) ? [a.slice(a.indexOf('=') + 1)] : []))
    const dirs = folders.length ? [...cli, ...folders] : []
    return { cwd: this.agy.cwd, mcpServers: [], ...(dirs.length ? { additionalDirectories: dirs } : {}) }
  }

  private async boot(): Promise<void> {
    const init = await this.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'stag', title: 'stag.ai', version: '1' }
    })
    const caps = isObj(init) && isObj(init.agentCapabilities) && isObj(init.agentCapabilities.promptCapabilities) ? init.agentCapabilities.promptCapabilities : {}
    this.takesDocs = caps.embeddedContext === true
    const opened = this.agy.resumeId ? await this.reopen(this.agy.resumeId) : null
    const from = this.agy.side?.from
    const res = opened ?? (await (from ? this.request('session/fork', { ...this.sessionParams(), sessionId: from }) : this.request('session/new', this.sessionParams())))
    const r = isObj(res) ? res : {}
    const id = str(r.sessionId) || (opened ? this.agy.resumeId! : '')
    if (!id) throw new Error(t('chat.agy.noSession'))
    this.model.patchState({ sessionId: id })
    this.agy.onSessionId?.(id)
    this.config = this.own = agyConfig(r.configOptions)
    await this.applyChoices()
    this.showConfig()
    if (opened) await this.restoreContext(id)
    const modes = this.config?.modes ?? []
    this.setCatalog({
      ...(this.catalog?.commands ? { commands: this.catalog.commands } : {}),
      ...(this.config?.models.length ? { models: agyModels(this.config, isObj(r.models) ? r.models.availableModels : null) } : {}),
      permissionModes: PERMISSION_MODES.filter((m) => m === 'default' || modes.includes(agyModeOf(m))),
      canAddFolder: true
    })
    this.ready = true
    if (this.model.state.phase === 'starting') this.model.setPhase('idle')
    this.touch()
    this.onBooted()
    this.pump()
  }

  /** Tiếp tục phiên cũ: session/resume (không phát lại hội thoại); agy cũ không có thì session/load. null = mở phiên mới. */
  private async reopen(id: string): Promise<unknown> {
    const params = { ...this.sessionParams(), sessionId: id }
    try {
      return await this.request('session/resume', params)
    } catch (e) {
      if (isAgyAuthError(e) || this.exited) throw e
    }
    this.model.replaying = true
    try {
      return await this.request('session/load', params)
    } catch (e) {
      if (isAgyAuthError(e) || this.exited) throw e
      this.queue(this.model.addNotice('warn', t('chat.agy.resumeFailed', { id, message: (e as Error).message })))
      this.flushSoon()
      return null
    } finally {
      this.model.replaying = false
    }
  }

  /** Model, mức suy nghĩ, quyền của agent. Phiên tiếp tục cũng mở bằng cài đặt chung của người dùng nên phải đặt lại. */
  private async applyChoices(): Promise<void> {
    const o = this.agy
    const attempt = async (value: string, run: () => Promise<void>): Promise<void> => {
      try {
        await run()
      } catch (e) {
        if (this.exited || isAgyAuthError(e)) throw e
        this.queue(this.model.addNotice('warn', t('chat.agy.settingFailed', { value, message: (e as Error).message })))
      }
    }
    if (o.model && o.model !== 'default') await attempt(o.model, () => this.setModel(o.model))
    // Mức chọn riêng thắng mức nằm trong tên model. Mức có thể đến từ cấp app / workspace, chọn cho model khác: lấy mức gần nhất.
    const effort = o.effort && o.effort !== 'default' ? this.fitEffort(o.effort) : ''
    if (effort && this.config?.effort !== effort) await attempt(o.effort, () => this.setEffort(effort))
    if (o.permissionMode !== 'default') await attempt(o.permissionMode, () => this.setPermission(o.permissionMode))
  }

  /** acp chỉ báo context từ lượt đầu tiên: lấy số cuối trong nhật ký để ô không trống. */
  private async restoreContext(id: string): Promise<void> {
    if (this.model.state.contextUsed) return
    const c = await agyLastContext(agyTranscriptFile(id, this.agy.env))
    if (c) this.model.setContext(c.used, c.size)
  }

  private fail(e: unknown): void {
    this.failed = true
    this.queue(this.model.addNotice('error', isAgyAuthError(e) ? t('chat.agy.signedOut') : t('chat.agy.startFailed', { message: (e as Error).message })))
  }

  // ---------- gửi lượt ----------

  private pump(): void {
    if (!this.ready || this.exited || this.controls) return
    while (this.outbox.length) {
      const next = this.outbox[0]
      const midTurn = this.prompts > 0
      const slash = agySlash(next.text)
      // Giữa lượt, tin gửi thêm được ghép vào lượt đang chạy (như gõ thêm trong TUI). Lệnh `/` thì chờ: ghép vào giữa lượt
      // agy coi nó là chữ. Đang hỏi quyền thì agy từ chối nhận.
      if (midTurn && (this.solo || slash || this.asks.size)) return
      this.outbox.shift()
      if (!midTurn) {
        this.model.openTurn(next.text)
        this.solo = slash === 'compact' || slash === 'usage'
      }
      this.prompt(next, midTurn)
    }
    this.touch()
  }

  private prompt(o: Outgoing, midTurn: boolean): void {
    this.prompts++
    const prompt: unknown[] = []
    for (const d of o.docs ?? []) prompt.push({ type: 'resource', resource: { uri: `file:///${encodeURIComponent(d.name)}`, mimeType: d.mediaType, blob: d.data } })
    for (const im of o.images ?? []) prompt.push({ type: 'image', mimeType: im.mediaType, data: im.data })
    if (o.text || !prompt.length) prompt.push({ type: 'text', text: o.text })
    void this.request('session/prompt', { sessionId: this.model.state.sessionId, prompt }, 0).then(
      (res) => {
        this.prompts--
        // Còn yêu cầu khác: tin gửi thêm đã thay chỗ yêu cầu này, lượt vẫn chạy.
        if (this.prompts || this.exited) return
        const r = isObj(res) ? res : {}
        this.endTurn({ stopReason: str(r.stopReason) || 'end_turn', usedModel: isObj(r.usage) })
        this.pump()
      },
      (e: Error) => {
        this.prompts--
        if (this.exited) return
        if (midTurn) {
          // agy không nhận tin giữa lượt lúc này (vừa hỏi quyền, vừa hết lượt): để dành cho lượt sau, đúng thứ tự đã gửi. Mỗi
          // lượt chỉ thử một lần (solo), và tin đầu hàng mở lượt mới nên không lặp mãi.
          this.outbox = [...this.outbox, o].sort((a, b) => a.seq - b.seq)
          if (this.prompts) this.solo = true
          else this.endTurn({ stopReason: 'end_turn', usedModel: true })
          this.pump()
          return
        }
        if (this.prompts) {
          this.queue(this.model.addNotice('error', t('chat.agy.turnFailed', { message: e.message })))
          this.touch()
          return
        }
        this.queue(this.model.addNotice('error', isAgyAuthError(e) ? t('chat.agy.signedOut') : t('chat.agy.turnFailed', { message: e.message })))
        this.endTurn({ stopReason: 'error', usedModel: true })
        this.pump()
      }
    )
  }

  private endTurn(end: AgyTurnEnd): void {
    this.solo = false
    this.asks.clear()
    for (const it of this.model.endTurn(end).changed) this.queue(it)
    if (end.stopReason === 'max_tokens' || end.stopReason === 'max_turn_requests' || end.stopReason === 'refusal')
      this.queue(this.model.addNotice('warn', t('chat.agy.stoppedEarly', { reason: end.stopReason })))
    // Tin còn chờ sẽ đi ngay (pump gọi sau): ô vẫn bận.
    if (this.outbox.length) this.model.beginTurn()
    this.touch()
  }

  // ---------- xin quyền ----------

  private onPermission(rpcId: number | string, params: Json): void {
    const call = isObj(params.toolCall) ? params.toolCall : {}
    const options = (Array.isArray(params.options) ? params.options : []).filter(isObj)
    const name = str(call.name)
    const args = isObj(call.args) ? call.args : call.rawInput
    const card = name ? agyCard(name, args) : { name: str(call.title) || 'tool', input: isObj(args) ? args : {} }
    const key = rememberKey(card, this.agy.cwd)
    const auto = this.agy.side ? (this.agy.side.allows(card.name) ? 'allow' : 'deny') : isStagCall(name, args) ? 'allow' : this.autoAnswer(agyMcpCall(name, args), key)
    if (auto) {
      this.respondAsk(rpcId, options, auto)
      return
    }
    const item = this.model.addAsk(rpcId, str(call.toolCallId), card)
    this.asks.set(item.requestId, { rpcId, options, key })
    this.queue(item)
    this.touch()
  }

  /** null = hỏi người dùng. */
  private autoAnswer(mcp: { server: string; tool: string } | undefined, key: string): 'allow' | 'deny' | null {
    const policy = mcp ? this.agy.toolPolicy?.(mcp.server, mcp.tool) : undefined
    if (policy === 'deny' || policy === 'allow') return policy
    if (this.full && this.config?.mode === 'default') return 'allow'
    return this.remembered.has(key) ? 'allow' : null
  }

  private respondAsk(rpcId: number | string, options: Json[], behavior: 'allow' | 'deny'): void {
    const want = behavior === 'allow' ? 'allow' : 'reject'
    // Chỉ chọn loại "một lần": "luôn" của agy có thể ghi vào cài đặt của người dùng.
    const pick = options.find((o) => o.kind === `${want}_once`)
    this.respond(rpcId, { outcome: pick ? { outcome: 'selected', optionId: pick.optionId } : { outcome: 'cancelled' } })
  }

  // ---------- JSON-RPC ----------

  private touch(): void {
    this.stateDirty = true
    this.flushSoon()
  }

  private request(method: string, params: unknown, ms = REQUEST_MS): Promise<unknown> {
    if (!this.proc || this.exited) return Promise.reject(new Error(t('chat.agy.stopped')))
    const id = ++this.rpcSeq
    return new Promise((resolve, reject) => {
      const timer = ms
        ? setTimeout(() => {
            this.waits.delete(id)
            reject(new Error(t('chat.agy.timeout', { method })))
          }, ms)
        : undefined
      this.waits.set(id, { resolve, reject, timer })
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  private notify(method: string, params: unknown): void {
    this.write({ jsonrpc: '2.0', method, params })
  }

  private respond(id: number | string, result: unknown): void {
    this.write({ jsonrpc: '2.0', id, result })
  }

  protected onLine(ev: unknown): void {
    if (!isObj(ev)) return
    const hasId = ev.id !== undefined && ev.id !== null
    if (hasId && !ev.method) {
      const w = this.waits.get(ev.id as number)
      if (!w) return
      this.waits.delete(ev.id as number)
      clearTimeout(w.timer)
      if (ev.error) {
        const err = isObj(ev.error) ? ev.error : {}
        w.reject(new AgyRpcError(str(err.message) || JSON.stringify(ev.error), typeof err.code === 'number' ? err.code : undefined))
      } else w.resolve(ev.result)
      return
    }
    const method = str(ev.method)
    const params = isObj(ev.params) ? ev.params : {}
    if (hasId) {
      const id = ev.id as number | string
      if (method === 'session/request_permission') this.onPermission(id, params)
      else this.write({ jsonrpc: '2.0', id, error: { code: -32601, message: `stag.ai does not support the request ${method}` } })
      return
    }
    if (method !== 'session/update' || !isObj(params.update)) return
    const sid = this.model.state.sessionId
    if (sid && this.ready && str(params.sessionId) && params.sessionId !== sid) return
    this.onUpdate(params.update)
  }

  private onUpdate(u: Json): void {
    switch (u.sessionUpdate) {
      case 'available_commands_update':
        this.setCatalog({ ...this.catalog, commands: agyCommands(u.availableCommands) })
        return
      case 'config_option_update':
        // Đang mở phiên / đang đổi: câu trả lời của chính yêu cầu đó mới là giá trị cuối.
        if (this.ready && !this.controls) this.applyConfig(u.configOptions)
        return
      case 'current_mode_update':
        if (this.ready && !this.controls && this.config && str(u.currentModeId)) {
          this.config = { ...this.config, mode: str(u.currentModeId) }
          this.showConfig()
        }
        return
    }
    const r = this.model.ingestUpdate(u)
    for (const it of r.changed) this.queue(it)
    if (r.stateChanged) this.stateDirty = true
  }

  protected override finish(code: number | null): void {
    if (this.exited) return
    // Thoát trước khi mở xong phiên mà lớp cha không in gì (thoát êm mã 0, hoặc stderr trống): vẫn phải nói cho người dùng biết.
    const err = this.stderr.trim()
    if (!this.ready && !this.failed && !this.killed && !(err && this.exitFailed(code))) this.fail(new Error(err.slice(-600) || t('chat.agy.stopped')))
    // Lỗi đã báo, hoặc người dùng tự dừng (taskkill trả mã 1): đừng in thêm stderr của agy thành lỗi.
    super.finish(this.failed || this.killed ? null : code)
    for (const w of this.waits.values()) {
      clearTimeout(w.timer)
      w.reject(new Error(t('chat.agy.stopped')))
    }
    this.waits.clear()
    this.onBooted()
  }
}
