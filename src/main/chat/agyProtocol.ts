// Mô hình hội thoại của ô chat Antigravity: biến `session/update` của `agy acp` (Agent Client Protocol v1, đã kiểm với agy
// 1.6.4) thành ChatItem như ô chat Claude / Codex. Thuần dữ liệu, không I/O (xem agyProtocol.test.ts).
//
// Mỗi bước của agy có `messageId` ("step-5"): suy nghĩ và câu trả lời của một bước dùng chung id. Khối liền nhau gom vào một
// mục assistant; mục khác chen vào (thẻ xin quyền, tin người dùng gửi thêm) thì mở mục mới để giữ thứ tự.
import { resolve, sep } from 'node:path'
import { CHAT_OUTPUT_MAX, type ChatBlock, type ChatCommand, type ChatImage, type ChatItem, type ChatModelInfo } from '@shared/chat'
import type { PermissionMode } from '@shared/types'
import { t as tr } from '@shared/i18n'
import { AGY_STAG_SERVER, agyTool } from '../antigravity'
import { ChatModel, type Ingested } from './protocol'

type AssistantItem = Extract<ChatItem, { kind: 'assistant' }>
type AskItem = Extract<ChatItem, { kind: 'ask' }>
type ToolBlock = Extract<ChatBlock, { type: 'tool' }>
type Json = Record<string, unknown>

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const lf = (s: string): string => s.replace(/\r\n/g, '\n')

// ---------- model, mức suy nghĩ, quyền ----------

/** Đuôi mức suy nghĩ trong id của `agy models` ("gemini-4-neon-high"); acp tách thành model "gemini-4-neon" + thought_level. */
const EFFORT_TAIL = /-(none|minimal|low|medium|high|xhigh|max)$/

/** Id model app lưu (có hoặc không có đuôi) → model + mức suy nghĩ của acp. Id lạ giữ nguyên để agy tự báo lỗi. */
export function agyModelId(id: string, bases: readonly string[]): { model: string; effort: string } {
  if (bases.includes(id)) return { model: id, effort: '' }
  const m = EFFORT_TAIL.exec(id)
  const base = m ? id.slice(0, m.index) : id
  return m && bases.includes(base) ? { model: base, effort: m[1] } : { model: id, effort: '' }
}

export interface AgyConfig {
  model: string
  effort: string
  mode: string
  models: Array<{ id: string; label: string }>
  /** Mức suy nghĩ model đang dùng nhận. */
  efforts: string[]
  modes: string[]
}

/** `configOptions` (session/new, session/resume, set_config_option, config_option_update). null = không có danh sách. */
export function agyConfig(options: unknown): AgyConfig | null {
  if (!Array.isArray(options)) return null
  const pick = (id: string): { now: string; list: Array<{ id: string; label: string }> } => {
    const o = options.filter(isObj).find((x) => x.id === id)
    // ACP cho phép chia nhóm: { group, options: [...] }.
    const flat = arr(o?.options).flatMap((x) => (isObj(x) && Array.isArray(x.options) ? x.options : [x]))
    return { now: str(o?.currentValue), list: flat.filter(isObj).map((x) => ({ id: str(x.value), label: str(x.name) || str(x.value) })) }
  }
  const model = pick('model')
  const level = pick('thought_level')
  const mode = pick('mode')
  return { model: model.now, effort: level.now, mode: mode.now, models: model.list, efforts: level.list.map((x) => x.id), modes: mode.list.map((x) => x.id) }
}

/** Danh sách model cho ô soạn: một mục mỗi model, mức suy nghĩ lấy từ `models.availableModels` ("<model>-<mức>"). */
export function agyModels(cfg: AgyConfig, available: unknown): ChatModelInfo[] {
  const bases = cfg.models.map((m) => m.id)
  const efforts = new Map<string, string[]>()
  for (const a of arr(available)) {
    const id = agyModelId(isObj(a) ? str(a.modelId) : '', bases)
    if (id.effort) efforts.set(id.model, [...(efforts.get(id.model) ?? []), id.effort])
  }
  const order = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
  return cfg.models.map((m) => {
    const list = m.id === cfg.model && cfg.efforts.length ? cfg.efforts : (efforts.get(m.id) ?? []).sort((a, b) => order.indexOf(a) - order.indexOf(b))
    return { value: m.id, resolved: m.id, label: m.label, ...(list.length ? { efforts: list } : {}) }
  })
}

/** Lệnh chạy của chính agy (còn lại là skill). */
const BUILTIN = new Set(['goal', 'compact', 'schedule', 'browser', 'plan', 'grill-me', 'teamwork', 'learn', 'boost', 'swarm', 'usage'])

export function agyCommands(raw: unknown): ChatCommand[] {
  return arr(raw)
    .filter(isObj)
    .filter((c) => str(c.name))
    .map((c) => ({
      name: str(c.name),
      description: str(c.description).slice(0, 300),
      ...(isObj(c.input) && str(c.input.hint) ? { argumentHint: str(c.input.hint) } : {}),
      ...(BUILTIN.has(str(c.name)) ? { builtin: true } : {})
    }))
}

/** Quyền của app → chế độ của agy. Toàn quyền không có chế độ riêng: "default" và app trả lời "cho phép" thay người dùng. */
export function agyModeOf(mode: PermissionMode): string {
  return mode === 'acceptEdits' ? 'accept-edits' : mode === 'fullAccess' ? 'default' : mode
}

export function permissionOfAgy(mode: string): PermissionMode | undefined {
  if (mode === 'accept-edits') return 'acceptEdits'
  return mode === 'default' || mode === 'auto' || mode === 'plan' ? mode : undefined
}

// ---------- tool ----------

/** "/C:/proj/a.txt", "file:///C:/proj/a.txt" → "C:/proj/a.txt". */
export function agyPath(p: string): string {
  return p.replace(/^file:\/\//i, '').replace(/^\/+(?=[A-Za-z]:[\\/])/, '')
}

/** Số dòng giữ quanh chỗ đổi khi diff là cả file. */
const DIFF_CONTEXT = 3

/** Bỏ phần đầu / cuối giống nhau của hai bản file (chừa vài dòng): diff của agy mang nguyên cả file. */
export function trimDiff(oldText: string, newText: string): { old_string: string; new_string: string } {
  const a = lf(oldText).split('\n')
  const b = lf(newText).split('\n')
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const from = Math.max(0, head - DIFF_CONTEXT)
  const cut = (x: string[]): string => x.slice(from, x.length - Math.max(0, tail - DIFF_CONTEXT)).join('\n')
  return { old_string: cut(a), new_string: cut(b) }
}

/**
 * Tool của agy → tên + tham số để vẽ thẻ. Sửa file thành `Edit` (old_string / new_string) hoặc `Write` (content); `content` =
 * nội dung kết quả của acp, có khối diff thì ghi đè file cũng hiện đúng phần đã đổi. Tool chỉ agy có thì giữ tên và tham số.
 */
export function agyCard(name: string, args: unknown, content?: unknown): { name: string; input: Json } {
  const tool = agyTool(name, args)
  const i = tool.input
  const path = agyPath(str(i.file_path))
  if (tool.name === 'Write') {
    const edits = arr(i.Edits)
      .filter(isObj)
      .map((e) => ({ old_string: str(e.Target), new_string: str(e.Replacement) }))
    if (edits.length) return { name: 'Edit', input: { file_path: path, edits } }
    if (typeof i.Target === 'string' || typeof i.Replacement === 'string') return { name: 'Edit', input: { file_path: path, old_string: str(i.Target), new_string: str(i.Replacement) } }
    const diff = arr(content).find((c): c is Json => isObj(c) && c.type === 'diff')
    if (diff && str(diff.oldText) && diff.oldText !== diff.newText) return { name: 'Edit', input: { file_path: path, ...trimDiff(str(diff.oldText), str(diff.newText)) } }
    if (typeof i.Content === 'string' || diff) return { name: 'Write', input: { file_path: path || agyPath(str(diff?.path)), content: str(i.Content) || str(diff?.newText) } }
    return tool
  }
  if (tool.name === 'Bash' && str(i.command)) {
    const cwd = str(i.Cwd) || str(i.cwd)
    return { name: 'Bash', input: { command: str(i.command), ...(str(i.toolSummary) ? { description: str(i.toolSummary) } : {}), ...(cwd ? { cwd: agyPath(cwd) } : {}) } }
  }
  if (tool.name === 'Read' && path) {
    const from = num(i.StartLine)
    const to = num(i.EndLine)
    return { name: 'Read', input: { file_path: path, ...(from !== undefined || to !== undefined ? { offset: from ?? 1 } : {}), ...(to !== undefined ? { limit: to - (from ?? 1) + 1 } : {}) } }
  }
  return tool
}

/** Tool MCP của chính app (gọi, hoặc đọc tài nguyên). Xét tham số ServerName, không xét tên đã ghép: tên máy chủ khác có thể bắt đầu bằng "stag__". */
export function isStagCall(name: string, args: unknown): boolean {
  return isObj(args) && args.ServerName === AGY_STAG_SERVER && (name === 'call_mcp_tool' || name === 'list_resources' || name === 'read_resource')
}

/**
 * Khoá của "luôn cho phép trong phiên". Lệnh shell: chỉ đúng lệnh đó (cùng tiền tố chưa chắc vô hại: `npm test && del …`).
 * Đọc / sửa file: mọi file trong thư mục dự án, ngoài đó chỉ đúng file đã duyệt. Tool MCP: chính tool đó. Tool khác: đúng
 * tham số đó.
 */
export function rememberKey(card: { name: string; input: Json }, cwd: string): string {
  if (card.name === 'Bash') return JSON.stringify(['Bash', str(card.input.cwd), str(card.input.command)])
  if (card.name === 'Read' || card.name === 'Edit' || card.name === 'Write') {
    const file = resolve(cwd, str(card.input.file_path)).toLowerCase()
    const root = resolve(cwd).toLowerCase()
    return JSON.stringify([card.name === 'Read' ? 'read' : 'edit', file.startsWith(root.endsWith(sep) ? root : root + sep) ? root : file])
  }
  if (card.name.startsWith('mcp__')) return JSON.stringify([card.name])
  return JSON.stringify([card.name, card.input])
}

/** Người dùng (hoặc hook của app) không cho chạy, khác với tool chạy lỗi. */
const USER_DENIED = /user denied permission/
const HOOK_DENIED = /denied by pre-tool hook/

/** Chữ kết quả của tool để hiện: bỏ phần agy viết cho model. */
export function agyOutput(cardName: string, raw: string, failed: boolean): string {
  const text = lf(raw).replace(/^Encountered error in step execution: /, '')
  // Đoạn dài dặn model đừng lách; thẻ đã ghi "bị từ chối".
  if (failed) return USER_DENIED.test(text) ? '' : text
  // "Created file.", "Made 1 replacement in …": diff đã nói đủ.
  if (cardName === 'Edit' || cardName === 'Write') return ''
  if (cardName !== 'Bash') return text
  const m = /^(?:Duration: [^\n]*\n)?Command exited with code (-?\d+)\.\n\n(?:Command output:\n([\s\S]*)|No output from the command\.\s*)$/.exec(text)
  if (!m) return text
  const out = (m[2] ?? '').replace(/^\n+|\s+$/g, '')
  return m[1] === '0' ? out : [`exit code ${m[1]}`, out].filter(Boolean).join('\n')
}

/** Trạng thái thẻ của một tool đã xong. */
export function agyToolState(failed: boolean, text: string, exitCode?: number): ToolBlock['state'] {
  if (failed) return USER_DENIED.test(text) || HOOK_DENIED.test(text) ? 'denied' : 'error'
  return exitCode ? 'error' : 'ok'
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

/** Nội dung kết quả tool của acp → chữ + ảnh. */
function toolResult(u: Json): { text: string; images: ChatImage[] } {
  const images: ChatImage[] = []
  const texts: string[] = []
  for (const c of arr(u.content)) {
    const x = isObj(c) && c.type === 'content' && isObj(c.content) ? c.content : null
    if (x?.type === 'text' && str(x.text)) texts.push(str(x.text))
    else if (x?.type === 'image') {
      if (str(x.data) && IMAGE_TYPES.has(str(x.mimeType))) images.push({ mediaType: str(x.mimeType), data: str(x.data) })
      else texts.push(tr('chat.imagePlaceholder'))
    }
  }
  const raw = u.rawOutput
  return { text: texts.join('\n') || str(raw) || (isObj(raw) ? str(raw.output) : ''), images }
}

function clip(text: string): { output: string; truncated?: true } {
  return text.length > CHAT_OUTPUT_MAX ? { output: text.slice(0, CHAT_OUTPUT_MAX), truncated: true } : { output: text }
}

/** `/usage`, `/compact giữ phần test` → tên lệnh; '' = không phải lệnh ("/usr/bin là gì"). */
export function agySlash(text: string): string {
  return /^\/([\w:.-]+)(?:\s|$)/.exec(text.trim())?.[1] ?? ''
}

/** Kết thúc của một `session/prompt`. */
export interface AgyTurnEnd {
  /** end_turn | cancelled | max_tokens | max_turn_requests | refusal; 'error' = yêu cầu lỗi. */
  stopReason: string
  /** agy có gọi model (kết quả mang `usage`). Lệnh chạy tại chỗ như /usage thì không. */
  usedModel: boolean
}

export class AgyChatModel extends ChatModel {
  /** Tiền tố id thẻ xin quyền: id JSON-RPC của agy đếm lại từ 1 mỗi tiến trình. */
  askPrefix = ''
  /** Đang phát lại hội thoại cũ (session/load): đã có lịch sử từ nhật ký nên bỏ qua. */
  replaying = false

  /** Khoá khối (toolCallId, "text:step-5"…) → chỗ của nó. */
  private blockAt = new Map<string, { itemId: string; index: number }>()
  /** Mục assistant đang gom khối. */
  private seg = ''
  private startedAt: number | null = null
  private turnNo = 0
  /** Lượt này mở bằng lệnh `/…`: chữ không có messageId có thể là kết quả chạy tại chỗ, giữ lại tới khi biết. */
  private slash = ''
  private loose = ''
  /** Context trước khi nén; mốc nén chờ số token sau nén (lần gọi model kế tiếp). */
  private compactPre: number | undefined
  private openCompact: { id: string; pre: number } | null = null

  override get turnStart(): number | null {
    return this.startedAt
  }

  override beginTurn(): void {
    this.startedAt ??= Date.now()
    if (!this.pendingAsk()) this.setPhase('busy')
  }

  /** Lời mở lượt vừa gửi cho agy. */
  openTurn(text: string): void {
    this.beginTurn()
    this.turnNo++
    this.slash = agySlash(text)
    this.loose = ''
    if (this.slash !== 'compact') return
    this.compactPre = this.state.contextUsed
    this.patchState({ compacting: true })
  }

  pendingAsk(): boolean {
    return this.items.some((i) => i.kind === 'ask' && i.state === 'pending')
  }

  override closeAll(): ChatItem[] {
    this.startedAt = null
    this.seg = ''
    return super.closeAll()
  }

  protected override put(item: ChatItem): void {
    super.put(item)
    if (this.seg && item.id !== this.seg && this.items[this.items.length - 1] === item) this.seg = ''
  }

  protected override forget(id: string): void {
    super.forget(id)
    for (const [k, at] of this.blockAt) if (at.itemId === id) this.blockAt.delete(k)
  }

  /** `params.update` của một `session/update`. */
  ingestUpdate(u: unknown): Ingested {
    const out: Ingested = { changed: [], stateChanged: false }
    if (!isObj(u)) return out
    const kind = str(u.sessionUpdate)
    if (this.replaying && kind !== 'usage_update') return out
    switch (kind) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk': {
        const c = isObj(u.content) ? u.content : {}
        const text = c.type === 'text' ? str(c.text) : c.type === 'image' ? tr('chat.imagePlaceholder') : ''
        const id = str(u.messageId)
        if (!id && this.slash && this.inTurn) this.loose += text
        else this.appendText(`${kind === 'agent_message_chunk' ? 'text' : 'think'}:${id || `turn-${this.turnNo}`}`, kind === 'agent_message_chunk' ? 'text' : 'thinking', text, out)
        return out
      }
      case 'tool_call':
      case 'tool_call_update':
        this.onTool(u, out)
        return out
      case 'plan': {
        const steps = arr(u.entries)
          .filter(isObj)
          .map((e) => ({ title: str(e.content), status: str(e.status) }))
        if (steps.length) this.setSteps(steps, out)
        return out
      }
      case 'usage_update': {
        const used = num(u.used)
        const size = num(u.size)
        // Số lúc đang nén là của chính lần gọi tóm tắt, không phải context còn lại.
        this.setContext(this.state.compacting ? undefined : used, size, out)
        return out
      }
      default:
        return out
    }
  }

  /** Số token context; số đầu tiên sau khi nén là context sau nén. */
  setContext(used: number | undefined, size: number | undefined, out: Ingested = { changed: [], stateChanged: false }): void {
    if (!used && !size) return
    this.patchState({ ...(used ? { contextUsed: used } : {}), ...(size ? { contextSize: size } : {}) })
    out.stateChanged = true
    const c = this.openCompact
    if (!c || !used) return
    this.openCompact = null
    const it = this.byId.get(c.id)
    if (it?.kind !== 'compact' || used >= c.pre) return
    const next: ChatItem = { ...it, postTokens: used }
    this.put(next)
    this.changed(out, next)
  }

  /** Mốc nén. Context sau nén chưa biết cho tới lần gọi model kế tiếp nên bỏ con số cũ. */
  addCompaction(trigger: 'manual' | 'auto', pre = this.state.contextUsed): ChatItem {
    const item = this.addCompactMark(trigger, pre)
    this.openCompact = pre ? { id: item.id, pre } : null
    this.patchState({ contextUsed: undefined })
    return item
  }

  /** Thẻ xin quyền cho `session/request_permission`. */
  addAsk(rpcId: number | string, toolUseId: string, card: { name: string; input: Json }): AskItem {
    const requestId = `${this.askPrefix}${String(rpcId)}`
    const item: AskItem = { kind: 'ask', id: `ask-${requestId}`, at: this.now(), requestId, ...(toolUseId ? { toolUseId } : {}), tool: card.name, input: card.input, canRemember: true, state: 'pending' }
    this.put(item)
    this.setPhase('waiting')
    return item
  }

  /** Hết lượt: đóng thứ còn dở, thêm dòng tổng kết. `at` / `durationMs`: nạp lịch sử. */
  endTurn(end: AgyTurnEnd, durationMs?: number): Ingested {
    const out: Ingested = { changed: [], stateChanged: true }
    const cancelled = end.stopReason === 'cancelled'
    const loose = this.loose.trim()
    const command = !!loose && !end.usedModel && end.stopReason === 'end_turn'
    if (command) this.changed(out, this.addCommand(loose, { name: this.slash }))
    else if (loose) this.appendText(`text:turn-${this.turnNo}`, 'text', loose, out)
    for (const it of this.items) {
      if (it.kind === 'ask' && it.state === 'pending') {
        const next = this.resolveAsk(it.requestId, 'cancelled')
        if (next) this.changed(out, next)
      }
      if (it.kind !== 'assistant') continue
      const running = it.blocks.some((b) => b.type === 'tool' && b.state === 'running')
      if (!it.streaming && !running) continue
      const blocks = it.blocks.map((b): ChatBlock => (b.type === 'tool' && b.state === 'running' ? { ...b, state: !cancelled && staysOpen(b) ? 'ok' : 'error' } : b))
      const next: AssistantItem = { ...it, streaming: false, blocks }
      this.put(next)
      this.changed(out, next)
    }
    if (this.state.compacting && end.usedModel && end.stopReason === 'end_turn') this.changed(out, this.addCompaction('manual', this.compactPre))
    const started = this.startedAt
    if (!command) {
      const outcome = cancelled ? 'interrupted' : end.stopReason === 'end_turn' ? 'success' : end.stopReason === 'max_turn_requests' ? 'error_max_turns' : 'error_during_execution'
      const item: ChatItem = { kind: 'turn', id: `t-${++this.seq}`, at: this.now(), durationMs: durationMs ?? (started ? Date.now() - started : 0), outcome }
      this.put(item)
      this.changed(out, item)
    }
    this.startedAt = null
    this.seg = ''
    this.slash = ''
    this.loose = ''
    this.compactPre = undefined
    this.patchState({ phase: this.state.phase === 'off' ? 'off' : 'idle', compacting: false })
    return out
  }

  // ---------- dùng chung với phần nạp lịch sử ----------

  appendText(key: string, type: 'text' | 'thinking', delta: string, out: Ingested): void {
    if (!delta) return
    const ok = this.updateBlock(key, (b) => (b.type === 'tool' ? b : { ...b, text: b.text + delta }), out, this.inTurn)
    // agy chèn "\n\n" trước câu trả lời nối tiếp trong cùng lượt.
    const first = delta.replace(/^\n+/, '')
    if (!ok && first.trim()) this.addBlock(key, { type, text: first }, out)
  }

  addTool(id: string, card: { name: string; input: Json }, out: Ingested): void {
    this.addBlock(id, { type: 'tool', toolUseId: id, name: card.name, input: card.input, state: 'running' }, out)
  }

  /** Danh sách việc của lượt (update_steps): một thẻ, cập nhật tại chỗ. */
  setSteps(steps: unknown, out: Ingested): void {
    const id = `steps-${this.turnNo}`
    if (this.updateBlock(id, (b) => (b.type === 'tool' ? { ...b, input: { steps } } : b), out)) return
    this.addBlock(id, { type: 'tool', toolUseId: id, name: 'update_steps', input: { steps }, state: 'ok' }, out)
  }

  /** Lượt cũ trong nhật ký. */
  startPastTurn(): void {
    this.turnNo++
    this.seg = ''
  }

  updateBlock(key: string, fn: (b: ChatBlock) => ChatBlock, out: Ingested, streaming?: boolean): boolean {
    const at = this.blockAt.get(key)
    const owner = at ? this.byId.get(at.itemId) : undefined
    if (!at || owner?.kind !== 'assistant' || !owner.blocks[at.index]) return false
    const blocks = owner.blocks.slice()
    blocks[at.index] = fn(blocks[at.index])
    const next: AssistantItem = { ...owner, blocks, ...(streaming !== undefined ? { streaming } : {}) }
    this.put(next)
    this.changed(out, next)
    return true
  }

  // ---------- nội bộ ----------

  private addBlock(key: string, block: ChatBlock, out: Ingested): void {
    let owner = this.byId.get(this.seg)
    if (owner?.kind !== 'assistant') {
      owner = { kind: 'assistant', id: `a-${++this.seq}`, at: this.now(), blocks: [], ...(this.state.model ? { model: this.state.model } : {}) }
      this.put(owner)
      this.seg = owner.id
    }
    // `streaming` = đang nhận chữ. Chữ tới lúc không có lượt nào (hiếm) thì không để con trỏ nháy mãi.
    const next: AssistantItem = { ...owner, blocks: [...owner.blocks, block], streaming: block.type !== 'tool' && this.inTurn }
    this.blockAt.set(key, { itemId: owner.id, index: owner.blocks.length })
    this.put(next)
    this.changed(out, next)
  }

  private changed(out: Ingested, item: ChatItem): void {
    const i = out.changed.findIndex((c) => c.id === item.id)
    if (i >= 0) out.changed[i] = item
    else out.changed.push(item)
  }

  private onTool(u: Json, out: Ingested): void {
    const id = str(u.toolCallId)
    const name = str(u.name)
    if (!id) return
    const args = isObj(u.args) ? u.args : isObj(u.rawInput) ? u.rawInput : {}
    if (name === 'update_steps') {
      if (Array.isArray(args.steps)) this.setSteps(args.steps, out)
      return
    }
    // Bản cập nhật có thể chỉ mang trạng thái: giữ tên + tham số đã có.
    const card = name ? agyCard(name, args, u.content) : null
    if (!this.blockAt.has(id)) this.addTool(id, card ?? { name: str(u.title) || 'tool', input: args }, out)
    const status = str(u.status)
    if (status !== 'completed' && status !== 'failed') return
    const r = toolResult(u)
    const failed = status === 'failed'
    this.updateBlock(
      id,
      (b) => {
        if (b.type !== 'tool') return b
        const c = card ?? b
        const text = agyOutput(c.name, r.text, failed)
        const exit = isObj(u.rawOutput) ? num(u.rawOutput.exit_code) : undefined
        return { ...b, name: c.name, input: c.input, state: agyToolState(failed, r.text, exit), ...(text ? clip(text) : {}), ...(r.images.length ? { images: r.images } : {}) }
      },
      out
    )
    if (r.images.length) for (const it of this.trimImages()) this.changed(out, it)
  }
}

/**
 * Tool chưa có kết quả lúc hết lượt mà không phải lỗi: câu hỏi cho người dùng (trả lời bằng tin kế tiếp), lệnh `IsDaemon` chạy
 * tiếp sau lượt (agy không báo lúc nó xong).
 */
export function staysOpen(b: ToolBlock): boolean {
  return b.name === 'AskUserQuestion' || b.name === 'Bash'
}
