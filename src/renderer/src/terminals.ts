import { Terminal, type ILink } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { composerFor } from './store/chat'
import { useWindowPicker } from './store/computer'
import { TERMINAL_PALETTES, type Theme } from '@shared/theme'
import type { AgentKind } from '@shared/types'
import { t } from '@shared/i18n'
import { isSoftNewlineKey, SOFT_NEWLINE, wantsSoftNewline } from './terminalKeys'
import { existing, findPaths, findUrls, homeOf, joinCells, openPath, openRel, resolvePath, type TermCell } from './pathLinks'

/**
 * Terminal của từng agent sống ngoài React: khi ô gắn lại (đóng / mở ô, đổi workspace), phần tử DOM của terminal
 * được chuyển sang ô mới chứ không tạo lại, nên không mất nội dung và không ngắt phiên.
 */
interface Entry {
  term: Terminal
  fit: FitAddon
  el: HTMLDivElement
  opened: boolean
  /** Đã canh theo ô thật ít nhất một lần (chưa thì cols / rows chỉ là mặc định của xterm). */
  fitted: boolean
  ptyId: string | null
  /** Chữ đang có không đủ hoặc đã cũ (tiến trình do cửa sổ khác mở, tab vừa ở cửa sổ khác): lúc gắn vào ô thì xin main phát lại. */
  stale: boolean
  /** Đang phát lại: câu hỏi của chương trình nằm trong chữ cũ, xterm không được trả lời lần nữa. */
  muted: boolean
  input: { dispose: () => void } | null
  /** Kích thước đã báo cho tiến trình gần nhất, và hẹn giờ báo kích thước mới. */
  sent: { cols: number; rows: number } | null
  resizeTimer: ReturnType<typeof setTimeout> | null
  /** Ô Claude / Codex: Shift+Enter xuống dòng thay vì gửi tin (xem terminalKeys.ts). */
  softNewline: boolean
  /** Link trong terminal (đường dẫn file, http): Ctrl+bấm để mở. */
  links: TerminalLinks
}

/** Chờ người dùng ngừng kéo (pane browser, khe giữa các ô) rồi mới báo kích thước cho tiến trình. */
const RESIZE_DEBOUNCE_MS = 80

const entries = new Map<string, Entry>()
const agentByPty = new Map<string, string>()
/** Dữ liệu tới trước khi terminal kịp gắn với agent. */
const pending = new Map<string, string[]>()
/** Giữ tối đa chừng này ký tự output chưa gắn cho mỗi tiến trình (pty của workspace chưa mở vẫn chạy và in ra). */
const PENDING_MAX = 256_000
/** Tiến trình đã thoát trước khi kịp gắn với agent (thoát ngay lúc mở): ptyId → mã thoát. */
const exitedEarly = new Map<string, number>()
const exitListeners = new Set<(agentId: string, ptyId: string, code: number) => void>()
let busStarted = false

/** Màu terminal hiện tại (store/theme.ts đặt): đủ 16 màu ANSI, sáng hoặc tối. */
let palette: Theme = document.documentElement.dataset.theme === 'light' && !('termdark' in document.documentElement.dataset) ? 'light' : 'dark'

/** Đổi màu mọi terminal đang mở ngay, không mở lại phiên. */
export function setTerminalTheme(t: Theme): void {
  if (t === palette) return
  palette = t
  for (const e of entries.values()) e.term.options.theme = TERMINAL_PALETTES[t]
}

export function startTerminalBus(): void {
  if (busStarted) return
  busStarted = true
  window.stag.pty.onAnyData((ptyId, data) => {
    const agentId = agentByPty.get(ptyId)
    const e = agentId && entries.get(agentId)
    // Terminal cũ: bản phát lại từ main sẽ có đủ phần này.
    if (e) return e.stale ? undefined : e.term.write(data)
    bufferPending(ptyId, data)
  })
  window.stag.pty.onReplay((ptyId, { data, cols, rows }) => {
    const agentId = agentByPty.get(ptyId)
    const e = agentId ? entries.get(agentId) : undefined
    if (!e?.stale) return
    e.stale = false
    e.muted = true
    e.term.reset()
    // Đúng cỡ lúc chữ được in ra thì mới xuống dòng đúng; xong mới canh theo ô.
    if (cols && rows) e.term.resize(cols, rows)
    e.term.write(data, () => {
      e.muted = false
      fitTerminal(agentId!)
    })
  })
  window.stag.pty.onAnyExit((ptyId, { exitCode }) => {
    const agentId = agentByPty.get(ptyId)
    if (!agentId) {
      // Chưa gắn: có thể là phiên vừa mở mà thoát ngay, trước cả khi app nhận kết quả mở phiên. Nhớ lại để bindPty báo.
      exitedEarly.set(ptyId, exitCode)
      if (exitedEarly.size > 50) {
        const old = exitedEarly.keys().next().value!
        exitedEarly.delete(old)
        pending.delete(old)
      }
      return
    }
    pending.delete(ptyId)
    agentByPty.delete(ptyId)
    const e = entries.get(agentId)
    if (e && e.ptyId === ptyId) {
      e.ptyId = null
      e.input?.dispose()
      e.input = null
      e.term.write(`\r\n\x1b[90m[${t('agents.term.closed', { code: String(exitCode) })}]\x1b[0m\r\n`)
    }
    exitListeners.forEach((fn) => fn(agentId, ptyId, exitCode))
  })
}

export function onAgentExit(fn: (agentId: string, ptyId: string, code: number) => void): () => void {
  exitListeners.add(fn)
  return () => exitListeners.delete(fn)
}

/** Cỡ chữ mọi terminal (Settings → Chung → Terminal). */
let fontSize = 13

/** Đang chạy hiệu ứng đổi kiểu xếp / phóng to / thu về của lưới ô: ô đổi cỡ mỗi khung hình, chỉ canh terminal một lần lúc xong. */
let fitSuspended = false

export function suspendFit(on: boolean): void {
  fitSuspended = on
  if (!on) for (const agentId of entries.keys()) fitTerminal(agentId)
}

/** Đổi cỡ chữ: áp cho terminal đang có rồi canh lại kích thước (số cột/dòng đổi theo). */
export function setTerminalFontSize(size: number): void {
  if (size === fontSize) return
  fontSize = size
  for (const [agentId, e] of entries) {
    e.term.options.fontSize = size
    fitTerminal(agentId)
  }
}

function entry(agentId: string): Entry {
  let e = entries.get(agentId)
  if (!e) {
    const el = document.createElement('div')
    el.style.width = '100%'
    el.style.height = '100%'
    const term = new Terminal({
      // Phông riêng cho terminal (không theo --font-mono của giao diện): TUI của Claude / Codex vẽ khung bằng ký tự Unicode.
      fontFamily: "'Cascadia Mono', 'Cascadia Code', Consolas, monospace",
      fontSize,
      cursorBlink: true,
      allowProposedApi: true,
      theme: TERMINAL_PALETTES[palette],
      // Chữ mờ của Claude Code là SGR 2 (xterm vẽ bằng màu chữ nhạt đi một nửa) → trên nền trắng chỉ ~3:1. xterm tự đẩy
      // màu chữ lên cho đủ 4.5:1 với nền (cả hai chế độ).
      minimumContrastRatio: 4.5,
      // Link OSC 8 (chương trình tự gắn): cũng Ctrl+bấm. Mặc định xterm hỏi bằng confirm() rồi mở ở lần bấm thường.
      // Chữ hiện ra có thể khác địa chỉ thật: rê chuột thì hiện địa chỉ.
      linkHandler: { allowNonHttpProtocols: true, activate: (ev, uri) => withCtrl(ev) && openUri(agentId, uri), hover: (_ev, uri) => (el.title = uri), leave: () => el.removeAttribute('title') }
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    const created: Entry = { term, fit, el, opened: false, fitted: false, ptyId: null, stale: false, muted: false, input: null, sent: null, resizeTimer: null, softNewline: false, links: terminalLinks(term, agentId) }
    term.attachCustomKeyEventHandler((ev) => clipboardKey(term, ev) && newlineKey(created, ev) && windowKey(created, agentId, ev))
    entries.set(agentId, created)
    e = created
  }
  return e
}

// ---------- link ----------

interface TerminalLinks {
  /** Gọi một lần sau term.open. */
  opened: () => void
  dispose: () => void
}

/** Một dòng bị bẻ thành nhiều hàng: ghép tối đa chừng này hàng mỗi phía. */
const WRAP_MAX = 10

const withCtrl = (ev: MouseEvent | KeyboardEvent): boolean => ev.ctrlKey || ev.metaKey

/** Link OSC 8: http(s) mở ở trình duyệt hệ thống, file:// mở ở tab Files; kiểu khác bỏ qua. */
function openUri(agentId: string, uri: string): void {
  if (/^https?:\/\//i.test(uri)) {
    window.open(uri)
    return
  }
  if (!/^file:/i.test(uri)) return
  // file:///C:/a%20b.ts hoặc file://<tên máy>/C:/a.ts.
  const path = uri.replace(/^file:\/\/[^/]*\/(?=[a-z]:)/i, '').replace(/^file:\/\//i, '')
  let text = path
  try {
    text = decodeURIComponent(path)
  } catch {
    // Giữ nguyên chữ.
  }
  void Promise.resolve(homeOf(agentId)).then((home) => home && openPath(home.wsId, agentId, text))
}

/** Chữ của cả dòng chứa hàng `y` (từ 0), kể cả khi bị bẻ thành nhiều hàng. */
function wrappedLine(term: Terminal, y: number): { text: string; at: ReturnType<typeof joinCells>['at']; top: number } | null {
  const buf = term.buffer.active
  if (!buf.getLine(y)) return null
  let top = y
  while (top > 0 && y - top < WRAP_MAX && buf.getLine(top)?.isWrapped) top--
  let end = y
  while (end - y < WRAP_MAX && buf.getLine(end + 1)?.isWrapped) end++
  const rows: TermCell[][] = []
  const cell = buf.getNullCell()
  for (let i = top; i <= end; i++) {
    const line = buf.getLine(i)
    const row: TermCell[] = []
    // Hàng của buffer có thể còn dài hơn số cột hiện tại sau khi thu hẹp ô.
    for (let x = 0; line && x < Math.min(line.length, term.cols); x++) {
      const c = line.getCell(x, cell)
      row.push({ chars: c?.getChars() ?? '', width: c?.getWidth() ?? 1 })
    }
    rows.push(row)
  }
  return { ...joinCells(rows), top }
}

/**
 * Rê chuột: gạch chân đường dẫn có thật trong workspace và link http(s); Ctrl+bấm mở. Bấm thường giữ nguyên (chọn chữ,
 * TUI dùng chuột); con trỏ hình bàn tay chỉ hiện khi giữ Ctrl.
 */
function terminalLinks(term: Terminal, agentId: string): TerminalLinks {
  let seq = 0
  let hovered: ILink | null = null
  let screen: HTMLElement | null = null

  const pointer = (on: boolean): void => {
    if (hovered?.decorations) hovered.decorations.pointerCursor = on
  }
  const onKey = (ev: KeyboardEvent): void => pointer(withCtrl(ev))
  const hover = (link: ILink | null): void => {
    if (link && !hovered) {
      window.addEventListener('keydown', onKey, true)
      window.addEventListener('keyup', onKey, true)
    } else if (!link && hovered) {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
    }
    hovered = link
  }
  // TUI đang nhận chuột: Ctrl+bấm vào link là của app, không gửi thêm cú bấm vào phiên. xterm nghe chuột cho phiên ở phần
  // tử ngoài, cho link ở chính phần tử này, nên chặn ở đây vẫn mở được link.
  const onDown = (ev: MouseEvent): void => {
    if (!hovered || !withCtrl(ev) || term.modes.mouseTrackingMode === 'none') return
    ev.preventDefault()
    ev.stopPropagation()
  }

  const link = (text: string, range: ILink['range'], open: () => void): ILink => {
    const l: ILink = {
      text,
      range,
      decorations: { underline: true, pointerCursor: false },
      activate: (ev) => {
        if (withCtrl(ev)) open()
      },
      hover: (ev) => {
        hover(l)
        // xterm gắn `decorations` sống sau khi gọi hover.
        queueMicrotask(() => hovered === l && pointer(withCtrl(ev)))
      },
      leave: () => {
        if (hovered === l) hover(null)
      },
      dispose: () => {
        if (hovered === l) hover(null)
      }
    }
    return l
  }

  const provider = term.registerLinkProvider({
    provideLinks: (bufferLine, callback) => {
      const n = ++seq
      const row = wrappedLine(term, bufferLine - 1)
      if (!row?.text.trim()) return callback(undefined)
      const { text, at, top } = row
      const range = (start: number, end: number): ILink['range'] => ({
        start: { x: at[start].x + 1, y: top + at[start].y + 1 },
        end: { x: at[end - 1].x + at[end - 1].w, y: top + at[end - 1].y + 1 }
      })
      const here = (r: ILink['range']): boolean => r.start.y <= bufferLine && r.end.y >= bufferLine
      const urls = findUrls(text)
        .map((u) => link(u.url, range(u.start, u.end), () => void window.open(u.url)))
        .filter((l) => here(l.range))
      const done = (paths: ILink[]): void => {
        // Đã có lần hỏi mới hơn (chuột sang hàng khác, màn hình vẽ lại): trả lời muộn sẽ gắn nhầm hàng.
        if (n === seq) callback(urls.length || paths.length ? [...urls, ...paths] : undefined)
      }

      const home = homeOf(agentId)
      const withHome = (h: Awaited<typeof home>): void => {
        if (!h) return done([])
        const hits = findPaths(text, h.root)
          .filter((p) => here(range(p.start, p.end)))
          .map((p) => ({ ...p, rels: resolvePath(p.path, h.root, h.folder) }))
          .filter((p) => p.rels.length)
        if (!hits.length) return done([])
        const withFiles = (files: Set<string>): void => {
          const taken: Array<{ start: number; end: number }> = []
          const out: ILink[] = []
          for (const p of hits) {
            const rel = p.rels.find((x) => files.has(x))
            if (!rel || taken.some((x) => p.start < x.end && x.start < p.end)) continue
            taken.push(p)
            out.push(link(text.slice(p.start, p.end), range(p.start, p.end), () => void openRel(h.wsId, rel, p.line)))
          }
          done(out)
        }
        const files = existing(h.wsId, [...new Set(hits.flatMap((p) => p.rels))])
        if (files instanceof Set) withFiles(files)
        else void files.then(withFiles)
      }
      if (home instanceof Promise) void home.then(withHome)
      else withHome(home)
    }
  })

  return {
    opened: () => {
      screen = term.element?.querySelector<HTMLElement>('.xterm-screen') ?? null
      screen?.addEventListener('mousedown', onDown)
    },
    dispose: () => {
      seq++
      hover(null)
      screen?.removeEventListener('mousedown', onDown)
      provider.dispose()
    }
  }
}

/**
 * Chép / dán kiểu Windows Terminal. Mặc định xterm đổi Ctrl+V thành ^V và Ctrl+C thành ^C gửi thẳng vào phiên (chặn luôn
 * sự kiện paste của trình duyệt), nên không dán được gì từ ngoài vào. Ctrl+V / Ctrl+Shift+V: dán chữ, hoặc ảnh (qua file
 * PNG tạm, xem pty.clipboard). Ctrl+C khi đang bôi đen: chép rồi bỏ bôi đen; không bôi đen thì vẫn là ^C để ngắt.
 * Trả false = xterm bỏ qua phím này.
 */
function clipboardKey(term: Terminal, ev: KeyboardEvent): boolean {
  if (!ev.ctrlKey || ev.altKey || ev.metaKey) return true
  const key = ev.key.toLowerCase()
  const copy = key === 'c' && term.hasSelection()
  if (key !== 'v' && !copy) return true
  // Chặn cả keypress / keyup của tổ hợp này; chỉ làm việc ở keydown. preventDefault để trình duyệt không dán thêm lần nữa.
  ev.preventDefault()
  if (ev.type !== 'keydown') return false
  if (copy) {
    void navigator.clipboard.writeText(term.getSelection())
    term.clearSelection()
  } else {
    void window.stag.pty.clipboard().then((clip) => {
      if (!clip) return
      if ('text' in clip) term.paste(clip.text)
      else term.paste(/\s/.test(clip.imagePath) ? `"${clip.imagePath}"` : clip.imagePath)
    })
  }
  return false
}

/**
 * Shift+Enter trong ô Claude / Codex: gửi Alt+Enter (ESC CR) để CLI xuống dòng; mặc định xterm gửi '\r' như Enter nên
 * tin bị gửi luôn. Ô Terminal (PowerShell…) giữ nguyên. Trả false = xterm bỏ qua phím này.
 */
function newlineKey(e: Entry, ev: KeyboardEvent): boolean {
  if (!e.softNewline || !isSoftNewlineKey(ev)) return true
  // Như clipboardKey: chặn cả keypress / keyup, chỉ gửi ở keydown.
  ev.preventDefault()
  if (ev.type === 'keydown' && e.ptyId) window.stag.pty.write(e.ptyId, SOFT_NEWLINE)
  return false
}

/**
 * Ctrl+Shift+2 trong ô Claude / Codex: mở bảng chọn cửa sổ Windows (computer use). `@` trong CLI là gợi ý file của
 * chính CLI, nên stag.ai dùng phím riêng. Ô Terminal thường giữ nguyên. Trả false = xterm bỏ qua phím này.
 */
function windowKey(e: Entry, agentId: string, ev: KeyboardEvent): boolean {
  if (!e.softNewline || !ev.ctrlKey || !ev.shiftKey || ev.altKey || ev.metaKey || ev.code !== 'Digit2') return true
  ev.preventDefault()
  if (ev.type === 'keydown') useWindowPicker.getState().open(agentId)
  return false
}

/** Tab của terminal đã sang cửa sổ khác: chữ ở đây ngừng cập nhật, về lại thì phát lại từ main. */
export function leaveTerminal(agentId: string): void {
  const e = entries.get(agentId)
  if (e) e.stale = true
}

/** Gắn terminal của agent vào một ô; trả về hàm gỡ ra. */
export function attachTerminal(agentId: string, host: HTMLElement): () => void {
  const e = entry(agentId)
  host.appendChild(e.el)
  if (!e.opened) {
    e.term.open(e.el)
    e.opened = true
    e.links.opened()
  }
  if (e.stale && e.ptyId) window.stag.pty.replay(e.ptyId)
  else fitTerminal(agentId)
  return () => {
    if (e.el.parentElement === host) host.removeChild(e.el)
  }
}

/**
 * Canh lại kích thước theo ô ngay (để hình không giật), còn việc báo cho tiến trình thì gom lại:
 * kéo pane gọi hàm này mỗi khung hình, mỗi lần báo là Claude TUI vẽ lại cả màn hình.
 */
export function fitTerminal(agentId: string): void {
  const e = entries.get(agentId)
  if (fitSuspended || !e || !e.opened || !e.el.isConnected || e.el.clientWidth === 0 || e.el.clientHeight === 0) return
  e.fit.fit()
  e.fitted = true
  lastFit = { cols: e.term.cols, rows: e.term.rows }
  if (e.resizeTimer) clearTimeout(e.resizeTimer)
  e.resizeTimer = setTimeout(() => {
    e.resizeTimer = null
    sendSize(e)
  }, RESIZE_DEBOUNCE_MS)
}

/** Báo kích thước cho tiến trình, bỏ qua nếu không đổi so với lần báo trước. */
function sendSize(e: Entry, force = false): void {
  if (!e.ptyId) return
  const { cols, rows } = e.term
  if (!force && e.sent && e.sent.cols === cols && e.sent.rows === rows) return
  e.sent = { cols, rows }
  window.stag.pty.resize(e.ptyId, cols, rows)
}

/** Cỡ của ô canh gần nhất: đoán cỡ cho phiên mở khi ô của nó chưa hiện. */
let lastFit = { cols: 120, rows: 32 }

/** Cỡ terminal để mở phiên. Ô chưa hiện lần nào (workspace / tab chưa mở): lấy theo ô canh gần nhất, canh lại khi ô hiện. */
export function terminalSize(agentId: string): { cols: number; rows: number } {
  const e = entry(agentId)
  const t = e.term
  if (!e.fitted) t.resize(lastFit.cols, lastFit.rows)
  return { cols: t.cols, rows: t.rows }
}

/** Thêm output chưa gắn, bỏ phần cũ nhất khi quá PENDING_MAX. */
function bufferPending(ptyId: string, data: string): void {
  const list = pending.get(ptyId) ?? []
  list.push(data)
  let size = list.reduce((n, c) => n + c.length, 0)
  while (size > PENDING_MAX && list.length > 1) size -= list.shift()!.length
  pending.set(ptyId, list)
}

/**
 * Nối terminal của agent với một tiến trình. false = tiến trình đã thoát trước khi kịp nối (in dòng "phiên đã đóng",
 * báo các listener thoát): bên gọi không được coi phiên là đang chạy. `stale`: tiến trình đã chạy từ trước, chưa có đủ chữ của nó.
 */
export function bindPty(agentId: string, ptyId: string, kind: AgentKind, stale = false): boolean {
  const e = entry(agentId)
  e.softNewline = wantsSoftNewline(kind)
  if (e.ptyId === ptyId) return true
  e.input?.dispose()
  e.input = null
  for (const chunk of pending.get(ptyId) ?? []) e.term.write(chunk)
  pending.delete(ptyId)
  const code = exitedEarly.get(ptyId)
  if (code !== undefined) {
    exitedEarly.delete(ptyId)
    e.ptyId = null
    e.term.write(`\r\n\x1b[90m[${t('agents.term.closed', { code: String(code) })}]\x1b[0m\r\n`)
    exitListeners.forEach((fn) => fn(agentId, ptyId, code))
    return false
  }
  e.ptyId = ptyId
  agentByPty.set(ptyId, agentId)
  e.input = e.term.onData((data) => e.muted || window.stag.pty.write(ptyId, data))
  e.sent = null
  e.stale = stale
  // Terminal không hiện ở cửa sổ này thì cỡ là việc của cửa sổ đang hiện nó.
  if (!e.opened || !e.el.isConnected) return true
  if (stale) window.stag.pty.replay(ptyId)
  else sendSize(e, true)
  return true
}

/**
 * Dán chữ vào terminal của agent như người dùng dán (gõ bằng giọng nói): xterm tự bọc bracketed paste nếu chương trình
 * bật (Claude Code, Codex) nên xuống dòng không gửi tin giữa chừng. Chỉ nhấn Enter khi `submit` (người dùng nói "gửi").
 * false = ô không có phiên đang chạy.
 * Ô chat (store/chat.ts): chữ đi vào ô soạn tin của ô đó, "gửi" = gửi tin.
 */
export function pasteIntoTerminal(agentId: string, text: string, submit = false): boolean {
  const composer = composerFor(agentId)
  if (composer) return composer.insert(text, submit)
  const e = entries.get(agentId)
  if (!e?.ptyId) return false
  const ptyId = e.ptyId
  // Chương trình không bật bracketed paste (vd. Windows PowerShell 5.1): xuống dòng khi dán = Enter, dòng đầu chạy luôn.
  // Gộp thành một dòng để không bao giờ tự gửi.
  if (text) e.term.paste(e.term.modes.bracketedPasteMode ? text : text.replace(/\s*\r?\n\s*/g, ' '))
  // Enter tách khỏi phần dán một chút để chương trình xử lý xong đoạn dán trước.
  if (submit) setTimeout(() => window.stag.pty.write(ptyId, '\r'), text ? 80 : 0)
  e.term.focus()
  return true
}

/** Chữ ở `lines` dòng cuối của terminal (lấy từ code đang hiện trong ô làm gợi ý giọng nói). */
export function terminalText(agentId: string, lines = 200): string {
  const b = entries.get(agentId)?.term.buffer.active
  if (!b) return ''
  const out: string[] = []
  for (let i = Math.max(0, b.length - lines); i < b.length; i++) out.push(b.getLine(i)?.translateToString(true) ?? '')
  return out.join('\n')
}

/** Dòng cuối có chữ của terminal (xem trước ở dải ô nhỏ của chế độ tập trung). */
export function terminalLastLine(agentId: string): string {
  const b = entries.get(agentId)?.term.buffer.active
  if (!b) return ''
  for (let i = b.length - 1; i >= Math.max(0, b.length - 40); i--) {
    const t = b.getLine(i)?.translateToString(true).trim()
    if (t) return t
  }
  return ''
}

export function focusTerminal(agentId: string): void {
  entries.get(agentId)?.term.focus()
}

export function disposeTerminal(agentId: string): void {
  const e = entries.get(agentId)
  if (!e) return
  if (e.resizeTimer) clearTimeout(e.resizeTimer)
  e.input?.dispose()
  e.links.dispose()
  if (e.ptyId) agentByPty.delete(e.ptyId)
  e.term.dispose()
  e.el.remove()
  entries.delete(agentId)
}
