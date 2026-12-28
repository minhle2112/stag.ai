// File đang xem bị sửa từ bên ngoài (agent, Obsidian…): giữ đúng đoạn chữ đang đọc, dù có dòng thêm / bớt ở phía trên.
import { lcsPairs } from '@shared/artifacts'
import { findLineEl } from './components/vault/scroll'

export interface LineChange {
  /** Các dòng [from, to) của bản cũ… */
  from: number
  to: number
  /** …được thay bằng các dòng [insFrom, insTo) của bản mới. */
  insFrom: number
  insTo: number
}

/** Những chỗ khác nhau giữa hai bản, theo dòng. */
export function lineChanges(a: readonly string[], b: readonly string[]): LineChange[] {
  // Bỏ phần đầu và cuối giống nhau trước: thường chỉ còn vài dòng phải so.
  const short = Math.min(a.length, b.length)
  let head = 0
  while (head < short && a[head] === b[head]) head++
  let tail = 0
  while (tail < short - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const x = a.slice(head, a.length - tail)
  const y = b.slice(head, b.length - tail)
  const out: LineChange[] = []
  let i = 0
  let j = 0
  for (const [p, q] of [...lcsPairs(x, y, (m, n) => m === n), [x.length, y.length]]) {
    if (p > i || q > j) out.push({ from: head + i, to: head + p, insFrom: head + j, insTo: head + q })
    i = p + 1
    j = q + 1
  }
  return out
}

/** Dòng `line` (từ 0) của bản cũ nằm ở dòng nào của bản mới; dòng đã bị thay thì lấy chỗ tương ứng trong phần thay. */
export function movedLine(changes: readonly LineChange[], line: number): number {
  let shift = 0
  for (const c of changes) {
    if (line < c.from) break
    if (line < c.to) return Math.min(c.insFrom + (line - c.from), Math.max(c.insFrom, c.insTo - 1))
    shift = c.insTo - c.to
  }
  return line + shift
}

const splitAll = (text: string): string[] => text.split(/\r?\n/)

/** Các đoạn cần thay để `before` thành `after`, theo vị trí ký tự (cho trình soạn). */
export function textChanges(before: string, after: string): Array<{ from: number; to: number; insert: string }> {
  const a = before.split(/(?<=\n)/)
  const b = after.split(/(?<=\n)/)
  const starts = (lines: string[]): number[] => {
    const out = [0]
    for (const l of lines) out.push(out[out.length - 1] + l.length)
    return out
  }
  const sa = starts(a)
  const sb = starts(b)
  return lineChanges(a, b).map((c) => ({ from: sa[c.from], to: sa[c.to], insert: after.slice(sb[c.insFrom], sb[c.insTo]) }))
}

/**
 * Gọi TRƯỚC khi vẽ bản mới của note / Markdown; hàm trả về gọi SAU khi vẽ xong: khối đang ở mép trên về đúng chỗ cũ.
 * Đang ở đầu file thì ở yên đầu file.
 */
export function holdBlock(scroller: HTMLElement, body: HTMLElement, before: string, after: string): () => void {
  if (scroller.scrollTop <= 0) return () => {}
  const edge = scroller.getBoundingClientRect().top
  let top: HTMLElement | null = null
  for (const el of body.querySelectorAll<HTMLElement>('[data-line]')) {
    if (el.getBoundingClientRect().top > edge + 1) break
    top = el
  }
  const was = scroller.scrollTop
  if (!top) return () => void (scroller.scrollTop = was)
  const off = top.getBoundingClientRect().top - edge
  const line = movedLine(lineChanges(splitAll(before), splitAll(after)), Number(top.dataset.line) - 1) + 1
  return () => {
    const el = findLineEl(body, line)
    if (!el) return void (scroller.scrollTop = was)
    const box = scroller.getBoundingClientRect()
    // Khung có thể đang phóng bằng CSS `zoom`: khoảng cách trên màn hình chia lại theo tỉ lệ.
    const k = scroller.offsetHeight ? box.height / scroller.offsetHeight : 1
    scroller.scrollTop += (el.getBoundingClientRect().top - box.top - off) / k
  }
}

/** Như holdBlock, cho khung code: mỗi dòng cao đúng `lineHeight`. */
export function holdLine(scroller: HTMLElement, lineHeight: number, before: string, after: string): () => void {
  const was = scroller.scrollTop
  if (was <= 0) return () => {}
  const line = Math.floor(was / lineHeight)
  const moved = movedLine(lineChanges(splitAll(before), splitAll(after)), line)
  return () => void (scroller.scrollTop = was + (moved - line) * lineHeight)
}
