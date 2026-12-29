import { create } from 'zustand'
import type { ChatDoc, ChatImage } from '@shared/chat'
import { useAgents } from './agents'
import { useBoard } from './board'
import { useChat } from './chat'

// Phiên của ô chat nhìn từ người dùng: chỉ có một hội thoại, gõ là chạy. App tự mở phiên khi cần; `/new` bỏ hội thoại cũ.

/** Tin đầu của phiên mới (`/new <tin>`). `failed`: gọi khi tin không đi được, để trả lại ô soạn. */
export interface FirstMessage {
  text: string
  images: ChatImage[]
  docs: ChatDoc[]
  failed?: () => void
}

interface NewSessionAsk {
  wsId: string
  agentId: string
  first?: FirstMessage
  /** Số việc chạy nền sẽ dừng (0 = agent đang làm dở một lượt). */
  background: number
}

/** `/new` lúc agent đang bận: hỏi trước khi dừng. */
export const useNewSession = create<{ ask: NewSessionAsk | null }>(() => ({ ask: null }))

/** Gửi một tin vào ô chat; phiên chưa chạy thì mở trước (main giữ tin tới khi phiên lên). false = tin không đi được. */
export async function say(wsId: string, agentId: string, text: string, images: ChatImage[] = [], docs: ChatDoc[] = []): Promise<boolean> {
  const w = useAgents.getState().byWs[wsId]
  if (w && !w.running[agentId] && !w.starting[agentId]) void useAgents.getState().start(wsId, agentId, true)
  const ok = await useChat.getState().send(agentId, text, images, docs)
  // Mở phiên lỗi: ô đã hiện lý do kèm nút thử lại, không lặp lại ở dòng lỗi gửi tin.
  if (!ok && useAgents.getState().byWs[wsId]?.errors[agentId]) useChat.getState().clearError(agentId)
  return ok
}

/** Agent đang làm dở một lượt, hoặc đang chờ người dùng trả lời câu hỏi / thẻ xin quyền. */
function isBusy(wsId: string, agentId: string): boolean {
  if (!useAgents.getState().byWs[wsId]?.running[agentId]) return false
  const c = useChat.getState().byAgent[agentId]
  if (c && (c.state.phase === 'busy' || c.state.phase === 'waiting' || c.queued.length > 0)) return true
  const st = useBoard.getState().byWs[wsId]?.statuses.find((x) => x.agentId === agentId)
  return st?.activity === 'working' || (st?.activity === 'waiting' && (st.reason === 'permission' || st.reason === 'question'))
}

/** `/new`: xoá trắng ô và mở phiên mới (kèm tin đầu nếu có). Agent đang bận thì hỏi trước; `sure` = đã hỏi. */
export async function newSession(wsId: string, agentId: string, first?: FirstMessage, sure = false): Promise<void> {
  const background = useAgents.getState().byWs[wsId]?.running[agentId] ? (useChat.getState().byAgent[agentId]?.state.tasks ?? []).filter((x) => x.background && x.status === 'running').length : 0
  if (!sure && (background || isBusy(wsId, agentId))) return useNewSession.setState({ ask: { wsId, agentId, first, background } })
  if (!(await useAgents.getState().forgetSession(wsId, agentId))) return first?.failed?.()
  useChat.getState().wipe(agentId)
  if (!first) return useAgents.getState().start(wsId, agentId, true)
  if (!(await say(wsId, agentId, first.text, first.images, first.docs))) first.failed?.()
}
