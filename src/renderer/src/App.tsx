import { useEffect, useState } from 'react'
import { AgentGrid } from './components/AgentGrid'
import { BrowserAskDialog } from './components/BrowserPane'
import { Stage } from './components/dock/Stage'
import { useInfo } from './components/dock/dockWidth'
import { InfoCard, InfoPanel } from './components/dock/InfoPanel'
import { chordOf, type HotkeyId } from '@shared/hotkeys'
import { agentKind } from '@shared/types'
import { BroadcastDialog } from './components/BroadcastDialog'
import { CreateAgentDialog } from './components/CreateAgentDialog'
import { TrustDialog, useTrustAsk } from './components/TrustDialog'
import { LogView } from './components/LogView'
import { ScopeAskDialog } from './components/ScopeAskDialog'
import { AgentRequestDialog } from './components/AgentRequestDialog'
import { ApprovalToast } from './components/ApprovalToast'
import { CredentialToast } from './components/CredentialToast'
import { PluginToast } from './components/PluginSlots'
import { PluginFrame } from './components/PluginFrame'
import { SettingsPage } from './components/settings/SettingsPage'
import { Sidebar } from './components/Sidebar'
import { VaultView } from './components/VaultView'
import { VoiceHotkeys } from './components/VoicePanel'
import { CommandPalette } from './components/shell/CommandPalette'
import { StatusBar } from './components/shell/StatusBar'
import { WindowCorner } from './components/shell/TitleBar'
import { DropHint } from './components/dock/DropHint'
import { TopControls } from './components/shell/TopControls'
import { useSlide } from './components/shell/useSlide'
import { Tooltips } from './components/shell/Tooltips'
import { WorkspaceFlowDialogs } from './components/shell/WorkspaceFlowDialogs'
import { CreateProjectDialog } from './components/projects/CreateProjectDialog'
import { DeleteProjectDialog } from './components/projects/DeleteProjectDialog'
import { openAgent, useAgents } from './store/agents'
import { hotkeyOf } from './store/hotkeys'
import { goNav, startNavHistory } from './store/nav'
import { pageTab, slotsOf, usePlugins } from './store/plugins'
import { useSettings } from './store/settings'
import { startNewWorkspace } from './store/workspaceFlow'
import { setTerminalFontSize } from './terminals'
import { startThemeBus } from './store/theme'
import { startComputerBus } from './store/computer'
import { startUnread } from './store/unread'
import { CliWindowPicker } from './components/computer/WindowPicker'
import { closePane, dockNow, paneType, popIn, toggleExpand, toggleType, useDock, wantFocus, type PaneType } from './store/dock'
import { onMainAsk } from './paneWindow'
import { deliver, shareFocused, type Picked } from './components/ask/deliver'
import { useSidebarOpen, useUi, type MainTab, type SettingsFocus, type SettingsSection } from './store/ui'
import { useActiveWorkspace, useWorkspaces } from './store/workspaces'
import { useT } from './i18n'
import { startZoom } from './zoom'
import { NewSessionDialog } from './components/NewSessionDialog'
import { ZoomHud } from './components/shell/ZoomHud'

/** Phím tắt mở màn hình. */
const VIEWS: Partial<Record<HotkeyId, MainTab>> = { viewAgents: 'agents', viewVault: 'vault', viewLog: 'log' }

/** Phím tắt của khung bên (kiểu Claude Desktop): bấm lại khi đang xem đúng tab đó thì đóng khung. */
const PANES: Partial<Record<HotkeyId, PaneType>> = { changes: 'changes', web: 'web', files: 'files', terminal: 'term' }

/** Sang workspace kế tiếp (1) / trước đó (-1) theo thứ tự ở menu workspace, đi vòng. Đang mở hộp thoại thì thôi. */
function stepWorkspace(step: 1 | -1): void {
  const { items, activeId, setActive } = useWorkspaces.getState()
  if (items.length < 2 || useUi.getState().modals > 0) return
  const i = items.findIndex((w) => w.id === activeId)
  setActive(items[(i + step + items.length) % items.length].id)
}

export function App(): React.JSX.Element {
  const t = useT()
  const tab = useUi((s) => s.tab)
  const { items, loaded, load } = useWorkspaces()
  const active = useActiveWorkspace()
  // Lưới agent của workspace đã mở được giữ sống khi chuyển workspace/tab.
  const [visited, setVisited] = useState<string[]>([])
  const settingsOpen = useUi((s) => s.settings !== null)
  const sidebarOpen = useSidebarOpen()
  const info = useInfo()
  const terminalFontSize = useSettings((s) => s.value.app.general.terminalFontSize)
  const settingsValue = useSettings((s) => s.value)
  const pluginItems = usePlugins((s) => s.items)
  // Trang riêng của plugin (slot page) đang chạy và bật cho workspace này: một mục ở cột trái.
  const pages = slotsOf(pluginItems, settingsValue, 'page', active?.id)
  const page = tab.startsWith('plugin:') ? pages.find((x) => pageTab(x.plugin.manifest.id, x.slot.id) === tab) : undefined

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => startZoom(), [])
  useEffect(() => startThemeBus(), [])
  useEffect(() => startComputerBus(), [])
  useEffect(() => startNavHistory(), [])
  useEffect(() => startUnread(), [])

  // Lùi / tiến: phím tắt (Alt+← / → trong terminal và ô nhập là phím của chúng) và hai nút cạnh của chuột.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const id = hotkeyOf(e)
      if (id !== 'back' && id !== 'forward') return
      if ((document.activeElement as HTMLElement | null)?.closest?.('.xterm, .cm-editor')) {
        if (e.altKey && !e.ctrlKey) return
        e.stopPropagation()
      }
      e.preventDefault()
      goNav(id === 'back' ? -1 : 1)
    }
    const onMouse = (e: MouseEvent): void => {
      if (e.button !== 3 && e.button !== 4) return
      e.preventDefault()
      goNav(e.button === 3 ? -1 : 1)
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mouseup', onMouse)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mouseup', onMouse)
    }
  }, [])

  useEffect(() => setTerminalFontSize(terminalFontSize), [terminalFontSize])

  // Bấm thông báo Windows của một agent → mở đúng agent đó.
  useEffect(
    () =>
      window.stag.onRevealAgent((wsId, agentId) => {
        useUi.getState().closeSettings()
        openAgent(wsId, agentId)
      }),
    []
  )

  // Việc các cửa sổ riêng nhờ làm, và cửa sổ riêng vừa đóng (kể cả khi nó hỏng giữa chừng): tab của nó về khung bên.
  useEffect(() => {
    onMainAsk(async (ask) => {
      const ui = useUi.getState()
      if (ask.type === 'deliver') {
        // Cửa sổ chính vừa nạp lại thì chỉ mới có agent của workspace đang xem.
        if (!useAgents.getState().byWs[ask.wsId]) await useAgents.getState().load(ask.wsId)
        const ws = useWorkspaces.getState().items.find((w) => w.id === ask.wsId)
        const agent = useAgents.getState().byWs[ask.wsId]?.agents.find((a) => a.id === ask.agentId)
        return ws && agent ? deliver(ws, agent, ...(ask.args as [Picked, string, boolean])) : 'failed'
      }
      if (ask.type === 'settings') return ui.openSettings(ask.section as SettingsSection, ask.focus as SettingsFocus)
      ui.closeSettings()
      if (ask.type === 'agent') return openAgent(ask.wsId, ask.agentId)
      useWorkspaces.getState().setActive(ask.wsId)
      ui.setDockOpen(true)
      return wantFocus(ask.key)
    })
    const off = [shareFocused(), window.stag.pane.onClosed((wsId, id) => popIn(wsId, id))]
    return () => off.forEach((f) => f())
  }, [])

  // Phím tắt bấm lúc con trỏ ở trong trang của Browser (view riêng, không tới cửa sổ này): main chuyển sang.
  useEffect(
    () =>
      window.stag.browser.onShortcut((id) => {
        if (id === 'nextWorkspace' || id === 'prevWorkspace') return stepWorkspace(id === 'nextWorkspace' ? 1 : -1)
        if (id === 'expandPane') return toggleExpand()
        const type = PANES[id]
        if (type) toggleType(type)
      }),
    []
  )

  // Phím tắt toàn app (Cài đặt → Phím tắt). Bắt ở pha capture để terminal đang focus không nuốt mất.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const id = hotkeyOf(e)
      if (!id) return
      const ui = useUi.getState()
      // Ctrl + một chữ là phím của shell (Ctrl+K xoá tới cuối dòng, Ctrl+B lùi một ký tự…): con trỏ ở terminal thì để terminal
      // dùng, trừ phím đóng ô.
      const inTerminal = !!(document.activeElement as HTMLElement | null)?.closest?.('.xterm')
      if (inTerminal && id !== 'closeCell' && /^Ctrl\+[A-Z]$/.test(chordOf(e) ?? '')) return
      const wsId = useWorkspaces.getState().activeId
      const view = VIEWS[id]
      const pane = PANES[id]
      let handled = true
      if (view) ui.setTab(view)
      else if (pane) toggleType(pane)
      else if (id === 'expandPane') toggleExpand()
      else if (id === 'nextWorkspace' || id === 'prevWorkspace') stepWorkspace(id === 'nextWorkspace' ? 1 : -1)
      else if (id === 'workspaceMenu') {
        // Khung bên phóng to đang che nút của menu này.
        useDock.getState().setExpanded(false)
        ui.setWsMenu(!ui.wsMenu)
      } else if (id === 'palette') ui.setPalette(!ui.palette)
      else if (id === 'sidebar') ui.toggleSidebar()
      else if (id === 'theme') void window.stag.theme.toggle()
      else if (id === 'settings') {
        if (ui.settings) {
          // Ô đang gõ lưu lúc con trỏ rời đi.
          ;(document.activeElement as HTMLElement | null)?.blur?.()
          ui.closeSettings()
        } else ui.openSettings()
      } else if (id === 'newAgent') {
        if (!wsId) handled = false
        else {
          ui.closeSettings()
          ui.setTab('agents')
          ui.setNewAgent({ wsId })
        }
      } else if (id === 'newProject') {
        if (!wsId) handled = false
        else {
          ui.closeSettings()
          ui.setNewProject({ wsId })
        }
      } else if (id === 'layout') {
        // Đổi kiểu xếp lưới ô (ô chính ở trên ↔ chia đều) của tab đang xem.
        if (!wsId || ui.settings || ui.tab !== 'agents') handled = false
        else useAgents.getState().setMode(wsId)
      } else if (id === 'maxCell') {
        // Phóng to ô đang chọn của workspace đang xem ra cả vùng lưới (bấm lần nữa để thu lại).
        const sel = wsId ? useAgents.getState().byWs[wsId]?.focused : null
        if (!wsId || ui.settings || ui.tab !== 'agents') handled = false
        else ui.setMaxCell(wsId, ui.maxCell[wsId] ? null : (sel ?? null))
      } else if (id === 'closeCell') {
        // Đóng ô agent đang chọn (phiên vẫn chạy, mở lại ở thanh bên), kể cả khi con trỏ đang ở terminal. Luôn nuốt phím; giữ
        // phím chỉ đóng một ô.
        const w = wsId ? useAgents.getState().byWs[wsId] : undefined
        const sel = w?.focused
        // Con trỏ ở khung bên: đóng tab đang xem của khung, không đụng tới lưới. Tab là một phiên (terminal, side chat) thì chỉ
        // ẩn khung: phím này không bao giờ tắt phiên, muốn tắt thì bấm × trên tab.
        const at = wsId && document.activeElement?.closest('[data-dock]') ? dockNow(wsId).active : null
        if (e.repeat || ui.modals > 0) handled = true
        else if (at && (paneType(at) === 'term' || paneType(at) === 'side')) {
          ;(document.activeElement as HTMLElement | null)?.blur()
          ui.setDockOpen(false)
        } else if (wsId && at) void closePane(wsId, at)
        else if (wsId && sel && !ui.settings && ui.tab === 'agents' && w.agents.some((a) => a.id === sel)) {
          if (ui.maxCell[wsId] === sel) ui.setMaxCell(wsId, null)
          useAgents.getState().hide(wsId, sel)
        }
      }
      // Phím tắt chỉ có nghĩa ở một chỗ (ô chat, Vault, trang web…): chỗ đó tự bắt.
      else handled = false
      if (handled) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  useEffect(() => {
    if (active && !visited.includes(active.id)) setVisited([...visited, active.id])
  }, [active, visited])

  // Cột thông tin chỉ có ở lưới agent: chuyển màn hình hay workspace thì hiện / ẩn ngay.
  const left = useSlide(sidebarOpen)
  const infoCol = useSlide(info.docked && !!active, `${tab}|${active?.id}`)

  return (
    <div className="relative flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        {left.mounted && (
          // Nội dung dính mép phải: cột trượt ra / vào từ mép cửa sổ.
          <div ref={left.outer as React.RefObject<HTMLDivElement>} className="flex shrink-0 justify-end">
            <Sidebar />
          </div>
        )}
        <Stage ws={active}>
          <main className="relative min-w-0 flex-1 bg-bg">
            {loaded && !active && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center text-muted">
                <div>{t('shell.app.noWorkspace')}</div>
                <button
                  onClick={() => void startNewWorkspace()}
                  className="rounded-md bg-accent px-3 py-1.5 font-medium text-accent-on hover:brightness-110"
                >
                  {t('shell.app.newWorkspace')}
                </button>
              </div>
            )}

            {items
              .filter((w) => visited.includes(w.id))
              .map((w) => (
                <div key={w.id} className={`absolute inset-0 ${tab === 'agents' && w.id === active?.id ? '' : 'view-hidden'}`}>
                  <AgentGrid workspace={w} />
                </div>
              ))}

            {active && tab === 'vault' && (
              <div className="absolute inset-0">
                <VaultView key={active.id} workspace={active} />
              </div>
            )}
            {active && tab === 'log' && <LogView key={active.id} workspace={active} />}
            {active && tab.startsWith('plugin:') && (
              <div className="absolute inset-0">
                {page ? (
                  <PluginFrame plugin={page.plugin} slot={page.slot} workspace={active} />
                ) : (
                  <Placeholder text={t('shell.app.pluginPageGone')} />
                )}
              </div>
            )}
          </main>

          {infoCol.mounted && active && (
            <div ref={infoCol.outer as React.RefObject<HTMLDivElement>} className="flex shrink-0">
              <InfoPanel ws={active} />
            </div>
          )}
          {info.raised && active && <InfoCard key={active.id} ws={active} />}
        </Stage>
      </div>

      <StatusBar />

      {/* Sau hai vùng kéo cửa sổ trong DOM: vùng `no-drag` chỉ trừ được vùng `drag` đứng trước nó. */}
      <div className="absolute top-2 left-3 z-20">
        <TopControls />
      </div>
      <WindowCorner />
      <DropHint label={t('dock.dropSide')} />
      <ZoomHud />

      {/* Trước các hộp thoại khác: agent hỏi lúc đang mở Cài đặt thì hộp hỏi nằm trên. */}
      {settingsOpen && <SettingsPage />}
      <BrowserAskDialog />
      <NewSessionDialog />
      <ScopeAskDialog />
      <AgentRequestDialog />
      <CliWindowPicker />
      <ApprovalToast />
      <CredentialToast />
      <PluginToast />
      <NewAgentDialog />
      <TrustDialog />
      <CreateProjectDialog />
      <DeleteProjectDialog />
      <BroadcastDialog />
      <WorkspaceFlowDialogs />
      <CommandPalette />
      <VoiceHotkeys />
      <Tooltips />
    </div>
  )
}

/** Hộp thoại tạo agent, mở từ dòng "+ Agent" ở thanh bên, Ctrl+K hoặc Ctrl+Shift+N. */
function NewAgentDialog(): React.JSX.Element | null {
  const target = useUi((s) => s.newAgent)
  const setNewAgent = useUi((s) => s.setNewAgent)
  const agents = useAgents((s) => (target ? s.byWs[target.wsId]?.agents : undefined))
  const place = useAgents((s) => (target ? s.byWs[target.wsId]?.place : undefined))
  const ws = useWorkspaces((s) => s.items.find((w) => w.id === target?.wsId))
  const create = useAgents((s) => s.create)
  const t = useT()
  // Hỏi tin cậy thư mục trước, rồi mới tới hộp tạo agent.
  const asking = useTrustAsk()
  if (!target || asking) return null
  const project = ws?.projects?.find((p) => p.id === place)
  const taken = new Set((agents ?? []).map((a) => a.name.toLowerCase()))
  const suggestName = (): string => {
    let n = (agents ?? []).filter((a) => agentKind(a) !== 'terminal').length + 1
    while (taken.has(`agent ${n}`)) n++
    return `Agent ${n}`
  }
  return (
    <CreateAgentDialog
      workspaceId={target.wsId}
      initialKind={target.kind}
      initialAdapterId={target.adapterId}
      suggestName={suggestName}
      takenNames={(agents ?? []).map((a) => a.name)}
      where={ws?.projects?.length ? (project ? { name: project.name, folder: project.folder } : { name: t('common.name.rootProject'), folder: null }) : undefined}
      onCancel={() => setNewAgent(null)}
      onSubmit={async (v) => {
        await create({ workspaceId: target.wsId, ...v })
        setNewAgent(null)
      }}
    />
  )
}

function Placeholder({ text }: { text: string }): React.JSX.Element {
  return <div className="absolute inset-0 flex items-center justify-center px-8 text-center text-muted">{text}</div>
}
