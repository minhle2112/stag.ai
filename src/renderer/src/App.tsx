import { useEffect, useState } from 'react'
import { AgentGrid } from './components/AgentGrid'
import { ArtifactsView } from './components/ArtifactsView'
import { BrowserAskDialog } from './components/BrowserPane'
import { Dock } from './components/dock/Dock'
import { useInfoColumn } from './components/dock/dockWidth'
import { InfoPanel } from './components/dock/InfoPanel'
import { agentKind } from '@shared/types'
import { BroadcastDialog } from './components/BroadcastDialog'
import { CreateAgentDialog } from './components/CreateAgentDialog'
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
import { TitleBar } from './components/shell/TitleBar'
import { TopControls } from './components/shell/TopControls'
import { useSlide } from './components/shell/useSlide'
import { Tooltips } from './components/shell/Tooltips'
import { WorkspaceFlowDialogs } from './components/shell/WorkspaceFlowDialogs'
import { CreateProjectDialog } from './components/projects/CreateProjectDialog'
import { DeleteProjectDialog } from './components/projects/DeleteProjectDialog'
import { openAgent, useAgents } from './store/agents'
import { goNav, startNavHistory } from './store/nav'
import { pageTab, slotsOf, usePlugins } from './store/plugins'
import { useSettings } from './store/settings'
import { startNewWorkspace } from './store/workspaceFlow'
import { setTerminalFontSize } from './terminals'
import { startThemeBus } from './store/theme'
import { startComputerBus } from './store/computer'
import { CliWindowPicker } from './components/computer/WindowPicker'
import { closePane, dockNow, toggleType, type PaneType } from './store/dock'
import { useDockOpen, useSidebarOpen, useUi, type MainTab } from './store/ui'
import { useActiveWorkspace, useWorkspaces } from './store/workspaces'
import { useT } from './i18n'
import { startZoom } from './zoom'
import { CellSwitchDialog } from './components/CellSwitch'
import { AppMark } from './components/shell/AppMark'
import { ZoomHud } from './components/shell/ZoomHud'

/** Ctrl+1…4 → màn hình tương ứng ở cột trái. */
const VIEW_KEYS: Record<string, MainTab> = { '1': 'agents', '2': 'artifacts', '3': 'vault', '4': 'log' }

/** Phím tắt của khung bên (kiểu Claude Desktop): bấm lại khi đang xem đúng tab đó thì đóng khung. */
const PANE_KEYS: Record<string, PaneType> = { d: 'changes', b: 'web', f: 'files' }

export function App(): React.JSX.Element {
  const t = useT()
  const tab = useUi((s) => s.tab)
  const { items, loaded, load } = useWorkspaces()
  const active = useActiveWorkspace()
  // Lưới agent của workspace đã mở được giữ sống khi chuyển workspace/tab.
  const [visited, setVisited] = useState<string[]>([])
  const settingsOpen = useUi((s) => s.settings !== null)
  const sidebarOpen = useSidebarOpen()
  const dockOpen = useDockOpen()
  const info = useInfoColumn().on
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

  // Lùi / tiến: Alt+← / → (trong terminal và ô nhập là phím của chúng) và hai nút cạnh của chuột.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
      if ((document.activeElement as HTMLElement | null)?.closest?.('.xterm, .cm-editor')) return
      e.preventDefault()
      goNav(e.key === 'ArrowLeft' ? -1 : 1)
    }
    const onMouse = (e: MouseEvent): void => {
      if (e.button !== 3 && e.button !== 4) return
      e.preventDefault()
      goNav(e.button === 3 ? -1 : 1)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mouseup', onMouse)
    return () => {
      window.removeEventListener('keydown', onKey)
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

  // Phím tắt bấm lúc con trỏ ở trong trang của Browser (view riêng, không tới cửa sổ này): main chuyển sang.
  useEffect(
    () =>
      window.stag.browser.onShortcut((key) => {
        const type = key === '`' ? 'term' : PANE_KEYS[key]
        if (type) toggleType(type)
      }),
    []
  )

  // Phím tắt toàn app. Bắt ở pha capture để terminal đang focus không nuốt mất; Ctrl+K / Ctrl+B là phím của
  // readline (xoá tới cuối dòng / lùi một ký tự) nên khi con trỏ đang ở terminal thì để terminal dùng.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.metaKey || e.altKey) return
      const ui = useUi.getState()
      const inTerminal = !!(document.activeElement as HTMLElement | null)?.closest?.('.xterm')
      const key = e.key.toLowerCase()
      let handled = true
      // Theo vị trí phím (cạnh số 1): bàn phím Đức là ^, Mỹ là `.
      if (e.code === 'Backquote' && !e.shiftKey) toggleType('term')
      else if (e.shiftKey && PANE_KEYS[key]) toggleType(PANE_KEYS[key])
      else if (e.shiftKey && key === 'n') {
        // Ctrl+Shift+N: tạo agent mới ở workspace đang xem.
        const wsId = useWorkspaces.getState().activeId
        if (!wsId) handled = false
        else {
          ui.closeSettings()
          ui.setTab('agents')
          ui.setNewAgent({ wsId })
        }
      } else if (e.shiftKey && key === 'g') {
        // Ctrl+Shift+G: đổi kiểu xếp lưới ô (ô chính ở trên ↔ chia đều) của tab đang xem.
        const wsId = useWorkspaces.getState().activeId
        if (!wsId || ui.settings || ui.tab !== 'agents') handled = false
        else useAgents.getState().setMode(wsId)
      } else if (e.shiftKey && key === 'w') {
        // Ctrl+Shift+W (như Windows Terminal): đóng ô agent đang chọn (phiên vẫn chạy, mở lại ở thanh bên) — kể cả khi con
        // trỏ đang ở terminal. Ctrl+W để lại cho CLI (readline: xoá một từ về trước). Luôn nuốt phím.
        const wsId = useWorkspaces.getState().activeId
        const w = wsId ? useAgents.getState().byWs[wsId] : undefined
        const sel = w?.focused
        // Con trỏ ở khung bên: đóng tab đang xem của khung, không đụng tới lưới.
        const pane = wsId && document.activeElement?.closest('[data-dock]') ? dockNow(wsId).active : null
        if (wsId && pane) void closePane(wsId, pane)
        else if (wsId && sel && !ui.settings && ui.tab === 'agents' && w.agents.some((a) => a.id === sel)) {
          if (ui.maxCell[wsId] === sel) ui.setMaxCell(wsId, null)
          useAgents.getState().hide(wsId, sel)
        }
      } else if (!e.shiftKey && e.key === ',') {
        if (ui.settings) ui.closeSettings()
        else ui.openSettings()
      } else if (!e.shiftKey && VIEW_KEYS[e.key]) ui.setTab(VIEW_KEYS[e.key])
      else if (e.shiftKey && key === 'm') {
        // Phóng to ô đang chọn của workspace đang xem ra cả vùng lưới (bấm lần nữa để thu lại).
        const wsId = useWorkspaces.getState().activeId
        const sel = wsId ? useAgents.getState().byWs[wsId]?.focused : null
        if (!wsId || ui.settings || ui.tab !== 'agents') handled = false
        else ui.setMaxCell(wsId, ui.maxCell[wsId] ? null : (sel ?? null))
      }
      else if (e.shiftKey && key === 'l') void window.stag.theme.toggle()
      else if (e.shiftKey && key === 'p') {
        // Ctrl+Shift+P: project mới trong workspace đang xem.
        const wsId = useWorkspaces.getState().activeId
        if (!wsId) handled = false
        else {
          ui.closeSettings()
          ui.setNewProject({ wsId })
        }
      }
      else if (e.shiftKey && key === 'o') ui.setWsMenu(!ui.wsMenu) // Ctrl+Shift+O: menu chọn workspace
      else if (!e.shiftKey && key === 'k' && !inTerminal) ui.setPalette(!ui.palette)
      else if (!e.shiftKey && key === 'b' && !inTerminal) ui.toggleSidebar()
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

  const main = settingsOpen ? null : tab
  // Khung bên bật / tắt riêng theo màn hình: chuyển màn hình hay workspace thì hiện / ẩn ngay.
  const scene = `${main}|${active?.id}`
  const left = useSlide(sidebarOpen)
  const infoCol = useSlide(info && !!active, scene)
  const dock = useSlide(dockOpen && !!active, scene)

  return (
    <div className="relative flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        {left.mounted && (
          // Nội dung dính mép phải: cột trượt ra / vào từ mép cửa sổ.
          <div ref={left.outer as React.RefObject<HTMLDivElement>} className="flex shrink-0 justify-end">
            <Sidebar />
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <TitleBar />
          <div className="relative flex min-h-0 flex-1">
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
                  <div key={w.id} className={`absolute inset-0 ${main === 'agents' && w.id === active?.id ? '' : 'view-hidden'}`}>
                    <AgentGrid workspace={w} />
                  </div>
                ))}

              {active && main === 'vault' && (
                <div className="absolute inset-0">
                  <VaultView key={active.id} workspace={active} />
                </div>
              )}
              {active && main === 'artifacts' && (
                <div className="absolute inset-0">
                  <ArtifactsView key={active.id} workspace={active} />
                </div>
              )}
              {active && main === 'log' && <LogView key={active.id} workspace={active} />}
              {active && main?.startsWith('plugin:') && (
                <div className="absolute inset-0">
                  {page ? (
                    <PluginFrame plugin={page.plugin} slot={page.slot} workspace={active} />
                  ) : (
                    <Placeholder text={t('shell.app.pluginPageGone')} />
                  )}
                </div>
              )}
              {settingsOpen && <SettingsPage />}
            </main>

            {infoCol.mounted && active && (
              <div ref={infoCol.outer as React.RefObject<HTMLDivElement>} className="flex shrink-0">
                <InfoPanel ws={active} />
              </div>
            )}
            {dock.mounted && active && <Dock workspace={active} info={info} slide={dock} />}
          </div>
        </div>
      </div>

      <StatusBar />

      {/* Sau hai vùng kéo cửa sổ trong DOM: vùng `no-drag` chỉ trừ được vùng `drag` đứng trước nó. */}
      <div className="absolute top-2 left-3 z-20">
        <TopControls />
      </div>
      {/* Giữa cửa sổ, không theo cột trái; chuột đi xuyên qua để vẫn kéo được cửa sổ ở đây. */}
      <div data-app-mark className="pointer-events-none absolute top-0 left-1/2 grid h-11 -translate-x-1/2 place-items-center">
        <AppMark size={22} />
      </div>
      <ZoomHud />

      <BrowserAskDialog />
      <CellSwitchDialog />
      <ScopeAskDialog />
      <AgentRequestDialog />
      <CliWindowPicker />
      <ApprovalToast />
      <CredentialToast />
      <PluginToast />
      <NewAgentDialog />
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
  if (!target) return null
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
