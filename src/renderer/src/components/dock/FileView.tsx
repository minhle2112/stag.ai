// Nội dung file đang mở của tab Files: chọn cách xem theo loại file (bộ xem ở components/preview), tự đọc lại khi file
// đổi trên đĩa mà giữ chỗ đang cuộn.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Workspace } from '@shared/types'
import { useLocale, useT } from '../../i18n'
import { openPane, type FileTab } from '../../store/dock'
import { CodeView, LINE_H } from '../preview/CodeView'
import { DocxView, FontView, HtmlView, ImageView, Note, OtherView, PdfView, PptxView, SheetView, ZipView } from '../preview/previewers'
import { extOf, fileUrl, previewKind } from '../preview/stacks'
import { findHeadingEl } from '../vault/scroll'
import { splitLines, symbolsOf, type CodeSymbol } from '../preview/code'
import { renderNote } from '../vault/markdown'
import { NOTE_PROSE } from '../vault/noteProse'
import type { EditorStatus } from '../vault/SourceEditor'
import { FileEditor } from './FileEditor'
import { resolveRel } from './fileSearch'
import { carryMap } from '../../store/carry'
import { lineScroller, showLine, type LinePlace } from './filePlace'
import { usePoll } from './FileTree'
import { mediaSavers, restoreMedia } from './mediaPlace'
import { VideoView } from './VideoView'
import { usePaneZoom } from '../../zoom'
import { holdBlock, holdLine } from '../../keepPlace'

const STAT_MS = 2000
/** Thời gian chờ nội dung dựng đủ dài để cuộn về chỗ cũ (PDF, Word dựng dần). */
const RESTORE_MS = 3000
/** Chờ file bắt đầu hiện ra, tối đa chừng này (ổ mạng, Google Drive đọc chậm). */
const WAIT_MS = 30_000

/** File có bản hiển thị riêng, khác chữ của nó: xem chữ thì vào Sửa. */
export const hasSource = (rel: string): boolean => {
  const kind = previewKind(rel)
  return kind === 'markdown' || kind === 'html' || ['svg', 'csv', 'tsv'].includes(extOf(rel))
}

/** File chữ: sửa bằng tay được trong app. */
export const canEdit = (rel: string): boolean => previewKind(rel) === 'text' || hasSource(rel)

/** Chỗ đang đọc của file chữ, theo tab + file: tab của khung bên tháo ra khi chuyển tab. */
const places = new Map<string, LinePlace>()
/** Chỗ đang cuộn của loại file khác, theo tab + file + kiểu xem. */
const scrolls = new Map<string, number>()
/** Lần nhảy tới dòng đã làm, theo tab (không nhảy lại khi quay về tab). */
const jumped = new Map<string, number>()
carryMap('places', places)
carryMap('scrolls', scrolls)
carryMap('jumped', jumped)

/** Nửa kia bị đóng / mở lại nên khung này đổi mã: mang theo chỗ đang đọc của file. */
export function movePlace(wsId: string, from: string, to: string, rel: string): void {
  const [a, b] = [`${wsId}|${from}`, `${wsId}|${to}`]
  const place = places.get(`${a}|${rel}`)
  if (place) places.set(`${b}|${rel}`, place)
  for (const [key, top] of [...scrolls]) if (key.startsWith(`${a}|${rel}|`)) scrolls.set(b + key.slice(a.length), top)
  const at = jumped.get(a)
  if (at) jumped.set(b, at)
}

/** Nơi gọi đặt `key` theo file: mỗi file một lần dựng mới. */
export function FileView({
  ws,
  tabKey,
  rel,
  editing,
  goto,
  seek,
  onOutline,
  onOpen,
  onStatus
}: {
  ws: Workspace
  tabKey: string
  rel: string
  /** Sửa bằng tay thay vì xem. */
  editing: boolean
  goto: FileTab['goto']
  /** Dòng vừa bấm ở cột cấu trúc. */
  seek: FileTab['goto']
  onOutline: (symbols: CodeSymbol[], lines: number) => void
  onOpen: (rel: string) => void
  onStatus: (s: EditorStatus | null) => void
}): React.JSX.Element {
  const t = useT()
  const host = useRef<HTMLDivElement>(null)
  const { version, gone } = useVersion(host, ws.id, rel)
  const kind = previewKind(rel)
  const tab = `${ws.id}|${tabKey}`
  const jump = goto && jumped.get(tab) !== goto.at ? goto : undefined
  const target = seek && !(jump && jump.at > seek.at) ? seek : jump
  const seen = (): void => void (goto && jumped.set(tab, goto.at))
  const file = `${tab}|${rel}`
  const onScroll = useKeepScroll(host, file, editing ? 'edit' : kind, version, !!jump)

  const runInBrowser = (): void => {
    const url = `file:///${`${ws.path.replace(/\\/g, '/').replace(/\/+$/, '')}/${rel}`
      .split('/')
      .map((seg, i) => (i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
      .join('/')}`
    void window.stag.browser
      .newTab(ws.id, url)
      .then(() => openPane(ws.id, 'web'))
      .catch(() => {})
  }

  // Ctrl + cuộn: ảnh và PDF tự lo; còn lại phóng cả nội dung bằng CSS `zoom`.
  const zoomKind = editing || kind === 'text' || kind === 'markdown' ? 'text' : ['image', 'pdf', 'video', 'audio'].includes(kind) ? undefined : 'page'
  const percent = usePaneZoom((s) => (zoomKind ? s[zoomKind] : 100))
  const zoomed = percent === 100 ? undefined : { zoom: percent / 100 }

  // Ảnh, PDF, trang HTML…: không có cột cấu trúc.
  const plain = !editing && (gone || (kind !== 'text' && kind !== 'markdown'))
  useEffect(() => {
    if (plain) onOutline([], 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plain])

  const p = { ws, rel, version: version ?? '' }
  if (editing)
    return (
      <div ref={host} data-rel={rel} data-zoom={zoomKind} style={zoomed} className="h-full">
        <FileEditor ws={ws} rel={rel} version={version ?? ''} gone={gone} onStatus={onStatus} seek={target} onSeen={seen} onOutline={onOutline} place={jump ? undefined : places.get(file)} onPlace={(p) => places.set(file, { kind: 'edit', top: p.line, ...p })} />
      </div>
    )
  let view: React.ReactNode = null
  if (gone) view = <Note>{t('files.deleted')}</Note>
  else if (version === null) view = null
  else if (kind === 'text' || kind === 'markdown') view = <TextFile {...p} markdown={kind === 'markdown'} goto={target} onJumped={seen} onOutline={onOutline} onOpen={onOpen} />
  else if (kind === 'image') view = <Picture key={version} {...p} />
  else if (kind === 'video') view = <Video {...p} />
  else if (kind === 'audio') view = <Media key={version} {...p} />
  else if (kind === 'pdf') view = <PdfView {...p} />
  else if (kind === 'docx') view = <DocxView {...p} />
  else if (kind === 'sheet') view = <SheetView {...p} />
  else if (kind === 'pptx') view = <PptxView {...p} />
  else if (kind === 'html') view = <HtmlView {...p} onRun={runInBrowser} top={() => scrolls.get(`${file}|html`) ?? 0} onTop={(top) => scrolls.set(`${file}|html`, top)} />
  else if (kind === 'zip') view = <ZipView key={version} {...p} />
  else if (kind === 'font') view = <FontView key={version} {...p} />
  else view = <OtherView {...p} />

  return (
    <div ref={host} data-rel={rel} data-zoom={zoomKind} style={zoomed} onScrollCapture={onScroll} tabIndex={-1} data-scroller className="@container h-full overflow-auto outline-none">
      {view}
    </div>
  )
}

/** Con trỏ đang chờ ở khung nội dung (cây file vừa che đi): chuyển vào khung cuộn trong cùng để phím mũi tên / PageDown cuộn được. */
export function focusScroller(at: Element | null): void {
  // Khung ngoài có trước, khung cuộn của code chỉ có khi đọc xong file: đang ở khung ngoài thì vẫn chuyển tiếp vào trong.
  const pane = at?.closest('[data-file-pane]')
  if (pane && (at === pane || at?.hasAttribute('data-scroller'))) [...pane.querySelectorAll<HTMLElement>('[data-scroller]')].at(-1)?.focus({ preventScroll: true })
}

/** Phiên bản của file trên đĩa (đổi khi file đổi); null = chưa biết. */
function useVersion(host: React.RefObject<HTMLElement | null>, wsId: string, rel: string): { version: string | null; gone: boolean } {
  const [state, setState] = useState<{ version: string | null; gone: boolean }>({ version: null, gone: false })
  const run = useRef({ alive: false, busy: false, misses: 0, timer: 0 })
  useEffect(() => {
    const r = run.current
    r.alive = true
    return () => {
      r.alive = false
      clearTimeout(r.timer)
    }
  }, [])
  const check = (): void => {
    const r = run.current
    if (r.busy) return
    r.busy = true
    window.stag.files
      .stat(wsId, [rel])
      .then((all) => {
        if (!r.alive) return
        const st = all[rel]
        if (st) {
          r.misses = 0
          const version = `${st.mtime}:${st.size}`
          setState((s) => (s.version === version && !s.gone ? s : { version, gone: false }))
          return
        }
        // Nhiều chương trình lưu bằng cách xoá rồi đổi tên file tạm: mất một lần thì hỏi lại ngay, chưa báo đã xoá.
        if (++r.misses > 1) setState((s) => (s.gone ? s : { ...s, gone: true }))
        else r.timer = window.setTimeout(check, 300)
      })
      .catch(() => {})
      .finally(() => {
        r.busy = false
      })
  }
  usePoll(host, check, STAT_MS)
  return state
}

/**
 * Nhớ chỗ cuộn và đưa về đó khi mở lại tab, đổi cách xem, hay khi file vừa đọc lại. Bản hiển thị Markdown và mã nguồn nhớ
 * theo dòng của file (filePlace.ts, dùng chung với trình soạn); loại khác nhớ theo điểm ảnh của khung cuộn bên trong.
 * `skip` = sắp nhảy tới một dòng nên không đưa về. Word, Excel… dựng lại từ đầu sau khi đọc xong: bản cũ còn trên màn hình
 * lúc file vừa đổi, nên giữ chỗ suốt thời gian chờ chứ không chỉ một lần.
 */
function useKeepScroll(host: React.RefObject<HTMLDivElement | null>, file: string, kind: string, version: string | null, skip: boolean): (e: React.UIEvent) => void {
  const restoring = useRef(false)
  const skipNow = useRef(skip)
  skipNow.current = skip
  /** Chỗ app vừa tự đưa tới: sự kiện cuộn của nó không phải người dùng cuộn. */
  const put = useRef<number | null>(null)
  const lineKind = kind === 'markdown' || kind === 'text' ? kind : null
  useLayoutEffect(() => {
    const el = host.current
    put.current = null
    const place = lineKind ? places.get(file) : undefined
    const want = lineKind ? (place?.top ?? 0) : (scrolls.get(`${file}|${kind}`) ?? 0)
    if (!el || kind === 'edit' || version === null || !want || skipNow.current) return
    restoring.current = true
    let raf = 0
    const start = performance.now()
    let until = start + RESTORE_MS
    const stop = (): void => {
      restoring.current = false
      cancelAnimationFrame(raf)
      for (const type of ['wheel', 'pointerdown', 'keydown']) el.removeEventListener(type, stop, true)
    }
    const step = (): void => {
      const now = performance.now()
      if (lineKind && place) {
        const view = lineScroller(el, lineKind)
        if (view) {
          view.box.scrollTop = place.kind === lineKind ? place.top : view.y(place.line)
          put.current = view.box.scrollTop
          return stop()
        }
        // File trên ổ mạng đọc lâu: chờ tới khi có chữ.
        until = start + WAIT_MS
      } else {
        const box = el.scrollHeight > el.clientHeight ? el : el.querySelector<HTMLElement>('.overflow-auto')
        if (!box) until = Math.min(now + RESTORE_MS, start + WAIT_MS)
        else if (box.scrollHeight - box.clientHeight >= want - 1 && Math.abs(box.scrollTop - want) > 1) box.scrollTop = want
      }
      if (now > until) return stop()
      raf = requestAnimationFrame(step)
    }
    // Người dùng tự cuộn thì thôi.
    for (const type of ['wheel', 'pointerdown', 'keydown']) el.addEventListener(type, stop, true)
    step()
    return stop
  }, [host, file, kind, lineKind, version])
  return (e) => {
    const el = e.target as HTMLElement
    // Lúc đang dựng lại nội dung thì trình duyệt tự kéo về 0, không phải người dùng.
    if (restoring.current || !host.current) return
    if (lineKind) {
      const view = lineScroller(host.current, lineKind)
      if (view?.box !== el || (put.current !== null && Math.abs(el.scrollTop - put.current) <= 1)) return
      put.current = null
      places.set(file, { kind: lineKind, top: el.scrollTop, line: view.line() })
    } else if (el.classList.contains('overflow-auto') && el.scrollHeight > el.clientHeight) scrolls.set(`${file}|${kind}`, el.scrollTop)
  }
}

interface ViewProps {
  ws: Workspace
  rel: string
  version: string
}

function TextFile({
  ws,
  rel,
  version,
  markdown,
  goto,
  onJumped,
  onOutline,
  onOpen
}: ViewProps & { markdown: boolean; goto: FileTab['goto']; onJumped: () => void; onOutline: (symbols: CodeSymbol[], lines: number) => void; onOpen: (rel: string) => void }): React.JSX.Element | null {
  const t = useT()
  // Giữ chữ cũ trong lúc đọc lại: khung không trống đi một nhịp, chỗ cuộn giữ nguyên.
  const [got, setGot] = useState<{ text: string; cut: boolean } | 'binary' | 'failed' | null>(null)
  const [again, setAgain] = useState(0)
  const mark = useRef<HTMLSpanElement>(null)
  const shown = useRef<string | null>(null)
  shown.current = got && typeof got === 'object' ? got.text : null
  /** Đưa về đúng đoạn đang đọc sau khi vẽ bản mới. */
  const keep = useRef<(() => void) | null>(null)
  useLayoutEffect(() => {
    keep.current?.()
    keep.current = null
  }, [got])
  useEffect(() => {
    let alive = true
    const hold = (next: string): (() => void) | null => {
      const box = mark.current?.closest<HTMLElement>('[data-rel]')
      const before = shown.current
      if (!box || before === null || before === next) return null
      if (markdown) return holdBlock(box, box, before, next)
      const code = box.querySelector<HTMLElement>('[data-lines]')?.closest<HTMLElement>('[data-scroller]')
      return code ? holdLine(code, LINE_H, before, next) : null
    }
    window.stag.files
      .text(ws.id, rel)
      .then((r) => {
        if (!alive) return
        if (r.status === 'ok') {
          keep.current = hold(r.text)
          setGot({ text: r.text, cut: r.truncated })
        }
        else if (r.status === 'binary') setGot('binary')
      })
      .catch(() => alive && setGot('failed'))
    return () => {
      alive = false
    }
  }, [ws.id, rel, version, again, markdown])

  // Chạy sau effect của CodeView (con trước, cha sau): lúc này đã nhảy xong.
  const ready = got !== null
  const at = goto?.at
  useEffect(() => {
    if (ready) focusScroller(document.activeElement)
    if (!ready || !at) return
    if (markdown && goto) {
      const box = mark.current?.closest<HTMLElement>('[data-rel]')
      if (box) showLine(box, goto.line)
    }
    onJumped()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, at])

  useEffect(() => {
    if (got === null) return
    if (typeof got !== 'object') return onOutline([], 0)
    const lines = splitLines(got.text)
    onOutline(symbolsOf(lines, rel), lines.length)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [got, rel])

  if (got === null) return null
  if (got === 'binary') return <OtherView ws={ws} rel={rel} version={version} reason={t('files.binary')} />
  if (got === 'failed')
    return (
      <Note>
        {t('files.readFailed')}
        <button type="button" onClick={() => setAgain((n) => n + 1)} className="ml-2 rounded-md border border-line-2 px-2 py-0.5 text-fg hover:bg-panel-2">
          {t('common.retry')}
        </button>
      </Note>
    )
  // Dòng cần tới nằm sau phần đã đọc: nói rõ thay vì nhảy tới một dòng khác.
  const beyond = got.cut && !!goto && goto.line > splitLines(got.text).length
  const cut = got.cut && (
    <div className="shrink-0 border-t border-line px-3 py-1.5 text-center text-[12px] text-dim">
      {beyond ? t('files.cutLine', { line: goto.line }) : t('files.cut')}
      <button type="button" onClick={() => void window.stag.files.open(ws.id, rel).catch(() => {})} className="ml-2 text-accent-text hover:underline">
        {t('files.openDefault')}
      </button>
    </div>
  )
  if (markdown)
    return (
      <>
        <span ref={mark} hidden />
        <MarkdownFile ws={ws} rel={rel} version={version} text={got.text} onOpen={onOpen} />
        {cut}
      </>
    )
  return (
    <div className="flex h-full flex-col">
      <span ref={mark} hidden />
      <div className="min-h-0 flex-1">
        <CodeView text={got.text} rel={rel} goto={beyond ? undefined : goto} />
      </div>
      {cut}
    </div>
  )
}

/** HTML do vault/markdown.ts sinh (html: false, mọi chữ đã escape); ảnh trong dự án thì thay nhãn bằng ảnh thật. */
function markdownHtml(wsId: string, rel: string, version: string, text: string): string {
  const { html } = renderNote(text, { current: rel, notes: null, propsBox: 'closed' })
  const tpl = document.createElement('template')
  tpl.innerHTML = html
  for (const chip of tpl.content.querySelectorAll<HTMLElement>('.md-file')) {
    const src = (chip.getAttribute('title') ?? '').split(/[?#]/)[0]
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(src) || previewKind(src) !== 'image') continue
    const file = resolveRel(rel, src)
    if (!file) continue
    const img = document.createElement('img')
    img.src = fileUrl(wsId, file, version)
    img.alt = chip.textContent ?? ''
    img.className = 'inline-block max-w-full rounded'
    chip.replaceWith(img)
  }
  return tpl.innerHTML
}

function MarkdownFile({ ws, rel, version, text, onOpen }: ViewProps & { text: string; onOpen: (rel: string) => void }): React.JSX.Element {
  const locale = useLocale()
  const body = useRef<HTMLDivElement>(null)
  const alive = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  // Nhãn trong HTML theo ngôn ngữ giao diện: đổi ngôn ngữ thì dựng lại.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const html = useMemo(() => markdownHtml(ws.id, rel, version, text), [ws.id, rel, version, text, locale])

  const onClick = (e: React.MouseEvent): void => {
    const a = (e.target as HTMLElement).closest('a')
    if (!a) return
    e.preventDefault()
    const href = a.dataset.href
    if (href) {
      // Main mở http(s) / mailto bằng trình duyệt hệ thống (setWindowOpenHandler).
      if (/^(https?|mailto):/i.test(href)) window.open(href)
      return
    }
    // `data-file`: link tới file không phải note (PDF, ảnh…).
    const target = a.dataset.target || a.dataset.file
    if (!target) {
      if (body.current && a.dataset.heading) findHeadingEl(body.current, a.dataset.heading)?.scrollIntoView({ block: 'start' })
      return
    }
    // Link tương đối: theo thư mục của file, rồi theo gốc workspace; note viết không đuôi thì thử thêm .md.
    const near = [resolveRel(rel, target), resolveRel('', target)].filter((x): x is string => !!x)
    const tries = [...new Set(near.flatMap((x) => (extOf(x) ? [x, `${x}.md`] : [`${x}.md`, x])))]
    void window.stag.files
      .stat(ws.id, tries)
      .then((st) => {
        const hit = tries.find((x) => st[x])
        if (hit && alive.current) onOpen(hit)
      })
      .catch(() => {})
  }

  return <div ref={body} data-find data-end={splitLines(text).length + 1} onClick={onClick} className={`${NOTE_PROSE} mx-auto max-w-[760px] px-8 pt-6 pb-12 select-text`} dangerouslySetInnerHTML={{ __html: html }} />
}

/** Ảnh mà Chromium không đọc được thì về ảnh thu nhỏ của Windows. */
function Picture(p: ViewProps): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  return failed ? <OtherView {...p} /> : <ImageView {...p} onError={() => setFailed(true)} />
}

/** Không gắn `key` theo bản: agent dựng lại file lúc đang gõ câu hỏi thì không mất chữ. */
function Video(p: ViewProps): React.JSX.Element {
  const [failed, setFailed] = useState<string | null>(null)
  return failed === p.version ? <OtherView {...p} /> : <VideoView {...p} onError={() => setFailed(p.version)} />
}

function Media({ ws, rel, version }: ViewProps): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  if (failed) return <OtherView ws={ws} rel={rel} version={version} />
  const id = `${ws.id}|${rel}`
  return (
    <div className="grid min-h-full place-items-center p-5">
      <audio
        src={fileUrl(ws.id, rel, version)}
        controls
        onError={() => setFailed(true)}
        onLoadedMetadata={(e) => restoreMedia(id, e.currentTarget)}
        {...mediaSavers(id)}
        className="w-full max-w-[520px]"
      />
    </div>
  )
}
