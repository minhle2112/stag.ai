// Xem trước file ngay trong app theo loại file. Thư viện nặng (pdf.js, docx-preview, SheetJS, JSZip) chỉ tải
// khi cần (import động → chunk riêng). Nội dung từ file của agent luôn được vẽ trong shadow DOM (không lẫn CSS với
// app) hoặc iframe sandbox (HTML), và CSP của app chặn mọi script nội tuyến.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Workspace } from '@shared/types'
import { t as tNow, useT } from '../../i18n'
import { Icon } from '../Icon'
import { Seg } from '../ui/Seg'
import { useZoomZone } from '../../zoom'
import { extOf, fileUrl, formatSize } from './stacks'

// ---------- tiện ích chung ----------

/** Tải cả file qua IPC; lỗi (file quá lớn…) trả về thông báo. */
function useBytes(ws: Workspace, rel: string, version: string): { data: Uint8Array | null; error: string | null; loading: boolean } {
  const [state, setState] = useState<{ data: Uint8Array | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true })
  useEffect(() => {
    let alive = true
    setState({ data: null, error: null, loading: true })
    window.stag.files
      .bytes(ws.id, rel)
      .then((data) => alive && setState({ data, error: data ? null : tNow('preview.pv.missing'), loading: false }))
      .catch((e: Error) => alive && setState({ data: null, error: cleanError(e), loading: false }))
    return () => {
      alive = false
    }
  }, [ws.id, rel, version])
  return state
}

function cleanError(e: unknown): string {
  return String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/** Phần tử có shadow root riêng để vẽ nội dung file vào (CSS của file không lọt ra app và ngược lại). */
function useShadowHost(): [React.RefObject<HTMLDivElement | null>, () => ShadowRoot | null] {
  const ref = useRef<HTMLDivElement>(null)
  const get = (): ShadowRoot | null => {
    const el = ref.current
    if (!el) return null
    return el.shadowRoot ?? el.attachShadow({ mode: 'open' })
  }
  return [ref, get]
}

/** Link trong nội dung file: http(s) mở bằng trình duyệt hệ thống, còn lại bỏ qua. */
function guardLinks(root: ShadowRoot | HTMLElement): void {
  root.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest?.('a')
    if (!a) return
    const href = a.getAttribute('href') ?? ''
    if (href.startsWith('#')) return
    e.preventDefault()
    if (/^https?:/i.test(href)) window.open(href)
  })
}

export function Note({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className="px-5 py-6 text-center text-[12px] text-muted">{children}</div>
}

function Loading(): React.JSX.Element {
  const t = useT()
  return <Note>{t('preview.opening')}</Note>
}

// ---------- ảnh ----------

/** Ảnh trên nền ô vuông tối (thấy rõ phần trong suốt), kèm kích thước thật của ảnh. */
/** 100% = vừa khung. Ctrl + cuộn phóng tại con trỏ, kéo để di chuyển; mở lại thì về vừa khung. */
export function ImageView({ ws, rel, version, onError }: { ws: Workspace; rel: string; version: string; onError: () => void }): React.JSX.Element {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const [dim, setDim] = useState<{ w: number; h: number } | null>(null)
  const [room, setRoom] = useState({ w: 0, h: 0 })
  const [scale, setScale] = useState(1)
  /** Điểm của ảnh (0–1) phải nằm yên dưới con trỏ sau khi đổi cỡ. */
  const hold = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)

  useEffect(() => {
    const el = box.current!
    const ro = new ResizeObserver(() => setRoom({ w: el.offsetWidth, h: el.offsetHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Lề 24 px mỗi bên, thêm chỗ cho dòng kích thước bên dưới. Ảnh nhỏ giữ cỡ thật.
  const fit = dim ? Math.max(0.01, Math.min(1, (room.w - 48) / dim.w, (room.h - 80) / dim.h)) : 1

  useZoomZone(box, {
    zoom: (by, at) => {
      const r = img.current?.getBoundingClientRect()
      if (!dim || !r?.width) return null
      const next = Math.max(0.25, Math.min(Math.max(8, 4 / fit), scale * 1.2 ** by))
      hold.current = { fx: (at.x - r.left) / r.width, fy: (at.y - r.top) / r.height, ...at }
      setScale(next)
      return Math.round(next * 100)
    },
    reset: () => {
      setScale(1)
      return 100
    }
  })
  useLayoutEffect(() => {
    const h = hold.current
    const r = img.current?.getBoundingClientRect()
    hold.current = null
    if (!h || !r) return
    box.current!.scrollLeft += r.left + h.fx * r.width - h.x
    box.current!.scrollTop += r.top + h.fy * r.height - h.y
  }, [scale])

  const onPointerDown = (e: React.PointerEvent): void => {
    const el = box.current!
    // Bấm vào chính khung = thanh cuộn.
    if (e.button !== 0 || e.target === el || (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)) return
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop }
    el.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    box.current!.scrollLeft = d.left - (e.clientX - d.x)
    box.current!.scrollTop = d.top - (e.clientY - d.y)
  }
  const stopDrag = (): void => {
    drag.current = null
  }

  return (
    <div
      ref={box}
      data-image-view
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stopDrag}
      onPointerCancel={stopDrag}
      className={`h-full overflow-auto ${scale > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
    >
      <div className="flex min-h-full w-max min-w-full flex-col items-center justify-center gap-2.5 bg-[repeating-conic-gradient(#14171a_0%_25%,#101215_0%_50%)] bg-[length:16px_16px] p-6">
        <img
          ref={img}
          src={fileUrl(ws.id, rel, version)}
          draggable={false}
          onError={onError}
          // SVG không ghi kích thước: naturalWidth có thể là 0.
          onLoad={(e) => setDim({ w: e.currentTarget.naturalWidth || 300, h: e.currentTarget.naturalHeight || 300 })}
          style={dim ? { width: dim.w * fit * scale, height: dim.h * fit * scale } : { visibility: 'hidden', maxWidth: 1, maxHeight: 1 }}
          className="max-w-none rounded-[4px] shadow-float"
        />
        {dim && (
          <div className="font-mono text-[11px] text-dim">
            {dim.w} × {dim.h} · {extOf(rel).toUpperCase() || t('preview.pv.image')}
          </div>
        )}
      </div>
    </div>
  )
}

// ---------- PDF (pdf.js) ----------

type PdfJs = typeof import('pdfjs-dist')
let pdfjsP: Promise<PdfJs> | null = null
function pdfjs(): Promise<PdfJs> {
  pdfjsP ??= (async () => {
    const lib = await import('pdfjs-dist')
    const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
    lib.GlobalWorkerOptions.workerSrc = worker
    return lib
  })()
  return pdfjsP
}

async function openPdf(data: Uint8Array): Promise<import('pdfjs-dist').PDFDocumentProxy> {
  const lib = await pdfjs()
  // pdf.js chuyển buffer sang worker (làm rỗng mảng gốc) → đưa bản sao.
  return lib.getDocument({ data: data.slice(), enableXfa: false }).promise
}

/** Nhớ điểm của trang PDF đang nằm ở toạ độ `at`; hàm trả về cuộn sao cho điểm đó về đúng chỗ cũ sau khi đổi cỡ trang. */
function holdPage(host: HTMLElement, at: { x: number; y: number }): () => void {
  const boxes = [...host.querySelectorAll<HTMLElement>('[data-page]')]
  const box = boxes.find((b) => b.getBoundingClientRect().bottom >= at.y) ?? boxes.at(-1)
  if (!box) return () => {}
  const r = box.getBoundingClientRect()
  const fx = (at.x - r.left) / r.width
  const fy = (at.y - r.top) / r.height
  return () => {
    const now = host.querySelector(`[data-page="${box.dataset.page}"]`)?.getBoundingClientRect()
    if (!now) return
    host.parentElement!.scrollLeft += now.left + fx * now.width - at.x
    host.parentElement!.scrollTop += now.top + fy * now.height - at.y
  }
}

const PDF_MIN = 0.5
const PDF_MAX = 3

export function PdfView({
  ws,
  rel,
  version
}: {
  ws: Workspace
  rel: string
  version: string
}): React.JSX.Element {
  const t = useT()
  const { data, error, loading } = useBytes(ws, rel, version)
  const host = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  const [pages, setPages] = useState(0)
  const [failed, setFailed] = useState<string | null>(null)

  // Ctrl + cuộn: co giãn ngay các trang đang có, thôi cuộn mới vẽ lại cho nét.
  const root = useRef<HTMLDivElement>(null)
  /** `drawn`: cỡ của các trang đang hiện · `want`: cỡ đang cuộn tới · `at`: con trỏ lúc cuộn. */
  const live = useRef<{ drawn: number; want: number; at: { x: number; y: number } | null; timer: number }>({ drawn: 1, want: 1, at: null, timer: 0 })
  const preview = (want: number, at: { x: number; y: number } | null): number => {
    const el = host.current
    const l = live.current
    l.want = want
    l.at = at
    if (el) {
      const back = at && holdPage(el, at)
      el.style.zoom = String(want / l.drawn)
      back?.()
    }
    clearTimeout(l.timer)
    l.timer = window.setTimeout(() => setZoom(want), 180)
    return Math.round(want * 100)
  }
  useEffect(() => () => clearTimeout(live.current.timer), [])
  useZoomZone(root, {
    zoom: (by, at) => preview(Math.max(PDF_MIN, Math.min(PDF_MAX, +(live.current.want * 1.15 ** by).toFixed(2))), at),
    reset: () => preview(1, null)
  })

  useEffect(() => {
    const el = host.current
    if (!data || !el) return
    let doc: import('pdfjs-dist').PDFDocumentProxy | null = null
    let cancelled = false
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) (e.target as HTMLElement & { draw?: () => void }).draw?.()
      },
      { root: el.parentElement, rootMargin: '600px' }
    )
    // Đang có trang trên màn hình: dựng bộ mới ở ngoài rồi thay một lần, không chớp trắng.
    const redraw = el.childElementCount > 0
    const into = redraw ? document.createDocumentFragment() : el
    live.current.want = zoom
    if (!redraw) {
      live.current.drawn = zoom
      el.style.zoom = ''
    }
    setFailed(null)
    ;(async () => {
      try {
        doc = await openPdf(data)
        if (cancelled) return
        setPages(doc.numPages)
        const width = Math.max(200, el.parentElement!.clientWidth - 32) * zoom
        const ratio = window.devicePixelRatio || 1
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n)
          if (cancelled) return
          const base = page.getViewport({ scale: 1 })
          const scale = width / base.width
          const vp = page.getViewport({ scale })
          const box = document.createElement('div') as HTMLDivElement & { draw?: () => Promise<void> }
          box.dataset.page = String(n)
          Object.assign(box.style, { position: 'relative', width: `${vp.width}px`, height: `${vp.height}px`, margin: '0 auto 16px', background: '#fff', boxShadow: '0 6px 30px rgba(0,0,0,.5)' })
          box.draw = () => {
            box.draw = undefined
            const canvas = document.createElement('canvas')
            canvas.width = Math.floor(vp.width * ratio)
            canvas.height = Math.floor(vp.height * ratio)
            Object.assign(canvas.style, { width: '100%', height: '100%', display: 'block' })
            box.appendChild(canvas)
            return page.render({ canvas, viewport: page.getViewport({ scale: scale * ratio }) }).promise.catch(() => {})
          }
          into.appendChild(box)
          io.observe(box)
        }
        if (redraw) {
          const pane = el.parentElement!.getBoundingClientRect()
          const seen = [...el.querySelectorAll<HTMLElement>('[data-page]')].filter((b) => {
            const r = b.getBoundingClientRect()
            return r.bottom > pane.top && r.top < pane.bottom
          })
          await Promise.all(seen.map((b) => into.querySelector<HTMLElement & { draw?: () => Promise<void> }>(`[data-page="${b.dataset.page}"]`)?.draw?.()))
          if (cancelled) return
          const back = holdPage(el, live.current.at ?? { x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 })
          el.replaceChildren(into)
          // Đã cuộn tiếp trong lúc vẽ: giữ mức đang cuộn tới.
          el.style.zoom = live.current.want === zoom ? '' : String(live.current.want / zoom)
          live.current.drawn = zoom
          live.current.at = null
          back()
        }
      } catch (e) {
        if (!cancelled) setFailed(cleanError(e))
      }
    })()
    return () => {
      cancelled = true
      io.disconnect()
      void doc?.loadingTask.destroy()
    }
  }, [data, zoom])

  if (loading) return <Loading />
  if (error || failed) return <Note>{error ?? t('preview.pv.pdfFailed', { error: failed ?? '' })}</Note>
  return (
    <div ref={root} data-pdf-view className="flex h-full flex-col bg-stage">
      <div className="flex shrink-0 items-center justify-center gap-1 py-1.5 text-[12px] text-muted">
        <span className="mr-1 font-mono text-[11px]">{pages ? `${pages} trang` : ''}</span>
        <ZoomButtons zoom={zoom} setZoom={setZoom} />
      </div>
      <div className="min-h-0 flex-1 overflow-auto pb-5">
        <div ref={host} />
      </div>
    </div>
  )
}

function ZoomButtons({ zoom, setZoom }: { zoom: number; setZoom: (z: number) => void }): React.JSX.Element {
  const t = useT()
  const btn = 'inline-grid h-6 w-6 place-items-center rounded-md text-muted hover:bg-panel-3 hover:text-fg disabled:opacity-40'
  return (
    <>
      <button type="button" className={btn} disabled={zoom <= PDF_MIN} data-tip={t('preview.pv.zoomOut')} onClick={() => setZoom(Math.max(PDF_MIN, +(zoom - 0.25).toFixed(2)))}>
        <MinusIcon />
      </button>
      <button
        type="button"
        className="h-6 rounded-md px-1.5 font-mono text-[11px] text-muted hover:bg-panel-3 hover:text-fg"
        onClick={() => setZoom(1)}
        data-tip={t('preview.pv.fit')}
      >
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className={btn} disabled={zoom >= PDF_MAX} data-tip={t('preview.pv.zoomIn')} onClick={() => setZoom(Math.min(PDF_MAX, +(zoom + 0.25).toFixed(2)))}>
        <Icon name="plus" size="s" />
      </button>
    </>
  )
}

/** Dấu trừ cùng nét 1.5px với bộ icon của app (bộ icon chưa có "minus"). */
function MinusIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" aria-hidden="true">
      <path d="M5 12h14" />
    </svg>
  )
}

// ---------- Word (docx-preview) ----------

export function DocxView({ ws, rel, version }: { ws: Workspace; rel: string; version: string }): React.JSX.Element {
  const t = useT()
  const { data, error, loading } = useBytes(ws, rel, version)
  const [ref, shadow] = useShadowHost()
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    const root = shadow()
    if (!data || !root) return
    let cancelled = false
    let ro: ResizeObserver | null = null
    root.replaceChildren()
    const style = document.createElement('div')
    const body = document.createElement('div')
    root.append(style, body)
    guardLinks(root)
    setFailed(null)
    import('docx-preview')
      .then(({ renderAsync }) =>
        renderAsync(data, body, style, {
          inWrapper: true,
          breakPages: true,
          ignoreLastRenderedPageBreak: true,
          useBase64URL: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
          experimental: true
        })
      )
      .then(() => {
        if (cancelled) return
        // Nền khung giống màu app thay vì xám sáng mặc định; trang rộng hơn khung thì thu nhỏ cho vừa.
        const w = body.querySelector<HTMLElement>('.docx-wrapper')
        const host = ref.current
        if (!w || !host) return
        Object.assign(w.style, { background: 'var(--color-stage)', padding: '16px' })
        const pageWidth = Math.max(...Array.from(w.querySelectorAll<HTMLElement>(':scope > section')).map((s) => s.offsetWidth), 1)
        const fit = (): void => {
          w.style.zoom = String(Math.min(1, (host.clientWidth - 32) / pageWidth))
        }
        fit()
        ro = new ResizeObserver(fit)
        ro.observe(host)
      })
      .catch((e) => !cancelled && setFailed(cleanError(e)))
    return () => {
      cancelled = true
      ro?.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  if (loading) return <Loading />
  if (error || failed) return <Note>{error ?? t('preview.pv.wordFailed', { error: failed ?? '' })}</Note>
  return <div ref={ref} className="min-h-full bg-stage select-text" />
}

// ---------- Bảng tính (SheetJS) ----------

/** Số dòng tối đa đọc mỗi sheet (file lớn vẫn mở nhanh). */
const SHEET_ROWS = 2000

const SHEET_CSS = `
  :host { display: block; }
  table { border-collapse: collapse; font: 12px 'Inter Variable', 'Segoe UI', system-ui, sans-serif; color: var(--color-fg); }
  td, th { border: 1px solid var(--color-line-2); padding: 3px 8px; white-space: pre; max-width: 420px; overflow: hidden; text-overflow: ellipsis; }
  tr:first-child td { background: var(--color-panel-3); font-weight: 600; position: sticky; top: 0; }
  tr:nth-child(even) td { background: color-mix(in srgb, var(--color-fg) 2%, transparent); }
  td.n { color: var(--color-dim); text-align: right; background: var(--color-panel-2) !important; position: sticky; left: 0; font-weight: 400; font-family: 'JetBrains Mono Variable', Consolas, monospace; font-size: 11px; }
  a { color: var(--color-info); }
`

export function SheetView({
  ws,
  rel,
  version
}: {
  ws: Workspace
  rel: string
  version: string
}): React.JSX.Element {
  const t = useT()
  const { data, error, loading } = useBytes(ws, rel, version)
  const [book, setBook] = useState<{ names: string[]; html: (i: number) => { html: string; rows: number; cut: boolean } } | null>(null)
  const [sheet, setSheet] = useState(0)
  const [failed, setFailed] = useState<string | null>(null)
  const [ref, shadow] = useShadowHost()

  useEffect(() => {
    if (!data) return
    let cancelled = false
    setFailed(null)
    import('xlsx')
      .then((XLSX) => {
        const ext = extOf(rel)
        // CSV/TSV: giải mã UTF-8 trước (SheetJS đọc byte thô theo bảng mã cũ → hỏng chữ Việt).
        const wb =
          ext === 'csv' || ext === 'tsv'
            ? XLSX.read(new TextDecoder('utf-8').decode(data), { type: 'string', sheetRows: SHEET_ROWS + 1, FS: ext === 'tsv' ? '\t' : undefined })
            : XLSX.read(data, { type: 'array', sheetRows: SHEET_ROWS + 1, cellDates: true })
        if (cancelled) return
        setSheet(0)
        const done = new Map<number, { html: string; rows: number; cut: boolean }>()
        setBook({
          names: wb.SheetNames,
          html: (i) => {
            const hit = done.get(i)
            if (hit) return hit
            const s = wb.Sheets[wb.SheetNames[i]]
            const range = s?.['!ref'] ? XLSX.utils.decode_range(s['!ref']) : null
            const rows = range ? range.e.r - range.s.r + 1 : 0
            const cut = rows > SHEET_ROWS
            if (s && cut && range) s['!ref'] = XLSX.utils.encode_range({ s: range.s, e: { r: range.s.r + SHEET_ROWS - 1, c: range.e.c } })
            const out = { html: s ? XLSX.utils.sheet_to_html(s, { header: '', footer: '' }) : '', rows, cut }
            done.set(i, out)
            return out
          }
        })
      })
      .catch((e) => !cancelled && setFailed(cleanError(e)))
    return () => {
      cancelled = true
    }
  }, [data, rel])

  const current = book && book.names.length ? book.html(Math.min(sheet, book.names.length - 1)) : null

  useEffect(() => {
    const root = shadow()
    if (!root || !current) return
    // sheet_to_html đã escape nội dung ô; CSP của app chặn mọi thuộc tính on* nếu có.
    root.innerHTML = `<style>${SHEET_CSS}</style>${current.html}`
    // Cột số dòng bên trái.
    root.querySelectorAll('tr').forEach((tr, i) => {
      const td = document.createElement('td')
      td.className = 'n'
      td.textContent = String(i + 1)
      tr.prepend(td)
    })
    guardLinks(root)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.html])

  if (loading) return <Loading />
  if (error || failed) return <Note>{error ?? t('preview.pv.sheetFailed', { error: failed ?? '' })}</Note>
  if (!book) return <Loading />
  return (
    <div className="flex h-full flex-col">
      {book.names.length > 1 && (
        <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-line px-3 py-1.5">
          {book.names.map((n, i) => (
            <button
              key={n}
              type="button"
              onClick={() => setSheet(i)}
              className={`shrink-0 rounded px-2.5 py-0.5 text-[12px] ${i === sheet ? 'bg-panel-3 text-fg' : 'text-muted hover:text-fg'}`}
            >
              {n}
            </button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto p-3 select-text">
        <div ref={ref} />
        {current?.cut && <Note>{t('preview.pv.sheetCut', { n: String(SHEET_ROWS) })}</Note>}
        {current && !current.rows && <Note>{t('preview.pv.sheetEmpty')}</Note>}
      </div>
    </div>
  )
}

// ---------- PowerPoint (bộ vẽ riêng, xem pptx.ts) ----------

export function PptxView({ ws, rel, version }: { ws: Workspace; rel: string; version: string }): React.JSX.Element {
  const t = useT()
  const { data, error, loading } = useBytes(ws, rel, version)
  const [ref, shadow] = useShadowHost()
  const [info, setInfo] = useState<{ count: number } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    const root = shadow()
    const host = ref.current
    if (!data || !root || !host) return
    let cancelled = false
    root.replaceChildren()
    setFailed(null)
    const list = document.createElement('div')
    root.appendChild(list)
    guardLinks(root)
    let ro: ResizeObserver | null = null
    ;(async () => {
      try {
        const { loadPptx } = await import('./pptx')
        const deck = await loadPptx(data)
        if (cancelled) return
        setInfo({ count: deck.count })
        const frames: Array<{ outer: HTMLElement; slide: HTMLElement }> = []
        const fit = (): void => {
          const s = Math.max(0.1, (host.clientWidth - 32) / deck.width)
          for (const f of frames) {
            Object.assign(f.outer.style, { width: `${deck.width * s}px`, height: `${deck.height * s}px` })
            f.slide.style.transform = `scale(${s})`
          }
        }
        for (let i = 0; i < deck.count; i++) {
          const slide = await deck.render(i, document)
          if (cancelled) return
          slide.style.transformOrigin = '0 0'
          const outer = document.createElement('div')
          Object.assign(outer.style, { margin: '0 auto 6px', overflow: 'hidden', boxShadow: '0 2px 10px rgba(0,0,0,.4)', position: 'relative' })
          outer.appendChild(slide)
          const label = document.createElement('div')
          Object.assign(label.style, { textAlign: 'center', color: 'var(--color-dim)', font: "11px 'JetBrains Mono Variable', Consolas, monospace", margin: '0 0 14px' })
          label.textContent = `Slide ${i + 1} / ${deck.count}`
          list.append(outer, label)
          frames.push({ outer, slide })
          fit()
        }
        ro = new ResizeObserver(fit)
        ro.observe(host)
      } catch (e) {
        if (!cancelled) setFailed(cleanError(e))
      }
    })()
    return () => {
      cancelled = true
      ro?.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  if (loading) return <Loading />
  if (error || failed) return <Note>{error ?? t('preview.pv.pptxFailed', { error: failed ?? '' })}</Note>
  return (
    <div className="min-h-full bg-stage select-text">
      {info && <div className="px-4 pt-3 text-center text-[11px] text-dim">{t('preview.pv.slides', { count: info.count })}</div>}
      <div ref={ref} className="px-4 py-3" />
    </div>
  )
}

// ---------- HTML (tĩnh, iframe sandbox) ----------

/**
 * Dựng trang HTML để xem tĩnh: bỏ script, gộp CSS cạnh file vào trang, đặt `<base>` để ảnh/CSS tương đối tải qua
 * `stag-file`. Iframe sandbox không cho script chạy; trang cần JavaScript thì bấm "Chạy trong Browser".
 */
async function staticHtml(ws: Workspace, rel: string, source: string): Promise<string> {
  const doc = new DOMParser().parseFromString(source, 'text/html')
  doc.querySelectorAll('script, noscript, meta[http-equiv], base').forEach((e) => e.remove())
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : ''
  for (const link of Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"][href]'))) {
    const href = link.getAttribute('href') ?? ''
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) continue
    const target = normalizeRel(dir + href.split(/[?#]/)[0])
    const css = target ? await window.stag.files.text(ws.id, target).catch(() => null) : null
    if (css?.status !== 'ok') continue
    const style = doc.createElement('style')
    style.textContent = css.text
    link.replaceWith(style)
  }
  const base = doc.createElement('base')
  base.href = fileUrl(ws.id, dir || '')
  doc.head.prepend(base)
  return `<!doctype html>${doc.documentElement.outerHTML}`
}

function normalizeRel(p: string): string | null {
  const out: string[] = []
  for (const seg of p.split('/')) {
    if (seg === '..') {
      if (!out.length) return null
      out.pop()
    } else if (seg && seg !== '.') out.push(seg)
  }
  return out.join('/')
}

export function HtmlView({ ws, rel, version, onRun, top, onTop }: { ws: Workspace; rel: string; version: string; onRun: () => void; /** Chỗ cuộn lúc mở. */ top: () => number; onTop: (top: number) => void }): React.JSX.Element {
  const t = useT()
  const [srcdoc, setSrcdoc] = useState<string | null>(null)
  const [hasScript, setHasScript] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [device, setDevice] = useState<'desktop' | 'phone'>('desktop')
  useEffect(() => {
    let alive = true
    setSrcdoc(null)
    window.stag.files
      .text(ws.id, rel)
      .then(async (r) => {
        if (r.status !== 'ok') throw new Error(r.status === 'missing' ? tNow('preview.pv.missing') : tNow('preview.notText'))
        setHasScript(/<script[\s>]/i.test(r.text))
        const html = await staticHtml(ws, rel, r.text)
        if (alive) setSrcdoc(html)
      })
      .catch((e) => alive && setFailed(cleanError(e)))
    return () => {
      alive = false
    }
  }, [ws, rel, version])
  if (failed) return <Note>{failed}</Note>
  if (srcdoc == null) return <Loading />
  return (
    <div className="flex h-full flex-col bg-stage">
      {hasScript && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-panel px-3 py-1.5 text-[12px] text-muted">
          <Icon name="info" size="s" className="text-dim" />
          {t('preview.pv.hasScript')}
          <button type="button" onClick={onRun} className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-panel-2 px-2 py-0.5 text-fg hover:bg-panel-3">
            <Icon name="globe" size="s" />
            {t('preview.pv.runInBrowser')}
          </button>
        </div>
      )}
      <div className="flex shrink-0 justify-center py-2">
        <Seg
          value={device}
          onChange={setDevice}
          options={[
            { value: 'desktop', label: t('preview.pv.desktop') },
            { value: 'phone', label: t('preview.pv.phone') }
          ]}
        />
      </div>
      <div className="flex min-h-0 flex-1 justify-center px-5 pb-5">
        <iframe
          // Không có `allow-scripts` nên trang vẫn không chạy được mã nào; `allow-same-origin` chỉ để app đọc / đặt chỗ cuộn.
          sandbox="allow-same-origin"
          onLoad={(e) => {
            const win = e.currentTarget.contentWindow
            // Bấm link trong trang có thể đưa khung sang trang khác, app không với tới được.
            if (!win || !e.currentTarget.contentDocument) return
            win.scrollTo(0, top())
            win.addEventListener('scroll', () => onTop(win.scrollY))
          }}
          srcDoc={srcdoc}
          title={rel}
          className={`h-full rounded-md bg-white ${device === 'phone' ? 'w-[390px] max-w-full' : 'w-full'}`}
        />
      </div>
    </div>
  )
}

// ---------- zip ----------

export function ZipView({ ws, rel, version }: { ws: Workspace; rel: string; version: string }): React.JSX.Element {
  const t = useT()
  const { data, error, loading } = useBytes(ws, rel, version)
  const [entries, setEntries] = useState<Array<{ name: string; dir: boolean; size: number }> | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => {
    if (!data) return
    let alive = true
    import('jszip')
      .then(({ default: JSZip }) => JSZip.loadAsync(data))
      .then((zip) => {
        const list: Array<{ name: string; dir: boolean; size: number }> = []
        zip.forEach((name, f) => list.push({ name, dir: f.dir, size: (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0 }))
        if (alive) setEntries(list.sort((a, b) => a.name.localeCompare(b.name)))
      })
      .catch((e) => alive && setFailed(cleanError(e)))
    return () => {
      alive = false
    }
  }, [data])
  if (loading) return <Loading />
  if (error || failed) return <Note>{error ?? t('preview.pv.zipFailed', { error: failed ?? '' })}</Note>
  if (!entries) return <Loading />
  const files = entries.filter((e) => !e.dir)
  return (
    <div className="select-text px-4 py-3 text-[12px]">
      <div className="mb-2 text-muted">
        {t('preview.pv.zipSummary', { count: files.length, size: formatSize(files.reduce((s, e) => s + e.size, 0)) })}
      </div>
      <ul className="font-mono">
        {entries.slice(0, 3000).map((e) => (
          <li key={e.name} className="flex gap-3 py-0.5">
            <span className={`truncate ${e.dir ? 'text-dim' : ''}`}>{e.name}</span>
            {!e.dir && <span className="ml-auto shrink-0 text-dim">{formatSize(e.size)}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

// ---------- font ----------

let fontSeq = 0
const VI_SAMPLE = 'Ắ Ộ Ữ ỷ đ' // i18n-ignore: mẫu chữ Việt để thử font
const VI_LOWER = 'ăâêôơưđ' // i18n-ignore: mẫu chữ Việt để thử font
export function FontView({ ws, rel, version }: { ws: Workspace; rel: string; version: string }): React.JSX.Element {
  const t = useT()
  const { data, error, loading } = useBytes(ws, rel, version)
  const [family, setFamily] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => {
    if (!data) return
    const name = `preview-font-${++fontSeq}`
    const face = new FontFace(name, data.slice().buffer)
    let alive = true
    face
      .load()
      .then((f) => {
        document.fonts.add(f)
        if (alive) setFamily(name)
      })
      .catch((e) => alive && setFailed(cleanError(e)))
    return () => {
      alive = false
      document.fonts.delete(face)
    }
  }, [data])
  if (loading) return <Loading />
  if (error || failed) return <Note>{error ?? t('preview.pv.fontFailed', { error: failed ?? '' })}</Note>
  if (!family) return <Loading />
  return (
    <div className="space-y-4 px-5 py-4 select-text" style={{ fontFamily: family }}>
      {[48, 32, 22, 16].map((s) => (
        <div key={s} style={{ fontSize: s }} className="leading-tight">
          {t('preview.pv.fontSample')} {VI_SAMPLE} — The quick brown fox 0123456789
        </div>
      ))}
      <div className="text-[18px] leading-relaxed">ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz {VI_LOWER} !@#$%&amp;*()</div>
    </div>
  )
}

// ---------- còn lại: ảnh thu nhỏ của Windows ----------

export function OtherView({ ws, rel, version, reason }: { ws: Workspace; rel: string; version: string; reason?: string }): React.JSX.Element {
  const t = useT()
  const [thumb, setThumb] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    window.stag.files
      .thumb(ws.id, rel)
      .then((t) => alive && setThumb(t))
      .catch(() => alive && setThumb(null))
    return () => {
      alive = false
    }
  }, [ws.id, rel, version])
  return (
    <div className="flex flex-col items-center gap-4 px-5 py-8 text-center">
      {thumb ? (
        <img src={thumb} className="max-h-[420px] max-w-full rounded border border-line" draggable={false} />
      ) : thumb === null ? (
        <span className="rounded-md border border-line-2 px-4 py-2 font-mono text-[18px] text-muted uppercase">{extOf(rel) || 'file'}</span>
      ) : null}
      <div className="max-w-[420px] text-[12px] text-muted">
        {reason ?? t('preview.pv.noViewer')} {t('preview.pv.useOpen')}
      </div>
    </div>
  )
}
