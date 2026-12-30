import { useEffect, useState } from 'react'
import { useUi } from '../../store/ui'

/** Phủ lên cửa sổ sẽ nhận tab đang kéo từ cửa sổ khác tới (main/tabDrag.ts), chừa thanh tiêu đề. */
export function DropHint({ label }: { label: string }): React.JSX.Element | null {
  const [on, setOn] = useState(false)
  useEffect(() => window.stag.pane.onDropHint(setOn), [])
  // Trang web là view gốc nằm đè lên HTML: thay nó bằng ảnh trong lúc phủ.
  useEffect(() => {
    if (!on) return
    const ui = useUi.getState()
    ui.modalOpened()
    return () => ui.modalClosed()
  }, [on])
  if (!on) return null
  return (
    <div className="pop-in pointer-events-none absolute inset-0 top-11 z-50 grid place-items-center rounded-lg border-2 border-accent bg-panel/90">
      <span className="rounded-full bg-accent px-3 py-1.5 text-[13px] font-semibold text-accent-on">{label}</span>
    </div>
  )
}
