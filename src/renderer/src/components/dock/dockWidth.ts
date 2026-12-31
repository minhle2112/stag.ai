import { useDock } from '../../store/dock'
import { useDockOpen, useUi } from '../../store/ui'

/** Độ rộng tối thiểu (px) của khung bên (hàng tab của nó còn chừa chỗ cho các nút của cửa sổ) và của phần agent ở giữa. */
const DOCK_MIN = 380
export const MAIN_MIN = 360

/** Độ rộng khung bên, viết bằng phần trăm: đổi cỡ cửa sổ hay cột trái đang trượt thì CSS tự theo, không vẽ lại. */
export const widthOf = (size: number, min: number): string => `clamp(${DOCK_MIN}px, ${(size * 100).toFixed(3)}%, max(${DOCK_MIN}px, 100% - ${min}px))`

/** Tỉ lệ của khung bên khi mép trái của nó ở `x`, đã giới hạn theo px. */
export function ratioAt(box: { left: number; width: number }, x: number, min: number): number {
  const max = Math.max(DOCK_MIN, box.width - min)
  return Math.min(max, Math.max(DOCK_MIN, box.left + box.width - x)) / box.width
}

/**
 * Thông tin phiên, như Claude Desktop: khung bên đóng thì là một cột (`docked`, nhớ giữa các lần chạy); khung bên mở thì cột
 * nhường chỗ, bấm nút sẽ hiện thành thẻ nổi trên lưới (`raised`), đóng khung bên thì cột hiện lại. Chỉ có ở lưới agent.
 */
export function useInfo(): { docked: boolean; raised: boolean; toggle: () => void } {
  const info = useDock((s) => s.info)
  const lifted = useDock((s) => s.infoRaised)
  const dock = useDockOpen()
  const onGrid = useUi((s) => s.tab === 'agents')
  const docked = info && onGrid && !dock
  const raised = lifted && onGrid && dock
  return {
    docked,
    raised,
    toggle: () => {
      const d = useDock.getState()
      if (raised) return d.setInfoRaised(false)
      if (docked) return d.setInfo(false)
      if (!onGrid) useUi.getState().setTab('agents')
      d.setInfo(true)
      d.setInfoRaised(dock)
    }
  }
}
