import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useUi } from '../../store/ui'
import { suspendFit } from '../../terminals'

/** Nhịp chuyển động của Claude Desktop: nhanh lúc đầu, êm dần về cuối. Mọi cột và khung dùng chung. */
export const SLIDE_MS = 200
export const SLIDE_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'

/** Số cột đang trượt. Trong lúc đó terminal không tính lại số cột và chữ ngoài màn hình không phải xuống dòng lại (styles.css). */
let moving = 0
let release = 0
function setMoving(on: boolean): void {
  moving += on ? 1 : -1
  if (moving > 1 || (moving === 1 && !on)) return
  suspendFit(on)
  cancelAnimationFrame(release)
  if (on) return document.querySelectorAll('[data-chat-items], .md-body').forEach((el) => el.setAttribute('data-sliding', ''))
  // Xuống dòng lại phần khuất: mỗi khung hình một hội thoại, làm một lượt thì app khựng khi nhiều ô dài.
  const next = (): void => {
    document.querySelector('[data-sliding]')?.removeAttribute('data-sliding')
    if (document.querySelector('[data-sliding]')) release = requestAnimationFrame(next)
  }
  release = requestAnimationFrame(next)
}

/** Bắt đầu một chuyển động đổi độ rộng (terminal, trang web, chữ khuất tạm nghỉ); gọi kết quả khi xong. */
export function beginMotion(): () => void {
  let on = true
  setMoving(true)
  useUi.getState().modalOpened()
  return () => {
    if (!on) return
    on = false
    useUi.getState().modalClosed()
    setMoving(false)
  }
}

/** Đang có cột / khung trượt. */
export const isMoving = (): boolean => moving > 0

export const canMove = (): boolean => !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches

export interface Slide {
  /** Còn phải vẽ cột: đang mở, hoặc đang trượt đóng. */
  mounted: boolean
  /** Phần tử đổi độ rộng. */
  outer: RefObject<HTMLElement | null>
  /** Nội dung bên trong giữ nguyên độ rộng lúc trượt (không xuống dòng lại từng khung hình). Cột có độ rộng cố định thì khỏi gắn. */
  inner: RefObject<HTMLDivElement | null>
}

/**
 * Cột đóng / mở bằng cách trượt. Đổi `scene` cùng lúc với `open` (sang màn hình khác) thì hiện / ẩn ngay, không trượt. Bấm lại
 * giữa chừng thì quay đầu từ đúng chỗ đang đứng. Lúc trượt: terminal chưa tính lại số cột, trang web (view gốc đè lên HTML) ẩn.
 */
export function useSlide(open: boolean, scene = ''): Slide {
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  const outer = useRef<HTMLElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const last = useRef({ open, scene })
  const run = useRef<{ stop: () => void } | null>(null)

  useLayoutEffect(() => {
    const prev = last.current
    last.current = { open, scene }
    const el = outer.current
    if (prev.open === open || !el) return
    const from = run.current ? el.getBoundingClientRect().width : open ? 0 : el.offsetWidth
    run.current?.stop()
    if (prev.scene !== scene || !canMove() || getComputedStyle(el).position === 'absolute') {
      if (!open) setMounted(false)
      return
    }
    const full = el.offsetWidth
    const body = inner.current
    el.style.overflow = 'clip'
    if (body) body.style.width = `${full}px`
    const end = beginMotion()
    const anim = el.animate([{ width: `${from}px` }, { width: `${open ? full : 0}px` }], { duration: SLIDE_MS, easing: SLIDE_EASE, fill: 'both' })
    const stop = (): void => {
      run.current = null
      anim.onfinish = null
      anim.cancel()
      el.style.overflow = ''
      if (body) body.style.width = ''
      end()
    }
    run.current = { stop }
    anim.onfinish = () => {
      // Tháo cột trước khi bỏ hiệu ứng, không thì nó loé lên đủ rộng một khung hình.
      if (!open) flushSync(() => setMounted(false))
      stop()
    }
  }, [open, scene])

  useEffect(() => () => run.current?.stop(), [])
  return { mounted: open || mounted, outer, inner }
}
