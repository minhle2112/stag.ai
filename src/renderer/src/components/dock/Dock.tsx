import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useShallow } from 'zustand/react/shallow'
import { sideId } from '@shared/chat'
import { CHUNG } from '@shared/projects'
import { computerToolsOn } from '@shared/settings'
import { agentKind, type BrowserTab, type Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { useAgents } from '../../store/agents'
import { useBrowser } from '../../store/browser'
import { useChat } from '../../store/chat'
import { activeKey, closePane, dockKeys, halfOf, movePane, openPane, openType, paneType, sideOf, useDock, type PaneType } from '../../store/dock'
import { useSettings } from '../../store/settings'
import { useSidebarOpen, useUi } from '../../store/ui'
import { BrowserPane } from '../BrowserPane'
import { Popover } from '../canvas/frame'
import { ComputerPane } from '../computer/ComputerPane'
import { Icon, type IconName } from '../Icon'
import { isBlankTab } from '../NewTabPanel'
import { RenameAgentDialog } from '../RenameAgentDialog'
import { IconButton } from '../shell/IconButton'
import { beginMotion, canMove, SLIDE_EASE, SLIDE_MS, type Slide } from '../shell/useSlide'
import { ChangesPane } from './ChangesPane'
import { PANE_MIN, reserved } from './dockWidth'
import { FilesPane } from './FilesPane'
import { SidePane } from './SidePane'
import { useKeyLabel } from '../../store/hotkeys'
import { PANE_TYPES } from './paneTypes'
import { startTabDrag } from './tabDrag'
import { TerminalPane } from './TerminalPane'

/** Tỉ lệ độ rộng khung khi mép trái của nó ở `x`, đã giới hạn theo px. */
function ratioAt(row: DOMRect, x: number, mainMin: number): number {
  const max = Math.max(PANE_MIN, row.width - mainMin)
  const px = Math.min(max, Math.max(PANE_MIN, row.right - x))
  return px / row.width
}

/**
 * Khung bên phải: dải tab (Thay đổi, trang web, file, terminal, Máy tính) và nội dung tab đang xem. Kéo mép trái để đổi
 * độ rộng (nhấp đúp = về mặc định). Độ rộng lưu dạng tỉ lệ; CSS `clamp` giữ cả hai bên không nhỏ hơn mức tối thiểu.
 * Lúc kéo: ẩn view trang (nó nuốt sự kiện chuột) và phủ một lớp trong suốt toàn cửa sổ.
 */
export function Dock({ workspace: ws, info, slide }: { workspace: Workspace; info: boolean; slide: Slide }): React.JSX.Element {
  const t = useT()
  const width = useBrowser((s) => s.width)
  const setWidth = useBrowser((s) => s.setWidth)
  const resetWidth = useBrowser((s) => s.resetWidth)
  const setResizing = useBrowser((s) => s.setResizing)
  const expanded = useBrowser((s) => s.expanded)
  const setExpanded = useBrowser((s) => s.setExpanded)
  const [dragging, setDragging] = useState(false)
  const aside = slide.outer
  const mainMin = reserved(useSidebarOpen(), info)
  const normalWidth = `clamp(${PANE_MIN}px, ${(width * 100).toFixed(3)}%, max(${PANE_MIN}px, calc(100% - ${mainMin}px)))`
  /** Phóng to: mép trái của khung = mép trái vùng nội dung (`main`, ngay sau thanh bên). */
  const [coverLeft, setCoverLeft] = useState(0)
  /** Khung còn phủ lên vùng nội dung: đang phóng to, hoặc đang thu về. */
  const [cover, setCover] = useState(expanded)
  if (expanded && !cover) setCover(true)
  /** Ô giữ chỗ: chỗ khung thu về. */
  const hold = useRef<HTMLDivElement>(null)
  const flight = useRef<(() => void) | null>(null)
  const was = useRef(expanded)
  /** Thu nhỏ vì chuyển màn hình: đổi ngay, không trượt. */
  const jump = useRef(false)

  useLayoutEffect(() => {
    const main = aside.current?.parentElement?.querySelector<HTMLElement>(':scope > main')
    if (!cover || !main) return
    const measure = (): void => setCoverLeft(main.offsetLeft)
    measure()
    // Ẩn / hiện thanh bên làm `main` đổi chỗ.
    const ro = new ResizeObserver(measure)
    ro.observe(main)
    return () => ro.disconnect()
  }, [cover])

  // Đổi view (tab chính, Cài đặt) hoặc workspace: thu nhỏ lại, không che trang vừa mở. Đóng khung cũng vậy.
  const view = useUi((s) => `${s.tab}:${s.settings !== null}`)
  useEffect(() => {
    jump.current = useBrowser.getState().expanded
    setExpanded(false)
    return () => setExpanded(false)
  }, [view, ws.id, setExpanded])

  // Phóng to / thu nhỏ: mép trái trượt giữa chỗ cũ và mép vùng nội dung. Bấm lại giữa chừng thì quay đầu.
  useLayoutEffect(() => {
    if (was.current === expanded) return
    was.current = expanded
    const now = jump.current
    jump.current = false
    const el = aside.current
    const row = el?.parentElement
    const main = row?.querySelector<HTMLElement>(':scope > main')
    const from = flight.current && el && row ? el.getBoundingClientRect().left - row.getBoundingClientRect().left : expanded ? hold.current?.offsetLeft : main?.offsetLeft
    flight.current?.()
    const to = expanded ? main?.offsetLeft : hold.current?.offsetLeft
    if (now || !el || from === undefined || to === undefined || !canMove()) {
      if (!expanded) setCover(false)
      return
    }
    const end = beginMotion()
    const anim = el.animate([{ left: `${from}px` }, { left: `${to}px` }], { duration: SLIDE_MS, easing: SLIDE_EASE, fill: 'both' })
    const stop = (): void => {
      flight.current = null
      anim.onfinish = null
      anim.cancel()
      end()
    }
    flight.current = stop
    anim.onfinish = () => {
      if (!expanded) flushSync(() => setCover(false))
      stop()
    }
  }, [expanded, aside])
  useEffect(() => () => flight.current?.(), [])

  // Esc thu nhỏ lại (trừ khi đang gõ trong ô nhập).
  useEffect(() => {
    if (!expanded) return
    const onKey = (e: KeyboardEvent): void => {
      const typing = e.target instanceof Element && !!e.target.closest('input, textarea, [contenteditable="true"], .xterm')
      if (e.key === 'Escape' && !typing && !e.defaultPrevented) setExpanded(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [expanded, setExpanded])

  function startDrag(e: React.PointerEvent<HTMLDivElement>): void {
    const row = aside.current?.parentElement
    if (e.button !== 0 || !row) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const rect = row.getBoundingClientRect()
    let x = e.clientX
    let moved = false
    let frame = 0
    const apply = (): void => {
      frame = 0
      setWidth(ratioAt(rect, x, mainMin))
    }
    const move = (ev: PointerEvent): void => {
      if (ev.clientX === x) return
      x = ev.clientX
      moved = true
      if (!frame) frame = requestAnimationFrame(apply)
    }
    const end = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('blur', end)
      cancelAnimationFrame(frame)
      // Chỉ lưu khi thật sự kéo: nhấp đúp (hai lần nhấn không di chuột) không được làm lệch độ rộng.
      if (moved) setWidth(ratioAt(rect, x, mainMin), true)
      setDragging(false)
      setResizing(false)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    window.addEventListener('blur', end)
    setDragging(true)
    setResizing(true)
  }

  return (
    <>
      {/* Phóng to: khung phủ cả vùng nội dung; ô giữ chỗ giữ nguyên độ rộng cũ để lưới ô / terminal bên dưới không đổi cỡ. */}
      {cover && <div ref={hold} className="shrink-0" style={{ width: normalWidth }} />}
      <aside
        ref={aside}
        data-dock
        className={`flex shrink-0 flex-col border-l border-line bg-bg ${cover ? 'absolute inset-y-0 right-0 z-30' : 'relative'}`}
        style={cover ? { left: coverLeft } : { width: normalWidth }}
      >
        {!cover && (
          // Phần lớn thanh kéo nằm bên trái mép khung: phần nằm trên vùng trang sẽ bị view che.
          <div
            role="separator"
            aria-orientation="vertical"
            title={t('browser.pane.resizeTip')}
            onPointerDown={startDrag}
            onDoubleClick={resetWidth}
            className="group absolute inset-y-0 -left-[6px] z-20 w-[8px] cursor-col-resize"
          >
            <div className={`mx-auto h-full w-[2px] transition-colors ${dragging ? 'bg-accent' : 'bg-transparent group-hover:bg-accent/60'}`} />
          </div>
        )}
        <div ref={slide.inner} className="flex min-h-0 flex-1 flex-col">
          <DockBody ws={ws} expanded={expanded} onExpand={() => setExpanded(!expanded)} />
        </div>
        {dragging && <div className="fixed inset-0 z-[60] cursor-col-resize" />}
      </aside>
    </>
  )
}

interface TabView {
  key: string
  icon: IconName
  label: string
  tip?: string
  busy?: boolean
  /** Agent đang điều khiển trang này. */
  driven?: boolean
}

function webLabel(tab: BrowserTab, blank: string): string {
  if (tab.title) return tab.title
  try {
    const u = new URL(tab.url)
    return u.protocol === 'about:' ? blank : u.host
  } catch {
    return blank
  }
}

function DockBody({ ws, expanded, onExpand }: { ws: Workspace; expanded: boolean; onExpand: () => void }): React.JSX.Element {
  const t = useT()
  const wsId = ws.id
  const dock = useDock((s) => s.byWs[wsId])
  const web = useBrowser((s) => s.byWs[wsId])
  const loadWeb = useBrowser((s) => s.load)
  const agents = useAgents((s) => s.byWs[wsId]?.agents)
  const terms = useAgents(useShallow((s) => (s.byWs[wsId]?.agents ?? []).filter((a) => agentKind(a) === 'terminal')))
  const place = useAgents((s) => s.byWs[wsId]?.place ?? CHUNG)
  // Files và Thay đổi theo chỗ đang xem: thư mục của project, hoặc cả workspace.
  const base = ws.projects?.find((p) => p.id === place)?.folder ?? ''
  /** Side chat đang trả lời: tab của nó quay vòng tròn. */
  const answering = useChat(useShallow((s) => (agents ?? []).map((a) => sideId(a.id)).filter((id) => /^(busy|starting)$/.test(s.byAgent[id]?.state.phase ?? ''))))
  const row = useRef<HTMLDivElement>(null)
  /** Terminal đang đổi tên (nhấp đúp vào tab). */
  const [renaming, setRenaming] = useState<string | null>(null)

  useEffect(() => {
    void loadWeb(wsId)
  }, [wsId, loadWeb])

  const keys = dockKeys(dock, web?.tabs.map((x) => x.id) ?? [], terms.map((a) => a.id), agents?.map((a) => a.id))
  const active = activeKey(dock?.active ?? null, keys, web?.activeTabId ?? null)

  useEffect(() => {
    row.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, keys.length])

  const viewOf = (key: string): TabView => {
    const type = paneType(key)
    if (type === 'side') {
      const name = agents?.find((a) => sideId(a.id) === key)?.name ?? ''
      return { key, icon: 'chat', label: t('dock.side.tab', { name }), tip: t('dock.side.tip', { name }), busy: answering.includes(key) }
    }
    const spec = PANE_TYPES.find((p) => p.type === type) ?? PANE_TYPES[0]
    const base: TabView = { key, icon: spec.icon, label: t(spec.label) }
    if (type === 'web') {
      const tab = web?.tabs.find((x) => `web:${x.id}` === key)
      if (!tab) return base
      const agent = tab.owner.kind === 'agent' ? tab.owner.agentName : null
      return {
        ...base,
        label: webLabel(tab, t('browser.tab.new')),
        tip: `${webLabel(tab, t('browser.tab.new'))}${isBlankTab(tab) ? '' : `\n${tab.url}`}${agent ? `\n${t('browser.tab.drivenBy', { name: agent })}` : ''}`,
        busy: (tab.loading || !!tab.dev) && !tab.dev?.error,
        driven: !!agent
      }
    }
    if (type === 'files') {
      const tab = dock?.files[key]
      const rels = [tab?.rel, tab?.split?.rel].filter((r) => !!r) as string[]
      const rel = halfOf(tab, sideOf(tab))?.rel ?? rels[0]
      return rel ? { ...base, icon: tab?.split ? 'sr' : 'file', label: rel.split('/').pop()!, tip: rels.join('\n') } : base
    }
    if (type === 'term') {
      const a = terms.find((x) => `term:${x.id}` === key)
      const folder = ws.projects?.find((p) => p.id === a?.projectId)?.folder
      return { ...base, label: a?.name ?? base.label, tip: folder ? `${a?.name}\n${folder}` : undefined }
    }
    return base
  }

  const setResizing = useBrowser((s) => s.setResizing)
  const drag = (e: React.PointerEvent<HTMLElement>, key: string): void => {
    if (!row.current) return
    startTabDrag(e, row.current, {
      onStart: () => {
        if (key !== active) openPane(wsId, key)
        // Trang web là view gốc nằm trên HTML, chuột đi vào đó là mất: ẩn nó trong lúc kéo.
        setResizing(true)
      },
      onDrop: (to) => movePane(wsId, key, to),
      onEnd: () => setResizing(false)
    })
  }

  /** ←/→ chuyển tab khi con trỏ đang ở dải tab; thêm Ctrl thì dời tab. */
  const onKeys = (e: React.KeyboardEvent): void => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    const i = active ? keys.indexOf(active) : -1
    if (!step || i < 0) return
    e.preventDefault()
    if (e.ctrlKey) return movePane(wsId, active!, i + step)
    const next = keys[(i + step + keys.length) % keys.length]
    openPane(wsId, next)
    requestAnimationFrame(() => row.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus())
  }

  const type = active ? paneType(active) : null
  const side = type === 'side' ? agents?.find((a) => sideId(a.id) === active) : undefined
  const term = type === 'term' ? terms.find((a) => `term:${a.id}` === active) : undefined

  return (
    <>
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
        <div ref={row} role="tablist" onKeyDown={onKeys} className="relative flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]!">
          {keys.map((k) => (
            <TabButton key={k} view={viewOf(k)} active={k === active} onSelect={() => openPane(wsId, k)} onDrag={(e) => drag(e, k)} onClose={() => void closePane(wsId, k)} onRename={k.startsWith('term:') ? () => setRenaming(k.slice(5)) : undefined} />
          ))}
        </div>
        <AddButton wsId={wsId} />
        <span className="flex-1" />
        <IconButton icon={expanded ? 'unfocus' : 'focus'} tip={expanded ? t('browser.pane.collapse') : t('browser.pane.expand')} onClick={onExpand} />
      </div>
      <div className="min-h-0 flex-1">
        {active === null && <Launcher wsId={wsId} />}
        {type === 'changes' && <ChangesPane key={`${wsId}:${base}`} ws={ws} base={base} />}
        {type === 'files' && <FilesPane key={`${active}:${base}`} ws={ws} tabKey={active!} base={base} />}
        {type === 'web' && <BrowserPane key={wsId} workspace={ws} />}
        {type === 'computer' && <ComputerPane workspace={ws} />}
        {side && <SidePane key={side.id} ws={ws} agent={side} />}
        {term && <TerminalPane key={term.id} ws={ws} agent={term} />}
      </div>
      {renaming && <RenameAgentDialog wsId={wsId} agentId={renaming} onClose={() => setRenaming(null)} />}
    </>
  )
}

function TabButton({ view, active, onSelect, onDrag, onClose, onRename }: { view: TabView; active: boolean; onSelect: () => void; onDrag: (e: React.PointerEvent<HTMLElement>) => void; onClose: () => void; onRename?: () => void }): React.JSX.Element {
  const t = useT()
  return (
    <div
      role="tab"
      tabIndex={active ? 0 : -1}
      aria-selected={active}
      data-tab={view.key}
      data-tip={view.tip}
      onClick={onSelect}
      onPointerDown={onDrag}
      onDoubleClick={onRename}
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      onAuxClick={(e) => e.button === 1 && onClose()}
      className={`group/tab relative flex h-7 max-w-[180px] shrink-0 cursor-pointer items-center gap-1.5 rounded-md pl-2 text-[13px] whitespace-nowrap ${
        active ? 'bg-panel-3 pr-1 text-fg' : 'pr-2.5 text-muted hover:bg-panel-2 hover:text-fg'
      }`}
    >
      {view.busy ? (
        <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-[1.5px] border-line-2 border-t-accent" />
      ) : view.driven ? (
        <span className="mx-[3px] h-1.5 w-1.5 shrink-0 rounded-full bg-work" />
      ) : (
        <Icon name={view.icon} size="s" />
      )}
      <span className="min-w-0 flex-1 truncate">{view.label}</span>
      <button
        type="button"
        tabIndex={-1}
        onClick={(e) => {
          e.stopPropagation()
          onClose()
        }}
        onDoubleClick={(e) => e.stopPropagation()}
        aria-label={t('browser.tab.close')}
        className={`grid h-5 w-5 shrink-0 place-items-center rounded text-dim hover:bg-line hover:text-fg ${active ? '' : 'absolute top-1 right-1 bg-panel-2 opacity-0 group-hover/tab:opacity-100'}`}
      >
        <Icon name="x" size="s" />
      </button>
    </div>
  )
}

/** Các loại tab dùng được: Máy tính chỉ hiện khi đã bật tool máy tính ở Cài đặt. */
function usePaneTypes(wsId: string): typeof PANE_TYPES {
  const computer = useSettings((s) => computerToolsOn(s.value, wsId, null) || Object.values(s.value.agents).some((o) => o.computer?.agentTools))
  return PANE_TYPES.filter((p) => p.type !== 'computer' || computer)
}

function AddButton({ wsId }: { wsId: string }): React.JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLSpanElement>(null)
  return (
    <>
      <span ref={btn} className="inline-flex">
        <IconButton icon="plus" tip={t('dock.add')} on={open} onClick={() => setOpen(!open)} />
      </span>
      {open && (
        <Popover anchor={btn.current} onClose={() => setOpen(false)}>
          <AddMenu
            wsId={wsId}
            onPick={(type) => {
              setOpen(false)
              void openType(wsId, type, true)
            }}
          />
        </Popover>
      )}
    </>
  )
}

function AddMenu({ wsId, onPick }: { wsId: string; onPick: (type: PaneType) => void }): React.JSX.Element {
  const t = useT()
  const label = useKeyLabel()
  const types = usePaneTypes(wsId)
  const box = useRef<HTMLDivElement>(null)
  // Trang web là view gốc nằm đè lên HTML: ẩn nó trong lúc menu mở.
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
      className="w-[210px] rounded-xl border border-line-2 bg-pop p-1.5 text-[13px] shadow-pop"
    >
      {types.map((p) => (
        <button
          key={p.type}
          type="button"
          role="menuitem"
          onClick={() => onPick(p.type)}
          className="flex h-7 w-full items-center gap-2.5 rounded-md px-2 text-left text-fg outline-none hover:bg-panel-3 focus-visible:bg-panel-3"
        >
          <Icon name={p.icon} />
          <span className="flex-1">{t(p.label)}</span>
          <span className="text-[12px] text-dim">{p.hotkey && label(p.hotkey)}</span>
        </button>
      ))}
    </div>
  )
}

/** Khung bên chưa có tab nào: danh sách các loại kèm phím tắt, như Claude Desktop. */
function Launcher({ wsId }: { wsId: string }): React.JSX.Element {
  const t = useT()
  const label = useKeyLabel()
  const types = usePaneTypes(wsId)
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="flex w-[260px] max-w-full flex-col gap-1">
        {types.map((p) => (
          <button key={p.type} type="button" onClick={() => void openType(wsId, p.type)} className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] text-fg hover:bg-panel-2">
            <Icon name={p.icon} />
            <span className="flex-1">{t(p.label)}</span>
            <span className="text-[12px] text-dim">{p.hotkey && label(p.hotkey)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
