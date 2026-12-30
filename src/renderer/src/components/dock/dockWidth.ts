import { useSyncExternalStore } from 'react'
import { useDock } from '../../store/dock'
import { useDockOpen, useSidebarOpen, useUi } from '../../store/ui'

/** Độ rộng tối thiểu (px) của khung bên (hàng tab của nó còn chừa chỗ cho các nút của cửa sổ) và của phần agent ở giữa. */
const DOCK_MIN = 380
const MAIN_MIN = 360
/** Cột trái (Sidebar) và cột thông tin phiên (InfoPanel). */
const SIDEBAR_W = 272
const INFO_W = 264

/** Phần giữa không được nhỏ hơn mức này. */
export const mainMin = (info: boolean): number => MAIN_MIN + (info ? INFO_W : 0)

/** Độ rộng khung bên, viết bằng phần trăm: đổi cỡ cửa sổ hay cột trái đang trượt thì CSS tự theo, không vẽ lại. */
export const widthOf = (size: number, min: number): string => `clamp(${DOCK_MIN}px, ${(size * 100).toFixed(3)}%, max(${DOCK_MIN}px, 100% - ${min}px))`

/** Tỉ lệ của khung bên khi mép trái của nó ở `x`, đã giới hạn theo px. */
export function ratioAt(box: { left: number; width: number }, x: number, min: number): number {
  const max = Math.max(DOCK_MIN, box.width - min)
  return Math.min(max, Math.max(DOCK_MIN, box.left + box.width - x)) / box.width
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
  const onGrid = useUi((s) => s.tab === 'agents')
  const wide = useSyncExternalStore(subscribe, () => window.innerWidth) >= (sidebar ? SIDEBAR_W : 0) + mainMin(true) + DOCK_MIN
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
