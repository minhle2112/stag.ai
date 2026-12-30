import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { computerToolsOn } from '@shared/settings'
import { useT } from '../../i18n'
import { useBrowser } from '../../store/browser'
import { PANE } from '../../paneWindow'
import { closePane, closePanes, dropTab, goBack, keepTab, movePane, openPane, openType, popOut } from '../../store/dock'
import { useKeyLabel } from '../../store/hotkeys'
import { useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { Popover } from '../canvas/frame'
import { Icon, type IconName } from '../Icon'
import { RenameAgentDialog } from '../RenameAgentDialog'
import { IconButton } from '../shell/IconButton'
import { SLIDE_EASE, SLIDE_MS } from '../shell/useSlide'
import { PANE_TYPES } from './paneTypes'
import { startTabDrag } from './tabDrag'
import { fitTabs } from './tabFit'

export interface TabView {
  key: string
  icon: IconName
  label: string
  tip?: string
  busy?: boolean
  /** Agent đang điều khiển trang này. */
  driven?: boolean
  /** Tab xem tạm: chữ nghiêng. */
  preview?: boolean
}

/** Khoảng cách giữa hai tab; icon, lề và nút đóng quanh tên; tab dài nhất. */
const GAP = 2
const CHROME = 62
const TAB_MAX = 220
/** Nút "+" và nút phóng to, gồm khoảng cách. Khoảng trống luôn chừa lại để nắm kéo cửa sổ. */
const ADD_W = 28
const SPACE = 24

const measured = new Map<string, number>()
let pen: CanvasRenderingContext2D | null = null
/** Độ rộng tab khi hiện đủ tên. */
function naturalWidth(tab: TabView): number {
  const id = `${tab.preview ? 'i' : ''}|${tab.label}`
  let w = measured.get(id)
  if (w === undefined) {
    pen ??= document.createElement('canvas').getContext('2d')
    if (!pen) return TAB_MAX
    pen.font = `${tab.preview ? 'italic ' : ''}13px ${getComputedStyle(document.body).fontFamily}`
    w = Math.ceil(pen.measureText(tab.label).width) + 1
    if (measured.size > 500) measured.clear()
    measured.set(id, w)
  }
  return Math.min(TAB_MAX, w + CHROME)
}

/** Font tải xong thì đo lại. */
function useFonts(): void {
  const [, redraw] = useState(0)
  useEffect(() => {
    if (document.fonts.status === 'loaded') return
    let on = true
    void document.fonts.ready.then(() => {
      measured.clear()
      if (on) redraw((n) => n + 1)
    })
    return () => {
      on = false
    }
  }, [])
}

/**
 * Hàng tab của một khung, như Claude Desktop: không cuộn. Thiếu chỗ thì tab co lại, vẫn thiếu thì các tab ngoài cùng vào nút
 * "Tab khác". Hàng này nằm ngay trên thanh tiêu đề và là chỗ nắm kéo cửa sổ.
 */
export function TabStrip({
  wsId,
  tabs,
  active,
  padLeft,
  padRight,
  children
}: {
  wsId: string
  tabs: TabView[]
  active: string | null
  padLeft: number
  padRight: number
  /** Nút bố cục ở cuối hàng. */
  children?: React.ReactNode
}): React.JSX.Element {
  const t = useT()
  useFonts()
  const row = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = row.current!
    const measure = (): void => setWidth(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  /** Vừa đóng tab bằng chuột: tab kế tiếp giữ đúng độ rộng của tab đã đóng tới khi chuột rời hàng, nút × vẫn nằm dưới chuột. */
  const [hold, setHold] = useState<{ cap: number; closed: string; next?: string; width: number } | null>(null)
  const [menu, setMenu] = useState<{ key: string; at: { x: number; y: number } } | null>(null)
  const [more, setMore] = useState(false)
  const moreBtn = useRef<HTMLSpanElement>(null)
  /** Terminal đang đổi tên. */
  const [renaming, setRenaming] = useState<string | null>(null)

  const keys = tabs.map((x) => x.key)
  const at = active ? keys.indexOf(active) : -1
  const from = useRef(0)
  const room = Math.max(0, width - padLeft - padRight - ADD_W - (children ? ADD_W : 0) - SPACE)
  const fit = fitTabs(
    tabs.map((x) => (hold && hold.next === x.key && !keys.includes(hold.closed) ? hold.width : naturalWidth(x))),
    { room, gap: GAP, active: at, from: from.current, cap: hold?.cap, stay: !!hold }
  )
  const shown = tabs.flatMap((view, i) => (fit.widths[i] === null ? [] : [{ view, width: fit.widths[i], i }]))
  const hidden = tabs.filter((_, i) => fit.widths[i] === null)
  // Hàng đang đổi độ rộng (kéo mép, khung trượt): tab theo ngay, không chạy hiệu ứng đuổi theo.
  const lastRoom = useRef(room)
  const still = lastRoom.current !== room
  useLayoutEffect(() => {
    from.current = fit.from
    lastRoom.current = room
  })
  // Lần vẽ đầu các tab hiện sẵn; sau đó tab mới mới có hiệu ứng nở ra.
  useEffect(() => {
    const id = requestAnimationFrame(() => list.current?.setAttribute('data-ready', ''))
    return () => cancelAnimationFrame(id)
  }, [])

  const box = (): DOMRect => row.current!.closest('[data-dock]')!.getBoundingClientRect()
  const setResizing = useBrowser((s) => s.setResizing)
  const drag = (e: React.PointerEvent<HTMLElement>, key: string): void => {
    if (!list.current) return
    startTabDrag(e, list.current, {
      onStart: () => {
        if (key !== active) openPane(wsId, key)
        // Trang web là view gốc nằm trên HTML, chuột đi vào đó là mất: ẩn nó trong lúc kéo.
        setResizing(true)
      },
      onDrop: (to) => shown[to] && movePane(wsId, key, shown[to].i),
      onTear: (at) => window.stag.pane.drag(at && { wsId, label: tabs.find((x) => x.key === key)?.label ?? '', home: at.home }),
      onTearDrop: () => void dropTab(wsId, key, box()),
      onEnd: () => setResizing(false)
    })
  }

  const close = (key: string, w: number): void => {
    // Đặt trước khi tab biến mất: vẽ lại một lần không có mức giữ là các tab đã dồn chỗ.
    setHold({ cap: fit.cap, closed: key, next: keys[keys.indexOf(key) + 1], width: w })
    void closePane(wsId, key).then((done) => !(done && row.current?.matches(':hover')) && setHold(null))
  }

  const rename = (key: string): void => (key.startsWith('term:') ? setRenaming(key.slice(5)) : keepTab(wsId, key))

  /** ←/→ chuyển tab khi con trỏ đang ở dải tab; thêm Ctrl thì dời tab. */
  const onKeys = (e: React.KeyboardEvent): void => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step || at < 0) return
    e.preventDefault()
    if (e.ctrlKey) return movePane(wsId, active!, at + step)
    const next = keys[(at + step + keys.length) % keys.length]
    openPane(wsId, next)
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(next)}"]`)?.focus())
  }

  const menuAt = menu ? keys.indexOf(menu.key) : -1
  return (
    <div
      ref={row}
      onPointerLeave={() => setHold(null)}
      className={`flex shrink-0 items-center border-b border-line drag h-11`}
      style={{ paddingLeft: padLeft, paddingRight: padRight, transition: `padding ${SLIDE_MS}ms ${SLIDE_EASE}` }}
    >
      <div ref={list} role="tablist" onKeyDown={onKeys} data-still={still ? '' : undefined} className="relative flex shrink-0 items-center" style={{ gap: GAP }}>
        {width > 0 &&
          shown.map(({ view, width: w }) => (
            <TabButton
              key={view.key}
              view={view}
              width={w!}
              active={view.key === active}
              onSelect={() => openPane(wsId, view.key)}
              onDrag={(e) => drag(e, view.key)}
              onClose={() => close(view.key, w!)}
              onDouble={() => rename(view.key)}
              onMenu={(e) => {
                e.preventDefault()
                setMenu({ key: view.key, at: { x: e.clientX, y: e.clientY } })
              }}
            />
          ))}
      </div>
      {hidden.length > 0 && (
        <span ref={moreBtn} className="ml-1 inline-flex">
          <IconButton icon="cd" tip={t('dock.more')} on={more} onClick={() => setMore(!more)} />
        </span>
      )}
      <AddButton wsId={wsId} />
      <span className="min-w-0 flex-1" />
      {children}

      {more && hidden.length > 0 && (
        <Popover anchor={moreBtn.current} onClose={() => setMore(false)}>
          <DockMenu>
            {hidden.map((x) => (
              <MenuRow
                key={x.key}
                icon={x.icon}
                label={x.label}
                italic={x.preview}
                onPick={() => {
                  setMore(false)
                  openPane(wsId, x.key)
                }}
              />
            ))}
          </DockMenu>
        </Popover>
      )}
      {menu && menuAt >= 0 && (
        <Popover at={menu.at} onClose={() => setMenu(null)}>
          <DockMenu>
            {(
              [
                [tabs[menuAt].preview, t('dock.keep'), () => keepTab(wsId, menu.key)],
                [
                  true,
                  t(PANE ? 'dock.popIn' : 'dock.popOut'),
                  () => (PANE ? goBack(menu.key) : popOut(wsId, menu.key, box()))
                ],
                [menu.key.startsWith('term:'), t('agents.menu.rename'), () => setRenaming(menu.key.slice(5))],
                [true, t('browser.tab.close'), () => void closePane(wsId, menu.key)],
                [keys.length > 1, t('dock.closeOthers'), () => void closePanes(wsId, keys.filter((k) => k !== menu.key))],
                [menuAt < keys.length - 1, t('dock.closeRight'), () => void closePanes(wsId, keys.slice(menuAt + 1))],
                [keys.length > 1, t('dock.closeAll'), () => void closePanes(wsId, keys)]
              ] as Array<[boolean | undefined, string, () => void]>
            )
              .filter(([on]) => on)
              .map(([, label, run]) => (
                <MenuRow
                  key={label}
                  label={label}
                  onPick={() => {
                    setMenu(null)
                    run()
                  }}
                />
              ))}
          </DockMenu>
        </Popover>
      )}
      {renaming && <RenameAgentDialog wsId={wsId} agentId={renaming} onClose={() => setRenaming(null)} />}
    </div>
  )
}

function TabButton({
  view,
  width,
  active,
  onSelect,
  onDrag,
  onClose,
  onDouble,
  onMenu
}: {
  view: TabView
  width: number
  active: boolean
  onSelect: () => void
  onDrag: (e: React.PointerEvent<HTMLElement>) => void
  onClose: () => void
  onDouble: () => void
  onMenu: (e: React.MouseEvent) => void
}): React.JSX.Element {
  const t = useT()
  return (
    <div
      role="tab"
      tabIndex={active ? 0 : -1}
      aria-selected={active}
      data-tab={view.key}
      data-tip={view.tip ?? view.label}
      onClick={onSelect}
      onPointerDown={onDrag}
      onDoubleClick={onDouble}
      onContextMenu={onMenu}
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      onAuxClick={(e) => e.button === 1 && onClose()}
      style={{ '--tab-w': `${width}px` } as React.CSSProperties}
      className={`dock-tab group/tab no-drag relative flex h-7 shrink-0 cursor-pointer items-center gap-1.5 overflow-hidden rounded-lg border pr-1 pl-2 text-[13px] whitespace-nowrap ${
        active ? 'border-line-2 bg-panel text-fg' : 'border-transparent text-muted hover:bg-panel-3 hover:text-fg'
      }`}
    >
      {view.busy ? (
        <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-[1.5px] border-line-2 border-t-accent" />
      ) : view.driven ? (
        <span className="mx-1 h-1.5 w-1.5 shrink-0 rounded-full bg-work" />
      ) : (
        <Icon name={view.icon} size="s" />
      )}
      <span className={`min-w-0 flex-1 truncate ${view.preview ? 'italic' : ''}`}>{view.label}</span>
      <button
        type="button"
        tabIndex={-1}
        onClick={(e) => {
          e.stopPropagation()
          onClose()
        }}
        onDoubleClick={(e) => e.stopPropagation()}
        // Tab không xem: nút đóng chỉ hiện khi rê chuột và nằm đè lên cuối tên, để tên có thêm chỗ.
        aria-label={t('browser.tab.close')}
        className={`grid h-5 w-5 shrink-0 place-items-center rounded text-dim hover:bg-line hover:text-fg ${active ? '' : 'absolute right-1 bg-panel-3 opacity-0 group-hover/tab:opacity-100'}`}
      >
        <Icon name="x" size="s" />
      </button>
    </div>
  )
}

/** Các loại tab dùng được: Máy tính chỉ hiện khi đã bật tool máy tính ở Cài đặt. */
export function usePaneTypes(wsId: string): typeof PANE_TYPES {
  const computer = useSettings((s) => computerToolsOn(s.value, wsId, null) || Object.values(s.value.agents).some((o) => o.computer?.agentTools))
  return PANE_TYPES.filter((p) => p.type !== 'computer' || computer)
}

function AddButton({ wsId }: { wsId: string }): React.JSX.Element {
  const t = useT()
  const label = useKeyLabel()
  const types = usePaneTypes(wsId)
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLSpanElement>(null)
  return (
    <>
      <span ref={btn} className="ml-1 inline-flex">
        <IconButton icon="plus" tip={t('dock.add')} on={open} onClick={() => setOpen(!open)} />
      </span>
      {open && (
        <Popover anchor={btn.current} onClose={() => setOpen(false)}>
          <DockMenu>
            {types.map((p) => (
              <MenuRow
                key={p.type}
                icon={p.icon}
                label={t(p.label)}
                hint={p.hotkey && label(p.hotkey)}
                onPick={() => {
                  setOpen(false)
                  void openType(wsId, p.type, true)
                }}
              />
            ))}
          </DockMenu>
        </Popover>
      )}
    </>
  )
}

function DockMenu({ children }: { children: React.ReactNode }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  // Trang web là view gốc nằm đè lên HTML: thay nó bằng ảnh trong lúc menu mở.
  useEffect(() => {
    const ui = useUi.getState()
    ui.modalOpened()
    box.current?.querySelector('button')?.focus()
    return () => ui.modalClosed()
  }, [])
  return (
    <div
      ref={box}
      role="menu"
      onKeyDown={(e) => {
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const all = [...box.current!.querySelectorAll('button')]
        all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length].focus()
      }}
      className="pop-in max-h-[60vh] w-[210px] overflow-y-auto rounded-xl border border-line-2 bg-pop p-1.5 text-[13px] shadow-pop"
    >
      {children}
    </div>
  )
}

function MenuRow({ icon, label, hint, italic, onPick }: { icon?: IconName; label: string; hint?: string; italic?: boolean; onPick: () => void }): React.JSX.Element {
  return (
    <button type="button" role="menuitem" onClick={onPick} className="flex h-7 w-full items-center gap-2.5 rounded-md px-2 text-left text-fg outline-none hover:bg-panel-3 focus-visible:bg-panel-3">
      {icon && <Icon name={icon} />}
      <span className={`min-w-0 flex-1 truncate ${italic ? 'italic' : ''}`}>{label}</span>
      {hint && <span className="shrink-0 text-[12px] text-dim">{hint}</span>}
    </button>
  )
}
