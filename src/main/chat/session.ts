// Phiên ô chat: một tiến trình CLI sống suốt phiên, vào / ra bằng JSON từng dòng. Lớp nền giữ ChatModel (nguồn sự
// thật), gộp thay đổi đẩy sang renderer, báo phase / context cho board. Hai loại:
// - ChatSession (Claude Code): `claude -p --input-format stream-json --output-format stream-json`, mỗi lượt là một
//   dòng trên stdin, xin quyền qua control_request.
// - CodexChatSession (codexSession.ts): `codex app-server`, JSON-RPC.
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { ChatCatalog, ChatCommand, ChatContextUsage, ChatControl, ChatDoc, ChatEvent, ChatImage, ChatItem, ChatModelInfo, ChatSnapshot, ChatState } from '@shared/chat'
import { claudeMode } from './control'
import { ChatModel, permissionFromCli } from './protocol'
import { t } from '@shared/i18n'

type Body<T> = T extends unknown ? Omit<T, 'agentId'> : never
/** Sự kiện chưa có agentId (AgentService điền khi gửi sang renderer). */
export type ChatEventBody = Body<ChatEvent>

export interface ChatSessionOptions {
  command: string
  /** Chuỗi = dòng lệnh thô (file .cmd chạy qua cmd.exe, xem spawnSpec). */
  args: string[] | string
  cwd: string
  env: NodeJS.ProcessEnv
  /** Đẩy sự kiện sang renderer (ChatEvent.agentId do bên gọi điền). */
  emit: (e: ChatEventBody) => void
  /** Tiến trình đã thoát (mọi lý do). */
  onExit: (info: { code: number | null; stderr: string }) => void
  /** Số đo context đổi (cho kanban / bàn giao). */
  onContext?: (used: number | undefined, size: number | undefined) => void
  /** Phase đổi (idle / busy / waiting) — để cập nhật trạng thái agent trên board. */
  onPhase?: (phase: ChatState['phase']) => void
  /** Id phiên của CLI đổi (Codex: thread mới; Claude: /clear mở hội thoại mới) — để lần sau tiếp tục đúng hội thoại. */
  onSessionId?: (sessionId: string) => void
  /** Quyền / mức suy nghĩ lúc mở phiên (theo cấu hình agent), hiện ngay khi CLI chưa báo gì. */
  initialState?: Pick<ChatState, 'permissionMode' | 'effort'>
  /** Claude: permissions.defaultMode trong cài đặt của người dùng, cho phiên mở bằng một mức quyền khác. */
  settingsMode?: () => Promise<string | null>
  /** Claude: tiến trình mở với BYPASS_FLAG, chuyển sang toàn quyền giữa phiên được. */
  canBypass?: boolean
}

export interface ChatSendOptions {
  origin?: 'user' | 'agent' | 'app'
  from?: string
  images?: ChatImage[]
  docs?: ChatDoc[]
  /** Side chat (chỉ đọc): từ khoá "ultracode" trong tin không có tác dụng. */
  noKeywords?: boolean
  /** Chữ hiện trong ô (khác chữ gửi cho agent: tin agent khác gửi bỏ lời đánh dấu). */
  display?: string
}

/**
 * Dừng tiến trình CLI cùng mọi tiến trình con của nó. Trên Windows `proc.kill()` chỉ giết đúng một tiến trình, lệnh
 * agent đang chạy qua tool shell (`npm run dev`, test, máy chủ MCP stdio) sẽ sống tiếp và giữ cổng / file.
 */
export function killTree(proc: { pid?: number; kill: () => boolean }): void {
  if (process.platform === 'win32' && proc.pid) {
    execFile('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true }, (err) => {
      // taskkill lỗi (tiến trình đã thoát, không có quyền…): vẫn thử cách thường.
      if (err) proc.kill()
    })
  } else proc.kill()
}

/** Gộp các thay đổi liên tiếp trong chừng này ms thành một lần gửi (stream chữ không làm renderer nghẹt). */
const FLUSH_MS = 40
/** Có việc của agent con: cả thẻ (hàng trăm việc) được gửi lại mỗi lần đổi nên gộp lâu hơn. */
const FLUSH_CHILDREN_MS = 200

export abstract class ChatSessionBase {
  abstract readonly model: ChatModel
  /** Lần cuối app gõ một lượt vào (ms). */
  lastSentAt = 0
  protected proc: ChildProcessWithoutNullStreams | null = null
  protected stateDirty = false
  protected stderr = ''
  protected exited = false
  /** Đã gọi kill(): tiến trình chưa kịp mở (Codex đang chạy thử hook) thì không mở nữa. */
  protected killed = false
  /** Tiến trình không mở được (sự kiện 'error' của spawn). */
  private spawnFailed = false
  private pending = new Map<string, ChatItem>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private buf = ''
  private lastPhase: ChatState['phase'] = 'off'
  private lastCtx = ''

  constructor(protected readonly opts: ChatSessionOptions) {}

  get alive(): boolean {
    return !!this.proc && !this.exited
  }

  /** Trạng thái gửi sang giao diện: kèm lúc lượt đang chạy bắt đầu. */
  private viewState(): ChatState {
    const at = this.model.turnStart
    return at === null ? this.model.state : { ...this.model.state, turnStartedAt: at }
  }

  snapshot(): ChatSnapshot {
    return { items: this.model.items.slice(), state: this.viewState(), ...(this.catalog ? { catalog: this.catalog } : {}) }
  }

  /** Lệnh, model, quyền mà phiên cho chọn (null = chưa biết / không hỗ trợ). */
  catalog: ChatCatalog | null = null

  protected setCatalog(catalog: ChatCatalog): void {
    this.catalog = catalog
    this.opts.emit({ type: 'catalog', catalog })
  }

  /** Điều khiển phiên đang chạy; ném lỗi khi CLI từ chối / không hỗ trợ. */
  async control(_c: ChatControl): Promise<void> {
    throw new Error(t('chat.controlUnsupported'))
  }

  /** Cho agent làm việc thêm trong một thư mục ngoài dự án. */
  async addFolder(_dir: string): Promise<void> {
    throw new Error(t('chat.controlUnsupported'))
  }

  /** Máy chủ MCP của phiên, đúng như CLI trả lời; null = CLI không cho biết. */
  async mcpStatus(): Promise<unknown> {
    return null
  }

  /** Bảng chi tiết context. */
  async contextUsage(): Promise<ChatContextUsage> {
    throw new Error(t('chat.controlUnsupported'))
  }

  /** Nạp lịch sử (phiên tiếp tục, hoặc hội thoại cũ trong ô) rồi chạy tiến trình. */
  abstract start(history: ChatItem[], sessionId: string, resumed?: boolean): void
  /** Gửi một lượt của người dùng (hoặc tin từ agent khác / lời mở của app). */
  abstract send(text: string, opts?: ChatSendOptions): void
  /** Ngắt lượt đang chạy (như Esc trong terminal). */
  abstract interrupt(): void
  /** Trả lời thẻ xin quyền. */
  abstract answer(requestId: string, behavior: 'allow' | 'deny', remember?: boolean, updatedInput?: unknown): void
  /** Một dòng JSON từ stdout của tiến trình. */
  protected abstract onLine(ev: unknown): void

  hasPendingAsk(): boolean {
    return this.model.items.some((i) => i.kind === 'ask' && i.state === 'pending')
  }

  /** Thông báo của app chen vào hội thoại (vd. "Đã đổi quyền"). */
  notice(level: 'info' | 'warn' | 'error', text: string): void {
    this.queue(this.model.addNotice(level, text))
    this.flushSoon()
  }

  kill(): void {
    this.killed = true
    // Chưa có tiến trình (Codex còn chạy thử hook trước khi mở app-server): kết thúc phiên ngay, boot() thấy `killed` thì dừng.
    if (!this.proc) {
      this.finish(null)
      return
    }
    try {
      this.proc.stdin.end()
    } catch {
      // đã đóng
    }
    killTree(this.proc)
  }

  // ---- cho lớp con ----

  /** Nạp lịch sử, đặt phase đầu, gửi `reset` sang renderer. */
  protected begin(history: ChatItem[], sessionId: string | undefined, phase: ChatState['phase'], newSession: boolean): void {
    this.model.load(history)
    this.model.trimImages()
    if (newSession && history.length) this.model.addNotice('info', t('chat.newSession'))
    this.model.patchState({ ...this.opts.initialState, phase, ...(sessionId ? { sessionId } : {}) })
    this.opts.emit({ type: 'reset', items: this.model.items.slice(), state: this.viewState() })
    this.lastPhase = phase
  }

  /** Danh sách vừa bị thay cả (/clear): gửi lại từ đầu, bỏ các mục đang chờ gửi. */
  protected resendAll(): void {
    this.pending.clear()
    this.opts.emit({ type: 'reset', items: this.model.items.slice(), state: this.viewState(), live: true })
  }

  /** Chạy tiến trình (`args` thay cho opts.args nếu có). */
  protected spawnProcess(args?: string[]): void {
    if (this.killed || this.exited) return
    const o = this.opts
    const a = args ?? o.args
    const proc = spawn(o.command, Array.isArray(a) ? a : [a], {
      cwd: o.cwd,
      env: o.env,
      windowsHide: true,
      windowsVerbatimArguments: typeof a === 'string',
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.proc = proc
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (d: string) => this.onStdout(d))
    proc.stderr.setEncoding('utf8')
    proc.stderr.on('data', (d: string) => {
      this.stderr = (this.stderr + d).slice(-4000)
    })
    // Ghi vào stdin của tiến trình đã chết ném EPIPE: không để làm sập main.
    proc.stdin.on('error', () => undefined)
    proc.on('error', (e) => {
      this.stderr += `\n${e.message}`
      this.spawnFailed = true
      this.finish(null)
    })
    proc.on('exit', (code) => this.finish(code))
  }

  protected write(obj: unknown): void {
    if (!this.proc || this.exited) return
    this.proc.stdin.write(JSON.stringify(obj) + '\n')
  }

  protected queue(item: ChatItem): void {
    this.pending.set(item.id, item)
  }

  protected flushSoon(): void {
    if (this.timer) return
    const heavy = [...this.pending.values()].some((i) => i.kind === 'assistant' && i.blocks.some((b) => b.type === 'tool' && b.children))
    this.timer = setTimeout(() => this.flush(), heavy ? FLUSH_CHILDREN_MS : FLUSH_MS)
  }

  /** Tiến trình thoát vì lỗi. Không mở được (không có exe…): code null nhưng vẫn phải báo lỗi. */
  protected exitFailed(code: number | null): boolean {
    return this.spawnFailed || (code !== null && code !== 0 && code !== 143 && code !== 130)
  }

  /** Tiến trình thoát (hoặc không mở được): đóng mọi thứ đang dở, báo lỗi nếu có. */
  protected finish(code: number | null): void {
    if (this.exited) return
    this.exited = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    // Đọc nốt phần còn lại trong bộ đệm stdout (dòng cuối không có \n).
    if (this.buf.trim()) {
      try {
        this.onLine(JSON.parse(this.buf.trim()))
      } catch {
        // dòng cuối dở dang
      }
      this.buf = ''
    }
    const closed = this.model.closeAll()
    for (const it of closed) this.queue(it)
    for (const it of this.model.trimImages()) this.queue(it)
    if (this.exitFailed(code) && this.stderr.trim()) this.queue(this.model.addNotice('error', this.stderr.trim().slice(-600)))
    for (const item of this.pending.values()) this.opts.emit({ type: 'upsert', item })
    this.pending.clear()
    this.opts.emit({ type: 'state', state: this.model.state })
    this.lastPhase = 'off'
    this.opts.onPhase?.('off')
    this.opts.onExit({ code, stderr: this.stderr })
  }

  // ---- nội bộ ----

  private onStdout(chunk: string): void {
    this.buf += chunk
    let i: number
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim()
      this.buf = this.buf.slice(i + 1)
      if (!line) continue
      let ev: unknown
      try {
        ev = JSON.parse(line)
      } catch {
        continue
      }
      this.onLine(ev)
    }
    this.flushSoon()
  }

  private flush(): void {
    this.timer = null
    // Ảnh mới vừa vào: ảnh cũ nhất bỏ dữ liệu (cả ở renderer).
    for (const it of this.model.trimImages()) this.queue(it)
    for (const item of this.pending.values()) this.opts.emit({ type: 'upsert', item })
    this.pending.clear()
    if (this.stateDirty) {
      this.stateDirty = false
      const st = this.model.state
      this.opts.emit({ type: 'state', state: this.viewState() })
      if (st.phase !== this.lastPhase) {
        this.lastPhase = st.phase
        this.opts.onPhase?.(st.phase)
      }
      const ctx = `${st.contextUsed ?? ''}/${st.contextSize ?? ''}`
      if (ctx !== this.lastCtx) {
        this.lastCtx = ctx
        this.opts.onContext?.(st.contextUsed, st.contextSize)
      }
    }
  }
}

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObj) : [])

/** Hạn chờ trả lời một control_request (get_context_usage phải đếm token; initialize chờ máy chủ MCP). */
const CONTROL_MS = 60_000
/** Số dòng mỗi nhóm trong bảng chi tiết context. */
const CONTEXT_DETAILS = 15

/** Lệnh trong trả lời `initialize` / commands_changed → lệnh hiện trong ô soạn. `terminalOnly`: lệnh chỉ chạy được trong terminal. */
export function catalogCommands(raw: unknown, terminalOnly: ReadonlySet<string>): ChatCommand[] {
  const out: ChatCommand[] = []
  for (const c of list(raw)) {
    const name = str(c.name)
    // "__…" là lệnh nội bộ của Claude Code.
    if (!name || name.startsWith('__') || terminalOnly.has(name)) continue
    const aliases = Array.isArray(c.aliases) ? c.aliases.filter((a): a is string => typeof a === 'string') : []
    out.push({
      name,
      // Mô tả của skill viết cho model, dài hàng trăm chữ: có bản ngắn cho menu thì dùng.
      description: (str(c.menuDescription) || str(c.description)).slice(0, 300),
      ...(str(c.argumentHint) ? { argumentHint: str(c.argumentHint) } : {}),
      ...(aliases.length ? { aliases } : {}),
      ...(c.builtin === true ? { builtin: true } : {})
    })
  }
  return out
}

export function catalogModels(raw: unknown): ChatModelInfo[] {
  return list(raw)
    .filter((m) => str(m.value))
    .map((m) => {
      const efforts = m.supportsEffort === true && Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels.filter((e): e is string => typeof e === 'string') : []
      return {
        value: str(m.value),
        ...(str(m.resolvedModel) ? { resolved: str(m.resolvedModel) } : {}),
        label: str(m.displayName) || str(m.value),
        ...(str(m.description) ? { description: str(m.description) } : {}),
        ...(efforts.length ? { efforts } : {}),
        ...(m.supportsAutoMode === true ? { auto: true } : {})
      }
    })
}

/** Trả lời get_context_usage → bảng chi tiết của ô chat. */
export function contextUsageOf(r: Json): ChatContextUsage {
  const skills = isObj(r.skills) ? list(r.skills.skillFrontmatter) : []
  const details: ChatContextUsage['details'] = []
  const add = (group: ChatContextUsage['details'][number]['group'], rows: Json[], name: (x: Json) => string): void => {
    const top = rows.map((x) => ({ group, name: name(x), tokens: num(x.tokens) })).filter((x) => x.name && x.tokens > 0)
    details.push(...top.sort((a, b) => b.tokens - a.tokens).slice(0, CONTEXT_DETAILS))
  }
  add('memory', list(r.memoryFiles), (x) => str(x.path))
  // Tool chưa nạp (tìm khi cần) không chiếm context.
  add('mcp', list(r.mcpTools).filter((x) => x.isLoaded !== false), (x) => str(x.name))
  add('skills', skills, (x) => str(x.name))
  add('agents', list(r.agents), (x) => str(x.agentType))
  return {
    ...(str(r.model) ? { model: str(r.model) } : {}),
    totalTokens: num(r.totalTokens),
    maxTokens: num(r.maxTokens),
    percentage: num(r.percentage),
    ...(r.isAutoCompactEnabled === true && num(r.autoCompactThreshold) ? { autoCompactAt: num(r.autoCompactThreshold) } : {}),
    categories: list(r.categories).map((c) => ({
      name: str(c.name),
      tokens: num(c.tokens),
      ...(str(c.kind) ? { kind: str(c.kind) } : {}),
      ...(c.isDeferred === true ? { deferred: true } : {})
    })),
    details
  }
}

/** Ô chat Claude Code: `claude -p --input-format stream-json --output-format stream-json`. */
export class ChatSession extends ChatSessionBase {
  readonly model = new ChatModel()
  /** requestId → dữ liệu cần để trả lời thẻ xin quyền. */
  private asks = new Map<string, { input: unknown; suggestions: unknown[] }>()
  /** control_request của app đang chờ trả lời. */
  private waits = new Map<string, { resolve: (v: Json) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  /** Danh sách lệnh gốc và lệnh chỉ chạy trong terminal (`init` báo sau, lúc có lượt đầu). */
  private rawCommands: unknown = []
  private terminalOnly: ReadonlySet<string> = new Set()
  private contextStale = false
  /** Đã đo cửa sổ context sau một lượt thật: trước đó CLI chỉ báo cửa sổ tối đa của model (1M thay vì 400k). */
  private windowSure = false
  private resumed = false
  /** Mức quyền CLI tự chọn khi mở phiên không kèm --permission-mode (nghĩa thật của "mặc định"). */
  private inheritedMode = ''

  start(history: ChatItem[], sessionId: string, resumed = false): void {
    // Tiếp tục phiên: Claude chỉ báo `init` sau tin đầu tiên, nên coi như đã sẵn sàng ngay.
    this.resumed = resumed
    this.begin(history, sessionId, resumed ? 'idle' : 'starting', !resumed)
    this.spawnProcess()
    // Hỏi lệnh / model / quyền mà phiên cho chọn. Không phải một lượt, không gọi model; hook và system prompt giữ nguyên.
    // CLI cũ không trả lời thì ô chat vẫn chạy, chỉ thiếu các menu đó.
    void this.request({ subtype: 'initialize' })
      .then((r) => this.onInitialized(r))
      .catch((e: Error) => {
        if (this.exited) return
        this.ready()
        console.warn('[chat] initialize', e.message)
        // Danh mục rỗng = không có gì để chọn (chưa có danh mục thì ô soạn hiện "đang tải" mãi).
        if (!this.catalog) this.setCatalog({})
      })
  }

  /** Phiên mới chưa có tin nào: `init` chỉ tới sau tin đầu tiên, nên CLI trả lời `initialize` là coi như sẵn sàng. */
  private ready(): void {
    if (this.model.state.phase !== 'starting') return
    this.model.patchState({ phase: 'idle' })
    this.stateDirty = true
    this.flushSoon()
  }

  override async control(c: ChatControl): Promise<void> {
    if (c.type === 'stopTask') {
      await this.request({ subtype: 'stop_task', task_id: c.taskId })
      return
    }
    if (c.type === 'model') {
      const r = await this.request({ subtype: 'set_model', model: c.model || 'default' })
      if (str(r.model)) this.model.patchState({ model: str(r.model) })
      this.checkUltracode()
    } else if (c.type === 'effort') {
      const effort = c.effort === 'default' ? '' : c.effort
      await this.request({ subtype: 'apply_flag_settings', settings: { effortLevel: effort || null } })
      this.model.patchState({ effort })
    } else {
      // "Mặc định" = theo cài đặt Claude Code của người dùng, như lúc mở phiên; gửi 'default' cho CLI thì thành luôn hỏi.
      const mode = c.mode === 'default' ? this.inheritedMode || (await this.opts.settingsMode?.()) || 'default' : c.mode
      await this.request({ subtype: 'set_permission_mode', mode: mode === 'manual' ? 'default' : claudeMode(mode) })
      this.model.patchState({ permissionMode: permissionFromCli(claudeMode(mode)) ?? c.mode })
    }
    this.stateDirty = true
    this.flushSoon()
  }

  private folders: string[] = []

  /** Lệnh này đặt cả danh sách nên gửi kèm các thư mục đã thêm; quyền allow / deny của phiên (--settings) vẫn giữ (đã thử 2.1.358). */
  override async addFolder(dir: string): Promise<void> {
    if (this.folders.includes(dir)) return
    const folders = [...this.folders, dir]
    await this.request({ subtype: 'apply_flag_settings', settings: { permissions: { additionalDirectories: folders } } })
    this.folders = folders
  }

  override async mcpStatus(): Promise<unknown> {
    return this.request({ subtype: 'mcp_status' })
  }

  override async contextUsage(): Promise<ChatContextUsage> {
    const model = this.model.state.model
    const u = contextUsageOf(await this.request({ subtype: 'get_context_usage' }))
    // Đổi model trong lúc chờ: số này của model cũ, đừng gán cho model mới.
    if (u.maxTokens && this.model.state.model === model) {
      if (model) this.model.window = { model, size: u.maxTokens }
      if (this.model.state.contextSize !== u.maxTokens) {
        this.model.patchState({ contextSize: u.maxTokens })
        this.stateDirty = true
        this.flushSoon()
      }
    }
    return u
  }

  send(text: string, opts: ChatSendOptions = {}): void {
    if (!this.alive) throw new Error(t('chat.notRunning'))
    const content: unknown[] = []
    for (const d of opts.docs ?? []) content.push({ type: 'document', title: d.name, source: { type: 'base64', media_type: d.mediaType, data: d.data } })
    for (const im of opts.images ?? []) content.push({ type: 'image', source: { type: 'base64', media_type: im.mediaType, data: im.data } })
    content.push({ type: 'text', text })
    // `origin: human` = chính người dùng gõ: Claude Code chỉ nhận từ khoá "ultracode" (cho lượt này chạy workflow) ở tin như vậy.
    // Tin của app và của agent khác không bao giờ được đánh dấu.
    const human = opts.origin === 'user' && !opts.noKeywords
    this.write({ type: 'user', ...(human ? { origin: { kind: 'human' } } : {}), message: { role: 'user', content } })
    this.lastSentAt = Date.now()
    const item = this.model.addUser(opts.display ?? text, opts.origin ?? 'user', { from: opts.from, imageData: opts.images, docs: opts.docs?.map((d) => d.name) })
    this.model.beginTurn()
    this.queue(item)
    this.stateDirty = true
    this.flushSoon()
  }

  interrupt(): void {
    // Không có lượt nào đang chạy: không đánh dấu (không thì lượt sau bị coi là "đã ngắt").
    if (!this.alive || this.model.state.phase === 'idle') return
    // Chỉ còn thẻ của agent con chạy nền (lượt chính đã hết): từ chối thẻ là đủ, không có lượt nào để ngắt.
    const inTurn = this.model.inTurn
    if (inTurn) this.model.markInterrupt()
    // Đang chờ duyệt mà bị ngắt: trả lời từ chối trước (không thì Claude còn chờ câu trả lời), rồi huỷ thẻ.
    for (const it of this.model.items) {
      if (it.kind !== 'ask' || it.state !== 'pending') continue
      if (this.asks.has(it.requestId))
        this.write({
          type: 'control_response',
          response: { subtype: 'success', request_id: it.requestId, response: { behavior: 'deny', message: 'The user interrupted this turn in stag.ai.', interrupt: true } }
        })
      this.asks.delete(it.requestId)
      const next = this.model.resolveAsk(it.requestId, 'cancelled')
      if (next) this.queue(next)
    }
    if (inTurn) this.write({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } })
    if (this.model.leaveWaiting()) this.stateDirty = true
    this.flushSoon()
  }

  answer(requestId: string, behavior: 'allow' | 'deny', remember = false, updatedInput?: unknown): void {
    const ask = this.asks.get(requestId)
    if (!ask || !this.alive) return
    this.asks.delete(requestId)
    const response =
      behavior === 'allow'
        ? { behavior: 'allow', updatedInput: updatedInput ?? ask.input, ...(remember && ask.suggestions.length ? { updatedPermissions: ask.suggestions } : {}) }
        : { behavior: 'deny', message: 'The user denied this request in stag.ai.' }
    this.write({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } })
    const it = this.model.resolveAsk(requestId, behavior === 'allow' ? 'allowed' : 'denied')
    if (it) this.queue(it)
    this.model.leaveWaiting()
    this.stateDirty = true
    this.flushSoon()
  }

  protected onLine(ev: unknown): void {
    const e = isObj(ev) ? ev : {}
    if (e.type === 'control_response') {
      this.onControlResponse(isObj(e.response) ? e.response : {})
      return
    }
    const before = this.model.state.sessionId
    const r = this.model.ingest(ev)
    if (r.cleared) this.resendAll()
    for (const it of r.changed) {
      this.queue(it)
      // /effort, /model gõ tay: hỏi lại giá trị thật (kết quả chỉ là câu chữ).
      if (it.kind === 'command' && (it.name === 'effort' || it.name === 'model')) this.refreshSettings()
    }
    if (r.stateChanged) this.stateDirty = true
    if (r.ask) this.asks.set(r.ask.item.requestId, { input: r.ask.item.input, suggestions: r.ask.suggestions })
    if (r.contextStale) this.contextStale = true
    if (e.type === 'result') {
      for (const id of this.asks.keys()) if (!this.model.items.some((x) => x.kind === 'ask' && x.requestId === id && x.state === 'pending')) this.asks.delete(id)
      // Model mới (lượt đầu, vừa đổi model): hỏi cửa sổ context CLI dùng cho nó.
      const first = !this.windowSure && num(e.num_turns) > 0
      if (first) this.windowSure = true
      const unknown = !!this.catalog?.canContext && !!this.model.state.model && (first || this.model.window?.model !== this.model.state.model)
      if (this.contextStale || unknown) this.refreshContext()
    }
    if (e.type !== 'system') return
    if (e.subtype === 'init') {
      const id = this.model.state.sessionId
      if (id && id !== before) this.opts.onSessionId?.(id)
      const only = Array.isArray(e.terminal_slash_commands) ? e.terminal_slash_commands.filter((x): x is string => typeof x === 'string') : []
      if (only.join() !== [...this.terminalOnly].join()) {
        this.terminalOnly = new Set(only)
        this.updateCommands()
      }
    } else if (e.subtype === 'commands_changed' && list(e.commands).length) {
      this.rawCommands = e.commands
      this.updateCommands()
    }
  }

  protected override finish(code: number | null): void {
    for (const w of this.waits.values()) {
      clearTimeout(w.timer)
      w.reject(new Error(t('chat.notRunning')))
    }
    this.waits.clear()
    super.finish(code)
  }

  // ---- nội bộ ----

  private request(request: Json): Promise<Json> {
    if (!this.alive) return Promise.reject(new Error(t('chat.notRunning')))
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waits.delete(id)
        reject(new Error(t('chat.controlTimeout')))
      }, CONTROL_MS)
      this.waits.set(id, { resolve, reject, timer })
      this.write({ type: 'control_request', request_id: id, request })
    })
  }

  private onControlResponse(r: Json): void {
    const id = str(r.request_id)
    const w = this.waits.get(id)
    // Trả lời cho `interrupt` (không chờ) hoặc tới sau hạn.
    if (!w) return
    this.waits.delete(id)
    clearTimeout(w.timer)
    if (r.subtype === 'error') w.reject(new Error(str(r.error) || t('chat.controlUnsupported')))
    else w.resolve(isObj(r.response) ? r.response : {})
  }

  private onInitialized(r: Json): void {
    this.rawCommands = r.commands
    this.setCatalog({
      commands: catalogCommands(r.commands, this.terminalOnly),
      models: catalogModels(r.models),
      permissionModes: ['default', 'acceptEdits', 'auto', 'plan', ...(this.opts.canBypass || this.opts.initialState?.permissionMode === 'fullAccess' ? (['fullAccess'] as const) : [])],
      canStopTask: true,
      canContext: true,
      canAddFolder: true
    })
    this.checkUltracode()
    if (this.opts.initialState?.permissionMode === 'default') this.inheritedMode = str(r.current_permission_mode)
    // Phiên tiếp tục: Claude chỉ báo context sau tin đầu tiên, mà lúc này mới cần biết để nén.
    if (this.resumed && this.model.state.contextUsed === undefined) this.refreshContext()
    this.ready()
    const mode = permissionFromCli(r.current_permission_mode)
    if (mode && mode !== this.model.state.permissionMode) {
      this.model.patchState({ permissionMode: mode })
      this.stateDirty = true
      this.flushSoon()
    }
  }

  private updateCommands(): void {
    if (this.catalog) this.setCatalog({ ...this.catalog, commands: catalogCommands(this.rawCommands, this.terminalOnly) })
  }

  /** Nén / /clear xong: vòng context phải theo số mới ngay, không đợi lượt sau. */
  private refreshContext(): void {
    this.contextStale = false
    void this.contextUsage()
      .then((u) => {
        // Lượt mới đã chạy trong lúc chờ: số của lượt đó mới hơn.
        if (!u.totalTokens || this.model.inTurn) return
        this.model.patchState({ contextUsed: u.totalTokens })
        this.stateDirty = true
        this.flushSoon()
      })
      .catch(() => undefined)
  }

  /** Phiên có nhận từ khoá "ultracode" không (tuỳ model, và workflow có bật). CLI cũ không trả lời: coi như không. */
  private checkUltracode(): void {
    void this.request({ subtype: 'get_settings' })
      .then((r) => {
        const can = isObj(r.applied) && r.applied.ultracodeAvailable === true
        if (this.catalog && !!this.catalog.canUltracode !== can) this.setCatalog({ ...this.catalog, canUltracode: can })
      })
      .catch(() => undefined)
  }

  private refreshSettings(): void {
    void this.request({ subtype: 'get_settings' })
      .then((r) => {
        const a = isObj(r.applied) ? r.applied : {}
        this.model.patchState({ ...(str(a.model) ? { model: str(a.model) } : {}), ...(str(a.effort) ? { effort: str(a.effort) } : {}) })
        this.stateDirty = true
        this.flushSoon()
      })
      .catch(() => undefined)
  }
}
