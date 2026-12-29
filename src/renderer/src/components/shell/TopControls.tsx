import { useCallback, useRef, useState } from 'react'
import { useT } from '../../i18n'
import { useAgents } from '../../store/agents'
import { useKeyTip } from '../../store/hotkeys'
import { goNav, placeOk, useNavHistory } from '../../store/nav'
import { nextAt } from '../../store/navLogic'
import { useSidebarOpen, useUi } from '../../store/ui'
import { useWorkspaces } from '../../store/workspaces'
import { AppMenu } from './AppMenu'

/** Bốn nút góc trên trái như Claude Desktop: menu, ẩn / hiện cột trái, lùi, tiến. Đứng yên một chỗ khi cột trái đóng / mở. */
export function TopControls(): React.JSX.Element {
  const t = useT()
  const keyTip = useKeyTip()
  const open = useSidebarOpen()
  const [menu, setMenu] = useState(false)
  const close = useCallback(() => setMenu(false), [])
  const ref = useRef<HTMLButtonElement>(null)
  const h = useNavHistory()
  // Xoá agent / workspace thì chỗ quay về được cũng đổi.
  useAgents((s) => s.byWs)
  useWorkspaces((s) => s.items)
  return (
    <div className="flex shrink-0 items-center gap-1">
      <button
        ref={ref}
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setMenu(!menu)}
        data-tip={menu ? undefined : t('shell.menu.label')}
        aria-label={t('shell.menu.label')}
        aria-haspopup="menu"
        aria-expanded={menu}
        className={`${BTN} hover:bg-panel-3 ${menu ? 'bg-panel-3' : ''}`}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" aria-hidden>
          <path d="M1.5 2.5h13M1.5 8h13M1.5 13.5h6.5" />
        </svg>
      </button>
      <NavBtn tip={keyTip(t(open ? 'shell.top.hideSidebar' : 'shell.top.showSidebar'), 'sidebar')} onClick={() => useUi.getState().toggleSidebar()}>
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" aria-hidden>
          <rect x="1" y="2.5" width="16" height="13" rx="2.5" />
          <path d="M4.5 6.5v5" />
        </svg>
      </NavBtn>
      <NavBtn tip={keyTip(t('shell.top.back'), 'back')} disabled={nextAt(h, -1, placeOk) < 0} onClick={() => goNav(-1)}>
        <Chevron d="M10 3 5 8l5 5" />
      </NavBtn>
      <NavBtn tip={keyTip(t('shell.top.forward'), 'forward')} disabled={nextAt(h, 1, placeOk) < 0} onClick={() => goNav(1)}>
        <Chevron d="m6 3 5 5-5 5" />
      </NavBtn>
      {menu && ref.current && <AppMenu anchor={ref.current} onClose={close} />}
    </div>
  )
}

function Chevron({ d }: { d: string }): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  )
}

const BTN = 'no-drag grid h-7 w-7 shrink-0 place-items-center rounded-lg text-fg'

function NavBtn({ tip, disabled, onClick, children }: { tip: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }): React.JSX.Element {
  return (
    <button type="button" disabled={disabled} onClick={onClick} data-tip={tip} aria-label={tip} className={`${BTN} ${disabled ? 'opacity-35' : 'hover:bg-panel-3'}`}>
      {children}
    </button>
  )
}
