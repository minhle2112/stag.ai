import type { MainTab, SettingsSection } from './ui'

/** Một chỗ trong app mà nút Lùi / Tiến quay về được. */
export interface Place {
  ws: string | null
  tab: MainTab
  settings: SettingsSection | null
  /** Agent đang chọn; chỉ có ở màn hình agent. */
  agent: string | null
}

export interface History {
  list: Place[]
  at: number
}

const MAX = 60
const same = (a: Place, b: Place): boolean => a.ws === b.ws && a.tab === b.tab && a.settings === b.settings && a.agent === b.agent

/** Ghi chỗ vừa tới. Đang ở giữa lịch sử thì bỏ phần "tiến"; mới có agent được chọn ở cùng màn hình (nạp xong) thì chỉ bổ sung. */
export function visit(h: History, p: Place): History {
  const cur = h.list[h.at]
  if (cur && same(cur, p)) return h
  if (cur && !cur.agent && same({ ...cur, agent: p.agent }, p)) return { ...h, list: h.list.map((x, i) => (i === h.at ? p : x)) }
  const list = [...h.list.slice(0, h.at + 1), p].slice(-MAX)
  return { list, at: list.length - 1 }
}

/** Vị trí kế tiếp còn mở được theo hướng `by` (bỏ qua workspace / agent đã xoá, và chỗ y hệt chỗ đang đứng); -1 = không còn. */
export function nextAt(h: History, by: 1 | -1, ok: (p: Place) => boolean): number {
  const cur = h.list[h.at]
  for (let i = h.at + by; i >= 0 && i < h.list.length; i += by) if (ok(h.list[i]) && !(cur && same(cur, h.list[i]))) return i
  return -1
}
