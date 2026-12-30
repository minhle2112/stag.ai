// Cột cây file của tab Files: ô lọc ở trên; bên dưới là cây (đọc từng thư mục khi mở), kết quả lọc theo tên, hoặc kết quả
// tìm trong nội dung (gõ '?' ở đầu).
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import type { DirEntry, TextHit } from '@shared/files'
import type { Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { Icon } from '../Icon'
import { clipHit, groupHits, indexFiles, parentsUnder, pieces, rankFiles, type IndexedFile } from './fileSearch'

const ROW_H = 26
/** Số dòng vẽ thêm trên / dưới phần đang thấy. */
const OVERSCAN = 8
const TREE_POLL_MS = 4000
const SEARCH_DELAY_MS = 250
const MAX_ROWS = 200
/** Danh sách file để lọc cũ hơn chừng này thì đọc lại khi gõ tiếp. */
const LIST_STALE_MS = 10_000

/** Phần tử đang thật sự hiện (cửa sổ không thu nhỏ, tab không bị ẩn). */
const isShown = (el: Element | null): boolean => !!el && document.visibilityState === 'visible' && el.checkVisibility()

/** Gọi `fn` ngay, rồi mỗi `ms` và mỗi lần cửa sổ được chọn lại, chỉ khi phần tử đang hiện. */
export function usePoll(ref: React.RefObject<Element | null>, fn: () => void, ms: number): void {
  const latest = useRef(fn)
  useEffect(() => {
    latest.current = fn
  })
  useEffect(() => {
    const tick = (): void => {
      if (isShown(ref.current)) latest.current()
    }
    tick()
    const timer = setInterval(tick, ms)
    window.addEventListener('focus', tick)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', tick)
    }
  }, [ref, ms])
}

// ---------- trạng thái cây (nhớ theo workspace + thư mục gốc khi app đang chạy) ----------

interface TreeState {
  /** Khoá mọi bảng: đường dẫn chữ thường (Windows không phân biệt hoa thường). */
  open: Record<string, true>
  dirs: Record<string, DirEntry[]>
  errs: Record<string, true>
}
const EMPTY: TreeState = { open: {}, dirs: {}, errs: {} }
const useTree = create<{ by: Record<string, TreeState> }>(() => ({ by: {} }))
const views = new Map<string, { scroll: number; revealed: string | null }>()
const loading = new Set<string>()

const low = (s: string): string => s.toLowerCase()
const treeId = (wsId: string, base: string): string => `${wsId}|${low(base)}`
const join = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name)
const nameOf = (rel: string): string => rel.slice(rel.lastIndexOf('/') + 1)

function viewOf(id: string): { scroll: number; revealed: string | null } {
  let v = views.get(id)
  if (!v) views.set(id, (v = { scroll: 0, revealed: null }))
  return v
}

function patch(id: string, fn: (s: TreeState) => Partial<TreeState>): void {
  useTree.setState(({ by }) => {
    const cur = by[id] ?? EMPTY
    return { by: { ...by, [id]: { ...cur, ...fn(cur) } } }
  })
}

const sorted = (list: readonly DirEntry[]): DirEntry[] =>
  [...list].sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))

const sameList = (a: readonly DirEntry[] | undefined, b: readonly DirEntry[]): boolean =>
  !!a && a.length === b.length && a.every((e, i) => e.name === b[i].name && e.dir === b[i].dir && !!e.ignored === !!b[i].ignored)

/** Đọc một thư mục; không có gì đổi thì không đụng tới trạng thái (cây không vẽ lại, không nháy). */
async function loadDir(id: string, wsId: string, dir: string): Promise<void> {
  const key = low(dir)
  const job = `${id}|${key}`
  if (loading.has(job)) return
  loading.add(job)
  try {
    const list = sorted(await window.stag.files.dir(wsId, dir))
    const cur = useTree.getState().by[id] ?? EMPTY
    if (cur.errs[key] || !sameList(cur.dirs[key], list))
      patch(id, (s) => {
        const { [key]: _, ...errs } = s.errs
        return { errs, dirs: { ...s.dirs, [key]: list } }
      })
  } catch {
    if (!useTree.getState().by[id]?.errs[key])
      patch(id, (s) => {
        const { [key]: _, ...dirs } = s.dirs
        return { dirs, errs: { ...s.errs, [key]: true } }
      })
  } finally {
    loading.delete(job)
  }
}

/** Gốc và các thư mục đang mở mà người dùng thấy được (mọi thư mục cha cũng mở). */
function visibleDirs(s: TreeState, base: string): string[] {
  const out = [base]
  for (let i = 0; i < out.length; i++)
    for (const e of s.dirs[low(out[i])] ?? []) {
      const rel = join(out[i], e.name)
      if (e.dir && s.open[low(rel)]) out.push(rel)
    }
  return out
}

function setOpen(id: string, rels: readonly string[], open: boolean): void {
  const cur = useTree.getState().by[id] ?? EMPTY
  if (rels.every((r) => !!cur.open[low(r)] === open)) return
  patch(id, (s) => {
    const next = { ...s.open }
    for (const r of rels) {
      if (open) next[low(r)] = true
      else delete next[low(r)]
    }
    return { open: next }
  })
}

/** Có thư mục nào đang mở không (nút thu gọn mờ đi khi không có). */
export const useHasOpen = (wsId: string, base: string): boolean => useTree((s) => Object.keys(s.by[treeId(wsId, base)]?.open ?? {}).length > 0)

export function collapseAll(wsId: string, base: string): void {
  patch(treeId(wsId, base), () => ({ open: {} }))
}

interface Row {
  rel: string
  name: string
  depth: number
  /** 'err' = thư mục đang mở mà không đọc được (`rel` = thư mục đó). */
  kind: 'dir' | 'file' | 'err'
  open: boolean
  dim: boolean
}

function rowsOf(s: TreeState, base: string): Row[] {
  const out: Row[] = []
  const walk = (dir: string, depth: number, dim: boolean): void => {
    for (const e of s.dirs[low(dir)] ?? []) {
      const rel = join(dir, e.name)
      const open = e.dir && !!s.open[low(rel)]
      const faded = dim || !!e.ignored
      out.push({ rel, name: e.name, depth, kind: e.dir ? 'dir' : 'file', open, dim: faded })
      if (!open) continue
      if (s.errs[low(rel)]) out.push({ rel, name: '', depth: depth + 1, kind: 'err', open: false, dim: true })
      else walk(rel, depth + 1, faded)
    }
  }
  walk(base, 0, false)
  return out
}

// ---------- cột cây ----------

type OnPick = (rel: string, line?: number) => void

export function FileTree({ ws, base, selected, onPick }: { ws: Workspace; base: string; selected: string | null; onPick: OnPick }): React.JSX.Element {
  const t = useT()
  const [q, setQ] = useState('')
  const body = useRef<HTMLDivElement>(null)
  const nav = useRef<ListNav | null>(null)
  const text = q.trim()
  const mode = text.startsWith('?') ? 'text' : text ? 'name' : 'tree'

  const onKey = (e: React.KeyboardEvent): void => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape' && q) {
      e.preventDefault()
      e.stopPropagation()
      setQ('')
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (mode === 'tree') body.current?.querySelector<HTMLElement>('[role="tree"]')?.focus()
      else nav.current?.move(e.key === 'ArrowDown' ? 1 : -1)
    } else if (e.key === 'Enter' && mode !== 'tree') {
      e.preventDefault()
      nav.current?.enter()
    }
  }

  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className="relative shrink-0 p-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          placeholder={t('files.filter')}
          aria-label={t('files.filter')}
          spellCheck={false}
          autoComplete="off"
          className="h-7 w-full rounded-md border border-line bg-panel pr-7 pl-2.5 text-[13px] text-fg outline-none select-text placeholder:text-dim focus:border-line-3"
        />
        {q && (
          <button
            type="button"
            aria-label={t('files.clear')}
            onClick={(e) => {
              setQ('')
              e.currentTarget.parentElement?.querySelector('input')?.focus()
            }}
            className="absolute top-[11px] right-3 grid h-[22px] w-[22px] place-items-center rounded text-dim hover:text-fg"
          >
            <Icon name="x" size="s" />
          </button>
        )}
      </div>
      <div ref={body} className="min-h-0 flex-1">
        {mode === 'tree' && <Tree ws={ws} base={base} selected={selected} onPick={onPick} />}
        {mode === 'name' && <NameResults ws={ws} base={base} q={text} nav={nav} onPick={onPick} />}
        {mode === 'text' && <TextResults ws={ws} base={base} q={text.slice(1).trim()} nav={nav} onPick={onPick} />}
      </div>
    </div>
  )
}

function Tree({ ws, base, selected, onPick }: { ws: Workspace; base: string; selected: string | null; onPick: OnPick }): React.JSX.Element {
  const t = useT()
  const id = treeId(ws.id, base)
  const state = useTree((s) => s.by[id]) ?? EMPTY
  const rows = useMemo(() => rowsOf(state, base), [state, base])
  const host = useRef<HTMLDivElement>(null)
  const uid = useId()
  const [top, setTop] = useState(() => viewOf(id).scroll)
  const [height, setHeight] = useState(600)
  const [cursor, setCursor] = useState<string | null>(null)
  /** File cần cuộn tới khi các thư mục cha của nó đã đọc xong. */
  const pending = useRef<string | null>(null)

  const refresh = useCallback(() => {
    for (const d of visibleDirs(useTree.getState().by[id] ?? EMPTY, base)) void loadDir(id, ws.id, d)
  }, [id, ws.id, base])
  usePoll(host, refresh, TREE_POLL_MS)

  // Thư mục vừa mở (bấm, hoặc mở để hiện file đang xem) mà chưa đọc.
  useEffect(() => {
    for (const d of visibleDirs(state, base)) if (!state.dirs[low(d)] && !state.errs[low(d)]) void loadDir(id, ws.id, d)
  }, [state, id, ws.id, base])

  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    el.scrollTop = viewOf(id).scroll
    const ro = new ResizeObserver(() => setHeight(el.clientHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [id])

  const scrollTo = useCallback((i: number, center = false): void => {
    const el = host.current
    if (!el) return
    const y = i * ROW_H
    if (y >= el.scrollTop && y + ROW_H <= el.scrollTop + el.clientHeight) return
    if (center) el.scrollTop = y - (el.clientHeight - ROW_H) / 2
    else el.scrollTop = y < el.scrollTop ? y : y + ROW_H - el.clientHeight
  }, [])

  // File đang mở đổi → mở các thư mục cha rồi cuộn tới. Chỉ một lần cho mỗi file: sau đó người dùng thu gọn thì để yên.
  useEffect(() => {
    const v = viewOf(id)
    if (!selected || v.revealed === low(selected)) return
    v.revealed = low(selected)
    const parents = parentsUnder(base, selected)
    if (!parents) return
    pending.current = low(selected)
    setCursor(selected)
    setOpen(id, parents, true)
  }, [id, base, selected])
  useEffect(() => {
    // Cột cây đang ẩn (khung hẹp): đợi tới lúc hiện (`height` đổi).
    if (!pending.current || !host.current?.clientHeight) return
    const i = rows.findIndex((r) => r.kind === 'file' && low(r.rel) === pending.current)
    if (i < 0) return
    pending.current = null
    scrollTo(i, true)
  }, [rows, selected, height, scrollTo])

  const at = low(cursor ?? selected ?? '')
  const cur = at ? rows.findIndex((r) => low(r.rel) === at) : -1

  const act = (r: Row): void => {
    setCursor(r.rel)
    if (r.kind === 'file') onPick(r.rel)
    else if (r.kind === 'err') void loadDir(id, ws.id, r.rel)
    else setOpen(id, [r.rel], !r.open)
  }

  const move = (i: number): void => {
    // Dòng báo lỗi dùng chung `rel` với thư mục của nó: không dừng ở đó (Enter trên thư mục để đóng / mở lại).
    const n = rows[i]?.kind === 'err' ? (i > cur ? i + 1 : i - 1) : i
    if (!rows[n]) return
    setCursor(rows[n].rel)
    scrollTo(n)
  }

  const onKey = (e: React.KeyboardEvent): void => {
    if (e.ctrlKey || e.altKey || e.metaKey) return
    const r = rows[cur]
    if (e.key === 'ArrowDown') move(cur + 1)
    else if (e.key === 'ArrowUp') move(cur < 0 ? 0 : cur - 1)
    else if (e.key === 'Home') move(0)
    else if (e.key === 'End') move(rows.length - 1)
    else if ((e.key === 'Enter' || e.key === ' ') && r) act(r)
    else if (e.key === 'ArrowRight' && r?.kind === 'dir') {
      if (r.open) move(cur + 1)
      else act(r)
    } else if (e.key === 'ArrowLeft' && r) {
      if (r.open) act(r)
      else {
        const p = rows.slice(0, cur).findLastIndex((x) => x.depth < r.depth)
        if (p >= 0) move(p)
      }
    } else return
    e.preventDefault()
  }

  const from = Math.max(0, Math.floor(top / ROW_H) - OVERSCAN)
  const to = Math.min(rows.length, Math.ceil((top + height) / ROW_H) + OVERSCAN)
  const open = selected ? low(selected) : null
  return (
    <div
      ref={host}
      role="tree"
      tabIndex={0}
      aria-label={t('dock.files')}
      aria-activedescendant={cur >= from && cur < to ? `${uid}-${cur}` : undefined}
      onKeyDown={onKey}
      onScroll={(e) => {
        viewOf(id).scroll = e.currentTarget.scrollTop
        setTop(e.currentTarget.scrollTop)
      }}
      className="group/tree h-full overflow-y-auto outline-none!"
    >
      {state.errs[low(base)] && <Failed onRetry={() => void loadDir(id, ws.id, base)} />}
      {state.dirs[low(base)]?.length === 0 && <Line>{t('files.noFiles')}</Line>}
      <div className="relative" style={{ height: rows.length * ROW_H }}>
        {rows.slice(from, to).map((r, k) => {
          const i = from + k
          const on = r.kind === 'file' && low(r.rel) === open
          return (
            <div
              key={`${r.kind}:${r.rel}`}
              id={`${uid}-${i}`}
              role="treeitem"
              aria-level={r.depth + 1}
              aria-selected={on}
              aria-expanded={r.kind === 'dir' ? r.open : undefined}
              onClick={() => act(r)}
              style={{ top: i * ROW_H, height: ROW_H, paddingLeft: 6 + r.depth * 12 }}
              className={`absolute inset-x-1.5 flex cursor-pointer items-center gap-1.5 rounded-md pr-2 text-[13px] whitespace-nowrap ${
                on ? 'bg-panel-3 text-fg' : `hover:bg-panel-2 ${r.dim ? 'text-dim' : 'text-fg'}`
              } ${i === cur ? 'group-focus-visible/tree:shadow-[inset_0_0_0_1.5px_var(--color-accent)]' : ''}`}
            >
              {r.kind === 'err' ? (
                <>
                  <span className="truncate text-dim">{t('files.readFailed')}</span>
                  <span className="text-accent-text">{t('common.retry')}</span>
                </>
              ) : (
                <>
                  <Icon name={r.kind === 'dir' ? 'cr' : 'file'} size="s" className={`text-dim ${r.open ? 'rotate-90' : ''} ${r.dim && !on ? 'opacity-60' : ''}`} />
                  <span className={`truncate ${r.dim && !on ? 'opacity-75' : ''}`}>{r.name}</span>
                </>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Line({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className="px-3.5 py-2 text-[12px] text-dim">{children}</div>
}

function Failed({ onRetry }: { onRetry: () => void }): React.JSX.Element {
  const t = useT()
  return (
    <div className="flex items-center gap-2 px-3.5 py-2 text-[12px] text-muted">
      {t('files.readFailed')}
      <button type="button" onClick={onRetry} className="rounded-md border border-line-2 px-2 py-0.5 text-fg hover:bg-panel-2">
        {t('common.retry')}
      </button>
    </div>
  )
}

// ---------- kết quả lọc / tìm ----------

/** Điều khiển danh sách kết quả từ ô nhập (con trỏ bàn phím ở lại trong ô). */
interface ListNav {
  move: (step: number) => void
  enter: () => void
}

/** Dòng đang chọn của danh sách `count` dòng; về đầu khi `reset` đổi. */
function useListNav(nav: React.RefObject<ListNav | null>, count: number, reset: unknown, run: (i: number) => void): { sel: number; host: React.RefObject<HTMLDivElement | null> } {
  const [st, setSt] = useState({ i: 0, reset })
  const host = useRef<HTMLDivElement>(null)
  const sel = st.reset === reset ? Math.min(st.i, Math.max(0, count - 1)) : 0
  useEffect(() => {
    nav.current = {
      move: (step) => setSt({ i: Math.max(0, Math.min(count - 1, sel + step)), reset }),
      enter: () => {
        if (count) run(sel)
      }
    }
    return () => {
      nav.current = null
    }
  })
  useEffect(() => {
    host.current?.querySelector('[data-sel="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [sel, reset])
  return { sel, host }
}

const rowClass = (on: boolean): string => `flex h-[26px] w-full items-center gap-1.5 rounded-md px-1.5 text-left text-[13px] whitespace-nowrap ${on ? 'bg-panel-3' : 'hover:bg-panel-2'}`

/** Chữ với các ký tự khớp được tô. */
function Hl({ s, at, from, to }: { s: string; at: readonly number[]; from?: number; to?: number }): React.JSX.Element {
  return (
    <>
      {pieces(s, at, from, to).map((p, i) =>
        p.on ? (
          <mark key={i} className="bg-transparent font-semibold text-accent-text">
            {p.s}
          </mark>
        ) : (
          p.s
        )
      )}
    </>
  )
}

function NameResults({ ws, base, q, nav, onPick }: { ws: Workspace; base: string; q: string; nav: React.RefObject<ListNav | null>; onPick: OnPick }): React.JSX.Element | null {
  const t = useT()
  const [list, setList] = useState<IndexedFile[] | null>(null)
  const [failed, setFailed] = useState(false)
  const job = useRef({ n: 0, at: 0, busy: false })

  const load = useCallback(() => {
    const j = job.current
    if (j.busy) return
    const n = ++j.n
    j.busy = true
    window.stag.files
      .all(ws.id, base)
      .then((r) => {
        if (n !== j.n) return
        j.at = Date.now()
        setList(indexFiles(r.files, base))
        setFailed(false)
      })
      .catch(() => n === j.n && setFailed(true))
      .finally(() => {
        if (n === j.n) j.busy = false
      })
  }, [ws.id, base])

  useEffect(() => {
    const j = job.current
    return () => {
      j.n++
      j.busy = false
      j.at = 0
    }
  }, [load])
  useEffect(() => {
    if (Date.now() - job.current.at > LIST_STALE_MS) load()
  }, [q, load])
  useEffect(() => {
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load])

  const found = useMemo(() => (list ? rankFiles(list, q, MAX_ROWS + 1) : []), [list, q])
  const shown = found.slice(0, MAX_ROWS)
  const { sel, host } = useListNav(nav, shown.length, q, (i) => onPick(shown[i].file.rel))

  if (!list) return failed ? <Failed onRetry={load} /> : null
  return (
    <div ref={host} className="h-full overflow-y-auto px-1.5 pb-2">
      {!shown.length && <Line>{t('files.noMatch')}</Line>}
      {shown.map(({ file, at }, i) => (
        <button key={file.rel} type="button" tabIndex={-1} data-sel={i === sel} data-tip={file.shown} onClick={() => onPick(file.rel)} className={rowClass(i === sel)}>
          <Icon name="file" size="s" className="text-dim" />
          <span className="max-w-[80%] shrink-0 truncate">
            <Hl s={file.shown} at={at} from={file.name} />
          </span>
          {file.name > 0 && (
            <span className="min-w-0 truncate text-[12px] text-dim">
              <Hl s={file.shown} at={at} to={file.name - 1} />
            </span>
          )}
        </button>
      ))}
      {found.length > MAX_ROWS && <Line>{t('files.firstOnly', { count: MAX_ROWS })}</Line>}
    </div>
  )
}

function TextResults({ ws, base, q, nav, onPick }: { ws: Workspace; base: string; q: string; nav: React.RefObject<ListNav | null>; onPick: OnPick }): React.JSX.Element | null {
  const t = useT()
  const [res, setRes] = useState<{ q: string; hits: TextHit[]; more: boolean; failed?: boolean } | null>(null)
  const [again, setAgain] = useState(0)
  const ok = q.length >= 2

  useEffect(() => {
    if (!ok) return
    let alive = true
    const timer = setTimeout(() => {
      window.stag.files
        .search(ws.id, base, q)
        .then((r) => alive && setRes({ q, hits: r.hits, more: r.more }))
        .catch(() => alive && setRes({ q, hits: [], more: false, failed: true }))
    }, SEARCH_DELAY_MS)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [ws.id, base, q, ok, again])

  const groups = useMemo(() => groupHits((res?.hits ?? []).slice(0, MAX_ROWS)), [res])
  const flat = useMemo(() => groups.flatMap((g) => g.hits), [groups])
  const { sel, host } = useListNav(nav, ok && res?.q === q ? flat.length : 0, res, (i) => onPick(flat[i].rel, flat[i].line))

  if (!ok || !res) return null
  if (res.failed) return <Failed onRetry={() => setAgain((n) => n + 1)} />
  let i = -1
  return (
    // Đang tìm câu mới: giữ kết quả cũ, mờ đi, để danh sách không nháy.
    <div ref={host} className={`h-full overflow-y-auto px-1.5 pb-2 ${res.q !== q ? 'opacity-60' : ''}`}>
      {!flat.length && <Line>{t('files.noMatch')}</Line>}
      {groups.map((g) => {
        const name = nameOf(g.rel)
        const dir = g.rel.slice(base ? base.length + 1 : 0, -name.length - 1)
        return (
          <div key={g.rel} className="pb-1.5">
            <div data-tip={g.rel} className="flex h-[26px] items-center gap-1.5 px-1.5 text-[13px] whitespace-nowrap">
              <Icon name="file" size="s" className="text-dim" />
              <span className="max-w-[80%] shrink-0 truncate font-medium">{name}</span>
              <span className="min-w-0 truncate text-[12px] text-dim">{dir}</span>
            </div>
            {g.hits.map((h) => {
              const n = ++i
              const c = clipHit(h)
              return (
                <button key={n} type="button" tabIndex={-1} data-sel={n === sel} onClick={() => onPick(h.rel, h.line)} className={rowClass(n === sel)}>
                  <span className="w-7 shrink-0 text-right font-mono text-[11px] text-dim">{h.line}</span>
                  <span className="min-w-0 truncate font-mono text-[12px] text-muted">
                    {c.pre}
                    <mark className="rounded-[2px] bg-accent/20 text-fg">{c.hit}</mark>
                    {c.post}
                  </span>
                </button>
              )
            })}
          </div>
        )
      })}
      {(res.more || res.hits.length > MAX_ROWS) && <Line>{t('files.firstOnly', { count: flat.length })}</Line>}
    </div>
  )
}
