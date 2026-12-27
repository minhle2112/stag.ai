import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChatDoc } from '@shared/chat'
import { agentFolder } from '@shared/projects'
import { agentKind, type Agent, type Task, type Workspace } from '@shared/types'
import { useT } from '../i18n'
import { ago } from '../status'
import { useAgents } from '../store/agents'
import { useBoard } from '../store/board'
import { NO_QUOTES, useChatUi } from '../store/chatUi'
import { drafts, draftText, onDraftAdded, registerStopped, setDraftDocs, setDraftImages, setDraftText, type Attached } from '../store/drafts'
import { checkImage, dataUrlToImage, shouldSubmit } from './chat/chatLogic'
import { docBytes, fileSize } from './chat/composerLogic'
import { QuoteChip } from './chat/QuoteChip'
import { KindCard } from './createAgent/parts'
import { Icon } from './Icon'
import { AgentAvatar } from './ui/AgentAvatar'
import { lastTaskOf } from './stoppedTask'

/** Mở phiên: `resume` = tiếp tục phiên trước; `task` = việc người dùng gõ cho phiên mới. */
export type StartSession = (resume: boolean, task?: string) => void

/**
 * Thân ô của agent chưa chạy: ô giao việc (Enter = mở phiên mới với việc đó, để trống bấm nút = phiên mới) + dòng tiếp
 * tục phiên trước. Terminal thường chỉ có một thẻ mở terminal.
 */
export function StoppedPanel({ ws, agent, error, onStart }: { ws: Workspace; agent: Agent; error?: string; onStart: StartSession }): React.JSX.Element {
  const t = useT()
  const terminal = agentKind(agent) === 'terminal'
  const rootRef = useRef<HTMLDivElement>(null)
  const focusBox = useStoppedFocus(ws.id, agent.id, !!error, rootRef)
  const folder = agentFolder(ws, agent)

  return (
    <div
      ref={rootRef}
      data-stopped
      className="absolute inset-0 overflow-y-auto bg-panel [container:stop_/_size]"
      onClick={(e) => {
        // Không để thân ô terminal phía dưới giành con trỏ (nó focus xterm khi bấm).
        e.stopPropagation()
        if (!(e.target as HTMLElement).closest('button, textarea, [data-selectable]')) focusBox()
      }}
    >
      <div className="flex min-h-full flex-col items-center justify-center p-5 @max-[400px]/stop:p-3">
        {terminal ? (
          <div className="flex w-full max-w-[260px] flex-col gap-3">
            {error && <StartError text={error} />}
            <KindCard
              kind="terminal"
              label={t('agents.menu.openTerminal')}
              hint={folder ? `${ws.path}\\${folder.replaceAll('/', '\\')}` : ws.path}
              chosen={false}
              autoFocus={false}
              row
              onPick={() => onStart(false)}
            />
          </div>
        ) : (
          <div className="flex w-full max-w-[560px] flex-col items-center gap-4.5 @max-[400px]/stop:gap-3">
            <span className="flex overflow-hidden rounded-[13px] @max-[400px]/stop:hidden [@container_stop_(max-height:320px)]:hidden">
              <AgentAvatar agent={agent} size={48} />
            </span>
            <div className="max-w-full truncate text-[19px] font-semibold tracking-[-0.01em] text-fg @max-[400px]/stop:text-[15px] [@container_stop_(max-height:220px)]:hidden">
              {t('agents.grid.nextFor', { name: agent.name })}
            </div>
            {error && <StartError text={error} />}
            <TaskBox agent={agent} onStart={onStart} />
            <ResumeRow ws={ws} agent={agent} onStart={onStart} />
          </div>
        )}
      </div>
    </div>
  )
}

/** Như trên nhưng nằm dưới hội thoại cũ của ô chat (thay ô soạn tin khi phiên đã dừng). */
export function StoppedDock({ ws, agent, error, onStart }: { ws: Workspace; agent: Agent; error?: string; onStart: StartSession }): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null)
  useStoppedFocus(ws.id, agent.id, !!error, rootRef)
  return (
    <div ref={rootRef} data-stopped className="max-h-[70%] shrink-0 overflow-y-auto px-3 pt-1 pb-3 @max-[420px]/chat:px-2 @max-[420px]/chat:pb-2">
      <div className="mx-auto flex w-full max-w-[860px] flex-col gap-2">
        {error && <StartError text={error} />}
        <ResumeRow ws={ws} agent={agent} onStart={onStart} />
        <TaskBox agent={agent} onStart={onStart} />
      </div>
    </div>
  )
}

/**
 * Con trỏ của ô đang dừng: nhận lệnh focus từ ngoài (mở agent ở thanh bên), và tự vào ô giao việc khi hiện ra nếu ô này
 * đang được chọn mà chưa gì giữ con trỏ. Đang gõ dở trong terminal / ô soạn tin mà phiên thoát thì không giành: phím gõ
 * tiếp (và Enter) không được rơi vào ô giao việc. Mở phiên lỗi thì con trỏ còn ở chính ô này → trả lại ô giao việc.
 */
function useStoppedFocus(wsId: string, agentId: string, failed: boolean, root: React.RefObject<HTMLDivElement | null>): () => void {
  const focus = (): void => (root.current?.querySelector<HTMLElement>('textarea') ?? root.current?.querySelector('button'))?.focus()
  const ref = useRef(focus)
  ref.current = focus
  useEffect(() => registerStopped(agentId, () => ref.current()), [agentId])
  useEffect(() => {
    if (useAgents.getState().byWs[wsId]?.focused !== agentId) return
    const at = document.activeElement
    const free = !at || at === document.body
    if (failed ? free || root.current?.closest('[data-cell]')?.contains(at) : free && !draftText(agentId)) ref.current()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ lúc màn hình này hiện ra
  }, [])
  return () => ref.current()
}

function StartError({ text }: { text: string }): React.JSX.Element {
  return (
    <div role="alert" data-selectable className="flex w-full items-start gap-2 rounded-[10px] bg-danger-soft px-3 py-2 text-[12.5px] text-danger-text select-text">
      {/* Lucide info xoay ngược = dấu chấm than trong vòng tròn. */}
      <Icon name="info" className="mt-0.5 rotate-180" />
      <span className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere">{text}</span>
    </div>
  )
}

/**
 * Ô giao việc: Enter mở phiên mới với việc đã gõ (ô trống thì Enter không làm gì), Shift+Enter xuống dòng. Ô chat: ảnh dán
 * vào đây, ảnh / PDF / trích dẫn còn lại từ ô soạn tin đi cùng việc.
 */
function TaskBox({ agent, onStart }: { agent: Agent; onStart: StartSession }): React.JSX.Element {
  const t = useT()
  const agentId = agent.id
  const chat = agent.cell === 'chat'
  const [images, setImagesState] = useState<Attached[]>(() => (chat ? (drafts.get(agentId)?.images ?? []) : []))
  const [docs, setDocsState] = useState<ChatDoc[]>(() => (chat ? (drafts.get(agentId)?.docs ?? []) : []))
  const saved = useChatUi((s) => s.quotes[agentId] ?? NO_QUOTES)
  const quotes = chat ? saved : NO_QUOTES
  const [note, setNote] = useState<string | null>(null)
  const setImages = (v: Attached[]): void => {
    setImagesState(v)
    setDraftImages(agentId, v)
  }
  const setDocs = (v: ChatDoc[]): void => {
    setDocsState(v)
    setDraftDocs(agentId, v)
  }
  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'))
    if (!chat || !files.length) return
    // Chụp màn hình không có chữ: chặn dán mặc định; chữ kèm ảnh vẫn dán bình thường.
    if (!e.clipboardData.getData('text/plain').trim()) e.preventDefault()
    setNote(null)
    for (const f of files) {
      const reader = new FileReader()
      reader.onload = () => {
        const now = drafts.get(agentId)?.images ?? []
        const ck = checkImage(f, now.length)
        const url = String(reader.result)
        const image = ck.ok ? dataUrlToImage(url) : null
        if (image) setImages([...now, { id: crypto.randomUUID(), url, image }])
        else setNote(ck.ok ? t('chat.composer.pasteFailed') : ck.reason)
      }
      reader.onerror = () => setNote(t('chat.composer.pasteFailed'))
      reader.readAsDataURL(f)
    }
  }
  const [text, setText] = useState(() => draftText(agentId))
  useEffect(() => onDraftAdded(agentId, () => setText(draftText(agentId))), [agentId])
  const ta = useRef<HTMLTextAreaElement>(null)
  // Có chữ nháp sẵn: con trỏ ở cuối chữ.
  useLayoutEffect(() => {
    const n = ta.current?.value.length ?? 0
    ta.current?.setSelectionRange(n, n)
  }, [])
  const submit = (): void => onStart(false, text.trim() || undefined)
  return (
    <div
      className="flex w-full cursor-text flex-wrap items-end gap-2 rounded-[14px] border border-input-line/60 bg-panel p-2.5 pl-4 shadow-[var(--shadow-card)] transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/15"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        ta.current?.focus()
      }}
    >
      {quotes.length > 0 && (
        <div className="flex max-h-[132px] w-full flex-col gap-1 overflow-y-auto pt-0.5">
          {quotes.map((q) => (
            <QuoteChip
              key={q.id}
              quote={q}
              onRemove={() => {
                useChatUi.getState().removeQuote(agentId, q.id)
                ta.current?.focus()
              }}
            />
          ))}
        </div>
      )}
      {(images.length > 0 || docs.length > 0 || note) && (
        <div className="flex w-full flex-wrap items-center gap-1.5 pt-0.5">
          {docs.map((d, i) => (
            <span
              key={`${i}:${d.name}`}
              data-tip={d.name}
              className="inline-flex max-w-[240px] min-w-0 items-center gap-1 rounded-full border border-line-2 bg-panel-3 py-px pr-1 pl-2 text-[11.5px] text-fg"
            >
              <Icon name="file" size={11} className="shrink-0 text-muted" />
              <span className="min-w-0 truncate">{d.name}</span>
              <span className="shrink-0 text-[11px] text-dim">{fileSize(docBytes(d))}</span>
              <ChipRemove
                label={t('composer.attach.remove')}
                onClick={() => {
                  setDocs(docs.filter((x) => x !== d))
                  ta.current?.focus()
                }}
              />
            </span>
          ))}
          {images.map((im) => (
            <span key={im.id} className="relative h-9 w-9 shrink-0 overflow-hidden rounded-md border border-line-2 bg-bg0">
              <img src={im.url} alt="" className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => {
                  setImages(images.filter((x) => x.id !== im.id))
                  ta.current?.focus()
                }}
                data-tip={t('chat.composer.removeImage')}
                aria-label={t('chat.composer.removeImage')}
                className="absolute top-0 right-0 grid h-4 w-4 place-items-center rounded-bl-md bg-bg0/85 text-muted hover:text-fg"
              >
                <Icon name="x" size={10} />
              </button>
            </span>
          ))}
          {note && <span className="min-w-0 text-[12px] text-wait-text">{note}</span>}
        </div>
      )}
      <textarea
        ref={ta}
        value={text}
        rows={2}
        spellCheck={false}
        autoComplete="off"
        aria-label={t('agents.grid.taskPlaceholder')}
        placeholder={t('agents.grid.taskPlaceholder')}
        onChange={(e) => {
          setText(e.target.value)
          setDraftText(agentId, e.target.value)
        }}
        onKeyDown={(e) => {
          if (!shouldSubmit({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode })) return
          e.preventDefault()
          if (text.trim() && !e.repeat) submit()
        }}
        onPaste={onPaste}
        className="block max-h-[168px] min-h-[52px] min-w-0 flex-1 resize-none bg-transparent pt-1 text-[14px] leading-[1.5] text-fg outline-none field-sizing-content placeholder:text-dim"
      />
      <button
        type="button"
        onClick={submit}
        data-tip={t('agents.menu.newSession')}
        aria-label={t('agents.menu.newSession')}
        className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px] bg-accent text-accent-on hover:brightness-110"
      >
        <Icon name="send" />
      </button>
    </div>
  )
}

function ChipRemove({ label, onClick }: { label: string; onClick: () => void }): React.JSX.Element {
  return (
    <button type="button" onClick={onClick} data-tip={label} aria-label={label} className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-muted hover:text-fg">
      <Icon name="x" size={10} />
    </button>
  )
}

/** Tiếp tục phiên trước, kèm tên việc gần nhất của phiên đó (nếu có). */
function ResumeRow({ ws, agent, onStart }: { ws: Workspace; agent: Agent; onStart: StartSession }): React.JSX.Element | null {
  const t = useT()
  const task: Task | undefined = useBoard((s) => lastTaskOf(s.byWs[ws.id]?.tasks, agent))
  // Giờ "5 phút" tự đổi khi ô để yên.
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  if (!agent.lastSessionId) return null
  return (
    <button
      type="button"
      onClick={() => onStart(true)}
      data-tip={task ? `${t('agents.menu.resume')}\n${task.title}` : undefined}
      aria-label={task ? `${t('agents.menu.resume')}: ${task.title}` : t('agents.menu.resume')}
      className="flex w-full min-w-0 items-center gap-2.5 rounded-[10px] border border-transparent bg-panel-2 px-3 py-2 text-left text-muted transition-colors hover:border-line-3 hover:text-fg"
    >
      <Icon name="hist" className="text-accent-text" />
      {task ? (
        <>
          <b className="shrink-0 font-semibold text-fg">{t('agents.grid.resume')}</b>
          <span className="min-w-0 flex-1 truncate">{task.title}</span>
          <span className="shrink-0 text-[12px] text-dim @max-[400px]/stop:hidden @max-[420px]/chat:hidden">{ago(task.doneAt ?? task.createdAt, now)}</span>
        </>
      ) : (
        <b className="min-w-0 truncate font-semibold text-fg">{t('agents.menu.resume')}</b>
      )}
    </button>
  )
}
