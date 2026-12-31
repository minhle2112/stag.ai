import { useEffect, useState } from 'react'
import { useComputer } from '../../store/computer'
import { useBrowser } from '../../store/browser'
import { useDockOpen, useSidebarOpen, useUi } from '../../store/ui'
import { useActiveWorkspace } from '../../store/workspaces'
import { useInfo } from '../dock/dockWidth'
import { ShareButton } from '../dock/ShareMenu'
import { WorkspaceSwitcher } from '../WorkspaceSwitcher'
import { IconButton } from './IconButton'
import { SLIDE_EASE, SLIDE_MS } from './useSlide'
import { useT } from '../../i18n'

/** Chỗ của bốn nút góc trên trái khi cột trái ẩn, và của nút khung bên + ba nút cửa sổ ở góc trên phải. */
export const CORNER_LEFT = 144
export const CORNER_RIGHT = 178

/**
 * Thanh tiêu đề của phần giữa (cao 44px): chọn workspace ở đầu; chia sẻ hội thoại và thông tin phiên nằm sát mép phải, nên khung
 * bên mở ra thì chúng đi theo. Việc khác nằm ở menu ☰, Ctrl+K và phím tắt.
 */
export function TitleBar({ corner }: { corner: boolean }): React.JSX.Element {
  const t = useT()
  const active = useActiveWorkspace()
  const info = useInfo()
  const sidebar = useSidebarOpen()
  return (
    // Chừa chỗ cho các nút ở hai góc cửa sổ khi thanh này chạm tới đó. Đổi lề cùng nhịp với cột và khung bên (useSlide.ts).
    <header className="drag flex h-11 shrink-0 items-center gap-1.5 border-b border-line bg-bg" style={{ paddingLeft: sidebar ? 12 : CORNER_LEFT, paddingRight: corner ? CORNER_RIGHT : 8, transition: `padding ${SLIDE_MS}ms ${SLIDE_EASE}` }}>
      <WorkspaceSwitcher />
      <div className="min-w-0 flex-1" />
      {active && (
        <>
          <ShareButton ws={active} />
          {/* data-info-toggle: bấm nút này khi thẻ đang nổi là đóng nó, không phải "bấm ra ngoài". */}
          <span data-info-toggle className="inline-flex">
            <IconButton icon="list" tip={t('dock.info')} on={info.docked || info.raised} onClick={info.toggle} />
          </span>
        </>
      )}
    </header>
  )
}

/**
 * Góc trên phải cửa sổ: nút khung bên và ba nút thu nhỏ / phóng to / đóng. Đứng yên dù phần bên dưới là thanh tiêu đề hay hàng
 * tab. Nút cửa sổ tự vẽ vì lớp phủ gốc của Windows gần như không đổi màu khi rê chuột.
 */
export function WindowCorner(): React.JSX.Element {
  const t = useT()
  const active = useActiveWorkspace()
  const dockOpen = useDockOpen()
  const setDockOpen = useUi((s) => s.setDockOpen)
  // Agent đang dùng trình duyệt / máy tính mà khung bên đóng: chấm xanh trên nút.
  const driving = useBrowser((s) => !!active && !!s.byWs[active.id]?.tabs.some((x) => x.owner.kind === 'agent'))
  const holding = useComputer((s) => !!s.state?.holder)
  return (
    <div className="absolute top-0 right-0 z-20 flex h-11 items-center gap-2">
      {active && <IconButton icon="sider" tip={t('dock.toggle')} on={dockOpen} dot={(driving || holding) && !dockOpen} onClick={() => setDockOpen(!dockOpen)} />}
      <WindowControls />
    </div>
  )
}

/** Ba nút cửa sổ kiểu Windows 11: rê chuột thì nền sáng lên, nút đóng chuyển đỏ. */
export function WindowControls(): React.JSX.Element {
  const t = useT()
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    void window.stag.win.isMaximized().then(setMaximized)
    return window.stag.win.onMaximized(setMaximized)
  }, [])
  const base = 'no-drag grid h-full w-[46px] place-items-center text-muted transition-colors duration-100'
  return (
    <div className="flex h-full shrink-0 self-stretch">
      <button type="button" aria-label={t('shell.title.minimize')} data-tip={t('shell.title.minimize')} onClick={() => window.stag.win.minimize()} className={`${base} hover:bg-line-2 hover:text-fg active:bg-line-3`}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M0 5.5h10" stroke="currentColor" />
        </svg>
      </button>
      <button
        type="button"
        aria-label={maximized ? t('shell.title.restore') : t('shell.title.maximize')}
        data-tip={maximized ? t('shell.title.restore') : t('shell.title.maximize')}
        onClick={() => window.stag.win.toggleMaximize()}
        className={`${base} hover:bg-line-2 hover:text-fg active:bg-line-3`}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
          {maximized ? (
            <>
              <rect x="0.5" y="2.5" width="7" height="7" stroke="currentColor" />
              <path d="M2.5 2.5v-2h7v7h-2" stroke="currentColor" />
            </>
          ) : (
            <rect x="0.5" y="0.5" width="9" height="9" stroke="currentColor" />
          )}
        </svg>
      </button>
      <button type="button" aria-label={t('shell.title.close')} data-tip={t('shell.title.close')} onClick={() => window.stag.win.close()} className={`${base} hover:bg-close-hover hover:text-white active:bg-close-hover/85`}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor" />
        </svg>
      </button>
    </div>
  )
}
