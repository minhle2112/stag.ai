import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { useBrowser } from '../../store/browser'
import { SIDE, SIZE_DEFAULT, sizeOf, useDock } from '../../store/dock'
import { useDockOpen, useSidebarOpen, useUi } from '../../store/ui'
import { CORNER_LEFT, CORNER_RIGHT, TitleBar } from '../shell/TitleBar'
import { beginMotion, canMove, SLIDE_EASE, SLIDE_MS } from '../shell/useSlide'
import { DockPanel, usePanel } from './Dock'
import { MAIN_MIN, ratioAt, widthOf } from './dockWidth'
import { LayoutButton } from './LayoutMenu'

interface Motion {
  scene: string
  sig: string
  leaving: boolean
  /** Vừa mở: vẽ một nhịp ở ngoài mép rồi mới trượt vào. */
  entering: boolean
  moving: boolean
  /** Đang phóng to / thu nhỏ: khung nằm nổi trên phần giữa. */
  lift: boolean
  n: number
}

const slide = (props: string[], moving: boolean): string | undefined => (moving ? props.map((k) => `${k} ${SLIDE_MS}ms ${SLIDE_EASE}`).join(', ') : undefined)

/**
 * Vùng nội dung bên phải cột trái: phần giữa (thanh tiêu đề, lưới agent, cột thông tin) và khung bên. Mỗi phần có chỗ riêng tính
 * bằng CSS và trượt bằng transition, nên đổi cỡ, phóng to không dựng lại nội dung bên trong.
 */
export function Stage({ ws, children }: { ws: Workspace | undefined; children: React.ReactNode }): React.JSX.Element {
  const view = usePanel(ws?.id, SIDE)
  const open = useDockOpen() && !!ws
  const tab = useUi((s) => s.tab)
  const size = useDock((s) => sizeOf(s, ws?.id))
  const setExpanded = useDock((s) => s.setExpanded)
  const zoomed = useDock((s) => s.expanded)
  const wsId = ws?.id
  const scene = `${tab}|${wsId}`
  // Phóng to ở màn hình nào chỉ có nghĩa ở màn hình đó.
  const zoomedAt = useRef({ zoomed, scene })
  if (zoomedAt.current.zoomed !== zoomed) zoomedAt.current = { zoomed, scene }
  const expanded = zoomed && zoomedAt.current.scene === scene && open && view.keys.length > 0
  const stage = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLElement>(null)
  const loadWeb = useBrowser((s) => s.load)
  useEffect(() => {
    if (wsId) void loadWeb(wsId)
  }, [wsId, loadWeb])

  const sig = `${open}|${expanded}`
  const [m, setM] = useState<Motion>({ scene, sig, leaving: false, entering: false, moving: false, lift: false, n: 0 })
  // Bố cục đổi: chuyển sang màn hình / workspace khác thì đổi ngay, còn lại thì trượt.
  if (m.sig !== sig || m.scene !== scene) {
    const wasOpen = m.sig.startsWith('true')
    const jump = m.scene !== scene || !canMove()
    setM({ scene, sig, leaving: !jump && !open && (wasOpen || m.leaving), entering: !jump && open && !wasOpen && !m.leaving, moving: !jump, lift: m.sig.endsWith('true') !== expanded, n: m.n + 1 })
  }
  useLayoutEffect(() => {
    if (!m.entering) return
    void stage.current?.offsetWidth
    setM((x) => ({ ...x, entering: false }))
  }, [m.entering])
  const end = useRef<(() => void) | null>(null)
  useLayoutEffect(() => {
    if (!m.moving) return
    // Đổi ý giữa chừng: bắt đầu nhịp mới trước rồi mới kết thúc nhịp cũ, terminal và trang web không loé lên ở giữa.
    const old = end.current
    end.current = beginMotion()
    old?.()
    const timer = setTimeout(() => {
      setM((x) => ({ ...x, moving: false, leaving: false }))
      end.current?.()
      end.current = null
    }, SLIDE_MS + 20)
    return () => clearTimeout(timer)
  }, [m.n, m.moving])
  useEffect(() => () => end.current?.(), [])

  // Đổi màn hình hoặc workspace, đóng khung: thu nhỏ lại, không che trang vừa mở.
  useEffect(() => {
    if (!open) setExpanded(false)
  }, [open, setExpanded])
  useEffect(() => () => setExpanded(false), [scene, setExpanded])
  // Phóng to: phần bị che không nhận phím nữa (`inert` bên dưới); thu nhỏ thì trả con trỏ về chỗ cũ.
  useLayoutEffect(() => {
    if (!expanded) return
    const old = document.activeElement
    const inside = !!dock.current?.contains(old)
    return () => {
      if (inside || !(old instanceof HTMLElement)) return
      requestAnimationFrame(() => document.activeElement === document.body && old.isConnected && old.focus({ preventScroll: true }))
    }
  }, [expanded])
  // Esc thu nhỏ lại (trừ khi đang gõ trong ô nhập).
  useEffect(() => {
    if (!expanded) return
    const onKey = (e: KeyboardEvent): void => {
      const typing = e.target instanceof Element && !!e.target.closest('input, textarea, [contenteditable="true"], .xterm')
      if (e.key === 'Escape' && !typing && !e.defaultPrevented && !useUi.getState().modals) setExpanded(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [expanded, setExpanded])

  const sidebar = useSidebarOpen()
  const width = widthOf(size, MAIN_MIN)
  const out = m.entering || !open

  return (
    <div ref={stage} data-stage className="relative isolate min-w-0 flex-1 overflow-clip bg-bg">
      <div inert={expanded} className="absolute inset-y-0 left-0 flex min-w-0 flex-col bg-bg" style={{ right: open ? width : 0, transition: slide(['right'], m.moving) }}>
        <TitleBar corner={!open} />
        <div className="relative flex min-h-0 flex-1 overflow-clip">{children}</div>
      </div>
      {ws && (open || m.leaving) && (
        <aside
          key={ws.id}
          ref={dock}
          data-dock={SIDE}
          inert={!open}
          className={`absolute inset-y-0 z-10 flex min-w-0 flex-col border-l border-line bg-bg ${m.moving && m.lift ? 'shadow-float' : ''}`}
          style={{
            left: expanded ? 0 : out ? '100%' : `calc(100% - ${width})`,
            right: out ? `calc(-1 * ${width})` : 0,
            transition: slide(['left', 'right'], m.moving)
          }}
        >
          <DockPanel ws={ws} view={view} leaving={!open} padLeft={!sidebar && expanded ? CORNER_LEFT : 8} padRight={CORNER_RIGHT}>
            <LayoutButton wsId={ws.id} active={view.active} expanded={expanded} />
          </DockPanel>
          {open && !expanded && <Sash stage={stage} wsId={ws.id} />}
        </aside>
      )}
    </div>
  )
}

/**
 * Mép trái của khung: kéo để đổi độ rộng (mỗi workspace nhớ riêng), nhấp đúp = về mặc định. Phần lớn thanh kéo nằm ngoài khung: phần nằm trên trang web sẽ bị
 * view gốc che. Lúc kéo: ẩn trang web (nó nuốt sự kiện chuột) và phủ một lớp trong suốt toàn cửa sổ.
 */
function Sash({ stage, wsId }: { stage: React.RefObject<HTMLDivElement | null>; wsId: string }): React.JSX.Element {
  const t = useT()
  const setSize = useDock((s) => s.setSize)
  const setResizing = useBrowser((s) => s.setResizing)
  const [dragging, setDragging] = useState(false)

  const start = useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      const box = stage.current?.getBoundingClientRect()
      if (e.button !== 0 || !box) return
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      let x = e.clientX
      let moved = false
      let frame = 0
      const apply = (): void => {
        frame = 0
        setSize(wsId, ratioAt(box, x, MAIN_MIN))
      }
      const move = (ev: PointerEvent): void => {
        if (ev.clientX === x) return
        x = ev.clientX
        moved = true
        if (!frame) frame = requestAnimationFrame(apply)
      }
      const stop = (): void => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', stop)
        window.removeEventListener('pointercancel', stop)
        window.removeEventListener('blur', stop)
        cancelAnimationFrame(frame)
        // Chỉ lưu khi thật sự kéo: nhấp đúp (hai lần nhấn không di chuột) không được làm lệch cỡ.
        if (moved) setSize(wsId, ratioAt(box, x, MAIN_MIN), true)
        setDragging(false)
        setResizing(false)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', stop)
      window.addEventListener('pointercancel', stop)
      window.addEventListener('blur', stop)
      setDragging(true)
      setResizing(true)
    },
    [stage, wsId, setSize, setResizing]
  )

  return (
    <div role="separator" aria-orientation="vertical" title={t('browser.pane.resizeTip')} onPointerDown={start} onDoubleClick={() => setSize(wsId, SIZE_DEFAULT, true)} className="group no-drag absolute inset-y-0 -left-[6px] z-20 w-[8px] cursor-col-resize">
      <div className={`mx-auto h-full w-[2px] transition-colors ${dragging ? 'bg-accent' : 'bg-transparent group-hover:bg-accent/60'}`} />
      {dragging && <div className="fixed inset-0 z-[60] cursor-col-resize" />}
    </div>
  )
}
