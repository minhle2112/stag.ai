import { flushSync } from 'react-dom'

export interface Box {
  left: number
  width: number
}

/** Vị trí tab `from` sẽ đứng khi nó lệch `dx`: vượt quá giữa tab bên cạnh là đổi chỗ. */
export function dropIndex(boxes: readonly Box[], from: number, dx: number): number {
  const mid = (b: Box): number => b.left + b.width / 2
  const left = boxes[from].left + dx
  const right = left + boxes[from].width
  let to = from
  while (to < boxes.length - 1 && to >= from && right > mid(boxes[to + 1])) to++
  while (to > 0 && to <= from && left < mid(boxes[to - 1])) to--
  return to
}

/** Kéo chừng này px mới coi là kéo, ít hơn là bấm. */
const START = 4
/** Các tab khác trượt nhường chỗ, và tab đang kéo về đúng ô lúc thả. */
const SLIDE = 'transform 170ms cubic-bezier(0.2, 0, 0, 1)'
const EDGE = 28
/** Con trỏ rời hàng tab quá chừng này (dọc / ngang) là tab được nhấc ra khỏi hàng. */
export const TEAR_Y = 16
const TEAR_X = 12

/** Phần của sự kiện nhấn chuột mà việc kéo cần (React xoá `currentTarget` sau khi xử lý xong nên phải chép ra nếu bắt đầu muộn). */
export type DragStart = Pick<React.PointerEvent<HTMLElement>, 'button' | 'target' | 'currentTarget' | 'clientX' | 'clientY' | 'pointerId'>

export interface TabDragOptions {
  onStart: () => void
  onDrop: (to: number) => void
  onEnd: () => void
  /** Tab đang ở ngoài hàng. `home`: con trỏ còn trong khung của nó. null = đã về lại hàng, hoặc bỏ. */
  onTear: (at: { home: boolean } | null) => void
  /** Thả tab ở ngoài hàng. */
  onTearDrop: () => void
}

/**
 * Kéo đổi thứ tự tab trong dải `row` (con trực tiếp có `data-tab`): tab đi sát chuột, tab khác trượt nhường chỗ. Mọi thứ ghi
 * thẳng vào style nên không vẽ lại React lúc kéo; thứ tự thật chỉ đổi khi thả. Kéo khỏi hàng thì nhấc tab ra (onTear). Esc = bỏ.
 */
export function startTabDrag(e: DragStart, row: HTMLElement, o: TabDragOptions): void {
  if (e.button !== 0 || (e.target as Element).closest('button')) return
  const el = e.currentTarget
  const startX = e.clientX
  const startScroll = row.scrollLeft
  let x = startX
  let y = e.clientY
  let torn = false
  let on = false
  let frame = 0
  let to = 0

  const tabs = (): HTMLElement[] => [...row.querySelectorAll<HTMLElement>(':scope > [data-tab]')]
  // offsetLeft / offsetWidth không tính transform: đo lại mỗi lần được, độ rộng tab có thể đổi giữa lúc kéo (trang tải xong…).
  const layout = (): { all: HTMLElement[]; boxes: Box[]; from: number; gap: number } => {
    const all = tabs()
    const boxes = all.map((t) => ({ left: t.offsetLeft, width: t.offsetWidth }))
    return { all, boxes, from: all.indexOf(el), gap: boxes.length > 1 ? boxes[1].left - boxes[0].left - boxes[0].width : 0 }
  }
  const draw = (): void => {
    const { all, boxes, from, gap } = layout()
    if (from < 0) return finish(false)
    const last = boxes[boxes.length - 1]
    const raw = x - startX + row.scrollLeft - startScroll
    const dx = Math.max(boxes[0].left - boxes[from].left, Math.min(raw, last.left + last.width - boxes[from].left - boxes[from].width))
    to = dropIndex(boxes, from, dx)
    const step = boxes[from].width + gap
    all.forEach((t, i) => {
      if (i === from) t.style.transform = `translateX(${dx}px)`
      else {
        t.style.transition = SLIDE
        t.style.transform = i > from && i <= to ? `translateX(${-step}px)` : i < from && i >= to ? `translateX(${step}px)` : ''
      }
    })
  }
  const inside = (r: DOMRect, mx = 0, my = 0): boolean => x >= r.left - mx && x < r.right + mx && y >= r.top - my && y < r.bottom + my
  const tear = (): void => {
    const out = !inside(row.parentElement!.getBoundingClientRect(), TEAR_X, TEAR_Y)
    if (out !== torn) {
      torn = out
      el.style.opacity = out ? '0.45' : ''
      if (!out) o.onTear(null)
      // Tab về chỗ cũ, các tab khác thôi nhường chỗ.
      else for (const t of tabs()) t.style.transform = ''
    }
    if (torn) o.onTear({ home: inside((row.closest('[data-dock]') ?? row).getBoundingClientRect()) })
  }
  /** Nhiều tab quá phải cuộn: giữ chuột ở mép thì dải tự cuộn. */
  const loop = (): void => {
    if (torn) return void (frame = requestAnimationFrame(loop))
    const r = row.getBoundingClientRect()
    const by = x < r.left + EDGE ? -7 : x > r.right - EDGE ? 7 : 0
    if (by) row.scrollLeft += by
    draw()
    if (on) frame = requestAnimationFrame(loop)
  }
  const move = (ev: PointerEvent): void => {
    if (ev.pointerId !== e.pointerId) return
    x = ev.clientX
    y = ev.clientY
    if (on) return tear()
    if (Math.abs(x - startX) < START && Math.abs(y - e.clientY) < START * 2) return
    on = true
    el.setPointerCapture(e.pointerId)
    el.style.zIndex = '2'
    el.style.transition = 'none'
    document.body.style.cursor = 'default'
    flushSync(o.onStart)
    frame = requestAnimationFrame(loop)
  }
  const key = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape' || !on) return
    ev.preventDefault()
    ev.stopPropagation()
    finish(false)
  }
  const up = (): void => finish(true)
  const cancel = (): void => finish(false)

  function finish(drop: boolean): void {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('blur', cancel)
    window.removeEventListener('keydown', key, true)
    if (!on) return
    on = false
    cancelAnimationFrame(frame)
    document.body.style.cursor = ''
    // Thả chuột sinh thêm một cú click: không tính.
    const eat = (ev: MouseEvent): void => ev.stopPropagation()
    window.addEventListener('click', eat, { capture: true, once: true })
    setTimeout(() => window.removeEventListener('click', eat, true), 0)

    if (torn) {
      for (const t of tabs()) t.style.transform = t.style.transition = t.style.zIndex = t.style.opacity = ''
      o.onEnd()
      if (drop) o.onTearDrop()
      else o.onTear(null)
      return
    }
    if (drop) draw()
    const { all, boxes, from } = layout()
    const target = drop && from >= 0 ? to : from
    const rest = from < 0 || target === from ? 0 : target > from ? boxes[target].left + boxes[target].width - boxes[from].width - boxes[from].left : boxes[target].left - boxes[from].left
    el.style.transition = SLIDE
    el.style.transform = `translateX(${rest}px)`
    if (!drop) all.forEach((t) => t !== el && (t.style.transform = ''))
    setTimeout(() => {
      // Đổi thứ tự thật và bỏ dịch chuyển trong cùng một khung hình: mắt không thấy nhảy.
      if (from >= 0 && target !== from) flushSync(() => o.onDrop(target))
      for (const t of tabs()) {
        t.style.transition = 'none'
        t.style.transform = ''
        t.style.zIndex = ''
      }
      void row.offsetWidth
      for (const t of tabs()) t.style.transition = ''
      o.onEnd()
    }, 175)
  }

  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('blur', cancel)
  window.addEventListener('keydown', key, true)
}
