import { useRef, useState } from 'react'
import type { Workspace } from '@shared/types'
import { widgets } from '../../layout'
import { useAgents } from '../../store/agents'
import { usePlugins, widgetsOf } from '../../store/plugins'
import { useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { Icon, type IconName } from '../Icon'
import { IconButton } from '../shell/IconButton'
import { SkillAvatar } from '../settings/SkillsSection'
import { Popover } from './frame'
import { useT } from '../../i18n'

/** Đưa người dùng về tab Agents (đang ở Cài đặt / màn khác) trước khi làm gì với lưới ô. */
function showAgents(): void {
  const ui = useUi.getState()
  ui.closeSettings()
  ui.setTab('agents')
}

/**
 * Nút của lưới ô trên thanh tiêu đề (thay cho thanh công cụ nổi / menu chuột phải của canvas cũ): "+ Agent" kèm nút ▾
 * (terminal mới, widget plugin), Phát lệnh, và nút chỉ có icon đổi kiểu xếp (icon = kiểu đang dùng).
 */
export function GridControls({ ws }: { ws: Workspace }): React.JSX.Element {
  const t = useT()
  const mode = useAgents((s) => s.byWs[ws.id]?.layout.mode ?? 'main')
  const setMode = useAgents((s) => s.setMode)
  const setNewAgent = useUi((s) => s.setNewAgent)
  /** Phát lệnh / đổi kiểu xếp chỉ có nghĩa khi đang nhìn lưới ô (tab Agents, không mở Cài đặt). */
  const onGrid = useUi((s) => s.tab === 'agents' && s.settings === null)
  const [menu, setMenu] = useState(false)
  const moreRef = useRef<HTMLButtonElement>(null)
  const btn = 'no-drag inline-flex h-6 shrink-0 items-center rounded-md text-[12px] text-muted hover:bg-panel-3 hover:text-fg'

  return (
    <div className="flex items-center gap-0.5">
      <div className="flex items-center">
        <button
          type="button"
          data-tip={t('canvas.addAgentTip')}
          aria-label={t('canvas.addAgentTip')}
          onClick={() => {
            showAgents()
            setNewAgent({ wsId: ws.id })
          }}
          className={`${btn} gap-1 rounded-r-none pr-1.5 pl-1.5`}
        >
          <Icon name="plus" size="s" />
          {t('canvas.addAgent')}
        </button>
        <button
          ref={moreRef}
          type="button"
          data-tip={t('canvas.addMoreTip')}
          aria-label={t('canvas.addMoreTip')}
          aria-expanded={menu}
          onClick={() => setMenu((v) => !v)}
          className={`${btn} w-4 justify-center rounded-l-none ${menu ? 'bg-panel-3 text-fg' : ''}`}
        >
          <Icon name="cd" size={12} />
        </button>
      </div>
      {onGrid && (
        <>
          <IconButton icon="cast" tip={t('canvas.broadcastTip')} onClick={() => useUi.getState().setBroadcast(ws.id)} />
          <span className="mx-1 h-4 w-px bg-line-2" />
          <IconButton
            icon={mode === 'main' ? 'lpanel' : 'lgrid'}
            tip={mode === 'main' ? t('canvas.layoutMainTip') : t('canvas.layoutEvenTip')}
            onClick={() => {
              showAgents()
              setMode(ws.id)
            }}
          />
        </>
      )}
      {menu && <AddMenu ws={ws} anchor={moreRef.current} onClose={() => setMenu(false)} />}
    </div>
  )
}

function MenuRow({ icon, label, hint, onClick }: { icon: IconName; label: string; hint?: string; onClick: () => void }): React.JSX.Element {
  return (
    <button type="button" role="menuitem" onClick={onClick} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left whitespace-nowrap hover:bg-panel-3">
      <Icon name={icon} size="s" className="text-muted" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="shrink-0 text-[12px] text-dim">{hint}</span>}
    </button>
  )
}

/** Menu ▾ cạnh "+ Agent": agent mới, terminal mới, widget của plugin (ô mới vào cuối lưới; widget đã mở thì tới ô đó). */
function AddMenu({ ws, anchor, onClose }: { ws: Workspace; anchor: HTMLElement | null; onClose: () => void }): React.JSX.Element {
  const t = useT()
  const items = usePlugins((s) => s.items)
  const settings = useSettings((s) => s.value)
  const openWidget = useAgents((s) => s.openWidget)
  const layout = useAgents((s) => s.byWs[ws.id]?.layout)
  const shown = layout ? widgets(layout) : []
  const setNewAgent = useUi((s) => s.setNewAgent)
  const list = widgetsOf(items, settings, ws.id)
  const run = (fn: () => void) => () => {
    onClose()
    showAgents()
    fn()
  }

  return (
    <Popover anchor={anchor} onClose={onClose}>
      <div className="w-64 overflow-hidden rounded-lg border border-line-2 bg-pop p-1 text-[13px] shadow-pop" role="menu">
        <MenuRow icon="plus" label={t('canvas.newAgent')} hint="Ctrl+Shift+N" onClick={run(() => setNewAgent({ wsId: ws.id }))} />
        <MenuRow icon="term" label={t('canvas.newTerminal')} onClick={run(() => setNewAgent({ wsId: ws.id, kind: 'terminal' }))} />
        <div className="my-1 border-t border-line-2" />
        <div className="px-2.5 pt-1 pb-0.5 text-[11px] font-semibold tracking-wide text-dim uppercase">{t('canvas.widgets')}</div>
        {list.length ? (
          list.map(({ id, plugin, slot }) => (
            <button
              key={id}
              type="button"
              role="menuitem"
              data-widget={id}
              onClick={run(() => openWidget(ws.id, id))}
              data-tip={shown.includes(id) ? t('canvas.widgetOpenTip') : t('canvas.widgetPlaceTip')}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-panel-3"
            >
              <SkillAvatar name={plugin.manifest.displayName} size={16} />
              <span className="min-w-0 flex-1 truncate">
                {plugin.manifest.displayName} · {slot.displayName}
              </span>
              {shown.includes(id) && <span className="shrink-0 text-[11px] text-dim">{t('canvas.widgetOpen')}</span>}
            </button>
          ))
        ) : (
          <div className="px-2.5 py-1.5 text-[12px] text-dim">{t('canvas.noWidgets')}</div>
        )}
      </div>
    </Popover>
  )
}
