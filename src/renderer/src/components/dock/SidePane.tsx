import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sideId } from '@shared/chat'
import type { Agent, Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { useChat } from '../../store/chat'
import { carry } from '../../store/carry'
import { NO_QUOTES, useChatUi, type ChatQuote } from '../../store/chatUi'
import { draftText, setDraftText } from '../../store/drafts'
import { useSettings } from '../../store/settings'
import { deliver } from '../ask/deliver'
import { ChatList } from '../chat/ChatList'
import { QuoteChip } from '../chat/QuoteChip'
import { withQuotes } from '../chat/quotes'
import { chatZoom, EMPTY_ITEMS, firstPendingAsk, isImeKey, OFF_STATE, shouldSubmit } from '../chat/chatLogic'
import { Icon } from '../Icon'
import { IconButton } from '../shell/IconButton'

// Tab sang cửa sổ khác: mang theo chữ đang gõ dở và đoạn trích chưa gửi.
carry('side', {
  take: (_ws, key) => (key.startsWith('side:') ? { key, text: draftText(key), quotes: useChatUi.getState().quotes[key] ?? [] } : undefined),
  put: (v) => {
    const { key, text, quotes } = v as { key: string; text: string; quotes: ChatQuote[] }
    setDraftText(key, text)
    useChatUi.setState((s) => ({ quotes: { ...s.quotes, [key]: quotes } }))
  }
})

/**
 * Side chat (/btw) của một agent: hội thoại chỉ đọc tách từ hội thoại chính, chạy riêng nên không ngắt việc agent đang làm.
 * Dùng chung danh sách hội thoại với ô chat; ô soạn ở đây chỉ có chữ.
 */
export function SidePane({ ws, agent }: { ws: Workspace; agent: Agent }): React.JSX.Element {
  const t = useT()
  const id = sideId(agent.id)
  const slice = useChat((s) => s.byAgent[id])
  const zoom = chatZoom(useSettings((s) => s.value.app.general.terminalFontSize))
  const [text, setTextState] = useState(() => draftText(id))
  const [note, setNote] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const items = slice?.items ?? EMPTY_ITEMS
  const state = slice?.state ?? OFF_STATE
  const pending = useMemo(() => firstPendingAsk(items), [items])
  const busy = state.phase === 'busy' || state.phase === 'waiting' || state.phase === 'starting'
  const name = agent.name

  const setText = (v: string): void => {
    setDraftText(id, v)
    setTextState(v)
  }

  useEffect(() => {
    useChat.getState().ensure(id)
    box.current?.focus()
  }, [id])

  // "Hỏi trong side chat" ở một câu trả lời khi tab đang mở sẵn: đưa con trỏ vào ô gõ.
  const quotes = useChatUi((s) => s.quotes[id]) ?? NO_QUOTES
  const lastQuote = quotes.at(-1)?.id
  useEffect(() => {
    if (lastQuote) box.current?.focus()
  }, [lastQuote])

  useEffect(() => {
    if (!note) return
    const timer = setTimeout(() => setNote(null), 4000)
    return () => clearTimeout(timer)
  }, [note])

  const send = (): void => {
    if (!text.trim()) return
    void useChat.getState().send(id, withQuotes(quotes, text))
    setText('')
    useChatUi.getState().clearQuotes(id)
  }

  // Đọc agent mới nhất qua ref: hàm phải cố định để các dòng hội thoại không vẽ lại mỗi lần stream.
  const target = useRef({ ws, agent, t })
  target.current = { ws, agent, t }
  const use = useCallback((answer: string): void => {
    const { ws, agent, t } = target.current
    void deliver(ws, agent, { text: answer }, '', false).then((r) => setNote(t(r === 'approval' ? 'dock.ask.approval' : r === 'failed' ? 'dock.ask.failed' : 'dock.ask.added', { name: agent.name })))
  }, [])

  return (
    <div data-side-chat data-zoom="chat" className="@container/chat relative flex h-full min-h-0 flex-col bg-panel text-[13px]" style={zoom === 1 ? undefined : { zoom }}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line pr-1.5 pl-3 text-[12px] text-muted">
        <span className="min-w-0 truncate">{name}</span>
        <span data-tip={t('dock.side.readOnlyTip')} className="shrink-0 rounded-full border border-line-2 px-1.5 text-[11px] text-dim">
          {t('dock.side.readOnly')}
        </span>
        <span className="flex-1" />
        {items.length > 0 && (
          <IconButton
            icon="ref"
            tip={`${t('dock.side.fresh')}\n${t('dock.side.freshTip')}`}
            onClick={() => {
              void window.stag.chat.sideClose(agent.id)
              useChat.getState().clearError(id)
              box.current?.focus()
            }}
          />
        )}
      </div>

      {items.length ? (
        <ChatList
          items={items}
          phase={state.phase}
          turnStartedAt={state.turnStartedAt}
          tasks={state.tasks}
          compacting={state.compacting}
          agentId={id}
          agentName={name}
          wsId={ws.id}
          root={ws.path}
          primaryAsk={pending?.requestId ?? null}
          canQuote={false}
          onBlankClick={() => box.current?.focus()}
          onUse={use}
        />
      ) : (
        <div className="grid min-h-0 flex-1 place-content-center gap-1.5 px-8 text-center">
          <Icon name="chat" size={22} className="mx-auto text-dim" />
          <div className="text-fg">{t('dock.side.empty', { name })}</div>
          <div className="mx-auto max-w-[340px] text-[12px] leading-[1.5] text-dim">{t('dock.side.emptyHint', { name })}</div>
        </div>
      )}

      <div className="shrink-0 px-3 pt-1 pb-3">
        <div className="mx-auto w-full max-w-[860px]">
          {slice?.error && (
            <div className="mb-1.5 flex items-start gap-2 rounded-md border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-[12px] text-danger-text">
              <span className="min-w-0 flex-1 break-words">{slice.error}</span>
              <button type="button" onClick={() => useChat.getState().clearError(id)} aria-label={t('common.close')} className="shrink-0 text-danger/80 hover:text-danger">
                <Icon name="x" size="s" />
              </button>
            </div>
          )}
          {note && (
            <div role="status" className="mb-1.5 px-1 text-[12px] text-muted">
              {note}
            </div>
          )}
          {quotes.length > 0 && (
            <div className="mb-1.5 flex flex-col gap-1">
              {quotes.map((q) => (
                <QuoteChip key={q.id} quote={q} onRemove={() => useChatUi.getState().removeQuote(id, q.id)} />
              ))}
            </div>
          )}
          <div className="flex items-end gap-1 rounded-[14px] border border-line-2 bg-panel-2 p-1.5 focus-within:border-line-3">
            <textarea
              ref={box}
              value={text}
              rows={1}
              spellCheck={false}
              autoComplete="off"
              placeholder={t('dock.side.placeholder', { name })}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                const k = { key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode }
                // Đang gõ IME (Telex): Enter / Esc thuộc về bộ gõ.
                if (isImeKey(k)) return
                if (shouldSubmit(k)) {
                  e.preventDefault()
                  send()
                } else if (e.key === 'Escape' && busy) {
                  e.preventDefault()
                  useChat.getState().interrupt(id)
                }
              }}
              className="block max-h-[168px] min-h-8 w-full min-w-0 flex-1 resize-none bg-transparent px-2 py-[6px] text-[13px] leading-[1.5] text-fg outline-none field-sizing-content placeholder:text-dim"
            />
            {busy && (
              <button
                type="button"
                onClick={() => useChat.getState().interrupt(id)}
                data-tip={t('chat.composer.stopTip')}
                aria-label={t('chat.composer.stop')}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-fg text-bg0 hover:brightness-90"
              >
                <Icon name="stop" size="s" />
              </button>
            )}
            {(!busy || !!text.trim()) && (
              <button
                type="button"
                disabled={!text.trim()}
                onClick={send}
                data-tip={busy ? t('chat.composer.sendQueuedTip') : t('chat.composer.sendTip')}
                aria-label={t('common.send')}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-accent text-accent-on transition-colors hover:brightness-110 disabled:bg-panel-3 disabled:text-dim disabled:hover:brightness-100"
              >
                <Icon name="send" size={16} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
