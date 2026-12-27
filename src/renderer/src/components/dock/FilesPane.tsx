import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { setFile, useDock } from '../../store/dock'
import { useUi } from '../../store/ui'
import { dragWith, Popover } from '../canvas/frame'
import { SelectionAsk } from '../ask/SelectionAsk'
import { Icon, type IconName } from '../Icon'
import { IconButton } from '../shell/IconButton'
import { SaveBadge, type EditorStatus } from '../vault/SourceEditor'
import { collapseAll, FileTree } from './FileTree'
import { canEdit, FileView, focusScroller, hasSource } from './FileView'

const TREE_KEY = 'stag.files.tree'
const WIDTH_KEY = 'stag.files.treeWidth'
const WIDTH = { min: 160, max: 480, start: 240 }
/** Khung hẹp hơn mức này thì cây phủ lên nội dung thay vì ép nội dung lại. */
const NARROW = 560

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

/** Một tab Files của khung bên: nội dung file bên trái, cây file bên phải. */
export function FilesPane({ ws, tabKey, base }: { ws: Workspace; tabKey: string; base: string }): React.JSX.Element {
  // Mã tab ("files:1") trùng nhau giữa các workspace.
  return <Pane key={`${ws.id}|${tabKey}|${base}`} ws={ws} tabKey={tabKey} base={base} />
}

function Pane({ ws, tabKey, base }: { ws: Workspace; tabKey: string; base: string }): React.JSX.Element {
  const t = useT()
  const tab = useDock((s) => s.byWs[ws.id]?.files[tabKey])
  const rel = tab?.rel ?? null
  const goto = tab?.goto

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
  const tree = narrow ? (over && over.rel === rel ? over.show : !rel) : wideTree
  const toggleTree = (): void => {
    if (narrow) return setOver({ rel, show: !tree })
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

  // Mở tới một dòng (tìm nội dung, hội thoại) thì xem mã nguồn: bản hiển thị không có số dòng.
  const canSource = !!rel && hasSource(rel)
  const modeKey = `${ws.id}|${tabKey}`
  const of = `${rel}|${goto?.at ?? ''}`
  const [, redraw] = useState(0)
  const saved = modes.get(modeKey)
  const mode: Mode = saved?.of === of ? saved.mode : canSource && goto ? 'source' : 'view'
  const setMode = (m: Mode): void => {
    modes.set(modeKey, { of, mode: m })
    redraw((n) => n + 1)
  }
  const editable = !!rel && canEdit(rel)
  const [status, setStatus] = useState<EditorStatus | null>(null)

  // Khung hẹp: cây che đi khi mở file, con trỏ đang ở trong cây thì chuyển sang nội dung (không thì rơi về body).
  const treeBox = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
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

  return (
    <div ref={root} className="flex h-full min-w-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-line pr-2 pl-3">
        <Path rel={rel} base={base} />
        {mode === 'edit' && status && <SaveBadge status={status} />}
        {editable && (
          <Modes
            value={mode}
            onPick={setMode}
            items={[
              ['view', 'eye', canSource ? t('files.preview') : t('files.view')],
              ...(canSource ? ([['source', 'code', t('files.source')]] as const) : []),
              ['edit', 'pen', t('files.edit')]
            ]}
          />
        )}
        {tree && <IconButton icon="minus" tip={t('files.collapse')} onClick={() => collapseAll(ws.id, base)} />}
        <IconButton icon="sider" tip={tree ? t('files.hideTree') : t('files.showTree')} on={tree} onClick={toggleTree} />
        {rel && <MoreMenu ws={ws} rel={rel} />}
      </div>
      <div className="relative flex min-h-0 flex-1">
        <div ref={content} tabIndex={-1} data-file-pane inert={narrow && tree} className="relative min-w-0 flex-1 bg-panel outline-none">
          <SelectionAsk ws={ws} />
          {rel ? (
            <FileView key={rel} ws={ws} tabKey={tabKey} rel={rel} source={mode === 'source'} editing={editable && mode === 'edit'} goto={goto} onOpen={pick} onStatus={setStatus} />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2.5 p-6 text-center text-[13px] text-dim">
              <Icon name="folder" size={22} />
              {t('files.empty')}
            </div>
          )}
        </div>
        {/* Ẩn chứ không tháo: giữ chữ đang lọc và kết quả tìm khi mở file ở khung hẹp. */}
        <div ref={treeBox} hidden={!tree} style={narrow ? undefined : { width: Math.min(width, Math.max(WIDTH.min, paneWidth - 200)) }} className={narrow ? 'absolute inset-0 z-10 bg-bg' : 'relative shrink-0 border-l border-line'}>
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
          <FileTree ws={ws} base={base} selected={rel} onPick={pick} />
        </div>
      </div>
    </div>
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
