// Nạp lịch sử ô chat từ transcript của Claude Code (~/.claude/projects/<dự án>/<phiên>.jsonl): mỗi dòng `user` /
// `assistant` có cùng dạng với sự kiện stream-json (một khối mỗi dòng), nên dùng lại ChatModel. Nhờ vậy
// "tiếp tục phiên" hiện lại hội thoại, cả khi phiên đó trước kia chạy ở ô CLI.
// Việc bên trong agent con không có ở đây: Claude Code ghi nó ra file riêng (<phiên>/subagents/agent-<id>.jsonl).
import { promises as fs } from 'node:fs'
import type { ChatImage, ChatItem } from '@shared/chat'
import { ChatModel, commandText, imageOf } from './protocol'
import { t } from '@shared/i18n'

/** Chỉ đọc phần cuối file chừng này (transcript có thể rất lớn; ảnh nằm thẳng trong đó). */
const TAIL_BYTES = 8 * 1024 * 1024
/** Giữ tối đa chừng này mục cuối. */
const MAX_ITEMS = 400

/** Lời mở của app (xem agents.ts: `opening`). */
// "Continue from the handoff…": lời mở của bản cũ, transcript cũ vẫn còn.
const APP_OPENINGS = new Set(['Start a new session.', 'Continue from the handoff of the previous session.'])
const AGENT_MESSAGE = /^\[stag\.ai\] (?:Message|Handoff) from agent "([^"]+)"[^\n]*:\n\n([\s\S]*)$/

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

interface UserExtras {
  images?: number
  imageData?: ChatImage[]
  docs?: string[]
}

/** Chữ + ảnh + tài liệu của một tin `user` (không phải tool_result). */
function userParts(content: unknown): UserExtras & { text: string; hasToolResult: boolean } {
  if (typeof content === 'string') return { text: content, hasToolResult: false }
  if (!Array.isArray(content)) return { text: '', hasToolResult: false }
  let text = ''
  let images = 0
  const imageData: ChatImage[] = []
  const docs: string[] = []
  let hasToolResult = false
  for (const c of content) {
    if (!isObj(c)) continue
    if (c.type === 'text' && typeof c.text === 'string') text += (text ? '\n' : '') + c.text
    else if (c.type === 'image') {
      images++
      const im = imageOf(c)
      if (im) imageData.push(im)
    } else if (c.type === 'document') docs.push(typeof c.title === 'string' && c.title ? c.title : 'PDF')
    else if (c.type === 'tool_result') hasToolResult = true
  }
  return { text, images, imageData, docs, hasToolResult }
}

const tag = (text: string, name: string): string => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1].trim() ?? ''

/** Dòng `system` đáng hiện: mốc nén, kết quả lệnh `/`, thời gian lượt. */
function systemLine(model: ChatModel, e: Json): void {
  const content = typeof e.content === 'string' ? e.content : ''
  if (e.subtype === 'compact_boundary') {
    const m = isObj(e.compactMetadata) ? e.compactMetadata : {}
    const n = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined)
    model.addCompactMark(m.trigger, n(m.preTokens), n(m.postTokens))
  } else if (e.subtype === 'local_command') {
    // Lệnh bị từ chối ghi thành hai dòng: đúng chữ "/theme" người dùng gõ, rồi câu trả lời.
    if (!content.includes('<local-command-')) {
      if (content.trim().startsWith('/')) model.addUser(content.trim(), 'user')
      return
    }
    const text = commandText(content)
    const run = isObj(e.commandRun) ? e.commandRun : {}
    const outcome = isObj(e.commandOutcome) ? e.commandOutcome : {}
    if (text) model.addCommand(text, { name: typeof run.command === 'string' ? run.command : undefined, unavailable: outcome.kind === 'unavailable_headless' })
  } else if (e.subtype === 'turn_duration' && typeof e.durationMs === 'number') {
    model.addPastTurn(e.durationMs)
  }
}

/** Tin gửi lúc agent đang bận nằm ở dòng `attachment`, không thành dòng `user`. Chỉ lấy tin của người dùng / app gửi vào. */
function queuedPrompt(e: Json): unknown {
  const a = isObj(e.attachment) ? e.attachment : {}
  if (a.type !== 'queued_command' || a.commandMode !== 'prompt' || a.isMeta === true) return undefined
  const from = isObj(a.origin) ? a.origin.kind : undefined
  return from === 'peer' || from === 'channel' || from === 'task-notification' ? undefined : a.prompt
}

/** Biến nội dung transcript (chuỗi JSONL) thành danh sách mục. `partial`: dòng đầu có thể bị cắt dở → bỏ. */
export function itemsFromTranscript(text: string, partial = false): ChatItem[] {
  const model = new ChatModel()
  const lines = text.split('\n')
  if (partial) lines.shift()
  // Ô chat chạy `claude -p`: transcript không có dòng `turn_duration`. Tính từ tin mở lượt tới lần trả lời cuối của lượt đó.
  let open: { from: number; to: number; at: string; cut: boolean } | null = null
  const closeTurn = (): void => {
    if (open && !open.cut && open.to > open.from) model.addPastTurn(open.to - open.from, open.at)
    open = null
  }
  for (const line of lines) {
    if (!line.trim()) continue
    let e: unknown
    try {
      e = JSON.parse(line)
    } catch {
      continue
    }
    if (!isObj(e) || e.isSidechain === true) continue
    if (typeof e.timestamp === 'string') {
      const ts = e.timestamp
      model.now = () => ts
    }
    const ms = typeof e.timestamp === 'string' ? Date.parse(e.timestamp) : NaN
    if (e.type === 'assistant') {
      model.ingest(e)
      const m = isObj(e.message) ? e.message : {}
      if (open && ms && m.model !== '<synthetic>') {
        open.to = ms
        open.at = e.timestamp as string
        // Dừng giữa chừng (còn gọi tool mà không có câu trả lời): không biết lượt dài bao lâu.
        open.cut = m.stop_reason === 'tool_use'
      }
    } else if (e.type === 'system') {
      if (e.subtype === 'turn_duration') open = null
      systemLine(model, e)
    } else if (e.type === 'attachment') {
      const parts = userParts(queuedPrompt(e))
      if (parts.text.trim() || parts.images || parts.docs?.length) userItem(model, parts.text.trim(), parts)
    } else if (e.type === 'user') {
      if (e.isMeta === true || e.isCompactSummary === true) continue
      const m = isObj(e.message) ? e.message : null
      const parts = userParts(m?.content)
      if (parts.hasToolResult) {
        model.ingest(e)
        continue
      }
      const t = parts.text.trim()
      if (!t && !parts.images && !parts.docs?.length) continue
      if (/^\[Request interrupted by user/.test(t)) open = null
      else {
        closeTurn()
        if (ms) open = { from: ms, to: ms, at: '', cut: false }
      }
      userItem(model, t, parts)
    }
  }
  closeTurn()
  model.trimImages()
  const items = model.items.slice(-MAX_ITEMS)
  // Claude Code ghi tin "/compact" sau mốc nén của chính nó: đổi lại đúng thứ tự người dùng thấy lúc chạy.
  for (let i = 0; i + 1 < items.length; i++) {
    const [a, b] = [items[i], items[i + 1]]
    if (a.kind === 'compact' && a.trigger === 'manual' && b.kind === 'user' && /^\/compact\b/.test(b.text) && b.at <= a.at) [items[i], items[i + 1]] = [b, a]
  }
  return items
}

/**
 * Một lời "người dùng" trong transcript / rollout → mục user (lời mở của app, tin agent khác gửi, lời người dùng) hoặc
 * thông báo; lệnh `/` và kết quả của nó hiện như lúc chạy. Bỏ thông báo hệ thống của CLI. `extra`: số ảnh, hoặc ảnh / tài liệu.
 */
export function userItem(model: ChatModel, text: string, extra: number | UserExtras = 0): void {
  const { images, imageData, docs } = typeof extra === 'number' ? { images: extra, imageData: undefined, docs: undefined } : extra
  if (/^<command-(name|message)>/.test(text)) {
    // Hai thứ tự: lệnh có sẵn ghi tên trước, skill ghi command-message trước.
    const name = tag(text, 'command-name').replace(/^\//, '')
    if (!name) return
    // Như lúc chạy: /clear xoá trắng, không hiện lại chính lệnh đó.
    if (name === 'clear') return model.clearConversation()
    model.addUser(`/${name} ${tag(text, 'command-args')}`.trim(), 'user')
    return
  }
  if (/^<local-command-std(out|err)>/.test(text)) {
    const last = model.items.at(-1)
    const out = commandText(text)
    // /compact: đã có mốc nén.
    if (out && !/^\/compact\b/.test(last?.kind === 'user' ? last.text : '') && !/^Compacted\b/.test(out)) model.addCommand(out)
    return
  }
  if (/^<(local-command|system-reminder|turn_aborted|task-notification)/.test(text)) return
  // Claude Code ghi dòng này vào transcript khi người dùng ngắt lượt.
  if (/^\[Request interrupted by user/.test(text)) {
    model.addNotice('info', t('chat.interrupted'))
    return
  }
  if (APP_OPENINGS.has(text)) {
    model.addUser(text, 'app')
    return
  }
  const am = AGENT_MESSAGE.exec(text)
  if (am) model.addUser(am[2].trim(), 'agent', { from: am[1] })
  else model.addUser(text, 'user', { images, imageData, docs })
}

/** Đọc lịch sử từ file transcript (chỉ phần cuối). File chưa có / không đọc được → []. */
export async function loadHistory(file: string): Promise<ChatItem[]> {
  try {
    const st = await fs.stat(file)
    const start = Math.max(0, st.size - TAIL_BYTES)
    const fh = await fs.open(file, 'r')
    try {
      const buf = Buffer.alloc(st.size - start)
      await fh.read(buf, 0, buf.length, start)
      return itemsFromTranscript(buf.toString('utf8'), start > 0)
    } finally {
      await fh.close()
    }
  } catch {
    return []
  }
}
