import { useEffect, useId, useRef, useState } from 'react'
import type { ChatTask } from '@shared/chat'
import { useChat } from '../../store/chat'
import { useT } from '../../i18n'
import { formatTokens } from '../../status'
import { Icon, type IconName } from '../Icon'
import { formatDuration } from './chatLogic'
import { lastSentAt, taskDoing, taskElapsed, tasksView } from './panelLogic'

export interface TasksBarProps {
  agentId: string
}

/** Tác vụ đã ẩn (id không trùng giữa các phiên). Ngoài component: đổi workspace rồi quay lại vẫn ẩn. */
const dismissed = new Set<string>()

const KIND_ICON: Record<ChatTask['kind'], IconName> = { agent: 'bot', shell: 'term', other: 'gear' }

/** Giờ hiện tại, chạy từng giây chỉ khi `on` và cửa sổ đang hiện. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    let timer: ReturnType<typeof setInterval> | null = null
    const sync = (): void => {
      if (timer) clearInterval(timer)
      timer = null
      if (document.hidden) return
      setNow(Date.now())
      timer = setInterval(() => setNow(Date.now()), 1000)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      if (timer) clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [on])
  return now
}

/** Thanh tác vụ của phiên (agent con + lệnh nền), nằm trong khung ô soạn tin (lề do khung đó đặt); không có tác vụ nào thì không vẽ gì. */
export function TasksBar({ agentId }: TasksBarProps): React.JSX.Element | null {
  const t = useT()
  const listId = useId()
  const tasks = useChat((s) => s.byAgent[agentId]?.state.tasks)
  const since = useChat((s) => lastSentAt(s.byAgent[agentId]?.items))
  const canStop = useChat((s) => !!s.byAgent[agentId]?.catalog?.canStopTask)
  const [open, setOpen] = useState(false)
  const [stopping, setStopping] = useState<ReadonlySet<string>>(() => new Set())
  const [, redraw] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  const v = tasksView(tasks, since, dismissed)
  const active = !!v?.running.length
  const now = useNow(active || (open && !!v?.foreground.length))
  if (!v?.lead) return null

  const failed = v.finished.filter((x) => x.status === 'failed').length
  const label = active ? t('chatPanels.tasks.running', { count: v.running.length }) : t('chatPanels.tasks.finished', { count: v.finished.length })
  const doing = taskDoing(v.lead)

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

  return (
    <div ref={root} role="region" aria-label={t('chatPanels.tasks.label')} className="mb-1.5">
      <div className="overflow-hidden rounded-[10px] border border-line bg-panel-2 text-[12px]">
        <div className="flex h-7 items-center pr-1">
          <button
            ref={toggle}
            type="button"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            onClick={() => setOpen(!open)}
            className="flex h-full min-w-0 flex-1 items-center gap-1.5 pr-1.5 pl-2.5 text-left text-muted -outline-offset-2 hover:text-fg"
          >
            <TaskMark status={active ? 'running' : failed ? 'failed' : v.lead.status} />
            <span className="shrink-0 font-medium text-fg">{label}</span>
            {failed > 0 && <span className={`shrink-0 text-danger-text ${active ? '@max-[420px]/chat:hidden' : ''}`}>· {t('chatPanels.tasks.failed', { count: failed })}</span>}
            {doing && <span className="min-w-0 truncate">· {doing}</span>}
            <span className="ml-auto shrink-0 pl-1 font-mono text-[11px] text-dim">{formatDuration(taskElapsed(v.lead, now))}</span>
            <Icon name="cd" size={12} className={`text-dim ${open ? '' : 'rotate-180'}`} />
          </button>
          {!active && <SmallBtn icon="x" label={t('chatPanels.tasks.dismissAll')} onClick={() => dismiss(v.finished.map((x) => x.id))} />}
        </div>
        {/* Báo cho trình đọc màn hình khi số tác vụ đổi (không gồm đồng hồ, kẻo đọc mỗi giây). */}
        <span role="status" className="sr-only">
          {label}
        </span>
        {open && (
          <ul id={listId} className="max-h-[180px] overflow-y-auto border-t border-line py-1">
            {[...v.running, ...v.foreground, ...v.finished].map((x) => (
              <TaskRow
                key={x.id}
                task={x}
                now={now}
                canStop={canStop}
                stopping={stopping.has(x.id)}
                onStop={() => void stop(x.id)}
                onDismiss={() => dismiss([x.id])}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** Dấu trạng thái: hình khác nhau (không chỉ khác màu). */
function TaskMark({ status }: { status: ChatTask['status'] }): React.JSX.Element {
  if (status === 'running') return <span aria-hidden className="h-3 w-3 shrink-0 animate-spin rounded-full border-[1.5px] border-line-3 border-t-work" />
  if (status === 'completed') return <Icon name="check" size={12} className="text-work" />
  if (status === 'failed') return <Icon name="x" size={12} className="text-danger" />
  return <Icon name="minus" size={12} className="text-dim" />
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

function TaskRow({
  task,
  now,
  canStop,
  stopping,
  onStop,
  onDismiss
}: {
  task: ChatTask
  now: number
  canStop: boolean
  stopping: boolean
  onStop: () => void
  onDismiss: () => void
}): React.JSX.Element {
  const t = useT()
  const running = task.status === 'running'
  const name = task.description || task.agentType || t(`chatPanels.tasks.kind.${task.kind}`)
  // Dòng phụ: đang làm gì (đang chạy) / kết quả (đã xong). Bỏ khi chỉ lặp lại mô tả.
  const detail = running ? task.activity : task.summary
  const meta = [
    task.background ? '' : t('chatPanels.tasks.foreground'),
    task.agentType,
    task.tokens ? t('chatPanels.tasks.tokens', { tokens: formatTokens(task.tokens) }) : '',
    task.toolUses ? t('chatPanels.tasks.tools', { count: task.toolUses }) : ''
  ].filter(Boolean)
  return (
    <li className="flex items-start gap-2 py-1 pr-1 pl-2.5">
      <span className="mt-0.5 flex shrink-0 text-dim" data-tip={t(`chatPanels.tasks.kind.${task.kind}`)}>
        <Icon name={KIND_ICON[task.kind]} size="s" />
        <span className="sr-only">{t(`chatPanels.tasks.kind.${task.kind}`)}</span>
      </span>
      <div className="min-w-0 flex-1 leading-[1.45]">
        <div className="truncate text-fg" data-tip={name}>
          {name}
        </div>
        {detail && detail !== name && (
          <div className="truncate text-muted" data-tip={detail.length > 40 ? detail.slice(0, 600) : undefined}>
            {detail}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-dim">
          <TaskMark status={task.status} />
          <span className={task.status === 'failed' ? 'text-danger-text' : ''}>{stopping && running ? t('chatPanels.tasks.stopping') : t(`chatPanels.tasks.status.${task.status}`)}</span>
          <span className="font-mono">{formatDuration(taskElapsed(task, now))}</span>
          {meta.map((m, i) => (
            <span key={i} className="min-w-0 break-words">
              · {m}
            </span>
          ))}
        </div>
      </div>
      {/* Cùng một vị trí: dừng khi đang chạy, ẩn khi đã xong. */}
      {running ? canStop && <SmallBtn icon="stop" label={t('chatPanels.tasks.stop', { name })} disabled={stopping} onClick={onStop} /> : <SmallBtn icon="x" label={t('chatPanels.tasks.dismiss', { name })} onClick={onDismiss} />}
    </li>
  )
}
