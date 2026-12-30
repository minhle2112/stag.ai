import { create } from 'zustand'
import type { BrowserPermissionAsk, BrowserState } from '@shared/types'
import { useSettings } from './settings'
import { latestWins } from './sync'
import { openPane } from './dock'
import { useWorkspaces } from './workspaces'
import { PANE } from '../paneWindow'

interface BrowserStore {
  byWs: Record<string, BrowserState>
  /** Agent đang xin mở trang ngoài, chờ người dùng trả lời. */
  asks: BrowserPermissionAsk[]
  /** Đang kéo đổi độ rộng: ẩn view trang để nó không nuốt sự kiện chuột. */
  resizing: boolean
  load: (wsId: string) => Promise<void>
  answer: (askId: string, allow: boolean) => Promise<void>
  /** "Luôn cho trang này": thêm origin vào Cài đặt → Trình duyệt → Trang luôn cho phép, rồi cho phép. */
  allowAlways: (ask: BrowserPermissionAsk) => Promise<void>
  setResizing: (resizing: boolean) => void
}

export const useBrowser = create<BrowserStore>((set, get) => {
  const latest = latestWins()
  // Main đẩy trạng thái mới: lần nạp đang chờ (nếu có) trả về bản không mới hơn → bỏ.
  window.stag.browser.onChanged((wsId, state) => {
    latest.bump(wsId)
    set((s) => ({ byWs: { ...s.byWs, [wsId]: state } }))
  })
  // Agent vừa mở trang trong workspace đang xem → mở pane để người dùng thấy.
  window.stag.browser.onReveal((wsId) => {
    if (!PANE && useWorkspaces.getState().activeId === wsId) openPane(wsId, 'web', true)
  })
  window.stag.browser.onAsk((ask) => set((s) => ({ asks: [...s.asks, ask] })))
  // App tự trả lời (hết giờ, Cài đặt đổi, xoá workspace) → bỏ hộp thoại.
  window.stag.browser.onAskClosed((id) => set((s) => ({ asks: s.asks.filter((a) => a.id !== id) })))

  return {
    byWs: {},
    asks: [],
    resizing: false,

    async load(wsId) {
      const fresh = latest.begin(wsId)
      const state = await window.stag.browser.state(wsId)
      if (!fresh()) return
      set((s) => ({ byWs: { ...s.byWs, [wsId]: state } }))
    },

    async answer(askId, allow) {
      set({ asks: get().asks.filter((a) => a.id !== askId) })
      await window.stag.browser.answer(askId, allow)
    },

    async allowAlways(ask) {
      set({ asks: get().asks.filter((a) => a.id !== ask.id) })
      // Lưu Cài đặt trước: main trả lời luôn mọi câu hỏi đang chờ cho cùng origin (cả câu hỏi này).
      const cur = useSettings.getState().value.app.browser.allowedOrigins
      try {
        if (!cur.includes(ask.origin)) await useSettings.getState().save({ browser: { allowedOrigins: [...cur, ask.origin] } })
      } finally {
        await window.stag.browser.answer(ask.id, true)
      }
    },

    setResizing: (resizing) => set({ resizing })
  }
})
