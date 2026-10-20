import { cellKey, frKey, otherMode, widgetKey } from '@shared/grid'
import type { CellRef, GridLayout, GridMode } from '@shared/types'

export { cellKey, widgetKey }

/**
 * Bố cục lưới ô của tab Agents (xem shared/grid.ts). Mã ô: ô agent = id agent (UUID), ô widget =
 * "widget:<id plugin>/<id slot>". Các hàm dưới đây nhận mã ô nên mọi chỗ truyền id agent (chọn ô, mở ô) vẫn đúng.
 * Mọi hàm trả bố cục mới (không đổi gì thì trả lại đúng bố cục cũ), không sửa bố cục cũ.
 */

/** Id các agent có ô trong lưới (không gồm widget). */
export function leaves(layout: GridLayout): string[] {
  return layout.cells.flatMap((c) => (c.type === 'leaf' ? [c.agentId] : []))
}

/** Mã mọi ô (agent + widget), theo thứ tự xếp. */
export function cells(layout: GridLayout): string[] {
  return layout.cells.map(cellKey)
}

/** Widget đang có ô ("<id plugin>/<id slot>"). */
export function widgets(layout: GridLayout): string[] {
  return layout.cells.flatMap((c) => (c.type === 'widget' ? [c.widget] : []))
}

export function findCell(layout: GridLayout, key: string): CellRef | undefined {
  return layout.cells.find((c) => cellKey(c) === key)
}

/** Thêm ô vào cuối lưới (đã có thì giữ nguyên). */
export function addCell(layout: GridLayout, ref: CellRef): GridLayout {
  if (findCell(layout, cellKey(ref))) return layout
  return { ...layout, cells: [...layout.cells, ref] }
}

/** Bỏ ô có mã `key` (phiên của agent không bị đụng tới). */
export function removeCell(layout: GridLayout, key: string): GridLayout {
  const next = layout.cells.filter((c) => cellKey(c) !== key)
  return next.length === layout.cells.length ? layout : { ...layout, cells: next }
}

/** Đổi chỗ hai ô (kéo đầu ô này thả lên ô kia). Ở kiểu 'main', thả lên ô trên cùng = ô kéo thành ô chính. */
export function swapCells(layout: GridLayout, a: string, b: string): GridLayout {
  const keys = cells(layout)
  const i = keys.indexOf(a)
  const j = keys.indexOf(b)
  if (i === -1 || j === -1 || i === j) return layout
  const next = [...layout.cells]
  ;[next[i], next[j]] = [next[j], next[i]]
  return { ...layout, cells: next }
}

/** Đổi kiểu xếp (không truyền = đổi sang kiểu còn lại). Cỡ đã chỉnh của từng kiểu giữ riêng. */
export function setMode(layout: GridLayout, mode: GridMode = otherMode(layout.mode)): GridLayout {
  return mode === layout.mode ? layout : { ...layout, mode }
}

/** Đặt tỉ lệ chiều cao hàng trên của kiểu đang dùng. */
export function setSplit(layout: GridLayout, split: number): GridLayout {
  return layout.split[layout.mode] === split ? layout : { ...layout, split: { ...layout.split, [layout.mode]: split } }
}

/** Đặt tỉ lệ rộng các ô của hàng `row` ở kiểu đang dùng. */
export function setFractions(layout: GridLayout, row: number, fr: number[]): GridLayout {
  return { ...layout, fr: { ...layout.fr, [frKey(layout.mode, row)]: fr } }
}

/** Bỏ ô của agent không còn tồn tại (đã xoá ở nơi khác). */
export function reconcile(layout: GridLayout, agentIds: string[]): GridLayout {
  const known = new Set(agentIds)
  const kept = layout.cells.filter((c) => c.type !== 'leaf' || known.has(c.agentId))
  return kept.length === layout.cells.length ? layout : { ...layout, cells: kept }
}
