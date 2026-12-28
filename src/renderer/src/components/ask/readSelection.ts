import { EditorView } from '@codemirror/view'
import { quoteText } from '../chat/selection'
import type { Picked } from './deliver'

export interface Found extends Picked {
  /** Khung vùng chọn, px màn hình. */
  rect: DOMRect
  /** Các đoạn chữ đang chọn trên trang (trình soạn tự vẽ vùng chọn của nó nên không có). */
  ranges?: Range[]
  /** Khung hiện giờ của chính vùng chọn đó (sau khi cuộn, đổi cỡ); null = không đo được, dùng khung cũ. */
  measure: () => DOMRect | null
  /** Vùng chọn còn không. */
  alive: () => boolean
}

/** Khung vùng chọn trong trình soạn. Nó chỉ dựng phần quanh chỗ đang xem: đầu / cuối nằm ngoài thì lấy mép phần đã dựng. */
function editorRect(view: EditorView, from: number, to: number): DOMRect | null {
  const { viewport: vp } = view
  const inView = (pos: number): number => Math.max(vp.from, Math.min(vp.to, pos))
  const a = view.coordsAtPos(inView(from))
  const b = view.coordsAtPos(inView(to), -1)
  if (!a || !b) return null
  const left = a.top === b.top ? Math.min(a.left, b.left) : view.contentDOM.getBoundingClientRect().left + 40
  const right = a.top === b.top ? Math.max(a.right, b.right) : Math.max(a.right, b.right, left + 200)
  return new DOMRect(left, a.top, right - left, b.bottom - a.top)
}

const el = (n: Node): Element | null => (n instanceof Element ? n : n.parentElement)

/** Từng đoạn chữ trong vùng chọn, bỏ cột số dòng và dấu + / − (không chọn được nên cũng không tô). */
function textRanges(range: Range): Range[] {
  const root = range.commonAncestorContainer
  if (root.nodeType === Node.TEXT_NODE) return [range.cloneRange()]
  const out: Range[] = []
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!range.intersectsNode(n) || n.parentElement?.closest('.select-none')) continue
    const part = document.createRange()
    part.setStart(n, n === range.startContainer ? range.startOffset : 0)
    part.setEnd(n, n === range.endContainer ? range.endOffset : (n as Text).length)
    out.push(part)
  }
  return out
}

/** Số dòng của đoạn `raw`; xuống dòng ở cuối (kéo tới đầu dòng kế) không tính thêm một dòng. */
export const lineSpan = (raw: string): number => raw.replace(/\r?\n$/, '').split('\n').length

/** Vùng chọn hiện tại nếu bắt đầu và kết thúc trong `body`; kèm file (`data-rel` gần nhất) và số dòng khi biết. */
export function readSelection(body: HTMLElement): Found | null {
  const s = window.getSelection()
  if (!s || s.isCollapsed || !s.rangeCount) return null
  const range = s.getRangeAt(0)
  const start = el(range.startContainer)
  if (!start || !body.contains(start)) return null
  const rel = start.closest<HTMLElement>('[data-rel]')?.dataset.rel
  const at = rel ? { rel } : {}

  // Trình soạn chỉ dựng phần đang nhìn thấy: hỏi thẳng nó, đọc từ trang thì mất chữ khi chọn dài.
  const cm = start.closest<HTMLElement>('.cm-editor')
  if (cm) {
    const view = EditorView.findFromDOM(cm)
    if (!view) return null
    const { from, to } = view.state.selection.main
    const raw = view.state.sliceDoc(from, to)
    if (!raw.trim()) return null
    const rect = editorRect(view, from, to)
    if (!rect) return null
    const line = view.state.doc.lineAt(from).number
    // Cuộn xa thì trình soạn gỡ các dòng đang chọn khỏi trang (vùng chọn của trình duyệt mất theo): hỏi chính nó.
    const alive = (): boolean => !view.state.selection.main.empty
    return { text: raw.replace(/\s+$/, ''), rect, measure: () => editorRect(view, from, to), alive, ...at, from: line, to: line + lineSpan(raw) - 1 }
  }

  if (!body.contains(range.endContainer)) {
    // Bấm ba lần vào đoạn cuối: điểm cuối nằm ở phần tử kế tiếp mà không chọn thêm chữ nào.
    const inside = range.cloneRange()
    inside.setEnd(body, body.childNodes.length)
    if (inside.toString().trim() !== range.toString().trim()) return null
  }
  const rect = range.getBoundingClientRect()
  const raw = s.toString()
  if (!raw.trim() || (!rect.width && !rect.height)) return null
  // Bản sao: sống tiếp khi con trỏ sang ô nhập (trình duyệt bỏ chọn lúc đó).
  const kept = range.cloneRange()
  const measure = (): DOMRect | null => {
    const r = kept.getBoundingClientRect()
    return r.width || r.height ? r : null
  }
  const alive = (): boolean => window.getSelection()?.isCollapsed === false
  const found = { rect, ranges: textRanges(range), measure, alive, ...at }

  const code = start.closest<HTMLElement>('[data-lines]')
  if (code) {
    const before = document.createRange()
    before.setStart(code, 0)
    before.setEnd(range.startContainer, range.startOffset)
    const line = before.toString().split('\n').length
    // Code giữ nguyên thụt đầu dòng.
    return { ...found, text: raw.replace(/\r\n/g, '\n').replace(/\s+$/, ''), from: line, to: line + lineSpan(range.toString()) - 1 }
  }
  const row = start.closest<HTMLElement>('[data-ln]')
  if (row) {
    const end = el(range.endContainer)?.closest<HTMLElement>('[data-ln]')
    const same = end && end.closest('[data-rel]') === row.closest('[data-rel]')
    const a = Number(row.dataset.ln)
    const b = same ? Number(end.dataset.ln) : a
    return { ...found, text: raw.replace(/\r\n/g, '\n').replace(/\s+$/, ''), from: Math.min(a, b), to: Math.max(a, b) }
  }
  return { ...found, text: quoteText(raw) }
}
