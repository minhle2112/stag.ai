import { useState, type ReactNode } from 'react'
import { effectiveConnectors } from '@shared/connectors'
import { agentFolder, joinRoot, projectOf } from '@shared/projects'
import { agentKind, type Agent, type Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { contextView, formatTokens, statusView } from '../../status'
import { useAgents } from '../../store/agents'
import { useBoard } from '../../store/board'
import { openPane } from '../../store/dock'
import { useExternalAdapters } from '../../store/externalAdapters'
import { runSlot, slotsOf, usePlugins } from '../../store/plugins'
import { useCompactFor, useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { Icon, type IconName } from '../Icon'
import { ICONS } from '../icons'
import { IconButton } from '../shell/IconButton'
import { useChanges } from './changes'

const BRANCH_POLL_MS = 15_000

/** Agent đang chọn trên lưới; ô widget, terminal hoặc không ô nào → undefined. */
export function useFocusedAgent(wsId: string): Agent | undefined {
  return useAgents((s) => {
    const w = s.byWs[wsId]
    const a = w?.focused ? w.agents.find((x) => x.id === w.focused) : undefined
    return a && agentKind(a) !== 'terminal' ? a : undefined
  })
}

/** Cột thông tin phiên của agent đang chọn (không có agent thì chỉ các dòng của workspace). */
export function InfoPanel({ ws }: { ws: Workspace }): React.JSX.Element {
  const t = useT()
  const agent = useFocusedAgent(ws.id)
  const place = useAgents((s) => s.byWs[ws.id]?.place)
  const at = agent ?? { projectId: place }
  const folder = agentFolder(ws, at)
  const path = joinRoot(ws.path, folder)
  const { data } = useChanges(ws.id, folder, BRANCH_POLL_MS)

  /** Mở note bộ nhớ của agent; agent mới chưa có note thì mở vault. */
  const openMemory = async (): Promise<void> => {
    const ui = useUi.getState()
    if (!agent) return ui.setTab('vault')
    const rel = `60 Agents/${agent.name}.md`
    const text = await window.stag.vault.read(ws.vaultPath, rel).catch(() => null)
    if (text === null) ui.setTab('vault')
    else ui.openInVault(ws.id, rel)
  }

  return (
    <aside className="flex h-full w-[264px] shrink-0 flex-col overflow-y-auto border-l border-line bg-bg px-2 py-3 text-[13px]">
      {agent && <AgentRow wsId={ws.id} agent={agent} />}
      <h3 className="px-2 pb-1 text-[12px] text-dim">{t('panel.info.environment')}</h3>
      <Row icon="laptop">{t('panel.info.local')}</Row>
      <Row icon="folder" tip={path} onClick={() => void window.stag.openFolder(path)}>
        <span className="max-w-[60%] shrink-0 truncate">{projectOf(ws, at)?.name ?? ws.name}</span>
        <span className="shrink-0 text-dim">&nbsp;·&nbsp;</span>
        {/* rtl ở khung ngoài để dấu … nằm ở đầu: đoạn cuối của đường dẫn mới là phần cần đọc. */}
        <span dir="rtl" className="min-w-0 truncate text-dim">
          <bdi dir="ltr">{path}</bdi>
        </span>
      </Row>
      {data?.status === 'ok' && (
        <Row icon="branch" tip={data.branch ?? undefined} onClick={() => openPane(ws.id, 'changes')}>
          <span className="truncate">{data.branch ?? 'HEAD'}</span>
        </Row>
      )}
      <Row icon="brain" onClick={() => void openMemory()}>
        {t('panel.info.memory')}
      </Row>
      <div className="mx-2 my-2.5 h-px shrink-0 bg-line" />
      {agent && <ContextSection wsId={ws.id} agent={agent} />}
      <ConnectorsSection wsId={ws.id} agent={agent} />
      <PluginsSection wsId={ws.id} />
    </aside>
  )
}

function AgentRow({ wsId, agent }: { wsId: string; agent: Agent }): React.JSX.Element {
  // Vẽ lại khi đổi ngôn ngữ (statusView gọi thẳng t()).
  useT()
  const running = useAgents((s) => !!s.byWs[wsId]?.running[agent.id])
  const starting = useAgents((s) => !!s.byWs[wsId]?.starting[agent.id])
  const status = useBoard((s) => s.byWs[wsId]?.statuses.find((x) => x.agentId === agent.id))
  const view = statusView(running, starting, status, agentKind(agent))
  return (
    <div className="flex items-center gap-2.5 px-2 pb-3">
      <span className="grid w-4 shrink-0 place-items-center">
        <span className={`sdot ${view.mark}`} role="img" aria-label={view.label} data-tip={view.label} />
      </span>
      <b className="min-w-0 truncate font-semibold" data-tip={agent.role || undefined}>
        {agent.name}
      </b>
    </div>
  )
}

const ROW = 'flex h-[30px] w-full shrink-0 items-center gap-2.5 rounded-md px-2 text-left'

function Row({ icon, tip, onClick, children }: { icon: IconName; tip?: string; onClick?: () => void; children: ReactNode }): React.JSX.Element {
  const inner = (
    <>
      <Icon name={icon} className="text-muted" />
      <span className="flex min-w-0 flex-1 items-center">{children}</span>
    </>
  )
  if (!onClick)
    return (
      <div className={ROW} data-tip={tip}>
        {inner}
      </div>
    )
  return (
    <button type="button" className={`${ROW} hover:bg-panel-2`} data-tip={tip} onClick={onClick}>
      {inner}
    </button>
  )
}

const SECTIONS_KEY = 'stag.info.open'

function readSections(): Record<string, boolean> {
  try {
    return (JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? 'null') as Record<string, boolean> | null) ?? {}
  } catch {
    return {}
  }
}

/** Mục gập được, nhớ đóng / mở giữa các lần chạy. `side` = chữ ngắn bên phải, `action` = nút hiện khi rê chuột. */
function Section({ id, title, side, action, children }: { id: string; title: string; side?: ReactNode; action?: ReactNode; children: ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState(() => !!readSections()[id])
  const toggle = (): void => {
    setOpen(!open)
    try {
      localStorage.setItem(SECTIONS_KEY, JSON.stringify({ ...readSections(), [id]: !open }))
    } catch {
      // Không lưu được thì lần sau về mặc định.
    }
  }
  return (
    <section className="shrink-0">
      <div className="group/sec flex items-center rounded-md pr-1 hover:bg-panel-2">
        <button type="button" onClick={toggle} aria-expanded={open} className="flex h-[30px] min-w-0 flex-1 items-center gap-2.5 px-2 text-left">
          <span className="grid w-4 shrink-0 place-items-center text-dim">
            <Icon name={open ? 'cd' : 'cr'} size="s" />
          </span>
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {side !== undefined && <span className="shrink-0 pr-1 text-[12px] text-dim">{side}</span>}
        </button>
        {action}
      </div>
      {open && <div className="pb-2">{children}</div>}
    </section>
  )
}

function ContextSection({ wsId, agent }: { wsId: string; agent: Agent }): React.JSX.Element {
  const t = useT()
  const running = useAgents((s) => !!s.byWs[wsId]?.running[agent.id])
  const status = useBoard((s) => s.byWs[wsId]?.statuses.find((x) => x.agentId === agent.id))
  const compact = useCompactFor(agent.id)
  // Phiên đã dừng thì số đo cũ không còn nghĩa (giống CtxMeter ở tiêu đề ô).
  const v = running ? contextView(status, compact) : null
  const c = v ? status?.context : undefined
  const pct = c?.size ? Math.min(100, (c.used / c.size) * 100) : null
  return (
    <Section id="context" title={t('panel.info.context')} side={v?.text}>
      <div className="flex flex-col gap-2 pt-1 pr-2 pl-[34px] text-[12px] text-muted">
        {c && (
          <div className="flex flex-col gap-1.5" data-tip={v?.title}>
            <span className="font-mono">
              {formatTokens(c.used)}
              {c.size ? <span className="text-dim"> / {formatTokens(c.size)}</span> : null}
            </span>
            {pct !== null && (
              <span className="h-[3px] overflow-hidden rounded-sm bg-panel-3">
                <i className={`block h-full ${v?.tone === 'full' ? 'bg-danger' : v?.tone === 'warn' ? 'bg-wait' : 'bg-neutral'}`} style={{ width: `${pct}%` }} />
              </span>
            )}
          </div>
        )}
        {agentKind(agent) === 'claude' && (
          <div className="flex justify-between gap-2">
            <span>{t('panel.info.compact')}</span>
            <span className="font-mono">{compact ? formatTokens(compact) : t('common.default')}</span>
          </div>
        )}
      </div>
    </Section>
  )
}

function ConnectorsSection({ wsId, agent }: { wsId: string; agent: Agent | undefined }): React.JSX.Element {
  const t = useT()
  const settings = useSettings((s) => s.value)
  const openSettings = useUi((s) => s.openSettings)
  // Adapter ngoài không khai cách nhận cấu hình MCP thì main không đưa connector nào vào phiên.
  const noMcp = useExternalAdapters((s) => !!agent && agentKind(agent) === 'external' && !s.items.find((x) => x.manifest.id === agent.adapterId)?.manifest.mcpConfigFlag)
  const servers = noMcp ? [] : effectiveConnectors(settings, wsId, agent?.id).servers
  return (
    <Section
      id="connectors"
      title={t('panel.info.connectors')}
      side={servers.length || undefined}
      action={
        <IconButton icon="gear" size="s" tip={t('panel.info.connectorSettings')} onClick={() => openSettings('connectors')} className="opacity-0 group-hover/sec:opacity-100 focus-visible:opacity-100" />
      }
    >
      {servers.map((c) => (
        <Row key={c.id} icon="conn" onClick={() => openSettings('connectors', { connector: c.id })}>
          <span className="truncate text-muted">{c.label || c.id}</span>
        </Row>
      ))}
      {!servers.length && <div className="py-1 pl-[34px] text-[12px] text-dim">{t('common.none')}</div>}
    </Section>
  )
}

/** Nút plugin (slot `globalToolbarButton`), trước đây nằm trên thanh tiêu đề. */
function PluginsSection({ wsId }: { wsId: string }): React.JSX.Element | null {
  const t = useT()
  const items = usePlugins((s) => s.items)
  const settings = useSettings((s) => s.value)
  const slots = slotsOf(items, settings, 'globalToolbarButton', wsId)
  if (!slots.length) return null
  return (
    <Section id="plugins" title={t('panel.info.plugins')} side={slots.length}>
      {slots.map(({ plugin, slot }) => {
        const icon = plugin.manifest.icon
        return (
          <Row key={`${plugin.manifest.id}:${slot.id}`} icon={icon && icon in ICONS ? (icon as IconName) : 'plug'} tip={plugin.manifest.displayName} onClick={() => void runSlot(plugin, slot, wsId)}>
            <span className="truncate text-muted">{slot.displayName}</span>
          </Row>
        )
      })}
    </Section>
  )
}
