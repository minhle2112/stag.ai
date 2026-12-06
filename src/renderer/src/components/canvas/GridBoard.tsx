import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { GAP, cellAt, cellKey, fractionsOf, gridGeometry, resizePair, rowsOf, splitAt, type Divider, type Rect } from '@shared/grid'
import type { CellRef, GridLayout, Workspace } from '@shared/types'
import { cells, findCell, setFractions, setSplit } from '../../layout'
import { useAgents } from '../../store/agents'
import { useUi } from '../../store/ui'
import { useWorkspaces } from '../../store/workspaces'
import { suspendFit } from '../../terminals'
import { Icon } from '../Icon'
import { Button } from '../Modal'
import { EmptyState } from '../ui/EmptyState'
import { FLY_EASE, FLY_MS, FrameCtx, dragWith, emitter, useEmitter, type Emitter, type FrameApi } from './frame'
import { useT } from '../../i18n'

/** Kéo đầu ô quá chừng này (px) mới tính là kéo (dưới mức đó là bấm / nhấp đúp). */
const DRAG_PX = 5
/** Thông báo đổi kiểu xếp hiện bấy lâu. */
const TOAST_MS = 2200

/** Phím đang gõ vào terminal / ô nhập: Esc là của nó (phím ngắt của Claude Code), không phải của lưới. */
function typingTarget(el: EventTarget | null): boolean {
  const e = el as HTMLElement | null
  return !!e?.closest?.('.xterm, input, textarea, select, [contenteditable="true"], iframe')
}

const dividerId = (d: Divider): string => (d.kind === 'row' ? 'row' : `col:${d.row}:${d.index}`)

interface Props {
  ws: Workspace
  layout: GridLayout
  /** Có agent nào ở chỗ này không (để chọn lời nhắc khi lưới trống). */
  hasAgents: boolean
  renderCell: (cell: CellRef) => ReactNode
  /** Tên ô (agent / widget) cho nhãn kéo thả và thanh phóng to. */
  labelOf: (cell: CellRef) => string
  /** Lời nhắc khi chỗ này chưa có agent (tab project): thay câu mặc định "Workspace này chưa có agent." */
  emptyTitle?: string
  emptyHint?: string
}

/**
 * Lưới ô của tab Agents (kiểu BridgeMind): ô luôn lấp kín vùng làm việc theo một trong hai kiểu xếp (xem shared/grid.ts,
 * đổi bằng nút trên thanh tiêu đề / Ctrl+Shift+G). Kéo đầu ô thả lên ô khác để đổi chỗ (Esc huỷ), kéo khe giữa hai hàng
 * hoặc hai ô để đổi cỡ, nút phóng to (hoặc nhấp đúp đầu ô) cho một ô lấp cả vùng lưới; bấm lại / Esc để thu về.
 */
export function GridBoard({ ws, layout, hasAgents, renderCell, labelOf, emptyTitle, emptyHint }: Props): React.JSX.Element {
  const t = useT()
  const wsId = ws.id
  const boxRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const setLayout = useAgents((s) => s.setLayout)
  const swap = useAgents((s) => s.swap)
  const focus = useAgents((s) => s.focus)
  const setMaxCell = useUi((s) => s.setMaxCell)
  const maxRaw = useUi((s) => s.maxCell[wsId] ?? null)
  const maxKey = maxRaw && findCell(layout, maxRaw) ? maxRaw : null
  const maxRef = useRef(maxKey)
  maxRef.current = maxKey
  const geo = useMemo(() => gridGeometry(layout, size), [layout, size])
  const geoRef = useRef(geo)
  geoRef.current = geo
  /** Ô đang kéo và ô đang nằm dưới chuột (sẽ đổi chỗ khi thả). */
  const [drag, setDrag] = useState<{ key: string; target: string | null } | null>(null)
  const ghostEm = useMemo(() => emitter<{ x: number; y: number } | null>(null), [])
  /** Khe đang kéo đổi cỡ (tắt hiệu ứng trượt, khe sáng lên). */
  const [resizing, setResizing] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  // Cỡ vùng lưới (đổi khi kéo cửa sổ, bật / tắt thanh bên, pane trình duyệt).
  useLayoutEffect(() => {
    const box = boxRef.current!
    const measure = (): void => setSize({ w: box.clientWidth, h: box.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(box)
    return () => ro.disconnect()
  }, [])

  // Ô đang phóng to đã đóng: bỏ trạng thái phóng to.
  useEffect(() => {
    if (maxRaw && !maxKey) setMaxCell(wsId, null)
  }, [maxRaw, maxKey, wsId, setMaxCell])

  // Đổi kiểu xếp / thứ tự ô / phóng to: ô trượt tới chỗ mới. Transition bật ngay ở lần vẽ đổi chỗ (`changing`), giữ
  // thêm một lúc cho hết hiệu ứng; terminal chỉ canh lại một lần lúc xong. Đổi cỡ cửa sổ / kéo khe thì không trượt.
  const sig = `${layout.mode}|${cells(layout).join(',')}|${maxKey ?? ''}`
  const sigRef = useRef(sig)
  const changing = sigRef.current !== sig
  const [anim, setAnim] = useState(false)
  const animTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useLayoutEffect(() => {
    if (sigRef.current === sig) return
    sigRef.current = sig
    if (animTimer.current) clearTimeout(animTimer.current)
    suspendFit(true)
    setAnim(true)
    animTimer.current = setTimeout(() => {
      animTimer.current = null
      setAnim(false)
      suspendFit(false)
    }, FLY_MS + 40)
  }, [sig])
  useEffect(
    () => () => {
      if (!animTimer.current) return
      clearTimeout(animTimer.current)
      suspendFit(false)
    },
    []
  )
  const flying = (anim || changing) && !resizing

  // Đổi kiểu xếp: báo ngắn kiểu mới (lần gắn đầu thì không).
  const modeRef = useRef(layout.mode)
  useEffect(() => {
    if (modeRef.current === layout.mode) return
    modeRef.current = layout.mode
    setToast(layout.mode === 'main' ? t('canvas.modeMain') : t('canvas.modeEven'))
  }, [layout.mode, t])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])

  // Esc: thu ô đang phóng to. Không đụng tới phím đang gõ vào terminal / ô nhập.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !maxRef.current || typingTarget(e.target)) return
      const ui = useUi.getState()
      if (ui.tab !== 'agents' || ui.settings || ui.modals > 0 || useWorkspaces.getState().activeId !== wsId) return
      e.preventDefault()
      setMaxCell(wsId, null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [wsId, setMaxCell])

  const getLayout = (): GridLayout | undefined => useAgents.getState().byWs[wsId]?.layout

  /**
   * Kéo đầu ô: quá DRAG_PX mới bắt đầu (để bấm / nhấp đúp vẫn tới đầu ô), phủ lớp chặn chuột lên cả cửa sổ, bóng tên ô
   * chạy theo chuột, ô dưới chuột hiện khung "đổi chỗ". Thả lên ô khác → hai ô đổi chỗ. Esc huỷ.
   */
  function startDrag(key: string, e: React.MouseEvent): void {
    const l = getLayout()
    if (e.button !== 0 || maxRef.current || !l || l.cells.length < 2 || (e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    const sx = e.clientX
    const sy = e.clientY
    let target: string | null = null
    let stop: (() => void) | null = null
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      finish()
    }
    const finish = (): void => {
      window.removeEventListener('mousemove', onPre)
      window.removeEventListener('mouseup', finish)
      window.removeEventListener('keydown', onKey, true)
      stop?.()
      setDrag(null)
      ghostEm.set(null)
    }
    const onPre = (ev: MouseEvent): void => {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < DRAG_PX) return
      window.removeEventListener('mousemove', onPre)
      window.removeEventListener('mouseup', finish)
      setDrag({ key, target: null })
      const track = (cx: number, cy: number): void => {
        ghostEm.set({ x: cx, y: cy })
        const box = boxRef.current
        if (!box) return
        const r = box.getBoundingClientRect()
        const next = cellAt(geoRef.current.rects, cx - r.left, cy - r.top, key)
        if (next !== target) {
          target = next
          setDrag({ key, target })
        }
      }
      track(ev.clientX, ev.clientY)
      stop = dragWith(
        ev,
        'grabbing',
        (_dx, _dy, mv) => track(mv.clientX, mv.clientY),
        () => {
          const to = target
          stop = null
          finish()
          if (!to) return
          swap(wsId, key, to)
          focus(wsId, key)
        }
      )
    }
    window.addEventListener('mousemove', onPre)
    window.addEventListener('mouseup', finish)
    window.addEventListener('keydown', onKey, true)
  }

  /** Kéo khe giữa hai hàng / hai ô: đổi cỡ trực tiếp (chưa lưu), thả ra mới lưu. */
  function startResize(d: Divider, e: React.MouseEvent): void {
    const box = boxRef.current
    if (e.button !== 0 || !box) return
    e.preventDefault()
    const r = box.getBoundingClientRect()
    let last: GridLayout | null = null
    setResizing(dividerId(d))
    dragWith(
      e,
      d.kind === 'row' ? 'row-resize' : 'col-resize',
      (_dx, _dy, ev) => {
        const l = getLayout()
        if (!l) return
        if (d.kind === 'row') last = setSplit(l, splitAt(ev.clientY - r.top, r.height))
        else {
          const k = rowsOf(l)[d.row]?.length ?? 0
          if (d.index >= k - 1) return
          last = setFractions(l, d.row, resizePair(fractionsOf(l, d.row, k), d.index, ev.clientX - r.left, r.width))
        }
        setLayout(wsId, last, false)
      },
      () => {
        setResizing(null)
        if (last) setLayout(wsId, last)
      }
    )
  }

  const full: Rect = { x: 0, y: 0, w: size.w, h: size.h }
  const dragTarget = drag?.target ? findCell(layout, drag.target) : undefined
  const maxCell = maxKey ? findCell(layout, maxKey) : undefined

  return (
    <div className="absolute inset-0 overflow-hidden bg-bg">
      <div ref={boxRef} className="absolute" style={{ inset: GAP }}>
        {layout.cells.map((c) => {
          const key = cellKey(c)
          const maximized = key === maxKey
          return (
            <CellFrame
              key={key}
              cellId={key}
              rect={maximized ? full : (geo.rects[key] ?? full)}
              hidden={!!maxKey && !maximized}
              maximized={maximized}
              dragged={drag?.key === key}
              flying={flying}
              api={{
                startDrag: (e) => startDrag(key, e),
                maximized,
                toggleMax: () => setMaxCell(wsId, maximized ? null : key),
                canDrag: !maxKey && layout.cells.length > 1
              }}
            >
              {renderCell(c)}
            </CellFrame>
          )
        })}

        {!maxKey &&
          geo.dividers.map((d) => {
            const id = dividerId(d)
            const row = d.kind === 'row'
            return (
              <div
                key={id}
                data-grid-divider={id}
                className={`group/div absolute z-[4] ${row ? 'cursor-row-resize' : 'cursor-col-resize'}`}
                style={{ left: d.x, top: d.y, width: d.w, height: d.h }}
                onMouseDown={(e) => startResize(d, e)}
              >
                <span
                  className={`pointer-events-none absolute rounded-sm bg-accent transition-opacity duration-100 ${
                    resizing === id ? 'opacity-100' : 'opacity-0 group-hover/div:opacity-100'
                  } ${row ? 'inset-x-0 top-[calc(50%-1px)] h-0.5' : 'inset-y-0 left-[calc(50%-1px)] w-0.5'}`}
                />
              </div>
            )
          })}

        {drag && dragTarget && drag.target && geo.rects[drag.target] && (
          <div
            className="pointer-events-none absolute z-[6] flex items-center justify-center rounded-lg border-2 border-accent bg-accent/12"
            style={{ left: geo.rects[drag.target].x, top: geo.rects[drag.target].y, width: geo.rects[drag.target].w, height: geo.rects[drag.target].h }}
          >
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-line-2 bg-pop px-2.5 py-1.5 text-[12.5px] font-semibold shadow-float">
              <Icon name="handoff" size="s" />
              {layout.mode === 'main' && cellKey(layout.cells[0]) === drag.target ? t('canvas.dropMain') : t('canvas.dropSwap', { name: labelOf(dragTarget) })}
            </span>
          </div>
        )}
      </div>

      {maxCell && (
        <div className="absolute top-[9px] left-1/2 z-[8] flex h-6 -translate-x-1/2 items-center gap-2 rounded-md border border-line-2 bg-pop pr-0.5 pl-2.5 text-[12px] whitespace-nowrap text-muted shadow-float">
          <span>
            {t('canvas.maximized')} <b className="font-semibold text-fg">{labelOf(maxCell)}</b>
          </span>
          <button type="button" onClick={() => setMaxCell(wsId, null)} data-tip={t('canvas.restoreTip')} className="h-5 rounded px-2 font-semibold text-accent hover:bg-panel-3">
            {t('canvas.restore')}
          </button>
        </div>
      )}

      {!layout.cells.length && (
        <div className="absolute inset-0 flex items-center justify-center">
          <EmptyState
            icon="grid"
            title={hasAgents ? t('canvas.empty.noCells') : (emptyTitle ?? t('canvas.empty.noAgents'))}
            actions={
              <>
                <Button primary onClick={() => useUi.getState().setNewAgent({ wsId })}>
                  {t('canvas.newAgent')}
                </Button>
                <Button onClick={() => useUi.getState().setNewAgent({ wsId, kind: 'terminal' })}>{t('canvas.newTerminal')}</Button>
              </>
            }
            hint={<kbd className="rounded border border-line-2 border-b-2 bg-panel-2 px-1 font-mono text-[11px] text-muted">Ctrl+Shift+N</kbd>}
          >
            {hasAgents ? t('canvas.empty.noCellsHint') : (emptyHint ?? t('canvas.empty.noAgentsHint'))}
          </EmptyState>
        </div>
      )}

      {drag && <Ghost em={ghostEm} label={labelOf(findCell(layout, drag.key) ?? layout.cells[0])} />}

      {toast && (
        <div role="status" aria-live="polite" className="pointer-events-none absolute bottom-4 left-1/2 z-[8] -translate-x-1/2 rounded-lg border border-line-2 bg-pop px-3 py-1.5 text-[12.5px] shadow-float">
          {toast}
        </div>
      )}
    </div>
  )
}

/** Khung định vị một ô trong lưới: vị trí / cỡ (trượt khi đổi chỗ), bo góc; ô bị ô phóng to che thì ẩn (vẫn giữ cỡ). */
function CellFrame({
  cellId,
  rect,
  hidden,
  maximized,
  dragged,
  flying,
  api,
  children
}: {
  cellId: string
  rect: Rect
  hidden: boolean
  maximized: boolean
  dragged: boolean
  flying: boolean
  api: FrameApi
  children: ReactNode
}): React.JSX.Element {
  return (
    <FrameCtx.Provider value={api}>
      <div
        data-grid-cell={cellId}
        className={`absolute ${hidden ? 'pointer-events-none invisible' : ''} ${dragged ? 'opacity-35' : ''}`}
        style={{
          left: rect.x,
          top: rect.y,
          width: rect.w,
          height: rect.h,
          zIndex: maximized ? 5 : undefined,
          transition: flying ? `left ${FLY_MS}ms ${FLY_EASE}, top ${FLY_MS}ms ${FLY_EASE}, width ${FLY_MS}ms ${FLY_EASE}, height ${FLY_MS}ms ${FLY_EASE}` : undefined
        }}
      >
        <div className="absolute inset-0 overflow-hidden rounded-lg">{children}</div>
      </div>
    </FrameCtx.Provider>
  )
}

/** Bóng tên ô chạy theo chuột khi kéo đầu ô. */
function Ghost({ em, label }: { em: Emitter<{ x: number; y: number } | null>; label: string }): React.JSX.Element | null {
  const at = useEmitter(em)
  if (!at) return null
  return (
    <div
      className="pointer-events-none fixed z-[100] flex h-[30px] items-center gap-2 rounded-lg border border-accent bg-panel-3 px-2.5 font-semibold shadow-pop"
      style={{ left: at.x + 12, top: at.y + 10 }}
    >
      <Icon name="grip" size="s" />
      <span className="max-w-[240px] truncate">{label}</span>
    </div>
  )
}
