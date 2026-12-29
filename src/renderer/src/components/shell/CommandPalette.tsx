import { useEffect, useMemo, useRef, useState } from 'react'
import { agentKind } from '@shared/types'
import { openAgent, useAgents } from '../../store/agents'
import { useBoard } from '../../store/board'
import { openFile, openType, type PaneType } from '../../store/dock'
import { pageTab, slotsOf, usePlugins, widgetsOf } from '../../store/plugins'
import { useSettings } from '../../store/settings'
import { useUi, type SettingsSection } from '../../store/ui'
import { startNewWorkspace } from '../../store/workspaceFlow'
import { useActiveWorkspace, useWorkspaces } from '../../store/workspaces'
import { statusView } from '../../status'
import { indexFiles, rankFiles, type IndexedFile } from '../dock/fileSearch'
import { useKeyLabel } from '../../store/hotkeys'
import { PANE_TYPES } from '../dock/paneTypes'
import { Icon, type IconName } from '../Icon'
import { useLocale, useT } from '../../i18n'
import { computerToolsOn } from '@shared/settings'
import type { PlainKey } from '@shared/i18n'

type Group = 'view' | 'action' | 'settings' | 'agent' | 'file'
const GROUP_LABEL: Record<Group, PlainKey> = {
  view: 'shell.palette.groupView',
  action: 'shell.palette.groupAction',
  settings: 'shell.palette.groupSettings',
  agent: 'shell.palette.groupAgent',
  file: 'shell.palette.groupFile'
}

/** Số file hiện dưới các lệnh khớp. */
const MAX_FILES = 8

interface Cmd {
  id: string
  group: Group
  label: string
  hint?: string
  /** Phím tắt (dạng "Ctrl+Shift+P"), hiện riêng ở bên phải, tách khỏi hint (ngữ cảnh). */
  shortcut?: string
  icon: IconName
  run: () => void
  /** Chữ thêm để tìm (không dấu). */
  keywords?: string
}

/** Bỏ dấu tiếng Việt + chữ thường, để gõ "ke hoach" vẫn tìm ra "Kế hoạch". */
const norm = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd') // i18n-ignore: bỏ dấu khi tìm
    .toLowerCase()

/** Chữ thêm để tìm các tab của khung bên (không dấu). */
const PANE_WORDS: Record<PaneType, string> = {
  changes: 'thay doi changes diff git',
  web: 'trinh duyet browser web',
  files: 'file tep thu muc folder explorer',
  term: 'terminal shell dong lenh',
  computer: 'may tinh computer',
  // Mở từ agent (/btw), không có mục chung.
  side: ''
}

const SETTINGS: Array<[SettingsSection, PlainKey]> = [
  ['general', 'settings.nav.general'],
  ['appearance', 'settings.nav.appearance'],
  ['hotkeys', 'settings.nav.hotkeys'],
  ['adapters', 'settings.nav.adapters'],
  ['connectors', 'settings.nav.connectors'],
  ['skills', 'settings.nav.skills'],
  ['plugins', 'settings.nav.plugins'],
  ['secrets', 'settings.nav.secrets'],
  ['passwords', 'settings.nav.passwords'],
  ['compact', 'settings.nav.compact'],
  ['scope', 'settings.nav.scope'],
  ['agentApi', 'settings.nav.agentApi'],
  ['vault', 'settings.nav.vault'],
  ['browser', 'settings.nav.browser'],
  ['voice', 'settings.nav.voice']
]

/** Bảng lệnh (Ctrl+K): nhảy tới màn hình, agent, mục Cài đặt hoặc chạy một hành động. `@` = agent, `>` = lệnh. */
export function CommandPalette(): React.JSX.Element | null {
  const open = useUi((s) => s.palette)
  if (!open) return null
  return <PaletteBody />
}

function PaletteBody(): React.JSX.Element {
  const t = useT()
  const locale = useLocale()
  const setPalette = useUi((s) => s.setPalette)
  const setTab = useUi((s) => s.setTab)
  const openSettings = useUi((s) => s.openSettings)
  const setNewAgent = useUi((s) => s.setNewAgent)
  const toggleSidebar = useUi((s) => s.toggleSidebar)
  const keyLabel = useKeyLabel()
  const active = useActiveWorkspace()
  const workspaces = useWorkspaces((s) => s.items)
  const setActive = useWorkspaces((s) => s.setActive)
  const agentsByWs = useAgents((s) => s.byWs)
  const boards = useBoard((s) => s.byWs)
  const pluginItems = usePlugins((s) => s.items)
  const settingsValue = useSettings((s) => s.value)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  // Bảng lệnh phủ lên trình duyệt (view gốc): ẩn trình duyệt khi đang mở.
  useEffect(() => {
    const ui = useUi.getState()
    ui.modalOpened()
    return () => ui.modalClosed()
  }, [])

  const close = (): void => setPalette(false)

  // Danh sách file của workspace: đọc một lần cho mỗi lần mở bảng, khi bắt đầu gõ tên.
  // null = đang đọc.
  const [files, setFiles] = useState<IndexedFile[] | null>(null)
  const asked = useRef<string | null>(null)
  const alive = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const wsId = active?.id
  const fileQuery = /^\s*[@>]/.test(q) || q.trim().length < 2 ? '' : q.trim()
  useEffect(() => {
    if (!fileQuery || !wsId || asked.current === wsId) return
    asked.current = wsId
    setFiles(null)
    window.stag.files
      .all(wsId, '')
      .then((r) => alive.current && asked.current === wsId && setFiles(indexFiles(r.files)))
      .catch(() => alive.current && asked.current === wsId && setFiles([]))
  }, [fileQuery, wsId])

  const all = useMemo<Cmd[]>(() => {
    const go = (fn: () => void) => (): void => {
      setPalette(false)
      fn()
    }
    const computer = computerToolsOn(settingsValue, active?.id ?? null, null) || Object.values(settingsValue.agents).some((o) => o.computer?.agentTools)
    const cmds: Cmd[] = [
      { id: 'v-agents', group: 'view', label: t('shell.palette.agents'), shortcut: keyLabel('viewAgents'), icon: 'grid', run: go(() => setTab('agents')), keywords: 'luoi cell' },
      { id: 'v-vault', group: 'view', label: t('shell.palette.vault'), shortcut: keyLabel('viewVault'), icon: 'vault', run: go(() => setTab('vault')), keywords: 'note do thi graph bo nho memory obsidian' },
      { id: 'v-log', group: 'view', label: t('shell.palette.log'), shortcut: keyLabel('viewLog'), icon: 'activity', run: go(() => setTab('log')), keywords: 'activity log memory hoat dong nhat ky bo nho' }
    ]
    for (const { plugin, slot } of slotsOf(pluginItems, settingsValue, 'page', active?.id))
      cmds.push({
        id: `plg-${plugin.manifest.id}-${slot.id}`,
        group: 'view',
        label: slot.displayName,
        hint: 'plugin',
        icon: 'plug',
        run: go(() => setTab(pageTab(plugin.manifest.id, slot.id)))
      })
    for (const { id, plugin, slot } of active ? widgetsOf(pluginItems, settingsValue, active.id) : [])
      cmds.push({
        id: `wdg-${id}`,
        group: 'action',
        label: `${plugin.manifest.displayName} · ${slot.displayName}`,
        hint: 'widget',
        icon: 'plug',
        run: go(() => {
          setTab('agents')
          useAgents.getState().openWidget(active!.id, id)
        })
      })
    cmds.push(
      {
        id: 'a-newagent',
        group: 'action',
        label: t('shell.palette.newAgent'),
        hint: active?.name,
        shortcut: keyLabel('newAgent'),
        icon: 'plus',
        run: go(() => {
          if (!active) return
          setTab('agents')
          setNewAgent({ wsId: active.id })
        })
      },
      {
        id: 'a-newproject',
        group: 'action',
        label: t('shell.palette.newProject'),
        shortcut: keyLabel('newProject'),
        icon: 'folder',
        keywords: 'project du an doi agent team monorepo',
        run: go(() => active && useUi.getState().setNewProject({ wsId: active.id }))
      },
      ...(active?.projects ?? []).map((p) => ({
        id: `p-${p.id}`,
        group: 'action' as Group,
        label: t('shell.palette.openProject', { name: p.name }),
        hint: p.folder,
        icon: 'folder' as IconName,
        keywords: 'project du an tab',
        run: go(() => {
          setTab('agents')
          useAgents.getState().setPlace(active!.id, p.id)
        })
      })),
      {
        id: 'a-broadcast',
        group: 'action',
        label: t('shell.palette.broadcast'),
        hint: active?.name,
        icon: 'send',
        keywords: 'broadcast gui tin nhieu agent',
        run: go(() => active && useUi.getState().setBroadcast(active.id))
      },
      {
        id: 'a-layout',
        group: 'action',
        label: t('shell.palette.toggleLayout'),
        shortcut: keyLabel('layout'),
        icon: 'lgrid',
        keywords: 'kieu xep luoi o chinh chia deu layout grid',
        run: go(() => {
          if (!active) return
          setTab('agents')
          useAgents.getState().setMode(active.id)
        })
      },
      { id: 'a-newws', group: 'action', label: t('shell.palette.newWorkspace'), icon: 'folder', run: go(() => void startNewWorkspace()) },
      { id: 'a-sidebar', group: 'action', label: t('shell.palette.toggleSidebar'), shortcut: keyLabel('sidebar'), icon: 'side', run: go(toggleSidebar) },
      ...PANE_TYPES.filter((p) => p.type !== 'computer' || computer).map((p) => ({
        id: `a-pane-${p.type}`,
        group: 'action' as Group,
        label: t(p.label),
        ...(p.hotkey ? { shortcut: keyLabel(p.hotkey) } : {}),
        icon: p.icon,
        keywords: PANE_WORDS[p.type],
        run: go(() => active && void openType(active.id, p.type))
      })),
      { id: 'a-settings', group: 'action', label: t('shell.palette.settings'), shortcut: keyLabel('settings'), icon: 'gear', run: go(() => openSettings()) },
      { id: 'a-theme', group: 'action', label: t('shell.palette.toggleTheme'), shortcut: keyLabel('theme'), icon: 'sun', run: go(() => void window.stag.theme.toggle()), keywords: 'giao dien theme mau sang toi light dark' },
      ...(['dark', 'light', 'system'] as const).map((pref) => ({
        id: `a-theme-${pref}`,
        group: 'action' as Group,
        label: t('shell.palette.theme', { mode: t(pref === 'dark' ? 'settings.appearance.dark' : pref === 'light' ? 'settings.appearance.light' : 'settings.appearance.system') }),
        icon: (pref === 'dark' ? 'moon' : pref === 'light' ? 'sun' : 'monitor') as IconName,
        run: go(() => void useSettings.getState().save({ general: { theme: pref } })),
        keywords: 'giao dien theme mau light dark windows he thong'
      })),
      ...(['vi', 'en'] as const).map((language) => ({
        id: `a-lang-${language}`,
        group: 'action' as Group,
        label: t('shell.palette.language', { name: t(language === 'vi' ? 'settings.appearance.languageVi' : 'settings.appearance.languageEn') }),
        icon: 'globe' as IconName,
        run: go(() => void useSettings.getState().save({ general: { language } })),
        keywords: 'ngon ngu language tieng viet english'
      }))
    )
    for (const [id, label] of SETTINGS)
      cmds.push({ id: `s-${id}`, group: 'settings', label: t(label), icon: 'gear', run: go(() => openSettings(id)), keywords: 'cai dat settings' })
    for (const w of workspaces) {
      const st = agentsByWs[w.id]
      if (!st) continue
      for (const a of st.agents) {
        const view = statusView(!!st.running[a.id], !!st.starting[a.id], boards[w.id]?.statuses.find((x) => x.agentId === a.id), agentKind(a))
        const terminal = agentKind(a) === 'terminal'
        cmds.push({
          id: `ag-${a.id}`,
          group: 'agent',
          label: terminal ? a.name : `@${a.name}`,
          hint: `${workspaces.length > 1 ? `${w.name} · ` : ''}${w.projects?.length ? `${w.projects.find((p) => p.id === a.projectId)?.name ?? t('common.name.rootProject')} · ` : ''}${view.label}`,
          icon: terminal ? 'term' : 'bot',
          run: go(() => {
            setActive(w.id)
            openAgent(w.id, a.id)
          }),
          keywords: a.name
        })
      }
    }
    return cmds
    // eslint-disable-next-line react-hooks/exhaustive-deps -- locale: nhãn đổi theo ngôn ngữ
  }, [active, workspaces, agentsByWs, boards, pluginItems, settingsValue, setPalette, setTab, setNewAgent, setActive, openSettings, toggleSidebar, keyLabel('terminal'), locale])

  const commands = useMemo(() => {
    let text = q.trim()
    let only: Group | null = null
    if (text.startsWith('@')) {
      only = 'agent'
      text = text.slice(1)
    } else if (text.startsWith('>')) {
      only = 'action'
      text = text.slice(1)
    }
    const needle = norm(text.trim())
    return all.filter((c) => (!only || c.group === only) && (!needle || norm(`${c.label} ${c.keywords ?? ''} ${c.hint ?? ''}`).includes(needle)))
  }, [all, q])

  // File luôn đứng sau các lệnh khớp: danh sách file tới trễ thì dòng đang chọn không nhảy.
  const shown = useMemo<Cmd[]>(() => {
    if (!fileQuery || !wsId || !files || asked.current !== wsId) return commands
    return [
      ...commands,
      ...rankFiles(files, fileQuery, MAX_FILES).map(({ file }) => ({
        id: `f-${file.rel}`,
        group: 'file' as Group,
        label: file.shown.slice(file.name),
        hint: file.shown.slice(0, Math.max(0, file.name - 1)),
        icon: 'file' as IconName,
        run: () => {
          setPalette(false)
          openFile(wsId, file.rel)
        }
      }))
    ]
  }, [commands, files, fileQuery, wsId, setPalette])

  useEffect(() => setSel(0), [q])
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[data-sel="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [sel, shown])

  function onKey(e: React.KeyboardEvent): void {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSel((i) => Math.min(shown.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSel((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      shown[sel]?.run()
    } else if (e.key === 'Escape') {
      // Cài đặt đang mở phía dưới cũng nghe Esc: một lần Esc chỉ đóng bảng lệnh.
      e.stopPropagation()
      e.preventDefault()
      close()
    }
  }

  let lastGroup = ''
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-scrim pt-[84px]" onMouseDown={close}>
      <div
        className="flex max-h-[80vh] w-[620px] max-w-[92vw] flex-col overflow-hidden rounded-[10px] border border-line-2 bg-panel shadow-modal"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          placeholder={t('shell.title.search')}
          spellCheck={false}
          autoComplete="off"
          className="w-full border-0 border-b border-line bg-transparent px-3.5 py-3 text-[15px] text-fg outline-none select-text placeholder:text-dim"
        />
        <div ref={listRef} className="max-h-[400px] overflow-y-auto p-1.5">
          {shown.length === 0 && !(fileQuery && wsId && !files) && <div className="px-3 py-6 text-center text-[12px] text-dim">{t('shell.palette.empty')}</div>}
          {shown.map((c, i) => {
            const head = c.group !== lastGroup
            lastGroup = c.group
            return (
              <div key={c.id}>
                {head && <div className="px-2 pt-2 pb-0.5 text-[11px] font-semibold tracking-[0.06em] text-dim">{t(GROUP_LABEL[c.group]).toUpperCase()}</div>}
                <button
                  type="button"
                  data-sel={i === sel}
                  onMouseMove={() => setSel(i)}
                  onClick={c.run}
                  className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left ${i === sel ? 'bg-panel-3' : ''}`}
                >
                  <Icon name={c.icon} className={i === sel ? 'text-accent' : 'text-dim'} />
                  <span className="min-w-0 truncate">{c.label}</span>
                  {c.hint && <span className="min-w-0 shrink truncate text-[12px] text-muted">{c.hint}</span>}
                  <span className="flex-1" />
                  {c.shortcut && <kbd className="shrink-0 rounded border border-line-2 border-b-2 bg-panel-2 px-1 font-mono text-[11px] text-muted">{c.shortcut}</kbd>}
                </button>
              </div>
            )
          })}
        </div>
        <div className="flex gap-3.5 border-t border-line px-3 py-2 text-[11px] text-dim">
          <span>{t('shell.palette.keyPick')}</span>
          <span>{t('shell.palette.keyRun')}</span>
          <span>{t('shell.palette.keyClose')}</span>
          <span className="flex-1" />
          <span>{t('shell.palette.keyPrefix')}</span>
        </div>
      </div>
    </div>
  )
}
