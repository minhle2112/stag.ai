import { useId, useRef, useState } from 'react'
import type { ChatTask } from '@shared/chat'
import { useChat } from '../../store/chat'
import { useT } from '../../i18n'
import { formatTokens } from '../../status'
import { Icon, type IconName } from '../Icon'
import { formatDuration } from './chatLogic'
import { lastSentAt, taskDoing, taskElapsed, tasksView } from './panelLogic'
import { useNow } from './useNow'
import { workflowOfTask } from './workflow'
import { AgentCounts, AgentDots, WorkflowPhases } from './WorkflowProgress'

export interface TasksBarProps {
  agentId: string
}

/** Tác vụ đã ẩn (id không trùng giữa các phiên). Ngoài component: đổi workspace rồi quay lại vẫn ẩn. */
const dismissed = new Set<string>()

/**
 * Tác vụ nền của phiên (agent con, lệnh nền, workflow), kiểu Claude Desktop: một dòng chữ trên ô soạn tin; bấm mở danh sách
 * Đang chạy / Đã xong. Không có tác vụ nào thì không vẽ gì.
 */
export function TasksBar({ agentId }: TasksBarProps): React.JSX.Element | null {
  const t = useT()
  const listId = useId()
  const tasks = useChat((s) => s.byAgent[agentId]?.state.tasks)
  const since = useChat((s) => lastSentAt(s.byAgent[agentId]?.items))
  const canStop = useChat((s) => !!s.byAgent[agentId]?.catalog?.canStopTask)
  const [open, setOpen] = useState(false)
  const [showDone, setShowDone] = useState(true)
  const [stopping, setStopping] = useState<ReadonlySet<string>>(() => new Set())
  const [, redraw] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  const v = tasksView(tasks, since, dismissed)
  const active = !!v?.running.length
  const leadFlow = useChat((s) => (v?.lead ? workflowOfTask(s.byAgent[agentId]?.items, v.lead) : undefined))
  const now = useNow(active || (open && !!v?.foreground.length))
  if (!v?.lead) return null

  const failed = v.finished.filter((x) => x.status === 'failed').length
  const label = active ? t('chatPanels.tasks.running', { count: v.running.length }) : t('chatPanels.tasks.finished', { count: v.finished.length })
  const doing = (!active && leadFlow?.name) || taskDoing(v.lead)

  async function stop(id: string): Promise<void> {
    setStopping((s) => new Set(s).add(id))
    // Lỗi (nếu có) hiện trên ô soạn tin.
    await useChat.getState().control(agentId, { type: 'stopTask', taskId: id })
    setStopping((s) => {
      const next = new Set(s)
      next.delete(id)
      return next
    })
  }

  function dismiss(ids: string[]): void {
    // Nút vừa bấm sắp biến mất: chuyển focus về dòng tóm tắt, hoặc về ô soạn tin khi cả thanh mất.
    const last = !active && ids.length >= v!.finished.length
    if (last) root.current?.closest('[data-cell-body]')?.querySelector('textarea')?.focus()
    else toggle.current?.focus()
    for (const id of ids) dismissed.add(id)
    redraw((n) => n + 1)
  }

  const row = (x: ChatTask): React.JSX.Element => (
    <TaskRow key={x.id} task={x} agentId={agentId} now={now} canStop={canStop} stopping={stopping.has(x.id)} onStop={() => void stop(x.id)} onDismiss={() => dismiss([x.id])} />
  )
  const live = [...v.running, ...v.foreground]

  return (
    <div ref={root} role="region" aria-label={t('chatPanels.tasks.label')} data-tasks className="mb-1 text-[12px]">
      {open && (
        <div id={listId} className="mb-1 max-h-[min(340px,45vh)] overflow-y-auto rounded-xl border border-line-2 bg-panel px-1.5 py-2">
          {live.length > 0 && (
            <section aria-label={t('chatPanels.tasks.sec.running')}>
              <h3 className="px-1.5 pb-1 font-normal text-dim">{t('chatPanels.tasks.sec.running')}</h3>
              <ul className="flex flex-col">{live.map(row)}</ul>
            </section>
          )}
          {v.finished.length > 0 && (
            <section aria-label={t('chatPanels.tasks.sec.finished')} className={live.length ? 'mt-3' : ''}>
              <h3 className="font-normal text-dim">
                <button type="button" aria-expanded={showDone} onClick={() => setShowDone(!showDone)} className="flex items-center gap-1 rounded px-1.5 pb-1 -outline-offset-2 hover:text-fg">
                  {t('chatPanels.tasks.sec.finished')}
                  <span className="tabular-nums">{v.finished.length}</span>
                  <Icon name="cr" size={12} className={`transition-transform ${showDone ? 'rotate-90' : ''}`} />
                </button>
              </h3>
              {showDone && <ul className="flex flex-col">{v.finished.map(row)}</ul>}
            </section>
          )}
        </div>
      )}
      <div className="flex h-6 items-center">
        <button
          ref={toggle}
          type="button"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          onClick={() => setOpen(!open)}
          className="flex h-full max-w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left text-muted -outline-offset-2 hover:bg-panel-3 hover:text-fg"
        >
          <span className={`shrink-0 ${active ? 'shimmer-text' : ''}`}>{label}</span>
          {failed > 0 && <span className={`shrink-0 text-danger-text ${active ? '@max-[420px]/chat:hidden' : ''}`}>· {t('chatPanels.tasks.failed', { count: failed })}</span>}
          {doing && <span className="min-w-0 truncate text-dim">{doing}</span>}
          <span className="shrink-0 text-dim tabular-nums">{formatDuration(taskElapsed(v.lead, now))}</span>
          <Icon name="cd" size={12} className={`shrink-0 text-dim ${open ? '' : 'rotate-180'}`} />
        </button>
        {!active && <SmallBtn icon="x" label={t('chatPanels.tasks.dismissAll')} onClick={() => dismiss(v.finished.map((x) => x.id))} />}
      </div>
      {/* Báo cho trình đọc màn hình khi số tác vụ đổi (không gồm đồng hồ, kẻo đọc mỗi giây). */}
      <span role="status" className="sr-only">
        {label}
      </span>
    </div>
  )
}

function SmallBtn({ icon, label, disabled, onClick }: { icon: IconName; label: string; disabled?: boolean; onClick: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      // aria-disabled thay vì disabled: nút bị khoá vẫn giữ focus bàn phím.
      onClick={() => !disabled && onClick()}
      aria-disabled={disabled || undefined}
      data-tip={label}
      aria-label={label}
      className="grid h-6 w-6 shrink-0 place-items-center rounded text-dim -outline-offset-2 hover:bg-panel-3 hover:text-fg aria-disabled:opacity-40"
    >
      <Icon name={icon} size={12} />
    </button>
  )
}

/** Một tác vụ: tên và thời gian, dòng phụ là việc đang làm / kết quả (workflow: lưới chấm). Bấm để xem đủ; rê vào hiện nút dừng / ẩn. */
function TaskRow({
  task,
  agentId,
  now,
  canStop,
  stopping,
  onStop,
  onDismiss
}: {
  task: ChatTask
  agentId: string
  now: number
  canStop: boolean
  stopping: boolean
  onStop: () => void
  onDismiss: () => void
}): React.JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const flow = useChat((s) => workflowOfTask(s.byAgent[agentId]?.items, task))
  const running = task.status === 'running'
  const name = flow?.name || task.description || task.agentType || t(`chatPanels.tasks.kind.${task.kind}`)
  // Dòng phụ bỏ khi chỉ lặp lại mô tả.
  const said = running ? task.activity : task.summary
  const detail = said && said !== name ? said : ''
  const meta = [
    task.agentType && task.agentType !== name ? task.agentType : t(`chatPanels.tasks.kind.${task.kind}`),
    task.background ? '' : t('chatPanels.tasks.foreground'),
    task.tokens ? t('chatPanels.tasks.tokens', { tokens: formatTokens(task.tokens) }) : '',
    task.toolUses ? t('chatPanels.tasks.tools', { count: task.toolUses }) : ''
  ].filter(Boolean)
  const right = stopping && running ? t('chatPanels.tasks.stopping') : task.status === 'failed' || task.status === 'stopped' ? t(`chatPanels.tasks.status.${task.status}`) : formatDuration(taskElapsed(task, now))
  const action = !running || canStop

  return (
    <li className="group/task relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="block w-full rounded-md px-1.5 py-1 text-left -outline-offset-2 hover:bg-panel-3">
        <span className="flex h-5 items-center gap-1">
          <span className={`min-w-0 truncate text-[13px] ${running ? 'text-fg' : 'text-muted'}`}>{name}</span>
          <Icon name="cr" size={12} className={`shrink-0 text-dim transition-transform ${open ? 'rotate-90' : ''}`} />
          <span className="flex-1" />
          <span className={`shrink-0 tabular-nums ${task.status === 'failed' ? 'text-danger-text' : 'text-muted'} ${action ? 'group-focus-within/task:invisible group-hover/task:invisible' : ''}`}>{right}</span>
        </span>
        {flow && flow.agents.length > 0 ? (
          <>
            <span className="flex flex-wrap gap-x-1 text-muted">
              <AgentCounts agents={flow.agents} />
            </span>
            {running && !open && (
              <span className="block pt-1.5 pb-1">
                <AgentDots agents={flow.agents} rows={4} more />
              </span>
            )}
          </>
        ) : (
          detail && !open && <span className="block truncate text-dim">{detail}</span>
        )}
      </button>
      {/* Cùng một vị trí với thời gian: dừng khi đang chạy, ẩn khi đã xong. */}
      {action && (
        <span className="absolute top-0.5 right-0.5 opacity-0 group-focus-within/task:opacity-100 group-hover/task:opacity-100">
          {running ? <SmallBtn icon="stop" label={t('chatPanels.tasks.stop', { name })} disabled={stopping} onClick={onStop} /> : <SmallBtn icon="x" label={t('chatPanels.tasks.dismiss', { name })} onClick={onDismiss} />}
        </span>
      )}
      {open && (
        <div className="pb-1.5">
          {flow && task.description !== name && <div className="px-1.5 pb-1 leading-[1.5] break-words text-muted">{task.description}</div>}
          {flow && <WorkflowPhases workflow={flow} now={now} />}
          {detail && !flow && <div className="max-h-[160px] overflow-y-auto px-1.5 leading-[1.5] break-words whitespace-pre-wrap text-muted select-text">{detail}</div>}
          <div className="px-1.5 pt-0.5 text-dim">{meta.join(' · ')}</div>
        </div>
      )}
    </li>
  )
}
