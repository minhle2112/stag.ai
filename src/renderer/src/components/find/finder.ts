// Nơi đang tìm: chữ trên trang (bản hiển thị, mã nguồn, note) tô bằng CSS Highlight nên không đụng tới HTML; trình soạn thì
// tô bằng decoration của CodeMirror (nó chỉ dựng phần đang nhìn thấy, không đọc từ trang được).
import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'
import type { Match } from './findText'

export interface Finder {
  /** Khung chữ đang tìm: khác đi nghĩa là đã đổi cách xem hoặc đổi file. */
  root: HTMLElement
  text: string
  /** Vị trí chữ ở mép trên khung đang xem. */
  top: () => number
  paint: (matches: readonly Match[], at: number) => void
  seen: (m: Match) => boolean
  /** Cuộn tới kết quả (đang thấy rồi thì đứng yên). */
  reveal: (m: Match) => void
  clear: () => void
  focus: () => void
  /** Chỉ trình soạn mới sửa được chữ. */
  view?: EditorView
}

/** Kết quả phải cách mép khung ít nhất chừng này (px) mới coi là đang thấy. */
const EDGE = 24

/** Chữ để tìm trong khung `host`; null = chưa hiện xong, hoặc loại file không tìm được. */
export function finderIn(host: HTMLElement): Finder | null {
  const cm = host.querySelector<HTMLElement>('.cm-editor')
  const view = cm && EditorView.findFromDOM(cm)
  if (view) return editorFinder(view)
  const root = host.querySelector<HTMLElement>('[data-find]')
  return root && pageFinder(root, host)
}

// ---------- chữ trên trang ----------

/** Phần đang tô của từng thanh tìm: hai nửa có thể cùng tìm, mà tên highlight là chung cho cả trang. */
const painted = new Map<HTMLElement, { all: Range[]; on: Range | null }>()

function repaint(): void {
  const all = [...painted.values()].flatMap((p) => p.all)
  const on = [...painted.values()].flatMap((p) => (p.on ? [p.on] : []))
  if (all.length) CSS.highlights.set('stag-find', new Highlight(...all))
  else CSS.highlights.delete('stag-find')
  const top = new Highlight(...on)
  top.priority = 1
  if (on.length) CSS.highlights.set('stag-find-on', top)
  else CSS.highlights.delete('stag-find-on')
}

const BLOCKS = 'p,li,h1,h2,h3,h4,h5,h6,td,th,pre,blockquote,summary,dt,dd,div,table'

function pageFinder(root: HTMLElement, host: HTMLElement): Finder {
  const nodes: Array<{ node: Text; at: number }> = []
  let text = ''
  let block: Element | null = null
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    const mine = n.parentElement!.closest(BLOCKS)
    // Hai khối khác nhau không dính chữ vào nhau.
    if (mine !== block && text) text += '\n'
    block = mine
    nodes.push({ node: n, at: text.length })
    // Ngoài code, xuống dòng trong HTML hiện ra là một dấu cách.
    text += n.parentElement!.closest('pre') ? n.data : n.data.replace(/\s/g, ' ')
  }

  const locate = (pos: number, end: boolean): { node: Text; offset: number } => {
    let lo = 0
    let hi = nodes.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      // Điểm cuối nằm đúng chỗ nối thì thuộc về đoạn chữ trước.
      if (end ? nodes[mid].at < pos : nodes[mid].at <= pos) lo = mid
      else hi = mid - 1
    }
    const { node, at } = nodes[lo]
    return { node, offset: Math.max(0, Math.min(node.length, pos - at)) }
  }
  const range = (m: Match): Range => {
    const r = document.createRange()
    const a = locate(m.from, false)
    const b = locate(m.to, true)
    r.setStart(a.node, a.offset)
    r.setEnd(b.node, b.offset)
    return r
  }

  const scroller = ((): HTMLElement => {
    for (let el: HTMLElement | null = root; el && host.contains(el); el = el.parentElement) if (/auto|scroll/.test(getComputedStyle(el).overflowY)) return el
    return host
  })()

  return {
    root,
    text,
    top: () => {
      const edge = scroller.getBoundingClientRect().top
      // Chữ xếp từ trên xuống: tìm nhị phân ký tự đầu tiên nằm dưới mép trên.
      let lo = 0
      let hi = text.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        let at = mid
        while (at < hi && /\s/.test(text[at])) at++
        if (at >= hi || range({ from: at, to: at + 1 }).getBoundingClientRect().bottom > edge + 1) hi = mid
        else lo = at + 1
      }
      return lo
    },
    paint: (matches, at) => {
      const all = matches.map(range)
      painted.set(root, { all, on: all[at] ?? null })
      repaint()
    },
    seen: (m) => {
      const [b, r] = [scroller.getBoundingClientRect(), range(m).getBoundingClientRect()]
      return !!r.height && r.top >= b.top && r.bottom <= b.bottom
    },
    reveal: (m) => {
      const r = range(m)
      const from = r.startContainer.parentElement
      for (let d = from?.closest<HTMLDetailsElement>('details:not([open])'); d; d = d.parentElement?.closest<HTMLDetailsElement>('details:not([open])')) d.open = true
      for (let el = from; el && el !== host; el = el.parentElement) {
        const css = getComputedStyle(el)
        const y = /auto|scroll/.test(css.overflowY) && el.scrollHeight > el.clientHeight + 1
        const x = /auto|scroll/.test(css.overflowX) && el.scrollWidth > el.clientWidth + 1
        if (!x && !y) continue
        const box = el.getBoundingClientRect()
        const t = r.getBoundingClientRect()
        // Khung có thể đang phóng bằng CSS `zoom`.
        const k = el.offsetHeight ? box.height / el.offsetHeight : 1
        const [h, w] = [el.clientHeight * k, el.clientWidth * k]
        if (y && (t.top < box.top + EDGE || t.bottom > box.top + h - EDGE)) el.scrollTop += (t.top + t.height / 2 - box.top - h / 2) / k
        // Bên trái chừa cột số dòng của khung code.
        if (x && (t.left < box.left + 60 * k || t.right > box.left + w - EDGE)) el.scrollLeft += (t.left - box.left - w / 3) / k
      }
    },
    clear: () => {
      painted.delete(root)
      repaint()
    },
    focus: () => (scroller.hasAttribute('tabindex') ? scroller : host).focus({ preventScroll: true })
  }
}

// ---------- trình soạn ----------

const setFind = StateEffect.define<{ matches: readonly Match[]; at: number }>()
const MARK = Decoration.mark({ class: 'cm-find' })
const MARK_ON = Decoration.mark({ class: 'cm-find-on' })

const findField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    let next = deco.map(tr.changes)
    for (const e of tr.effects) if (e.is(setFind)) next = Decoration.set(e.value.matches.map((m, i) => (i === e.value.at ? MARK_ON : MARK).range(m.from, m.to)))
    return next
  },
  provide: (f) => EditorView.decorations.from(f)
})

function editorFinder(view: EditorView): Finder {
  const paint = (matches: readonly Match[], at: number): void => {
    if (!view.state.field(findField, false)) view.dispatch({ effects: StateEffect.appendConfig.of(findField) })
    view.dispatch({ effects: setFind.of({ matches, at }) })
  }
  const seen = (m: Match): boolean => {
    const box = view.scrollDOM.getBoundingClientRect()
    const at = view.coordsAtPos(m.from)
    return !!at && at.top > box.top + EDGE && at.bottom < box.bottom - EDGE
  }
  return {
    root: view.dom,
    text: view.state.doc.toString(),
    seen,
    top: () => view.lineBlockAtHeight(Math.max(0, view.scrollDOM.scrollTop * view.scaleY - view.documentPadding.top)).from,
    paint,
    reveal: (m) => {
      // Chọn luôn kết quả: đóng thanh tìm thì con trỏ ở ngay đó.
      view.dispatch({ selection: { anchor: m.from, head: m.to }, effects: EditorView.scrollIntoView(m.from, { y: seen(m) ? 'nearest' : 'center' }) })
    },
    clear: () => {
      // Trình soạn có thể đã đóng.
      if (view.dom.isConnected) paint([], -1)
    },
    focus: () => view.focus(),
    view
  }
}
