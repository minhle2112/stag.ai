import { DEFAULT_SPLIT, SPLIT_MAX, SPLIT_MIN, cellKey, emptyGrid, frKey, readingOrder, type Rect } from '@shared/grid'
import { PLUGIN_ID_RE, PLUGIN_SLOT_RE } from '@shared/plugins'
import type { CellRef, GridLayout, GridMode } from '@shared/types'

/** "<id plugin>/<id slot>" (id plugin và id slot không có "/"). */
function validWidget(w: string): boolean {
  const [pluginId, slotId, ...rest] = w.split('/')
  return !rest.length && PLUGIN_ID_RE.test(pluginId) && PLUGIN_SLOT_RE.test(slotId ?? '')
}

/** Lưới chia đôi cũ (trước canvas, 2026-10-11): chỉ còn để đổi agents.json cũ sang lưới ô. */
export type LegacyLayoutNode =
  | { type: 'leaf'; agentId: string }
  | { type: 'widget'; widget: string }
  | { type: 'split'; dir: 'row' | 'col'; ratio: number; a: LegacyLayoutNode; b: LegacyLayoutNode }

/** Vùng tham chiếu khi đổi lưới chia đôi cũ sang thứ tự ô (≈ một màn hình). */
export const LEGACY_AREA: Rect = { x: 0, y: 0, w: 1600, h: 900 }

/** Nội dung ô hợp lệ (ô agent / ô widget), hoặc null. */
function parseRef(n: Record<string, unknown>): CellRef | null {
  if (n.type === 'leaf') {
    if (typeof n.agentId !== 'string' || !n.agentId || n.agentId.length > 200 || n.agentId.startsWith('widget:')) return null
    return { type: 'leaf', agentId: n.agentId }
  }
  if (n.type === 'widget') {
    if (typeof n.widget !== 'string' || !validWidget(n.widget)) return null
    return { type: 'widget', widget: n.widget }
  }
  return null
}

/**
 * Chuẩn hoá lưới chia đôi cũ: bỏ nút hỏng (ô hỏng thì ô anh em chiếm chỗ), tỉ lệ ngoài 0.05–0.95 kẹp lại, ô trùng chỉ
 * giữ ô đầu.
 */
export function normalizeLegacyTree(raw: unknown): LegacyLayoutNode | null {
  const seen = new Set<string>()
  const walk = (v: unknown, depth: number): LegacyLayoutNode | null => {
    if (!v || typeof v !== 'object' || depth > 64) return null
    const n = v as Record<string, unknown>
    if (n.type === 'split') {
      const a = walk(n.a, depth + 1)
      const b = walk(n.b, depth + 1)
      if (!a) return b
      if (!b) return a
      const dir = n.dir === 'col' ? 'col' : 'row'
      const ratio = typeof n.ratio === 'number' && Number.isFinite(n.ratio) ? Math.min(0.95, Math.max(0.05, n.ratio)) : 0.5
      return { type: 'split', dir, ratio, a, b }
    }
    const ref = parseRef(n)
    if (!ref || seen.has(cellKey(ref))) return null
    seen.add(cellKey(ref))
    return ref
  }
  return walk(raw, 0)
}

/** Lưới chia đôi cũ → các ô kèm chỗ của chúng trong `area` (để sắp theo thứ tự đọc). */
export function treeToRects(tree: LegacyLayoutNode | null, area: Rect = LEGACY_AREA): Array<CellRef & Rect> {
  const out: Array<CellRef & Rect> = []
  const walk = (n: LegacyLayoutNode, r: Rect): void => {
    if (n.type !== 'split') {
      out.push({ ...n, ...r })
      return
    }
    if (n.dir === 'row') {
      const wa = r.w * n.ratio
      walk(n.a, { ...r, w: wa })
      walk(n.b, { ...r, x: r.x + wa, w: r.w - wa })
    } else {
      const ha = r.h * n.ratio
      walk(n.a, { ...r, h: ha })
      walk(n.b, { ...r, y: r.y + ha, h: r.h - ha })
    }
  }
  if (tree) walk(tree, area)
  return out
}

/** Số lớn nhất cho toạ độ canvas cũ (agents.json bị sửa tay). */
const COORD_MAX = 1_000_000
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= COORD_MAX

/** Số ô tối đa một lưới giữ lại (agents.json bị sửa tay). */
const CELLS_MAX = 200

/** Chỉ giữ nội dung ô (bỏ toạ độ / z của canvas cũ). */
const refOnly = (c: CellRef): CellRef => (c.type === 'leaf' ? { type: 'leaf', agentId: c.agentId } : { type: 'widget', widget: c.widget })

function parseSplit(v: unknown): Record<GridMode, number> {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  const pick = (m: GridMode): number => {
    const x = o[m]
    return typeof x === 'number' && Number.isFinite(x) && x >= SPLIT_MIN && x <= SPLIT_MAX ? x : DEFAULT_SPLIT[m]
  }
  return { main: pick('main'), even: pick('even') }
}

const FR_KEYS = new Set([frKey('main', 0), frKey('main', 1), frKey('even', 0), frKey('even', 1)])

function parseFr(v: unknown): Record<string, number[]> {
  const out: Record<string, number[]> = {}
  if (!v || typeof v !== 'object') return out
  for (const [k, f] of Object.entries(v as Record<string, unknown>)) {
    if (!FR_KEYS.has(k) || !Array.isArray(f) || !f.length || f.length > CELLS_MAX) continue
    if (!f.every((x) => typeof x === 'number' && Number.isFinite(x) && x > 0)) continue
    const sum = (f as number[]).reduce((s, x) => s + x, 0)
    out[k] = (f as number[]).map((x) => x / sum)
  }
  return out
}

/**
 * Chuẩn hoá bố cục đọc từ agents.json / nhận từ renderer. Bố cục cũ được đổi sang lưới, không mất ô nào: cây chia đôi
 * (trước 2026-10-11) và canvas tự do (2026-10-11 → 2026-10-20) xếp theo thứ tự đọc (trên xuống, trái sang phải), kiểu
 * xếp 'main'. Ô hỏng bị bỏ, ô trùng (cùng agent / cùng widget) chỉ giữ ô đầu. Ô widget giữ nguyên dù plugin đã gỡ:
 * renderer hiện lời nhắc, người dùng tự đóng. Không biết agent nào còn tồn tại — renderer bỏ ô của agent đã xoá
 * (reconcile).
 */
export function normalizeLayout(raw: unknown): GridLayout {
  if (!raw || typeof raw !== 'object') return emptyGrid()
  const o = raw as Record<string, unknown>
  const dedupe = (refs: CellRef[]): CellRef[] => {
    const seen = new Set<string>()
    return refs.filter((r) => !seen.has(cellKey(r)) && !!seen.add(cellKey(r))).slice(0, CELLS_MAX)
  }
  if (typeof o.type === 'string') return { ...emptyGrid(), cells: dedupe(readingOrder(treeToRects(normalizeLegacyTree(raw))).map(refOnly)) }
  const list = (Array.isArray(o.cells) ? o.cells : []).filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
  const legacyCanvas = o.mode === undefined && list.some((v) => 'x' in v || 'y' in v)
  if (legacyCanvas) {
    // Canvas tự do: ô có toạ độ hỏng vẫn giữ (xếp cuối), không để mất agent nào.
    const placed: Array<CellRef & Rect> = []
    const rest: CellRef[] = []
    for (const v of list) {
      const ref = parseRef(v)
      if (!ref) continue
      if (num(v.x) && num(v.y)) placed.push({ ...ref, x: v.x, y: v.y, w: num(v.w) && v.w > 0 ? v.w : 1, h: num(v.h) && v.h > 0 ? v.h : 1 })
      else rest.push(ref)
    }
    return { ...emptyGrid(), cells: dedupe([...readingOrder(placed), ...rest].map(refOnly)) }
  }
  const cells = dedupe(list.flatMap((v) => parseRef(v) ?? []))
  return { cells, mode: o.mode === 'even' ? 'even' : 'main', split: parseSplit(o.split), fr: parseFr(o.fr) }
}
