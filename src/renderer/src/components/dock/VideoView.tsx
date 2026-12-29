// Video ở tab Files: phát như thường, thêm "Hỏi cảnh này" (phím C): dừng, giữ lại đúng cảnh đang hiện, khoanh chỗ muốn nói rồi
// gửi cho agent kèm tên file và mốc thời gian.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { useAgents } from '../../store/agents'
import { fileUrl } from '../artifacts/stacks'
import { askable, defaultAgent, deliver, lastAsked, rememberAsked, type Delivered } from '../ask/deliver'
import { AskBox } from '../ask/SelectionAsk'
import { Icon } from '../Icon'
import { boxFrom, grabFrame, sceneTime, shotImage, type Box } from './videoShot'

/** Khoá để đọc được điểm ảnh của file trong dự án (xem index.ts); hỏi main một lần. */
let keyAsk: Promise<string> | null = null
const mediaKey = (): Promise<string> => (keyAsk ??= window.stag.artifacts.mediaKey())

interface Mark {
  t: number
  text: string
}
/** Cảnh đã hỏi và chỗ đang xem, theo file; tới khi tắt app. */
const marks = new Map<string, Mark[]>()
const places = new Map<string, number>()

const DONE_MS = 1600

export function VideoView({ ws, rel, version, onError }: { ws: Workspace; rel: string; version: string; onError: () => void }): React.JSX.Element {
  const t = useT()
  const id = `${ws.id}|${rel}`
  const pane = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [key, setKey] = useState<string | null>(null)
  const [dim, setDim] = useState<{ w: number; h: number; dur: number } | null>(null)
  const [room, setRoom] = useState({ w: 0, h: 0 })
  const [shot, setShot] = useState<{ t: number; frame: HTMLCanvasElement } | null>(null)
  const [box, setBox] = useState<Box | null>(null)
  const [list, setList] = useState<Mark[]>(() => marks.get(id) ?? [])
  const [done, setDone] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void mediaKey().then((k) => alive && setKey(k))
    return () => {
      alive = false
    }
  }, [])
  useLayoutEffect(() => {
    const el = pane.current!
    const read = (): void => setRoom({ w: el.clientWidth, h: el.clientHeight })
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const close = useCallback(() => {
    setShot(null)
    setBox(null)
  }, [])
  const ask = useCallback(() => {
    const v = video.current
    if (!v) return
    if (document.fullscreenElement) void document.exitFullscreen()
    v.pause()
    const frame = grabFrame(v)
    if (!frame) return
    setBox(null)
    setDone(null)
    setShot({ t: v.currentTime, frame })
  }, [])

  // Phím C khi chuột đang ở trên video, hoặc con trỏ nằm trong khung này; đang gõ chữ thì không.
  const asking = !!shot
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (asking || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.code !== 'KeyC') return
      const at = document.activeElement
      if (at?.closest('input, textarea, [contenteditable=true], .xterm')) return
      const el = pane.current
      if (!el || !(el.matches(':hover') || el.contains(at) || document.fullscreenElement === video.current)) return
      e.preventDefault()
      ask()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ask, asking])

  useEffect(() => {
    if (!done) return
    const timer = setTimeout(() => setDone(null), DONE_MS)
    return () => clearTimeout(timer)
  }, [done])

  const seek = (at: number): void => {
    close()
    const v = video.current
    if (!v) return
    v.pause()
    v.currentTime = at
  }
  const sent = (text: string, how: Delivered, name: string): void => {
    if (!shot) return
    setDone(t(`dock.ask.${how}`, { name }))
    if (how !== 'added' && how !== 'sent') return
    const next = [...(marks.get(id) ?? []), { t: shot.t, text: text.trim() }].sort((a, b) => a.t - b.t)
    marks.set(id, next)
    setList(next)
    close()
  }

  // Video vừa khung (không phóng quá cỡ thật), chừa chỗ cho hàng dấu và khung hỏi.
  const under = (list.length ? 22 : 0) + (asking ? 128 : 0)
  const k = dim ? Math.min(1, Math.max(80, room.w - 40) / dim.w, Math.max(80, room.h - 40 - under) / dim.h) : 1
  const size = dim ? { width: Math.round(dim.w * k), height: Math.round(dim.h * k) } : { visibility: 'hidden' as const, maxWidth: '100%', maxHeight: '100%' }

  return (
    <div ref={pane} data-video-view className="flex h-full flex-col items-center justify-center gap-2.5 overflow-hidden p-5">
      <div className="group/video relative shrink-0 overflow-hidden rounded-lg bg-black" style={size}>
        {key && (
          <video
            ref={video}
            crossOrigin="anonymous"
            src={`${fileUrl(ws.id, rel, version)}&k=${key}`}
            controls
            onError={onError}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget
              setDim({ w: v.videoWidth || 640, h: v.videoHeight || 360, dur: v.duration })
              // Agent vừa dựng lại file, hoặc quay lại tab này: xem tiếp từ chỗ cũ.
              const at = places.get(id) ?? 0
              if (at > 0 && at < v.duration - 0.2) v.currentTime = at
            }}
            onTimeUpdate={(e) => void places.set(id, e.currentTarget.currentTime)}
            className="block h-full w-full"
          />
        )}
        {!shot && dim && (
          <button
            type="button"
            onClick={ask}
            data-tip={t('dock.video.askTip')}
            className="absolute top-2 right-2 inline-flex h-7 items-center gap-1.5 rounded-md bg-black/65 px-2.5 text-[12px] text-white opacity-0 transition-opacity group-hover/video:opacity-100 hover:bg-black/85 focus-visible:opacity-100"
          >
            <Icon name="comment" size={13} />
            {t('dock.video.ask')}
          </button>
        )}
        {shot && <Marker frame={shot.frame} box={box} onBox={setBox} />}
      </div>
      {list.length > 0 && dim && (
        <div data-video-marks className="relative h-3 shrink-0" style={{ width: size.width }}>
          <span className="absolute inset-x-0 top-1/2 h-px bg-line-2" />
          {list.map((m, i) => (
            <button
              key={i}
              type="button"
              onClick={() => seek(m.t)}
              data-tip={`${sceneTime(m.t)}${m.text ? ` · ${m.text}` : ''}`}
              aria-label={sceneTime(m.t)}
              className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-panel bg-accent hover:scale-125"
              style={{ left: `${(m.t / (dim.dur || 1)) * 100}%` }}
            />
          ))}
        </div>
      )}
      {shot && <Ask ws={ws} rel={rel} shot={shot} box={box} onClose={close} onSent={sent} />}
      {done && (
        <span role="status" className="rounded-full border border-line-2 bg-pop px-3 py-1 text-[12px] text-fg shadow-pop">
          {done}
        </span>
      )}
    </div>
  )
}

/** Cảnh đã giữ lại, phủ lên video (che cả thanh điều khiển); kéo để khoanh một chỗ. */
function Marker({ frame, box, onBox }: { frame: HTMLCanvasElement; box: Box | null; onBox: (b: Box | null) => void }): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const from = useRef<{ x: number; y: number } | null>(null)
  useLayoutEffect(() => {
    frame.className = 'block h-full w-full'
    host.current!.prepend(frame)
    return () => frame.remove()
  }, [frame])
  const at = (e: React.PointerEvent): { x: number; y: number } => {
    const r = host.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }
  return (
    <div
      ref={host}
      data-video-shot
      className="absolute inset-0 cursor-crosshair touch-none"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        // Giữ con trỏ ở ô nhập.
        e.preventDefault()
        from.current = at(e)
        onBox(null)
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => from.current && onBox(boxFrom(from.current, at(e)))}
      onPointerUp={() => (from.current = null)}
      onPointerCancel={() => (from.current = null)}
      onMouseDown={(e) => e.preventDefault()}
    >
      {box && (
        <span
          className="pointer-events-none absolute border-2 border-[#ff2d2d] shadow-[0_0_0_1px_rgba(255,255,255,.85)]"
          style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
        />
      )}
    </div>
  )
}

function Ask({
  ws,
  rel,
  shot,
  box,
  onClose,
  onSent
}: {
  ws: Workspace
  rel: string
  shot: { t: number; frame: HTMLCanvasElement }
  box: Box | null
  onClose: () => void
  onSent: (text: string, how: Delivered, name: string) => void
}): React.JSX.Element {
  const t = useT()
  const team = useAgents((s) => s.byWs[ws.id])
  const agents = askable(team)
  const [chosen, setChosen] = useState(() => lastAsked(ws.id))
  const agent = agents.find((a) => a.id === chosen) ?? defaultAgent(team)
  const [text, setText] = useState('')
  const busy = useRef(false)
  const time = sceneTime(shot.t)
  const go = (now: boolean): void => {
    if (!agent || busy.current) return
    busy.current = true
    rememberAsked(ws.id, agent.id)
    const picked = { text: t(box ? 'dock.video.quoteBox' : 'dock.video.quote', { time }), rel, at: time, picture: shotImage(shot.frame, box) }
    void deliver(ws, agent, picked, text, now)
      .catch((): Delivered => 'failed')
      .then((how) => {
        busy.current = false
        onSent(text, how, agent.name)
      })
  }
  return (
    <div
      role="dialog"
      aria-label={t('dock.video.ask')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || document.querySelector('[data-ask-menu]')) return
        e.stopPropagation()
        onClose()
      }}
      className="relative w-[400px] max-w-full shrink-0 rounded-[10px] border border-line-2 bg-pop shadow-pop"
    >
      {agent ? (
        <AskBox
          agent={agent}
          agents={agents}
          running={!!team?.running[agent.id]}
          where={`${rel.split('/').pop()} · ${time} · ${t(box ? 'dock.video.boxed' : 'dock.video.boxHint')}`}
          text={text}
          onText={setText}
          onAgent={(x) => {
            setChosen(x)
            rememberAsked(ws.id, x)
          }}
          onGo={go}
          placeholder={t('dock.video.placeholder')}
        />
      ) : (
        <div className="p-3 text-[12.5px] text-muted">{t('dock.video.noAgent')}</div>
      )}
      <button type="button" onClick={onClose} aria-label={t('common.close')} data-tip={`${t('common.close')} · Esc`} className="absolute top-1.5 right-1.5 grid h-5 w-5 place-items-center rounded-md bg-pop text-dim hover:bg-panel-3 hover:text-fg">
        <Icon name="x" size={12} />
      </button>
    </div>
  )
}
