import { useEffect, useRef, useState } from 'react'
import { useChatUi, VIEW_MODES, type ChatViewMode } from '../../store/chatUi'
import { useUi } from '../../store/ui'
import { Popover } from '../canvas/frame'
import { useKeyTip } from '../../store/hotkeys'
import { Icon } from '../Icon'
import { useT } from '../../i18n'

const LABEL = { normal: 'chatView.mode.normal', thinking: 'chatView.mode.thinking', verbose: 'chatView.mode.verbose' } as const
const HINT = { normal: 'chatView.mode.normalHint', thinking: 'chatView.mode.thinkingHint', verbose: 'chatView.mode.verboseHint' } as const

/** Hiện tên kiểu xem chừng này sau khi đổi (Ctrl+O không mở menu nên cần chỗ báo đang ở kiểu nào). */
const FLASH_MS = 1600

/** Nút lặng ở góc trên phải hội thoại: chọn kiểu xem Thường / Suy nghĩ / Chi tiết. */
export function ViewModeMenu({ mode, className }: { mode: ChatViewMode; className: string }): React.JSX.Element {
  const t = useT()
  const btn = useRef<HTMLButtonElement>(null)
  // Khung giữ menu = khung của ô, để không rơi lên pane trình duyệt bên cạnh.
  const [bounds, setBounds] = useState<DOMRect | null>(null)
  const [flash, setFlash] = useState(false)
  const first = useRef(true)

  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    setFlash(true)
    const timer = setTimeout(() => setFlash(false), FLASH_MS)
    return () => clearTimeout(timer)
  }, [mode])

  const keyTip = useKeyTip()
  const tip = keyTip(t('chatView.mode.tip', { mode: t(LABEL[mode]) }), 'viewMode')
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-haspopup="menu"
        aria-expanded={!!bounds}
        aria-label={tip}
        data-tip={tip}
        onClick={() => setBounds(btn.current?.closest('[data-chat-list]')?.getBoundingClientRect() ?? null)}
        className={`absolute top-1.5 ${className} z-10 inline-flex h-6 min-w-6 items-center justify-center gap-1 rounded-md px-1 text-[11px] transition-opacity hover:bg-panel-3 hover:text-fg hover:opacity-100 focus-visible:opacity-100 ${
          flash || bounds ? 'bg-panel-3 text-fg' : `bg-panel ${mode === 'normal' ? 'text-dim opacity-60' : 'text-muted'}`
        }`}
      >
        <Icon name="eye" size={14} />
        {flash && <span className="pr-0.5">{t(LABEL[mode])}</span>}
      </button>
      {bounds && (
        <Popover anchor={btn.current} bounds={bounds} onClose={() => setBounds(null)}>
          <Menu mode={mode} onClose={() => setBounds(null)} />
        </Popover>
      )}
    </>
  )
}

function Menu({ mode, onClose }: { mode: ChatViewMode; onClose: () => void }): React.JSX.Element {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  // Như các menu khác: trang web là view gốc nằm trên HTML nên ẩn đi trong lúc menu mở; đóng thì trả con trỏ về chỗ cũ.
  useEffect(() => {
    const ui = useUi.getState()
    const before = document.activeElement as HTMLElement | null
    ui.modalOpened()
    box.current?.querySelector<HTMLElement>('[aria-checked=true]')?.focus({ preventScroll: true })
    return () => {
      ui.modalClosed()
      before?.focus?.({ preventScroll: true })
    }
  }, [])
  return (
    <div
      ref={box}
      role="menu"
      aria-label={t('chatView.mode.title')}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const all = [...e.currentTarget.querySelectorAll('button')]
        all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length].focus()
      }}
      className="w-[250px] max-w-[calc(100vw-16px)] rounded-xl border border-line-2 bg-pop p-1.5 text-[13px] shadow-pop"
    >
      {VIEW_MODES.map((m) => (
        <button
          key={m}
          type="button"
          role="menuitemradio"
          aria-checked={m === mode}
          onClick={() => {
            useChatUi.getState().setViewMode(m)
            onClose()
          }}
          className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-panel-3 focus-visible:bg-panel-3"
        >
          <span className="mt-[3px] w-3.5 shrink-0 text-accent">{m === mode && <Icon name="check" size={13} />}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-fg">{t(LABEL[m])}</span>
            <span className="block text-[11px] text-dim">{t(HINT[m])}</span>
          </span>
        </button>
      ))}
    </div>
  )
}
