import { useEffect, useState } from 'react'
import { useComputer } from '../../store/computer'
import { useBrowser } from '../../store/browser'
import { useDockOpen, useUi } from '../../store/ui'
import { useActiveWorkspace } from '../../store/workspaces'
import { useInfoColumn } from '../dock/dockWidth'
import { ShareButton } from '../dock/ShareMenu'
import { Icon } from '../Icon'
import { IconButton } from './IconButton'
import { useT } from '../../i18n'

/**
 * Thanh tiêu đề tự vẽ (cao 36px): logo, đường dẫn workspace, ô "Tìm hoặc chạy lệnh" và đúng ba nút như Claude Desktop:
 * chia sẻ hội thoại, thông tin phiên, khung bên. Việc khác nằm ở Ctrl+K, thanh bên và phím tắt. Nút thu nhỏ / phóng to /
 * đóng cũng tự vẽ (lớp phủ gốc của Windows gần như không đổi màu khi rê chuột).
 */
export function TitleBar(): React.JSX.Element {
  const t = useT()
  const active = useActiveWorkspace()
  const dockOpen = useDockOpen()
  const setDockOpen = useUi((s) => s.setDockOpen)
  const setPalette = useUi((s) => s.setPalette)
  const info = useInfoColumn()
  // Agent đang dùng trình duyệt / máy tính mà khung bên đóng: chấm xanh trên nút.
  const driving = useBrowser((s) => !!active && !!s.byWs[active.id]?.tabs.some((x) => x.owner.kind === 'agent'))
  const holding = useComputer((s) => !!s.state?.holder)

  return (
    <header
      className="drag relative flex h-9 shrink-0 items-center gap-3 border-b border-line bg-bg0 pl-3"
    >
      <div className="grid h-5 w-5 shrink-0 place-items-center rounded-[5px] bg-accent text-[12px] leading-none font-bold text-accent-on">S</div>
      <div className="flex min-w-0 items-center gap-2 text-[12px] text-dim">
        <span>stag.ai</span>
        {active && (
          <>
            <span>/</span>
            <b className="truncate font-semibold text-fg" data-tip={active.path}>
              {active.name}
            </b>
          </>
        )}
      </div>

      <button
        type="button"
        onClick={() => setPalette(true)}
        className="no-drag absolute left-1/2 flex h-6 w-[min(440px,36vw)] -translate-x-1/2 items-center gap-2 rounded-md border border-line-2 bg-panel pr-1.5 pl-2 text-[12px] text-dim hover:border-line-3 hover:text-muted"
      >
        <Icon name="search" size="s" />
        <span className="truncate">{t('shell.title.search')}</span>
        <kbd className="ml-auto rounded border border-line-2 border-b-2 bg-panel-2 px-1 font-mono text-[11px] text-muted">Ctrl K</kbd>
      </button>

      {active && (
        <div className="ml-auto flex h-full items-center gap-1.5 pr-2">
          <ShareButton ws={active} />
          <IconButton icon="list" tip={t('dock.info')} on={info.on} onClick={info.toggle} />
          <IconButton icon="sider" tip={t('dock.toggle')} on={dockOpen} dot={(driving || holding) && !dockOpen} onClick={() => setDockOpen(!dockOpen)} />
        </div>
      )}
      <WindowControls />
    </header>
  )
}

/** Ba nút cửa sổ kiểu Windows 11: rê chuột thì nền sáng lên, nút đóng chuyển đỏ. */
function WindowControls(): React.JSX.Element {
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
