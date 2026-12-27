import type { ReactNode } from 'react'
import type { PlainKey } from '@shared/i18n'
import { useT } from '../../i18n'
import { pageTab, slotsOf, usePlugins } from '../../store/plugins'
import { useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { startNewWorkspace } from '../../store/workspaceFlow'
import { useActiveWorkspace } from '../../store/workspaces'
import { Icon, type IconName } from '../Icon'
import { ICONS } from '../icons'
import { SkillAvatar } from '../settings/SkillsSection'

interface NavEntry {
  id: string
  icon: IconName
  label: PlainKey
  tip: PlainKey
  on: boolean
  go: () => void
}

/** Bốn mục đầu cột trái: Mới (tạo agent), Tìm kiếm, Sản phẩm, Vault. */
function useNav(): NavEntry[] {
  const tab = useUi((s) => (s.settings === null ? s.tab : null))
  const wsId = useActiveWorkspace()?.id
  // Bấm lại mục đang mở = về màn hình agent (không còn nút riêng cho màn hình đó).
  const view = (id: 'artifacts' | 'vault'): Pick<NavEntry, 'on' | 'go'> => ({ on: tab === id, go: () => useUi.getState().setTab(tab === id ? 'agents' : id) })
  return [
    {
      id: 'new',
      icon: 'plus',
      label: 'shell.nav.new',
      tip: 'shell.nav.newTip',
      on: false,
      go: () => {
        // Chưa có workspace nào thì việc đầu tiên là tạo workspace.
        if (!wsId) return void startNewWorkspace()
        useUi.getState().setTab('agents')
        useUi.getState().setNewAgent({ wsId })
      }
    },
    { id: 'search', icon: 'search', label: 'shell.nav.search', tip: 'shell.nav.searchTip', on: false, go: () => useUi.getState().setPalette(true) },
    { id: 'artifacts', icon: 'fdiff', label: 'shell.nav.artifacts', tip: 'shell.rail.artifacts', ...view('artifacts') },
    { id: 'vault', icon: 'vault', label: 'shell.nav.vault', tip: 'shell.rail.vault', ...view('vault') }
  ]
}

/** Các mục đầu thanh bên: icon + chữ. */
export function SideNav(): React.JSX.Element {
  const t = useT()
  return (
    <nav aria-label={t('shell.nav.label')} className="flex shrink-0 flex-col gap-0.5 pt-2 pr-2.5 pl-2">
      {useNav().map((n) => (
        <button
          key={n.id}
          type="button"
          onClick={n.go}
          data-tip={t(n.tip)}
          data-tip-side="right"
          aria-current={n.on ? 'page' : undefined}
          className={`flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-fg ${n.on ? 'bg-panel-3' : 'hover:bg-panel-2'}`}
        >
          <Icon name={n.icon} size={18} className="-mx-px" />
          <span className="min-w-0 truncate">{t(n.label)}</span>
        </button>
      ))}
    </nav>
  )
}

/** Hàng icon nhỏ ở đáy: Cài đặt, trang plugin, Nhật ký & bộ nhớ. */
export function SideFoot(): React.JSX.Element {
  const t = useT()
  const tab = useUi((s) => (s.settings === null ? s.tab : null))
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
      <IconBtn on={settingsOpen} tip={t('shell.rail.settings')} onClick={() => (settingsOpen ? closeSettings() : openSettings())}>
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
      <IconBtn on={tab === 'log'} tip={t('shell.rail.log')} onClick={() => setTab(tab === 'log' ? 'agents' : 'log')}>
        <Icon name="brain" />
      </IconBtn>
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
