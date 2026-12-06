import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Workspace } from '@shared/types'
import { useAgents } from '../store/agents'
import { useBoard } from '../store/board'
import { useUi } from '../store/ui'
import { useWorkspaces } from '../store/workspaces'
import { startNewWorkspace } from '../store/workspaceFlow'
import { MenuItem } from './AgentMenu'
import { Icon } from './Icon'
import { t, useT } from '../i18n'

/** Ô tìm chỉ hiện khi danh sách dài hơn mức này (hoặc khi người dùng bắt đầu gõ). */
const SEARCH_FROM = 7

/** Số agent đang chạy và đang chờ người dùng của từng workspace (chỉ workspace đã nạp agent + trạng thái). */
function useWaitingByWs(): Record<string, number> {
  const agents = useAgents((s) => s.byWs)
  const board = useBoard((s) => s.byWs)
  return useMemo(() => {
    const out: Record<string, number> = {}
    for (const id of Object.keys(agents)) {
      const st = agents[id]
      out[id] = (board[id]?.statuses ?? []).filter((x) => x.activity === 'waiting' && st.running[x.agentId]).length
    }
    return out
  }, [agents, board])
}

const initial = (name: string): string => (name.trim()[0] ?? '?').toUpperCase()

function Tile({ name, size = 20 }: { name: string; size?: number }): React.JSX.Element {
  return (
    <span
      className="grid shrink-0 place-items-center rounded-[5px] bg-panel-3 text-[11px] font-semibold text-fg"
      style={{ width: size, height: size }}
      aria-hidden
    >
      {initial(name)}
    </span>
  )
}

/**
 * Nút chọn workspace: ở đầu thanh bên (tên + mũi tên) hoặc trên rail khi thanh bên ẩn (`compact`: chỉ ô chữ cái).
 * Bấm (hoặc Ctrl+Shift+O) mở menu liệt kê mọi workspace. Chấm vàng = có agent đang chờ ở workspace KHÁC.
 */
export function WorkspaceSwitcher({ compact = false }: { compact?: boolean }): React.JSX.Element {
  useT()
  const items = useWorkspaces((s) => s.items)
  const activeId = useWorkspaces((s) => s.activeId)
  const open = useUi((s) => s.wsMenu)
  const setOpen = useUi((s) => s.setWsMenu)
  const waiting = useWaitingByWs()
  const ref = useRef<HTMLButtonElement>(null)
  const active = items.find((w) => w.id === activeId)
  const elsewhere = items.some((w) => w.id !== activeId && waiting[w.id] > 0)

  // Nạp agent + trạng thái của mọi workspace để có chấm "đang chờ" cho cả workspace chưa mở.
  useEffect(() => {
    for (const w of items) {
      if (!useAgents.getState().byWs[w.id]) useAgents.getState().load(w.id)
      if (!useBoard.getState().byWs[w.id]) useBoard.getState().load(w.id)
    }
  }, [items])

  // Nút biến mất (ẩn / hiện thanh bên) thì đóng menu, để nút kia không tự bật menu lên.
  useEffect(() => () => useUi.getState().setWsMenu(false), [])

  const tip = `${active ? `${active.path}\n` : ''}${t('shell.side.switchWorkspace')}${elsewhere ? `\n${t('shell.side.waitingElsewhere')}` : ''}`
  const name = active?.name ?? t('shell.side.newWorkspace')

  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${t('shell.side.switchWorkspace')}: ${name}`}
        data-tip={open ? undefined : tip}
        data-tip-side="right"
        className={
          compact
            ? `relative grid h-9 w-9 shrink-0 place-items-center rounded-[7px] hover:bg-panel-2 ${open ? 'bg-panel-2' : ''}`
            : `flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left hover:bg-panel-2 ${open ? 'bg-panel-2' : ''}`
        }
      >
        <Tile name={name} size={compact ? 22 : 20} />
        {!compact && <span className="min-w-0 flex-1 truncate font-semibold text-fg">{name}</span>}
        {!compact && (
          <span className="relative flex shrink-0 text-dim">
            <Icon name="updown" size="s" />
            {elsewhere && <span className="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-wait" />}
          </span>
        )}
        {compact && elsewhere && <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-wait" />}
      </button>
      {open && <WorkspaceMenu anchor={ref} side={compact ? 'right' : 'below'} waiting={waiting} onClose={() => setOpen(false)} />}
    </>
  )
}

function WorkspaceMenu({
  anchor,
  side,
  waiting,
  onClose
}: {
  anchor: React.RefObject<HTMLButtonElement | null>
  side: 'below' | 'right'
  waiting: Record<string, number>
  onClose: () => void
}): React.JSX.Element {
  useT()
  const items = useWorkspaces((s) => s.items)
  const activeId = useWorkspaces((s) => s.activeId)
  const [q, setQ] = useState('')
  const [act, setAct] = useState(() => Math.max(0, items.findIndex((w) => w.id === activeId)))
  const [rowMenu, setRowMenu] = useState<string | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const needle = q.trim().toLowerCase()
  const shown = needle ? items.filter((w) => w.name.toLowerCase().includes(needle) || w.path.toLowerCase().includes(needle)) : items
  const showSearch = items.length >= SEARCH_FROM || q !== ''
  /** Mục cuối cùng (chỉ số = shown.length) là "Workspace mới". */
  const last = shown.length

  useLayoutEffect(() => {
    const place = (): void => {
      const r = anchor.current?.getBoundingClientRect()
      if (!r) return
      const top = Math.max(8, Math.min(side === 'below' ? r.bottom + 4 : r.top, window.innerHeight - 160))
      setPos({ left: side === 'below' ? r.left : r.right + 8, top, maxHeight: Math.min(520, window.innerHeight - top - 8) })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor, side])

  useEffect(() => {
    if (pos) input.current?.focus()
  }, [pos !== null])

  useEffect(() => {
    list.current?.querySelector('[data-act="1"]')?.scrollIntoView({ block: 'nearest' })
  }, [act])

  const close = (): void => {
    onClose()
    anchor.current?.focus()
  }
  const pick = (ws: Workspace): void => {
    useWorkspaces.getState().setActive(ws.id)
    close()
  }
  const run = (i: number): void => {
    if (i < shown.length) pick(shown[i])
    else {
      close()
      void startNewWorkspace()
    }
  }
  const remove = (ws: Workspace): void => {
    setRowMenu(null)
    if (window.confirm(t('shell.side.removeAsk', { name: ws.name }))) void useWorkspaces.getState().remove(ws.id)
  }

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={close} onContextMenu={(e) => (e.preventDefault(), close())} />
      <div
        role="dialog"
        aria-label={t('shell.side.switchWorkspace')}
        style={pos ? { left: pos.left, top: pos.top, maxHeight: pos.maxHeight } : { visibility: 'hidden' }}
        className="fixed z-50 flex w-[260px] flex-col overflow-hidden rounded-[10px] border border-line-2 bg-pop text-[13px] text-fg shadow-pop"
        // Bấm vào menu không làm ô tìm mất focus, nên phím mũi tên / Enter / Esc luôn chạy.
        onMouseDown={(e) => {
          if (e.target !== input.current) e.preventDefault()
        }}
        onKeyDown={(e) => {
          // Phím tắt toàn app (Ctrl+…) không phải của menu.
          if (e.ctrlKey || e.metaKey || e.altKey) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            if (rowMenu) setRowMenu(null)
            else close()
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setRowMenu(null)
            setAct((a) => (Math.min(a, last) + (e.key === 'ArrowDown' ? 1 : last)) % (last + 1))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            run(Math.min(act, last))
          } else if (e.key === 'Tab') {
            e.preventDefault()
            close()
          }
        }}
      >
        <div className={showSearch ? 'flex shrink-0 items-center gap-2 border-b border-line-2 px-3' : 'h-0 overflow-hidden opacity-0'}>
          {showSearch && (
            <span className="flex shrink-0 text-dim">
              <Icon name="search" size="s" />
            </span>
          )}
          <input
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setAct(0)
              setRowMenu(null)
            }}
            placeholder={t('shell.side.findWorkspace')}
            aria-label={t('shell.side.findWorkspace')}
            spellCheck={false}
            className="h-9 min-w-0 flex-1 bg-transparent outline-none placeholder:text-dim"
          />
        </div>

        <div ref={list} role="listbox" className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-1.5">
          {shown.map((w, i) => {
            const on = i === Math.min(act, last)
            const menu = rowMenu === w.id
            return (
              <div key={w.id} className="relative">
                <div
                  role="option"
                  aria-selected={w.id === activeId}
                  data-act={on ? '1' : undefined}
                  onMouseMove={() => act !== i && setAct(i)}
                  onClick={() => pick(w)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setRowMenu(menu ? null : w.id)
                  }}
                  title={`${w.path}${waiting[w.id] ? `\n${t('shell.side.waitingTip', { count: waiting[w.id] })}` : ''}`}
                  className={`group flex h-8 cursor-pointer items-center gap-2.5 rounded-lg pr-1.5 pl-2 ${on || menu ? 'bg-panel-3' : ''}`}
                >
                  <Tile name={w.name} />
                  <span className="min-w-0 flex-1 truncate">{w.name}</span>
                  <span className={`h-5 shrink-0 items-center gap-2 ${menu ? 'hidden' : 'flex group-hover:hidden'}`}>
                    {waiting[w.id] > 0 && <span className="h-1.5 w-1.5 rounded-full bg-wait" />}
                    {w.id === activeId && (
                      <span className="flex text-muted">
                        <Icon name="check" size="s" />
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation()
                      setRowMenu(menu ? null : w.id)
                    }}
                    aria-label={t('shell.side.actions')}
                    className={`h-5 w-5 shrink-0 place-items-center rounded text-dim hover:bg-panel-2 hover:text-fg ${menu ? 'grid' : 'hidden group-hover:grid'}`}
                  >
                    <Icon name="more" size="s" />
                  </button>
                </div>
                {menu && (
                  <div className="mx-1 mb-1 rounded-lg border border-line-2 bg-panel p-1">
                    <MenuItem
                      label={t('shell.side.openFolder')}
                      onClick={() => {
                        setRowMenu(null)
                        void window.stag.openFolder(w.path)
                      }}
                    />
                    <MenuItem label={t('shell.side.removeWorkspace')} danger onClick={() => remove(w)} />
                  </div>
                )}
              </div>
            )
          })}
          {!shown.length && items.length > 0 && <div className="px-2 py-2 text-dim">{t('shell.side.noMatch')}</div>}

          {items.length > 0 && <div className="mx-1 my-1.5 border-t border-line-2" />}
          <div
            role="option"
            aria-selected={false}
            data-act={Math.min(act, last) === last ? '1' : undefined}
            onMouseMove={() => act !== last && setAct(last)}
            onClick={() => run(last)}
            className={`flex h-8 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-muted ${Math.min(act, last) === last ? 'bg-panel-3 text-fg' : ''}`}
          >
            <span className="grid h-5 w-5 shrink-0 place-items-center">
              <Icon name="plus" size="s" />
            </span>
            {t('shell.side.newWorkspace')}
          </div>
        </div>
      </div>
    </>
  )
}
