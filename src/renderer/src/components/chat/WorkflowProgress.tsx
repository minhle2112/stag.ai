import { useState } from 'react'
import type { ChatWorkflow, ChatWorkflowAgent } from '@shared/chat'
import { useT } from '../../i18n'
import { formatTokens } from '../../status'
import { Icon } from '../Icon'
import { formatDuration, shortModel } from './chatLogic'
import { agentCounts, workflowPhases, type PhaseView } from './workflow'

/** Agent hiện sẵn khi mở một giai đoạn; nhiều hơn thì gập. */
const AGENTS_SHOWN = 10
/** Agent lỗi hiện dưới giai đoạn đang gập. */
const FAILED_SHOWN = 3

/** Lưới chấm: mỗi chấm một agent, màu theo trạng thái. `more` = còn chạy, có thể thêm agent (chấm mờ ở cuối). */
export function AgentDots({ agents, rows, more }: { agents: ChatWorkflowAgent[]; rows?: number; more: boolean }): React.JSX.Element {
  const t = useT()
  const c = agentCounts(agents)
  return (
    <span
      role="img"
      aria-label={t('chatView.workflow.dots', { done: c.done, total: agents.length, running: c.running, failed: c.failed })}
      className="grid w-full gap-[2px] overflow-hidden"
      style={{ gridTemplateColumns: 'repeat(auto-fill, 6px)', maxHeight: rows ? rows * 8 - 2 : undefined }}
    >
      {agents.map((a, i) => (
        <span key={a.id} className={`agent-dot ${a.state}`} style={a.state === 'running' ? { animationDelay: `${-((i * 0.62) % 1) * 2.8}s` } : undefined} />
      ))}
      {more && <span className="agent-dot more" />}
    </span>
  )
}

/** "1 đang chạy · 3 xong · 1 lỗi": chỉ những trạng thái có agent. */
export function AgentCounts({ agents }: { agents: ChatWorkflowAgent[] }): React.JSX.Element {
  const t = useT()
  const c = agentCounts(agents)
  const parts = (['running', 'failed', 'queued', 'done', 'stopped'] as const).filter((k) => c[k] > 0)
  return (
    <>
      {parts.map((k, i) => (
        <span key={k} className="whitespace-nowrap">
          {i > 0 && <span aria-hidden>· </span>}
          <span className={k === 'failed' ? 'text-danger-text' : ''}>{t(`chatView.workflow.count.${k}`, { count: c[k] })}</span>
        </span>
      ))}
    </>
  )
}

function AgentLine({ agent, now }: { agent: ChatWorkflowAgent; now: number }): React.JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const ms = agent.ms ?? (agent.state === 'running' && agent.startedAt ? now - agent.startedAt : 0)
  const result = agent.state === 'stopped' ? undefined : agent.result
  const time = agent.state === 'done' || agent.state === 'running' ? formatDuration(ms) : t(`chatView.workflow.state.${agent.state}`)
  const tip = [agent.label.length > 28 ? agent.label : '', shortModel(agent.model), agent.tools ? t('chatPanels.tasks.tools', { count: agent.tools }) : ''].filter(Boolean).join(' · ')
  return (
    <li>
      <button
        type="button"
        aria-disabled={!result || undefined}
        aria-expanded={result ? open : undefined}
        onClick={() => result && setOpen(!open)}
        className="group/agent grid min-h-[22px] w-full grid-cols-[14px_minmax(0,1fr)_52px_64px] items-center gap-x-1.5 rounded px-1.5 text-left text-muted -outline-offset-2 hover:bg-panel-3 aria-disabled:cursor-default aria-disabled:hover:bg-transparent @max-[420px]/chat:grid-cols-[14px_minmax(0,1fr)_64px]"
      >
        {agent.state === 'done' ? <Icon name="check" size={12} className="text-dim" /> : <span />}
        <span className="sr-only">{t(`chatView.workflow.state.${agent.state}`)}</span>
        <span className="flex min-w-0 items-center gap-1" data-tip={tip || undefined}>
          <span className={`min-w-0 truncate ${agent.state === 'running' ? 'shimmer-text' : ''}`}>{agent.label}</span>
          {result && <Icon name="cr" size={11} className={`shrink-0 text-dim transition-transform ${open ? 'rotate-90' : 'opacity-0 group-hover/agent:opacity-100 group-focus-visible/agent:opacity-100'}`} />}
        </span>
        <span className="text-right tabular-nums @max-[420px]/chat:hidden">{agent.tokens ? formatTokens(agent.tokens) : ''}</span>
        <span className={`text-right tabular-nums ${agent.state === 'failed' ? 'text-danger-text' : ''}`}>{time}</span>
      </button>
      {open && result && <div className="mt-0.5 mb-1.5 ml-[26px] max-h-[220px] overflow-y-auto pr-1.5 leading-[1.5] break-words whitespace-pre-wrap text-fg select-text">{result}</div>}
    </li>
  )
}

function Phase({ phase, live, now }: { phase: PhaseView; live: boolean; now: number }): React.JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const shown = all ? phase.agents : phase.agents.slice(0, AGENTS_SHOWN)
  const failed = phase.agents.filter((a) => a.state === 'failed')
  const empty = !phase.agents.length
  return (
    <li data-workflow-phase>
      <button
        type="button"
        aria-disabled={empty || undefined}
        aria-expanded={empty ? undefined : open}
        onClick={() => !empty && setOpen(!open)}
        className="w-full rounded-md px-1.5 text-left text-muted -outline-offset-2 hover:bg-panel-3 aria-disabled:cursor-default aria-disabled:hover:bg-transparent"
      >
        <span className="flex h-7 items-center gap-1">
          <span className={`min-w-0 truncate ${phase.state === 'running' ? 'text-fg' : ''}`}>{phase.title || t('chatView.workflow.noPhase')}</span>
          {!empty && <Icon name="cr" size={12} className={`shrink-0 text-dim transition-transform ${open ? 'rotate-90' : ''}`} />}
          <span className="flex-1" />
          {failed.length > 0 && <span className="shrink-0 text-danger-text">{t('chatView.workflow.count.failed', { count: failed.length })} ·</span>}
          {!empty && (
            <span className="shrink-0 tabular-nums">
              {phase.done}/{phase.agents.length}
            </span>
          )}
        </span>
        {!empty && (phase.state === 'running' || open) && (
          <span className="block pb-2">
            <AgentDots agents={phase.agents} more={live && phase.state === 'running'} />
          </span>
        )}
      </button>
      {!open && failed.length > 0 && (
        <ul className="pb-1 text-dim">
          {failed.slice(0, FAILED_SHOWN).map((a) => (
            <li key={a.id} className="truncate px-1.5 leading-[1.6]" data-tip={a.result?.slice(0, 600)}>
              {a.label}
              {a.result ? `: ${a.result}` : ''}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <>
          <div aria-hidden className="grid grid-cols-[14px_minmax(0,1fr)_52px_64px] gap-x-1.5 px-1.5 text-[11px] text-dim @max-[420px]/chat:grid-cols-[14px_minmax(0,1fr)_64px]">
            <span />
            <span>{t('chatView.workflow.col.agent')}</span>
            <span className="text-right @max-[420px]/chat:hidden">{t('chatView.workflow.col.tokens')}</span>
            <span className="text-right">{t('chatView.workflow.col.time')}</span>
          </div>
          <ul className="pb-1.5">
            {shown.map((a) => (
              <AgentLine key={a.id} agent={a} now={now} />
            ))}
            {phase.agents.length > AGENTS_SHOWN && (
              <li>
                <button type="button" onClick={() => setAll(!all)} className="ml-[20px] px-1.5 py-0.5 text-dim hover:text-fg">
                  {all ? t('chat.collapse') : t('chatView.workflow.moreAgents', { count: phase.agents.length - shown.length })}
                </button>
              </li>
            )}
          </ul>
        </>
      )}
    </li>
  )
}

/** Các giai đoạn của một workflow; bấm một giai đoạn để xem từng agent. Dùng chung cho thẻ trong hội thoại và danh sách tác vụ nền. */
export function WorkflowPhases({ workflow, now }: { workflow: Pick<ChatWorkflow, 'phases' | 'agents' | 'status'>; now: number }): React.JSX.Element | null {
  const phases = workflowPhases(workflow)
  if (!phases.length) return null
  return (
    <ul className="flex flex-col">
      {phases.map((p, i) => (
        <Phase key={i} phase={p} live={workflow.status === 'running'} now={now} />
      ))}
    </ul>
  )
}
