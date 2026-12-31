import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { connectorOn } from '@shared/connectors'
import { agentFolder, joinRoot, projectOf } from '@shared/projects'
import { agentKind, type Agent, type AgentMcpList, type AgentMcpStatus, type Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { contextView, formatTokens, statusView } from '../../status'
import { useAgents } from '../../store/agents'
import { useBoard } from '../../store/board'
import { openPane, useDock } from '../../store/dock'
import { useExternalAdapters } from '../../store/externalAdapters'
import { runSlot, slotsOf, usePlugins } from '../../store/plugins'
import { useCompactFor, useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { useUnread } from '../../store/unread'
import { Icon, type IconName } from '../Icon'
import { ICONS } from '../icons'
import { ConnectorLogo } from '../settings/ConnectorCatalog'
import { Switch } from '../settings/controls'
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

/** Cột thông tin phiên, khi khung bên đóng. */
export function InfoPanel({ ws }: { ws: Workspace }): React.JSX.Element {
  return (
    <aside className="flex h-full w-[264px] shrink-0 flex-col overflow-y-auto border-l border-line bg-bg px-2 py-3 text-[13px]">
      <InfoBody ws={ws} />
    </aside>
  )
}

/**
 * Cùng nội dung, thành thẻ nổi ở góc trên phải của lưới khi khung bên đang mở (như Claude Desktop): không đẩy ô nào, bấm ra
 * ngoài hoặc Esc thì đóng.
 */
export function InfoCard({ ws }: { ws: Workspace }): React.JSX.Element {
  const t = useT()
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (): void => useDock.getState().setInfoRaised(false)
    const onDown = (e: PointerEvent): void => {
      const at = e.target instanceof Element ? e.target : null
      // Hộp thoại / menu mở từ thẻ nằm ngoài nó trong DOM, nhưng thẻ vẫn còn ở dưới.
      if (at && !card.current?.contains(at) && !at.closest('[data-info-toggle]')) close()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || useUi.getState().modals) return
      e.preventDefault()
      e.stopPropagation()
      close()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    // Bấm vào trang web ở khung bên: trang đó là view riêng nên ở đây chỉ thấy mất focus.
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', close)
      close()
    }
  }, [])
  return (
    <div className="pointer-events-none absolute inset-y-0 right-2 z-20 flex w-[308px] max-w-[calc(100%-16px)] flex-col py-2">
      <div
        ref={card}
        role="group"
        aria-label={t('dock.info')}
        className="pointer-events-auto flex min-h-0 flex-col overflow-y-auto rounded-xl border border-line-2 bg-panel px-2 py-3 text-[13px] shadow-float transition-opacity duration-150 ease-out motion-reduce:transition-none starting:opacity-0"
      >
        <InfoBody ws={ws} />
      </div>
    </div>
  )
}

/** Thông tin phiên của agent đang chọn (không có agent thì chỉ các dòng của workspace). */
function InfoBody({ ws }: { ws: Workspace }): React.JSX.Element {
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
    <>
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
    </>
  )
}

function AgentRow({ wsId, agent }: { wsId: string; agent: Agent }): React.JSX.Element {
  // Vẽ lại khi đổi ngôn ngữ (statusView gọi thẳng t()).
  useT()
  const running = useAgents((s) => !!s.byWs[wsId]?.running[agent.id])
  const starting = useAgents((s) => !!s.byWs[wsId]?.starting[agent.id])
  const status = useBoard((s) => s.byWs[wsId]?.statuses.find((x) => x.agentId === agent.id))
  const failed = useAgents((s) => !!s.byWs[wsId]?.errors[agent.id])
  const unread = useUnread((s) => !!s.ids[agent.id])
  const view = statusView(running, starting, status, agentKind(agent), { unread, failed })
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
  const [open, setOpen] = useState(() => readSections()[id] ?? id === 'connectors')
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

/** Hỏi lại chừng này một lần khi còn máy chủ đang kết nối hoặc phiên sắp mở lại. */
const MCP_POLL_MS = 2000
/** Phiên vừa mở: connector claude.ai tới muộn hơn các máy chủ khác, hỏi lại trong chừng này. */
const MCP_FRESH_MS = 20_000

/** Danh sách của lần xem trước: chuyển agent / mở lại bảng thì hiện ngay, rồi thay bằng bản mới. */
const mcpCache = new Map<string, AgentMcpList>()

function useAgentMcp(wsId: string, agentId: string | undefined): { list: AgentMcpList | undefined; reload: () => void } {
  const run = useAgents((s) => (agentId ? s.byWs[wsId]?.running[agentId] : undefined))
  const [, redraw] = useState(0)
  const reload = useCallback((): void => {
    if (!agentId) return
    void window.stag.agent
      .mcpList(agentId)
      .then((l) => {
        if (JSON.stringify(mcpCache.get(agentId)) === JSON.stringify(l)) return
        mcpCache.set(agentId, l)
        redraw((n) => n + 1)
      })
      .catch((e) => console.warn('[mcp]', e))
  }, [agentId])
  // Phiên đóng / mở lại: hỏi lại từ đầu.
  useEffect(reload, [reload, run?.ptyId])
  const list = agentId ? mcpCache.get(agentId) : undefined
  const busy = !!list && (list.waiting || [...list.servers.map((x) => x.status), ...Object.values(list.own)].includes('pending'))
  useEffect(() => {
    const fresh = run ? Date.parse(run.startedAt) + MCP_FRESH_MS : 0
    if (!busy && Date.now() > fresh) return
    const timer = setInterval(() => {
      reload()
      if (!busy && Date.now() > fresh) clearInterval(timer)
    }, MCP_POLL_MS)
    return () => clearInterval(timer)
  }, [busy, reload, run])
  return { list, reload }
}

const MCP_STATUS = { pending: 'panel.info.mcp.pending', failed: 'panel.info.mcp.failed', needsAuth: 'panel.info.mcp.needsAuth', disabled: 'panel.info.mcp.disabled' } as const

/** "plugin:discord:discord" → "discord", "claude.ai Gmail" → "Gmail". */
const mcpLabel = (name: string): string => (name.startsWith('claude.ai ') ? name.slice(10) : name.startsWith('plugin:') ? name.slice(name.lastIndexOf(':') + 1) : name)

/**
 * Máy chủ MCP của agent đang chọn, tự hiện (không cần quét), mỗi dòng một công tắc cho riêng agent đó. Công tắc lưu ở cài đặt
 * của agent; phiên đang chạy tự mở lại khi agent rảnh. Không có agent: chỉ các connector của workspace, không có công tắc.
 */
function ConnectorsSection({ wsId, agent }: { wsId: string; agent: Agent | undefined }): React.JSX.Element {
  const t = useT()
  const settings = useSettings((s) => s.value)
  const openSettings = useUi((s) => s.openSettings)
  // Adapter ngoài không khai cách nhận cấu hình MCP thì main không đưa connector nào vào phiên.
  const noMcp = useExternalAdapters((s) => !!agent && agentKind(agent) === 'external' && !s.items.find((x) => x.manifest.id === agent.adapterId)?.manifest.mcpConfigFlag)
  const { list, reload } = useAgentMcp(wsId, agent?.id)
  const [error, setError] = useState<string | null>(null)
  const isOn = (key: string): boolean => connectorOn(settings, key, wsId, agent?.id)
  const rows: Array<{ key: string; label: string; tip: string; slug?: string; status?: AgentMcpStatus; own?: boolean }> = noMcp
    ? []
    : [
        ...settings.app.connectors.items
          .filter((c) => agent || isOn(c.id))
          .map((c) => ({ key: c.id, label: c.label || c.id, tip: c.label || c.id, slug: c.catalog?.slug, status: list?.own[c.id], own: true })),
        ...(list?.servers ?? []).map((s) => ({ key: s.key, label: mcpLabel(s.name), tip: s.name, slug: mcpLabel(s.name).toLowerCase(), status: s.status }))
      ]
  const flip = (key: string, on: boolean): void => {
    if (!agent) return
    setError(null)
    window.stag.agent
      .mcpSet(agent.id, key, on)
      .then(reload)
      .catch((e) => setError(String((e as Error).message ?? e)))
  }
  return (
    <Section
      id="connectors"
      title={t('panel.info.connectors')}
      side={rows.filter((r) => isOn(r.key)).length || undefined}
      action={
        <IconButton icon="gear" size="s" tip={t('panel.info.connectorSettings')} onClick={() => openSettings('connectors', agent ? { agentId: agent.id } : undefined)} className="opacity-0 group-hover/sec:opacity-100 focus-visible:opacity-100" />
      }
    >
      {rows.map((r) => {
        const on = isOn(r.key)
        const note = on && r.status && r.status !== 'connected' ? t(MCP_STATUS[r.status]) : null
        return (
          <div key={r.key} className="flex h-[30px] items-center gap-2.5 rounded-md px-2 hover:bg-panel-2">
            <span className={`grid w-4 shrink-0 place-items-center ${on ? '' : 'opacity-50'}`}>
              <ConnectorLogo slug={r.slug} name={r.label} size={18} />
            </span>
            {r.own ? (
              <button type="button" onClick={() => openSettings('connectors', { connector: r.key })} className={`min-w-0 truncate text-left hover:underline ${on ? '' : 'text-dim'}`} data-tip={r.tip}>
                {r.label}
              </button>
            ) : (
              <span className={`min-w-0 truncate ${on ? '' : 'text-dim'}`} data-tip={r.tip}>
                {r.label}
              </span>
            )}
            {note && <span className={`shrink-0 text-[11px] ${r.status === 'failed' || r.status === 'needsAuth' ? 'text-wait' : 'text-dim'}`}>{note}</span>}
            {agent && (
              <span className="ml-auto flex shrink-0">
                <Switch label={r.label} checked={on} onChange={(v) => flip(r.key, v)} />
              </span>
            )}
          </div>
        )
      })}
      {!rows.length && <div className="py-1 pl-[34px] text-[12px] text-dim">{agent && !noMcp && !list ? t('common.loading') : t('common.none')}</div>}
      {list?.waiting && <div className="px-2 pt-1 text-[11.5px] leading-snug text-dim">{t('panel.info.mcp.waiting')}</div>}
      {error && <div className="px-2 pt-1 text-[11.5px] leading-snug text-danger">{error}</div>}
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
