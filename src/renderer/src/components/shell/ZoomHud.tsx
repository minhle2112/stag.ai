import { useZoomHud } from '../../zoom'

/** Con số % hiện một lát ở đầu vùng đang phóng to / thu nhỏ. */
export function ZoomHud(): React.JSX.Element | null {
  const { percent, x, y } = useZoomHud()
  if (percent === null) return null
  return (
    <div role="status" data-zoom-hud className="pointer-events-none fixed z-[80] -translate-x-1/2 rounded-full border border-line-2 bg-pop px-3 py-1 font-mono text-[12px] text-fg shadow-pop" style={{ left: x, top: y }}>
      {percent}%
    </div>
  )
}
