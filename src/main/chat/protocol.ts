// Mô hình hội thoại của ô chat: biến từng dòng stdout của `claude -p --output-format stream-json
// --include-partial-messages` thành danh sách `ChatItem` + `ChatState` (shared/chat.ts). Thuần dữ liệu, không I/O,
// để thử bằng chuỗi sự kiện thật (xem protocol.test.ts).
import { CHAT_IMAGES_KEPT, CHAT_OUTPUT_MAX, type ChatBlock, type ChatImage, type ChatItem, type ChatState, type ChatTask, type ChatWorkflow, type ChatWorkflowAgent } from '@shared/chat'
import type { PermissionMode } from '@shared/types'
import { t as tr } from '@shared/i18n'

/** Giữ tối đa chừng này mục trong bộ nhớ; vượt thì bỏ TRIM_ITEMS mục cũ nhất. */
const MAX_ITEMS = 1500
const TRIM_ITEMS = 300
/** Việc bên trong agent con: mỗi lần đổi, cả mục được gửi lại sang renderer nên phải giữ nhỏ (số khối, chữ, ảnh mỗi tool). */
const CHILDREN_KEPT = 200
export const CHILD_OUTPUT_MAX = 4_000
export const CHILD_IMAGES_KEPT = 4
/** Số tác vụ đã xong còn giữ trong state.tasks. */
const TASKS_DONE_KEPT = 10

type AssistantItem = Extract<ChatItem, { kind: 'assistant' }>
type AskItem = Extract<ChatItem, { kind: 'ask' }>
type ToolBlock = Extract<ChatBlock, { type: 'tool' }>

type Json = Record<string, unknown>

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** Số token đang nằm trong context theo usage của một message (input + cache). */
function contextTokens(usage: unknown): number | undefined {
  if (!isObj(usage)) return undefined
  const sum = (num(usage.input_tokens) ?? 0) + (num(usage.cache_creation_input_tokens) ?? 0) + (num(usage.cache_read_input_tokens) ?? 0)
  return sum > 0 ? sum : undefined
}

/** Khối ảnh base64 của API → ảnh để hiện (ảnh theo URL / file_id thì không có dữ liệu). */
export function imageOf(block: unknown): ChatImage | undefined {
  if (!isObj(block) || block.type !== 'image' || !isObj(block.source)) return undefined
  const { type, media_type, data } = block.source
  return type === 'base64' && str(data) && str(media_type).startsWith('image/') ? { mediaType: str(media_type), data: str(data) } : undefined
}

/** Nội dung tool_result (chuỗi hoặc mảng khối) → chữ. `skipImages`: ảnh đã lấy riêng thì không cần dòng "[ảnh]" thay chỗ. */
export function resultText(content: unknown, skipImages = false): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((c) => {
      if (!isObj(c)) return ''
      if (c.type === 'text') return str(c.text)
      if (c.type === 'image') return skipImages && imageOf(c) ? '' : tr('chat.imagePlaceholder')
      return c.type === 'document' ? tr('chat.docPlaceholder') : ''
    })
    .filter(Boolean)
    .join('\n')
}

function clip(text: string, max = CHAT_OUTPUT_MAX): { text: string; truncated: boolean } {
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false }
}

/** Tham số tool bên trong agent con: chữ dài (nội dung file ghi, diff…) chỉ giữ phần đầu. Không có gì dài → trả lại đúng đối tượng cũ. */
export function clipInput(v: unknown): unknown {
  if (typeof v === 'string') return v.length > CHILD_OUTPUT_MAX ? `${v.slice(0, CHILD_OUTPUT_MAX)}\n${tr('chat.inputCut', { count: v.length - CHILD_OUTPUT_MAX })}` : v
  if (Array.isArray(v)) {
    const out = v.map(clipInput)
    return out.some((x, i) => x !== v[i]) ? out : v
  }
  if (!isObj(v)) return v
  const out = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clipInput(x)]))
  return Object.keys(v).some((k) => out[k] !== v[k]) ? out : v
}

/** Mức quyền CLI báo → mức quyền của app (dontAsk… không có trong app → undefined). "manual" = tên mới của "default". */
export function permissionFromCli(mode: unknown): PermissionMode | undefined {
  if (mode === 'manual') return 'default'
  if (mode === 'default' || mode === 'acceptEdits' || mode === 'auto' || mode === 'plan') return mode
  return mode === 'bypassPermissions' ? 'fullAccess' : undefined
}

/** Kết quả lệnh `/`: bỏ thẻ <local-command-stdout> và mã màu terminal. */
export function commandText(raw: string): string {
  return raw
    .replace(/<\/?local-command-(?:stdout|stderr)>/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*m/g, '')
    .trim()
}

/** Tên lệnh trong tin bắt đầu bằng `/` ("/compact giữ phần test" → "compact"). */
function slashName(text: string): string | undefined {
  return /^\/([\w:.-]+)(?:\s|$)/.exec(text.trim())?.[1]
}

/** Agent con chạy xong: lời báo cáo thật nằm ở tool_use_result (nội dung tool_result kèm lời dặn cho model). */
function agentReport(ev: Json): string | undefined {
  const r = isObj(ev.tool_use_result) ? ev.tool_use_result : isObj(ev.toolUseResult) ? ev.toolUseResult : null
  if (!r || r.status !== 'completed' || !str(r.agentId) || !Array.isArray(r.content)) return undefined
  return resultText(r.content) || undefined
}

/** Đổi khối tool `id` ở bất kỳ tầng nào (agent con lồng nhau). Không thấy → trả lại đúng mảng cũ. */
function mapTool(blocks: ChatBlock[], id: string, fn: (b: ToolBlock) => ToolBlock): ChatBlock[] {
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    if (b.type !== 'tool') continue
    let next = b
    if (b.toolUseId === id) next = fn(b)
    else if (b.children) {
      const children = mapTool(b.children, id, fn)
      if (children !== b.children) next = { ...b, children }
    }
    if (next === b) continue
    const out = blocks.slice()
    out[i] = next
    return out
  }
  return blocks
}

function findTool(blocks: ChatBlock[], id: string): ToolBlock | undefined {
  for (const b of blocks) {
    if (b.type !== 'tool') continue
    if (b.toolUseId === id) return b
    const inner = b.children && findTool(b.children, id)
    if (inner) return inner
  }
  return undefined
}

/**
 * Đóng tool còn "đang chạy" (kèm mọi việc bên trong nó). `deep`: cả việc bên trong tool đã xong — agent con chạy nền có tool
 * mở nó xong từ lâu mà bên trong vẫn chạy, nên hết lượt thì không đụng tới. Không có gì để đóng → trả lại đúng mảng cũ.
 */
function closeTools(blocks: ChatBlock[], deep: boolean, state: ToolBlock['state'] = 'error'): ChatBlock[] {
  let hit = false
  const out = blocks.map((b): ChatBlock => {
    if (b.type !== 'tool') return b
    const running = b.state === 'running'
    const children = b.children && (deep || running) ? closeTools(b.children, true, state) : b.children
    if (!running && children === b.children) return b
    hit = true
    return { ...b, ...(running ? { state } : {}), ...(children ? { children } : {}) }
  })
  return hit ? out : blocks
}

function countImages(blocks: ChatBlock[]): number {
  let n = 0
  for (const b of blocks) if (b.type === 'tool') n += (b.images?.length ?? 0) + (b.children ? countImages(b.children) : 0)
  return n
}

/** Giữ `budget` ảnh mới nhất trong các khối, ảnh cũ hơn thành dòng "[ảnh]" trong output. */
export function stripImages(blocks: ChatBlock[], budget: number): { blocks: ChatBlock[]; left: number } {
  let left = budget
  let out = blocks
  for (let i = blocks.length - 1; i >= 0; i--) {
    let b = blocks[i]
    if (b.type !== 'tool') continue
    if (b.images?.length) {
      const keep = Math.min(left, b.images.length)
      left -= keep
      const gone = b.images.length - keep
      if (gone) {
        const { images, ...rest } = b
        const marks = Array<string>(gone).fill(tr('chat.imagePlaceholder')).join('\n')
        b = { ...rest, output: b.output ? `${b.output}\n${marks}` : marks, ...(keep ? { images: images.slice(-keep) } : {}) }
      }
    }
    if (b.children) {
      const r = stripImages(b.children, left)
      left = r.left
      if (r.blocks !== b.children) b = { ...b, children: r.blocks }
    }
    if (b === blocks[i]) continue
    if (out === blocks) out = blocks.slice()
    out[i] = b
  }
  return { blocks: out, left }
}

function taskKind(type: string, agentType: string): ChatTask['kind'] {
  if (/workflow/.test(type)) return 'workflow'
  if (agentType || /agent|teammate/.test(type)) return 'agent'
  return /bash|shell/.test(type) ? 'shell' : 'other'
}

/** Agent của một workflow giữ lại để hiện; nhiều hơn thì chỉ đếm. */
const WORKFLOW_AGENTS_KEPT = 200

/** `workflow_progress` (danh sách đầy đủ mỗi lần): các giai đoạn, rồi từng agent. */
function workflowProgress(list: unknown[]): Pick<ChatWorkflow, 'phases' | 'agents' | 'more'> {
  const rows = list.filter(isObj)
  const heads = rows.filter((x) => x.type === 'workflow_phase')
  const all = rows
    .filter((x) => x.type === 'workflow_agent')
    .map((x, i): ChatWorkflowAgent => {
      const error = str(x.error).trim()
      const result = str(x.resultPreview).trim() || error
      // Dừng workflow: CLI vẫn ghi "error" cho agent dở dang, chỉ khác ở lý do (2.1.358).
      const state = /^stopped because/i.test(error) ? 'stopped' : str(x.state)
      return {
        id: num(x.index) ?? i + 1,
        label: str(x.label) || `#${num(x.index) ?? i + 1}`,
        phase: heads.findIndex((h) => h.index === x.phaseIndex),
        state: /done|complete|success/.test(state) ? 'done' : /fail|error/.test(state) ? 'failed' : /stop|kill|cancel|skip/.test(state) ? 'stopped' : num(x.startedAt) ? 'running' : 'queued',
        model: str(x.model) || undefined,
        tokens: num(x.tokens),
        tools: num(x.toolCalls),
        startedAt: num(x.startedAt),
        ms: num(x.durationMs),
        result: result ? result.slice(0, 300) : undefined
      }
    })
  const more = all.length - WORKFLOW_AGENTS_KEPT
  return { phases: heads.map((h) => str(h.title)), agents: all.slice(0, WORKFLOW_AGENTS_KEPT), more: more > 0 ? more : undefined }
}

/** Workflow đã dừng: agent còn dở không bao giờ báo xong nữa. */
const settleWorkflow = (w: ChatWorkflow): ChatWorkflow =>
  w.status === 'running' ? w : { ...w, agents: w.agents.map((a) => (a.state === 'running' || a.state === 'queued' ? { ...a, state: 'stopped' } : a)) }

/** Tiến trình thoát: workflow đang chạy dừng theo. */
function stopWorkflows(blocks: ChatBlock[]): ChatBlock[] {
  if (!blocks.some((b) => b.type === 'tool' && b.workflow?.status === 'running')) return blocks
  return blocks.map((b) => (b.type === 'tool' && b.workflow?.status === 'running' ? { ...b, workflow: settleWorkflow({ ...b.workflow, status: 'stopped', endedAt: Date.now() }) } : b))
}

function taskStatus(v: unknown): ChatTask['status'] | undefined {
  switch (v) {
    case 'pending':
    case 'running':
      return 'running'
    case 'completed':
    case 'failed':
      return v
    case 'killed':
    case 'stopped':
    case 'cancelled':
      return 'stopped'
    default:
      return undefined
  }
}

export interface Ingested {
  /** Các mục vừa thêm / đổi (gửi sang renderer). */
  changed: ChatItem[]
  stateChanged: boolean
  /** Có thẻ xin quyền mới (session cần nhớ gợi ý để trả lời). */
  ask?: { item: AskItem; suggestions: unknown[] }
  /** Hội thoại vừa bị xoá trắng (/clear): gửi lại cả danh sách. */
  cleared?: boolean
  /** Context vừa đổi mà không có lượt model nào để đo lại (nén, /clear): session hỏi CLI số token mới. */
  contextStale?: boolean
}

export class ChatModel {
  items: ChatItem[] = []
  state: ChatState = { phase: 'off' }
  now: () => string = () => new Date().toISOString()
  /**
   * Cửa sổ context CLI thật sự dùng cho model này (get_context_usage). Có thể nhỏ hơn nhiều cửa sổ của model mà
   * `result` báo (Haiku 5.5: 400k / 1M), nên biết rồi thì dùng nó: % ở ô soạn khớp với bảng chi tiết và mốc tự nén.
   */
  window?: { model: string; size: number }

  protected seq = 0
  protected byId = new Map<string, ChatItem>()
  /** message.id (Anthropic) → có dựng từ stream_event (khối đã đủ, `assistant` chỉ để đối chiếu). */
  private streamed = new Set<string>()
  /** Khối đang stream: item id → (index khối của API → vị trí trong blocks). */
  private blockPos = new Map<string, Map<number, number>>()
  /** tool_use_id → json đang ghép dần. */
  private partialJson = new Map<string, string>()
  /** tool_use_id → id mục assistant chứa nó. */
  private toolOwner = new Map<string, string>()
  private turnStartedAt: number | null = null
  /** Người dùng vừa ngắt lượt: `result` lỗi kế tiếp là do ngắt, không phải lỗi thật. */
  private interruptAsked = false
  /** Lệnh `/` của lượt này đã hiện kết quả (`result` lặp lại đúng chữ đó). */
  private commandShown = false
  /** Lỗi API vừa hiện (`result` lỗi lặp lại đúng chữ đó). */
  private shownError = ''
  /** Số ảnh còn dữ liệu theo id mục, và tổng (xem trimImages). */
  private imageCount = new Map<string, number>()
  private imageTotal = 0
  /** toolUseId của agent con → số việc cũ đã bỏ bớt khỏi children. */
  private childrenGone = new Map<string, number>()

  // ---- thêm mục do chính app tạo ----

  addUser(text: string, origin: 'user' | 'agent' | 'app', opts: { from?: string; images?: number; imageData?: ChatImage[]; docs?: string[] } = {}): ChatItem {
    const images = opts.images ?? opts.imageData?.length
    const item: ChatItem = {
      kind: 'user',
      id: `u-${++this.seq}`,
      at: this.now(),
      text,
      origin,
      ...(opts.from ? { from: opts.from } : {}),
      ...(images ? { images } : {}),
      ...(opts.imageData?.length ? { imageData: opts.imageData } : {}),
      ...(opts.docs?.length ? { docs: opts.docs } : {})
    }
    this.put(item)
    return item
  }

  addNotice(level: 'info' | 'warn' | 'error', text: string): ChatItem {
    const item: ChatItem = { kind: 'notice', id: `n-${++this.seq}`, at: this.now(), level, text }
    this.put(item)
    return item
  }

  /** Kết quả một lệnh `/` chạy tại chỗ. Không có tên thì lấy từ tin `/…` gần nhất. */
  addCommand(text: string, opts: { name?: string; unavailable?: boolean } = {}): ChatItem {
    const name = opts.name || this.lastSlash()
    const item: ChatItem = { kind: 'command', id: `c-${++this.seq}`, at: this.now(), ...(name ? { name } : {}), text, ...(opts.unavailable ? { unavailable: true } : {}) }
    this.put(item)
    return item
  }

  /** Mốc nén context. */
  addCompactMark(trigger: unknown, preTokens?: number, postTokens?: number): ChatItem {
    const item: ChatItem = {
      kind: 'compact',
      id: `k-${++this.seq}`,
      at: this.now(),
      trigger: trigger === 'manual' ? 'manual' : 'auto',
      ...(preTokens ? { preTokens } : {}),
      ...(postTokens ? { postTokens } : {})
    }
    this.put(item)
    return item
  }

  /** Dòng tổng kết một lượt cũ (nạp lịch sử). */
  addPastTurn(durationMs: number, at = this.now()): ChatItem {
    const item: ChatItem = { kind: 'turn', id: `t-${++this.seq}`, at, durationMs, outcome: 'success' }
    this.put(item)
    return item
  }

  /** Người dùng bấm ngắt lượt đang chạy. */
  markInterrupt(): void {
    this.interruptAsked = true
  }

  /** Người dùng gửi một lượt: coi là đang bận cho tới khi `result`. */
  beginTurn(): void {
    if (this.turnStartedAt === null) this.turnStartedAt = Date.now()
    this.setPhase('busy')
  }

  /** Có lượt đang chạy (không tính agent con / lệnh nền chạy tiếp sau khi hết lượt). */
  get inTurn(): boolean {
    return this.turnStart !== null
  }

  /** Lúc lượt đang chạy bắt đầu (epoch ms), null = không có lượt. */
  get turnStart(): number | null {
    return this.turnStartedAt
  }

  /** Thẻ vừa được trả lời / huỷ: hết thẻ chờ thì về bận, hoặc rảnh nếu thẻ là của agent con chạy nền ngoài lượt. */
  leaveWaiting(): boolean {
    if (this.state.phase !== 'waiting' || this.items.some((i) => i.kind === 'ask' && i.state === 'pending')) return false
    return this.setPhase(this.inTurn ? 'busy' : 'idle')
  }

  setPhase(phase: ChatState['phase']): boolean {
    if (this.state.phase === phase) return false
    this.state = { ...this.state, phase }
    return true
  }

  patchState(patch: Partial<ChatState>): void {
    this.state = { ...this.state, ...patch }
  }

  /** Trả lời một thẻ xin quyền. */
  resolveAsk(requestId: string, state: AskItem['state']): ChatItem | undefined {
    const cur = this.byId.get(`ask-${requestId}`)
    if (!cur || cur.kind !== 'ask') return undefined
    const next: AskItem = { ...cur, state }
    this.put(next)
    return next
  }

  /** Tiến trình thoát: mọi thứ đang dang dở dừng lại. */
  closeAll(): ChatItem[] {
    const out: ChatItem[] = []
    for (const it of this.items) {
      if (it.kind === 'assistant') {
        const blocks = stopWorkflows(closeTools(it.blocks, true))
        if (!it.streaming && blocks === it.blocks) continue
        const next: AssistantItem = { ...it, streaming: false, blocks }
        this.put(next)
        out.push(next)
      } else if (it.kind === 'ask' && it.state === 'pending') {
        const next: AskItem = { ...it, state: 'cancelled' }
        this.put(next)
        out.push(next)
      }
    }
    const tasks = this.state.tasks?.map((x): ChatTask => (x.status === 'running' ? { ...x, status: 'stopped', endedAt: Date.now() } : x))
    this.state = { ...this.state, phase: 'off', compacting: false, ...(tasks ? { tasks } : {}) }
    this.turnStartedAt = null
    return out
  }

  /** Nạp lịch sử (đọc từ transcript) thay cho danh sách hiện tại. */
  load(items: ChatItem[]): void {
    this.items = []
    this.byId.clear()
    this.imageCount.clear()
    this.imageTotal = 0
    for (const it of items) {
      this.put(it)
      // Mục app tự đặt id (u-3, n-7, t-2…) trong lịch sử được dựng bằng một ChatModel khác: đánh số tiếp sau
      // để mục mới không trùng id (trùng thì `put` thay mục cũ tại chỗ, tin mới hiện lên đầu hội thoại).
      const n = /^[a-z]+-(\d+)$/.exec(it.id)
      if (n) this.seq = Math.max(this.seq, Number(n[1]))
    }
  }

  /** Quá CHAT_IMAGES_KEPT ảnh: bỏ dữ liệu ảnh cũ nhất. Trả về các mục đã đổi (gửi lại sang renderer). */
  trimImages(): ChatItem[] {
    const out: ChatItem[] = []
    if (this.imageTotal <= CHAT_IMAGES_KEPT) return out
    let left = CHAT_IMAGES_KEPT
    for (const it of this.items.slice().reverse()) {
      if (it.kind === 'user' && it.imageData?.length) {
        const keep = Math.min(left, it.imageData.length)
        left -= keep
        if (keep === it.imageData.length) continue
        const { imageData, ...rest } = it
        out.push({ ...rest, images: it.images ?? imageData.length, ...(keep ? { imageData: imageData.slice(-keep) } : {}) })
      } else if (it.kind === 'assistant') {
        const r = stripImages(it.blocks, left)
        left = r.left
        if (r.blocks !== it.blocks) out.push({ ...it, blocks: r.blocks })
      }
    }
    for (const it of out) this.put(it)
    return out
  }

  // ---- đọc một dòng stdout ----

  ingest(raw: unknown): Ingested {
    const out: Ingested = { changed: [], stateChanged: false }
    if (!isObj(raw)) return out
    const type = str(raw.type)
    // Tin của agent con: vào `children` của tool đã gọi nó. Kết quả tool của nó đi chung đường với tool thường (tìm theo id).
    const parent = str(raw.parent_tool_use_id)
    if (parent && type === 'assistant') return this.onChildAssistant(parent, raw, out)
    if (parent && (type === 'stream_event' || (type === 'system' && !str(raw.subtype).startsWith('task_')))) return out
    switch (type) {
      case 'system':
        return this.onSystem(raw, out)
      case 'stream_event':
        return this.onStream(raw, out)
      case 'assistant':
        return this.onAssistant(raw, out)
      case 'user':
        return this.onUser(raw, out)
      case 'rate_limit_event':
        return this.onRateLimit(raw, out)
      case 'result':
        return this.onResult(raw, out)
      case 'control_request':
        return this.onControlRequest(raw, out)
      case 'control_cancel_request': {
        const id = str(raw.request_id)
        const it = this.resolveAsk(id, 'cancelled')
        if (it) {
          out.changed.push(it)
          out.stateChanged = this.leaveWaiting()
        }
        return out
      }
      case 'conversation_reset':
        // /clear: hội thoại mới trong cùng tiến trình (id phiên mới tới ở `init` kế tiếp).
        this.clearConversation()
        out.cleared = true
        this.state = { ...this.state, contextUsed: undefined }
        out.stateChanged = true
        out.contextStale = true
        return out
      default:
        return out
    }
  }

  protected put(item: ChatItem): void {
    const had = this.byId.get(item.id)
    this.byId.set(item.id, item)
    const images = item.kind === 'user' ? (item.imageData?.length ?? 0) : item.kind === 'assistant' ? countImages(item.blocks) : 0
    const before = this.imageCount.get(item.id) ?? 0
    if (images !== before) {
      this.imageTotal += images - before
      if (images) this.imageCount.set(item.id, images)
      else this.imageCount.delete(item.id)
    }
    if (had) {
      const i = this.items.indexOf(had)
      if (i >= 0) this.items[i] = item
      else this.items.push(item)
    } else {
      this.items.push(item)
      // Phiên rất dài: bỏ bớt mục cũ nhất (transcript trên đĩa vẫn đủ).
      if (this.items.length > MAX_ITEMS) {
        for (const d of this.items.splice(0, TRIM_ITEMS)) {
          this.byId.delete(d.id)
          this.forget(d.id)
        }
      }
    }
  }

  /**
   * /clear: xoá trắng như CLI, chỉ để lại dòng "Phiên mới" và những tin gửi SAU lệnh (gửi lúc lệnh còn chờ). Hội thoại cũ vẫn
   * nằm trong transcript của nó trên đĩa.
   */
  clearConversation(): void {
    const at = this.items.findLastIndex((it) => it.kind === 'user' && /^\/(clear|reset|new)\b/.test(it.text))
    const kept = at < 0 ? [] : this.items.slice(at + 1)
    for (const it of this.items.slice(0, this.items.length - kept.length)) {
      this.byId.delete(it.id)
      this.forget(it.id)
    }
    this.items = []
    this.addNotice('info', tr('chat.newSession'))
    this.items.push(...kept)
  }

  /** Mục bị bỏ khỏi bộ nhớ: bỏ luôn dữ liệu phụ theo id của nó (không thì các map lớn mãi trong phiên dài). */
  protected forget(id: string): void {
    this.streamed.delete(id)
    this.blockPos.delete(id)
    this.imageTotal -= this.imageCount.get(id) ?? 0
    this.imageCount.delete(id)
    for (const [toolUseId, owner] of this.toolOwner) {
      if (owner !== id) continue
      this.toolOwner.delete(toolUseId)
      this.partialJson.delete(toolUseId)
      this.childrenGone.delete(toolUseId)
    }
  }

  private onSystem(ev: Json, out: Ingested): Ingested {
    const sub = str(ev.subtype)
    if (sub === 'init') {
      const model = str(ev.model)
      const mode = permissionFromCli(ev.permissionMode)
      this.state = {
        ...this.state,
        sessionId: str(ev.session_id) || this.state.sessionId,
        ...(model ? { model } : {}),
        ...(mode ? { permissionMode: mode } : {})
      }
      if (this.state.phase === 'starting' || this.state.phase === 'off') this.state = { ...this.state, phase: 'idle' }
      out.stateChanged = true
    } else if (sub === 'status') {
      const status = str(ev.status)
      if (status === 'requesting') {
        // Claude tự mở lượt (tác vụ nền vừa xong…): không có tin nào của người dùng gọi beginTurn.
        if (this.turnStartedAt === null) this.turnStartedAt = Date.now()
        if (this.state.phase !== 'waiting') out.stateChanged = this.setPhase('busy')
      }
      const mode = permissionFromCli(ev.permissionMode)
      const compacting = status === 'compacting'
      if ((mode && mode !== this.state.permissionMode) || compacting !== !!this.state.compacting) {
        this.state = { ...this.state, compacting, ...(mode ? { permissionMode: mode } : {}) }
        out.stateChanged = true
      }
      // Nén tự động hỏng thì không có dòng nào khác báo (/compact thì Claude trả lời bằng chữ).
      if (ev.compact_result === 'failed' && this.lastSlash() !== 'compact') out.changed.push(this.addNotice('warn', tr('chat.compactFailed', { message: str(ev.compact_error) || '?' })))
    } else if (sub === 'compact_boundary') {
      const m = isObj(ev.compact_metadata) ? ev.compact_metadata : {}
      out.changed.push(this.addCompactMark(m.trigger, num(m.pre_tokens), num(m.post_tokens)))
      this.state = { ...this.state, compacting: false }
      out.stateChanged = true
      out.contextStale = true
    } else if (sub === 'permission_denied') {
      const changed = this.setToolState(str(ev.tool_use_id), 'denied')
      if (changed) out.changed.push(changed)
    } else if (sub === 'api_retry') {
      out.changed.push(this.addNotice('warn', tr('chat.retrying')))
    } else if (sub === 'informational') {
      const text = commandText(str(ev.content))
      if (text) out.changed.push(this.addNotice(ev.level === 'warning' ? 'warn' : 'info', text))
    } else if (sub === 'background_tasks_changed' || sub.startsWith('task_')) {
      this.onTaskEvent(sub, ev, out)
    }
    return out
  }

  // ---- tác vụ: agent con + lệnh nền ----

  private onTaskEvent(sub: string, ev: Json, out: Ingested): void {
    const id = str(ev.task_id)
    const usage = isObj(ev.usage) ? ev.usage : {}
    const counts = { tokens: num(usage.total_tokens), toolUses: num(usage.tool_uses) }
    if (sub === 'task_started' && id) {
      const agentType = str(ev.subagent_type)
      const toolUseId = str(ev.tool_use_id)
      this.putTaskRow(id, {
        toolUseId: toolUseId || undefined,
        kind: taskKind(str(ev.task_type), agentType),
        description: str(ev.description),
        agentType: agentType || undefined,
        // Workflow luôn chạy nền (sự kiện của nó không có is_backgrounded).
        background: ev.is_backgrounded === true || str(ev.task_type) === 'local_workflow',
        // Agent con đã xong được gọi lại (nhắn tiếp): cùng id, chạy lại từ đầu.
        status: 'running'
      }, out)
      if (toolUseId) {
        const changed = this.patchTool(toolUseId, (b) => (b.taskId === id ? b : { ...b, taskId: id }))
        if (changed) out.changed.push(changed)
      }
      this.syncWorkflow(id, ev, out)
    } else if (sub === 'task_progress' && id) {
      const cur = this.state.tasks?.find((x) => x.id === id)
      // Tiến độ tới muộn của tác vụ đã đóng: bỏ.
      if (cur?.status === 'running') this.putTaskRow(id, { activity: str(ev.description) || str(ev.last_tool_name) || undefined, ...counts }, out)
      if (cur?.status === 'running') this.syncWorkflow(id, ev, out)
    } else if (sub === 'task_updated' && id) {
      const p = isObj(ev.patch) ? ev.patch : {}
      if (!this.state.tasks?.some((x) => x.id === id)) return
      this.putTaskRow(id, {
        status: taskStatus(p.status),
        endedAt: num(p.end_time),
        description: str(p.description) || undefined,
        background: typeof p.is_backgrounded === 'boolean' ? p.is_backgrounded : undefined
      }, out)
      this.syncWorkflow(id, ev, out)
    } else if (sub === 'task_notification' && id) {
      const cur = this.state.tasks?.find((x) => x.id === id)
      if (!cur) return
      const summary = str(ev.summary)
      this.putTaskRow(id, { status: taskStatus(ev.status) ?? 'completed', summary: summary && summary !== cur.description ? summary : undefined, ...counts }, out)
      this.syncWorkflow(id, ev, out)
    } else if (sub === 'background_tasks_changed' && Array.isArray(ev.tasks)) {
      // Danh sách đầy đủ các tác vụ nền đang chạy (tới trước task_started): thiếu thì thêm, vắng mặt thì đã xong.
      const live = new Set<string>()
      for (const x of ev.tasks) {
        if (!isObj(x) || !str(x.task_id)) continue
        live.add(str(x.task_id))
        const known = this.state.tasks?.some((k) => k.id === x.task_id)
        this.putTaskRow(str(x.task_id), {
          background: true,
          ...(known ? {} : { kind: taskKind(str(x.task_type), str(x.subagent_type)), description: str(x.description), startedAt: num(x.start_time) })
        }, out)
      }
      for (const x of this.state.tasks ?? []) {
        if (!x.background || x.status !== 'running' || live.has(x.id)) continue
        this.putTaskRow(x.id, { status: 'completed' }, out)
        this.syncWorkflow(x.id, {}, out)
      }
    }
  }

  /** Chép trạng thái (và tiến độ, nếu sự kiện có) của một workflow vào tool đã mở nó: thẻ workflow trong hội thoại vẽ từ đó. */
  private syncWorkflow(id: string, ev: Json, out: Ingested): void {
    const task = this.state.tasks?.find((x) => x.id === id)
    if (task?.kind !== 'workflow' || !task.toolUseId) return
    const changed = this.patchTool(task.toolUseId, (b) => {
      const cur = b.workflow
      const next: ChatWorkflow = {
        name: str(ev.workflow_name) || cur?.name || '',
        description: task.description || cur?.description,
        phases: cur?.phases ?? [],
        agents: cur?.agents ?? [],
        more: cur?.more,
        ...(Array.isArray(ev.workflow_progress) ? workflowProgress(ev.workflow_progress) : {}),
        status: task.status,
        startedAt: task.startedAt,
        endedAt: task.endedAt,
        tokens: task.tokens
      }
      return { ...b, workflow: settleWorkflow(next) }
    })
    if (changed) out.changed.push(changed)
  }

  /** Thêm / sửa một tác vụ (trường undefined = giữ nguyên); giữ mọi tác vụ đang chạy và vài tác vụ vừa xong. */
  private putTaskRow(id: string, patch: Partial<ChatTask>, out: Ingested): void {
    const tasks = this.state.tasks ?? []
    const cur = tasks.find((x) => x.id === id)
    const next: ChatTask = { ...(cur ?? { id, kind: 'other', description: '', background: false, status: 'running', startedAt: Date.now() }) }
    Object.assign(next, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)))
    if (next.status === 'running') {
      if (cur && cur.status !== 'running') next.startedAt = Date.now()
      delete next.endedAt
    } else {
      next.endedAt ??= Date.now()
      delete next.activity
      // Tác vụ dừng giữa chừng: tool bên trong nó không bao giờ có kết quả nữa.
      if (next.toolUseId && cur?.status === 'running') {
        const changed = this.patchTool(next.toolUseId, (b) => {
          const children = b.children && closeTools(b.children, true, next.status === 'completed' ? 'ok' : 'error')
          return children === b.children ? b : { ...b, children }
        })
        if (changed) out.changed.push(changed)
      }
    }
    const list = cur ? tasks.map((x) => (x === cur ? next : x)) : [...tasks, next]
    let extra = list.filter((x) => x.status !== 'running').length - TASKS_DONE_KEPT
    this.state = { ...this.state, tasks: extra > 0 ? list.filter((x) => x.status === 'running' || extra-- <= 0) : list }
    out.stateChanged = true
  }

  // ---- agent con ----

  /** Một khối của agent con (stream không chuyển tiếp, luôn là khối đầy đủ) → nối vào children của tool gọi nó. */
  private onChildAssistant(parent: string, ev: Json, out: Ingested): Ingested {
    const m = isObj(ev.message) ? ev.message : {}
    const owner = this.ownerOf(parent)
    if (!owner) return out
    const add: ChatBlock[] = []
    for (const c of Array.isArray(m.content) ? m.content : []) {
      if (!isObj(c)) continue
      if (c.type === 'text' && str(c.text).trim()) add.push({ type: 'text', text: str(c.text) })
      else if (c.type === 'thinking' && str(c.thinking).trim()) add.push({ type: 'thinking', text: str(c.thinking) })
      else if (c.type === 'tool_use' && !findTool(owner.blocks, str(c.id))) {
        add.push({ type: 'tool', toolUseId: str(c.id), name: str(c.name), input: clipInput(c.input ?? {}), state: 'running' })
        this.toolOwner.set(str(c.id), owner.id)
      }
    }
    if (!add.length) return out
    const changed = this.patchTool(parent, (b) => {
      let children = [...(b.children ?? []), ...add]
      let gone = this.childrenGone.get(parent) ?? 0
      // Dòng "đã ẩn N việc" luôn đứng đầu khi đã bỏ bớt.
      if (gone) children.shift()
      if (children.length > CHILDREN_KEPT) {
        gone += children.length - CHILDREN_KEPT
        children = children.slice(-CHILDREN_KEPT)
      }
      if (gone) {
        this.childrenGone.set(parent, gone)
        children.unshift({ type: 'text', text: tr('chat.childrenGone', { count: gone }) })
      }
      return { ...b, children }
    })
    if (changed) out.changed.push(changed)
    return out
  }

  private onStream(ev: Json, out: Ingested): Ingested {
    const e = ev.event
    if (!isObj(e)) return out
    const kind = str(e.type)
    if (kind === 'message_start') {
      const m = isObj(e.message) ? e.message : {}
      const msgId = str(m.id)
      if (!msgId) return out
      this.streamed.add(msgId)
      const ctx = contextTokens(m.usage)
      if (ctx) {
        this.state = { ...this.state, contextUsed: ctx, ...(str(m.model) ? { model: str(m.model) } : {}) }
        out.stateChanged = true
      }
      const item: AssistantItem = { kind: 'assistant', id: msgId, at: this.now(), blocks: [], streaming: true, ...(str(m.model) ? { model: str(m.model) } : {}) }
      this.put(item)
      this.blockPos.set(msgId, new Map())
      out.changed.push(item)
      return out
    }
    // Các sự kiện còn lại thuộc message gần nhất đang stream.
    const cur = this.currentStreaming()
    if (!cur) return out
    const pos = this.blockPos.get(cur.id) ?? new Map<number, number>()
    this.blockPos.set(cur.id, pos)
    const index = num(e.index)

    if (kind === 'content_block_start' && index !== undefined && isObj(e.content_block)) {
      const cb = e.content_block
      const t = str(cb.type)
      let block: ChatBlock | null = null
      if (t === 'text') block = { type: 'text', text: str(cb.text) }
      else if (t === 'thinking') block = { type: 'thinking', text: str(cb.thinking) }
      else if (t === 'tool_use') {
        const toolUseId = str(cb.id)
        block = { type: 'tool', toolUseId, name: str(cb.name), input: isObj(cb.input) ? cb.input : {}, state: 'running' }
        this.toolOwner.set(toolUseId, cur.id)
        this.partialJson.set(toolUseId, '')
      }
      if (!block) return out
      pos.set(index, cur.blocks.length)
      const next: AssistantItem = { ...cur, blocks: [...cur.blocks, block] }
      this.put(next)
      out.changed.push(next)
      return out
    }

    if (kind === 'content_block_delta' && index !== undefined && isObj(e.delta)) {
      const at = pos.get(index)
      if (at === undefined) return out
      const block = cur.blocks[at]
      const d = e.delta
      const dt = str(d.type)
      let nextBlock: ChatBlock | null = null
      if (block.type === 'text' && dt === 'text_delta') nextBlock = { ...block, text: block.text + str(d.text) }
      else if (block.type === 'thinking' && dt === 'thinking_delta') nextBlock = { ...block, text: block.text + str(d.thinking) }
      else if (block.type === 'tool' && dt === 'input_json_delta') {
        this.partialJson.set(block.toolUseId, (this.partialJson.get(block.toolUseId) ?? '') + str(d.partial_json))
        return out // tool: chờ content_block_stop rồi mới parse
      }
      if (!nextBlock) return out
      const blocks = cur.blocks.slice()
      blocks[at] = nextBlock
      const next: AssistantItem = { ...cur, blocks }
      this.put(next)
      out.changed.push(next)
      return out
    }

    if (kind === 'content_block_stop' && index !== undefined) {
      const at = pos.get(index)
      if (at === undefined) return out
      const block = cur.blocks[at]
      let blocks = cur.blocks
      if (block.type === 'tool') {
        const json = this.partialJson.get(block.toolUseId) ?? ''
        this.partialJson.delete(block.toolUseId)
        if (json) {
          try {
            const parsed: unknown = JSON.parse(json)
            blocks = blocks.slice()
            blocks[at] = { ...block, input: parsed }
          } catch {
            // json cắt dở (bị ngắt giữa chừng): giữ input rỗng
          }
        }
      } else if (block.type === 'thinking' && !block.text.trim()) {
        // Model không trả chữ suy nghĩ (chỉ chữ ký): bỏ khối trống.
        blocks = blocks.filter((_, i) => i !== at)
        const next: AssistantItem = { ...cur, blocks }
        // Vị trí các khối sau bị dịch 1.
        for (const [idx, p] of pos) if (p > at) pos.set(idx, p - 1)
        pos.delete(index)
        this.put(next)
        out.changed.push(next)
        return out
      }
      if (blocks !== cur.blocks) {
        const next: AssistantItem = { ...cur, blocks }
        this.put(next)
        out.changed.push(next)
      }
      return out
    }

    if (kind === 'message_delta') {
      const ctx = contextTokens(e.usage)
      if (ctx) {
        this.state = { ...this.state, contextUsed: ctx }
        out.stateChanged = true
      }
      return out
    }

    if (kind === 'message_stop') {
      const next: AssistantItem = { ...cur, streaming: false }
      this.put(next)
      out.changed.push(next)
      return out
    }
    return out
  }

  /** `assistant`: đủ một khối của message. Có stream thì chỉ đối chiếu (điền input tool), không thì dựng mục. */
  private onAssistant(ev: Json, out: Ingested): Ingested {
    const m = isObj(ev.message) ? ev.message : null
    if (!m) return out
    const msgId = str(m.id)
    const content = Array.isArray(m.content) ? m.content : []
    if (!msgId) return out
    if (str(m.model) === '<synthetic>' && this.onSynthetic(ev, resultText(content), out)) return out
    if (this.streamed.has(msgId)) {
      const it = this.byId.get(msgId)
      if (it?.kind !== 'assistant') return out
      let blocks = it.blocks
      for (const c of content) {
        if (!isObj(c) || c.type !== 'tool_use') continue
        const id = str(c.id)
        const i = blocks.findIndex((b) => b.type === 'tool' && b.toolUseId === id)
        if (i < 0) continue
        const b = blocks[i] as ToolBlock
        const empty = isObj(b.input) && Object.keys(b.input).length === 0
        if (empty && isObj(c.input)) {
          blocks = blocks.slice()
          blocks[i] = { ...b, input: c.input }
        }
      }
      if (blocks !== it.blocks) {
        const next: AssistantItem = { ...it, blocks }
        this.put(next)
        out.changed.push(next)
      }
      return out
    }
    // Không có stream (không bật --include-partial-messages hoặc nạp từ log): dựng từ khối đầy đủ, nhiều sự kiện cùng message.id nối tiếp nhau.
    const existing = this.byId.get(msgId)
    const base: AssistantItem =
      existing?.kind === 'assistant'
        ? existing
        : { kind: 'assistant', id: msgId, at: this.now(), blocks: [], ...(str(m.model) && m.model !== '<synthetic>' ? { model: str(m.model) } : {}) }
    const blocks = base.blocks.slice()
    for (const c of content) {
      if (!isObj(c)) continue
      const t = str(c.type)
      if (t === 'text' && str(c.text)) blocks.push({ type: 'text', text: str(c.text) })
      else if (t === 'thinking' && str(c.thinking)) blocks.push({ type: 'thinking', text: str(c.thinking) })
      else if (t === 'tool_use') {
        const toolUseId = str(c.id)
        if (blocks.some((b) => b.type === 'tool' && b.toolUseId === toolUseId)) continue
        blocks.push({ type: 'tool', toolUseId, name: str(c.name), input: c.input ?? {}, state: 'running' })
        this.toolOwner.set(toolUseId, msgId)
      }
    }
    const next: AssistantItem = { ...base, blocks }
    this.put(next)
    out.changed.push(next)
    return out
  }

  /** Tin do chính CLI viết (không phải model): kết quả lệnh `/`, lỗi API. false = hiện như câu trả lời thường. */
  private onSynthetic(ev: Json, text: string, out: Ingested): boolean {
    const outcome = isObj(ev.local_command_outcome) ? ev.local_command_outcome : null
    const run = isObj(ev.local_command_run) ? ev.local_command_run : null
    if (ev.local_command_source !== undefined || run || outcome) {
      const shown = commandText(text)
      if (shown) out.changed.push(this.addCommand(shown, { name: str(run?.command), unavailable: outcome?.kind === 'unavailable_headless' }))
      this.commandShown = true
      return true
    }
    // Câu lấp chỗ của CLI khi tiếp tục một lượt bị ngắt: không phải nội dung.
    if (!text.trim() || text.trim() === 'No response requested.') return true
    if (ev.isApiErrorMessage !== true && !ev.error) return false
    this.shownError = text.trim()
    out.changed.push(this.addNotice('error', this.shownError))
    return true
  }

  private onUser(ev: Json, out: Ingested): Ingested {
    const m = isObj(ev.message) ? ev.message : null
    // Tin chữ trong luồng: bản phát lại, tóm tắt sau khi nén, việc giao cho agent con → không phải lời người dùng. Chỉ lấy
    // kết quả lệnh `/` (trừ /compact: đã có mốc nén).
    if (typeof m?.content === 'string') {
      const text = /^\s*<local-command-std(?:out|err)>/.test(m.content) ? commandText(m.content) : ''
      const name = isObj(ev.local_command_run) ? str(ev.local_command_run.command) : this.lastSlash()
      if (text && !this.commandShown && name !== 'compact') {
        out.changed.push(this.addCommand(text, { name }))
        this.commandShown = true
      }
      return out
    }
    const content = m && Array.isArray(m.content) ? m.content : []
    const child = !!str(ev.parent_tool_use_id)
    const report = content.length === 1 ? agentReport(ev) : undefined
    const meta = Array.isArray(ev.tool_result_meta) ? ev.tool_result_meta : []
    for (const c of content) {
      if (!isObj(c) || c.type !== 'tool_result') continue
      const toolUseId = str(c.tool_use_id)
      const images = (Array.isArray(c.content) ? c.content : []).map(imageOf).filter((x): x is ChatImage => !!x)
      const text = clip(report ?? resultText(c.content, true), child ? CHILD_OUTPUT_MAX : CHAT_OUTPUT_MAX)
      const info = meta.find((x) => isObj(x) && str(x.id) === toolUseId)
      const denied = isObj(info) && (str(info.non_execution_kind) === 'user-rejected' || (isObj(info.permission_decision) && str(info.permission_decision.decision) === 'reject'))
      // Transcript không có tool_result_meta: nhận ra tool bị từ chối qua lời báo của Claude Code.
      const rejectedText = c.is_error === true && /requested permissions|doesn't want to proceed|was rejected|user rejected/i.test(text.text)
      const state: ToolBlock['state'] = denied || rejectedText ? 'denied' : c.is_error === true ? 'error' : 'ok'
      const changed = this.setToolState(toolUseId, state, { output: text.text, truncated: text.truncated, images, child })
      if (changed) out.changed.push(changed)
    }
    return out
  }

  private onRateLimit(ev: Json, out: Ingested): Ingested {
    const info = isObj(ev.rate_limit_info) ? ev.rate_limit_info : null
    const wins = info && isObj(info.unifiedWindows) ? info.unifiedWindows : null
    if (!wins) return out
    const win = (v: unknown): { utilization: number; resetsAt: number } | undefined => {
      if (!isObj(v)) return undefined
      const u = num(v.utilization)
      const r = num(v.resetsAt)
      return u === undefined || r === undefined ? undefined : { utilization: u, resetsAt: r }
    }
    const fiveHour = win(wins.five_hour)
    const sevenDay = win(wins.seven_day)
    if (!fiveHour && !sevenDay) return out
    this.state = { ...this.state, quota: { ...(fiveHour ? { fiveHour } : {}), ...(sevenDay ? { sevenDay } : {}) } }
    out.stateChanged = true
    return out
  }

  private onResult(ev: Json, out: Ingested): Ingested {
    // Tiếp tục phiên có lệnh nền đã chết: CLI báo riêng bằng một `result` rỗng (0 lượt) TRƯỚC lượt của tin vừa gửi. Đừng coi
    // là tin đó đã xong (dòng "<1s" thừa, ô báo rảnh trong khi Claude đang làm).
    const notice = isObj(ev.origin) && ev.origin.kind === 'task-notification' && num(ev.num_turns) === 0
    if (notice && ev.is_error !== true && !str(ev.result) && this.inTurn) return out
    // Đóng mọi message còn stream.
    for (const it of this.items) {
      if (it.kind === 'assistant' && it.streaming) {
        const next: AssistantItem = { ...it, streaming: false }
        this.put(next)
        out.changed.push(next)
      }
    }
    const sub = str(ev.subtype)
    const cost = num(ev.total_cost_usd)
    // total_cost_usd là tổng của cả phiên; chi phí riêng của lượt nằm ở model_usage_since_last_result (bản CLI cũ không có).
    const turnCost = isObj(ev.model_usage_since_last_result)
      ? Object.values(ev.model_usage_since_last_result).reduce<number>((a, u) => a + (isObj(u) ? (num(u.costUSD) ?? 0) : 0), 0)
      : cost
    const modelUsage = isObj(ev.modelUsage) ? ev.modelUsage : null
    let size: number | undefined
    if (modelUsage) {
      // modelUsage có cả model phụ (vd. Haiku cho việc nền, cửa sổ nhỏ hơn): lấy đúng model của phiên (tên có thể
      // khác hậu tố `[1m]`), không thấy thì lấy cửa sổ lớn nhất — đừng lấy đại mục đầu tiên.
      const base = (k: string): string => k.replace(/\[[^\]]*\]$/, '').toLowerCase()
      const want = this.state.model ? base(this.state.model) : ''
      const entries = Object.entries(modelUsage).filter((e): e is [string, Json] => isObj(e[1]))
      const own = entries.find(([k]) => k === this.state.model) ?? (want ? entries.find(([k]) => base(k) === want) : undefined)
      size = own ? num(own[1].contextWindow) : entries.map(([, v]) => num(v.contextWindow) ?? 0).reduce((a, b) => Math.max(a, b), 0) || undefined
    }
    if (this.window && this.window.model === this.state.model) size = this.window.size
    const started = this.turnStartedAt
    this.turnStartedAt = null
    // CLI không tính lúc nó khởi động: lấy số lớn hơn, để dòng cuối lượt không nhỏ hơn số giây vừa đếm trên màn hình.
    const durationMs = Math.max(num(ev.duration_ms) ?? 0, started ? Date.now() - started : 0)
    const failed = ev.is_error === true || sub.startsWith('error')
    const interrupted = failed && (this.interruptAsked || /interrupt/i.test(str(ev.result) + str(ev.terminal_reason)))
    this.interruptAsked = false
    const localName = str(ev.local_command)
    // `result` lặp lại chữ của lệnh / lỗi đã hiện; chưa hiện (CLI không gửi tin riêng) thì lấy ở đây.
    const local = !failed && (!!localName || (this.commandShown && !num(ev.num_turns)))
    const text = commandText(str(ev.result))
    if (local) {
      if (text && !this.commandShown && localName !== 'compact') out.changed.push(this.addCommand(text, { name: this.lastSlash() ?? localName.replace(/_/g, '-') }))
    } else {
      // Lệnh chạy tại chỗ không phải một lượt làm việc: không có dòng tổng kết.
      const turn: ChatItem = {
        kind: 'turn',
        id: `t-${++this.seq}`,
        at: this.now(),
        durationMs,
        ...(turnCost !== undefined ? { costUsd: turnCost } : {}),
        outcome: interrupted ? 'interrupted' : sub || 'success'
      }
      this.put(turn)
      out.changed.push(turn)
    }
    if (ev.is_error === true && !interrupted) {
      const errors = Array.isArray(ev.errors) ? ev.errors.filter((x): x is string => typeof x === 'string') : []
      const message = str(ev.result).trim() || errors.join('\n').trim()
      if (message && message !== this.shownError) out.changed.push(this.addNotice('error', message))
    }
    this.commandShown = false
    this.shownError = ''
    for (const it of this.items) {
      if (it.kind === 'assistant') {
        // Tool nào còn "running" mà lượt đã hết: lỗi (bị ngắt). Agent con chạy nền thì vẫn chạy tiếp.
        const blocks = closeTools(it.blocks, false)
        if (blocks === it.blocks) continue
        const next: AssistantItem = { ...it, blocks }
        this.put(next)
        out.changed.push(next)
      } else if (it.kind === 'ask' && it.state === 'pending' && !this.askedInBackground(it)) {
        // Hết lượt thì không ai còn chờ thẻ này, trừ thẻ của agent con chạy nền.
        const next = this.resolveAsk(it.requestId, 'cancelled')
        if (next) out.changed.push(next)
      }
    }
    // Agent con chạy trong lượt cũng dừng theo.
    for (const x of this.state.tasks ?? []) {
      if (x.background || x.status !== 'running') continue
      const owner = x.toolUseId ? this.ownerOf(x.toolUseId) : undefined
      if (!owner || findTool(owner.blocks, x.toolUseId!)?.state !== 'running') this.putTaskRow(x.id, { status: 'stopped' }, out)
    }
    this.state = {
      ...this.state,
      phase: this.state.phase === 'off' ? 'off' : this.items.some((i) => i.kind === 'ask' && i.state === 'pending') ? 'waiting' : 'idle',
      compacting: false,
      ...(cost !== undefined ? { costUsd: cost } : {}),
      ...(size ? { contextSize: size } : {})
    }
    out.stateChanged = true
    return out
  }

  private onControlRequest(ev: Json, out: Ingested): Ingested {
    const req = isObj(ev.request) ? ev.request : null
    if (!req || str(req.subtype) !== 'can_use_tool') return out
    const requestId = str(ev.request_id)
    if (!requestId) return out
    const suggestions = Array.isArray(req.permission_suggestions) ? req.permission_suggestions : []
    const toolUseId = str(req.tool_use_id)
    const item: AskItem = {
      kind: 'ask',
      id: `ask-${requestId}`,
      at: this.now(),
      requestId,
      ...(toolUseId ? { toolUseId } : {}),
      tool: str(req.tool_name) || str(req.display_name),
      input: req.input ?? {},
      ...(str(req.description) ? { reason: str(req.description) } : {}),
      canRemember: suggestions.length > 0,
      state: 'pending'
    }
    this.put(item)
    out.changed.push(item)
    out.ask = { item, suggestions }
    out.stateChanged = this.setPhase('waiting')
    return out
  }

  private currentStreaming(): AssistantItem | undefined {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i]
      if (it.kind === 'assistant' && it.streaming) return it
    }
    return undefined
  }

  /** Tên lệnh `/` của tin người dùng gần nhất. */
  private lastSlash(): string | undefined {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i]
      if (it.kind === 'user') return slashName(it.text)
    }
    return undefined
  }

  /** Thẻ xin quyền của một tool nằm trong agent con còn đang chạy. */
  private askedInBackground(ask: AskItem): boolean {
    const owner = ask.toolUseId ? this.ownerOf(ask.toolUseId) : undefined
    return !!owner && !owner.blocks.some((b) => b.type === 'tool' && b.toolUseId === ask.toolUseId) && findTool(owner.blocks, ask.toolUseId!)?.state === 'running'
  }

  private setToolState(
    toolUseId: string,
    state: ToolBlock['state'],
    result?: { output: string; truncated: boolean; images: ChatImage[]; child: boolean }
  ): ChatItem | undefined {
    return this.patchTool(toolUseId, (b) => {
      const background = !!b.taskId && !!this.state.tasks?.some((x) => x.id === b.taskId && x.background && x.status === 'running')
      // Agent con chạy trong lượt đã trả lời: việc nào bên trong chưa có kết quả thì thôi.
      const children = b.children && !background && state !== 'running' ? closeTools(b.children, true) : b.children
      return {
        ...b,
        state,
        ...(children ? { children } : {}),
        ...(result ? { output: result.output } : {}),
        ...(result?.truncated ? { truncated: true } : {}),
        ...(result?.images.length ? { images: result.images } : {})
      }
    }, result?.child && result.images.length > 0)
  }

  /** Sửa một khối tool ở bất kỳ tầng nào. `capImages`: vừa thêm ảnh bên trong agent con → giữ vài ảnh mới nhất. */
  private patchTool(toolUseId: string, fn: (b: ToolBlock) => ToolBlock, capImages = false): AssistantItem | undefined {
    const it = this.ownerOf(toolUseId)
    if (!it) return undefined
    let blocks = mapTool(it.blocks, toolUseId, fn)
    if (blocks === it.blocks) return undefined
    if (capImages)
      blocks = blocks.map((b) => {
        if (b.type !== 'tool' || !b.children) return b
        const children = stripImages(b.children, CHILD_IMAGES_KEPT).blocks
        return children === b.children ? b : { ...b, children }
      })
    const next: AssistantItem = { ...it, blocks }
    this.put(next)
    return next
  }

  /** Mục assistant chứa tool (kể cả tool bên trong agent con). */
  private ownerOf(toolUseId: string): AssistantItem | undefined {
    if (!toolUseId) return undefined
    const known = this.byId.get(this.toolOwner.get(toolUseId) ?? '')
    if (known?.kind === 'assistant') return known
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i]
      if (it.kind === 'assistant' && findTool(it.blocks, toolUseId)) return it
    }
    return undefined
  }
}
