// Đưa đoạn vừa bôi đen (ở file, diff, note) tới một agent: vào ô soạn tin, hoặc gửi luôn kèm lời hỏi.
import { agentFolder, joinRoot } from '@shared/projects'
import { agentKind, type Agent, type Workspace } from '@shared/types'
import { chatKind } from '../../kinds'
import { leaves } from '../../layout'
import { addDraftText, focusBox } from '../../store/drafts'
import { agentPlace, useAgents, type WorkspaceAgents } from '../../store/agents'
import { useBoard } from '../../store/board'
import { useChatUi } from '../../store/chatUi'
import { say } from '../../store/session'
import { askMain, PANE } from '../../paneWindow'
import { pasteIntoTerminal } from '../../terminals'
import { quoteImages, quoteRef, withQuotes, type Quoted } from '../chat/quotes'

export interface Picked {
  text: string
  /** Đường dẫn '/' tính từ gốc workspace, hoặc đường dẫn tuyệt đối (vault nằm ngoài workspace). */
  rel?: string
  from?: number
  to?: number
  /** Mốc thời gian của cảnh video ("0:12.4"). */
  at?: string
  /** Ảnh gửi kèm (cảnh video). */
  picture?: Quoted['picture']
}

/** Agent hỏi được: mọi agent trừ ô terminal thường. */
export const askable = (w: WorkspaceAgents | undefined): Agent[] => (w?.agents ?? []).filter((a) => agentKind(a) !== 'terminal')

const FOCUSED = 'stag.focusedAgents'

/** Cửa sổ chính ghi lại ô đang chọn của từng workspace: lưới ô chỉ có ở đó, cửa sổ riêng đọc để chọn đúng agent. */
export function shareFocused(): () => void {
  let last = ''
  const write = (): void => {
    const now = JSON.stringify(Object.fromEntries(Object.entries(useAgents.getState().byWs).map(([id, w]) => [id, w.focused])))
    if (now !== last) localStorage.setItem(FOCUSED, (last = now))
  }
  write()
  return useAgents.subscribe(write)
}

/** Agent chọn sẵn: ô đang chọn, không thì agent đang chạy đầu tiên, không nữa thì agent đầu tiên. */
export function defaultAgent(w: WorkspaceAgents | undefined): Agent | undefined {
  const all = askable(w)
  const focused = PANE ? stored(FOCUSED)[PANE.wsId] : w?.focused
  return all.find((a) => a.id === focused) ?? all.find((a) => w?.running[a.id]) ?? all[0]
}

const ASKED = 'stag.askAgent'

function stored(key: string): Record<string, string> {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as Record<string, string> | null) ?? {}
  } catch {
    return {}
  }
}

/** Agent đã hỏi lần trước ở workspace này (nhớ cả khi mở lại app). */
export const lastAsked = (wsId: string): string | null => stored(ASKED)[wsId] ?? null
export const rememberAsked = (wsId: string, agentId: string): void => localStorage.setItem(ASKED, JSON.stringify({ ...stored(ASKED), [wsId]: agentId }))

/** Đường dẫn theo cách agent nhìn thấy: tính từ thư mục nó đứng (agent của project đứng ở thư mục con). */
export function pathFor(rel: string, root: string, folder: string): string {
  if (/^[A-Za-z]:|^[\\/]/.test(rel) || !folder) return rel
  const f = `${folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')}/`
  return rel.toLowerCase().startsWith(f.toLowerCase()) ? rel.slice(f.length) : joinRoot(root, rel)
}

export type Delivered = 'added' | 'sent' | 'approval' | 'failed'

/** `now`: gửi luôn (ô chat chưa chạy thì tự mở phiên); adapter ngoài chưa chạy thì để sẵn trong ô giao việc. */
export async function deliver(ws: Workspace, agent: Agent, p: Picked, note: string, now: boolean): Promise<Delivered> {
  if (PANE) {
    // Ô chat của agent nằm ở cửa sổ chính. Chỉ gửi phần dữ liệu: vùng chọn (`Found`) còn mang hàm và Range, gửi cả là lỗi.
    const { text, rel, from, to, at, picture } = p
    const picked: Picked = { text, rel, from, to, at, picture }
    return ((await askMain({ type: 'deliver', wsId: ws.id, agentId: agent.id, args: [picked, note, now] })) as Delivered | undefined) ?? 'failed'
  }
  const place = p.rel ? quoteRef(pathFor(p.rel, ws.path, agentFolder(ws, agent)), p.from, p.to) : ''
  const q: Quoted = { text: p.text, ...(place ? { ref: p.at ? `${place} @ ${p.at}` : place } : {}), note, ...(p.picture ? { picture: p.picture } : {}) }
  // Ô của agent đang đóng: mở ra, không thì đoạn vừa đưa vào nằm ở chỗ không ai thấy.
  const w = useAgents.getState().byWs[ws.id]
  const home = agentPlace(ws.id, agent)
  const grid = w && (home === w.place ? w.layout : w.layouts[home])
  if (w && !(grid && leaves(grid).includes(agent.id))) useAgents.getState().show(ws.id, agent.id)
  const running = !!w?.running[agent.id]
  if (chatKind(agentKind(agent))) {
    if (now) return (await say(ws.id, agent.id, withQuotes([q], ''), quoteImages([q]))) ? 'sent' : 'failed'
    useChatUi.getState().addQuote(agent.id, q)
    if (!running) {
      useAgents.getState().wake(ws.id, agent.id)
      focusBox(agent.id)
    }
    return 'added'
  }
  // CLI không nhận ảnh qua chỗ gõ chữ: lưu thành file, agent mở bằng đường dẫn.
  const text = withQuotes([p.picture ? { ...q, picture: undefined, text: `${p.text}: ${await window.stag.files.saveFrame(p.picture.image.data)}` } : q], '')
  if (!running) {
    addDraftText(agent.id, text)
    focusBox(agent.id)
    return 'added'
  }
  // CLI đang mở hộp xin quyền: chữ dán vào đó thành phím trả lời hộp.
  const st = useBoard.getState().byWs[ws.id]?.statuses.find((x) => x.agentId === agent.id)
  if (st?.activity === 'waiting' && st.reason === 'permission') return 'approval'
  return pasteIntoTerminal(agent.id, now ? text : `${text}\n\n`, now) ? (now ? 'sent' : 'added') : 'failed'
}
