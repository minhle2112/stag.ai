import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { BrowserTab, Workspace } from '@shared/types'
import { useBrowser } from '../store/browser'
import { useUi } from '../store/ui'
import { Button, Modal } from './Modal'
import { Icon } from './Icon'
import { IconButton } from './shell/IconButton'
import { isMoving } from './shell/useSlide'
import { isBlankTab, NewTabPanel } from './NewTabPanel'
import { MenuItem } from './AgentMenu'
import { Popover } from './canvas/frame'
import { isOpen, needsYou, type InspectPin } from '@shared/inspect'
import { hotkeyOf, useKeyTip } from '../store/hotkeys'
import { useInspect } from '../store/inspect'
import { InspectPanel, pagePins } from './inspect/InspectPanel'
import { SourceSetupDialog } from './inspect/SourceSetupDialog'
import { hostMatches, hostOf } from '@shared/credentials'
import { useCredentials } from '../store/credentials'
import { tx, useT } from '../i18n'

/**
 * Một tab web ở khung bên. Trang thật là WebContentsView do main vẽ đè lên vùng `viewport`;
 * pane chỉ báo vị trí vùng đó và vẽ thanh địa chỉ (tab của trang nằm ở dải tab chung, xem dock/Dock.tsx).
 */
export function BrowserPane({ workspace, tabId }: { workspace: Workspace; tabId: string }): React.JSX.Element {
  const t = useT()
  const wsId = workspace.id
  const state = useBrowser((s) => s.byWs[wsId])
  const load = useBrowser((s) => s.load)
  const modals = useUi((s) => s.modals)
  const resizing = useBrowser((s) => s.resizing)
  const viewport = useRef<HTMLDivElement>(null)
  const active = state?.tabs.find((t) => t.id === tabId)
  // Tab trống của người dùng: ẩn view (trang trắng) để hiện trang Tab mới (gợi ý dev server) bằng HTML.
  const blank = isBlankTab(active)
  const b = window.stag.browser

  useEffect(() => {
    load(wsId)
  }, [wsId, load])

  // Chế độ Soi: bình luận của workspace, ngăn Bình luận bên phải trang (ô hẹp: phủ lên trang).
  const loadInspect = useInspect((s) => s.load)
  const inspectPins = useInspect((s) => s.byWs[wsId]?.pins)
  const sideSet = useInspect((s) => s.side[wsId])
  const setSide = useInspect((s) => s.setSide)
  const actInspect = useInspect((s) => s.act)
  useEffect(() => {
    void loadInspect(wsId)
  }, [wsId, loadInspect])
  const onPage = pagePins(inspectPins ?? [], active)
  // Mạch đang mở + bình luận chờ gửi: vừa "Thêm" ở ô rộng thì ngăn tự mở để thấy mục "Chờ gửi".
  const openCount = onPage.filter((p) => isOpen(p.state) || p.state === 'draft').length
  const web = !!active && /^https?:\/\//i.test(active.url) && !blank
  const pane = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const el = pane.current
    if (!el) return
    // Đo ngay một lần: ResizeObserver chỉ báo theo nhịp vẽ (cửa sổ bị che thì chưa báo).
    setNarrow(el.clientWidth < 700)
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < 700))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // Chưa bấm tay: ô rộng tự mở khi trang có bình luận; ô hẹp chỉ mở khi bấm (ngăn phủ lên trang).
  const side = web && (sideSet ?? (!narrow && openCount > 0))
  const covered = side && narrow
  // Vừa gửi thêm bình luận ở ô rộng: mở ngăn để thấy mạch mới.
  const lastCount = useRef({ tab: active?.id, n: openCount })
  useEffect(() => {
    const prev = lastCount.current
    if (prev.tab === active?.id && openCount > prev.n && !narrow && web && sideSet === false) setSide(wsId, true)
    lastCount.current = { tab: active?.id, n: openCount }
  }, [active?.id, openCount, narrow, web, sideSet, setSide, wsId])

  // Báo main vị trí vùng hiển thị; ẩn view khi có hộp thoại, đang kéo đổi độ rộng hoặc ngăn Bình luận phủ trang
  // (view gốc luôn nằm trên HTML và nuốt sự kiện chuột). Có menu / hộp thoại thì để lại ảnh trang ở đúng chỗ đó.
  const dialog = modals > 0
  const [still, setStill] = useState<{ src: string; width: number } | null>(null)
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    if (dialog && !resizing && !blank && !covered && !isMoving()) {
      let alive = true
      void b.still(wsId, tabId).then((src) => {
        if (!alive) return
        // Ảnh tải xong mới ẩn trang (onLoad bên dưới), không thì nháy trắng.
        if (src) setStill({ src, width: el.clientWidth })
        else b.setBounds(tabId, null)
      })
      return () => {
        alive = false
      }
    }
    const report = (): void => {
      if (dialog || resizing || blank || covered) return b.setBounds(tabId, null)
      const r = el.getBoundingClientRect()
      b.setBounds(tabId, { x: r.left, y: r.top, width: r.width, height: r.height })
    }
    report()
    const drop = setTimeout(() => setStill(null), 120)
    const ro = new ResizeObserver(report)
    ro.observe(el)
    window.addEventListener('resize', report)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', report)
      clearTimeout(drop)
    }
  }, [wsId, tabId, dialog, resizing, blank, covered, b])
  // Chỉ ẩn trang khi rời tab: ẩn ở mỗi lần đổi trạng thái thì lúc menu mở không còn gì để chụp.
  useEffect(() => () => b.setBounds(tabId, null), [tabId, b])

  const driver = active?.owner.kind === 'agent' ? active.owner.agentName : null
  const [menu, setMenu] = useState(false)
  const [sourceDialog, setSourceDialog] = useState(false)
  const menuBtn = useRef<HTMLSpanElement>(null)

  const toggleSoi = (): void => {
    if (active && web) void actInspect(wsId, { type: 'toggle', tabId: active.id })
  }
  // Phím Soi (Ctrl+Shift+C) khi đang chọn ô Browser (thanh tab / địa chỉ / ngăn Bình luận). Trong trang: main bắt phím này ở
  // before-input-event của tab (không mở DevTools).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (hotkeyOf(e) !== 'inspect') return
      if (!pane.current?.contains(document.activeElement)) return
      e.preventDefault()
      toggleSoi()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div ref={pane} className="flex h-full flex-col">
      {menu && (
        <Popover anchor={menuBtn.current} onClose={() => setMenu(false)}>
          <BrowserMenu wsId={wsId} tab={active} onClose={() => setMenu(false)} onSource={() => setSourceDialog(true)} />
        </Popover>
      )}

      {sourceDialog && <SourceSetupDialog wsId={wsId} onClose={() => setSourceDialog(false)} />}
      <AddressBar wsId={wsId} tab={active}>
        {web && active && <InspectTools tab={active} pins={onPage} side={side} onSoi={toggleSoi} onSide={() => setSide(wsId, !side)} />}
        <span ref={menuBtn} className="ml-0.5 inline-flex">
          <IconButton icon="more" tip={t('browser.pane.more')} on={menu} onClick={() => setMenu((m) => !m)} className="h-7 w-7" />
        </span>
      </AddressBar>

      {driver && (
        <div className="flex h-[30px] shrink-0 items-center gap-1.5 border-b border-line bg-accent/10 px-3 text-[12px]">
          <span className="h-1.5 w-1.5 rounded-full bg-work" />
          <b className="font-semibold">{driver}</b>
          <span className="text-muted">{t('browser.pane.driving')}</span>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <div ref={viewport} className={`relative min-h-0 min-w-0 flex-1 bg-bg ${side && !narrow ? 'rounded-bl-[11px]' : 'rounded-b-[11px]'}`}>
          {still && !resizing && !blank && <img src={still.src} alt="" onLoad={() => b.setBounds(tabId, null)} className="pointer-events-none absolute top-0 left-0 max-w-none" style={{ width: still.width }} />}
          {blank && !resizing && <NewTabPanel wsId={wsId} tab={active} />}
          {active && resizing && (
            <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-[12px] text-dim">{t('browser.pane.releaseToKeep')}</div>
          )}
          {covered && <InspectPanel wsId={wsId} tab={active} overlay onClose={() => setSide(wsId, false)} />}
        </div>
        {side && !narrow && <InspectPanel wsId={wsId} tab={active} overlay={false} onClose={() => setSide(wsId, false)} />}
      </div>
    </div>
  )
}

/** Nút của chế độ Soi trên thanh địa chỉ: Soi (chỉ icon) và nút Bình luận mang huy hiệu duy nhất (vàng = số trả lời mới;
 * khi ngăn đang ẩn: xám = số chờ gửi, không có thì số bình luận đang mở). Tắt Soi khi còn bình luận chờ gửi không hỏi gì. */
function InspectTools({ tab, pins, side, onSoi, onSide }: { tab: BrowserTab; pins: InspectPin[]; side: boolean; onSoi: () => void; onSide: () => void }): React.JSX.Element {
  const open = pins.filter((p) => isOpen(p.state)).length
  const fresh = pins.filter((p) => needsYou(p.state)).length
  const drafts = pins.filter((p) => p.state === 'draft').length
  const t = useT()
  const keyTip = useKeyTip()
  const on = !!tab.inspect
  const n = fresh || (side ? 0 : drafts || open)
  return (
    <>
      <button
        type="button"
        onClick={onSoi}
        aria-pressed={on}
        aria-label={t('common.name.inspect')}
        data-tip={keyTip(on ? t('browser.inspect.off') : t('browser.inspect.on'), 'inspect')}
        className={`ml-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-md border ${on ? 'border-accent bg-accent text-accent-on' : 'border-line-2 text-muted hover:text-fg'}`}
      >
        <Icon name="soi" />
      </button>
      <button
        type="button"
        onClick={onSide}
        aria-pressed={side}
        aria-label={t('common.name.comments')}
        data-tip={`${side ? t('browser.comments.hide') : t('common.name.comments')}${[
          fresh && t('browser.comments.fresh', { count: fresh }),
          drafts && t('browser.comments.drafts', { count: drafts }),
          open && t('browser.comments.open', { count: open })
        ]
          .filter(Boolean)
          .map((x) => ` · ${x}`)
          .join('')}`}
        className={`relative grid h-7 w-7 shrink-0 place-items-center rounded-md hover:bg-panel-3 hover:text-fg ${side ? 'text-accent' : 'text-muted'}`}
      >
        <Icon name="comment" />
        {n > 0 && (
          <span
            className={`absolute top-px right-0 grid h-3.5 min-w-3.5 place-items-center rounded-full px-[3px] text-[10px] font-semibold ${
              fresh ? 'bg-wait text-wait-on' : 'bg-panel-3 text-fg'
            }`}
          >
            {n}
          </span>
        )}
      </button>
    </>
  )
}

function AddressBar({ wsId, tab, children }: { wsId: string; tab: BrowserTab | undefined; children?: React.ReactNode }): React.JSX.Element {
  const t = useT()
  const keyTip = useKeyTip()
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const b = window.stag.browser
  const shownUrl = tab && tab.url !== 'about:blank' ? tab.url : ''

  useEffect(() => {
    if (!editing) setText(shownUrl)
  }, [shownUrl, editing])

  async function go(): Promise<void> {
    const input = text.trim()
    if (!input) return
    if (tab) await b.navigate(wsId, tab.id, input)
    else await b.newTab(wsId, input)
    setEditing(false)
    ;(document.activeElement as HTMLElement | null)?.blur()
  }

  const navBtn = (icon: 'al' | 'ar' | 'ref', tip: string, disabled: boolean, fn: () => void): React.JSX.Element => (
    <button
      type="button"
      disabled={disabled}
      onClick={fn}
      data-tip={tip}
      aria-label={tip}
      className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted hover:bg-panel-3 hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent"
    >
      <Icon name={icon} />
    </button>
  )
  return (
    <div className="flex h-10 shrink-0 items-center gap-0.5 border-b border-line px-2">
      {navBtn('al', t('browser.nav.back'), !tab?.canGoBack, () => tab && b.back(wsId, tab.id))}
      {navBtn('ar', t('browser.nav.forward'), !tab?.canGoForward, () => tab && b.forward(wsId, tab.id))}
      {navBtn('ref', t('browser.nav.reload'), !tab || isBlankTab(tab), () => tab && b.reload(wsId, tab.id))}
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => {
          setEditing(true)
          e.target.select()
        }}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') go()
          if (e.key === 'Escape') {
            setText(shownUrl)
            ;(e.target as HTMLInputElement).blur()
          }
        }}
        placeholder={t('browser.nav.urlPlaceholder')}
        spellCheck={false}
        className="mx-1 h-7 min-w-0 flex-1 rounded-md border border-line-2 bg-bg0 px-2.5 text-[12.5px] text-fg outline-none select-text placeholder:text-dim focus:border-accent"
      />
      {tab?.zoom && (
        <button type="button" data-tip={keyTip(t('browser.nav.zoomReset'), 'zoomReset')} onClick={() => void window.stag.browser.zoomReset(wsId, tab.id)} className="mr-0.5 h-7 shrink-0 rounded-md px-1.5 font-mono text-[11.5px] text-muted hover:bg-panel-3 hover:text-fg">
          {tab.zoom}%
        </button>
      )}
      {tab && <KeyButton tab={tab} />}
      {children}
    </div>
  )
}

/**
 * Nút chìa khoá: số mục trong kho mật khẩu cho tên miền của trang. Bấm: hiện lại bong bóng "Lưu mật khẩu?" đang chờ của
 * tab, không có thì mở Cài đặt → Mật khẩu lọc theo tên miền.
 */
function KeyButton({ tab }: { tab: BrowserTab }): React.JSX.Element | null {
  const t = useT()
  const items = useCredentials((s) => s.items)
  const open = useUi((s) => s.openSettings)
  const host = hostOf(tab.url)
  if (!host) return null
  const n = items.filter((i) => hostMatches(host, i.domains)).length
  const tip = n ? t('browser.key.count', { count: n, host }) : t('browser.key.none', { host })
  return (
    <button
      type="button"
      data-tip={tip}
      aria-label={tip}
      onClick={() => void window.stag.credentials.reopen(tab.id).then((shown) => !shown && open('passwords', { credentialSearch: host }))}
      className={`mr-0.5 inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12px] hover:bg-panel-3 ${n ? 'text-accent' : 'text-dim hover:text-fg'}`}
    >
      <Icon name="key" size="s" />
      {n > 0 && <span className="font-semibold">{n}</span>}
    </button>
  )
}

/** Menu ⋮ của pane: việc ít dùng (mở ngoài, DevTools, dev server, xoá dữ liệu trang). Ẩn view trang khi mở (view nằm đè HTML). */
function BrowserMenu({ wsId, tab, onClose, onSource }: { wsId: string; tab: BrowserTab | undefined; onClose: () => void; onSource: () => void }): React.JSX.Element {
  const t = useT()
  const b = window.stag.browser
  useEffect(() => {
    const ui = useUi.getState()
    ui.modalOpened()
    return () => ui.modalClosed()
  }, [])
  const web = !!tab && /^https?:\/\//i.test(tab.url)
  const run = (fn: () => void) => () => {
    fn()
    onClose()
  }
  return (
    <div className="min-w-[220px] rounded-lg border border-line-2 bg-panel-2 p-1 text-[13px] shadow-xl">
      <MenuItem label={t('browser.tab.new')} onClick={run(() => void b.newTab(wsId))} />
      <MenuItem label={t('browser.menu.devServer')} onClick={run(() => void b.newTab(wsId))} />
      {web && <MenuItem label={t('browser.menu.external')} onClick={run(() => window.open(tab.url))} />}
      {tab && !isBlankTab(tab) && <MenuItem label={tab.devtools ? t('browser.devtools.close') : t('browser.devtools.open')} hint="F12" onClick={run(() => void b.toggleDevTools(wsId, tab.id))} />}
      <MenuItem label={t('browser.menu.inspectSource')} onClick={run(onSource)} />
      {tab && <MenuItem label={t('browser.tab.close')} onClick={run(() => void b.closeTab(wsId, tab.id))} />}
      <div className="my-1 h-px bg-line" />
      <MenuItem label={t('browser.menu.clearData')} danger onClick={run(() => void b.clearData(wsId))} />
    </div>
  )
}

/** Agent xin mở trang ngoài localhost: hỏi người dùng (hộp thoại đầu hàng đợi). */
export function BrowserAskDialog(): React.JSX.Element | null {
  const t = useT()
  const ask = useBrowser((s) => s.asks[0])
  const answer = useBrowser((s) => s.answer)
  const allowAlways = useBrowser((s) => s.allowAlways)
  if (!ask) return null
  return (
    <Modal
      title={t('browser.ask.title')}
      footer={
        <>
          <Button onClick={() => answer(ask.id, false)}>{t('common.deny')}</Button>
          {/* Lưu Cài đặt hỏng thì vẫn cho phép lần này (allowAlways luôn trả lời). */}
          <Button onClick={() => void allowAlways(ask).catch(() => {})}>{t('browser.ask.always')}</Button>
          <Button primary onClick={() => answer(ask.id, true)}>
            {t('common.allow')}
          </Button>
        </>
      }
    >
      <p>{tx('browser.ask.wants', { name: <b>{ask.agentName}</b> })}</p>
      <p className="mt-2 break-all rounded-md bg-panel-2 px-3 py-2 font-mono text-[12px]">{ask.url}</p>
      <p className="mt-3 text-[12px] text-muted">
        {tx('browser.ask.note', { origin: <span className="font-mono">{ask.origin}</span> })}
      </p>
    </Modal>
  )
}
