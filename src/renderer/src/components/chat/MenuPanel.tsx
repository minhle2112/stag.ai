import { useLayoutEffect, useRef, type ReactNode } from 'react'

/**
 * Khung menu nổi ngay trên ô soạn tin, nằm TRONG ô chat (như bảng @ cửa sổ): không bao giờ rơi lên pane trình duyệt (view
 * gốc đè lên HTML) và phóng cùng cỡ chữ của ô. Cao tối đa tới mép trên của ô, phần thừa thì cuộn.
 */
export function MenuPanel({ className = '', children }: { className?: string; children: ReactNode }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  // Không có danh sách phụ thuộc: ô nhập cao lên / danh sách đổi thì chỗ trống cũng đổi. Ghi thẳng style nên không vẽ lại.
  useLayoutEffect(() => {
    const el = ref.current
    const cell = el?.closest('[data-cell-body]')
    if (!el?.offsetParent || !cell) return
    // Ô chat có thể đang `zoom`: số đo trên màn hình phải chia lại về px của ô.
    const zoom = el.currentCSSZoom || 1
    const room = (el.offsetParent.getBoundingClientRect().top - cell.getBoundingClientRect().top) / zoom - 12
    el.style.maxHeight = `${Math.max(96, Math.min(360, room))}px`
  })
  return (
    <div
      ref={ref}
      // Giữ con trỏ ở ô nhập (hoặc ở menu) khi bấm vào dòng / thanh cuộn.
      onMouseDown={(e) => e.preventDefault()}
      className={`absolute bottom-full left-0 z-30 mb-1.5 max-w-full overflow-x-hidden overflow-y-auto rounded-[12px] border border-line-2 bg-panel shadow-card ${className}`}
    >
      {children}
    </div>
  )
}
