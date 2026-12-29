import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { HotkeyId } from '@shared/hotkeys'
import { ZOOM_MAX, ZOOM_MIN } from '@shared/types'
import { useT } from '../../i18n'
import { useAgents } from '../../store/agents'
import { openType } from '../../store/dock'
import { useKeyLabel } from '../../store/hotkeys'
import { goNav } from '../../store/nav'
import { useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { startNewWorkspace } from '../../store/workspaceFlow'
import { useActiveWorkspace } from '../../store/workspaces'
import { FLY_START, flyKey, flyOpen, flyPanels, headingTo, placeFly, type FlyItem, type FlyPanel, type FlyState, type Pt } from '../chat/flyLogic'
import { PANE_TYPES } from '../dock/paneTypes'
import { Icon } from '../Icon'

const HOVER_MS = 100
const REPO = 'https://github.com/minhle2112/stag.ai'

/** Tệp / Sửa / Xem / Đi tới / Cửa sổ / Trợ giúp, cho nút ☰. */
function useMenu(): FlyPanel {
  const t = useT()
  const keyLabel = useKeyLabel()
  const ws = useActiveWorkspace()
  const ui = useUi.getState
  const zoom = useSettings((s) => s.value.app.general.zoom)
  const setZoom = (z: number): void => void useSettings.getState().save({ general: { zoom: Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z)) } })
  const edit = (id: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll', keys: string): FlyItem => ({ id, label: t(`shell.menu.${id}`), keys, onPick: () => window.stag.win.edit(id) })
  const view = (id: 'agents' | 'vault' | 'log', key: HotkeyId): FlyItem => ({ id, label: t(`shell.palette.${id}`), keys: keyLabel(key), onPick: () => ui().setTab(id) })
  const sub = (id: 'file' | 'edit' | 'view' | 'go' | 'window' | 'help', groups: FlyItem[][]): FlyItem => ({
    id,
    label: t(`shell.menu.${id}`),
    sub: { id, width: 236, sections: groups.filter((g) => g.length).map((items, i) => ({ id: String(i), items })) }
  })
  return {
    id: 'app',
    width: 116,
    sections: [
      {
        id: 'main',
        items: [
          sub('file', [
            [
              ...(ws
                ? [
                    {
                      id: 'agent',
                      label: t('shell.palette.newAgent'),
                      keys: keyLabel('newAgent'),
                      onPick: () => {
                        ui().setTab('agents')
                        ui().setNewAgent({ wsId: ws.id })
                      }
                    },
                    { id: 'project', label: t('shell.palette.newProject'), keys: keyLabel('newProject'), onPick: () => ui().setNewProject({ wsId: ws.id }) }
                  ]
                : []),
              { id: 'workspace', label: t('shell.palette.newWorkspace'), onPick: () => void startNewWorkspace() }
            ],
            [{ id: 'settings', label: t('shell.palette.settings'), keys: keyLabel('settings'), onPick: () => ui().openSettings() }],
            [{ id: 'quit', label: t('shell.menu.quit'), onPick: () => window.stag.win.quit() }]
          ]),
          sub('edit', [
            [edit('undo', 'Ctrl+Z'), edit('redo', 'Ctrl+Y')],
            [edit('cut', 'Ctrl+X'), edit('copy', 'Ctrl+C'), edit('paste', 'Ctrl+V')],
            [edit('selectAll', 'Ctrl+A')]
          ]),
          sub('view', [
            [
              { id: 'sidebar', label: t('shell.palette.toggleSidebar'), keys: keyLabel('sidebar'), onPick: () => ui().toggleSidebar() },
              ...(ws ? [{ id: 'dock', label: t('dock.toggle'), onPick: () => ui().setDockOpen(!ui().dockOpen()) }] : [])
            ],
            ws ? PANE_TYPES.filter((p) => p.type !== 'computer').map((p) => ({ id: `pane-${p.type}`, label: t(p.label), ...(p.hotkey ? { keys: keyLabel(p.hotkey) } : {}), onPick: () => void openType(ws.id, p.type) })) : [],
            [
              ...(ws ? [{ id: 'layout', label: t('shell.menu.layout'), keys: keyLabel('layout'), onPick: () => (ui().setTab('agents'), useAgents.getState().setMode(ws.id)) }] : []),
              { id: 'theme', label: t('shell.palette.toggleTheme'), keys: keyLabel('theme'), onPick: () => void window.stag.theme.toggle() }
            ],
            [
              { id: 'zoomIn', label: t('shell.menu.zoomIn'), onPick: () => setZoom(zoom + 10) },
              { id: 'zoomOut', label: t('shell.menu.zoomOut'), onPick: () => setZoom(zoom - 10) },
              { id: 'zoomReset', label: t('shell.menu.zoomReset'), value: `${zoom}%`, onPick: () => setZoom(100) }
            ]
          ]),
          sub('go', [
            [
              { id: 'back', label: t('shell.menu.back'), keys: keyLabel('back'), onPick: () => goNav(-1) },
              { id: 'forward', label: t('shell.menu.forward'), keys: keyLabel('forward'), onPick: () => goNav(1) }
            ],
            [view('agents', 'viewAgents'), view('vault', 'viewVault'), view('log', 'viewLog')],
            [{ id: 'search', label: t('shell.nav.search'), keys: keyLabel('palette'), onPick: () => ui().setPalette(true) }]
          ]),
          sub('window', [
            [
              { id: 'min', label: t('shell.title.minimize'), onPick: () => window.stag.win.minimize() },
              { id: 'max', label: t('shell.menu.maximize'), onPick: () => window.stag.win.toggleMaximize() }
            ],
            [{ id: 'close', label: t('shell.title.close'), onPick: () => window.stag.win.close() }]
          ]),
          sub('help', [
            [
              { id: 'about', label: t('shell.menu.about'), onPick: () => ui().openSettings('about') },
              { id: 'github', label: t('shell.menu.github'), onPick: () => window.open(REPO) }
            ]
          ])
        ]
      }
    ]
  }
}

/** Menu nhiều tầng của nút ☰: rê chuột là bung menu con bên cạnh, phím mũi tên / Enter / Esc dùng được. */
export function AppMenu({ anchor, onClose }: { anchor: HTMLElement; onClose: () => void }): React.JSX.Element {
  const t = useT()
  const root = useMenu()
  const [state, setState] = useState<FlyState>(FLY_START)
  const wrap = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const trail = useRef<Pt[]>([])
  /** Nơi con trỏ đang đứng trước khi mở: trả về đó, để Sửa → Dán… tác động đúng ô. */
  const before = useRef(document.activeElement as HTMLElement | null)
  const panels = flyPanels(root, state)
  const level = panels.length - 1

  useEffect(() => {
    wrap.current?.focus({ preventScroll: true })
    window.addEventListener('blur', onClose)
    return () => {
      clearTimeout(timer.current)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])

  const close = (): void => {
    onClose()
    before.current?.focus({ preventScroll: true })
  }
  const pick = (it: FlyItem): void => {
    close()
    it.onPick?.()
  }
  const hover = (k: number, it: FlyItem, to: Pt): void => {
    clearTimeout(timer.current)
    const from = trail.current[0]
    trail.current = [...trail.current.slice(-3), to]
    if (state.sel[k] === it.id && (state.open[k] === it.id || !it.sub)) return
    const go = (): void => setState((s) => flyOpen(root, s, k, it.id, false))
    const sub = state.open.length > k ? wrap.current?.querySelector(`[data-level="${k + 1}"]`)?.getBoundingClientRect() : undefined
    // Đang rê chéo sang menu con: chưa đổi vội.
    if (sub && from && headingTo(from, to, sub)) timer.current = setTimeout(go, HOVER_MS)
    else go()
  }

  // Không có danh sách phụ thuộc: mở thêm tầng thì đặt lại chỗ. Ghi thẳng style nên không vẽ lại.
  useLayoutEffect(() => {
    const els = [...wrap.current!.querySelectorAll<HTMLElement>('[data-level]')]
    els.forEach((el, k) => {
      const a = anchor.getBoundingClientRect()
      const row = k ? els[k - 1].querySelector<HTMLElement>('[data-open="true"]')?.getBoundingClientRect() : undefined
      const at = row ? placeFly({ right: els[k - 1].getBoundingClientRect().right, top: row.top - 6, w: el.offsetWidth, h: el.offsetHeight, W: window.innerWidth, H: window.innerHeight }) : { left: a.left, top: a.bottom + 4 }
      el.style.left = `${at.left}px`
      el.style.top = `${at.top}px`
    })
  })

  return createPortal(
    // Lớp phủ `no-drag`: bấm vào vùng kéo cửa sổ thì trang không nhận được chuột, menu sẽ không đóng.
    <div className="no-drag fixed inset-0 z-[80]" onMouseDown={close} onContextMenu={(e) => (e.preventDefault(), close())}>
      <div
        ref={wrap}
        role="menu"
        tabIndex={-1}
        aria-label={t('shell.menu.label')}
        className="font-ui text-[12px] text-fg outline-none!"
        onMouseDown={(e) => {
          e.stopPropagation()
          e.preventDefault()
        }}
        onKeyDown={(e) => {
          if (e.ctrlKey || e.metaKey || e.altKey) return
          const r = flyKey(root, state, e.key === ' ' ? 'Enter' : e.key, false)
          e.preventDefault()
          e.stopPropagation()
          clearTimeout(timer.current)
          if (!r) return
          if ('state' in r) setState(r.state)
          else if ('pick' in r) pick(r.pick)
          else close()
        }}
      >
        {panels.map((p, k) => (
          <div key={`${k}:${p.id}`} data-level={k} role={k ? 'menu' : undefined} onMouseEnter={() => clearTimeout(timer.current)} style={{ width: p.width }} className="fixed rounded-xl bg-pop px-1.5 py-3 shadow-pop ring-1 ring-line">
            {p.sections.map((s, si) => (
              <div key={s.id} role="group" className={si ? 'mt-1.5 border-t border-line pt-1.5' : ''}>
                {s.items.map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    aria-haspopup={it.sub ? 'menu' : undefined}
                    aria-expanded={it.sub ? state.open[k] === it.id : undefined}
                    data-open={state.open[k] === it.id}
                    onMouseMove={(e) => hover(k, it, { x: e.clientX, y: e.clientY })}
                    onClick={() => (it.sub ? setState(flyOpen(root, state, k, it.id, false)) : pick(it))}
                    className={`flex h-7 w-full items-center gap-3 rounded-md px-3.5 text-left ${state.sel[k] === it.id ? 'bg-panel-3' : ''}`}
                  >
                    <span className="min-w-0 flex-1 truncate">{it.label}</span>
                    {(it.keys || it.value) && <span className="shrink-0 text-muted">{it.keys || it.value}</span>}
                    {it.sub && <Icon name="cr" size={12} className="text-muted" />}
                  </button>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>,
    document.body
  )
}
