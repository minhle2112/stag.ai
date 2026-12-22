import type { ChatImage } from '@shared/chat'
import type { ComputerAttach, ComputerWindow } from '@shared/computer'

export interface Attached {
  id: string
  /** data: URL để hiện thumbnail. */
  url: string
  image: ChatImage
}

/** Cửa sổ Windows chọn bằng `@` (computer use): gửi kèm dòng ngữ cảnh + ảnh cửa sổ. */
export interface WinChip {
  id: string
  win: ComputerWindow
  /** Kết quả gắn (main đã cấp app cho phiên, chụp ảnh); vắng = đang chụp. */
  attach?: ComputerAttach
}

/**
 * Bản nháp đang gõ theo agent: ô soạn tin / ô giao việc bị gỡ khi chuyển tab project hoặc khi phiên mở / dừng, gắn lại
 * thì lấy về. Hai ô dùng chung chữ: phiên dừng giữa lúc đang gõ, hay gõ xong mới bấm Tiếp tục, đều không mất.
 */
export const drafts = new Map<string, { text: string; images: Attached[]; wins?: WinChip[] }>()

export const draftText = (agentId: string): string => drafts.get(agentId)?.text ?? ''

/** Chỉ đổi phần chữ, giữ ảnh / cửa sổ đã đính. */
export function setDraftText(agentId: string, text: string): void {
  const d = drafts.get(agentId)
  if (text || d?.images.length || d?.wins?.length) drafts.set(agentId, { images: [], ...d, text })
  else drafts.delete(agentId)
}

/** Bỏ ảnh đã đính (đã gửi kèm việc), giữ phần còn lại. */
export function setDraftImages(agentId: string, images: Attached[]): void {
  const d = drafts.get(agentId)
  if (images.length || d?.text || d?.wins?.length) drafts.set(agentId, { text: '', ...d, images })
  else drafts.delete(agentId)
}

/** Ô nhận con trỏ của các ô agent đang dừng (ô giao việc, nút mở terminal). */
const boxes = new Map<string, () => void>()

export function registerStopped(agentId: string, focus: () => void): () => void {
  boxes.set(agentId, focus)
  return () => {
    if (boxes.get(agentId) === focus) boxes.delete(agentId)
  }
}

/** Đưa con trỏ vào ô giao việc của agent đang dừng; false = agent không dừng (hoặc ô chưa hiện). */
export function focusStopped(agentId: string): boolean {
  const f = boxes.get(agentId)
  f?.()
  return !!f
}
