// Hội thoại cũ của ô chat Antigravity, đọc từ nhật ký của agy (transcript_full.jsonl, xem agyTranscriptFile trong
// ../antigravity.ts; đã kiểm với agy 1.6.4): "Tiếp tục phiên trước" và đổi CLI ↔ chat hiện lại hội thoại. Dựng bằng
// AgyChatModel nên cùng dạng với lúc chạy. session/load của acp cũng phát lại được nhưng không có giờ.
import { promises as fs } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { CHAT_IMAGES_KEPT, CHAT_OUTPUT_MAX, type ChatImage, type ChatItem } from '@shared/chat'
import { agyResultText, agyUserText, parseAgyContext } from '../agyTranscript'
import { agyCard, AgyChatModel, agyOutput, agyToolState, staysOpen } from './agyProtocol'
import { userItem } from './history'
import type { Ingested } from './protocol'

/** Chỉ đọc phần cuối file chừng này. */
const TAIL_BYTES = 8 * 1024 * 1024
/** Giữ tối đa chừng này mục cuối. */
const MAX_ITEMS = 400
/** Ảnh người dùng gửi lớn hơn chừng này thì chỉ hiện số lượng. */
const IMAGE_FILE_MAX = 8 * 1024 * 1024

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const objs = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObj) : [])

/** Lượt đang dựng. */
interface Turn {
  startedAt: number
  lastAt: number
  /** Model đã trả lời xong (không gọi thêm tool). */
  answered: boolean
  cancelled: boolean
  /** Tool chưa có kết quả: dòng kết quả đi theo đúng thứ tự gọi, không mang id. */
  calls: Array<{ id: string; name: string; args: unknown }>
}

/** Câu hỏi của ask_question, đúng chữ agy gửi lúc chạy (nhật ký chỉ có tham số tool). */
function questionText(args: unknown): string {
  return objs(isObj(args) ? args.questions : null)
    .map((q) => [str(q.question), ...(Array.isArray(q.options) ? q.options : []).map((o, i) => `- [${i + 1}] ${isObj(o) ? str(o.label) : String(o)}`)].join('\n'))
    .join('\n\n')
}

/**
 * Biến nội dung nhật ký (chuỗi JSONL) thành danh sách mục. `partial`: dòng đầu có thể bị cắt dở → bỏ. `images`: ảnh người
 * dùng gửi đã đọc từ đĩa, theo tên file.
 */
export function itemsFromAgyTranscript(text: string, partial = false, images: ReadonlyMap<string, ChatImage> = new Map()): ChatItem[] {
  const model = new AgyChatModel()
  const out = (): Ingested => ({ changed: [], stateChanged: false })
  const lines = text.split('\n')
  if (partial) lines.shift()
  let turn: Turn | null = null
  let seq = 0

  const close = (): void => {
    if (!turn) return
    const open = turn.calls.some((c) => !staysOpen({ type: 'tool', toolUseId: '', ...agyCard(c.name, c.args), state: 'running' }))
    const cut = turn.cancelled || open || !turn.answered
    model.endTurn({ stopReason: cut ? 'cancelled' : 'end_turn', usedModel: true }, Math.max(0, turn.lastAt - turn.startedAt))
    turn = null
  }

  for (const line of lines) {
    if (!line.trim()) continue
    let e: unknown
    try {
      e = JSON.parse(line)
    } catch {
      continue
    }
    if (!isObj(e)) continue
    const at = str(e.created_at)
    const ms = Date.parse(at)
    if (!Number.isNaN(ms)) model.now = () => new Date(ms).toISOString()
    const type = str(e.type)

    if (type === 'USER_INPUT') {
      // Tin gửi giữa lượt nằm giữa kết quả tool và lần gọi model kế tiếp: vẫn là lượt cũ.
      const midTurn: boolean = !!turn && !turn.answered && !turn.cancelled && !turn.calls.length
      if (!midTurn) {
        close()
        model.startPastTurn()
        turn = { startedAt: ms, lastAt: ms, answered: false, cancelled: false, calls: [] }
      }
      const media = objs(e.media)
      const pics = media.filter((m) => str(m.mime_type).startsWith('image/'))
      const data = pics.map((m) => images.get(basename(str(m.uri)))).filter((x): x is ChatImage => !!x)
      const docs = media.filter((m) => str(m.mime_type) === 'application/pdf').map(() => 'PDF')
      const said = agyUserText(str(e.content))
      if (said || media.length) userItem(model, said, { images: pics.length, ...(data.length === pics.length ? { imageData: data } : {}), docs })
      continue
    }
    if (type === 'CHECKPOINT') {
      // agy ghi tóm tắt lúc nén; dòng ngay trước là "/compact" thì do người dùng (hoặc app) yêu cầu.
      const last = model.items.at(-1)
      const manual = last?.kind === 'user' && /^\/compact(\s|$)/.test(last.text)
      model.addCompaction(manual ? 'manual' : 'auto')
      if (turn) {
        turn.lastAt = Math.max(turn.lastAt, ms || 0)
        if (manual) turn.answered = true
      }
      continue
    }
    if (e.source !== 'MODEL') continue
    // Phần đầu file đã bị cắt: chưa thấy lời người dùng của lượt này.
    turn ??= { startedAt: ms, lastAt: ms, answered: false, cancelled: false, calls: [] }
    turn.lastAt = Math.max(turn.lastAt, ms || 0)
    if (e.status === 'CANCELED') turn.cancelled = true

    if (type === 'PLANNER_RESPONSE') {
      const ctx = parseAgyContext(line)
      if (str(e.model)) model.patchState({ model: str(e.model) })
      if (ctx) model.setContext(ctx.used, ctx.size)
      const step = `h${++seq}`
      model.appendText(`think:${step}`, 'thinking', str(e.thinking), out())
      model.appendText(`text:${step}`, 'text', str(e.content), out())
      const calls = objs(e.tool_calls)
      turn.answered = !calls.length
      // Kết quả của lần gọi trước mà không thấy (dòng hỏng): bỏ, đừng ghép nhầm sang tool mới.
      turn.calls = []
      calls.forEach((c, i) => {
        const [name, args] = [str(c.name), c.args]
        if (name === 'ask_question') {
          model.addTool(`${step}-${i}`, agyCard(name, args), out())
          model.appendText(`ask:${step}-${i}`, 'text', questionText(args), out())
          // agy hết lượt ở đây; câu trả lời là tin kế tiếp.
          turn!.answered = true
          return
        }
        const id = `${step}-${i}`
        if (name === 'update_steps') {
          if (isObj(args) && Array.isArray(args.steps)) model.setSteps(args.steps, out())
        } else model.addTool(id, agyCard(name, args), out())
        turn!.calls.push({ id, name, args })
      })
      continue
    }

    // Kết quả của tool gọi sớm nhất chưa có kết quả.
    const call = turn.calls.shift()
    if (!call) continue
    const failed = e.status === 'ERROR' || e.status === 'CANCELED'
    const body = agyResultText(str(e.content))
    const done = Date.parse(/^Completed At: (\S+)/m.exec(str(e.content).slice(0, 200))?.[1] ?? '')
    if (!Number.isNaN(done)) turn.lastAt = Math.max(turn.lastAt, done)
    model.updateBlock(
      call.id,
      (b) => {
        if (b.type !== 'tool') return b
        const shown = agyOutput(b.name, failed ? body || str(e.error) : body, failed)
        const long = shown.length > CHAT_OUTPUT_MAX
        return {
          ...b,
          state: agyToolState(failed, `${str(e.error)}\n${body}`, typeof e.exit_code === 'number' ? e.exit_code : undefined),
          ...(shown ? { output: long ? shown.slice(0, CHAT_OUTPUT_MAX) : shown } : {}),
          ...(long ? { truncated: true } : {})
        }
      },
      out()
    )
  }
  close()
  model.trimImages()
  return model.items.slice(-MAX_ITEMS)
}

/** Phần cuối file. */
async function tail(file: string): Promise<{ text: string; partial: boolean }> {
  const st = await fs.stat(file)
  const start = Math.max(0, st.size - TAIL_BYTES)
  const fh = await fs.open(file, 'r')
  try {
    const buf = Buffer.alloc(st.size - start)
    await fh.read(buf, 0, buf.length, start)
    return { text: buf.toString('utf8'), partial: start > 0 }
  } finally {
    await fh.close()
  }
}

/**
 * Ảnh người dùng đã gửi. Nhật ký ghi đường dẫn qua home riêng của phiên cũ (đã dọn), nên chỉ lấy tên file và đọc trong thư
 * mục `.user_uploaded` của chính hội thoại này.
 */
async function uploadedImages(file: string, text: string): Promise<Map<string, ChatImage>> {
  const dir = join(dirname(file), '..', '..', '.user_uploaded')
  const types = new Map<string, string>()
  for (const line of text.split('\n')) {
    if (!line.includes('"media"') || !line.includes('"USER_INPUT"')) continue
    try {
      const e = JSON.parse(line) as unknown
      for (const m of objs(isObj(e) ? e.media : null)) if (/^image\/(png|jpeg|gif|webp)$/.test(str(m.mime_type))) types.set(basename(str(m.uri)), str(m.mime_type))
    } catch {
      // dòng hỏng
    }
  }
  const out = new Map<string, ChatImage>()
  for (const [name, mediaType] of [...types].slice(-CHAT_IMAGES_KEPT)) {
    try {
      const path = join(dir, name)
      if ((await fs.stat(path)).size <= IMAGE_FILE_MAX) out.set(name, { mediaType, data: (await fs.readFile(path)).toString('base64') })
    } catch {
      // ảnh đã bị xoá: còn số lượng
    }
  }
  return out
}

/** Đọc lịch sử từ nhật ký (chỉ phần cuối). File chưa có / không đọc được → []. */
export async function loadAgyHistory(file: string | null): Promise<ChatItem[]> {
  if (!file) return []
  try {
    const { text, partial } = await tail(file)
    return itemsFromAgyTranscript(text, partial, await uploadedImages(file, text))
  } catch {
    return []
  }
}

/** Context sau lần gọi model gần nhất. null = chưa có, hoặc vừa nén xong (chưa biết còn bao nhiêu). */
export async function agyLastContext(file: string | null): Promise<{ used: number; size?: number } | null> {
  if (!file) return null
  try {
    const lines = (await tail(file)).text.split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].includes('"type":"CHECKPOINT"')) return null
      const c = parseAgyContext(lines[i])
      if (c) return { used: c.used, ...(c.size ? { size: c.size } : {}) }
    }
  } catch {
    // chưa có nhật ký
  }
  return null
}
