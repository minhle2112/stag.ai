import type { ChatDoc, ChatImage } from '@shared/chat'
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
 * Bản nháp đang gõ theo agent: ô nhập bị gỡ khi chuyển tab project, đóng ô, hoặc (adapter ngoài) khi phiên mở / dừng;
 * gắn lại thì lấy về.
 */
export const drafts = new Map<string, { text: string; images: Attached[]; wins?: WinChip[]; docs?: ChatDoc[] }>()

export const draftText = (agentId: string): string => drafts.get(agentId)?.text ?? ''

/** Chỉ đổi phần chữ, giữ ảnh / cửa sổ đã đính. */
export function setDraftText(agentId: string, text: string): void {
  const d = drafts.get(agentId)
  if (text || d?.images.length || d?.wins?.length || d?.docs?.length) drafts.set(agentId, { images: [], ...d, text })
  else drafts.delete(agentId)
}

const added = new Map<string, () => void>()

/** Ô nhập đang hiện muốn biết khi bản nháp bị đổi từ chỗ khác. */
export function onDraftAdded(agentId: string, fn: () => void): () => void {
  added.set(agentId, fn)
  return () => {
    if (added.get(agentId) === fn) added.delete(agentId)
  }
}

/** Thêm chữ vào cuối bản nháp (hỏi agent từ file, diff…). */
export function addDraftText(agentId: string, text: string): void {
  const cur = draftText(agentId).trimEnd()
  setDraftText(agentId, cur ? `${cur}\n\n${text}` : text)
  added.get(agentId)?.()
}

/** Tin gửi không đi được: trả lại vào ô soạn, trừ khi người dùng đã gõ hay đính thứ khác. */
export function restoreDraft(agentId: string, back: { text: string; images: Attached[]; docs: ChatDoc[] }): void {
  const d = drafts.get(agentId)
  if (d?.text || d?.images.length || d?.docs?.length) return
  drafts.set(agentId, { ...d, ...back })
  added.get(agentId)?.()
}

/** Chỗ nhận con trỏ của các ô agent đang hiện (ô soạn tin, ô giao việc, nút mở terminal). */
const boxes = new Map<string, () => void>()

export function registerBox(agentId: string, focus: () => void): () => void {
  boxes.set(agentId, focus)
  return () => {
    if (boxes.get(agentId) === focus) boxes.delete(agentId)
  }
}

/** Đưa con trỏ vào ô nhập của agent; false = không có (ô chưa hiện, hoặc đang là terminal). */
export function focusBox(agentId: string): boolean {
  const f = boxes.get(agentId)
  f?.()
  return !!f
}
