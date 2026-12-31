import type { IconName } from '../Icon'
import { stepIndex } from './composerLogic'

/** Menu nhiều tầng của ô soạn tin (nút "+", `/`): dữ liệu + phím, không có DOM → test được trong Node. */
export interface FlyItem {
  id: string
  label: string
  icon?: IconName
  /** Giá trị đang dùng, hiện mờ bên phải ("Opus 5.6"). */
  value?: string
  /** Phím tắt, hiện mờ bên phải. */
  keys?: string
  /** Dòng giải thích dưới nhãn. */
  hint?: string
  tip?: string
  badge?: string
  checked?: boolean
  /** Chữ mờ ("Tất cả skill"). */
  muted?: boolean
  /** Phím số chọn nhanh. */
  num?: number
  onPick?: () => void
  /** Menu con bung bên cạnh. */
  sub?: FlyPanel
}

export interface FlyPanel {
  id: string
  sections: Array<{ id: string; title?: string; items: FlyItem[] }>
  /** px, mặc định 250. */
  width?: number
}

/** `open` = id các mục đang bung menu con (ngoài → trong); `sel[k]` = id mục đang sáng ở tầng k ('' = chưa có). */
export interface FlyState {
  open: string[]
  sel: string[]
}

export const FLY_START: FlyState = { open: [], sel: [''] }

export const flyItems = (p: FlyPanel): FlyItem[] => p.sections.flatMap((s) => s.items)

/** Các tầng đang hiện. Mục đang bung biến mất (danh mục đổi) thì bỏ từ tầng đó. */
export function flyPanels(root: FlyPanel, state: FlyState): FlyPanel[] {
  const out = [root]
  for (const id of state.open) {
    const sub = flyItems(out[out.length - 1]).find((i) => i.id === id)?.sub
    if (!sub) break
    out.push(sub)
  }
  return out
}

/** Bung menu con của `id` ở tầng `level`; `first` = sáng sẵn mục đang dùng / mục đầu (mở bằng phím). */
export function flyOpen(root: FlyPanel, state: FlyState, level: number, id: string, first: boolean): FlyState {
  const sel = [...state.sel.slice(0, level), id]
  const open = state.open.slice(0, level)
  const sub = flyItems(flyPanels(root, { open, sel })[level] ?? root).find((i) => i.id === id)?.sub
  if (!sub) return { open, sel }
  const items = flyItems(sub)
  return { open: [...open, id], sel: [...sel, first ? ((items.find((i) => i.checked) ?? items[0])?.id ?? '') : ''] }
}

export type FlyResult = { state: FlyState } | { pick: FlyItem } | { close: true }

/** Phím trong menu. null = menu không dùng phím này (để ô nhập xử lý). `typing` = con trỏ vẫn ở ô nhập. */
export function flyKey(root: FlyPanel, state: FlyState, key: string, typing: boolean): FlyResult | null {
  const panels = flyPanels(root, state)
  const level = panels.length - 1
  const items = flyItems(panels[level])
  const cur = items.find((i) => i.id === state.sel[level])
  const move = (by: 1 | -1): FlyResult => {
    const at = cur ? stepIndex(items.indexOf(cur), by, items.length) : by > 0 ? 0 : items.length - 1
    return { state: { open: state.open.slice(0, level), sel: [...state.sel.slice(0, level), items[at]?.id ?? ''] } }
  }
  const back = (): FlyResult => ({ state: { open: state.open.slice(0, level - 1), sel: state.sel.slice(0, level) } })
  switch (key) {
    case 'ArrowDown':
      return move(1)
    case 'ArrowUp':
      return move(-1)
    case 'ArrowRight':
      return cur?.sub ? { state: flyOpen(root, state, level, cur.id, true) } : typing && !level ? null : { state }
    case 'ArrowLeft':
      return level ? back() : typing ? null : { state }
    case 'Enter':
    case 'Tab':
      if (!cur) return key === 'Tab' ? { close: true } : { state }
      return cur.sub ? { state: flyOpen(root, state, level, cur.id, true) } : { pick: cur }
    case 'Escape':
      return level ? back() : { close: true }
  }
  if (/^[1-9]$/.test(key)) {
    const hit = items.find((i) => i.num === Number(key))
    if (hit) return hit.sub ? { state: flyOpen(root, state, level, hit.id, true) } : { pick: hit }
  }
  return null
}

export interface Pt {
  x: number
  y: number
}

/**
 * Chuột đang đi từ `from` tới `to` có hướng về menu con không (khung `box`, px màn hình)? Đúng khi đường đi nằm trong hình
 * nón từ `from` tới hai góc cạnh gần của menu con. Khi đó lướt qua mục khác không được đổi menu; mọi hướng khác (lên, xuống,
 * lùi lại) thì đổi ngay, không chờ.
 */
export function headingTo(from: Pt, to: Pt, box: { left: number; right: number; top: number; bottom: number }): boolean {
  const right = box.left + box.right > from.x * 2
  const edge = right ? box.left : box.right
  const dx = right ? to.x - from.x : from.x - to.x
  const dy = to.y - from.y
  // Đi gần như thẳng đứng thì không phải đang sang menu con, dù menu con cao và ở sát bên.
  if (dx <= 0 || Math.abs(dy) > dx * 3) return false
  const gap = Math.max(1, right ? edge - from.x : from.x - edge)
  const y = from.y + (dy / dx) * gap
  return y >= box.top && y <= box.bottom
}

/**
 * Chỗ đặt menu con cạnh menu cha (`left`..`right`), trong cửa sổ rộng `W`, đáy `H` (cùng đơn vị px): bên phải; bên phải hết
 * chỗ thì lật sang trái (không cho `left` thì không lật); hai bên đều hết mới lùi vào vừa khung (đè lên menu cha). Mép trên ngang với mục mở nó, thò xuống
 * dưới đáy thì đẩy lên.
 */
export function placeFly(o: { left?: number; right: number; top: number; w: number; h: number; W: number; H: number }): { left: number; top: number } {
  const EDGE = 6
  const right = o.right + 2
  const flip = (o.left ?? 0) - 2 - o.w
  return {
    left: right + o.w + EDGE <= o.W ? right : flip >= EDGE ? flip : Math.max(EDGE, o.W - o.w - EDGE),
    top: Math.max(EDGE, Math.min(o.top - 6, o.H - o.h - EDGE))
  }
}
