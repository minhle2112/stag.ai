// Nạp lịch sử ô chat Codex từ rollout (~/.codex/sessions/YYYY/MM/DD/rollout-…-<thread>.jsonl): "Tiếp tục phiên
// trước" và đổi CLI ↔ chat hiện lại hội thoại. Codex 0.162 ghi mỗi item đã xong thành `event_msg` / `item_completed`
// (cùng các item như app-server gửi, nhưng tên kiểu PascalCase và trường snake_case) → đổi về dạng app-server rồi dùng
// lại CodexChatModel. Rollout của bản cũ chỉ có `user_message` / `agent_message`: lấy chữ hai bên.
import { promises as fs } from 'node:fs'
import type { ChatImage, ChatItem } from '@shared/chat'
import { CodexChatModel, imageOfUrl } from './codexProtocol'
import { userItem } from './history'

/** Chỉ đọc phần cuối file chừng này (rollout có thể rất lớn). */
const TAIL_BYTES = 3 * 1024 * 1024
/** Giữ tối đa chừng này mục cuối. */
const MAX_ITEMS = 400

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** Chữ + ảnh của nội dung người dùng. Ảnh dạng file (local_image) chỉ đếm, không đọc từ đĩa. */
function userText(content: unknown): { text: string; images: number; data: ChatImage[] } {
  let text = ''
  let images = 0
  const data: ChatImage[] = []
  for (const c of arr(content)) {
    if (!isObj(c)) continue
    if (c.type === 'text' && str(c.text)) text += (text ? '\n' : '') + str(c.text)
    else if (c.type === 'image' || c.type === 'localImage' || c.type === 'local_image') {
      images++
      const im = imageOfUrl(str(c.url) || str(c.image_url) || str(c.imageUrl))
      if (im) data.push(im)
    }
  }
  return { text, images, data }
}

/** `file:///C:/a%20b` → `C:/a b`. */
function filePath(v: unknown): string {
  const s = str(v)
  if (!s.startsWith('file:///')) return s
  try {
    return decodeURIComponent(s.slice(8))
  } catch {
    return s.slice(8)
  }
}

const camel = (s: string): string => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())

/** Item trong rollout (PascalCase / snake_case) → dạng ThreadItem của app-server (camelCase). */
export function normalizeRolloutItem(raw: Json): Json {
  const t = str(raw.type)
  const type = t ? t.charAt(0).toLowerCase() + t.slice(1) : ''
  switch (type) {
    case 'agentMessage': {
      const text = typeof raw.text === 'string' ? raw.text : arr(raw.content).map((c) => (isObj(c) ? str(c.text) : '')).join('')
      return { type, id: raw.id, text, phase: raw.phase ?? null }
    }
    case 'reasoning':
      return { type, id: raw.id, summary: arr(raw.summary ?? raw.summary_text), content: arr(raw.content ?? raw.raw_content) }
    case 'commandExecution': {
      const parsed = arr(raw.commandActions ?? raw.parsed_cmd)
      return {
        type,
        id: raw.id,
        command: raw.command,
        cwd: filePath(raw.cwd),
        commandActions: parsed.map((p) => (isObj(p) ? { ...p, command: str(p.command) || str(p.cmd) } : p)),
        status: raw.status,
        aggregatedOutput: raw.aggregatedOutput ?? raw.aggregated_output ?? null,
        exitCode: raw.exitCode ?? raw.exit_code ?? null
      }
    }
    case 'fileChange': {
      // Rollout: { "<đường dẫn>": { type: add | delete | update, content | unified_diff, move_path } }.
      const changes = Array.isArray(raw.changes)
        ? raw.changes
        : Object.entries(isObj(raw.changes) ? raw.changes : {}).map(([path, c]) => {
            const v = isObj(c) ? c : {}
            return { path, kind: { type: str(v.type) || 'update', move_path: v.move_path ?? null }, diff: str(v.unified_diff) || str(v.content) || str(v.diff) }
          })
      return { type, id: raw.id, changes, status: raw.status }
    }
    case 'extension':
      // Tìm web (codex ≥ 0.17x) nằm trong item Extension.
      return { ...raw, type: raw.kind === 'web.search' ? 'webSearch' : type }
    case 'imageView':
      return { type, id: raw.id, path: filePath(raw.path) }
    default: {
      // mcpToolCall, webSearch, plan, agent con…: như app-server, chỉ khác tên trường snake_case.
      const out: Json = {}
      for (const [k, v] of Object.entries(raw)) out[camel(k)] = v
      if (type === 'collabAgentToolCall') out.tool = camel(str(raw.tool))
      return { ...out, type }
    }
  }
}

/** Biến nội dung rollout (chuỗi JSONL) thành danh sách mục. `partial`: dòng đầu có thể bị cắt dở → bỏ. */
export function itemsFromRollout(text: string, partial = false): ChatItem[] {
  const model = new CodexChatModel()
  model.history = true
  const lines = text.split('\n')
  if (partial) lines.shift()
  // Bản mới ghi item_completed (đủ tool); bản cũ chỉ có user_message / agent_message.
  const modern = text.includes('"type":"item_completed"')
  let turn = ''
  let legacy = 0
  // Lượt chỉ có nén context (không lời nào) = người dùng gõ /compact. null = chưa thấy đầu lượt.
  let turnItems: number | null = null
  let compacted = false
  for (const line of lines) {
    if (!line.trim()) continue
    let e: unknown
    try {
      e = JSON.parse(line)
    } catch {
      continue
    }
    if (!isObj(e)) continue
    // Ghi ngay lúc nén, trước số token mới.
    if (e.type === 'compacted') model.startCompact()
    if (e.type !== 'event_msg' || !isObj(e.payload)) continue
    if (typeof e.timestamp === 'string') {
      const ts = e.timestamp
      model.now = () => ts
    }
    const p = e.payload
    switch (str(p.type)) {
      case 'task_started':
        turn = str(p.turn_id) || turn
        turnItems = 0
        compacted = false
        break
      case 'token_count': {
        const last = isObj(p.info) && isObj(p.info.last_token_usage) ? p.info.last_token_usage.total_tokens : undefined
        if (typeof last === 'number') model.setContext(last, undefined)
        break
      }
      case 'item_completed': {
        if (!isObj(p.item)) break
        const item = normalizeRolloutItem(p.item)
        turn = str(p.turn_id) || turn
        if (item.type === 'contextCompaction') compacted = true
        else if (turnItems !== null) turnItems++
        if (item.type === 'userMessage') {
          const u = userText(p.item.content)
          if (u.text.trim() || u.images) {
            const n = model.items.length
            userItem(model, u.text.trim(), u.images)
            // Chỉ khi thấy đủ ảnh: thiếu thì để số lượng nói thay.
            if (model.items.length > n && u.data.length === u.images) model.setUserImages(model.items[model.items.length - 1], u.data)
          }
        } else model.addCompletedItem(item, turn)
        break
      }
      case 'user_message':
        if (!modern && str(p.message).trim()) userItem(model, str(p.message).trim(), arr(p.images).length)
        break
      case 'agent_message':
        if (!modern && str(p.message).trim()) model.addCompletedItem({ type: 'agentMessage', id: `legacy-${++legacy}`, text: str(p.message) }, turn)
        break
      case 'task_complete':
        if (compacted && turnItems === 0) model.markCompactManual()
        model.addTurn(typeof p.duration_ms === 'number' ? p.duration_ms : 0, 'success')
        break
      case 'turn_aborted':
        model.addTurn(typeof p.duration_ms === 'number' ? p.duration_ms : 0, str(p.reason) === 'interrupted' ? 'interrupted' : 'error_during_execution')
        break
      case 'context_compacted':
        model.ingestCodex({ method: 'thread/compacted', params: { turnId: turn } })
        break
    }
  }
  return model.items.slice(-MAX_ITEMS)
}

/** Đọc lịch sử từ file rollout (chỉ phần cuối). File chưa có / không đọc được → []. */
export async function loadCodexHistory(file: string | null): Promise<ChatItem[]> {
  if (!file) return []
  try {
    const st = await fs.stat(file)
    const start = Math.max(0, st.size - TAIL_BYTES)
    const fh = await fs.open(file, 'r')
    try {
      const buf = Buffer.alloc(st.size - start)
      await fh.read(buf, 0, buf.length, start)
      return itemsFromRollout(buf.toString('utf8'), start > 0)
    } finally {
      await fh.close()
    }
  } catch {
    return []
  }
}
