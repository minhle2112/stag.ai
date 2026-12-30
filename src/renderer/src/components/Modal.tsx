import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useUi } from '../store/ui'
import { Icon, type IconName } from './Icon'
import { useT } from '../i18n'

interface Props {
  title: ReactNode
  children: ReactNode
  footer?: ReactNode
  onClose?: () => void
  width?: string
  /** Icon trước tiêu đề. */
  icon?: IconName
  /** Viền + tiêu đề hổ phách (agent cần bạn quyết) hoặc teal (agent xin làm việc trên app). */
  tone?: 'wait' | 'accent'
  /** Cửa sổ lớn cao cố định (Cài đặt): nội dung tự chia cột và tự cuộn, không có lề sẵn. */
  tall?: boolean
}

/** Hộp thoại đang mở, theo thứ tự mở (Esc chỉ đóng cái trên cùng). */
const openModals: object[] = []

/** Hộp thoại giữa màn hình (bản thiết kế "Xưởng"): đầu 44px có nút đóng, thân cuộn được, chân nền sâu hơn. */
export function Modal({ title, children, footer, onClose, width = 'w-[560px]', icon, tone, tall }: Props): React.JSX.Element {
  const t = useT()
  useEffect(() => {
    const ui = useUi.getState()
    ui.modalOpened()
    return () => ui.modalClosed()
  }, [])

  // Esc đóng hộp thoại trên cùng (hộp thoại chồng nhau: chỉ cái mở sau cùng). Phần tử bên trong đã tự xử lý Esc
  // (danh sách gợi ý, đang gõ tiếng Việt) thì thôi.
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const me = {}
    openModals.push(me)
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || openModals[openModals.length - 1] !== me || !closeRef.current) return
      e.preventDefault()
      closeRef.current()
    }
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
      openModals.splice(openModals.indexOf(me), 1)
    }
  }, [])

  // Bấm ra ngoài thì đóng, trừ khi có chữ đang gõ dở: rung nhẹ để biết là chưa đóng.
  const box = useRef<HTMLDivElement>(null)
  const typed = useRef(new Set<HTMLInputElement | HTMLTextAreaElement>())
  const outside = (e: React.MouseEvent): void => {
    // Nền không lấy con trỏ: đóng xong nó về đúng chỗ trước đó.
    e.preventDefault()
    if (!onClose) return
    // Cửa sổ Cài đặt lưu ngay từng ô: chỉ tính ô còn chờ bấm Lưu (`data-draft`).
    const draft = tall ? !!box.current?.querySelector('[data-draft]') : [...typed.current].some((el) => el.isConnected && el.value.trim())
    if (!draft) return onClose()
    box.current?.animate([0, -7, 6, -4, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })), 280)
  }

  // Gắn vào body: hộp thoại mở từ trong một ô canvas (vd. đổi tên) nằm dưới phần tử có transform, "fixed" sẽ bám theo ô.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim" onMouseDown={outside}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        className={`${width} flex max-w-[94vw] flex-col overflow-hidden border bg-panel shadow-modal ${tall ? 'no-drag h-[800px] max-h-[88vh] rounded-[14px]' : 'max-h-[84vh] rounded-[10px]'} ${
          tone === 'wait' ? 'border-wait/60' : tone === 'accent' ? 'border-accent/40' : 'border-line-2'
        }`}
        onMouseDown={(e) => e.stopPropagation()}
        onInput={(e) => {
          const el = e.target
          if ((el instanceof HTMLInputElement && !['checkbox', 'radio', 'range'].includes(el.type)) || el instanceof HTMLTextAreaElement) typed.current.add(el)
        }}
      >
        <div
          className={`flex min-h-11 shrink-0 items-center gap-2 border-b border-line py-2.5 pr-3 pl-3.5 text-[14px] font-semibold ${
            tone === 'wait' ? 'text-wait' : tone === 'accent' ? 'text-accent' : ''
          }`}
        >
          {icon && <Icon name={icon} />}
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              data-tip={t('agents.modal.closeTip')}
              aria-label={t('common.close')}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-muted hover:bg-panel-3 hover:text-fg"
            >
              <Icon name="x" />
            </button>
          )}
        </div>
        <div className={tall ? 'flex min-h-0 flex-1' : 'min-h-0 overflow-y-auto p-3.5 select-text'}>{children}</div>
        {footer && <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-bg px-3.5 py-2.5">{footer}</div>}
      </div>
    </div>,
    document.body
  )
}

type ButtonVariant = 'default' | 'ghost' | 'danger'

/**
 * Nút: chính (teal, `primary`), phụ (mặc định), mờ (`variant="ghost"`), nguy hiểm (`variant="danger"`;
 * kèm `primary` = nền đỏ đặc cho hành động huỷ bỏ dữ liệu).
 */
export function Button({
  children,
  onClick,
  primary,
  disabled,
  variant = 'default',
  small
}: {
  children: ReactNode
  onClick?: () => void
  primary?: boolean
  disabled?: boolean
  variant?: ButtonVariant
  small?: boolean
}): React.JSX.Element {
  const tone =
    variant === 'danger'
      ? primary
        ? 'border-danger bg-danger font-semibold text-danger-on hover:brightness-110'
        : 'border-transparent bg-transparent text-danger hover:bg-danger/12'
      : primary
        ? 'border-accent bg-accent font-semibold text-accent-on hover:brightness-110'
        : variant === 'ghost'
          ? 'border-transparent bg-transparent text-muted hover:bg-panel-3 hover:text-fg'
          : 'border-line-2 bg-panel-2 font-medium text-fg hover:border-line-3 hover:bg-panel-3'
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border whitespace-nowrap disabled:opacity-40 ${small ? 'h-[22px] px-2 text-[12px]' : 'h-7 px-3 text-[12.5px]'} ${tone}`}
    >
      {children}
    </button>
  )
}
