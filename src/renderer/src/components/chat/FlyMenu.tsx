import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useUi } from '../../store/ui'
import { Icon } from '../Icon'
import { isImeKey } from './chatLogic'
import { FLY_START, flyKey, flyOpen, flyPanels, headingTo, placeFly, type FlyItem, type FlyPanel, type FlyState, type Pt } from './flyLogic'

/** Đang rê chéo sang menu con mà dừng lại ở mục khác chừng này ms thì mới đổi sang mục đó. */
const HOVER_MS = 100
/** Hướng chuột tính từ vị trí vài lần nhích trước (một lần nhích chỉ 1-2px, hướng quá nhiễu). */
const TRAIL = 4

/**
 * Menu nhiều tầng trên ô soạn tin, kiểu Claude Desktop: menu con bung bên phải mục đang chỉ. Tầng gốc nằm trong ô chat. Menu
 * con ở lớp trên cùng của cửa sổ (`popover`) nên ô hẹp mấy cũng bung ra ngoài ô được, mà vẫn là con của ô trong DOM: phóng cùng
 * cỡ chữ, focus không rời menu. Hai cách dùng: `keyRef` có = con trỏ vẫn ở ô nhập, ô nhập đưa phím vào (menu `/`);
 * không có = menu tự giữ focus (nút "+").
 */
export function FlyMenu({
  root,
  label,
  id,
  openAt,
  keyRef,
  onActive,
  onClose
}: {
  root: FlyPanel
  label: string
  /** Tiền tố id của từng dòng (cho aria-activedescendant). */
  id: string
  /** Sáng sẵn mục đang dùng khi mở bằng phím tắt. */
  openAt?: boolean
  keyRef?: RefObject<((e: React.KeyboardEvent) => boolean) | null>
  onActive?: (rowId: string | undefined) => void
  /** true = trả con trỏ về ô nhập; false = người dùng đã bấm chỗ khác. */
  onClose: (refocus: boolean) => void
}): React.JSX.Element {
  const [state, setState] = useState<FlyState>(() => {
    const cur = openAt ? root.sections.flatMap((s) => s.items).find((i) => i.checked) : undefined
    return cur ? { open: [], sel: [cur.id] } : FLY_START
  })
  /** Menu con đã ra ngoài ô chat: có thể nằm trên pane trình duyệt. */
  const [outside, setOutside] = useState(false)
  const [, replace] = useState(0)
  const wrap = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** Vài vị trí chuột gần nhất, cũ → mới. */
  const trail = useRef<Pt[]>([])
  const panels = flyPanels(root, state)
  const level = panels.length - 1
  const rowId = (k: number, item: string): string => `${id}-${k}-${item}`
  const active = state.sel[level] ? rowId(level, state.sel[level]) : undefined

  const pick = (it: FlyItem): void => {
    onClose(true)
    it.onPick?.()
  }
  const onKey = (e: React.KeyboardEvent): boolean => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || isImeKey({ isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode })) return false
    const r = flyKey(root, state, e.key === ' ' && !keyRef ? 'Enter' : e.key, !!keyRef)
    if (!r) return false
    e.preventDefault()
    e.stopPropagation()
    clearTimeout(timer.current)
    if ('state' in r) setState(r.state)
    else if ('pick' in r) pick(r.pick)
    else onClose(true)
    return true
  }
  useEffect(() => {
    if (!keyRef) return
    keyRef.current = onKey
    return () => {
      keyRef.current = null
    }
  })
  useEffect(() => onActive?.(active), [active, onActive])
  useEffect(() => {
    if (!keyRef) wrap.current?.focus({ preventScroll: true })
    return () => clearTimeout(timer.current)
  }, [keyRef])
  useEffect(() => {
    wrap.current?.querySelector(`[data-level="${level}"] [data-sel="true"]`)?.scrollIntoView({ block: 'nearest' })
  }, [level, active])

  const hover = (k: number, it: FlyItem, to: Pt): void => {
    clearTimeout(timer.current)
    const from = trail.current[0]
    trail.current = [...trail.current.slice(1 - TRAIL), to]
    if (state.sel[k] === it.id && (state.open[k] === it.id || !it.sub)) return
    const go = (): void => setState((s) => flyOpen(root, s, k, it.id, false))
    // Menu con đang bung và chuột đang hướng tới nó: giữ, kẻo rê chéo là mất. Mọi hướng khác: đổi ngay.
    const sub = state.open.length > k ? wrap.current?.querySelector(`[data-level="${k + 1}"]`)?.getBoundingClientRect() : undefined
    if (sub && from && headingTo(from, to, sub)) timer.current = setTimeout(go, HOVER_MS)
    else go()
  }

  // View trình duyệt là view gốc, luôn đè lên HTML: báo như một hộp thoại để nó nhường chỗ (để lại ảnh trang).
  useEffect(() => {
    if (!outside) return
    const { modalOpened, modalClosed } = useUi.getState()
    modalOpened()
    return modalClosed
  }, [outside])
  useEffect(() => {
    const again = (): void => replace((n) => n + 1)
    window.addEventListener('resize', again)
    return () => window.removeEventListener('resize', again)
  }, [])

  // Không có danh sách phụ thuộc: ô nhập cao lên / tầng mới thì chỗ cũng đổi. Ghi thẳng style nên không vẽ lại.
  useLayoutEffect(() => {
    const box = wrap.current?.offsetParent
    const cell = wrap.current?.closest('[data-cell-body]')
    if (!box || !cell) return
    const zoom = wrap.current!.currentCSSZoom || 1
    const c = cell.getBoundingClientRect()
    const b = box.getBoundingClientRect()
    // Rộng: cả cửa sổ. Đáy: đáy ô chat, để menu con không che thanh trạng thái.
    const W = window.innerWidth / zoom
    const H = c.bottom / zoom
    const oy = (b.top - c.top) / zoom
    const els = [...wrap.current!.querySelectorAll<HTMLElement>('[data-level]')]
    els.forEach((el) => {
      const k = Number(el.dataset.level)
      if (!k) {
        // Tầng gốc đứng trên ô nhập.
        el.style.left = '0px'
        el.style.bottom = 'calc(100% + 6px)'
        el.style.maxHeight = `${Math.max(96, Math.min(440, oy - 14))}px`
        return
      }
      if (!el.matches(':popover-open')) el.showPopover()
      el.style.maxHeight = `${Math.max(96, Math.min(440, H - 12))}px`
      const row = els.find((x) => Number(x.dataset.level) === k - 1)?.querySelector<HTMLElement>(`[data-open="true"]`)
      if (!row) return
      const parent = row.closest<HTMLElement>('[data-level]')!.getBoundingClientRect()
      const at = placeFly({ left: parent.left / zoom, right: parent.right / zoom, top: row.getBoundingClientRect().top / zoom, w: el.offsetWidth, h: el.offsetHeight, W, H })
      el.style.left = `${at.left}px`
      el.style.top = `${at.top}px`
      if (!outside && (at.left * zoom < c.left || (at.left + el.offsetWidth) * zoom > c.right || at.top * zoom < c.top)) setOutside(true)
    })
  })

  return (
    <div
      ref={wrap}
      role="menu"
      aria-label={label}
      aria-activedescendant={keyRef ? undefined : active}
      tabIndex={-1}
      onKeyDown={keyRef ? undefined : onKey}
      onBlur={(e) => {
        if (!keyRef && !e.currentTarget.contains(e.relatedTarget)) onClose(false)
      }}
      // Giữ con trỏ ở ô nhập (hoặc ở menu) khi bấm vào dòng / thanh cuộn.
      onMouseDown={(e) => e.preventDefault()}
      className="absolute inset-x-0 top-0 z-30 h-0 text-[13px] outline-none!"
    >
      {panels.map((p, k) => {
        const parent = k ? panels[k - 1].sections.flatMap((s) => s.items).find((i) => i.id === state.open[k - 1]) : undefined
        return (
          <div
            // Mục khác cùng tầng mở menu khác: phần tử mới, không giữ vị trí cuộn cũ.
            key={`${k}:${p.id}`}
            data-level={k}
            popover={k ? 'manual' : undefined}
            role={k ? 'menu' : undefined}
            aria-label={parent?.label}
            onMouseEnter={() => clearTimeout(timer.current)}
            style={{ width: p.width ?? 250 }}
            // `no-drag`: menu con có thể nằm trên thanh tiêu đề cửa sổ.
            className={`overflow-x-hidden overflow-y-auto rounded-[14px] border border-line-2 bg-pop p-1.5 text-fg shadow-pop ${k ? 'no-drag fixed inset-auto m-0' : 'absolute max-w-full'}`}
          >
            {p.sections.map((s, si) => (
              <div key={s.id} role="group" aria-label={s.title} className={si ? 'mt-1.5 border-t border-line pt-1.5' : ''}>
                {s.title && <div className="px-2 py-1 text-[12px] font-semibold text-muted">{s.title}</div>}
                {s.items.map((it) => {
                  const on = state.sel[k] === it.id
                  return (
                    <button
                      key={it.id}
                      id={rowId(k, it.id)}
                      type="button"
                      role={it.checked === undefined ? 'menuitem' : 'menuitemradio'}
                      aria-checked={it.checked}
                      aria-haspopup={it.sub ? 'menu' : undefined}
                      aria-expanded={it.sub ? state.open[k] === it.id : undefined}
                      tabIndex={-1}
                      data-sel={on}
                      data-open={state.open[k] === it.id}
                      data-tip={it.tip}
                      onMouseMove={(e) => hover(k, it, { x: e.clientX, y: e.clientY })}
                      onClick={() => (it.sub ? setState(flyOpen(root, state, k, it.id, false)) : pick(it))}
                      className={`flex min-h-7 w-full items-center gap-2.5 rounded-lg px-2 py-1 text-left ${it.muted ? 'text-muted' : 'text-fg'} ${on ? 'bg-panel-3' : ''}`}
                    >
                      {it.icon && <Icon name={it.icon} size={16} className="text-muted" />}
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="min-w-0 truncate">{it.label}</span>
                          {it.badge && <span className="shrink-0 rounded-full bg-panel-3 px-1.5 text-[11px] text-muted">{it.badge}</span>}
                        </span>
                        {it.hint && <span className="block text-[12px] leading-[1.4] text-muted">{it.hint}</span>}
                      </span>
                      {(it.value || it.keys) && <span className="max-w-[45%] shrink-0 truncate text-[12px] text-muted">{it.value || it.keys}</span>}
                      {it.checked ? <Icon name="check" size={16} className="text-accent" /> : it.num !== undefined && <span className="shrink-0 text-[12px] text-muted">{it.num}</span>}
                      {it.sub && <Icon name="cr" size={14} className="text-muted" />}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
        )
      })}
    </div>
  )
}
