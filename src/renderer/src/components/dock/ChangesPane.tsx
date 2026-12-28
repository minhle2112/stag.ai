import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangedFile, Changes, ChangeStatus } from '@shared/files'
import type { Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { openFile } from '../../store/dock'
import { SelectionAsk } from '../ask/SelectionAsk'
import { Icon, type IconName } from '../Icon'
import { IconButton } from '../shell/IconButton'
import { placeKey, splitRel, totals, useChanges } from './changes'
import { DiffView } from './DiffView'
import { usePaneZoom } from '../../zoom'

/** Ít file thay đổi thế này thì mở sẵn file đầu tiên. */
const AUTO_OPEN = 5
const POLL_MS = 4000

/** File nào đang mở, theo chỗ: chuyển sang tab khác rồi quay lại vẫn như cũ. */
const openMemo = new Map<string, Record<string, boolean>>()

/** Tab Thay đổi của khung bên: mọi file chưa commit của `base`, mỗi file một phần gập được chứa diff. */
export function ChangesPane({ ws, base }: { ws: Workspace; base: string }): React.JSX.Element {
  const key = placeKey(ws.id, base)
  return <ChangesList key={key} memoKey={key} ws={ws} base={base} />
}

function ChangesList({ ws, base, memoKey }: { ws: Workspace; base: string; memoKey: string }): React.JSX.Element {
  const t = useT()
  const wsId = ws.id
  const [open, setOpenState] = useState<Record<string, boolean> | null>(() => openMemo.get(memoKey) ?? null)
  const setOpen = (next: Record<string, boolean>): void => {
    openMemo.set(memoKey, next)
    setOpenState(next)
  }
  /** Số lần nội dung file đổi mà số dòng thêm / bớt không đổi: tăng = DiffView đọc lại. */
  const [revs, setRevs] = useState<Record<string, number>>({})
  /** Giờ sửa của file lúc đọc diff đang hiện (chỉ file đang mở). */
  const mtimes = useRef(new Map<string, string>())
  const [spin, setSpin] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const bump = (rels: string[]): void => setRevs((r) => ({ ...r, ...Object.fromEntries(rels.map((x) => [x, (r[x] ?? 0) + 1])) }))

  const checkOpen = async (next: Changes): Promise<(() => void) | undefined> => {
    if (next.status !== 'ok') return undefined
    const rels = next.files.filter((f) => f.status !== 'deleted' && mtimes.current.has(f.rel)).map((f) => f.rel)
    if (!rels.length) return undefined
    const stat = await window.stag.artifacts.stat(wsId, rels).catch(() => null)
    if (!stat) return undefined
    const moved = rels.filter((r) => mtimes.current.has(r) && (stat[r]?.mtime ?? '') !== mtimes.current.get(r))
    if (!moved.length) return undefined
    return () => {
      for (const r of moved) mtimes.current.set(r, stat[r]?.mtime ?? '')
      bump(moved)
    }
  }

  const { data, error, reload } = useChanges(wsId, base, POLL_MS, checkOpen)
  const files = data?.status === 'ok' ? data.files : []

  const first = files[0]?.rel
  const few = files.length <= AUTO_OPEN
  useEffect(() => {
    if (open || !first) return
    const next = few ? { [first]: true } : {}
    openMemo.set(memoKey, next)
    setOpenState(next)
  }, [open, first, few, memoKey])

  const onLoaded = useCallback((rel: string, mtime: string) => void mtimes.current.set(rel, mtime), [])

  const toggle = (rel: string): void => {
    if (open?.[rel]) mtimes.current.delete(rel)
    setOpen({ ...open, [rel]: !open?.[rel] })
  }
  const anyOpen = files.some((f) => open?.[f.rel])
  const toggleAll = (): void => {
    if (anyOpen) mtimes.current.clear()
    setOpen(anyOpen ? {} : Object.fromEntries(files.map((f) => [f.rel, true])))
  }

  /** Nút làm mới: đọc lại cả diff đang mở (HEAD có thể đã đổi mà file thì không). */
  const refresh = async (): Promise<void> => {
    setSpin(true)
    bump([...mtimes.current.keys()])
    await reload()
    if (alive.current) setSpin(false)
  }

  const zoom = usePaneZoom((s) => s.text)
  const sum = totals(files)
  return (
    <div className="flex h-full min-h-0 flex-col bg-bg text-[13px]">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line pr-2 pl-3">
        {data?.status === 'ok' && (
          <>
            <Icon name="branch" size="s" className="text-dim" />
            <span className="min-w-0 truncate" data-tip={data.branch ?? undefined}>
              {data.branch ?? 'HEAD'}
            </span>
            {files.length > 0 && <Count add={sum.add} del={sum.del} />}
          </>
        )}
        <span className="flex-1" />
        {files.length > 0 && <IconButton icon="updown" size="s" tip={anyOpen ? t('panel.changes.collapse') : t('panel.changes.expand')} onClick={toggleAll} />}
        <IconButton icon="ref" size="s" tip={t('common.refresh')} onClick={() => void refresh()} className={spin ? '[&_svg]:animate-spin' : ''} />
      </div>
      <div className="relative min-h-0 flex-1">
        <SelectionAsk ws={ws} />
        <div data-changes data-zoom="text" style={zoom === 100 ? undefined : { zoom: zoom / 100 }} className="h-full overflow-y-auto">
        {!data ? (
          error && <Blank icon="info" text={error} />
        ) : data.status === 'noRepo' ? (
          <Blank icon="branch" text={t('panel.changes.noRepo')} />
        ) : data.status === 'noGit' ? (
          <Blank icon="branch" text={t('panel.changes.noGit')} />
        ) : !files.length ? (
          <Blank icon="check" text={t('panel.changes.none')} />
        ) : (
          <>
            {files.map((f) => (
              <FileSection key={f.rel} wsId={wsId} base={base} file={f} open={!!open?.[f.rel]} rev={revs[f.rel] ?? 0} onToggle={() => toggle(f.rel)} onLoaded={onLoaded} />
            ))}
            {data.more && <div className="px-3 py-3 text-[12px] text-dim">{t('panel.changes.more')}</div>}
          </>
        )}
        </div>
      </div>
    </div>
  )
}

function Count({ add, del }: { add: number | null; del: number | null }): React.JSX.Element | null {
  if (add === null && del === null) return null
  return (
    <span className="flex shrink-0 gap-1.5 font-mono text-[12px]">
      {!!add && <span className="text-work">+{add}</span>}
      {!!del && <span className="text-danger">−{del}</span>}
    </span>
  )
}

function Blank({ icon, text }: { icon: IconName; text: string }): React.JSX.Element {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2.5 p-6 text-center break-words text-muted">
      <Icon name={icon} size={22} className="text-dim" />
      {text}
    </div>
  )
}

const LETTER: Record<ChangeStatus, [letter: string, cls: string]> = {
  modified: ['M', 'text-wait'],
  added: ['A', 'text-work'],
  deleted: ['D', 'text-danger'],
  renamed: ['R', 'text-info'],
  untracked: ['U', 'text-work'],
  conflict: ['C', 'text-danger']
}

function FileSection({
  wsId,
  base,
  file,
  open,
  rev,
  onToggle,
  onLoaded
}: {
  wsId: string
  base: string
  file: ChangedFile
  open: boolean
  rev: number
  onToggle: () => void
  onLoaded: (rel: string, mtime: string) => void
}): React.JSX.Element {
  const t = useT()
  const { dir, name } = splitRel(file.rel, base)
  const [letter, color] = LETTER[file.status]
  return (
    <section data-rel={file.rel} className="border-b border-line">
      <div className="group/file sticky top-0 z-[2] flex items-center bg-bg pr-2 hover:bg-panel-2">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex h-9 min-w-0 flex-1 items-center gap-2 pr-2 pl-2.5 text-left">
          <Icon name={open ? 'cd' : 'cr'} size="s" className="text-dim" />
          <span className={`w-3 shrink-0 text-center font-mono text-[12px] font-semibold ${color}`} data-tip={t(`panel.changes.${file.status}`)}>
            {letter}
          </span>
          <span className="flex min-w-0 flex-1" data-tip={file.from ? `${file.from} → ${file.rel}` : file.rel}>
            {dir && <span className="min-w-0 truncate text-dim">{dir}</span>}
            <span className={`max-w-full shrink-0 truncate ${file.status === 'deleted' ? 'text-muted line-through' : ''}`}>{name}</span>
          </span>
          <Count add={file.add} del={file.del} />
        </button>
        {file.status !== 'deleted' && (
          <IconButton icon="ext" size="s" tip={t('panel.changes.openFile')} onClick={() => openFile(wsId, file.rel)} className="opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100" />
        )}
      </div>
      {open && <DiffView wsId={wsId} file={file} rev={rev} onLoaded={onLoaded} />}
    </section>
  )
}
