import { useT } from '../i18n'
import { Icon, type IconName } from './Icon'
import { ICONS } from './icons'
import { usePlugins, usePluginToast, runSlot, slotsOf } from '../store/plugins'
import { useSettings } from '../store/settings'
import { useActiveWorkspace } from '../store/workspaces'

/** Mục plugin ở thanh bên (slot `sidebar`), theo workspace đang xem. */
export function SidebarPluginLinks(): React.JSX.Element | null {
  const items = usePlugins((s) => s.items)
  const settings = useSettings((s) => s.value)
  const ws = useActiveWorkspace()
  const slots = slotsOf(items, settings, 'sidebar', ws?.id)
  if (!slots.length) return null
  return (
    <div className="shrink-0 border-t border-line px-2 py-2">
      {slots.map(({ plugin, slot }) => (
        <button
          key={`${plugin.manifest.id}:${slot.id}`}
          onClick={() => void runSlot(plugin, slot, ws?.id)}
          data-tip={`${plugin.manifest.displayName} (plugin)`}
          className="flex h-[30px] w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-muted hover:bg-panel-2 hover:text-fg"
        >
          <span className="flex shrink-0 text-dim">
            <Icon name={plugin.manifest.icon && plugin.manifest.icon in ICONS ? (plugin.manifest.icon as IconName) : 'plug'} size="s" />
          </span>
          <span className="min-w-0 truncate">{slot.displayName}</span>
        </button>
      ))}
    </div>
  )
}

/** Nút plugin trên thanh trên cùng (slot `globalToolbarButton`). */
export function ToolbarPluginButtons(): React.JSX.Element {
  const items = usePlugins((s) => s.items)
  const settings = useSettings((s) => s.value)
  const ws = useActiveWorkspace()
  return (
    <>
      {slotsOf(items, settings, 'globalToolbarButton', ws?.id).map(({ plugin, slot }) => (
        <button
          key={`${plugin.manifest.id}:${slot.id}`}
          onClick={() => void runSlot(plugin, slot, ws?.id)}
          data-tip={`${plugin.manifest.displayName} (plugin)`}
          className="no-drag h-6 shrink-0 rounded-md px-2 text-[12px] whitespace-nowrap text-muted hover:bg-panel-3 hover:text-fg"
        >
          {slot.displayName}
        </button>
      ))}
    </>
  )
}

/** Lời nhắn của plugin ở góc dưới bên trái (kết quả bấm nút). */
export function PluginToast(): React.JSX.Element | null {
  const { text, bad, hide } = usePluginToast()
  const t = useT()
  if (!text) return null
  return (
    <div
      role="status"
      className={`fixed bottom-9 left-14 z-30 max-w-md rounded-lg border px-4 py-2.5 text-[12.5px] shadow-xl ${bad ? 'border-danger/40 bg-danger-soft text-danger' : 'border-line-2 bg-panel-2 text-fg'}`}
    >
      <div className="flex items-start gap-3">
        <span className="min-w-0 flex-1 whitespace-pre-wrap">{text}</span>
        <button onClick={hide} className="shrink-0 text-muted hover:text-fg" aria-label={t('common.close')}>
          ×
        </button>
      </div>
    </div>
  )
}
