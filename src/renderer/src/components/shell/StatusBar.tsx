import { useState } from 'react'
import { scopeLocks } from '@shared/scope'
import { agentKind } from '@shared/types'
import { openAgent, useAgents } from '../../store/agents'
import { useBoard } from '../../store/board'
import { useUi } from '../../store/ui'
import { useActiveWorkspace } from '../../store/workspaces'
import { Icon } from '../Icon'
import { PluginStatusItems } from '../PluginStatusBar'
import { ClaudeUsageItem, CliUsageItem } from './ClaudeUsage'
import { useWaitingAgents } from './useWaiting'
import { useT } from '../../i18n'

/** Thanh trạng thái dưới cùng (cao 24px): số agent đang chạy / chờ bạn, usage Claude / Codex / Antigravity, khoá phạm vi đang giữ, mục của plugin. */
export function StatusBar(): React.JSX.Element {
  const t = useT()
  const ws = useActiveWorkspace()
  const board = useBoard((s) => (ws ? s.byWs[ws.id] : undefined))
  const agents = useAgents((s) => (ws ? s.byWs[ws.id] : undefined))
  const openSettings = useUi((s) => s.openSettings)
  const waits = useWaitingAgents().filter((w) => w.wsId === ws?.id)
  const waiting = waits.length
  const locks = board && ws ? scopeLocks(board.tasks, ws.path).filter((l) => l.entries.length > 0) : []
  const team = (agents?.agents ?? []).filter((a) => agentKind(a) !== 'terminal')
  const running = team.filter((a) => agents?.running[a.id]).length
  const total = team.length
  const [lockOpen, setLockOpen] = useState(false)

  return (
    <footer className="relative flex h-6 shrink-0 items-center gap-0.5 overflow-hidden border-t border-line bg-bg0 px-1.5 text-[12px] whitespace-nowrap text-muted">
      {ws && (
        <span className="flex h-[22px] items-center gap-1.5 px-2" data-tip={t('shell.status.agentsTip', { count: total, running, waiting })}>
          <span className={`sdot ${waiting ? 'wa' : running ? 'ok' : 'off'}`} />
          {t('shell.status.running', { count: running })}
          {total - running > 0 && ` · ${t('shell.status.stopped', { count: total - running })}`}
          {waiting > 0 && (
            <button type="button" onClick={() => openAgent(waits[0].wsId, waits[0].agentId)} className="text-wait hover:underline">
              {t('shell.status.waiting', { count: waiting })}
            </button>
          )}
        </span>
      )}
      <ClaudeUsageItem />
      <CliUsageItem id="codex" />
      <CliUsageItem id="antigravity" />
      {locks.length > 0 && (
        <div className="relative">
          <button
            type="button"
            onClick={() => setLockOpen((v) => !v)}
            data-tip={t('shell.status.locksTip', { count: locks.length })}
            className="flex h-[22px] items-center gap-1.5 rounded px-2 hover:bg-panel-2 hover:text-fg"
          >
            <Icon name="lock" size="s" />
            {locks.length}
          </button>
          {lockOpen && (
            <>
              <div className="fixed inset-0 z-40" onMouseDown={() => setLockOpen(false)} />
              <div className="absolute bottom-full left-0 z-50 mb-1 w-80 overflow-hidden rounded-lg border border-line-2 bg-pop p-1 text-[12px] shadow-pop">
                <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold tracking-[0.07em] text-dim">{t('shell.status.locksTitle')}</div>
                {locks.map((l) => {
                  const a = agents?.agents.find((x) => x.id === l.task.agentId)
                  return (
                    <div key={l.task.id} className="flex items-center gap-2 px-2.5 py-1.5">
                      <span className="shrink-0 font-medium text-fg">{a?.name ?? 'agent'}</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-dim">{l.entries.map((e) => e.label || t('shell.status.wholeProject')).join(', ')}</span>
                    </div>
                  )
                })}
                <button
                  type="button"
                  onClick={() => {
                    setLockOpen(false)
                    openSettings('scope')
                  }}
                  className="mt-1 block w-full rounded-md px-2.5 py-1.5 text-left text-muted hover:bg-panel-3 hover:text-fg"
                >
                  {t('shell.status.scopeSettings')}
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <PluginStatusItems />
      <span className="flex-1" />
    </footer>
  )
}
