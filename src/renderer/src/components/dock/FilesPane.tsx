import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { closeHalf, halfOf, selectHalf, setFile, setSplitRatio, sideOf, splitFiles, SPLIT_RATIO, useDock, type Side } from '../../store/dock'
import { useUi } from '../../store/ui'
import { dragWith, Popover } from '../canvas/frame'
import { SelectionAsk } from '../ask/SelectionAsk'
import { Icon, type IconName } from '../Icon'
import { IconButton } from '../shell/IconButton'
import { useSlide } from '../shell/useSlide'
import { SaveBadge, type EditorStatus } from '../vault/SourceEditor'
import { collapseAll, FileTree } from './FileTree'
import { canEdit, FileView, focusScroller, hasSource } from './FileView'

const TREE_KEY = 'stag.files.tree'
const WIDTH_KEY = 'stag.files.treeWidth'
const WIDTH = { min: 160, max: 480, start: 240 }
/** Khung hẹp hơn mức này thì cây phủ lên nội dung thay vì ép nội dung lại. */
const NARROW = 560
/** Mỗi nửa hẹp hơn mức này thì xếp trên / dưới thay vì trái / phải. */
const HALF_MIN = 270

const clampWidth = (w: number): number => Math.round(Math.max(WIDTH.min, Math.min(WIDTH.max, w)))

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Không lưu được thì lần sau về mặc định.
  }
}

type Mode = 'view' | 'source' | 'edit'

/** Người dùng chọn xem bản hiển thị / mã nguồn / sửa, theo tab (khung bên tháo tab ra khi chuyển tab). */
const modes = new Map<string, { of: string; mode: Mode }>()
/** Nút cây file bấm lúc đang chia đôi, theo tab; chưa bấm thì cây chỉ hiện khi còn nửa trống. */
const splitTrees = new Map<string, boolean>()

/** Một tab Files của khung bên: nội dung file bên trái (chia đôi được để xem hai file), cây file bên phải. */
export function FilesPane({ ws, tabKey, base }: { ws: Workspace; tabKey: string; base: string }): React.JSX.Element {
  // Mã tab ("files:1") trùng nhau giữa các workspace.
  return <Pane key={`${ws.id}|${tabKey}|${base}`} ws={ws} tabKey={tabKey} base={base} />
}

function Pane({ ws, tabKey, base }: { ws: Workspace; tabKey: string; base: string }): React.JSX.Element {
  const t = useT()
  const tab = useDock((s) => s.byWs[ws.id]?.files[tabKey])
  const split = !!tab?.split
  const side = sideOf(tab)
  const rel = halfOf(tab, side)?.rel ?? null
  const tabId = `${ws.id}|${tabKey}`
  const [, redraw] = useState(0)

  const root = useRef<HTMLDivElement>(null)
  const [paneWidth, setPaneWidth] = useState(0)
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    setPaneWidth(el.clientWidth)
    const ro = new ResizeObserver(() => setPaneWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const narrow = paneWidth > 0 && paneWidth < NARROW

  const [wideTree, setWideTree] = useState(() => localStorage.getItem(TREE_KEY) !== '0')
  // Khung hẹp: mặc định hiện cây khi chưa có file; bấm nút thì theo nút, tới khi đổi file.
  const [over, setOver] = useState<{ rel: string | null; show: boolean } | null>(null)
  const autoTree = split && !splitTrees.has(tabId)
  const tree = narrow ? (over && over.rel === rel ? over.show : !rel) : !split ? wideTree : (splitTrees.get(tabId) ?? (!tab?.rel || !tab.split?.rel))
  const toggleTree = (): void => {
    if (narrow) return setOver({ rel, show: !tree })
    if (split) {
      splitTrees.set(tabId, !tree)
      return redraw((n) => n + 1)
    }
    save(TREE_KEY, wideTree ? '0' : '1')
    setWideTree(!wideTree)
  }

  const [width, setWidth] = useState(() => clampWidth(Number(localStorage.getItem(WIDTH_KEY)) || WIDTH.start))
  const cancelDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => cancelDrag.current?.(), [])
  const resize = (w: number): number => {
    const next = clampWidth(Math.min(w, paneWidth - 200))
    setWidth(next)
    return next
  }
  const startDrag = (e: React.MouseEvent): void => {
    if (e.button !== 0) return
    e.preventDefault()
    let last = width
    cancelDrag.current = dragWith(e, 'col-resize', (dx) => (last = resize(width - dx)), () => {
      cancelDrag.current = null
      save(WIDTH_KEY, String(last))
    })
  }

  const treeWidth = Math.min(width, Math.max(WIDTH.min, paneWidth - 200))
  // Cây tự hiện để chọn file cho nửa trống thì không tính vào: chọn xong nó ẩn đi, hai nửa không phải đổi hướng.
  const stacked = split && paneWidth - (tree && !narrow && !autoTree ? treeWidth : 0) < HALF_MIN * 2

  const [statuses, setStatuses] = useState<[EditorStatus | null, EditorStatus | null]>([null, null])
  const halfAt = (i: Side): HalfState => {
    const h = halfOf(tab, i)
    const file = h?.rel ?? null
    // Mở tới một dòng (tìm nội dung, hội thoại) thì xem mã nguồn: bản hiển thị không có số dòng.
    const canSource = !!file && hasSource(file)
    const of = `${file}|${h?.goto?.at ?? ''}`
    const saved = modes.get(halfId(tabId, i))
    const mode: Mode = saved?.of === of ? saved.mode : canSource && h?.goto ? 'source' : 'view'
    return { side: i, rel: file, goto: h?.goto, of, mode, canSource, editable: !!file && canEdit(file), status: statuses[i] }
  }
  const halves = split ? [halfAt(0), halfAt(1)] : [halfAt(0)]
  const setMode = (h: HalfState, m: Mode): void => {
    modes.set(halfId(tabId, h.side), { of: h.of, mode: m })
    // Cùng một file ở hai nửa: chỉ một nửa được sửa, không thì hai bên tranh nhau lưu.
    const other = halves[h.side ? 0 : 1]
    if (m === 'edit' && other?.mode === 'edit' && other.rel === h.rel) modes.set(halfId(tabId, other.side), { of: other.of, mode: 'view' })
    redraw((n) => n + 1)
  }
  const setStatus = [(s: EditorStatus | null) => setStatuses((x) => [s, x[1]]), (s: EditorStatus | null) => setStatuses((x) => [x[0], s])]
  const close = (i: Side): void => {
    // Nửa còn lại dời lên làm nửa đầu: mang theo cách xem của nó.
    const kept = modes.get(halfId(tabId, 1))
    if (!i && kept) modes.set(halfId(tabId, 0), kept)
    modes.delete(halfId(tabId, 1))
    splitTrees.delete(tabId)
    closeHalf(ws.id, tabKey, i)
  }

  const area = useRef<HTMLDivElement>(null)
  const ratio = tab?.ratio ?? 0.5
  const dragSplit = (e: React.MouseEvent): void => {
    const box = area.current
    if (e.button !== 0 || !box) return
    e.preventDefault()
    // Lớp phủ lúc kéo nuốt cú nhả chuột nên không có sự kiện dblclick: nhận ra cú nhấn thứ hai ở đây.
    if (e.detail === 2) return setSplitRatio(ws.id, tabKey, 0.5)
    const size = stacked ? box.clientHeight : box.clientWidth
    cancelDrag.current = dragWith(e, stacked ? 'row-resize' : 'col-resize', (dx, dy) => setSplitRatio(ws.id, tabKey, ratio + (stacked ? dy : dx) / size), () => (cancelDrag.current = null))
  }

  // Khung hẹp: cây che đi khi mở file, con trỏ đang ở trong cây thì chuyển sang nội dung (không thì rơi về body).
  // Cây trượt ra / vào; khung hẹp thì cây phủ lên nội dung nên hiện / ẩn ngay.
  const slide = useSlide(tree, String(narrow))
  const treeBox = slide.outer
  const content = useRef<HTMLDivElement | null>(null)
  const refocus = useRef(false)
  useLayoutEffect(() => {
    if (tree || !refocus.current) return
    refocus.current = false
    content.current?.focus({ preventScroll: true })
    focusScroller(document.activeElement)
  }, [tree])

  const pick = (r: string, line?: number): void => {
    refocus.current = narrow && !!treeBox.current?.contains(document.activeElement)
    setOver(null)
    if (r !== rel || line) setFile(ws.id, tabKey, r, line)
  }

  /** Cụm nút của một file: trạng thái lưu, xem / mã nguồn / sửa. */
  const fileTools = (h: HalfState): React.ReactNode => (
    <>
      {h.mode === 'edit' && h.status && <SaveBadge status={h.status} />}
      {h.editable && (
        <Modes
          value={h.mode}
          onPick={(m) => setMode(h, m)}
          items={[
            ['view', 'eye', h.canSource ? t('files.preview') : t('files.view')],
            ...(h.canSource ? ([['source', 'code', t('files.source')]] as const) : []),
            ['edit', 'pen', t('files.edit')]
          ]}
        />
      )}
    </>
  )
  /** Nút của cả tab: chia đôi, cây file. */
  const paneTools = (
    <>
      {(rel || split) && <IconButton icon="sr" tip={split ? t('files.unsplit') : t('files.split')} on={split} onClick={() => (split ? close(side ? 0 : 1) : (splitTrees.delete(tabId), splitFiles(ws.id, tabKey)))} />}
      {tree && <IconButton icon="minus" tip={t('files.collapse')} onClick={() => collapseAll(ws.id, base)} />}
      <IconButton icon="sider" tip={tree ? t('files.hideTree') : t('files.showTree')} on={tree} onClick={toggleTree} />
    </>
  )

  return (
    <div ref={root} className="flex h-full min-w-0 flex-col">
      {!split && (
        <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-line pr-2 pl-3">
          <Path rel={rel} base={base} />
          {fileTools(halves[0])}
          {paneTools}
          {rel && <MoreMenu ws={ws} rel={rel} />}
        </div>
      )}
      <div className="relative flex min-h-0 flex-1">
        <div ref={area} inert={narrow && tree} className={`flex min-w-0 flex-1 ${stacked ? 'flex-col' : ''}`}>
          {halves.map((h) => (
            <Fragment key={h.side}>
              {h.side === 1 && (
                <div
                  role="separator"
                  aria-orientation={stacked ? 'horizontal' : 'vertical'}
                  aria-label={t('files.resize')}
                  aria-valuenow={Math.round(ratio * 100)}
                  aria-valuemin={SPLIT_RATIO.min * 100}
                  aria-valuemax={SPLIT_RATIO.max * 100}
                  tabIndex={0}
                  onMouseDown={dragSplit}
                  onKeyDown={(e) => {
                    const step = e.key === (stacked ? 'ArrowUp' : 'ArrowLeft') ? -0.03 : e.key === (stacked ? 'ArrowDown' : 'ArrowRight') ? 0.03 : 0
                    if (!step) return
                    e.preventDefault()
                    setSplitRatio(ws.id, tabKey, ratio + step)
                  }}
                  className={`group relative z-10 shrink-0 bg-line outline-none! ${stacked ? 'h-px cursor-row-resize' : 'w-px cursor-col-resize'}`}
                >
                  {/* Vạch chỉ 1px, vùng bắt chuột rộng hơn. */}
                  <div className={`absolute ${stacked ? 'inset-x-0 -inset-y-[3px]' : 'inset-y-0 -inset-x-[3px]'}`} />
                  <div className={`absolute bg-transparent transition-colors group-hover:bg-accent/60 group-focus-visible:bg-accent ${stacked ? 'inset-x-0 -top-px h-[2px]' : 'inset-y-0 -left-px w-[2px]'}`} />
                </div>
              )}
              <section
                aria-label={h.rel ?? t('files.empty')}
                onPointerDownCapture={() => selectHalf(ws.id, tabKey, h.side)}
                onFocusCapture={() => selectHalf(ws.id, tabKey, h.side)}
                style={split ? { flex: `${h.side ? 1 - ratio : ratio} 1 0px` } : undefined}
                className={`relative flex flex-col ${split ? (stacked ? 'min-h-[110px] min-w-0' : 'min-h-0 min-w-[190px]') : 'min-h-0 min-w-0 flex-1'}`}
              >
                {split && (
                  <div className={`flex h-9 shrink-0 items-center gap-0.5 border-b border-line pr-2 pl-3 ${h.side === side ? 'shadow-[inset_0_2px_0_var(--color-accent)]' : ''}`}>
                    <HalfName rel={h.rel} />
                    {fileTools(h)}
                    {h.side === (stacked ? 0 : 1) && paneTools}
                    {h.rel && <MoreMenu ws={ws} rel={h.rel} />}
                    <IconButton icon="x" size="s" tip={t('files.closeHalf')} onClick={() => close(h.side)} />
                  </div>
                )}
                <div
                  ref={(el) => {
                    if (el && h.side === side) content.current = el
                  }}
                  tabIndex={-1}
                  data-file-pane
                  className="relative min-h-0 min-w-0 flex-1 bg-panel outline-none"
                >
                  <SelectionAsk ws={ws} />
                  {h.rel ? (
                    <FileView
                      key={h.rel}
                      ws={ws}
                      tabKey={h.side ? `${tabKey}/2` : tabKey}
                      rel={h.rel}
                      source={h.mode === 'source'}
                      editing={h.editable && h.mode === 'edit'}
                      goto={h.goto}
                      onOpen={(r) => setFile(ws.id, tabKey, r, undefined, h.side)}
                      onStatus={setStatus[h.side]}
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-2.5 p-6 text-center text-[13px] text-dim">
                      <Icon name="folder" size={22} />
                      {split ? t('files.pickHalf') : t('files.empty')}
                    </div>
                  )}
                </div>
              </section>
            </Fragment>
          ))}
        </div>
        {/* Ẩn chứ không tháo: giữ chữ đang lọc và kết quả tìm khi mở file ở khung hẹp. */}
        <div ref={treeBox as React.RefObject<HTMLDivElement>} hidden={!slide.mounted} style={narrow ? undefined : { width: treeWidth }} className={narrow ? 'absolute inset-0 z-10 bg-bg' : 'relative shrink-0 border-l border-line'}>
          {!narrow && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t('files.resize')}
              aria-valuenow={width}
              aria-valuemin={WIDTH.min}
              aria-valuemax={WIDTH.max}
              tabIndex={0}
              onMouseDown={startDrag}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowLeft' ? 16 : e.key === 'ArrowRight' ? -16 : 0
                if (!step) return
                e.preventDefault()
                save(WIDTH_KEY, String(resize(width + step)))
              }}
              className="group absolute inset-y-0 -left-[4px] z-10 w-[7px] cursor-col-resize outline-none!"
            >
              <div className="mx-auto h-full w-[2px] bg-transparent transition-colors group-hover:bg-accent/60 group-focus-visible:bg-accent" />
            </div>
          )}
          <div ref={slide.inner} className="h-full">
            <FileTree ws={ws} base={base} selected={rel} onPick={pick} />
          </div>
        </div>
      </div>
    </div>
  )
}

const halfId = (tabId: string, side: Side): string => (side ? `${tabId}|2` : tabId)

interface HalfState {
  side: Side
  rel: string | null
  goto: { line: number; at: number } | undefined
  /** File + lần nhảy dòng: đổi thì cách xem đã chọn không còn hiệu lực. */
  of: string
  mode: Mode
  canSource: boolean
  editable: boolean
  status: EditorStatus | null
}

/** Tên file ở đầu mỗi nửa: chỗ hẹp nên chỉ tên, đường dẫn hiện khi rê chuột. */
function HalfName({ rel }: { rel: string | null }): React.JSX.Element {
  return (
    <span data-tip={rel ?? undefined} className="min-w-0 flex-1 truncate pr-2 text-[13px] text-fg">
      {rel?.split('/').pop()}
    </span>
  )
}

/** Xem · mã nguồn · sửa: một cụm nút, cái đang chọn nổi lên. */
function Modes({ value, items, onPick }: { value: Mode; items: ReadonlyArray<readonly [Mode, IconName, string]>; onPick: (m: Mode) => void }): React.JSX.Element {
  return (
    <div role="radiogroup" className="mr-1 ml-2 flex shrink-0 items-center rounded-[7px] bg-panel-2 p-0.5">
      {items.map(([id, icon, tip]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          aria-label={tip}
          data-tip={tip}
          onClick={() => onPick(id)}
          className={`grid h-5 w-7 place-items-center rounded-[5px] ${value === id ? 'bg-panel-3 text-fg' : 'text-dim hover:text-fg'}`}
        >
          <Icon name={icon} size="s" />
        </button>
      ))}
    </div>
  )
}

/** Đường dẫn file đang mở, tính từ thư mục đang xem; dài quá thì cắt ở đầu để luôn thấy tên file. */
function Path({ rel, base }: { rel: string | null; base: string }): React.JSX.Element {
  if (!rel) return <span className="flex-1" />
  const shown = base && rel.toLowerCase().startsWith(`${base.toLowerCase()}/`) ? rel.slice(base.length + 1) : rel
  const cut = shown.lastIndexOf('/') + 1
  return (
    <span className="min-w-0 flex-1 truncate pr-2 text-left text-[13px] select-text [direction:rtl]">
      <bdi dir="ltr">
        <span className="text-dim">{shown.slice(0, cut)}</span>
        <span className="text-fg">{shown.slice(cut)}</span>
      </bdi>
    </span>
  )
}

function MoreMenu({ ws, rel }: { ws: Workspace; rel: string }): React.JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const btn = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!failed) return
    const timer = setTimeout(() => setFailed(false), 3000)
    return () => clearTimeout(timer)
  }, [failed])
  const run = (fn: () => Promise<unknown>) => (): void => {
    setOpen(false)
    fn().catch(() => setFailed(true))
  }
  const abs = `${ws.path.replace(/[\\/]+$/, '')}\\${rel.replace(/\//g, '\\')}`
  return (
    <>
      {failed && <span className="shrink-0 px-1 text-[12px] text-danger">{t('files.openFailed')}</span>}
      <span ref={btn} className="inline-flex">
        <IconButton icon="more" tip={t('files.more')} on={open} onClick={() => setOpen(!open)} />
      </span>
      {open && (
        <Popover anchor={btn.current} onClose={() => setOpen(false)}>
          <Menu
            items={[
              { label: t('files.openDefault'), run: run(() => window.stag.artifacts.open(ws.id, rel)) },
              { label: t('files.reveal'), run: run(() => window.stag.artifacts.reveal(ws.id, rel)) },
              { label: t('files.copyPath'), run: run(() => navigator.clipboard.writeText(abs)) }
            ]}
          />
        </Popover>
      )}
    </>
  )
}

function Menu({ items }: { items: Array<{ label: string; run: () => void }> }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  // Như menu "+" của khung bên: ẩn trang web (view gốc nằm đè lên HTML), trả con trỏ về nút khi đóng.
  useEffect(() => {
    const ui = useUi.getState()
    const before = document.activeElement as HTMLElement | null
    ui.modalOpened()
    box.current?.querySelector('button')?.focus()
    return () => {
      ui.modalClosed()
      before?.focus()
    }
  }, [])
  return (
    <div
      ref={box}
      role="menu"
      onKeyDown={(e) => {
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const all = [...e.currentTarget.querySelectorAll('button')]
        all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length].focus()
      }}
      className="min-w-[210px] rounded-xl border border-line-2 bg-pop p-1.5 text-[13px] shadow-pop"
    >
      {items.map((m) => (
        <button
          key={m.label}
          type="button"
          role="menuitem"
          onClick={m.run}
          className="flex h-7 w-full items-center rounded-md px-2 text-left whitespace-nowrap text-fg outline-none hover:bg-panel-3 focus-visible:bg-panel-3"
        >
          {m.label}
        </button>
      ))}
    </div>
  )
}
