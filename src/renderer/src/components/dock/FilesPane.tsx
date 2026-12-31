import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { halfOf, keepTab, openTabs, pickFile, reopenHalf, selectHalf, setFile, setFileTree, setSplitRatio, sideOf, slotOf, SPLIT_RATIO, swapHalves, useDock, type Side } from '../../store/dock'
import { hotkeyOf, useKeyTip } from '../../store/hotkeys'
import { useUi } from '../../store/ui'
import { dragWith, Popover } from '../canvas/frame'
import { SelectionAsk } from '../ask/SelectionAsk'
import { carryMap } from '../../store/carry'
import { FindBar, type FindAsk } from '../find/FindBar'
import { useFindKey } from '../find/findKey'
import { previewKind } from '../preview/stacks'
import { Icon, type IconName } from '../Icon'
import { IconButton } from '../shell/IconButton'
import { useSlide } from '../shell/useSlide'
import { SaveBadge, type EditorStatus } from '../vault/SourceEditor'
import { collapseAll, FileTree, useHasOpen } from './FileTree'
import { canEdit, FileView, focusScroller, hasSource } from './FileView'
import { HalfPicker } from './HalfPicker'
import { Outline, type OutlineInfo } from './Outline'
import { fillHalf, finds, modes, slotId, type Mode } from './splitView'
import { startSwapDrag } from './swapDrag'
import { useSwapMotion } from './swapMotion'

const TREE_KEY = 'stag.files.tree'
const OUTLINE_KEY = 'stag.files.outline'
const WIDTH_KEY = 'stag.files.treeWidth'
const WIDTH = { min: 160, max: 480, start: 240 }
/** Khung hẹp hơn mức này thì cây phủ lên nội dung thay vì ép nội dung lại. */
const NARROW = 560
/** Nội dung hẹp hơn mức này thì cột cấu trúc phủ lên nó, và đóng lại sau khi chọn. */
const OUTLINE_MIN = 520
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

/** Nút cây file bấm lúc đang chia đôi, theo tab; chưa bấm thì cây chỉ hiện khi còn nửa trống. */
const splitTrees = new Map<string, boolean>()
carryMap('splitTrees', splitTrees)
/** Lời báo "Đã đóng… · Mở lại" hiện chừng này. */
const REOPEN_MS = 7000

/** Một tab Files của khung bên: nội dung file bên trái (chia đôi được để xem hai file), cây file bên phải. */
export function FilesPane({ ws, tabKey, base }: { ws: Workspace; tabKey: string; base: string }): React.JSX.Element {
  // Mã tab ("files:1") trùng nhau giữa các workspace.
  return <Pane key={`${ws.id}|${tabKey}|${base}`} ws={ws} tabKey={tabKey} base={base} />
}

function Pane({ ws, tabKey, base }: { ws: Workspace; tabKey: string; base: string }): React.JSX.Element {
  const t = useT()
  const keyTip = useKeyTip()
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
  // Nửa trống có danh sách file đang mở: cây không phủ lên nó.
  const listed = useDock(() => split && !rel && openTabs(ws.id, tabKey).length > 0)
  const tree = narrow ? (over && over.rel === rel ? over.show : !rel && !listed) : !split ? (tab?.tree ?? (!rel || wideTree)) : (splitTrees.get(tabId) ?? (!tab?.rel || !tab.split?.rel))
  const toggleTree = (): void => {
    if (narrow) return setOver({ rel, show: !tree })
    if (split) {
      splitTrees.set(tabId, !tree)
      return redraw((n) => n + 1)
    }
    // Tab chưa có file: chỉ ẩn / hiện ở tab này, lựa chọn chung giữ nguyên.
    if (!rel) return setFileTree(ws.id, tabKey, !tree)
    setFileTree(ws.id, tabKey, undefined)
    save(TREE_KEY, tree ? '0' : '1')
    setWideTree(!tree)
  }
  const treeKey = useRef(toggleTree)
  treeKey.current = toggleTree
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (hotkeyOf(e) !== 'fileTree' || useUi.getState().modals > 0) return
      e.preventDefault()
      treeKey.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  const hasOpen = useHasOpen(ws.id, base)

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
    // Mở tới một dòng (tìm nội dung, hội thoại): Markdown cuộn được tới đó ngay ở bản hiển thị, HTML / CSV / SVG thì vào Sửa.
    const byLine = !!file && hasSource(file) && previewKind(file) !== 'markdown'
    const of = `${file}|${h?.goto?.at ?? ''}`
    const slot = slotOf(tab, i)
    const id = slotId(tabId, slot)
    const saved = modes.get(id)
    const mode: Mode = saved?.of === of ? saved.mode : byLine && h?.goto ? 'edit' : 'view'
    return { side: i, slot, id, rel: file, goto: h?.goto, of, mode, editable: !!file && canEdit(file), status: statuses[slot] }
  }
  const halves = split ? [halfAt(0), halfAt(1)] : [halfAt(0)]
  const setMode = (h: HalfState, m: Mode): void => {
    modes.set(h.id, { of: h.of, mode: m })
    setSeek(null)
    // Cùng một file ở hai nửa: chỉ một nửa được sửa, không thì hai bên tranh nhau lưu.
    const other = halves[h.side ? 0 : 1]
    if (m === 'edit' && other?.mode === 'edit' && other.rel === h.rel) modes.set(other.id, { of: other.of, mode: 'view' })
    redraw((n) => n + 1)
  }
  // Bắt đầu sửa thì tab xem tạm thành tab giữ.
  const noteStatus = (i: Side, s: EditorStatus | null): void => {
    if (s && s.state !== 'saved') keepTab(ws.id, tabKey)
    setStatuses((x) => (i ? [x[0], s] : [s, x[1]]))
  }
  const setStatus = [(s: EditorStatus | null) => noteStatus(0, s), (s: EditorStatus | null) => noteStatus(1, s)]
  // Cột cấu trúc: nội dung đủ rộng thì theo lựa chọn chung (nhớ lại), hẹp thì mở phủ lên cho tới khi chọn xong.
  const [outlines, setOutlines] = useState<[OutlineInfo | null, OutlineInfo | null]>([null, null])
  const [wideOutline, setWideOutline] = useState(() => localStorage.getItem(OUTLINE_KEY) === '1')
  const [overOutline, setOverOutline] = useState<{ slot: Side; rel: string } | null>(null)
  const [seek, setSeek] = useState<{ slot: Side; rel: string; line: number; at: number } | null>(null)
  const outlineAt = (h: HalfState): { info: OutlineInfo; over: boolean; shown: boolean } | null => {
    const info = outlines[h.slot]
    if (!h.rel || info?.rel !== h.rel || !info.symbols.length) return null
    const area = paneWidth - (tree && !narrow ? treeWidth : 0)
    const over = area * (split && !stacked ? (h.side ? 1 - ratio : ratio) : 1) < OUTLINE_MIN
    return { info, over, shown: over ? overOutline?.slot === h.slot && overOutline.rel === h.rel : wideOutline }
  }
  const showOutline = (h: HalfState, over: boolean, show: boolean): void => {
    if (over) return setOverOutline(show && h.rel ? { slot: h.slot, rel: h.rel } : null)
    save(OUTLINE_KEY, show ? '1' : '0')
    setWideOutline(show)
  }
  const setOutline = (slot: Side, rel: string, symbols: OutlineInfo['symbols'], lines: number): void =>
    setOutlines((x) => {
      const next: typeof x = [x[0], x[1]]
      next[slot] = { rel, symbols, lines }
      return next
    })
  // Nửa vừa đóng, để mở lại khi lỡ tay.
  const closed = useDock((s) => (s.closed?.wsId === ws.id && s.closed.key === tabKey ? s.closed : null))
  useEffect(() => {
    if (!closed) return
    const timer = setTimeout(() => useDock.setState((s) => (s.closed === closed ? { closed: null } : s)), closed.at + REOPEN_MS - Date.now())
    return () => clearTimeout(timer)
  }, [closed])
  // Còn một file: ngăn trống không giữ gì cho lần chia sau.
  const spare = slotId(tabId, slotOf(tab, 1))
  useEffect(() => {
    if (split) return
    finds.delete(spare)
    splitTrees.delete(tabId)
  }, [split, spare, tabId])

  const setFind = (id: string, ask: FindAsk | null): void => {
    if (ask) finds.set(id, ask)
    else finds.delete(id)
    redraw((n) => n + 1)
  }
  /** Bản đang xem tìm được chữ (HTML, bảng tính… thì phải sang Sửa). */
  const searchable = (h: HalfState): boolean => !!h.rel && (h.mode !== 'view' || ['markdown', 'text'].includes(previewKind(h.rel)))
  useFindKey(root, (replace) => {
    const h = halves[split ? side : 0]
    if (!searchable(h) && !h.editable) return false
    setFind(h.id, { n: Date.now(), replace: replace && h.mode === 'edit' })
    return true
  })

  const area = useRef<HTMLDivElement>(null)
  useSwapMotion(area, !!tab?.flip, split, stacked)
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

  /** Bấm vào nửa nào là chọn nửa đó, trừ nút của cả tab (chúng chỉ đứng nhờ trên thanh của một nửa). */
  const choose = (e: React.SyntheticEvent, i: Side): void => {
    if (!(e.target as Element).closest('[data-pane-tools]')) selectHalf(ws.id, tabKey, i)
  }

  const pick = (r: string, line?: number): void => {
    refocus.current = narrow && !!treeBox.current?.contains(document.activeElement)
    setOver(null)
    // Tab mở trống: cây đang hiện để chọn file thì cứ để đó, chọn tiếp file khác được.
    if (!rel && !split && !narrow) setFileTree(ws.id, tabKey, true)
    if (r === rel && !line) return
    // Đang chia đôi mà file có tab riêng: dời tab đó vào, không mở nó ở hai nơi.
    const open = split && r !== rel ? openTabs(ws.id, tabKey).find((x) => x.rel.toLowerCase() === r.toLowerCase()) : undefined
    if (open) fillHalf(ws.id, tabKey, open.key)
    if (!open || line) pickFile(ws.id, tabKey, r, line)
  }

  /** Cụm nút của một file: trạng thái lưu, xem / sửa, cột cấu trúc. */
  const fileTools = (h: HalfState): React.ReactNode => {
    const outline = outlineAt(h)
    return (
      <>
        {h.mode === 'edit' && h.status && <SaveBadge status={h.status} />}
        {h.editable && (
          <Modes
            value={h.mode}
            onPick={(m) => setMode(h, m)}
            items={[
              ['view', 'eye', h.rel && hasSource(h.rel) ? t('files.preview') : t('files.view')],
              ['edit', 'pen', t('files.edit')]
            ]}
          />
        )}
        {outline && <IconButton big icon="outline" tip={outline.shown ? t('files.hideOutline') : t('files.showOutline')} on={outline.shown} onClick={() => showOutline(h, outline.over, !outline.shown)} />}
      </>
    )
  }
  const outlineColumn = (h: HalfState): React.ReactNode => {
    const o = outlineAt(h)
    if (!o?.shown) return null
    const close = (): void => showOutline(h, o.over, false)
    const pick = (line: number): void => {
      setSeek({ slot: h.slot, rel: h.rel!, line, at: Date.now() })
      if (o.over) close()
    }
    return <Outline info={o.info} over={o.over} onClose={close} onPick={pick} />
  }
  /** Nút của cả tab: cây file. */
  const paneTools = (
    <span data-pane-tools className="contents">
      {tree && <IconButton big icon="foldall" disabled={!hasOpen} tip={t('files.collapse')} onClick={() => collapseAll(ws.id, base)} />}
      <IconButton big icon="list" tip={keyTip(tree ? t('files.hideTree') : t('files.showTree'), 'fileTree')} on={tree} onClick={toggleTree} />
    </span>
  )

  return (
    <div ref={root} data-files className="flex h-full min-w-0 flex-col">
      {!split && (
        <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-line pr-2 pl-3">
          <Path rel={rel} base={base} />
          {fileTools(halves[0])}
          {paneTools}
          {rel && <MoreMenu ws={ws} rel={rel} />}
        </div>
      )}
      <div className="relative flex min-h-0 flex-1">
        <div ref={area} inert={narrow && tree} className={`flex min-w-0 flex-1 overflow-clip ${stacked ? 'flex-col' : ''}`}>
          {/* Xếp theo ngăn, đứng trước hay sau là do CSS `order`: đổi chỗ hai nửa không dựng lại hay dời nội dung. */}
          {[...halves].sort((a, b) => a.slot - b.slot).map((h) => (
            <Fragment key={h.slot}>
              {h.side === 1 && (
                <div
                  data-swap="bar"
                  style={{ order: 1 }}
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
                data-swap={h.side}
                data-on={h.side === side ? '' : undefined}
                aria-label={h.rel ?? t('files.empty')}
                onPointerDownCapture={(e) => choose(e, h.side)}
                onFocusCapture={(e) => choose(e, h.side)}
                style={split ? { flex: `${h.side ? 1 - ratio : ratio} 1 0px`, order: h.side * 2 } : undefined}
                className={`relative flex flex-col bg-bg ${split ? (stacked ? 'min-h-[110px] min-w-0' : 'min-h-0 min-w-[190px]') : 'min-h-0 min-w-0 flex-1'}`}
              >
                {split && (
                  <div
                    onPointerDown={(e) => area.current && startSwapDrag(e, area.current, h.side, { vertical: stacked, onStart: () => {}, onSwap: () => swapHalves(ws.id, tabKey) })}
                    className={`flex h-9 shrink-0 cursor-grab items-center gap-0.5 border-b border-line pr-2 pl-3 ${h.side === side ? 'shadow-[inset_0_2px_0_var(--color-accent)]' : ''}`}
                  >
                    <span data-tip={t('dock.swapDrag')} className="h-full flex-1" />
                    {fileTools(h)}
                    {h.side === (stacked ? 0 : 1) && paneTools}
                    {h.rel && <MoreMenu ws={ws} rel={h.rel} />}
                  </div>
                )}
                {h.rel && finds.has(h.id) && (
                  <FindBar
                    key={h.id}
                    id={h.id}
                    name={h.rel.split('/').pop()!}
                    ask={finds.get(h.id)!}
                    onClose={() => setFind(h.id, null)}
                    blocked={
                      searchable(h) ? undefined : (
                        <>
                          <span className="truncate">{t('files.find.blocked')}</span>
                          {h.editable && (
                            <button type="button" onClick={() => setMode(h, 'edit')} className="shrink-0 text-accent-text hover:underline">
                              {t('files.find.toSource')}
                            </button>
                          )}
                        </>
                      )
                    }
                  />
                )}
                <div className="relative flex min-h-0 flex-1">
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
                        tabKey={slotId(tabKey, h.slot)}
                        rel={h.rel}
                        editing={h.editable && h.mode === 'edit'}
                        goto={h.goto}
                        seek={seek?.slot === h.slot && seek.rel === h.rel ? seek : undefined}
                        onOutline={(symbols, lines) => setOutline(h.slot, h.rel!, symbols, lines)}
                        onOpen={(r) => setFile(ws.id, tabKey, r, undefined, h.side)}
                        onStatus={setStatus[h.slot]}
                      />
                    ) : split ? (
                      <HalfPicker ws={ws} tabKey={tabKey} onTree={tree ? null : toggleTree} onDone={() => requestAnimationFrame(() => content.current?.focus({ preventScroll: true }))} />
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center gap-2.5 p-6 text-center text-[13px] text-dim">
                        <Icon name="folder" size={22} />
                        {t('files.empty')}
                      </div>
                    )}
                  </div>
                  {outlineColumn(h)}
                </div>
              </section>
            </Fragment>
          ))}
        </div>
        {closed && !split && (
          <div role="status" className="absolute bottom-4 left-1/2 z-20 flex max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-full border border-line-2 bg-pop py-1.5 pr-2 pl-3.5 text-[12.5px] text-fg shadow-pop">
            <span className="min-w-0 truncate">{t('files.closedHalf', { name: closed.half.rel.split('/').pop()! })}</span>
            <button type="button" onClick={reopenHalf} className="shrink-0 rounded-full px-2 py-0.5 font-medium text-accent-text hover:bg-panel-3">
              {t('files.reopen')}
            </button>
          </div>
        )}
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

interface HalfState {
  side: Side
  /** Ngăn chứa nửa này và mã của ngăn (xem slotOf). */
  slot: Side
  id: string
  rel: string | null
  goto: { line: number; at: number } | undefined
  /** File + lần nhảy dòng: đổi thì cách xem đã chọn không còn hiệu lực. */
  of: string
  mode: Mode
  editable: boolean
  status: EditorStatus | null
}

/** Xem · mã nguồn · sửa: một cụm nút, cái đang chọn nổi lên. */
function Modes({ value, items, onPick }: { value: Mode; items: ReadonlyArray<readonly [Mode, IconName, string]>; onPick: (m: Mode) => void }): React.JSX.Element {
  return (
    <div role="radiogroup" className="mr-1 ml-2 flex h-7 shrink-0 items-center rounded-lg border border-line-2 bg-panel p-px">
      {items.map(([id, icon, tip]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          aria-label={tip}
          data-tip={tip}
          onClick={() => onPick(id)}
          className={`grid h-6 w-[30px] place-items-center rounded-md ${value === id ? 'bg-panel-3 text-fg' : 'text-dim hover:text-fg'}`}
        >
          <Icon name={icon} size="l" />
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
        <IconButton big icon="more" tip={t('files.more')} on={open} onClick={() => setOpen(!open)} />
      </span>
      {open && (
        <Popover anchor={btn.current} onClose={() => setOpen(false)}>
          <Menu
            items={[
              { label: t('files.openDefault'), run: run(() => window.stag.files.open(ws.id, rel)) },
              { label: t('files.reveal'), run: run(() => window.stag.files.reveal(ws.id, rel)) },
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
