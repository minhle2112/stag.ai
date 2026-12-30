import { BrowserWindow, screen } from 'electron'
import { IPC, type PaneDrag, type PaneDrop } from '@shared/ipc'
import type { Theme } from '@shared/theme'
import { t } from '@shared/i18n'
import { appWindows } from './appWindows'

interface Point {
  x: number
  y: number
}

/** Một cửa sổ của app: khoá `null` = cửa sổ chính, còn lại là `<workspace>|<khung>` của cửa sổ riêng. */
export interface DragWindow {
  key: string | null
  bounds: Point & { width: number; height: number }
}

/**
 * Thả tab ở `at` thì nó đi đâu. `windows` xếp từ trên xuống; `from` = cửa sổ tab đang đứng; `home` = con trỏ còn ở trong khung của tab
 * (thả ở đó là thôi). Ngoài khung mà vẫn trong cửa sổ chính cũng là mở cửa sổ mới: cửa sổ phóng to hết màn hình thì không có "bên ngoài".
 */
export function dropTarget(at: Point, windows: readonly DragWindow[], from: string | null, wsId: string, home: boolean): PaneDrop['to'] {
  const top = windows.find(({ bounds: b }) => at.x >= b.x && at.x < b.x + b.width && at.y >= b.y && at.y < b.y + b.height)
  if (!top) return 'new'
  if (top.key === from) return home ? null : 'new'
  if (top.key === null) return { panel: 'side' }
  const [ws, id] = top.key.split('|')
  return ws === wsId ? { panel: id } : 'new'
}

/** Con trỏ nằm ở chỗ này của thẻ (như Claude Desktop): cửa sổ mới cũng mở lệch đúng chừng đó, tab nằm ngay dưới chuột. */
export const GRAB = { x: 120, y: 14 }
const GHOST = { width: 420, height: 200 }
/** Lề quanh thẻ, chỗ cho bóng đổ. */
const EDGE = 16
/** Kéo xong giữ cửa sổ thẻ thêm chừng này cho lần kéo sau. */
const KEEP_MS = 20_000

const COLORS: Record<Theme, string> = {
  light: '--fg:#1a1c1f;--box:#fff;--tint:rgba(226,243,239,.94);--accent:#06705d;--on:#fff',
  dark: '--fg:#e8ecf0;--box:#22272d;--tint:rgba(18,38,36,.94);--accent:#2de2c0;--on:#03201a'
}

const HTML = `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}html,body{height:100%;overflow:hidden;background:transparent;font:600 13px "Segoe UI",system-ui,sans-serif;color:var(--fg);user-select:none}
div{position:absolute;opacity:0;transition:opacity .12s ease-out}
body[data-is=card] #card,body[data-is=name] #name{opacity:1}
#card{left:${EDGE}px;top:${EDGE}px;width:240px;height:160px;border:2px solid var(--accent);border-radius:8px;background:var(--tint);box-shadow:0 6px 14px rgba(0,0,0,.18)}
#card b{display:block;padding:6px 12px;font-weight:600;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
#card span{position:absolute;left:50%;top:52%;transform:translate(-50%,-50%);padding:6px 11px;border-radius:99px;background:var(--accent);color:var(--on);white-space:nowrap}
#name{left:${EDGE + GRAB.x + 12}px;top:${EDGE + GRAB.y + 16}px;max-width:${GHOST.width - EDGE * 2 - GRAB.x - 12}px;padding:5px 12px;border-radius:99px;background:var(--box);box-shadow:0 2px 10px rgba(0,0,0,.22);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
</style><body><div id="card"><b></b><span></span></div><div id="name"></div></body>`

/** Kéo một tab ra khỏi hàng: thẻ đi theo con trỏ (cửa sổ riêng, vì con trỏ ra ngoài cửa sổ app), cửa sổ sẽ nhận tab được phủ màu. */
export class TabDrag {
  private ghost: BrowserWindow | null = null
  private ready: Promise<void> = Promise.resolve()
  private look = ''
  private hinted: BrowserWindow | null = null
  private last: { drop: PaneDrop } | null = null
  private bin: NodeJS.Timeout | null = null

  constructor(private readonly theme: () => Theme) {}

  /** null = con trỏ về lại hàng tab, hoặc đã bỏ. */
  move(source: BrowserWindow, d: PaneDrag | null): void {
    if (!d) return this.end()
    const at = screen.getCursorScreenPoint()
    const list = appWindows()
    const from = list.find((w) => w.win === source)
    if (!from) return this.end()
    const to = dropTarget(at, list.map(({ key, win }) => ({ key, bounds: win.getBounds() })), from.key, d.wsId, d.home)
    this.last = { drop: { to, at } }
    const panel = to && to !== 'new' ? to.panel : null
    this.hint(panel ? (list.find((w) => w.key === (panel === 'side' ? null : `${d.wsId}|${panel}`))?.win ?? null) : null)
    this.show(at, to === 'new' ? 'card' : 'name', d.label)
  }

  drop(): PaneDrop {
    const drop = this.last?.drop ?? { to: null, at: { x: 0, y: 0 } }
    this.end()
    return drop
  }

  private end(): void {
    this.last = null
    this.hint(null)
    this.look = ''
    if (!this.ghost || this.ghost.isDestroyed()) return
    this.ghost.hide()
    if (this.bin) clearTimeout(this.bin)
    this.bin = setTimeout(() => this.ghost?.destroy(), KEEP_MS)
  }

  private hint(win: BrowserWindow | null): void {
    if (win === this.hinted) return
    for (const w of [this.hinted, win]) if (w && !w.isDestroyed()) w.webContents.send(IPC.paneDropHint, w === win)
    this.hinted = win
  }

  private show(at: Point, kind: 'card' | 'name', label: string): void {
    const win = this.window()
    win.setBounds({ x: at.x - GRAB.x - EDGE, y: at.y - GRAB.y - EDGE, ...GHOST })
    const look = JSON.stringify([kind, label.slice(0, 200), t('dock.popOut'), COLORS[this.theme()]])
    if (look === this.look) return
    this.look = look
    void this.ready
      .then(() => {
        if (win.isDestroyed() || this.look !== look) return
        const js = `{const [k,l,h,c]=${look};document.documentElement.style.cssText=c;document.querySelector('b').textContent=l;document.querySelector('span').textContent=h;document.getElementById('name').textContent=l;document.body.dataset.is=k}`
        return win.webContents.executeJavaScript(js).then(() => void (this.look === look && !win.isDestroyed() && !win.isVisible() && win.showInactive()))
      })
      .catch(() => {})
  }

  private window(): BrowserWindow {
    if (this.bin) clearTimeout(this.bin)
    this.bin = null
    if (this.ghost && !this.ghost.isDestroyed()) return this.ghost
    const win = new BrowserWindow({
      ...GHOST,
      frame: false,
      transparent: true,
      resizable: false,
      focusable: false,
      skipTaskbar: true,
      show: false,
      hasShadow: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
    })
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setIgnoreMouseEvents(true)
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    this.ghost = win
    this.ready = win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(HTML)}`)
    return win
  }
}
