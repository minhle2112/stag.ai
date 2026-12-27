import { useEffect, useState } from 'react'
import { SESSION_MS, usageWarning, WEEK_MS, type ClaudeUsageState } from '@shared/claudeUsage'
import { cliUsageWarning, windowName, windowShort, type CliUsageId, type CliUsageState } from '@shared/cliUsage'
import { useSettings } from '../../store/settings'
import { tx, useT } from '../../i18n'
import { UsageItem, type UsageSection } from './UsageItem'

/** Ngôi sao cam của Claude. */
function ClaudeGlyph(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" fill="#d97757" className="shrink-0" aria-hidden>
      <path d="M8 0l1.6 5.2L15 6.4l-4.3 3 1.5 5.6L8 11.8 3.8 15l1.5-5.6L1 6.4l5.4-1.2z" />
    </svg>
  )
}

/** Mục "Claude" ở thanh trạng thái: % phiên 5 giờ + % tuần. */
export function ClaudeUsageItem(): React.JSX.Element | null {
  const t = useT()
  const enabled = useSettings((s) => s.value.app.general.claudeUsage)
  const [state, setState] = useState<ClaudeUsageState | null>(null)

  useEffect(() => {
    let alive = true
    void window.stag.claudeUsage.get().then((s) => alive && setState(s))
    const off = window.stag.claudeUsage.onChanged(setState)
    return () => {
      alive = false
      off()
    }
  }, [])

  if (!enabled || !state || state.status === 'off') return null
  const u = state.status === 'ok' ? state.usage : null
  const sections: UsageSection[] = []
  if (u?.session) sections.push({ cap: t('usage.item.currentSession'), meters: [{ name: t('usage.item.fiveHours'), w: u.session, ms: SESSION_MS }] })
  if (u && (u.week || u.models.length))
    sections.push({
      cap: t('usage.item.thisWeek'),
      meters: [
        ...(u.week ? [{ name: t('usage.item.allModels'), w: u.week, ms: WEEK_MS }] : []),
        ...u.models.map((m) => ({ name: t('usage.item.onlyModel', { model: m.label }), w: m, ms: WEEK_MS }))
      ]
    })
  return (
    <UsageItem
      name="Claude"
      glyph={<ClaudeGlyph />}
      status={state.status}
      rings={[
        ...(u?.session ? [{ w: u.session, short: t('usage.item.ringSession'), name: t('usage.window.session') }] : []),
        ...(u?.week ? [{ w: u.week, short: t('usage.item.ringWeek'), name: t('usage.window.week') }] : [])
      ]}
      sections={sections}
      warn={(now) => (u ? usageWarning(u, now) : null)}
      email={state.account?.email ?? ''}
      plan={state.account?.plan ?? ''}
      fetchedAt={state.fetchedAt}
      error={state.error}
      loginHint={tx('usage.item.loginHint', { command: <b>/login</b> })}
      refresh={async () => setState(await window.stag.claudeUsage.refresh())}
    />
  )
}

// Logo Codex và Antigravity: Lobe Icons 1.107.0 (https://github.com/lobehub/lobe-icons), MIT, Copyright (c) LobeHub.
const CODEX_LOGO =
  'M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z'
const AGY_LOGO =
  'M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z'

function LogoGlyph({ d, className }: { d: string; className: string }): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" fillRule="evenodd" className={`shrink-0 ${className}`} aria-hidden>
      <path clipRule="evenodd" d={d} />
    </svg>
  )
}

const CLI: Record<CliUsageId, { name: string; glyph: React.JSX.Element; login: string }> = {
  codex: { name: 'Codex', glyph: <LogoGlyph d={CODEX_LOGO} className="text-fg" />, login: 'codex login' },
  antigravity: { name: 'Antigravity', glyph: <LogoGlyph d={AGY_LOGO} className="text-[#4285f4]" />, login: 'agy login' }
}

/** Mục "Codex" / "Antigravity": vòng % của nhóm chính, bảng chi tiết có mọi nhóm. */
export function CliUsageItem({ id }: { id: CliUsageId }): React.JSX.Element | null {
  const t = useT()
  const [state, setState] = useState<CliUsageState | null>(null)

  useEffect(() => {
    let alive = true
    void window.stag.cliUsage.get(id).then((s) => alive && setState(s))
    const off = window.stag.cliUsage.onChanged((from, s) => from === id && setState(s))
    return () => {
      alive = false
      off()
    }
  }, [id])

  if (!state || state.status === 'off' || state.status === 'hidden') return null
  const { name, glyph, login } = CLI[id]
  return (
    <UsageItem
      name={name}
      glyph={glyph}
      status={state.status}
      rings={(state.groups[0]?.windows ?? []).map((w) => ({ w, short: windowShort(w.ms), name: windowName(w.ms) }))}
      sections={state.groups.map((g) => ({ cap: (g.name || t('usage.item.limits')).toUpperCase(), meters: g.windows.map((w) => ({ name: windowName(w.ms), w, ms: w.ms })) }))}
      warn={(now) => cliUsageWarning(state.groups, now)}
      email={state.email}
      plan={state.plan}
      fetchedAt={state.fetchedAt}
      error={state.error}
      loginHint={tx('usage.item.cliLoginHint', { command: <b>{login}</b> })}
      refresh={async () => setState(await window.stag.cliUsage.refresh(id))}
    />
  )
}
