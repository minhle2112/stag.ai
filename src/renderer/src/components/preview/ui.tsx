// Mảnh giao diện dùng chung: màu và ô chữ tắt của agent, nút nhỏ.
import { initials } from '@shared/text'

/**
 * Màu riêng cho từng agent: không trùng màu trạng thái của app (teal = thao tác / nháp, xanh lá = đang
 * chạy / đã sửa, hổ phách = cần bạn, đỏ = lỗi, xanh dương = thay đổi). Chọn theo tên nên mỗi agent luôn một màu.
 */
const PALETTE = ['#9aa7ff', '#c79bff', '#ff8fb4', '#e3b38a', '#d6a6d0', '#a9b7c9', '#b8c4ff', '#e7a3a3']

export function productColor(name: string): string {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
}

/** Ô chữ tắt có màu của agent (2 ký tự). */
export function ProductAvatar({ name, small }: { name: string; small?: boolean }): React.JSX.Element {
  const c = productColor(name)
  const size = small ? 15 : 18
  return (
    <span
      aria-hidden
      title={name}
      className="inline-grid shrink-0 place-items-center font-bold tracking-[0.02em]"
      style={{
        width: size,
        height: size,
        borderRadius: small ? 4 : 5,
        fontSize: small ? 8 : 9,
        // Tối: đúng màu agent; sáng: pha với màu chữ (--avatar-ink trong styles.css) để đọc được trên nền pastel.
        color: `color-mix(in srgb, ${c} var(--avatar-ink), var(--color-fg))`,
        background: `color-mix(in srgb, ${c} 18%, transparent)`,
        border: `1px solid color-mix(in srgb, ${c} 35%, transparent)`
      }}
    >
      {initials(name)}
    </span>
  )
}

export const BTN = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-[7px] border border-line-2 bg-panel px-2.5 py-1 text-[12px] text-fg hover:bg-panel-2 disabled:opacity-45'
export const BTN_PRI = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-[7px] border border-accent bg-accent px-2.5 py-1 text-[12px] font-semibold text-accent-on hover:brightness-110 disabled:opacity-45'
export const BTN_GHOST = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-[7px] px-2 py-1 text-[12px] text-muted hover:bg-panel-2 hover:text-fg'
