import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { sideParent, type ChatItem, type ChatTask } from '@shared/chat'
import { PathScope } from '../../pathLinks'
import { useChatUi } from '../../store/chatUi'
import { useChat } from '../../store/chat'
import { Icon } from '../Icon'
import { ChatRow, WorkingLine, type RowCtx } from './ChatItems'
import { buildRows, groupTurns, lastUserId, nearBottom, type ViewRow } from './chatLogic'
import { SelectionBar } from './SelectionBar'
import { TasksCtx, ViewModeCtx } from './viewContext'
import { ViewModeMenu } from './ViewModeMenu'
import { useT } from '../../i18n'

const NO_TASKS: readonly ChatTask[] = []

/**
 * Danh sách hội thoại cuộn được. Tự cuộn theo nội dung mới nếu người dùng đang ở đáy (±40px); cuộn lên thì dừng
 * và hiện nút "Mới nhất". Giữ vị trí khi ô đổi kích thước (ResizeObserver cả khung lẫn nội dung).
 */
export function ChatList({
  items,
  phase,
  turnStartedAt,
  tasks = NO_TASKS,
  compacting,
  agentId,
  agentName,
  wsId,
  root,
  primaryAsk,
  canQuote,
  onBlankClick,
  onUse
}: {
  items: ChatItem[]
  phase: string
  /** Lượt đang chạy bắt đầu lúc nào (epoch ms). */
  turnStartedAt?: number
  /** Agent con + lệnh nền của phiên (dòng trạng thái dưới bước mở chúng). */
  tasks?: readonly ChatTask[]
  compacting?: boolean
  agentId: string
  agentName: string
  wsId: string
  root?: string
  primaryAsk: string | null
  /** Đang có ô soạn tin để nhận trích dẫn. */
  canQuote: boolean
  /** Bấm vào chỗ trống (không chọn chữ, không bấm nút) → đưa con trỏ về ô soạn tin. */
  onBlankClick?: () => void
  /** Side chat: đưa câu trả lời của một lượt vào ô soạn của agent chính. Phải là hàm cố định (useCallback). */
  onUse?: (text: string) => void
}): React.JSX.Element {
  const t = useT()
  const mode = useChatUi((s) => s.viewMode)
  const host = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  /** Cao / vị trí ở lần cuộn trước. */
  const seen = useRef({ h: 0, top: 0 })
  // Đang bôi đen (giữ chuột) hoặc thanh Trích dẫn đang hiện: đừng cuộn chữ đi mất dưới tay người dùng.
  const dragging = useRef(false)
  const barOpen = useRef(false)
  const [away, setAway] = useState(false)
  // Tool + suy nghĩ liên tiếp gom thành khối "Đã làm N bước", cuối lượt có thẻ file + dòng số liệu.
  const rows = useMemo(() => buildRows(items, phase, { splitThinking: mode === 'thinking' }), [items, phase, mode])
  const groups = useMemo(() => groupTurns(rows), [rows])
  const row = (r: ViewRow): React.JSX.Element => <ChatRow key={r.key} row={r} ctx={ctx} primary={r.type === 'ask' && r.item.requestId === primaryAsk} />
  const ultra = useChat((s) => !!s.byAgent[agentId]?.catalog?.canUltracode) && !sideParent(agentId)
  const ctx = useMemo<RowCtx>(() => ({ agentId, agentName, wsId, root, onUse, ultra }), [agentId, agentName, wsId, root, onUse, ultra])
  const scope = useMemo(() => ({ wsId, agentId: sideParent(agentId) ?? agentId }), [wsId, agentId])

  const follow = (): void => {
    const el = scroller.current
    if (el && stick.current && !dragging.current && !barOpen.current) el.scrollTop = el.scrollHeight
  }

  // Vừa gửi một tin: về đáy để thấy tin và câu trả lời, dù trước đó đang cuộn lên đọc.
  const lastSent = useMemo(() => lastUserId(items), [items])
  const seenSent = useRef(lastSent)
  useLayoutEffect(() => {
    if (seenSent.current === lastSent) return
    seenSent.current = lastSent
    if (!lastSent) return
    stick.current = true
    setAway(false)
    follow()
  }, [lastSent])

  // Có nội dung mới (mục thêm / đổi, đổi phase, đổi kiểu xem): bám đáy nếu đang ở đáy. Trước khi vẽ để không nháy.
  useLayoutEffect(follow, [items, phase, mode])

  useEffect(() => {
    const el = scroller.current
    const body = inner.current
    if (!el || !body) return
    const ro = new ResizeObserver(follow)
    ro.observe(el)
    ro.observe(body)
    return () => ro.disconnect()
  }, [])

  const onScroll = (): void => {
    const el = scroller.current
    if (!el) return
    // Nội dung cao lên (ảnh vừa tải xong) giữa lúc đang bám đáy: không phải người dùng cuộn lên, bám tiếp.
    const { h, top } = seen.current
    seen.current = { h: el.scrollHeight, top: el.scrollTop }
    if (stick.current && el.scrollHeight > h && el.scrollTop >= top) return follow()
    const near = nearBottom(el)
    stick.current = near
    setAway((cur) => (cur === !near ? cur : !near))
  }

  /** Giữ chuột trong hội thoại: ngừng tự cuộn tới khi thả (có thể thả ngoài ô). */
  const onMouseDown = (e: React.MouseEvent): void => {
    if (e.button !== 0) return
    dragging.current = true
    const release = (): void => {
      window.removeEventListener('mouseup', release, true)
      window.removeEventListener('blur', release)
      // Sau khi thanh Trích dẫn kịp đọc vùng chọn.
      setTimeout(() => {
        dragging.current = false
        follow()
      }, 20)
    }
    window.addEventListener('mouseup', release, true)
    window.addEventListener('blur', release)
  }

  return (
    <PathScope.Provider value={scope}>
      <ViewModeCtx.Provider value={mode}>
        <TasksCtx.Provider value={tasks}>
          <div ref={host} data-chat-list className="relative min-h-0 flex-1">
            <div
              ref={scroller}
              onScroll={onScroll}
              onMouseDown={onMouseDown}
              onMouseUp={(e) => {
                if (!onBlankClick || e.button !== 0 || window.getSelection()?.toString()) return
                const el = e.target as HTMLElement
                // Lớp xem ảnh gắn ở body nhưng sự kiện React vẫn nổi tới đây.
                if (!scroller.current?.contains(el) || el.closest('button,a,input,textarea,summary,[data-copy]')) return
                onBlankClick()
              }}
              // Nhận con trỏ khi bôi đen chữ, để Ctrl+O vẫn tới ô này.
              tabIndex={-1}
              className="absolute inset-0 overflow-y-auto outline-none! select-text"
            >
              <div ref={inner} data-chat-items className="mx-auto flex w-full max-w-[860px] flex-col gap-3.5 px-4 pt-8 pb-5 @max-[420px]/chat:gap-2.5 @max-[420px]/chat:px-2.5">
                {groups.map((g) =>
                  g.turn ? (
                    // Di chuột vào bất kỳ đâu trong câu trả lời thì dòng cuối lượt hiện các nút.
                    <div key={g.key} className="group/turn flex min-w-0 flex-col gap-[inherit]">
                      {g.rows.map(row)}
                    </div>
                  ) : (
                    g.rows.map(row)
                  )
                )}
                {(compacting || phase === 'busy') && <WorkingLine since={turnStartedAt} compacting={compacting} />}
              </div>
            </div>
            {/* Ô agent: nhường góc ngoài cùng cho nút đổi CLI / Chat (side chat không có nút đó). */}
            <ViewModeMenu mode={mode} className="right-3" />
            <SelectionBar
              host={host}
              body={inner}
              scroller={scroller}
              agentId={agentId}
              canQuote={canQuote}
              onHold={(on) => {
                barOpen.current = on
                if (!on) follow()
              }}
              onQuoted={onBlankClick}
            />
            {away && (
              <button
                type="button"
                onClick={() => {
                  stick.current = true
                  setAway(false)
                  follow()
                }}
                className="absolute right-4 bottom-3 inline-flex h-7 items-center gap-1.5 rounded-full border border-line-2 bg-panel-2 px-3 text-[12px] text-fg shadow-tip hover:border-line-3 hover:bg-panel-3"
              >
                <Icon name="send" size="s" className="rotate-180" />
                {t('chat.latest')}
              </button>
            )}
          </div>
        </TasksCtx.Provider>
      </ViewModeCtx.Provider>
    </PathScope.Provider>
  )
}
