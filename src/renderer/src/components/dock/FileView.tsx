// Nội dung file đang mở của tab Files: chọn cách xem theo loại file (dùng lại bộ xem của tab Sản phẩm), tự đọc lại khi file
// đổi trên đĩa mà giữ chỗ đang cuộn.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Workspace } from '@shared/types'
import { useLocale, useT } from '../../i18n'
import { openPane, type FileTab } from '../../store/dock'
import { CodeView, LINE_H } from '../artifacts/CodeView'
import { DocxView, FontView, HtmlView, ImageView, Note, OtherView, PdfView, PptxView, SheetView, ZipView } from '../artifacts/previewers'
import { extOf, fileUrl, previewKind } from '../artifacts/stacks'
import { findHeadingEl } from '../vault/scroll'
import { splitLines } from '../artifacts/code'
import { renderNote } from '../vault/markdown'
import { NOTE_PROSE } from '../vault/noteProse'
import type { EditorStatus } from '../vault/SourceEditor'
import { FileEditor } from './FileEditor'
import { resolveRel } from './fileSearch'
import { usePoll } from './FileTree'
import { VideoView } from './VideoView'
import { usePaneZoom } from '../../zoom'
import { holdBlock, holdLine } from '../../keepPlace'

const STAT_MS = 2000
/** Thời gian chờ nội dung dựng đủ dài để cuộn về chỗ cũ (PDF, Word dựng dần). */
const RESTORE_MS = 3000

/** File xem được cả bản hiển thị lẫn mã nguồn (nút chuyển trên thanh công cụ). */
export const hasSource = (rel: string): boolean => {
  const kind = previewKind(rel)
  return kind === 'markdown' || kind === 'html' || ['svg', 'csv', 'tsv'].includes(extOf(rel))
}

/** File chữ: sửa bằng tay được trong app. */
export const canEdit = (rel: string): boolean => previewKind(rel) === 'text' || hasSource(rel)

/** Chỗ đang cuộn, theo tab + file + kiểu xem: tab của khung bên tháo ra khi chuyển tab. */
const scrolls = new Map<string, number>()
/** Lần nhảy tới dòng đã làm, theo tab (không nhảy lại khi quay về tab). */
const jumped = new Map<string, number>()

/** Nơi gọi đặt `key` theo file: mỗi file một lần dựng mới. */
export function FileView({
  ws,
  tabKey,
  rel,
  source,
  editing,
  goto,
  onOpen,
  onStatus
}: {
  ws: Workspace
  tabKey: string
  rel: string
  source: boolean
  /** Sửa bằng tay thay vì xem. */
  editing: boolean
  goto: FileTab['goto']
  onOpen: (rel: string) => void
  onStatus: (s: EditorStatus | null) => void
}): React.JSX.Element {
  const t = useT()
  const host = useRef<HTMLDivElement>(null)
  const { version, gone } = useVersion(host, ws.id, rel)
  const kind = source ? 'text' : previewKind(rel)
  const tab = `${ws.id}|${tabKey}`
  const jump = goto && jumped.get(tab) !== goto.at ? goto : undefined
  const onScroll = useKeepScroll(host, `${tab}|${rel}|${kind}`, version, !!jump, kind !== 'text' && kind !== 'markdown')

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

  const p = { ws, rel, version: version ?? '' }
  if (editing)
    return (
      <div ref={host} data-rel={rel} data-zoom={zoomKind} style={zoomed} className="h-full">
        <FileEditor ws={ws} rel={rel} version={version ?? ''} gone={gone} onStatus={onStatus} />
      </div>
    )
  let view: React.ReactNode = null
  if (gone) view = <Note>{t('files.deleted')}</Note>
  else if (version === null) view = null
  else if (kind === 'text' || kind === 'markdown') view = <TextFile {...p} markdown={kind === 'markdown'} goto={jump} onJumped={(at) => jumped.set(tab, at)} onOpen={onOpen} />
  else if (kind === 'image') view = <Picture key={version} {...p} />
  else if (kind === 'video') view = <Video {...p} />
  else if (kind === 'audio') view = <Media key={version} {...p} />
  else if (kind === 'pdf') view = <PdfView {...p} />
  else if (kind === 'docx') view = <DocxView {...p} />
  else if (kind === 'sheet') view = <SheetView {...p} />
  else if (kind === 'pptx') view = <PptxView {...p} />
  else if (kind === 'html') view = <HtmlView {...p} onRun={runInBrowser} />
  else if (kind === 'zip') view = <ZipView key={version} {...p} />
  else if (kind === 'font') view = <FontView key={version} {...p} />
  else view = <OtherView {...p} />

  return (
    // `@container`: cột "cấu trúc" của CodeView tự ẩn theo bề rộng của khung này.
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
    window.stag.artifacts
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
 * Nhớ chỗ cuộn của khung (hoặc khung cuộn bên trong: PDF, bảng tính, code) và đưa về đó khi mở lại tab hay khi file vừa đọc
 * lại. `skip` = sắp nhảy tới một dòng nên không đưa về. `rebuilt` = bộ xem dựng lại từ đầu sau khi đọc xong (Word, Excel…):
 * bản cũ còn trên màn hình lúc file vừa đổi, nên giữ chỗ suốt thời gian chờ chứ không chỉ một lần.
 */
function useKeepScroll(host: React.RefObject<HTMLDivElement | null>, key: string, version: string | null, skip: boolean, rebuilt: boolean): (e: React.UIEvent) => void {
  const restoring = useRef(false)
  const skipNow = useRef(skip)
  skipNow.current = skip
  useLayoutEffect(() => {
    const el = host.current
    const want = scrolls.get(key) ?? 0
    if (!el || version === null || !want || skipNow.current) return
    restoring.current = true
    let raf = 0
    const until = performance.now() + RESTORE_MS
    const stop = (): void => {
      restoring.current = false
      cancelAnimationFrame(raf)
      for (const type of ['wheel', 'pointerdown', 'keydown']) el.removeEventListener(type, stop, true)
    }
    const step = (): void => {
      const box = el.scrollHeight > el.clientHeight ? el : el.querySelector<HTMLElement>('.overflow-auto')
      if (box && box.scrollHeight - box.clientHeight >= want - 1) {
        if (Math.abs(box.scrollTop - want) > 1) box.scrollTop = want
        if (!rebuilt) return stop()
      }
      if (performance.now() > until) return stop()
      raf = requestAnimationFrame(step)
    }
    // Người dùng tự cuộn thì thôi.
    for (const type of ['wheel', 'pointerdown', 'keydown']) el.addEventListener(type, stop, true)
    raf = requestAnimationFrame(step)
    return stop
  }, [host, key, version, rebuilt])
  return (e) => {
    const el = e.target as HTMLElement
    // Chỉ khung nội dung (không phải cột "cấu trúc" của CodeView); lúc đang dựng lại nội dung thì trình duyệt tự kéo về 0, không phải người dùng.
    if (!restoring.current && el.classList.contains('overflow-auto') && el.scrollHeight > el.clientHeight) scrolls.set(key, el.scrollTop)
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
  onOpen
}: ViewProps & { markdown: boolean; goto: FileTab['goto']; onJumped: (at: number) => void; onOpen: (rel: string) => void }): React.JSX.Element | null {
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
    window.stag.artifacts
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
    if (ready && at) onJumped(at)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, at])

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
      <button type="button" onClick={() => void window.stag.artifacts.open(ws.id, rel).catch(() => {})} className="ml-2 text-accent-text hover:underline">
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
    void window.stag.artifacts
      .stat(ws.id, tries)
      .then((st) => {
        const hit = tries.find((x) => st[x])
        if (hit && alive.current) onOpen(hit)
      })
      .catch(() => {})
  }

  return <div ref={body} onClick={onClick} className={`${NOTE_PROSE} mx-auto max-w-[760px] px-8 pt-6 pb-12 select-text`} dangerouslySetInnerHTML={{ __html: html }} />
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
  const media = { src: fileUrl(ws.id, rel, version), controls: true, onError: () => setFailed(true) }
  return <div className="grid min-h-full place-items-center p-5"><audio {...media} className="w-full max-w-[520px]" /></div>
}
