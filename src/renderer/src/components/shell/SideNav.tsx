import type { ReactNode } from 'react'
import type { PlainKey } from '@shared/i18n'
import { useT } from '../../i18n'
import type { HotkeyId } from '@shared/hotkeys'
import { useKeyTip } from '../../store/hotkeys'
import { pageTab, slotsOf, usePlugins } from '../../store/plugins'
import { useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { startNewWorkspace } from '../../store/workspaceFlow'
import { useActiveWorkspace } from '../../store/workspaces'
import { Icon, type IconName } from '../Icon'
import { ICONS } from '../icons'
import { AppMark } from './AppMark'
import { SkillAvatar } from '../settings/SkillsSection'

interface NavEntry {
  id: string
  icon: IconName
  label: PlainKey
  tip: PlainKey
  hotkey: HotkeyId
  go: () => void
}

/** Các mục đầu cột trái: Mới (tạo agent), Tìm kiếm. Vault và Hoạt động không nằm ở đây (người dùng chọn): mở bằng Ctrl+3 / Ctrl+4, menu app, bảng lệnh. */
function useNav(): NavEntry[] {
  const wsId = useActiveWorkspace()?.id
  return [
    {
      id: 'new',
      icon: 'plus',
      label: 'shell.nav.new',
      tip: 'shell.nav.newTip',
      hotkey: 'newAgent',
      go: () => {
        // Chưa có workspace nào thì việc đầu tiên là tạo workspace.
        if (!wsId) return void startNewWorkspace()
        useUi.getState().setTab('agents')
        useUi.getState().setNewAgent({ wsId })
      }
    },
    { id: 'search', icon: 'search', label: 'shell.nav.search', tip: 'shell.nav.searchTip', hotkey: 'palette', go: () => useUi.getState().setPalette(true) }
  ]
}

/** Các mục đầu thanh bên: icon + chữ. */
export function SideNav(): React.JSX.Element {
  const t = useT()
  const keyTip = useKeyTip()
  return (
    <nav aria-label={t('shell.nav.label')} className="flex shrink-0 flex-col gap-0.5 pt-2 pr-2.5 pl-2">
      {useNav().map((n) => (
        <button
          key={n.id}
          type="button"
          onClick={n.go}
          data-tip={keyTip(t(n.tip), n.hotkey)}
          data-tip-side="right"
          className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-fg hover:bg-panel-2"
        >
          <Icon name={n.icon} size={18} className="-mx-px" />
          <span className="min-w-0 truncate">{t(n.label)}</span>
        </button>
      ))}
    </nav>
  )
}

/** Hàng icon nhỏ ở đáy: Cài đặt, trang plugin. */
export function SideFoot(): React.JSX.Element {
  const t = useT()
  const keyTip = useKeyTip()
  const tab = useUi((s) => s.tab)
  const settingsOpen = useUi((s) => s.settings !== null)
  const setTab = useUi((s) => s.setTab)
  const openSettings = useUi((s) => s.openSettings)
  const closeSettings = useUi((s) => s.closeSettings)
  const active = useActiveWorkspace()
  const pluginItems = usePlugins((s) => s.items)
  const settingsValue = useSettings((s) => s.value)
  const pages = slotsOf(pluginItems, settingsValue, 'page', active?.id)
  return (
    <div className="flex shrink-0 flex-wrap gap-0.5 border-t border-line px-2 py-1.5">
      <IconBtn on={settingsOpen} tip={keyTip(t('shell.rail.settings'), 'settings')} onClick={() => (settingsOpen ? closeSettings() : openSettings())}>
        <Icon name="gear" />
      </IconBtn>
      {pages.map(({ plugin, slot }) => {
        const id = pageTab(plugin.manifest.id, slot.id)
        return (
          <IconBtn key={id} on={tab === id} tip={t('shell.rail.pluginPage', { page: slot.displayName, plugin: plugin.manifest.displayName })} onClick={() => setTab(tab === id ? 'agents' : id)}>
            {plugin.manifest.icon && plugin.manifest.icon in ICONS ? <Icon name={plugin.manifest.icon as IconName} /> : <SkillAvatar name={plugin.manifest.displayName} size={18} />}
          </IconBtn>
        )
      })}
      <span className="mr-1 ml-auto self-center">
        <AppMark size={20} />
      </span>
    </div>
  )
}

function IconBtn({ on, tip, onClick, children }: { on: boolean; tip: string; onClick: () => void; children: ReactNode }): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      data-tip={tip}
      aria-label={tip}
      aria-current={on ? 'page' : undefined}
      className={`grid h-8 w-8 shrink-0 place-items-center rounded-md ${on ? 'bg-panel-3 text-fg' : 'text-muted hover:bg-panel-2 hover:text-fg'}`}
    >
      {children}
    </button>
  )
}
