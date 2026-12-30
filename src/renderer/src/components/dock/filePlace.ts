// Chỗ đang đọc của file ở tab Files, tính theo DÒNG của file nguồn: đổi giữa bản hiển thị / mã nguồn / sửa vẫn ở đúng đoạn
// đó, và tab của khung bên (bị tháo ra khi chuyển tab) mở lại thì về đúng chỗ.
import { LINE_H, PAD_Y } from '../preview/CodeView'

export type LineKind = 'markdown' | 'text' | 'edit'

export interface LinePlace {
  /** Kiểu xem lúc ghi lại: mở lại đúng kiểu đó thì dùng `top` cho khớp từng điểm ảnh. */
  kind: LineKind
  top: number
  /** Dòng (từ 1, có phần lẻ) ở mép trên khung; 0 = đầu file. */
  line: number
  /** Con trỏ / vùng chọn của trình soạn. */
  sel?: { anchor: number; head: number }
}

/** Mốc [dòng, khoảng cách từ đầu nội dung], tăng dần. */
export type Point = readonly [line: number, y: number]

/** Dòng ở độ cao `y`, chia đều giữa hai mốc. */
export function lineAt(points: readonly Point[], y: number): number {
  if (y <= 0 || !points.length) return 0
  let i = points.findIndex((p) => p[1] > y)
  if (i < 0) i = points.length
  if (i === 0) return points[0][0]
  const [a, b] = [points[i - 1], points[i]]
  return b ? a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) : a[0]
}

/** Ngược lại của `lineAt`. */
export function yAt(points: readonly Point[], line: number): number {
  if (line <= 0 || !points.length) return 0
  let i = points.findIndex((p) => p[0] > line)
  if (i < 0) i = points.length
  if (i === 0) return points[0][1]
  const [a, b] = [points[i - 1], points[i]]
  return b ? a[1] + ((line - a[0]) / (b[0] - a[0])) * (b[1] - a[1]) : a[1]
}

const cache = new WeakMap<HTMLElement, { size: string; points: Point[] }>()

/** Mốc của bản hiển thị Markdown: các khối `data-line`, và cuối bài (`data-end` = số dòng + 1). */
function markdownPoints(scroller: HTMLElement, body: HTMLElement): Point[] {
  const size = `${scroller.scrollHeight}|${scroller.clientWidth}`
  const had = cache.get(body)
  if (had?.size === size) return had.points
  const box = scroller.getBoundingClientRect()
  // Khung có thể đang phóng bằng CSS `zoom`: khoảng cách trên màn hình chia lại theo tỉ lệ.
  const k = scroller.offsetHeight ? box.height / scroller.offsetHeight : 1
  const points: Array<[number, number]> = []
  const add = (line: number, y: number): void => {
    const last = points.at(-1)
    // Khối lồng nhau có chung dòng: giữ khối ngoài cùng.
    if (!last || (line > last[0] && y > last[1])) points.push([line, y])
  }
  for (const el of body.querySelectorAll<HTMLElement>('[data-line]')) {
    const r = el.getBoundingClientRect()
    if (r.height) add(Number(el.dataset.line), (r.top - box.top) / k + scroller.scrollTop)
  }
  add(Number(body.dataset.end), (body.getBoundingClientRect().bottom - box.top) / k + scroller.scrollTop)
  cache.set(body, { size, points })
  return points
}

/** Khung cuộn và phép đổi dòng ↔ độ cao của bản đang hiện trong `host`; null = nội dung chưa dựng xong. */
export function lineScroller(host: HTMLElement, kind: Exclude<LineKind, 'edit'>): { box: HTMLElement; line: () => number; y: (line: number) => number } | null {
  if (kind === 'markdown') {
    const body = host.querySelector<HTMLElement>('[data-end]')
    return body && { box: host, line: () => lineAt(markdownPoints(host, body), host.scrollTop), y: (line) => yAt(markdownPoints(host, body), line) }
  }
  const box = host.querySelector('[data-lines]')?.closest<HTMLElement>('[data-scroller]')
  return box && box !== host ? { box, line: () => codeLineAt(box.scrollTop), y: codeY } : null
}

/** Bản hiển thị Markdown: đưa khối chứa `line` vào khung (tiêu đề thì lên đầu khung) và nháy nó. */
export function showLine(host: HTMLElement, line: number): void {
  const view = lineScroller(host, 'markdown')
  if (!view) return
  // Khối trong cùng bắt đầu ở hoặc trước dòng đó.
  const el = [...host.querySelectorAll<HTMLElement>('[data-end] [data-line]')].findLast((x) => Number(x.dataset.line) <= line)
  view.box.scrollTop = Math.max(0, view.y(line) - (el && /^H\d$/.test(el.tagName) ? 12 : view.box.clientHeight / 3))
  el?.animate([{ backgroundColor: 'color-mix(in srgb, var(--color-accent) 18%, transparent)' }, { backgroundColor: 'transparent' }], { duration: 1400, easing: 'ease-out' })
}

/** Mã nguồn: mọi dòng cao bằng nhau. */
export const codeLineAt = (top: number): number => (top <= 0 ? 0 : Math.max(1, (top - PAD_Y) / LINE_H + 1))
export const codeY = (line: number): number => (line <= 0 ? 0 : PAD_Y + (line - 1) * LINE_H)
