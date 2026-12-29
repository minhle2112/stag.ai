import { useState } from 'react'
import type { ChatBlock } from '@shared/chat'
import { useChat } from '../../store/chat'
import { useT } from '../../i18n'
import { formatTokens } from '../../status'
import { Icon } from '../Icon'
import { formatDuration } from './chatLogic'
import { OutputBox } from './ToolCard'
import { Fold } from './ui'
import { useNow } from './useNow'
import { workflowMeta } from './workflow'
import { AgentDots, WorkflowPhases } from './WorkflowProgress'

type ToolBlock = Extract<ChatBlock, { type: 'tool' }>

/**
 * Dynamic workflow trong hội thoại, kiểu Claude Desktop: đang chạy là thẻ nhỏ (tên, số agent, thời gian, lưới chấm); xong
 * thì còn một dòng "Đã chạy workflow". Bấm để xem giai đoạn và từng agent.
 */
export function WorkflowCard({ block, agentId }: { block: ToolBlock; agentId: string }): React.JSX.Element {
  const t = useT()
  const canStop = useChat((s) => !!s.byAgent[agentId]?.catalog?.canStopTask)
  const [open, setOpen] = useState(false)
  const [script, setScript] = useState(false)
  const [stopping, setStopping] = useState(false)
  const w = block.workflow
  const meta = workflowMeta(block.input)
  const running = w?.status === 'running'
  const starting = !w && block.state === 'running'
  const live = running || starting
  const now = useNow(running)

  const failed = w?.status === 'failed' || block.state === 'error' || block.state === 'denied'
  const agents = w?.agents ?? []
  const total = agents.length + (w?.more ?? 0)
  const bad = agents.filter((a) => a.state === 'failed').length
  const name = w?.name || meta.name
  const about = w?.description || meta.description
  const time = w ? formatDuration((w.endedAt ?? now) - w.startedAt) : ''
  const phases = w && (w.phases.length || w.agents.length) ? w : { phases: meta.phases, agents, status: w?.status ?? ('running' as const) }

  const detail = open && (
    <div className="text-[12px]">
      {about && about !== name && <div className="px-1.5 pb-1 leading-[1.5] break-words text-muted">{about}</div>}
      <WorkflowPhases workflow={phases} now={now} />
      <div className="mt-1 flex min-h-5 flex-wrap items-center gap-x-3 px-1.5 text-dim">
        {!!w?.tokens && <span className="tabular-nums">{t('chatPanels.tasks.tokens', { tokens: formatTokens(w.tokens) })}</span>}
        {meta.script && (
          <Fold open={script} onClick={() => setScript(!script)}>
            {t('chatView.workflow.script')}
          </Fold>
        )}
      </div>
      {script && <div className="mt-1.5"><OutputBox text={meta.script} /></div>}
      {failed && block.output && <div className="mt-1.5"><OutputBox text={block.output} error /></div>}
    </div>
  )

  if (!live) {
    const label = failed ? 'chatView.workflow.ranFailed' : w?.status === 'stopped' ? 'chatView.workflow.ranStopped' : 'chatView.workflow.ran'
    const facts = [total ? t('chatView.workflow.agents', { count: total }) : '', time].filter(Boolean)
    return (
      <section data-workflow="done" aria-label={t('chatView.workflow.title')}>
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="group/wf flex max-w-full items-center gap-1.5 py-0.5 text-left text-[13px] text-muted hover:text-fg">
          <span className={`shrink-0 ${failed ? 'text-danger-text' : ''}`}>{t(label)}</span>
          {name && <span className="min-w-0 truncate text-fg">{name}</span>}
          {facts.length > 0 && <span className="shrink-0 text-dim tabular-nums @max-[420px]/chat:hidden">· {facts.join(' · ')}</span>}
          {bad > 0 && <span className="shrink-0 text-danger-text">· {t('chatView.workflow.count.failed', { count: bad })}</span>}
          <Icon name="cr" size={12} className={`shrink-0 text-dim transition-transform group-hover/wf:text-fg ${open ? 'rotate-90' : ''}`} />
        </button>
        {detail && <div className="mt-1.5 max-w-[560px] rounded-[10px] border border-line bg-bg px-2 py-2">{detail}</div>}
      </section>
    )
  }

  return (
    <section
      data-workflow="live"
      aria-label={t('chatView.workflow.title')}
      className={`group/wf relative max-w-full rounded-xl border border-line-2 bg-panel-2 transition-colors hover:border-line-3 ${open ? 'w-[560px]' : 'w-[318px]'}`}
    >
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-start gap-2 rounded-xl px-3 py-2.5 text-left -outline-offset-2">
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          {name && <span className="shimmer-text min-w-0 truncate pr-6 text-[13px]">{name}</span>}
          <span className="flex min-w-0 gap-3 text-[12px] text-muted tabular-nums">
            <span className={name ? '' : 'shimmer-text'}>{starting ? t('chatView.workflow.starting') : stopping ? t('chatPanels.tasks.stopping') : t('chatPanels.tasks.kind.workflow')}</span>
            {total > 0 && <span>{t('chatView.workflow.agents', { count: total })}</span>}
            {time && <span>{time}</span>}
          </span>
          <span className="block pt-1.5 pb-0.5">
            <AgentDots agents={agents} rows={8} more />
          </span>
        </span>
        <Icon name="cr" size={14} className={`mt-0.5 shrink-0 text-dim transition-transform group-hover/wf:text-fg ${open ? 'rotate-90' : ''}`} />
      </button>
      {running && canStop && block.taskId && (
        <button
          type="button"
          aria-disabled={stopping || undefined}
          aria-label={t('chatView.workflow.stop')}
          data-tip={t('chatView.workflow.stop')}
          onClick={() => {
            if (stopping) return
            setStopping(true)
            void useChat.getState().control(agentId, { type: 'stopTask', taskId: block.taskId! }).finally(() => setStopping(false))
          }}
          className="absolute top-1.5 right-8 grid h-6 w-6 place-items-center rounded text-dim opacity-0 group-focus-within/wf:opacity-100 group-hover/wf:opacity-100 hover:bg-panel-3 hover:text-fg aria-disabled:opacity-40"
        >
          <Icon name="stop" size={12} />
        </button>
      )}
      {detail && <div className="border-t border-line px-1.5 py-2">{detail}</div>}
    </section>
  )
}
