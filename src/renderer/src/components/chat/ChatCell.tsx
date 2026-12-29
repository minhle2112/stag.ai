import { useEffect, useMemo, useRef } from 'react'
import { resolveModel } from '@shared/settings'
import { agentKind, type Agent, type Workspace } from '@shared/types'
import { chatKind } from '../../kinds'
import { useChat } from '../../store/chat'
import { useChatUi } from '../../store/chatUi'
import { useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { Icon } from '../Icon'
import { CellSwitchButton } from '../CellSwitch'
import { StoppedDock, StoppedPanel, type StartSession } from '../StoppedPanel'
import { ChatList } from './ChatList'
import { Composer } from './Composer'
import { chatZoom, EMPTY_ITEMS, firstPendingAsk, isImeKey, OFF_STATE } from './chatLogic'
import { useT } from '../../i18n'

export interface ChatCellProps {
  ws: Workspace
  agent: Agent
  /** Agent có phiên đang chạy. */
  running: boolean
  starting: boolean
  /** Lỗi mở phiên. */
  error?: string
  /** Phiên mới (có thể kèm việc) / tiếp tục phiên trước. */
  onStart: StartSession
}

const EMPTY_QUEUE: string[] = []

function Spinner(): React.JSX.Element {
  return <span className="h-4 w-4 animate-spin rounded-full border-2 border-line-2 border-t-accent" />
}

/**
 * Thân ô chat của một agent (Claude Code / Codex / Antigravity): hội thoại vẽ từ dữ liệu có cấu trúc (thay cho TUI trong xterm) + ô soạn tin.
 * Chiếm `absolute inset-0` trong vùng thân ô (dưới tiêu đề do AgentGrid vẽ).
 */
export function ChatCell({ ws, agent, running, starting, error, onStart }: ChatCellProps): React.JSX.Element {
  const t = useT()
  const slice = useChat((s) => s.byAgent[agent.id])
  const ensure = useChat((s) => s.ensure)
  const settings = useSettings((s) => s.value)
  const zoom = chatZoom(settings.app.general.terminalFontSize)
  const openSettings = useUi((s) => s.openSettings)
  const kind = chatKind(agentKind(agent)) ?? 'claude'
  // Model / effort theo cài đặt (app → workspace → agent); phiên đang chạy báo model thật qua state.model.
  const cfg = useMemo(() => resolveModel(settings, kind, ws.id, agent.id), [settings, kind, ws.id, agent.id])
  const focusRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    ensure(agent.id)
  }, [agent.id, ensure])

  const items = slice?.items ?? EMPTY_ITEMS
  const state = slice?.state ?? OFF_STATE
  const stopped = !running && !starting
  const pending = useMemo(() => firstPendingAsk(items), [items])
  const booting = starting || (running && state.phase === 'starting')
  const empty = items.length === 0

  // Ctrl+O (như Claude Code): đổi kiểu xem hội thoại khi con trỏ đang ở trong ô này.
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key.toLowerCase() !== 'o' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return
    if (isImeKey({ isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode })) return
    e.preventDefault()
    if (!e.repeat) useChatUi.getState().cycleViewMode()
  }

  return (
    // Cỡ chữ (Cài đặt → Chung) phóng cả ô chat bằng `zoom`: chữ, khoảng cách và biểu tượng giữ đúng tỉ lệ; ô hẹp
    // tương đối hơn nên các mốc @container (ẩn chip, thu gọn) cũng đổi theo.
    <div onKeyDown={onKeyDown} className="@container/chat absolute inset-0 flex min-h-0 flex-col bg-panel text-[13px]" style={zoom === 1 ? undefined : { zoom }}>
      {empty ? (
        <div className="relative min-h-0 flex-1">
          {!stopped && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-6 text-center text-dim">
              {booting ? (
                <>
                  <Spinner />
                  <div>{t('chat.starting')}</div>
                </>
              ) : (
                <>
                  <Icon name="chat" size={22} />
                  <div className="min-w-0 break-words">{t('chat.emptyHint', { name: agent.name })}</div>
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        <ChatList
          items={items}
          phase={state.phase}
          tasks={state.tasks}
          compacting={state.compacting}
          agentId={agent.id}
          agentName={agent.name}
          wsId={ws.id}
          root={ws.path}
          primaryAsk={pending?.requestId ?? null}
          canQuote={!stopped}
          onBlankClick={() => focusRef.current?.()}
        />
      )}

      <CellSwitchButton wsId={ws.id} agent={agent} />

      {/* Có lịch sử mà phiên đã dừng: ô giao việc thay ô soạn tin, dưới hội thoại cũ. */}
      {stopped && !empty && <StoppedDock ws={ws} agent={agent} error={error} onStart={onStart} />}
      {starting && !empty && (
        <div className="flex shrink-0 items-center gap-2 border-t border-line bg-panel-2 px-3 py-1.5 text-[12px] text-dim">
          <Spinner />
          {t('chat.starting')}
        </div>
      )}

      {!stopped && (
        <Composer
          ws={ws}
          agent={agent}
          modelHint={cfg.model}
          effort={cfg.effort}
          onModel={() => openSettings('adapters', { adapter: kind, agentId: agent.id })}
          enabled={running}
          state={state}
          pending={pending}
          queued={slice?.queued ?? EMPTY_QUEUE}
          error={slice?.error}
          offLabel={starting ? t('chat.starting') : undefined}
          focusRef={focusRef}
        />
      )}

      {/* Chưa có hội thoại nào: giống ô CLI. */}
      {stopped && empty && <StoppedPanel ws={ws} agent={agent} error={error} onStart={onStart} />}
    </div>
  )
}
