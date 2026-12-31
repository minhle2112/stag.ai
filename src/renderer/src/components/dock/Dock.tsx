import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { sideId } from '@shared/chat'
import { CHUNG } from '@shared/projects'
import { agentKind, type BrowserTab, type Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { useAgents } from '../../store/agents'
import { useBrowser } from '../../store/browser'
import { useChat } from '../../store/chat'
import { halfOf, openType, panelsOf, paneType, sideOf, useDock, type PanelView, type Side } from '../../store/dock'
import { useKeyLabel } from '../../store/hotkeys'
import { BrowserPane } from '../BrowserPane'
import { ComputerPane } from '../computer/ComputerPane'
import { Icon } from '../Icon'
import { isBlankTab } from '../NewTabPanel'
import { ChangesPane } from './ChangesPane'
import { FilesPane } from './FilesPane'
import { PANE_TYPES } from './paneTypes'
import { SidePane } from './SidePane'
import { TabStrip, usePaneTypes, type TabFace, type TabView } from './TabStrip'
import { TerminalPane } from './TerminalPane'

function webLabel(tab: BrowserTab, blank: string): string {
  if (tab.title) return tab.title
  try {
    const u = new URL(tab.url)
    return u.protocol === 'about:' ? blank : u.host
  } catch {
    return blank
  }
}

/** Một khung như đang hiện: khung bên, hoặc khung của cửa sổ riêng. */
export function usePanel(wsId: string | undefined, id: string): PanelView {
  const key = wsId ?? ''
  const dock = useDock((s) => s.byWs[key])
  const web = useBrowser((s) => s.byWs[key])
  const agents = useAgents(useShallow((s) => s.byWs[key]?.agents.map((a) => a.id)))
  const terms = useAgents(useShallow((s) => (s.byWs[key]?.agents ?? []).filter((a) => agentKind(a) === 'terminal').map((a) => a.id)))
  return useMemo(() => panelsOf(dock, web?.tabs ?? [], terms, agents, web?.activeTabId ?? null).find((p) => p.id === id) ?? { id, keys: [], active: null }, [id, dock, web, terms, agents])
}

/** Icon, tên và lời nhắc của một tab. */
export function useTabView(ws: Workspace | undefined): (key: string) => TabView {
  const t = useT()
  const wsId = ws?.id ?? ''
  const files = useDock((s) => s.byWs[wsId]?.files)
  const web = useBrowser((s) => s.byWs[wsId])
  const agents = useAgents((s) => s.byWs[wsId]?.agents)
  /** Side chat đang trả lời: tab của nó quay vòng tròn. */
  const answering = useChat(useShallow((s) => (agents ?? []).map((a) => sideId(a.id)).filter((id) => /^(busy|starting)$/.test(s.byAgent[id]?.state.phase ?? ''))))

  return (key) => {
    const type = paneType(key)
    if (type === 'side') {
      const name = agents?.find((a) => sideId(a.id) === key)?.name ?? ''
      return { key, icon: 'chat', label: t('dock.side.tab', { name }), tip: t('dock.side.tip', { name }), busy: answering.includes(key) }
    }
    const spec = PANE_TYPES.find((p) => p.type === type) ?? PANE_TYPES[0]
    const base: TabView = { key, icon: spec.icon, label: t(spec.label) }
    if (type === 'web') {
      const tab = web?.tabs.find((x) => `web:${x.id}` === key)
      if (!tab) return base
      const agent = tab.owner.kind === 'agent' ? tab.owner.agentName : null
      return {
        ...base,
        label: webLabel(tab, t('browser.tab.new')),
        tip: `${webLabel(tab, t('browser.tab.new'))}${isBlankTab(tab) ? '' : `\n${tab.url}`}${agent ? `\n${t('browser.tab.drivenBy', { name: agent })}` : ''}`,
        busy: (tab.loading || !!tab.dev) && !tab.dev?.error,
        driven: !!agent
      }
    }
    if (type === 'files') {
      const tab = files?.[key]
      const face = (side: Side): TabFace => {
        const rel = halfOf(tab, side)?.rel
        return rel ? { icon: 'file', label: rel.split('/').pop()!, tip: rel } : { icon: spec.icon, label: tab?.split ? t('dock.pickFile') : base.label }
      }
      if (!tab?.split) return { ...base, ...face(0), file: !!tab?.rel, preview: tab?.preview }
      const halves = [face(0), face(1)] as const
      return { ...base, icon: 'sr', label: halves.map((h) => h.label).join(' | '), halves, side: sideOf(tab), flip: !!tab.flip }
    }
    if (type === 'term') {
      const a = agents?.find((x) => `term:${x.id}` === key)
      const folder = ws?.projects?.find((p) => p.id === a?.projectId)?.folder
      return { ...base, label: a?.name ?? base.label, tip: folder ? `${a?.name}\n${folder}` : undefined }
    }
    return base
  }
}

export interface DockPanelProps {
  ws: Workspace
  view: PanelView
  /** Khung đang trượt ra hoặc cửa sổ đang đóng: hết tab cũng không hiện danh sách loại tab. */
  leaving: boolean
  /** Chỗ chừa cho nút ở hai góc cửa sổ. */
  padLeft: number
  padRight: number
  /** Nút cuối hàng tab. */
  children: React.ReactNode
}

/** Một khung: hàng tab (Thay đổi, trang web, file, terminal, Máy tính) và nội dung tab đang xem. */
export function DockPanel({ ws, view, leaving, padLeft, padRight, children }: DockPanelProps): React.JSX.Element {
  const wsId = ws.id
  const viewOf = useTabView(ws)
  const agents = useAgents((s) => s.byWs[wsId]?.agents)
  const place = useAgents((s) => s.byWs[wsId]?.place ?? CHUNG)
  // Files và Thay đổi theo chỗ đang xem: thư mục của project, hoặc cả workspace.
  const base = ws.projects?.find((p) => p.id === place)?.folder ?? ''
  const { active } = view
  const type = active ? paneType(active) : null
  const side = type === 'side' ? agents?.find((a) => sideId(a.id) === active) : undefined
  const term = type === 'term' ? agents?.find((a) => `term:${a.id}` === active) : undefined

  return (
    <>
      <TabStrip wsId={wsId} tabs={view.keys.map(viewOf)} active={active} padLeft={padLeft} padRight={padRight}>
        {view.keys.length > 0 && children}
      </TabStrip>
      <div className="min-h-0 flex-1 overflow-clip">
        {active === null && !leaving && <Launcher wsId={wsId} />}
        {type === 'changes' && <ChangesPane key={`${wsId}:${base}`} ws={ws} base={base} />}
        {type === 'files' && <FilesPane key={`${active}:${base}`} ws={ws} tabKey={active!} base={base} />}
        {type === 'web' && <BrowserPane key={wsId} workspace={ws} tabId={active!.slice(4)} />}
        {type === 'computer' && <ComputerPane workspace={ws} />}
        {side && <SidePane key={side.id} ws={ws} agent={side} />}
        {term && <TerminalPane key={term.id} ws={ws} agent={term} />}
      </div>
    </>
  )
}

/** Khung bên chưa có tab nào: danh sách các loại kèm phím tắt, như Claude Desktop. */
function Launcher({ wsId }: { wsId: string }): React.JSX.Element {
  const t = useT()
  const label = useKeyLabel()
  const types = usePaneTypes(wsId)
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="flex w-[260px] max-w-full flex-col gap-1">
        {types.map((p) => (
          <button key={p.type} type="button" onClick={() => void openType(wsId, p.type)} className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] text-fg hover:bg-panel-2">
            <Icon name={p.icon} />
            <span className="flex-1">{t(p.label)}</span>
            <span className="text-[12px] text-dim">{p.hotkey && label(p.hotkey)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
