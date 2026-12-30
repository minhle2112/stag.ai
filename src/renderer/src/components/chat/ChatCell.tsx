import { useEffect, useMemo, useRef } from 'react'
import { resolveModel } from '@shared/settings'
import { agentKind, type Agent, type Workspace } from '@shared/types'
import { chatKind } from '../../kinds'
import { useChat } from '../../store/chat'
import { useChatUi } from '../../store/chatUi'
import { hotkeyOf } from '../../store/hotkeys'
import { useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { Icon } from '../Icon'
import { useAgents } from '../../store/agents'
import { StartError } from '../StoppedPanel'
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
}

const EMPTY_QUEUE: string[] = []

/**
 * Thân ô chat của một agent (Claude Code / Codex / Antigravity): hội thoại vẽ từ dữ liệu có cấu trúc (thay cho TUI trong xterm) + ô soạn tin.
 * Phiên chưa chạy thì vẫn là hội thoại cũ và ô soạn tin: bấm vào hay gõ là app nối lại phiên trước (xem useAgents.wake).
 * Chiếm `absolute inset-0` trong vùng thân ô (dưới tiêu đề do AgentGrid vẽ).
 */
export function ChatCell({ ws, agent, running, starting, error }: ChatCellProps): React.JSX.Element {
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

  const wake = (): void => useAgents.getState().wake(ws.id, agent.id)

  const items = slice?.items ?? EMPTY_ITEMS
  const state = slice?.state ?? OFF_STATE
  const pending = useMemo(() => firstPendingAsk(items), [items])
  const empty = items.length === 0

  // Phím đổi kiểu xem (mặc định Ctrl+O như Claude Code): đổi kiểu xem hội thoại khi con trỏ đang ở trong ô này.
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (hotkeyOf(e) !== 'viewMode') return
    if (isImeKey({ isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode })) return
    e.preventDefault()
    if (!e.repeat) useChatUi.getState().cycleViewMode()
  }

  return (
    // Cỡ chữ (Cài đặt → Chung) phóng cả ô chat bằng `zoom`: chữ, khoảng cách và biểu tượng giữ đúng tỉ lệ; ô hẹp
    // tương đối hơn nên các mốc @container (ẩn chip, thu gọn) cũng đổi theo.
    <div onKeyDown={onKeyDown} onPointerDown={wake} className="@container/chat absolute inset-0 flex min-h-0 flex-col bg-panel text-[13px]" style={zoom === 1 ? undefined : { zoom }}>
      {empty ? (
        <div className="relative min-h-0 flex-1">
          {/* Hội thoại cũ còn đang đọc từ đĩa thì để trống, không nháy lời mời gõ. */}
          {slice?.loaded && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-6 text-center text-dim">
              <Icon name="chat" size={22} />
              <div className="min-w-0 break-words">{t('chat.emptyHint', { name: agent.name })}</div>
            </div>
          )}
        </div>
      ) : (
        <ChatList
          items={items}
          phase={state.phase}
          turnStartedAt={state.turnStartedAt}
          tasks={state.tasks}
          compacting={state.compacting}
          agentId={agent.id}
          agentName={agent.name}
          wsId={ws.id}
          root={ws.path}
          primaryAsk={pending?.requestId ?? null}
          canQuote
          onBlankClick={() => focusRef.current?.()}
        />
      )}

      {error && (
        <div className="shrink-0 px-3 pt-1 @max-[420px]/chat:px-2">
          <div className="mx-auto w-full max-w-[860px]">
            <StartError text={error}>
              <button
                type="button"
                onClick={() => void useAgents.getState().start(ws.id, agent.id, true)}
                className="shrink-0 rounded-md px-1.5 font-medium underline underline-offset-2 hover:bg-danger/10"
              >
                {t('chat.retry')}
              </button>
            </StartError>
          </div>
        </div>
      )}

      <Composer
        ws={ws}
        agent={agent}
        modelHint={cfg.model}
        effort={cfg.effort}
        onModel={() => openSettings('adapters', { adapter: kind, agentId: agent.id })}
        live={running}
        onWake={wake}
        state={state}
        pending={pending}
        queued={slice?.queued ?? EMPTY_QUEUE}
        error={slice?.error}
        focusRef={focusRef}
      />
    </div>
  )
}
