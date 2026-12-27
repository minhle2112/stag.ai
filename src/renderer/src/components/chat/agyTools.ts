// Tool của Antigravity (agy) trong ô chat → tên + tham số theo quy ước Claude mà toolSummary.ts biết vẽ. Main đã đổi tên các
// tool chính (Read / Write / Bash…, xem agyTool trong main/antigravity.ts) nhưng giữ tham số gốc của agy (Content, Target,
// StartLine…); tool khác giữ nguyên tên. Tên tham số lấy từ nhật ký thật của agy 1.6.4. Thuần logic → test được trong Node.
import type { PlainKey } from '@shared/i18n'
import type { IconName } from '../icons'

type Rec = Record<string, unknown>

const rec = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {})

/** Tham số chữ đầu tiên có trong `keys`. agy viết hoa chữ đầu ở tool này (Path) mà viết thường ở tool khác (query). */
function arg(i: Rec, ...keys: string[]): string {
  for (const want of keys)
    for (const [k, v] of Object.entries(i)) if (typeof v === 'string' && v && k.toLowerCase() === want) return v
  return ''
}

const list = (v: unknown): string => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(', ') : typeof v === 'string' ? v : '')

/** Tool của agy trùng việc với một tool Claude: vẽ y như tool đó. */
const SAME_AS: Record<string, { name: string; input: (i: Rec) => Rec }> = {
  grep_search: { name: 'Grep', input: (i) => ({ pattern: arg(i, 'query', 'pattern'), path: arg(i, 'searchpath', 'searchdirectory', 'path'), glob: list(i.Includes) }) },
  find_by_name: { name: 'Glob', input: (i) => ({ pattern: arg(i, 'pattern', 'query'), path: arg(i, 'searchdirectory', 'searchpath', 'path') }) },
  search_web: { name: 'WebSearch', input: (i) => ({ query: arg(i, 'query') }) },
  read_url_content: { name: 'WebFetch', input: (i) => ({ url: arg(i, 'url') }) },
  update_steps: {
    name: 'TodoWrite',
    input: (i) => ({ todos: (Array.isArray(i.steps) ? i.steps.map(rec) : []).map((s) => ({ content: s.title, status: s.status === 'done' ? 'completed' : s.status })) })
  },
  invoke_subagent: { name: 'Task', input: (i) => ({ description: arg(i, 'role'), prompt: arg(i, 'prompt'), subagent_type: arg(i, 'typename') }) }
}

export interface AgyToolMeta {
  icon: IconName
  label: PlainKey
  /** Tên ngắn ở dòng bước / chip, cùng kiểu "Read", "Bash". */
  step: string
}

/** Tool chỉ agy có. */
const OWN: Record<string, AgyToolMeta> = {
  list_dir: { icon: 'folder', label: 'chatView.tool.listDir', step: 'List' },
  generate_image: { icon: 'img', label: 'chatView.tool.image', step: 'Image' },
  send_message: { icon: 'chat', label: 'chatView.tool.message', step: 'Message' },
  manage_task: { icon: 'term', label: 'chatView.tool.task', step: 'Tasks' },
  command_status: { icon: 'term', label: 'chatView.tool.task', step: 'Tasks' },
  manage_subagents: { icon: 'bot', label: 'chatView.tool.subagents', step: 'Agents' },
  define_subagent: { icon: 'bot', label: 'chatView.tool.subagents', step: 'Agents' },
  run_workflow: { icon: 'bot', label: 'chatView.tool.workflow', step: 'Workflow' },
  schedule: { icon: 'hist', label: 'chatView.tool.schedule', step: 'Schedule' }
}
const BROWSER: AgyToolMeta = { icon: 'globe', label: 'chatView.tool.browser', step: 'Browser' }

export function agyMeta(name: string): AgyToolMeta | null {
  if (Object.hasOwn(OWN, name)) return OWN[name]
  return /^browser(_|$)|^(open_browser_url|read_browser_page)$/.test(name) ? BROWSER : null
}

/** Sửa / ghi file: `Content` = ghi cả file; `Target` → `Replacement`, hoặc nhiều chỗ trong `Edits`. */
function fileInput(i: Rec): { name: string; input: Rec } | null {
  const file_path = arg(i, 'file_path', 'path')
  const pairs = Array.isArray(i.Edits) ? i.Edits.map(rec) : typeof i.Target === 'string' || typeof i.Replacement === 'string' ? [i] : null
  if (pairs) return { name: 'Edit', input: { file_path, edits: pairs.map((e) => ({ old_string: e.Target, new_string: e.Replacement })) } }
  return typeof i.Content === 'string' ? { name: 'Write', input: { file_path, content: i.Content } } : null
}

/** Tên để chọn nhãn / biểu tượng khi không có tham số ("grep_search" → "Grep"). */
export const canonName = (name: string): string => (Object.hasOwn(SAME_AS, name) ? SAME_AS[name].name : name)

/** Tool Claude / Codex, và tool main đã đổi đủ tham số, trả về nguyên vẹn. */
export function canonTool(name: string, input: unknown): { name: string; input: unknown } {
  if (Object.hasOwn(SAME_AS, name)) return { name: SAME_AS[name].name, input: SAME_AS[name].input(rec(input)) }
  const i = rec(input)
  if ((name === 'Write' || name === 'Edit') && i.content === undefined && i.old_string === undefined && i.edits === undefined) return fileInput(i) ?? { name, input }
  if (name === 'Read' && (typeof i.StartLine === 'number' || typeof i.EndLine === 'number')) {
    const from = typeof i.StartLine === 'number' ? i.StartLine : 1
    return { name, input: { ...i, offset: from, ...(typeof i.EndLine === 'number' ? { limit: i.EndLine - from + 1 } : {}) } }
  }
  if (name === 'Bash' && !i.description && typeof i.toolSummary === 'string') return { name, input: { ...i, description: i.toolSummary } }
  return { name, input }
}

/** Một dòng cho tool chỉ agy có: thứ nói rõ việc nhất trước (tên ảnh, địa chỉ, câu agy tự tóm tắt). '' = để toolSummary tự chọn. */
export function agyLead(name: string, input: unknown): string {
  const i = rec(input)
  switch (name) {
    case 'list_dir':
      return arg(i, 'directorypath', 'path')
    case 'generate_image':
      return arg(i, 'imagename', 'prompt')
    case 'send_message':
      return arg(i, 'message')
  }
  return arg(i, 'toolsummary', 'toolaction', 'url', 'query', 'action')
}

/** Phần chữ dài đáng đọc nguyên văn khi mở ra (không thì hiện JSON). */
export const agyText = (name: string, input: unknown): string => (name === 'generate_image' ? arg(rec(input), 'prompt') : name === 'send_message' ? arg(rec(input), 'message') : '')
