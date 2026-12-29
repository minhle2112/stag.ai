import { create } from 'zustand'

/** Workspace người dùng bấm "Để sau" ở hộp tin cậy: không hỏi lại tới lần mở app sau, trừ khi một ô chat cần (setLater false). */
interface TrustState {
  later: Record<string, boolean>
  setLater: (wsId: string, on: boolean) => void
}

export const useTrust = create<TrustState>((set) => ({
  later: {},
  setLater: (wsId, on) => set((s) => ({ later: { ...s.later, [wsId]: on } }))
}))
