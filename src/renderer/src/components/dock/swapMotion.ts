import { useLayoutEffect, useRef, type RefObject } from 'react'
import { canMove, SLIDE_EASE } from '../shell/useSlide'

/** Hai nửa đi hết bề ngang của nhau, xa hơn cột trượt: dài hơn một chút cho mắt kịp theo. */
const SWAP_MS = 280

/**
 * Đổi chỗ hai nửa của tab chia đôi: chúng trượt qua nhau tới chỗ mới, nửa đang chọn đi ở trên. Gắn vào khung chứa các phần tử có
 * `data-swap`: "0" / "1" = nửa đang đứng trước / sau, "bar" = vạch ngăn. `flip` đổi (xem slotOf) khi vẫn chia đôi là vừa đổi chỗ.
 * Mỗi nửa giữ độ rộng của nó nên chỗ cũ tính được từ chỗ mới. Bấm lại giữa chừng thì quay đầu từ đúng chỗ đang đứng.
 */
export function useSwapMotion(box: RefObject<HTMLElement | null>, flip: boolean, split: boolean, vertical = false): void {
  const last = useRef({ flip, split })
  useLayoutEffect(() => {
    const prev = last.current
    last.current = { flip, split }
    if (!prev.split || !split || prev.flip === flip || !box.current || !canMove()) return
    const part = (id: string): HTMLElement | null => box.current!.querySelector<HTMLElement>(`:scope > [data-swap="${id}"]`)
    const size = (el: HTMLElement | null): number => (el ? (vertical ? el.offsetHeight : el.offsetWidth) : 0)
    const [first, second, bar] = [part('0'), part('1'), part('bar')]
    const slide = (el: HTMLElement | null, from: number, z: number): void => {
      if (!el) return
      const now = new DOMMatrixReadOnly(getComputedStyle(el).transform)
      for (const a of el.getAnimations()) if (a.id === 'swap') a.cancel()
      const at = from + (vertical ? now.m42 : now.m41)
      const frame = (px: number): Keyframe => ({ transform: vertical ? `translateY(${px}px)` : `translateX(${px}px)`, zIndex: z })
      el.animate([frame(at), frame(0)], { id: 'swap', duration: SWAP_MS, easing: SLIDE_EASE })
    }
    const top = second?.hasAttribute('data-on') ? 1 : 0
    slide(first, size(second) + size(bar), top ? 2 : 3)
    slide(second, -size(first) - size(bar), top ? 3 : 2)
    slide(bar, size(second) - size(first), 1)
  }, [box, flip, split, vertical])
}
