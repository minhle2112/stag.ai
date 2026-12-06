import { terminalLines } from '@shared/launch'

/** Phím đặc biệt tool terminal_send gõ được vào ô Terminal. */
export const TERMINAL_KEYS: Record<string, string> = {
  enter: '\r',
  'ctrl+c': '\x03',
  'ctrl+d': '\x04',
  'ctrl+z': '\x1a',
  'ctrl+l': '\x0c',
  esc: '\x1b',
  tab: '\t',
  up: '\x1b[A',
  down: '\x1b[B',
  q: 'q',
  y: 'y',
  n: 'n'
}

export const TERMINAL_TEXT_MAX = 2000
/** Chờ đầu ra sau khi gõ: mặc định / tối đa (giây). */
export const TERMINAL_WAIT_DEFAULT = 3
export const TERMINAL_WAIT_MAX = 60
/** Đầu ra đứng yên chừng này thì coi như lệnh đã in xong (ms). */
export const TERMINAL_QUIET_MS = 800
/** Trả về tối đa chừng này ký tự đầu ra. */
export const TERMINAL_OUT_MAX = 8000

export interface TerminalSendInput {
  name: string
  text?: string
  key?: string
  enter?: boolean
  wait_seconds?: number
}

export interface TerminalReadInput {
  name: string
  lines?: number
  search?: string
}

/** Chuỗi ghi vào pty cho một lần terminal_send; tham số sai thì ném lỗi (tiếng Anh, cho agent). */
export function terminalInput(input: Pick<TerminalSendInput, 'text' | 'key' | 'enter'>): string {
  const text = (input.text ?? '').replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  const keyName = input.key?.trim().toLowerCase()
  if (!text && !keyName) throw new Error('Pass text (a command line) or key.')
  if (text.length > TERMINAL_TEXT_MAX) throw new Error(`text is too long (max ${TERMINAL_TEXT_MAX} characters). Put long scripts in a file and run the file.`)
  // Ký tự điều khiển trong text (ESC, Ctrl+…) có thể đổi nghĩa lệnh mà thẻ hỏi không hiện ra: chỉ nhận qua `key`.
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(text)) throw new Error('text contains control characters. Use `key` for special keys (e.g. "ctrl+c").')
  let key = ''
  if (keyName) {
    if (!Object.hasOwn(TERMINAL_KEYS, keyName)) throw new Error(`Unknown key "${input.key}". Use one of: ${Object.keys(TERMINAL_KEYS).join(', ')}.`)
    key = TERMINAL_KEYS[keyName]
  }
  if (!text) return key
  // Mỗi dòng là một lệnh: xuống dòng = Enter. Có `key` thì gõ phím đó sau chữ (không tự thêm Enter).
  const body = text.replace(/\n/g, '\r')
  return body + (keyName ? key : input.enter === false ? '' : '\r')
}

/** Phần đầu ra mới sau mốc `before` (bộ đệm có thể đã bị cắt đầu: dò theo đuôi của `before`). null = không dò được. */
export function outputSince(before: string, after: string): string | null {
  if (!before) return after
  const mark = before.slice(-400)
  const at = after.lastIndexOf(mark)
  return at < 0 ? null : after.slice(at + mark.length)
}

/** Đầu ra thô (còn mã màu) → các dòng cuối đã bỏ mã màu, gọn trong giới hạn ký tự. */
export function terminalTail(raw: string, o: { lines?: number; search?: string } = {}): { text: string; count: number } {
  // ConPTY (Windows) hay xuống dòng bằng lệnh đặt con trỏ (ESC[<hàng>;<cột>H) và viết khoảng trắng bằng ESC[<n>C thay cho
  // "\r\n" / dấu cách: đổi lại trước khi bỏ mã điều khiển, không thì các dòng dính vào nhau.
  const moved = raw
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[\d*(?:;\d*)?[Hf]/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[(\d*)C/g, (_m, n: string) => ' '.repeat(Math.min(Number(n) || 1, 200)))
  let lines = terminalLines(moved)
  while (lines.length && !lines.at(-1)!.trim()) lines.pop()
  while (lines.length && !lines[0].trim()) lines.shift()
  if (o.search) {
    const q = o.search.toLowerCase()
    lines = lines.filter((l) => l.toLowerCase().includes(q))
  }
  const n = Math.min(Math.max(o.lines ?? 60, 1), 1000)
  let out = lines.slice(-n)
  let text = out.join('\n')
  while (text.length > TERMINAL_OUT_MAX && out.length > 1) {
    out = out.slice(Math.ceil(out.length / 4))
    text = out.join('\n')
  }
  if (text.length > TERMINAL_OUT_MAX) text = text.slice(-TERMINAL_OUT_MAX)
  return { text, count: out.length }
}
