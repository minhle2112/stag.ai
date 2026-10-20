import type { CellRef, GridLayout, GridMode } from './types'

/**
 * Hình học của lưới ô tab Agents (kiểu BridgeMind): ô luôn lấp kín vùng lưới, xếp thành tối đa hai hàng.
 * - 'main' (ô chính ở trên): ô đầu chiếm cả hàng trên, mọi ô còn lại chung một hàng dưới.
 * - 'even' (chia đều): hàng trên floor(n/2) ô, hàng dưới phần còn lại (lẻ thì hàng dưới nhiều hơn: 5 → 2 / 3).
 * Main dùng để chuẩn hoá bố cục, renderer dùng để vẽ / kéo khe đổi cỡ. Mọi hàm thuần, không sửa đầu vào.
 */

/** Khe giữa hai ô (và lề quanh lưới), px. */
export const GAP = 6
export const MIN_W = 180
export const MIN_H = 140
/** Tỉ lệ chiều cao hàng trên mặc định theo kiểu xếp. */
export const DEFAULT_SPLIT: Record<GridMode, number> = { main: 0.6, even: 0.5 }
/** Tỉ lệ hàng trên hợp lệ khi đọc từ file. */
export const SPLIT_MIN = 0.05
export const SPLIT_MAX = 0.95

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Size {
  w: number
  h: number
}

export const emptyGrid = (): GridLayout => ({ cells: [], mode: 'main', split: { ...DEFAULT_SPLIT }, fr: {} })

/** Mã ô: ô agent = id agent (UUID), ô widget = "widget:<id plugin>/<id slot>". */
export const widgetKey = (widget: string): string => `widget:${widget}`

export function cellKey(ref: CellRef): string {
  return ref.type === 'leaf' ? ref.agentId : widgetKey(ref.widget)
}

export const otherMode = (mode: GridMode): GridMode => (mode === 'main' ? 'even' : 'main')

/** Số ô của từng hàng (0, 1 hoặc 2 hàng). */
export function rowSizes(n: number, mode: GridMode): number[] {
  if (n <= 0) return []
  if (n === 1) return [1]
  const top = mode === 'main' ? 1 : Math.floor(n / 2)
  return [top, n - top]
}

/** Mã ô theo hàng. */
export function rowsOf(layout: GridLayout): string[][] {
  const keys = layout.cells.map(cellKey)
  const out: string[][] = []
  let i = 0
  for (const k of rowSizes(keys.length, layout.mode)) {
    out.push(keys.slice(i, i + k))
    i += k
  }
  return out
}

/** Khoá tỉ lệ rộng của một hàng trong `GridLayout.fr`. */
export const frKey = (mode: GridMode, row: number): string => `${mode}:${row}`

/** Tỉ lệ rộng (tổng = 1) của `k` ô: bản đã lưu nếu hợp lệ và đúng số ô, không thì chia đều. */
export function normFractions(saved: unknown, k: number): number[] {
  if (Array.isArray(saved) && saved.length === k && saved.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)) {
    const sum = (saved as number[]).reduce((s, v) => s + v, 0)
    return (saved as number[]).map((v) => v / sum)
  }
  return Array(k).fill(1 / k)
}

/** Tỉ lệ rộng của hàng `row` (có `k` ô) ở kiểu đang dùng. */
export const fractionsOf = (layout: GridLayout, row: number, k: number): number[] => normFractions(layout.fr[frKey(layout.mode, row)], k)

/** Tỉ lệ hàng trên của kiểu đang dùng. */
export function splitOf(layout: GridLayout): number {
  const v = layout.split[layout.mode]
  return Number.isFinite(v) && v >= SPLIT_MIN && v <= SPLIT_MAX ? v : DEFAULT_SPLIT[layout.mode]
}

/** Khe kéo được: giữa hai hàng (`row`), hoặc sau ô thứ `index` của hàng `row` (`col`). Hình = vùng bắt chuột. */
export type Divider = ({ kind: 'row' } | { kind: 'col'; row: number; index: number }) & Rect

export interface GridGeometry {
  /** Mã ô → hình (px trong vùng lưới). */
  rects: Record<string, Rect>
  dividers: Divider[]
}

/** Vùng bắt chuột thò ra mỗi bên khe. */
const GRAB = 2

/** Vị trí / cỡ mọi ô trong vùng lưới cỡ `size` (px nguyên, ô cuối mỗi hàng / hàng cuối lấp nốt phần dư). */
export function gridGeometry(layout: GridLayout, size: Size, gap = GAP): GridGeometry {
  const rows = rowsOf(layout)
  const rects: Record<string, Rect> = {}
  const dividers: Divider[] = []
  const W = Math.max(0, size.w)
  const H = Math.max(0, size.h)
  const rowH = rows.length === 2 ? [Math.round((H - gap) * splitOf(layout))] : [H]
  if (rows.length === 2) rowH.push(H - gap - rowH[0])
  let y = 0
  rows.forEach((row, r) => {
    const f = fractionsOf(layout, r, row.length)
    const avail = W - gap * (row.length - 1)
    let x = 0
    row.forEach((key, i) => {
      const w = i === row.length - 1 ? W - x : Math.round(avail * f[i])
      rects[key] = { x, y, w, h: rowH[r] }
      if (i < row.length - 1) dividers.push({ kind: 'col', row: r, index: i, x: x + w - GRAB, y, w: gap + 2 * GRAB, h: rowH[r] })
      x += w + gap
    })
    if (r === 0 && rows.length === 2) dividers.push({ kind: 'row', x: 0, y: rowH[0] - GRAB, w: W, h: gap + 2 * GRAB })
    y += rowH[r] + gap
  })
  return { rects, dividers }
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** Kéo khe giữa hai hàng tới `y` (px trong vùng lưới cao `h`): tỉ lệ hàng trên mới, giữ chiều cao tối thiểu. */
export function splitAt(y: number, h: number, gap = GAP): number {
  const avail = h - gap
  if (avail <= 0) return 0.5
  const min = Math.min(MIN_H, avail / 3)
  return clamp(y - gap / 2, min, avail - min) / avail
}

/**
 * Kéo khe sau ô `i` của một hàng tới `x` (px trong vùng lưới rộng `w`): chỉ hai ô kề khe đổi cỡ, các ô khác giữ nguyên;
 * giữ bề rộng tối thiểu. `f` = tỉ lệ rộng hiện tại của hàng.
 */
export function resizePair(f: number[], i: number, x: number, w: number, gap = GAP): number[] {
  if (i < 0 || i >= f.length - 1) return f
  const avail = w - gap * (f.length - 1)
  if (avail <= 0) return f
  const start = f.slice(0, i).reduce((s, v) => s + v, 0) * avail + i * gap
  const pair = (f[i] + f[i + 1]) * avail
  const min = Math.min(MIN_W, pair / 3)
  const left = clamp(x - start - gap / 2, min, pair - min)
  const out = [...f]
  out[i] = left / avail
  out[i + 1] = (pair - left) / avail
  return out
}

/** Ô nằm dưới điểm (px trong vùng lưới), trừ ô `except`. */
export function cellAt(rects: Record<string, Rect>, x: number, y: number, except?: string): string | null {
  for (const [key, r] of Object.entries(rects)) {
    if (key !== except && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return key
  }
  return null
}

/**
 * Thứ tự đọc của các hình (trên xuống, trái sang phải) để đổi canvas tự do cũ sang lưới: hình nào có mép trên cao hơn
 * nửa hình đầu của hàng đang xét thì chung hàng đó; trong một hàng xếp theo x.
 */
export function readingOrder<T extends Rect>(items: T[]): T[] {
  const byY = [...items].sort((a, b) => a.y - b.y || a.x - b.x)
  const rows: T[][] = []
  for (const it of byY) {
    const row = rows[rows.length - 1]
    if (row && it.y < row[0].y + row[0].h / 2) row.push(it)
    else rows.push([it])
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x))
}
