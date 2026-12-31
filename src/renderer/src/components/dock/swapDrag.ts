import { flushSync } from 'react-dom'
import { canMove, SLIDE_EASE } from '../shell/useSlide'
import type { DragStart } from './tabDrag'

/** Kéo chừng này px mới coi là kéo, ít hơn là bấm. */
const START = 4
const MS = 170

export interface SwapDragOptions {
  /** Hai nửa xếp trên / dưới. */
  vertical?: boolean
  onStart: () => void
  onSwap: () => void
  /**
   * Hỏi mỗi lần chuột đi: true = thôi đổi chỗ, nơi gọi tự lo tiếp cú kéo. `inward` = đã đi bao nhiêu px về phía nửa kia, `past` =
   * con trỏ ra khỏi cặp ở phía đó bao nhiêu px (âm = còn ở trong).
   */
  onLeave?: (ev: PointerEvent, inward: number, past: number, started: boolean) => boolean
}

/**
 * Kéo một nửa của tab chia đôi (`side`) qua nửa kia để đổi chỗ. `box` chứa các phần tử `data-swap` (xem useSwapMotion). Nửa đang
 * kéo đi theo chuột trong phạm vi của cặp; quá giữa nửa kia thì nửa kia nhường chỗ, thả ra là đổi thật. Esc = bỏ.
 */
export function startSwapDrag(e: DragStart, box: HTMLElement, side: 0 | 1, o: SwapDragOptions): void {
  if (e.button !== 0 || (e.target as Element).closest('button')) return
  const part = (id: string | number): HTMLElement | null => box.querySelector<HTMLElement>(`:scope > [data-swap="${id}"]`)
  const [el, other, bar] = [part(side), part(side ? 0 : 1), part('bar')]
  if (!el || !other) return
  const size = (x: HTMLElement | null): number => (x ? (o.vertical ? x.offsetHeight : x.offsetWidth) : 0)
  const pos = (ev: { clientX: number; clientY: number }): number => (o.vertical ? ev.clientY : ev.clientX)
  const shift = (px: number): string => (px ? (o.vertical ? `translateY(${px}px)` : `translateX(${px}px)`) : '')
  const dir = side ? -1 : 1
  const start = pos(e)
  let on = false
  let swap = false

  const move = (ev: PointerEvent): void => {
    if (ev.pointerId !== e.pointerId) return
    if (!on && Math.abs(ev.clientX - e.clientX) < START && Math.abs(ev.clientY - e.clientY) < START) return
    const inward = (pos(ev) - start) * dir
    const r = box.getBoundingClientRect()
    const past = side ? (o.vertical ? r.top : r.left) - pos(ev) : pos(ev) - (o.vertical ? r.bottom : r.right)
    if (o.onLeave?.(ev, inward, past, on)) return finish(false, true)
    if (!on) {
      on = true
      el.setPointerCapture(e.pointerId)
      for (const x of [el, other, bar]) for (const a of x?.getAnimations() ?? []) if (a.id === 'swap') a.cancel()
      flushSync(o.onStart)
      el.style.zIndex = '3'
      other.style.zIndex = '2'
      if (bar) bar.style.zIndex = '1'
      el.style.cursor = 'grabbing'
      for (const x of [other, bar]) if (x && canMove()) x.style.transition = `transform ${MS}ms ${SLIDE_EASE}`
    }
    const gap = size(bar)
    el.style.transform = shift(Math.max(0, Math.min(inward, size(other) + gap)) * dir)
    // Mép đi trước đã qua giữa nửa kia.
    swap = inward > size(other) / 2
    other.style.transform = swap ? shift(-dir * (size(el) + gap)) : ''
    if (bar) bar.style.transform = swap ? shift(dir * (size(other) - size(el))) : ''
  }
  const key = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape' || !on) return
    ev.preventDefault()
    ev.stopPropagation()
    finish(false)
  }
  const up = (): void => finish(true)
  const cancel = (): void => finish(false)

  function finish(drop: boolean, leaving = false): void {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('blur', cancel)
    window.removeEventListener('keydown', key, true)
    if (!on) return
    on = false
    if (el!.hasPointerCapture(e.pointerId)) el!.releasePointerCapture(e.pointerId)
    if (!leaving) {
      // Thả chuột sinh thêm một cú click: không tính.
      const eat = (ev: MouseEvent): void => ev.stopPropagation()
      window.addEventListener('click', eat, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', eat, true), 0)
    }
    // Đổi thật: useSwapMotion đọc chỗ đang đứng rồi trượt nốt từ đó. Không đổi thì về chỗ cũ.
    if (drop && swap) flushSync(o.onSwap)
    else if (canMove())
      for (const x of [el, other, bar]) {
        const at = x && getComputedStyle(x)
        if (at && at.transform !== 'none') x.animate([{ transform: at.transform, zIndex: at.zIndex }, { transform: 'none', zIndex: at.zIndex }], { id: 'swap', duration: MS, easing: SLIDE_EASE })
      }
    for (const x of [el, other, bar]) if (x) x.style.transition = x.style.transform = x.style.zIndex = x.style.cursor = ''
  }

  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('blur', cancel)
  window.addEventListener('keydown', key, true)
}
