import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AppMeta } from '@shared/types'
import { useUi, type SettingsSection } from '../../store/ui'
import { useApprovals } from '../../store/approvals'
import { Icon, type IconName } from '../Icon'
import { Modal } from '../Modal'
import { flash } from '../vault/scroll'
import { searchSettings } from './settingsSearch'
import { Group, Row, SectionTitle, SmallButton } from './controls'
import { AdaptersSection } from './AdaptersSection'
import { ConnectorsSection } from './ConnectorsSection'
import { SecretsSection } from './SecretsSection'
import { PasswordsSection } from './PasswordsSection'
import { SkillsSection } from './SkillsSection'
import { PluginsSection } from './PluginsSection'
import { GeneralSection } from './GeneralSection'
import { AppearanceSection } from './AppearanceSection'
import { HotkeysSection } from './HotkeysSection'
import { CompactSection } from './CompactSection'
import { ScopeSection } from './ScopeSection'
import { AgentApiSection } from './AgentApiSection'
import { BrowserSection } from './BrowserSection'
import { ComputerSection } from './ComputerSection'
import { VoiceSection } from './VoiceSection'
import { VaultSection } from './VaultSection'
import { UpdateRow } from './UpdateRow'
import { useT } from '../../i18n'
import type { PlainKey } from '@shared/i18n'

interface NavItem {
  id: SettingsSection
  label: PlainKey
  icon: IconName
  /** Chưa làm: hiện nhãn "sắp có" và trang mô tả. */
  soon?: string
}

/** Menu trái theo thứ tự đã chốt: Chung đầu tiên (xem vault: Settings). Mỗi mảng là một nhóm. */
const NAV: NavItem[][] = [
  [
    { id: 'general', label: 'settings.nav.general', icon: 'gear' },
    { id: 'appearance', label: 'settings.nav.appearance', icon: 'palette' },
    { id: 'hotkeys', label: 'settings.nav.hotkeys', icon: 'keyboard' },
    { id: 'voice', label: 'settings.nav.voice', icon: 'mic' }
  ],
  [
    { id: 'adapters', label: 'settings.nav.adapters', icon: 'term' },
    { id: 'connectors', label: 'settings.nav.connectors', icon: 'conn' },
    { id: 'skills', label: 'settings.nav.skills', icon: 'book' },
    { id: 'plugins', label: 'settings.nav.plugins', icon: 'plug' },
    { id: 'secrets', label: 'settings.nav.secrets', icon: 'key' },
    { id: 'passwords', label: 'settings.nav.passwords', icon: 'shield' }
  ],
  [
    { id: 'compact', label: 'settings.nav.compact', icon: 'bot' },
    { id: 'vault', label: 'settings.nav.vault', icon: 'vault' },
    { id: 'scope', label: 'settings.nav.scope', icon: 'lock' },
    { id: 'agentApi', label: 'settings.nav.agentApi', icon: 'code' },
    { id: 'browser', label: 'settings.nav.browser', icon: 'globe' },
    { id: 'computer', label: 'settings.nav.computer', icon: 'monitor' }
  ],
  [
    { id: 'data', label: 'settings.nav.data', icon: 'folder' },
    { id: 'about', label: 'settings.nav.about', icon: 'info' }
  ]
]

/** Mô tả các mục chưa làm (theo kế hoạch Settings đã chốt 2026-10-09). */
/** Mục chưa làm (nav có `soon`): tiêu đề + các ý dự kiến. */
const SOON: Partial<Record<SettingsSection, { title: string; points: string[] }>> = {}

/** Cuộn tới dòng có nhãn `name` và nháy nó; trang đọc dữ liệu xong mới có dòng đó nên chờ một lúc. */
function showSetting(box: HTMLElement, name: string): () => void {
  const until = performance.now() + 1500
  let raf = 0
  const step = (): void => {
    const el = [...box.querySelectorAll<HTMLElement>('label, h5, [data-setting]')].find((x) => x.textContent?.trim() === name)
    if (el) {
      const row = el.closest<HTMLElement>('.border-b') ?? el
      row.scrollIntoView({ block: 'center' })
      return flash(row)
    }
    if (performance.now() < until) raf = requestAnimationFrame(step)
  }
  raf = requestAnimationFrame(step)
  return () => cancelAnimationFrame(raf)
}

/** Cửa sổ Cài đặt, nằm giữa app (kiểu Claude): menu + ô tìm bên trái, nội dung bên phải. */
export function SettingsPage(): React.JSX.Element {
  const t = useT()
  const section = useUi((s) => s.settings) ?? 'general'
  const open = useUi((s) => s.openSettings)
  const pending = useApprovals((s) => s.items.length)
  const [q, setQ] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const content = useRef<HTMLElement>(null)
  const seek = useRef<(() => void) | null>(null)

  // Rời ô đang gõ trước: nhiều ô lưu lúc con trỏ rời đi.
  const close = (): void => {
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    useUi.getState().closeSettings()
  }

  // Mở ra thì con trỏ ở ô tìm; đóng lại thì trả về chỗ cũ (ô chat, terminal, trình soạn…).
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    if (!useUi.getState().settingsFocus) search.current?.focus()
    return () => {
      seek.current?.()
      if (before?.isConnected) before.focus({ preventScroll: true })
    }
  }, [])

  // Đổi mục: bắt đầu từ đầu trang.
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0
  }, [section])

  const hits = searchSettings(q, NAV.flat())
  const searching = !!q.trim()
  const go = (id: SettingsSection, name?: string): void => {
    seek.current?.()
    open(id)
    seek.current = name && content.current ? showSetting(content.current, name) : null
  }

  const item = (n: NavItem): React.JSX.Element => (
    <button
      key={n.id}
      type="button"
      onClick={() => go(n.id)}
      aria-current={section === n.id ? 'page' : undefined}
      className={`flex h-[33px] w-full items-center gap-3 rounded-lg px-2.5 text-left text-[13.5px] ${section === n.id ? 'bg-panel-3 text-fg' : 'text-fg/85 hover:bg-panel-2 hover:text-fg'}`}
    >
      <Icon name={n.icon} className={section === n.id ? 'text-fg' : 'text-muted'} />
      <span className="min-w-0 flex-1 truncate">{t(n.label)}</span>
      {n.soon && <span className="rounded bg-line/60 px-1.5 text-[11px] text-muted">{t('settings.page.soon')}</span>}
      {n.id === 'connectors' && pending > 0 && (
        <span className="rounded-full bg-wait px-1.5 text-[11px] font-semibold text-wait-on" data-tip={t('settings.page.pendingTip')}>
          {pending}
        </span>
      )}
    </button>
  )

  return (
    <Modal title={t('settings.page.aria')} width="w-[1024px]" tall onClose={close}>
      <nav className="flex w-[220px] shrink-0 flex-col border-r border-line">
        <div className="mx-4 mt-4 mb-2 flex h-7 shrink-0 items-center gap-2.5 rounded-lg bg-panel-2 px-2.5">
          <Icon name="search" size="s" className="text-muted" />
          <input
            ref={search}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter' && hits[0]) go(hits[0].id, hits[0].names[0])
              // Esc lần đầu xoá chữ tìm, lần sau mới đóng cửa sổ.
              if (e.key === 'Escape' && q) {
                e.preventDefault()
                setQ('')
              }
            }}
            placeholder={t('settings.page.search')}
            aria-label={t('settings.page.search')}
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-dim"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {!searching
            ? NAV.map((group, i) => (
                <div key={i} className={i ? 'mt-3 border-t border-line pt-3' : ''}>
                  {group.map(item)}
                </div>
              ))
            : hits.map((h) => (
                <div key={h.id} className="mb-1">
                  {item(NAV.flat().find((n) => n.id === h.id)!)}
                  {h.names.map((name) => (
                    <button key={name} type="button" onClick={() => go(h.id, name)} className="block w-full truncate rounded-lg py-1 pr-2 pl-[38px] text-left text-[12.5px] text-muted hover:bg-panel-2 hover:text-fg">
                      {name}
                    </button>
                  ))}
                </div>
              ))}
          {searching && !hits.length && <div className="px-2.5 py-3 text-[12.5px] text-dim">{t('settings.page.noMatch')}</div>}
        </div>
      </nav>

      <main
        ref={content}
        className="@container min-w-0 flex-1 overflow-y-auto"
        onKeyDown={(e) => {
          // Đang gõ trong một ô: Esc chỉ rời ô đó (ô lưu lúc rời), bấm lần nữa mới đóng cửa sổ.
          const el = e.target as HTMLElement
          // Hộp thoại mở từ đây nằm ngoài khung này: nó tự lo Esc.
          if (e.key !== 'Escape' || e.defaultPrevented || !e.currentTarget.contains(el) || !el.closest('input:not([type=checkbox], [type=radio]), textarea, [contenteditable=true]')) return
          e.preventDefault()
          el.blur()
        }}
      >
        <div className="select-text px-6 pt-4 pb-10">
          <Section id={section} />
        </div>
      </main>
    </Modal>
  )
}

function Section({ id }: { id: SettingsSection }): React.JSX.Element {
  switch (id) {
    case 'general':
      return <GeneralSection />
    case 'appearance':
      return <AppearanceSection />
    case 'hotkeys':
      return <HotkeysSection />
    case 'adapters':
      return <AdaptersSection />
    case 'connectors':
      return <ConnectorsSection />
    case 'skills':
      return <SkillsSection />
    case 'plugins':
      return <PluginsSection />
    case 'secrets':
      return <SecretsSection />
    case 'passwords':
      return <PasswordsSection />
    case 'compact':
      return <CompactSection />
    case 'scope':
      return <ScopeSection />
    case 'agentApi':
      return <AgentApiSection />
    case 'browser':
      return <BrowserSection />
    case 'computer':
      return <ComputerSection />
    case 'voice':
      return <VoiceSection />
    case 'vault':
      return <VaultSection />
    case 'data':
      return <DataSection />
    case 'about':
      return <AboutSection />
    default:
      return <SoonSection id={id} />
  }
}

function SoonSection({ id }: { id: SettingsSection }): React.JSX.Element {
  const t = useT()
  const info = SOON[id]
  const stage = NAV.flat().find((n) => n.id === id)?.soon
  return (
    <>
      <SectionTitle title={info?.title ?? id} desc={t('settings.page.soonDesc', { stage: stage ?? '' })} />
      <div className="rounded-lg border border-dashed border-line-2 px-5 py-4">
        <ul className="list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-muted">
          {info?.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
    </>
  )
}

function useMeta(): AppMeta | null {
  const [meta, setMeta] = useState<AppMeta | null>(null)
  useEffect(() => {
    window.stag.settings.meta().then(setMeta)
  }, [])
  return meta
}

function DataSection(): React.JSX.Element {
  const t = useT()
  const meta = useMeta()
  return (
    <>
      <SectionTitle title={t('settings.nav.data')} desc={t('settings.data.desc')} />
      <Group title={t('settings.data.folder')}>
        <Row label={t('settings.data.location')} sub={<span className="break-all font-mono text-[11px]">{meta ? meta.userData : '…'}</span>}>
          <SmallButton disabled={!meta} onClick={() => meta && void window.stag.openFolder(meta.userData)}>
            {t('common.open')}
          </SmallButton>
        </Row>
        <Row label={t('settings.data.backup')} sub={t('settings.data.soon')} disabled />
      </Group>
    </>
  )
}

function AboutSection(): React.JSX.Element {
  const t = useT()
  const meta = useMeta()
  const line = (label: string, value: string | undefined): React.JSX.Element => (
    <Row label={label}>
      <span className="select-text font-mono text-[12px] text-muted">{value ?? '…'}</span>
    </Row>
  )
  return (
    <>
      <SectionTitle title={t('settings.nav.about')} desc={t('settings.about.desc')} />
      <Group title={t('settings.about.version')}>
        {line('stag.ai', meta ? `${meta.version}${meta.packaged ? '' : ' (dev)'}` : undefined)}
        {line('Electron', meta?.electron)}
        {line('Chromium', meta?.chrome)}
        {line('Node.js', meta?.node)}
      </Group>
      <Group title={t('settings.about.updates')}>
        <UpdateRow meta={meta} />
      </Group>
    </>
  )
}
