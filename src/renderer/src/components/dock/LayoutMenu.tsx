import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../i18n'
import { popOut, useDock } from '../../store/dock'
import { useKeyLabel, useKeyTip } from '../../store/hotkeys'
import { useUi } from '../../store/ui'
import { Icon, type IconName } from '../Icon'

/** Rê chuột chừng này thì menu mở; rời cả nút lẫn menu chừng này thì đóng. */
const OPEN_MS = 220
const CLOSE_MS = 180

/** Nút phóng to khung bên, như Claude Desktop: bấm = phóng to / thu nhỏ, rê chuột (hoặc phím ↓) = menu có thêm "Mở trong cửa sổ mới". */
export function LayoutButton({ wsId, active, expanded }: { wsId: string; active: string | null; expanded: boolean }): React.JSX.Element {
  const t = useT()
  const keyTip = useKeyTip()
  const btn = useRef<HTMLButtonElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** `keys`: mở bằng bàn phím, con trỏ vào menu. */
  const [open, setOpen] = useState<{ keys: boolean } | null>(null)
  const later = (ms: number, fn: () => void): void => {
    clearTimeout(timer.current)
    timer.current = setTimeout(fn, ms)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  const close = (): void => {
    clearTimeout(timer.current)
    setOpen(null)
  }
  const label = keyTip(expanded ? t('dock.collapse') : t('dock.expand'), 'expandPane')
  const toggle = (): void => {
    close()
    useDock.getState().setExpanded(!expanded)
  }
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!open}
        onPointerEnter={(e) => e.pointerType === 'mouse' && !e.buttons && later(OPEN_MS, () => setOpen((o) => o ?? { keys: false }))}
        onPointerLeave={() => later(CLOSE_MS, () => setOpen(null))}
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown') return
          e.preventDefault()
          e.stopPropagation()
          setOpen({ keys: true })
        }}
        className={`no-drag grid h-6 w-6 shrink-0 place-items-center rounded-md hover:bg-panel-3 hover:text-fg ${open ? 'bg-panel-3 text-fg' : 'text-muted'}`}
      >
        <Icon name={expanded ? 'unfocus' : 'focus'} size="m" />
      </button>
      {open && (
        <Menu
          anchor={btn.current!}
          expanded={expanded}
          keys={open.keys}
          onToggle={toggle}
          onPopOut={
            active
              ? () => {
                  const box = btn.current!.closest('[data-dock]')!.getBoundingClientRect()
                  close()
                  popOut(wsId, active, box)
                }
              : null
          }
          onEnter={() => clearTimeout(timer.current)}
          onLeave={() => !open.keys && later(CLOSE_MS, () => setOpen(null))}
          onClose={(refocus) => {
            close()
            if (refocus) btn.current?.focus()
          }}
        />
      )}
    </>
  )
}

function Menu({
  anchor,
  expanded,
  keys,
  onToggle,
  onPopOut,
  onEnter,
  onLeave,
  onClose
}: {
  anchor: HTMLElement
  expanded: boolean
  keys: boolean
  onToggle: () => void
  onPopOut: (() => void) | null
  onEnter: () => void
  onLeave: () => void
  onClose: (refocus?: boolean) => void
}): React.JSX.Element {
  const t = useT()
  const keyLabel = useKeyLabel()
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const el = box.current!
    const r = anchor.getBoundingClientRect()
    const top = r.bottom + 4
    setPos({ left: Math.max(4, Math.min(r.right - el.offsetWidth, window.innerWidth - el.offsetWidth - 4)), top: top + el.offsetHeight > window.innerHeight - 4 ? r.top - 4 - el.offsetHeight : top })
    // Trang web là view gốc nằm đè lên HTML: thay bằng ảnh trong lúc menu mở.
    const ui = useUi.getState()
    ui.modalOpened()
    if (keys) el.querySelector('button')?.focus()
    return () => ui.modalClosed()
  }, [anchor, keys])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      onClose(keys)
    }
    const onDown = (e: PointerEvent): void => {
      if (!box.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onDown, true)
    }
  })

  return createPortal(
    <div
      ref={box}
      role="menu"
      aria-label={t('dock.toggle')}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      onKeyDown={(e) => {
        const step = /^Arrow(Right|Down)$/.test(e.key) ? 1 : /^Arrow(Left|Up)$/.test(e.key) ? -1 : 0
        if (!step) return
        e.preventDefault()
        const all = [...box.current!.querySelectorAll('button')]
        all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length].focus()
      }}
      className="no-drag pop-in fixed z-[81] min-w-[196px] rounded-xl border border-line-2 bg-pop p-1.5 text-[13px] shadow-pop"
      style={pos ?? { left: -9999, top: -9999 }}
    >
      {onPopOut && (
        <button type="button" role="menuitem" onClick={onPopOut} className="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-fg outline-none hover:bg-panel-3 focus-visible:bg-panel-3">
          <Icon name="popout" />
          <span className="flex-1">{t('dock.popOut')}</span>
        </button>
      )}
      <button type="button" role="menuitem" onClick={onToggle} className="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-fg outline-none hover:bg-panel-3 focus-visible:bg-panel-3">
        <Icon name={expanded ? 'unfocus' : 'focus'} />
        <span className="flex-1">{t(expanded ? 'dock.collapse' : 'dock.expand')}</span>
        <span className="text-[12px] text-dim">{keyLabel('expandPane')}</span>
      </button>
    </div>,
    document.body
  )
}
