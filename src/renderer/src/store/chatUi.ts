import { create } from 'zustand'
import type { Quoted } from '../components/chat/quotes'

// Trạng thái giao diện của ô chat mà nhiều phần dùng chung (hội thoại ↔ ô soạn tin): đoạn trích dẫn đang chờ gửi, kiểu xem.

export interface ChatQuote extends Quoted {
  id: string
}

/** normal: gom bước, ẩn suy nghĩ · thinking: hiện suy nghĩ, gom tool · verbose: mở hết. */
export type ChatViewMode = 'normal' | 'thinking' | 'verbose'
export const VIEW_MODES: readonly ChatViewMode[] = ['normal', 'thinking', 'verbose']

const KEY = 'stag.chat.viewMode'
function savedMode(): ChatViewMode {
  try {
    const v = localStorage.getItem(KEY) as ChatViewMode | null
    return v && VIEW_MODES.includes(v) ? v : 'normal'
  } catch {
    return 'normal'
  }
}

interface ChatUiState {
  quotes: Record<string, ChatQuote[]>
  viewMode: ChatViewMode
  addQuote: (agentId: string, q: string | Quoted) => void
  removeQuote: (agentId: string, id: string) => void
  clearQuotes: (agentId: string) => void
  setViewMode: (m: ChatViewMode) => void
  cycleViewMode: () => void
}

/** Dùng khi agent chưa có trích dẫn (selector zustand không được trả mảng mới mỗi lần). */
export const NO_QUOTES: ChatQuote[] = []

let seq = 0

export const useChatUi = create<ChatUiState>((set, get) => ({
  quotes: {},
  viewMode: savedMode(),
  addQuote(agentId, q) {
    const { text, ref, note, picture } = typeof q === 'string' ? { text: q } as Quoted : q
    const t = text.trim()
    if (!t) return
    set((s) => ({ quotes: { ...s.quotes, [agentId]: [...(s.quotes[agentId] ?? []), { id: `q${++seq}`, text: t, ...(ref ? { ref } : {}), ...(note?.trim() ? { note: note.trim() } : {}), ...(picture ? { picture } : {}) }] } }))
  },
  removeQuote(agentId, id) {
    set((s) => ({ quotes: { ...s.quotes, [agentId]: (s.quotes[agentId] ?? []).filter((q) => q.id !== id) } }))
  },
  clearQuotes(agentId) {
    if (get().quotes[agentId]?.length) set((s) => ({ quotes: { ...s.quotes, [agentId]: [] } }))
  },
  setViewMode(viewMode) {
    set({ viewMode })
    try {
      localStorage.setItem(KEY, viewMode)
    } catch {
      // không lưu được: chỉ giữ cho lần chạy này
    }
  },
  cycleViewMode() {
    get().setViewMode(VIEW_MODES[(VIEW_MODES.indexOf(get().viewMode) + 1) % VIEW_MODES.length])
  }
}))
