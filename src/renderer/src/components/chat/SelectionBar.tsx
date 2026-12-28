import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useChatUi } from '../../store/chatUi'
import { Icon } from '../Icon'
import { placeBar, quoteText, toLocal, type Box } from './selection'
import { useT } from '../../i18n'

interface Picked {
  text: string
  /** Khung vùng chọn, toạ độ trong `host`. */
  sel: Box
}

/** Vùng chọn hiện tại nếu nằm trọn trong `body` của đúng ô này. */
function readSelection(host: HTMLElement, body: HTMLElement): Picked | null {
  const s = window.getSelection()
  if (!s || s.isCollapsed || !s.rangeCount) return null
  const range = s.getRangeAt(0)
  if (!body.contains(range.startContainer)) return null
  if (!body.contains(range.endContainer)) {
    // Bấm ba lần vào đoạn cuối: trình duyệt đặt điểm cuối ở phần tử kế tiếp (ngoài hội thoại) mà không chọn thêm chữ nào.
    const inside = range.cloneRange()
    inside.setEnd(body, body.childNodes.length)
    if (inside.toString().trim() !== range.toString().trim()) return null
  }
  const text = quoteText(s.toString())
  const r = range.getBoundingClientRect()
  if (!text || (!r.width && !r.height)) return null
  return { text, sel: toLocal(r, host.getBoundingClientRect(), host.offsetWidth) }
}

/**
 * Thanh nút nổi cạnh chữ vừa bôi đen trong hội thoại: Trích dẫn (vào ô soạn tin) và Chép. Nằm trong khung của ô nên
 * không bao giờ rơi lên pane trình duyệt. Cuộn thì đi theo chữ (khuất thì bám mép); mất khi bấm chỗ khác hoặc bỏ chọn.
 */
export function SelectionBar({
  host,
  body,
  scroller,
  agentId,
  canQuote,
  onHold,
  onQuoted
}: {
  host: RefObject<HTMLDivElement | null>
  body: RefObject<HTMLDivElement | null>
  scroller: RefObject<HTMLDivElement | null>
  agentId: string
  /** Có ô soạn tin để nhận trích dẫn (phiên đã dừng thì chỉ còn Chép). */
  canQuote: boolean
  /** Thanh đang hiện: danh sách tạm thôi tự cuộn để chữ đang chọn không trôi đi. */
  onHold: (on: boolean) => void
  onQuoted?: () => void
}): React.JSX.Element | null {
  const t = useT()
  const [picked, setPicked] = useState<Picked | null>(null)
  const [copied, setCopied] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const bar = useRef<HTMLDivElement>(null)
  const hold = useRef(onHold)
  hold.current = onHold

  const show = (p: Picked | null): void => {
    setPicked(p)
    setCopied(false)
    hold.current(!!p)
  }
  const showRef = useRef(show)
  showRef.current = show
  const open = !!picked

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onUp = (e: MouseEvent): void => {
      if (e.button !== 0 || bar.current?.contains(e.target as Node)) return
      // Bấm vào giữa vùng đang chọn: trình duyệt bỏ chọn SAU mouseup, nên đọc trễ một nhịp.
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (host.current && body.current) showRef.current(readSelection(host.current, body.current))
      }, 0)
    }
    document.addEventListener('mouseup', onUp)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mouseup', onUp)
    }
  }, [host, body])

  useEffect(() => {
    if (!open) return
    const hide = (): void => showRef.current(null)
    const onSel = (): void => {
      if (window.getSelection()?.isCollapsed !== false) hide()
    }
    const onDown = (e: MouseEvent): void => {
      if (!bar.current?.contains(e.target as Node)) hide()
    }
    const sc = scroller.current
    const move = (): void => {
      const h = host.current
      const s = window.getSelection()
      if (!h || !s?.rangeCount) return
      const sel = toLocal(s.getRangeAt(0).getBoundingClientRect(), h.getBoundingClientRect(), h.offsetWidth)
      setPicked((p) => p && { ...p, sel })
      // Chữ đang chọn đã khuất: không giữ hội thoại lại nữa, để nó tự cuộn theo tin mới như thường.
      hold.current(sel.bottom > 0 && sel.top < h.offsetHeight)
    }
    document.addEventListener('selectionchange', onSel)
    document.addEventListener('mousedown', onDown, true)
    sc?.addEventListener('scroll', move)
    window.addEventListener('resize', hide)
    return () => {
      document.removeEventListener('selectionchange', onSel)
      document.removeEventListener('mousedown', onDown, true)
      sc?.removeEventListener('scroll', move)
      window.removeEventListener('resize', hide)
    }
  }, [open, scroller, host])

  // Ô bị gỡ lúc thanh đang hiện: trả lại quyền tự cuộn.
  useEffect(() => () => hold.current(false), [])

  // Đo thanh rồi mới đặt (trước khi vẽ nên không nháy).
  useLayoutEffect(() => {
    const b = bar.current
    const h = host.current
    setPos(picked && b && h ? placeBar(picked.sel, b.offsetWidth, b.offsetHeight, h.offsetWidth, h.offsetHeight) : null)
  }, [picked, canQuote, host])

  if (!picked) return null
  const btn = 'inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-[12px] whitespace-nowrap text-fg hover:bg-panel-3'
  return (
    <div
      ref={bar}
      role="toolbar"
      // Giữ nguyên vùng chọn khi bấm nút.
      onMouseDown={(e) => e.preventDefault()}
      onMouseUp={(e) => e.stopPropagation()}
      className="absolute z-20 flex items-center gap-0.5 rounded-lg border border-line-2 bg-pop p-0.5 shadow-pop select-none"
      style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}
    >
      {canQuote && (
        <button
          type="button"
          onClick={() => {
            useChatUi.getState().addQuote(agentId, picked.text)
            window.getSelection()?.removeAllRanges()
            show(null)
            onQuoted?.()
          }}
          className={btn}
        >
          <Icon name="comment" size={12} className="text-muted" />
          {t('chatView.quote')}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard.writeText(picked.text)
          setCopied(true)
        }}
        className={btn}
      >
        <Icon name={copied ? 'check' : 'copy'} size={12} className={copied ? 'text-work' : 'text-muted'} />
        {copied ? t('common.copied') : t('common.copy')}
      </button>
    </div>
  )
}
