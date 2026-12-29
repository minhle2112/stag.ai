import { useLayoutEffect, useRef } from 'react'
import { ultracodeParts } from './workflow'

/** Chữ thường, từ khoá "ultracode" sáng tím như trong CLI. */
export function UltraText({ text }: { text: string }): React.JSX.Element {
  return (
    <>
      {ultracodeParts(text).map((p, i) =>
        p.hit ? (
          <span key={i} data-ultra className="ultra-word">
            {p.text}
          </span>
        ) : (
          p.text
        )
      )}
    </>
  )
}

/**
 * Lớp chữ phủ lên ô soạn khi có từ khoá: textarea không tô màu từng chữ được, nên chữ của nó trong suốt (con trỏ, vùng chọn vẫn
 * của nó) và lớp này vẽ cùng chữ, cùng chỗ. Đi theo bề rộng (trừ thanh cuộn) và vị trí cuộn của textarea.
 */
export function UltraLayer({ text, area }: { text: string; area: React.RefObject<HTMLTextAreaElement | null> }): React.JSX.Element {
  const layer = useRef<HTMLDivElement>(null)
  const sync = (): void => {
    if (!layer.current || !area.current) return
    layer.current.style.width = `${area.current.clientWidth}px`
    layer.current.style.height = `${area.current.clientHeight}px`
    layer.current.scrollTop = area.current.scrollTop
  }
  useLayoutEffect(sync, [text])
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    el.addEventListener('scroll', sync)
    return () => {
      ro.disconnect()
      el.removeEventListener('scroll', sync)
    }
  }, [])
  return (
    <div ref={layer} aria-hidden className="pointer-events-none absolute top-0 left-0 overflow-hidden px-1 py-[6px] text-[13px] leading-[1.5] break-words whitespace-pre-wrap text-fg">
      <UltraText text={text} />
      {/* Dòng trống cuối cùng vẫn chiếm chỗ như trong textarea. */}
      {'\u200b'}
    </div>
  )
}
