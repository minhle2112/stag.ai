import { createContext, useContext, useState } from 'react'
import type { ChatTask } from '@shared/chat'
import type { ChatViewMode } from '../../store/chatUi'

// Thứ mọi dòng hội thoại dùng chung mà không đi qua props: đổi thì chỉ component đọc context vẽ lại, các dòng đã memo
// vẫn đứng yên (danh sách dài không phải so lại props).

/** Kiểu xem đang chọn (ChatList cấp; ngoài hội thoại = thường). */
export const ViewModeCtx = createContext<ChatViewMode>('normal')

const NO_TASKS: readonly ChatTask[] = []
/** Agent con + lệnh nền của phiên (state.tasks): chỉ dòng trạng thái của tool mở tác vụ đọc. */
export const TasksCtx = createContext<readonly ChatTask[]>(NO_TASKS)

/** Độ lồng của agent con (0 = hội thoại chính), để chặn thụt lề khi lồng sâu. */
export const DepthCtx = createContext(0)

/**
 * Đóng / mở một khối: theo mặc định `def` cho tới khi người dùng tự bấm; lựa chọn đó giữ tới lần đổi kiểu xem kế tiếp.
 */
export function useFold(def: boolean): [open: boolean, toggle: () => void] {
  const mode = useContext(ViewModeCtx)
  const [user, setUser] = useState<{ mode: ChatViewMode; open: boolean } | null>(null)
  // Đổi kiểu xem: quên hẳn lựa chọn cũ (quay lại đúng kiểu đó cũng không sống lại).
  if (user && user.mode !== mode) setUser(null)
  const open = user && user.mode === mode ? user.open : def
  return [open, () => setUser({ mode, open: !open })]
}
