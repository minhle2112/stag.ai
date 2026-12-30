import { useEffect } from 'react'
import { chordOf, type HotkeyId } from '@shared/hotkeys'
import { useT } from '../../i18n'
import type { PaneRef } from '../../paneWindow'
import { useAgents } from '../../store/agents'
import { useBrowser } from '../../store/browser'
import { startComputerBus } from '../../store/computer'
import { closePane, closeWindow, dockNow, goBack, paneType, popIn, toggleType, useDock, wantFocus, type PaneType } from '../../store/dock'
import { hotkeyOf } from '../../store/hotkeys'
import { useSettings } from '../../store/settings'
import { startThemeBus } from '../../store/theme'
import { useUi } from '../../store/ui'
import { useWorkspaces } from '../../store/workspaces'
import { setTerminalFontSize } from '../../terminals'
import { startZoom } from '../../zoom'
import { IconButton } from '../shell/IconButton'
import { WindowControls } from '../shell/TitleBar'
import { Tooltips } from '../shell/Tooltips'
import { ZoomHud } from '../shell/ZoomHud'
import { DockPanel, usePanel, useTabView } from './Dock'
import { DropHint } from './DropHint'

/** Phím tắt của khung bên; ở đây chúng mở tab vào chính cửa sổ này. */
const PANES: Partial<Record<HotkeyId, PaneType>> = { changes: 'changes', web: 'web', files: 'files', terminal: 'term' }
/** Chỗ của ba nút cửa sổ. */
const CORNER = 146
/** Chờ chừng này cho tab tháo xong (trình soạn lưu nốt chữ) rồi mới đóng cửa sổ. */
const LEAVE_MS = 80

/** Cửa sổ riêng của các tab tách khỏi khung bên. Bấm × là đóng luôn các tab trong đó; hết tab thì cửa sổ tự đóng. */
export function PaneWindow({ wsId, id }: PaneRef): React.JSX.Element {
  const t = useT()
  const ws = useWorkspaces((s) => s.items.find((w) => w.id === wsId))
  const listed = useWorkspaces((s) => s.loaded)
  const agentsIn = useAgents((s) => !!s.byWs[wsId])
  const webIn = useBrowser((s) => !!s.byWs[wsId])
  const ready = agentsIn && webIn && !!ws
  const held = useDock((s) => !!s.byWs[wsId]?.panels.some((p) => p.id === id))
  const view = usePanel(wsId, id)
  const title = useTabView(ws)(view.active ?? 'files').label
  const fontSize = useSettings((s) => s.value.app.general.terminalFontSize)

  useEffect(() => {
    startThemeBus()
    startComputerBus()
    void useWorkspaces
      .getState()
      .load()
      .then(() => Promise.all([useAgents.getState().load(wsId), useBrowser.getState().load(wsId)]))
      .then(() => wantFocus(dockNow(wsId).active))
    const off = [
      startZoom(),
      window.stag.pane.onClosing(() => {
        window.stag.pane.close('wait')
        // Đóng hết tab xong cửa sổ tự đóng (`over` ở dưới).
        void closeWindow(wsId, id).then((done) => (done ? popIn(wsId, id) : window.stag.pane.close('stay')))
      })
    ]
    return () => off.forEach((f) => f())
  }, [wsId, id])
  useEffect(() => setTerminalFontSize(fontSize), [fontSize])
  useEffect(() => {
    if (ready) document.title = `${title} · ${ws?.name ?? ''}`
  }, [ready, title, ws?.name])

  // Trang cuối bị đóng từ nơi khác (agent, main).
  const none = ready && !view.keys.length
  useEffect(() => {
    if (none) popIn(wsId, id)
  }, [none, wsId, id])
  const over = !held || (listed && !ws)
  useEffect(() => {
    if (!over) return
    const timer = setTimeout(() => window.stag.pane.close(), LEAVE_MS)
    return () => clearTimeout(timer)
  }, [over])

  useEffect(() => {
    const run = (key: HotkeyId | null | undefined): boolean => {
      const pane = key && PANES[key]
      if (pane) toggleType(pane)
      else if (key === 'theme') void window.stag.theme.toggle()
      else if (key === 'closeCell') {
        const at = dockNow(wsId).active
        if (!at || useUi.getState().modals) return true
        // Phím này không bao giờ tắt phiên: terminal, side chat chỉ về lại cửa sổ chính.
        if (/^(term|side)$/.test(paneType(at))) popIn(wsId, id, true, at)
        else void closePane(wsId, at)
      } else return false
      return true
    }
    const onKey = (e: KeyboardEvent): void => {
      const key = hotkeyOf(e)
      if (!key || (e.repeat && key === 'closeCell')) return
      // Ctrl + một chữ là phím của shell, trừ phím đóng ô (như ở App.tsx).
      if (key !== 'closeCell' && document.activeElement?.closest('.xterm') && /^Ctrl\+[A-Z]$/.test(chordOf(e) ?? '')) return
      if (!run(key)) return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    const off = window.stag.browser.onShortcut(run)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      off()
    }
  }, [wsId, id])

  return (
    <div className="relative flex h-full flex-col bg-bg">
      {ws && ready && !over && (
        <section data-dock={id} className="flex min-h-0 flex-1 flex-col">
          <DockPanel ws={ws} view={view} leaving={none} padLeft={8} padRight={CORNER}>
            <IconButton icon="popin" tip={t(view.keys.length > 1 ? 'dock.popInAll' : 'dock.popIn')} onClick={() => goBack()} />
          </DockPanel>
        </section>
      )}
      {(!ws || !ready || over) && <div className="drag h-11 shrink-0" />}
      <div className="absolute top-0 right-0 z-20 flex h-11">
        <WindowControls />
      </div>
      <DropHint label={t('dock.dropWindow')} />
      <ZoomHud />
      <Tooltips />
    </div>
  )
}
