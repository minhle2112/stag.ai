import { create } from 'zustand'
import type { AgentStatus } from '@shared/types'
import { leaves } from '../layout'
import { useAgents } from './agents'
import { useBoard } from './board'
import { useUi } from './ui'
import { useWorkspaces } from './workspaces'

/**
 * Agent có câu trả lời bạn chưa xem (chấm xanh dương, như Claude Desktop). Suy ra từ trạng thái main báo về: lượt vừa
 * xong mà ô của agent không phải ô đang chọn. Chọn ô (hoặc quay lại cửa sổ khi ô đang chọn) là đã đọc. Lưu trong
 * localStorage để mở lại app vẫn còn. Chỉ cửa sổ chính ghi.
 */
const KEY = 'stag.unread'

function read(): Record<string, true> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(ids) ? Object.fromEntries(ids.filter((x): x is string => typeof x === 'string').map((id) => [id, true as const])) : {}
  } catch {
    return {}
  }
}

interface UnreadState {
  ids: Record<string, true>
  mark: (agentId: string, unread: boolean) => void
}

export const useUnread = create<UnreadState>((set, get) => ({
  ids: read(),
  mark(agentId, unread) {
    const cur = get().ids
    if (!!cur[agentId] === unread) return
    const ids = { ...cur }
    if (unread) ids[agentId] = true
    else delete ids[agentId]
    set({ ids })
    try {
      localStorage.setItem(KEY, JSON.stringify(Object.keys(ids)))
    } catch {
      // Hết chỗ lưu: vẫn đúng trong phiên này.
    }
  }
}))

const turnDone = (s: AgentStatus): boolean => s.activity === 'waiting' && (s.reason === 'turn' || s.reason === 'idle')

/**
 * Trạng thái vừa đổi thì cờ "chưa đọc" đổi thế nào: true = có câu trả lời mới, false = agent làm tiếp (câu cũ hết ý nghĩa),
 * null = giữ nguyên. Mở / nối lại phiên cũng đặt agent về "chờ" nhưng không phải câu trả lời mới.
 */
export function unreadChange(prev: AgentStatus | undefined, next: AgentStatus): boolean | null {
  if (next.activity === 'working') return prev?.activity === 'working' ? null : false
  if (!turnDone(next) || !prev) return null
  if (prev.activity === 'working') return true
  if (prev.activity !== 'waiting') return null
  // Trả lời thẻ hỏi / xin quyền rồi hết lượt luôn; hoặc lượt ngắn tới mức hai lần báo gộp làm một (mốc since đã khác).
  return prev.reason === 'permission' || prev.reason === 'question' || prev.since !== next.since ? true : null
}

/** Agent của ô đang chọn, khi người dùng thật sự đang nhìn lưới ô (cửa sổ có focus). */
function viewed(): string | null {
  if (!document.hasFocus() || useUi.getState().tab !== 'agents') return null
  const ws = useWorkspaces.getState().activeId
  const st = ws ? useAgents.getState().byWs[ws] : undefined
  return st?.focused && leaves(st.layout).includes(st.focused) ? st.focused : null
}

/** Theo dõi trạng thái agent và ô đang xem. Gọi một lần ở cửa sổ chính. */
export function startUnread(): () => void {
  const { mark } = useUnread.getState()
  // Chỉ đánh dấu đã đọc lúc ô đang xem ĐỔI, để "đánh dấu chưa đọc" trên ô đang chọn không bị xoá ngay.
  let last: string | null = null
  const look = (): void => {
    const now = viewed()
    if (now === last) return
    last = now
    if (now) mark(now, false)
  }
  look()
  const offs = [
    useBoard.subscribe((s, before) => {
      for (const [wsId, snap] of Object.entries(s.byWs)) {
        const old = before.byWs[wsId]
        if (!old || old === snap) continue
        for (const st of snap.statuses) {
          const change = unreadChange(old.statuses.find((x) => x.agentId === st.agentId), st)
          if (change !== null) mark(st.agentId, change && viewed() !== st.agentId)
        }
      }
    }),
    useAgents.subscribe(look),
    useUi.subscribe(look),
    useWorkspaces.subscribe(look)
  ]
  window.addEventListener('focus', look)
  window.addEventListener('blur', look)
  return () => {
    offs.forEach((off) => off())
    window.removeEventListener('focus', look)
    window.removeEventListener('blur', look)
  }
}
