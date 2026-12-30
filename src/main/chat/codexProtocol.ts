// Mô hình hội thoại của ô chat Codex: biến thông báo / yêu cầu JSON-RPC của `codex app-server` (đã kiểm với
// codex-cli 0.162.0, đối chiếu lại với 0.177.4; kiểu lấy từ `codex app-server generate-ts`) thành ChatItem như ô chat Claude. Thuần dữ liệu,
// không I/O (xem codexProtocol.test.ts). Dùng lại ChatModel cho danh sách mục, thẻ xin quyền, trạng thái.
//
// Khác Claude: Codex chia lượt thành các "item" (agentMessage, reasoning, commandExecution, fileChange, mcpToolCall…),
// mỗi item có item/started → delta → item/completed. Các item liền nhau của một lượt gom vào một mục assistant
// (một khối mỗi item); có mục khác chen vào (thẻ xin quyền, thông báo) thì mở mục assistant mới để giữ thứ tự.
//
// Agent con của Codex là một thread riêng: mọi thông báo của nó cũng tới đây, chỉ khác `threadId`. Mỗi thread con có một
// CodexChatModel riêng, các khối của nó thành `children` của thẻ Task đã mở nó (ingestForeign).
import { CHAT_OUTPUT_MAX, type ChatBlock, type ChatImage, type ChatItem, type ChatTask } from '@shared/chat'
import { t as tr } from '@shared/i18n'
import { CHILD_IMAGES_KEPT, CHILD_OUTPUT_MAX, ChatModel, clipInput, stripImages, type Ingested } from './protocol'

type AssistantItem = Extract<ChatItem, { kind: 'assistant' }>
type AskItem = Extract<ChatItem, { kind: 'ask' }>
type ToolBlock = Extract<ChatBlock, { type: 'tool' }>
type Json = Record<string, unknown>

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

function clip(text: string): { output: string; truncated?: true } {
  return text.length > CHAT_OUTPUT_MAX ? { output: text.slice(0, CHAT_OUTPUT_MAX), truncated: true } : { output: text }
}

/** Số khối giữ lại của một agent con. */
const CHILD_BLOCKS_MAX = 200
/** Thông báo giữ tạm của một thread chưa biết ai mở (đến trước khi thẻ Task có id thread). */
const ORPHAN_MAX = 300
/** Số tác vụ đã xong còn giữ trong danh sách. */
const DONE_TASKS_MAX = 10

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

/** `data:image/png;base64,…` → ảnh; url thường / kiểu lạ → null. */
export function imageOfUrl(url: string): ChatImage | null {
  const m = /^data:([\w/+.-]+);base64,/.exec(url.slice(0, 64))
  return m && IMAGE_TYPES.has(m[1]) ? { mediaType: m[1], data: url.slice(m[0].length) } : null
}

/** Yêu cầu của app-server cần người dùng trả lời (session giữ lại để gửi `result` đúng dạng). */
export interface CodexAsk {
  /** id JSON-RPC của yêu cầu (gửi lại trong câu trả lời). */
  rpcId: number | string
  method: string
  params: Json
  item: AskItem
}

export interface CodexIngested extends Ingested {
  codexAsk?: CodexAsk
  /** Yêu cầu app không hỗ trợ: trả lời ngay bằng `result` này (hoặc `error`). */
  reply?: { rpcId: number | string; result?: unknown; error?: string }
}

/** Lệnh để hiện: script người dùng thấy (commandActions) thay cho `"powershell.exe" -Command '…'`. */
export function commandText(item: Json): string {
  const actions = arr(item.commandActions)
  if (actions.length === 1 && isObj(actions[0]) && str(actions[0].command)) return str(actions[0].command)
  const c = item.command
  if (Array.isArray(c)) return c.map(String).join(' ')
  return str(c)
}

/** Khối ảnh trong kết quả MCP → ảnh. */
function mcpImage(c: Json): ChatImage | null {
  const mediaType = str(c.mimeType) || str(c.mime_type)
  return c.type === 'image' && str(c.data) && IMAGE_TYPES.has(mediaType) ? { mediaType, data: str(c.data) } : null
}

/** Ảnh trong kết quả của một item đã xong. */
export function toolImages(item: Json): ChatImage[] {
  const keep = (l: Array<ChatImage | null>): ChatImage[] => l.filter((x): x is ChatImage => !!x)
  switch (str(item.type)) {
    case 'mcpToolCall':
      return keep(arr(isObj(item.result) ? item.result.content : null).map((c) => (isObj(c) ? mcpImage(c) : null)))
    case 'dynamicToolCall':
      return keep(arr(item.contentItems).map((c) => (isObj(c) ? imageOfUrl(str(c.imageUrl)) : null)))
    case 'imageGeneration': {
      // `result` là base64 trần (PNG) hoặc data URL.
      const r = str(item.result)
      if (!r) return []
      if (r.startsWith('data:')) return keep([imageOfUrl(r)])
      const mediaType = r.startsWith('/9j/') ? 'image/jpeg' : r.startsWith('UklG') ? 'image/webp' : 'image/png'
      return [{ mediaType, data: r }]
    }
    default:
      return []
  }
}

/** Kết quả tool MCP (content: khối text / image / resource) → chữ. */
function mcpResultText(item: Json): string {
  if (isObj(item.error) && str(item.error.message)) return str(item.error.message)
  const r = isObj(item.result) ? item.result : null
  if (!r) return ''
  // Ảnh hiện bằng block.images; chỉ ghi chữ thay cho ảnh không đọc được.
  const parts = arr(r.content).map((c) => (isObj(c) ? (c.type === 'text' ? str(c.text) : c.type === 'image' && !mcpImage(c) ? tr('chat.imagePlaceholder') : '') : ''))
  const text = parts.filter(Boolean).join('\n')
  if (text) return text
  return r.structuredContent === undefined || r.structuredContent === null ? '' : JSON.stringify(r.structuredContent, null, 2)
}

/** Thay đổi file của một fileChange: { path, kind: add | delete | update, diff, movePath? }. */
export function fileChanges(item: Json): Array<{ path: string; kind: string; diff: string; movePath?: string }> {
  return arr(item.changes)
    .filter(isObj)
    .map((c) => {
      const k = isObj(c.kind) ? c.kind : {}
      const movePath = str(k.move_path)
      return { path: str(c.path), kind: str(k.type) || 'update', diff: str(c.diff), ...(movePath ? { movePath } : {}) }
    })
}

/** Trạng thái tool của một item đã xong. */
function toolState(item: Json): ToolBlock['state'] {
  const s = str(item.status)
  if (s === 'declined') return 'denied'
  if (s === 'failed' || s === 'inProgress' || s === 'interrupted') return 'error'
  if (item.type === 'imageGeneration' && isObj(item.failure)) return 'error'
  if (item.type === 'commandExecution' && num(item.exitCode) !== undefined && item.exitCode !== 0) return 'error'
  if (item.type === 'dynamicToolCall' && item.success === false) return 'error'
  if (item.type === 'mcpToolCall' && isObj(item.error)) return 'error'
  return 'ok'
}

/** Item dạng tool → tên + tham số theo quy ước tên tool của Claude (để thẻ tool của renderer vẽ đúng). */
export function toolOf(item: Json): { name: string; input: unknown } | null {
  switch (str(item.type)) {
    case 'commandExecution':
      return { name: 'Bash', input: { command: commandText(item), ...(str(item.cwd) ? { cwd: str(item.cwd) } : {}) } }
    case 'fileChange':
      return { name: 'ApplyPatch', input: { changes: fileChanges(item) } }
    case 'mcpToolCall':
      return { name: `mcp__${str(item.server)}__${str(item.tool)}`, input: item.arguments ?? {} }
    case 'dynamicToolCall':
      return { name: str(item.namespace) ? `mcp__${str(item.namespace)}__${str(item.tool)}` : str(item.tool), input: item.arguments ?? {} }
    case 'webSearch': {
      const action = isObj(item.action) ? item.action : {}
      return { name: 'WebSearch', input: { query: str(item.query) || str(action.query) || arr(action.queries).map(String).join(' · ') } }
    }
    case 'imageView':
      return { name: 'Read', input: { file_path: str(item.path) } }
    case 'collabAgentToolCall': {
      const prompt = str(item.prompt)
      // Chỉ lệnh mở agent con là "Task"; chờ / nhắn / đóng agent giữ tên riêng (không thì trông như mở thêm agent).
      if (str(item.tool) !== 'spawnAgent') return { name: str(item.tool) || 'agent', input: prompt ? { prompt } : {} }
      return { name: 'Task', input: { description: prompt.split('\n')[0].slice(0, 120), prompt } }
    }
    case 'subAgentActivity':
      return str(item.kind) === 'started' ? { name: 'Task', input: { description: str(item.agentPath), prompt: '' } } : null
    case 'imageGeneration':
      return { name: 'ImageGeneration', input: { ...(str(item.revisedPrompt) ? { prompt: str(item.revisedPrompt) } : {}), ...(str(item.savedPath) ? { path: str(item.savedPath) } : {}) } }
    default:
      return null
  }
}

/** Kết quả hiện dưới thẻ tool của một item đã xong. */
function toolOutput(item: Json): string {
  switch (str(item.type)) {
    case 'commandExecution':
      return str(item.aggregatedOutput)
    case 'mcpToolCall':
      return mcpResultText(item)
    case 'dynamicToolCall':
      return arr(item.contentItems)
        .map((c) => (isObj(c) ? str(c.text) : ''))
        .filter(Boolean)
        .join('\n')
    case 'collabAgentToolCall':
      // Trả lời của các agent con (lệnh wait).
      return Object.values(isObj(item.agentsStates) ? item.agentsStates : {})
        .map((s) => (isObj(s) ? str(s.message) : ''))
        .filter(Boolean)
        .join('\n\n')
    default:
      return ''
  }
}

/** Việc đang làm của agent con, một dòng: "Bash: npm test". */
function activityOf(tool: { name: string; input: unknown }): string {
  const lead = isObj(tool.input) ? Object.values(tool.input).find((v): v is string => typeof v === 'string' && !!v) : undefined
  return [tool.name, lead?.split('\n')[0].slice(0, 100)].filter(Boolean).join(': ')
}

/** Phần tóm tắt suy nghĩ (summary) hoặc nội dung suy nghĩ của một item reasoning. */
function reasoningText(item: Json): string {
  const s = arr(item.summary).map(String).filter(Boolean)
  if (s.length) return s.join('\n\n')
  return arr(item.content).map(String).filter(Boolean).join('\n\n')
}

/** Cửa sổ hạn mức của Codex (usedPercent 0..100, resetsAt epoch giây). */
function quotaWindow(v: unknown): { utilization: number; resetsAt: number; mins?: number } | undefined {
  if (!isObj(v)) return undefined
  const used = num(v.usedPercent)
  const reset = num(v.resetsAt)
  if (used === undefined || reset === undefined) return undefined
  return { utilization: used / 100, resetsAt: reset, mins: num(v.windowDurationMins) }
}

/** Agent con: thread của nó dựng bằng một model riêng, vẽ vào khối `blockId` của `owner`. */
interface Kid {
  owner: CodexChatModel
  blockId: string
  model: CodexChatModel
}

export class CodexChatModel extends ChatModel {
  /** Thread id của phiên (cũng là id để `thread/resume`). */
  threadId?: string
  /** Lượt đang chạy (để `turn/interrupt` / `turn/steer`). */
  turnId?: string
  /** Lượt vừa kết thúc: câu trả lời turn/start xử lý sau nó thì không được đặt lại `turnId`. */
  doneTurn = ''
  /** Tiền tố id thẻ xin quyền: id JSON-RPC đếm lại từ 0 mỗi tiến trình, không được trùng thẻ của phiên trước. */
  askPrefix = ''

  /** id item Codex → (mục assistant chứa nó, vị trí khối). */
  private blockAt = new Map<string, { itemId: string; index: number }>()

  /** Đang nạp lịch sử: agent con / tác vụ không còn chạy nên không theo dõi. */
  history = false
  /** Người dùng vừa gõ /compact: lần nén kế tiếp là do người dùng. */
  manualCompact = false

  /** Model của phiên (model của agent con trỏ về đây: danh sách tác vụ và agent con chỉ có một). */
  private top: CodexChatModel = this
  /** Thread con → agent con. */
  private kids = new Map<string, Kid>()
  private orphans = new Map<string, Json[]>()
  /** Tên agent con (thread/started đến trước thẻ Task). */
  private kidNames = new Map<string, { nickname: string; role: string }>()
  /** Lệnh có tiến trình đang chạy: id item → processId (để biết lệnh nào còn chạy nền sau khi hết lượt). */
  private procs = new Map<string, string>()
  /** Thẻ xin quyền của agent con → thread của nó. */
  private askThread = new Map<string, string>()
  /** Mốc nén gần nhất: Codex báo hai lần (item contextCompaction và thread/compacted). */
  private lastCompact: { itemId: string; turnId: string; via: 'item' | 'event'; pre?: number; open: boolean } | null = null
  /** Context trước khi nén (chụp lúc bắt đầu nén). */
  private compactPre: number | undefined

  protected forget(id: string): void {
    super.forget(id)
    for (const [codexId, at] of this.blockAt) if (at.itemId === id) this.blockAt.delete(codexId)
  }
  /** Mục assistant đang gom khối và lượt của nó. */
  private seg: { itemId: string; turnId: string } | null = null
  /** Kết quả review của lượt (để không hiện hai lần). */
  private reviewText = ''
  private codexTurnStartedAt: number | null = null
  private interruptAskedCodex = false

  /** Người dùng bấm ngắt lượt. */
  override markInterrupt(): void {
    super.markInterrupt()
    this.interruptAskedCodex = true
  }

  /** Codex không nhận lượt: thôi tính giờ. */
  abortTurn(): void {
    this.codexTurnStartedAt = null
    this.setPhase(this.pendingAsk() ? 'waiting' : 'idle')
  }

  override get turnStart(): number | null {
    return this.codexTurnStartedAt
  }

  /** Lời người dùng kèm ảnh thật để hiện. */
  setUserImages(item: ChatItem | undefined, images: ChatImage[]): ChatItem | undefined {
    if (item?.kind !== 'user' || !images.length) return item
    const next: ChatItem = { ...item, images: images.length, imageData: images }
    this.put(next)
    this.trimImages()
    return this.byId.get(item.id)
  }

  /** Gắn ảnh vào khối tool đã có (ảnh đọc từ đĩa: imageView, ảnh vừa tạo). */
  attachImages(codexId: string, images: ChatImage[]): ChatItem[] {
    const out: CodexIngested = { changed: [], stateChanged: false }
    if (images.length) this.updateBlock(codexId, (b) => (b.type === 'tool' ? { ...b, images } : b), out)
    for (const it of this.trimImages()) this.changed(out, it)
    return out.changed
  }

  /** Lệnh còn chạy (chưa có item/completed). */
  get openCommands(): string[] {
    return [...this.procs.keys()]
  }

  /** processId của lệnh nền đang chạy. */
  processOf(codexId: string): string | undefined {
    return this.procs.get(codexId)
  }

  /** Lượt đang chạy của một agent con (để dừng nó). */
  kidTurn(threadId: string): string | undefined {
    return this.kids.get(threadId)?.model.turnId
  }

  /**
   * Hết lượt, Codex cho biết những lệnh nào còn chạy nền (`alive`): mở lại thẻ của chúng, thêm vào danh sách tác vụ.
   * `asked` = các lệnh chưa xong lúc hỏi: lệnh của lượt mới mở trong lúc chờ trả lời thì không đụng tới.
   */
  syncBackground(asked: string[], alive: ReadonlySet<string>): ChatItem[] {
    const out: CodexIngested = { changed: [], stateChanged: false }
    for (const id of asked) {
      if (!this.procs.has(id)) continue
      if (alive.has(id)) this.markBackground(id, out)
      else this.procs.delete(id)
    }
    return out.changed
  }

  private markBackground(codexId: string, out: CodexIngested): void {
    let command = ''
    const ok = this.updateBlock(
      codexId,
      (b) => {
        if (b.type !== 'tool') return b
        command = isObj(b.input) ? str(b.input.command) : ''
        return { ...b, state: 'running', taskId: codexId }
      },
      out
    )
    if (ok && !this.state.tasks?.some((t) => t.id === codexId))
      this.putTask({ id: codexId, toolUseId: codexId, kind: 'shell', description: command.split('\n')[0].slice(0, 200), background: true, status: 'running', startedAt: Date.now() })
  }

  /** Đổi một tác vụ đang chạy (không có / đã xong → bỏ qua). */
  endTask(id: string, status: 'completed' | 'failed' | 'stopped', summary?: string): boolean {
    const cur = this.top.state.tasks?.find((t) => t.id === id)
    if (!cur || cur.status !== 'running') return false
    this.putTask({ ...cur, status, endedAt: Date.now(), activity: undefined, ...(summary ? { summary } : {}) })
    return true
  }

  override closeAll(): ChatItem[] {
    const out = super.closeAll()
    this.procs.clear()
    this.codexTurnStartedAt = null
    return out
  }

  override beginTurn(): void {
    if (this.codexTurnStartedAt === null) this.codexTurnStartedAt = Date.now()
    // Gõ thêm lúc còn thẻ chờ duyệt: vẫn là "chờ duyệt".
    if (!this.pendingAsk()) this.setPhase('busy')
  }

  /** Một thông báo / yêu cầu từ app-server (một dòng JSON trên stdout, không phải câu trả lời cho yêu cầu của app). */
  ingestCodex(msg: Json): CodexIngested {
    const out: CodexIngested = { changed: [], stateChanged: false }
    const method = str(msg.method)
    const p = isObj(msg.params) ? msg.params : {}
    if (msg.id !== undefined && msg.id !== null && method) return this.onServerRequest(msg.id as number | string, method, p, out)
    const threadId = str(p.threadId)
    if (threadId && this.threadId && threadId !== this.threadId && method !== 'serverRequest/resolved') return this.ingestForeign(threadId, msg, out)
    switch (method) {
      case 'turn/started': {
        const turn = isObj(p.turn) ? p.turn : {}
        this.turnId = str(turn.id) || this.turnId
        if (this.codexTurnStartedAt === null) this.codexTurnStartedAt = Date.now()
        if (this.state.phase !== 'waiting') out.stateChanged = this.setPhase('busy')
        return out
      }
      case 'turn/completed':
        return this.onTurnCompleted(isObj(p.turn) ? p.turn : {}, out)
      case 'item/started':
        if (isObj(p.item)) this.onItem(p.item, str(p.turnId), false, out)
        return out
      case 'item/completed':
        if (isObj(p.item)) this.onItem(p.item, str(p.turnId), true, out)
        return out
      case 'item/agentMessage/delta':
        this.appendText(str(p.itemId), str(p.turnId), 'text', str(p.delta), out)
        return out
      case 'item/plan/delta':
        this.appendText(str(p.itemId), str(p.turnId), 'text', str(p.delta), out)
        return out
      case 'turn/plan/updated': {
        // Danh sách việc của lượt: một thẻ TodoWrite cập nhật tại chỗ.
        const status: Record<string, string> = { completed: 'completed', inProgress: 'in_progress' }
        const todos = arr(p.plan)
          .filter(isObj)
          .map((s) => ({ content: str(s.step), status: status[str(s.status)] ?? 'pending' }))
        const id = `plan-${str(p.turnId)}`
        if (!todos.length) return out
        if (!this.updateBlock(id, (b) => (b.type === 'tool' ? { ...b, input: { todos } } : b), out))
          this.addBlock(id, str(p.turnId), { type: 'tool', toolUseId: id, name: 'TodoWrite', input: { todos }, state: 'ok' }, out)
        return out
      }
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta':
        this.appendText(str(p.itemId), str(p.turnId), 'thinking', str(p.delta), out)
        return out
      case 'item/reasoning/summaryPartAdded':
        // Phần tóm tắt mới: cách đoạn trước (chỉ khi đã có chữ).
        if (this.blockAt.has(str(p.itemId))) this.appendText(str(p.itemId), str(p.turnId), 'thinking', '\n\n', out)
        return out
      case 'item/commandExecution/outputDelta':
        this.appendOutput(str(p.itemId), str(p.delta), out)
        return out
      case 'thread/tokenUsage/updated': {
        const u = isObj(p.tokenUsage) ? p.tokenUsage : {}
        const last = isObj(u.last) ? u.last : {}
        const used = num(last.totalTokens)
        const size = num(u.modelContextWindow)
        if (used || size) {
          this.setContext(used, size, out)
          out.stateChanged = true
        }
        return out
      }
      case 'account/rateLimits/updated': {
        const r = isObj(p.rateLimits) ? p.rateLimits : {}
        const wins = [quotaWindow(r.primary), quotaWindow(r.secondary)].filter((w): w is NonNullable<typeof w> => !!w)
        if (!wins.length) return out
        // Codex: cửa sổ 5 giờ + tuần (gói trả tiền) hoặc một cửa sổ dài (gói free): cửa sổ ≤ 6 giờ là "5 giờ", còn lại "dài".
        const short = wins.find((w) => (w.mins ?? 0) > 0 && (w.mins ?? 0) <= 360)
        const long = wins.find((w) => w !== short)
        const strip = (w: (typeof wins)[number]): { utilization: number; resetsAt: number } => ({ utilization: w.utilization, resetsAt: w.resetsAt })
        this.patchState({ quota: { ...(short ? { fiveHour: strip(short) } : {}), ...(long ? { sevenDay: strip(long) } : {}) } })
        out.stateChanged = true
        return out
      }
      case 'serverRequest/resolved': {
        // Codex tự đóng yêu cầu (lượt bị ngắt, agent duyệt tự trả lời…): thẻ còn chờ thì huỷ.
        const id = `${this.askPrefix}${String(p.requestId)}`
        const cur = this.byId.get(`ask-${id}`)
        if (cur?.kind === 'ask' && cur.state === 'pending') {
          const it = this.resolveAsk(id, 'cancelled')
          if (it) out.changed.push(it)
          out.stateChanged = this.leaveWaiting()
        }
        return out
      }
      case 'error': {
        const e = isObj(p.error) ? p.error : {}
        const text = str(e.message) || tr('chat.codex.error')
        out.changed.push(this.addNotice(p.willRetry === true ? 'warn' : 'error', p.willRetry === true ? tr('chat.retryingWith', { message: text }) : text))
        return out
      }
      case 'warning':
      case 'guardianWarning':
        if (str(p.message)) out.changed.push(this.addNotice('warn', str(p.message)))
        return out
      case 'thread/compacted':
        this.onCompact(str(p.turnId), 'event', out)
        return out
      case 'model/rerouted':
        if (str(p.toModel)) {
          this.patchState({ model: str(p.toModel) })
          out.stateChanged = true
        }
        return out
      case 'thread/started': {
        const t = isObj(p.thread) ? p.thread : {}
        if (this.threadId && str(t.id) && str(t.id) !== this.threadId) {
          this.kidNames.set(str(t.id), { nickname: str(t.agentNickname), role: str(t.agentRole) })
          return out
        }
        if (str(t.id) && !this.threadId) {
          this.threadId = str(t.id)
          this.patchState({ sessionId: this.threadId })
          out.stateChanged = true
        }
        return out
      }
      default:
        return out
    }
  }

  /** Thêm một item đã xong (nạp lịch sử từ rollout). */
  addCompletedItem(item: Json, turnId: string): ChatItem[] {
    const out: CodexIngested = { changed: [], stateChanged: false }
    this.onItem(item, turnId, true, out)
    return out.changed
  }

  /** Số token context (lịch sử: event token_count). Con số đầu tiên sau khi nén là context sau nén. */
  setContext(used: number | undefined, size: number | undefined, out: CodexIngested = { changed: [], stateChanged: false }): void {
    this.patchState({ ...(used ? { contextUsed: used } : {}), ...(size ? { contextSize: size } : {}) })
    const c = this.lastCompact
    if (!c?.open || !used || c.pre === undefined) return
    c.open = false
    const it = this.byId.get(c.itemId)
    if (it?.kind !== 'compact' || used >= c.pre) return
    const next: ChatItem = { ...it, postTokens: used }
    this.put(next)
    this.changed(out, next)
  }

  /** Bắt đầu nén: nhớ context trước khi nén. */
  startCompact(): void {
    this.compactPre ??= this.state.contextUsed
  }

  /** Lượt vừa xong chỉ có nén context (không gõ gì) → người dùng tự nén (lịch sử không ghi lý do). */
  markCompactManual(): void {
    const it = this.lastCompact ? this.byId.get(this.lastCompact.itemId) : undefined
    if (it?.kind === 'compact') this.put({ ...it, trigger: 'manual' })
  }

  /** Dòng tổng kết một lượt (nạp lịch sử: task_complete / turn_aborted). */
  addTurn(durationMs: number, outcome: string): ChatItem {
    this.seg = null
    this.compactPre = undefined
    const turn: ChatItem = { kind: 'turn', id: `t-${++this.seq}`, at: this.now(), durationMs, outcome }
    this.put(turn)
    return turn
  }

  pendingAsk(): boolean {
    return this.items.some((i) => i.kind === 'ask' && i.state === 'pending')
  }

  // ---- nội bộ ----

  protected override put(item: ChatItem): void {
    super.put(item)
    // Mục khác chen vào sau mục assistant đang gom: khối sau phải vào một mục assistant mới (giữ thứ tự hiện).
    if (this.seg && item.id !== this.seg.itemId && this.items[this.items.length - 1] === item) this.seg = null
  }

  /** Mốc nén; cùng một lần nén báo qua hai đường thì chỉ giữ một mốc. */
  private onCompact(turnId: string, via: 'item' | 'event', out: CodexIngested): void {
    const last = this.lastCompact
    if (last && last.turnId === turnId && (via === 'event' || last.via === 'event')) {
      last.via = 'item'
      return
    }
    const pre = this.compactPre
    const now = this.state.contextUsed
    this.compactPre = undefined
    // Codex báo số token mới trước khi báo nén xong. Không thấy lúc bắt đầu nén (lịch sử chỉ đọc phần cuối file) thì chỉ
    // biết con số sau.
    const post = now !== undefined && (pre === undefined ? via === 'item' : now < pre) ? now : undefined
    const item = this.addCompactMark(this.manualCompact ? 'manual' : 'auto', pre, post)
    this.manualCompact = false
    this.lastCompact = { itemId: item.id, turnId, via, pre, open: post === undefined }
    this.changed(out, item)
  }

  // ---- agent con và tác vụ ----

  /** Thêm / thay một tác vụ trong danh sách của phiên; tác vụ đã xong chỉ giữ vài cái mới nhất. */
  private putTask(task: ChatTask): void {
    const top = this.top
    const cur = top.state.tasks ?? []
    const list = cur.some((t) => t.id === task.id) ? cur.map((t) => (t.id === task.id ? task : t)) : [...cur, task]
    let extra = list.filter((t) => t.status !== 'running').length - DONE_TASKS_MAX
    top.patchState({ tasks: list.filter((t) => t.status === 'running' || extra-- <= 0) })
  }

  private patchTask(id: string, patch: Partial<ChatTask>): void {
    const cur = this.top.state.tasks?.find((t) => t.id === id)
    if (cur) this.putTask({ ...cur, ...patch })
  }

  /** Thẻ Task `blockId` đã mở thread `threadId`. */
  private linkKid(threadId: string, blockId: string, description: string, out: CodexIngested): void {
    const top = this.top
    if (top.history || !threadId || threadId === top.threadId || top.kids.has(threadId)) return
    const model = new CodexChatModel()
    model.top = top
    model.threadId = threadId
    model.now = top.now
    top.kids.set(threadId, { owner: this, blockId, model })
    const name = top.kidNames.get(threadId)
    top.kidNames.delete(threadId)
    const agentType = [name?.nickname, name?.role].filter(Boolean).join(' · ')
    this.putTask({
      id: threadId,
      toolUseId: blockId,
      kind: 'agent',
      description,
      ...(agentType ? { agentType } : {}),
      // Agent con của Codex luôn chạy song song với agent chính.
      background: true,
      status: 'running',
      startedAt: Date.now()
    })
    this.updateBlock(blockId, (b) => (b.type === 'tool' ? { ...b, taskId: threadId } : b), out)
    out.stateChanged = true
    const early = top.orphans.get(threadId) ?? []
    top.orphans.delete(threadId)
    for (const m of early) {
      const r = top.ingestCodex(m)
      for (const it of r.changed) top.changed(out, it)
    }
  }

  /** Các khối của agent con để hiện trong thẻ Task. Cả thẻ gửi lại sang giao diện mỗi lần đổi nên chữ, ảnh phải giữ nhỏ. */
  private childBlocks(): ChatBlock[] {
    const blocks = this.items
      .flatMap((i) => (i.kind === 'assistant' ? i.blocks : []))
      .slice(-CHILD_BLOCKS_MAX)
      .map((b): ChatBlock => {
        if (b.type !== 'tool') return b
        const long = !!b.output && b.output.length > CHILD_OUTPUT_MAX
        return { ...b, input: clipInput(b.input), ...(long ? { output: b.output!.slice(0, CHILD_OUTPUT_MAX), truncated: true } : {}) }
      })
    return stripImages(blocks, CHILD_IMAGES_KEPT).blocks
  }

  /** Vẽ lại thẻ Task của agent con (lồng nhau thì vẽ lại tiếp lên tới danh sách chính). */
  private syncKid(threadId: string, out: CodexIngested): void {
    const kid = this.top.kids.get(threadId)
    if (!kid) return
    const children = kid.model.childBlocks()
    const nested = kid.owner !== this.top
    kid.owner.updateBlock(kid.blockId, (b) => (b.type === 'tool' ? { ...b, children } : b), nested ? { changed: [], stateChanged: false } : out)
    if (nested && kid.owner.threadId) this.syncKid(kid.owner.threadId, out)
  }

  /** Thông báo của một thread khác thread chính. */
  private ingestForeign(threadId: string, msg: Json, out: CodexIngested): CodexIngested {
    const kid = this.kids.get(threadId)
    if (!kid) {
      // Chưa biết ai mở: giữ lại chờ thẻ Task. Thread nội bộ (duyệt quyền tự động, review…) không bao giờ có thẻ → bỏ dần.
      const list = this.orphans.get(threadId) ?? []
      if (list.length < ORPHAN_MAX) list.push(msg)
      this.orphans.set(threadId, list)
      return out
    }
    const method = str(msg.method)
    const p = isObj(msg.params) ? msg.params : {}
    const before = this.state.tasks
    const r = kid.model.ingestCodex(msg)
    switch (method) {
      case 'turn/started':
        this.patchTask(threadId, { status: 'running', endedAt: undefined })
        break
      case 'turn/completed': {
        const status = isObj(p.turn) ? str(p.turn.status) : ''
        const text = kid.model
          .childBlocks()
          .filter((b) => b.type === 'text')
          .at(-1)
        this.endTask(threadId, status === 'failed' ? 'failed' : status === 'interrupted' ? 'stopped' : 'completed', text?.type === 'text' ? text.text.slice(0, 500) : undefined)
        this.cancelAsks(threadId, out)
        break
      }
      case 'item/started': {
        const tool = isObj(p.item) ? toolOf(p.item) : null
        const cur = this.state.tasks?.find((t) => t.id === threadId)
        if (tool && cur) this.patchTask(threadId, { activity: activityOf(tool), toolUses: (cur.toolUses ?? 0) + 1 })
        break
      }
      case 'thread/tokenUsage/updated': {
        const total = isObj(p.tokenUsage) && isObj(p.tokenUsage.total) ? num(p.tokenUsage.total.totalTokens) : undefined
        if (total) this.patchTask(threadId, { tokens: total })
        break
      }
    }
    if (r.changed.length) this.syncKid(threadId, out)
    if (this.state.tasks !== before) out.stateChanged = true
    return out
  }

  /** Item điều phối agent con: nối thẻ Task với thread, cập nhật trạng thái tác vụ. */
  private onAgentItem(item: Json, out: CodexIngested): void {
    if (this.top.history) return
    const id = str(item.id)
    if (str(item.type) === 'subAgentActivity') {
      const tid = str(item.agentThreadId)
      if (str(item.kind) === 'started') this.linkKid(tid, id, str(item.agentPath), out)
      else if (str(item.kind) === 'completed' && this.endTask(tid, 'completed')) out.stateChanged = true
      else if (str(item.kind) === 'interrupted' && this.endTask(tid, 'stopped')) out.stateChanged = true
      return
    }
    if (str(item.tool) === 'spawnAgent') for (const tid of arr(item.receiverThreadIds)) this.linkKid(str(tid), id, str(item.prompt).split('\n')[0].slice(0, 200), out)
    for (const [tid, s] of Object.entries(isObj(item.agentsStates) ? item.agentsStates : {})) {
      const status = isObj(s) ? str(s.status) : ''
      const end = status === 'completed' ? 'completed' : status === 'errored' ? 'failed' : status === 'interrupted' || status === 'shutdown' ? 'stopped' : null
      if (end && this.endTask(tid, end, isObj(s) ? str(s.message).slice(0, 500) : '')) out.stateChanged = true
    }
  }

  /** Huỷ thẻ còn chờ của một thread ('' = thread chính). */
  private cancelAsks(threadId: string, out: CodexIngested): void {
    for (const it of this.items.slice()) {
      if (it.kind !== 'ask' || it.state !== 'pending' || (this.askThread.get(it.requestId) ?? '') !== threadId) continue
      const next = this.resolveAsk(it.requestId, 'cancelled')
      if (next) this.changed(out, next)
      this.askThread.delete(it.requestId)
    }
    if (this.leaveWaiting()) out.stateChanged = true
  }

  /** Khối của item `codexId`, tìm cả trong các agent con. */
  private blockOf(codexId: string): ChatBlock | undefined {
    const at = this.blockAt.get(codexId)
    const owner = at ? this.byId.get(at.itemId) : undefined
    if (at && owner?.kind === 'assistant') return owner.blocks[at.index]
    for (const k of this.kids.values()) {
      const b = k.model.blockOf(codexId)
      if (b) return b
    }
    return undefined
  }

  /** Mục assistant để thêm khối mới của lượt `turnId`. */
  private segment(turnId: string): AssistantItem {
    const cur = this.seg ? this.byId.get(this.seg.itemId) : undefined
    if (cur?.kind === 'assistant' && this.seg?.turnId === turnId) return cur
    const item: AssistantItem = { kind: 'assistant', id: `a-${++this.seq}`, at: this.now(), blocks: [], ...(this.state.model ? { model: this.state.model } : {}) }
    this.put(item)
    this.seg = { itemId: item.id, turnId }
    return item
  }

  /**
   * `streaming` của mục assistant = đang nhận chữ (con trỏ nháy ở khối cuối). Tool đang chạy thì không: renderer
   * tự hiện "đang làm…" khi lượt bận mà không có gì đang stream.
   */
  private addBlock(codexId: string, turnId: string, block: ChatBlock, out: CodexIngested): void {
    const owner = this.segment(turnId)
    const next: AssistantItem = { ...owner, blocks: [...owner.blocks, block], streaming: block.type !== 'tool' }
    this.blockAt.set(codexId, { itemId: owner.id, index: owner.blocks.length })
    this.put(next)
    this.changed(out, next)
  }

  /** Đổi khối của item `codexId` (không có → false). `streaming` đặt lại cờ đang nhận chữ của mục chứa nó. */
  private updateBlock(codexId: string, fn: (b: ChatBlock) => ChatBlock, out: CodexIngested, streaming?: boolean): boolean {
    const at = this.blockAt.get(codexId)
    const owner = at ? this.byId.get(at.itemId) : undefined
    if (!at || owner?.kind !== 'assistant' || !owner.blocks[at.index]) return false
    const blocks = owner.blocks.slice()
    blocks[at.index] = fn(blocks[at.index])
    const next: AssistantItem = { ...owner, blocks, ...(streaming !== undefined ? { streaming } : {}) }
    this.put(next)
    this.changed(out, next)
    return true
  }

  private changed(out: CodexIngested, item: ChatItem): void {
    const i = out.changed.findIndex((c) => c.id === item.id)
    if (i >= 0) out.changed[i] = item
    else out.changed.push(item)
  }

  private appendText(codexId: string, turnId: string, type: 'text' | 'thinking', delta: string, out: CodexIngested): void {
    if (!delta) return
    const ok = this.updateBlock(codexId, (b) => (b.type === 'text' || b.type === 'thinking' ? { ...b, text: b.text + delta } : b), out, true)
    if (!ok && delta.trim()) this.addBlock(codexId, turnId, { type, text: delta }, out)
  }

  private appendOutput(codexId: string, delta: string, out: CodexIngested): void {
    if (!delta) return
    this.updateBlock(
      codexId,
      (b) => {
        if (b.type !== 'tool' || b.truncated) return b
        const text = (b.output ?? '') + delta
        return { ...b, ...clip(text) }
      },
      out
    )
  }

  private onItem(item: Json, turnId: string, done: boolean, out: CodexIngested): void {
    const id = str(item.id)
    const type = str(item.type)
    if (!id) return
    switch (type) {
      case 'userMessage':
      case 'hookPrompt':
        // Lời người dùng do app tự thêm khi gửi (addUser); lịch sử đọc riêng (codexHistory.ts).
        return
      case 'agentMessage': {
        const text = str(item.text)
        // Kết quả review đã hiện từ exitedReviewMode: Codex nhắc lại y nguyên bằng một agentMessage.
        if (this.reviewText && text.trim() === this.reviewText && !this.blockAt.has(id)) return
        if (this.blockAt.has(id)) {
          if (done) this.updateBlock(id, (b) => (b.type === 'text' && text ? { ...b, text } : b), out, false)
        } else if (text || !done) {
          // Mở khối ngay cả khi chưa có chữ: delta sau ghép vào đúng chỗ.
          this.addBlock(id, turnId, { type: 'text', text }, out)
          if (done) this.updateBlock(id, (b) => b, out, false)
        }
        return
      }
      case 'reasoning': {
        if (!done) return
        const text = reasoningText(item)
        if (this.blockAt.has(id)) this.updateBlock(id, (b) => (b.type === 'thinking' && text.trim() ? { ...b, text } : b), out, false)
        else if (text.trim()) {
          this.addBlock(id, turnId, { type: 'thinking', text }, out)
          this.updateBlock(id, (b) => b, out, false)
        }
        return
      }
      case 'plan': {
        const text = str(item.text)
        if (!done || !text.trim()) return
        if (this.blockAt.has(id)) this.updateBlock(id, (b) => (b.type === 'text' ? { ...b, text } : b), out, false)
        else {
          this.addBlock(id, turnId, { type: 'text', text }, out)
          this.updateBlock(id, (b) => b, out, false)
        }
        return
      }
      case 'contextCompaction':
        if (!done) this.startCompact()
        else this.onCompact(turnId, 'item', out)
        if (!!this.state.compacting === done && !this.history) {
          this.patchState({ compacting: !done })
          out.stateChanged = true
        }
        return
      case 'enteredReviewMode':
        if (done) this.changed(out, this.addNotice('info', tr('chat.codex.reviewStart')))
        return
      case 'exitedReviewMode': {
        if (!done) return
        const review = str(item.review).trim()
        const shown = this.items.some((i) => i.kind === 'assistant' && i.id === this.seg?.itemId && i.blocks.some((b) => b.type === 'text' && b.text.trim() === review))
        if (review && !shown) {
          this.addBlock(id, turnId, { type: 'text', text: review }, out)
          this.updateBlock(id, (b) => b, out, false)
        }
        this.reviewText = review
        this.changed(out, this.addNotice('info', tr('chat.codex.reviewDone')))
        return
      }
    }
    const agentItem = type === 'collabAgentToolCall' || type === 'subAgentActivity'
    const tool = toolOf(item)
    if (!tool) {
      if (agentItem) this.onAgentItem(item, out)
      return
    }
    if (!this.blockAt.has(id)) this.addBlock(id, turnId, { type: 'tool', toolUseId: id, name: tool.name, input: tool.input, state: 'running' }, out)
    if (type === 'commandExecution') {
      if (done) this.procs.delete(id)
      else if (str(item.processId)) this.procs.set(id, str(item.processId))
    }
    if (!done) {
      if (agentItem) this.onAgentItem(item, out)
      return
    }
    const output = toolOutput(item)
    const images = toolImages(item)
    this.updateBlock(
      id,
      (b) => {
        if (b.type !== 'tool') return b
        // Lệnh đã stream output: giữ bản stream nếu bản cuối trống.
        const text = output || b.output || ''
        return { ...b, name: tool.name, input: tool.input, state: toolState(item), ...(text ? clip(text) : {}), ...(images.length ? { images } : {}) }
      },
      out
    )
    if (images.length) for (const it of this.trimImages()) this.changed(out, it)
    if (agentItem) this.onAgentItem(item, out)
    // Lệnh nền của phiên vừa chạy xong.
    if (type === 'commandExecution' && this.endTask(id, toolState(item) === 'ok' ? 'completed' : 'failed')) out.stateChanged = true
  }

  private onTurnCompleted(turn: Json, out: CodexIngested): CodexIngested {
    // Đóng các mục assistant đang stream và tool còn chạy (trừ lệnh đã biết là chạy nền).
    const live = new Set((this.top.state.tasks ?? []).filter((t) => t.status === 'running').map((t) => t.id))
    const open = (b: ChatBlock): boolean => b.type === 'tool' && b.state === 'running' && !(b.taskId && live.has(b.taskId))
    for (const it of this.items) {
      if (it.kind !== 'assistant') continue
      const running = it.blocks.some(open)
      if (!it.streaming && !running) continue
      const next: AssistantItem = {
        ...it,
        streaming: false,
        blocks: it.blocks.map((b) => (b.type === 'tool' && open(b) ? { ...b, state: 'error' as const } : b))
      }
      this.put(next)
      this.changed(out, next)
    }
    const status = str(turn.status)
    const interrupted = status === 'interrupted' || (status === 'failed' && this.interruptAskedCodex)
    this.interruptAskedCodex = false
    const started = this.codexTurnStartedAt
    this.codexTurnStartedAt = null
    // Như Claude (protocol.ts): không nhỏ hơn số giây vừa đếm trên màn hình.
    const durationMs = Math.max(num(turn.durationMs) ?? 0, started ? Date.now() - started : 0)
    this.seg = null
    this.reviewText = ''
    this.manualCompact = false
    this.compactPre = undefined
    this.orphans.clear()
    const item: ChatItem = {
      kind: 'turn',
      id: `t-${++this.seq}`,
      at: this.now(),
      durationMs,
      outcome: interrupted ? 'interrupted' : status === 'failed' ? 'error_during_execution' : 'success'
    }
    this.put(item)
    this.changed(out, item)
    const err = isObj(turn.error) ? turn.error : null
    if (err && !interrupted && str(err.message)) this.changed(out, this.addNotice('error', [str(err.message), str(err.additionalDetails)].filter(Boolean).join('\n')))
    if (str(turn.id) === this.turnId) this.turnId = undefined
    this.doneTurn = str(turn.id)
    // Thẻ xin quyền của lượt đã hết: không còn ai chờ (thẻ của agent con còn chạy nền thì vẫn chờ).
    this.cancelAsks('', out)
    out.stateChanged = true
    this.patchState({ phase: this.state.phase === 'off' ? 'off' : this.pendingAsk() ? 'waiting' : 'idle', compacting: false })
    return out
  }

  private onServerRequest(rpcId: number | string, method: string, p: Json, out: CodexIngested): CodexIngested {
    const requestId = `${this.askPrefix}${String(rpcId)}`
    const itemId = str(p.itemId)
    const reason = str(p.reason)
    let tool: string
    let input: unknown
    let canRemember = false
    switch (method) {
      case 'item/commandExecution/requestApproval': {
        tool = 'Bash'
        input = { command: commandText(p), ...(str(p.cwd) ? { cwd: str(p.cwd) } : {}) }
        // "Luôn cho phép" = acceptForSession (chỉ khi Codex cho chọn: availableDecisions).
        const avail = arr(p.availableDecisions)
        canRemember = !avail.length || avail.includes('acceptForSession')
        break
      }
      case 'item/fileChange/requestApproval': {
        tool = 'ApplyPatch'
        // Thẻ xin quyền không mang nội dung sửa: lấy từ khối fileChange (item/started đến trước).
        const block = this.blockOf(itemId)
        input = block?.type === 'tool' ? block.input : { changes: [] }
        canRemember = true
        break
      }
      case 'item/permissions/requestApproval':
        tool = 'Permissions'
        input = { permissions: p.permissions ?? {}, ...(str(p.cwd) ? { cwd: str(p.cwd) } : {}) }
        canRemember = true
        break
      case 'item/tool/requestUserInput': {
        // Câu hỏi cho người dùng: vẽ như AskUserQuestion của Claude (trả lời qua updatedInput.answers).
        tool = 'AskUserQuestion'
        const questions = arr(p.questions)
          .filter(isObj)
          .map((q) => ({
            id: str(q.id),
            question: str(q.question),
            header: str(q.header),
            multiSelect: false,
            options: arr(q.options)
              .filter(isObj)
              .map((o) => ({ label: str(o.label), description: str(o.description) }))
          }))
        input = { questions }
        break
      }
      case 'mcpServer/elicitation/request':
        if (str(p.mode) !== 'url') {
          out.reply = { rpcId, result: { action: 'decline', content: null, _meta: null } }
          this.changed(out, this.addNotice('warn', tr('chat.codex.elicitationDeclined', { server: str(p.serverName) })))
          return out
        }
        tool = 'MCP'
        input = { server: str(p.serverName), message: str(p.message), url: str(p.url) }
        break
      case 'applyPatchApproval':
      case 'execCommandApproval':
        // API cũ (v1) không dùng với thread/start: từ chối cho an toàn.
        out.reply = { rpcId, result: { decision: 'denied' } }
        return out
      default:
        out.reply = { rpcId, error: `stag.ai does not support the request ${method}` }
        return out
    }
    const item: AskItem = {
      kind: 'ask',
      id: `ask-${requestId}`,
      at: this.now(),
      requestId,
      ...(itemId ? { toolUseId: itemId } : {}),
      tool,
      input,
      ...(reason ? { reason } : {}),
      canRemember,
      state: 'pending'
    }
    const from = str(p.threadId)
    if (from && this.threadId && from !== this.threadId) this.askThread.set(requestId, from)
    this.put(item)
    this.changed(out, item)
    out.codexAsk = { rpcId, method, params: p, item }
    out.stateChanged = this.setPhase('waiting')
    return out
  }
}

/**
 * Câu trả lời (`result`) cho một yêu cầu của app-server theo lựa chọn ở thẻ. `updatedInput` (AskUserQuestion):
 * `{ answers: { "<câu hỏi>": "nhãn, nhãn" } }` như thẻ của Claude.
 */
export function codexAnswer(ask: Pick<CodexAsk, 'method' | 'params' | 'item'>, behavior: 'allow' | 'deny', remember: boolean, updatedInput?: unknown): unknown {
  switch (ask.method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval':
      return { decision: behavior === 'allow' ? (remember ? 'acceptForSession' : 'accept') : 'decline' }
    case 'item/permissions/requestApproval': {
      const req = isObj(ask.params.permissions) ? ask.params.permissions : {}
      // Cho phép = cấp đúng phần được xin (bỏ trường null); từ chối = không cấp gì.
      const granted: Json = {}
      if (behavior === 'allow') for (const [k, v] of Object.entries(req)) if (v !== null && v !== undefined) granted[k] = v
      return { permissions: granted, scope: remember ? 'session' : 'turn' }
    }
    case 'item/tool/requestUserInput': {
      const qs = arr(isObj(ask.item.input) ? ask.item.input.questions : []).filter(isObj)
      const given = isObj(updatedInput) && isObj(updatedInput.answers) ? updatedInput.answers : {}
      const answers: Json = {}
      if (behavior === 'allow') {
        for (const q of qs) {
          const v = given[str(q.question)]
          if (typeof v === 'string' && v) answers[str(q.id)] = { answers: v.split(', ') }
        }
      }
      return { answers }
    }
    case 'mcpServer/elicitation/request':
      return { action: behavior === 'allow' ? 'accept' : 'decline', content: null, _meta: null }
    default:
      return {}
  }
}
