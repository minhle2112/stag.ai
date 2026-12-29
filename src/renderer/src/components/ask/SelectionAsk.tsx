import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Agent, Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { hotkeyOf, useKeyTip } from '../../store/hotkeys'
import { useAgents } from '../../store/agents'
import { Popover } from '../canvas/frame'
import { placeBar, toLocal } from '../chat/selection'
import { Icon } from '../Icon'
import { AgentAvatar } from '../ui/AgentAvatar'
import { askable, defaultAgent, deliver, lastAsked, rememberAsked, type Delivered } from './deliver'
import { readSelection, type Found } from './readSelection'
import { usePaneZoom } from '../../zoom'

const HIGHLIGHT = 'stag-ask'
/** Lời báo "Đã đưa vào…" hiện chừng này rồi tắt. */
const DONE_MS = 1400

/** Giữ màu vùng đang hỏi khi con trỏ đã sang ô nhập (trình duyệt bỏ chọn lúc đó). */
function paint(ranges?: Range[]): void {
  if (!('highlights' in CSS)) return
  if (ranges) CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges))
  else CSS.highlights.delete(HIGHLIGHT)
}

/**
 * Bôi đen chữ trong khung cha (file, diff, note) → thanh nổi: đưa vào chat, hỏi agent, chép. Đặt trong một khung `relative`;
 * file nào thì lấy ở `data-rel` gần chỗ chọn nhất.
 */
export function SelectionAsk({ ws }: { ws: Workspace }): React.JSX.Element {
  const mark = useRef<HTMLSpanElement>(null)
  const [found, setFound] = useState<(Found & { auto?: boolean }) | null>(null)
  const [asking, setAsking] = useState(false)
  const close = useCallback(() => {
    setFound(null)
    setAsking(false)
    paint()
  }, [])
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = mark.current?.parentElement
    if (!host) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = (): void => {
      const f = readSelection(host)
      if (!f) return
      setAsking(false)
      setFound(f)
    }
    const onUp = (e: MouseEvent): void => {
      if (e.button !== 0 || box.current?.contains(e.target as Node)) return
      // Bấm vào giữa vùng đang chọn: trình duyệt bỏ chọn SAU mouseup, nên đọc trễ một nhịp.
      clearTimeout(timer)
      timer = setTimeout(read, 0)
    }
    // Chọn bằng bàn phím rồi bấm phím tắt (Ctrl+L): hiện thanh và đưa vào chat luôn.
    const onKey = (e: KeyboardEvent): void => {
      if (hotkeyOf(e) !== 'ask' || box.current) return
      const f = readSelection(host)
      if (!f) return
      e.preventDefault()
      e.stopPropagation()
      setAsking(false)
      setFound({ ...f, auto: true })
    }
    document.addEventListener('mouseup', onUp)
    document.addEventListener('keydown', onKey, true)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('keydown', onKey, true)
      paint()
    }
  }, [])

  const host = mark.current?.parentElement
  return (
    <>
      <span ref={mark} hidden />
      {found && host && <Bar key={`${found.rect.x},${found.rect.y},${found.text.length}`} ws={ws} host={host} found={found} asking={asking} onAsk={() => (paint(found.ranges), setAsking(true))} onClose={close} box={box} />}
    </>
  )
}

function Bar({
  ws,
  host,
  found,
  asking,
  onAsk,
  onClose,
  box
}: {
  ws: Workspace
  host: HTMLElement
  found: Found & { auto?: boolean }
  asking: boolean
  onAsk: () => void
  onClose: () => void
  box: React.RefObject<HTMLDivElement | null>
}): React.JSX.Element {
  const t = useT()
  const keyTip = useKeyTip()
  const team = useAgents((s) => s.byWs[ws.id])
  const agents = askable(team)
  const [chosen, setChosen] = useState(() => lastAsked(ws.id))
  const agent = agents.find((a) => a.id === chosen) ?? defaultAgent(team)
  const running = !!agent && !!team?.running[agent.id]
  const [text, setText] = useState('')
  const typed = useRef(text)
  typed.current = text
  const [copied, setCopied] = useState(false)
  const [done, setDone] = useState<{ how: Delivered; name: string } | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  // Đi theo đoạn chữ khi cuộn / đổi cỡ; chữ khuất thì bám mép khung (không tự mất).
  const zoom = usePaneZoom((s) => s.text)
  const rect = useRef(found.rect)
  const place = useCallback(() => {
    const b = box.current
    if (!b) return
    rect.current = found.measure() ?? rect.current
    const next = placeBar(toLocal(rect.current, host.getBoundingClientRect(), host.offsetWidth), b.offsetWidth, b.offsetHeight, host.offsetWidth, host.offsetHeight)
    setPos((p) => (p && p.left === next.left && p.top === next.top ? p : next))
  }, [found, host, box])
  useLayoutEffect(place, [place, asking, done, zoom])

  useEffect(() => {
    if (!done || done.how === 'approval' || done.how === 'failed') return
    const timer = setTimeout(onClose, DONE_MS)
    return () => clearTimeout(timer)
  }, [done, onClose])

  const goRef = useRef<(now: boolean) => void>(() => {})
  const open = asking && !done
  useEffect(() => {
    const onSel = (): void => {
      if (!open && !done && !found.alive()) onClose()
    }
    const onDown = (e: MouseEvent): void => {
      const at = e.target as Element
      // Menu chọn agent nằm ngoài thanh. Đã gõ dở lời hỏi thì bấm ra ngoài không làm mất chữ.
      if (box.current?.contains(at) || document.querySelector('[data-ask-menu]') || (open && typed.current.trim())) return
      onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (!open && !done && hotkeyOf(e) === 'ask') {
        e.preventDefault()
        e.stopPropagation()
        goRef.current(false)
        return
      }
      if (e.key !== 'Escape' || document.querySelector('[data-ask-menu]')) return
      e.stopPropagation()
      onClose()
    }
    let raf = 0
    const onScroll = (): void => {
      place()
      // Trình soạn dựng dòng mới sau sự kiện này: đo lại khi nó xong.
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(place)
    }
    document.addEventListener('selectionchange', onSel)
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey, true)
    host.addEventListener('scroll', onScroll, true)
    const ro = new ResizeObserver(place)
    ro.observe(host)
    return () => {
      document.removeEventListener('selectionchange', onSel)
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey, true)
      host.removeEventListener('scroll', onScroll, true)
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [open, done, found, host, box, place, onClose])

  const go = (now: boolean): void => {
    if (!agent) return
    const name = agent.name
    if (asking) rememberAsked(ws.id, agent.id)
    void deliver(ws, agent, found, text, now)
      .catch((): Delivered => 'failed')
      .then((how) => {
        if (how === 'added' || how === 'sent') window.getSelection()?.removeAllRanges()
        setDone({ how, name })
      })
  }
  goRef.current = go
  const auto = useRef(found.auto)
  useEffect(() => {
    if (!auto.current) return
    auto.current = false
    go(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ một lần lúc hiện ra bằng Ctrl+L
  }, [])

  const btn = 'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] whitespace-nowrap text-fg hover:bg-panel-3'
  let body: React.JSX.Element
  if (done) {
    const ok = done.how === 'added' || done.how === 'sent'
    body = (
      <span role="status" className="inline-flex h-7 items-center gap-1.5 px-2.5 text-[12.5px] whitespace-nowrap">
        <Icon name={ok ? 'check' : 'info'} size={13} className={ok ? 'text-work' : 'text-wait'} />
        {t(`dock.ask.${done.how}`, { name: done.name })}
      </span>
    )
  } else if (asking && agent)
    body = (
      <AskBox
        agent={agent}
        agents={agents}
        running={running}
        where={found.rel ? `${found.rel.split(/[\\/]/).pop()}${found.from ? `:${found.from}${found.to && found.to > found.from ? `-${found.to}` : ''}` : ''}` : ''}
        text={text}
        onText={setText}
        onAgent={(id) => {
          setChosen(id)
          rememberAsked(ws.id, id)
        }}
        onGo={go}
      />
    )
  else
    body = (
      <>
        {agent && (
          <>
            <button type="button" className={btn} onClick={() => go(false)} data-tip={keyTip(t('dock.ask.attachTo', { name: agent.name }), 'ask')}>
              {t('dock.ask.attach')}
            </button>
            <button type="button" className={btn} onClick={onAsk}>
              {t('dock.ask.ask')}
            </button>
            <span className="mx-0.5 h-4 w-px bg-line-2" />
          </>
        )}
        <button
          type="button"
          className={`${btn} px-1.5!`}
          data-tip={copied ? t('common.copied') : t('common.copy')}
          aria-label={t('common.copy')}
          onClick={() => {
            void navigator.clipboard.writeText(found.text)
            setCopied(true)
          }}
        >
          <Icon name={copied ? 'check' : 'copy'} size={13} className={copied ? 'text-work' : 'text-muted'} />
        </button>
      </>
    )
  return (
    <div
      ref={box}
      role={open ? 'dialog' : 'toolbar'}
      aria-label={t('dock.ask.ask')}
      // Giữ nguyên vùng chọn khi bấm nút (ô nhập thì phải nhận con trỏ).
      onMouseDown={(e) => {
        if (!(e.target as Element).closest('textarea')) e.preventDefault()
      }}
      className={`absolute z-20 flex items-center rounded-[10px] border border-line-2 bg-pop shadow-pop select-none ${open ? 'w-[340px] max-w-[calc(100%-8px)]' : 'p-0.5'}`}
      style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}
    >
      {body}
    </div>
  )
}

export function AskBox({
  agent,
  agents,
  running,
  where,
  text,
  onText,
  onAgent,
  onGo,
  placeholder
}: {
  agent: Agent
  agents: Agent[]
  running: boolean
  where: string
  text: string
  onText: (s: string) => void
  onAgent: (id: string) => void
  onGo: (now: boolean) => void
  placeholder?: string
}): React.JSX.Element {
  const t = useT()
  const hint = placeholder ?? t('dock.ask.placeholder')
  const ta = useRef<HTMLTextAreaElement>(null)
  const who = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState(false)
  useEffect(() => ta.current?.focus({ preventScroll: true }), [])
  useLayoutEffect(() => {
    const e = ta.current
    if (!e) return
    e.style.height = 'auto'
    e.style.height = `${Math.min(e.scrollHeight, 160)}px`
  }, [text])
  const ready = !!text.trim()
  return (
    <div className="flex w-full flex-col gap-1.5 p-2">
      {where && <span className="truncate px-1 text-[11.5px] text-dim">{where}</span>}
      <textarea
        ref={ta}
        rows={1}
        value={text}
        onChange={(e) => onText(e.target.value)}
        placeholder={hint}
        aria-label={hint}
        onKeyDown={(e) => {
          // Bộ gõ tiếng Việt đang ghép chữ: Enter là của bộ gõ.
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          e.preventDefault()
          if (ready) onGo(running && !e.ctrlKey)
        }}
        className="w-full resize-none bg-transparent px-1 text-[13px] leading-[1.5] text-fg outline-none! select-text placeholder:text-dim"
      />
      <div className="flex items-center gap-1">
        <button
          ref={who}
          type="button"
          disabled={agents.length < 2}
          onClick={() => setMenu(!menu)}
          data-tip={agents.length > 1 ? t('dock.ask.who') : undefined}
          aria-haspopup={agents.length > 1 ? 'menu' : undefined}
          className="inline-flex h-6 min-w-0 items-center gap-1.5 rounded-md px-1 text-[12px] text-muted enabled:hover:bg-panel-3 enabled:hover:text-fg"
        >
          <AgentAvatar name={agent.name} size={16} />
          <span className="min-w-0 truncate">{agent.name}</span>
          {agents.length > 1 && <Icon name="cd" size={11} className="shrink-0 text-dim" />}
        </button>
        <span className="flex-1" />
        {running && (
          <button type="button" disabled={!ready} onClick={() => onGo(false)} data-tip={t('dock.ask.addTip', { name: agent.name })} className="h-6 shrink-0 rounded-md px-2 text-[12px] text-muted enabled:hover:bg-panel-3 enabled:hover:text-fg disabled:opacity-50">
            {t('dock.ask.add')}
          </button>
        )}
        <button
          type="button"
          disabled={!ready}
          onClick={() => onGo(running)}
          data-tip={running ? t('dock.ask.send', { name: agent.name }) : t('dock.ask.addTip', { name: agent.name })}
          aria-label={running ? t('dock.ask.send', { name: agent.name }) : t('dock.ask.add')}
          className={`grid h-6 w-6 shrink-0 place-items-center rounded-md ${ready ? 'bg-accent text-accent-on hover:brightness-110' : 'bg-panel-3 text-dim'}`}
        >
          <Icon name="send" size={13} />
        </button>
      </div>
      {menu && (
        <Popover anchor={who.current} onClose={() => setMenu(false)}>
          <div data-ask-menu role="menu" className="max-h-[260px] min-w-[180px] overflow-y-auto rounded-xl border border-line-2 bg-pop p-1.5 text-[13px] shadow-pop">
            {agents.map((a) => (
              <button
                key={a.id}
                type="button"
                role="menuitemradio"
                aria-checked={a.id === agent.id}
                onClick={() => {
                  onAgent(a.id)
                  setMenu(false)
                  ta.current?.focus()
                }}
                className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-fg hover:bg-panel-3"
              >
                <AgentAvatar name={a.name} size={16} />
                <span className="min-w-0 flex-1 truncate">{a.name}</span>
                {a.id === agent.id && <Icon name="check" size={13} className="shrink-0 text-accent" />}
              </button>
            ))}
          </div>
        </Popover>
      )}
    </div>
  )
}
