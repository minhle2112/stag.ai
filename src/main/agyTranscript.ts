// Đọc nhật ký hội thoại của agy (transcript_full.jsonl): độ dài context, lượt bị ngắt, các lượt cho agent_log / xuất hội thoại.
// Đã kiểm với agy 1.6.4: mỗi bước một dòng, chỉ ghi nối thêm (không sửa dòng cũ). Người dùng ngắt / từ chối thì agy không
// bắn hook Stop: chữ đang viết và tool đang chạy (hoặc đang hỏi quyền) thành dòng CANCELED, từ chối quyền thành dòng ERROR.
// Bấm Esc trước khi model trả chữ nào thì không có dòng nào cả → xem thêm agyScreenInterrupted.
import { agyTool } from './antigravity'
import { clip, ENTRY_MAX, toolSummary, whole, type LogEntry, type LogOptions } from './sessionLog'
import type { ContextSample, Interrupt } from './transcript'

type Json = Record<string, unknown>
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

function row(line: string): Json | null {
  try {
    const e = JSON.parse(line) as unknown
    return e && typeof e === 'object' && !Array.isArray(e) ? (e as Json) : null
  } catch {
    return null
  }
}

/**
 * Cửa sổ context theo model: số `usage_update.size` của `agy acp` 1.6.4 (nhật ký không ghi). Model khác: không đoán,
 * giao diện chỉ hiện số token.
 */
export function agyContextWindow(model: string): number | undefined {
  if (/^gemini-/.test(model)) return 1_048_576
  return /^claude-(opus|sonnet)-5-5(-|$)/.test(model) ? 1_000_000 : undefined
}

/** Dòng PLANNER_RESPONSE → số token context sau lần gọi model đó (bằng usage_update.used của acp). */
export function parseAgyContext(line: string, now = (): string => new Date().toISOString()): ContextSample | null {
  if (!line.includes('"PLANNER_RESPONSE"')) return null
  const e = row(line)
  if (e?.type !== 'PLANNER_RESPONSE') return null
  const used = num(e.input_tokens) + num(e.cache_read_tokens) + num(e.output_tokens)
  if (!used) return null
  const model = str(e.model)
  const size = agyContextWindow(model)
  return { used, model: model || null, at: str(e.created_at) || now(), ...(size ? { size } : {}) }
}

const DENIED = /user denied permission/

/**
 * Dòng báo người dùng ngắt lượt (CANCELED), hoặc từ chối hộp thoại xin quyền (agy cũng kết thúc lượt). `at` là lúc đọc
 * dòng: `created_at` là lúc bước BẮT ĐẦU, làm tròn giây, có thể sớm hơn lời nhắn của chính lượt đó → board sẽ bỏ qua.
 */
export function parseAgyInterrupt(line: string, now = (): string => new Date().toISOString()): Interrupt | null {
  if (!line.includes('"CANCELED"') && !DENIED.test(line)) return null
  const e = row(line)
  if (!e || e.source !== 'MODEL') return null
  if (e.status === 'CANCELED') return { at: now(), forToolUse: e.type !== 'PLANNER_RESPONSE' }
  return e.status === 'ERROR' && DENIED.test(str(e.error)) ? { at: now(), forToolUse: true } : null
}

/** Dòng lời nhắn mới: ngắt ghi trước nó là của lượt cũ. */
export function isAgyPrompt(line: string): boolean {
  return line.includes('"USER_INPUT"') && row(line)?.type === 'USER_INPUT'
}

/** Phần cuối màn hình đủ chứa dòng "Interrupted" vừa vẽ. */
const SCREEN_TAIL = 8000
/** Dấu agy đang làm: vòng xoay chữ nổi (vẽ lại liên tục cả lúc nghĩ lẫn lúc chạy lệnh), dòng chân "esc to cancel". */
const BUSY = /[⣷⣯⣟⡿⢿⣻⣽⣾]|esc to cancel/

/**
 * Màn hình TUI của agy đang dừng ở "⎿  Interrupted · What should…" (dòng này vẽ sau mọi dấu "đang làm"). Dùng khi người
 * dùng bấm Esc trước chữ đầu tiên của model: lúc đó không có hook, cũng không có dòng nhật ký nào.
 */
export function agyScreenInterrupted(output: string): boolean {
  const text = output
    .slice(-SCREEN_TAIL)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
  let last = -1
  for (const m of text.matchAll(/⎿\s*Interrupted ·/g)) last = m.index
  return last >= 0 && !BUSY.test(text.slice(last))
}

/** Lời người dùng trong USER_INPUT, bỏ phần agy tự thêm (<ADDITIONAL_METADATA>, <USER_SETTINGS_CHANGE>…). */
export function agyUserText(content: string): string {
  // Thẻ đóng thật đứng cuối nội dung hoặc ngay trước khối kế tiếp; lời người dùng có thể nhắc tới chính thẻ này.
  const m = /^\s*<USER_REQUEST>\r?\n?([\s\S]*?)\r?\n?<\/USER_REQUEST>\s*(?=<[A-Z_]+>|$)/.exec(content)
  if (m) return m[1].trim()
  return content.replace(/<(ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>[\s\S]*?<\/\1>/g, '').trim()
}

/** Kết quả tool, bỏ hai dòng giờ agy chèn ở đầu. */
export function agyResultText(content: string): string {
  return content.replace(/^Created At: [^\n]*\n(?:Completed At: [^\n]*(?:\n|$))?/, '').trim()
}

/** Bộ đọc cho một file (kết quả tool ghép với lời gọi theo thứ tự nên phải nhớ giữa các dòng). */
export function agyLogParser(): (line: string, o: LogOptions) => LogEntry[] {
  /** Tool của lần gọi model gần nhất chưa thấy kết quả. */
  let calls: string[] = []
  return (line, o) => {
    const e = row(line)
    if (!e) return []
    const at = str(e.created_at)
    const said = (who: 'user' | 'agent', text: string): LogEntry[] => (text.trim() ? [{ at, who, text: o.full ? whole(text) : clip(text, ENTRY_MAX) }] : [])
    if (e.type === 'USER_INPUT') return str(e.source).startsWith('USER') ? said('user', agyUserText(str(e.content))) : []
    if (e.source !== 'MODEL') return []
    if (e.type === 'PLANNER_RESPONSE') {
      const tools = (Array.isArray(e.tool_calls) ? (e.tool_calls as Json[]) : []).map((c) => agyTool(str(c?.name), c?.args))
      calls = tools.map((x) => x.name)
      return [...said('agent', str(e.content)), ...(o.tools ? tools.map((x): LogEntry => ({ at, who: 'tool', text: toolSummary(x.name, x.input) })) : [])]
    }
    const tool = calls.shift()
    if (e.status !== 'ERROR') return []
    const text = str(e.error) || agyResultText(str(e.content))
    return text ? [{ at, who: 'error', text: clip(tool ? `${tool}: ${text}` : text, 300) }] : []
  }
}
