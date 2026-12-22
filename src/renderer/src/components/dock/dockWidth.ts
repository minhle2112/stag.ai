import { useSyncExternalStore } from 'react'
import { useDock } from '../../store/dock'
import { useDockOpen, useSidebarOpen, useUi } from '../../store/ui'

/** Độ rộng tối thiểu (px) của khung bên và của phần agent bên trái. */
export const PANE_MIN = 320
const MAIN_MIN = 360
/** Hai thanh ngoài cùng bên trái (Rail, Sidebar) và cột thông tin phiên (InfoPanel). */
const RAIL_W = 48
const SIDEBAR_W = 224
const INFO_W = 264

/** Phần cửa sổ khung bên không được lấn vào. */
export function reserved(sidebar: boolean, info: boolean): number {
  return RAIL_W + (sidebar ? SIDEBAR_W : 0) + MAIN_MIN + (info ? INFO_W : 0)
}

const subscribe = (fn: () => void): (() => void) => {
  window.addEventListener('resize', fn)
  return () => window.removeEventListener('resize', fn)
}

/**
 * Cột thông tin: `on` = đang hiện. Chỉ có ở lưới agent; cửa sổ hẹp không đủ chỗ cho cả hai thì nhường khung bên, và bấm
 * nút thông tin lúc đó sẽ đóng khung bên.
 */
export function useInfoColumn(): { on: boolean; toggle: () => void } {
  const info = useDock((s) => s.info)
  const sidebar = useSidebarOpen()
  const dock = useDockOpen()
  const onGrid = useUi((s) => s.tab === 'agents' && s.settings === null)
  const wide = useSyncExternalStore(subscribe, () => window.innerWidth) >= reserved(sidebar, true) + PANE_MIN
  const on = info && onGrid && (wide || !dock)
  return {
    on,
    toggle: () => {
      const ui = useUi.getState()
      if (!onGrid) ui.setTab('agents')
      useDock.getState().setInfo(!on)
      if (!on && !wide) ui.setDockOpen(false)
    }
  }
}
