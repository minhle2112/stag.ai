import { useEffect, useState } from 'react'
import { SESSION_MS, usageWarning, WEEK_MS, type ClaudeUsageState } from '@shared/claudeUsage'
import { cliUsageWarning, windowName, windowShort, type CliUsageId, type CliUsageState } from '@shared/cliUsage'
import { useSettings } from '../../store/settings'
import { useT } from '../../i18n'
import { KindLogo } from '../ui/KindLogo'
import { UsageItem, type UsageSection } from './UsageItem'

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
      id="claude"
      name="Claude"
      glyph={<KindLogo kind="claude" size={13} />}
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
      expired={state.expired}
      refresh={async () => setState(await window.stag.claudeUsage.refresh())}
    />
  )
}

const CLI: Record<CliUsageId, { name: string; glyph: React.JSX.Element }> = {
  codex: { name: 'Codex', glyph: <KindLogo kind="codex" size={13} /> },
  antigravity: { name: 'Antigravity', glyph: <KindLogo kind="antigravity" size={13} /> }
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
  const { name, glyph } = CLI[id]
  return (
    <UsageItem
      id={id}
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
      refresh={async () => setState(await window.stag.cliUsage.refresh(id))}
    />
  )
}
